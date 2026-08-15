// Routing habits — the room's accumulated "how we usually do this".
//
// One row per (room, signature). The butler consults this BEFORE it thinks, so
// repeat work is instant, consistent and free; when nothing matches it derives
// a plan and writes one back. Humans can read, edit and pin these, which is the
// whole reason the butler is not a black box.
//
// Self-contained, in the style of ../tasks/store.ts and ../agents/store.ts: the
// table is created lazily here rather than in db.ts.
//
// ---------------------------------------------------------------------------
// PINNING
// ---------------------------------------------------------------------------
// `pinned` means a human wrote or edited this row. A pinned habit is NEVER
// overwritten by the automatic writer — not refreshed, not re-derived, not
// "improved". That is the landing spot for a technician who wants a whole class
// of task to always run on a particular model with particular tools, and if the
// butler could quietly revert it the setting would be worthless. `useCount`
// still increments on a pinned row: how often it fires is observation, not
// policy.
//
// ---------------------------------------------------------------------------
// EXPIRY
// ---------------------------------------------------------------------------
// The protocol's `RoutingHabit` has no expiry field, so freshness is derived
// from `updatedAt` against a server-wide TTL. An expired habit is not deleted —
// deleting would destroy a human-readable record of what the room used to do —
// it simply stops matching, and the next task of that shape re-derives a plan
// and refreshes the row in place. Pinned habits never expire.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { RoutingHabit, TaskPlan } from '../../../../packages/shared/src/protocol'

export type SqliteDb = Database.Database

interface RawHabitRow {
  id: string
  room_id: string
  pattern: string
  signature: string
  plan: string
  use_count: number
  pinned: number
  created_at: number
  updated_at: number
}

/** `undefined` on a key means "leave unchanged". */
export interface HabitPatch {
  pattern?: string
  plan?: TaskPlan
  pinned?: boolean
}

/** A plan that survived parsing. Anything malformed degrades to a usable shape. */
export function coercePlan(value: unknown): TaskPlan | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.model !== 'string' || !record.model) return null
  const plan: TaskPlan = {
    model: record.model,
    skillIds: asStringArray(record.skillIds),
    mcpServerIds: asStringArray(record.mcpServerIds),
  }
  if (typeof record.providerId === 'string' && record.providerId) plan.providerId = record.providerId
  if (record.effort === 'low' || record.effort === 'medium' || record.effort === 'high') {
    plan.effort = record.effort
  }
  return plan
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.length > 0)
}

