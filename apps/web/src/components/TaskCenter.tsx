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

/** 时间线里任务卡的锚点 id。Timeline 挂、任务中心跳，只有这一处约定。 */
export function taskAnchorId(taskId: string): string {
  return `task-anchor-${taskId}`
}

/**
 * 「请展开这张任务卡」的广播事件名。
 *
 * TaskCard 的展开状态是它自己的 local state，而跳转的发起方（任务中心、
 * 群主流里最终回复旁边那枚「任务」章）都够不着它 —— 走 DOM CustomEvent 是
 * 这里最轻的一条路：不动 store 的数据结构，也不用把折叠态提升到全局。
 * 与 Composer 的 `crewmind:prefill` 是同一套做法。
 */
export const EXPAND_TASK_EVENT = 'crewmind:expand-task'

/**
 * 滚到那张卡、把它展开、并短暂标记它。找不到锚点（例如那条任务的事件还没进
 * 这个房间的历史窗口）就什么也不做 —— 不假装跳成功了。
 */
export function scrollToTask(taskId: string): boolean {
  const el = document.getElementById(taskAnchorId(taskId))
  if (!el) return false
  // 先展开再滚：收起态的卡只有一行高，滚到"居中"会落在别的地方。
  window.dispatchEvent(new CustomEvent(EXPAND_TASK_EVENT, { detail: { taskId } }))
  requestAnimationFrame(() => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
  el.classList.add('task-anchor-flash')
  window.setTimeout(() => el.classList.remove('task-anchor-flash'), 1400)
  return true
}

const GROUP_ORDER: TaskGroupKey[] = ['running', 'queued', 'finished']

interface TaskCenterProps {
  roomId: string
  onClose: () => void
}

export default function TaskCenter({ roomId, onClose }: TaskCenterProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const liveTasks = useRoomTasks(roomId)
  const roomData = useRoomData(roomId)
  const panelRef = useRef<HTMLDivElement>(null)

  const [restTasks, setRestTasks] = useState<TaskSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const [missingAnchor, setMissingAnchor] = useState<string | null>(null)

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
  const durations = useMemo(() => buildDurationMap(roomData.events), [roomData.events])

  const groups = useMemo(() => {
    const map: Record<TaskGroupKey, TaskSummary[]> = { running: [], queued: [], finished: [] }
    for (const task of tasks) map[groupKeyFor(task.status)].push(task)
    // 排队组按队列位置升序 —— 这一组的意义就是先后顺序。
    map.queued.sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
    return map
  }, [tasks])

  function handlePick(task: TaskSummary): void {
    if (scrollToTask(task.taskId)) {
      setMissingAnchor(null)
      onClose()
    } else {
      setMissingAnchor(task.taskId)
    }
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
                        {missingAnchor === task.taskId && (
                          <span className="tc-item-warn">这条任务不在当前加载的时间线里，往上滚动加载更多历史后再试。</span>
                        )}
                      </button>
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
