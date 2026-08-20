// Crewmind 总控 (console) desktop shell.
//
// This does not reimplement deploy/console.mjs's UI or logic — it spawns the
// real `node deploy/console.mjs` process and points a plain window at it, the
// same as opening its URL in a browser tab would. See
// `apps/desktop/src-tauri/src/lib.rs` for the sibling client shell this
// mirrors the "thin wrapper" philosophy of; this shell additionally owns the
// console.mjs child process's lifecycle (spawn on launch, kill on quit),
// which the client shell has no equivalent of.
//
// Two problems a plain `open deploy/console.mjs` double-click doesn't have,
// that a `.app` launched from Finder does:
//
// 1. **PATH.** A `.app` launched by LaunchServices gets none of a login
//    shell's PATH — no Homebrew, no nvm. `deploy/Crewmind 控制台.command`
//    already solved this for the double-click-a-.command-file path by
//    widening PATH with the usual suspects before `exec node console.mjs`;
//    `widened_path()` below reproduces that exact same list. Once console.mjs
//    itself is spawned with that widened PATH as `process.env.PATH`, every
//    downstream `spawn()`/`execFile()` call in `deploy/lib/*.mjs` inherits it
//    for free — none of them override `env` with something PATH-less, they
//    either pass `opts.env ?? process.env` (exec.mjs's spawnStream) or spread
//    `...process.env` (runtime.mjs's startServer/startWeb) or omit `env`
//    entirely, which node's own `child_process` defaults to the current
//    process's env. So this is the *only* place PATH needs widening for the
//    whole tree (npm install/build, docker compose, the tsx/vite-launched
//    server and web preview) — `deploy/lib` itself needed no changes.
//
// 2. **Repo root.** console.mjs assumes it's running from inside the repo
//    (`deploy/lib/paths.mjs` derives `REPO_ROOT` from its own file location).
//    That's true for the `.command`/CLI path (it lives in `deploy/`, next to
//    the repo) but not for this `.app`, which can be copied anywhere and
//    double-clicked from anywhere. `resolve_repo_root()` below finds the repo
//    on disk instead: an env var override, then a path remembered from a
//    previous run, then (first run only) a native folder picker — see that
//    function's doc comment for why a picker beats baking the path in at
//    build time.
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

const MAIN_WINDOW_LABEL: &str = "main";
const WINDOW_TITLE: &str = "Crewmind 总控";
/// Fixed by design (see task spec): a stable, memorable port so a leftover
/// instance from a previous launch is trivially detected (`port_listening`)
/// instead of spawning a second copy. Overridable via
/// `CREWMIND_CONSOLE_PORT` purely for local testing (verifying this shell
/// without colliding with a real instance already running on 4321).
const DEFAULT_PORT: u16 = 4321;

/// Holds the console.mjs child process, if *this* app instance spawned one.
/// `None` covers both "not started yet" and "we attached to an
/// already-running instance instead of spawning our own" — in both cases
/// there is nothing for us to kill on quit.
struct ConsoleChildState(Mutex<Option<Child>>);

#[derive(Serialize, Deserialize, Default)]
struct RepoConfig {
    #[serde(rename = "repoRoot")]
    repo_root: Option<String>,
}

// ---------------------------------------------------------------------------
// PATH widening — mirrors `deploy/Crewmind 控制台.command` exactly (same
// candidate dirs, same order), so `node` (and everything console.mjs later
// shells out to: npm, docker, bash for the tunnel script) resolves the same
// way whether Crewmind was launched by double-clicking the `.command` file
// or this `.app`.
// ---------------------------------------------------------------------------
fn widened_path(existing_path: &str) -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut prefix_dirs: Vec<String> = vec![
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
    ];
    if !home.is_empty() {
        prefix_dirs.push(format!("{home}/.nvm/current/bin"));
    }

    let mut parts: Vec<String> = Vec::new();
    // Highest priority: the latest installed nvm node version's bin dir —
    // matches the `.command` script prepending this *last*, i.e. giving it
    // top priority over even the homebrew/nvm-current dirs above.
    if !home.is_empty() {
        if let Some(latest) = find_latest_nvm_node(&PathBuf::from(&home)) {
            parts.push(latest.join("bin").to_string_lossy().to_string());
        }
    }
    parts.extend(prefix_dirs);
    parts.push(existing_path.to_string());
    parts.join(":")
}

