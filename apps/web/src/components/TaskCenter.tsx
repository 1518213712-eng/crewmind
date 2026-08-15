/*
 * 任务中心 —— 房间页眉上「任务 N」入口展开的面板。
 *
 * 时间线按时间讲故事，任务中心按状态回答"现在到底有几件事在办"。
 * 三个分组就是人真正会问的三个问题：进行中 / 排队 / 已完成。
 *
 * 不新增任何状态结构：实时用 room_tasks 帧，历史用 GET /api/rooms/:id/tasks 兜底，
 * 耗时从 task_done 事件里取。点一条就滚到时间线里那张任务卡（锚点由 Timeline 挂）。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { TaskSummary } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as api from '../api'
import { ART } from '../avatars'
import { formatClock, formatDuration, truncate } from '../utils/format'
import { buildTimeline, type TaskGroup } from '../utils/timeline'
import TaskCard from './TaskCard'
import { IconClose } from './Icons'
import {
  buildDurationMap,
  groupKeyFor,
  mergeTasks,
  TASK_GROUP_LABEL,
  TASK_STATUS_LABEL,
  type TaskGroupKey,
} from './taskPresentation'
import '../styles/taskCenter.css'

/**
 * 「请打开这条任务的过程」的广播事件名。
 *
 * v2 时主流里有任务卡，这里是 `scrollToTask()`：滚过去 + 展开 + 闪一下。
 * v3 把任务卡请出了主流（见 Timeline.tsx 的四形态白名单），锚点不复存在，
 * 所以改成开抽屉 —— RoomView 收到就打开任务中心并把这条任务展开。
 *
 * 仍然走 DOM CustomEvent 而不是提升状态：发起方（消息旁的「过程」章）
 * 和任务中心之间隔着好几层，为一次跳转把折叠态提到全局 store 不划算。
 * 与 Composer 的 `crewmind:prefill` 是同一套做法。
 */
export const OPEN_TASK_PROCESS_EVENT = 'crewmind:open-task-process'

/** 打开任务中心并展开这条任务的过程。 */
export function openTaskProcess(taskId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_TASK_PROCESS_EVENT, { detail: { taskId } }))
}

const GROUP_ORDER: TaskGroupKey[] = ['running', 'queued', 'finished']

interface TaskCenterProps {
  roomId: string
  onClose: () => void
  /** 打开时直接展开这条任务的过程（来自消息旁的「过程」章）。 */
  focusTaskId?: string | null
}

