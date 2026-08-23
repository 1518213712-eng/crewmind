import React, { useEffect, useRef, useState } from 'react'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import ConflictDialog from './ConflictDialog'
import CapabilityDialog from './CapabilityDialog'
import RoomList from './RoomList'
import RoomView from './RoomView'
import ModeSwitch from './workbench/ModeSwitch'
import WorkbenchList from './workbench/WorkbenchList'
import WorkbenchView from './workbench/WorkbenchView'
import { useWorkspaceMode, setWorkspaceMode } from '../workspaceMode'
import AppBackdrop from './AppBackdrop'
import ErrorBanner from './ErrorBanner'
import AnnouncementBanner from './AnnouncementBanner'
import UpdatePrompt from './UpdatePrompt'
import UsageDashboard from './UsageDashboard'
import MemberPanel, { type TabKey, OPEN_ROOM_MEMORY_EVENT } from './MemberPanel'
import AccountPanel from './AccountPanel'
import AdminSudoGate, { hasRecentAdminSudo } from './AdminSudoGate'
import SearchPanel from './SearchPanel'
import { IconGauge, IconMoon, IconSun, IconThemeAuto } from './Icons'
import { IconAdmin } from './admin/icons'
import { goToAdmin } from './admin/adminRoute'
import { artProps } from '../avatars'
import { cycleThemePref, themeLabel, useThemePref } from '../theme'
import { useResolvedTheme } from '../theme'
import { useIsMobile } from '../utils/useIsMobile'
import { useSwipeBack } from './mobile/MobileKit'
import '../styles/layout.css'
import '../styles/searchPanel.css'
import '../styles/mobileShell.css'

/**
 * 侧栏深色带上的主题快捷钮（v4，桌面专属）。
 *
 * 点一下**循环**三档 浅色 → 深色 → 跟随系统，而不是开一个菜单：
 * 这是"现在就想换一下"的场景，多一次点击就不叫快捷了。
 * 完整的三档选择在账号设置里，两处改的是同一个偏好。
 * 按钮上写着当前档位的名字，所以循环到哪儿了永远看得见。
 */
function ThemeQuickToggle(): React.ReactElement {
  const pref = useThemePref()
  const Icon = pref === 'light' ? IconSun : pref === 'dark' ? IconMoon : IconThemeAuto
  return (
    <button
      className="sidebar-tool-btn"
      onClick={() => cycleThemePref()}
      title="切换外观（浅色 / 深色 / 跟随系统）"
    >
      <Icon size={15} />
      外观
      <span className="sidebar-tool-value">{themeLabel(pref)}</span>
    </button>
  )
}

