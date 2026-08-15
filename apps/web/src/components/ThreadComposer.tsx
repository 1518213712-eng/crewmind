import React, { useState } from 'react'
import type { ChatMessage } from '@shared/protocol'
import { AGENT_SENDER_ID } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { formatClock } from '../utils/format'
import '../styles/taskCard.css'

const MAX_THREAD_TEXTAREA_HEIGHT = 96

/**
 * Renders a task's thread — every ChatMessage addressed to it via threadId —
 * plus a small reply box for adding another instruction to the same task.
 * This is where "several people commanding one agent" becomes visible: each
 * line is attributed to whoever sent it, separate from the room's main flow.
 */
export default function ThreadComposer({ taskId, messages }: { taskId: string; messages: ChatMessage[] }): React.ReactElement {
  const { actions } = useApp()
  const [replyOpen, setReplyOpen] = useState(false)
  const [text, setText] = useState('')

  function handleSend(): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed, taskId)
    setText('')
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  function handleInput(e: React.ChangeEvent<HTMLTextAreaElement>): void {
    setText(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_THREAD_TEXTAREA_HEIGHT)}px`
  }

  return (
    <div className="task-thread">
      {messages.length > 0 && (
        <div className="task-thread-messages">
          {messages.map((m) => {
            const isAgent = m.kind === 'agent' || m.senderId === AGENT_SENDER_ID
            const isSystem = m.kind === 'system'
            return (
              <div
                className={`task-thread-message${isAgent ? ' task-thread-message-agent' : ''}${isSystem ? ' task-thread-message-system' : ''}`}
                key={m.id}
              >
                {!isSystem && <span className="task-thread-sender">{m.senderName}</span>}
                <span className="task-thread-text">{m.text}</span>
                <span className="task-thread-time">{formatClock(m.createdAt)}</span>
              </div>
            )
          })}
        </div>
      )}

      {replyOpen ? (
        <div className="task-thread-composer">
          <textarea
            className="task-thread-input"
            placeholder="在这个任务里回复，Enter 发送，Shift+Enter 换行"
            value={text}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            rows={1}
            autoFocus
          />
          <button type="button" className="task-thread-send" onClick={handleSend} disabled={!text.trim()}>
            发送
          </button>
        </div>
      ) : (
        <button type="button" className="task-thread-toggle" onClick={() => setReplyOpen(true)}>
          回复
        </button>
      )}
    </div>
  )
}
