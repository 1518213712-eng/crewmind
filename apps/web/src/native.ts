// Bridge into the Crewmind desktop shell (apps/desktop, a Tauri wrapper)
// when this page happens to be running inside it. Pure feature detection —
// the web app has zero build-time dependency on Tauri; every export here is
// optional and a safe no-op in a normal browser tab (including during SSR/
// build, where `window` doesn't exist at all).
//
// Why this file exists at all: apps/desktop's Rust side already gets the
// Dock unread badge "for free" by watching `document.title` from the outside
// (see lib.rs's TITLE_WATCHER_SCRIPT) — that one needed zero web change.
// Notifications are the one thing not left as the plain Web Notification API
// (the one notifications.ts already uses for regular browser tabs):
//
//   - In the test environment this shell was built in, NEITHER path produced
//     a visible banner in a screenshot — but neither did a completely
//     independent, Tauri-unrelated `osascript -e 'display notification …'`
//     control test. That control ruling out our own code means the missing
//     banners are that specific sandboxed session suppressing/hiding OS
//     notification UI (Focus mode, or the "hide banners while the screen is
//     being captured" privacy behavior — this session was under constant
//     screenshot-based verification), not a bug here.
//   - What *did* get confirmed: the native path (`request_notification_permission`
//     → `send_notification`, backed by the `tauri-plugin-notification` Rust
//     crate) genuinely reaches macOS's real notification subsystem — each
//     call visibly re-triggered the OS's own "Crewmind 通知…" permission-
//     granted system banner, proof the request lands on a real
//     UNUserNotificationCenter registration, not a stub.
//   - The plain Web Notification API's fate inside a WKWebView embedded by a
//     bare (no custom WKUIDelegate) Tauri/wry host is a known soft spot —
//     WKWebView needs the host app to implement the notification-permission
//     delegate for `new Notification(...)` to ever reach the OS, and nothing
//     in apps/desktop wires that up.
//
// Net effect: routing through the native bridge below is the safer default
// regardless of which way the ambiguous banner test would have broken —
// re-verify on an ordinary (non-sandboxed) Mac if this ever needs re-checking.

declare global {
  interface Window {
    /** Present only inside the Tauri shell (`withGlobalTauri: true` in apps/desktop/src-tauri/tauri.conf.json). */
    __TAURI__?: {
      core: {
        invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>
      }
    }
  }
}

/** True only when this page is running inside the Crewmind desktop shell (apps/desktop), never in a browser tab. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && !!window.__TAURI__
}

/**
 * Tauri-side counterpart to `notifications.ts`'s `ensurePermission()` — same
 * "ask once, fire-and-forget, never throw" contract. No-op outside the
 * desktop shell.
 */
export function tauriEnsurePermission(): void {
  if (!isTauri()) return
  window.__TAURI__!.core.invoke('request_notification_permission').catch(() => {
    // Same stance as notifications.ts: a permission request that fails to
    // even fire isn't worth surfacing to the user.
  })
}

/**
 * Tauri-side counterpart to `notifications.ts`'s `notify()` — same
 * fire-and-forget, never-throw contract. No-op outside the desktop shell.
 */
export function tauriNotify(title: string, body?: string): void {
  if (!isTauri()) return
  window.__TAURI__!.core.invoke('send_notification', { title, body }).catch(() => {
    // A missed notification is not worth crashing over — mirrors
    // notifications.ts's own `notify()` catch-and-swallow.
  })
}
