import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember, User } from '@shared/protocol'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as agentApi from '../agentApi'
import * as api from '../api'
import ImageAnnotator from './ImageAnnotator'
import UserAvatar from './UserAvatar'
import { IconArrowUp, IconAt, IconClose, IconPaperclip } from './Icons'
import { REPLY_TARGET_EVENT, EDIT_TARGET_EVENT, type ReplyTarget, type EditTarget } from './Timeline'
import { loadDraft, saveDraft, clearDraft } from '../utils/drafts'
import { avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/composer.css'

const MAX_TEXTAREA_HEIGHT = 220

/** A10 表情面板：常用 emoji 网格（纯文本插入光标处），比 REACTION_EMOJIS
 * 大一圈，两排以内——10 列 × 2 行，不铺成一整版表情商店。 */
const EMOJI_PANEL = [
  '😀', '😂', '🥹', '😍', '🤔', '😅', '😭', '😡', '😴', '🤯',
  '👍', '👎', '🙏', '👏', '🎉', '❤️', '🔥', '💯', '👀', '✅',
] as const

/** 草稿保存节流：停手 ~400ms 才落一次 localStorage，不是每敲一个字都写。 */
const DRAFT_SAVE_DEBOUNCE_MS = 400

interface MentionCandidate {
  /** Includes the leading '@' — this is exactly what gets inserted into the text. */
  token: string
  kind: 'special' | 'agent' | 'human' | 'all'
  desc: string
  /** 'special' / 'agent' 用现成的头像图 URL；'human' 走 UserAvatar（见下方 avatar 字段），'all' 是个图标 chip，两者都不需要这个。 */
  avatarUrl?: string
  /** 仅 'human'：这个人的 protocol.ts User.avatar 原始值，喂给 UserAvatar。 */
  avatar?: string | null
  /**
   * 结构化提及绑定的 userId（Wave B）—— 只有 'human'（真实成员）和 'all'
   * （用 ALL_MENTION_MARKER 占位）会有；'special'/'agent' 是 agent 派单
   * 地址，不是"提醒某个人"，不参与 mentions 计算。
   */
  userId?: string
}

/** @所有人 在绑定列表里用这个占位 userId 标记（Wave B，仅群聊房出现）。 */
const ALL_MENTION_MARKER = '__all__'

/**
 * 笑脸图标（A10）—— 内联画，同 Timeline.tsx IconRecallInline 的理由：
 * Icons.tsx 归另一条施工线，本轮不碰。24 视窗、1.8 描边、圆头圆角，
 * 跟全站细线图标线宽一致（DESIGN.md §11）。
 */
function IconSmileInline({ size = 16 }: { size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8" />
      <path d="M9 9.5h.01" />
      <path d="M15 9.5h.01" />
    </svg>
  )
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
  const room = state.rooms.find((r) => r.id === roomId)
  const isDm = room?.kind === 'dm'

  /* ------------------------------------------------------------------
   * A1 引用回复：本地态住在 Composer 里（发送时只把 messageId 递给
   * actions.sendMessage，展示用的 senderName/digest 留在这儿画引用条）。
   * ------------------------------------------------------------------ */
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null)

  /* ------------------------------------------------------------------
   * Wave B 消息编辑：本地态同样住在 Composer 里，与 replyTo 互斥（进入
   * 编辑态清掉引用，反之亦然，见下面两处事件监听）。`preEditDraftRef`
   * 是进入编辑态那一刻的"真实草稿"快照（text + replyTo）——编辑期间
   * composer 显示的是原消息文本，不是用户自己的草稿；取消/发送完编辑后
   * 要把这份草稿原样还回来，不能让编辑动作悄悄吞掉用户还没发的话。
   * ------------------------------------------------------------------ */
  const [editTarget, setEditTargetState] = useState<EditTarget | null>(null)
  const preEditDraftRef = useRef<{ text: string; replyTo: ReplyTarget | null } | null>(null)

  /*
   * P1 修复：EDIT_TARGET_EVENT 的监听 effect（下方）依赖数组只有
   * [roomId, editTarget]——这是故意的，text/replyTo 每敲一个字都变，
   * 入了依赖数组就要每次重新订阅 window 事件监听器，白白得不偿失。
   * 但代价是 effect 内的闭包只在 roomId/editTarget 变化时重建，中间
   * "用户接着打字"这段时间里 onEditTarget 闭包捕获的 text/replyTo
   * 是重建那一刻的旧值——快照进 preEditDraftRef 的就是这份过期草稿，
   * 取消编辑时"还原"就把用户真实打的字覆盖没了。这两个 ref 每次渲染后
   * 都跟 text/replyTo 同步一份最新值，onEditTarget 改成读 ref 而不是
   * 读闭包变量，快照就总是当下真实的草稿。
   */
  const textRef = useRef(text)
  useEffect(() => {
    textRef.current = text
  }, [text])
  const replyToRef = useRef(replyTo)
  useEffect(() => {
    replyToRef.current = replyTo
  }, [replyTo])

  /*
   * A5 草稿：RoomView 用 `key={roomId}` 挂载 Composer（MainLayout.tsx），
   * 换房间 = 整棵子树重挂，所以这里"挂载时读一次"就等于"这个房间自己的
   * 那一份"，不需要跟着 roomId 变化重跑（该 effect 依赖数组特意留空）。
   */
  const draftLoadedRef = useRef(false)
  useEffect(() => {
    if (draftLoadedRef.current || !roomId) return
    draftLoadedRef.current = true
    const draft = loadDraft(roomId)
    if (!draft) return
    setText(draft.text)
    if (draft.replyTo) setReplyTo(draft.replyTo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 输入节流保存：停手 ~400ms 才落一次盘，引用态一并存（drafts.ts 的 Draft 形状）。
  // 编辑态期间跳过——这时 text 装的是"正在改的原消息"，不是用户的草稿，
  // 存进去会在下次进这个房间时把编辑中的文字错当草稿回填。
  useEffect(() => {
    if (!roomId || !draftLoadedRef.current || editTarget) return
    const timer = window.setTimeout(() => {
      saveDraft(roomId, { text, replyTo: replyTo ?? undefined })
    }, DRAFT_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [roomId, text, replyTo, editTarget])

  /** 退出编辑态：把 composer 还原成进入编辑前的"真实草稿"（没有就清空），跟取消引用一样不留痕迹。 */
  function exitEditMode(): void {
    const snapshot = preEditDraftRef.current
    preEditDraftRef.current = null
    setEditTargetState(null)
    setText(snapshot?.text ?? '')
    setReplyTo(snapshot?.replyTo ?? null)
  }

  /* 「回复」菜单项点下去（Timeline.tsx setReplyTarget）—— 只响应自己当前房间的那一份。
   * 与编辑态互斥：回复来了就先退出编辑态（还草稿），再套用回复。 */
  useEffect(() => {
    function onReplyTarget(e: Event): void {
      const detail = (e as CustomEvent<{ roomId: string; target: ReplyTarget }>).detail
      if (!detail || detail.roomId !== roomId) return
      if (editTarget) exitEditMode()
      setReplyTo(detail.target)
      setEmojiOpen(false)
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
    window.addEventListener(REPLY_TARGET_EVENT, onReplyTarget)
    return () => window.removeEventListener(REPLY_TARGET_EVENT, onReplyTarget)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, editTarget])

  /* 「编辑」菜单项点下去（Timeline.tsx setEditTarget）—— 与引用态互斥：
   * 先快照当前"真实草稿"（不是已经在编辑就重新快照，避免连续切换编辑
   * 目标把最初的草稿覆盖掉），清空引用，回填原文，进入编辑态。 */
  useEffect(() => {
    function onEditTarget(e: Event): void {
      const detail = (e as CustomEvent<{ roomId: string; target: EditTarget }>).detail
      if (!detail || detail.roomId !== roomId) return
      if (!editTarget) preEditDraftRef.current = { text: textRef.current, replyTo: replyToRef.current }
      setReplyTo(null)
      setEditTargetState(detail.target)
      setText(detail.target.text)
      setEmojiOpen(false)
      closeMention()
      requestAnimationFrame(() => {
        const el = textareaRef.current
        el?.focus()
        el?.setSelectionRange(detail.target.text.length, detail.target.text.length)
      })
    }
    window.addEventListener(EDIT_TARGET_EVENT, onEditTarget)
    return () => window.removeEventListener(EDIT_TARGET_EVENT, onEditTarget)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, editTarget])

  /* ------------------------------------------------------------------
   * A10 表情面板：笑脸按钮开一个常用 emoji 网格，点一下插到光标处。
   * ------------------------------------------------------------------ */
  const [emojiOpen, setEmojiOpen] = useState(false)
  const emojiPanelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!emojiOpen) return
    function onDocDown(e: MouseEvent): void {
      if (emojiPanelRef.current?.contains(e.target as Node)) return
      setEmojiOpen(false)
    }
    function onEsc(e: KeyboardEvent): void {
      if (e.key === 'Escape') setEmojiOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onEsc)
    }
  }, [emojiOpen])

  function insertEmoji(emoji: string): void {
    const el = textareaRef.current
    const caret = el?.selectionStart ?? text.length
    const newValue = text.slice(0, caret) + emoji + text.slice(caret)
    setText(newValue)
    const pos = caret + emoji.length
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(pos, pos)
    })
  }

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

  /*
   * Wave B 结构化提及：@ 候选里除了 agent/管家，还要有这个群的人类成员
   * （选中即绑定 {name, userId}，见 insertCandidate）与群聊房专属的
   * 「所有人」。人类成员名单走全站用户目录 + room.memberIds 交叉（跟
   * MemberPanel.tsx 拿"群里的人"同一个套路），不是 presence——presence
   * 只有当下在线的人，离线成员也该能被 @ 到。
   */
  const [allUsers, setAllUsers] = useState<User[]>([])
  useEffect(() => {
    if (!token) {
      setAllUsers([])
      return
    }
    let cancelled = false
    api
      .listUsers(token)
      .then(({ users }) => {
        if (!cancelled) setAllUsers(users)
      })
      .catch(() => {
        if (!cancelled) setAllUsers([])
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const humanMembers = useMemo<User[]>(() => {
    if (!room || isDm) return []
    const selfId = state.user?.id
    const byId = new Map(allUsers.map((u) => [u.id, u] as const))
    return room.memberIds.filter((id) => id !== selfId).map((id) => byId.get(id)).filter((u): u is User => !!u)
  }, [room, isDm, allUsers, state.user?.id])

  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionStart, setMentionStart] = useState<number | null>(null)

  /*
   * Wave B 结构化提及绑定：选中 @ 候选那一刻记下 {token, userId}（'human'
   * 是真实成员 id，'all' 用 ALL_MENTION_MARKER）。发送时只把**文本里仍然
   * 存在** token 的那些绑定解析成 mentions 载荷（用户手动删掉名字=不带
   * 那个 id）——按文本现存性过滤，不做富文本/位置追踪，见 computeMentions
   * 旁的注释。
   */
  const [mentionBindings, setMentionBindings] = useState<{ token: string; userId: string }[]>([])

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
    // 「所有人」只在群聊房出现（dm 房整个 @ 系统在 isDm 分支就没打开，
    // workbench 不用 Composer——见文件顶部说明），排在最前面：广播优先级
    // 高于"派给某个 agent"。
    const allCandidate: MentionCandidate[] = isDm
      ? []
      : [{ token: '@所有人', kind: 'all', desc: '提醒群里每一位成员', userId: ALL_MENTION_MARKER }]
    const humanCandidates: MentionCandidate[] = humanMembers.map((u) => ({
      token: `@${u.name}`,
      kind: 'human',
      desc: '提醒 TA 看这条消息',
      userId: u.id,
      avatar: u.avatar,
    }))
    const all = [...allCandidate, butler, ...agentCandidates, ...humanCandidates]
    const q = mentionQuery.trim().toLowerCase()
    if (!q) return all
    return all.filter((c) => c.token.slice(1).toLowerCase().includes(q) || c.desc.toLowerCase().includes(q))
  }, [roomAgents, humanMembers, isDm, mentionQuery, theme])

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
    // 只有 'human'/'all' 携带 userId——agent/管家是派单地址，不是"提醒某个人"。
    if (candidate.userId) {
      setMentionBindings((prev) => [...prev, { token: candidate.token, userId: candidate.userId! }])
    }
    closeMention()
    const pos = start + mentionText.length
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(pos, pos)
    })
  }

  /**
   * 按当前文本过滤出仍然有效的绑定，拼成 `send_message.mentions` 载荷
   * （协议 `{ userIds?: string[]; all?: boolean }`）。没有命中任何绑定时
   * 返回 undefined，不发一个空对象上去。
   */
  function computeMentionsPayload(finalText: string): { userIds?: string[]; all?: boolean } | undefined {
    const active = mentionBindings.filter((b) => finalText.includes(b.token))
    const all = active.some((b) => b.userId === ALL_MENTION_MARKER)
    const userIds = Array.from(new Set(active.filter((b) => b.userId !== ALL_MENTION_MARKER).map((b) => b.userId)))
    if (!all && userIds.length === 0) return undefined
    return { ...(userIds.length ? { userIds } : {}), ...(all ? { all: true as const } : {}) }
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
    // 编辑态：提交走 edit_message，不是新消息——协议里编辑不带 mentions
    // （只能改 text），退出编辑态时把进入前的真实草稿还回来。
    if (editTarget && roomId) {
      actions.editMessage(roomId, editTarget.messageId, trimmed)
      exitEditMode()
      setEmojiOpen(false)
      closeMention()
      setSendPulse((n) => n + 1)
      return
    }
    actions.sendMessage(trimmed, undefined, replyTo ?? undefined, computeMentionsPayload(trimmed))
    setText('')
    setReplyTo(null)
    setMentionBindings([])
    setEmojiOpen(false)
    if (roomId) clearDraft(roomId)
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
    setEmojiOpen(false)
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
                {c.kind === 'human' ? (
                  <UserAvatar
                    name={c.token.slice(1)}
                    avatar={c.avatar}
                    className="composer-mention-avatar"
                    initialClassName="composer-mention-avatar-initial"
                  />
                ) : c.kind === 'all' ? (
                  <span className="composer-mention-avatar composer-mention-avatar-all" aria-hidden>
                    <IconAt size={14} />
                  </span>
                ) : (
                  <img className="composer-mention-avatar" src={c.avatarUrl} alt="" />
                )}
                <span className="composer-mention-text">
                  <span className="composer-mention-name">{c.token}</span>
                  <span className="composer-mention-desc">{c.desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/*
          Wave B 编辑态：Composer 顶上的编辑条——跟引用条同一套材质
          （复用 .composer-reply-bar 系列 class，语义不同但视觉是同一支
          "贴在输入框上方的状态条"语言，没必要另造一份 CSS）。与引用态
          互斥：两个 state 从不同时非空（见上面两处事件监听），所以直接
          if/else 就够，不用叠加判断。
        */}
        {editTarget ? (
          <div className="composer-reply-bar">
            <div className="composer-reply-bar-body">
              <span className="composer-reply-bar-name">编辑消息</span>
            </div>
            <button
              type="button"
              className="composer-reply-bar-close"
              onClick={exitEditMode}
              title="取消编辑"
              aria-label="取消编辑"
            >
              <IconClose size={13} />
            </button>
          </div>
        ) : (
          replyTo && (
            /*
              A1 引用回复：Composer 顶上的引用条——对方名 + 摘要 + × 取消。
              发送时带 replyTo.messageId（actions.sendMessage 透传），撤回态消息
              没有 replyTo，不会走到这条路径（Timeline.tsx 只在有 replyTo 时
              才发起 setReplyTarget）。
            */
            <div className="composer-reply-bar">
              <div className="composer-reply-bar-body">
                <span className="composer-reply-bar-name">回复 {replyTo.senderName}</span>
                <span className="composer-reply-bar-digest">{replyTo.digest}</span>
              </div>
              <button
                type="button"
                className="composer-reply-bar-close"
                onClick={() => setReplyTo(null)}
                title="取消引用"
                aria-label="取消引用回复"
              >
                <IconClose size={13} />
              </button>
            </div>
          )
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
              {/* A10 表情面板：常用 emoji 网格，插到光标处（纯文本，不涉及贴纸）。 */}
              <div className="composer-emoji-anchor" ref={emojiPanelRef}>
                <button
                  type="button"
                  className={`composer-icon-btn${emojiOpen ? ' composer-icon-btn-active' : ''}`}
                  onClick={() => {
                    closeMention()
                    setEmojiOpen((v) => !v)
                  }}
                  title="表情"
                  aria-label="插入表情"
                  aria-expanded={emojiOpen}
                >
                  <IconSmileInline size={17} />
                </button>
                {emojiOpen && (
                  <div className="composer-emoji-panel" role="listbox" aria-label="常用表情">
                    {EMOJI_PANEL.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="composer-emoji-item"
                        // mousedown + preventDefault：跟 @ 候选同一个理由，
                        // 插入光标处不能先把 textarea 的焦点/selectionStart 弄丢。
                        onMouseDown={(e) => {
                          e.preventDefault()
                          insertEmoji(emoji)
                        }}
                        aria-label={emoji}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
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
