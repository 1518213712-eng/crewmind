import React, { useEffect, useRef, useState } from 'react'
import { AGENT_MENTION } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import '../styles/composer.css'

const MAX_TEXTAREA_HEIGHT = 160

export default function Composer(): React.ReactElement {
  const { actions } = useApp()
  const [text, setText] = useState('')
  const [uploading, setUploading] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }, [text])

  function handleSend(): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed)
    setText('')
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  function insertAgentMention(): void {
    const mentionPrefix = `${AGENT_MENTION} `
    setText((prev) => (prev.startsWith(mentionPrefix) ? prev : `${mentionPrefix}${prev}`))
    textareaRef.current?.focus()
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      await actions.uploadFile(file)
    } catch {
      // upload failures surface via the global error banner path in the store
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="composer">
      <div className="composer-toolbar">
        <button type="button" className="composer-mention-btn" onClick={insertAgentMention} title="提及 agent">
          @agent
        </button>
        <button
          type="button"
          className="composer-upload-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          title="上传文件"
        >
          {uploading ? '上传中…' : '📎 文件'}
        </button>
        <input ref={fileInputRef} type="file" className="composer-file-input" onChange={handleFileChange} />
      </div>
      <div className="composer-input-row">
        <textarea
          ref={textareaRef}
          className="composer-textarea"
          placeholder="输入消息，Enter 发送，Shift+Enter 换行"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
        />
        <button className="composer-send-btn" onClick={handleSend} disabled={!text.trim()}>
          发送
        </button>
      </div>
    </div>
  )
}
