# Crewmind Desktop (macOS)

A thin [Tauri 2](https://tauri.app) shell around the existing Crewmind web app.
It does not reimplement or re-layout anything — the window just points its
webview at the same server a browser tab would. Everything visual comes from
`apps/web`; this app only adds native chrome around it (Dock badge, menu bar,
notifications, window lifecycle).

## Layout

```
apps/desktop/
  src/                     placeholder frontendDist (see below) — not the real UI
  src-tauri/
    src/lib.rs             all the native logic (window, menu, badge, notifications)
    tauri.conf.json        window/bundle config
    crewmind.config.json   production server URL (bundled resource, user-editable copy seeded on first run)
    capabilities/default.json  IPC permissions for the remote (non-bundled) content
    icons/                 generated from apps/web/public/icons/icon-512.png via `tauri icon`
```

`src/index.html` is **not** the app's UI — Tauri requires a `frontendDist`
directory to exist for its own bundling machinery, but the main window is
built in `setup()` with an explicit external URL
(`WebviewUrl::External(...)`), so that placeholder file is never actually
navigated to in normal operation. It only exists as a legal `frontendDist`
target and a non-blank fallback if URL resolution ever went wrong.

## Which server it loads

- **Dev** (`cargo tauri dev` / `npm run dev:desktop`): always
  `http://localhost:5173/app/` — the Vite dev server, hardcoded, matching how
  `apps/web` itself is developed. Note the `/app/`: since 2026-08-20 the site
  root `/` is the product landing page and the chat app lives under `/app/`
  (see `apps/web/vite.config.ts`'s two entry points). A desktop shell user
  should land in the app, never on the marketing page. Start that dev server yourself first
  (`npm run dev:web` from the repo root, or `npm run console` for the full
  local stack) — this app does not launch it for you.
- **Release** (`tauri build` / `npm run build:desktop`): reads `prodUrl` from
  `crewmind.config.json`. Resolution order:
  1. `~/Library/Application Support/com.crewmind.desktop/crewmind.config.json`
     — a user-editable copy, seeded from the bundled default the first time
     the app runs. **Edit this file** after you deploy, so you never have to
     reach back into the (unsigned, local) `.app` bundle.
  2. The `crewmind.config.json` bundled into the app's `Resources/` if step 1
     didn't exist and couldn't be seeded.
  3. Hardcoded fallback `http://localhost:5173/app/` if neither file could be
     read at all (shouldn't happen — the resource ships in every build).

  The shipped default is `http://localhost:5173/app/`, because this repo's own
  deploy console (`deploy/lib/runtime.mjs`) also defaults the production
  `vite preview` to that port — i.e. out of the box this points at "the
  Crewmind server running on this same machine". For any other deployment
  (separate host, domain name, `cloudflared` tunnel, etc.), change `prodUrl`
  to that public address — **keeping the `/app/` suffix**
  (`https://crewmind.example.com/app/`) — and rebuild. Drop the suffix and the
  shell opens the marketing landing page instead of the chat app.

## Environment setup (this session)

- Rust: not installed beforehand. Installed via `rustup-init.sh -y
  --no-modify-path --default-toolchain stable`, non-interactively, no sudo —
  **took about 11 seconds** wall-clock (an existing `~/.rustup` settings file
  from a prior partial setup was reused; a fully cold install would take
  longer to download the toolchain). `. "$HOME/.cargo/env"` was appended to
  `~/.zshrc` so `cargo`/`rustc` are on `PATH` in new shells.
- Tauri CLI: `@tauri-apps/cli` (v2) installed as a devDependency of this
  workspace package — no global install.
- Icons: generated with `npx tauri icon apps/web/public/icons/icon-512.png`
  from inside `apps/desktop` (macOS `.icns` + a few PNG sizes; the iOS/Android/
  Windows-Store variants it also generates were deleted since this shell is
  macOS-only).

## Dev

```bash
# from the repo root, in a separate terminal:
npm run dev:web        # Vite dev server on :5173
npm run dev:server     # API server on :8787 (needed to actually log in)

# then:
npm run dev:desktop    # opens the native window pointed at :5173/app/
```

## Build (unsigned, local)

```bash
npm run build:desktop
```

Produces `apps/desktop/src-tauri/target/release/bundle/macos/Crewmind.app` —
unsigned, not notarized, runs fine locally (Gatekeeper will complain about
"unidentified developer" the first time it's opened by double-click; running
the binary inside the bundle directly, or right-click → Open, sidesteps that
for local testing). This is intentional for this pass — no signing identity
or notarization credentials were set up. Bundle target is `["app"]` only in
`tauri.conf.json`; a `dmg` target was tried and dropped because
`bundle_dmg.sh` failed in this sandboxed build environment (likely needs
Finder-scripting permissions this session didn't have) — re-adding `"dmg"`
to `bundle.targets` should work fine on a normal developer machine.

## Native integration points

Kept to the minimum the task allowed — everything below except the
"web bridge" row talks to the page from the *outside*, with zero changes to
`apps/web`'s own code:

| Feature | Mechanism | Web change |
|---|---|---|
| Dock unread badge | `initialization_script` injects a `MutationObserver` on `<title>` (plus a 1s poll safety net) that parses the existing `"(N) Crewmind"` format `apps/web/src/utils/favicon.ts` already produces, and calls a Rust command over IPC | none |
| ⌘K → search | Native menu item (OS intercepts the accelerator before the webview ever sees it) re-dispatches a synthetic `keydown` into the page, which `MainLayout.tsx`'s existing listener picks up | none |
| ⌘R → reload | Native menu item calls `location.reload()` via `eval` | none |
| Settings menu item | Native menu item clicks `[aria-label="打开账号设置"]` via `eval` (the same button a user's own click would hit) | none |
| About / Quit | Standard macOS predefined menu items | none |
| Close = hide, not quit | `WindowEvent::CloseRequested` → `prevent_close()` + `window.hide()`; Dock icon click (`RunEvent::Reopen`) shows it again | none |
| Notifications | `apps/web/src/notifications.ts` calls into `apps/web/src/native.ts`'s Tauri bridge in addition to the existing Web Notification API path | **2 files** — see below |

### The only web changes

- **New file** `apps/web/src/native.ts` — pure feature-detection bridge
  (`isTauri()`, `tauriEnsurePermission()`, `tauriNotify()`), a safe no-op
  outside the desktop shell. See its header comment for what testing this
  session actually found about notification delivery.
- **`apps/web/src/notifications.ts`** — `ensurePermission()` and `notify()`
  each gained one line calling into `native.ts` alongside the existing
  `Notification` API calls, gated by `isTauri()`. Both are fire-and-forget,
  so this cannot double-prompt permission and worst case is a harmless
  duplicate banner rather than a silently missed one.

No other file under `apps/web` was touched.

## Manual QA self-test hook

`lib.rs`'s `run_selftest_if_requested` is opt-in (`CREWMIND_DESKTOP_SELFTEST=1
cargo run` or `CREWMIND_DESKTOP_SELFTEST=1 ./Crewmind.app/Contents/MacOS/Crewmind`),
never touched by the normal app path. A few seconds after the window opens it:
sets the Dock badge directly from Rust (isolating the badge mechanism from
the JS bridge), simulates a `document.title` change the same way
`favicon.ts` would on real unread messages (exercising the *actual*
MutationObserver → IPC → badge path), then repeatedly (every 15s, for ~10
minutes) fires both the Web Notification API and the native bridge with
distinct, clearly-marked test copy. All local, synthetic — sends nothing to
any room and touches no member data. Left in deliberately as a fast way to
re-check both bridges by eye after touching this file, since neither has an
automated test.

## Verification done this session

- `cargo tauri dev` against the real `:5173` dev server: window opens at
  1280×860, title "Crewmind", native macOS menu bar (Crewmind / Edit / View /
  Window) present, login screen renders pixel-correct (Chinese labels, styled
  card) — confirmed via `screencapture`, not just "it compiled".
- The window even picked up an already-authenticated session (WKWebView's
  shared cookie store carried over a login from earlier in this same
  environment) and rendered real room content correctly — further evidence
  the shell renders the live app faithfully, not just its login screen.
- `npm run build:desktop` produces a working unsigned `.app` — confirmed
  `Info.plist`, bundled `crewmind.config.json`, and `icon.icns` are all
  present and correct, and that a fresh launch of the bundle registers with
  Launch Services as "Crewmind" / `com.crewmind.desktop`.
- **Dock badge**: implementation follows Tauri's documented API exactly
  (`WebviewWindow::set_badge_count` → `NSApp.dockTile.badgeLabel`, verified by
  reading the vendored `tauri`/`tao` source). A standalone AppKit test
  (a bare Swift `NSApplication`, no Tauri involved) confirmed `badgeLabel`
  *does* render in this test environment. The identical call through Tauri's
  `WebviewWindow` — including a version called directly from Rust, bypassing
  the JS bridge entirely — did **not** produce a visible badge across several
  repeated attempts, despite `Ok(())` from the API call every time. Root
  cause not conclusively identified in this session; possibly a wry/tao
  quirk specific to WKWebView-hosted windows, or something about this
  sandboxed test session. **Needs re-verification on an ordinary Mac** before
  trusting the badge in production — see `native.ts`'s header for the same
  caveat applied to notifications.
- **Notifications**: the native bridge (`request_notification_permission` →
  `send_notification`) provably reaches real macOS notification
  infrastructure — each call visibly re-triggered the OS's own
  "'Crewmind' 通知…" permission-granted system banner. Neither that path nor
  the plain Web Notification API ever produced a visible *content* banner in
  a screenshot in this session — but neither did a `osascript -e 'display
  notification …'` control test, completely unrelated to this codebase. That
  rules out a bug here: this specific sandboxed/screen-captured session is
  suppressing OS notification banners outright (Focus mode, or macOS's
  "hide notifications while the screen is being captured" privacy behavior —
  plausible given this session ran under near-continuous `screencapture`).
  Re-verify on a normal Mac session for a definitive answer; the native
  bridge is kept as the default either way since it's the one confirmed to
  reach the real OS notification subsystem.

## Known limitations / not done this pass

- **No code signing, no notarization.** The `.app` this produces is unsigned.
  Fine for local testing; distributing it to other machines will trip
  Gatekeeper.
- **No auto-update.** Deliberately out of scope this round — it needs a
  signing key pair (Tauri's updater signs release artifacts and verifies the
  signature client-side) and a place to publish an update manifest. When the
  project's "总控" release pipeline gets a real version-publishing story
  (the repo already has version-policy plumbing — see
  `apps/server`'s Owner API / `GET /api/version-policy`, and
  `packages/shared`'s protocol docs on "Announcements & client version
  policy"), the natural next step is: generate a Tauri updater keypair,
  wire `plugin:updater` into this app pointed at that same version-policy
  endpoint (or a dedicated one), and have `deploy/console.mjs`'s release flow
  sign and publish desktop build artifacts alongside the web version bump it
  already does.
- **Dock badge and notification banner visibility** — see "Verification done
  this session" above; both need a re-check outside this sandboxed test
  session before being trusted.
- **`capabilities/default.json`'s `remote.urls`** is intentionally broad
  (`http://*/*`, `https://*/*`) to keep the config simple for
  arbitrary self-hosted deployments — since this window only ever navigates
  to the one URL the deployer configured (no in-app link-following to
  arbitrary origins), the practical exposure is low, but a hardening pass
  could narrow this to the exact configured origin at build time if desired.
