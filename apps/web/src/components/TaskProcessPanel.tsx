/*
 * 过程浮层 —— 点消息旁的「过程」章打开的那块东西。
 *
 * v3「IM 拟真」把任务卡整张请出了主流：群里只剩同事说的话和发的文件
 * （见 Timeline.tsx 四形态白名单）。但过程不能就此失联——这个浮层就是
 * 主流与审计之间唯一的那根线：点「过程」→ 就地弹出这一条任务的完整
 * TaskCard（派单、工具轨迹、耗时、文件产出），一个字段都没少。
 *
 * 这是原「任务中心」（TaskCenter）拆掉后的替身：原来那个组件是整个群的
 * 任务列表面板，「任务」按钮撤掉后没人再需要一次看全部任务的入口——
 * 排队 / 进行中的总览已经在同事栏（每位同事的状态行），要终止哪条任务
 * 也挪去了同事档案的任务列表（ColleagueProfile.tsx）。这个浮层只做一件
 * 更小的事：给「过程」章一个不依赖已删除面板的独立落点。
 */

import React, { useEffect, useMemo, useRef } from 'react'
import { useRoomData } from '../store/AppContext'
import { buildTimeline, type TaskGroup } from '../utils/timeline'
import TaskCard from './TaskCard'
import { IconClose } from './Icons'
import '../styles/taskProcess.css'

/** 「请打开这条任务的过程」的广播事件名——发起方是消息旁的「过程」章。 */
export const OPEN_TASK_PROCESS_EVENT = 'crewmind:open-task-process'

/** 打开这条任务的过程浮层。 */
export function openTaskProcess(taskId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_TASK_PROCESS_EVENT, { detail: { taskId } }))
}

interface TaskProcessPanelProps {
  roomId: string
  taskId: string
  onClose: () => void
}

export default function TaskProcessPanel({ roomId, taskId, onClose }: TaskProcessPanelProps): React.ReactElement {
  const roomData = useRoomData(roomId)
  const panelRef = useRef<HTMLDivElement>(null)

  // 点面板外面 / ESC 都收起——这是一个下拉浮层，不是模态框，不锁滚动。
  useEffect(() => {
    function onPointerDown(e: MouseEvent): void {
      const el = panelRef.current
      if (!el) return
      const target = e.target as Node
      if (!el.contains(target) && !(target instanceof Element && target.closest('.msg-task-stamp'))) onClose()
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

  /* 过程视图要的是 TaskGroup（TaskCard 的入参），buildTimeline 已经按 taskId 分组过了。 */
  const taskGroups = useMemo(() => {
    const map = new Map<string, TaskGroup>()
    for (const item of buildTimeline(roomData.messages, roomData.events)) {
      if (item.kind === 'task') map.set(item.task.taskId, item.task)
    }
    return map
  }, [roomData.messages, roomData.events])

  const task = taskGroups.get(taskId)

  return (
    <div className="tp-panel" ref={panelRef} role="dialog" aria-label="任务过程">
      <div className="tp-header">
        <span className="cm-label tp-title">过程</span>
        <button className="tp-close" onClick={onClose} aria-label="关闭">
          <IconClose size={15} />
        </button>
      </div>
      <div className="tp-body">
        {task ? (
          <TaskCard task={task} />
        ) : (
          <p className="tp-warn">这条任务的过程事件不在当前加载的历史窗口里，往上滚动加载更多后再试。</p>
        )}
      </div>
    </div>
  )
}
