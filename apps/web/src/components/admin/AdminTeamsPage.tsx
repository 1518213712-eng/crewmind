/*
 * 团队空间 —— which model sources belong to which team (2026-08-22, see
 * protocol.ts's "Teams — 团队空间" section for the full contract).
 *
 * A team changes nothing about who can see a room; it only scopes which
 * providers a room may pick a model from (Provider.teamId / Room.teamId).
 * This page owns the team roster (create/rename/delete a space, add/remove
 * members) and is the read side of the room-facing half ("团队归属" itself
 * lives in 群设置, MemberPanel.tsx). It does NOT own provider scope
 * assignment — that field can only be set through the owner console's
 * 「订阅」页签 (routes/owner.ts's POST/PATCH /api/owner/providers), a
 * deliberate, server-enforced boundary: this door's POST/PATCH
 * /api/providers never parses `teamId` at all (see
 * apps/server/src/routes/providers.ts's parseNewProviderInput /
 * parseProviderPatch and their doc comments — "teamId 是唯一只有[owner]这道
 * 门能设的字段"). This page can only show which providers already belong to
 * a team, never move one in or out.
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { Provider, Team } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import type { AdminUser } from '../../api'
import { errorText } from '../../adminApi'
import { AdminCard, AdminPageHeader, Badge, EmptyState, Field, Note, SkeletonRows } from '../panelKit'
import { humanInitial } from '../../avatars'

type PanelMode = 'members' | 'rename' | 'delete'

export default function AdminTeamsPage(): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // 全服务器用户列表——加成员的候选池，也用来把 adminUserId / memberIds
  // 解析成人话名字。跟 AdminMembersPage 的 AccountsCard 同一个数据源。
  const [users, setUsers] = useState<AdminUser[]>([])
  const [usersLoaded, setUsersLoaded] = useState(false)

  // 每行同一时间只开一块面板（成员管理 / 重命名 / 删除确认），跟
  // AdminMembersPage.AccountsCard 的 resetTarget/deleteTarget 同一个约定。
  const [panelTeamId, setPanelTeamId] = useState<string | null>(null)
  const [panelMode, setPanelMode] = useState<PanelMode | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const [renameDraft, setRenameDraft] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  const [deleteNameInput, setDeleteNameInput] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const [memberSearch, setMemberSearch] = useState('')
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null)
  const [memberError, setMemberError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all([actions.loadTeams(), actions.loadProviders()])
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(errorText(err, '只有管理员能查看团队空间。'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    api
      .adminListUsers(token)
      .then(({ users: list }) => {
        if (!cancelled) setUsers(list)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setUsersLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const userMap = useMemo(() => {
    const m = new Map<string, AdminUser>()
    for (const u of users) m.set(u.id, u)
    return m
  }, [users])

  const providersByTeam = useMemo(() => {
    const m = new Map<string, Provider[]>()
    for (const p of state.providers) {
      if (!p.teamId) continue
      const list = m.get(p.teamId) ?? []
      list.push(p)
      m.set(p.teamId, list)
    }
    return m
  }, [state.providers])

  function closePanel(): void {
    setPanelTeamId(null)
    setPanelMode(null)
  }

  function openPanel(team: Team, mode: PanelMode): void {
    setPanelTeamId(team.id)
    setPanelMode(mode)
    setMemberSearch('')
    setMemberError(null)
    setRenameDraft(team.name)
    setRenameError(null)
    setDeleteNameInput('')
    setDeleteError(null)
  }

  async function handleCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    const name = newName.trim()
    if (!name) {
      setCreateError('名称不能为空')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      await actions.createTeam(name)
      setCreateOpen(false)
      setNewName('')
    } catch (err) {
      setCreateError(errorText(err, '只有管理员能新建团队。'))
    } finally {
      setCreating(false)
    }
  }

  async function handleRename(team: Team): Promise<void> {
    const name = renameDraft.trim()
    if (!name) {
      setRenameError('名称不能为空')
      return
    }
    if (name === team.name) {
      closePanel()
      return
    }
    setRenaming(true)
    setRenameError(null)
    try {
      await actions.renameTeam(team.id, name)
      closePanel()
    } catch (err) {
      setRenameError(errorText(err, '只有管理员能重命名团队。'))
    } finally {
      setRenaming(false)
    }
  }

  async function handleDelete(team: Team): Promise<void> {
    setDeleting(true)
    setDeleteError(null)
    try {
      await actions.deleteTeam(team.id)
      closePanel()
    } catch (err) {
      setDeleteError(errorText(err, '只有管理员能删除团队。'))
    } finally {
      setDeleting(false)
    }
  }

  async function handleAddMember(team: Team, userId: string): Promise<void> {
    setPendingMemberId(userId)
    setMemberError(null)
    try {
      await actions.addTeamMember(team.id, userId)
    } catch (err) {
      setMemberError(errorText(err, '只有管理员能管理团队成员。'))
    } finally {
      setPendingMemberId(null)
    }
  }

  async function handleRemoveMember(team: Team, userId: string): Promise<void> {
    setPendingMemberId(userId)
    setMemberError(null)
    try {
      await actions.removeTeamMember(team.id, userId)
    } catch (err) {
      setMemberError(errorText(err, '只有管理员能管理团队成员。'))
    } finally {
      setPendingMemberId(null)
    }
  }

  const teams = state.teams

  return (
    <>
      <AdminPageHeader
        title="团队空间"
        lede="团队圈定的是模型来源的作用域，不是谁能看见哪个群——把哪些成员划进同一个团队，这个团队的专属供应商就只对他们名下的群可见。供应商本身怎么配、怎么把某个供应商划给某个团队，在总控台「订阅」页签完成；这里管的是团队本身：建它、改名、拉人、解散。"
        actions={
          !createOpen && (
            <button type="button" className="ac-btn ac-btn-solid" onClick={() => setCreateOpen(true)}>
              新建团队
            </button>
          )
        }
      />

      {loadError && <Note tone="error">{loadError}</Note>}

      {createOpen && (
        <AdminCard title="新建团队">
          <form className="ac-form" onSubmit={handleCreate}>
            <Field label="名称" htmlFor="ac-team-new-name" error={createError}>
              <input
                id="ac-team-new-name"
                className="ac-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例如：增长组"
                maxLength={80}
                autoFocus
              />
            </Field>
            <p className="ac-form-lede">
              你（{state.user?.name ?? '当前管理员'}）会被记为这个空间的负责管理员，并自动成为第一位成员。
            </p>
            <div className="ac-form-actions">
              <button
                type="button"
                className="ac-btn ac-btn-outline"
                onClick={() => {
                  setCreateOpen(false)
                  setNewName('')
                  setCreateError(null)
                }}
                disabled={creating}
              >
                取消
              </button>
              <button type="submit" className="ac-btn ac-btn-primary" disabled={creating}>
                {creating ? '创建中…' : '创建'}
              </button>
            </div>
          </form>
        </AdminCard>
      )}

      <AdminCard title="团队">
        {loading && <SkeletonRows rows={3} />}
        {!loading && teams.length === 0 && (
          <EmptyState
            title="还没有任何团队"
            body="新建一个团队，把成员划进去，再去总控台「订阅」页签为它配一份专属供应商。"
            art="emptyFolder"
          />
        )}
        {!loading && teams.length > 0 && (
          <ul className="ac-list">
            {teams.map((team) => {
              const admin = userMap.get(team.adminUserId)
              const teamProviders = providersByTeam.get(team.id) ?? []
              const panelOpen = panelTeamId === team.id ? panelMode : null
              const candidates = users
                .filter((u) => !team.memberIds.includes(u.id))
                .filter((u) => !memberSearch.trim() || u.name.toLowerCase().includes(memberSearch.trim().toLowerCase()))

              return (
                <React.Fragment key={team.id}>
                  <li className="ac-list-row">
                    <div className="ac-list-main">
                      <div className="ac-list-title-line">
                        <span className="ac-list-title">{team.name}</span>
                        <Badge tone="neutral">{team.memberIds.length} 名成员</Badge>
                      </div>
                      <div className="ac-list-meta">
                        负责管理员：{admin?.name ?? '（未知账号）'}
                        {teamProviders.length > 0 && ` · ${teamProviders.length} 个专属供应商`}
                      </div>
                    </div>

                    <div className="ac-list-actions">
                      <button
                        type="button"
                        className={`ac-btn ${panelOpen === 'members' ? 'ac-btn-solid' : 'ac-btn-outline'}`}
                        onClick={() => (panelOpen === 'members' ? closePanel() : openPanel(team, 'members'))}
                      >
                        {panelOpen === 'members' ? '收起' : '管理成员'}
                      </button>
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline"
                        onClick={() => (panelOpen === 'rename' ? closePanel() : openPanel(team, 'rename'))}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline ac-btn-quiet"
                        onClick={() => (panelOpen === 'delete' ? closePanel() : openPanel(team, 'delete'))}
                      >
                        删除
                      </button>
                    </div>
                  </li>

                  {panelOpen === 'rename' && (
                    <li className="ac-list-row ac-list-row-editing">
                      <div className="ac-form ac-form-inset">
                        <Field label="新名称" htmlFor={`ac-team-rename-${team.id}`} error={renameError}>
                          <input
                            id={`ac-team-rename-${team.id}`}
                            className="ac-input"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            maxLength={80}
                            autoFocus
                          />
                        </Field>
                        <div className="ac-form-actions">
                          <button type="button" className="ac-btn ac-btn-outline" onClick={closePanel} disabled={renaming}>
                            取消
                          </button>
                          <button
                            type="button"
                            className="ac-btn ac-btn-primary"
                            onClick={() => handleRename(team)}
                            disabled={renaming}
                          >
                            {renaming ? '保存中…' : '保存'}
                          </button>
                        </div>
                      </div>
                    </li>
                  )}

                  {panelOpen === 'delete' && (
                    <li className="ac-list-row ac-list-row-editing">
                      <div className="ac-form ac-form-inset">
                        <p className="ac-form-lede">
                          <strong>这个操作不可恢复。</strong>
                          「{team.name}」名下的专属供应商配置会被一并永久删除（不会升格为全局共享——那等于把这个团队的私有密钥泄给全服务器）；
                          归属这个团队的群会清空归属，回落到只能用全局共享的供应商。群本身、群里的聊天记录和文件都不受影响。
                        </p>
                        <Field label={`请输入团队名「${team.name}」以确认`} htmlFor={`ac-team-delete-${team.id}`}>
                          <input
                            id={`ac-team-delete-${team.id}`}
                            className="ac-input"
                            value={deleteNameInput}
                            onChange={(e) => setDeleteNameInput(e.target.value)}
                            placeholder={team.name}
                            autoFocus
                          />
                        </Field>
                        {deleteError && <Note tone="error">{deleteError}</Note>}
                        <div className="ac-form-actions">
                          <button type="button" className="ac-btn ac-btn-outline" onClick={closePanel} disabled={deleting}>
                            取消
                          </button>
                          <button
                            type="button"
                            className="ac-btn ac-btn-solid"
                            onClick={() => handleDelete(team)}
                            disabled={deleting || deleteNameInput !== team.name}
                          >
                            {deleting ? '删除中…' : '彻底删除'}
                          </button>
                        </div>
                      </div>
                    </li>
                  )}

                  {panelOpen === 'members' && (
                    <li className="ac-list-row ac-list-row-editing">
                      <div className="ac-form ac-form-inset">
                        {memberError && <Note tone="error">{memberError}</Note>}

                        <div className="ac-team-detail-section">
                          <div className="cm-label ac-team-detail-title">成员（{team.memberIds.length}）</div>
                          {team.memberIds.map((id) => {
                            const u = userMap.get(id)
                            const busy = pendingMemberId === id
                            const isSoleMember = team.memberIds.length === 1
                            return (
                              <div className="ac-team-member-row" key={id}>
                                <div className="ac-team-member-main">
                                  <span className="ac-initial" aria-hidden>
                                    {humanInitial(u?.name ?? '?')}
                                  </span>
                                  <span className="ac-list-title">{u?.name ?? id}</span>
                                  {id === team.adminUserId && <Badge tone="feature">负责管理员</Badge>}
                                </div>
                                <button
                                  type="button"
                                  className="ac-btn ac-btn-outline ac-btn-quiet"
                                  onClick={() => handleRemoveMember(team, id)}
                                  disabled={busy || isSoleMember}
                                  title={isSoleMember ? '这是团队里最后一位成员，无法移出' : undefined}
                                >
                                  {busy ? '处理中…' : '移出'}
                                </button>
                              </div>
                            )
                          })}
                        </div>

                        <div className="ac-team-detail-section">
                          <div className="cm-label ac-team-detail-title">加成员</div>
                          <input
                            className="ac-input"
                            value={memberSearch}
                            onChange={(e) => setMemberSearch(e.target.value)}
                            placeholder="搜索账号名…"
                          />
                          {!usersLoaded && <SkeletonRows rows={2} />}
                          {usersLoaded && candidates.length === 0 && (
                            <Note>
                              {users.length === team.memberIds.length ? '所有账号都已经在这个团队里了' : '没有匹配的账号'}
                            </Note>
                          )}
                          {usersLoaded &&
                            candidates.map((u) => {
                              const busy = pendingMemberId === u.id
                              return (
                                <div className="ac-team-member-row" key={u.id}>
                                  <div className="ac-team-member-main">
                                    <span className="ac-initial" aria-hidden>
                                      {humanInitial(u.name)}
                                    </span>
                                    <span className="ac-list-title">{u.name}</span>
                                    {u.isAdmin && <Badge tone="muted">管理员</Badge>}
                                  </div>
                                  <button
                                    type="button"
                                    className="ac-btn ac-btn-solid"
                                    onClick={() => handleAddMember(team, u.id)}
                                    disabled={busy}
                                  >
                                    {busy ? '添加中…' : '添加'}
                                  </button>
                                </div>
                              )
                            })}
                        </div>

                        <div className="ac-team-detail-section">
                          <div className="cm-label ac-team-detail-title">专属供应商</div>
                          {teamProviders.length === 0 ? (
                            <Note>
                              这个团队还没有专属供应商，名下的群目前只能用全局共享的那些。去总控台「订阅」页签为它授权一份。
                            </Note>
                          ) : (
                            <ul className="ac-kv-list">
                              {teamProviders.map((p) => (
                                <li className="ac-kv-row" key={p.id}>
                                  <span className="ac-kv-label">{p.name}</span>
                                  <span className="ac-kv-value">
                                    {p.kind === 'api' ? 'API' : '订阅'} · {p.models.length} 个模型
                                    {!p.enabled && ' · 已停用'}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="ac-form-lede">
                            这里只读——配置密钥、模型列表、或者把某个供应商划给这个团队，都在总控台「订阅」页签完成。
                          </p>
                        </div>

                        <div className="ac-form-actions">
                          <button type="button" className="ac-btn ac-btn-outline" onClick={closePanel}>
                            收起
                          </button>
                        </div>
                      </div>
                    </li>
                  )}
                </React.Fragment>
              )
            })}
          </ul>
        )}
      </AdminCard>
    </>
  )
}
