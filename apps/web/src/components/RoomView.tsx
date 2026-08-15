import React, { useMemo, useState } from 'react'
import { useApp, useRoomData } from '../store/AppContext'
import { buildTimeline } from '../utils/timeline'
import Timeline from './Timeline'
import Composer from './Composer'
import FilesPanel from './FilesPanel'
import '../styles/room.css'

export default function RoomView({ roomId }: { roomId: string }): React.ReactElement {
  const { state } = useApp()
  const roomData = useRoomData(roomId)
  const room = state.rooms.find((r) => r.id === roomId)
  const [filesOpen, setFilesOpen] = useState(false)

  const timeline = useMemo(
    () => buildTimeline(roomData.messages, roomData.events),
    [roomData.messages, roomData.events],
  )

  return (
    <div className="room-view">
      <header className="room-header">
        <div className="room-header-title">
          <h2 className="room-header-name">{room?.name ?? '群聊'}</h2>
          <span className="room-header-presence">{roomData.presence.length} 人在线</span>
        </div>
        <button
          className={`room-files-toggle${filesOpen ? ' room-files-toggle-active' : ''}`}
          onClick={() => setFilesOpen((v) => !v)}
        >
          文件
        </button>
      </header>
      <div className="room-body">
        <div className="room-main">
          <Timeline items={timeline} />
          <Composer />
        </div>
        {filesOpen && <FilesPanel roomId={roomId} onClose={() => setFilesOpen(false)} />}
      </div>
    </div>
  )
}
