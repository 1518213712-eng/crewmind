import React, { useState } from 'react'
import { useApp } from '../store/AppContext'
import '../styles/sidebar.css'

export default function RoomList(): React.ReactElement {
  const { state, actions } = useApp()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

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

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-user">
          <div className="sidebar-avatar">{state.user?.name?.slice(0, 1).toUpperCase() ?? '?'}</div>
          <div className="sidebar-user-info">
            <div className="sidebar-user-name">{state.user?.name ?? '未登录'}</div>
            <div className={`sidebar-status sidebar-status-${state.wsStatus}`}>
              <span className="sidebar-status-dot" />
              {statusLabel[state.wsStatus] ?? state.wsStatus}
            </div>
          </div>
        </div>
        <button className="sidebar-logout" onClick={actions.logout} title="退出登录">
          退出
        </button>
      </div>

      <div className="sidebar-rooms-header">
        <span>群聊</span>
        <button className="sidebar-new-room-btn" onClick={() => setCreating((v) => !v)} aria-label="新建群">
          +
        </button>
      </div>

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

      <div className="sidebar-room-list">
        {state.roomsLoaded && state.rooms.length === 0 && <div className="sidebar-empty">还没有群聊，点击右上角 + 创建</div>}
        {state.rooms.map((room) => (
          <button
            key={room.id}
            className={`sidebar-room-item${room.id === state.currentRoomId ? ' sidebar-room-item-active' : ''}`}
            onClick={() => actions.selectRoom(room.id)}
          >
            <span className="sidebar-room-name">{room.name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
