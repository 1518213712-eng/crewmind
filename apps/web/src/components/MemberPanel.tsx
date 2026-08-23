/*
 * 群成员弹窗 —— 页签式。
 *
 * 花名册搬去右侧同事栏之后，这个弹窗剩下的是三件互不相干的"群设置"：
 * 谁是这个群的人、这个群记住了什么、这个群定时干什么。它们没有阅读顺序，
 * 只有"我这次要办哪件事"，所以是页签而不是一路滚到底的长表单。
 *
 * 「群记忆」「定时任务」两个页签只是挂载点：RoomMemoryPanel / SchedulePanel
 * 由别的施工在重做，这里只负责按需挂上去。
 *
 * 「默认模型」是 v5「composer 去模型化」腾出来的新页签：房间默认模型的
 * 配置入口从 composer 里的 ModelPicker chip 搬过来——发消息不该顺手带一个
 * 模型选择器，这类配置本来就该待在设置里。复用 ModelPicker 的 embedded
 * 形态（搜索/分组能力原样保留），走的还是原来那个 PATCH /api/rooms/:id/model。
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { McpServer, Room, SkillPack, User } from '@shared/protocol'
import { useApp, useRoomData } from '../store/AppContext'
import * as api from '../api'
import * as agentApi from '../agentApi'
import * as adminApi from '../adminApi'
import RoomMemoryPanel from './RoomMemoryPanel'
import SchedulePanel from './SchedulePanel'
import ModelPicker, { type ModelPickerValue } from './ModelPicker'
import Dropdown from './Dropdown'
import UserAvatar from './UserAvatar'
import { OriginBadge } from './admin/AdminCapabilitiesPage'
import { Toggle } from './panelKit'
import { IconClose, IconTrash } from './Icons'
import { IconPencil } from './CollabIcons'
import { openRoomColleagues } from './ColleagueRail'
import { useIsMobile } from '../utils/useIsMobile'
import { dmCounterpartId } from '../utils/dm'
import '../styles/memberPanel.css'

interface MemberPanelProps {
  roomId: string
  onClose: () => void
  /** Called after the current user successfully leaves this room. */
  onSelfLeave: (roomId: string) => void
  /**
   * 手机端「群详情」页的每一行（默认模型/群记忆/定时任务/成员管理）都
   * push 进这同一个面板，只是想直接落在不同页签上——桌面的入口
   * （RoomList「群设置」）仍然只给 undefined，落在原来的默认页签。
   */
  initialTab?: TabKey
}

export type TabKey = 'members' | 'model' | 'capabilities' | 'memory' | 'schedules'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'members', label: '成员' },
  { key: 'model', label: '默认模型' },
  { key: 'capabilities', label: '能力' },
  { key: 'memory', label: '群记忆' },
  { key: 'schedules', label: '定时任务' },
]

/**
 * 「请打开这个群的群记忆页签」广播事件——跟 ColleagueRail.tsx
 * OPEN_ROOM_COLLEAGUES_EVENT 同一个手法：⌘K 搜索命中「知识」时要落到这个
 * 面板的「群记忆」页签，但 MemberPanel 挂在 MainLayout 里，搜索面板
 * （全局那份挂在 MainLayout，群内那份挂在 RoomView）够不着 MainLayout
 * 内部的 openMemberSettings()，用广播事件带 roomId 跨过去。
 */
export const OPEN_ROOM_MEMORY_EVENT = 'crewmind:open-room-memory'

/** 打开某个群的群记忆页签——供 ⌘K / 群内搜索的「知识」命中调用。 */
export function openRoomMemory(roomId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_ROOM_MEMORY_EVENT, { detail: { roomId } }))
}

/**
 * 「能力」页签（2026-08-16 能力包体系）—— 服务器上已安装的技能包与 MCP
 * 服务器，每项一枚开关 = 本群级启用（PUT /api/rooms/:id/capabilities）。
 * 启用后管家给本群每个任务自动挂上，不再逐次询问；没启用的、跟任务匹配
 * 的包才会触发管家在群里问一次（capability_prompt）。
 *
 * 静默降级：GET /api/rooms/:id/capabilities 404（服务端并行施工中）时
 * 列表只读展示、开关禁用，配一句说明；技能/MCP 列表接口 403（未来若收紧
 * 为管理员专属）时同样降一句提示，不弹错误横幅。
 */