/// `$HOME/.nvm/versions/node/<vX.Y.Z>` sorted by version, highest last-picked
/// (mirrors the `.command` script's `sort -V | tail -1`).
fn find_latest_nvm_node(home: &Path) -> Option<PathBuf> {
    let versions_dir = home.join(".nvm").join("versions").join("node");
    let entries = fs::read_dir(&versions_dir).ok()?;
    let mut versions: Vec<(Vec<u32>, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let trimmed = name.strip_prefix('v').unwrap_or(&name);
        let nums: Vec<u32> = trimmed.split('.').filter_map(|p| p.parse().ok()).collect();
        if nums.is_empty() {
            continue;
        }
        versions.push((nums, path));
    }
    versions.sort_by(|a, b| a.0.cmp(&b.0));
    versions.pop().map(|(_, path)| path)
}

/// First `node` executable found by walking the (already-widened) PATH, left
/// to right — the same left-to-right "first match wins" semantics a shell's
/// own PATH resolution uses, so this returns exactly what
/// `PATH=<widened> command -v node` would in the `.command` script.
fn find_node_binary(path_env: &str) -> Option<PathBuf> {
    for dir in path_env.split(':') {
        if dir.is_empty() {
            continue;
        }
        let candidate = Path::new(dir).join("node");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Runs `node -e "console.log(process.versions.node.split('.')[0])"` — same
/// check the `.command` script does before handing off to console.mjs.
fn node_major_version(node_bin: &Path) -> Option<u32> {
    let output = Command::new(node_bin)
        .arg("-e")
        .arg("console.log(process.versions.node.split('.')[0])")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout).trim().parse().ok()
}

// ---------------------------------------------------------------------------
// Native alerts — plain `osascript display dialog`, not a Tauri dialog
// plugin: these fire in `setup()`, sometimes before any window exists (e.g.
// "no node found" happens before we'd even know what URL to load), and a
// blocking native alert is the simplest way to guarantee the user actually
// sees a fatal-error message instead of the app just silently failing to
// open a window.
// ---------------------------------------------------------------------------
fn show_alert(message: &str) {
    let escaped = message.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!(
        "display dialog \"{escaped}\" with title \"Crewmind 总控\" buttons {{\"好的\"}} default button 1 with icon caution"
    );
    let _ = Command::new("osascript").arg("-e").arg(script).status();
}

fn fatal(message: &str) -> ! {
    eprintln!("[console-desktop] {message}");
    show_alert(message);
    std::process::exit(1)
}

/// Blocking native folder picker via `osascript choose folder`. Returns
/// `None` if the user cancels (osascript exits non-zero in that case).
fn choose_folder(prompt: &str) -> Option<PathBuf> {
    let script = format!(
        "POSIX path of (choose folder with prompt \"{}\")",
        prompt.replace('"', "\\\"")
    );
    let output = Command::new("osascript").arg("-e").arg(script).output().ok()?;
    if !output.status.success() {
        return None; // user hit Cancel
    }
    let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if raw.is_empty() {
        return None;
    }
    Some(PathBuf::from(raw))
}

fn validate_repo_root(candidate: &Path) -> bool {
    candidate.join("deploy").join("console.mjs").is_file()
}

fn repo_config_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("config.json"))
}

fn load_saved_repo_root(app: &AppHandle) -> Option<PathBuf> {
    let path = repo_config_path(app)?;
    let raw = fs::read_to_string(path).ok()?;
    let cfg: RepoConfig = serde_json::from_str(&raw).ok()?;
    cfg.repo_root.map(PathBuf::from)
}

fn save_repo_root(app: &AppHandle, repo_root: &Path) {
    let Some(path) = repo_config_path(app) else { return };
    let cfg = RepoConfig {
        repo_root: Some(repo_root.to_string_lossy().to_string()),
    };
    if let Ok(json) = serde_json::to_string_pretty(&cfg) {
        let _ = fs::write(path, json);
    }
}

