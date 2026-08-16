// Merges a room's flat message + agent-event lists into a single chronological
// timeline, grouping every AgentEvent by taskId into one card entry.

import type { AgentEvent, ChatMessage, FileVersion, WorkspaceFile } from '@shared/protocol'
import { isTaskEvent } from '@shared/protocol'

export interface TaskGroup {
  taskId: string
  roomId: string
  events: AgentEvent[]
  /**
   * Human follow-ups addressed to this task's thread (ChatMessage.threadId ===
   * taskId). Rendered inside the task card, separate from the room's main
   * message flow — that separation is what makes "several people commanding
   * the same agent" visible.
   *
   * The agent's own replies used to live here too. They no longer do: a
   * finished report is the colleague speaking to the room, so it goes to the
   * main flow (see `isAgentReport` below).
   */
  messages: ChatMessage[]
  sortKey: number
}

export type TimelineItem = { kind: 'message'; key: string; sortKey: number; message: ChatMessage } | { kind: 'task'; key: string; sortKey: number; task: TaskGroup }

/**
 * Is this message an agent's REPORT on a task (as opposed to a human's
 * follow-up instruction inside that task's thread)?
 *
 * The server gives an agent's final reply of every turn both `taskId` and
 * `threadId` (= the task id); human thread messages carry the same pair but
 * `kind: 'user'`. So the kind is the whole distinction, and it is the one that
 * matters here: a report is the colleague talking to the ROOM.
 *
 * Why it matters: reports used to be folded inside the (collapsible) task card,
 * which meant "done, here's the result" was invisible in exactly the state the
 * card spends most of its life in — collapsed — while the throwaway "收到，我
 * 打算…" acknowledgement (no threadId) sat in the main flow. That inverted the
 * weight of the two. Now the report reads like any other colleague's message,
 * with a small 「任务」 stamp linking back to the card; the card keeps the
 * process events and the result summary unchanged.
 *
 * Follow-up turns in the same thread produce further agent replies, and they
 * surface the same way — each one is that colleague reporting back again.
 */
function isAgentReport(message: ChatMessage): boolean {
  return message.kind === 'agent'
}

export function buildTimeline(messages: ChatMessage[], events: AgentEvent[]): TimelineItem[] {
  const taskGroups = new Map<string, TaskGroup>()

  for (const event of events) {
    // Room-level agent-lifecycle events (hiring, retiring) have no task to
    // group under; they render in the main flow, not inside a task card.
    if (!isTaskEvent(event)) continue
    let group = taskGroups.get(event.taskId)
    if (!group) {
      group = { taskId: event.taskId, roomId: event.roomId, events: [], messages: [], sortKey: event.createdAt }
      taskGroups.set(event.taskId, group)
    }
    group.events.push(event)
    // The card's position in the overall timeline always follows the earliest
    // event seen for the task — butler_plan (routing decision) can precede
    // task_started (queued -> running) chronologically, so neither event type
    // gets special-cased here; we just take the running minimum.
    if (event.createdAt < group.sortKey) {
      group.sortKey = event.createdAt
    }
  }

  const items: TimelineItem[] = []
  const mainFlowMessages: ChatMessage[] = []

  for (const message of messages) {
    // A message addressed to a task's thread (threadId) belongs inside that
    // task's card, not the main chat flow — that separation is what makes
    // "several people commanding the same agent" visible. The instruction
    // that *starts* a task carries no threadId at all (server assigns the
    // task id only after dispatch), so it naturally stays in the main flow.
    const group = message.threadId ? taskGroups.get(message.threadId) : undefined
    if (group && !isAgentReport(message)) {
      group.messages.push(message)
    } else {
      mainFlowMessages.push(message)
    }
  }

  for (const group of taskGroups.values()) {
    group.events.sort((a, b) => a.createdAt - b.createdAt)
    group.messages.sort((a, b) => a.createdAt - b.createdAt)
    items.push({ kind: 'task', key: `task-${group.taskId}`, sortKey: group.sortKey, task: group })
  }

  for (const message of mainFlowMessages) {
    items.push({ kind: 'message', key: `msg-${message.id}`, sortKey: message.createdAt, message })
  }

  items.sort((a, b) => a.sortKey - b.sortKey)
  return items
}

