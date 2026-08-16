import React, { useEffect, useMemo, useState } from 'react'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import ConflictDialog from './ConflictDialog'
import RoomList from './RoomList'
import RoomView from './RoomView'
import ErrorBanner from './ErrorBanner'
import AnnouncementBanner from './AnnouncementBanner'
import UpdatePrompt from './UpdatePrompt'
import UsageDashboard from './UsageDashboard'
import MemberPanel from './MemberPanel'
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
import '../styles/layout.css'
import '../styles/searchPanel.css'

/**
 * 侧栏深色带上的主题快捷钮（v4）。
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
  const { state } = useApp()
  const theme = useResolvedTheme()
  const [usageOpen, setUsageOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [memberPanelRoomId, setMemberPanelRoomId] = useState<string | null>(null)
  const [sudoGateOpen, setSudoGateOpen] = useState(false)

  // Admin sudo gate (protocol.ts "admin sudo gate"): a fresh password check
  // stands between this button and #/admin, unless this tab already passed
  // it in the last 15 minutes.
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
   * 手机断点（≤640px）侧栏抽屉化：宽屏下这个状态完全不影响视觉
   * （.sidebar-wrap 只在窄断点内才会响应 -open 这个 class），所以不需要
   * 额外判断"是不是手机"——CSS 媒体查询自己会决定要不要生效。
   *
   * 默认态跟着"有没有选中的群"走：没有群可看（空态）就没道理把唯一能
   * 交互的东西（群列表）藏起来；选中一个群之后随之收起，这样从别处
   * 刷新进来、或者点了归档区的「恢复」直接跳进一个群，抽屉不会挡着聊天。
   * 汉堡钮点开之后，选中新群聊时这条 effect 会再收一次——就是"点群即关"。
   */
  const [sidebarOpen, setSidebarOpen] = useState(!state.currentRoomId)
  useEffect(() => {
    setSidebarOpen(!state.currentRoomId)
  }, [state.currentRoomId])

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

  // Rooms the current user just left. AppContext has no dispatch action for
  // membership changes, so this component tracks locally which rooms should
  // no longer be shown — that's enough to hide them from the sidebar and to
  // fall back to the empty state if the one you left was the open room.
  const [hiddenRoomIds, setHiddenRoomIds] = useState<Set<string>>(new Set())

  function handleSelfLeave(roomId: string): void {
    setHiddenRoomIds((prev) => {
      const next = new Set(prev)
      next.add(roomId)
      return next
    })
  }

  const currentRoomHidden = !!state.currentRoomId && hiddenRoomIds.has(state.currentRoomId)
  const showRoom = !!state.currentRoomId && !currentRoomHidden

  /*
   * 手机汉堡钮上的未读小红点：跟 RoomList.tsx 的 folderAggregate 同一套算法
   * （排除当前正开着的群——那个你已经在看），只是把范围从"一个文件夹"
   * 扩到"整份列表"，因为抽屉收起来的时候整份列表都看不见。
   */
  const sidebarBadge = useMemo(() => {
    let count = 0
    let mention = false
    for (const room of state.rooms) {
      if (room.id === state.currentRoomId || hiddenRoomIds.has(room.id)) continue
      const meta = state.roomMeta[room.id]
      if (!meta) continue
      count += meta.unreadCount ?? 0
      if (meta.unreadMention) mention = true
    }
    return { show: count > 0, mention }
  }, [state.rooms, state.roomMeta, state.currentRoomId, hiddenRoomIds])

  return (
    <div className="app-frame">
      {/* 版本门禁在最上：硬门禁是全屏 fixed 层（位置无所谓），弱提示和
          公告一样是通栏横幅行。公告横幅紧随其后 —— 两条同时在场时
          「先更新、再看公告」的次序符合轻重。挂点纪律见 layout.css 的
          .app-frame 注释：横幅把外壳往下顶，不遮内容。 */}
      <UpdatePrompt />
      <AnnouncementBanner />
      <div className="app-shell">
      {/* Mounted above the room so a conflict raised in one room survives
          switching to another — RoomView remounts per room, which would reset
          the dialog's paused countdown and let the prompt time out unseen. */}
      <ConflictDialog />
      {/*
        手机断点（≤640px）的抽屉遮罩：宽屏下这个 class 靠媒体查询直接
        display:none，不占版面、不吃点击。点它 = 点空白处关抽屉，
        跟"点群即关"是同一件事的两个入口。
      */}
      {sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} />}
      <div className={`sidebar-wrap${sidebarOpen ? ' sidebar-wrap-open' : ''}`}>
        <div className="sidebar-wrap-rooms">
          <RoomList
            hiddenRoomIds={hiddenRoomIds}
            onManageMembers={(roomId) => setMemberPanelRoomId(roomId)}
            onOpenAccount={() => setAccountOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
          />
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
        {showRoom ? (
          <RoomView
            key={state.currentRoomId!}
            roomId={state.currentRoomId!}
            onOpenSidebar={() => setSidebarOpen(true)}
            sidebarBadge={sidebarBadge}
          />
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
            {currentRoomHidden ? (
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
      <ErrorBanner />
      {searchOpen && <SearchPanel onClose={() => setSearchOpen(false)} />}
      {usageOpen && <UsageDashboard onClose={() => setUsageOpen(false)} />}
      {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)} />}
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
          onClose={() => setMemberPanelRoomId(null)}
          onSelfLeave={handleSelfLeave}
        />
      )}
      </div>
    </div>
  )
}