/// Finds the Crewmind repo checkout on disk, in priority order:
///
/// 1. `CREWMIND_REPO_ROOT` env var — dev/testing override, or a deployer
///    launching the `.app` from a wrapper script that already knows the
///    path.
/// 2. A path remembered from a previous run (`~/Library/Application
///    Support/com.crewmind.console/config.json`).
/// 3. First run only: a native folder picker, then that choice is persisted
///    for next time.
///
/// A picker persisted to Application Support was chosen over baking the repo
/// path into the bundled resources at build time (the way the client shell's
/// `crewmind.config.json` bakes in a *server URL*) because the two problems
/// aren't actually analogous: a server URL is a stable fact about a
/// deployment, decided once at build/deploy time, whereas *this* repo
/// checkout can move — a build produced on one machine and copied to
/// another, or a repo directory renamed/relocated after the fact — and a
/// path baked in at `cargo tauri build` time would silently go stale the
/// moment that happens, with no way to fix it short of rebuilding. A picker
/// asks fresh (well, once, then remembers) on the machine actually running
/// the app, so it's correct by construction rather than by assumption; the
/// one-time prompt is a small, honest cost for that.
fn resolve_repo_root(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(env_override) = std::env::var("CREWMIND_REPO_ROOT") {
        let candidate = PathBuf::from(&env_override);
        if validate_repo_root(&candidate) {
            return Some(candidate);
        }
        eprintln!(
            "[console-desktop] CREWMIND_REPO_ROOT={env_override} 里没有 deploy/console.mjs，忽略，改用其它方式定位仓库"
        );
    }

    if let Some(saved) = load_saved_repo_root(app) {
        if validate_repo_root(&saved) {
            return Some(saved);
        }
        eprintln!(
            "[console-desktop] 记住的仓库路径 {} 已经失效（没有 deploy/console.mjs 了），重新让用户选择",
            saved.display()
        );
    }

    show_alert(
        "第一次运行 Crewmind 总控，需要先定位 Crewmind 代码仓库。\n\n接下来会弹出一个文件夹选择框，请选中包含 deploy/console.mjs 的那个仓库根目录。",
    );

    for attempt in 0..3 {
        let prompt = if attempt == 0 {
            "选择 Crewmind 代码仓库所在的文件夹"
        } else {
            "没找到 deploy/console.mjs，请重新选择 Crewmind 代码仓库所在的文件夹"
        };
        let Some(chosen) = choose_folder(prompt) else {
            return None; // user cancelled
        };
        if validate_repo_root(&chosen) {
            save_repo_root(app, &chosen);
            return Some(chosen);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// console.mjs process lifecycle
// ---------------------------------------------------------------------------

fn port_listening(port: u16, timeout: Duration) -> bool {
    let addr: SocketAddr = match format!("127.0.0.1:{port}").to_socket_addrs() {
        Ok(mut it) => match it.next() {
            Some(a) => a,
            None => return false,
        },
        Err(_) => return false,
    };
    TcpStream::connect_timeout(&addr, timeout).is_ok()
}

fn wait_for_port(port: u16, overall_timeout: Duration) -> bool {
    let deadline = Instant::now() + overall_timeout;
    while Instant::now() < deadline {
        if port_listening(port, Duration::from_millis(300)) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

fn console_log_path(app: &AppHandle) -> PathBuf {
    match app.path().app_log_dir() {
        Ok(dir) => {
            let _ = fs::create_dir_all(&dir);
            dir.join("console.mjs.log")
        }
        Err(_) => std::env::temp_dir().join("crewmind-console.mjs.log"),
    }
}

/// Locates node, checks its version, resolves the repo root, and spawns
/// `node deploy/console.mjs`. Any failure along the way shows a native alert
/// and terminates the process (`fatal()` -> `process::exit`) — there is
/// nothing sensible to fall back to (an app with no window and no
/// explanation is worse than one that quits with a clear message), and
/// nothing to clean up yet at any of these failure points since the child
/// hasn't been spawned.
fn bootstrap_and_spawn(app: &AppHandle, port: u16) -> Child {
    let existing_path = std::env::var("PATH").unwrap_or_default();
    let path = widened_path(&existing_path);

    let node_bin = find_node_binary(&path).unwrap_or_else(|| {
        fatal(
            "没找到 node。\n\n安装方法（任选一种）：\n1) brew install node（需要先装 Homebrew: https://brew.sh）\n2) 去 https://nodejs.org 下载 LTS 版安装包，双击安装\n\n装好之后，重新打开 Crewmind 总控即可。",
        )
    });

    match node_major_version(&node_bin) {
        Some(major) if major >= 20 => {}
        Some(major) => fatal(&format!(
            "找到的 node 版本太旧（v{major}），Crewmind 需要 >= 20。\n升级：brew upgrade node，或去 https://nodejs.org 装新的 LTS 版本。"
        )),
        None => fatal("无法确认 node 版本，Crewmind 总控无法继续。"),
    }

    let repo_root = resolve_repo_root(app)
        .unwrap_or_else(|| fatal("未选择 Crewmind 代码仓库目录，Crewmind 总控无法启动。"));

    let console_script = repo_root.join("deploy").join("console.mjs");
    let log_path = console_log_path(app);
    let log_file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path);
    let (out_stdio, err_stdio) = match log_file {
        Ok(mut f) => {
            let _ = writeln!(
                f,
                "\n----- launched by Crewmind 总控 shell {} -----",
                chrono_like_now()
            );
            let err_f = f.try_clone().unwrap_or_else(|_| {
                fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&log_path)
                    .expect("console log file")
            });
            (Stdio::from(f), Stdio::from(err_f))
        }
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let spawn_result = Command::new(&node_bin)
        .arg(&console_script)
        .current_dir(&repo_root)
        .env("PATH", &path)
        .env("CREWMIND_CONSOLE_NO_OPEN", "1")
        .env("CREWMIND_CONSOLE_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(out_stdio)
        .stderr(err_stdio)
        .spawn();

    let mut child = match spawn_result {
        Ok(c) => c,
        Err(err) => fatal(&format!(
            "启动 Crewmind 总控台失败: {err}\n仓库路径: {}",
            repo_root.display()
        )),
    };

    if !wait_for_port(port, Duration::from_secs(25)) {
        let _ = child.kill();
        let _ = child.wait();
        fatal(&format!(
            "Crewmind 总控台启动超时（25 秒内端口 {port} 没有响应）。\n查看日志：{}",
            log_path.display()
        ));
    }

    child
}

fn kill_managed_child(app: &AppHandle) {
    if let Some(state) = app.try_state::<ConsoleChildState>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// No `chrono` dependency for one log timestamp — `date`(1) is always
/// present on macOS.
fn chrono_like_now() -> String {
    Command::new("date")
        .arg("-u")
        .arg("+%Y-%m-%dT%H:%M:%SZ")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

fn build_window(app: &AppHandle, port: u16) -> tauri::Result<()> {
    let url = tauri::Url::parse(&format!("http://127.0.0.1:{port}/"))
        .expect("127.0.0.1 URL with a valid port always parses");
    WebviewWindowBuilder::new(app, MAIN_WINDOW_LABEL, WebviewUrl::External(url))
        .title(WINDOW_TITLE)
        .inner_size(1180.0, 820.0)
        .min_inner_size(860.0, 600.0)
        .build()?;
    Ok(())
}

fn resolve_port() -> u16 {
    std::env::var("CREWMIND_CONSOLE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let port = resolve_port();

            // Someone already has this port bound — most likely another
            // Crewmind 总控 instance (or the CLI console) is already running.
            // Per spec: attach to it instead of spawning a second copy, and
            // don't track a child to kill on quit — it isn't ours.
            let child_opt = if port_listening(port, Duration::from_millis(400)) {
                eprintln!("[console-desktop] 端口 {port} 已经有人在监听，直接连接，不再重复启动");
                None
            } else {
                Some(bootstrap_and_spawn(&handle, port))
            };

            app.manage(ConsoleChildState(Mutex::new(child_opt)));
            build_window(&handle, port)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Utility control panel, not an IM client: closing the window
            // means "I'm done with this", so it should quit the whole app
            // (and, via the RunEvent::Exit handler below, reap the
            // console.mjs child) rather than hiding like the chat client
            // shell does.
            if let WindowEvent::CloseRequested { .. } = event {
                window.app_handle().exit(0);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                kill_managed_child(app);
            }
        });
}
