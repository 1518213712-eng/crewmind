/*
 * 工作台会话视图——一个人 × 一位同事的深度工作区（Room.kind==='workbench'）。
 * 消息流与 item 流合排：工具 chip / 终端块 / diff 卡 / 审批卡直接摊在主流
 * 里（ProcessTimeline，components/workitems/），不折叠进任务卡——这正是
 * 路线 1 的主张（design/layout-route1-modes.html 顶注第 4 条）。
 *
 * 顶栏中断走 cancel_task；composer 发送时如果有正在跑的任务，带上它的
 * taskId 当 threadId，服务端 manager.ts 会直接 steer（不弹冲突框，见
 * protocol.ts "turn/steer" 一节）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentMember } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../../store/AppContext'
import * as agentApi from '../../agentApi'
import { avatarUrlForId, humanInitial } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import { formatClock, formatDuration } from '../../utils/format'
import { buildDurationMap } from '../taskPresentation'
import { buildWorkbenchStream, type WorkbenchStreamEntry } from '../../utils/workbenchStream'
import ProcessTimeline, { type ProcessAtom } from '../workitems/ProcessTimeline'
import ContextWarningBar from '../workitems/ContextWarningBar'
import { IconGauge, IconRect, IconSliders, IconClose, IconCopy, IconFolder } from '../Icons'
import { IconPencil } from '../CollabIcons'
import { MobileBackIcon } from '../mobile/MobileKit'
import { PortalMenu, PortalToast, type MenuAnchor, type MenuItem } from '../PortalMenu'
import { activityFor } from '../ColleagueRail'
import ColleagueProfile from '../ColleagueProfile'
import FilesPanel from '../FilesPanel'
import WorkbenchComposer from './WorkbenchComposer'
import { WORKBENCH_DEFAULT_NAME, workbenchDisplayName } from '../../utils/workbenchName'
import '../../styles/workbench.css'
// 2026-08-21 用户实拍报障：人类消息气泡要和群聊同款（右对齐卡片气泡，不是
// 全宽白色大卡）。不复制一份 CSS，直接引用群聊消息气泡（ChatMessageBubble.tsx）
// 用的这份样式表，复用 .msg-human/.msg-card/.msg-prose 等既有类——跟落地页
// 字体文件复用同一条"引用同一份，不复制"的纪律。Timeline.tsx 已经引用过
// 这份表，这里是第二处引用，Vite 按 URL 去重，不会打包两份。
import '../../styles/message.css'

/*
 * 消息气泡的长按/右键菜单外壳——Timeline.tsx 的 SelectableRow 是这一套
 * 手势的原版（长按判定：pointerType 'touch'、500ms、10px 位移取消），
 * 工作台的消息轮次原先完全没接这一层（W1 交付时漏了，见 AGENT_BRIEF
 * 交接）。工作台没有转发/多选/撤回这些群聊语义，菜单先只给「复制」——
 * 跟桌面右键待遇一致（这里桌面此前也没有菜单，一并补上，而不是只给
 * 手机端一份手机独有的行为）。
 */
function WbSelectableTurn({
  className,
  copyText,
  children,
}: {
  className: string
  copyText: string
  children: React.ReactNode
}): React.ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const longPressTimer = useRef<number | null>(null)
  const longPressStart = useRef<{ x: number; y: number } | null>(null)
  const longPressMoved = useRef(false)

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }, [])
  useEffect(() => clearLongPress, [clearLongPress])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(null), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function handleCopy(): Promise<void> {
    if (!copyText) return
    try {
      await navigator.clipboard.writeText(copyText)
      setCopied('已复制')
    } catch {
      setCopied('复制失败，请手动选中')
    }
  }

  const items: MenuItem[] = [
    { key: 'copy', label: '复制', icon: <IconCopy size={14} />, onSelect: () => void handleCopy() },
  ]

  return (
    <div
      className={className}
      onContextMenu={(e) => {
        e.preventDefault()
        setAnchor({ x: e.clientX, y: e.clientY })
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') return
        longPressStart.current = { x: e.clientX, y: e.clientY }
        longPressMoved.current = false
        clearLongPress()
        longPressTimer.current = window.setTimeout(() => {
          if (!longPressMoved.current && longPressStart.current) {
            setAnchor({ x: longPressStart.current.x, y: longPressStart.current.y })
          }
        }, 500)
      }}
      onPointerMove={(e) => {
        if (!longPressStart.current) return
        const dx = e.clientX - longPressStart.current.x
        const dy = e.clientY - longPressStart.current.y
        if (Math.hypot(dx, dy) > 10) {
          longPressMoved.current = true
          clearLongPress()
        }
      }}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
    >
      {children}
      {anchor && <PortalMenu anchor={anchor} items={items} onClose={() => setAnchor(null)} ariaLabel="消息操作" />}
      {copied && <PortalToast text={copied} />}
    </div>
  )
}

