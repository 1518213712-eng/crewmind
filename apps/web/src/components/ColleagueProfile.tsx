/*
 * 同事档案 —— 点同事栏里一位 agent 打开的右侧抽屉。
 *
 * 一位同事身上人真正会问的几件事，按这个顺序摆：
 *   1. 它现在在干嘛（顶部）
 *   2. 它是谁 —— 记性还剩多少（容量条，「档案」节）
 *   3. 它跑在哪个模型上，能不能换（独立的「模型」节，带厂商图标；
 *      运行中换模型只影响下一个任务，不会临阵换车，见下面的 cp-model-hint）
 *   4. 它干过什么 —— 这个群里归它的任务列表，排队/运行中的旁边就是终止钮
 *   5. 我能拿它怎么办 —— 改名 / 压缩记忆 / 退休交接
 *
 * 退休一律走"交接"而不是静默删除：这些逻辑从一期的 AgentRoster 迁过来，
 * 语义一字未改，只是换了摆放的地方和皮肤。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentMember, TaskSummary } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as api from '../api'
import * as agentApi from '../agentApi'
import { avatarUrlForId } from '../avatars'
import Dropdown from './Dropdown'
import ModelPicker, { type ModelPickerValue } from './ModelPicker'
import { providerIconFor } from './ProviderIcons'
import { useResolvedTheme } from '../theme'
import { formatClock, formatDuration, truncate } from '../utils/format'
import { IconClose, IconTrash } from './Icons'
import { IconCompress } from './CollabIcons'
import { activityLabel, type ColleagueActivity } from './ColleagueRail'
import { buildDurationMap, TASK_STATUS_LABEL, mergeTasks } from './taskPresentation'
import '../styles/colleagueProfile.css'

interface ColleagueProfileProps {
  roomId: string
  agent: AgentMember
  activity: ColleagueActivity
  otherActiveAgents: AgentMember[]
  onClose: () => void
  onUpdated: (agent: AgentMember) => void
  onArchived: (result: { agent: AgentMember; successor?: AgentMember }) => void
  /**
   * 工作台会话（Room.kind === 'workbench'）走「一个人 × 一位同事终身绑定」
   * （路线 1，见 protocol.ts），没有换人/招新的 UI，会话本身也还没有删除
   * 入口（见 AGENT_BRIEF 交接）。这里从这份档案退休掉这唯一绑定的同事会
   * 让会话直接变成孤儿——没人接活、也没法再指给别人。群聊场景（房间可以
   * 有多位同事、可以重新招募）不受影响，只有工作台会话点头像打开档案时
   * 传 true，把这一个按钮摘掉，其余管理项（改名/压缩记忆）不受影响。
   */
  hideRetire?: boolean
}

