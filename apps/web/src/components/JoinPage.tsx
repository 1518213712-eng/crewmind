import React, { useState } from 'react'
import { useApp } from '../store/AppContext'
import '../styles/join.css'

export default function JoinPage(): React.ReactElement {
  const { actions } = useApp()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await actions.login(name)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加入失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="join-page">
      <form className="join-card" onSubmit={handleSubmit}>
        <div className="join-mark">Crewmind</div>
        <h1 className="join-title">加入团队工作台</h1>
        <p className="join-subtitle">输入昵称，开始与团队和 agent 一起工作</p>
        <input
          className="join-input"
          type="text"
          placeholder="你的昵称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          maxLength={40}
        />
        {error && <div className="join-error">{error}</div>}
        <button className="join-submit" type="submit" disabled={busy || !name.trim()}>
          {busy ? '加入中…' : '加入'}
        </button>
      </form>
    </div>
  )
}
