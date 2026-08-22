import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Room } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as api from '../api'
import { buildTimeline } from '../utils/timeline'
import Timeline from './Timeline'
import Composer from './Composer'
import FilesPanel from './FilesPanel'
import { FILE_PREVIEW_EVENT, type FilePreviewRequest } from './FileMessage'
import ColleagueRail, { OPEN_ROOM_COLLEAGUES_EVENT } from './ColleagueRail'
import TaskProcessPanel, { OPEN_TASK_PROCESS_EVENT } from './TaskProcessPanel'
import ForwardPicker from './ForwardPicker'
import SearchPanel from './SearchPanel'
import type { TimelineSelection } from './Timeline'
import { IconClose, IconFolder, IconForward, IconSearch, IconUsers } from './Icons'
import { avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useResolvedTheme } from '../theme'
import { useIsMobile } from '../utils/useIsMobile'
import type { TabKey } from './MemberPanel'
import RoomDetailPage from './mobile/RoomDetailPage'
import { MobileBackIcon } from './mobile/MobileKit'
import UserAvatar from './UserAvatar'
import { dmCounterpartId } from '../utils/dm'
import '../styles/room.css'
import '../styles/modelPicker.css'
import '../styles/messageSelect.css'
import '../styles/mobileShell.css'

/*
 * 同事栏折叠是纯粹的窗口偏好，不属于任何一个房间 —— 换群不该把它抖回去，
 * 刷新也不该。存在 localStorage 里就够了，没必要为它动全局 store。
 *
 * 宽窄两套偏好分开存（老 bug 修复）：以前窄屏（≤900px）收起是纯 CSS 媒体
 * 查询强制的，跟这里的 railCollapsed 状态各管各的 —— 用户在窄屏下手动
 * 展开过，一刷新、或者随便调一下窗口宽度，CSS 又把它按回收起态，
 * 偏好等于白存。现在窄屏下有自己独立的一份"手动展开过"偏好
 * （railNarrowExpanded），跟宽屏那份（railCollapsed）互不覆盖：
 * 窄屏默认收起，除非这份偏好说展开过；宽屏继续照原来的 railCollapsed 走。
 * 两把 key 分开存，宽窄来回切换不会互相打架。
 */
const RAIL_COLLAPSED_KEY = 'crewmind_rail_collapsed'
const RAIL_NARROW_EXPANDED_KEY = 'crewmind_rail_narrow_expanded'
const RAIL_NARROW_QUERY = '(max-width: 900px)'

