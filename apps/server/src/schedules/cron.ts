// A self-contained 5-field cron parser and "when does this fire next" solver.
//
// ---------------------------------------------------------------------------
// WHY THIS IS HAND-WRITTEN
// ---------------------------------------------------------------------------
// The whole scheduled-work feature needs exactly two things from cron: parse a
// standard 5-field expression, and answer `nextRunAt(cron, tz, after)`. A
// dependency for that is a supply-chain risk and a version to maintain, so it
// lives here — under 300 lines, no imports at all.
//
// Supported syntax, per field: `*`, a number, `a,b,c` lists, `a-b` ranges,
// `*/n` and `a-b/n` steps. Fields are: minute(0-59) hour(0-23) day-of-month(1-31)
// month(1-12) day-of-week(0-6, Sunday=0, and 7 is accepted as Sunday too).
//
// ---------------------------------------------------------------------------
// TIME ZONES AND DST — READ THIS BEFORE CHANGING ANYTHING
// ---------------------------------------------------------------------------
// A cron expression describes a WALL CLOCK. "每天 09:00 Asia/Shanghai" means the
// clock on the wall reads 09:00, not "UTC+8 hours" — those are the same thing in
// Shanghai and are NOT the same thing in Europe/Berlin, where the offset changes
// twice a year.
//
// So the search runs entirely in wall-clock space (pure calendar arithmetic, no
// offsets anywhere), and only the final matching wall clock is converted back to
// an instant. The conversion asks `Intl.DateTimeFormat` what the offset actually
// is around that instant rather than computing one, which is the only way to get
// DST right without shipping a tz database.
//
// The two DST edge cases are resolved deliberately:
//   FALL BACK (a wall time happens twice) — fire at the FIRST occurrence. A daily
//     job must not run twice because the clocks went back.
//   SPRING FORWARD (a wall time never happens) — fire at the first instant after
//     the gap. A 02:30 job on the night 02:00 jumps to 03:00 runs at 03:30 that
//     day rather than being silently skipped for a year.

/** One parsed field: the set of values it admits, plus whether it was `*`. */
interface CronField {
  values: Set<number>
  /** True when the field was a bare `*` — needed for the dom/dow OR rule below. */
  wildcard: boolean
}

export interface CronFields {
  minute: CronField
  hour: CronField
  dayOfMonth: CronField
  month: CronField
  dayOfWeek: CronField
}

/** A calendar reading with no zone attached. Month and day are 1-based. */
export interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

export class CronParseError extends Error {}

const FIELD_RANGES: { name: string; min: number; max: number }[] = [
  { name: '分钟', min: 0, max: 59 },
  { name: '小时', min: 0, max: 23 },
  { name: '日', min: 1, max: 31 },
  { name: '月', min: 1, max: 12 },
  { name: '星期', min: 0, max: 7 },
]

function parseField(raw: string, index: number): CronField {
  const spec = FIELD_RANGES[index]
  if (!spec) throw new CronParseError('cron 字段过多')
  const { name, min, max } = spec
  const text = raw.trim()
  if (text === '') throw new CronParseError(`${name}字段为空`)

  const values = new Set<number>()
  let wildcard = false

  for (const part of text.split(',')) {
    const piece = part.trim()
    if (piece === '') throw new CronParseError(`${name}字段里有空的列表项`)

    // `<range>/<step>` — the step applies to whatever the left side selected.
    const [rangeText, stepText, ...rest] = piece.split('/')
    if (rest.length > 0) throw new CronParseError(`${name}字段 "${piece}" 里有多个 /`)

    let step = 1
    if (stepText !== undefined) {
      const parsed = Number(stepText)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new CronParseError(`${name}字段的步长 "${stepText}" 必须是正整数`)
      }
      step = parsed
    }

    let from: number
    let to: number
    if (rangeText === '*' || rangeText === undefined) {
      from = min
      to = max
      if (stepText === undefined) wildcard = true
    } else if (rangeText.includes('-')) {
      const [lo, hi, ...extra] = rangeText.split('-')
      if (extra.length > 0) throw new CronParseError(`${name}字段 "${rangeText}" 区间格式不对`)
      from = Number(lo)
      to = Number(hi)
      if (!Number.isInteger(from) || !Number.isInteger(to)) {
        throw new CronParseError(`${name}字段 "${rangeText}" 区间两端必须是整数`)
      }
      // A wrapping range (`22-2`) is not standard cron; reject rather than guess.
      if (from > to) throw new CronParseError(`${name}字段 "${rangeText}" 的起点大于终点`)
    } else {
      const single = Number(rangeText)
      if (!Number.isInteger(single)) {
        throw new CronParseError(`${name}字段 "${rangeText}" 不是整数`)
      }
      from = single
      // A bare number with a step means "from here to the end of the range",
      // which is how every cron implementation reads `5/10`.
      to = stepText === undefined ? single : max
    }

    if (from < min || to > max) {
      throw new CronParseError(`${name}字段的取值必须在 ${min}-${max} 之间`)
    }

    for (let v = from; v <= to; v += step) values.add(v)
  }

  // Sunday is both 0 and 7 in every cron dialect; normalize to 0 so day
  // matching only ever has to check one of them.
  if (index === 4 && values.has(7)) {
    values.delete(7)
    values.add(0)
  }

  if (values.size === 0) throw new CronParseError(`${name}字段没有匹配到任何取值`)
  return { values, wildcard }
}

