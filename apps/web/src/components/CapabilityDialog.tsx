/*
 * 管家询问式能力加载（2026-08-16，protocol.ts capability_prompt/resolved）。
 *
 * 管家在派单时发现服务器上已安装、但本群还没启用的技能/MCP 包正好匹配这个
 * 任务 —— 在群里问一次，只弹给被点名的人（askedOfId 本人）。接受 = 该包对
 * 本群**永续启用**（之后所有同事的任务自动可用）并挂进当前任务；超时 =
 * 按「暂不启用」处理 —— 能力永远 opt-in，绝不静默打开。
 *
 * 形态语言完全复用 ConflictDialog（题句 + 纵向选项行 + 倒计时条），连样式
 * 类都直接借 conflictDialog.css 的 —— 两个弹窗是同一种「群里有事等你点头」
 * 的东西，不值得第二套皮。计时的暂停/恢复语义也一致：页面切走就冻结显示并
 * 发通知，回来给一轮全新倒计时；服务端的真计时器照跑，真超时/被处理时靠
 * capability_resolved 把弹窗换成一句 toast 收场。
 */

import React, { useEffect, useRef, useState } from 'react'
import { BUTLER_DISPLAY_NAME } from '@shared/protocol'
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

export default function CapabilityDialog(): React.ReactElement | null {
  const { state, actions } = useApp()
  const prompt = state.activeCapabilityPrompts[0] ?? null
  const [now, setNow] = useState(() => Date.now())
  const [timer, setTimer] = useState<ConflictTimerState | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const shownPromptIdRef = useRef<string | null>(null)
  const noticeTrackedPromptIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!prompt) {
      shownPromptIdRef.current = null
      setTimer(null)
      return
    }
    if (shownPromptIdRef.current !== prompt.promptId) {
      shownPromptIdRef.current = prompt.promptId
      setTimer({ paused: false, visualExpiresAt: prompt.expiresAt, frozenRemainingMs: null })
    }
  }, [prompt])

  useEffect(() => {
    if (!prompt) return
    const interval = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(interval)
  }, [prompt?.promptId])

  // 切走冻结 + 通知，回来给一轮新倒计时 —— 与 ConflictDialog 同一套。
  useEffect(() => {
    if (!prompt) return
    function handleVisibility(): void {
      if (!prompt) return
      setTimer((prev) => {
        const base = prev ?? { paused: false, visualExpiresAt: prompt.expiresAt, frozenRemainingMs: null }
        if (document.hidden) {
          if (base.paused) return base
          notify({
            title: `${BUTLER_DISPLAY_NAME}想为本群启用「${prompt.capabilityName}」`,
            body: prompt.reason,
            tag: `capability-${prompt.promptId}`,
          })
          return pauseConflictTimer(base, Date.now())
        }
        if (!base.paused) return base
        const totalMs = conflictTotalMs(prompt.createdAt, prompt.expiresAt)
        return resumeConflictTimer(base, Date.now(), totalMs)
      })
    }
    document.addEventListener('visibilitychange', handleVisibility)
    if (document.hidden) handleVisibility()
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [prompt?.promptId])

  // 服务端把它解决掉了（真超时 / 别的路径）：说一句，别让弹窗凭空消失。
  useEffect(() => {
    const currentId = prompt?.promptId ?? null
    const prevId = noticeTrackedPromptIdRef.current
    if (prevId && prevId !== currentId) {
      const info = state.resolvedCapabilityInfo[prevId]
      if (info) {
        setNotice(
          info.resolvedBy
            ? `已被 ${info.resolvedBy} 处理${info.accepted ? '：已为本群启用' : '：暂不启用'}`
            : '超时未回应，按「暂不启用」处理了',
        )
        actions.clearResolvedCapabilityInfo(prevId)
        const timeout = setTimeout(() => setNotice(null), 2500)
        noticeTrackedPromptIdRef.current = currentId
        return () => clearTimeout(timeout)
      }
    }
    noticeTrackedPromptIdRef.current = currentId
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt?.promptId, state.resolvedCapabilityInfo])

  const paused = timer?.paused ?? false
  const remainingMs = prompt && timer ? conflictRemainingMs(timer, now) : 0
  const totalMs = prompt ? conflictTotalMs(prompt.createdAt, prompt.expiresAt) : 1
  const expired = prompt !== null && !paused && remainingMs <= 0

  useEffect(() => {
    if (!expired || !prompt) return
    const promptId = prompt.promptId
    const timeout = setTimeout(() => actions.dismissCapabilityPrompt(promptId), 1600)
    return () => clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired, prompt?.promptId])

  if (!prompt && !notice) return null

  const pct = Math.max(0, Math.min(100, Math.round((remainingMs / totalMs) * 100)))

  function handleChoice(accept: boolean): void {
    if (!prompt) return
    actions.resolveCapability(prompt.promptId, accept)
  }

  return (
    <>
      {notice && (
        <div className="conflict-dialog-toast" role="status">
          {notice}
        </div>
      )}

      {prompt && (
        <div className="conflict-dialog-overlay">
          <div className="conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="capability-dialog-title">
            <div className="conflict-dialog-title" id="capability-dialog-title">
              {BUTLER_DISPLAY_NAME}发现已安装的「{prompt.capabilityName}」适合这个任务，要为本群启用吗？
            </div>

            <div className="conflict-dialog-row">
              <span className="conflict-dialog-row-label">{prompt.kind === 'mcp' ? 'MCP 服务器' : '技能包'}</span>
              <p className="conflict-dialog-row-text">{prompt.reason}</p>
            </div>

            {expired ? (
              <div className="conflict-dialog-expired">已超时，按「暂不启用」处理</div>
            ) : (
              <>
                <div className="conflict-dialog-actions">
                  <div className="conflict-dialog-choice">
                    <button type="button" className="conflict-dialog-btn" onClick={() => handleChoice(true)}>
                      为本群启用
                    </button>
                    <span className="conflict-dialog-hint">
                      这次任务立刻用上；之后本群所有同事的任务都可使用，随时可在群设置 → 能力里关掉
                    </span>
                  </div>
                  <div className="conflict-dialog-choice">
                    <button type="button" className="conflict-dialog-btn" onClick={() => handleChoice(false)}>
                      暂不启用
                    </button>
                    <span className="conflict-dialog-hint">这次任务不用它；想用的时候去群设置 → 能力里打开</span>
                  </div>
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
                    : `${Math.ceil(remainingMs / 1000)} 秒后按「暂不启用」处理`}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