type RenderBlock =
  | { kind: 'message'; entry: Extract<WorkbenchStreamEntry, { kind: 'message' }> }
  | { kind: 'context_warning'; entry: Extract<WorkbenchStreamEntry, { kind: 'context_warning' }> }
  | { kind: 'process'; atoms: ProcessAtom[] }

/**
 * 把扁平流按"消息 / 房间级告警 / 连续的过程原子"分段，方便渲染成一段段
 * 视觉块。process 原子直接透传 stream 里的条目本身（ProcessAtom 现在就是
 * ProcessStreamEntry 的别名，见 ProcessTimeline.tsx），不用照着 kind
 * 逐个重新搭一份——2026-08-21 事件种类从 2 种扩到 7 种之后，那样写迟早漏掉
 * 新 kind。
 */
function groupForRender(stream: WorkbenchStreamEntry[]): RenderBlock[] {
  const out: RenderBlock[] = []
  let buf: ProcessAtom[] = []
  function flush(): void {
    if (buf.length > 0) {
      out.push({ kind: 'process', atoms: buf })
      buf = []
    }
  }
  for (const entry of stream) {
    if (entry.kind === 'message') {
      flush()
      out.push({ kind: 'message', entry })
    } else if (entry.kind === 'context_warning') {
      flush()
      out.push({ kind: 'context_warning', entry })
    } else {
      buf.push(entry)
    }
  }
  flush()
  return out
}

