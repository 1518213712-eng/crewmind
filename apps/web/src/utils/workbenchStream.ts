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
//
// 2026-08-21 补齐被丢弃的事件（GAP-WORKBENCH.md §1.1(b)「工作台的流丢事
// 件」）：task_error/task_cancelled（失败/终止块）、file_output/
// file_version（产出文件卡）、agent_alert（同事主动提醒）、
// capability_prompt/resolved（能力询问，与群聊 TaskCard 同一套"resolved
// 才留痕"语义）、file_lock_wait/resolved（低频行内提示）都并进每个任务的
// 原子序列，跟 items/approval 用同一套"先出现先占位"的 order 数组处理——
// 不额外起一遍事件遍历，避免两遍扫描算出不一致的顺序。
// agent_context_warning 例外：它是房间级事件（没有 taskId），
// buildTimeline 的 isTaskEvent 守卫会把它整个滤掉，不会进任何 TaskGroup，
// 只能在 buildWorkbenchStream 里单独再扫一遍房间原始事件补回来。

import type { AgentEvent, ChatMessage, WorkItem } from '@shared/protocol'
import {
  buildFileRows,
  buildTimeline,
  type CapabilityPromptEvent,
  type CapabilityResolvedEvent,
  type FileRow,
  type TaskCancelledEvent,
  type TaskErrorEvent,
} from './timeline'

export type ItemStartedEvent = Extract<AgentEvent, { type: 'item_started' }>
export type ItemCompletedEvent = Extract<AgentEvent, { type: 'item_completed' }>
export type ApprovalPromptEvent = Extract<AgentEvent, { type: 'approval_prompt' }>
export type ApprovalResolvedEvent = Extract<AgentEvent, { type: 'approval_resolved' }>
export type AgentAlertEvent = Extract<AgentEvent, { type: 'agent_alert' }>
export type AgentContextWarningEvent = Extract<AgentEvent, { type: 'agent_context_warning' }>
export type FileLockWaitEvent = Extract<AgentEvent, { type: 'file_lock_wait' }>
export type FileLockResolvedEvent = Extract<AgentEvent, { type: 'file_lock_resolved' }>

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

/** 一次管家能力询问，配上到达后的裁决——跟 ApprovalEntry 同构，见 TaskCard 的 CapabilityEntry。 */
export interface CapabilityStreamEntry {
  promptId: string
  prompt: CapabilityPromptEvent
  resolved?: CapabilityResolvedEvent
  sortKey: number
}

/** Consecutive reasoning/command/tool items rendered as one chip block (patch items never join a run — each stands alone as its own DiffCard). */
export type ItemsStreamEntry = { kind: 'items'; key: string; sortKey: number; items: WorkItemEntry[] }
export type ApprovalStreamEntry = { kind: 'approval'; key: string; sortKey: number; entry: ApprovalEntry }
/**
 * task_error / task_cancelled，一次事件一张卡（不去重）——一个任务可能被
 * 重试好几轮，每轮各自的失败/终止都该留痕。`active` 只对"这个任务当前
 * 最后一件事就是它"的那一条为真：一旦后面又有新事件（重试后的 item_started
 * 等）跟上，说明任务已经翻篇，这条就只是历史记录，不再给重试按钮。
 */
export type OutcomeStreamEntry = {
  kind: 'outcome'
  key: string
  sortKey: number
  taskId: string
  variant: 'error' | 'cancelled'
  error?: TaskErrorEvent
  cancelled?: TaskCancelledEvent
  active: boolean
}
/** 产出/新版本文件，按 relPath 首次出现的位置定位，複用 timeline.ts 的 FileRow（同一份合并逻辑，不重写一遍）。 */
export type FileStreamEntry = { kind: 'file'; key: string; sortKey: number; taskId: string; row: FileRow }
export type AlertStreamEntry = { kind: 'alert'; key: string; sortKey: number; alert: AgentAlertEvent }
export type CapabilityStreamAtom = { kind: 'capability'; key: string; sortKey: number; entry: CapabilityStreamEntry }
/** 低频：文件锁等待/解除，一次事件一行，不配对。 */
export type LockStreamEntry = {
  kind: 'lock'
  key: string
  sortKey: number
  variant: 'wait' | 'resolved'
  event: FileLockWaitEvent | FileLockResolvedEvent
}

