// Crewmind desktop shell.
//
// This is intentionally a thin Tauri wrapper, not a rewrite: the window just
// points at the same web app a browser tab would (dev: the Vite dev server on
// :5173, release: whatever `prodUrl` the deployer configured — see
// `resolve_prod_url` below). No web layout/behavior is duplicated here.
//
// The only coupling into the web app's own code is `apps/web/src/native.ts`
// (see that file's header) — everything else in this file talks to the page
// from the outside, either via a small injected watcher script (title -> Dock
// badge) or by having `native.ts` call back into the two commands below.

use serde::Deserialize;
use std::fs;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;

const MAIN_WINDOW_LABEL: &str = "main";
/// `/app/`, not `/`: since 2026-08-20 the site root is the product landing
/// page and the chat app lives under `/app/` (see apps/web/vite.config.ts's
/// two entry points). A desktop shell user already installed the thing — they
/// should land in the app, never on the marketing page.
const DEV_URL: &str = "http://localhost:5173/app/";
/// Only used if release mode AND no config file could be read at all (should
/// not happen in practice — `crewmind.config.json` ships as a bundled
/// resource — but a shell that can silently fail to a wrong-but-plausible
/// localhost URL is friendlier to debug than one that panics on startup).
/// Same value as the bundled config's own default: this project's own
/// deploy console (`deploy/lib/runtime.mjs`) also defaults the production
/// `vite preview` to :5173, the same port the dev server uses.
const FALLBACK_PROD_URL: &str = "http://localhost:5173/app/";

#[derive(Deserialize)]
struct CrewmindConfig {
    #[serde(rename = "prodUrl")]
    prod_url: Option<String>,
}

/// Dev vs release is decided by the build itself (`cargo tauri dev` vs
/// `tauri build`), never by an env var or config flag — matches how the web
/// app's own `vite dev` / `vite build` split works, so "which server am I
/// talking to" is never ambiguous at runtime.
fn resolve_target_url(app: &AppHandle) -> String {
    if cfg!(debug_assertions) {
        return DEV_URL.to_string();
    }
    resolve_prod_url(app).unwrap_or_else(|| FALLBACK_PROD_URL.to_string())
}

/// Release-mode URL resolution, in priority order:
///
/// 1. `~/Library/Application Support/com.crewmind.desktop/crewmind.config.json`
///    — a user-editable copy, seeded from the bundled default on first run.
///    Deployers edit *this* file after standing up their server, so they
///    never have to reach into the signed .app bundle (which unsigned local
///    builds especially should not be hand-edited after the fact).
/// 2. The `crewmind.config.json` bundled into the app's Resources directory
///    (declared in `tauri.conf.json`'s `bundle.resources`) — read directly if
///    step 1's user copy doesn't exist yet and couldn't be seeded.
fn resolve_prod_url(app: &AppHandle) -> Option<String> {
    let resource_config = app
        .path()
        .resolve("crewmind.config.json", tauri::path::BaseDirectory::Resource)
        .ok();

    if let Ok(config_dir) = app.path().app_config_dir() {
        let user_config_path = config_dir.join("crewmind.config.json");
        if !user_config_path.exists() {
            let _ = fs::create_dir_all(&config_dir);
            if let Some(resource_path) = &resource_config {
                let _ = fs::copy(resource_path, &user_config_path);
            }
        }
        if let Some(url) = read_prod_url(&user_config_path) {
            return Some(url);
        }
    }

    resource_config.as_deref().and_then(read_prod_url)
}

fn read_prod_url(path: &std::path::Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let cfg: CrewmindConfig = serde_json::from_str(&raw).ok()?;
    cfg.prod_url.filter(|u| !u.is_empty())
}

/// Injected before every navigation, alongside `TITLE_WATCHER_SCRIPT` — hands
/// the bundled bootstrap page (`apps/desktop/src/index.html`, loaded via
/// `WebviewUrl::App` below) the address it should be probing/navigating to.
/// The window is never pointed at `target_url` directly with
/// `WebviewUrl::External` any more: doing that used to leave the whole
/// WKWebView on whatever bare failure page (or blank white view) the OS
/// produces when the remote host refuses the connection, with no way for
/// Rust to catch that and show something better — Tauri v2 doesn't expose a
/// portable "navigation failed" event across platforms. Routing through a
/// local page that does its own `fetch()` reachability probe and only THEN
/// navigates (`window.location.href = target_url`) sidesteps that entirely:
/// the probe's success/failure is ordinary JS control flow, so the same
/// bundled page can render a real fallback UI (server address, retry button)
/// instead of a native error page, and can keep auto-retrying in the
/// background exactly like the web app's own ServerDownScreen does.
fn target_url_init_script(target_url: &str) -> String {
    // serde_json::to_string on a &str always succeeds and yields a properly
    // quoted/escaped JS string literal — safe to splice directly.
    let encoded = serde_json::to_string(target_url).unwrap_or_else(|_| "\"\"".to_string());
    format!("window.__CREWMIND_TARGET_URL = {encoded};")
}

