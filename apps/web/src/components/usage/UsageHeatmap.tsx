/*
 * 用量热力图 —— a contribution-graph calendar of daily token spend.
 *
 * Why it earns its place on this page: the bucket tables answer "who spent the
 * most", but not "when", and "when" is the question an operator actually has —
 * a runaway schedule, a weekend nobody was working, the day someone wired up a
 * new MCP server. One square per day makes that legible at a glance in a way a
 * ranked list never does.
 *
 * Intensity is TOKENS, not dollars: subscription runtimes report no price at
 * all (see CostValue in ./ui), so a money-shaded calendar would show the
 * heaviest weeks as blank. Tokens are the one figure every provider reports.
 *
 * Colour is a warm data ramp — parchment through oat to clay. This is data ink
 * rather than decoration, which is why clay appears here without breaking the
 * "clay is only for the primary action" rule: the darkest squares ARE the
 * information. No cool hues, no gradients, no per-square animation.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { HeatDay, HeatSeries, UsageHeatmap as HeatmapData } from '../../adminApi'
import { HEATMAP_WEEKS, dayKey } from '../../adminApi'
import { CostValue, formatTokens } from '../panelKit'

const MIN_WEEKS = 12
/** Shared with the fetch window, so the grid can never outrun the data. */
const MAX_WEEKS = HEATMAP_WEEKS
const GAP = 4
const IDEAL_CELL = 22
const MIN_CELL = 10
/** Room for the Mon/Wed/Fri gutter labels. */
const GUTTER = 34

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']
/** Only every other row gets a label, or the gutter turns into a wall of text. */
const LABELLED_ROWS = new Set([0, 2, 4])

interface GridCell {
  ts: number
  key: string
  /** Days after today, drawn as a hole so the last column keeps its shape. */
  future: boolean
}

function startOfDay(d: Date): Date {
  const copy = new Date(d)
  copy.setHours(0, 0, 0, 0)
  return copy
}

/** Monday of the week containing `date`. Weeks read Mon→Sun, as in China. */
function mondayOf(date: Date): Date {
  const d = startOfDay(date)
  const weekday = (d.getDay() + 6) % 7 // 0 = Monday
  d.setDate(d.getDate() - weekday)
  return d
}

function buildGrid(weeks: number): GridCell[][] {
  const today = startOfDay(new Date())
  const lastMonday = mondayOf(today)
  const start = new Date(lastMonday)
  start.setDate(start.getDate() - (weeks - 1) * 7)

  const columns: GridCell[][] = []
  for (let w = 0; w < weeks; w += 1) {
    const column: GridCell[] = []
    for (let row = 0; row < 7; row += 1) {
      const day = new Date(start)
      day.setDate(day.getDate() + w * 7 + row)
      column.push({ ts: day.getTime(), key: dayKey(day.getTime()), future: day.getTime() > today.getTime() })
    }
    columns.push(column)
  }
  return columns
}

/**
 * Quantile thresholds over the non-empty days, not a straight fraction of the
 * maximum: one runaway backfill day would otherwise flatten every normal day
 * into the palest square and the calendar would say nothing.
 */
type Scale = [number, number, number]

