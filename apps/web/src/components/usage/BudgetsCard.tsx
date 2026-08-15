/*
 * 预算 —— spend ceilings.
 *
 * Split from the usage view because the read and write halves have different
 * audiences: every member may SEE that the team is at 80% of its monthly cap
 * (that is what stops the surprise), but only an admin may move the cap. The
 * `editable` prop is the whole difference; `GET /api/budgets` is open to any
 * member, `PUT` is the admin console's business.
 */

import React, { useEffect, useState } from 'react'
import type { Budget, UsageBucket } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import { AdminCard, Badge, EmptyState, Field, Note, SkeletonRows, formatUsd } from '../panelKit'
import { ART } from '../../avatars'

interface BudgetFormState {
  scope: Budget['scope']
  scopeId: string
  label: string
  limitUsdInput: string
  periodDays: number
}

function emptyForm(): BudgetFormState {
  return { scope: 'global', scopeId: '', label: '', limitUsdInput: '', periodDays: 30 }
}

function rowKey(scope: Budget['scope'], scopeId: string | null): string {
  return `${scope}:${scopeId ?? ''}`
}

function scopeLabel(scope: Budget['scope']): string {
  if (scope === 'global') return '全局'
  if (scope === 'user') return '成员'
  return '群聊'
}

function budgetTone(spentUsd: number, limitUsd: number | null): 'ok' | 'warning' | 'danger' {
  if (limitUsd === null || limitUsd <= 0) return 'ok'
  const ratio = spentUsd / limitUsd
  if (ratio >= 1) return 'danger'
  if (ratio >= 0.8) return 'warning'
  return 'ok'
}