export type ProcessStreamEntry =
  | ItemsStreamEntry
  | ApprovalStreamEntry
  | OutcomeStreamEntry
  | FileStreamEntry
  | AlertStreamEntry
  | CapabilityStreamAtom
  | LockStreamEntry

export type WorkbenchStreamEntry =
  | { kind: 'message'; key: string; sortKey: number; message: ChatMessage }
  /** 房间级、无 taskId，见文件头注释。 */
  | { kind: 'context_warning'; key: string; sortKey: number; warning: AgentContextWarningEvent }
  | ProcessStreamEntry

export type ContextWarningStreamEntry = Extract<WorkbenchStreamEntry, { kind: 'context_warning' }>
export type MessageStreamEntry = Extract<WorkbenchStreamEntry, { kind: 'message' }>

type OrderEntry =
  | { kind: 'item' | 'approval' | 'capability' | 'file'; id: string }
  | { kind: 'outcome'; id: string; event: TaskErrorEvent | TaskCancelledEvent }
  | { kind: 'alert'; id: string; event: AgentAlertEvent }
  | { kind: 'lock'; id: string; event: FileLockWaitEvent | FileLockResolvedEvent }

/** Extracts item/approval/outcome/file/alert/capability/lock timeline atoms from one task's flat, time-sorted event list. */
function buildProcessAtoms(taskId: string, events: AgentEvent[]): ProcessStreamEntry[] {
  const itemsById = new Map<string, WorkItemEntry>()
  const approvalsById = new Map<string, ApprovalEntry>()
  const capabilitiesById = new Map<string, CapabilityStreamEntry>()
  const fileRows = buildFileRows(events)
  const fileRowByPath = new Map(fileRows.map((row) => [row.relPath, row]))
  /** relPath -> createdAt of the event that first surfaced it (file_output or file_version). */
  const firstFileSeenAt = new Map<string, number>()
  const lastEvent = events.length > 0 ? events[events.length - 1]! : undefined

  const order: OrderEntry[] = []
  let alertSeq = 0
  let lockSeq = 0
  let outcomeSeq = 0

  for (const event of events) {
    switch (event.type) {
      case 'item_started': {
        if (event.item.kind === 'message') break
        if (!itemsById.has(event.item.itemId)) order.push({ kind: 'item', id: event.item.itemId })
        itemsById.set(event.item.itemId, { itemId: event.item.itemId, item: event.item, running: true, sortKey: event.item.createdAt })
        break
      }
      case 'item_completed': {
        if (event.item.kind === 'message') break
        const existing = itemsById.get(event.item.itemId)
        if (!existing) order.push({ kind: 'item', id: event.item.itemId })
        itemsById.set(event.item.itemId, {
          itemId: event.item.itemId,
          item: event.item,
          running: false,
          sortKey: existing?.sortKey ?? event.item.createdAt,
        })
        break
      }
      case 'approval_prompt': {
        if (!approvalsById.has(event.approvalId)) order.push({ kind: 'approval', id: event.approvalId })
        const existing = approvalsById.get(event.approvalId)
        approvalsById.set(event.approvalId, {
          approvalId: event.approvalId,
          prompt: event,
          resolved: existing?.resolved,
          sortKey: existing?.sortKey ?? event.createdAt,
        })
        break
      }
      case 'approval_resolved': {
        const existing = approvalsById.get(event.approvalId)
        // 若从没见过对应的 prompt（历史窗口把它截断在外），没法渲染卡片，
        // 忽略——不是错误，只是这条 resolved 早于当前加载窗口。
        if (existing) approvalsById.set(event.approvalId, { ...existing, resolved: event })
        break
      }
      case 'capability_prompt': {
        if (!capabilitiesById.has(event.promptId)) order.push({ kind: 'capability', id: event.promptId })
        const existing = capabilitiesById.get(event.promptId)
        capabilitiesById.set(event.promptId, {
          promptId: event.promptId,
          prompt: event,
          resolved: existing?.resolved,
          sortKey: existing?.sortKey ?? event.createdAt,
        })
        break
      }
      case 'capability_resolved': {
        const existing = capabilitiesById.get(event.promptId)
        if (existing) capabilitiesById.set(event.promptId, { ...existing, resolved: event })
        break
      }
      case 'file_output': {
        const relPath = event.file.relPath
        if (!firstFileSeenAt.has(relPath)) {
          firstFileSeenAt.set(relPath, event.createdAt)
          order.push({ kind: 'file', id: relPath })
        }
        break
      }
      case 'file_version': {
        const relPath = event.version.relPath
        if (!firstFileSeenAt.has(relPath)) {
          firstFileSeenAt.set(relPath, event.createdAt)
          order.push({ kind: 'file', id: relPath })
        }
        break
      }
      case 'task_error':
        order.push({ kind: 'outcome', id: `error-${outcomeSeq++}`, event })
        break
      case 'task_cancelled':
        order.push({ kind: 'outcome', id: `cancelled-${outcomeSeq++}`, event })
        break
      case 'agent_alert':
        order.push({ kind: 'alert', id: `alert-${alertSeq++}`, event })
        break
      case 'file_lock_wait':
        order.push({ kind: 'lock', id: `lock-${lockSeq++}`, event })
        break
      case 'file_lock_resolved':
        order.push({ kind: 'lock', id: `lock-${lockSeq++}`, event })
        break
      default:
        break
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
    if (o.kind === 'item') {
      const entry = itemsById.get(o.id)
      if (!entry) continue
      if (entry.item.kind === 'patch') {
        // 补丁永远单独一张 diff 卡，不并进 chip 流（样板页的形态）。
        flushRun()
        atoms.push({ kind: 'items', key: `${taskId}-items-${entry.itemId}`, sortKey: entry.sortKey, items: [entry] })
        continue
      }
      run.push(entry)
      continue
    }

    flushRun()
    switch (o.kind) {
      case 'approval': {
        const entry = approvalsById.get(o.id)
        if (entry) atoms.push({ kind: 'approval', key: `${taskId}-approval-${o.id}`, sortKey: entry.sortKey, entry })
        break
      }
      case 'capability': {
        const entry = capabilitiesById.get(o.id)
        if (entry) atoms.push({ kind: 'capability', key: `${taskId}-capability-${o.id}`, sortKey: entry.sortKey, entry })
        break
      }
      case 'file': {
        const row = fileRowByPath.get(o.id)
        const sortKey = firstFileSeenAt.get(o.id)
        if (row && sortKey !== undefined) atoms.push({ kind: 'file', key: `${taskId}-file-${o.id}`, sortKey, taskId, row })
        break
      }
      case 'outcome': {
        const variant = o.event.type === 'task_error' ? 'error' : 'cancelled'
        atoms.push({
          kind: 'outcome',
          key: `${taskId}-outcome-${o.id}`,
          sortKey: o.event.createdAt,
          taskId,
          variant,
          error: o.event.type === 'task_error' ? o.event : undefined,
          cancelled: o.event.type === 'task_cancelled' ? o.event : undefined,
          active: o.event === lastEvent,
        })
        break
      }
      case 'alert':
        atoms.push({ kind: 'alert', key: `${taskId}-alert-${o.id}`, sortKey: o.event.createdAt, alert: o.event })
        break
      case 'lock':
        atoms.push({
          kind: 'lock',
          key: `${taskId}-lock-${o.id}`,
          sortKey: o.event.createdAt,
          variant: o.event.type === 'file_lock_wait' ? 'wait' : 'resolved',
          event: o.event,
        })
        break
      default:
        break
    }
  }
  flushRun()
  return atoms
}

/**
 * 一个 workbench 房间的完整流：主消息 + 任务线程里的追问消息 + 每个任务的
 * item/approval/outcome/file/alert/capability/lock 原子 + 房间级上下文告警，
 * 全部拉平按时间重新排序。群聊模式完全不用这个函数——那边继续走
 * buildTimeline() + 折叠的 TaskCard，一字不动。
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

  // agent_context_warning 没有 taskId，buildTimeline 的 isTaskEvent 守卫
  // 把它整个滤掉了（不进任何 TaskGroup，也不是消息）——这里直接扫原始房间
  // 事件单独补回来，是唯一捞得到它的地方。
  for (const event of events) {
    if (event.type === 'agent_context_warning') {
      entries.push({
        kind: 'context_warning',
        key: `ctxwarn-${event.agentMemberId}-${event.createdAt}`,
        sortKey: event.createdAt,
        warning: event,
      })
    }
  }

  entries.sort((a, b) => a.sortKey - b.sortKey)
  return entries
}