export default function TaskCenter({ roomId, onClose, focusTaskId }: TaskCenterProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const liveTasks = useRoomTasks(roomId)
  const roomData = useRoomData(roomId)
  const panelRef = useRef<HTMLDivElement>(null)

  const [restTasks, setRestTasks] = useState<TaskSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  /*
   * 哪条任务的过程正展开着。任务中心现在是过程的**唯一**去处 ——
   * 主流里已经看不到派单、工具轨迹与耗时了（Timeline.tsx 四形态白名单）。
   */
  const [openTaskId, setOpenTaskId] = useState<string | null>(focusTaskId ?? null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    api
      .listRoomTasks(token, roomId)
      .then(({ tasks }) => {
        if (!cancelled) setRestTasks(tasks)
      })
      .catch(() => {
        // 实时帧已经覆盖了本次会话里的任务，兜底失败只是少了更早的历史
        if (!cancelled) setRestTasks([])
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  // 点面板外面 / ESC 都收起 —— 这是页眉上的一个下拉，不是模态框，不锁滚动。
  useEffect(() => {
    function onPointerDown(e: MouseEvent): void {
      const el = panelRef.current
      if (!el) return
      const target = e.target as Node
      if (!el.contains(target) && !(target instanceof Element && target.closest('.room-task-toggle'))) onClose()
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  const tasks = useMemo(() => mergeTasks(liveTasks, restTasks), [liveTasks, restTasks])

  /*
   * 过程视图要的是 TaskGroup（TaskCard 的入参），而 buildTimeline 已经在
   * 按 taskId 分组了 —— 直接复用它，不另起一套分组逻辑。
   */
  const taskGroups = useMemo(() => {
    const map = new Map<string, TaskGroup>()
    for (const item of buildTimeline(roomData.messages, roomData.events)) {
      if (item.kind === 'task') map.set(item.task.taskId, item.task)
    }
    return map
  }, [roomData.messages, roomData.events])
  const durations = useMemo(() => buildDurationMap(roomData.events), [roomData.events])

  const groups = useMemo(() => {
    const map: Record<TaskGroupKey, TaskSummary[]> = { running: [], queued: [], finished: [] }
    for (const task of tasks) map[groupKeyFor(task.status)].push(task)
    // 排队组按队列位置升序 —— 这一组的意义就是先后顺序。
    map.queued.sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
    return map
  }, [tasks])

  // 点一条 = 就地展开它的过程。不再跳走 —— 过程本来就住在这儿。
  function handlePick(task: TaskSummary): void {
    setOpenTaskId((cur) => (cur === task.taskId ? null : task.taskId))
  }

  return (
    <div className="tc-panel" ref={panelRef} role="dialog" aria-label="任务中心">
      <div className="tc-header">
        <span className="cm-label tc-title">任务中心</span>
        <button className="tc-close" onClick={onClose} aria-label="关闭">
          <IconClose size={15} />
        </button>
      </div>

      <div className="tc-body">
        {!loaded && tasks.length === 0 && (
          <div className="tc-skeletons" aria-label="加载任务">
            {[0, 1, 2].map((i) => (
              <span className="cm-skeleton tc-skeleton-line" key={i} />
            ))}
          </div>
        )}

        {loaded && tasks.length === 0 && (
          <div className="tc-empty">
            {/* 悬空摆动的怀表 —— 比沙漏更贴"还没有事在计时"这个意思 */}
            <img className="tc-empty-plate" src={ART.emptyTasks} alt="" />
            <div className="tc-empty-title">这个群还没派过活</div>
            <div className="tc-empty-body">
              在聊天里 <code>@agent</code> 说一句要做什么，管家会安排同事接手。
            </div>
          </div>
        )}

        {GROUP_ORDER.map((key) =>
          groups[key].length === 0 ? null : (
            <section className="tc-group" key={key}>
              <div className="tc-group-head">
                <span className="cm-label tc-group-label">{TASK_GROUP_LABEL[key]}</span>
                <span className="tc-group-count">{groups[key].length}</span>
              </div>
              <ul className="tc-list">
                {groups[key].map((task) => {
                  const duration = durations.get(task.taskId)
                  return (
                    <li key={task.taskId}>
                      <button className="tc-item" onClick={() => handlePick(task)}>
                        <span className="tc-item-top">
                          <span className={`tc-status tc-status-${task.status}`}>
                            {task.status === 'queued' && task.queuePosition
                              ? `排队第 ${task.queuePosition}`
                              : TASK_STATUS_LABEL[task.status]}
                          </span>
                          <span className="tc-item-prompt" title={task.prompt}>
                            {truncate(task.prompt, 52)}
                          </span>
                        </span>
                        <span className="tc-item-meta">
                          <span>{task.requestedBy} 发起</span>
                          {task.agentName && <span>→ {task.agentName}</span>}
                          <span className="tc-item-model">{task.model}</span>
                          <span className="tc-item-time">
                            {duration !== undefined ? formatDuration(duration) : formatClock(task.createdAt)}
                          </span>
                        </span>
                      </button>
                      {/*
                        展开的过程视图 —— 派单、工具轨迹、文件、耗时、模型。
                        整张 TaskCard 原封不动地搬进来：v3 只是把它从群里
                        挪到了抽屉里，一个字段都没少，审计不丢。
                      */}
                      {openTaskId === task.taskId && (
                        <div className="tc-process">
                          {taskGroups.has(task.taskId) ? (
                            <TaskCard task={taskGroups.get(task.taskId)!} />
                          ) : (
                            <p className="tc-item-warn">
                              这条任务的过程事件不在当前加载的历史窗口里，往上滚动加载更多后再试。
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ),
        )}
      </div>
    </div>
  )
}
