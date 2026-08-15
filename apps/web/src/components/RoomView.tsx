import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Room } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as api from '../api'
import { buildTimeline } from '../utils/timeline'
import Timeline from './Timeline'
import Composer from './Composer'
import FilesPanel from './FilesPanel'
import ColleagueRail from './ColleagueRail'
import TaskCenter from './TaskCenter'
import { IconFolder, IconTask } from './Icons'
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
  }, [roomId])

  const timeline = useMemo(
    () => buildTimeline(roomData.messages, roomData.events),
    [roomData.messages, roomData.events],
  )

  const running = useMemo(() => roomTasks.filter((t) => t.status === 'running'), [roomTasks])
  const queuedCount = useMemo(() => roomTasks.filter((t) => t.status === 'queued').length, [roomTasks])
  const openCount = running.length + queuedCount

  /**
   * 哪些任务已经真的动过手了（出现过 tool_use）。
   * 这就是「思考中 → 处理中」两个阶段的全部信号来源，不新增任何状态。
   */
  const startedWorkingTaskIds = useMemo(() => {
    const ids = new Set<string>()
    for (const event of roomData.events) {
      if (event.type === 'tool_use') ids.add(event.taskId)
    }
    return ids
  }, [roomData.events])

  /**
   * 时间线尾部的等待指示。有名字就报名字（同事感），
   * 多个并行任务就报个数 —— 挨个列名字会把这行撑得比消息还长。
   *
   * 阶段与任务卡里的那行一致：还没有 tool_use = 在思考，已经有了 = 在处理。
   * 它跟服务端「接活即回」的那条真实群消息不重复：那条是同事说的话，
   * 这一行只是"还没说完"的尾巴。
   */
  const working = useMemo(() => {
    if (running.length === 0) return null
    const phase: 'thinking' | 'working' = running.some((t) => startedWorkingTaskIds.has(t.taskId))
      ? 'working'
      : 'thinking'
    if (running.length === 1) {
      const name = running[0]?.agentName ?? 'agent'
      return { phase, label: `${name}正在${phase === 'thinking' ? '思考' : '处理'}…` }
    }
    return { phase, label: `${running.length} 位同事正在并行${phase === 'thinking' ? '思考' : '处理'}…` }
  }, [running, startedWorkingTaskIds])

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
            {taskCenterOpen && <TaskCenter roomId={roomId} onClose={() => setTaskCenterOpen(false)} />}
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
        窄窗口里文件面板和同事栏挤不下同一行阅读列 —— 打标记让 CSS 在
        ≤900px 时把同事栏让出来（见 colleagueRail.css 末尾）。
      */}
      <div className={`room-body${filesOpen ? ' room-body-files-open' : ''}`}>
        <div className="room-main">
          <Timeline items={timeline} events={roomData.events} working={working} />
          <Composer />
        </div>
        {filesOpen && <FilesPanel roomId={roomId} onClose={() => setFilesOpen(false)} />}
        <ColleagueRail roomId={roomId} collapsed={railCollapsed} onToggleCollapsed={toggleRail} />
      </div>
    </div>
  )
}
