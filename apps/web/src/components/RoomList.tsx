import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Room, RoomFolder } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { ApiError } from '../api'
import type { ArchivedRoom } from '../api'
import * as agentApi from '../agentApi'
import { IconChevronRight, IconFolder, IconMore, IconPlus, IconSearch, IconTrash, IconUsers } from './Icons'
import { IconArchiveBox, IconPencil, IconRestore } from './CollabIcons'
import { PortalMenu, PortalPanel, PortalToast, anchorFromClick, anchorFromRect, type MenuAnchor, type MenuItem } from './PortalMenu'
import { artProps } from '../avatars'
import UserAvatar from './UserAvatar'
import { useResolvedTheme } from '../theme'
import { useIsMobile } from '../utils/useIsMobile'
import { formatClock } from '../utils/format'
import { formatListTime, roomDigestLabel } from '../utils/preview'
import '../styles/sidebar.css'
import '../styles/roomArchive.css'
import '../styles/messageSelect.css'
import '../styles/mobileShell.css'

/** 下拉刷新判定为"松手就刷新"的位移阈值，跟 iOS 系统列表的手感对齐。 */
const PULL_REFRESH_THRESHOLD = 64

interface RoomListProps {
  /** Rooms the current user just left — hidden until the next full reload. */
  hiddenRoomIds: Set<string>
  onManageMembers: (roomId: string) => void
  /** Opens the account settings overlay — triggered by clicking the sidebar's own avatar/name area. */
  onOpenAccount: () => void
  /** Opens the unified search panel — same target as the global ⌘K shortcut (MainLayout owns the state). */
  onOpenSearch: () => void
}

const COLLAPSED_FOLDERS_KEY = 'crewmind:collapsedFolders'

function loadCollapsedFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_FOLDERS_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    // 隐私模式 / 存储被禁用：不是错误，这次会话就全部展开。
    return new Set()
  }
}

function saveCollapsedFolders(ids: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify([...ids]))
  } catch {
    // 存不下就只在本次会话生效
  }
}

/** 404 读作"服务端还没实现这个接口"，其余错误照原样显示。 */
function friendlyError(err: unknown): string {
  if (err instanceof ApiError && err.status === 404) return '服务端还没实现这个接口，请稍后再试'
  return err instanceof Error ? err.message : String(err)
}

/** 「返回」用的箭头：借 IconChevronRight 转 180°，不用再画一个新图标。 */
function BackIcon({ size = 15 }: { size?: number }): React.ReactElement {
  return (
    <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}>
      <IconChevronRight size={size} />
    </span>
  )
}

