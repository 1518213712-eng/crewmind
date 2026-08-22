/*
 * 工作台输入区——线 3「输入与效率」主战场（GAP-WORKBENCH.md）。
 *
 * 这一版在抽离出来的骨架上叠了四件事：
 *
 * A7 粘贴截图 / 拖拽上传 / 上传中态——群聊 Composer.tsx 那一套
 *   handlePaste → ImageAnnotator → uploadFile 管道原样复用（组件本体不改
 *   一行，只是这里也接一份触发），拖拽在此基础上加一个 drop 落区。
 * A8 @ 引用工作区文件——打 @ 弹 `GET /api/rooms/:id/files` 的候选列表，
 *   选中把 relPath 插进正文（不是"发给谁"，工作台免 @ 直达，这里的 @ 纯
 *   粹是"提一下这个文件"的文本引用）。
 * A14（属于 composer 这一半）Cmd/Ctrl+Enter 强制开新任务——平时 Enter
 *   在有活跃任务时会带上 taskId 走 steer（追加进当前这一轮），这个组合键
 *   显式不带 taskId，让服务端另起一轮。Esc / Cmd+N / Cmd+↑↓ 那几个跨会话
 *   的快捷键够不着这个组件的状态，留在 WorkbenchView.tsx 的全局监听里。
 * A15 本地 slash 命令——纯前端 registry（workbenchSlashCommands.ts），
 *   输入框第一个字符是 '/' 就弹菜单，选中即执行并清空输入，不需要再按
 *   一次发送。
 *
 * @ 候选和 slash 菜单互斥：文本必须整体匹配 `/^\/.../ ` 才算在打 slash，
 * 两者靠正则触发条件本身互不相交，不需要额外的优先级判断。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember, TaskSummary, WorkspaceFile } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as agentApi from '../../agentApi'
import * as sharedFolderApi from '../../sharedFolderApi'
import ImageAnnotator from '../ImageAnnotator'
import ModelPicker, { type ModelPickerValue } from '../ModelPicker'
import FileBadge from '../FileBadge'
import { formatBytes } from '../../utils/format'
import { IconPaperclip, IconArrowUp, IconAt, IconClose } from '../Icons'
import { WORKBENCH_DEFAULT_NAME } from '../../utils/workbenchName'
import { isSlashQuery, matchSlashCommands, type SlashCommand } from './workbenchSlashCommands'

/** @ 候选最多铺这么多条——工作区文件可能几十上百个，菜单不是文件浏览器。 */
const MENTION_FILE_LIMIT = 20

