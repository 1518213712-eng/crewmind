# Crewmind 总控 (console desktop shell, macOS)

A thin [Tauri 2](https://tauri.app) shell around `deploy/console.mjs`, the
existing zero-dependency local web console for deploying/running Crewmind.
It does not reimplement any of the console's UI or logic — on launch it
spawns `node deploy/console.mjs` itself and points a plain window at
`http://127.0.0.1:<port>/`, the same page you'd get by running
`npm run console` / double-clicking `deploy/Crewmind 控制台.command` and
opening that URL in a browser tab.

Sibling of `apps/desktop` (the chat-client shell) — same "thin wrapper,
don't duplicate the web app" philosophy — but this shell additionally owns
the console.mjs child process's lifecycle (spawn on launch, kill on quit),
which the client shell has no equivalent of.

## Layout

```
apps/console-desktop/
  src/                     placeholder frontendDist (see apps/desktop's README for why this pattern exists) — not the real UI
  src-tauri/
    src/lib.rs             all the logic: PATH widening, node discovery, repo-root
                            resolution, spawning/killing console.mjs, the window
    tauri.conf.json         window/bundle config
    capabilities/default.json  IPC permissions (minimal — the console page has
                            zero Tauri awareness, no invoke() calls at all)
    icons/                  purple/gear variant of the client app's wheel icon
                            (generated via `tauri icon` from a custom PNG, same
                            as apps/desktop's own icon generation)
```

## Why this shell exists (not just "double-click the .command file")

`deploy/Crewmind 控制台.command` already solves "double-click to start the
console" for a `.command` file living inside the repo. This `.app` solves the
same problem for something that can be **built once and moved anywhere** —
a proper Dock-able application, distinct purple/gear icon so it doesn't get
confused with the Crewmind client, and a window instead of a Terminal tab.
That portability is exactly what introduces the two problems below that a
`.command` file (which always runs from inside the repo, inheriting whatever
PATH the launching shell had) doesn't have.

## PATH

A `.app` launched by LaunchServices (double-click, or `open`) gets a minimal
PATH — no Homebrew, no nvm — regardless of what's in your shell profile.
`deploy/Crewmind 控制台.command` already solved this for the double-click
`.command` path by widening PATH with the usual suspects
(`/opt/homebrew/bin`, `/usr/local/bin`, nvm's `current` and latest-installed
version) before `exec node console.mjs`. `widened_path()` in `lib.rs`
reproduces that exact same candidate list and order.

**This is the only place PATH needed widening.** Once `node deploy/console.mjs`
is spawned with the widened PATH as `process.env.PATH`, every downstream
`spawn()`/`execFile()` call anywhere in `deploy/lib/*.mjs` inherits it for
free — none of them override `env` with something PATH-less. They either pass
`opts.env ?? process.env` (`exec.mjs`'s `spawnStream`, used for `npm install`,
`npm run build`, all `docker compose ...` calls), spread `...process.env`
(`runtime.mjs`'s `startServer`), pass `process.env` directly (`startWeb`,
`startTunnel`), or omit `env` entirely (`platform.mjs`'s `execFile` calls for
`docker`/`which` — node defaults that to the current process's env). I read
every `spawn`/`execFile`/`spawnStream`/`startDaemon` call site in
`deploy/lib/` to confirm this before deciding **not** to touch any of those
files — a single widen at the top of the tree was sufficient, so the CLI/
`.command` code path is completely unmodified and unaffected by this app's
existence.

## Repo root

`deploy/lib/paths.mjs` derives `REPO_ROOT` from its own file's location on
disk — true for the `.command`/CLI path (it lives inside `deploy/`, next to
the repo) but not for this `.app`, which can be copied and double-clicked
from anywhere. Resolution order (`resolve_repo_root()` in `lib.rs`):

1. `CREWMIND_REPO_ROOT` env var — override for dev/testing, or a wrapper
   script that already knows the path.
2. A path remembered from a previous run
   (`~/Library/Application Support/com.crewmind.console/config.json`).
3. **First run only:** a native `osascript choose folder` dialog asking you
   to locate the Crewmind checkout (validated by checking for
   `deploy/console.mjs` inside it), then persisted to that config file for
   next time. Re-prompts (up to 3 tries) if the chosen folder doesn't
   validate.

A picker persisted to Application Support was chosen over baking the path
into a bundled resource at build time (the way the client shell's
`crewmind.config.json` bakes in a *server URL*) because the two aren't
analogous: a server URL is a stable fact decided once at deploy time, but a
repo checkout can move — a build produced on one machine and copied to
another, or the folder renamed/relocated later — and a path baked in at
`cargo tauri build` time would silently go stale with no way to fix it short
of rebuilding. A picker asks fresh (once, then remembers) on the machine
actually running the app.

## Startup sequence

1. Resolve the console port — `CREWMIND_CONSOLE_PORT` env var if set, else
   the fixed default `4321`.
2. Check whether that port already has a listener. If so, **attach to it
   instead of spawning a second copy** (per spec) — no child process is
   tracked, so quitting this shell later won't touch whatever's already
   running there.
3. Otherwise: widen PATH, find + version-check `node` (>= 20, same floor as
   the `.command` script), resolve the repo root, then spawn
   `node deploy/console.mjs` with `CREWMIND_CONSOLE_NO_OPEN=1` (so it doesn't
   also try to open a browser tab) and `CREWMIND_CONSOLE_PORT=<port>`, cwd set
   to the repo root, stdout/stderr appended to
   `~/Library/Logs/com.crewmind.console/console.mjs.log`.
4. Poll `127.0.0.1:<port>` until it answers (25s timeout), then open the
   window pointed at it.
5. Any failure along the way (`no node`, `node too old`, `no repo root
   chosen`, `spawn failed`, `startup timeout`) shows a native alert
   (`osascript display dialog`) with the same guidance text
   `Crewmind 控制台.command` gives, then quits.

## Shutdown

Closing the window or quitting the app (Cmd+Q, Dock menu, etc.) exits the
whole process; on exit, **if and only if this instance spawned
console.mjs itself**, it's killed. An attached-to (not spawned) instance is
left running. Note this only kills `console.mjs` itself, not any production
server/web preview *it* started — those are independent detached daemons
managed by their own pidfiles (`deploy/run/*.pid`), exactly like when you run
the console from a terminal and Ctrl-C it. Use the console's own "停止"
button (or `POST /api/stop`) to actually stop a running server/web.

## Icon

Reuses the client app's ship's-wheel line art, redrawn reversed (white wheel
on a deep purple background instead of dark-on-pale-lavender) with a small
white gear badge in the bottom-right corner, so the two apps are easy to
tell apart at a glance (Dock, Cmd+Tab, Finder). Generated from a PIL script
into a 1024×1024 master PNG, then run through `tauri icon` the same way
`apps/desktop`'s icon set was — iOS/Android/Windows-Store variants it also
generates were deleted since this shell is macOS-only, same as that app.

## Dev

```bash
# from the repo root
npm run dev:console-app
```

Dev mode uses the same `setup()` logic as release (there's no separate dev
URL to hardcode the way `apps/desktop` hardcodes `:5173` for dev — this
shell's entire job *is* finding/starting the right URL at runtime). Useful
overrides while iterating:

```bash
CREWMIND_CONSOLE_PORT=4322 CREWMIND_REPO_ROOT=/path/to/Crewmind npm run dev:console-app
```

## Build (unsigned, local)

```bash
npm run build:console-app
```

Produces
`apps/console-desktop/src-tauri/target/release/bundle/macos/Crewmind 总控.app`
— unsigned, not notarized, same as `apps/desktop`'s build. Bundle target is
`["app"]` only (no `dmg` — that's handled elsewhere, one dmg-packaging pass
for both desktop apps together).

## Verification done this session

- `cargo build` (debug): clean, no warnings.
- Ran the debug binary directly with `CREWMIND_REPO_ROOT` and a test port:
  found the real system `node`, spawned `deploy/console.mjs`, port came up
  and served the real console page (`<title>Crewmind 总控</title>` — that's
  actually `deploy/lib/page.mjs`'s own title, unrelated to Tauri; confirms
  the real console rendered, not a stub).
- Built the release `.app`, launched it with **`open`** (the literal
  double-click-equivalent path the task asked for), with a repo-root config
  pre-seeded in Application Support (simulating "second launch" — see below
  for what wasn't covered): node discovery, spawn, and port-ready all worked
  identically to the debug run, confirming the built bundle isn't relying on
  anything only present in a `cargo` dev environment.
- **Already-running-instance attach**: started `deploy/console.mjs` manually
  on port 4321, then opened the `.app` — confirmed via `ps` that no second
  `console.mjs` was spawned, and after quitting the shell the manually-started
  instance was still alive (not killed) — the "not ours, don't touch it"
  contract holds.
- **Kill-on-exit**: opened the `.app` (this time letting it spawn its own
  console.mjs), then quit via `osascript -e 'tell application id
  "com.crewmind.console" to quit'` (the same Apple Event Cmd+Q/Dock-quit
  sends — not a raw `kill`, which bypasses Tauri's event loop and proves
  nothing about the real quit path). Confirmed both the shell process and the
  `console.mjs` child it spawned exited.
- **"启动" (start) button, end-to-end, through the built `.app`**: temporarily
  pointed `.env`'s `PORT`/`CREWMIND_WEB_PORT` at unused ports (8788/5180) to
  stay clear of the real dev server on 8787/5173, then drove the exact
  request the button makes — `curl -N http://127.0.0.1:4321/api/start/stream`
  (see `deploy/lib/page.mjs`'s `btnStart` handler: it's a bare
  `new EventSource('/api/start/stream')`, nothing Tauri-specific to fake) —
  and got a clean `done {"ok":true}` after "服务端已启动" → "健康检查通过" →
  "Web 已启动" → "Web 已就绪". Confirmed independently:
  `curl 127.0.0.1:8788/api/auth/bootstrap-status` → real JSON health payload,
  `curl 127.0.0.1:5180/` → 200. Stopped both via `POST /api/stop`, then
  restored `.env` to be byte-identical to the pre-test backup (`diff` clean)
  and re-confirmed the real dev server was still alive and listening on 8787
  throughout/after.
  - **Caveat found during this step, not a bug in this app**: `.env` lives at
    the repo root and is watched broadly — editing it briefly caused an
    *external* dev-server supervisor (a `PORT=8787`-pinned auto-restart loop
    already running before this session, unrelated to this app) to cycle
    through a few restarts. It settled back on its pinned 8787 with no
    lasting effect once `.env` was restored, and was never killed by
    anything in this session — but it's worth knowing that editing the root
    `.env` for testing purposes has a wider blast radius than just this
    console's own processes when something else in the environment is
    watching it.
- **Icon**: verified the generated `.icns` is bundled at
  `Crewmind 总控.app/Contents/Resources/icon.icns` and `Info.plist`'s
  `CFBundleIdentifier`/`CFBundleName`/`CFBundleExecutable` all read as
  expected (`com.crewmind.console` / `Crewmind 总控` / `Crewmind 总控`).

### Not exercised this session

- The interactive first-run folder-picker dialog itself (native `choose
  folder` panel) wasn't clicked through by a human in this sandboxed
  session — the code path was validated by pre-seeding the persisted config
  file it writes to and confirming the app reads it correctly (see
  "already-running-instance" and "kill-on-exit" runs above, both used a
  pre-seeded config), and by reading `choose_folder()`/`resolve_repo_root()`
  closely rather than by driving an actual mouse click on the dialog. Worth
  one real click-through on an ordinary session before distributing this.
- Dock icon / Cmd+Tab visual check of the new purple/gear icon wasn't done
  via a live screenshot in this session (no interactive display access) —
  visually reviewed the rendered 1024×1024 master PNG instead, and confirmed
  the `.icns` file is present and correctly sized/bundled.

## Known limitations / not done this pass

- **No code signing, no notarization** — same as `apps/desktop`. Gatekeeper
  will complain on first open; right-click → Open (or the already-unsigned
  local-build norm this repo uses) sidesteps that.
- **No auto-update** — out of scope, same reasoning as `apps/desktop`'s README.
- `deploy/console.mjs`'s own SSE/stop endpoints have no auth beyond binding
  to `127.0.0.1` — this shell doesn't add any additional protection, same
  trust boundary as running the console from a terminal.
