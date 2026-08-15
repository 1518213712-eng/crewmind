/*
 * Panel kit —— the shared building blocks of Crewmind's management surfaces:
 * the admin console, and the read-only usage view every member can open.
 *
 * Every page is assembled from the same handful of shapes — page header, card,
 * key/value row, list row, field, toggle, empty state — so the two surfaces
 * read as one document rather than a dozen differently-styled dialogs. Styling
 * lives in styles/panelKit.css; nothing here invents a colour, radius or
 * animation of its own.
 */

import React from 'react'
import { artProps, motionPosterKey, motionUrl, type ArtKey, type MotionKey } from '../avatars'
import { useResolvedTheme } from '../theme'
import AmbientVideo from './AmbientMedia'
import '../styles/panelKit.css'

// ===========================================================================
// Page chrome
// ===========================================================================

/**
 * 后台每个分区的页头。
 *
 * `art` 是这个分区的题图（横幅，约 3:1），v4 起**按主题切换**：
 * 浅色是精密仪器族（仪表环 / 节点网络 / 流量光柱…），深色是暗夜引擎族的
 * 发光版本。深色只做了 4 个高频分区，其余分区回落浅色图 + `.cm-art-dim`
 * 压暗 —— 这条回落规则活在 avatars.ts 的 `artProps` 里，这里不用知道。
 *
 * 它是**低调的横幅**，不是主视觉：高度 104px、透明度 .82，标题压在
 * 一层同画布色的渐隐里。目的是让八个分区一眼可辨，而不是让人先看图再找标题。
 *
 * > v3 曾把八张题图整个撤掉，理由是第一轮那批博物版画"太文学化"。
 * > v4 换了素材而不是换了主意：新题图是同一套双主题几何语言的一部分，
 * > 它现在和界面说同一种话，所以重新接回来。
 *
 * `video` 只给一个分区（DESIGN.md §7.2：同屏最多一段）；
 * 它和 `art` 同画幅，某个主题没有那一族视频时只铺静态图，
 * reduced-motion 下 <AmbientVideo> 根本不渲染 <video>。
 */
export function AdminPageHeader({
  title,
  lede,
  actions,
  art,
  video,
}: {
  title: string
  lede?: React.ReactNode
  actions?: React.ReactNode
  art?: ArtKey
  video?: MotionKey
}): React.ReactElement {
  const theme = useResolvedTheme()
  const videoSrc = video ? motionUrl(video, theme) : null
  const posterKey = video ? motionPosterKey(video) : art

  return (
    <header className="ac-page-header">
      {posterKey && (
        <figure className="ac-page-banner" aria-hidden>
          {videoSrc ? (
            <AmbientVideo
              className="ac-page-banner-media"
              src={videoSrc}
              poster={artProps(posterKey, theme).src}
            />
          ) : (
            <img {...artProps(posterKey, theme, 'ac-page-banner-media')} alt="" draggable={false} />
          )}
          <span className="ac-page-banner-scrim" />
        </figure>
      )}
      <div className="ac-page-header-row">
        <div className="ac-page-heading">
          <h1 className="ac-page-title">{title}</h1>
          {lede && <p className="ac-page-lede">{lede}</p>}
        </div>
        {actions && <div className="ac-page-actions">{actions}</div>}
      </div>
    </header>
  )
}