/// Injected into the page on every navigation, before any of the page's own
/// scripts run (`initialization_script`). Zero changes to the web app's own
/// title logic (`apps/web/src/utils/favicon.ts` sets `document.title` to
/// `"(N) Crewmind"` when there are N unread, else `"Crewmind"`) — this just
/// watches for it from outside and reports the parsed count back over IPC so
/// Rust can set the Dock badge. A MutationObserver on <title> catches the
/// common case; the 1s poll is a cheap safety net for edge cases (e.g. a
/// <title> element that doesn't exist yet at observe-time).
const TITLE_WATCHER_SCRIPT: &str = r#"
(function () {
  if (window.__crewmindTitleWatcherInstalled) return;
  window.__crewmindTitleWatcherInstalled = true;

  function parseUnread(title) {
    var m = /^\((\d+)\)/.exec(title || '');
    return m ? parseInt(m[1], 10) : 0;
  }

  var lastReported = null;
  function report() {
    var n = parseUnread(document.title);
    if (n === lastReported) return;
    lastReported = n;
    try {
      window.__TAURI__.core.invoke('set_unread_badge', { count: n });
    } catch (e) {
      // window.__TAURI__ not ready yet on the very first tick, or IPC
      // rejected for some other reason — next report() call retries.
    }
  }

  function start() {
    var titleEl = document.querySelector('title');
    if (titleEl) {
      new MutationObserver(report).observe(titleEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    setInterval(report, 1000);
    report();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
"#;

/// Bridge command for the title watcher above. `count <= 0` clears the
/// badge — matches favicon.ts's own `total > 0` threshold for "has unread".
#[tauri::command]
fn set_unread_badge(app: AppHandle, count: i64) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.set_badge_count(if count > 0 { Some(count) } else { None });
    }
}

/// Bridge command for `apps/web/src/native.ts`'s Tauri branch (only taken
/// when the plain Web Notification API doesn't work inside the WKWebView —
/// see that file's header for what was actually observed). Fire-and-forget,
/// matching `notifications.ts notify()`'s own "never throw, a missed
/// notification isn't worth crashing over" stance.
#[tauri::command]
fn send_notification(app: AppHandle, title: String, body: Option<String>) {
    let mut builder = app.notification().builder().title(title);
    if let Some(body) = body {
        builder = builder.body(body);
    }
    let _ = builder.show();
}

/// Companion to `send_notification`: `native.ts` calls this once (mirrors
/// `notifications.ts ensurePermission()`'s "ask once, never nag" contract)
/// so the OS-level prompt appears at the same moment it would for the Web
/// Notification API path.
#[tauri::command]
fn request_notification_permission(app: AppHandle) {
    let _ = app.notification().request_permission();
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let app_menu = Submenu::with_items(
        app,
        "Crewmind",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("关于 Crewmind"), None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "偏好设置…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("退出 Crewmind"))?,
        ],
    )?;

    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "search", "搜索 / 命令面板", true, Some("CmdOrCtrl+K"))?,
            &MenuItem::with_id(app, "reload", "刷新", true, Some("CmdOrCtrl+R"))?,
        ],
    )?;

    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
        ],
    )?;

    Menu::with_items(app, &[&app_menu, &edit_menu, &view_menu, &window_menu])
}

/// Cmd+K and Cmd+R are native macOS menu accelerators, so the OS intercepts
/// the keystroke before it ever reaches the webview's DOM — the page's own
/// `document.addEventListener('keydown', ...)` (see
/// `apps/web/src/components/MainLayout.tsx`, the Cmd/Ctrl+K search handler)
/// never fires for them from a native menu press. Forwarding means
/// re-synthesizing the keydown inside the page instead of trying to make the
/// menu bypass the OS (it can't) — a `KeyboardEvent` dispatched via `eval` is
/// indistinguishable to a plain `addEventListener` listener from a real one.
fn forward_search_shortcut(window: &tauri::WebviewWindow) {
    let _ = window.eval(
        "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true, bubbles: true }))",
    );
}

fn reload_page(window: &tauri::WebviewWindow) {
    let _ = window.eval("location.reload()");
}

/// No dedicated settings *route* exists to deep-link to (account settings is
/// a modal toggled by local component state, not a URL — see
/// `apps/web/src/components/RoomList.tsx`), so this reaches for the same
/// button a user's click would hit: `aria-label="打开账号设置"` on
/// `RoomList.tsx`'s `.sidebar-user` button. Pure runtime DOM query from the
/// shell side — no web file touched — but it is coupled to that markup and
/// will silently no-op if the label ever changes on the web side.
fn open_settings(window: &tauri::WebviewWindow) {
    let _ = window.eval(
        "document.querySelector('[aria-label=\"打开账号设置\"]')?.click()",
    );
}

