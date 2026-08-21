// Browser notification helpers for Crewmind.
//
// Two concerns live here:
//  1. A thin wrapper around the Notification API — request permission once,
//     never nag after a decline, dedupe via `tag`.
//  2. Pure helpers for deciding WHEN to notify and for the conflict dialog's
//     pause/resume countdown math. Both are plain functions (no DOM, no
//     React, no CSS imports) so they can be unit-tested with a bare `tsx`
//     run instead of a full browser/component harness.
//
// Desktop shell branch (apps/desktop, see native.ts's header for why): when
// running inside the Tauri shell, permission requests and notifications also
// go through native.ts's bridge into the shell's own native command, in
// *addition* to the plain Web Notification API path below. Both are
// fire-and-forget, so this can't double-prompt the user, and worst case is a
// harmless double banner rather than a silently missed one.

import { isTauri, tauriEnsurePermission, tauriNotify } from './native'

let permissionRequested = false

/** Requests Notification permission once. Silent no-op after a decline (never re-prompts) or in environments without the API. */
export function ensurePermission(): void {
  if (isTauri()) tauriEnsurePermission()
  if (typeof Notification === 'undefined') return
  if (Notification.permission !== 'default') return
  if (permissionRequested) return
  permissionRequested = true
  void Notification.requestPermission()
}

export interface NotifyOptions {
  title: string
  body?: string
  /** Notifications sharing a tag replace one another instead of stacking — used to stop same-room chatter from spamming the notification tray. */
  tag?: string
  /** Called on click, after the window has already been focused. */
  onClick?: () => void
}

/** Fires a browser notification if permission was already granted. Never prompts (see `ensurePermission`). */
export function notify(opts: NotifyOptions): void {
  // No permission gate here (unlike the Notification branch below): the
  // native command does its own OS-level permission handling on the Rust
  // side, and firing it is a harmless no-op outside the desktop shell.
  if (isTauri()) tauriNotify(opts.title, opts.body)

  if (typeof Notification === 'undefined') return
  if (Notification.permission !== 'granted') return
  try {
    const n = new Notification(opts.title, { body: opts.body, tag: opts.tag })
    n.onclick = () => {
      window.focus()
      opts.onClick?.()
      n.close()
    }
  } catch {
    // The Notification constructor can throw in restrictive contexts
    // (e.g. some in-app webviews); a missed notification is not worth a crash.
  }
}

// ---------------------------------------------------------------------------
// When to notify
// ---------------------------------------------------------------------------

/**
 * A notification is only worth interrupting the user for when they are not
 * already looking at the thing that changed: either the whole page is
 * backgrounded, or the event belongs to a room other than the one currently
 * open. Used for @mentions, my-task-done/failed, and conflicts awaiting me.
 *
 * `muted` is the room-prefs "免打扰" flag (Wave A3/A4, 2026-08-21 — see
 * protocol.ts GET/PUT /api/me/room-prefs comment: "muted：不弹通知"). A
 * muted room never pops a notification regardless of visibility, so this is
 * checked first and short-circuits everything else. Defaults to `false` at
 * call sites so existing callers that don't know about room prefs are
 * unaffected.
 */
export function shouldNotify(params: {
  pageHidden: boolean
  eventRoomId: string
  currentRoomId: string | null
  muted?: boolean
}): boolean {
  if (params.muted) return false
  return params.pageHidden || params.eventRoomId !== params.currentRoomId
}

/** Simple case-insensitive substring match — good enough for "@my name" detection without a real mention syntax. */
export function textMentionsUser(text: string, userName: string): boolean {
  if (!userName) return false
  return text.toLowerCase().includes(userName.toLowerCase())
}

/**
 * @我 判定的双轨口子（Wave B, 2026-08-22）：新消息带结构化 `mentions`
 * （Composer 的 @ 选择器绑定的确定 userId 集合，见 protocol.ts ChatMessage.
 * mentions 注释）——只信这个字段，`all` 命中任何人类成员。老消息没有这个
 * 字段（历史子串推断结果不迁移、不回溯）—— 退回原来的显示名子串匹配，
 * 三处调用点（ADD_MESSAGE reducer / 实时提示音 / Timeline 气泡高亮）
 * 共用同一份判定，不能各写各的。
 */
export function messageMentionsUser(
  message: { mentions?: { userIds?: string[]; all?: boolean }; text: string },
  userId: string,
  userName: string,
): boolean {
  if (message.mentions) {
    return message.mentions.all === true || (message.mentions.userIds?.includes(userId) ?? false)
  }
  return textMentionsUser(message.text, userName)
}

/**
 * 免打扰生效面之一：静音房间不响 @ 提示音（协议："muted：...不响 @ 提示音"）。
 * 提示音本身的开关/节流在 mentionSound.ts；这里只回答"这个房间此刻该不该响"。
 */
export function shouldPlayMentionChime(params: { muted: boolean }): boolean {
  return !params.muted
}

// ---------------------------------------------------------------------------
// Conflict dialog countdown: pause while the tab is hidden, give a full
// fresh countdown back on return. The server's own 15s default-to-queue
// timer is untouched by any of this — it is purely a client-side display.
// ---------------------------------------------------------------------------

export interface ConflictTimerState {
  paused: boolean
  /** Deadline the visible countdown counts down to. Pushed forward on resume. */
  visualExpiresAt: number
  /** Remaining ms captured at the moment of pausing; null while running. */
  frozenRemainingMs: number | null
}

export function conflictTotalMs(createdAt: number, expiresAt: number): number {
  return Math.max(1, expiresAt - createdAt)
}

export function pauseConflictTimer(state: ConflictTimerState, now: number): ConflictTimerState {
  if (state.paused) return state
  return { ...state, paused: true, frozenRemainingMs: Math.max(0, state.visualExpiresAt - now) }
}

/** Resuming grants a full fresh countdown (`totalMs`) starting from `now`, per the "give it back the full duration" requirement. */
export function resumeConflictTimer(state: ConflictTimerState, now: number, totalMs: number): ConflictTimerState {
  if (!state.paused) return state
  return { paused: false, visualExpiresAt: now + totalMs, frozenRemainingMs: null }
}

export function conflictRemainingMs(state: ConflictTimerState, now: number): number {
  return state.paused ? (state.frozenRemainingMs ?? 0) : Math.max(0, state.visualExpiresAt - now)
}
