import React, { useEffect, useMemo, useRef } from 'react'
import type { AgentEvent } from '@shared/protocol'
import type { TimelineItem } from '../utils/timeline'
import ChatMessageBubble from './ChatMessageBubble'
import FileMessage, { type FileMessageSender } from './FileMessage'
import { type RoomFileEvent } from './FileEventCard'
import { WorkingDots } from './Icons'
import { artProps, BUTLER_AVATAR_URL } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/message.css'
import '../styles/timelineEvents.css'

/** 中文日期分隔线的文案：今天 / 昨天 / 8月15日 / 2025年8月15日 */
function formatDayLabel(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const startOf = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayDiff = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (dayDiff === 0) return '今天'
  if (dayDiff === 1) return '昨天'
  const md = `${d.getMonth() + 1}月${d.getDate()}日`
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}年${md}`
}

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/**
 * 连续同发送者的消息合并显示：首条带头像与名字，后续只有正文。
 * 中间夹了任务卡、系统消息，或与上一条相隔超过 5 分钟，都重新起一组
 * —— 时间跨度太大时再合并会让人误以为是连着说的。
 */
const GROUP_GAP_MS = 5 * 60 * 1000

/**
 * `file_uploaded` / `file_edited` 是**房间级**事件（协议里它们没有 taskId），
 * buildTimeline 只把带 taskId 的事件收进任务卡，所以这两个必须在这里单独并进主流。
 * 刻意不去改 utils/timeline.ts 的 TimelineItem 联合类型：那个模块同时喂着任务卡，
 * 而这里只是"主流多了两种行"这一件事。
 */
function isRoomFileEvent(event: AgentEvent): event is RoomFileEvent {
  return event.type === 'file_uploaded' || event.type === 'file_edited'
}

/**
 * 上传成功后 AppContext 会先塞一条本地系统消息「已上传文件「X」」做乐观反馈；
 * 服务端随后广播 file_uploaded，于是同一件事会出现两遍。真相以服务端事件为准，
 * 所以这里把被顶替掉的那条本地占位消息滤掉（只认 `local-` 前缀的本地条目，
 * 服务端真正落库的系统消息不受影响）。
 */
const LOCAL_UPLOAD_TEXT = /^已上传文件「(.+)」$/
const LOCAL_UPLOAD_WINDOW_MS = 5 * 60 * 1000

function supersededByUploadEvent(item: TimelineItem, uploads: FileUploadRef[]): boolean {
  if (item.kind !== 'message') return false
  const m = item.message
  if (m.kind !== 'system' || !m.id.startsWith('local-')) return false
  const match = LOCAL_UPLOAD_TEXT.exec(m.text)
  if (!match) return false
  const name = match[1]
  return uploads.some((u) => u.name === name && Math.abs(u.createdAt - m.createdAt) < LOCAL_UPLOAD_WINDOW_MS)
}

interface FileUploadRef {
  name: string
  createdAt: number
}

/*
 * ============================================================================
 * 主流四形态白名单（v3「IM 拟真」）
 * ============================================================================
 *
 * 群聊就是群聊。主流里**只允许**这四种行存在：
 *
 *   1. 人的消息        <ChatMessageBubble kind="user">
 *   2. agent 的消息    <ChatMessageBubble kind="agent">
 *   3. 文件消息        <FileMessage>  —— agent 产出与人上传共用同一形态
 *   4. 系统小字        居中一行灰字（谁加入了、谁终止了谁的任务）
 *
 * 全部退出主流的（去处是任务中心，审计一条不丢）：
 *   · 任务卡整张 —— 派单卡、工具 chip 轨迹、思考了 N 秒、耗时 / 模型元信息
 *   · 文件事件大卡（FileEventCard）—— 降级成文件消息或系统小字
 *   · 思考计秒指示 —— 换成 IM 的「正在输入…」
 *
 * 关键在于：**这一整层重组只发生在表现层。**
 * buildTimeline 仍然照旧产出任务分组，store、协议、事件流一个字节都没动 ——
 * 这里只是决定"一个任务在群里该长什么样"，答案是：
 * 它只该露出同事说的话和发的文件，过程收进抽屉。
 */

/** 主流里真正会被渲染成一条消息的那种 TimelineItem。任务不在其列——它在 buildRows 里已经被拆成文件消息与系统行。 */
type MessageItem = Extract<TimelineItem, { kind: 'message' }>

type Row =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'item'; key: string; item: MessageItem; startsGroup: boolean }
  | { kind: 'fileMsg'; key: string; msg: FileMsgEntry; startsGroup: boolean }
  | { kind: 'sysLine'; key: string; text: string }

/** 一条文件消息的全部渲染材料，来源可能是任务产出，也可能是人上传。 */
interface FileMsgEntry {
  sortKey: number
  senderKey: string
  sender: FileMessageSender
  name: string
  relPath: string
  size: number
  downloadUrl: string
  version?: number
}

type Entry = { sortKey: number } & (
  | { type: 'item'; item: MessageItem }
  | { type: 'fileMsg'; msg: FileMsgEntry }
  | { type: 'sysLine'; text: string }
)

/** 任务里"谁在干活"的身份，用来给它产出的文件署名。 */
export interface TaskIdentity {
  name: string
  avatarUrl: string
}

function baseNameOf(relPath: string): string {
  return relPath.split('/').pop() || relPath
}

/**
 * 把一个任务分组拆成它该在主流里留下的**唯一**痕迹：它产出的文件。
 *
 * 其余所有事件（butler_plan / tool_use / task_done / 耗时 / 模型…）在这里
 * 被**有意丢弃** —— 它们仍然完整地存在于 store 与任务中心里，只是不再进群。
 * 同事在群里发文件，不会顺带把自己的工时表也贴出来。
 */
function fileMessagesFromTask(
  task: Extract<TimelineItem, { kind: 'task' }>['task'],
  identity: TaskIdentity,
): FileMsgEntry[] {
  const out: FileMsgEntry[] = []
  const seen = new Set<string>()
  for (const event of task.events) {
    if (event.type === 'file_output') {
      if (seen.has(event.file.relPath)) continue
      seen.add(event.file.relPath)
      out.push({
        sortKey: event.createdAt,
        senderKey: `agent:${task.taskId}`,
        sender: { kind: 'agent', name: identity.name, avatarUrl: identity.avatarUrl },
        name: event.file.name,
        relPath: event.file.relPath,
        size: event.file.size,
        downloadUrl: event.file.downloadUrl,
      })
    }
  }
  return out
}

function buildRows(
  items: TimelineItem[],
  events: AgentEvent[],
  identityFor: (taskId: string) => TaskIdentity,
): Row[] {
  const fileEvents = events.filter(isRoomFileEvent)
  const uploads: FileUploadRef[] = fileEvents
    .filter((e): e is Extract<RoomFileEvent, { type: 'file_uploaded' }> => e.type === 'file_uploaded')
    .map((e) => ({ name: e.file.name, createdAt: e.createdAt }))

  const entries: Entry[] = []

  for (const item of items) {
    if (supersededByUploadEvent(item, uploads)) continue
    if (item.kind === 'task') {
      // 任务本身不进群 —— 只有它发出来的文件进群。
      for (const msg of fileMessagesFromTask(item.task, identityFor(item.task.taskId))) {
        entries.push({ sortKey: msg.sortKey, type: 'fileMsg', msg })
      }
      // 被人终止的任务在群里留一行系统小字，因为那是**人做的动作**，
      // 群里其他人有权知道。失败与完成不留 —— 完成会有汇报消息，
      // 失败该找发起人，不该在群里刷屏。
      const cancelled = item.task.events.find((e) => e.type === 'task_cancelled')
      if (cancelled && cancelled.type === 'task_cancelled') {
        const who = identityFor(item.task.taskId).name
        entries.push({
          sortKey: cancelled.createdAt,
          type: 'sysLine',
          text: `${cancelled.cancelledBy ?? '有人'} 终止了 ${who} 的任务`,
        })
      }
      continue
    }
    entries.push({ sortKey: item.sortKey, type: 'item', item })
  }

  for (const event of fileEvents) {
    if (event.type === 'file_uploaded') {
      // 人上传的文件 = 人发的文件消息，和 agent 发的长得一模一样。
      entries.push({
        sortKey: event.createdAt,
        type: 'fileMsg',
        msg: {
          sortKey: event.createdAt,
          senderKey: `user:${event.uploadedBy}`,
          sender: { kind: 'user', name: event.uploadedBy },
          name: event.file.name,
          relPath: event.file.relPath,
          size: event.file.size,
          downloadUrl: event.file.downloadUrl,
        },
      })
    } else {
      // 编辑不是"发了个新文件"，是对已有文件动了一下 —— 一行系统小字就够。
      entries.push({
        sortKey: event.createdAt,
        type: 'sysLine',
        text: `${event.editedBy} 编辑了 ${baseNameOf(event.relPath)}（v${event.version.version}）`,
      })
    }
  }

  entries.sort((a, b) => a.sortKey - b.sortKey)

  const rows: Row[] = []
  let lastDay: string | null = null
  let lastSenderKey: string | null = null
  let lastTs = 0
  let seq = 0

  for (const entry of entries) {
    seq += 1
    const day = dayKey(entry.sortKey)
    if (day !== lastDay) {
      rows.push({ kind: 'day', key: `day-${day}`, label: formatDayLabel(entry.sortKey) })
      lastDay = day
      lastSenderKey = null
    }

    if (entry.type === 'sysLine') {
      rows.push({ kind: 'sysLine', key: `sys-${entry.sortKey}-${seq}`, text: entry.text })
      lastSenderKey = null
      lastTs = entry.sortKey
      continue
    }

    if (entry.type === 'fileMsg') {
      const startsGroup =
        entry.msg.senderKey !== lastSenderKey || entry.sortKey - lastTs > GROUP_GAP_MS
      rows.push({
        kind: 'fileMsg',
        key: `fm-${entry.msg.relPath}-${entry.sortKey}-${seq}`,
        msg: entry.msg,
        startsGroup,
      })
      lastSenderKey = entry.msg.senderKey
      lastTs = entry.sortKey
      continue
    }

    const m = entry.item.message
    // 系统消息自成一行，且会打断前后的合并分组
    const senderKey = m.kind === 'system' ? null : `${m.kind}:${m.senderId}`
    const startsGroup =
      senderKey === null || senderKey !== lastSenderKey || entry.sortKey - lastTs > GROUP_GAP_MS
    rows.push({ kind: 'item', key: entry.item.key, item: entry.item, startsGroup })
    lastSenderKey = senderKey
    lastTs = entry.sortKey
  }

  return rows
}

interface TimelineProps {
  items: TimelineItem[]
  /**
   * 该房间的完整事件流。用来渲染没有 taskId 的房间级文件事件；
   * 带 taskId 的事件已经被 buildTimeline 收进任务分组里了。
   */
  events?: AgentEvent[]
  /**
   * 尾部的打字指示（v3「IM 拟真」）。
   *
   * v2 这里是"正在思考 / 正在处理"两档带计秒的状态指示 —— 那是**工作台**的说法。
   * v3 换成 IM 的经典形态「小林正在输入…」：同事在干活的时候，
   * 群里看到的就该和真人打字时一模一样。思考 / 处理的细分不再在主流区分
   * （同事栏里仍然看得到具体在做什么），因为在真的群聊里，
   * 你也不知道对面是在想还是在敲，你只知道**他在回你**。
   */
  typing?: { names: string[] } | null
  /** 用来给任务产出的文件署名：taskId → 这个任务是谁在干。 */
  identityFor?: (taskId: string) => TaskIdentity
}

const NO_EVENTS: AgentEvent[] = []
const FALLBACK_IDENTITY: TaskIdentity = { name: '管家', avatarUrl: BUTLER_AVATAR_URL }

/** 「小林正在输入…」/「小林、小云正在输入…」/「3 位同事正在输入…」 */
function typingLabel(names: string[]): string {
  if (names.length === 1) return `${names[0]}正在输入…`
  if (names.length === 2) return `${names[0]}、${names[1]}正在输入…`
  return `${names.length} 位同事正在输入…`
}

export default function Timeline({
  items,
  events = NO_EVENTS,
  typing,
  identityFor,
}: TimelineProps): React.ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)
  const theme = useResolvedTheme()

  const resolveIdentity = identityFor ?? (() => FALLBACK_IDENTITY)
  const rows = useMemo(() => buildRows(items, events, resolveIdentity), [items, events, resolveIdentity])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [rows.length, typing?.names.length])

  return (
    <div className="timeline" ref={scrollRef}>
      <div className="timeline-column">
        {rows.length === 0 && (
          <div className="timeline-empty">
            <img {...artProps('emptyNewRoom', theme, 'timeline-empty-plate')} alt="" />
            <h2 className="timeline-empty-title">还没有人说话</h2>
            <p className="timeline-empty-body">
              发第一条消息开始吧。需要 agent 干活时，用 <code>@agent</code> 交给管家安排。
            </p>
          </div>
        )}

        {rows.map((row) => {
          if (row.kind === 'day') {
            return (
              <div className="timeline-day" key={row.key}>
                <span className="timeline-day-label">{row.label}</span>
              </div>
            )
          }
          if (row.kind === 'sysLine') {
            // 形态之四：居中一行灰字。不占视觉重量，但事情说清楚了。
            return (
              <div className="timeline-sysline" key={row.key}>
                {row.text}
              </div>
            )
          }
          if (row.kind === 'fileMsg') {
            return (
              <FileMessage
                key={row.key}
                sender={row.msg.sender}
                name={row.msg.name}
                relPath={row.msg.relPath}
                size={row.msg.size}
                downloadUrl={row.msg.downloadUrl}
                createdAt={row.msg.sortKey}
                version={row.msg.version}
                startsGroup={row.startsGroup}
              />
            )
          }
          return <ChatMessageBubble key={row.key} message={row.item.message} startsGroup={row.startsGroup} />
        })}

        {/*
          打字指示 —— 活人感的关键一招。
          头像位留空 + 一个气泡里三点脉动，和真人打字时一模一样。
        */}
        {typing && typing.names.length > 0 && (
          <div className="timeline-typing" role="status">
            <span className="timeline-typing-bubble" aria-hidden>
              <WorkingDots />
            </span>
            <span className="timeline-typing-label">{typingLabel(typing.names)}</span>
          </div>
        )}
      </div>
    </div>
  )
}
