import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember } from '@shared/protocol'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as agentApi from '../agentApi'
import ImageAnnotator from './ImageAnnotator'
import { IconArrowUp, IconAt, IconPaperclip } from './Icons'
import { avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/composer.css'

const MAX_TEXTAREA_HEIGHT = 220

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
  // 发出去那一刻的按压确认：改这个 key 触发按钮重播一次 cm-send-confirm
  // 缩放动画（v5：没有蓄能/迸发两段式，只有一次纯色确认，见 composer.css）。
  const [sendPulse, setSendPulse] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const theme = useResolvedTheme()

  const token = state.token
  const roomId = state.currentRoomId
  /*
   * dm 房没有 agent、没有小柯（见 protocol.ts Room.kind 'dm'）：裸 @agent
   * 服务端在 ws 入口层直接 no-op，不是"解析不到"。界面这边不能假装还能
   * @——呼叫 agent 的按钮和候选下拉都得连带撤掉，不然点了跟没点一样，
   * 或者更糟：弹出一份候选名单，选了却发现发出去石沉大海。
   */
  const isDm = state.rooms.find((r) => r.id === roomId)?.kind === 'dm'

  // Active agents for the @ mention dropdown. Best-effort: if the endpoint
  // 404s (not implemented yet) or errors, the dropdown just falls back to
  // the special entry instead of surfacing anything to the user.
  const [roomAgents, setRoomAgents] = useState<AgentMember[]>([])
  useEffect(() => {
    if (!token || !roomId || isDm) {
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
  }, [token, roomId, isDm])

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
    if (isDm) return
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
    // 改按钮 key → 节点重建 → cm-send-confirm 重播一次（纯缩放，不涉及光/色）。
    setSendPulse((n) => n + 1)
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

  /** 剪贴板里有图就拦下来进标注器；纯文本粘贴照常走浏览器默认行为。 */
  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>): void {
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of items) {
      if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
      const blob = item.getAsFile()
      if (!blob) continue
      e.preventDefault()
      setPendingImage(blob)
      return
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
            placeholder={isDm ? '发消息…' : '给团队或 agent 留言…'}
            value={text}
            onChange={handleChange}
            onSelect={handleSelect}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onFocus={() => {
              setFocused(true)
              /*
               * 手机键盘兜底：MainLayout.tsx 的 visualViewport 监听已经在
               * ≤640px 断点内把 #root 的高度收窄到键盘弹出后的可视高度，
               * 但键盘弹出的动画有个过程，这里再补一次 scroll-into-view——
               * 两条互不依赖，任何一条生效都够用。
               *
               * 但不是"都不生效也不会更糟"：实锤过一个真 bug——聚焦不一定
               * 真有键盘弹出（比如点composer的「呼叫 agent」@ 按钮，
               * openMentionMenu 会程序化 focus 一次，屏幕上根本没有系统
               * 键盘），这时 scrollIntoView 仍然会去找最近的可滚动祖先。
               * `.mstack`（手机页面栈壳，MainLayout.tsx）是 overflow:hidden
               * 但仍算"可滚动容器"，会被当成目标塞进一个意外的 scrollLeft，
               * 页面栈的整套 translateX 幻觉全乱——列表页从左边露出来，
               * 聊天页缩到右边，且不会自己恢复。所以这里加一道判据：
               * 只在 visualViewport 实测高度确实比布局视口矮一截（键盘真
               * 挤占了空间）时才补这一下，没有键盘介入的聚焦（点 @ / 点
               * 附件按钮之类）就什么都不做。
               */
              window.setTimeout(() => {
                const vv = window.visualViewport
                const keyboardLikelyOpen = !!vv && window.innerHeight - vv.height > 80
                if (keyboardLikelyOpen) {
                  textareaRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
                }
              }, 300)
            }}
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
              {/* 抓屏按钮已撤（2026-08-16 用户决定）：getDisplayMedia 必弹"共享屏幕"
                * 选择器，对"随手截一张"来说太重。截图主路径 = 系统截图工具 + 粘贴
                * （paste 监听→标注编辑器，保留在上面的 handlePaste）。 */}
              {/* dm 房无 agent 可召，@ 按钮整个不出现（见上面 isDm 旁的注释）。 */}
              {!isDm && (
                <button
                  type="button"
                  className="composer-icon-btn"
                  onClick={openMentionMenu}
                  title="呼叫 agent"
                  aria-label="呼叫 agent"
                >
                  <IconAt size={17} />
                </button>
              )}
              {uploading && <span className="composer-uploading">上传中…</span>}
              <input ref={fileInputRef} type="file" className="composer-file-input" onChange={handleFileChange} />
            </div>

            <div className="composer-controls-right">
              <button
                key={sendPulse}
                className="composer-send-btn composer-send-btn-confirm"
                onClick={handleSend}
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
          {isDm ? 'Enter 发送 · Shift + Enter 换行 · 可直接粘贴截图' : 'Enter 发送 · Shift + Enter 换行 · @ 呼叫 agent · 可直接粘贴截图'}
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
