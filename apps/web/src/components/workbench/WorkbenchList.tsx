/*
 * 工作台会话列表——侧栏在工作台模式下的内容（Room.kind === 'workbench'）。
 * 群聊列表（RoomList.tsx）已经从 visibleRooms 里过滤掉这个 kind，两份列表
 * 互不重叠，见 MainLayout.tsx。
 *
 * 名字/头像/模型/上下文用量都来自各会话自己雇的那位同事（AgentMember），
 * 不是房间自己的 name 字段——房间名对这个模式没有产品意义，「新会话」
 * 一键创建时随手给了个占位名字，列表永远显示的是同事的名字。
 *
 * 状态推导只信 TaskSummary.status：一个人可能同时开着好几个工作台会话，
 * 没打开过的那些这次会话里还没收到过 room_tasks/task_update 推送（那两个
 * 帧只发给已 join_room 的连接），所以先用 GET /api/rooms/:id/tasks 兜一次
 * 底，之后如果被打开过就会被 AppContext 的实时状态接管——见下面的
 * `liveTask` 优先于 `snapshotTask`。
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { AgentMember, Room, TaskSummary } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import * as agentApi from '../../agentApi'
import { avatarUrlForId, humanInitial } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import { formatClock } from '../../utils/format'
import { IconPlus, IconSearch } from '../Icons'
import UserAvatar from '../UserAvatar'
import '../../styles/sidebar.css'

interface RoomSnapshot {
  task: TaskSummary | null
  agent: AgentMember | null
}

type StatusKind = 'running' | 'wait' | 'done' | 'idle' | 'error'

function statusFor(task: TaskSummary | null | undefined): { kind: StatusKind; label: string } {
  if (!task) return { kind: 'idle', label: '新会话，还没派过活' }
  switch (task.status) {
    case 'running':
      return { kind: 'running', label: '正在进行' }
    case 'queued':
      return { kind: 'wait', label: '排队中' }
    case 'done':
      return { kind: 'done', label: '已完成' }
    case 'error':
      return { kind: 'error', label: '出错了' }
    case 'cancelled':
      return { kind: 'idle', label: '已中断' }
    default:
      return { kind: 'idle', label: '' }
  }
}

const STATUS_LABEL: Record<string, string> = {
  open: '已连接',
  connecting: '连接中…',
  reconnecting: '重连中…',
  closed: '未连接',
}

export default function WorkbenchList({
  hiddenRoomIds,
  onOpenSearch,
  onOpenAccount,
}: {
  hiddenRoomIds: Set<string>
  onOpenSearch: () => void
  /** 头像/名字区打开账号设置——跟群聊侧栏同一个入口，只是这里是工作台模式独立渲染的一份（两套侧栏内容互斥挂载，不能共用同一个 DOM 节点）。 */
  onOpenAccount: () => void
}): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const [snapshots, setSnapshots] = useState<Record<string, RoomSnapshot>>({})
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const workbenchRooms = useMemo(
    () => state.rooms.filter((r) => r.kind === 'workbench' && !hiddenRoomIds.has(r.id)),
    [state.rooms, hiddenRoomIds],
  )
  const roomIdsKey = workbenchRooms.map((r) => r.id).join(',')

  useEffect(() => {
    const token = state.token
    if (!token) return
    const missing = workbenchRooms.filter((r) => !(r.id in snapshots))
    if (missing.length === 0) return
    let cancelled = false
    void Promise.all(
      missing.map(async (room) => {
        const [tasksRes, agentsRes] = await Promise.allSettled([
          api.listRoomTasks(token, room.id),
          agentApi.listRoomAgents(token, room.id),
        ])
        const tasks = tasksRes.status === 'fulfilled' ? tasksRes.value.tasks : []
        const agents = agentsRes.status === 'fulfilled' ? agentsRes.value.agents : []
        const latestTask = [...tasks].sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
        const agent = agents.find((a) => a.id === room.boundAgentMemberId) ?? agents[0] ?? null
        return [room.id, { task: latestTask, agent }] as const
      }),
    ).then((entries) => {
      if (cancelled) return
      setSnapshots((prev) => {
        const next = { ...prev }
        for (const [id, snap] of entries) next[id] = snap
        return next
      })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomIdsKey, state.token])

  function taskFor(roomId: string): TaskSummary | null {
    const live = state.roomTasks[roomId]
    if (live && live.length > 0) {
      return [...live].sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
    }
    return snapshots[roomId]?.task ?? null
  }

  function agentFor(roomId: string): AgentMember | null {
    return snapshots[roomId]?.agent ?? null
  }

  async function handleCreate(): Promise<void> {
    if (creating) return
    setCreating(true)
    setCreateError(null)
    try {
      const room = await actions.createRoom('工作台会话', { kind: 'workbench' })
      await actions.selectRoom(room.id)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreating(false)
    }
  }

  const rows = workbenchRooms
    .map((room) => ({ room, task: taskFor(room.id), agent: agentFor(room.id) }))
    .sort((a, b) => (b.task?.createdAt ?? b.room.createdAt) - (a.task?.createdAt ?? a.room.createdAt))

  const runningRows = rows.filter((r) => r.task?.status === 'running' || r.task?.status === 'queued')
  const recentRows = rows.filter((r) => !(r.task?.status === 'running' || r.task?.status === 'queued'))

  function renderRow({ room, task, agent }: { room: Room; task: TaskSummary | null; agent: AgentMember | null }): React.ReactElement {
    const status = statusFor(task)
    const name = agent?.name ?? '正在配置同事…'
    const timeLabel = task ? formatClock(task.createdAt) : formatClock(room.createdAt)
    return (
      <button
        type="button"
        key={room.id}
        className={`wb-row${room.id === state.currentRoomId ? ' active' : ''}`}
        onClick={() => actions.selectRoom(room.id)}
      >
        {agent ? (
          <img className="wb-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
        ) : (
          <span className="wb-avatar wb-avatar-fallback">{humanInitial(name)}</span>
        )}
        <span className="wb-row-body">
          <span className="wb-row-top">
            <span className="wb-row-name">{name}</span>
            <span className="wb-row-time">{timeLabel}</span>
          </span>
          <span className="wb-row-sub">
            <span className={`wb-status-dot wb-status-dot-${status.kind}`} />
            <span className="wb-row-task" title={task?.prompt ?? status.label}>
              {task?.prompt ? `${status.label} · ${task.prompt}` : status.label}
            </span>
          </span>
        </span>
      </button>
    )
  }

  return (
    <div className="wb-list-panel">
      <div className="sidebar-header">
        <button type="button" className="sidebar-user" onClick={onOpenAccount} aria-label="打开账号设置">
          <UserAvatar
            name={state.user?.name ?? '?'}
            avatar={state.user?.avatar}
            className="sidebar-avatar"
            initialClassName="sidebar-avatar-initial"
          />
          <div className="sidebar-user-info">
            <div className="sidebar-user-name">{state.user?.name ?? '未登录'}</div>
            <div className={`sidebar-status sidebar-status-${state.wsStatus}`}>
              <span className="sidebar-status-dot" />
              {STATUS_LABEL[state.wsStatus] ?? state.wsStatus}
            </div>
          </div>
        </button>
        <button className="sidebar-logout" onClick={actions.logout} title="退出登录">
          退出
        </button>
      </div>

      <button type="button" className="wb-search" onClick={onOpenSearch}>
        <IconSearch size={14} />
        <span>搜索会话</span>
      </button>
      <button type="button" className="wb-cta" onClick={handleCreate} disabled={creating}>
        <IconPlus size={14} />
        {creating ? '正在创建…' : '新会话'}
      </button>
      {createError && <div className="wb-list-error">{createError}</div>}

      <div className="wb-list">
        {state.roomsLoaded && rows.length === 0 && (
          <div className="wb-list-empty">还没有工作台会话，点上方「新会话」开一个</div>
        )}
        {runningRows.length > 0 && (
          <>
            <div className="wb-section-label">进行中</div>
            {runningRows.map(renderRow)}
          </>
        )}
        {recentRows.length > 0 && (
          <>
            <div className="wb-section-label">最近</div>
            {recentRows.map(renderRow)}
          </>
        )}
      </div>
    </div>
  )
}
