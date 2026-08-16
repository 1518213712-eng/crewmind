/*
 * 供应商额度 —— "how much is left", from the vendor rather than from us.
 *
 * Three shapes, because vendors genuinely differ:
 *   subscription (Claude Code / Codex) -> rolling windows, each a quiet bar
 *                                          with a "resets in N hours" caption
 *   api with a balance (e.g. DeepSeek)  -> the account balance, as money
 *   neither                             -> ONLY what was used. Never a guessed
 *                                          remainder: a made-up "80% left" is
 *                                          worse than an honest blank.
 *
 * `GET /api/usage/quota` is landing in parallel on the server, so a 404 is
 * expected for now and the whole card degrades to the used-tokens fallback.
 * That degradation is permanent behaviour, not scaffolding — plenty of vendors
 * will never expose a quota endpoint.
 */

import React, { useEffect, useState } from 'react'
import type { ProviderQuota, QuotaWindow } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as adminApi from '../../adminApi'
import { AdminCard, Badge, Note, SkeletonRows, formatTokens } from '../panelKit'
import { providerIconFor } from '../ProviderIcons'

/** What we can still show when the live probe gives us nothing. */
export interface QuotaFallback {
  providerId: string
  providerName: string
  kind: 'api' | 'subscription'
  usedTokens: number
}

