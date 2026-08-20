/*
 * 添加成员面板 —— 同事栏「+」的新落点。
 *
 * 以前「+ 招募同事」只通向一条路：雇一个 agent。但群里能加的不只是
 * agent —— 服务器上其他真实账号也该能直接拉进来，不必绕去桌面才有的
 * 群设置弹窗（MemberPanel「成员」页签）。这个面板把两件事合并成一处：
 *
 *   上区：招募 agent —— 现有雇佣流程（HireAgentDialog）原样保留，只是
 *         挪到这里当第一个入口，不重做表单本身。
 *   下区：从团队里拉同事进群 —— GET /api/users 减去本群 memberIds，
 *         搜索框按名字过滤，点一下 POST /api/rooms/:id/members。
 *
 * 材质复用 ColleagueProfile 的抽屉外壳（cp-overlay/cp-drawer/cp-header/
 * cp-close/cp-body/cp-section），候选人列表相关的类另起一段
 * （colleagueRail.css 的 .cram-* 前缀），两端都不用重新发明一套弹层。
 *
 * 成员数只在这个面板自己的候选列表里"即时"——加完从候选列表消失。
 * 全局的 state.rooms.memberIds 不在这次改动范围内同步（MemberPanel.tsx
 * 的「拉人进群」原本就是同一种"只更新自己本地那份 room 快照"的写法，
 * 这里跟随既有精度，不新增一致性问题）。
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { AgentMember, User } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { goToAdmin } from './admin/adminRoute'
import UserAvatar from './UserAvatar'
import HireAgentDialog from './HireAgentDialog'
import { IconClose } from './Icons'
import '../styles/colleagueProfile.css'

interface AddMembersPanelProps {
  roomId: string
  onClose: () => void
  /** 招募 agent 成功后，把新同事补进同事栏自己的名单（跟原来的写法一致）。 */
  onHired: (agent: AgentMember) => void
}

/**
 * ESC 关闭 + 锁住背景滚动——跟 ColleagueProfile 的 useDismissable 同一套
 * 行为（含 `enabled` 开关：招募 agent 的子弹层开着时，这一层的 ESC 监听
 * 让出来，避免一次按键同时关掉两层），各自留一份，不值得为几行代码抽
 * 公共 hook。
 */
function useDismissable(onClose: () => void, enabled = true): void {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])
  useEffect(() => {
    if (!enabled) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, enabled])
}

export default function AddMembersPanel({ roomId, onClose, onHired }: AddMembersPanelProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const currentUserId = state.user?.id ?? null
  const room = state.rooms.find((r) => r.id === roomId)
  const memberIds = useMemo(() => room?.memberIds ?? [], [room])

  const [hireOpen, setHireOpen] = useState(false)

  const [users, setUsers] = useState<User[]>([])
  const [usersLoaded, setUsersLoaded] = useState(false)
  const [usersError, setUsersError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [addedIds, setAddedIds] = useState<Set<string>>(() => new Set())
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  useDismissable(onClose, !hireOpen)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setUsersLoaded(false)
    setUsersError(null)
    api
      .listUsers(token)
      .then(({ users: u }) => {
        if (!cancelled) setUsers(u)
      })
      .catch((err: unknown) => {
        if (!cancelled) setUsersError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setUsersLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  // 团队里除了自己是否还有别的账号——跟"候选列表是不是空的"是两件事：
  // 后者可能只是因为大家都已经在这个群里了，前者才是真正的"没人可拉"。
  const otherUsersExist = useMemo(() => users.some((u) => u.id !== currentUserId), [users, currentUserId])

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users
      .filter((u) => !memberIds.includes(u.id) && !addedIds.has(u.id))
      .filter((u) => !q || u.name.toLowerCase().includes(q))
  }, [users, memberIds, addedIds, search])

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  async function handleAdd(userId: string): Promise<void> {
    if (!token) return
    setPendingId(userId)
    setRowError(null)
    try {
      await api.addRoomMember(token, roomId, userId)
      // 加完从候选列表消失：本地记一笔就够，不必等下一次 GET /api/users。
      setAddedIds((prev) => new Set(prev).add(userId))
    } catch (err) {
      setRowError(err instanceof Error ? err.message : String(err))
    } finally {
      setPendingId(null)
    }
  }

  return (
    <div className="cp-overlay" onClick={handleOverlayClick}>
      <div className="cp-drawer" role="dialog" aria-modal="true" aria-label="添加成员">
        <header className="cp-header">
          <div className="cp-header-main">
            <h2 className="cp-name">添加成员</h2>
          </div>
          <button className="cp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        <div className="cp-body">
          <section className="cp-section">
            <div className="cm-label cp-section-label">招募 agent</div>
            <p className="cram-hint">
              一般不用手动招——在聊天里 @小柯 派活，它会自动安排合适的同事。想钉死某个模型时，自己招一位。
            </p>
            <button
              type="button"
              className="cp-btn cp-btn-solid cram-hire-btn"
              onClick={() => setHireOpen(true)}
              disabled={!token}
            >
              + 招募一位 agent
            </button>
          </section>

          <section className="cp-section">
            <div className="cm-label cp-section-label">从团队里拉同事进群</div>

            {usersError && <div className="cp-error">{usersError}</div>}

            {!usersLoaded && (
              <div className="cp-skeletons" aria-label="加载团队成员">
                {[0, 1, 2].map((i) => (
                  <span className="cm-skeleton cp-skeleton-line" key={i} />
                ))}
              </div>
            )}

            {usersLoaded && !usersError && !otherUsersExist && (
              <div className="cram-empty">
                <div className="cram-empty-title">团队里还没有其他同事</div>
                <p className="cram-empty-body">这个服务器上目前只有你一个账号。邀请同事加入团队后，才能把他们拉进群聊。</p>
                {state.isAdmin ? (
                  <button type="button" className="cp-btn cp-btn-outline" onClick={() => goToAdmin('members')}>
                    去邀请团队成员
                  </button>
                ) : (
                  <p className="cram-empty-hint">让管理员在后台邀请新成员。</p>
                )}
              </div>
            )}

            {usersLoaded && !usersError && otherUsersExist && (
              <>
                <input
                  className="cram-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索同事昵称…"
                />
                {rowError && <div className="cp-error">{rowError}</div>}
                {candidates.length === 0 && (
                  <div className="cp-empty">{search.trim() ? '没有匹配的同事' : '同事都已经在这个群里了'}</div>
                )}
                {candidates.length > 0 && (
                  <div className="cram-candidate-list">
                    {candidates.map((u) => {
                      const busy = pendingId === u.id
                      return (
                        <div className="cram-candidate-row" key={u.id}>
                          <div className="cram-candidate-main">
                            <UserAvatar
                              name={u.name}
                              avatar={state.users[u.id]?.avatar ?? u.avatar}
                              className="cram-candidate-avatar"
                              initialClassName="cram-candidate-avatar-initial"
                            />
                            <span className="cram-candidate-name">{u.name}</span>
                          </div>
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline"
                            onClick={() => handleAdd(u.id)}
                            disabled={busy}
                          >
                            {busy ? '添加中…' : '添加'}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>

      {hireOpen && <HireAgentDialog roomId={roomId} onClose={() => setHireOpen(false)} onHired={onHired} />}
    </div>
  )
}
