// Merges a room's flat message + agent-event lists into a single chronological
// timeline, grouping every AgentEvent by taskId into one card entry.

import type { AgentEvent, ChatMessage } from '@shared/protocol'

export interface TaskGroup {
  taskId: string
  events: AgentEvent[]
  sortKey: number
}

export type TimelineItem = { kind: 'message'; key: string; sortKey: number; message: ChatMessage } | { kind: 'task'; key: string; sortKey: number; task: TaskGroup }

export function buildTimeline(messages: ChatMessage[], events: AgentEvent[]): TimelineItem[] {
  const taskGroups = new Map<string, TaskGroup>()

  for (const event of events) {
    let group = taskGroups.get(event.taskId)
    if (!group) {
      group = { taskId: event.taskId, events: [], sortKey: event.createdAt }
      taskGroups.set(event.taskId, group)
    }
    group.events.push(event)
    if (event.type === 'task_started' || event.createdAt < group.sortKey) {
      group.sortKey = event.createdAt
    }
  }

  const items: TimelineItem[] = []

  for (const group of taskGroups.values()) {
    group.events.sort((a, b) => a.createdAt - b.createdAt)
    items.push({ kind: 'task', key: `task-${group.taskId}`, sortKey: group.sortKey, task: group })
  }

  for (const message of messages) {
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
    const key = `${event.taskId}-${event.type}-${event.createdAt}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(event)
  }
  return result
}