/** Parses a standard 5-field expression. Throws {@link CronParseError} on anything invalid. */
export function parseCron(expression: string): CronFields {
  if (typeof expression !== 'string') throw new CronParseError('cron 必须是字符串')
  const parts = expression.trim().split(/\s+/).filter(Boolean)
  if (parts.length !== 5) {
    throw new CronParseError(`cron 需要 5 个字段（分 时 日 月 周），收到 ${parts.length} 个`)
  }
  return {
    minute: parseField(parts[0] as string, 0),
    hour: parseField(parts[1] as string, 1),
    dayOfMonth: parseField(parts[2] as string, 2),
    month: parseField(parts[3] as string, 3),
    dayOfWeek: parseField(parts[4] as string, 4),
  }
}

/** True when the expression parses. Never throws. */
export function isValidCron(expression: string): boolean {
  try {
    parseCron(expression)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone)
  if (cached) return cached
  // `hourCycle: 'h23'` matters: with hour12:false some ICU builds render
  // midnight as hour 24, which would silently shift every midnight job.
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  formatterCache.set(timeZone, formatter)
  return formatter
}

export function isValidTimezone(timeZone: string): boolean {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** What the clock in `timeZone` reads at instant `utcMs`. */
export function wallClockIn(timeZone: string, utcMs: number): WallClock {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  }
}

/** Seconds component too — only used to derive the offset precisely. */
function offsetMinutesAt(timeZone: string, utcMs: number): number {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000)
}

function sameWall(a: WallClock, b: WallClock): boolean {
  return (
    a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute
  )
}

/**
 * The instant at which `timeZone`'s clock reads `wall`.
 *
 * The offset is DISCOVERED, not computed: guess an instant, ask what the zone's
 * offset is there, correct, and verify by formatting back. That round trip is
 * what makes this correct across DST transitions without a tz database.
 */
export function wallToUtc(timeZone: string, wall: WallClock): number {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0)
  const first = naive - offsetMinutesAt(timeZone, naive) * 60000
  const second = naive - offsetMinutesAt(timeZone, first) * 60000

  const candidates = first === second ? [first] : [first, second]
  const exact = candidates.filter((c) => sameWall(wallClockIn(timeZone, c), wall))
  // Ambiguous (clocks went back): the earliest instant, so a daily job runs once.
  if (exact.length > 0) return Math.min(...exact)
  // Non-existent (clocks went forward): the later candidate is the first instant
  // past the gap. Running late beats not running.
  return Math.max(first, second)
}