function formatResetIn(resetsAt: number | undefined): string | null {
  if (!resetsAt) return null
  const diff = resetsAt - Date.now()
  if (diff <= 0) return '即将重置'
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return `${minutes} 分钟后重置`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} 小时后重置`
  return `${Math.round(hours / 24)} 天后重置`
}

function windowTone(usedPercent: number): 'ok' | 'warning' | 'danger' {
  if (usedPercent >= 90) return 'danger'
  if (usedPercent >= 75) return 'warning'
  return 'ok'
}

/**
 * Balances are NOT all in dollars — DeepSeek reports CNY. Printing a bare "$"
 * in front of a yuan figure would misstate the number by an order of magnitude,
 * so unknown currencies keep their ISO code rather than borrowing a symbol.
 */
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  CNY: '¥',
  JPY: '¥',
  EUR: '€',
  GBP: '£',
}

function formatBalance(amount: number, currency: string): string {
  const figure = amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const symbol = CURRENCY_SYMBOLS[currency.toUpperCase()]
  return symbol ? `${symbol}${figure}` : `${figure} ${currency}`
}

function formatProbedAt(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const sameDay = d.toDateString() === new Date().toDateString()
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return sameDay ? clock : `${d.getMonth() + 1}月${d.getDate()}日 ${clock}`
}

function WindowBar({ window: w }: { window: QuotaWindow }): React.ReactElement {
  const pct = Math.max(0, Math.min(100, w.usedPercent))
  const tone = windowTone(pct)
  const reset = formatResetIn(w.resetsAt)
  return (
    <div className="ac-quota-window">
      <div className="ac-quota-window-top">
        <span className="ac-quota-window-label">{w.label}</span>
        <span className="ac-quota-window-pct">{Math.round(pct)}%</span>
      </div>
      <div className={`ac-bar-track ac-bar-track-${tone}`}>
        <div className={`ac-bar-fill ac-bar-fill-${tone}`} style={{ width: `${pct}%` }} />
      </div>
      {reset && <div className="ac-quota-window-reset">{reset}</div>}
    </div>
  )
}

function QuotaRow({ quota }: { quota: ProviderQuota }): React.ReactElement {
  const windows = quota.windows ?? []
  const hasLive = windows.length > 0 || !!quota.balance
  // Live figures WITH a reason attached mean the vendor probe failed and what
  // we are showing is the last session's snapshot. Saying so is the difference
  // between a number you can act on and one you should double-check.
  const stale = hasLive && !!quota.unavailableReason

  return (
    <li className="ac-quota-row">
      <div className="ac-quota-head">
        <span className="ac-quota-icon" aria-hidden>
          {providerIconFor({ id: quota.providerId, name: quota.providerName })}
        </span>
        <span className="ac-quota-name">{quota.providerName}</span>
        <Badge tone={quota.kind === 'api' ? 'neutral' : 'feature'}>{quota.kind === 'api' ? 'API' : '订阅'}</Badge>
        {stale && <Badge tone="muted">快照</Badge>}
        <span className="ac-quota-used">近 30 天用了 {formatTokens(quota.usedTokens)} tokens</span>
      </div>

      {windows.length > 0 && (
        <div className="ac-quota-windows">
          {windows.map((w) => (
            <WindowBar window={w} key={w.label} />
          ))}
        </div>
      )}

      {quota.balance && (
        <div className="ac-quota-balance">
          账户余额
          <strong className="ac-quota-balance-amount">
            {formatBalance(quota.balance.amount, quota.balance.currency)}
          </strong>
        </div>
      )}

      {/* unavailableReason is a complete, human-written sentence from the
          server — shown verbatim rather than paraphrased into a code. */}
      {quota.unavailableReason && (
        <div className="ac-quota-note">
          {quota.unavailableReason}
          {!hasLive && ' 只显示已用量，不推测剩余。'}
        </div>
      )}
      {!hasLive && !quota.unavailableReason && (
        <div className="ac-quota-note">该供应商不提供实时额度查询，只显示已用量，不推测剩余。</div>
      )}
      {hasLive && quota.fetchedAt && (
        <div className="ac-quota-note">{stale ? '快照时间' : '抓取于'} {formatProbedAt(quota.fetchedAt)}</div>
      )}
    </li>
  )
}

export default function ProviderQuotaCard({
  fallback,
  totalsNote,
}: {
  fallback: QuotaFallback[]
  /** The page's grand-total line — folded in here instead of its own stat-card row. */
  totalsNote?: React.ReactNode
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [quotas, setQuotas] = useState<ProviderQuota[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [degraded, setDegraded] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoading(true)
    setDegraded(null)
    adminApi
      .getProviderQuotas(token)
      .then(({ quotas: list }) => {
        if (!cancelled) setQuotas(list)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // Any failure lands in the same place: show what we know locally and
        // say the live figure is missing. No half-broken card.
        setQuotas(null)
        setDegraded(
          adminApi.isNotImplemented(err) ? '这台服务器还没有实时额度接口。' : adminApi.errorText(err),
        )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  return (
    <AdminCard title="供应商额度" hint="用了多少、还剩多少。剩余额度直接来自厂商，我们不做推算。">
      {totalsNote && <p className="ac-quota-totals">{totalsNote}</p>}
      {loading && <SkeletonRows rows={2} />}

      {!loading && quotas && quotas.length > 0 && (
        <ul className="ac-quota-list">
          {quotas.map((q) => (
            <QuotaRow quota={q} key={q.providerId} />
          ))}
        </ul>
      )}

      {!loading && quotas && quotas.length === 0 && <Note>还没有配置任何供应商。</Note>}

      {!loading && !quotas && (
        <>
          <Note>实时额度暂不可用：{degraded} 下面是本地统计出来的已用量。</Note>
          {fallback.length === 0 ? (
            <Note>还没有配置任何供应商。</Note>
          ) : (
            <ul className="ac-quota-list">
              {fallback.map((f) => (
                <li className="ac-quota-row" key={f.providerId}>
                  <div className="ac-quota-head">
                    <span className="ac-quota-icon" aria-hidden>
                      {providerIconFor({ id: f.providerId, name: f.providerName })}
                    </span>
                    <span className="ac-quota-name">{f.providerName}</span>
                    <Badge tone={f.kind === 'api' ? 'neutral' : 'feature'}>{f.kind === 'api' ? 'API' : '订阅'}</Badge>
                    <span className="ac-quota-used">近 30 天用了 {formatTokens(f.usedTokens)} tokens</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </AdminCard>
  )
}