function readRailCollapsed(): boolean {
  try {
    return localStorage.getItem(RAIL_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function readRailNarrowExpanded(): boolean {
  try {
    return localStorage.getItem(RAIL_NARROW_EXPANDED_KEY) === '1'
  } catch {
    return false
  }
}

function readIsNarrowViewport(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(RAIL_NARROW_QUERY).matches
}

interface RoomViewProps {
  roomId: string
  /** 手机端页面栈专属：页眉返回箭头 + 整页右滑手势共用同一个回调，返回到列表页。宽屏下不传。 */
  onBack?: () => void
  /** 手机端专属：群详情页「默认模型/群知识/定时任务/成员管理」任一行 push 进 MemberPanel——面板本身由 MainLayout 挂载，这里只负责把 (roomId, tab) 递上去。 */
  onOpenMemberSettings?: (roomId: string, tab: TabKey) => void
  /** 手机端专属：群详情页「危险区」删除成功后，交给 MainLayout 把这个群从列表隐藏、把页面栈退回列表页。 */
  onRoomDeleted?: (roomId: string) => void
  /**
   * 手机端专属：从列表页「群设置」齿轮 / 「更多操作→群设置」选中这个群、
   * 推进聊天页之后，MainLayout 要求这个 RoomView 自动展开群详情页——
   * 这两个入口原来是直接弹一个脱离群上下文的 MemberPanel，关掉就回
   * 列表页（复现过的 bug：齿轮点了跟没点一样）；现在改成推进该群、
   * 自动落在详情页，跟点页眉标题的落点一致。
   *
   * 不能只在挂载时读一次：如果用户点的群本来就是当前选中的群（比如
   * 从聊天页点返回、又在列表页点了同一个群的齿轮），RoomView 不会
   * 重挂（key=roomId 没变），只挂载时判断这个 prop 就永远读不到新一轮
   * 的请求——真吃过这个亏，见 MainLayout.tsx openRoomSettingsMobile
   * 的注释。所以这里跟着这个 prop 的值走，每次它变 true 都响应一次，
   * 而不是只认「刚挂载」这一个时间点。
   */
  openDetailOnMount?: boolean
  onDetailAutoOpened?: () => void
}

export default function RoomView({
  roomId,
  onBack,
  onOpenMemberSettings,
  onRoomDeleted,
  openDetailOnMount,
  onDetailAutoOpened,
}: RoomViewProps): React.ReactElement {
  const { state } = useApp()
  const theme = useResolvedTheme()
  const isMobile = useIsMobile()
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

  /*
   * dm 房页眉（W2）—— protocol.ts Room.kind 'dm' 注释："客户端 SHOULD 显示
   * 对方的名字和头像（对每个观看者各自不同）"，且不显示"N 人在线"这种群
   * 语义，换成对方本人的在线状态。`state.users` 是登录即拉取的全量账号
   * 目录（见 AppContext 的 MERGE_USERS 注释），比 room.name 那份两人拼接
   * 的兜底名更准；presence 是这个房间当前的实时在场名单，同一份数据源
   * 页眉/成员列表/消息头像全站统一。
   */
  const isDm = room?.kind === 'dm'
  const dmCounterpartUserId = room ? dmCounterpartId(room, state.user?.id ?? null) : null
  const dmCounterpart = dmCounterpartUserId ? state.users[dmCounterpartUserId] : undefined
  const dmDisplayName = dmCounterpart?.name ?? room?.name ?? '私聊'
  const dmOnline = dmCounterpartUserId ? roomData.presence.some((u) => u.id === dmCounterpartUserId) : undefined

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
  /** P2 修复：消息区文件卡点了要打开哪个文件的预览——见下面 FILE_PREVIEW_EVENT
   * 的监听 effect 与 FileMessage.tsx 里 openFilePreview 的注释。传给
   * FilesPanel 的 focusRelPath，找到后由它自己清空（onFocusHandled）。 */
  const [focusFileRelPath, setFocusFileRelPath] = useState<string | null>(null)
  /** A7 群内搜索：页眉放大镜开的是这个房间自己的一份 <SearchPanel>，跟
      MainLayout 挂的那份全局 ⌘K 搜索是两个独立实例——那份没有 roomId，
      这份把结果域锁在当前房间（见 SearchPanel.tsx 的 roomId 入参注释）。 */
  const [roomSearchOpen, setRoomSearchOpen] = useState(false)
  /** 「过程」章点开的那条任务——独立浮层，不再依赖任务中心。 */
  const [processTaskId, setProcessTaskId] = useState<string | null>(null)
  const [railCollapsed, setRailCollapsed] = useState(readRailCollapsed)
  const [railNarrowExpanded, setRailNarrowExpanded] = useState(readRailNarrowExpanded)
  const [isNarrow, setIsNarrow] = useState(readIsNarrowViewport)
  /** 手机端专属：页眉整体点一下 push 进的「群详情」聚合页。 */
  const [detailOpen, setDetailOpen] = useState(false)
  /**
   * v5.1 Liquid Glass 滚动边缘效果（DESIGN.md §15.2/§15.7）——
   * Timeline.tsx 滚动过一点点阈值就报一次，切 .room-header-glass。
   * 移动首发时只有手机页眉接它；桌面玻璃化（变体 A）后两端页眉共用
   * 这一个状态，各自的玻璃配方在 room.css 的 ≤640px / ≥641px 两块里。
   */
  const [chatHeaderGlass, setChatHeaderGlass] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mql = window.matchMedia(RAIL_NARROW_QUERY)
    function onChange(e: MediaQueryListEvent): void {
      setIsNarrow(e.matches)
    }
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  /* 窄屏默认收起，除非用户在窄屏下手动展开过；宽屏走原来那份偏好。见上面的注释。 */
  /*
   * dm 房强制收起同事栏，不管之前在别的群里存过什么偏好：dm 房没有
   * agent（见上面 isDm 旁的长注释），栏里除了永远空的"这个群还没有 AI
   * 同事"就是一枚一点就 400 的「添加成员」——两者都不该露出来，而不是
   * 只摘掉页眉那颗开关按钮（栏本身还挂在 DOM 里，光摘按钮堵不住已经
   * 展开过的偏好状态）。
   */
  const effectiveRailCollapsed = isDm ? true : isNarrow ? !railNarrowExpanded : railCollapsed

  const toggleRail = useCallback(() => {
    if (isNarrow) {
      setRailNarrowExpanded((prev) => {
        const next = !prev
        try {
          localStorage.setItem(RAIL_NARROW_EXPANDED_KEY, next ? '1' : '0')
        } catch {
          // 隐私模式下写不进去也无所谓，这一轮的展开状态照样有效
        }
        return next
      })
      return
    }
    setRailCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(RAIL_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // 隐私模式下写不进去也无所谓，这一轮的折叠状态照样有效
      }
      return next
    })
  }, [isNarrow])

  /**
   * 手机端「群详情」页的「同事」行要的是**明确展开**，不是 toggleRail 那种
   * 二选一切换——从群详情 push 过来的人从来不是已经开着同事栏又想收起它。
   *
   * 不在这里 setDetailOpen(false)：群详情页要留在栈底（同事栏是 push
   * 上去的全屏浮层，z-index 与它同级但 DOM 顺序更靠后，盖在它上面），
   * 收起同事栏时群详情页原样露出来。之前这里关掉 detailOpen 会导致
   * 「群详情 → 同事 → 收起」直接掉回聊天页，详情页从栈里凭空消失——
   * 跟成员管理面板那处是同一个 bug（RoomView.tsx onOpenMemberTab 同理）。
   */
  const openColleagues = useCallback(() => {
    if (isNarrow) {
      setRailNarrowExpanded(true)
      try {
        localStorage.setItem(RAIL_NARROW_EXPANDED_KEY, '1')
      } catch {
        // 同上，存不下就只在这次会话生效
      }
    } else {
      setRailCollapsed(false)
    }
  }, [isNarrow])

  /* ------------------------------------------------------------------
   * 多选 + 合并转发（微信式）
   * ------------------------------------------------------------------
   * 状态住在这里而不是 Timeline 里：操作条要浮在 composer 上方、目标群选择器
   * 要读全局房间列表，这两件事都在 Timeline 的作用域之外。Timeline 只管
   * "画复选框、把点击报上来"。
   */
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [forwarding, setForwarding] = useState(false)
  const [forwardError, setForwardError] = useState<string | null>(null)
  const [forwardDone, setForwardDone] = useState<string | null>(null)

  const exitSelect = useCallback(() => {
    setSelectMode(false)
    setSelectedIds(new Set())
    setPickerOpen(false)
    setForwardError(null)
  }, [])

  const selection = useMemo<TimelineSelection>(
    () => ({
      active: selectMode,
      selected: selectedIds,
      onToggle: (id: string) =>
        setSelectedIds((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        }),
      onEnter: (id: string) => {
        setSelectMode(true)
        setSelectedIds(new Set([id]))
      },
      /*
       * 「转发这一条」= 多选一条 + 直接跳到选目标群。
       * 走的是同一条路而不是另开一个单条转发接口：转发在协议里本来就是
       * 「一包记录」，一条也是一包。
       */
      onForwardOne: (id: string) => {
        setSelectMode(true)
        setSelectedIds(new Set([id]))
        setForwardError(null)
        setPickerOpen(true)
      },
    }),
    [selectMode, selectedIds],
  )

  async function handleForward(targetRoomId: string): Promise<void> {
    if (!state.token || selectedIds.size === 0) return
    setForwarding(true)
    setForwardError(null)
    try {
      await api.forwardMessages(state.token, roomId, targetRoomId, [...selectedIds])
      const target = state.rooms.find((r) => r.id === targetRoomId)
      setForwardDone(`已转发到「${target?.name ?? '群聊'}」`)
      exitSelect()
    } catch (err) {
      setForwardError(err instanceof Error ? err.message : String(err))
    } finally {
      setForwarding(false)
    }
  }

  // 转发成功的提示是一次性的，几秒后自己消失 —— 它不是状态，是回执。
  useEffect(() => {
    if (!forwardDone) return
    const timer = window.setTimeout(() => setForwardDone(null), 3200)
    return () => window.clearTimeout(timer)
  }, [forwardDone])

  // 换群时收起过程浮层 —— 它挂的是这个群里的一条任务，跟着走会说错话。
  // 多选态同理：选中的是**这个群**的消息 id，带到别的群里一转发就是 400。
  useEffect(() => {
    setProcessTaskId(null)
    setSelectMode(false)
    setSelectedIds(new Set())
    setPickerOpen(false)
    setForwardError(null)
    setDetailOpen(false)
    setRoomSearchOpen(false)
  }, [roomId])

  /**
   * 列表页「群设置」齿轮 / 「更多操作→群设置」push 进来的展开请求——
   * 跟着 openDetailOnMount 的值走（不是只挂载时判断一次，见这个 prop
   * 上面的长注释），且必须声明在上面那条 `[roomId]` 重置 effect **之后**：
   * React 按声明顺序跑 effect，若这条排在前面，上面那条的
   * `setDetailOpen(false)` 会在同一轮 commit 里后发制人，把这里刚设的
   * true 立刻盖掉——复现过的坑，齿轮点了群详情一闪而过又消失。
   */
  useEffect(() => {
    if (openDetailOnMount) {
      setDetailOpen(true)
      onDetailAutoOpened?.()
    }
    // onDetailAutoOpened 不入依赖数组：MainLayout 每次渲染都会传一个新的
    // 内联箭头函数，入了数组这个 effect 就跟着每次渲染重跑，而它的值
    // 本身不该触发任何事——真正决定"要不要展开"的只有 openDetailOnMount。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDetailOnMount])

  /*
   * 消息旁那枚「过程」章点下来的落点（v3「IM 拟真」）。
   * 主流里已经没有任务卡了，所以"看过程"就地弹出一个独立浮层
   * （TaskProcessPanel），不再经过已经撤掉的任务中心。
   */
  useEffect(() => {
    function onOpenProcess(e: Event): void {
      const detail = (e as CustomEvent<{ taskId: string }>).detail
      if (!detail?.taskId) return
      setProcessTaskId(detail.taskId)
    }
    window.addEventListener(OPEN_TASK_PROCESS_EVENT, onOpenProcess)
    return () => window.removeEventListener(OPEN_TASK_PROCESS_EVENT, onOpenProcess)
  }, [])

  /*
   * P2 修复：文件消息卡片主体点下去（FileMessage.tsx openFilePreview）的
   * 落点——打开文件面板（复用同一条预览通道，不另起浮层），把 relPath
   * 转交给 FilesPanel 的 focusRelPath 去定位真实的那份文件数据。按
   * roomId 过滤，同上面几处事件监听同一个理由：只响应自己这个房间。
   */
  useEffect(() => {
    function onOpenFilePreview(e: Event): void {
      const detail = (e as CustomEvent<FilePreviewRequest>).detail
      if (!detail || detail.roomId !== roomId) return
      setFilesOpen(true)
      setFocusFileRelPath(detail.relPath)
    }
    window.addEventListener(FILE_PREVIEW_EVENT, onOpenFilePreview)
    return () => window.removeEventListener(FILE_PREVIEW_EVENT, onOpenFilePreview)
  }, [roomId])

  /*
   * 手机端成员管理面板「成员」页签的引导链接落点（ColleagueRail.tsx
   * openRoomColleagues 广播）——面板在 MainLayout 那棵子树，够不着这里
   * 的 openColleagues()，只能靠事件跨过去。按 roomId 过滤：只响应自己
   * 这个群的请求，不会被切房后残留的监听器误触发。
   */
  useEffect(() => {
    function onOpenRoomColleagues(e: Event): void {
      const detail = (e as CustomEvent<{ roomId: string }>).detail
      if (detail?.roomId !== roomId) return
      openColleagues()
    }
    window.addEventListener(OPEN_ROOM_COLLEAGUES_EVENT, onOpenRoomColleagues)
    return () => window.removeEventListener(OPEN_ROOM_COLLEAGUES_EVENT, onOpenRoomColleagues)
  }, [roomId, openColleagues])

  const timeline = useMemo(
    () => buildTimeline(roomData.messages, roomData.events),
    [roomData.messages, roomData.events],
  )

  const running = useMemo(() => roomTasks.filter((t) => t.status === 'running'), [roomTasks])
  const queuedCount = useMemo(() => roomTasks.filter((t) => t.status === 'queued').length, [roomTasks])

  /**
   * 打字指示（v3「IM 拟真」）——「小林正在输入…」。
   *
   * v2 这里分「思考中 / 处理中」两档，还带实时计秒 —— 那是工作台的说法：
   * 它在报告一台机器的内部阶段。IM 里没有这种东西，你只知道对面在回你。
   * 所以这里退回到最朴素的一件事：**谁在干活，就说谁在输入**。
   * 具体在做什么（跑到哪一步、用了什么工具）仍然看得到，去处是同事栏
   * （运行中 / 排队状态）与「过程」浮层（TaskProcessPanel）。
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
        name: task?.agentName ?? AGENT_SENDER_NAME,
        avatarUrl: task?.agentMemberId ? avatarUrlForId(task.agentMemberId, theme) : butlerAvatarUrl(theme),
      }
    },
    [roomTasks, theme],
  )

  return (
    <div className="room-view">
      {isMobile ? (
        /*
         * 手机端页眉：返回 + 群名 + 在线数，整块可点 push 进「群详情」
         * （RoomDetailPage.tsx 聚合了桌面这里原来挂着的「同事」「文件」
         * 快捷键，以及群设置弹窗的四个页签）。不再有汉堡钮——上一版的
         * 侧栏抽屉已经被 MainLayout.tsx 的页面栈取代，返回列表页眉的
         * 左上角箭头 + 整页右滑手势就够了。
         */
        <header className={`room-header room-header-mobile${chatHeaderGlass ? ' room-header-glass' : ''}`}>
          <button type="button" className="room-header-back" onClick={onBack} aria-label="返回群聊列表">
            <MobileBackIcon size={20} />
          </button>
          <button
            type="button"
            className={`room-header-title room-header-title-btn${isDm ? ' room-header-title-dm' : ''}`}
            onClick={() => setDetailOpen(true)}
          >
            {isDm && (
              <UserAvatar
                name={dmDisplayName}
                avatar={dmCounterpart?.avatar}
                className="room-header-avatar"
                initialClassName="room-header-avatar-initial"
              />
            )}
            <h2 className="room-header-name">{isDm ? dmDisplayName : (room?.name ?? '群聊')}</h2>
            <span className="room-header-meta">
              {isDm ? (
                <span className={dmOnline ? 'room-header-dm-online' : undefined}>{dmOnline ? '在线' : '离线'}</span>
              ) : (
                <span>{roomData.presence.length} 人在线</span>
              )}
              {running.length > 0 && (
                <>
                  <span className="room-header-dot" />
                  <span className="room-header-running">{running.length} 个运行中</span>
                </>
              )}
            </span>
          </button>
          {/*
            A7 群内搜索的手机入口：跟返回箭头同一档 44×44 触控热区，放在
            页眉最右——整块标题按钮已经被「进群详情」占用，搜索需要自己
            的落点，不能再叠进那个可点区域里（两个手势会打架）。
          */}
          <button
            type="button"
            className="room-header-search-btn"
            onClick={() => setRoomSearchOpen(true)}
            aria-label={isDm ? '搜索这个私聊' : '搜索这个群'}
          >
            <IconSearch size={18} />
          </button>
        </header>
      ) : (
        <header className={`room-header${chatHeaderGlass ? ' room-header-glass' : ''}`}>
          <div className={`room-header-title${isDm ? ' room-header-title-dm' : ''}`}>
            {isDm && (
              <UserAvatar
                name={dmDisplayName}
                avatar={dmCounterpart?.avatar}
                className="room-header-avatar"
                initialClassName="room-header-avatar-initial"
                clickable
                userId={dmCounterpartUserId ?? undefined}
                online={dmOnline}
              />
            )}
            <h2 className="room-header-name">{isDm ? dmDisplayName : (room?.name ?? '群聊')}</h2>
            <span className="room-header-meta">
              {isDm ? (
                <span className={dmOnline ? 'room-header-dm-online' : undefined}>{dmOnline ? '在线' : '离线'}</span>
              ) : (
                <span>{roomData.presence.length} 人在线</span>
              )}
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
            {/* dm 房没有 agent（protocol.ts Room.kind 'dm'：无 agent、无小柯、
                不可雇人），同事栏对它没有意义——直接不给这个入口，免得点开
                看到一个永远空的招募态。 */}
            {!isDm && (
              <button
                type="button"
                className={`room-header-btn room-header-colleagues-btn${!effectiveRailCollapsed ? ' room-header-btn-active' : ''}`}
                onClick={toggleRail}
                aria-expanded={!effectiveRailCollapsed}
              >
                <IconUsers size={15} />
                同事
              </button>
            )}
            <button
              className={`room-header-btn${filesOpen ? ' room-header-btn-active' : ''}`}
              onClick={() => setFilesOpen((v) => !v)}
            >
              <IconFolder size={15} />
              文件
            </button>
            {/* A7 群内搜索：结果域锁在这个房间，见 SearchPanel.tsx 的 roomId 入参注释。 */}
            <button
              type="button"
              className={`room-header-btn${roomSearchOpen ? ' room-header-btn-active' : ''}`}
              onClick={() => setRoomSearchOpen(true)}
              aria-label={isDm ? '搜索这个私聊' : '搜索这个群'}
            >
              <IconSearch size={15} />
              搜索
            </button>
          </div>
        </header>
      )}
      {isMobile && detailOpen && (
        <RoomDetailPage
          room={room}
          roomId={roomId}
          presenceCount={roomData.presence.length}
          onBack={() => setDetailOpen(false)}
          onOpenColleagues={openColleagues}
          onOpenFiles={() => {
            // 不 setDetailOpen(false)：文件面板是 push 上去的全屏浮层
            // （同上 openColleagues 的注释），关闭后要露出群详情页而不是聊天页。
            setFilesOpen(true)
          }}
          onOpenMemberTab={(tab) => {
            // 同理：成员管理面板由 MainLayout 挂载、关闭时只清自己的状态，
            // 不知道也不该知道群详情页的存在——所以这里不能替它把
            // detailOpen 提前关掉，否则 X 关闭后直接掉回聊天页（复现过的
            // bug：群详情 → 成员管理 → 关闭 → 群详情页消失）。
            onOpenMemberSettings?.(roomId, tab)
          }}
          onDeleted={(deletedId) => onRoomDeleted?.(deletedId)}
        />
      )}
      {/*
        过程浮层的锚点：一条零高度的定位行，紧贴页眉下沿。

        v5：`.room-header` 已经不开 backdrop-filter 了（全站零 blur，见
        DESIGN.md §12.1），但这个锚点仍然挂在页眉外面当兄弟节点 ——
        它在 DOM 顺序上排在 `.room-body` 之前，自带 z-index 压过它，
        零高度不占版面，在 flex 列里天然落在页眉下沿（页眉多高都对）。
        挂在页眉内部依然要看页眉自己的层叠上下文，挪出来更稳妥。
      */}
      {processTaskId && (
        <div className="room-popover-anchor">
          <TaskProcessPanel roomId={roomId} taskId={processTaskId} onClose={() => setProcessTaskId(null)} />
        </div>
      )}
      {/*
        窄窗口里文件面板和同事栏挤不下同一行阅读列 —— 打标记让 CSS 在
        ≤900px 时把同事栏让出来（见 colleagueRail.css 末尾）。
      */}
      <div className={`room-body${filesOpen ? ' room-body-files-open' : ''}`}>
        <div className="room-main">
          <Timeline
            items={timeline}
            events={roomData.events}
            typing={typing}
            identityFor={identityFor}
            roomId={roomId}
            selection={selection}
            onScrollEdgeChange={setChatHeaderGlass}
            isDm={isDm}
          />
          {/*
            多选时操作条**顶掉** composer：这两件事互斥 —— 正在挑要转发哪些
            记录的人不会同时想打字，而两个都占着底部只会互相打架。
          */}
          {selectMode ? (
            <div className="sel-bar" role="toolbar" aria-label="多选操作">
              <span className="sel-bar-count">已选 {selectedIds.size} 条</span>
              <div className="sel-bar-actions">
                <button
                  type="button"
                  className="sel-bar-btn sel-bar-btn-primary"
                  onClick={() => {
                    setForwardError(null)
                    setPickerOpen(true)
                  }}
                  disabled={selectedIds.size === 0}
                >
                  <IconForward size={14} />
                  转发
                </button>
                <button type="button" className="sel-bar-btn" onClick={exitSelect}>
                  <IconClose size={14} />
                  取消
                </button>
              </div>
            </div>
          ) : (
            <Composer />
          )}
          {forwardDone && <div className="sel-toast cm-enter">{forwardDone}</div>}
        </div>
        {pickerOpen && (
          <ForwardPicker
            rooms={state.rooms.filter((r) => r.id !== roomId)}
            count={selectedIds.size}
            busy={forwarding}
            error={forwardError}
            currentUserId={state.user?.id}
            usersById={state.users}
            onPick={(target) => void handleForward(target)}
            onClose={() => setPickerOpen(false)}
          />
        )}
        {filesOpen && (
          <FilesPanel
            roomId={roomId}
            onClose={() => setFilesOpen(false)}
            focusRelPath={focusFileRelPath}
            onFocusHandled={() => setFocusFileRelPath(null)}
          />
        )}
        <ColleagueRail roomId={roomId} collapsed={effectiveRailCollapsed} onToggleCollapsed={toggleRail} />
      </div>
      {roomSearchOpen && <SearchPanel roomId={roomId} onClose={() => setRoomSearchOpen(false)} />}
    </div>
  )
}