export default function RoomList({ hiddenRoomIds, onManageMembers, onOpenAccount, onOpenSearch }: RoomListProps): React.ReactElement {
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
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // ---- 群行右键 / ⋯ 菜单：主菜单 / 「移动到…」二级面板共用同一个锚点 ----
  const [roomMenu, setRoomMenu] = useState<{ roomId: string; anchor: MenuAnchor; mode: 'main' | 'move' } | null>(null)

  // ---- 文件夹分组（每人自己的，纯本地展示态） ----
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => loadCollapsedFolders())
  const [folderMenu, setFolderMenu] = useState<{ folderId: string; anchor: MenuAnchor } | null>(null)
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  // 新建文件夹的浮层：头部「+」与「移动到… → 新建文件夹…」共用同一套状态。
  // forRoomId 非空时，创建成功后顺手把这个房间分进新文件夹——不用再开一次菜单。
  const [newFolderPanel, setNewFolderPanel] = useState<{ anchor: MenuAnchor; forRoomId: string | null } | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const [newFolderBusy, setNewFolderBusy] = useState(false)
  const [newFolderError, setNewFolderError] = useState<string | null>(null)

  const [toast, setToast] = useState<string | null>(null)

  function showToast(text: string): void {
    setToast(text)
  }

  /*
   * ---- 手机端专属：大标题收缩 / 文件夹横滑 chips / 下拉刷新 ----
   * 桌面分支完全不读这些状态——按 isMobile 分叉渲染时天然不会订阅它们
   * 引发的重渲染带来的观感差异，但 hooks 本身不能按条件调用，所以还是
   * 无条件声明在组件顶层，跟其余 useState 一样。
   */
  const isMobile = useIsMobile()
  const [mobileFilter, setMobileFilter] = useState<string>('__all__')
  const [titleCollapsed, setTitleCollapsed] = useState(false)
  const mobileScrollRef = useRef<HTMLDivElement>(null)
  const [pullY, setPullY] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const pullStartY = useRef<number | null>(null)

  function handleMobileListScroll(e: React.UIEvent<HTMLDivElement>): void {
    setTitleCollapsed(e.currentTarget.scrollTop > 24)
  }

  function handlePullTouchStart(e: React.TouchEvent): void {
    if (refreshing) return
    const el = mobileScrollRef.current
    if (!el || el.scrollTop > 0) {
      pullStartY.current = null
      return
    }
    pullStartY.current = e.touches[0]?.clientY ?? null
  }

  function handlePullTouchMove(e: React.TouchEvent): void {
    if (pullStartY.current === null) return
    const dy = (e.touches[0]?.clientY ?? pullStartY.current) - pullStartY.current
    if (dy <= 0) {
      setPullY(0)
      return
    }
    // 阻尼：手指划的距离打对折，越往下拉越"沉"，跟系统列表手感对齐。
    setPullY(Math.min(dy * 0.5, PULL_REFRESH_THRESHOLD * 1.4))
  }

  async function handlePullTouchEnd(): Promise<void> {
    if (pullStartY.current === null) return
    pullStartY.current = null
    if (pullY >= PULL_REFRESH_THRESHOLD) {
      setRefreshing(true)
      setPullY(PULL_REFRESH_THRESHOLD)
      try {
        await actions.reloadRooms()
      } catch (err) {
        showToast(friendlyError(err))
      } finally {
        setRefreshing(false)
        setPullY(0)
      }
    } else {
      setPullY(0)
    }
  }

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2200)
    return () => window.clearTimeout(t)
  }, [toast])

  function toggleFolderCollapsed(id: string): void {
    setCollapsedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      saveCollapsedFolders(next)
      return next
    })
  }

  async function handleAssignFolder(roomId: string, folderId: string | null): Promise<void> {
    try {
      await actions.assignRoomFolder(roomId, folderId)
    } catch (err) {
      showToast(friendlyError(err))
    }
  }

  async function handleCreateFolder(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    const name = newFolderName.trim()
    if (!name || newFolderBusy || !newFolderPanel) return
    setNewFolderBusy(true)
    setNewFolderError(null)
    try {
      const folder = await actions.createFolder(name)
      if (newFolderPanel.forRoomId) {
        await handleAssignFolder(newFolderPanel.forRoomId, folder.id)
      }
      setNewFolderPanel(null)
      setNewFolderName('')
    } catch (err) {
      setNewFolderError(friendlyError(err))
    } finally {
      setNewFolderBusy(false)
    }
  }

  async function commitRenameFolder(folder: RoomFolder): Promise<void> {
    const name = renameValue.trim()
    if (!name || name === folder.name) {
      setRenamingFolderId(null)
      return
    }
    setRenameBusy(true)
    try {
      await actions.renameFolder(folder.id, name)
      setRenamingFolderId(null)
    } catch (err) {
      showToast(friendlyError(err))
    } finally {
      setRenameBusy(false)
    }
  }

  async function handleDeleteFolder(folder: RoomFolder): Promise<void> {
    try {
      await actions.deleteFolder(folder.id)
      showToast(`已删除「${folder.name}」，群聊已移至未分组`)
    } catch (err) {
      showToast(friendlyError(err))
    }
  }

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
  const [archiveMenu, setArchiveMenu] = useState<{ roomId: string; anchor: MenuAnchor } | null>(null)

  // 彻底删除（仅管理员）：GitHub 删仓库式，必须打对群名才能点确认。
  const [purgeTarget, setPurgeTarget] = useState<ArchivedRoom | null>(null)
  const [purgeNameInput, setPurgeNameInput] = useState('')
  const [purgeBusy, setPurgeBusy] = useState(false)
  const [purgeError, setPurgeError] = useState<string | null>(null)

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

  // 删除确认框：ESC 关闭（删除进行中不打断）
  useEffect(() => {
    if (!deleteTarget) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && !deleteBusy) setDeleteTarget(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [deleteTarget, deleteBusy])

  // 彻底删除确认框：同理，ESC 关闭（进行中不打断）
  useEffect(() => {
    if (!purgeTarget) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && !purgeBusy) setPurgeTarget(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [purgeTarget, purgeBusy])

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

  async function handleConfirmPurge(): Promise<void> {
    if (!purgeTarget || !state.token) return
    setPurgeBusy(true)
    setPurgeError(null)
    try {
      await api.purgeRoom(state.token, purgeTarget.id)
      setArchivedRooms((prev) => prev.filter((r) => r.id !== purgeTarget.id))
      setPurgeTarget(null)
      setPurgeNameInput('')
    } catch (err) {
      setPurgeError(friendlyError(err))
    } finally {
      setPurgeBusy(false)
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

  // ---- 按文件夹分组：纯展示层，不影响 visibleRooms 本身的顺序 ----
  const sortedFolders = [...state.folders].sort((a, b) => a.order - b.order)
  const folderIds = new Set(sortedFolders.map((f) => f.id))
  const roomsByFolder = new Map<string, Room[]>()
  const ungroupedRooms: Room[] = []
  for (const room of visibleRooms) {
    const fid = state.folderAssignments[room.id]
    if (fid && folderIds.has(fid)) {
      const list = roomsByFolder.get(fid)
      if (list) list.push(room)
      else roomsByFolder.set(fid, [room])
    } else {
      ungroupedRooms.push(room)
    }
  }

  /*
   * 手机端用横滑 chips 取代桌面那套可折叠文件夹小节（见 DESIGN 任务书：
   * 折叠小节在拇指宽度的屏幕上要展开/收起来回点，chips 是一次点选）。
   * 复用上面已经按文件夹分好的 roomsByFolder / ungroupedRooms，不重新分组一遍。
   */
  const mobileChips = [
    { key: '__all__', label: '全部', count: visibleRooms.length },
    ...sortedFolders.map((f) => ({ key: f.id, label: f.name, count: (roomsByFolder.get(f.id) ?? []).length })),
    { key: '__ungrouped__', label: '未分组', count: ungroupedRooms.length },
  ]
  const mobileFilteredRooms =
    mobileFilter === '__all__'
      ? visibleRooms
      : mobileFilter === '__ungrouped__'
        ? ungroupedRooms
        : (roomsByFolder.get(mobileFilter) ?? [])

  function folderAggregate(rooms: Room[]): { count: number; mention: boolean } {
    let count = 0
    let mention = false
    for (const room of rooms) {
      if (room.id === state.currentRoomId) continue
      const meta = state.roomMeta[room.id]
      if (!meta) continue
      count += meta.unreadCount ?? 0
      if (meta.unreadMention) mention = true
    }
    return { count, mention }
  }

  function openRoomMenu(roomId: string, anchor: MenuAnchor): void {
    setRoomMenu({ roomId, anchor, mode: 'main' })
  }

  function roomMenuItems(room: Room): MenuItem[] {
    return [
      { key: 'settings', label: '群设置', icon: <IconUsers size={15} />, onSelect: () => onManageMembers(room.id) },
      {
        key: 'move',
        label: '移动到…',
        icon: <IconFolder size={15} />,
        keepOpen: true,
        onSelect: () => setRoomMenu((m) => (m ? { ...m, mode: 'move' } : m)),
      },
      {
        key: 'delete',
        label: '删除群聊',
        icon: <IconTrash size={15} />,
        danger: true,
        onSelect: () => {
          setDeleteError(null)
          setDeleteTarget(room)
        },
      },
    ]
  }

  function moveMenuItems(room: Room): MenuItem[] {
    const items: MenuItem[] = [
      {
        key: 'back',
        label: '返回',
        icon: <BackIcon />,
        keepOpen: true,
        onSelect: () => setRoomMenu((m) => (m ? { ...m, mode: 'main' } : m)),
      },
    ]
    for (const folder of sortedFolders) {
      items.push({
        key: folder.id,
        label: folder.name,
        icon: <IconFolder size={15} />,
        onSelect: () => {
          setRoomMenu(null)
          void handleAssignFolder(room.id, folder.id)
        },
      })
    }
    items.push({
      key: '__ungrouped__',
      label: '未分组',
      icon: <IconFolder size={15} />,
      onSelect: () => {
        setRoomMenu(null)
        void handleAssignFolder(room.id, null)
      },
    })
    items.push({
      key: '__new__',
      label: '新建文件夹…',
      icon: <IconPlus size={15} />,
      keepOpen: true,
      onSelect: () => {
        const anchor = roomMenu?.anchor
        setRoomMenu(null)
        if (anchor) setNewFolderPanel({ anchor, forRoomId: room.id })
      },
    })
    return items
  }

  function folderMenuItems(folder: RoomFolder): MenuItem[] {
    return [
      {
        key: 'rename',
        label: '重命名',
        icon: <IconPencil size={15} />,
        onSelect: () => {
          setRenamingFolderId(folder.id)
          setRenameValue(folder.name)
        },
      },
      {
        key: 'delete',
        label: '删除文件夹',
        icon: <IconTrash size={15} />,
        danger: true,
        onSelect: () => void handleDeleteFolder(folder),
      },
    ]
  }

  function archivedMenuItems(room: ArchivedRoom): MenuItem[] {
    const items: MenuItem[] = [
      {
        key: 'restore',
        label: restoringId === room.id ? '恢复中…' : '恢复',
        icon: <IconRestore size={15} />,
        onSelect: () => void handleRestore(room),
      },
    ]
    if (state.isAdmin) {
      items.push({
        key: 'purge',
        label: '彻底删除',
        icon: <IconTrash size={15} />,
        danger: true,
        onSelect: () => {
          setPurgeError(null)
          setPurgeNameInput('')
          setPurgeTarget(room)
        },
      })
    }
    return items
  }

  function renderRoomRow(room: Room): React.ReactElement {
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
    const menuOpen = roomMenu?.roomId === room.id

    return (
      <div
        key={room.id}
        className={`sidebar-room-row${isActive ? ' sidebar-room-row-active' : ''}`}
        onContextMenu={(e) => {
          // 个人工作台不支持这些操作 —— 全局的 contextmenu 拦截已经吞掉了原生菜单，
          // 这里不用再做什么，安静地什么都不弹就是正确行为。
          if (room.isPersonal) return
          e.preventDefault()
          openRoomMenu(room.id, anchorFromClick(e))
        }}
      >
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
          <button
            className={`sidebar-room-menu-btn${menuOpen ? ' sidebar-room-menu-btn-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              if (menuOpen) {
                setRoomMenu(null)
                return
              }
              openRoomMenu(room.id, anchorFromRect(e.currentTarget.getBoundingClientRect()))
            }}
            title="更多操作"
            aria-label={`${room.name} 更多操作`}
          >
            <IconMore size={15} />
          </button>
        )}
      </div>
    )
  }

  const menuRoom = roomMenu ? visibleRooms.find((r) => r.id === roomMenu.roomId) : null
  const menuArchivedRoom = archiveMenu ? archivedRooms.find((r) => r.id === archiveMenu.roomId) : null

  return (
    <aside className="sidebar">
      {isMobile ? (
        <>
          {/*
            手机端首页：iOS 大标题「Crewmind」（滚动收缩为居中小标题）+
            头像（左，进设置）+「+」（右，新建群）+ 下方搜索框 + 文件夹
            横滑 chips，取代桌面那份「身份行 / 群聊小节 / 快捷搜索 / 新建
            横幅」四段式——桌面分支原样不动，见上面的 :else 分支。
          */}
          <div className={`mk-list-header${titleCollapsed ? ' mk-list-header-collapsed' : ''}`}>
            <div className="mk-list-title-row">
              <button type="button" className="mk-list-avatar-btn" onClick={onOpenAccount} aria-label="打开设置">
                <UserAvatar
                  name={state.user?.name ?? '?'}
                  avatar={state.user?.avatar}
                  className="sidebar-avatar"
                  initialClassName="sidebar-avatar-initial"
                />
              </button>
              <h1 className="mk-list-title">Crewmind</h1>
              <button
                type="button"
                className="mk-list-new-btn"
                onClick={() => setCreating((v) => !v)}
                aria-expanded={creating}
                aria-label="新建群聊"
              >
                <IconPlus size={16} />
              </button>
            </div>
            <button type="button" className="mk-list-search" onClick={onOpenSearch} aria-label="打开搜索">
              <IconSearch size={14} />
              搜索
            </button>
          </div>

          {creating && (
            <form className="mk-new-room-form sidebar-new-room-form" onSubmit={handleCreate}>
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

          <div className="mk-chip-row" role="tablist" aria-label="按文件夹筛选">
            {mobileChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                role="tab"
                aria-selected={mobileFilter === chip.key}
                className={`mk-chip${mobileFilter === chip.key ? ' mk-chip-active' : ''}`}
                onClick={() => setMobileFilter(chip.key)}
              >
                {chip.label}
                {chip.count > 0 && <span className="mk-chip-count">{chip.count}</span>}
              </button>
            ))}
          </div>

          <div
            className="mk-list-scroll"
            ref={mobileScrollRef}
            onScroll={handleMobileListScroll}
            onTouchStart={handlePullTouchStart}
            onTouchMove={handlePullTouchMove}
            onTouchEnd={() => void handlePullTouchEnd()}
          >
            <div
              className={`mk-pull-indicator${pullY > 0 ? ' mk-pull-indicator-visible' : ''}${refreshing ? ' mk-pull-spinning' : ''}`}
              style={{ '--pull-h': `${pullY}px`, '--pull-progress': String(Math.min(pullY / PULL_REFRESH_THRESHOLD, 1)) } as React.CSSProperties}
            >
              <span className="mk-pull-spinner" />
            </div>

            {state.roomsLoaded && mobileFilteredRooms.length === 0 && (
              <div className="sidebar-empty">
                {mobileFilter === '__all__' ? '还没有群聊，点右上角「+」创建一个' : '这个筛选下还没有群聊'}
              </div>
            )}

            {mobileFilteredRooms.map(renderRoomRow)}
          </div>
        </>
      ) : (
        <>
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
            <button
              type="button"
              className="sidebar-folder-add-btn"
              onClick={(e) => {
                e.stopPropagation()
                setNewFolderName('')
                setNewFolderError(null)
                setNewFolderPanel({ anchor: anchorFromRect(e.currentTarget.getBoundingClientRect()), forRoomId: null })
              }}
              title="新建文件夹"
              aria-label="新建文件夹"
            >
              <IconFolder size={13} />
              <IconPlus size={10} />
            </button>
          </div>

          {/* 快捷搜索：假输入框，不接受输入，点它只是打开现有的 <SearchPanel>——
              跟全局 ⌘K 是同一个目标，入口从侧栏底部工具带升到这里，不留双份
              （design/beautifului-ref/SidebarNav.tsx 的 quick search 取样）。 */}
          <button type="button" className="sidebar-quick-search" onClick={onOpenSearch} aria-label="打开搜索（⌘K）">
            <IconSearch size={13} className="sidebar-quick-search-icon" />
            <span className="sidebar-quick-search-placeholder">搜索</span>
            <kbd className="sidebar-quick-search-kbd">⌘K</kbd>
          </button>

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

            {sortedFolders.map((folder) => {
              const folderRooms = roomsByFolder.get(folder.id) ?? []
              const collapsed = collapsedFolders.has(folder.id)
              const { count: unreadCount, mention } = folderAggregate(folderRooms)
              const showAggBadge = collapsed && unreadCount > 0
              const renaming = renamingFolderId === folder.id
              return (
                <div className="sidebar-folder" key={folder.id}>
                  <div
                    className="sidebar-folder-header"
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setFolderMenu({ folderId: folder.id, anchor: anchorFromClick(e) })
                    }}
                  >
                    <button
                      type="button"
                      className="sidebar-folder-toggle"
                      onClick={() => toggleFolderCollapsed(folder.id)}
                      aria-expanded={!collapsed}
                    >
                      <span className={`sidebar-folder-caret${collapsed ? '' : ' sidebar-folder-caret-open'}`}>
                        <IconChevronRight size={12} />
                      </span>
                      <IconFolder size={13} />
                      {renaming ? (
                        <input
                          className="sidebar-folder-rename-input"
                          value={renameValue}
                          autoFocus
                          disabled={renameBusy}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => void commitRenameFolder(folder)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              void commitRenameFolder(folder)
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              setRenamingFolderId(null)
                            }
                          }}
                          maxLength={24}
                        />
                      ) : (
                        <span className="sidebar-folder-name" title={folder.name}>
                          {folder.name}
                        </span>
                      )}
                      <span className="sidebar-folder-count">{folderRooms.length}</span>
                    </button>
                    {showAggBadge && (
                      <span className={`sidebar-room-badge sidebar-folder-badge${mention ? ' sidebar-room-badge-mention' : ''}`}>
                        {mention ? '@' : unreadCount >= 99 ? '99+' : unreadCount}
                      </span>
                    )}
                    <button
                      type="button"
                      className="sidebar-room-menu-btn sidebar-folder-menu-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        setFolderMenu({ folderId: folder.id, anchor: anchorFromRect(e.currentTarget.getBoundingClientRect()) })
                      }}
                      title="文件夹操作"
                      aria-label={`${folder.name} 文件夹操作`}
                    >
                      <IconMore size={14} />
                    </button>
                  </div>
                  {!collapsed && <div className="sidebar-folder-rooms">{folderRooms.map(renderRoomRow)}</div>}
                </div>
              )
            })}

            {ungroupedRooms.map(renderRoomRow)}
          </div>
        </>
      )}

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
              <div
                className="ra-row"
                key={room.id}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setArchiveMenu({ roomId: room.id, anchor: anchorFromClick(e) })
                }}
              >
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
                {state.isAdmin && (
                  <button
                    className="ra-restore ra-purge-btn"
                    onClick={() => {
                      setPurgeError(null)
                      setPurgeNameInput('')
                      setPurgeTarget(room)
                    }}
                    title={`彻底删除「${room.name}」`}
                  >
                    <IconTrash size={13} />
                    彻底删除
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ---- 群行菜单：主菜单 / 「移动到…」二级面板 ---- */}
      {roomMenu && menuRoom && (
        <PortalMenu
          key={roomMenu.mode}
          anchor={roomMenu.anchor}
          items={roomMenu.mode === 'main' ? roomMenuItems(menuRoom) : moveMenuItems(menuRoom)}
          onClose={() => setRoomMenu(null)}
          width={roomMenu.mode === 'main' ? 148 : 184}
          ariaLabel={roomMenu.mode === 'main' ? '群聊操作' : '移动到文件夹'}
        />
      )}

      {/* ---- 文件夹行菜单 ---- */}
      {folderMenu &&
        (() => {
          const folder = state.folders.find((f) => f.id === folderMenu.folderId)
          if (!folder) return null
          return (
            <PortalMenu
              anchor={folderMenu.anchor}
              items={folderMenuItems(folder)}
              onClose={() => setFolderMenu(null)}
              width={148}
              ariaLabel="文件夹操作"
            />
          )
        })()}

      {/* ---- 已归档行菜单：恢复 / 彻底删除 ---- */}
      {archiveMenu && menuArchivedRoom && (
        <PortalMenu
          anchor={archiveMenu.anchor}
          items={archivedMenuItems(menuArchivedRoom)}
          onClose={() => setArchiveMenu(null)}
          width={148}
          ariaLabel="已归档群聊操作"
        />
      )}

      {/* ---- 新建文件夹浮层：头部「+」与「移动到… → 新建文件夹…」共用 ---- */}
      {newFolderPanel && (
        <PortalPanel
          anchor={newFolderPanel.anchor}
          onClose={() => {
            if (newFolderBusy) return
            setNewFolderPanel(null)
            setNewFolderName('')
            setNewFolderError(null)
          }}
          width={220}
          role="dialog"
          ariaLabel="新建文件夹"
          className="tl-row-menu sidebar-folder-new-panel"
        >
          <form className="sidebar-folder-new-form" onSubmit={handleCreateFolder}>
            <input
              className="sidebar-folder-new-input"
              placeholder="文件夹名称"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              autoFocus
              maxLength={24}
              disabled={newFolderBusy}
            />
            <button
              className="sidebar-folder-new-submit"
              type="submit"
              disabled={!newFolderName.trim() || newFolderBusy}
            >
              {newFolderBusy ? '创建中…' : '创建'}
            </button>
            {newFolderError && <div className="sidebar-folder-new-error">{newFolderError}</div>}
          </form>
        </PortalPanel>
      )}

      {toast && <PortalToast text={toast} />}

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

      {/* ---- 彻底删除确认：GitHub 删仓库式，必须打对群名才能点确认 ---- */}
      {purgeTarget && (
        <div
          className="ra-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !purgeBusy) setPurgeTarget(null)
          }}
        >
          <div className="ra-modal" role="dialog" aria-modal="true" aria-label="彻底删除确认">
            <h3 className="ra-modal-title">彻底删除「{purgeTarget.name}」？</h3>
            <p className="ra-modal-body">
              <strong className="ra-modal-strong">这个操作不可恢复。</strong>
              聊天记录、工作区文件和版本历史会被永久删除，「已归档」里也不会再留着它。
              使用记录会保留（那是账单历史，不属于这个群本身）。
            </p>
            <p className="ra-modal-body">
              请输入群名 <strong className="ra-modal-strong">{purgeTarget.name}</strong> 以确认：
            </p>
            <input
              className="sidebar-new-room-input ra-purge-input"
              value={purgeNameInput}
              onChange={(e) => setPurgeNameInput(e.target.value)}
              placeholder="输入完整群名"
              disabled={purgeBusy}
              autoFocus
            />
            {purgeError && <div className="ra-error">{purgeError}</div>}
            <div className="ra-modal-actions">
              <button
                className="ra-btn ra-btn-outline"
                onClick={() => {
                  setPurgeTarget(null)
                  setPurgeError(null)
                }}
                disabled={purgeBusy}
              >
                取消
              </button>
              <button
                className="ra-btn ra-btn-solid"
                onClick={handleConfirmPurge}
                disabled={purgeBusy || purgeNameInput !== purgeTarget.name}
              >
                {purgeBusy ? '删除中…' : '彻底删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
