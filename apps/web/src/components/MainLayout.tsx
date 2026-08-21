import React, { useEffect, useState } from 'react'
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
import ChatBackdrop from './ChatBackdrop'
import ErrorBanner from './ErrorBanner'
import AnnouncementBanner from './AnnouncementBanner'
import UpdatePrompt from './UpdatePrompt'
import UsageDashboard from './UsageDashboard'
import MemberPanel, { type TabKey } from './MemberPanel'
import AccountPanel from './AccountPanel'
import AdminSudoGate, { hasRecentAdminSudo } from './AdminSudoGate'
import SearchPanel from './SearchPanel'
import { IconGauge, IconMoon, IconSun, IconThemeAuto } from './Icons'
import { IconAdmin } from './admin/icons'
import { goToAdmin } from './admin/adminRoute'
import { artProps, artUrl, motionPosterKey, motionUrl } from '../avatars'
import AmbientVideo from './AmbientMedia'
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
   * 的实测高度写进一个 CSS 变量，global.css 只在 ≤640px 断点内拿它当
   * `#root` 的高度来源（宽屏用不着，也不改宽屏的行为）。
   */
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    function update(): void {
      document.documentElement.style.setProperty('--app-vh', `${vv!.height}px`)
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
          <div className="mstack-page mstack-page-list">
            {/* 手机端没有侧栏放切换器（design/layout-route1-modes.html 顶注
                第 5 条的代价）：改成贴在顶部、只在列表页出现的常驻分段条——
                切模式的动作本来就该在"看列表"这一屏做，不需要在会话详情
                页里也常驻一份。 */}
            <ModeSwitch mode={mode} onChange={setWorkspaceMode} unreadGroupCount={unreadGroupCount} variant="mobile" />
            {mode === 'workbench' ? (
              <WorkbenchList hiddenRoomIds={hiddenRoomIds} onOpenSearch={() => setSearchOpen(true)} onOpenAccount={() => setAccountOpen(true)} />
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
              {showWorkbenchRoom ? (
                <WorkbenchView key={state.currentRoomId!} roomId={state.currentRoomId!} onBack={() => setMobileScreen('list')} />
              ) : (
                <>
                  {/*
                    聊天背景板（壁纸+底纹）挂在 RoomView **外面**：RoomView 按
                    roomId 重挂，背景板挂里面的话切房就 remount 壁纸视频。
                    页面栈把聊天页推出屏幕时（看列表页）暂停解码。
                  */}
                  <ChatBackdrop paused={mobileScreen !== 'room'} />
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
        <div className="app-shell">
          <div className="sidebar-wrap">
            {/* 侧栏顶部分段切换器——这条路线的成败关键（design/layout-route1-modes.html
                顶注第 3 条）。放在两套列表内容之外：两边互斥挂载，切换器
                本身不属于任何一边。 */}
            <ModeSwitch mode={mode} onChange={setWorkspaceMode} unreadGroupCount={unreadGroupCount} variant="desktop" />
            <div className="sidebar-wrap-rooms">
              {mode === 'workbench' ? (
                <WorkbenchList hiddenRoomIds={hiddenRoomIds} onOpenSearch={() => setSearchOpen(true)} onOpenAccount={() => setAccountOpen(true)} />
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
              <>
                {/* 背景板挂在 RoomView 外（同手机分支的道理）：切房只重建
                    RoomView，壁纸视频不 remount。空态分支不挂它——空态有
                    自己的 workspaceAmbient 视频，「每屏一段」预算互斥成立。 */}
                <ChatBackdrop />
                <RoomView key={state.currentRoomId!} roomId={state.currentRoomId!} />
              </>
            ) : (
              <div className="app-empty">
                {/*
                  空态是这个界面停留时间最长的一屏（还没选群的时候），
                  所以它值得一段会呼吸的画面：中央一团缓慢旋涌的紫色光核
                  （深）/ 极淡的紫色光晕缓慢呼吸漂移（浅），9.25s 无缝循环，
                  MOTION.workspaceAmbient（MANIFEST 第六轮）。框固定 16:9，
                  用 object-fit: cover 裁 —— 氛围镜头怎么裁都成立，版面纹丝不动。
                  poster / reduced-motion 替身复用原来那张 empty-room 插画
                  （跟 join 页 login 条目复用 heroLogin 同一约定）。见
                  AmbientMedia.tsx 的四条视频规则；motionUrl 缺文件时整段回落
                  成原来的静态插画，不留半个视频容器。
                */}
                <figure className="app-empty-figure">
                  <div className="app-empty-plate">
                    {(() => {
                      const workspaceVideoSrc = motionUrl('workspaceAmbient', theme)
                      return workspaceVideoSrc ? (
                        <AmbientVideo
                          className="app-empty-media"
                          src={workspaceVideoSrc}
                          poster={artUrl(motionPosterKey('workspaceAmbient'), theme)}
                        />
                      ) : (
                        <img {...artProps('emptyRoom', theme, 'app-empty-media')} alt="" draggable={false} />
                      )
                    })()}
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