function rowToHabit(row: RawHabitRow): RoutingHabit | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(row.plan)
  } catch {
    return null
  }
  const plan = coercePlan(parsed)
  // A row whose plan no longer parses is worse than no row: it would route a
  // task onto a model that is not there. Dropped from reads rather than
  // repaired with a guess.
  if (!plan) return null
  return {
    id: row.id,
    roomId: row.room_id,
    pattern: row.pattern,
    signature: row.signature,
    plan,
    useCount: row.use_count,
    pinned: row.pinned !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

interface Statements {
  insert: Database.Statement
  bySignature: Database.Statement
  byId: Database.Statement
  listByRoom: Database.Statement
  bumpUse: Database.Statement
  remove: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS routing_habits (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      pattern TEXT NOT NULL DEFAULT '',
      signature TEXT NOT NULL,
      plan TEXT NOT NULL,
      use_count INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    -- One habit per (room, signature): the whole point is that the SECOND task
    -- of a shape reuses the first one's decision rather than adding a row.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_routing_habits_room_signature
      ON routing_habits (room_id, signature);
    CREATE INDEX IF NOT EXISTS idx_routing_habits_room_updated
      ON routing_habits (room_id, updated_at);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    insert: sqlite.prepare(
      `INSERT INTO routing_habits (id, room_id, pattern, signature, plan, use_count, pinned, created_at, updated_at)
       VALUES (@id, @roomId, @pattern, @signature, @plan, 0, @pinned, @createdAt, @updatedAt)`,
    ),
    bySignature: sqlite.prepare(`SELECT * FROM routing_habits WHERE room_id = ? AND signature = ?`),
    byId: sqlite.prepare(`SELECT * FROM routing_habits WHERE id = ?`),
    listByRoom: sqlite.prepare(
      `SELECT * FROM routing_habits WHERE room_id = ? ORDER BY pinned DESC, use_count DESC, updated_at DESC`,
    ),
    bumpUse: sqlite.prepare(`UPDATE routing_habits SET use_count = use_count + 1 WHERE id = ?`),
    remove: sqlite.prepare(`DELETE FROM routing_habits WHERE id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface HabitStore {
  list(roomId: string): RoutingHabit[]
  get(habitId: string): RoutingHabit | null
  find(roomId: string, signature: string): RoutingHabit | null
  /**
   * Records the plan the butler just derived.
   *
   * Returns the stored row, or null when nothing was written because the
   * existing row is PINNED — the caller uses that to keep quiet about a habit
   * it was not allowed to change.
   */
  remember(input: {
    roomId: string
    signature: string
    pattern: string
    plan: TaskPlan
  }): RoutingHabit | null
  /** Human edit. Any patch that touches `plan` or `pattern` also pins the row. */
  patch(habitId: string, patch: HabitPatch): RoutingHabit | null
  bumpUse(habitId: string): void
  remove(habitId: string): boolean
}

export function createHabitStore(sqlite: SqliteDb): HabitStore {
  const stmts = statementsFor(sqlite)

  function get(habitId: string): RoutingHabit | null {
    const row = stmts.byId.get(habitId) as RawHabitRow | undefined
    return row ? rowToHabit(row) : null
  }

  function find(roomId: string, signature: string): RoutingHabit | null {
    const row = stmts.bySignature.get(roomId, signature) as RawHabitRow | undefined
    return row ? rowToHabit(row) : null
  }

  return {
    list(roomId) {
      const rows = stmts.listByRoom.all(roomId) as RawHabitRow[]
      return rows.map(rowToHabit).filter((h): h is RoutingHabit => h !== null)
    },

    get,
    find,

    remember({ roomId, signature, pattern, plan }) {
      const existingRow = stmts.bySignature.get(roomId, signature) as RawHabitRow | undefined
      const now = Date.now()

      if (existingRow) {
        // A human's decision outranks the butler's, permanently.
        if (existingRow.pinned !== 0) return null
        sqlite
          .prepare(`UPDATE routing_habits SET pattern = ?, plan = ?, updated_at = ? WHERE id = ?`)
          .run(pattern, JSON.stringify(plan), now, existingRow.id)
        return get(existingRow.id)
      }

      const id = nanoid()
      stmts.insert.run({
        id,
        roomId,
        pattern,
        signature,
        plan: JSON.stringify(plan),
        pinned: 0,
        createdAt: now,
        updatedAt: now,
      })
      return get(id)
    },

    patch(habitId, patch) {
      if (!get(habitId)) return null
      const sets: string[] = []
      const values: unknown[] = []
      const push = (column: string, value: unknown) => {
        sets.push(`${column} = ?`)
        values.push(value)
      }

      if (patch.pattern !== undefined) push('pattern', patch.pattern)
      if (patch.plan !== undefined) push('plan', JSON.stringify(patch.plan))
      if (patch.pinned !== undefined) push('pinned', patch.pinned ? 1 : 0)
      // Editing the substance IS pinning: a human who rewrote the plan and then
      // watched the butler overwrite it would rightly call that a bug.
      else if (patch.plan !== undefined || patch.pattern !== undefined) push('pinned', 1)

      if (sets.length === 0) return get(habitId)
      push('updated_at', Date.now())
      sqlite.prepare(`UPDATE routing_habits SET ${sets.join(', ')} WHERE id = ?`).run(...values, habitId)
      return get(habitId)
    },

    bumpUse(habitId) {
      stmts.bumpUse.run(habitId)
    },

    remove(habitId) {
      return stmts.remove.run(habitId).changes > 0
    },
  }
}

/**
 * Whether a habit may still be applied. Pinned rows never go stale — they are a
 * standing instruction, not a cached observation.
 */
export function isHabitFresh(habit: RoutingHabit, ttlMs: number, now = Date.now()): boolean {
  if (habit.pinned) return true
  if (ttlMs <= 0) return true
  return now - habit.updatedAt <= ttlMs
}
