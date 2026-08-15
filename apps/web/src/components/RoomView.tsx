import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Room } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as api from '../api'
import { buildTimeline } from '../utils/timeline'
import Timeline from './Timeline'
import Composer from './Composer'
import FilesPanel from './FilesPanel'
import ColleagueRail from './ColleagueRail'
import TaskCenter, { OPEN_TASK_PROCESS_EVENT } from './TaskCenter'
import { IconFolder, IconTask } from './Icons'
import { avatarUrlForId, BUTLER_AVATAR_URL } from '../avatars'
import '../styles/room.css'
import '../styles/modelPicker.css'

/*
 * 同事栏折叠是纯粹的窗口偏好，不属于任何一个房间 —— 换群不该把它抖回去，
 * 刷新也不该。存在 localStorage 里就够了，没必要为它动全局 store。
 */
const RAIL_COLLAPSED_KEY = 'crewmind_rail_collapsed'

function readRailCollapsed(): boolean {
  try {
    return localStorage.getItem(RAIL_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export default function RoomView({ roomId }: { roomId: string }): React.ReactElement {
  const { state } = useApp()
  const roomData = useRoomData(roomId)
  const roomTasks = useRoomTasks(roomId)
  const knownRoom = state.rooms.find((r) => r.id === roomId)
  /*
   * 全局房间列表只在登录时拉一次，服务端也没有 room_upsert 广播 —— 所以刚从
   * 「已归档」里恢复出来的群不在里面，页眉会退化成一个"群聊"。这里补一次
   * GET /api/rooms 把它认出来，只在真的查不到时才发请求。
   */
  const [fetchedRoom, setFetchedRoom] = useState<Room | null>(null)
  const room = knownRoom ?? (fetchedRoom?.id === roomId ? fetchedRoom : undefined)

  useEffect(() => {
    if (knownRoom || !state.token) return
    let cancelled = false
    api
      .listRooms(state.token)
      .then(({ rooms }) => {
        if (!cancelled) setFetchedRoom(rooms.find((r) => r.id === roomId) ?? null)
      })
      .catch(() => {
        // 拿不到就保持"群聊"这个中性标题，不额外打扰
      })
    return () => {
      cancelled = true
    }
  }, [knownRoom, state.token, roomId])

  const [filesOpen, setFilesOpen] = useState(false)
  const [taskCenterOpen, setTaskCenterOpen] = useState(false)
  /** 打开任务中心时要直接展开哪条任务的过程（来自消息旁的「过程」章）。 */
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null)
  const [railCollapsed, setRailCollapsed] = useState(readRailCollapsed)

  const toggleRail = useCallback(() => {
    setRailCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(RAIL_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // 隐私模式下写不进去也无所谓，这一轮的折叠状态照样有效
      }
      return next
    })
  }, [])

  // 换群时收起任务中心 —— 它列的是这个群的任务，跟着走会说错话。
  useEffect(() => {
    setTaskCenterOpen(false)
    setFocusTaskId(null)
  }, [roomId])

  /*
   * 消息旁那枚「过程」章点下来的落点（v3「IM 拟真」）。
   * 主流里已经没有任务卡了，所以"看过程"只有一个去处：打开任务中心并展开它。
   */
  useEffect(() => {
    function onOpenProcess(e: Event): void {
      const detail = (e as CustomEvent<{ taskId: string }>).detail
      if (!detail?.taskId) return
      setFocusTaskId(detail.taskId)
      setTaskCenterOpen(true)
    }
    window.addEventListener(OPEN_TASK_PROCESS_EVENT, onOpenProcess)
    return () => window.removeEventListener(OPEN_TASK_PROCESS_EVENT, onOpenProcess)
  }, [])

  const timeline = useMemo(
    () => buildTimeline(roomData.messages, roomData.events),
    [roomData.messages, roomData.events],
  )

  const running = useMemo(() => roomTasks.filter((t) => t.status === 'running'), [roomTasks])
  const queuedCount = useMemo(() => roomTasks.filter((t) => t.status === 'queued').length, [roomTasks])
  const openCount = running.length + queuedCount

  /**
   * 打字指示（v3「IM 拟真」）——「小林正在输入…」。
   *
   * v2 这里分「思考中 / 处理中」两档，还带实时计秒 —— 那是工作台的说法：
   * 它在报告一台机器的内部阶段。IM 里没有这种东西，你只知道对面在回你。
   * 所以这里退回到最朴素的一件事：**谁在干活，就说谁在输入**。
   * 具体在做什么（跑到哪一步、用了什么工具）仍然看得到，去处是同事栏与任务中心。
   *
   * 它跟服务端「接活即回」的那条真实群消息不重复：那条是同事说的话，
   * 这一行只是"还没说完"的尾巴。
   */
  const typing = useMemo(() => {
    if (running.length === 0) return null
    return { names: running.map((t) => t.agentName ?? 'agent') }
  }, [running])

  /**
   * 任务产出的文件在群里要署名，所以需要 taskId → 这个任务是谁在干。
   * 数据来自已有的 room_tasks 帧，零新增状态。查不到就落到管家 ——
   * 文件**永远有个发件人**，不会出现一条没头没脑的文件消息。
   */
  const identityFor = useCallback(
    (taskId: string) => {
      const task = roomTasks.find((t) => t.taskId === taskId)
      return {
        name: task?.agentName ?? '管家',
        avatarUrl: task?.agentMemberId ? avatarUrlForId(task.agentMemberId) : BUTLER_AVATAR_URL,
      }
    },
    [roomTasks],
  )

  return (
    <div className="room-view">
      <header className="room-header">
        <div className="room-header-title">
          <h2 className="room-header-name">{room?.name ?? '群聊'}</h2>
          <span className="room-header-meta">
            <span>{roomData.presence.length} 人在线</span>
            {running.length > 0 && (
              <>
                <span className="room-header-dot" />
                <span className="room-header-running">{running.length} 个运行中</span>
              </>
            )}
            {queuedCount > 0 && (
              <>
                <span className="room-header-dot" />
                <span>{queuedCount} 个排队</span>
              </>
            )}
          </span>
        </div>
        <div className="room-header-actions">
          <div className="room-task-wrap">
            <button
              className={`room-header-btn room-task-toggle${taskCenterOpen ? ' room-header-btn-active' : ''}`}
              onClick={() => setTaskCenterOpen((v) => !v)}
              aria-expanded={taskCenterOpen}
            >
              <IconTask size={15} />
              任务
              {openCount > 0 && <span className="room-task-count">{openCount}</span>}
            </button>
          </div>
          <button
            className={`room-header-btn${filesOpen ? ' room-header-btn-active' : ''}`}
            onClick={() => setFilesOpen((v) => !v)}
          >
            <IconFolder size={15} />
            文件
          </button>
        </div>
      </header>
      {/*
        任务中心的锚点：一条零高度的定位行，紧贴页眉下沿。

        为什么不挂在「任务」按钮里（v2 的做法，会与同事栏/消息重叠）：
        `.room-header` 开了 backdrop-filter，而 backdrop-filter 会**同时**
        创建层叠上下文与定位包含块 —— 弹层被关在页眉内部，它的 z-index 再高
        也只在页眉这一层里排序，而页眉在 DOM 里排在 `.room-body` 前面，
        于是整块面板被后画的消息流和同事栏盖住。

        挪到页眉外面当兄弟节点就彻底绕开了这件事：零高度不占版面，
        在 flex 列里天然落在页眉下沿（页眉多高都对），自己带 z-index
        压过 `.room-body`。
      */}
      {taskCenterOpen && (
        <div className="room-popover-anchor">
          <TaskCenter
            roomId={roomId}
            onClose={() => setTaskCenterOpen(false)}
            focusTaskId={focusTaskId}
          />
        </div>
      )}
      {/*
        窄窗口里文件面板和同事栏挤不下同一行阅读列 —— 打标记让 CSS 在
        ≤900px 时把同事栏让出来（见 colleagueRail.css 末尾）。
      */}
      <div className={`room-body${filesOpen ? ' room-body-files-open' : ''}`}>
        <div className="room-main">
          <Timeline items={timeline} events={roomData.events} typing={typing} identityFor={identityFor} />
          <Composer />
        </div>
        {filesOpen && <FilesPanel roomId={roomId} onClose={() => setFilesOpen(false)} />}
        <ColleagueRail roomId={roomId} collapsed={railCollapsed} onToggleCollapsed={toggleRail} />
      </div>
    </div>
  )
}
