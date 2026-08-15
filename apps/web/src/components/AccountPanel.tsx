/*
 * 账号设置 —— the personal half of account management.
 *
 * Deliberately still a small overlay on the chat side rather than a page in the
 * admin console: changing your own password is something every member does and
 * no member needs a whole screen for. The ADMIN half — resetting somebody
 * else's password, minting invite codes — moved into the console's 成员与邀请
 * page, so the two never get confused for each other again.
 *
 * There is no "forgot password" flow to link to: a self-hosted server sends no
 * mail. Anyone locked out has to ask an admin, and that is what the footnote
 * says instead of a dead link.
 */

import React, { useEffect, useState } from 'react'
import * as api from '../api'
import { useApp } from '../store/AppContext'
import { IconClose } from './Icons'
import { humanInitial } from '../avatars'
import '../styles/accountPanel.css'

export default function AccountPanel({ onClose }: { onClose: () => void }): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const mismatch = newPassword.length > 0 && confirmPassword.length > 0 && newPassword !== confirmPassword
  const canSubmit =
    !!token && currentPassword.length > 0 && newPassword.length >= 8 && newPassword === confirmPassword && !busy

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token || !canSubmit) return
    setBusy(true)
    setError(null)
    try {
      await api.changePassword(token, currentPassword, newPassword)
      setSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  return (
    <div className="ap-overlay" onClick={handleOverlayClick}>
      <div className="ap-panel" role="dialog" aria-modal="true" aria-label="账号设置">
        <header className="ap-header">
          <span className="ap-avatar" aria-hidden>
            {humanInitial(state.user?.name ?? '')}
          </span>
          <div className="ap-identity">
            <h2 className="ap-title">{state.user?.name ?? '账号设置'}</h2>
            <p className="ap-subtitle">{state.isAdmin ? '管理员' : '成员'}</p>
          </div>
          <button type="button" className="ap-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        {success ? (
          <div className="ap-body">
            <p className="ap-success">已修改密码。你在其他设备上的登录已经失效，需要重新登录。</p>
            <div className="ap-actions">
              <button type="button" className="ap-submit" onClick={onClose}>
                完成
              </button>
            </div>
          </div>
        ) : (
          <form className="ap-body" onSubmit={handleSubmit}>
            <p className="ap-lede">
              改完之后，除了当前这台设备，其他地方的登录都会被踢掉。
            </p>

            <label className="ap-field">
              <span className="ap-label">当前密码</span>
              <input
                className="ap-input"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                maxLength={200}
              />
            </label>

            <label className="ap-field">
              <span className="ap-label">新密码</span>
              <input
                className="ap-input"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="至少 8 位"
                maxLength={200}
              />
            </label>

            <label className="ap-field">
              <span className="ap-label">确认新密码</span>
              <input
                className="ap-input"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                maxLength={200}
              />
            </label>

            {mismatch && <p className="ap-hint-error">两次输入的新密码不一致</p>}
            {error && <p className="ap-error">{error}</p>}

            <div className="ap-actions">
              <button className="ap-submit" type="submit" disabled={!canSubmit}>
                {busy ? '提交中…' : '确认修改'}
              </button>
            </div>

            <p className="ap-footnote">
              忘了当前密码就没法在这里改 —— 自建部署不会发找回邮件，找一位管理员在管理后台里给你重置。
            </p>
          </form>
        )}
      </div>
    </div>
  )
}