export default function WorkbenchView({ roomId, onBack }: { roomId: string; onBack?: () => void }): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const roomData = useRoomData(roomId)
  const roomTasks = useRoomTasks(roomId)
  const room = state.rooms.find((r) => r.id === roomId)

  const [agent, setAgent] = useState<AgentMember | null>(null)
  useEffect(() => {
    const token = state.token
    if (!token || !room?.boundAgentMemberId) return
    let cancelled = false
    agentApi
      .listRoomAgents(token, roomId)
      .then(({ agents }) => {
        if (cancelled) return
        setAgent(agents.find((a) => a.id === room.boundAgentMemberId) ?? agents[0] ?? null)
      })
      .catch(() => {
        // 拿不到就用占位——名字栏退化成"同事"，不阻塞其余渲染
      })
    return () => {
      cancelled = true
    }
  }, [state.token, roomId, room?.boundAgentMemberId])

  /**
   * agent_context_warning 带着新的 contextUsage 广播过来，但 `agent` 是拉
   * 花名册那一刻的快照——同 ColleagueRail.tsx 的同名 effect，把它就地贴回
   * 去，头部的容量条才不会跟流里刚出现的告警条读数对不上（一个说 82%，
   * 一个还停在拉取那一刻的 40%）。
   */
  useEffect(() => {
    const warnings = roomData.events.filter(
      (e): e is Extract<typeof e, { type: 'agent_context_warning' }> => e.type === 'agent_context_warning',
    )
    if (warnings.length === 0) return
    setAgent((prev) => {
      if (!prev) return prev
      const latest = warnings.filter((w) => w.agentMemberId === prev.id).pop()
      if (!latest || latest.contextUsage === prev.contextUsage) return prev
      return { ...prev, contextUsage: latest.contextUsage }
    })
  }, [roomData.events])

  /**
   * 头像点击 → 同事档案（2026-08-21 手机报障 #4）。群聊那边走的是
   * ColleagueRail.tsx 的 openColleagueProfile 全局广播 + 那个组件自己
   * portal 渲染 ColleagueProfile；工作台会话根本不挂载 ColleagueRail
   * （路线 1 是一对一深度会话，没有那一整条常驻栏），广播了也没人接。
   * 这里既然已经手头攥着这个会话唯一绑定的 agent，不用绕全局事件那一圈，
   * 直接开本地状态、自己 portal 到 body（原因同 ColleagueRail 那份注释：
   * 手机断点不确定这层 DOM 会不会被某个祖先 display:none 掉，portal 出去
   * 最保险）。hideRetire：工作台会话没有换人/招新/删会话的 UI，退休掉
   * 这唯一绑定的同事会把会话变成孤儿，这个入口不给这个按钮。
   */
  const [profileOpen, setProfileOpen] = useState(false)

  const [infoOpen, setInfoOpen] = useState(false)
  // A5 · 工作区文件入口：顶栏挂群聊侧现成的 FilesPanel（含预览/版本/
  // OnlyOffice 编辑），本次会话产出的文件此前在工作台完全没地方看
  // （GAP-WORKBENCH.md A5：「工作台没有工作区任何入口」）。跟信息抽屉
  // 互斥——两个都是从右边滑入的覆盖层，同时开会叠在一起。
  const [filesOpen, setFilesOpen] = useState(false)
  const streamEndRef = useRef<HTMLDivElement>(null)

  const runningTask = roomTasks.find((t) => t.status === 'running')
  const queuedTask = roomTasks.find((t) => t.status === 'queued')
  const activeTask = runningTask ?? queuedTask
  const latestTask = [...roomTasks].sort((a, b) => b.createdAt - a.createdAt)[0]

  const stream = useMemo(() => buildWorkbenchStream(roomData.messages, roomData.events), [roomData.messages, roomData.events])
  const blocks = useMemo(() => groupForRender(stream), [stream])
  const durationByTask = useMemo(() => buildDurationMap(roomData.events), [roomData.events])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ block: 'end' })
  }, [stream.length])

  /*
   * A14 · 键盘快捷键（GAP-WORKBENCH.md 线 3）。Cmd/Ctrl+Enter 强制开新任务
   * 那一条挂在 composer 自己的 textarea keydown 上（WorkbenchComposer.tsx，
   * 跟输入内容强相关）；这里管的是几个随时该起作用、跟正在打的字无关的：
   *
   * Esc 中断——先看 `e.defaultPrevented`：mention/slash 菜单、标题改名输入框
   * 都有自己的 Escape 处理并各自 preventDefault，React 的委托监听挂在
   * #root（低于 document），冒泡到这个 document 监听器时如果已经被消费过，
   * 就让路——不会抢在"先关掉小弹层"前面把任务也断了。
   *
   * Cmd/Ctrl+N 开新工作台会话；Cmd/Ctrl+↑/↓ 切到上一个/下一个工作台会话——
   * 排序用当前已经在 state 里的实时任务时间兜底房间创建时间，是
   * WorkbenchList.tsx 分组排序的简化版（那边为了显示"最后活动时间"会对
   * 没打开过的会话额外拉一次 REST 快照；键盘导航没必要为这个再发一轮
   * 请求，退化成"这次会话里已经看到的"够用——已知局限见交付报告）。
   */
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.defaultPrevented) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod && e.key === 'Escape') {
        if (!runningTask) return
        e.preventDefault()
        actions.cancelTask(runningTask.taskId)
        return
      }
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void (async () => {
          try {
            const room = await actions.createRoom(WORKBENCH_DEFAULT_NAME, { kind: 'workbench' })
            await actions.selectRoom(room.id)
          } catch {
            // 没有专门的提示位——全局错误横幅接住（同其余 actions 的既有约定）
          }
        })()
        return
      }
      if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const wbRooms = state.rooms.filter((r) => r.kind === 'workbench')
        if (wbRooms.length < 2) return
        const lastActivity = (id: string): number => {
          const tasks = state.roomTasks[id]
          if (tasks && tasks.length > 0) return Math.max(...tasks.map((t) => t.createdAt))
          return state.rooms.find((r) => r.id === id)?.createdAt ?? 0
        }
        const ordered = [...wbRooms].sort((a, b) => lastActivity(b.id) - lastActivity(a.id))
        const idx = ordered.findIndex((r) => r.id === roomId)
        if (idx === -1) return
        e.preventDefault()
        const nextIdx = e.key === 'ArrowUp' ? (idx - 1 + ordered.length) % ordered.length : (idx + 1) % ordered.length
        const next = ordered[nextIdx]
        if (next) void actions.selectRoom(next.id)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [runningTask, roomId, state.rooms, state.roomTasks, actions])

  const name = agent?.name ?? '同事'
  // 会话头部显示名（体验补全 F1）——用户重命名过这个会话就显示那个名字，
  // 没改过就维持原有行为（显示同事的名字）。上面这个 `name` 本身在别处
  // （composer 占位文案、气泡署名等）仍然指"同事"，不受这次改动影响——
  // 只有标题这一处需要换成"会话"的名字。
  const headerName = workbenchDisplayName(room?.name, name)

  const [titleEditing, setTitleEditing] = useState(false)
  const [titleValue, setTitleValue] = useState('')
  const [titleBusy, setTitleBusy] = useState(false)
  const [titleError, setTitleError] = useState<string | null>(null)

  function startTitleEdit(): void {
    if (!room) return
    setTitleValue(room.name)
    setTitleError(null)
    setTitleEditing(true)
  }

  async function commitTitleEdit(): Promise<void> {
    if (!room) return
    const nextName = titleValue.trim()
    if (!nextName || nextName === room.name) {
      setTitleEditing(false)
      return
    }
    setTitleBusy(true)
    setTitleError(null)
    try {
      await actions.renameRoom(room.id, nextName)
      setTitleEditing(false)
    } catch (err) {
      setTitleError(err instanceof Error ? err.message : String(err))
    } finally {
      setTitleBusy(false)
    }
  }

  /*
   * A2 · 状态药丸补 error/done 两态。此前只认 running/queued，其余一律
   * 「空闲」——一个任务刚失败，顶栏却说"空闲"，是 GAP-WORKBENCH.md 里
   * "任务失败完全无声"的另一半（流里没有卡是一半，顶栏说了假话是另一半）。
   * 没有正在跑/排队的任务时，跟着最近一个任务的终态走；`cancelled` 沿用
   * WorkbenchList.tsx 已经定的映射（视觉上归为中性 idle 而非危险色——终止
   * 是人主动叫停，不是失败），只是这里把文案从"空闲"换成"已终止"，不
   * 让两种截然不同的情况读成同一句话。
   */
  const statusPill =
    runningTask
      ? { cls: 'running', label: '运行中' }
      : queuedTask
        ? { cls: 'wait', label: '排队中' }
        : latestTask?.status === 'error'
          ? { cls: 'error', label: '出错了' }
          : latestTask?.status === 'done'
            ? { cls: 'done', label: '已完成' }
            : latestTask?.status === 'cancelled'
              ? { cls: 'idle', label: '已终止' }
              : { cls: 'idle', label: '空闲' }

  const elapsed = runningTask
    ? formatDuration(Date.now() - runningTask.createdAt)
    : latestTask
      ? (durationByTask.get(latestTask.taskId) !== undefined ? formatDuration(durationByTask.get(latestTask.taskId)!) : '—')
      : '—'

  const patchCount = stream.filter((e) => e.kind === 'items' && e.items.some((i) => i.item.kind === 'patch')).length
  const itemCount = stream.filter((e) => e.kind === 'items').reduce((n, e) => n + (e.kind === 'items' ? e.items.length : 0), 0)

  return (
    <div className="wb-view">
      <div className="wb-header">
        {onBack && (
          <button type="button" className="wb-back" onClick={onBack} aria-label="返回">
            <MobileBackIcon size={18} />
          </button>
        )}
        {agent ? (
          <button
            type="button"
            className="wb-header-avatar-btn"
            onClick={() => setProfileOpen(true)}
            aria-label={`查看 ${name} 的档案`}
          >
            <img className="wb-header-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
          </button>
        ) : (
          <span className="wb-header-avatar wb-avatar-fallback">{humanInitial(name)}</span>
        )}
        <div className="wb-header-titles">
          <div className="wb-header-top">
            {titleEditing ? (
              <input
                className="wb-header-name-input"
                value={titleValue}
                maxLength={60}
                autoFocus
                disabled={titleBusy}
                onChange={(e) => setTitleValue(e.target.value)}
                onBlur={() => void commitTitleEdit()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void commitTitleEdit()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setTitleEditing(false)
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="wb-header-name-btn"
                onClick={startTitleEdit}
                disabled={!room}
                title="点击给这个会话改名"
              >
                <span className="wb-header-name">{headerName}</span>
                <IconPencil size={12} className="wb-header-name-edit-icon" />
              </button>
            )}
            <span className={`wb-status-pill wb-status-pill-${statusPill.cls}`}>
              <span className={`wb-status-dot wb-status-dot-${statusPill.cls}`} />
              {statusPill.label}
            </span>
          </div>
          <div className="wb-header-task" title={activeTask?.prompt ?? latestTask?.prompt ?? ''}>
            {activeTask?.prompt ?? latestTask?.prompt ?? '还没有派过活——在下面直接说'}
          </div>
          {titleError && <div className="wb-header-name-error">{titleError}</div>}
        </div>
        <div className="wb-header-right">
          {agent && (
            <span className="wb-ctx-meter" title="上下文用量">
              <IconGauge size={13} />
              <span className="wb-ctx-meter-track">
                <span className="wb-ctx-meter-fill" style={{ width: `${Math.round(agent.contextUsage * 100)}%` }} />
              </span>
              <span className="wb-ctx-meter-text">{Math.round(agent.contextUsage * 100)}%</span>
            </span>
          )}
          {agent && <span className="wb-model-chip">{agent.model}</span>}
          <button
            type="button"
            className="wb-btn-outline"
            disabled={!runningTask}
            onClick={() => runningTask && actions.cancelTask(runningTask.taskId)}
          >
            <IconRect size={13} />
            中断
          </button>
          <button
            type="button"
            className={`wb-btn-icon${filesOpen ? ' active' : ''}`}
            onClick={() =>
              setFilesOpen((v) => {
                if (!v) setInfoOpen(false)
                return !v
              })
            }
            title="本次会话产出的文件"
          >
            <IconFolder size={16} />
          </button>
          <button
            type="button"
            className={`wb-btn-icon${infoOpen ? ' active' : ''}`}
            onClick={() =>
              setInfoOpen((v) => {
                if (!v) setFilesOpen(false)
                return !v
              })
            }
            title="本次会话信息"
          >
            <IconSliders size={16} />
          </button>
        </div>
      </div>

      <div className="wb-stream">
        <div className="wb-stream-col">
          {blocks.length === 0 && (
            <div className="wb-stream-empty">还没有消息——在下面告诉 {name} 你想让 TA 做什么。</div>
          )}
          {blocks.map((block, i) => {
            if (block.kind === 'message') {
              const m = block.entry.message
              if (m.kind === 'system') {
                return (
                  <div key={block.entry.key} className="wb-sys-line">
                    {m.text}
                  </div>
                )
              }
              const isUser = m.kind === 'user'
              // 人类消息（isUser）复用群聊气泡的样式类（ChatMessageBubble.tsx
              // "自己的消息：灰底胶囊卡"那一段的同一套类名：msg-human/
              // msg-human-own/msg-human-main/msg-card/msg-prose），右对齐、
              // 同一张宽度上限（82%）、同一套圆角配方——不是重新画一份视觉
              // 相近但不同源的卡片。agent 消息维持工作台原有的 IM 平铺形态
              // （wb-turn-avatar/wb-turn-text），不受这次改动影响。
              if (isUser) {
                return (
                  <WbSelectableTurn
                    key={block.entry.key}
                    className="msg-human msg-human-own cm-enter"
                    copyText={m.text}
                  >
                    <div className="msg-human-main">
                      <div className="msg-meta">
                        <span className="msg-meta-time">{formatClock(m.createdAt)}</span>
                      </div>
                      <div className="msg-card">
                        <div className="msg-prose">{m.text}</div>
                      </div>
                    </div>
                  </WbSelectableTurn>
                )
              }
              return (
                <WbSelectableTurn key={block.entry.key} className="wb-turn" copyText={m.text}>
                  {agent ? (
                    <img className="wb-turn-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
                  ) : (
                    <span className="wb-turn-avatar wb-avatar-fallback">{humanInitial(name)}</span>
                  )}
                  <div className="wb-turn-body">
                    <div className="wb-turn-meta">
                      <b>{name}</b>
                      <span>{formatClock(m.createdAt)}</span>
                    </div>
                    <div className="wb-turn-text">{m.text}</div>
                  </div>
                </WbSelectableTurn>
              )
            }
            if (block.kind === 'context_warning') {
              return <ContextWarningBar key={block.entry.key} entry={block.entry} />
            }
            return (
              <ProcessTimeline
                key={`process-${i}`}
                atoms={block.atoms}
                itemDeltas={state.itemDeltas}
                currentUserId={state.user?.id ?? null}
                resolveAskedOfName={(userId) => state.users[userId]?.name}
                onResolveApproval={actions.resolveApproval}
                onRetryTask={actions.retryTask}
                agentName={name}
                agentAvatarUrl={agent ? avatarUrlForId(agent.id, theme) : undefined}
                agentMemberId={agent?.id}
              />
            )
          })}
          <div ref={streamEndRef} />
        </div>
      </div>

      <WorkbenchComposer
        roomId={roomId}
        agentName={name}
        activeTask={activeTask}
        latestTask={latestTask}
        agent={agent}
        onAgentUpdated={setAgent}
        canCancelTask={!!runningTask}
        onCancelTask={() => runningTask && actions.cancelTask(runningTask.taskId)}
        canRetryTask={latestTask?.status === 'error' || latestTask?.status === 'cancelled'}
        onRetryTask={() => latestTask && actions.retryTask(latestTask.taskId)}
        onOpenFiles={() =>
          setFilesOpen((v) => {
            if (!v) setInfoOpen(false)
            return !v
          })
        }
      />

      <div className={`wb-info-drawer${infoOpen ? ' open' : ''}`}>
        <div className="wb-info-drawer-head">
          <h4>本次会话</h4>
          <button type="button" className="wb-btn-icon" onClick={() => setInfoOpen(false)}>
            <IconClose size={15} />
          </button>
        </div>
        <div className="wb-info-drawer-body">
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">已用工具</span>
            <span className="wb-info-stat-value">{itemCount} 次</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">改动文件</span>
            <span className="wb-info-stat-value">{patchCount} 个</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">耗时</span>
            <span className="wb-info-stat-value">{elapsed}</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">模型</span>
            <span className="wb-info-stat-value">{agent?.model ?? '—'}</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">上下文</span>
            <span className="wb-info-stat-value">{agent ? `${Math.round(agent.contextUsage * 100)}%` : '—'}</span>
          </div>
        </div>
      </div>

      {/*
        A5 · 工作区文件抽屉——同一份群聊 FilesPanel（上传/产出/归档三分区，
        含预览、版本历史、OnlyOffice 在线编辑），组件本体不改一行，只是挂
        进这个贴右侧的容器。条件挂载而不是常驻 + transform 切换（跟
        wb-info-drawer 那种不一样）：FilesPanel 自己在 ≤640px 断点会切成
        `position:fixed; inset:0` 整屏浮层（filesPanel.css），如果外面套一层
        带 transform 的抽屉容器，会把这层 fixed 意外钉在抽屉的包含块上而不是
        视口——转成条件挂载 + 无 transform 的容器就不会撞上这个坑，FilesPanel
        自己的 cm-pop-in 入场动效已经够用，不需要再叠一层滑入。关闭时整个
        卸载，FilesPanel 内部的轮询定时器（REFRESH_INTERVAL_MS）跟着清掉。
      */}
      {filesOpen && (
        <div className="wb-files-drawer">
          <FilesPanel roomId={roomId} onClose={() => setFilesOpen(false)} />
        </div>
      )}

      {profileOpen &&
        agent &&
        createPortal(
          <ColleagueProfile
            roomId={roomId}
            agent={agent}
            activity={activityFor(agent.id, roomTasks)}
            otherActiveAgents={[]}
            onClose={() => setProfileOpen(false)}
            onUpdated={(updated) => setAgent(updated)}
            onArchived={() => setProfileOpen(false)}
            hideRetire
          />,
          document.body,
        )}
    </div>
  )
}
