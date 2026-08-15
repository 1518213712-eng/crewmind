import React, { useEffect, useMemo, useRef } from 'react'
import type { AgentEvent } from '@shared/protocol'
import type { TimelineItem } from '../utils/timeline'
import ChatMessageBubble from './ChatMessageBubble'
import TaskCard from './TaskCard'
import FileEventCard, { type RoomFileEvent } from './FileEventCard'
import { taskAnchorId } from './TaskCenter'
import { WorkingDots } from './Icons'
import { ART } from '../avatars'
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

type Row =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'item'; key: string; item: TimelineItem; startsGroup: boolean }
  | { kind: 'fileEvent'; key: string; event: RoomFileEvent }

/** 主流条目（消息 / 任务卡 / 文件事件）按时间合并后再切日期与分组。 */
type Entry = { sortKey: number } & ({ type: 'item'; item: TimelineItem } | { type: 'fileEvent'; event: RoomFileEvent })

function buildRows(items: TimelineItem[], events: AgentEvent[]): Row[] {
  const fileEvents = events.filter(isRoomFileEvent)
  const uploads: FileUploadRef[] = fileEvents
    .filter((e): e is Extract<RoomFileEvent, { type: 'file_uploaded' }> => e.type === 'file_uploaded')
    .map((e) => ({ name: e.file.name, createdAt: e.createdAt }))

  const entries: Entry[] = []
  for (const item of items) {
    if (supersededByUploadEvent(item, uploads)) continue
    entries.push({ sortKey: item.sortKey, type: 'item', item })
  }
  for (const event of fileEvents) {
    entries.push({ sortKey: event.createdAt, type: 'fileEvent', event })
  }
  entries.sort((a, b) => a.sortKey - b.sortKey)

  const rows: Row[] = []
  let lastDay: string | null = null
  let lastSenderKey: string | null = null
  let lastTs = 0
  let fileEventSeq = 0

  for (const entry of entries) {
    const day = dayKey(entry.sortKey)
    if (day !== lastDay) {
      rows.push({ kind: 'day', key: `day-${day}`, label: formatDayLabel(entry.sortKey) })
      lastDay = day
      lastSenderKey = null
    }

    if (entry.type === 'fileEvent') {
      const relPath = entry.event.type === 'file_uploaded' ? entry.event.file.relPath : entry.event.relPath
      fileEventSeq += 1
      rows.push({
        kind: 'fileEvent',
        key: `fe-${entry.event.type}-${relPath}-${entry.event.createdAt}-${fileEventSeq}`,
        event: entry.event,
      })
      // 文件事件也打断合并分组：它中间隔了一件别的事，后面那条该重新报名字。
      lastSenderKey = null
      lastTs = entry.sortKey
      continue
    }

    const item = entry.item
    if (item.kind === 'task') {
      rows.push({ kind: 'item', key: item.key, item, startsGroup: true })
      lastSenderKey = null
      lastTs = item.sortKey
      continue
    }

    const m = item.message
    // 系统消息自成一行，且会打断前后的合并分组
    const senderKey = m.kind === 'system' ? null : `${m.kind}:${m.senderId}`
    const startsGroup =
      senderKey === null || senderKey !== lastSenderKey || item.sortKey - lastTs > GROUP_GAP_MS
    rows.push({ kind: 'item', key: item.key, item, startsGroup })
    lastSenderKey = senderKey
    lastTs = item.sortKey
  }

  return rows
}

interface TimelineProps {
  items: TimelineItem[]
  /**
   * 该房间的完整事件流。用来渲染没有 taskId 的房间级文件事件；
   * 带 taskId 的事件已经被 buildTimeline 收进 items 里的任务卡了。
   */
  events?: AgentEvent[]
  /**
   * 尾部等待指示。`phase` 决定用哪种动画语汇：
   * thinking = 墨点晕开（安静），working = 暖光扫过（有方向）。
   * 为 null 时整行不出现。
   */
  working?: { phase: 'thinking' | 'working'; label: string } | null
}

const NO_EVENTS: AgentEvent[] = []

export default function Timeline({ items, events = NO_EVENTS, working }: TimelineProps): React.ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)

  const rows = useMemo(() => buildRows(items, events), [items, events])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [rows.length, working?.label])

  return (
    <div className="timeline" ref={scrollRef}>
      <div className="timeline-column">
        {rows.length === 0 && (
          <div className="timeline-empty">
            <img className="timeline-empty-plate" src={ART.emptyNewRoom} alt="" />
            <h2 className="timeline-empty-title">还没有人说话</h2>
            {/* 装饰花纹：全屏就这一处，压在标题与说明之间当分隔（DESIGN.md §8「花纹纪律」） */}
            <img className="cm-ornament" src={ART.ornamentDivider} alt="" aria-hidden />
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
          if (row.kind === 'fileEvent') {
            return <FileEventCard key={row.key} event={row.event} />
          }
          if (row.item.kind === 'message') {
            return <ChatMessageBubble key={row.key} message={row.item.message} startsGroup={row.startsGroup} />
          }
          // 任务卡挂一个锚点，任务中心点一条就能滚到这里。TaskCard.tsx 由别人负责，
          // 所以锚点挂在外面这层包裹上，不动那个组件。
          return (
            <div className="task-anchor" id={taskAnchorId(row.item.task.taskId)} key={row.key}>
              <TaskCard task={row.item.task} />
            </div>
          )
        })}

        {working && (
          <div className={`timeline-working timeline-working-${working.phase}`} role="status">
            {working.phase === 'thinking' ? (
              // 墨点晕开：一滴墨化开又收拢。等思考的时候，界面该安静。
              <span className="cm-ink timeline-working-ink" aria-hidden>
                <i />
                <i />
                <b />
              </span>
            ) : (
              <WorkingDots className="timeline-working-dots" />
            )}
            <span className="timeline-working-label">{working.label}</span>
          </div>
        )}
      </div>
    </div>
  )
}
