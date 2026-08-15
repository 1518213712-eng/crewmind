import React from 'react'
import { useApp } from '../store/AppContext'
import RoomList from './RoomList'
import RoomView from './RoomView'
import ErrorBanner from './ErrorBanner'
import '../styles/layout.css'

export default function MainLayout(): React.ReactElement {
  const { state } = useApp()

  return (
    <div className="app-shell">
      <RoomList />
      <main className="app-main">
        {state.currentRoomId ? (
          <RoomView key={state.currentRoomId} roomId={state.currentRoomId} />
        ) : (
          <div className="app-empty">
            <div className="app-empty-title">选择一个群聊</div>
            <div className="app-empty-subtitle">或在左侧新建一个群聊，开始与团队和 agent 协作</div>
          </div>
        )}
      </main>
      <ErrorBanner />
    </div>
  )
}
