/*
 * 工作台会话列表——侧栏在工作台模式下的内容（Room.kind === 'workbench'）。
 * 群聊列表（RoomList.tsx）已经从 visibleRooms 里过滤掉这个 kind，两份列表
 * 互不重叠，见 MainLayout.tsx。
 *
 * 名字/头像/模型/上下文用量都来自各会话自己雇的那位同事（AgentMember）,
 * 除非用户已经用「重命名」给会话起了自己的名字（体验补全 F1，PATCH
 * /api/rooms/:id）——房间名一旦偏离创建时的占位名（utils/workbenchName.ts
 * 的 WORKBENCH_DEFAULT_NAME），就认为是用户特意起的名字，优先显示它，
 * 退回同事名字。
 *
 * 状态推导只信 TaskSummary.status：一个人可能同时开着好几个工作台会话，
 * 没打开过的那些这次会话里还没收到过 room_tasks/task_update 推送（那两个
 * 帧只发给已 join_room 的连接），所以先用 GET /api/rooms/:id/tasks 兜一次
 * 底，之后如果被打开过就会被 AppContext 的实时状态接管——见下面的
 * `liveTask` 优先于 `snapshotTask`。
 *
 * 分组（体验补全 F1，2026-08-21）：进行中（running/queued）永远置顶一组，
 * 其余按最后活动时间（有任务用任务时间，没有就用房间创建时间）分节——
 * 今天 / 昨天 / 7 天内 / 更早，Claude/ChatGPT 那套时间分组惯例。纯客户端
 * 计算，不涉及协议改动。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember, Room, TaskSummary } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import * as agentApi from '../../agentApi'
import { avatarUrlForId, humanInitial } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import { formatClock } from '../../utils/format'
import { IconPlus, IconSearch, IconTrash } from '../Icons'
import { IconPencil } from '../CollabIcons'
import { PortalMenu, anchorFromClick, anchorFromRect, type MenuAnchor, type MenuItem } from '../PortalMenu'
import UserAvatar from '../UserAvatar'
import { WORKBENCH_DEFAULT_NAME, isCustomWorkbenchName, workbenchDisplayName } from '../../utils/workbenchName'
import '../../styles/sidebar.css'
import '../../styles/roomArchive.css'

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

/** 今天/昨天/7 天内/更早——按本地日历日边界分组，Claude/ChatGPT 同款惯例。 */
type DateBucket = 'today' | 'yesterday' | 'week' | 'older'