/**
 * ESC 关闭 + 锁住背景滚动 —— 全站弹层的共同行为。
 *
 * `enabled` 是给"抽屉上又叠了一个确认框"这种情况留的：两层都挂 document 级
 * 的 ESC 监听会被同一次按键一起关掉，所以外层在内层开着时把自己让出来。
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

export default function ColleagueProfile({
  roomId,
  agent,
  activity,
  otherActiveAgents,
  onClose,
  onUpdated,
  onArchived,
  hideRetire,
}: ColleagueProfileProps): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const token = state.token
  const liveTasks = useRoomTasks(roomId)
  const roomData = useRoomData(roomId)

  const [restTasks, setRestTasks] = useState<TaskSummary[]>([])
  const [tasksLoaded, setTasksLoaded] = useState(false)

  const [editing, setEditing] = useState(false)
  const [nameDraft, setNameDraft] = useState(agent.name)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // 「模型」是独立的一节，编辑态、保存态、报错都跟改名分开——保存走同一个
  // PATCH 端点，但两件事的产品语义不一样（改名是标签，换模型有"何时生效"
  // 这层需要单独说清楚，见下面的 cp-model-hint）。
  const [modelEditing, setModelEditing] = useState(false)
  const [modelSaving, setModelSaving] = useState(false)
  const [modelError, setModelError] = useState<string | null>(null)
  const [justSavedModel, setJustSavedModel] = useState(false)

  const [compacting, setCompacting] = useState(false)
  const [justCompacted, setJustCompacted] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [archiveOpen, setArchiveOpen] = useState(false)
  /*
   * 终止入口原来只在任务中心，撤掉任务按钮后迁到这里——它是这个抽屉
   * 唯一能看到"这位同事正在办哪些事"的地方，终止自然该跟着搬过来。
   * 只是本地的一枚"已点过"标记：任务真正的状态仍然来自 room_tasks 帧，
   * 一旦它翻出 running/queued，按钮自己就消失，不需要手动清掉这个标记。
   */
  const [cancelingIds, setCancelingIds] = useState<Set<string>>(() => new Set())

  useDismissable(onClose, !archiveOpen)

  useEffect(() => {
    // 按这个房间的团队作用域过滤——见 protocol.ts「Teams — 团队空间」；
    // 已加载但作用域对不上（上一次是给别的房间/管理台拉的）时要重拉一次。
    if (!state.modelsLoaded || state.modelsRoomId !== roomId) {
      actions.loadModels(roomId).catch(() => {
        // 模型列表拿不到时只是没法换模型，档案其余部分照常可读
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  // REST 兜底：实时帧只覆盖当前会话里发生过的任务，历史任务要从这里补。
  useEffect(() => {
    if (!token) return
    let cancelled = false
    api
      .listRoomTasks(token, roomId)
      .then(({ tasks }) => {
        if (!cancelled) setRestTasks(tasks)
      })
      .catch(() => {
        if (!cancelled) setRestTasks([])
      })
      .finally(() => {
        if (!cancelled) setTasksLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  const myTasks = useMemo(
    () => mergeTasks(liveTasks, restTasks).filter((t) => t.agentMemberId === agent.id),
    [liveTasks, restTasks, agent.id],
  )
  const durations = useMemo(() => buildDurationMap(roomData.events), [roomData.events])

  const providerName = useMemo(() => {
    const match = state.models.find(
      (m) => m.model === agent.model && (!agent.providerId || m.providerId === agent.providerId),
    )
    return match?.providerName ?? null
  }, [state.models, agent.model, agent.providerId])

  const usagePct = Math.round(Math.min(1, Math.max(0, agent.contextUsage)) * 100)
  const contextTight = agent.contextUsage >= 0.8

  const openEdit = useCallback(() => {
    setNameDraft(agent.name)
    setEditError(null)
    setEditing(true)
  }, [agent.name])

  async function handleSave(): Promise<void> {
    if (!token) return
    const trimmed = nameDraft.trim()
    if (!trimmed) {
      setEditError('名字不能为空')
      return
    }
    if (trimmed === agent.name) {
      setEditing(false)
      return
    }
    setSaving(true)
    setEditError(null)
    try {
      const { agent: updated } = await agentApi.updateAgent(token, roomId, agent.id, { name: trimmed })
      onUpdated(updated)
      setEditing(false)
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const modelPickerValue: ModelPickerValue = useMemo(
    () => ({ providerId: agent.providerId ?? null, model: agent.model }),
    [agent.providerId, agent.model],
  )

  /*
   * `providerId: null` 是「跟随群默认」那一档，协议注释说明这是重置回默认
   * （见 protocol.ts PATCH /api/rooms/:id/agents/:agentId 的说明）——这时不
   * 带 model 字段，省得拿一个已经不代表任何东西的旧模型名去覆盖它。
   */
  async function handleModelChange(next: ModelPickerValue): Promise<void> {
    if (!token) return
    setModelSaving(true)
    setModelError(null)
    try {
      const patch: agentApi.AgentPatchInput = { providerId: next.providerId }
      if (next.providerId && next.model) patch.model = next.model
      const { agent: updated } = await agentApi.updateAgent(token, roomId, agent.id, patch)
      onUpdated(updated)
      setModelEditing(false)
      setJustSavedModel(true)
      setTimeout(() => setJustSavedModel(false), 4000)
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err))
    } finally {
      setModelSaving(false)
    }
  }

  async function handleCompact(): Promise<void> {
    if (!token) return
    setCompacting(true)
    setActionError(null)
    try {
      const { agent: updated } = await agentApi.compactAgent(token, roomId, agent.id)
      onUpdated(updated)
      setJustCompacted(true)
      setTimeout(() => setJustCompacted(false), 3000)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setCompacting(false)
    }
  }

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  function handleCancelTask(taskId: string): void {
    actions.cancelTask(taskId)
    setCancelingIds((prev) => new Set(prev).add(taskId))
  }

  return (
    <div className="cp-overlay" onClick={handleOverlayClick}>
      <div className="cp-drawer" role="dialog" aria-modal="true" aria-label={`同事档案 · ${agent.name}`}>
        <header className="cp-header">
          <img className="cp-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
          <div className="cp-header-main">
            <h2 className="cp-name">{agent.name}</h2>
            <div className={`cp-activity cp-activity-${activity.kind}`}>{activityLabel(activity)}</div>
          </div>
          <button className="cp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        <div className="cp-body">
          <section className="cp-section">
            <div className="cm-label cp-section-label">档案</div>
            {editing ? (
              <div className="cp-edit">
                <label className="cp-field">
                  <span className="cp-field-label">名字</span>
                  <input
                    className="cp-input"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={40}
                    autoFocus
                  />
                </label>
                {editError && <div className="cp-error">{editError}</div>}
                <div className="cp-edit-actions">
                  <button className="cp-btn cp-btn-outline" onClick={() => setEditing(false)} disabled={saving}>
                    取消
                  </button>
                  <button className="cp-btn cp-btn-solid" onClick={handleSave} disabled={saving}>
                    {saving ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <dl className="cp-facts">
                  <div className="cp-fact">
                    <dt>入职</dt>
                    <dd>{formatClock(agent.createdAt)}</dd>
                  </div>
                </dl>
                <div className="cp-context">
                  <div className="cp-context-top">
                    <span className="cp-context-label">上下文占用</span>
                    <span className={`cp-context-value${contextTight ? ' cp-context-value-tight' : ''}`}>
                      {usagePct}%
                    </span>
                  </div>
                  <div className="cp-context-track" role="img" aria-label={`上下文占用 ${usagePct}%`}>
                    <div
                      className={`cp-context-fill${contextTight ? ' cp-context-fill-tight' : ''}`}
                      style={{ width: `${usagePct}%` }}
                    />
                  </div>
                  {contextTight && <div className="cp-context-hint">记性快满了，压缩一次记忆，或安排交接退休。</div>}
                </div>
              </>
            )}
          </section>

          <section className="cp-section">
            <div className="cm-label cp-section-label">模型</div>
            {!modelEditing ? (
              <div className="cp-model-display">
                <span className="cp-model-icon" aria-hidden>
                  {providerIconFor({ id: agent.providerId, name: providerName ?? undefined }, { size: 15 })}
                </span>
                <span className="cp-model-name" title={agent.model}>
                  {agent.model}
                </span>
                {!agent.providerId && <span className="cp-model-default-badge">跟随群默认</span>}
                <button type="button" className="cp-btn cp-btn-outline cp-model-edit-btn" onClick={() => setModelEditing(true)}>
                  换模型
                </button>
              </div>
            ) : (
              <div className="cp-model-edit">
                <ModelPicker
                  variant="embedded"
                  roomId={roomId}
                  value={modelPickerValue}
                  onChange={handleModelChange}
                  defaultOptionLabel="跟随群默认"
                  busy={modelSaving}
                  error={modelError}
                />
                {/* 服务端语义：agent.providerId/model 只在下一个任务开工时才被读取
                    （见 apps/server/src/agent/manager.ts targetForAgent），正在跑的
                    那一条已经把模型定死在 task_started 里了，改了也不会临阵换车。 */}
                {activity.kind === 'running' && (
                  <div className="cp-model-hint">当前任务仍按原模型跑完，保存后从下一个任务开始生效。</div>
                )}
                <div className="cp-edit-actions">
                  <button
                    className="cp-btn cp-btn-outline"
                    onClick={() => {
                      setModelEditing(false)
                      setModelError(null)
                    }}
                    disabled={modelSaving}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            {justSavedModel && !modelEditing && <div className="cp-model-saved">已保存</div>}
          </section>

          <section className="cp-section">
            <div className="cm-label cp-section-label">做过的任务（{myTasks.length}）</div>
            {!tasksLoaded && (
              <div className="cp-skeletons" aria-label="加载任务">
                {[0, 1, 2].map((i) => (
                  <span className="cm-skeleton cp-skeleton-line" key={i} />
                ))}
              </div>
            )}
            {tasksLoaded && myTasks.length === 0 && <div className="cp-empty">还没有派给它的任务。</div>}
            {myTasks.length > 0 && (
              <ul className="cp-task-list">
                {myTasks.map((task) => {
                  const duration = durations.get(task.taskId)
                  const canCancel = task.status === 'queued' || task.status === 'running'
                  const cancelRequested = cancelingIds.has(task.taskId)
                  return (
                    <li className="cp-task" key={task.taskId}>
                      <span className={`cp-task-status cp-task-status-${task.status}`}>
                        {task.status === 'queued' && task.queuePosition
                          ? `排队第 ${task.queuePosition}`
                          : TASK_STATUS_LABEL[task.status]}
                      </span>
                      <span className="cp-task-prompt" title={task.prompt}>
                        {truncate(task.prompt, 60)}
                      </span>
                      <span className="cp-task-meta">
                        <span>{task.requestedBy} 发起</span>
                        <span className="cp-task-time">{formatClock(task.createdAt)}</span>
                        {duration !== undefined && <span className="cp-task-time">{formatDuration(duration)}</span>}
                        {canCancel && (
                          <button
                            type="button"
                            className="cp-task-cancel"
                            onClick={() => handleCancelTask(task.taskId)}
                            disabled={cancelRequested}
                            title="终止这个任务"
                          >
                            {cancelRequested ? '终止中…' : '终止'}
                          </button>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {actionError && <div className="cp-error cp-error-block">{actionError}</div>}

          <section className="cp-section cp-section-actions">
            <div className="cm-label cp-section-label">管理</div>
            <div className="cp-actions">
              <button className="cp-btn cp-btn-outline" onClick={openEdit} disabled={editing}>
                改名
              </button>
              <button className="cp-btn cp-btn-outline" onClick={handleCompact} disabled={compacting}>
                <IconCompress size={14} />
                {compacting ? '压缩中…' : justCompacted ? '已压缩' : '压缩记忆'}
              </button>
              {!hideRetire && (
                <button className="cp-btn cp-btn-outline cp-btn-retire" onClick={() => setArchiveOpen(true)}>
                  <IconTrash size={14} />
                  退休交接
                </button>
              )}
            </div>
          </section>
        </div>
      </div>

      {archiveOpen && (
        <RetireDialog
          roomId={roomId}
          agent={agent}
          otherActiveAgents={otherActiveAgents}
          onClose={() => setArchiveOpen(false)}
          onArchived={(result) => {
            setArchiveOpen(false)
            onArchived(result)
          }}
        />
      )}
    </div>
  )
}

// --- 退休与交接 ---
//
// 迁自一期 AgentRoster 的 ArchiveConfirmDialog，行为一字未改：退休一位同事
// 永远先问"谁接手"，并且永远把这件事说成交接而不是删除。

type SuccessorMode = 'existing' | 'hire' | 'none'

interface RetireDialogProps {
  roomId: string
  agent: AgentMember
  otherActiveAgents: AgentMember[]
  onClose: () => void
  onArchived: (result: { agent: AgentMember; successor?: AgentMember }) => void
}

function RetireDialog({ roomId, agent, otherActiveAgents, onClose, onArchived }: RetireDialogProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [mode, setMode] = useState<SuccessorMode>(otherActiveAgents.length > 0 ? 'existing' : 'none')
  const [successorId, setSuccessorId] = useState<string>(otherActiveAgents[0]?.id ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useDismissable(onClose)

  async function handleConfirm(): Promise<void> {
    if (!token) return
    if (mode === 'existing' && !successorId) {
      setError('请选择一位接班人')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const input: agentApi.ArchiveAgentInput = {}
      if (mode === 'existing') input.successorId = successorId
      if (mode === 'hire') input.hireSuccessor = true
      onArchived(await agentApi.archiveAgent(token, roomId, agent.id, input))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSubmitting(false)
    }
  }

  const options: { key: SuccessorMode; title: string; desc: string; disabled?: boolean }[] = [
    {
      key: 'existing',
      title: '指定接班人',
      desc: '从群里其他在岗同事中挑一位，接手打包好的记忆摘要',
      disabled: otherActiveAgents.length === 0,
    },
    { key: 'hire', title: '同时招一位接班人', desc: '新同事自动起名，直接接手打包好的记忆摘要' },
    { key: 'none', title: '不设接班人', desc: '直接退休，之后按需再招募' },
  ]

  return (
    <div
      className="cp-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="cp-modal" role="dialog" aria-modal="true" aria-label={`退休并交接 ${agent.name}`}>
        <div className="cp-modal-header">
          <h3 className="cp-modal-title">让 {agent.name} 退休</h3>
          <button className="cp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </div>
        <div className="cp-modal-body">
          <p className="cp-modal-note">
            退休后 {agent.name} 不再接活，但它的历史记录会完整保留。趁现在安排交接，后面的工作才接得上。
          </p>
          <div className="cp-options">
            {options.map((opt) => (
              <label
                key={opt.key}
                className={`cp-option${mode === opt.key ? ' cp-option-selected' : ''}${
                  opt.disabled ? ' cp-option-disabled' : ''
                }`}
              >
                <input
                  type="radio"
                  name="retire-mode"
                  checked={mode === opt.key}
                  disabled={opt.disabled}
                  onChange={() => setMode(opt.key)}
                />
                <span className="cp-option-body">
                  <span className="cp-option-title">{opt.title}</span>
                  <span className="cp-option-desc">{opt.desc}</span>
                  {opt.key === 'existing' && mode === 'existing' && otherActiveAgents.length > 0 && (
                    <Dropdown
                      value={successorId}
                      onChange={setSuccessorId}
                      aria-label="选择继任的同事"
                      options={otherActiveAgents.map((a) => ({ value: a.id, label: a.name }))}
                    />
                  )}
                  {opt.key === 'existing' && opt.disabled && <span className="cp-option-desc">群里暂无其他在岗同事</span>}
                </span>
              </label>
            ))}
          </div>
          {error && <div className="cp-error">{error}</div>}
          <div className="cp-modal-actions">
            <button className="cp-btn cp-btn-outline" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button className="cp-btn cp-btn-solid" onClick={handleConfirm} disabled={submitting}>
              {submitting ? '交接中…' : '确认退休并交接'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