export default function MainLayout(): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const isMobile = useIsMobile()
  /*
   * 路线 1 · 模式切换（design/layout-route1-modes.html 是钦定参照）。
   * mode 是纯 UI 偏好，模块级 store + localStorage，见 workspaceMode.ts——
   * 不进 AppContext，理由跟 theme.ts 一样。
   */
  const mode = useWorkspaceMode()
  const unreadGroupCount = state.rooms.filter(
    (r) => r.kind !== 'workbench' && state.roomMeta[r.id]?.unreadMention,
  ).length
  const [usageOpen, setUsageOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [memberPanelRoomId, setMemberPanelRoomId] = useState<string | null>(null)
  const [memberPanelTab, setMemberPanelTab] = useState<TabKey | undefined>(undefined)
  const [sudoGateOpen, setSudoGateOpen] = useState(false)

  function openMemberSettings(roomId: string, tab?: TabKey): void {
    setMemberPanelTab(tab)
    setMemberPanelRoomId(roomId)
  }

  /**
   * ⌘K / 群内搜索「知识」命中的落点（MemberPanel.tsx OPEN_ROOM_MEMORY_EVENT
   * 广播）——SearchPanel 两处挂载点（这里、RoomView 里的群内搜索）都够不着
   * openMemberSettings，只能靠事件跨过来，同 ColleagueRail openRoomColleagues
   * 一个手法。
   */
  useEffect(() => {
    function onOpenRoomMemory(e: Event): void {
      const detail = (e as CustomEvent<{ roomId: string }>).detail
      if (!detail?.roomId) return
      openMemberSettings(detail.roomId, 'memory')
    }
    window.addEventListener(OPEN_ROOM_MEMORY_EVENT, onOpenRoomMemory)
    return () => window.removeEventListener(OPEN_ROOM_MEMORY_EVENT, onOpenRoomMemory)
  }, [])

  /**
   * 手机端列表页每行的「群设置」齿轮 / 「更多操作→群设置」的落点——
   * 不直接弹 MemberPanel（那是脱离群上下文的浮层，关掉就直接回列表页，
   * 复现过的 bug：齿轮点了跟没点一样，用户根本没进那个群）。这里改成
   * 选中该群、推进聊天页，再让 RoomView 在挂载时自动展开群详情页
   * ——跟点页眉标题进详情是同一个落点，只是省了一次手动点击。
   * pendingRoomDetailId 只消费一次：RoomView 挂载时读到就自己清空
   * （见 RoomView.tsx openDetailOnMount 的用法），避免以后随便切回
   * 这个群也被强制弹一次详情页。
   */
  const [pendingRoomDetailId, setPendingRoomDetailId] = useState<string | null>(null)
  function openRoomSettingsMobile(roomId: string): void {
    void actions.selectRoom(roomId)
    // 不能只靠下面那条「currentRoomId 变了才推进聊天页」的 effect——
    // 这个群可能已经是当前选中的群（用户在聊天页点了返回，又回列表页
    // 点了同一个群的齿轮），这种情况下 currentRoomId 压根不会变，那条
    // effect 就不会重跑，页面栈会晾在列表页上一动不动。这里直接推一次，
    // 兜住"选中态没变但视图还停在列表页"这种情况。
    setMobileScreen('room')
    setPendingRoomDetailId(roomId)
  }

  // Admin sudo gate (protocol.ts "admin sudo gate"): a fresh password check
  // stands between this button and #/admin, unless this tab already passed
  // it in the last 15 minutes. Shared by the desktop sidebar button and the
  // mobile settings page's "管理后台" row (AccountPanel.tsx) — both land on
  // the same #/admin route; AdminConsole.tsx itself picks the mobile-lite
  // shell vs the full desktop console based on viewport width.
  function handleAdminClick(): void {
    if (hasRecentAdminSudo()) {
      goToAdmin()
    } else {
      setSudoGateOpen(true)
    }
  }

  // Cmd/Ctrl+K opens unified search from anywhere in the app — this is a
  // command-palette convention users already expect.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  /*
   * 手机键盘遮挡兜底：iOS/部分 Android 浏览器打开系统键盘时只收窄
   * visualViewport，不收窄布局视口——`html/body/#root` 的 `height: 100%`
   * 因此纹丝不动，composer 有可能被键盘整个盖住。这里把 visualViewport
   * 的实测高度（跟 offsetTop）写进两个 CSS 变量，global.css 只在
   * ≤640px 断点内拿它们当 `#root` 的高度/偏移来源（宽屏用不着，也不改
   * 宽屏的行为）。
   *
   * 2026-08-21 用户实拍报障追加修复（"键盘弹出页面上滑过头，composer
   * 跑到屏幕顶部、正文全空"）：单独写 `--app-vh` 不够——`--app-vh` 只
   * 管 `#root` 该有多高，没管 iOS 键盘弹起时那套"自动滚动文档、把聚焦的
   * 输入框卷进可视区域"的原生行为。这套自动滚动滚的是**文档**（因为
   * `html/body` 在改之前是 `height:100%` 且没有锁死可滚动性，文档高度
   * 在键盘弹起后大于收窄了的 visualViewport，天然"有地方可滚"），滚动量
   * 跟 `#root` 收窄到 `--app-vh` 这件事完全独立——即使 `#root` 已经缩到
   * 正确尺寸，iOS 还是会把整份文档卷走一截，`#root`（position: relative，
   * 随文档流走）跟着一起被卷出可视窗口，composer 因此出现在意料之外的
   * 位置、可视窗口里出现文档的空白尾段（正文全空的来源）。
   *
   * 根治不是"算得更准再纠偏回去"，是**不让文档一开始就有得滚**：
   * global.css 在 ≤640px 把 `html/body` 钉成 `position: fixed; inset: 0;
   * overflow: hidden`（下面那条规则），文档没有可滚动的余量，iOS 的
   * "自动滚文档露出输入框"这条路径直接失效，键盘弹出时唯一会变的只剩
   * visualViewport 尺寸——回到 `--app-vh` 单独就能兜住的场景。这里补的
   * `--app-vh-top` 是给 `#root` 的防御性纠偏（正常情况应恒为 0，只有
   * visualViewport 的 offsetTop 在极端场景——比如地址栏收起过程中的一帧
   * ——非零时才起作用），不是这次修复依赖的主路径。
   */
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    function update(): void {
      document.documentElement.style.setProperty('--app-vh', `${vv!.height}px`)
      document.documentElement.style.setProperty('--app-vh-top', `${vv!.offsetTop}px`)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])

  // Rooms the current user just left, or just deleted from the mobile
  // detail page's danger zone. AppContext has no dispatch action for
  // membership/lifecycle changes, so this component tracks locally which
  // rooms should no longer be shown — that's enough to hide them from the
  // sidebar and to fall back to the empty state if the one you left was open.
  const [hiddenRoomIds, setHiddenRoomIds] = useState<Set<string>>(new Set())

  function hideRoomLocally(roomId: string): void {
    setHiddenRoomIds((prev) => {
      const next = new Set(prev)
      next.add(roomId)
      return next
    })
  }

  function handleSelfLeave(roomId: string): void {
    hideRoomLocally(roomId)
  }

  const currentRoomHidden = !!state.currentRoomId && hiddenRoomIds.has(state.currentRoomId)
  const currentRoom = state.currentRoomId ? state.rooms.find((r) => r.id === state.currentRoomId) : undefined
  const showRoom = !!state.currentRoomId && !currentRoomHidden
  /*
   * currentRoomId 是两种模式共用的同一份"当前选中"状态（RoomList 与
   * WorkbenchList 的行点击都调用 actions.selectRoom）。切模式时如果选中的
   * 还是另一模式的房间，各自的空态分支要能分辨——不然工作台模式切过去
   * 会尝试把一个 kind:'chat' 的房间塞进 WorkbenchView，或者反过来。
   */
  const showGroupRoom = mode === 'groupchat' && showRoom && currentRoom?.kind !== 'workbench'
  const showWorkbenchRoom = mode === 'workbench' && showRoom && currentRoom?.kind === 'workbench'

  /*
   * 手机端页面栈：列表页 ⟷ 聊天页，取代上一版的侧栏抽屉（layout.css 里
   * 那套 .sidebar-wrap-open/.sidebar-scrim 已经整段删除，见该文件顶部
   * 注释）。`mobileScreen` 只是"现在看哪一屏"，跟"选中了哪个群"
   * （state.currentRoomId）分开：从聊天页返回列表不会清空选中的群，
   * 再点回同一行是"回到刚才那屏"而不是重新加载一次。
   */
  const [mobileScreen, setMobileScreen] = useState<'list' | 'room'>(() => (state.currentRoomId ? 'room' : 'list'))

  useEffect(() => {
    if (state.currentRoomId) setMobileScreen('room')
  }, [state.currentRoomId])

  /*
   * Bug B 症状 1（用户实拍 + 主对话仲裁授权跨界修复此文件，其余边界不变）：
   * 手机断点下点「已经是 currentRoomId」的会话行，RoomList.tsx /
   * WorkbenchList.tsx 里的行 onClick 照常调 actions.selectRoom(roomId)，
   * 但那只是把同一个字符串值再 dispatch 一遍（AppContext.tsx 的
   * SELECT_ROOM：`{ ...state, currentRoomId: action.roomId, ... }`），
   * `state.currentRoomId` 这个依赖值没变，上面那个 effect 就不会重新跑，
   * `mobileScreen` 停在 'list'——DOM 复现过：连点同一行两次，第二次
   * `.mstack-page-room-active` 仍是 false（进不去）。真根因在 selectRoom/
   * SELECT_ROOM「同值不触发」，但那是 AppContext.tsx/protocol.ts 的共享
   * 契约，仲裁只放开 MainLayout.tsx 这一个文件，不动那边——改用事件委托
   * 兜底：不管 currentRoomId 变没变，点击命中了列表行的"选中"热区（群聊
   * RoomList.tsx 的 `.sidebar-room-item` / 工作台 WorkbenchList.tsx 的
   * `.wb-row-hit`——两边都是各自专职"点这行=选中"的按钮，跟旁边「更多
   * 操作」「群设置」是兄弟节点不是祖先，`closest()` 精确命中不会误伤）
   * 就直接把页面栈推到 'room'，不依赖 currentRoomId 是否真的变了。
   *
   * 但不能无差别拦截：两边列表都有长按 500ms 弹「重命名/删除」菜单这条
   * 既有交互（RoomList.tsx 的 suppressNextTapRef / WorkbenchList.tsx 的
   * suppressNextClick），长按松手后浏览器仍会在目标按钮上补一次 click——
   * 两边都是靠这个 ref 在按钮自己的 onClick 里吞掉，没有
   * stopPropagation/preventDefault，事件照常冒泡到这层祖先。如果无脑
   * 拦截，会在长按弹菜单的同时把页面也推进会话页，这不是长按的本意。
   * 用 pointerdown → click 的耗时做一个跟两边长按判定同款的 500ms 门槛：
   * 命中选中热区时先记一次按下时间，click 触发时耗时 <500ms 才当正常
   * 点击去推页；≥500ms（真实长按序列必然如此——菜单本身就是压满 500ms
   * 才弹出的）或者没记到按下时间（比如键盘 Enter 触发的合成点击）一律
   * 不强推，退回原有行为（不会更糟——原有效果依旧按 currentRoomId 变化
   * 生效，只是那种情况下不再是本次要修的 bug）。
   */
  const roomRowPressStartRef = useRef<number | null>(null)
  const ROOM_ROW_SELECT_CLASS = '.sidebar-room-item, .wb-row-hit'

  function handleRoomRowPressStart(e: React.PointerEvent<HTMLDivElement>): void {
    const target = e.target as HTMLElement
    roomRowPressStartRef.current = target.closest(ROOM_ROW_SELECT_CLASS) ? Date.now() : null
  }

  function handleRoomRowActivate(e: React.MouseEvent<HTMLDivElement>): void {
    const target = e.target as HTMLElement
    if (!target.closest(ROOM_ROW_SELECT_CLASS)) return
    const pressStart = roomRowPressStartRef.current
    roomRowPressStartRef.current = null
    if (pressStart !== null && Date.now() - pressStart < 500) {
      setMobileScreen('room')
    }
  }

  useEffect(() => {
    // 路线 1：切模式时如果当前选中的房间不属于新模式（比如工作台切到
    // 群聊，选中的还是上次那个工作台会话），两边都是 false——退回列表页，
    // 不能让 WorkbenchView/RoomView 顶着错的 kind 数据硬渲染。
    if (!showGroupRoom && !showWorkbenchRoom) setMobileScreen('list')
  }, [showGroupRoom, showWorkbenchRoom])

  function handleRoomDeletedOnMobile(roomId: string): void {
    hideRoomLocally(roomId)
    setMobileScreen('list')
  }

  /*
   * 右滑返回列表：手势跟手的 dragX 直接写在「聊天页」这个滑动容器的
   * transform 上——它是唯一真正移动的那一层，列表页永远钉在 translateX(0)，
   * 拖出来的空当天然露出列表页。触摸从群详情 / 同事栏 / 文件面板这类
   * 全屏子浮层上开始时不触发（这些浮层是 RoomView 的后代节点，但事件
   * 冒泡得上来，靠 closest() 认出来直接放行不拦截）。
   */
  const swipe = useSwipeBack(isMobile && mobileScreen === 'room', () => setMobileScreen('list'))

  return (
    <div className="app-frame">
      {/* 版本门禁在最上：硬门禁是全屏 fixed 层（位置无所谓），弱提示和
          公告一样是通栏横幅行。公告横幅紧随其后 —— 两条同时在场时
          「先更新、再看公告」的次序符合轻重。挂点纪律见 layout.css 的
          .app-frame 注释：横幅把外壳往下顶，不遮内容。 */}
      <UpdatePrompt />
      <AnnouncementBanner />
      {/* Mounted above the room so a conflict raised in one room survives
          switching to another — RoomView remounts per room, which would reset
          the dialog's paused countdown and let the prompt time out unseen. */}
      <ConflictDialog />
      {/* 管家询问式能力加载 —— 与冲突弹窗同理挂在房间之外，切房不丢。 */}
      <CapabilityDialog />

      {isMobile ? (
        <div className="mstack">
          {/*
            v6 全站背景板——列表页这一份。手机页面栈两页同时挂载（手势
            跟手要求），不能像桌面那样共用一份"透明见底"的实例：聊天页
            盖上来的时候，它自己的空隙会露出这一份背后的列表页文字
            （P3 施工时踩过这个坑，见下面聊天页里那一份的注释）。所以这里
            只负责列表页在前时的观感，聊天页盖上来时暂停解码。
          */}
          <AppBackdrop paused={mobileScreen === 'room'} />
          <div
            className="mstack-page mstack-page-list"
            onPointerDownCapture={handleRoomRowPressStart}
            onClickCapture={handleRoomRowActivate}
          >
            {/* 手机端没有侧栏放切换器（design/layout-route1-modes.html 顶注
                第 5 条的代价）：改成贴在顶部、只在列表页出现的常驻分段条——
                切模式的动作本来就该在"看列表"这一屏做，不需要在会话详情
                页里也常驻一份。 */}
            <ModeSwitch mode={mode} onChange={setWorkspaceMode} unreadGroupCount={unreadGroupCount} variant="mobile" />
            {mode === 'workbench' ? (
              <WorkbenchList hiddenRoomIds={hiddenRoomIds} onOpenSearch={() => setSearchOpen(true)} onOpenAccount={() => setAccountOpen(true)} onDeleted={hideRoomLocally} />
            ) : (
              <RoomList
                hiddenRoomIds={hiddenRoomIds}
                onManageMembers={(roomId) => openMemberSettings(roomId)}
                onOpenRoomSettings={openRoomSettingsMobile}
                onOpenAccount={() => setAccountOpen(true)}
                onOpenSearch={() => setSearchOpen(true)}
              />
            )}
          </div>
          {(showGroupRoom || showWorkbenchRoom) && (
            <div
              className={`mstack-page mstack-page-room${mobileScreen === 'room' ? ' mstack-page-room-active' : ''}${swipe.dragging ? ' mstack-page-dragging' : ''}`}
              style={swipe.dragging ? { transform: `translateX(${swipe.dragX}px)` } : undefined}
              onTouchStart={(e) => {
                const target = e.target as HTMLElement
                // 这几个 class 都是 RoomView 内部会全屏铺开的子浮层——
                // 触摸从它们身上开始时，这次手势不属于"返回列表"。
                if (target.closest('.mk-page, .files-panel, .cr-rail:not(.cr-rail-collapsed), .wb-info-drawer.open')) return
                swipe.handlers.onTouchStart(e)
              }}
              onTouchMove={swipe.handlers.onTouchMove}
              onTouchEnd={swipe.handlers.onTouchEnd}
            >
              {/*
                v6 全站背景板——聊天页这一份，自成一份实例（不是共用列表页
                那份）：这一页自己的 `.app-bg` 打底是不透明的（--surface-canvas
                兜底 + 视频 + 面纱铺满整页），所以它盖上来的时候能把列表页
                彻底挡住，不会露出列表页的文字。列表页在前时暂停解码，
                跟上面那份互斥——同屏永远只有一份在解码。
              */}
              <AppBackdrop paused={mobileScreen !== 'room'} />
              {showWorkbenchRoom ? (
                <WorkbenchView key={state.currentRoomId!} roomId={state.currentRoomId!} onBack={() => setMobileScreen('list')} />
              ) : (
                <>
                  <RoomView
                    key={state.currentRoomId!}
                    roomId={state.currentRoomId!}
                    onBack={() => setMobileScreen('list')}
                    onOpenMemberSettings={openMemberSettings}
                    onRoomDeleted={handleRoomDeletedOnMobile}
                    openDetailOnMount={pendingRoomDetailId === state.currentRoomId}
                    onDetailAutoOpened={() => setPendingRoomDetailId(null)}
                  />
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="app-shell" data-view-pane={!showWorkbenchRoom && !showGroupRoom ? 'empty' : undefined}>
          {/* v6 全站背景板：挂在侧栏与主区之外的第一个孩子，两边共享同一份
              实例（见 AppBackdrop.tsx 文件头）。`data-view-pane="empty"`
              让 layout.css 把面纱撤到最薄，空态直接露 hero 原片。 */}
          <AppBackdrop />
          <div className="sidebar-wrap">
            {/* 侧栏顶部分段切换器——这条路线的成败关键（design/layout-route1-modes.html
                顶注第 3 条）。放在两套列表内容之外：两边互斥挂载，切换器
                本身不属于任何一边。 */}
            <ModeSwitch mode={mode} onChange={setWorkspaceMode} unreadGroupCount={unreadGroupCount} variant="desktop" />
            <div className="sidebar-wrap-rooms">
              {mode === 'workbench' ? (
                <WorkbenchList hiddenRoomIds={hiddenRoomIds} onOpenSearch={() => setSearchOpen(true)} onOpenAccount={() => setAccountOpen(true)} onDeleted={hideRoomLocally} />
              ) : (
                <RoomList
                  hiddenRoomIds={hiddenRoomIds}
                  onManageMembers={(roomId) => openMemberSettings(roomId)}
                  onOpenAccount={() => setAccountOpen(true)}
                  onOpenSearch={() => setSearchOpen(true)}
                />
              )}
            </div>
            {/* 深色反转带：聊天侧唯一一处 #141413 面，把侧栏收口，
                也把"工具"和"对话"在视觉上分成两个世界。
                这里只放跟本人有关的东西 —— 用量；账号设置的入口移到了
                侧栏顶部自己的头像/名字区（点它就开），服务器配置全部
                收进「管理后台」那一个入口，非管理员根本看不到它。
                「搜索」这一行已经搬到列表上方的快捷搜索框（RoomList.tsx），
                入口只留一处，不再和这里重复。 */}
            <nav className="sidebar-tools">
              <button className="sidebar-tool-btn" onClick={() => setUsageOpen(true)}>
                <IconGauge size={15} />
                用量
              </button>
              <ThemeQuickToggle />
              {state.isAdmin && (
                <button className="sidebar-tool-btn sidebar-tool-btn-admin" onClick={handleAdminClick}>
                  <IconAdmin size={15} />
                  管理后台
                </button>
              )}
            </nav>
          </div>
          <main className="app-main">
            {showWorkbenchRoom ? (
              <WorkbenchView key={state.currentRoomId!} roomId={state.currentRoomId!} />
            ) : showGroupRoom ? (
              <RoomView key={state.currentRoomId!} roomId={state.currentRoomId!} />
            ) : (
              <div className="app-empty">
                {/*
                  v6：空态不再单独铺一段 workspaceAmbient 视频——它现在
                  跟侧栏/主区共用同一段 AppBackdrop（挂在 .app-shell 最外
                  层），空态这一屏靠"面纱撤到最薄"直接露出 hero 原片
                  （见 layout.css `.app-shell[data-view-pane='empty']
                  .app-bg-veil`），而不是"另铺一段素材再叠一层"——两条
                  路都会在这一屏造出第二段视频，撞 §12.1「同屏最多一段」
                  的硬规矩。这里只留静态插画版（reduced-motion 时原本就是
                  这张图），不再接 AmbientVideo。
                */}
                <figure className="app-empty-figure">
                  <div className="app-empty-plate">
                    <img {...artProps('emptyRoom', theme, 'app-empty-media')} alt="" draggable={false} />
                  </div>
                </figure>
                {/* 装饰花纹：这一屏唯一的一处点缀，在图版与标题之间当分隔 */}
                {mode === 'workbench' ? (
                  <>
                    <h2 className="app-empty-title">选择一个工作台会话</h2>
                    <p className="app-empty-subtitle">
                      点左侧「新会话」，服务器给你配一位同事，一对一深度干活。
                      改主意了随时打断重说一遍，不用像群聊那样等确认。
                    </p>
                  </>
                ) : currentRoomHidden ? (
                  <>
                    <h2 className="app-empty-title">你已退出该群聊</h2>
                    <p className="app-empty-subtitle">在左侧选择其他群聊，或新建一个继续协作。</p>
                  </>
                ) : (
                  <>
                    <h2 className="app-empty-title">选择一个群聊</h2>
                    <p className="app-empty-subtitle">
                      每个项目一个群。在群里 <code>@{AGENT_SENDER_NAME}</code> 就能指挥服务器上的 agent 干活，
                      产出的文件留在这个群的工作区里。
                    </p>
                  </>
                )}
              </div>
            )}
          </main>
        </div>
      )}

      <ErrorBanner />
      {searchOpen && <SearchPanel onClose={() => setSearchOpen(false)} />}
      {usageOpen && <UsageDashboard onClose={() => setUsageOpen(false)} />}
      {accountOpen && (
        <AccountPanel onClose={() => setAccountOpen(false)} onOpenUsage={() => setUsageOpen(true)} onOpenAdmin={handleAdminClick} />
      )}
      {sudoGateOpen && (
        <AdminSudoGate
          onClose={() => setSudoGateOpen(false)}
          onVerified={() => {
            setSudoGateOpen(false)
            goToAdmin()
          }}
        />
      )}
      {memberPanelRoomId && (
        <MemberPanel
          roomId={memberPanelRoomId}
          initialTab={memberPanelTab}
          onClose={() => {
            setMemberPanelRoomId(null)
            setMemberPanelTab(undefined)
          }}
          onSelfLeave={handleSelfLeave}
        />
      )}
    </div>
  )
}