// ---------------------------------------------------------------------------
// Wall-clock search
// ---------------------------------------------------------------------------

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function dayOfWeek(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function advanceDay(wall: WallClock): void {
  wall.day += 1
  if (wall.day > daysInMonth(wall.year, wall.month)) {
    wall.day = 1
    wall.month += 1
    if (wall.month > 12) {
      wall.month = 1
      wall.year += 1
    }
  }
}

/**
 * Standard cron day semantics: when BOTH day-of-month and day-of-week are
 * restricted the day matches if EITHER does (that is genuinely how cron behaves,
 * surprising as it is); when only one is restricted, that one decides.
 */
function dayMatches(fields: CronFields, wall: WallClock): boolean {
  const domRestricted = !fields.dayOfMonth.wildcard
  const dowRestricted = !fields.dayOfWeek.wildcard
  const domHit = fields.dayOfMonth.values.has(wall.day)
  const dowHit = fields.dayOfWeek.values.has(dayOfWeek(wall.year, wall.month, wall.day))

  if (domRestricted && dowRestricted) return domHit || dowHit
  if (domRestricted) return domHit
  if (dowRestricted) return dowHit
  return true
}

function nextAtLeast(field: CronField, from: number): number | null {
  let best: number | null = null
  for (const value of field.values) {
    if (value >= from && (best === null || value < best)) best = value
  }
  return best
}

/** How far ahead the search gives up. Covers `0 0 30 2 *` (never matches) cheaply. */
const SEARCH_YEARS = 5

/** The first wall clock strictly after `start` that satisfies `fields`. */
export function nextWallMatch(fields: CronFields, start: WallClock): WallClock | null {
  const wall: WallClock = { ...start }
  const limitYear = start.year + SEARCH_YEARS

  // Strictly after: a schedule that just fired must not match its own minute.
  wall.minute += 1
  if (wall.minute > 59) {
    wall.minute = 0
    wall.hour += 1
    if (wall.hour > 23) {
      wall.hour = 0
      advanceDay(wall)
    }
  }

  // Bounded so a pathological expression can never spin the scheduler thread.
  for (let guard = 0; guard < 500_000; guard++) {
    if (wall.year > limitYear) return null

    if (!fields.month.values.has(wall.month)) {
      wall.month += 1
      if (wall.month > 12) {
        wall.month = 1
        wall.year += 1
      }
      wall.day = 1
      wall.hour = 0
      wall.minute = 0
      continue
    }

    if (!dayMatches(fields, wall)) {
      advanceDay(wall)
      wall.hour = 0
      wall.minute = 0
      continue
    }

    const hour = nextAtLeast(fields.hour, wall.hour)
    if (hour === null) {
      advanceDay(wall)
      wall.hour = 0
      wall.minute = 0
      continue
    }
    if (hour !== wall.hour) {
      wall.hour = hour
      wall.minute = 0
    }

    const minute = nextAtLeast(fields.minute, wall.minute)
    if (minute === null) {
      wall.hour += 1
      wall.minute = 0
      if (wall.hour > 23) {
        wall.hour = 0
        advanceDay(wall)
      }
      continue
    }

    wall.minute = minute
    return wall
  }
  return null
}

/**
 * The next instant (epoch ms) at which `cron` fires in `timezone`, strictly
 * after `after`. Returns null when the expression can never match (e.g. Feb 30)
 * within the search horizon.
 *
 * Throws {@link CronParseError} for a malformed expression and a RangeError for
 * an unknown time zone — both are caller input, validated at the REST edge.
 */
export function nextRunAt(cron: string, timezone: string, after: number): number | null {
  const fields = parseCron(cron)
  let wall = wallClockIn(timezone, after)

  // The wall->instant conversion can land on or before `after` in the hour a
  // zone repeats (the earliest of two identical wall clocks). Walking to the
  // next wall match and retrying is what keeps `nextRunAt` strictly increasing.
  for (let attempt = 0; attempt < 1000; attempt++) {
    const match = nextWallMatch(fields, wall)
    if (!match) return null
    const instant = wallToUtc(timezone, match)
    if (instant > after) return instant
    wall = match
  }
  return null
}

/**
 * How many times `cron` would have fired in `(from, to]`. Used only to tell the
 * operator what a restart skipped — the runs themselves are deliberately NOT
 * replayed (see ../schedules/runner.ts).
 */
export function countMissedRuns(cron: string, timezone: string, from: number, to: number, cap = 1000): number {
  let cursor = from
  let count = 0
  while (count < cap) {
    const next = nextRunAt(cron, timezone, cursor)
    if (next === null || next > to) break
    count += 1
    cursor = next
  }
  return count
}

// ---------------------------------------------------------------------------
// Human-readable labels
// ---------------------------------------------------------------------------

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六']

function isSingle(field: CronField): number | null {
  return field.values.size === 1 ? ([...field.values][0] as number) : null
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * A short Chinese summary of an expression, used as the default `label` when a
 * client does not supply one. Falls back to the raw expression for anything it
 * cannot phrase — a wrong-looking label is worse than a literal one.
 */
export function describeCron(expression: string): string {
  let fields: CronFields
  try {
    fields = parseCron(expression)
  } catch {
    return expression
  }

  const minute = isSingle(fields.minute)
  const hour = isSingle(fields.hour)

  // `*/n` in the minute field with everything else wide open.
  if (
    minute === null &&
    fields.hour.wildcard &&
    fields.dayOfMonth.wildcard &&
    fields.month.wildcard &&
    fields.dayOfWeek.wildcard
  ) {
    const sorted = [...fields.minute.values].sort((a, b) => a - b)
    const first = sorted[0]
    const second = sorted[1]
    if (first === 0 && second !== undefined && sorted.length === 60 / second) {
      return `每 ${second} 分钟`
    }
    return expression
  }

  if (minute === null || hour === null) return expression
  const time = `${pad(hour)}:${pad(minute)}`

  if (!fields.month.wildcard) return expression

  if (fields.dayOfMonth.wildcard && fields.dayOfWeek.wildcard) return `每天 ${time}`

  if (fields.dayOfMonth.wildcard && !fields.dayOfWeek.wildcard) {
    const days = [...fields.dayOfWeek.values]
      .sort((a, b) => a - b)
      .map((d) => WEEKDAY_NAMES[d] ?? String(d))
    return `每周${days.join('、')} ${time}`
  }

  if (!fields.dayOfMonth.wildcard && fields.dayOfWeek.wildcard) {
    const days = [...fields.dayOfMonth.values].sort((a, b) => a - b)
    return `每月 ${days.join('、')} 日 ${time}`
  }

  return expression
}
