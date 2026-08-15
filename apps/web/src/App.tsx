import React from 'react'
import { useApp } from './store/AppContext'
import JoinPage from './components/JoinPage'
import MainLayout from './components/MainLayout'

export default function App(): React.ReactElement {
  const { state } = useApp()

  if (state.authStatus === 'unauthenticated') {
    return <JoinPage />
  }

  // 'restoring' renders the main layout optimistically using the cached
  // user; if the token turns out to be invalid the store bounces us back
  // to 'unauthenticated' once the server rejects the ws auth frame.
  return <MainLayout />
}