export default function WorkbenchComposer({
  roomId,
  agentName,
  activeTask,
  latestTask,
  agent,
  onAgentUpdated,
  canCancelTask,
  onCancelTask,
  canRetryTask,
  onRetryTask,
  onOpenFiles,
}: {
  roomId: string
  /** 同事名字，用于占位文案（"给 XX 发消息…"）。 */
  agentName: string
  /** 正在跑/排队的任务——有值时发送会带上它的 taskId，服务端按 steer 处理。 */
  activeTask: TaskSummary | undefined
  /** 最近一个任务（不分终态）——/重试 slash 命令用它取 taskId，跟 OutcomeCard 的重试按钮同一个来源。 */
  latestTask: TaskSummary | undefined
  /** 本会话绑定的同事——/模型 slash 命令要改的就是它。档案还没拉到时为 null，这条命令临时禁用。 */
  agent: AgentMember | null
  onAgentUpdated: (agent: AgentMember) => void
  canCancelTask: boolean
  onCancelTask: () => void
  canRetryTask: boolean
  onRetryTask: () => void
  onOpenFiles: () => void
}): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token
  const [text, setText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  /** slash 菜单是不是该显示还得看有没有焦点——`slashOpen` 本身是从 `text` 纯派生的，
   *  光失焦不清空文本，不加这一道会出现"点别处了，`/xyz` 菜单还悬在那"的残留。 */
  const [focused, setFocused] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const dragDepth = useRef(0)

  /* ------------------------------------------------------------------
   * A7 · 粘贴截图 / 拖拽上传 / 上传中态
   * ------------------------------------------------------------------
   * 跟群聊 Composer.tsx 一模一样的管道：上传走的是同一个端点，服务端会把
   * 它变成一条带 file 载荷的真消息广播回来，这里不需要乐观渲染。
   */
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)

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

  async function uploadOne(file: File): Promise<void> {
    setUploading(true)
    try {
      await actions.uploadFile(file)
      // 传完顺手刷新一下 @ 候选——不然刚传的文件要等下次挂载/开菜单才出现在列表里。
      void refreshFiles()
    } catch {
      // 上传失败走全局错误横幅路径（同群聊 Composer 的既有约定）
    } finally {
      setUploading(false)
    }
  }

  async function handleSendImage(blob: Blob, filename: string): Promise<void> {
    setPendingImage(null)
    await uploadOne(new File([blob], filename, { type: blob.type || 'image/png' }))
  }

  /** 拖拽落区：第一张图片进标注器，其余文件（或没有图片时的全部文件）直接上传。 */
  function handleDrop(e: React.DragEvent<HTMLDivElement>): void {
    e.preventDefault()
    dragDepth.current = 0
    setIsDraggingOver(false)
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length === 0) return
    let tookImage = false
    for (const file of files) {
      if (!tookImage && file.type.startsWith('image/')) {
        tookImage = true
        setPendingImage(file)
        continue
      }
      void uploadOne(file)
    }
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>): void {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
  }

  function handleDragEnter(e: React.DragEvent<HTMLDivElement>): void {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    setIsDraggingOver(true)
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>): void {
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setIsDraggingOver(false)
  }

  /* ------------------------------------------------------------------
   * A8 · @ 引用工作区文件
   * ------------------------------------------------------------------
   * 列表不订阅任何实时事件（file_uploaded/file_output 都进的是消息流，不是
   * 这个组件的关心范围），靠三个时机兜住新鲜度：挂载时、@ 菜单每次打开时、
   * 以及这个 composer 自己上传成功之后——够用，不用为一个候选列表接一条
   * ws 订阅。
   */
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const refreshFiles = useCallback(async (): Promise<void> => {
    if (!token || !roomId) return
    try {
      const { files: next } = await sharedFolderApi.listFiles(token, roomId)
      setFiles(next)
    } catch {
      // 拿不到文件列表就让 @ 候选保持原样——不阻塞正常发消息
    }
  }, [token, roomId])

  useEffect(() => {
    void refreshFiles()
  }, [refreshFiles])

  const [mentionOpen, setMentionOpen] = useState(false)
  const mentionOpenRef = useRef(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionStart, setMentionStart] = useState<number | null>(null)

  const mentionCandidates = useMemo<WorkspaceFile[]>(() => {
    const q = mentionQuery.trim().toLowerCase()
    const pool = q ? files.filter((f) => f.relPath.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)) : files
    return pool.slice(0, MENTION_FILE_LIMIT)
  }, [files, mentionQuery])

  useEffect(() => {
    setMentionIndex(0)
  }, [mentionCandidates.length, mentionQuery])

  function updateMentionState(value: string, caret: number): void {
    const before = value.slice(0, caret)
    const match = before.match(/@([^\s@]*)$/)
    if (match) {
      setMentionStart(caret - match[0].length)
      setMentionQuery(match[1] ?? '')
      // 每次从"没在打 @"变成"在打 @"都顺手刷新一次候选——列表可能是几分钟前
      // 挂载时拉的旧快照，这时候用户很可能就是想找一个刚出现的新文件。
      if (!mentionOpenRef.current) void refreshFiles()
      mentionOpenRef.current = true
      setMentionOpen(true)
    } else {
      mentionOpenRef.current = false
      setMentionOpen(false)
      setMentionStart(null)
    }
  }

  function closeMention(): void {
    mentionOpenRef.current = false
    setMentionOpen(false)
    setMentionStart(null)
    setMentionQuery('')
  }

  function insertMentionFile(file: WorkspaceFile): void {
    const el = textareaRef.current
    const start = mentionStart
    if (start === null) return
    const caret = el?.selectionStart ?? text.length
    const mentionText = `@${file.relPath} `
    const newValue = text.slice(0, start) + mentionText + text.slice(caret)
    setText(newValue)
    closeMention()
    const pos = start + mentionText.length
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(pos, pos)
    })
  }

  /* ------------------------------------------------------------------
   * A15 · 本地 slash 命令
   * ------------------------------------------------------------------ */
  const slashOpen = focused && isSlashQuery(text)
  const slashCtx = {
    canCancelTask,
    canRetryTask,
    hasAgent: !!agent,
    hasActiveTask: !!activeTask,
    hasText: text.trim().length > 0,
  }
  const slashCandidates = useMemo<SlashCommand[]>(
    () => (slashOpen ? matchSlashCommands(text) : []),
    [slashOpen, text],
  )
  const [slashIndex, setSlashIndex] = useState(0)
  useEffect(() => {
    setSlashIndex(0)
  }, [slashCandidates.length, text])

  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [modelSaving, setModelSaving] = useState(false)
  const [modelError, setModelError] = useState<string | null>(null)

  const modelPickerValue: ModelPickerValue = useMemo(
    () => ({ providerId: agent?.providerId ?? null, model: agent?.model ?? null }),
    [agent?.providerId, agent?.model],
  )

  async function handleModelChange(next: ModelPickerValue): Promise<void> {
    if (!token || !agent) return
    setModelSaving(true)
    setModelError(null)
    try {
      const patch: agentApi.AgentPatchInput = { providerId: next.providerId }
      if (next.providerId && next.model) patch.model = next.model
      const { agent: updated } = await agentApi.updateAgent(token, roomId, agent.id, patch)
      onAgentUpdated(updated)
      setModelPickerOpen(false)
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err))
    } finally {
      setModelSaving(false)
    }
  }

  function runSlashCommand(cmd: SlashCommand): void {
    if (cmd.disabled?.(slashCtx)) return
    switch (cmd.id) {
      case 'new-session':
        void (async () => {
          try {
            const room = await actions.createRoom(WORKBENCH_DEFAULT_NAME, { kind: 'workbench' })
            await actions.selectRoom(room.id)
          } catch {
            // 建会话失败没有专门的提示位——全局错误横幅会接住（同其余 actions 的既有约定）
          }
        })()
        break
      case 'cancel':
        onCancelTask()
        break
      case 'retry':
        onRetryTask()
        break
      case 'model':
        setModelPickerOpen(true)
        break
      case 'files':
        onOpenFiles()
        break
      case 'clear':
        break
      case 'force-new':
        // 手机端没有 Cmd/Ctrl+Enter 可按，这条命令走的是同一个发送函数
        // （见 378 行附近键盘分支），行为完全一致：不带 taskId，服务端
        // 另起一轮而不是 steer 进正在跑的这一轮。
        handleSend({ forceNew: true })
        break
    }
    setText('')
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  /* ------------------------------------------------------------------
   * 发送 / 按键
   * ------------------------------------------------------------------ */
  function handleSend(opts?: { forceNew?: boolean }): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed, opts?.forceNew ? undefined : activeTask?.taskId)
    setText('')
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>): void {
    const value = e.target.value
    setText(value)
    if (!isSlashQuery(value)) updateMentionState(value, e.target.selectionStart ?? value.length)
    else closeMention()
  }

  function handleSelect(e: React.SyntheticEvent<HTMLTextAreaElement>): void {
    const el = e.currentTarget
    if (isSlashQuery(el.value)) return
    updateMentionState(el.value, el.selectionStart ?? el.value.length)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (slashOpen && slashCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashIndex((i) => (i + 1) % slashCandidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIndex((i) => (i - 1 + slashCandidates.length) % slashCandidates.length)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const chosen = slashCandidates[slashIndex]
        if (chosen && !chosen.disabled?.(slashCtx)) runSlashCommand(chosen)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setText('')
        return
      }
    }
    if (mentionOpen && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIndex((i) => (i + 1) % mentionCandidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const chosen = mentionCandidates[mentionIndex]
        if (chosen) insertMentionFile(chosen)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMention()
        return
      }
    }
    // A14 · Cmd/Ctrl+Enter 强制开新任务，不 steer（Enter 单独按仍然是 steer/续话既有行为）
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      handleSend({ forceNew: true })
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  /** 工具栏 @ 按钮：跟打字触发一样，插一个真实的 '@' 再弹菜单。 */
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

  const canSend = text.trim().length > 0

  return (
    <div className="wb-composer">
      <div className="wb-composer-col">
        {slashOpen && slashCandidates.length > 0 && (
          <div className="wb-slash-menu" role="listbox" aria-label="本地命令">
            {slashCandidates.map((c, i) => {
              const disabled = !!c.disabled?.(slashCtx)
              return (
                <button
                  type="button"
                  key={c.id}
                  className={`wb-slash-item${i === slashIndex ? ' wb-slash-item-active' : ''}${disabled ? ' wb-slash-item-disabled' : ''}`}
                  role="option"
                  aria-selected={i === slashIndex}
                  aria-disabled={disabled}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    if (!disabled) runSlashCommand(c)
                  }}
                  onMouseEnter={() => setSlashIndex(i)}
                >
                  <span className="wb-slash-item-trigger">{c.trigger}</span>
                  <span className="wb-slash-item-hint">{c.hint}</span>
                </button>
              )
            })}
          </div>
        )}

        {!slashOpen && mentionOpen && mentionCandidates.length > 0 && (
          <div className="wb-mention-menu" role="listbox" aria-label="提及工作区文件">
            {mentionCandidates.map((f, i) => (
              <button
                type="button"
                key={f.relPath}
                className={`wb-mention-item${i === mentionIndex ? ' wb-mention-item-active' : ''}`}
                role="option"
                aria-selected={i === mentionIndex}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertMentionFile(f)
                }}
                onMouseEnter={() => setMentionIndex(i)}
              >
                <FileBadge name={f.name} className="wb-mention-badge" />
                <span className="wb-mention-text">
                  <span className="wb-mention-name">{f.relPath}</span>
                  <span className="wb-mention-desc">{formatBytes(f.size)}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {!slashOpen && mentionOpen && files.length === 0 && (
          <div className="wb-mention-menu wb-mention-empty">还没有文件——上传一个，或者等{agentName}产出一个</div>
        )}

        {modelPickerOpen && agent && (
          <div className="wb-model-popover">
            <div className="wb-model-popover-head">
              <span>换 {agentName} 用的模型</span>
              <button
                type="button"
                className="wb-composer-icon-btn"
                onClick={() => {
                  setModelPickerOpen(false)
                  setModelError(null)
                }}
                aria-label="关闭"
              >
                <IconClose size={13} />
              </button>
            </div>
            <ModelPicker
              variant="embedded"
              roomId={roomId}
              value={modelPickerValue}
              onChange={handleModelChange}
              defaultOptionLabel="跟随群默认"
              busy={modelSaving}
              error={modelError}
            />
          </div>
        )}

        <div
          className={`wb-composer-box${isDraggingOver ? ' wb-composer-box-dragover' : ''}`}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {isDraggingOver && <div className="wb-composer-dropzone-hint">松手上传</div>}
          <button type="button" className="wb-composer-icon-btn" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
            <IconPaperclip size={16} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void uploadOne(file)
            }}
          />
          <button type="button" className="wb-composer-icon-btn" onClick={openMentionMenu} title="引用工作区文件" aria-label="引用工作区文件">
            <IconAt size={16} />
          </button>
          {uploading && <span className="wb-composer-uploading">上传中…</span>}
          <textarea
            ref={textareaRef}
            className="wb-composer-input"
            rows={1}
            placeholder={`给${agentName}发消息、或者插一句纠偏…（可粘贴截图、@ 引用文件、/ 打命令）`}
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
          />
          <button type="button" className="wb-composer-send" onClick={() => handleSend()} disabled={!canSend}>
            <IconArrowUp size={15} />
          </button>
        </div>
        <div className="wb-composer-hint">
          {activeTask
            ? `Enter 发送，Shift+Enter 换行，Cmd/Ctrl+Enter 强制开新任务——普通发送会追加进${agentName}正在跑的这一轮`
            : 'Enter 发送，Shift+Enter 换行 · @ 引用文件 · / 打命令 · 可直接粘贴或拖拽截图'}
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
