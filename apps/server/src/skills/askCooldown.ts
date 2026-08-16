// The capability-prompt ask cooldown (管家询问式能力加载, 2026-08-16).
//
// A declined — or silently expired — `capability_prompt` puts the (room, pack)
// pair on a 24h cooldown so the butler does not nag the same room about the
// same pack on every matching task. Persisted rather than held in memory so a
// server restart does not resurrect a question somebody already said no to.
//
// Room-level ENABLEMENT lives elsewhere: ../roomCapabilities/store.ts owns the
// `room_capabilities` table (shared with the REST 群设置 path). This module is
// only the "don't re-ask yet" memory, which is the prompt flow's own concern —
// turning a pack on from 群设置 is unaffected by any cooldown row, and an
// accepted prompt clears the pair's cooldown outright.

import type Database from 'better-sqlite3'
import type { CapabilityKind } from '../roomCapabilities/store'

export type SqliteDb = Database.Database

/** Default cooldown after a declined/expired prompt: 24 hours. */
export const CAPABILITY_DECLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000

interface Statements {
  get: Database.Statement
  upsert: Database.Statement
  clear: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS capability_prompt_declines (
      room_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      capability_id TEXT NOT NULL,
      declined_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, kind, capability_id)
    );
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    get: sqlite.prepare(
      `SELECT declined_at FROM capability_prompt_declines
       WHERE room_id = ? AND kind = ? AND capability_id = ?`,
    ),
    upsert: sqlite.prepare(
      `INSERT INTO capability_prompt_declines (room_id, kind, capability_id, declined_at)
       VALUES (@roomId, @kind, @capabilityId, @declinedAt)
       ON CONFLICT(room_id, kind, capability_id) DO UPDATE SET declined_at = excluded.declined_at`,
    ),
    clear: sqlite.prepare(
      `DELETE FROM capability_prompt_declines WHERE room_id = ? AND kind = ? AND capability_id = ?`,
    ),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface AskCooldownStore {
  /** Starts (or restarts) the cooldown for this (room, pack) pair. */
  noteDeclined(roomId: string, kind: CapabilityKind, capabilityId: string, at?: number): void
  /** Forgets a decline — an accept means the question was welcome after all. */
  clearDeclined(roomId: string, kind: CapabilityKind, capabilityId: string): void
  /** True while a decline is younger than `cooldownMs` — do not re-ask. */
  isCoolingDown(
    roomId: string,
    kind: CapabilityKind,
    capabilityId: string,
    cooldownMs: number,
    now?: number,
  ): boolean
}

export function createAskCooldownStore(sqlite: SqliteDb): AskCooldownStore {
  const stmts = statementsFor(sqlite)

  return {
    noteDeclined(roomId, kind, capabilityId, at = Date.now()) {
      stmts.upsert.run({ roomId, kind, capabilityId, declinedAt: at })
    },

    clearDeclined(roomId, kind, capabilityId) {
      stmts.clear.run(roomId, kind, capabilityId)
    },

    isCoolingDown(roomId, kind, capabilityId, cooldownMs, now = Date.now()) {
      if (cooldownMs <= 0) return false
      const row = stmts.get.get(roomId, kind, capabilityId) as
        | { declined_at: number }
        | undefined
      if (!row) return false
      return now - row.declined_at < cooldownMs
    },
  }
}
