import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Room, RoomFolder } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { ApiError } from '../api'
import type { ArchivedRoom } from '../api'
import * as agentApi from '../agentApi'
import { IconBell, IconBellOff, IconChevronRight, IconFolder, IconMore, IconPin, IconPlus, IconSearch, IconTrash, IconUsers } from './Icons'
import { IconArchiveBox, IconPencil, IconRestore } from './CollabIcons'
import { PortalMenu, PortalPanel, PortalToast, anchorFromClick, anchorFromRect, type MenuAnchor, type MenuItem } from './PortalMenu'
import { artProps } from '../avatars'
import UserAvatar from './UserAvatar'
import { useResolvedTheme } from '../theme'
import { useIsMobile } from '../utils/useIsMobile'
import { formatClock } from '../utils/format'
import { formatListTime, roomDigestLabel } from '../utils/preview'
import { dmDisplay } from '../utils/dm'
import { loadDraft, DRAFT_CHANGED_EVENT } from '../utils/drafts'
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
  /**
   * 手机端专属：列表页每行的「群设置」齿轮 / 「更多操作」里的「群设置」项
   * 走这条而不是 onManageMembers——手机上没有"悬浮在列表页上方的
   * MemberPanel"这种形态（那是桌面的入口，MemberPanel.tsx 顶部注释原话），
   * 点了应该进那个群、停在群详情页，跟页眉标题点进详情是同一个落点，
   * 而不是弹一个跟当前群上下文脱节的浮层。宽屏不传，renderRoomRow 内部
   * 按 isMobile 分叉调用哪一个。
   */
  onOpenRoomSettings?: (roomId: string) => void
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

