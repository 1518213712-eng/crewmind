import React from 'react'
import type { ChatMessage } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { formatClock } from '../utils/format'

export default function ChatMessageBubble({ message }: { message: ChatMessage }): React.ReactElement {
  const { state } = useApp()

  if (message.kind === 'system') {
    return (
      <div className="msg-row msg-row-system">
        <div className="msg-system">{message.text}</div>
      </div>
    )
  }

  const isOwn = message.kind === 'user' && message.senderId === state.user?.id
  const isAgent = message.kind === 'agent'

  return (
    <div className={`msg-row${isOwn ? ' msg-row-own' : ''}`}>
      <div className={`msg-group${isOwn ? ' msg-group-own' : ''}`}>
        {!isOwn && (
          <div className="msg-sender">
            {isAgent && <span className="msg-agent-badge">AGENT</span>}
            {message.senderName}
          </div>
        )}
        <div className={`msg-bubble${isOwn ? ' msg-bubble-own' : ''}${isAgent ? ' msg-bubble-agent' : ''}`}>
          <div className="msg-text">{message.text}</div>
        </div>
        <div className="msg-time">{formatClock(message.createdAt)}</div>
      </div>
    </div>
  )
}