export function dedupeMessages(messages: ChatMessage[]): ChatMessage[] {
  const seen = new Set<string>()
  const result: ChatMessage[] = []
  for (const message of messages) {
    if (seen.has(message.id)) continue
    seen.add(message.id)
    result.push(message)
  }
  return result
}

export function dedupeEvents(events: AgentEvent[]): AgentEvent[] {
  const seen = new Set<string>()
  const result: AgentEvent[] = []
  for (const event of events) {
    const scope = isTaskEvent(event) ? event.taskId : event.roomId
    const key = `${scope}-${event.type}-${event.createdAt}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(event)
  }
  return result
}

// ===========================================================================
// Per-task view model: pulls the typed slices TaskCard needs out of a
// TaskGroup's flat, time-sorted event list, and merges file_output +
// file_version by relPath so the card renders one row per file instead of
// two near-duplicate lines.
// ===========================================================================

export type ButlerPlanEvent = Extract<AgentEvent, { type: 'butler_plan' }>
export type TaskStartedEvent = Extract<AgentEvent, { type: 'task_started' }>
export type TaskDoneEvent = Extract<AgentEvent, { type: 'task_done' }>
export type TaskErrorEvent = Extract<AgentEvent, { type: 'task_error' }>
export type ToolUseEvent = Extract<AgentEvent, { type: 'tool_use' }>
export type TaskQueuedEvent = Extract<AgentEvent, { type: 'task_queued' }>
export type TaskCancelledEvent = Extract<AgentEvent, { type: 'task_cancelled' }>
export type ConflictPromptEvent = Extract<AgentEvent, { type: 'conflict_prompt' }>
export type ConflictResolvedEvent = Extract<AgentEvent, { type: 'conflict_resolved' }>
export type FileContentionEvent = Extract<AgentEvent, { type: 'file_contention' }>
export type CapabilityPromptEvent = Extract<AgentEvent, { type: 'capability_prompt' }>
export type CapabilityResolvedEvent = Extract<AgentEvent, { type: 'capability_resolved' }>

/** One conflict raised on this task, paired with its resolution once one arrives. */
export interface ConflictEntry {
  prompt: ConflictPromptEvent
  resolved?: ConflictResolvedEvent
}

/** 管家的一次能力询问（capability_prompt），配上到达后的裁决。与 ConflictEntry 同构。 */
export interface CapabilityEntry {
  prompt: CapabilityPromptEvent
  resolved?: CapabilityResolvedEvent
}

/** One rendered file row. `file` is null when only file_version events arrived for this relPath (no matching file_output — shouldn't normally happen, but handled). */
export interface FileRow {
  key: string
  relPath: string
  file: WorkspaceFile | null
  /** Ascending by version number. */
  versions: FileVersion[]
}

/** A step rendered in the task card body, in chronological order. A file's position is fixed by whichever event (file_output or file_version) reached this relPath first; later events for the same relPath update the row in place instead of appending a new one. */
export type TaskStep = { kind: 'tool'; key: string; event: ToolUseEvent } | { kind: 'file'; key: string; row: FileRow }

export interface TaskView {
  taskId: string
  butlerPlan?: ButlerPlanEvent
  started?: TaskStartedEvent
  queued?: TaskQueuedEvent
  cancelled?: TaskCancelledEvent
  done?: TaskDoneEvent
  error?: TaskErrorEvent
  steps: TaskStep[]
  /** In first-seen order; each entry gains `resolved` once its resolution arrives. */
  conflicts: ConflictEntry[]
  /** 能力询问（若服务端把它落成事件）；resolved 后 TaskCard 留一行系统字。 */
  capabilities: CapabilityEntry[]
  contentions: FileContentionEvent[]
}

/** Groups file_output + file_version events (in event order) by relPath, preserving first-seen order. */
export function buildFileRows(events: AgentEvent[]): FileRow[] {
  const order: string[] = []
  const seen = new Set<string>()
  const files = new Map<string, WorkspaceFile>()
  const versions = new Map<string, FileVersion[]>()

  for (const event of events) {
    if (event.type === 'file_output') {
      const relPath = event.file.relPath
      if (!seen.has(relPath)) {
        seen.add(relPath)
        order.push(relPath)
      }
      files.set(relPath, event.file) // last file_output wins as the "current" file
    } else if (event.type === 'file_version') {
      const relPath = event.version.relPath
      if (!seen.has(relPath)) {
        seen.add(relPath)
        order.push(relPath)
      }
      const list = versions.get(relPath)
      if (list) list.push(event.version)
      else versions.set(relPath, [event.version])
    }
  }

  return order.map((relPath) => ({
    key: relPath,
    relPath,
    file: files.get(relPath) ?? null,
    versions: (versions.get(relPath) ?? []).slice().sort((a, b) => a.version - b.version),
  }))
}

/** Interleaves tool_use steps with merged file rows, in first-seen chronological order. */
function buildTaskSteps(events: AgentEvent[]): TaskStep[] {
  const fileRows = buildFileRows(events)
  const rowByPath = new Map(fileRows.map((row) => [row.relPath, row]))
  const emittedFile = new Set<string>()
  const steps: TaskStep[] = []

  for (const event of events) {
    if (event.type === 'tool_use') {
      steps.push({ kind: 'tool', key: `tool-${event.createdAt}-${steps.length}`, event })
    } else if (event.type === 'file_output' || event.type === 'file_version') {
      const relPath = event.type === 'file_output' ? event.file.relPath : event.version.relPath
      if (emittedFile.has(relPath)) continue
      emittedFile.add(relPath)
      const row = rowByPath.get(relPath)
      if (row) steps.push({ kind: 'file', key: `file-${relPath}`, row })
    }
  }

  return steps
}

/** Builds the typed view a TaskCard renders from a TaskGroup's flat, time-sorted event list. */
export function buildTaskView(group: TaskGroup): TaskView {
  const events = group.events
  let butlerPlan: ButlerPlanEvent | undefined
  let started: TaskStartedEvent | undefined
  let queued: TaskQueuedEvent | undefined
  let cancelled: TaskCancelledEvent | undefined
  let done: TaskDoneEvent | undefined
  let error: TaskErrorEvent | undefined
  const conflictsByPromptId = new Map<string, ConflictEntry>()
  const capabilitiesByPromptId = new Map<string, CapabilityEntry>()
  const contentions: FileContentionEvent[] = []

  for (const event of events) {
    switch (event.type) {
      case 'butler_plan':
        butlerPlan = event
        break
      case 'task_started':
        started = event
        break
      case 'task_queued':
        queued = event
        break
      case 'task_cancelled':
        cancelled = event
        break
      case 'task_done':
        done = event
        break
      case 'task_error':
        error = event
        break
      case 'conflict_prompt': {
        const existing = conflictsByPromptId.get(event.promptId)
        conflictsByPromptId.set(event.promptId, { prompt: event, resolved: existing?.resolved })
        break
      }
      case 'conflict_resolved': {
        const existing = conflictsByPromptId.get(event.promptId)
        if (existing) conflictsByPromptId.set(event.promptId, { ...existing, resolved: event })
        break
      }
      case 'capability_prompt': {
        const existing = capabilitiesByPromptId.get(event.promptId)
        capabilitiesByPromptId.set(event.promptId, { prompt: event, resolved: existing?.resolved })
        break
      }
      case 'capability_resolved': {
        const existing = capabilitiesByPromptId.get(event.promptId)
        if (existing) capabilitiesByPromptId.set(event.promptId, { ...existing, resolved: event })
        break
      }
      case 'file_contention':
        contentions.push(event)
        break
      default:
        break
    }
  }

  return {
    taskId: group.taskId,
    butlerPlan,
    started,
    queued,
    cancelled,
    done,
    error,
    steps: buildTaskSteps(events),
    conflicts: [...conflictsByPromptId.values()],
    capabilities: [...capabilitiesByPromptId.values()],
    contentions,
  }
}
