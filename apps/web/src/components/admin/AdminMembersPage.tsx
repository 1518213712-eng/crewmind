/*
 * 成员与邀请 —— who can get in, and what to do when someone is locked out.
 *
 * Self-hosted Crewmind has no outbound mail, so there is no "forgot password"
 * link and no email invitation. Both flows are therefore out-of-band by design:
 * an admin mints a code or a temporary password here and passes it along
 * however the team already talks. That is why both secrets are shown once, in
 * full, with a copy button — this screen IS the delivery mechanism.
 */

import React, { useCallback, useEffect, useState } from 'react'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import type { AdminUser, Invite, InviteRole } from '../../api'
import { errorText } from '../../adminApi'
import { AdminCard, AdminPageHeader, Badge, EmptyState, Field, Note, SkeletonRows, formatDateTime } from '../panelKit'
import { humanInitial } from '../../avatars'

/** 邀请码类型的展示名 —— 列表徽章与签发表单共用同一份文案，避免两处说法不一致。 */
const ROLE_LABEL: Record<InviteRole, string> = { member: '成员', admin: '管理员' }

function CopyableSecret({ label, value }: { label: string; value: string }): React.ReactElement {
  const [copied, setCopied] = useState(false)

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard is blocked on insecure origins; the text is selectable
      // anyway, so a failed copy is a minor inconvenience, not an error.
    }
  }

  return (
    <div className="ac-secret">
      <span className="ac-secret-label">{label}</span>
      <code className="ac-secret-value">{value}</code>
      <button type="button" className="ac-btn ac-btn-outline" onClick={copy}>
        {copied ? '已复制' : '复制'}
      </button>
    </div>
  )
}

