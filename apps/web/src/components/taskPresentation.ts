/*
 * 任务的展示层小工具 —— 任务中心和同事档案共用。
 *
 * 刻意不引入第四份状态：TaskSummary（room_tasks 帧 / REST 兜底）负责"有哪些任务、
 * 各自什么状态"，AgentEvent 流负责"耗时多少"（只有 task_done 带 durationMs）。
 * 这里只是把两者对上，不做任何缓存。
 */

import type { AgentEvent, TaskStatus, TaskSummary } from '@shared/protocol'

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '进行中',
  done: '已完成',
  error: '失败',
  cancelled: '已终止',
}

/** 三个分组就是人真正会问的三个问题：现在在跑什么、后面排了什么、做完了什么。 */
export type TaskGroupKey = 'running' | 'queued' | 'finished'

export const TASK_GROUP_LABEL: Record<TaskGroupKey, string> = {
  running: '进行中',
  queued: '排队',
  finished: '已完成',
}

export function groupKeyFor(status: TaskStatus): TaskGroupKey {
  if (status === 'running') return 'running'
  if (status === 'queued') return 'queued'
  return 'finished'
}

/** taskId -> 耗时（毫秒）。只有跑完的任务有，进行中的任务本来就还没有"耗时"这回事。 */
export function buildDurationMap(events: AgentEvent[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const event of events) {
    if (event.type === 'task_done') map.set(event.taskId, event.durationMs)
  }
  return map
}

/**
 * 合并实时帧与 REST 兜底：同一个 taskId 以实时帧为准（它更新），REST 只补
 * 实时帧里没有的历史任务。返回按创建时间倒序 —— 新的在上面。
 */
export function mergeTasks(live: TaskSummary[], fallback: TaskSummary[]): TaskSummary[] {
  const byId = new Map<string, TaskSummary>()
  for (const task of fallback) byId.set(task.taskId, task)
  for (const task of live) byId.set(task.taskId, task)
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
}
