/*
 * 工作习惯 —— each room's accumulated routing memory.
 *
 * The butler consults these before thinking, so a repeat task is instant,
 * consistent and free. That shortcut is only trustworthy because a human can
 * open it, read it in plain language, and correct it — which is what this page
 * is for. Editing a habit also pins it, so the butler stops overwriting it.
 *
 * Habits are room-scoped and the server answers 404 to non-members (a 403
 * would confirm the room exists), so the room picker offers only rooms this
 * admin actually belongs to. An admin who wants to audit a room they are not
 * in has to join it first — that is the server's rule, not ours to route
 * around from the client.
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { McpServer, RoutingHabit, SkillPack, TaskPlan } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as adminApi from '../../adminApi'
import { AdminCard, AdminPageHeader, Badge, EmptyState, Field, Note, SkeletonRows } from '../panelKit'
import { ART } from '../../avatars'

interface EditFormState {
  pattern: string
  /** `${providerId}::${model}` */
  modelChoice: string
  pinned: boolean
}

function editFormFromHabit(habit: RoutingHabit): EditFormState {
  return {
    pattern: habit.pattern,
    modelChoice: habit.plan.providerId ? `${habit.plan.providerId}::${habit.plan.model}` : `::${habit.plan.model}`,
    pinned: habit.pinned,
  }
}

