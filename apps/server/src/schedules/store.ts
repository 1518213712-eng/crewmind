// Storage for standing instructions (protocol `Schedule`).
//
// Self-contained in the style of ../habits/store.ts and ../tasks/store.ts: the
// table is created lazily here rather than in db.ts, so this feature ships
// without touching the shared schema file.
//
// A schedule is NOT an agent and NOT a role. It is one row holding "send this
// text to the butler at these times", and everything downstream is identical to
// a person typing it in the room.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { Schedule } from '../../../../packages/shared/src/protocol'

export type SqliteDb = Database.Database

interface ScheduleRow {
  id: string
  room_id: string
  prompt: string
  label: string
  cron: string
  timezone: string
  enabled: number
  created_by: string
  created_by_name: string
  created_at: number
  last_run_at: number | null
  last_task_id: string | null
  next_run_at: number | null
}

export interface NewScheduleInput {
  roomId: string
  prompt: string
  label: string
  cron: string
  timezone: string
  enabled?: boolean
  createdBy: string
  createdByName: string
  nextRunAt: number | null
}

/** `undefined` on a key means "leave unchanged". */
export interface SchedulePatch {
  prompt?: string
  label?: string
  cron?: string
  timezone?: string
  enabled?: boolean
  nextRunAt?: number | null
  lastRunAt?: number
  lastTaskId?: string
}

interface Statements {
  insert: Database.Statement
  byId: Database.Statement
  listByRoom: Database.Statement
  listDue: Database.Statement
  listEnabled: Database.Statement
  remove: Database.Statement
  removeByRoom: Database.Statement
  disableByRoom: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      cron TEXT NOT NULL,
      timezone TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_run_at INTEGER,
      last_task_id TEXT,
      next_run_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_room ON schedules (room_id, created_at);
    -- The scheduler's hot query is "what is due right now", once every tick.
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules (enabled, next_run_at);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)

  const stmts: Statements = {
    insert: sqlite.prepare(
      `INSERT INTO schedules
        (id, room_id, prompt, label, cron, timezone, enabled, created_by, created_by_name,
         created_at, last_run_at, last_task_id, next_run_at)
       VALUES
        (@id, @roomId, @prompt, @label, @cron, @timezone, @enabled, @createdBy, @createdByName,
         @createdAt, NULL, NULL, @nextRunAt)`,
    ),
    byId: sqlite.prepare(`SELECT * FROM schedules WHERE id = ?`),
    listByRoom: sqlite.prepare(`SELECT * FROM schedules WHERE room_id = ? ORDER BY created_at ASC`),
    listDue: sqlite.prepare(
      `SELECT * FROM schedules
       WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       ORDER BY next_run_at ASC`,
    ),
    listEnabled: sqlite.prepare(`SELECT * FROM schedules WHERE enabled = 1 ORDER BY created_at ASC`),
    remove: sqlite.prepare(`DELETE FROM schedules WHERE id = ?`),
    removeByRoom: sqlite.prepare(`DELETE FROM schedules WHERE room_id = ?`),
    disableByRoom: sqlite.prepare(`UPDATE schedules SET enabled = 0, next_run_at = NULL WHERE room_id = ? AND enabled = 1`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

function rowToSchedule(row: ScheduleRow): Schedule {
  const schedule: Schedule = {
    id: row.id,
    roomId: row.room_id,
    prompt: row.prompt,
    label: row.label,
    cron: row.cron,
    timezone: row.timezone,
    enabled: row.enabled !== 0,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
  }
  if (row.last_run_at !== null) schedule.lastRunAt = row.last_run_at
  if (row.last_task_id) schedule.lastTaskId = row.last_task_id
  if (row.next_run_at !== null) schedule.nextRunAt = row.next_run_at
  return schedule
}

export interface ScheduleStore {
  create(input: NewScheduleInput): Schedule
  get(id: string): Schedule | null
  listByRoom(roomId: string): Schedule[]
  /** Everything enabled, regardless of room. Used by the boot catch-up pass. */
  listEnabled(): Schedule[]
  /** Enabled schedules whose `nextRunAt` has arrived. */
  listDue(now: number): Schedule[]
  patch(id: string, patch: SchedulePatch): Schedule | null
  remove(id: string): boolean
  /** Turns off every schedule in a room. Returns how many were switched off. */
  disableForRoom(roomId: string): number
  /** Hard delete, only used when a room's rows are genuinely orphaned. */
  removeForRoom(roomId: string): number
}

export function createScheduleStore(sqlite: SqliteDb): ScheduleStore {
  const stmts = statementsFor(sqlite)

  function get(id: string): Schedule | null {
    const row = stmts.byId.get(id) as ScheduleRow | undefined
    return row ? rowToSchedule(row) : null
  }

  return {
    create(input) {
      const id = nanoid()
      stmts.insert.run({
        id,
        roomId: input.roomId,
        prompt: input.prompt,
        label: input.label,
        cron: input.cron,
        timezone: input.timezone,
        enabled: input.enabled === false ? 0 : 1,
        createdBy: input.createdBy,
        createdByName: input.createdByName,
        createdAt: Date.now(),
        nextRunAt: input.nextRunAt,
      })
      // A freshly written row always exists; the non-null assertion is safe and
      // keeps the return type honest.
      return get(id) as Schedule
    },

    get,

    listByRoom(roomId) {
      const rows = stmts.listByRoom.all(roomId) as ScheduleRow[]
      return rows.map(rowToSchedule)
    },

    listEnabled() {
      const rows = stmts.listEnabled.all() as ScheduleRow[]
      return rows.map(rowToSchedule)
    },

    listDue(now) {
      const rows = stmts.listDue.all(now) as ScheduleRow[]
      return rows.map(rowToSchedule)
    },

    patch(id, patch) {
      if (!get(id)) return null
      const sets: string[] = []
      const values: unknown[] = []
      const push = (column: string, value: unknown) => {
        sets.push(`${column} = ?`)
        values.push(value)
      }

      if (patch.prompt !== undefined) push('prompt', patch.prompt)
      if (patch.label !== undefined) push('label', patch.label)
      if (patch.cron !== undefined) push('cron', patch.cron)
      if (patch.timezone !== undefined) push('timezone', patch.timezone)
      if (patch.enabled !== undefined) push('enabled', patch.enabled ? 1 : 0)
      if (patch.nextRunAt !== undefined) push('next_run_at', patch.nextRunAt)
      if (patch.lastRunAt !== undefined) push('last_run_at', patch.lastRunAt)
      if (patch.lastTaskId !== undefined) push('last_task_id', patch.lastTaskId)

      if (sets.length === 0) return get(id)
      sqlite.prepare(`UPDATE schedules SET ${sets.join(', ')} WHERE id = ?`).run(...values, id)
      return get(id)
    },

    remove(id) {
      return stmts.remove.run(id).changes > 0
    },

    disableForRoom(roomId) {
      return stmts.disableByRoom.run(roomId).changes
    },

    removeForRoom(roomId) {
      return stmts.removeByRoom.run(roomId).changes
    },
  }
}
