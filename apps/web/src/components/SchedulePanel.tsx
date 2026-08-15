import React, { useEffect, useState } from 'react'
import type { Schedule } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as agentApi from '../agentApi'
import { SCHEDULE_CRON_PRESETS } from '../agentApi'
import { formatClock, truncate } from '../utils/format'
import { IconClose, IconPlus } from './Icons'
import '../styles/schedulePanel.css'

interface SchedulePanelProps {
  roomId: string
}

const CUSTOM_PRESET_KEY = 'custom'

interface ScheduleFormState {
  prompt: string
  presetKey: string
  customCron: string
}

function emptyForm(): ScheduleFormState {
  return { prompt: '', presetKey: SCHEDULE_CRON_PRESETS[0]?.key ?? CUSTOM_PRESET_KEY, customCron: '' }
}

function formFromSchedule(schedule: Schedule): ScheduleFormState {
  const preset = SCHEDULE_CRON_PRESETS.find((p) => p.cron === schedule.cron)
  return {
    prompt: schedule.prompt,
    presetKey: preset ? preset.key : CUSTOM_PRESET_KEY,
    customCron: preset ? '' : schedule.cron,
  }
}

/** A standard 5-field cron expression has exactly 5 whitespace-separated fields. Server does the real validation; this just catches obvious typos early. */
function isPlausibleCron(cron: string): boolean {
  return cron.trim().split(/\s+/).length === 5
}

