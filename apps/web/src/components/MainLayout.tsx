import React, { useEffect, useState } from 'react'
import { useApp } from '../store/AppContext'
import ConflictDialog from './ConflictDialog'
import RoomList from './RoomList'
import RoomView from './RoomView'
import ErrorBanner from './ErrorBanner'
import UsageDashboard from './UsageDashboard'
import MemberPanel from './MemberPanel'
import AccountPanel from './AccountPanel'
import SearchPanel from './SearchPanel'
import { IconGauge, IconSearch, IconUsers } from './Icons'
import { IconAdmin } from './admin/icons'
import { goToAdmin } from './admin/adminRoute'
import { ART, MOTION } from '../avatars'
import AmbientVideo from './AmbientMedia'
import '../styles/layout.css'
import '../styles/searchPanel.css'

export default function MainLayout(): React.ReactElement {
  const { state } = useApp()
  const [usageOpen, setUsageOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [memberPanelRoomId, setMemberPanelRoomId] = useState<string | null>(null)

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

  return (
    <div className="app-shell">
      {/* Mounted above the room so a conflict raised in one room survives
          switching to another — RoomView remounts per room, which would reset
          the dialog's paused countdown and let the prompt time out unseen. */}
      <ConflictDialog />
      <div className="sidebar-wrap">
        <div className="sidebar-wrap-rooms">
          <RoomList hiddenRoomIds={hiddenRoomIds} onManageMembers={(roomId) => setMemberPanelRoomId(roomId)} />
        </div>
        {/* 深色反转带：聊天侧唯一一处 #141413 面，把侧栏收口，
            也把"工具"和"对话"在视觉上分成两个世界。
            这里只放跟本人有关的东西 —— 搜索、用量、账号；服务器配置全部
            收进「管理后台」那一个入口，非管理员根本看不到它。 */}
        <nav className="sidebar-tools">
          <button className="sidebar-tool-btn" onClick={() => setSearchOpen(true)}>
            <IconSearch size={15} />
            搜索
            <kbd className="sidebar-tool-kbd">⌘K</kbd>
          </button>
          <button className="sidebar-tool-btn" onClick={() => setUsageOpen(true)}>
            <IconGauge size={15} />
            用量
          </button>
          <button className="sidebar-tool-btn" onClick={() => setAccountOpen(true)}>
            <IconUsers size={15} />
            账号设置
          </button>
          {state.isAdmin && (
            <button className="sidebar-tool-btn sidebar-tool-btn-admin" onClick={() => goToAdmin()}>
              <IconAdmin size={15} />
              管理后台
            </button>
          )}
        </nav>
      </div>
      <main className="app-main">
        {showRoom ? (
          <RoomView key={state.currentRoomId!} roomId={state.currentRoomId!} />
        ) : (
          <div className="app-empty">
            {/*
              空态是这个界面停留时间最长的一屏（还没选群的时候），
              所以它值得一段会呼吸的画面：放大镜下细尘缓慢浮动，6 秒循环。
              画幅 1:1，框是 16:9，用 object-fit: cover 裁 —— 氛围镜头怎么裁都成立。
              poster / reduced-motion 替身是原来那张 empty-room（正好 16:9，
              退化时版面纹丝不动）。见 AmbientMedia.tsx 的四条视频规则。
            */}
            <figure className="app-empty-figure">
              <div className="app-empty-plate">
                <AmbientVideo className="app-empty-media" src={MOTION.empty} poster={ART.emptyRoom} />
              </div>
            </figure>
            {/* 装饰花纹：这一屏唯一的一处点缀，在图版与标题之间当分隔 */}
            <img className="cm-ornament" src={ART.ornamentDivider} alt="" aria-hidden />
            {currentRoomHidden ? (
              <>
                <h2 className="app-empty-title">你已退出该群聊</h2>
                <p className="app-empty-subtitle">在左侧选择其他群聊，或新建一个继续协作。</p>
              </>
            ) : (
              <>
                <h2 className="app-empty-title">选择一个群聊</h2>
                <p className="app-empty-subtitle">
                  每个项目一个群。在群里 <code>@agent</code> 就能指挥服务器上的 agent 干活，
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
      {memberPanelRoomId && (
        <MemberPanel
          roomId={memberPanelRoomId}
          onClose={() => setMemberPanelRoomId(null)}
          onSelfLeave={handleSelfLeave}
        />
      )}
    </div>
  )
}
