import React from 'react'
import { useApp } from './store/AppContext'
import JoinPage from './components/JoinPage'
import MainLayout from './components/MainLayout'
import AdminConsole from './components/admin/AdminConsole'
import { isAdminHash, useHash } from './components/admin/adminRoute'

export default function App(): React.ReactElement {
  const { state } = useApp()
  const hash = useHash()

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
