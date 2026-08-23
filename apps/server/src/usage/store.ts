// Usage accounting & budget storage. Self-contained (does NOT touch db.ts):
// tables are created lazily here, mirroring the pattern in
// ../preview/versionStore.ts, so this feature can ship without touching the
// shared schema file that other agents are also working against.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type {
  Budget,
  DailyUsageRow,
  TokenUsage,
  UsageBucket,
  UsageRecord,
  UsageSummary,
} from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'

type SqliteDb = Db['sqlite']

/**
 * Per-agent attribution, carried as EXTRA fields on top of the frozen protocol
 * types rather than inside them.
 *
 * `UsageSummary` and `UsageRecord` in packages/shared are the single contract
 * and are not ours to edit, so the agent dimension rides along as an
 * intersection type: JSON.stringify emits the extra keys, the client reads them
 * as optional, and every existing consumer keeps compiling untouched. If the
 * protocol ever grows a `byAgent`, these aliases collapse into it with no
 * behaviour change here.
 */
export type UsageSummaryWithAgents = UsageSummary & { byAgent: UsageBucket[] }
export type UsageRecordWithAgent = UsageRecord & { agentMemberId?: string; agentName?: string }

/** Bucket key/label for rows written before usage was attributed to an agent. */
const UNATTRIBUTED_AGENT_KEY = ''
const UNATTRIBUTED_AGENT_LABEL = '未归属（升级前的记录）'

// Placeholder provider id used when a task ran on the server's legacy
// "no provider configured" default path (see agent/manager.ts `target.providerId`).
const DEFAULT_PROVIDER_ID = 'default'

// Sentinel stored in `budgets.scope_id` for the 'global' scope. SQLite treats
// each NULL as distinct for uniqueness purposes, which would break the
// (scope, scope_id) upsert key for the single global budget row — an empty
// string is a real, comparable value instead.
const GLOBAL_SCOPE_ID = ''

interface UsageRecordRow {
  id: string
  room_id: string
  room_name: string
  task_id: string
  user_id: string
  user_name: string
  provider_id: string
  provider_name: string
  model: string
  input_tokens: number
  output_tokens: number
  cached_input_tokens: number
  cost_usd: number | null
  cost_estimated: number
  created_at: number
  /** NULL on every row written before agent attribution existed. */
  agent_member_id: string | null
  agent_name: string | null
}

interface BudgetRow {
  scope: string
  scope_id: string
  label: string
  limit_usd: number | null
  period_days: number
  created_at: number
}

interface BucketRow {
  key: string
  label: string
  taskCount: number | null
  inputTokens: number | null
  outputTokens: number | null
  cachedInputTokens: number | null
  costUsd: number | null
  costEstimated: number | null
}

