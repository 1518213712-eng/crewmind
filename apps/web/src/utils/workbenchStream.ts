// 路线 1 · 工作台 —— 把一个 workbench 房间的消息 + item/approval 事件流
// 合并成一条扁平、按时间排序的流，供 WorkbenchView 渲染。
//
// 跟群聊「过程」章的关系：buildTimeline()（timeline.ts）已经把每个任务的
// item_started/item_completed/approval_prompt/approval_resolved（都带
// taskId，isTaskEvent() 认得）分组进 TaskGroup.events——群聊把这一组折叠
// 进 TaskCard；工作台反过来，要把它摊开在主流里跟消息交错显示（协议注释：
// "工作台：全量实时渲染"）。这个文件复用 buildTimeline 的分组结果，只是
// 不把它塞进折叠卡，而是拆成 chip 流 / diff 卡 / 审批卡几个独立的时间线
// 原子，跟消息一起重新排序。
//
// kind: 'message' 的 WorkItem 被跳过——协议注释写明"渲染以消息为准"，真正
// 显示的是同一条 ChatMessage。

import type { AgentEvent, ChatMessage, WorkItem } from '@shared/protocol'
import { buildTimeline } from './timeline'

export type ItemStartedEvent = Extract<AgentEvent, { type: 'item_started' }>
export type ItemCompletedEvent = Extract<AgentEvent, { type: 'item_completed' }>
export type ApprovalPromptEvent = Extract<AgentEvent, { type: 'approval_prompt' }>
export type ApprovalResolvedEvent = Extract<AgentEvent, { type: 'approval_resolved' }>

export interface WorkItemEntry {
  itemId: string
  item: WorkItem
  /** true while no item_completed has arrived yet for this itemId. */
  running: boolean
  sortKey: number
}

export interface ApprovalEntry {
  approvalId: string
  prompt: ApprovalPromptEvent
  resolved?: ApprovalResolvedEvent
  sortKey: number
}

/** Consecutive reasoning/command/tool items rendered as one chip block (patch items never join a run — each stands alone as its own DiffCard). */
export type ItemsStreamEntry = { kind: 'items'; key: string; sortKey: number; items: WorkItemEntry[] }
export type ApprovalStreamEntry = { kind: 'approval'; key: string; sortKey: number; entry: ApprovalEntry }
export type ProcessStreamEntry = ItemsStreamEntry | ApprovalStreamEntry

export type WorkbenchStreamEntry =
  | { kind: 'message'; key: string; sortKey: number; message: ChatMessage }
  | ProcessStreamEntry

/** Extracts item/approval timeline atoms from one task's flat, time-sorted event list. */
function buildProcessAtoms(taskId: string, events: AgentEvent[]): ProcessStreamEntry[] {
  const itemsById = new Map<string, WorkItemEntry>()
  const approvalsById = new Map<string, ApprovalEntry>()
  const order: Array<{ kind: 'item' | 'approval'; id: string }> = []

  for (const event of events) {
    if (event.type === 'item_started') {
      if (event.item.kind === 'message') continue
      if (!itemsById.has(event.item.itemId)) order.push({ kind: 'item', id: event.item.itemId })
      itemsById.set(event.item.itemId, { itemId: event.item.itemId, item: event.item, running: true, sortKey: event.item.createdAt })
    } else if (event.type === 'item_completed') {
      if (event.item.kind === 'message') continue
      const existing = itemsById.get(event.item.itemId)
      if (!existing) order.push({ kind: 'item', id: event.item.itemId })
      itemsById.set(event.item.itemId, {
        itemId: event.item.itemId,
        item: event.item,
        running: false,
        sortKey: existing?.sortKey ?? event.item.createdAt,
      })
    } else if (event.type === 'approval_prompt') {
      if (!approvalsById.has(event.approvalId)) order.push({ kind: 'approval', id: event.approvalId })
      const existing = approvalsById.get(event.approvalId)
      approvalsById.set(event.approvalId, {
        approvalId: event.approvalId,
        prompt: event,
        resolved: existing?.resolved,
        sortKey: existing?.sortKey ?? event.createdAt,
      })
    } else if (event.type === 'approval_resolved') {
      const existing = approvalsById.get(event.approvalId)
      // 若从没见过对应的 prompt（历史窗口把它截断在外），没法渲染卡片，
      // 忽略——不是错误，只是这条 resolved 早于当前加载窗口。
      if (existing) approvalsById.set(event.approvalId, { ...existing, resolved: event })
    }
  }

  const atoms: ProcessStreamEntry[] = []
  let run: WorkItemEntry[] = []
  function flushRun(): void {
    if (run.length === 0) return
    const first = run[0]!
    atoms.push({ kind: 'items', key: `${taskId}-items-${first.itemId}`, sortKey: first.sortKey, items: run })
    run = []
  }

  for (const o of order) {
    if (o.kind === 'approval') {
      flushRun()
      const entry = approvalsById.get(o.id)
      if (entry) atoms.push({ kind: 'approval', key: `${taskId}-approval-${o.id}`, sortKey: entry.sortKey, entry })
      continue
    }
    const entry = itemsById.get(o.id)
    if (!entry) continue
    if (entry.item.kind === 'patch') {
      // 补丁永远单独一张 diff 卡，不并进 chip 流（样板页的形态）。
      flushRun()
      atoms.push({ kind: 'items', key: `${taskId}-items-${entry.itemId}`, sortKey: entry.sortKey, items: [entry] })
      continue
    }
    run.push(entry)
  }
  flushRun()
  return atoms
}

/**
 * 一个 workbench 房间的完整流：主消息 + 任务线程里的追问消息 + 每个任务的
 * item/approval 原子，全部拉平按时间重新排序。群聊模式完全不用这个函数——
 * 那边继续走 buildTimeline() + 折叠的 TaskCard，一字不动。
 */
export function buildWorkbenchStream(messages: ChatMessage[], events: AgentEvent[]): WorkbenchStreamEntry[] {
  const timeline = buildTimeline(messages, events)
  const entries: WorkbenchStreamEntry[] = []

  for (const item of timeline) {
    if (item.kind === 'message') {
      entries.push({ kind: 'message', key: item.key, sortKey: item.sortKey, message: item.message })
      continue
    }
    for (const m of item.task.messages) {
      entries.push({ kind: 'message', key: `msg-${m.id}`, sortKey: m.createdAt, message: m })
    }
    for (const atom of buildProcessAtoms(item.task.taskId, item.task.events)) {
      entries.push(atom)
    }
  }

  entries.sort((a, b) => a.sortKey - b.sortKey)
  return entries
}
