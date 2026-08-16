/*
 * 管理员 sudo 门 —— a fresh password prompt between the sidebar's「管理后台」
 * button and actually landing in `#/admin`.
 *
 * See protocol.ts, "admin sudo gate" (决策 2026-08-16): this is UX friction
 * against an unlocked screen, not a new security boundary — every real admin
 * endpoint is still gated on `isAdmin` regardless of whether this ever ran.
 * The pass is remembered in sessionStorage for 15 minutes so re-entering the
 * console repeatedly in one sitting doesn't re-ask every time; sessionStorage
 * (not a plain in-memory variable) is the deliberate choice here because it
 * also survives a page reload within the same tab, which reads as more
 * "remembered for a while" than "reset by an accidental refresh" — closing
 * the tab clears it either way. Reuses the same small-overlay-form shell as
 * AccountPanel.tsx (`ap-*` classes, DESIGN.md §6.3) rather than inventing a
 * second modal language for what is functionally the same kind of panel.
 */

import React, { useEffect, useRef, useState } from 'react'
import * as api from '../api'
import { ApiError } from '../api'
import { useApp } from '../store/AppContext'
import { IconClose } from './Icons'
import '../styles/accountPanel.css'

const SUDO_STORAGE_KEY = 'crewmind:adminSudoAt'
const SUDO_WINDOW_MS = 15 * 60_000

/** True when this tab already passed the password gate within the last 15 minutes. */
export function hasRecentAdminSudo(): boolean {
  try {
    const raw = window.sessionStorage.getItem(SUDO_STORAGE_KEY)
    if (!raw) return false
    const at = Number(raw)
    if (!Number.isFinite(at)) return false
    return Date.now() - at < SUDO_WINDOW_MS
  } catch {
    // sessionStorage can throw in locked-down contexts (private browsing
    // quirks, etc.) — fail closed and just ask again.
    return false
  }
}

function markAdminSudo(): void {
  try {
    window.sessionStorage.setItem(SUDO_STORAGE_KEY, String(Date.now()))
  } catch {
    // Best effort: if it can't be remembered, the user is just asked again
    // next time, which is safe, only mildly annoying.
  }
}

export default function AdminSudoGate({
  onClose,
  onVerified,
}: {
  onClose: () => void
  onVerified: () => void
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token || !password || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.verifyPassword(token, password)
      markAdminSudo()
      onVerified()
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError(err.message)
      } else {
        setError('密码不正确')
      }
      setPassword('')
      inputRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  return (
    <div className="ap-overlay" onClick={handleOverlayClick}>
      <div className="ap-panel" role="dialog" aria-modal="true" aria-label="进入管理后台">
        <header className="ap-header">
          <div className="ap-identity">
            <h2 className="ap-title">进入管理后台</h2>
            <p className="ap-subtitle">需要确认密码</p>
          </div>
          <button type="button" className="ap-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>
        <form className="ap-body" onSubmit={handleSubmit}>
          <p className="ap-lede">再输一次你自己的密码才能进管理后台，防止离开电脑时被人顺手打开。15 分钟内不会重复问。</p>
          <label className="ap-field">
            <span className="ap-label">密码</span>
            <input
              ref={inputRef}
              className="ap-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              maxLength={200}
            />
          </label>
          {error && <p className="ap-error">{error}</p>}
          <div className="ap-actions">
            <button className="ap-submit" type="submit" disabled={!password || busy}>
              {busy ? '验证中…' : '确认'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