interface Statements {
  insertRecord: Database.Statement
  listRecords: Database.Statement
  total: Database.Statement
  byUser: Database.Statement
  byRoom: Database.Statement
  byProvider: Database.Statement
  byModel: Database.Statement
  byAgent: Database.Statement
  daily: Database.Statement
  byTeamDaily: Database.Statement
  upsertBudget: Database.Statement
  getBudget: Database.Statement
  listBudgets: Database.Statement
  sumGlobal: Database.Statement
  sumUser: Database.Statement
  sumRoom: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS usage_records (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      room_name TEXT NOT NULL,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      cached_input_tokens INTEGER NOT NULL,
      cost_usd REAL,
      cost_estimated INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_usage_records_created ON usage_records (created_at);
    CREATE INDEX IF NOT EXISTS idx_usage_records_room_created ON usage_records (room_id, created_at);

    CREATE TABLE IF NOT EXISTS budgets (
      scope TEXT NOT NULL,
      scope_id TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL,
      limit_usd REAL,
      period_days INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (scope, scope_id)
    );
  `)

  // --- additive migration: attribute spend to the agent that did the work ---
  // Added with ALTER rather than folded into the CREATE above, so a database
  // that predates this feature upgrades in place. Existing rows keep NULL and
  // are reported under a single "未归属" bucket — invented attribution would be
  // worse than an honest gap, and dropping them would stop byAgent from summing
  // to the total.
  ensureColumn(sqlite, 'usage_records', 'agent_member_id', 'TEXT')
  ensureColumn(sqlite, 'usage_records', 'agent_name', 'TEXT')
  sqlite.exec(
    `CREATE INDEX IF NOT EXISTS idx_usage_records_agent_created ON usage_records (agent_member_id, created_at);`,
  )

  mergeOrphanProviderRows(sqlite)
}

/**
 * One-time data fix, re-run (as a no-op) on every boot: folds usage rows
 * written against a placeholder provider into the real provider they were
 * actually run against.
 *
 * Before a room had a resolved `providerId`, {@link recordTaskUsage} fell back
 * to `DEFAULT_PROVIDER_ID` ('default') and stamped `provider_name`/`model`
 * with whatever runtime string resolve.ts was using at the time (e.g.
 * 'codex') — see the fallback in `recordTaskUsage` below. Once the matching
 * subscription provider row existed, later tasks on the very same room
 * correctly recorded against its real id, but the earlier rows were never
 * rewritten. Every summary/daily breakdown groups by `provider_id`, so the
 * same vendor then shows up as two rows — e.g. both "Codex (ChatGPT
 * subscription) · default" and "codex · codex" in the usage-page tabs —
 * even though it was always one provider.
 *
 * This only touches rows whose `provider_id` does not match any live
 * `providers.id` (i.e. genuinely orphaned snapshots), and only merges a group
 * into a real provider when that provider's `runtime` column matches the
 * orphan's `provider_name` — the orphan's `provider_name` IS the runtime
 * string it was stamped with, so this is a same-vendor join, never a
 * cross-vendor one. An api-kind provider (no runtime) can never match, so a
 * legitimate distinct provider like DeepSeek is untouched. The row's `model`
 * is rewritten to whatever model the real provider's own (non-orphan) rows
 * already use, so the merged rows read exactly like the formal ones instead
 * of keeping a stale placeholder like 'codex'. Idempotent: once no orphan
 * `provider_id` remains, the SELECT returns nothing and this is a no-op.
 * Verified against a copy of the real dev db (2026-08-16): row count and
 * summed tokens/cost identical before and after, second run merges zero rows.
 */
function mergeOrphanProviderRows(sqlite: SqliteDb) {
  const orphanGroups = sqlite
    .prepare(
      `SELECT provider_id AS providerId, provider_name AS providerName, model, COUNT(*) AS n
       FROM usage_records
       WHERE provider_id NOT IN (SELECT id FROM providers)
       GROUP BY provider_id, provider_name, model`,
    )
    .all() as { providerId: string; providerName: string; model: string; n: number }[]
  if (orphanGroups.length === 0) return

  const runtimeProviders = sqlite
    .prepare(`SELECT id, name, runtime FROM providers WHERE runtime IS NOT NULL`)
    .all() as { id: string; name: string; runtime: string }[]
  if (runtimeProviders.length === 0) return

  const modelForProvider = sqlite.prepare(
    `SELECT model FROM usage_records WHERE provider_id = ? GROUP BY model ORDER BY COUNT(*) DESC LIMIT 1`,
  )
  const remap = sqlite.prepare(
    `UPDATE usage_records SET provider_id = ?, provider_name = ?, model = ?
     WHERE provider_id = ? AND provider_name = ? AND model = ?`,
  )

  let mergedRows = 0
  const mergedPairs: string[] = []
  for (const group of orphanGroups) {
    const target = runtimeProviders.find(
      (p) => p.runtime.toLowerCase() === group.providerName.trim().toLowerCase(),
    )
    if (!target) continue // no live provider for this runtime yet — leave the orphan rows alone

    const modelRow = modelForProvider.get(target.id) as { model: string } | undefined
    const targetModel = modelRow?.model ?? group.model

    const info = remap.run(
      target.id,
      target.name,
      targetModel,
      group.providerId,
      group.providerName,
      group.model,
    )
    mergedRows += info.changes
    if (info.changes > 0) {
      mergedPairs.push(
        `(${group.providerId}/${group.providerName}/${group.model}) x${info.changes} -> ` +
          `(${target.id}/${target.name}/${targetModel})`,
      )
    }
  }
  if (mergedRows > 0) {
    console.log(
      `[usage] merged ${mergedRows} legacy usage_records row(s) into their current provider: ${mergedPairs.join('; ')}`,
    )
  }
}

/** SQLite has no `ADD COLUMN IF NOT EXISTS`; PRAGMA first makes this idempotent. */
function ensureColumn(sqlite: SqliteDb, table: string, column: string, definition: string) {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((c) => c.name === column)) return
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)

  const bucketColumns = `
    COUNT(DISTINCT task_id) AS taskCount,
    COALESCE(SUM(input_tokens), 0) AS inputTokens,
    COALESCE(SUM(output_tokens), 0) AS outputTokens,
    COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
    COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS costUsd,
    MAX(cost_estimated) AS costEstimated
  `

  const stmts: Statements = {
    insertRecord: sqlite.prepare(
      `INSERT INTO usage_records
        (id, room_id, room_name, task_id, user_id, user_name, provider_id, provider_name, model,
         input_tokens, output_tokens, cached_input_tokens, cost_usd, cost_estimated, created_at,
         agent_member_id, agent_name)
       VALUES
        (@id, @roomId, @roomName, @taskId, @userId, @userName, @providerId, @providerName, @model,
         @inputTokens, @outputTokens, @cachedInputTokens, @costUsd, @costEstimated, @createdAt,
         @agentMemberId, @agentName)`,
    ),
    listRecords: sqlite.prepare(`SELECT * FROM usage_records ORDER BY created_at DESC LIMIT ?`),
    total: sqlite.prepare(
      `SELECT ${bucketColumns} FROM usage_records WHERE created_at >= ? AND created_at < ?`,
    ),
    byUser: sqlite.prepare(
      `SELECT user_id AS key, MAX(user_name) AS label, ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY user_id ORDER BY costUsd DESC`,
    ),
    byRoom: sqlite.prepare(
      `SELECT room_id AS key, MAX(room_name) AS label, ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY room_id ORDER BY costUsd DESC`,
    ),
    byProvider: sqlite.prepare(
      `SELECT provider_id AS key, MAX(provider_name) AS label, ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY provider_id ORDER BY costUsd DESC`,
    ),
    byModel: sqlite.prepare(
      `SELECT model AS key, model AS label, ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY model ORDER BY costUsd DESC`,
    ),
    // COALESCE on both sides so pre-migration rows fold into one bucket instead
    // of each NULL becoming its own group (SQLite groups NULLs together, but the
    // empty-string key is what the client can actually render).
    byAgent: sqlite.prepare(
      `SELECT COALESCE(agent_member_id, '') AS key,
              COALESCE(MAX(agent_name), '') AS label,
              ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY COALESCE(agent_member_id, '') ORDER BY costUsd DESC`,
    ),
    // One row per (calendar day, provider, model), day boundaries in the
    // server's local timezone — matching what a member means by "yesterday".
    daily: sqlite.prepare(
      `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS date,
              provider_id AS providerId,
              MAX(provider_name) AS providerName,
              model,
              ${bucketColumns}
       FROM usage_records WHERE created_at >= ? AND created_at < ?
       GROUP BY date, provider_id, model
       ORDER BY date ASC`,
    ),
    // Per (current team, day) aggregation for GET /api/owner/usage/teams — see
    // protocol.ts's comment on that route for the full contract. LEFT JOIN
    // rooms so a usage row whose room was hard-deleted (purge.ts's `DELETE
    // FROM rooms`) still contributes: r.team_id reads as NULL in that case,
    // which lands in the same "未归属" bucket as a room that was simply never
    // assigned to a team — exactly the deliberate merge the protocol comment
    // calls for. Grouping on r.team_id (the room's CURRENT column value, not
    // a value captured at usage-write time) is what makes a team reassignment
    // retroactively move a room's entire history to the new column — also
    // deliberate, see the protocol comment.
    // SUM(cost_usd) over an all-NULL group returns NULL in SQLite (standard
    // SQL semantics), which is exactly "costUsd 对订阅型记录为 null" for a
    // bucket with zero API-priced rows; a mixed bucket sums just the non-NULL
    // (API) rows, matching "混合时 API 部分求和".
    byTeamDaily: sqlite.prepare(
      `SELECT r.team_id AS teamId,
              date(u.created_at / 1000, 'unixepoch', 'localtime') AS date,
              COALESCE(SUM(u.input_tokens + u.output_tokens + u.cached_input_tokens), 0) AS tokens,
              SUM(u.cost_usd) AS costUsd
       FROM usage_records u
       LEFT JOIN rooms r ON r.id = u.room_id
       WHERE u.created_at >= ? AND u.created_at < ?
       GROUP BY r.team_id, date
       ORDER BY date ASC`,
    ),
    upsertBudget: sqlite.prepare(
      `INSERT INTO budgets (scope, scope_id, label, limit_usd, period_days, created_at)
       VALUES (@scope, @scopeId, @label, @limitUsd, @periodDays, @createdAt)
       ON CONFLICT(scope, scope_id) DO UPDATE SET
         label = excluded.label,
         limit_usd = excluded.limit_usd,
         period_days = excluded.period_days`,
    ),
    getBudget: sqlite.prepare(`SELECT * FROM budgets WHERE scope = ? AND scope_id = ?`),
    listBudgets: sqlite.prepare(`SELECT * FROM budgets ORDER BY scope ASC, scope_id ASC`),
    sumGlobal: sqlite.prepare(
      `SELECT COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total FROM usage_records WHERE created_at >= ?`,
    ),
    sumUser: sqlite.prepare(
      `SELECT COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total FROM usage_records WHERE user_id = ? AND created_at >= ?`,
    ),
    sumRoom: sqlite.prepare(
      `SELECT COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total FROM usage_records WHERE room_id = ? AND created_at >= ?`,
    ),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

function rowToUsageRecord(row: UsageRecordRow): UsageRecordWithAgent {
  const record: UsageRecordWithAgent = {
    id: row.id,
    roomId: row.room_id,
    roomName: row.room_name,
    taskId: row.task_id,
    userId: row.user_id,
    userName: row.user_name,
    providerId: row.provider_id,
    providerName: row.provider_name,
    model: row.model,
    usage: {
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cachedInputTokens: row.cached_input_tokens,
    },
    costUsd: row.cost_usd,
    costEstimated: !!row.cost_estimated,
    createdAt: row.created_at,
  }
  if (row.agent_member_id) record.agentMemberId = row.agent_member_id
  if (row.agent_name) record.agentName = row.agent_name
  return record
}

function rowToBucket(row: BucketRow): UsageBucket {
  return {
    key: row.key,
    label: row.label,
    taskCount: row.taskCount ?? 0,
    usage: {
      inputTokens: row.inputTokens ?? 0,
      outputTokens: row.outputTokens ?? 0,
      cachedInputTokens: row.cachedInputTokens ?? 0,
    },
    costUsd: row.costUsd ?? 0,
    costEstimated: !!row.costEstimated,
  }
}

export interface RecordTaskUsageInput {
  roomId: string
  taskId: string
  userId: string
  userName: string
  /** Undefined on the legacy no-provider-configured default path. */
  providerId?: string
  model: string
  usage: TokenUsage
  costUsd: number | null
  costEstimated: boolean
  /**
   * The hired colleague that actually did the work. Absent on the legacy
   * unassigned path, and on every row written before this existed.
   */
  agentMemberId?: string
  /** Snapshotted like `roomName`: renaming or retiring an agent must not blank history. */
  agentName?: string
}

/**
 * Writes one usage row for a completed task. `roomName`/`providerName`/
 * `agentName` are snapshotted from the DB at write time — a room can be
 * renamed, a provider deleted and an agent retired later without corrupting or
 * blanking historical reports.
 */
export function recordTaskUsage(db: Db, input: RecordTaskUsageInput): UsageRecordWithAgent {
  const stmts = statementsFor(db.sqlite)

  const room = db.getRoomById(input.roomId)
  const roomName = room?.name ?? input.roomId

  const providerId = input.providerId || DEFAULT_PROVIDER_ID
  const provider = db.getProviderById(providerId)
  const providerName = provider?.name ?? input.model

  const record: UsageRecordWithAgent = {
    id: nanoid(),
    roomId: input.roomId,
    roomName,
    taskId: input.taskId,
    userId: input.userId,
    userName: input.userName,
    providerId,
    providerName,
    model: input.model,
    usage: input.usage,
    costUsd: input.costUsd,
    costEstimated: input.costEstimated,
    createdAt: Date.now(),
  }
  if (input.agentMemberId) record.agentMemberId = input.agentMemberId
  if (input.agentName) record.agentName = input.agentName

  stmts.insertRecord.run({
    id: record.id,
    roomId: record.roomId,
    roomName: record.roomName,
    taskId: record.taskId,
    userId: record.userId,
    userName: record.userName,
    providerId: record.providerId,
    providerName: record.providerName,
    model: record.model,
    inputTokens: record.usage.inputTokens,
    outputTokens: record.usage.outputTokens,
    cachedInputTokens: record.usage.cachedInputTokens,
    costUsd: record.costUsd,
    costEstimated: record.costEstimated ? 1 : 0,
    createdAt: record.createdAt,
    agentMemberId: record.agentMemberId ?? null,
    agentName: record.agentName ?? null,
  })

  return record
}

export function listRecords(db: Db, limit: number): UsageRecordWithAgent[] {
  const stmts = statementsFor(db.sqlite)
  const rows = stmts.listRecords.all(limit) as UsageRecordRow[]
  return rows.map(rowToUsageRecord)
}

/**
 * Aggregates usage in `[since, until)` into a total and five dimensional
 * breakdowns. `costEstimated` on a bucket is true iff ANY record folded into
 * it had an estimated (rather than provider-reported) cost.
 *
 * `byAgent` is an EXTRA field beyond the protocol's `UsageSummary` — see the
 * note on {@link UsageSummaryWithAgents}. It is the dimension that answers "什么
 * 花的钱" now that work is assigned to named colleagues: byUser says who asked,
 * byAgent says who did it, and on a room where one person dispatches everything
 * only the second one is informative. Every bucket sums into `total`, including
 * the "未归属" bucket that holds pre-migration rows.
 */
export function summarize(db: Db, since: number, until: number): UsageSummaryWithAgents {
  const stmts = statementsFor(db.sqlite)

  const totalRow = stmts.total.get(since, until) as BucketRow
  const total = rowToBucket({ ...totalRow, key: 'total', label: '总计' })

  const byUser = (stmts.byUser.all(since, until) as BucketRow[]).map(rowToBucket)
  const byRoom = (stmts.byRoom.all(since, until) as BucketRow[]).map(rowToBucket)
  const byProvider = (stmts.byProvider.all(since, until) as BucketRow[]).map(rowToBucket)
  const byModel = (stmts.byModel.all(since, until) as BucketRow[]).map(rowToBucket)
  const byAgent = (stmts.byAgent.all(since, until) as BucketRow[]).map((row) =>
    rowToBucket(
      row.key === UNATTRIBUTED_AGENT_KEY || !row.label
        ? { ...row, key: UNATTRIBUTED_AGENT_KEY, label: UNATTRIBUTED_AGENT_LABEL }
        : row,
    ),
  )

  return { since, until, total, byUser, byRoom, byProvider, byModel, byAgent }
}

interface DailyRow {
  date: string
  providerId: string
  providerName: string
  model: string
  taskCount: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  costUsd: number
  costEstimated: number
}

/** Usage history grouped by (day, provider, model) — see DailyUsageRow in protocol.ts. */
export function dailyUsage(db: Db, since: number, until: number): DailyUsageRow[] {
  const stmts = statementsFor(db.sqlite)
  return (stmts.daily.all(since, until) as DailyRow[]).map((row) => ({
    date: row.date,
    providerId: row.providerId,
    providerName: row.providerName,
    model: row.model,
    taskCount: row.taskCount,
    usage: {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cachedInputTokens: row.cachedInputTokens,
    },
    costUsd: row.costUsd,
    costEstimated: row.costEstimated === 1,
  }))
}

/** One day's aggregate for GET /api/owner/usage/teams — see protocol.ts. */
export interface TeamUsageDailyRow {
  /** Calendar day in the server's timezone, YYYY-MM-DD — same convention as {@link DailyUsageRow}. */
  date: string
  /** inputTokens + outputTokens + cachedInputTokens, matching the existing usage page's totalTokens(). */
  tokens: number
  /** null when every record in this (team, day) bucket was subscription-priced. */
  costUsd: number | null
}

/** One team's row for GET /api/owner/usage/teams. `teamId: null` is the "未归属" bucket. */
export interface TeamUsageRow {
  teamId: string | null
  name: string
  daily: TeamUsageDailyRow[]
}

interface TeamDailyDbRow {
  teamId: string | null
  date: string
  tokens: number
  costUsd: number | null
}

const UNASSIGNED_TEAM_LABEL = '未归属'

/**
 * Per-team, per-day token/cost aggregation for the owner console's "订阅"
 * heatmap — see protocol.ts's comment on GET /api/owner/usage/teams for the
 * full contract (attribution rule, the "未归属" bucket, costUsd semantics).
 *
 * Returns one row per team that EITHER has usage in range OR currently
 * exists (db.listTeams()) — a zero-usage team still gets an empty `daily`
 * array so the console can paint a blank heatmap row for it. The `teamId:
 * null` row is only included when it actually has usage: it is not a real
 * team, so there is no "always show it" obligation for it the way there is
 * for listTeams() rows.
 */
export function teamUsage(db: Db, since: number, until: number): TeamUsageRow[] {
  const stmts = statementsFor(db.sqlite)
  const rows = stmts.byTeamDaily.all(since, until) as TeamDailyDbRow[]

  const dailyByTeam = new Map<string | null, TeamUsageDailyRow[]>()
  for (const row of rows) {
    const key = row.teamId ?? null
    const bucket = dailyByTeam.get(key)
    const entry: TeamUsageDailyRow = { date: row.date, tokens: row.tokens, costUsd: row.costUsd }
    if (bucket) bucket.push(entry)
    else dailyByTeam.set(key, [entry])
  }

  const result: TeamUsageRow[] = db
    .listTeams()
    .map((team) => ({ teamId: team.id, name: team.name, daily: dailyByTeam.get(team.id) ?? [] }))

  const unassigned = dailyByTeam.get(null)
  if (unassigned) result.push({ teamId: null, name: UNASSIGNED_TEAM_LABEL, daily: unassigned })

  return result
}

function rowToBudget(row: BudgetRow, spentUsd: number): Budget {
  return {
    scope: row.scope as Budget['scope'],
    scopeId: row.scope_id === GLOBAL_SCOPE_ID ? null : row.scope_id,
    label: row.label,
    limitUsd: row.limit_usd,
    periodDays: row.period_days,
    spentUsd,
  }
}

function spentUsdFor(db: Db, scope: string, scopeId: string | null, periodDays: number): number {
  const stmts = statementsFor(db.sqlite)
  const sinceMs = Date.now() - periodDays * 24 * 60 * 60 * 1000
  if (scope === 'global') {
    return (stmts.sumGlobal.get(sinceMs) as { total: number }).total
  }
  if (scope === 'user') {
    return (stmts.sumUser.get(scopeId, sinceMs) as { total: number }).total
  }
  return (stmts.sumRoom.get(scopeId, sinceMs) as { total: number }).total
}

export function getBudgets(db: Db): Budget[] {
  const stmts = statementsFor(db.sqlite)
  const rows = stmts.listBudgets.all() as BudgetRow[]
  return rows.map((row) => {
    const scopeId = row.scope_id === GLOBAL_SCOPE_ID ? null : row.scope_id
    const spentUsd = spentUsdFor(db, row.scope, scopeId, row.period_days)
    return rowToBudget(row, spentUsd)
  })
}

export interface PutBudgetInput {
  scope: Budget['scope']
  scopeId: string | null
  label: string
  limitUsd: number | null
  periodDays: number
}

/** Upserts a budget keyed by (scope, scopeId) and returns it with a freshly computed `spentUsd`. */
export function putBudget(db: Db, input: PutBudgetInput): Budget {
  const stmts = statementsFor(db.sqlite)
  const scopeIdKey = input.scope === 'global' ? GLOBAL_SCOPE_ID : input.scopeId || GLOBAL_SCOPE_ID

  stmts.upsertBudget.run({
    scope: input.scope,
    scopeId: scopeIdKey,
    label: input.label,
    limitUsd: input.limitUsd,
    periodDays: input.periodDays,
    createdAt: Date.now(),
  })

  const row = stmts.getBudget.get(input.scope, scopeIdKey) as BudgetRow
  const scopeId = row.scope_id === GLOBAL_SCOPE_ID ? null : row.scope_id
  const spentUsd = spentUsdFor(db, row.scope, scopeId, row.period_days)
  return rowToBudget(row, spentUsd)
}
