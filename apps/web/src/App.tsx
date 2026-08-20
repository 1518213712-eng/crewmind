import React, { useEffect } from 'react'
import { useApp } from './store/AppContext'
import JoinPage from './components/JoinPage'
import MainLayout from './components/MainLayout'
import ServerDownScreen from './components/ServerDownScreen'
import AdminConsole from './components/admin/AdminConsole'
import { isAdminHash, useHash } from './components/admin/adminRoute'

/*
 * 全局自定义右键（2026-08-16）：应用外壳内一律不出现浏览器原生右键菜单。
 * 需要右键操作的地方（群行、已归档行、消息行）各自在自己的 onContextMenu
 * 里 preventDefault 并弹出自己的 PortalMenu；这里兜底其余空白处——安静地
 * 什么都不弹，而不是让系统菜单漏出来。
 *
 * 例外：input / textarea / [contenteditable] 内保留原生右键（复制粘贴靠它）。
 * 挂在 document 而不是某个 shell 节点上，是因为 .app-shell 和 .ac-shell
 * 是两个互斥渲染的兄弟节点（见下面的路由），单个监听器覆盖两边最简单。
 */
function useGlobalContextMenuGuard(): void {
  useEffect(() => {
    function onContextMenu(e: MouseEvent): void {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      if (target.closest('.app-shell, .ac-shell')) {
        e.preventDefault()
      }
    }
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [])
}

export default function App(): React.ReactElement {
  const { state } = useApp()
  const hash = useHash()
  useGlobalContextMenuGuard()

  // Server unreachable during boot (cached-session restore, or a fresh
  // client's first request) — see AppContext.tsx's `serverDown`. Checked
  // before everything else since this can happen while authStatus is either
  // 'restoring' or 'unauthenticated'; it never fires once authenticated, so
  // it can never pre-empt an established session (that's the ws reconnect
  // banner's job instead — untouched here).
  if (state.serverDown) {
    return <ServerDownScreen />
  }

  if (state.authStatus === 'unauthenticated') {
    return <JoinPage />
  }

  // Crewmind has two surfaces, not one screen with modals: the chat app members
  // live in, and the admin console whoever runs the server lives in. They are
  // peers here rather than nested, so the console keeps its own URL, its own
  // nav and its own scroll — and can be lifted into a native client later
  // without unpicking it from the chat UI. The console itself enforces the
  // `isAdmin` gate; routing to it is not the same as being allowed in.
  if (isAdminHash(hash)) {
    return <AdminConsole />
  }

  // 'restoring' renders the main layout optimistically using the cached
  // user; if the token turns out to be invalid the store bounces us back
  // to 'unauthenticated' once the server rejects the ws auth frame.
  return <MainLayout />
}
