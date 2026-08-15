import React, { useEffect, useRef, useState } from 'react'
import type { ConflictChoice } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import {
  conflictRemainingMs,
  conflictTotalMs,
  notify,
  pauseConflictTimer,
  resumeConflictTimer,
  type ConflictTimerState,
} from '../notifications'
import '../styles/conflictDialog.css'

const CHOICES: Array<{ choice: ConflictChoice; label: string; hint?: string; danger?: boolean }> = [
  { choice: 'queue', label: '排队执行' },
  { choice: 'merge', label: '合并进当前任务', hint: '会中断当前运行并带着上下文重跑' },
  { choice: 'replace', label: '取消当前，改做我的', danger: true },
]

/**
 * Pops up when this user is asked to resolve a conflict_prompt (their new
 * thread instruction collided with a task that's already running). Anyone
 * else in the room only sees a lightweight hint inline in the task card —
 * see TaskCard's conflict-hint rendering.
 *
 * The countdown shown here is a CLIENT-side display only. The server's own
 * 15s default-to-queue timer (see tasks/scheduler.ts) always keeps running
 * underneath — this component just decides how to *display* time passing so
 * a user who tabbed away isn't silently defaulted without ever seeing the
 * question. While the tab is hidden the display freezes and a notification
 * fires; on return it's given a full fresh countdown. If the server's real
 * timer already fired while the tab was hidden, the `conflict_resolved`
 * event will make the conflict disappear regardless — that path is handled
 * by showing a brief "this got resolved without you" toast instead of just
 * yanking the modal away.
 */
export default function ConflictDialog(): React.ReactElement | null {
  const { state, actions } = useApp()
  const conflict = state.activeConflicts[0] ?? null
  const [now, setNow] = useState(() => Date.now())
  const [timer, setTimer] = useState<ConflictTimerState | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const shownPromptIdRef = useRef<string | null>(null)
  const noticeTrackedPromptIdRef = useRef<string | null>(null)

  // (Re)start the local timer whenever a NEW conflict becomes the one shown
  // (a fresh conflict_prompt, or the previous one cleared and another took
  // its place).
  useEffect(() => {
    if (!conflict) {
      shownPromptIdRef.current = null
      setTimer(null)
      return
    }
    if (shownPromptIdRef.current !== conflict.promptId) {
      shownPromptIdRef.current = conflict.promptId
      setTimer({ paused: false, visualExpiresAt: conflict.expiresAt, frozenRemainingMs: null })
    }
  }, [conflict])

  useEffect(() => {
    if (!conflict) return
    const interval = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(interval)
  }, [conflict?.promptId])

  // Pause on hide (with a notification so the question isn't missed), give a
  // full fresh countdown back on return.
  useEffect(() => {
    if (!conflict) return
    function handleVisibility(): void {
      if (!conflict) return
      setTimer((prev) => {
        const base = prev ?? { paused: false, visualExpiresAt: conflict.expiresAt, frozenRemainingMs: null }
        if (document.hidden) {
          if (base.paused) return base
          notify({
            title: '有冲突等待你决定',
            body: conflict.newPrompt,
            tag: `conflict-${conflict.promptId}`,
          })
          return pauseConflictTimer(base, Date.now())
        }
        if (!base.paused) return base
        const totalMs = conflictTotalMs(conflict.createdAt, conflict.expiresAt)
        return resumeConflictTimer(base, Date.now(), totalMs)
      })
    }
    document.addEventListener('visibilitychange', handleVisibility)
    if (document.hidden) handleVisibility()
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [conflict?.promptId])

  // If the conflict we were showing disappeared because the SERVER resolved
  // it (default timeout, or — in principle — another route) rather than
  // because we clicked a choice ourselves, say so instead of leaving a dead
  // modal or silently vanishing.
  useEffect(() => {
    const currentId = conflict?.promptId ?? null
    const prevId = noticeTrackedPromptIdRef.current
    if (prevId && prevId !== currentId) {
      const info = state.resolvedConflictInfo[prevId]
      if (info) {
        setNotice(info.resolvedBy ? `已被 ${info.resolvedBy} 处理` : '已按默认排队处理')
        actions.clearResolvedConflictInfo(prevId)
        const timeout = setTimeout(() => setNotice(null), 2500)
        noticeTrackedPromptIdRef.current = currentId
        return () => clearTimeout(timeout)
      }
    }
    noticeTrackedPromptIdRef.current = currentId
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflict?.promptId, state.resolvedConflictInfo])

  const paused = timer?.paused ?? false
  const remainingMs = conflict && timer ? conflictRemainingMs(timer, now) : 0
  const totalMs = conflict ? conflictTotalMs(conflict.createdAt, conflict.expiresAt) : 1
  const expired = conflict !== null && !paused && remainingMs <= 0

  useEffect(() => {
    if (!expired || !conflict) return
    const promptId = conflict.promptId
    const timeout = setTimeout(() => actions.dismissConflict(promptId), 1600)
    return () => clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired, conflict?.promptId])

  if (!conflict && !notice) return null

  const pct = Math.max(0, Math.min(100, Math.round((remainingMs / totalMs) * 100)))

  function handleChoice(choice: ConflictChoice): void {
    if (!conflict) return
    actions.resolveConflict(conflict.promptId, choice)
  }

  return (
    <>
      {notice && (
        <div className="conflict-dialog-toast" role="status">
          {notice}
        </div>
      )}

      {conflict && (
        <div className="conflict-dialog-overlay">
          <div className="conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-dialog-title">
            <div className="conflict-dialog-title" id="conflict-dialog-title">
              指令冲突，需要你决定
            </div>

            <div className="conflict-dialog-row">
              <span className="conflict-dialog-row-label">正在执行</span>
              <p className="conflict-dialog-row-text">{conflict.runningPrompt}</p>
            </div>
            <div className="conflict-dialog-row">
              <span className="conflict-dialog-row-label">你的新指令</span>
              <p className="conflict-dialog-row-text conflict-dialog-row-text-new">{conflict.newPrompt}</p>
            </div>

            {expired ? (
              <div className="conflict-dialog-expired">已超时，已默认排队处理</div>
            ) : (
              <>
                <div className="conflict-dialog-actions">
                  {CHOICES.map((c) => (
                    <div className="conflict-dialog-choice" key={c.choice}>
                      <button
                        type="button"
                        className={`conflict-dialog-btn${c.danger ? ' conflict-dialog-btn-danger' : ''}`}
                        onClick={() => handleChoice(c.choice)}
                      >
                        {c.label}
                      </button>
                      {c.hint && <span className="conflict-dialog-hint">{c.hint}</span>}
                    </div>
                  ))}
                </div>
                <div className={`conflict-dialog-timer-status${paused ? ' conflict-dialog-timer-status-paused' : ''}`}>
                  {paused ? '已暂停（你不在时不会自动决定）' : '倒计时中'}
                </div>
                <div className="conflict-dialog-countdown">
                  <div className="conflict-dialog-countdown-bar" style={{ width: `${pct}%` }} />
                </div>
                <div className="conflict-dialog-countdown-label">
                  {paused
                    ? `离开前还剩 ${Math.ceil(remainingMs / 1000)} 秒`
                    : `${Math.ceil(remainingMs / 1000)} 秒后自动排队`}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