export default function SchedulePanel({ roomId }: SchedulePanelProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [loaded, setLoaded] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState<'create' | Schedule | null>(null)
  const [form, setForm] = useState<ScheduleFormState>(emptyForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [runningId, setRunningId] = useState<string | null>(null)
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoaded(false)
    setUnavailable(false)
    setLoadError(null)
    agentApi
      .listSchedules(token, roomId)
      .then(({ schedules: list }) => {
        if (!cancelled) setSchedules(list)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (agentApi.isNotImplemented(err)) setUnavailable(true)
        else setLoadError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  function openCreate(): void {
    setForm(emptyForm())
    setFormError(null)
    setFormOpen('create')
  }

  function openEdit(schedule: Schedule): void {
    setForm(formFromSchedule(schedule))
    setFormError(null)
    setFormOpen(schedule)
  }

  function closeForm(): void {
    setFormOpen(null)
    setFormError(null)
  }

  async function handleSubmit(): Promise<void> {
    if (!token) return
    const trimmedPrompt = form.prompt.trim()
    if (!trimmedPrompt) {
      setFormError('请填写到点后要发给管家的指令')
      return
    }
    let cron: string
    let label: string
    if (form.presetKey === CUSTOM_PRESET_KEY) {
      const custom = form.customCron.trim()
      if (!custom || !isPlausibleCron(custom)) {
        setFormError('请输入 5 段式 cron 表达式，例如 0 9 * * *（分 时 日 月 星期）')
        return
      }
      cron = custom
      label = `自定义 · ${custom}`
    } else {
      const preset = SCHEDULE_CRON_PRESETS.find((p) => p.key === form.presetKey)
      if (!preset) {
        setFormError('请选择触发时机')
        return
      }
      cron = preset.cron
      label = preset.label
    }

    setSubmitting(true)
    setFormError(null)
    try {
      if (formOpen === 'create') {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
        const { schedule } = await agentApi.createSchedule(token, roomId, { prompt: trimmedPrompt, cron, label, timezone })
        setSchedules((prev) => [schedule, ...prev])
      } else if (formOpen) {
        const target = formOpen
        const { schedule } = await agentApi.updateSchedule(token, roomId, target.id, { prompt: trimmedPrompt, cron, label })
        setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? schedule : s)))
      }
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleEnabled(schedule: Schedule): Promise<void> {
    if (!token) return
    setToggleBusyId(schedule.id)
    setRowError(null)
    try {
      const { schedule: updated } = await agentApi.updateSchedule(token, roomId, schedule.id, { enabled: !schedule.enabled })
      setSchedules((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
    } catch (err) {
      setRowError(err instanceof Error ? err.message : String(err))
    } finally {
      setToggleBusyId(null)
    }
  }

  async function handleRunNow(schedule: Schedule): Promise<void> {
    if (!token) return
    setRunningId(schedule.id)
    setRowError(null)
    try {
      const { taskId } = await agentApi.runScheduleNow(token, roomId, schedule.id)
      // Best-effort local reflection: the run endpoint only returns the new
      // task id, not the refreshed schedule, so we patch in what we know
      // rather than waiting on a refetch the server side doesn't offer yet.
      setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? { ...s, lastRunAt: Date.now(), lastTaskId: taskId } : s)))
    } catch (err) {
      setRowError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunningId(null)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!token || !deleteTarget) return
    setDeleteBusy(true)
    setRowError(null)
    try {
      await agentApi.deleteSchedule(token, roomId, deleteTarget.id)
      setSchedules((prev) => prev.filter((s) => s.id !== deleteTarget.id))
      setDeleteTarget(null)
    } catch (err) {
      setRowError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  function handleOpenLastTask(taskId: string): void {
    // TaskCard/RoomView own task-in-timeline navigation and aren't files this
    // panel is allowed to touch, so this is broadcast the same way the "交给
    // …继续" prefill is (see TaskCard.tsx) — a no-op until a listener exists.
    window.dispatchEvent(new CustomEvent('crewmind:navigate-task', { detail: { taskId } }))
  }

  return (
    <div className="sch-root">
      <div className="sch-section-header">
        <div className="sch-section-title cm-label">定时任务</div>
        <button className="sch-btn sch-btn-solid" onClick={openCreate} disabled={!token}>
          <IconPlus size={13} />
          新建
        </button>
      </div>

      <div className="sch-intro">定时任务会把你写的指令按时发给管家，由它决定用哪个模型、派给哪位同事。</div>

      {unavailable && <div className="sch-hint">定时任务功能暂未上线，敬请期待</div>}
      {loadError && <div className="sch-error">加载定时任务失败：{loadError}</div>}
      {rowError && <div className="sch-error">{rowError}</div>}

      {!loaded && !unavailable && !loadError && (
        <div className="sch-skeletons">
          {[0, 1].map((i) => (
            <div className="sch-skeleton-row" key={i}>
              <span className="cm-skeleton" style={{ height: 12, width: '45%' }} />
              <span className="cm-skeleton" style={{ height: 10, width: '80%' }} />
              <span className="cm-skeleton" style={{ height: 10, width: '55%' }} />
            </div>
          ))}
        </div>
      )}

      {loaded && !unavailable && !loadError && schedules.length === 0 && (
        <div className="sch-empty">还没有定时任务，点击「新建」设置一个。</div>
      )}

      {schedules.length > 0 && (
        <div className="sch-list">
          {schedules.map((schedule) => (
            <div className="sch-row" key={schedule.id}>
              <div className="sch-row-main">
                <div className="sch-row-top">
                  <span className="sch-row-label">{schedule.label}</span>
                  <span className="sch-row-cron">{schedule.cron}</span>
                  {!schedule.enabled && <span className="sch-row-disabled-badge">已停用</span>}
                </div>
                <div className="sch-row-prompt" title={schedule.prompt}>
                  {truncate(schedule.prompt, 100)}
                </div>
                <div className="sch-row-meta">
                  <span>下次运行 {schedule.nextRunAt ? formatClock(schedule.nextRunAt) : '未安排'}</span>
                  <span className="sch-row-meta-sep">·</span>
                  {schedule.lastRunAt ? (
                    schedule.lastTaskId ? (
                      <button
                        type="button"
                        className="sch-row-last-run-link"
                        title={`查看任务 ${schedule.lastTaskId}`}
                        onClick={() => handleOpenLastTask(schedule.lastTaskId!)}
                      >
                        上次运行 {formatClock(schedule.lastRunAt)}
                      </button>
                    ) : (
                      <span>上次运行 {formatClock(schedule.lastRunAt)}</span>
                    )
                  ) : (
                    <span>还没有运行过</span>
                  )}
                </div>
              </div>
              <div className="sch-row-actions">
                <label className="sch-toggle" title={schedule.enabled ? '点击停用' : '点击启用'}>
                  <input
                    type="checkbox"
                    checked={schedule.enabled}
                    disabled={toggleBusyId === schedule.id}
                    onChange={() => handleToggleEnabled(schedule)}
                  />
                  <span className="sch-toggle-track">
                    <span className="sch-toggle-thumb" />
                  </span>
                </label>
                <button className="sch-btn sch-btn-ghost" onClick={() => handleRunNow(schedule)} disabled={runningId === schedule.id}>
                  {runningId === schedule.id ? '运行中…' : '立即运行'}
                </button>
                <button className="sch-btn sch-btn-ghost" onClick={() => openEdit(schedule)}>
                  编辑
                </button>
                <button className="sch-btn sch-btn-ghost sch-btn-danger" onClick={() => setDeleteTarget(schedule)}>
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {formOpen && (
        <ScheduleFormDialog
          mode={formOpen === 'create' ? 'create' : 'edit'}
          form={form}
          setForm={setForm}
          error={formError}
          submitting={submitting}
          onCancel={closeForm}
          onSubmit={handleSubmit}
        />
      )}

      {deleteTarget && (
        <div
          className="sch-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null)
          }}
        >
          <div className="sch-confirm-panel" role="dialog" aria-modal="true" aria-label="删除定时任务确认">
            <div className="sch-confirm-title">删除「{deleteTarget.label}」？</div>
            <div className="sch-confirm-body">删除后这个定时任务不再触发，此操作无法撤销。</div>
            <div className="sch-confirm-actions">
              <button className="sch-btn sch-btn-ghost" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}>
                取消
              </button>
              <button className="sch-btn sch-btn-solid" onClick={handleDelete} disabled={deleteBusy}>
                {deleteBusy ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface ScheduleFormDialogProps {
  mode: 'create' | 'edit'
  form: ScheduleFormState
  setForm: React.Dispatch<React.SetStateAction<ScheduleFormState>>
  error: string | null
  submitting: boolean
  onCancel: () => void
  onSubmit: () => void
}

function ScheduleFormDialog({ mode, form, setForm, error, submitting, onCancel, onSubmit }: ScheduleFormDialogProps): React.ReactElement {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onCancel()
  }

  return (
    <div className="sch-overlay" onClick={handleOverlayClick}>
      <div className="sch-form-panel" role="dialog" aria-modal="true" aria-label={mode === 'create' ? '新建定时任务' : '编辑定时任务'}>
        <div className="sch-form-header">
          <h2 className="sch-form-title">{mode === 'create' ? '新建定时任务' : '编辑定时任务'}</h2>
          <button className="sch-form-close" onClick={onCancel} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </div>
        <div className="sch-form-body">
          <div className="sch-form-section">
            <label className="sch-form-label cm-label">到点触发</label>
            <div className="sch-preset-list">
              {SCHEDULE_CRON_PRESETS.map((preset) => (
                <label key={preset.key} className={`sch-preset-option${form.presetKey === preset.key ? ' sch-preset-option-selected' : ''}`}>
                  <input
                    type="radio"
                    name="schedule-preset"
                    checked={form.presetKey === preset.key}
                    onChange={() => setForm((f) => ({ ...f, presetKey: preset.key }))}
                  />
                  {preset.label}
                </label>
              ))}
              <label className={`sch-preset-option${form.presetKey === CUSTOM_PRESET_KEY ? ' sch-preset-option-selected' : ''}`}>
                <input
                  type="radio"
                  name="schedule-preset"
                  checked={form.presetKey === CUSTOM_PRESET_KEY}
                  onChange={() => setForm((f) => ({ ...f, presetKey: CUSTOM_PRESET_KEY }))}
                />
                高级：自定义 cron
              </label>
            </div>
            {form.presetKey === CUSTOM_PRESET_KEY && (
              <input
                className="sch-cron-input"
                value={form.customCron}
                onChange={(e) => setForm((f) => ({ ...f, customCron: e.target.value }))}
                placeholder="分 时 日 月 星期，例如 0 9 * * *"
              />
            )}
          </div>

          <div className="sch-form-section">
            <label className="sch-form-label cm-label">指令</label>
            <div className="sch-form-hint">到点后这句话会自动发给管家，就像你自己打的一样</div>
            <textarea
              className="sch-prompt-textarea"
              value={form.prompt}
              onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
              placeholder="例如：汇总本周所有任务进度，发一份简报"
              rows={4}
              maxLength={4000}
            />
          </div>

          {error && <div className="sch-form-error">{error}</div>}

          <div className="sch-form-actions">
            <button type="button" className="sch-btn sch-btn-ghost" onClick={onCancel}>
              取消
            </button>
            <button type="button" className="sch-btn sch-btn-solid" onClick={onSubmit} disabled={submitting}>
              {submitting ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