export default function RoomList({
  hiddenRoomIds,
  onManageMembers,
  onOpenRoomSettings,
  onOpenAccount,
  onOpenSearch,
}: RoomListProps): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  /*
   * A5 草稿前缀：草稿住在 localStorage（utils/drafts.ts），不进全局 store——
   * 会话行要显示它，但纯读 localStorage 不会触发 React 重渲染，所以订阅
   * Composer 那边写草稿时顺手广播的 DRAFT_CHANGED_EVENT，用一个自增的
   * tick 强制这一屏跟着重新读一次。不关心具体是哪个房间变了（草稿写入
   * 本来就不频繁，一次全量重渲染不值得为它多写一层按 roomId 精确失效）。
   */
  const [, setDraftTick] = useState(0)
  useEffect(() => {
    function onDraftChanged(): void {
      setDraftTick((n) => n + 1)
    }
    window.addEventListener(DRAFT_CHANGED_EVENT, onDraftChanged)
    return () => window.removeEventListener(DRAFT_CHANGED_EVENT, onDraftChanged)
  }, [])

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

  /*
   * ---- 拖群进文件夹：桌面 HTML5 DnD / 手机长按跟手拖拽 ----
   *
   * 桌面：draggable 行 + window 级 dragover/drop 命中测试——落点判定不逐个
   * 目标堆 onDragEnter/onDragLeave（那套冒泡闪烁是经典坑），改成每次
   * dragover 用 document.elementFromPoint 直接读离指针最近的
   * `[data-drop-target]`，文件夹容器和「未分组」区各标一个。desktopDragRoomId
   * 只在 dragstart/dragend 变化，effect 依赖它而不是每次 dragover 都变的
   * desktopOverTarget，省得监听器一路重绑。
   *
   * 手机没有 dragover 这套原生事件，长按（500ms，跟 Timeline.tsx 消息长按
   * 唤出右键菜单同一套手感）武装后手指一动就转成跟手拖拽——挂一个
   * createPortal 到 body、position:fixed 跟着指尖走的浮动克隆
   * （sidebar-drag-ghost），源行本身留在原地半透明。没挪窝就松手＝跟点
   * 「更多操作」按钮同一条路径，弹底部动作板（PortalMenu 在 ≤640px 自动
   * 换成 ActionSheet，见 PortalMenu.tsx）。
   */
  const [desktopDragRoomId, setDesktopDragRoomId] = useState<string | null>(null)
  const [desktopOverTarget, setDesktopOverTarget] = useState<string | null>(null)
  const roomListScrollRef = useRef<HTMLDivElement>(null)

  const [mobileGrabId, setMobileGrabId] = useState<string | null>(null)
  const [mobileDrag, setMobileDrag] = useState<{ roomId: string; x: number; y: number; overChip: string | null } | null>(
    null,
  )
  /** 单例（不分行）：一次只可能有一根手指在长按一行。armed=计时已到点（已"抓起"）；moved=抓起后挪动过。 */
  const mobilePress = useRef<{ roomId: string; x: number; y: number; armed: boolean; moved: boolean } | null>(null)
  const mobilePressTimer = useRef<number | null>(null)
  /** 长按/拖拽走完这一轮，下一次冒泡上来的 click 要吞掉——不然松手会顺带把这个群点开。 */
  const suppressNextTapRef = useRef(false)

  function clearMobilePressTimer(): void {
    if (mobilePressTimer.current !== null) {
      window.clearTimeout(mobilePressTimer.current)
      mobilePressTimer.current = null
    }
  }

  useEffect(() => clearMobilePressTimer, [])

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

  // ---- 会话层置顶 / 免打扰（Wave A3/A4，2026-08-21）----

  async function handleSetRoomPinned(roomId: string, pinned: boolean): Promise<void> {
    try {
      await actions.setRoomPinned(roomId, pinned)
    } catch (err) {
      showToast(friendlyError(err))
    }
  }

  async function handleSetRoomMuted(roomId: string, muted: boolean): Promise<void> {
    try {
      await actions.setRoomMuted(roomId, muted)
    } catch (err) {
      showToast(friendlyError(err))
    }
  }

  // ---- 桌面拖拽：命中测试 + 边缘自动滚动 ----

  /** 读离 (x,y) 最近的 `[data-drop-target]`——文件夹容器标自己的 id，「未分组」区标 '__ungrouped__'。 */
  function dropKeyAt(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y)
    const target = el instanceof Element ? el.closest<HTMLElement>('[data-drop-target]') : null
    return target?.dataset.dropTarget ?? null
  }

  function autoScrollRoomList(clientY: number): void {
    const container = roomListScrollRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (clientY < rect.top || clientY > rect.bottom) return
    const EDGE = 56
    const MAX_SPEED = 16
    const distTop = clientY - rect.top
    const distBottom = rect.bottom - clientY
    if (distTop < EDGE) container.scrollTop -= Math.ceil(MAX_SPEED * (1 - distTop / EDGE))
    else if (distBottom < EDGE) container.scrollTop += Math.ceil(MAX_SPEED * (1 - distBottom / EDGE))
  }

  // window 级监听只在真的有一行在拖时才装配。ESC 取消拖拽是浏览器原生行为
  // （HTML5 DnD 规范：Esc 取消照样会触发 dragend、dataTransfer.dropEffect
  // 变成 'none'）——这条路径上 onDragEnd 够用，行还在原来的父级里，没被
  // 挪动过。但成功落地的那条路径不能只指望 onDragEnd：分配成功后这一行
  // 会从"未分组"那个父级搬到目标文件夹的父级下——两个不同的父节点，
  // React 没法"移动" DOM 节点，只能在旧父级卸载、新父级下重新挂载一个
  // 新节点。原生 dragend 钉在最初那个源节点上，可它已经被卸载、不在
  // 树里了，事件冒泡不到任何地方，onDragEnd 永远等不到——行会卡在半透明
  // 状态出不来。所以 drop 处理完就地把状态清掉，不等 dragend 兜底。
  useEffect(() => {
    if (!desktopDragRoomId) return
    const roomId = desktopDragRoomId
    function onDragOver(e: DragEvent): void {
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      setDesktopOverTarget(dropKeyAt(e.clientX, e.clientY))
      autoScrollRoomList(e.clientY)
    }
    function onDrop(e: DragEvent): void {
      e.preventDefault()
      const key = dropKeyAt(e.clientX, e.clientY)
      if (key) void handleAssignFolder(roomId, key === '__ungrouped__' ? null : key)
      setDesktopDragRoomId(null)
      setDesktopOverTarget(null)
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktopDragRoomId])

  function handleRoomDragStart(e: React.DragEvent, room: Room): void {
    // 个人工作台不支持分组；从「群设置」「更多操作」按钮上按下去开始拖，
    // 那大概率是想点按钮而不是拖行,一律不启动拖拽。
    if (room.isPersonal || (e.target as HTMLElement).closest('.sidebar-room-members-btn, .sidebar-room-menu-btn')) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', room.id)
    setDesktopDragRoomId(room.id)
    setDesktopOverTarget(null)
  }

  function handleRoomDragEnd(): void {
    setDesktopDragRoomId(null)
    setDesktopOverTarget(null)
  }

  // ---- 手机长按拖拽 ----

  /** 读离 (x,y) 最近的文件夹 chip；'__all__'（「全部」筛选）不是合法落点。 */
  function chipKeyAt(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y)
    const chip = el instanceof Element ? el.closest<HTMLElement>('[data-folder-key]') : null
    const key = chip?.dataset.folderKey ?? null
    return key && key !== '__all__' ? key : null
  }

  function handleRoomPointerDown(e: React.PointerEvent<HTMLDivElement>, room: Room): void {
    if (!isMobile || e.pointerType !== 'touch' || room.isPersonal) return
    if ((e.target as HTMLElement).closest('.sidebar-room-members-btn, .sidebar-room-menu-btn')) return
    clearMobilePressTimer()
    // 拿捕获：手指抬起前，这根手指往后所有 pointer 事件都钉在这一行上，
    // 不会因为拖到别的行/chip 上方就被那边的 DOM 元素半路劫走。
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 极少数不支持 Pointer Capture 的环境：退化成"只在原行内跟手"，不阻断功能
    }
    mobilePress.current = { roomId: room.id, x: e.clientX, y: e.clientY, armed: false, moved: false }
    mobilePressTimer.current = window.setTimeout(() => {
      const press = mobilePress.current
      if (!press || press.roomId !== room.id) return
      press.armed = true
      suppressNextTapRef.current = true
      setMobileGrabId(room.id)
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12)
      // 安全网：正常情况下这根手指抬起后浏览器会补一次 click，被点开的那个
      // <button> 的 onClick 会自己把 suppressNextTapRef 吃掉、复位。但触屏上
      // "长按超过 500ms 但完全没挪窝"这类边界序列，不同引擎补 click 的时机
      // 不完全保证——真漏了这一下，这枚标记会一直卡 true，连累下一次跟这次
      // 毫不相干的正常点击也被吞掉。600ms 后兜底复位，早就晚于任何正常场景下
      // 该来的那次 click。
      window.setTimeout(() => {
        suppressNextTapRef.current = false
      }, 600)
    }, 500)
  }

  function handleRoomPointerMove(e: React.PointerEvent<HTMLDivElement>, room: Room): void {
    if (!isMobile || e.pointerType !== 'touch') return
    const press = mobilePress.current
    if (!press || press.roomId !== room.id) return
    const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y)
    if (!press.armed) {
      // 长按计时还没到点的位移，更可能是在滑列表，不是真长按——直接取消，
      // 跟 Timeline.tsx 消息长按同一条纪律（10px 阈值）。
      if (dist > 10) {
        clearMobilePressTimer()
        mobilePress.current = null
      }
      return
    }
    // 已经"抓起"：这之后的位移一律转入跟手拖拽，不再判定为划走。
    // preventDefault 拦住原生触屏滚动——武装那一刻列表基本还没进入滚动
    // 手势（前面 500ms 位移一直 <10px），这时拦得住；配合 CSS 的
    // touch-action: none 双保险（见 sidebar.css 手机断点）。
    e.preventDefault()
    if (!press.moved && dist < 4) return
    press.moved = true
    setMobileDrag({ roomId: room.id, x: e.clientX, y: e.clientY, overChip: chipKeyAt(e.clientX, e.clientY) })
  }

  function handleRoomPointerEnd(e: React.PointerEvent<HTMLDivElement>, room: Room): void {
    if (!isMobile || e.pointerType !== 'touch') return
    clearMobilePressTimer()
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // 已经被浏览器自动释放（常见于 pointerup）时会抛，忽略即可
    }
    const press = mobilePress.current
    mobilePress.current = null
    setMobileGrabId(null)
    if (!press || press.roomId !== room.id) return
    if (press.moved) {
      setMobileDrag(null)
      const overChip = chipKeyAt(e.clientX, e.clientY)
      if (overChip) void handleAssignFolder(room.id, overChip === '__ungrouped__' ? null : overChip)
      return
    }
    if (press.armed) {
      // 抓起了但没挪窝：跟点「更多操作」按钮走同一条路径，弹底部动作板。
      setMobileDrag(null)
      openRoomMenu(room.id, { x: e.clientX, y: e.clientY })
    }
  }

  function handleRoomPointerCancel(): void {
    // 系统手势打断（来电/切后台这类）：安静地清干净状态，不弹菜单也不落地分组。
    clearMobilePressTimer()
    mobilePress.current = null
    setMobileGrabId(null)
    setMobileDrag(null)
  }

  function findRoomById(id: string): Room | undefined {
    return visibleRooms.find((r) => r.id === id)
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
  // 路线 1 · 模式切换：工作台会话（kind:'workbench'）单独在 WorkbenchList
  // 里列，这份群聊列表永远不显示它们——两份列表互斥，见 MainLayout.tsx。
  const allVisible = [...state.rooms, ...restoredRooms.filter((r) => !knownIds.has(r.id))].filter(
    (room) => room.kind !== 'workbench' && !hiddenRoomIds.has(room.id) && !locallyDeletedIds.has(room.id),
  )
  /*
   * W2 · dm 房单独一个「私聊」分组，排在文件夹体系之外——它们不能被拖进
   * 文件夹（folderAssignments 那套是"群聊怎么归类"的偏好，dm 是另一种
   * 房间语义，不该跟群聊混着拖拽），所以在这里就从 visibleRooms 里摘出去，
   * 下面整段文件夹/mobile chips 逻辑完全不用改，天然不会碰到 dm 房。
   */
  const dmRooms = allVisible.filter((room) => room.kind === 'dm')
  const visibleRooms = allVisible.filter((room) => room.kind !== 'dm')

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

  /** 「群设置」的落点——手机上进群详情页，宽屏直接弹 MemberPanel（见 onOpenRoomSettings 的注释）。 */
  function openGroupSettings(roomId: string): void {
    if (isMobile && onOpenRoomSettings) {
      onOpenRoomSettings(roomId)
    } else {
      onManageMembers(roomId)
    }
  }

  function roomMenuItems(room: Room): MenuItem[] {
    const isDmRoom = room.kind === 'dm'
    const pref = state.roomPrefs[room.id]
    const pinned = pref?.pinned ?? false
    const muted = pref?.muted ?? false
    const items: MenuItem[] = [
      {
        key: 'settings',
        label: isDmRoom ? '私聊详情' : '群设置',
        icon: <IconUsers size={15} />,
        onSelect: () => openGroupSettings(room.id),
      },
      // 会话层置顶/免打扰（Wave A3/A4，2026-08-21）—— 群聊/私聊行都支持，
      // dm 房照样走这一份菜单（见下面 pin/mute 两项，没有 isDmRoom 分支）。
      {
        key: 'pin',
        label: pinned ? '取消置顶' : '置顶',
        icon: <IconPin size={15} />,
        onSelect: () => void handleSetRoomPinned(room.id, !pinned),
      },
      {
        key: 'mute',
        label: muted ? '取消免打扰' : '免打扰',
        icon: muted ? <IconBellOff size={15} /> : <IconBell size={15} />,
        onSelect: () => void handleSetRoomMuted(room.id, !muted),
      },
    ]
    // dm 房不进文件夹体系（见 visibleRooms/dmRooms 拆分旁的注释）——
    // 「移动到…」对它没有落点，不给这个选项，免得选了却什么都不发生。
    if (!isDmRoom) {
      items.push({
        key: 'move',
        label: '移动到…',
        icon: <IconFolder size={15} />,
        keepOpen: true,
        onSelect: () => setRoomMenu((m) => (m ? { ...m, mode: 'move' } : m)),
      })
    }
    items.push({
      key: 'delete',
      label: isDmRoom ? '退出私聊' : '删除群聊',
      icon: <IconTrash size={15} />,
      danger: true,
      onSelect: () => {
        setDeleteError(null)
        setDeleteTarget(room)
      },
    })
    return items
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
    // 会话层置顶/免打扰（Wave A3/A4）。缺键 = 未置顶/未免打扰的默认态。
    const pref = state.roomPrefs[room.id]
    const pinned = pref?.pinned ?? false
    const muted = pref?.muted ?? false
    /*
     * 微信式两行：群名 + 时间（右上）/ 一行摘要 + 未读徽章（下）。
     * 摘要来自 rooms REST 的 meta 与 room_preview 帧（store 里的 roomMeta）；
     * 撤回 / 文件 / 转发的摘要文案由服务端备好，这里只拼发送者前缀。
     */
    const digest = meta?.lastMessage ? roomDigestLabel(meta.lastMessage, state.user?.id ?? null) : null
    /*
     * A5 草稿前缀：无未读时才显示——有未读说明这个会话正等着你看新消息，
     * 摘要该让位给"发生了什么"，不是"我写到一半的话"（微信同款优先级）。
     *
     * 刻意不额外用 isActive 再挡一层："正在看这个房间就不用显示"这条直觉
     * 在桌面端成立（composer 摊在眼前），但在手机端不成立——page-stack
     * 退回列表页之后 `state.currentRoomId` 并不会被清空（RoomView 只是从
     * DOM 里卸载，store 没跟着重置），isActive 会一直是 true，草稿前缀就
     * 永远出不来（实测复现过：手机上退回列表看不到刚打的草稿提示）。
     * 只认未读这一个条件，两端行为一致，也更贴合规格原文「无未读时显示」。
     */
    const draftText = !showBadge ? loadDraft(room.id)?.text : null
    const timeLabel = meta?.lastMessage ? formatListTime(meta.lastMessage.createdAt) : null
    const menuOpen = roomMenu?.roomId === room.id
    const isDesktopDragging = desktopDragRoomId === room.id
    const isMobileDragging = mobileDrag?.roomId === room.id
    const isMobileArmed = mobileGrabId === room.id && !isMobileDragging
    // W2：dm 房这一行显示"对方"的名字/头像，不是 room.name 那份两人拼接
    // 兜底名（protocol.ts Room.kind 'dm' 注释）。
    const isDmRoom = room.kind === 'dm'
    const dm = isDmRoom ? dmDisplay(room, state.user?.id ?? null, state.users) : null
    const displayName = dm?.name ?? room.name

    return (
      <div
        key={room.id}
        className={`sidebar-room-row${isActive ? ' sidebar-room-row-active' : ''}${
          isDesktopDragging || isMobileDragging ? ' sidebar-room-row-dragging' : ''
        }${isMobileArmed ? ' sidebar-room-row-armed' : ''}${pinned ? ' sidebar-room-row-pinned' : ''}`}
        draggable={!isMobile && !room.isPersonal}
        onDragStart={(e) => handleRoomDragStart(e, room)}
        onDragEnd={handleRoomDragEnd}
        onPointerDown={(e) => handleRoomPointerDown(e, room)}
        onPointerMove={(e) => handleRoomPointerMove(e, room)}
        onPointerUp={(e) => handleRoomPointerEnd(e, room)}
        onPointerCancel={handleRoomPointerCancel}
        onContextMenu={(e) => {
          // 个人工作台不支持这些操作 —— 全局的 contextmenu 拦截已经吞掉了原生菜单，
          // 这里不用再做什么，安静地什么都不弹就是正确行为。
          if (room.isPersonal) return
          e.preventDefault()
          openRoomMenu(room.id, anchorFromClick(e))
        }}
      >
        {isDmRoom && (
          <UserAvatar
            name={displayName}
            avatar={dm?.avatar}
            className="sidebar-room-avatar"
            initialClassName="sidebar-room-avatar-initial"
          />
        )}
        <button
          className={`sidebar-room-item${isActive ? ' sidebar-room-item-active' : ''}`}
          onClick={() => {
            // 长按拖拽/弹动作板走完这一轮，松手冒泡上来的这次 click 要吞掉——
            // 不然刚拖完/刚弹完动作板，还会顺带把这个群点开。
            if (suppressNextTapRef.current) {
              suppressNextTapRef.current = false
              return
            }
            actions.selectRoom(room.id)
          }}
        >
          <span className="sidebar-room-line1">
            {pinned && <IconPin size={11} className="sidebar-room-pin-icon" />}
            <span className="sidebar-room-name">{displayName}</span>
            {timeLabel && <span className="sidebar-room-time">{timeLabel}</span>}
          </span>
          {(digest || draftText || showBadge) && (
            <span className="sidebar-room-line2">
              <span className="sidebar-room-digest" title={draftText ?? digest ?? undefined}>
                {draftText ? (
                  <>
                    {/* 暗红前缀，微信语义："这是你写到一半的话，不是对方发来的" */}
                    <span style={{ color: 'var(--state-error)' }}>[草稿] </span>
                    {draftText}
                  </>
                ) : (
                  (digest ?? '')
                )}
              </span>
              {showBadge && muted && (
                // 免打扰行：数字降级为一枚灰点，数字语义搬进 tooltip（协议：
                // muted「未读徽章降级为灰点（数字仍算）」，Wave A3/A4）。
                <span
                  className="sidebar-room-badge sidebar-room-badge-muted"
                  title={mentioned ? '有人 @ 你（已免打扰）' : `${unread} 条未读消息（已免打扰）`}
                  aria-label={mentioned ? '有人 @ 你，此会话已免打扰' : `${unread} 条未读消息，此会话已免打扰`}
                />
              )}
              {showBadge && !muted && (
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
              openGroupSettings(room.id)
            }}
            title={isDmRoom ? '私聊详情' : '群设置'}
            aria-label={`${displayName} 的${isDmRoom ? '私聊详情' : '群设置'}`}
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
            aria-label={`${displayName} 更多操作`}
          >
            <IconMore size={15} />
          </button>
        )}
      </div>
    )
  }

  /**
   * 置顶排序（Wave A3/A4）：给定一份已经确定好归属的房间列表（某个文件夹、
   * 未分组、私聊分组、或手机筛选后的结果），把其中置顶的房间挪到最前——按
   * 最后活动时间倒序；未置顶的维持原有相对顺序。两组都非空时插一条细分隔线。
   *
   * 刻意不做"把置顶的房间整个搬去一个全局顶部小节"：那样会让置顶的群在
   * 手机端按文件夹筛选时凭空消失（不属于当前筛选的文件夹了），也会让桌面
   * 端文件夹计数跟着漂移。只在"房间已经在的那份列表"内部排前，文件夹/未
   * 分组/手机 chip 的归属和计数完全不受影响，桌面和手机自然复用同一份逻辑。
   */
  function renderPinnedFirst(rooms: Room[]): React.ReactElement {
    const pinned: Room[] = []
    const rest: Room[] = []
    for (const room of rooms) {
      if (state.roomPrefs[room.id]?.pinned) pinned.push(room)
      else rest.push(room)
    }
    pinned.sort(
      (a, b) => (state.roomMeta[b.id]?.lastMessage?.createdAt ?? 0) - (state.roomMeta[a.id]?.lastMessage?.createdAt ?? 0),
    )
    return (
      <>
        {pinned.map(renderRoomRow)}
        {pinned.length > 0 && rest.length > 0 && <div className="sidebar-pin-divider" role="separator" />}
        {rest.map(renderRoomRow)}
      </>
    )
  }

  const menuRoom = roomMenu
    ? (visibleRooms.find((r) => r.id === roomMenu.roomId) ?? dmRooms.find((r) => r.id === roomMenu.roomId))
    : null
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
                // data-folder-key 给拖拽命中测试用（chipKeyAt）——跟这里的筛选态是两码事，
                // 拖到「全部」chip 上不当合法落点（那不是个文件夹）。
                data-folder-key={chip.key}
                className={`mk-chip${mobileFilter === chip.key ? ' mk-chip-active' : ''}${
                  mobileDrag?.overChip === chip.key ? ' mk-chip-drop-active' : ''
                }`}
                onClick={() => setMobileFilter(chip.key)}
              >
                {chip.label}
                {chip.count > 0 && <span className="mk-chip-count">{chip.count}</span>}
              </button>
            ))}
          </div>

          <div
            // 拖拽中锁住滚动——不然手指跟手拖着行走的同时列表还在跟着位移
            // 一起晃，见 DESIGN 任务书「拖动中禁止列表滚动抖动」。
            className={`mk-list-scroll${mobileDrag ? ' mk-list-scroll-locked' : ''}`}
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

            {/* W2「私聊」分组——不参与文件夹 chips 筛选（dm 房不进文件夹体系），
                常驻列表最上方，跟手机端「群详情/成员管理」四段式一致的分区手法。 */}
            {dmRooms.length > 0 && (
              <div className="sidebar-dm-section">
                <div className="mk-group-label sidebar-dm-mobile-label">私聊</div>
                <div className="sidebar-dm-list">{renderPinnedFirst(dmRooms)}</div>
              </div>
            )}

            {state.roomsLoaded && mobileFilteredRooms.length === 0 && (
              <div className="sidebar-empty">
                {mobileFilter === '__all__' ? '还没有群聊，点右上角「+」创建一个' : '这个筛选下还没有群聊'}
              </div>
            )}

            {renderPinnedFirst(mobileFilteredRooms)}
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

          {/* W2「私聊」分组——排在「群聊」上方，跟群聊列表分开：dm 房不进
              文件夹体系，也不参与拖拽（见 dmRooms/visibleRooms 拆分旁的注释）。
              只在真的有私聊时才占地方。 */}
          {dmRooms.length > 0 && (
            <div className="sidebar-dm-section">
              <div className="sidebar-rooms-header">
                <span>私聊</span>
              </div>
              <div className="sidebar-dm-list">{renderPinnedFirst(dmRooms)}</div>
            </div>
          )}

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

          <div className="sidebar-room-list" ref={roomListScrollRef}>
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
                // data-drop-target：拖群到这个容器任意位置（标题行或展开的行列表）
                // 都算落进这个文件夹——命中测试见 dropKeyAt，不逐个子区域接 onDrop。
                <div className="sidebar-folder" key={folder.id} data-drop-target={folder.id}>
                  <div
                    className={`sidebar-folder-header${desktopOverTarget === folder.id ? ' sidebar-folder-header-drop-active' : ''}`}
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
                  {!collapsed && <div className="sidebar-folder-rooms">{renderPinnedFirst(folderRooms)}</div>}
                </div>
              )
            })}

            {/* 「未分组」区：拖一个已在文件夹里的群到这儿＝移出文件夹。文件夹全满时
                （ungroupedRooms 为空）留个提示条，不然拖拽中根本看不出这里能放。 */}
            <div
              className={`sidebar-ungrouped-zone${desktopOverTarget === '__ungrouped__' ? ' sidebar-ungrouped-zone-drop-active' : ''}`}
              data-drop-target="__ungrouped__"
            >
              {desktopDragRoomId && ungroupedRooms.length === 0 && (
                <div className="sidebar-ungrouped-hint">拖到这里移出文件夹</div>
              )}
              {renderPinnedFirst(ungroupedRooms)}
            </div>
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

      {/* ---- 手机拖拽跟手浮层：钉在指尖上方，pointer-events:none 不挡命中测试 ---- */}
      {mobileDrag &&
        (() => {
          const draggedRoom = findRoomById(mobileDrag.roomId)
          if (!draggedRoom) return null
          return createPortal(
            <div className="sidebar-drag-ghost" style={{ left: mobileDrag.x, top: mobileDrag.y }}>
              <IconFolder size={13} />
              <span className="sidebar-drag-ghost-name">{draggedRoom.name}</span>
            </div>,
            document.body,
          )
        })()}

      {deleteTarget && (
        <div
          className="ra-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null)
          }}
        >
          <div className="ra-modal" role="dialog" aria-modal="true" aria-label={deleteTarget.kind === 'dm' ? '退出私聊确认' : '删除群聊确认'}>
            {(() => {
              const isDmTarget = deleteTarget.kind === 'dm'
              const targetName = isDmTarget ? dmDisplay(deleteTarget, state.user?.id ?? null, state.users).name : deleteTarget.name
              return (
                <>
                  <h3 className="ra-modal-title">{isDmTarget ? `退出与「${targetName}」的私聊？` : `删除「${targetName}」？`}</h3>
                  <p className="ra-modal-body">
                    {isDmTarget ? '这段私聊会从列表里消失。' : '这个群会从列表里消失，正在跑的任务会被终止、定时任务会停掉。'}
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
                      {deleteBusy ? '处理中…' : isDmTarget ? '退出并归档' : '删除并归档'}
                    </button>
                  </div>
                </>
              )
            })()}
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
