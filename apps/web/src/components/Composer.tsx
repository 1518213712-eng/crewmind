import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember } from '@shared/protocol'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as agentApi from '../agentApi'
import ModelPicker from './ModelPicker'
import ImageAnnotator from './ImageAnnotator'
import { IconArrowUp, IconAt, IconCapture, IconPaperclip } from './Icons'
import { avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { fireSendBurst } from '../sendBurst'
import { useResolvedTheme } from '../theme'
import '../styles/composer.css'

const MAX_TEXTAREA_HEIGHT = 220

/**
 * 抓屏能力检测。Safari 早期版本、http（非 localhost）页面、以及内嵌 webview
 * 里都没有 `getDisplayMedia` —— 按 DESIGN 的规矩，用不了的按钮不该出现在
 * 界面上灰着，直接不渲染。
 */
const CAN_CAPTURE_SCREEN =
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'

interface MentionCandidate {
  /** Includes the leading '@' — this is exactly what gets inserted into the text. */
  token: string
  kind: 'special' | 'agent'
  desc: string
  avatarUrl: string
}

export default function Composer(): React.ReactElement {
  const { state, actions } = useApp()
  const [text, setText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [focused, setFocused] = useState(false)
  const [sendPulse, setSendPulse] = useState(0)
  /*
   * ★ 签名时刻其一「两段式发送」的第一段。
   * 按下发送键（或按住 Enter）时为 true：按钮缩到 0.93、一圈光从外向内收拢。
   * 松开才迸发 —— 蓄能与释放是两个动作，手感上要能分得开。
   */
  const [charging, setCharging] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sendBtnRef = useRef<HTMLButtonElement>(null)
  const theme = useResolvedTheme()

  const token = state.token
  const roomId = state.currentRoomId

  // Active agents for the @ mention dropdown. Best-effort: if the endpoint
  // 404s (not implemented yet) or errors, the dropdown just falls back to
  // the special entry instead of surfacing anything to the user.
  const [roomAgents, setRoomAgents] = useState<AgentMember[]>([])
  useEffect(() => {
    if (!token || !roomId) {
      setRoomAgents([])
      return
    }
    let cancelled = false
    agentApi
      .listRoomAgents(token, roomId, 'active')
      .then(({ agents }) => {
        if (!cancelled) setRoomAgents(agents)
      })
      .catch(() => {
        if (!cancelled) setRoomAgents([])
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionStart, setMentionStart] = useState<number | null>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }, [text])

  const candidates = useMemo<MentionCandidate[]>(() => {
    /*
     * 管家在菜单里用**它自己的名字**：`@小柯`。
     * `@agent` / `@butler` / `@小柯` 服务端解析到同一条路（见协议末尾的
     * 「Addressing rules」），所以这里插哪一个都能跑 —— 但界面上应该出现的
     * 是一个同事的名字，而不是一个角色代号。它是这个群里的一个人，不是一个 API。
     */
    const butler: MentionCandidate = {
      token: `@${AGENT_SENDER_NAME}`,
      kind: 'special',
      desc: `让${AGENT_SENDER_NAME}安排（推荐）`,
      avatarUrl: butlerAvatarUrl(theme),
    }
    const agentCandidates: MentionCandidate[] = roomAgents.map((a) => ({
      token: `@${a.name}`,
      kind: 'agent',
      desc: '直接找 TA 追加要求',
      avatarUrl: avatarUrlForId(a.id, theme),
    }))
    const all = [butler, ...agentCandidates]
    const q = mentionQuery.trim().toLowerCase()
    if (!q) return all
    return all.filter((c) => c.token.slice(1).toLowerCase().includes(q) || c.desc.toLowerCase().includes(q))
  }, [roomAgents, mentionQuery, theme])

  useEffect(() => {
    setMentionIndex(0)
  }, [candidates.length, mentionQuery])

  function updateMentionState(value: string, caret: number): void {
    const before = value.slice(0, caret)
    const match = before.match(/@([^\s@]*)$/)
    if (match) {
      setMentionStart(caret - match[0].length)
      setMentionQuery(match[1] ?? '')
      setMentionOpen(true)
    } else {
      setMentionOpen(false)
      setMentionStart(null)
    }
  }

  function closeMention(): void {
    setMentionOpen(false)
    setMentionStart(null)
    setMentionQuery('')
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>): void {
    const value = e.target.value
    setText(value)
    updateMentionState(value, e.target.selectionStart ?? value.length)
  }

  function handleSelect(e: React.SyntheticEvent<HTMLTextAreaElement>): void {
    const el = e.currentTarget
    updateMentionState(el.value, el.selectionStart ?? el.value.length)
  }

  function insertCandidate(candidate: MentionCandidate): void {
    const el = textareaRef.current
    const start = mentionStart
    if (start === null) return
    const caret = el?.selectionStart ?? text.length
    const mentionText = `${candidate.token} `
    const newValue = text.slice(0, start) + mentionText + text.slice(caret)
    setText(newValue)
    closeMention()
    const pos = start + mentionText.length
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(pos, pos)
    })
  }

  // The task card's 「交给…继续」 hands work to the next agent through the
  // shared folder rather than an agent-to-agent message, so all it does is
  // prefill this box — the human still reads it and presses send.
  useEffect(() => {
    function onPrefill(e: Event): void {
      const detail = (e as CustomEvent<{ text: string }>).detail
      if (!detail?.text) return
      setText(detail.text)
      requestAnimationFrame(() => {
        const el = textareaRef.current
        el?.focus()
        el?.setSelectionRange(detail.text.length, detail.text.length)
      })
    }
    window.addEventListener('crewmind:prefill', onPrefill)
    return () => window.removeEventListener('crewmind:prefill', onPrefill)
  }, [])

  function handleSend(): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed)
    setText('')
    closeMention()
    /*
     * ★ 签名时刻其一 —— 两段式发送的第二段「迸发」。
     *
     * 光环、冲击波、按钮弹跳全是纯 CSS：改按钮的 React `key` → 节点重建 →
     * 动画重播，不需要状态或定时器（v3 起就是这个机制，v4 只是把动画换成
     * 两段式）。CSS 做不了的只有那一小把朝随机方向飞的粒子，交给 sendBurst。
     * 粒子只在这一刻存在，1 秒后整层 DOM 回收 —— 其余时间页面上一个都没有。
     */
    setCharging(false)
    setSendPulse((n) => n + 1)
    fireSendBurst(sendBtnRef.current)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (mentionOpen && candidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIndex((i) => (i + 1) % candidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIndex((i) => (i - 1 + candidates.length) % candidates.length)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const chosen = candidates[mentionIndex]
        if (chosen) insertCandidate(chosen)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMention()
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      // 键盘也要有"蓄能"这一段：keydown 亮起来，handleSend 里再迸发。
      // 长按 Enter 时浏览器会连发 keydown，setCharging(true) 是幂等的。
      if (canSend) setCharging(true)
      handleSend()
    }
  }

  /** 工具栏的 @ 按钮打开同一份候选列表，顺手在正文里插入一个真实的 '@'。 */
  function openMentionMenu(): void {
    const el = textareaRef.current
    const caret = el ? (el.selectionStart ?? text.length) : text.length
    const before = text.slice(0, caret)
    const needsAt = !/@$/.test(before)
    const newValue = needsAt ? `${text.slice(0, caret)}@${text.slice(caret)}` : text
    const newCaret = needsAt ? caret + 1 : caret
    setText(newValue)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(newCaret, newCaret)
      updateMentionState(newValue, newCaret)
    })
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      await actions.uploadFile(file)
    } catch {
      // upload failures surface via the global error banner path in the store
    } finally {
      setUploading(false)
    }
  }

  /* ------------------------------------------------------------------
   * 截图：粘贴即发 / 抓屏 → 标注编辑器 → 上传
   * ------------------------------------------------------------------
   * 上传走的是**同一个**端点，所以服务端会像对待任何文件一样，把它变成一条
   * 带 file 载荷的真消息广播回来 —— 这里不需要任何乐观渲染，图会自己出现。
   */
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)
  const [captureError, setCaptureError] = useState<string | null>(null)

  /** 剪贴板里有图就拦下来进标注器；纯文本粘贴照常走浏览器默认行为。 */
  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>): void {
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of items) {
      if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
      const blob = item.getAsFile()
      if (!blob) continue
      e.preventDefault()
      setCaptureError(null)
      setPendingImage(blob)
      return
    }
  }

  /**
   * 抓屏：由**浏览器**弹出窗口/区域选择器（我们既不该也不能替用户选），
   * 取到流之后只留一帧就立刻停掉轨道 —— 不停的话标签页上会一直挂着
   * "正在共享屏幕"的指示，而我们要的只是一张图。
   */
  async function handleCaptureScreen(): Promise<void> {
    setCaptureError(null)
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      await video.play()
      // 第一帧有时还是黑的（合成器还没送上来），等一帧再抓。
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx || !canvas.width || !canvas.height) throw new Error('没有抓到画面')
      ctx.drawImage(video, 0, 0)
      video.pause()
      video.srcObject = null
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
      if (!blob) throw new Error('截屏失败')
      setPendingImage(blob)
    } catch (err) {
      // 用户点了"取消"也会走到这里，那不是错误，不该报出来。
      const name = err instanceof Error ? err.name : ''
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        setCaptureError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      stream?.getTracks().forEach((t) => t.stop())
    }
  }

  async function handleSendImage(blob: Blob, filename: string): Promise<void> {
    setPendingImage(null)
    setUploading(true)
    try {
      await actions.uploadFile(new File([blob], filename, { type: blob.type || 'image/png' }))
    } catch {
      // 同上：失败走全局错误横幅
    } finally {
      setUploading(false)
    }
  }

  const canSend = text.trim().length > 0

  return (
    <div className="composer">
      <div className="composer-column">
        {mentionOpen && candidates.length > 0 && (
          <div className="composer-mention-menu" role="listbox" aria-label="提及 agent">
            {candidates.map((c, i) => (
              <button
                type="button"
                key={c.token}
                className={`composer-mention-item${i === mentionIndex ? ' composer-mention-item-active' : ''}${
                  c.kind === 'special' ? ' composer-mention-item-special' : ''
                }`}
                role="option"
                aria-selected={i === mentionIndex}
                // mousedown (not click), and prevented, so the textarea never
                // blurs — selectionStart/mentionStart stay valid for the insert.
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertCandidate(c)
                }}
                onMouseEnter={() => setMentionIndex(i)}
              >
                <img className="composer-mention-avatar" src={c.avatarUrl} alt="" />
                <span className="composer-mention-text">
                  <span className="composer-mention-name">{c.token}</span>
                  <span className="composer-mention-desc">{c.desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        <div className={`composer-box${focused ? ' composer-box-focused' : ''}`}>
          <textarea
            ref={textareaRef}
            className="composer-textarea"
            placeholder="给团队或 agent 留言…"
            value={text}
            onChange={handleChange}
            onSelect={handleSelect}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false)
              closeMention()
            }}
            rows={1}
          />

          <div className="composer-controls">
            <div className="composer-controls-left">
              <button
                type="button"
                className="composer-icon-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="上传文件"
                aria-label="上传文件"
              >
                <IconPaperclip size={17} />
              </button>
              {CAN_CAPTURE_SCREEN && (
                <button
                  type="button"
                  className="composer-icon-btn"
                  onClick={() => void handleCaptureScreen()}
                  disabled={uploading}
                  title="截屏并标注"
                  aria-label="截屏并标注"
                >
                  <IconCapture size={17} />
                </button>
              )}
              <button
                type="button"
                className="composer-icon-btn"
                onClick={openMentionMenu}
                title="呼叫 agent"
                aria-label="呼叫 agent"
              >
                <IconAt size={17} />
              </button>
              {uploading && <span className="composer-uploading">上传中…</span>}
              {captureError && <span className="composer-uploading">截屏失败：{captureError}</span>}
              <input ref={fileInputRef} type="file" className="composer-file-input" onChange={handleFileChange} />
            </div>

            <div className="composer-controls-right">
              {roomId && <ModelPicker roomId={roomId} variant="inline" />}
              <button
                key={sendPulse}
                ref={sendBtnRef}
                className={`composer-send-btn${charging ? ' composer-send-btn-charging' : ''}`}
                onClick={handleSend}
                onPointerDown={() => {
                  if (canSend) setCharging(true)
                }}
                onPointerUp={() => setCharging(false)}
                onPointerLeave={() => setCharging(false)}
                disabled={!canSend}
                title="发送（Enter）"
                aria-label="发送"
              >
                <IconArrowUp size={17} />
              </button>
            </div>
          </div>
        </div>

        {/* 消失式微提示：只在聚焦且还没开始打字时出现，不常驻占一行 */}
        <div className={`composer-hint${focused && !canSend ? ' composer-hint-visible' : ''}`} aria-hidden>
          Enter 发送 · Shift + Enter 换行 · @ 呼叫 agent · 可直接粘贴截图
        </div>

        {pendingImage && (
          <ImageAnnotator
            source={pendingImage}
            onSend={(blob, filename) => void handleSendImage(blob, filename)}
            onCancel={() => setPendingImage(null)}
          />
        )}
      </div>
    </div>
  )
}