function buildScale(days: Map<string, HeatDay>): Scale {
  const values = Array.from(days.values())
    .map((d) => d.tokens)
    .filter((n) => n > 0)
    .sort((a, b) => a - b)
  if (values.length === 0) return [0, 0, 0]
  const at = (q: number): number => values[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0
  return [at(0.25), at(0.5), at(0.75)]
}

function levelFor(tokens: number, scale: Scale): 0 | 1 | 2 | 3 | 4 {
  if (tokens <= 0) return 0
  if (tokens <= scale[0]) return 1
  if (tokens <= scale[1]) return 2
  if (tokens <= scale[2]) return 3
  return 4
}

function formatDayLabel(ts: number): string {
  const d = new Date(ts)
  const weekday = WEEKDAY_LABELS[(d.getDay() + 6) % 7]
  return `${d.getMonth() + 1}月${d.getDate()}日 周${weekday}`
}

interface HoverState {
  day: HeatDay | null
  ts: number
  /** Anchor position within the grid wrapper, in px. */
  x: number
  y: number
}

export default function UsageHeatmap({
  data,
  subscriptionProviderIds,
}: {
  data: HeatmapData
  subscriptionProviderIds: Set<string>
}): React.ReactElement {
  const [seriesKey, setSeriesKey] = useState('all')
  const [weeks, setWeeks] = useState(MAX_WEEKS)
  const [cell, setCell] = useState(IDEAL_CELL)
  const [hover, setHover] = useState<HoverState | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  // The grid sizes itself to the container: more weeks when there is room,
  // smaller squares when there is not. Never wider than its box — a horizontal
  // scrollbar on a calendar is a bug, not a feature.
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    function measure(width: number): void {
      const avail = Math.max(0, width - GUTTER)
      let nextWeeks = Math.floor(avail / (IDEAL_CELL + GAP))
      nextWeeks = Math.max(MIN_WEEKS, Math.min(MAX_WEEKS, nextWeeks))
      let nextCell = Math.floor(avail / nextWeeks) - GAP
      nextCell = Math.max(MIN_CELL, Math.min(IDEAL_CELL, nextCell))
      setWeeks(nextWeeks)
      setCell(nextCell)
    }
    function remeasure(): void {
      if (wrapRef.current) measure(wrapRef.current.clientWidth)
    }
    remeasure()
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) measure(entry.contentRect.width)
    })
    observer.observe(el)
    // Belt and braces: ResizeObserver covers the case where the card changes
    // width without the window doing so (a panel opening beside it), and the
    // resize listener covers embedders where the observer never fires — some
    // remote-controlled/emulated viewports resize the page without notifying it.
    window.addEventListener('resize', remeasure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', remeasure)
    }
  }, [])

  // `data.series` always carries the aggregate at index 0, but the type does
  // not promise a non-empty array, so an empty calendar is the fallback.
  const series: HeatSeries = useMemo(
    () =>
      data.series.find((s) => s.key === seriesKey) ??
      data.series[0] ?? {
        key: 'all',
        label: '全部',
        providerId: null,
        model: null,
        days: new Map<string, HeatDay>(),
        totalTokens: 0,
      },
    [data.series, seriesKey],
  )

  // A series can vanish when the record window shifts; fall back rather than
  // rendering an empty calendar with a selected chip that no longer exists.
  useEffect(() => {
    if (!data.series.some((s) => s.key === seriesKey)) setSeriesKey('all')
  }, [data.series, seriesKey])

  const grid = useMemo(() => buildGrid(weeks), [weeks])
  const scale = useMemo(() => buildScale(series?.days ?? new Map()), [series])

  const subscription = series?.providerId ? subscriptionProviderIds.has(series.providerId) : false

  // Month captions: one per column whose Monday starts a new month. Keyed off
  // the Monday alone, so two columns that both straddle a month boundary can
  // never both claim the label.
  const monthLabels = useMemo(
    () =>
      grid.map((column, index) => {
        const monday = column[0]
        const previousMonday = grid[index - 1]?.[0]
        if (!monday || !previousMonday) return null
        const month = new Date(monday.ts).getMonth()
        return month === new Date(previousMonday.ts).getMonth() ? null : `${month + 1}月`
      }),
    [grid],
  )

  const useSelect = data.series.length > 8

  function handleEnter(e: React.MouseEvent<HTMLDivElement>, item: GridCell): void {
    if (item.future) return
    const wrap = wrapRef.current
    if (!wrap) return
    const cellRect = e.currentTarget.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    setHover({
      day: series.days.get(item.key) ?? null,
      ts: item.ts,
      x: cellRect.left - wrapRect.left + cellRect.width / 2,
      y: cellRect.top - wrapRect.top,
    })
  }

  const totalDays = series ? series.days.size : 0

  return (
    <div className="ac-heatmap">
      <div className="ac-heatmap-controls">
        {useSelect ? (
          <select
            className="ac-select ac-heatmap-select"
            value={seriesKey}
            onChange={(e) => setSeriesKey(e.target.value)}
            aria-label="选择供应商与模型"
          >
            {data.series.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        ) : (
          <div className="ac-segment ac-heatmap-tabs" role="group" aria-label="选择供应商与模型">
            {data.series.map((s) => (
              <button
                type="button"
                key={s.key}
                className={`ac-segment-btn${s.key === seriesKey ? ' ac-segment-btn-active' : ''}`}
                onClick={() => setSeriesKey(s.key)}
                title={s.label}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="ac-heatmap-grid-wrap" ref={wrapRef} onMouseLeave={() => setHover(null)}>
        <div className="ac-heatmap-months" style={{ marginLeft: GUTTER }}>
          {monthLabels.map((label, index) => (
            <span
              className="ac-heatmap-month"
              key={index}
              style={{ width: cell, marginRight: index === grid.length - 1 ? 0 : GAP }}
            >
              {label ?? ''}
            </span>
          ))}
        </div>

        <div className="ac-heatmap-body">
          <div className="ac-heatmap-gutter" style={{ width: GUTTER, gap: GAP }}>
            {WEEKDAY_LABELS.map((label, row) => (
              <span className="ac-heatmap-weekday" key={label} style={{ height: cell, lineHeight: `${cell}px` }}>
                {LABELLED_ROWS.has(row) ? label : ''}
              </span>
            ))}
          </div>

          <div className="ac-heatmap-grid" style={{ gap: GAP }}>
            {grid.map((column, index) => (
              <div className="ac-heatmap-col" key={index} style={{ gap: GAP }}>
                {column.map((item) => {
                  const day = series?.days.get(item.key)
                  const level = item.future ? -1 : levelFor(day?.tokens ?? 0, scale)
                  return (
                    <div
                      key={item.key}
                      className={item.future ? 'ac-heat-cell ac-heat-cell-future' : `ac-heat-cell ac-heat-l${level}`}
                      style={{ width: cell, height: cell }}
                      onMouseEnter={(e) => handleEnter(e, item)}
                      aria-label={
                        item.future
                          ? undefined
                          : `${formatDayLabel(item.ts)}：${formatTokens(day?.tokens ?? 0)} tokens`
                      }
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>

        {hover && (
          <div
            className="ac-heat-tip"
            style={{ left: hover.x, top: hover.y }}
            role="tooltip"
          >
            <span className="ac-heat-tip-date">{formatDayLabel(hover.ts)}</span>
            {hover.day ? (
              <>
                <span className="ac-heat-tip-main">{formatTokens(hover.day.tokens)} tokens</span>
                <span className="ac-heat-tip-meta">
                  {hover.day.taskCount} 个任务 ·{' '}
                  <CostValue
                    costUsd={hover.day.costUsd}
                    estimated={hover.day.costEstimated}
                    subscription={subscription}
                  />
                </span>
              </>
            ) : (
              <span className="ac-heat-tip-meta">没有用量</span>
            )}
          </div>
        )}
      </div>

      <div className="ac-heatmap-foot">
        <span className="ac-heatmap-summary">
          {totalDays > 0 ? `${totalDays} 天有用量` : '这段时间没有用量'}
        </span>
        <span className="ac-heatmap-legend">
          少
          {[0, 1, 2, 3, 4].map((level) => (
            <span className={`ac-heat-cell ac-heat-l${level} ac-heat-swatch`} key={level} />
          ))}
          多
        </span>
      </div>
    </div>
  )
}