/// Manual-QA hook, opt-in only (`CREWMIND_DESKTOP_SELFTEST=1 cargo run`/
/// `npm run dev:desktop`), never touched by the normal app path. Exercises
/// the *real* Dock-badge and notification pipelines end to end — same
/// `document.title` mutation → MutationObserver → `invoke()` route the real
/// title watcher script uses, and the same `window.__TAURI__.core.invoke`
/// calls `apps/web/src/native.ts` makes — without needing a click or a real
/// unread message. Left in deliberately (rather than deleted after this
/// session) as a fast way to re-check both bridges after touching this file,
/// since neither has an automated test.
fn run_selftest_if_requested(app: &AppHandle) {
    if std::env::var("CREWMIND_DESKTOP_SELFTEST").is_err() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };
        // 0) Isolate the badge mechanism itself from the JS bridge: set it
        //    directly from Rust first, no eval/invoke involved. If this
        //    doesn't show up either, the problem is set_badge_count on this
        //    machine/dock-tile, not the title-watcher script.
        let direct_result = window.set_badge_count(Some(9));
        eprintln!("[selftest] direct set_badge_count(9) -> {direct_result:?}");

        std::thread::sleep(std::time::Duration::from_secs(2));

        // 1) Dock badge: simulate what favicon.ts does when unread > 0.
        let _ = window.eval("document.title = '(3) Crewmind'");

        std::thread::sleep(std::time::Duration::from_secs(2));
        // 2) Plain Web Notification API, tried first — this is what
        //    notifications.ts already does in a browser tab. Whether this
        //    actually produces an OS banner inside the Tauri/WKWebView shell
        //    is exactly the thing that needed empirical testing (can't be
        //    known from docs alone). Distinct title from step 3 below so the
        //    two are distinguishable in Notification Center.
        let _ = window.eval(
            "(function () { \
               if (typeof Notification === 'undefined') return; \
               Notification.requestPermission().then(function (perm) { \
                 if (perm === 'granted') { \
                   new Notification('Crewmind 自测 · Web Notification API', { \
                     body: '如果这条出现了，说明纯 Web API 在这个壳里能用，native.ts 分支就不必要。' \
                   }); \
                 } \
               }); \
             })();",
        );

        std::thread::sleep(std::time::Duration::from_secs(2));
        // 3) Native bridge: request permission, then send one local test
        //    notification through the exact IPC path native.ts uses. Not a
        //    real message — purely a locally constructed test string.
        //    Repeats every 15s for 10 minutes (manual QA, not CI, so nothing
        //    is watching a fixed clock) so a banner is reliably catchable in
        //    a screenshot taken at an arbitrary later moment — bounded so a
        //    stray `CREWMIND_DESKTOP_SELFTEST=1` left set doesn't spam
        //    notifications for the app's entire lifetime.
        for _ in 0..40 {
            let _ = window.eval(
                "window.__TAURI__.core.invoke('request_notification_permission').finally(function () { \
                   return window.__TAURI__.core.invoke('send_notification', { \
                     title: 'Crewmind 自测 · native.ts 桥接', \
                     body: '桌面壳自测：这不是真实消息。' \
                   }); \
                 });",
            );
            std::thread::sleep(std::time::Duration::from_secs(15));
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            set_unread_badge,
            send_notification,
            request_notification_permission
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let target_url = resolve_target_url(&handle);

            // Local bootstrap page, not WebviewUrl::External(target_url) — see
            // target_url_init_script's doc comment for why. The page reads
            // window.__CREWMIND_TARGET_URL (set below) and navigates itself
            // once its own reachability probe succeeds.
            WebviewWindowBuilder::new(&handle, MAIN_WINDOW_LABEL, WebviewUrl::App("index.html".into()))
                .title("Crewmind")
                .inner_size(1280.0, 860.0)
                .min_inner_size(960.0, 640.0)
                .initialization_script(target_url_init_script(&target_url))
                .initialization_script(TITLE_WATCHER_SCRIPT)
                .build()?;

            let menu = build_menu(&handle)?;
            app.set_menu(menu)?;

            run_selftest_if_requested(&handle);

            Ok(())
        })
        .on_menu_event(|app, event| {
            let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
                return;
            };
            match event.id().as_ref() {
                "search" => forward_search_shortcut(&window),
                "reload" => reload_page(&window),
                "settings" => open_settings(&window),
                _ => {}
            }
        })
        .on_window_event(|window, event| {
            // IM convention (per the task): closing the window hides it
            // instead of quitting the app — same as Slack/WeChat/etc. A Dock
            // icon click (`RunEvent::Reopen`, handled below) brings it back.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Reopen { .. } = event {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = window.show();
                    let _ = window.set_focus();
                } else {
                    // Window was never created (shouldn't happen — setup()
                    // always creates it — but don't leave the app with no
                    // way back if it somehow was). Same local-bootstrap-page
                    // approach as setup() above, not WebviewUrl::External.
                    let target_url = resolve_target_url(app);
                    let _ = WebviewWindowBuilder::new(app, MAIN_WINDOW_LABEL, WebviewUrl::App("index.html".into()))
                        .title("Crewmind")
                        .inner_size(1280.0, 860.0)
                        .min_inner_size(960.0, 640.0)
                        .initialization_script(target_url_init_script(&target_url))
                        .initialization_script(TITLE_WATCHER_SCRIPT)
                        .build();
                }
            }
        });
}