export function AdminCard({
  title,
  hint,
  actions,
  children,
  className,
}: {
  title?: string
  hint?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.ReactElement {
  return (
    <section className={`ac-card${className ? ` ${className}` : ''}`}>
      {(title || actions) && (
        <div className="ac-card-header">
          <div className="ac-card-heading">
            {title && <h2 className="ac-card-title">{title}</h2>}
            {hint && <p className="ac-card-hint">{hint}</p>}
          </div>
          {actions && <div className="ac-card-actions">{actions}</div>}
        </div>
      )}
      <div className="ac-card-body">{children}</div>
    </section>
  )
}

// ===========================================================================
// Data display
// ===========================================================================

export function KeyValueRow({
  label,
  children,
  mono,
}: {
  label: string
  children: React.ReactNode
  mono?: boolean
}): React.ReactElement {
  return (
    <div className="ac-kv-row">
      <span className="ac-kv-label">{label}</span>
      <span className={`ac-kv-value${mono ? ' ac-mono' : ''}`}>{children}</span>
    </div>
  )
}

export type StatusTone = 'ok' | 'warn' | 'bad' | 'idle'

/**
 * A status dot. Never Clay: per the design rules Clay belongs to the single
 * primary action, so "healthy" is ink, "degraded" is a hollow ring and
 * "broken" is the error tone — legible without borrowing the accent.
 */
export function StatusDot({ tone }: { tone: StatusTone }): React.ReactElement {
  return <span className={`ac-dot ac-dot-${tone}`} aria-hidden />
}

export function Badge({
  children,
  tone = 'neutral',
  title,
}: {
  children: React.ReactNode
  tone?: 'neutral' | 'feature' | 'muted'
  title?: string
}): React.ReactElement {
  return (
    <span className={`ac-badge ac-badge-${tone}`} title={title}>
      {children}
    </span>
  )
}

export function EmptyState({
  title,
  body,
  art = 'emptyFolder',
}: {
  title: string
  body?: React.ReactNode
  /** 场景名，不是路径 —— 主题与缺图回落由 avatars.ts 的 artProps 决定。 */
  art?: ArtKey
}): React.ReactElement {
  const theme = useResolvedTheme()
  return (
    <div className="ac-empty">
      <img {...artProps(art, theme, 'ac-empty-plate')} alt="" />
      <div className="ac-empty-title">{title}</div>
      {body && <p className="ac-empty-body">{body}</p>}
    </div>
  )
}

/** Skeleton rows stand in for a "加载中…" string, per the design rules. */
export function SkeletonRows({ rows = 3 }: { rows?: number }): React.ReactElement {
  return (
    <div className="ac-skeletons">
      {Array.from({ length: rows }, (_, i) => (
        <div className="ac-skeleton-row" key={i}>
          <span className="cm-skeleton ac-skeleton-line ac-skeleton-line-title" />
          <span className="cm-skeleton ac-skeleton-line" />
        </div>
      ))}
    </div>
  )
}

export function Note({
  children,
  tone = 'info',
}: {
  children: React.ReactNode
  tone?: 'info' | 'error' | 'success'
}): React.ReactElement {
  return <div className={`ac-note ac-note-${tone}`}>{children}</div>
}

// ===========================================================================
// Form controls
// ===========================================================================

export function Field({
  label,
  hint,
  htmlFor,
  children,
  error,
}: {
  label: string
  hint?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
  error?: string | null
}): React.ReactElement {
  return (
    <div className="ac-field">
      <label className="ac-field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <div className="ac-field-hint">{hint}</div>}
      {error && <div className="ac-field-error">{error}</div>}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: string
}): React.ReactElement {
  return (
    <label className="ac-toggle" title={label}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
      />
      <span className="ac-toggle-track" />
    </label>
  )
}

/**
 * Destructive buttons that arm on first click and fire on the second. Cheaper
 * than a confirmation dialog for rows that are trivially recreated, and it
 * keeps every list from sprouting its own modal.
 */
export function useArmedAction(): [string | null, (id: string) => boolean, () => void] {
  const [armedId, setArmedId] = React.useState<string | null>(null)
  const arm = React.useCallback(
    (id: string): boolean => {
      if (armedId === id) {
        setArmedId(null)
        return true
      }
      setArmedId(id)
      return false
    },
    [armedId],
  )
  const disarm = React.useCallback(() => setArmedId(null), [])
  return [armedId, arm, disarm]
}

// ===========================================================================
// Formatting
// ===========================================================================

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`
  return `${(n / 1_000_000).toFixed(2)}M`
}

/**
 * Money, at a precision a human can read. `formatCost` in utils/format.ts is
 * fixed at four decimals, which turns every real number into accounting noise
 * ($12.3400) and every sub-cent one into false precision. Below a cent we keep
 * four places because that is where the digits actually live.
 */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '—'
  if (usd === 0) return '$0'
  if (Math.abs(usd) < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}

export function formatDateTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '0 B'
  if (size < 1024) return `${size} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = size / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`
}

/**
 * The single place a cost is turned into text.
 *
 * A subscription runtime (Claude Code, Codex) bills a flat plan, so the server
 * stores `costUsd: null` for it and the aggregate sums that to 0. Printing
 * "$0.0000" told everyone their most expensive work was free. Four outcomes:
 *
 *   subscription -> 「订阅额度」 — a plan covers it, there is no per-token price
 *   unpriced     -> 「未计价」 — metered, but the server has no price for this
 *                   model. Deliberately NOT called 订阅额度: saying a
 *                   pay-per-token provider is on a plan is simply false.
 *   estimated    -> 「约 $x.xx」, from the local price table
 *   metered      -> 「$x.xx」
 *
 * In the first two cases tokens carry the page instead.
 */
export function CostValue({
  costUsd,
  estimated,
  subscription,
  hasUsage = true,
}: {
  costUsd: number | null
  estimated?: boolean
  /** The bucket's provider bills a subscription plan rather than per token. */
  subscription?: boolean
  /** False for a genuinely empty bucket, where "$0" is the honest answer. */
  hasUsage?: boolean
}): React.ReactElement {
  if (subscription) {
    return (
      <span className="ac-cost ac-cost-plan" title="这家供应商按订阅套餐结算，没有按 token 计的成本 —— 看 token 数。">
        订阅额度
      </span>
    )
  }
  if (costUsd === null || (hasUsage && costUsd <= 0)) {
    return (
      <span
        className="ac-cost ac-cost-plan"
        title="服务端没有这个模型的价格表，或这笔用量来自订阅运行时，按量成本无从折算 —— 看 token 数。"
      >
        未计价
      </span>
    )
  }
  return (
    <span className="ac-cost" title={estimated ? '由本地价格表估算，可能与账单有出入' : undefined}>
      {estimated ? '约 ' : ''}
      {formatUsd(costUsd)}
    </span>
  )
}
