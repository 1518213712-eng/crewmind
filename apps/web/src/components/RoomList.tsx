import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Room } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import type { ArchivedRoom } from '../api'
import * as agentApi from '../agentApi'
import { IconChevronRight, IconMore, IconPlus, IconTrash, IconUsers } from './Icons'
import { IconArchiveBox, IconRestore } from './CollabIcons'
import { artProps } from '../avatars'
import UserAvatar from './UserAvatar'
import { useResolvedTheme } from '../theme'
import { formatClock } from '../utils/format'
import { formatListTime, roomDigestLabel } from '../utils/preview'
import '../styles/sidebar.css'
import '../styles/roomArchive.css'

interface RoomListProps {
  /** Rooms the current user just left — hidden until the next full reload. */
  hiddenRoomIds: Set<string>
  onManageMembers: (roomId: string) => void
  /** Opens the account settings overlay — triggered by clicking the sidebar's own avatar/name area. */
  onOpenAccount: () => void
}

export default function RoomList({ hiddenRoomIds, onManageMembers, onOpenAccount }: RoomListProps): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  // Deleting a room only archives its workspace server-side, but the sidebar
  // still needs to stop showing it immediately. AppContext has no action for
  // that (this component isn't allowed to touch it either), so — same
  // pattern MainLayout uses for "left this room" — a local hidden set is
  // enough to make the room disappear from the list right away.
  const [locallyDeletedIds, setLocallyDeletedIds] = useState<Set<string>>(new Set())
  const [menuRoomId, setMenuRoomId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  /*
   * 已归档区。"删除群聊"在服务端只是把 archived_at 打上 —— 工作区、历史、
   * 文件版本全都还在。这个承诺只有在界面里能撤销才算数，所以侧栏底部常驻
   * 一个折叠区把它们列出来，一键恢复。
   */
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [archivedRooms, setArchivedRooms] = useState<ArchivedRoom[]>([])
  const [archivedLoaded, setArchivedLoaded] = useState(false)
  const [archivedError, setArchivedError] = useState<string | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  /** 本次会话里恢复出来的群 —— 全局房间列表登录后不再刷新，只能就地补上。 */
  const [restoredRooms, setRestoredRooms] = useState<Room[]>([])

  const loadArchived = useCallback(async (): Promise<void> => {
    if (!state.token) return
    try {
      const { rooms } = await api.listArchivedRooms(state.token)
      setArchivedRooms(rooms)
      setArchivedError(null)
    } catch (err) {
      setArchivedError(err instanceof Error ? err.message : String(err))
    } finally {
      setArchivedLoaded(true)
    }
  }, [state.token])

  useEffect(() => {
    if (!archivedOpen) return
    setArchivedLoaded(false)
    void loadArchived()
  }, [archivedOpen, loadArchived])

  async function handleRestore(room: ArchivedRoom): Promise<void> {
    if (!state.token) return
    setRestoringId(room.id)
    setArchivedError(null)
    try {
      const { room: restored } = await api.restoreRoom(state.token, room.id)
      setArchivedRooms((prev) => prev.filter((r) => r.id !== room.id))
      setLocallyDeletedIds((prev) => {
        const next = new Set(prev)
        next.delete(room.id)
        return next
      })
      setRestoredRooms((prev) => (prev.some((r) => r.id === restored.id) ? prev : [...prev, restored]))
      await actions.selectRoom(restored.id)
    } catch (err) {
      setArchivedError(err instanceof Error ? err.message : String(err))
    } finally {
      setRestoringId(null)
    }
  }

  useEffect(() => {
    if (!menuRoomId) return
    function handleClick(e: MouseEvent): void {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuRoomId(null)
    }
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setMenuRoomId(null)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuRoomId])

  // 删除确认框：ESC 关闭（删除进行中不打断）
  useEffect(() => {
    if (!deleteTarget) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && !deleteBusy) setDeleteTarget(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [deleteTarget, deleteBusy])

  async function handleConfirmDelete(): Promise<void> {
    if (!deleteTarget || !state.token) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await agentApi.deleteRoom(state.token, deleteTarget.id)
      setLocallyDeletedIds((prev) => {
        const next = new Set(prev)
        next.add(deleteTarget.id)
        return next
      })
      setRestoredRooms((prev) => prev.filter((r) => r.id !== deleteTarget.id))
      // 归档区如果开着，让它立刻反映这次归档
      if (archivedOpen) void loadArchived()
      // Best-effort: if another room is still visible, switch to it so the
      // user isn't left staring at the room they just deleted. If none are
      // left, RoomView keeps showing the deleted room's last-loaded state
      // until the user picks something else — MainLayout (which owns the
      // "no room selected" empty view) isn't a file this work can touch.
      const fallback = state.rooms.find(
        (r) => r.id !== deleteTarget.id && !hiddenRoomIds.has(r.id) && r.id !== state.currentRoomId,
      )
      if (deleteTarget.id === state.currentRoomId && fallback) {
        await actions.selectRoom(fallback.id)
      }
      setDeleteTarget(null)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  async function handleCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!newName.trim() || busy) return
    setBusy(true)
    try {
      const room = await actions.createRoom(newName)
      setNewName('')
      setCreating(false)
      await actions.selectRoom(room.id)
    } catch {
      // error surfaced via global error banner is unnecessary here; keep the
      // form open so the user can retry.
    } finally {
      setBusy(false)
    }
  }

  const statusLabel: Record<string, string> = {
    open: '已连接',
    connecting: '连接中…',
    reconnecting: '重连中…',
    closed: '未连接',
  }

  const knownIds = new Set(state.rooms.map((r) => r.id))
  const visibleRooms = [...state.rooms, ...restoredRooms.filter((r) => !knownIds.has(r.id))].filter(
    (room) => !hiddenRoomIds.has(room.id) && !locallyDeletedIds.has(room.id),
  )

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        {/* 点头像/名字区打开账号设置 —— 原来侧栏底部工具带的「账号设置」一行
            并入了这里，同一件事只留一个入口。原生 <button> 自带
            role="button" 与键盘可达（Enter/Space 触发），不用自己再补。 */}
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
              {statusLabel[state.wsStatus] ?? state.wsStatus}
            </div>
          </div>
        </button>
        <button className="sidebar-logout" onClick={actions.logout} title="退出登录">
          退出
        </button>
      </div>

      <div className="sidebar-rooms-header">
        <span>群聊</span>
      </div>

      {/* 醒目的新建入口：整行宽度、常驻在列表上方，不再是小小的一个 +。
          档位是墨色实心（--action-solid），不是 Clay —— Clay 只留给发送。
          点击后展开的输入流程跟之前完全一样，只是换了个更显眼的开关。 */}
      <button
        type="button"
        className="sidebar-new-room-cta"
        onClick={() => setCreating((v) => !v)}
        aria-expanded={creating}
      >
        <IconPlus size={14} />
        新建群聊
      </button>

      {creating && (
        <form className="sidebar-new-room-form" onSubmit={handleCreate}>
          <input
            className="sidebar-new-room-input"
            placeholder="群聊名称"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            autoFocus
            maxLength={60}
          />
          <button className="sidebar-new-room-submit" type="submit" disabled={!newName.trim() || busy}>
            创建
          </button>
        </form>
      )}

      <div className="sidebar-room-list">
        {state.roomsLoaded && visibleRooms.length === 0 && (
          <div className="sidebar-empty">还没有群聊，点上方「新建群聊」创建一个</div>
        )}
        {visibleRooms.map((room) => {
          const isActive = room.id === state.currentRoomId
          const meta = state.roomMeta[room.id]
          const unread = meta?.unreadCount ?? 0
          const mentioned = meta?.unreadMention ?? false
          // The room you're already looking at never shows a badge — you can see it's read.
          const showBadge = !isActive && unread > 0
          /*
           * 微信式两行：群名 + 时间（右上）/ 一行摘要 + 未读徽章（下）。
           * 摘要来自 rooms REST 的 meta 与 room_preview 帧（store 里的 roomMeta）；
           * 撤回 / 文件 / 转发的摘要文案由服务端备好，这里只拼发送者前缀。
           */
          const digest = meta?.lastMessage ? roomDigestLabel(meta.lastMessage, state.user?.id ?? null) : null
          const timeLabel = meta?.lastMessage ? formatListTime(meta.lastMessage.createdAt) : null
          return (
            <div key={room.id} className={`sidebar-room-row${isActive ? ' sidebar-room-row-active' : ''}`}>
              <button
                className={`sidebar-room-item${isActive ? ' sidebar-room-item-active' : ''}`}
                onClick={() => actions.selectRoom(room.id)}
              >
                <span className="sidebar-room-line1">
                  <span className="sidebar-room-name">{room.name}</span>
                  {timeLabel && <span className="sidebar-room-time">{timeLabel}</span>}
                </span>
                {(digest || showBadge) && (
                  <span className="sidebar-room-line2">
                    <span className="sidebar-room-digest" title={digest ?? undefined}>
                      {digest ?? ''}
                    </span>
                    {showBadge && (
                      <span
                        className={`sidebar-room-badge${mentioned ? ' sidebar-room-badge-mention' : ''}`}
                        title={mentioned ? '有人 @ 你' : `${unread} 条未读消息`}
                      >
                        {/* 服务端封顶在 99：数到顶=可能溢出，所以 99 本身就显示 99+ */}
                        {mentioned ? '@' : unread >= 99 ? '99+' : unread}
                      </span>
                    )}
                  </span>
                )}
              </button>
              {!room.isPersonal && (
                <button
                  className="sidebar-room-members-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    onManageMembers(room.id)
                  }}
                  title="群设置"
                  aria-label={`${room.name} 的群设置`}
                >
                  <IconUsers size={15} />
                </button>
              )}
              {/* 个人工作台不支持删除 —— 只有它自己是这个用户的空间，没有"退出可回来"的余地 */}
              {!room.isPersonal && (
                <div
                  className={`sidebar-room-menu-wrap${menuRoomId === room.id ? ' sidebar-room-menu-open' : ''}`}
                  ref={menuRoomId === room.id ? menuRef : undefined}
                >
                  <button
                    className="sidebar-room-menu-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      setMenuRoomId((id) => (id === room.id ? null : room.id))
                    }}
                    title="更多操作"
                    aria-label={`${room.name} 更多操作`}
                  >
                    <IconMore size={15} />
                  </button>
                  {menuRoomId === room.id && (
                    <div className="sidebar-room-menu" role="menu">
                      <button
                        className="sidebar-room-menu-item"
                        role="menuitem"
                        onClick={(e) => {
                          e.stopPropagation()
                          setMenuRoomId(null)
                          onManageMembers(room.id)
                        }}
                      >
                        <IconUsers size={15} />
                        群设置
                      </button>
                      <button
                        className="sidebar-room-menu-item sidebar-room-menu-item-danger"
                        role="menuitem"
                        onClick={(e) => {
                          e.stopPropagation()
                          setMenuRoomId(null)
                          setDeleteError(null)
                          setDeleteTarget(room)
                        }}
                      >
                        <IconTrash size={15} />
                        删除群聊
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* ---- 已归档：删除是可撤销的，所以撤销的入口必须常驻 ---- */}
      <div className="ra-section">
        <button
          className="ra-toggle"
          onClick={() => setArchivedOpen((v) => !v)}
          aria-expanded={archivedOpen}
        >
          <span className={`ra-caret${archivedOpen ? ' ra-caret-open' : ''}`}>
            <IconChevronRight size={13} />
          </span>
          <IconArchiveBox size={14} />
          <span className="ra-toggle-label">已归档</span>
          {archivedLoaded && archivedRooms.length > 0 && <span className="ra-count">{archivedRooms.length}</span>}
        </button>

        {archivedOpen && (
          <div className="ra-list">
            {!archivedLoaded && (
              <div className="ra-skeletons" aria-label="加载已归档群聊">
                {[0, 1].map((i) => (
                  <span className="cm-skeleton ra-skeleton-line" key={i} />
                ))}
              </div>
            )}
            {archivedError && <div className="ra-error">{archivedError}</div>}
            {archivedLoaded && !archivedError && archivedRooms.length === 0 && (
              <div className="ra-empty">
                {/* 火漆封缄的木箱 —— 归档不是删除，箱子还在，随时能撬开 */}
                <img {...artProps('emptyArchived', theme, 'ra-empty-plate')} alt="" />
                <span>没有已归档的群聊。删除掉的群会出现在这里，随时可以恢复。</span>
              </div>
            )}
            {archivedRooms.map((room) => (
              <div className="ra-row" key={room.id}>
                <div className="ra-row-main">
                  <span className="ra-row-name" title={room.name}>
                    {room.name}
                  </span>
                  <span className="ra-row-time">{formatClock(room.archivedAt)} 归档</span>
                </div>
                <button
                  className="ra-restore"
                  onClick={() => handleRestore(room)}
                  disabled={restoringId === room.id}
                  title={`恢复「${room.name}」`}
                >
                  <IconRestore size={13} />
                  {restoringId === room.id ? '恢复中…' : '恢复'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {deleteTarget && (
        <div
          className="ra-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null)
          }}
        >
          <div className="ra-modal" role="dialog" aria-modal="true" aria-label="删除群聊确认">
            <h3 className="ra-modal-title">删除「{deleteTarget.name}」？</h3>
            <p className="ra-modal-body">
              这个群会从列表里消失，正在跑的任务会被终止、定时任务会停掉。
              <strong className="ra-modal-strong">但什么都不会丢</strong>
              ：聊天记录、工作区文件和版本历史都留在服务器上，之后可以从侧栏底部的「已归档」里一键恢复。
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
              <button className="ra-btn ra-btn-solid" onClick={handleConfirmDelete} disabled={deleteBusy}>
                {deleteBusy ? '删除中…' : '删除并归档'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