export default function BudgetsCard({
  editable,
  memberOptions,
}: {
  editable: boolean
  /** Member id/name pairs, sourced from the usage summary's byUser buckets. */
  memberOptions: UsageBucket[]
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [budgets, setBudgets] = useState<Budget[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<BudgetFormState>(emptyForm())
  const [submitting, setSubmitting] = useState(false)

  function refresh(): void {
    if (!token) return
    setLoading(true)
    setError(null)
    api
      .listBudgets(token)
      .then(({ budgets: b }) => setBudgets(b))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }

  useEffect(refresh, [token])

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (form.scope !== 'global' && !form.scopeId) {
      setError(form.scope === 'user' ? '请选择成员' : '请选择群聊')
      return
    }
    const limitUsd = form.limitUsdInput.trim() === '' ? null : Number(form.limitUsdInput)
    if (limitUsd !== null && (!Number.isFinite(limitUsd) || limitUsd < 0)) {
      setError('预算上限必须是非负数字，或留空表示不限')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      if (!token) throw new Error('未登录')
      const label =
        form.label.trim() ||
        (form.scope === 'global'
          ? '全局预算'
          : form.scope === 'user'
            ? memberOptions.find((m) => m.key === form.scopeId)?.label || form.scopeId
            : state.rooms.find((r) => r.id === form.scopeId)?.name || form.scopeId)
      await api.putBudget(token, {
        scope: form.scope,
        scopeId: form.scope === 'global' ? null : form.scopeId,
        label,
        limitUsd,
        periodDays: form.periodDays,
      })
      setFormOpen(false)
      setForm(emptyForm())
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AdminCard
      title="预算"
      hint={
        editable
          ? '上限只约束按量计费的用量；订阅供应商没有按量成本，不受预算限制。'
          : '由管理员设置。上限只约束按量计费的用量，订阅供应商不受影响。'
      }
      actions={
        editable && !formOpen ? (
          <button
            type="button"
            className="ac-btn ac-btn-outline"
            onClick={() => {
              setForm(emptyForm())
              setError(null)
              setFormOpen(true)
            }}
          >
            新增预算
          </button>
        ) : undefined
      }
    >
      {error && !formOpen && <Note tone="error">{error}</Note>}
      {loading && <SkeletonRows rows={2} />}

      {!loading && budgets.length === 0 && !formOpen && (
        <EmptyState
          title="还没有设置预算"
          body={editable ? '不设上限也能跑，只是没人拦着花超。' : '管理员还没有给这台服务器设花费上限。'}
          art={ART.emptyFolder}
        />
      )}

      {!loading && budgets.length > 0 && (
        <ul className="ac-budget-list">
          {budgets.map((b) => {
            const tone = budgetTone(b.spentUsd, b.limitUsd)
            const pct = b.limitUsd && b.limitUsd > 0 ? Math.min((b.spentUsd / b.limitUsd) * 100, 100) : 0
            return (
              <li className="ac-budget-row" key={rowKey(b.scope, b.scopeId)}>
                <div className="ac-budget-top">
                  <Badge tone="neutral">{scopeLabel(b.scope)}</Badge>
                  <span className="ac-budget-label">{b.label}</span>
                  <span className="ac-budget-period">近 {b.periodDays} 天</span>
                  {editable && (
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-quiet"
                      onClick={() => {
                        setForm({
                          scope: b.scope,
                          scopeId: b.scopeId ?? '',
                          label: b.label,
                          limitUsdInput: b.limitUsd === null ? '' : String(b.limitUsd),
                          periodDays: b.periodDays,
                        })
                        setError(null)
                        setFormOpen(true)
                      }}
                    >
                      编辑
                    </button>
                  )}
                </div>
                <div className={`ac-bar-track ac-bar-track-${tone}`}>
                  <div className={`ac-bar-fill ac-bar-fill-${tone}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="ac-budget-meta">
                  已用 {formatUsd(b.spentUsd)} / {b.limitUsd === null ? '不限' : formatUsd(b.limitUsd)}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editable && formOpen && (
        <form className="ac-form ac-form-inset" onSubmit={handleSubmit}>
          <Field label="范围" htmlFor="ac-b-scope">
            <select
              id="ac-b-scope"
              className="ac-select"
              value={form.scope}
              onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value as Budget['scope'], scopeId: '' }))}
            >
              <option value="global">全局</option>
              <option value="user">成员</option>
              <option value="room">群聊</option>
            </select>
          </Field>

          {form.scope === 'user' && (
            <Field
              label="成员"
              htmlFor="ac-b-user"
              hint={memberOptions.length === 0 ? '当前时间范围内还没有成员用量记录，先把范围切到「全部」。' : undefined}
            >
              <select
                id="ac-b-user"
                className="ac-select"
                value={form.scopeId}
                disabled={memberOptions.length === 0}
                onChange={(e) => setForm((f) => ({ ...f, scopeId: e.target.value }))}
              >
                <option value="">请选择成员</option>
                {memberOptions.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {form.scope === 'room' && (
            <Field label="群聊" htmlFor="ac-b-room">
              <select
                id="ac-b-room"
                className="ac-select"
                value={form.scopeId}
                onChange={(e) => setForm((f) => ({ ...f, scopeId: e.target.value }))}
              >
                <option value="">请选择群聊</option>
                {state.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field label="名称" htmlFor="ac-b-label" hint="留空则按范围自动生成。">
            <input
              id="ac-b-label"
              className="ac-input"
              value={form.label}
              onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
              maxLength={80}
            />
          </Field>

          <div className="ac-form-grid">
            <Field label="上限（美元）" htmlFor="ac-b-limit" hint="留空 = 不限。">
              <input
                id="ac-b-limit"
                className="ac-input"
                type="number"
                min={0}
                step="0.01"
                value={form.limitUsdInput}
                onChange={(e) => setForm((f) => ({ ...f, limitUsdInput: e.target.value }))}
                placeholder="例如 50"
              />
            </Field>
            <Field label="周期（天）" htmlFor="ac-b-period">
              <input
                id="ac-b-period"
                className="ac-input"
                type="number"
                min={1}
                step="1"
                value={form.periodDays}
                onChange={(e) =>
                  setForm((f) => ({ ...f, periodDays: Math.max(1, Math.floor(Number(e.target.value) || 1)) }))
                }
              />
            </Field>
          </div>

          {error && <Note tone="error">{error}</Note>}

          <div className="ac-form-actions">
            <button type="button" className="ac-btn ac-btn-outline" onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button type="submit" className="ac-btn ac-btn-primary" disabled={submitting}>
              {submitting ? '保存中…' : '保存'}
            </button>
          </div>
        </form>
      )}
    </AdminCard>
  )
}
