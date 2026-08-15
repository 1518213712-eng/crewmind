/*
 * 用量视图 —— shared by the member-facing panel and the admin console.
 *
 * It is the SAME component in both places, because the numbers are the same
 * numbers: hiding consumption from the people doing the consuming just makes
 * them careless. The only thing that changes is `editable`, which decides
 * whether the budgets card offers a pencil.
 *
 * Four blocks, deliberately in this order: how much is left (quota, with the
 * grand total folded into its header) -> when it was spent (calendar) -> who
 * spent it (member / room buckets) -> what the ceiling is (budgets). Per-model
 * and per-agent breakdowns, and per-task counts, were cut: they're the kind of
 * detail an operator drills into from logs, not what belongs on a page meant
 * to be glanced at.
 *
 * Tokens lead, money follows. Subscription runtimes report `costUsd: null`,
 * which the server sums to 0 — printing "$0.0000" beside millions of tokens
 * said "this was free" when it meant "we don't price this". See CostValue.
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { UsageSummary } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import * as adminApi from '../../adminApi'
import type { UsageHeatmap as HeatmapData } from '../../adminApi'
import UsageHeatmap from './UsageHeatmap'
import ProviderQuotaCard, { type QuotaFallback } from './ProviderQuotaCard'
import BudgetsCard from './BudgetsCard'
import { AdminCard, CostValue, EmptyState, Note, SkeletonRows, formatTokens } from '../panelKit'
import { ART } from '../../avatars'
import '../../styles/usage.css'

export type RangeKey = '7d' | '30d' | 'all'

const RANGE_LABELS: Record<RangeKey, string> = {
  '7d': '近 7 天',
  '30d': '近 30 天',
  all: '全部',
}

const DAY_MS = 24 * 60 * 60 * 1000

function rangeBounds(key: RangeKey): { since: number; until: number } {
  const until = Date.now()
  if (key === '7d') return { since: until - 7 * DAY_MS, until }
  if (key === '30d') return { since: until - 30 * DAY_MS, until }
  return { since: 0, until }
}

function totalTokens(usage: UsageSummary['total']['usage']): number {
  return usage.inputTokens + usage.outputTokens + usage.cachedInputTokens
}

function BucketTable({
  title,
  emptyLabel,
  buckets,
}: {
  title: string
  emptyLabel: string
  buckets: UsageSummary['byUser']
}): React.ReactElement {
  // Bars measure TOKENS. With a subscription provider in the mix a cost-scaled
  // chart is all zeroes and says nothing about who is consuming the server.
  const maxTokens = useMemo(() => buckets.reduce((max, b) => Math.max(max, totalTokens(b.usage)), 0), [buckets])

  return (
    <div className="ac-bucket-card">
      <h3 className="ac-bucket-title">{title}</h3>
      {buckets.length === 0 ? (
        <div className="ac-bucket-empty">{emptyLabel}</div>
      ) : (
        <ul className="ac-bucket-list">
          {buckets.map((b) => {
            const tokens = totalTokens(b.usage)
            const pct = maxTokens > 0 ? Math.max((tokens / maxTokens) * 100, tokens > 0 ? 2 : 0) : 0
            return (
              <li className="ac-bucket-row" key={b.key}>
                <div className="ac-bucket-row-top">
                  <span className="ac-bucket-label" title={b.label}>
                    {b.label || '未命名'}
                  </span>
                  <span className="ac-bucket-tokens">{formatTokens(tokens)} tokens</span>
                </div>
                <div className="ac-bar-track">
                  <div className="ac-bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="ac-bucket-row-meta">
                  <CostValue costUsd={b.costUsd} estimated={b.costEstimated} hasUsage={b.taskCount > 0} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function RangePicker({
  value,
  onChange,
}: {
  value: RangeKey
  onChange: (next: RangeKey) => void
}): React.ReactElement {
  return (
    <div className="ac-segment" role="group" aria-label="时间范围">
      {(Object.keys(RANGE_LABELS) as RangeKey[]).map((key) => (
        <button
          type="button"
          key={key}
          className={`ac-segment-btn${value === key ? ' ac-segment-btn-active' : ''}`}
          onClick={() => onChange(key)}
        >
          {RANGE_LABELS[key]}
        </button>
      ))}
    </div>
  )
}

export default function UsageView({
  editable = false,
  rangeKey,
  onRangeChange,
}: {
  /** True only inside the admin console: enables editing budgets. */
  editable?: boolean
  /** Lifted so the host can put the range chips in its own header. */
  rangeKey: RangeKey
  onRangeChange: (next: RangeKey) => void
}): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token

  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null)
  const [heatmapLoading, setHeatmapLoading] = useState(true)
  const [heatmapError, setHeatmapError] = useState<string | null>(null)

  // Provider kinds are what let a bucket say 「订阅额度」 instead of "$0".
  useEffect(() => {
    if (!state.providersLoaded) actions.loadProviders().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const subscriptionProviderIds = useMemo(
    () => new Set(state.providers.filter((p) => p.kind === 'subscription').map((p) => p.id)),
    [state.providers],
  )

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    const { since, until } = rangeBounds(rangeKey)
    api
      .getUsageSummary(token, since, until)
      .then(({ summary: s }) => {
        if (!cancelled) setSummary(s)
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, rangeKey])

  // The calendar reads the server's per-day aggregate rather than the summary,
  // and is loaded once: it always shows the last few months regardless of the
  // range chips, which is the whole point of a calendar.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    setHeatmapLoading(true)
    setHeatmapError(null)
    adminApi
      .loadUsageHeatmap(token)
      .then((data) => {
        if (!cancelled) setHeatmap(data)
      })
      .catch((err: unknown) => {
        if (!cancelled) setHeatmapError(adminApi.errorText(err))
      })
      .finally(() => {
        if (!cancelled) setHeatmapLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const total = summary?.total
  const grandTokens = total ? totalTokens(total.usage) : 0

  // Folded into the quota card's header instead of a standalone stat-card row —
  // one line, not a whole block, for the number that used to lead the page.
  const totalsNote =
    total && total.taskCount > 0 ? (
      <>
        {RANGE_LABELS[rangeKey]}共 <strong>{formatTokens(grandTokens)}</strong> tokens
        {' · '}
        <CostValue costUsd={total.costUsd} estimated={total.costEstimated} hasUsage />
      </>
    ) : undefined

  // Local fallback for the quota card while `GET /api/usage/quota` is missing.
  const quotaFallback: QuotaFallback[] = useMemo(() => {
    const byProvider = new Map((summary?.byProvider ?? []).map((b) => [b.key, b]))
    return state.providers.map((p) => ({
      providerId: p.id,
      providerName: p.name,
      kind: p.kind,
      usedTokens: totalTokens(byProvider.get(p.id)?.usage ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }),
    }))
  }, [state.providers, summary])

  return (
    <>
      <ProviderQuotaCard fallback={quotaFallback} totalsNote={totalsNote} />

      <AdminCard
        title="每日用量"
        hint="一格一天，颜色越深当天 token 用得越多。按供应商与模型切换，看得出是谁在什么时候烧的。"
      >
        {heatmapLoading && <SkeletonRows rows={2} />}
        {!heatmapLoading && heatmapError && <Note tone="error">{heatmapError}</Note>}
        {!heatmapLoading && heatmap && heatmap.rowCount === 0 && (
          <EmptyState
            title="还没有任何用量记录"
            body="等群里跑过第一个任务，这张日历就会亮起来。"
            art={ART.emptySearch}
          />
        )}
        {!heatmapLoading && heatmap && heatmap.rowCount > 0 && (
          <UsageHeatmap data={heatmap} subscriptionProviderIds={subscriptionProviderIds} />
        )}
      </AdminCard>

      <AdminCard
        title="分组统计"
        hint={RANGE_LABELS[rangeKey]}
        actions={<RangePicker value={rangeKey} onChange={onRangeChange} />}
      >
        {loadError && <Note tone="error">{loadError}</Note>}
        {loading && <SkeletonRows rows={2} />}
        {!loading && total && total.taskCount === 0 && (
          <EmptyState
            title="这段时间没有任何用量"
            body="换一个时间范围，或者去群里让 agent 干点活。"
            art={ART.emptySearch}
          />
        )}
        {!loading && total && total.taskCount > 0 && summary && (
          <div className="ac-bucket-grid">
            <BucketTable title="按成员" emptyLabel="暂无数据" buckets={summary.byUser} />
            <BucketTable title="按群聊" emptyLabel="暂无数据" buckets={summary.byRoom} />
          </div>
        )}
      </AdminCard>

      <BudgetsCard editable={editable} memberOptions={summary?.byUser ?? []} />
    </>
  )
}