function dateBucket(ts: number): DateBucket {
  const startOfDay = (t: number) => {
    const d = new Date(t)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  const todayStart = startOfDay(Date.now())
  const dayMs = 24 * 60 * 60 * 1000
  const target = startOfDay(ts)
  const diffDays = Math.round((todayStart - target) / dayMs)
  if (diffDays <= 0) return 'today'
  if (diffDays === 1) return 'yesterday'
  if (diffDays <= 7) return 'week'
  return 'older'
}

const BUCKET_LABEL: Record<DateBucket, string> = {
  today: '今天',
  yesterday: '昨天',
  week: '7 天内',
  older: '更早',
}
const BUCKET_ORDER: DateBucket[] = ['today', 'yesterday', 'week', 'older']

export default function WorkbenchList({
  hiddenRoomIds,
  onOpenSearch,
  onOpenAccount,
  onDeleted,
}: {
  hiddenRoomIds: Set<string>
  onOpenSearch: () => void
  /** 头像/名字区打开账号设置——跟群聊侧栏同一个入口，只是这里是工作台模式独立渲染的一份（两套侧栏内容互斥挂载，不能共用同一个 DOM 节点）。 */
  onOpenAccount: () => void
  /**
   * 会话删除成功后回调（体验补全 F1）——AppContext 没有房间生命周期的
   * dispatch action（同 RoomList.tsx 的 hideRoomLocally 那条注释），
   * MainLayout 拿这个把删掉的会话加进它本地维护的 hiddenRoomIds，
   * 侧栏立刻从列表里消失，不用等下次整页刷新重新拉 /api/rooms。
   */
  onDeleted: (roomId: string) => void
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
      const room = await actions.createRoom(WORKBENCH_DEFAULT_NAME, { kind: 'workbench' })
      await actions.selectRoom(room.id)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreating(false)
    }
  }

  // ---- 行菜单：重命名 / 删除会话（体验补全 F1）--------------------------
  // 长按（触屏 500ms、10px 位移取消）/ 右键都落到同一个 PortalMenu——跟
  // WorkbenchView.tsx 的 WbSelectableTurn（消息气泡长按）同一套判定纪律，
  // 这里是第二处独立实现（那份管的是气泡，这份管的是会话行，互不依赖）。
  const [rowMenu, setRowMenu] = useState<{ roomId: string; anchor: MenuAnchor } | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const longPressStart = useRef<{ roomId: string; x: number; y: number } | null>(null)
  const longPressMoved = useRef(false)
  const suppressNextClick = useRef(false)

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }, [])
  useEffect(() => clearLongPress, [clearLongPress])

  function handleRowPointerDown(e: React.PointerEvent, roomId: string): void {
    if (e.pointerType !== 'touch') return
    longPressStart.current = { roomId, x: e.clientX, y: e.clientY }
    longPressMoved.current = false
    clearLongPress()
    longPressTimer.current = window.setTimeout(() => {
      const press = longPressStart.current
      if (!press || press.roomId !== roomId || longPressMoved.current) return
      suppressNextClick.current = true
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12)
      setRowMenu({ roomId, anchor: { x: press.x, y: press.y } })
      window.setTimeout(() => {
        suppressNextClick.current = false
      }, 600)
    }, 500)
  }

  function handleRowPointerMove(e: React.PointerEvent, roomId: string): void {
    const press = longPressStart.current
    if (!press || press.roomId !== roomId) return
    const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y)
    if (dist > 10) {
      longPressMoved.current = true
      clearLongPress()
    }
  }

  function handleRowPointerEnd(): void {
    clearLongPress()
    longPressStart.current = null
  }

  // ---- 重命名 -------------------------------------------------------------
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  function startRename(room: Room, fallbackName: string): void {
    setRowMenu(null)
    setRenamingId(room.id)
    setRenameValue(isCustomWorkbenchName(room.name) ? room.name : fallbackName)
    setRenameError(null)
  }

  async function commitRename(room: Room): Promise<void> {
    const name = renameValue.trim()
    if (!name || name === room.name) {
      setRenamingId(null)
      return
    }
    setRenameBusy(true)
    setRenameError(null)
    try {
      await actions.renameRoom(room.id, name)
      setRenamingId(null)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err))
    } finally {
      setRenameBusy(false)
    }
  }

  // ---- 删除会话（既有归档语义：DELETE /api/rooms/:id，可从电脑端「已归档」恢复） ----
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  async function handleConfirmDelete(): Promise<void> {
    if (!deleteTarget || !state.token || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await agentApi.deleteRoom(state.token, deleteTarget.id)
      setRowMenu(null)
      const wasCurrent = deleteTarget.id === state.currentRoomId
      const deletedId = deleteTarget.id
      setDeleteTarget(null)
      // 服务端只是把 archived_at 打上——state.rooms 这份全局列表不会自己
      // 掉这一条，得靠 MainLayout 的 hiddenRoomIds 本地隐藏（见 onDeleted
      // 的类型注释），否则删完这一行会继续在列表里杵着，直到下次整页刷新。
      onDeleted(deletedId)
      if (wasCurrent) {
        const fallback = rows.find((r) => r.room.id !== deletedId)?.room.id
        if (fallback) void actions.selectRoom(fallback)
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  function menuItemsFor(room: Room, fallbackName: string): MenuItem[] {
    return [
      {
        key: 'rename',
        label: '重命名',
        icon: <IconPencil size={15} />,
        onSelect: () => startRename(room, fallbackName),
      },
      {
        key: 'delete',
        label: '删除会话',
        icon: <IconTrash size={15} />,
        danger: true,
        onSelect: () => {
          setRowMenu(null)
          setDeleteError(null)
          setDeleteTarget(room)
        },
      },
    ]
  }

  const rows = workbenchRooms
    .map((room) => ({ room, task: taskFor(room.id), agent: agentFor(room.id) }))
    .sort((a, b) => (b.task?.createdAt ?? b.room.createdAt) - (a.task?.createdAt ?? a.room.createdAt))

  const runningRows = rows.filter((r) => r.task?.status === 'running' || r.task?.status === 'queued')
  const restRows = rows.filter((r) => !(r.task?.status === 'running' || r.task?.status === 'queued'))

  // 「进行中」置顶一组，其余按最后活动时间（任务时间兜底房间创建时间）分节。
  const bucketedRows = new Map<DateBucket, typeof restRows>()
  for (const bucket of BUCKET_ORDER) bucketedRows.set(bucket, [])
  for (const row of restRows) {
    const activityAt = row.task?.createdAt ?? row.room.createdAt
    bucketedRows.get(dateBucket(activityAt))!.push(row)
  }

  function renderRow({ room, task, agent }: { room: Room; task: TaskSummary | null; agent: AgentMember | null }): React.ReactElement {
    const status = statusFor(task)
    const agentName = agent?.name ?? '正在配置同事…'
    // 已重命名的会话优先显示用户自己起的名字；没改过名字之前维持原有行为
    // （显示同事名字，房间名对这个模式本来没有产品意义）。
    const displayName = workbenchDisplayName(room.name, agentName)
    const timeLabel = task ? formatClock(task.createdAt) : formatClock(room.createdAt)
    const renaming = renamingId === room.id

    return (
      <div
        key={room.id}
        className="wb-row-wrap"
        onContextMenu={(e) => {
          e.preventDefault()
          setRowMenu({ roomId: room.id, anchor: anchorFromClick(e) })
        }}
        onPointerDown={(e) => handleRowPointerDown(e, room.id)}
        onPointerMove={(e) => handleRowPointerMove(e, room.id)}
        onPointerUp={handleRowPointerEnd}
        onPointerCancel={handleRowPointerEnd}
      >
        {renaming ? (
          <div className="wb-row wb-row-renaming">
            {agent ? (
              <img className="wb-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
            ) : (
              <span className="wb-avatar wb-avatar-fallback">{humanInitial(agentName)}</span>
            )}
            <span className="wb-row-body">
              <input
                className="wb-row-rename-input"
                value={renameValue}
                maxLength={60}
                autoFocus
                disabled={renameBusy}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => void commitRename(room)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void commitRename(room)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setRenamingId(null)
                  }
                }}
              />
              {renameError && <span className="wb-row-rename-error">{renameError}</span>}
            </span>
          </div>
        ) : (
          // 行本身是 div 不是 button——里面要放两个各自可点的按钮（选中整行 /
          // 「更多操作」），button 不能嵌 button（HTML 非法，嵌了浏览器会
          // 提前把外层 button 解析闭合，点击行为直接坏掉）。改用"拉伸命中区"
          // 手法：一个铺满整行、透明的 .wb-row-hit 按钮兜底"点这一行=选中"，
          // 视觉内容（头像/名字/状态）平铺在它上面纯展示；「更多操作」按钮
          // 单独定位在最上层（更高 z-index），点它时事件到不了下面那个铺满的
          // 按钮，不会被"选中"吞掉。
          <div className={`wb-row${room.id === state.currentRoomId ? ' active' : ''}`}>
            <button
              type="button"
              className="wb-row-hit"
              aria-label={`打开会话 ${displayName}`}
              onClick={() => {
                if (suppressNextClick.current) {
                  suppressNextClick.current = false
                  return
                }
                actions.selectRoom(room.id)
              }}
            />
            {agent ? (
              <img className="wb-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
            ) : (
              <span className="wb-avatar wb-avatar-fallback">{humanInitial(agentName)}</span>
            )}
            <span className="wb-row-body">
              <span className="wb-row-top">
                <span className="wb-row-name">{displayName}</span>
                <span className="wb-row-time">{timeLabel}</span>
              </span>
              <span className="wb-row-sub">
                <span className={`wb-status-dot wb-status-dot-${status.kind}`} />
                <span className="wb-row-task" title={task?.prompt ?? status.label}>
                  {task?.prompt ? `${status.label} · ${task.prompt}` : status.label}
                </span>
              </span>
            </span>
            <button
              type="button"
              className="wb-row-menu-btn"
              onClick={(e) => {
                e.stopPropagation()
                // getBoundingClientRect 必须在这里、同步地取——传进
                // setRowMenu 的函数式更新不保证跟这次事件同步执行（React
                // 可能推迟到后面的一次渲染才调用），到那时这个合成事件的
                // currentTarget 已经被置空，`e.currentTarget.getBoundingClientRect`
                // 就会抛「Cannot read properties of null」（2026-08-21 实测踩到、
                // 崩过一次白屏）。RoomList.tsx 里同类按钮（sidebar-room-menu-btn）
                // 一直是这么写的，这里之前抄的时候漏看了这条。
                const rect = e.currentTarget.getBoundingClientRect()
                setRowMenu((m) => (m?.roomId === room.id ? null : { roomId: room.id, anchor: anchorFromRect(rect) }))
              }}
              title="更多操作"
              aria-label={`${displayName} 更多操作`}
            >
              ⋯
            </button>
          </div>
        )}
      </div>
    )
  }

  const menuRoom = rowMenu ? rows.find((r) => r.room.id === rowMenu.roomId)?.room : undefined
  const menuRoomAgentName = rowMenu ? agentFor(rowMenu.roomId)?.name ?? '同事' : ''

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
        {BUCKET_ORDER.map((bucket) => {
          const bucketRows = bucketedRows.get(bucket)!
          if (bucketRows.length === 0) return null
          return (
            <React.Fragment key={bucket}>
              <div className="wb-section-label">{BUCKET_LABEL[bucket]}</div>
              {bucketRows.map(renderRow)}
            </React.Fragment>
          )
        })}
      </div>

      {rowMenu && menuRoom && (
        <PortalMenu
          anchor={rowMenu.anchor}
          items={menuItemsFor(menuRoom, menuRoomAgentName)}
          onClose={() => setRowMenu(null)}
          width={148}
          ariaLabel="工作台会话操作"
        />
      )}

      {/* 删除确认——跟群聊「删除群聊」同一套文案与既有归档机制（DELETE /api/rooms/:id），
          复用 roomArchive.css 的 .ra-modal 材质，不另起一份视觉相近但不同源的弹窗。 */}
      {deleteTarget && (
        <div
          className="ra-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null)
          }}
        >
          <div className="ra-modal" role="dialog" aria-modal="true" aria-label="删除会话确认">
            <h3 className="ra-modal-title">删除「{workbenchDisplayName(deleteTarget.name, agentFor(deleteTarget.id)?.name ?? WORKBENCH_DEFAULT_NAME)}」？</h3>
            <p className="ra-modal-body">
              这个会话会从列表里消失，正在跑的任务会被终止。
              <strong className="ra-modal-strong">但什么都不会丢</strong>
              ：聊天记录、工作区文件和版本历史都留在服务器上，之后可以从电脑端的「已归档」里一键恢复。
            </p>
            {deleteError && <div className="ra-error">{deleteError}</div>}
            <div className="ra-modal-actions">
              <button
                className="ra-btn ra-btn-outline"
                onClick={() => {
                  setDeleteTarget(null)
                  setDeleteError(null)
                }}
                disabled={deleteBusy}
              >
                取消
              </button>
              <button className="ra-btn ra-btn-solid" onClick={() => void handleConfirmDelete()} disabled={deleteBusy}>
                {deleteBusy ? '删除中…' : '删除并归档'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