function InvitesCard(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [invites, setInvites] = useState<Invite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [issueRole, setIssueRole] = useState<InviteRole>('member')
  const [freshCode, setFreshCode] = useState<{ code: string; role: InviteRole } | null>(null)
  // 删除走两段确认（armed）：第一次点武装成「确认删除」，再点才真删。
  // 只有未用码给入口 —— 用过的码是审计历史，服务端也会 400。
  const [armedCode, setArmedCode] = useState<string | null>(null)
  const [deletingCode, setDeletingCode] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!token) return
    setLoading(true)
    setError(null)
    api
      .listInvites(token)
      .then(({ invites: list }) => setInvites(list))
      .catch((err: unknown) => setError(errorText(err, '只有管理员能查看邀请码。')))
      .finally(() => setLoading(false))
  }, [token])

  useEffect(load, [load])

  async function handleIssue(): Promise<void> {
    if (!token) return
    setIssuing(true)
    setError(null)
    try {
      const { code, role } = await api.createInvite(token, issueRole)
      setFreshCode({ code, role })
      load()
    } catch (err) {
      setError(errorText(err, '只有管理员能签发邀请码。'))
    } finally {
      setIssuing(false)
    }
  }

  async function handleDelete(invite: Invite): Promise<void> {
    if (!token) return
    if (armedCode !== invite.code) {
      setArmedCode(invite.code)
      return
    }
    setArmedCode(null)
    setDeletingCode(invite.code)
    setError(null)
    try {
      await api.deleteInvite(token, invite.code)
      setInvites((prev) => prev.filter((i) => i.code !== invite.code))
      // 刚签的码要是被删了，那张「新邀请码」的成功提示也不该再挂着。
      if (freshCode?.code === invite.code) setFreshCode(null)
    } catch (err) {
      setError(errorText(err, '只有管理员能删除邀请码。'))
    } finally {
      setDeletingCode(null)
    }
  }

  return (
    <AdminCard title="邀请码" hint="注册页要一个邀请码才能建账号。一个码只能用一次，用掉之后从这个列表里消失。">
      <div className="ac-form">
        <Field label="邀请码类型" htmlFor="ac-invite-role">
          <div className="ac-segment" role="group" aria-label="邀请码类型" id="ac-invite-role">
            <button
              type="button"
              className={`ac-segment-btn${issueRole === 'member' ? ' ac-segment-btn-active' : ''}`}
              aria-pressed={issueRole === 'member'}
              onClick={() => setIssueRole('member')}
            >
              成员邀请码
            </button>
            <button
              type="button"
              className={`ac-segment-btn${issueRole === 'admin' ? ' ac-segment-btn-active' : ''}`}
              aria-pressed={issueRole === 'admin'}
              onClick={() => setIssueRole('admin')}
            >
              管理员邀请码
            </button>
          </div>
        </Field>
        {issueRole === 'admin' && (
          <Note tone="info">
            持有人使用此邀请码完成注册后，将立即获得本产品的管理员权限，且系统会自动为其创建一个以其注册用户名命名的团队空间、并将其列为该空间负责人。请确认对方身份后再签发。
          </Note>
        )}
        <div className="ac-form-actions">
          <button type="button" className="ac-btn ac-btn-primary" onClick={handleIssue} disabled={issuing}>
            {issuing ? '签发中…' : '签发新邀请码'}
          </button>
        </div>
      </div>

      {error && <Note tone="error">{error}</Note>}
      {freshCode && (
        <Note tone="success">
          <CopyableSecret label={`新${ROLE_LABEL[freshCode.role]}邀请码`} value={freshCode.code} />
          把它私下发给对方 —— 服务器不会替你发出去。
        </Note>
      )}

      {loading && <SkeletonRows rows={2} />}
      {!loading && !error && invites.length === 0 && (
        <EmptyState title="没有待用的邀请码" body="需要加人的时候签一个，用完即弃。" art='emptyNewRoom' />
      )}
      {!loading && invites.length > 0 && (
        <ul className="ac-list">
          {invites.map((invite) => (
            <li className="ac-list-row" key={invite.code}>
              <div className="ac-list-main">
                <div className="ac-list-title-line">
                  <code className="ac-secret-value">{invite.code}</code>
                  <Badge tone={invite.role === 'admin' ? 'feature' : 'neutral'}>{ROLE_LABEL[invite.role]}</Badge>
                  {invite.usedBy && <Badge tone="muted">已使用</Badge>}
                </div>
                <div className="ac-list-meta">
                  签发于 {formatDateTime(invite.createdAt)}
                  {invite.expiresAt ? ` · ${formatDateTime(invite.expiresAt)} 过期` : ' · 不过期'}
                </div>
              </div>
              {/* 用过的码是审计历史，不给删除入口（服务端同样会 400 拒绝）。 */}
              {!invite.usedBy && (
                <div className="ac-list-actions">
                  <button
                    type="button"
                    className={`ac-btn ${armedCode === invite.code ? 'ac-btn-solid' : 'ac-btn-outline ac-btn-quiet'}`}
                    onClick={() => handleDelete(invite)}
                    onBlur={() => setArmedCode((code) => (code === invite.code ? null : code))}
                    disabled={deletingCode === invite.code}
                  >
                    {deletingCode === invite.code ? '删除中…' : armedCode === invite.code ? '确认删除' : '删除'}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  )
}

function AccountsCard(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null)
  const [customPassword, setCustomPassword] = useState('')
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)
  const [issuedPassword, setIssuedPassword] = useState<{ name: string; password: string } | null>(null)
  const [resetDoneFor, setResetDoneFor] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deletedDoneFor, setDeletedDoneFor] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!token) return
    setLoading(true)
    setError(null)
    api
      .adminListUsers(token)
      .then(({ users: list }) => setUsers(list))
      .catch((err: unknown) => setError(errorText(err, '只有管理员能查看账号列表。')))
      .finally(() => setLoading(false))
  }, [token])

  useEffect(load, [load])

  function openReset(user: AdminUser): void {
    setResetTarget(user)
    setCustomPassword('')
    setResetError(null)
    setIssuedPassword(null)
    setResetDoneFor(null)
    // Only one inline panel open at a time — a reset and a delete confirm for
    // two different rows fighting for the same space would be confusing.
    setDeleteTarget(null)
    setDeleteError(null)
  }

  function openDelete(user: AdminUser): void {
    setDeleteTarget(user)
    setDeleteError(null)
    setDeletedDoneFor(null)
    setResetTarget(null)
    setResetError(null)
  }

  async function handleReset(): Promise<void> {
    if (!token || !resetTarget) return
    const custom = customPassword.trim()
    if (custom && custom.length < 8) {
      setResetError('密码至少 8 位；留空则由服务器生成一个临时密码。')
      return
    }
    setResetting(true)
    setResetError(null)
    try {
      const result = await api.adminResetPassword(token, resetTarget.id, custom || undefined)
      if (result.temporaryPassword) {
        setIssuedPassword({ name: resetTarget.name, password: result.temporaryPassword })
      } else {
        setResetDoneFor(resetTarget.name)
      }
      setResetTarget(null)
      setCustomPassword('')
      load()
    } catch (err) {
      setResetError(errorText(err, '只有管理员能重置他人密码。'))
    } finally {
      setResetting(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!token || !deleteTarget) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.adminDeleteUser(token, deleteTarget.id)
      setDeletedDoneFor(deleteTarget.name)
      setDeleteTarget(null)
      load()
    } catch (err) {
      setDeleteError(errorText(err, '只有管理员能删除成员。'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AdminCard
      title="账号"
      hint="自建部署没有找回密码邮件，所以锁在门外的同事只能由管理员在这里重置。重置会踢掉该账号的全部登录会话；删除是更重的操作，见下方成员一栏的「删除成员」。"
    >
      {error && <Note tone="error">{error}</Note>}
      {issuedPassword && (
        <Note tone="success">
          <CopyableSecret label={`${issuedPassword.name} 的临时密码`} value={issuedPassword.password} />
          只显示这一次。转交给本人，让他登录后立刻改掉。
        </Note>
      )}
      {resetDoneFor && <Note tone="success">已重置 {resetDoneFor} 的密码，他需要用新密码重新登录。</Note>}
      {deletedDoneFor && <Note tone="success">已删除 {deletedDoneFor}。这个名字现在可以被重新注册了。</Note>}

      {loading && <SkeletonRows rows={3} />}
      {!loading && !error && users.length === 0 && <Note>还没有任何账号。</Note>}

      {!loading && users.length > 0 && (
        <ul className="ac-list">
          {users.map((user) => (
            <li className="ac-list-row" key={user.id}>
              <div className="ac-list-main">
                <div className="ac-list-title-line">
                  <span className="ac-initial" aria-hidden>
                    {humanInitial(user.name)}
                  </span>
                  <span className="ac-list-title">{user.name}</span>
                  {user.isAdmin && <Badge tone="feature">管理员</Badge>}
                  {!user.hasPassword && <Badge tone="muted">未设密码</Badge>}
                  {user.id === state.user?.id && <Badge tone="muted">你自己</Badge>}
                </div>
                <div className="ac-list-meta">
                  {user.lastSeenAt ? `最近活跃 ${formatDateTime(user.lastSeenAt)}` : '尚未登录过'}
                </div>
              </div>
              <div className="ac-list-actions">
                <button type="button" className="ac-btn ac-btn-outline" onClick={() => openReset(user)}>
                  重置密码
                </button>
                {/* 管理员自己那一行不给删除入口 —— 删自己在服务端也会被 400 拒绝，这里直接不给点。 */}
                {user.id !== state.user?.id && (
                  <button type="button" className="ac-btn ac-btn-outline ac-btn-quiet" onClick={() => openDelete(user)}>
                    删除成员
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {deleteTarget && (
        <div className="ac-form ac-form-inset">
          <p className="ac-form-lede">
            确定要删除 <strong>{deleteTarget.name}</strong> 吗？他的登录会立刻失效，会被移出他所在的所有群聊。
            <strong>聊天记录、文件和用量记录会保留</strong>
            （消息仍然署他当时的名字），他的个人工作台会被归档而不是删掉。这个名字之后可以被重新注册，但会是一个全新的账号。
          </p>
          {deleteError && <Note tone="error">{deleteError}</Note>}
          <div className="ac-form-actions">
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => {
                setDeleteTarget(null)
                setDeleteError(null)
              }}
              disabled={deleting}
            >
              取消
            </button>
            <button type="button" className="ac-btn ac-btn-solid" onClick={handleDelete} disabled={deleting}>
              {deleting ? '删除中…' : '确认删除'}
            </button>
          </div>
        </div>
      )}

      {resetTarget && (
        <div className="ac-form ac-form-inset">
          <p className="ac-form-lede">
            正在重置 <strong>{resetTarget.name}</strong> 的密码。他当前所有设备上的登录都会失效，需要用新密码重新登录。
          </p>
          <Field
            label="新密码"
            htmlFor="ac-reset-pw"
            hint="留空则由服务器生成一个临时密码，生成后在这里显示一次。"
            error={resetError}
          >
            <input
              id="ac-reset-pw"
              className="ac-input"
              type="text"
              autoComplete="off"
              value={customPassword}
              onChange={(e) => setCustomPassword(e.target.value)}
              placeholder="留空 = 自动生成"
              maxLength={200}
            />
          </Field>
          <div className="ac-form-actions">
            <button type="button" className="ac-btn ac-btn-outline" onClick={() => setResetTarget(null)}>
              取消
            </button>
            <button type="button" className="ac-btn ac-btn-solid" onClick={handleReset} disabled={resetting}>
              {resetting ? '重置中…' : '确认重置'}
            </button>
          </div>
        </div>
      )}
    </AdminCard>
  )
}

export default function AdminMembersPage(): React.ReactElement {
  return (
    <>
      <AdminPageHeader
        title="成员与邀请"
        lede="谁能进这台服务器，由邀请码决定；谁进不去了，由你在这里救。两样东西都得你自己送到人手里 —— 自建部署不会替你发邮件。"
      />
      <InvitesCard />
      <AccountsCard />
    </>
  )
}