export default function AdminHabitsPage(): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token

  const rooms = state.rooms
  const [roomId, setRoomId] = useState<string>(() => state.currentRoomId ?? '')

  const [habits, setHabits] = useState<RoutingHabit[]>([])
  const [loading, setLoading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const [skillNames, setSkillNames] = useState<Map<string, string>>(new Map())
  const [mcpNames, setMcpNames] = useState<Map<string, string>>(new Map())

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<EditFormState | null>(null)
  const [editSubmitting, setEditSubmitting] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  const [busyId, setBusyId] = useState<string | null>(null)
  const [armedId, setArmedId] = useState<string | null>(null)

  // Default to the first room the admin can see when there is no open room.
  useEffect(() => {
    const first = rooms[0]
    if (!roomId && first) setRoomId(first.id)
  }, [rooms, roomId])

  useEffect(() => {
    if (!state.modelsLoaded) actions.loadModels().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const modelGroups = useMemo(() => adminApi.groupModelChoices(state.models), [state.models])

  // Capability names are cosmetic — falling back to raw ids is acceptable.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    Promise.all([adminApi.listSkills(token), adminApi.listMcpServers(token)])
      .then(([{ skills }, { servers }]: [{ skills: SkillPack[] }, { servers: McpServer[] }]) => {
        if (cancelled) return
        setSkillNames(new Map(skills.map((s) => [s.id, s.name])))
        setMcpNames(new Map(servers.map((s) => [s.id, s.name])))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!token || !roomId) {
      setHabits([])
      return
    }
    let cancelled = false
    setLoading(true)
    setUnavailable(false)
    setLoadError(null)
    setEditingId(null)
    adminApi
      .listHabits(token, roomId)
      .then(({ habits: list }) => {
        if (!cancelled) setHabits(list)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (adminApi.isNotImplemented(err)) setUnavailable(true)
        else setLoadError(adminApi.errorText(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  async function handleEditSubmit(habit: RoutingHabit): Promise<void> {
    if (!token || !roomId || !editForm) return
    const pattern = editForm.pattern.trim()
    if (!pattern) {
      setEditError('任务特征描述不能为空')
      return
    }
    const [providerId, model] = editForm.modelChoice.split('::')
    if (!model) {
      setEditError('请选择一个模型')
      return
    }
    const plan: TaskPlan = { ...habit.plan, model, providerId: providerId || undefined }
    setEditSubmitting(true)
    setEditError(null)
    try {
      const { habit: updated } = await adminApi.updateHabit(token, roomId, habit.id, {
        pattern,
        plan,
        pinned: editForm.pinned,
      })
      setHabits((prev) => prev.map((h) => (h.id === updated.id ? updated : h)))
      setEditingId(null)
      setEditForm(null)
    } catch (err) {
      setEditError(adminApi.errorText(err))
    } finally {
      setEditSubmitting(false)
    }
  }

  async function handleTogglePin(habit: RoutingHabit): Promise<void> {
    if (!token || !roomId) return
    setBusyId(habit.id)
    setRowError(null)
    try {
      const { habit: updated } = await adminApi.updateHabit(token, roomId, habit.id, { pinned: !habit.pinned })
      setHabits((prev) => prev.map((h) => (h.id === updated.id ? updated : h)))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(habit: RoutingHabit): Promise<void> {
    if (!token || !roomId) return
    if (armedId !== habit.id) {
      setArmedId(habit.id)
      return
    }
    setArmedId(null)
    setBusyId(habit.id)
    setRowError(null)
    try {
      await adminApi.deleteHabit(token, roomId, habit.id)
      setHabits((prev) => prev.filter((h) => h.id !== habit.id))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  const currentRoom = rooms.find((r) => r.id === roomId)

  return (
    <>
      <AdminPageHeader
        art={ART.adminHabits}
        title="工作习惯"
        lede="管家派单前先查这里，命中就直接沿用，不再重新判断。你改过的条目会被锁定，管家不会自动覆盖 —— 这是这套快捷方式不至于变成黑箱的原因。"
        actions={
          rooms.length > 0 && (
            <select
              className="ac-select ac-header-select"
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              aria-label="选择群聊"
            >
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          )
        }
      />

      {rooms.length === 0 && (
        <AdminCard>
          <EmptyState
            title="你还没有加入任何群聊"
            body="工作习惯是按群积累的，服务端只把你所在群的记忆给你。先加入一个群，再回来看。"
            art={ART.emptyNewRoom}
          />
        </AdminCard>
      )}

      {rooms.length > 0 && (
        <AdminCard title={currentRoom ? `「${currentRoom.name}」的习惯` : '习惯'}>
          {rowError && <Note tone="error">{rowError}</Note>}
          {loading && <SkeletonRows rows={3} />}
          {!loading && unavailable && <Note>工作习惯功能在这台服务器上还没上线。</Note>}
          {!loading && loadError && <Note tone="error">{loadError}</Note>}

          {!loading && !unavailable && !loadError && habits.length === 0 && (
            <EmptyState
              title="这个群还没有积累任何习惯"
              body="管家每处理一类新任务就会记下一条。跑几个任务之后再回来看。"
              art={ART.emptyFolder}
            />
          )}

          {!loading && habits.length > 0 && (
            <ul className="ac-list">
              {habits.map((habit) => {
                const skillLabels = habit.plan.skillIds.map((id) => skillNames.get(id) ?? id)
                const mcpLabels = habit.plan.mcpServerIds.map((id) => mcpNames.get(id) ?? id)
                const editing = editingId === habit.id && editForm

                if (editing) {
                  return (
                    <li className="ac-list-row ac-list-row-editing" key={habit.id}>
                      <div className="ac-form ac-form-inset">
                        <Field label="任务特征描述" htmlFor={`ac-habit-${habit.id}`}>
                          <textarea
                            id={`ac-habit-${habit.id}`}
                            className="ac-textarea"
                            rows={2}
                            maxLength={300}
                            value={editForm.pattern}
                            onChange={(e) => setEditForm({ ...editForm, pattern: e.target.value })}
                          />
                        </Field>
                        <Field label="模型">
                          <select
                            className="ac-select"
                            value={editForm.modelChoice}
                            onChange={(e) => setEditForm({ ...editForm, modelChoice: e.target.value })}
                          >
                            {modelGroups.map((group) => (
                              <optgroup
                                key={group.providerId}
                                label={`${group.providerName}${group.kind === 'subscription' ? '（订阅）' : ''}`}
                              >
                                {group.items.map((m) => (
                                  <option key={m.model} value={`${m.providerId}::${m.model}`}>
                                    {m.model}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </Field>
                        <label className="ac-checkbox">
                          <input
                            type="checkbox"
                            checked={editForm.pinned}
                            onChange={(e) => setEditForm({ ...editForm, pinned: e.target.checked })}
                          />
                          锁定这条习惯，管家不再自动覆盖
                        </label>
                        {editError && <Note tone="error">{editError}</Note>}
                        <div className="ac-form-actions">
                          <button
                            type="button"
                            className="ac-btn ac-btn-outline"
                            onClick={() => {
                              setEditingId(null)
                              setEditForm(null)
                            }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="ac-btn ac-btn-primary"
                            onClick={() => handleEditSubmit(habit)}
                            disabled={editSubmitting}
                          >
                            {editSubmitting ? '保存中…' : '保存'}
                          </button>
                        </div>
                      </div>
                    </li>
                  )
                }

                return (
                  <li className="ac-list-row" key={habit.id}>
                    <div className="ac-list-main">
                      <div className="ac-list-title-line">
                        <span className="ac-list-title ac-habit-pattern">{habit.pattern}</span>
                        {habit.pinned && <Badge tone="feature">已锁定</Badge>}
                      </div>
                      <div className="ac-chip-row">
                        <span className="ac-chip ac-chip-model ac-mono">{habit.plan.model}</span>
                        {habit.plan.effort && <span className="ac-chip">推理强度 {habit.plan.effort}</span>}
                        {skillLabels.map((label) => (
                          <span className="ac-chip" key={`skill-${label}`}>
                            技能 · {label}
                          </span>
                        ))}
                        {mcpLabels.map((label) => (
                          <span className="ac-chip" key={`mcp-${label}`}>
                            MCP · {label}
                          </span>
                        ))}
                        <span className="ac-chip ac-chip-quiet">用过 {habit.useCount} 次</span>
                      </div>
                    </div>
                    <div className="ac-list-actions">
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline"
                        onClick={() => {
                          setEditingId(habit.id)
                          setEditForm(editFormFromHabit(habit))
                          setEditError(null)
                        }}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline"
                        onClick={() => handleTogglePin(habit)}
                        disabled={busyId === habit.id}
                      >
                        {habit.pinned ? '解除锁定' : '锁定'}
                      </button>
                      <button
                        type="button"
                        className={`ac-btn ${armedId === habit.id ? 'ac-btn-solid' : 'ac-btn-outline ac-btn-quiet'}`}
                        onClick={() => handleDelete(habit)}
                        onBlur={() => setArmedId((id) => (id === habit.id ? null : id))}
                        disabled={busyId === habit.id}
                      >
                        {armedId === habit.id ? '确认删除' : '删除'}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </AdminCard>
      )}
    </>
  )
}