function CapabilitiesTab({ roomId }: { roomId: string }): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [skills, setSkills] = useState<SkillPack[]>([])
  const [servers, setServers] = useState<McpServer[]>([])
  const [enabledSkillIds, setEnabledSkillIds] = useState<Set<string>>(new Set())
  const [enabledMcpIds, setEnabledMcpIds] = useState<Set<string>>(new Set())
  /** false = 房间能力端点还没上线（404），开关只读。 */
  const [capsSupported, setCapsSupported] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoaded(false)
    setLoadError(null)
    Promise.all([
      adminApi.listSkills(token),
      adminApi.listMcpServers(token),
      adminApi.getRoomCapabilities(token, roomId).catch((err: unknown) => {
        if (adminApi.isNotImplemented(err)) return null
        throw err
      }),
    ])
      .then(([{ skills: s }, { servers: m }, caps]) => {
        if (cancelled) return
        // 后台停用的包管家不会考虑，这里也不列 —— 货架上没有的东西不给开关。
        setSkills(s.filter((x) => x.enabled))
        setServers(m.filter((x) => x.enabled))
        if (caps === null) {
          setCapsSupported(false)
        } else {
          setCapsSupported(true)
          setEnabledSkillIds(new Set(caps.skillIds))
          setEnabledMcpIds(new Set(caps.mcpServerIds))
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(
            adminApi.isForbidden(err)
              ? '当前账号看不到服务器的能力包清单（可能已收紧为管理员可见）。'
              : adminApi.errorText(err),
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  async function handleToggle(kind: 'skill' | 'mcp', id: string, next: boolean): Promise<void> {
    if (!token || !capsSupported) return
    const key = `${kind}:${id}`
    setBusyKey(key)
    setRowError(null)
    // 乐观翻转，失败再拨回来 —— 开关等一个网络往返才动会显得"坏了"。
    const apply = (set: Set<string>, on: boolean): Set<string> => {
      const copy = new Set(set)
      if (on) copy.add(id)
      else copy.delete(id)
      return copy
    }
    const setter = kind === 'skill' ? setEnabledSkillIds : setEnabledMcpIds
    setter((prev) => apply(prev, next))
    try {
      await adminApi.setRoomCapability(token, roomId, kind, id, next)
    } catch (err) {
      setter((prev) => apply(prev, !next))
      setRowError(
        adminApi.isNotImplemented(err)
          ? '服务端的房间能力端点还没上线，这个开关暂时保存不了。'
          : adminApi.errorText(err),
      )
    } finally {
      setBusyKey(null)
    }
  }

  const empty = loaded && !loadError && skills.length === 0 && servers.length === 0

  return (
    <>
      <div className="mp-section">
        <div className="cm-label mp-section-title">能力</div>
        <p className="mp-model-desc">
          服务器上装好的技能包和 MCP 服务器。启用后本群所有同事的任务都可使用 ——
          管家会自动挂上，不再逐次询问；标「推荐」的是服务器拥有者分发的官方包。
        </p>

        {!capsSupported && (
          <div className="mp-disabled-note">服务端的房间级能力开关还没上线 —— 下面先只读展示已安装的能力包。</div>
        )}
        {loadError && <div className="mp-error">{loadError}</div>}
        {rowError && <div className="mp-error">{rowError}</div>}

        {!loaded && (
          <div className="mp-skeletons" aria-label="加载能力包">
            {[0, 1, 2].map((i) => (
              <span className="cm-skeleton mp-skeleton-line" key={i} />
            ))}
          </div>
        )}

        {empty && <div className="mp-empty">服务器上还没有安装能力包。管理员可在「管理后台 → 技能与 MCP」里添加。</div>}

        {loaded && skills.length > 0 && (
          <>
            <div className="mp-cap-group-label">技能包</div>
            <div className="mp-cap-list">
              {skills.map((skill) => {
                const on = enabledSkillIds.has(skill.id)
                return (
                  <div className="mp-cap-row" key={skill.id}>
                    <div className="mp-cap-main">
                      <div className="mp-cap-title-line">
                        <span className="mp-cap-name">{skill.name}</span>
                        <OriginBadge origin={skill.origin} isBuiltin={skill.isBuiltin} uploadedBy={skill.uploadedBy} />
                      </div>
                      {skill.description && <p className="mp-cap-desc">{skill.description}</p>}
                    </div>
                    <Toggle
                      checked={on}
                      disabled={!capsSupported || busyKey === `skill:${skill.id}`}
                      onChange={(next) => void handleToggle('skill', skill.id, next)}
                      label={on ? `停用技能包「${skill.name}」` : `为本群启用技能包「${skill.name}」`}
                    />
                  </div>
                )
              })}
            </div>
          </>
        )}

        {loaded && servers.length > 0 && (
          <>
            <div className="mp-cap-group-label">MCP 服务器</div>
            <div className="mp-cap-list">
              {servers.map((server) => {
                const on = enabledMcpIds.has(server.id)
                const extra = server as McpServer & { origin?: SkillPack['origin']; uploadedBy?: string }
                return (
                  <div className="mp-cap-row" key={server.id}>
                    <div className="mp-cap-main">
                      <div className="mp-cap-title-line">
                        <span className="mp-cap-name">{server.name}</span>
                        <OriginBadge origin={extra.origin} uploadedBy={extra.uploadedBy} />
                      </div>
                      {server.description && <p className="mp-cap-desc">{server.description}</p>}
                    </div>
                    <Toggle
                      checked={on}
                      disabled={!capsSupported || busyKey === `mcp:${server.id}`}
                      onChange={(next) => void handleToggle('mcp', server.id, next)}
                      label={on ? `停用「${server.name}」` : `为本群启用「${server.name}」`}
                    />
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </>
  )
}

export default function MemberPanel({ roomId, onClose, onSelfLeave, initialTab }: MemberPanelProps): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token
  const currentUserId = state.user?.id ?? null
  const isMobile = useIsMobile()
  const roomData = useRoomData(roomId)
  const onlineIds = useMemo(() => new Set(roomData.presence.map((u) => u.id)), [roomData.presence])

  // Membership mutations return the fresh room straight from the server, so
  // this panel tracks its own copy rather than relying on the global room
  // list (AppContext has no action wired for membership changes).
  const [room, setRoom] = useState<Room | null>(() => state.rooms.find((r) => r.id === roomId) ?? null)

  const [tab, setTab] = useState<TabKey>(initialTab ?? 'members')

  const [users, setUsers] = useState<User[]>([])
  const [usersLoaded, setUsersLoaded] = useState(false)
  const [usersError, setUsersError] = useState<string | null>(null)

  const [panelError, setPanelError] = useState<string | null>(null)
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [search, setSearch] = useState('')

  const [modelSaving, setModelSaving] = useState(false)
  const [modelError, setModelError] = useState<string | null>(null)

  // 团队归属 (2026-08-22, protocol.ts「Teams — 团队空间」PATCH /api/rooms/:id/team)。
  // isAdmin 才有编辑权；GET /api/teams 拉一次做下拉候选/名字解析，非管理员
  // 只是把结果当只读展示——服务端对非管理员那份本来就只含调用者自己所在的
  // 团队，够不着的团队名字这里也解析不出来，展示会退化成兜底文案。
  const [teamSaving, setTeamSaving] = useState(false)
  const [teamError, setTeamError] = useState<string | null>(null)

  useEffect(() => {
    if (tab !== 'model' || state.teamsLoaded) return
    actions.loadTeams().catch(() => {
      // 拉不到团队列表时，归属那一节退化成"看不到名字"，不挡默认模型那半。
    })
  }, [tab, state.teamsLoaded, actions])

  // 群名行内改名（体验补全 F1，PATCH /api/rooms/:id）——点标题进入编辑态，
  // Enter/失焦保存，Esc 取消。dm 房没有这条（早于此渲染的 isDm 分支已经
  // return 掉了，看不到下面这段）。
  const [titleEditing, setTitleEditing] = useState(false)
  const [titleValue, setTitleValue] = useState('')
  const [titleBusy, setTitleBusy] = useState(false)
  const [titleError, setTitleError] = useState<string | null>(null)

  function startTitleEdit(): void {
    if (!room) return
    setTitleValue(room.name)
    setTitleError(null)
    setTitleEditing(true)
  }

  async function commitTitleEdit(): Promise<void> {
    if (!room) return
    const name = titleValue.trim()
    if (!name || name === room.name) {
      setTitleEditing(false)
      return
    }
    setTitleBusy(true)
    setTitleError(null)
    try {
      const updated = await actions.renameRoom(room.id, name)
      setRoom(updated)
      setTitleEditing(false)
    } catch (err) {
      setTitleError(err instanceof Error ? err.message : String(err))
    } finally {
      setTitleBusy(false)
    }
  }

  // Lock body scroll while the modal is open.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  // ESC closes the modal.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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

  const userMap = useMemo(() => {
    const m = new Map<string, User>()
    for (const u of users) m.set(u.id, u)
    return m
  }, [users])

  const memberIds = room?.memberIds ?? []
  const isPersonal = !!room?.isPersonal
  const isDm = room?.kind === 'dm'
  const dmCounterpartUserId = room ? dmCounterpartId(room, currentUserId) : null
  const dmCounterpart = dmCounterpartUserId ? (state.users[dmCounterpartUserId] ?? userMap.get(dmCounterpartUserId)) : undefined
  const dmDisplayName = dmCounterpart?.name ?? room?.name ?? '私聊'
  const dmOnline = dmCounterpartUserId ? onlineIds.has(dmCounterpartUserId) : undefined

  // dm 房「退出即归档」——见 protocol.ts POST /api/dm 语义与 W2 任务书：DELETE
  // /api/rooms/:id/members/:userId 对 dm 房一律 400（服务端矩阵已验），所以
  // 群聊那套"移除自己=退群"的 handleRemove 在这里走不通，改用跟 RoomList
  // 「删除群聊」/RoomDetailPage「危险区」同一个既有机制：DELETE /api/rooms/:id
  // 归档整间房（不是清空消息——聊天记录、工作区文件都留着，可从「已归档」恢复）。
  const [dmLeaveConfirm, setDmLeaveConfirm] = useState(false)
  const [dmLeaveBusy, setDmLeaveBusy] = useState(false)
  const [dmLeaveError, setDmLeaveError] = useState<string | null>(null)

  async function handleDmLeave(): Promise<void> {
    if (!token || dmLeaveBusy) return
    setDmLeaveBusy(true)
    setDmLeaveError(null)
    try {
      await agentApi.deleteRoom(token, roomId)
      setDmLeaveConfirm(false)
      onSelfLeave(roomId)
      onClose()
    } catch (err) {
      setDmLeaveError(err instanceof Error ? err.message : String(err))
    } finally {
      setDmLeaveBusy(false)
    }
  }

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users
      .filter((u) => !memberIds.includes(u.id))
      .filter((u) => !q || u.name.toLowerCase().includes(q))
  }, [users, memberIds, search])

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  async function handleRemove(userId: string): Promise<void> {
    if (!token || !room) return
    setConfirmRemoveId(null)
    setPendingUserId(userId)
    setPanelError(null)
    try {
      const { room: updated } = await api.removeRoomMember(token, room.id, userId)
      setRoom(updated)
      if (userId === currentUserId) {
        onSelfLeave(room.id)
        onClose()
      }
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : String(err))
    } finally {
      setPendingUserId(null)
    }
  }

  async function handleAdd(userId: string): Promise<void> {
    if (!token || !room) return
    setPendingUserId(userId)
    setPanelError(null)
    try {
      const { room: updated } = await api.addRoomMember(token, room.id, userId)
      setRoom(updated)
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : String(err))
    } finally {
      setPendingUserId(null)
    }
  }

  async function handleModelChange(next: ModelPickerValue): Promise<void> {
    if (!room) return
    setModelSaving(true)
    setModelError(null)
    try {
      const updated = await actions.updateRoomModel(room.id, next.providerId, next.model)
      setRoom(updated)
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err))
    } finally {
      setModelSaving(false)
    }
  }

  /**
   * `teamId: ''` 是 Dropdown 的"未归属"档，映射成 PATCH 语义的 null（见
   * api.ts updateRoomTeam）。服务端会把落到新作用域之外的钉选（房间默认
   * 模型 / agent 钉选）清回默认——这是切团队的既有代价，不是这里额外做的
   * 事，提示文案就点这一句，不复述服务端的完整级联逻辑。
   */
  async function handleTeamChange(next: string): Promise<void> {
    if (!room) return
    setTeamSaving(true)
    setTeamError(null)
    try {
      const updated = await actions.updateRoomTeam(room.id, next || null)
      setRoom(updated)
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : String(err))
    } finally {
      setTeamSaving(false)
    }
  }

  /*
   * 私聊详情（W2）—— dm 房没有成员管理/同事/能力/定时任务这些群概念
   * （见 protocol.ts Room.kind 'dm' 语义），群设置那套页签式弹窗在这里
   * 整个不适用，換成三块：对方资料 / 共享文件 / 退出（危险区）。复用同一个
   * mp-overlay/mp-panel 外壳，只是内容换了一份，省得再挂一个独立组件、
   * 在 MainLayout 里多开一条入口。
   */
  if (room && isDm) {
    return (
      <div className="mp-overlay" onClick={handleOverlayClick}>
        <div className="mp-panel mp-panel-dm" role="dialog" aria-modal="true" aria-label="私聊详情">
          <div className="mp-header">
            <h2 className="mp-title">私聊详情</h2>
            <button className="mp-close" onClick={onClose} aria-label="关闭">
              <IconClose size={16} />
            </button>
          </div>

          <div className="mp-body mp-body-dm">
            <div className="mp-dm-profile">
              <UserAvatar
                name={dmDisplayName}
                avatar={dmCounterpart?.avatar}
                className="mp-dm-avatar"
                initialClassName="mp-dm-avatar-initial"
              />
              <div className="mp-dm-name">{dmDisplayName}</div>
              {dmOnline !== undefined && (
                <div className={`mp-dm-status${dmOnline ? ' mp-dm-status-online' : ''}`}>
                  <span className="mp-dm-status-dot" aria-hidden />
                  {dmOnline ? '在线' : '离线'}
                </div>
              )}
            </div>

            <div className="mp-section">
              <div className="cm-label mp-section-title">共享文件</div>
              <p className="mp-model-desc">这段私聊里互相发过的文件都在这儿——跟聊天页顶部的「文件」是同一份。</p>
              <button
                type="button"
                className="mp-btn mp-btn-outline"
                onClick={() => {
                  void actions.selectRoom(roomId)
                  onClose()
                }}
              >
                打开这段私聊查看
              </button>
            </div>

            <div className="mp-section">
              <div className="cm-label mp-section-title">危险区</div>
              {dmLeaveError && <div className="mp-error">{dmLeaveError}</div>}
              {!dmLeaveConfirm ? (
                <button
                  type="button"
                  className="mp-btn mp-btn-outline mp-btn-danger"
                  onClick={() => {
                    setDmLeaveError(null)
                    setDmLeaveConfirm(true)
                  }}
                >
                  <IconTrash size={14} />
                  退出私聊
                </button>
              ) : (
                <span className="mp-confirm-row">
                  <span className="mp-confirm-text">
                    退出即归档：从列表消失，聊天记录与文件都保留，可从电脑端「已归档」恢复。确认退出？
                  </span>
                  <button className="mp-btn mp-btn-solid" onClick={() => void handleDmLeave()} disabled={dmLeaveBusy}>
                    {dmLeaveBusy ? '退出中…' : '确认'}
                  </button>
                  <button className="mp-btn mp-btn-outline" onClick={() => setDmLeaveConfirm(false)} disabled={dmLeaveBusy}>
                    取消
                  </button>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mp-overlay" onClick={handleOverlayClick}>
      <div className="mp-panel" role="dialog" aria-modal="true" aria-label="群设置">
        <div className="mp-header">
          {room && titleEditing ? (
            <input
              className="mp-title-input"
              value={titleValue}
              maxLength={60}
              autoFocus
              disabled={titleBusy}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={() => void commitTitleEdit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void commitTitleEdit()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setTitleEditing(false)
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="mp-title-btn"
              onClick={startTitleEdit}
              disabled={!room}
              title="点击改群名"
            >
              <h2 className="mp-title">{room?.name ?? '群聊'}</h2>
              {room && <IconPencil size={13} className="mp-title-edit-icon" />}
            </button>
          )}
          <button className="mp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </div>
        {titleError && <div className="mp-error mp-title-error">{titleError}</div>}

        <div className="mp-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              className={`mp-tab${tab === t.key ? ' mp-tab-active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              {t.key === 'members' && room && <span className="mp-tab-count">{memberIds.length}</span>}
            </button>
          ))}
        </div>

        <div className="mp-body" role="tabpanel">
          {!room && <div className="mp-hint">群聊信息加载中…</div>}

          {room && tab === 'members' && (
            <>
              {isPersonal && <div className="mp-disabled-note">个人工作台只属于你一个人，不支持成员管理。</div>}

              {!isPersonal && (
                <>
                  {panelError && <div className="mp-error">{panelError}</div>}
                  {usersError && <div className="mp-error">加载成员列表失败：{usersError}</div>}

                  <div className="mp-section">
                    <div className="mp-section-header">
                      <div className="cm-label mp-section-title">群里的人（{memberIds.length}）</div>
                      {!addOpen && (
                        <button className="mp-btn mp-btn-outline" onClick={() => setAddOpen(true)}>
                          + 拉人进群
                        </button>
                      )}
                    </div>
                    <div className="mp-member-list">
                      {memberIds.map((id) => {
                        const u = userMap.get(id)
                        const isSelf = id === currentUserId
                        const busy = pendingUserId === id
                        return (
                          <div className="mp-member-row" key={id}>
                            <div className="mp-member-main">
                              <UserAvatar
                                name={u?.name ?? '?'}
                                avatar={state.users[id]?.avatar ?? u?.avatar}
                                className="mp-avatar"
                                initialClassName="mp-avatar-initial"
                                clickable
                                userId={id}
                                online={onlineIds.has(id)}
                              />
                              <span className="mp-member-name">{u?.name ?? id}</span>
                              {isSelf && <span className="mp-badge-you">你</span>}
                            </div>
                            {confirmRemoveId === id ? (
                              <span className="mp-confirm-row">
                                <span className="mp-confirm-text">
                                  {isSelf ? '确认退出该群聊？' : '确认移除该成员？'}
                                </span>
                                <button className="mp-btn mp-btn-solid" onClick={() => handleRemove(id)} disabled={busy}>
                                  {busy ? '处理中…' : '确认'}
                                </button>
                                <button className="mp-btn mp-btn-outline" onClick={() => setConfirmRemoveId(null)}>
                                  取消
                                </button>
                              </span>
                            ) : (
                              <button
                                className="mp-btn mp-btn-outline"
                                onClick={() => setConfirmRemoveId(id)}
                                disabled={busy || (memberIds.length === 1 && isSelf)}
                                title={memberIds.length === 1 && isSelf ? '这是群里最后一位成员，无法退出' : undefined}
                              >
                                {isSelf ? '退出群聊' : '移除'}
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  {addOpen && (
                    <div className="mp-section">
                      <div className="cm-label mp-section-title">拉人进群</div>
                      <input
                        className="mp-search-input"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="搜索成员昵称…"
                        autoFocus
                      />
                      {!usersLoaded && (
                        <div className="mp-skeletons" aria-label="加载成员">
                          {[0, 1, 2].map((i) => (
                            <span className="cm-skeleton mp-skeleton-line" key={i} />
                          ))}
                        </div>
                      )}
                      {usersLoaded && candidates.length === 0 && (
                        <div className="mp-empty">
                          {users.length === memberIds.length ? '所有人都已经在这个群里了' : '没有匹配的成员'}
                        </div>
                      )}
                      {usersLoaded && candidates.length > 0 && (
                        <div className="mp-candidate-list">
                          {candidates.map((u) => {
                            const busy = pendingUserId === u.id
                            return (
                              <div className="mp-candidate-row" key={u.id}>
                                <div className="mp-member-main">
                                  <UserAvatar
                                    name={u.name}
                                    avatar={state.users[u.id]?.avatar ?? u.avatar}
                                    className="mp-avatar"
                                    initialClassName="mp-avatar-initial"
                                  />
                                  <span className="mp-member-name">{u.name}</span>
                                </div>
                                <button
                                  className="mp-btn mp-btn-solid"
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
                    </div>
                  )}

                  <div className="mp-footnote">
                    {isMobile ? (
                      /*
                       * 手机上没有"右侧同事栏"这回事——实锤过的 bug：桌面文案
                       * 照抄过来，指了一条手机上根本不存在的路。改成能点的
                       * 链接，落点是 RoomView 里已经在用的同事列表（群详情页
                       * 「同事」行同一个入口），关掉本面板后展开它。
                       */
                      <>
                        群里的 agent 同事——招募、改名、换模型、退休交接都在那儿。{' '}
                        <button
                          type="button"
                          className="mp-footnote-link"
                          onClick={() => {
                            openRoomColleagues(roomId)
                            onClose()
                          }}
                        >
                          查看同事列表
                        </button>
                      </>
                    ) : (
                      '群里的 agent 同事在右侧同事栏 —— 招募、改名、换模型、退休交接都在那儿。'
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {room && tab === 'model' && (
            <>
              <div className="mp-section">
                <div className="cm-label mp-section-title">默认模型</div>
                <p className="mp-model-desc">
                  新任务如果没被指定该找哪个 agent、用哪个模型，就落到这份默认里；
                  同事各自的模型（同事栏 → 档案 → 模型）单独覆盖时，这里改的这份不影响它们。
                </p>
                <ModelPicker
                  variant="embedded"
                  roomId={room.id}
                  value={{ providerId: room.providerId ?? null, model: room.model ?? null }}
                  onChange={handleModelChange}
                  defaultOptionLabel="使用服务器默认"
                  busy={modelSaving}
                  error={modelError}
                />
              </div>

              <div className="mp-section">
                <div className="cm-label mp-section-title">团队归属</div>
                <p className="mp-model-desc">
                  这个群属于哪个团队，决定它能从哪些团队专属供应商里选模型（全局共享的供应商始终可选，跟归属无关）。
                  团队本身不改变谁能看见这个群——那仍然只由上面「成员」页签决定。
                </p>
                {state.isAdmin ? (
                  <>
                    <Dropdown
                      value={room.teamId ?? ''}
                      onChange={handleTeamChange}
                      aria-label="选择团队归属"
                      disabled={teamSaving}
                      options={[{ value: '', label: '不归属任何团队' }]}
                      groups={
                        state.teams.length > 0
                          ? [{ label: '团队', options: state.teams.map((t) => ({ value: t.id, label: t.name })) }]
                          : []
                      }
                    />
                    <p className="mp-model-desc">
                      改归属之后，如果这个群当前钉的默认模型（或某位同事钉的模型）不在新团队的作用域里，会被清回默认——不是这里额外做的事，是团队作用域生效的既有代价。
                    </p>
                    {teamError && <div className="mp-error">{teamError}</div>}
                  </>
                ) : (
                  <div className="mp-static-value">
                    {room.teamId ? (state.teams.find((t) => t.id === room.teamId)?.name ?? '已设置团队归属') : '不归属任何团队'}
                  </div>
                )}
              </div>
            </>
          )}

          {room && tab === 'capabilities' && <CapabilitiesTab roomId={room.id} />}
          {room && tab === 'memory' && <RoomMemoryPanel roomId={room.id} />}
          {room && tab === 'schedules' && <SchedulePanel roomId={room.id} />}
        </div>
      </div>
    </div>
  )
}
