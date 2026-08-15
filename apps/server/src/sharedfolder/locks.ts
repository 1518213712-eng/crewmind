// Editor locks — "people win over agents".
//
// ---------------------------------------------------------------------------
// What this is, precisely
// ---------------------------------------------------------------------------
// A lock is an ADVISORY record that a human currently has a file open in the
// in-browser editor. It is not enforced by the filesystem and it does not stop
// anything from writing. What consults it:
//
//   - the file routes: refuse to move/delete a file someone else is editing;
//   - agent/manager.ts: waits before starting a task whose instruction names a
//     locked file, and warns after the fact if a task wrote one anyway.
//
// The agent side is BEST EFFORT and the limits are documented at the call site
// in manager.ts — do not read this module as providing mutual exclusion.
//
// ---------------------------------------------------------------------------
// Expiry
// ---------------------------------------------------------------------------
// Every lock carries `expires_at`. `POST /files/lock` doubles as the heartbeat
// and pushes it forward; a browser that crashes simply stops heartbeating and
// the lock lapses. Reads treat a lapsed row as absent and delete it lazily, so
// there is no sweeper timer to leak.
//
// Storage is a self-owned SQLite table (same pattern as preview/versionStore.ts)
// rather than a Map, so a `tsx watch` restart in development doesn't drop the
// locks of editors that are still open in somebody's browser.

import type Database from 'better-sqlite3'
import type { FileLock } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'

type SqliteDb = Db['sqlite']

/** Default lifetime of one heartbeat. The client re-locks well inside this. */
export const DEFAULT_LOCK_TTL_MS = 60_000

interface LockRow {
  room_id: string
  rel_path: string
  user_id: string
  user_name: string
  since: number
  expires_at: number
}

interface Statements {
  upsert: Database.Statement
  get: Database.Statement
  listRoom: Database.Statement
  del: Database.Statement
  delExpired: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS file_locks (
      room_id TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      since INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, rel_path)
    );
    CREATE INDEX IF NOT EXISTS idx_file_locks_expires ON file_locks (expires_at);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    upsert: sqlite.prepare(
      `INSERT INTO file_locks (room_id, rel_path, user_id, user_name, since, expires_at)
       VALUES (@roomId, @relPath, @userId, @userName, @since, @expiresAt)
       ON CONFLICT (room_id, rel_path) DO UPDATE SET
         user_id = excluded.user_id,
         user_name = excluded.user_name,
         expires_at = excluded.expires_at`,
    ),
    get: sqlite.prepare(`SELECT * FROM file_locks WHERE room_id = ? AND rel_path = ?`),
    listRoom: sqlite.prepare(`SELECT * FROM file_locks WHERE room_id = ? AND expires_at > ?`),
    del: sqlite.prepare(`DELETE FROM file_locks WHERE room_id = ? AND rel_path = ?`),
    delExpired: sqlite.prepare(`DELETE FROM file_locks WHERE expires_at <= ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

function rowToLock(row: LockRow): FileLock {
  return {
    userId: row.user_id,
    userName: row.user_name,
    since: row.since,
    expiresAt: row.expires_at,
  }
}

export interface LockOptions {
  ttlMs?: number
  now?: number
}

export type AcquireResult =
  /** The caller holds the lock (fresh acquisition or heartbeat renewal). */
  | { ok: true; lock: FileLock; renewed: boolean }
  /** Somebody else holds it and it has not lapsed. */
  | { ok: false; lock: FileLock }

/**
 * Takes or renews the lock on `relPath`. Renewal is the common case: the
 * editor calls this on a timer, and re-locking your own file only pushes
 * `expiresAt` forward — `since` keeps pointing at when the edit really began.
 */
export function acquireLock(
  db: Db,
  roomId: string,
  relPath: string,
  user: { id: string; name: string },
  opts: LockOptions = {},
): AcquireResult {
  const stmts = statementsFor(db.sqlite)
  const now = opts.now ?? Date.now()
  const ttl = opts.ttlMs ?? DEFAULT_LOCK_TTL_MS

  const existing = stmts.get.get(roomId, relPath) as LockRow | undefined
  if (existing && existing.expires_at > now && existing.user_id !== user.id) {
    return { ok: false, lock: rowToLock(existing) }
  }

  const renewed = Boolean(existing && existing.expires_at > now && existing.user_id === user.id)
  // A lapsed row from the same OR a different user is simply taken over, and
  // `since` restarts: the previous edit session is over either way.
  const since = renewed && existing ? existing.since : now
  const expiresAt = now + ttl

  stmts.upsert.run({ roomId, relPath, userId: user.id, userName: user.name, since, expiresAt })
  return { ok: true, lock: { userId: user.id, userName: user.name, since, expiresAt }, renewed }
}

/**
 * Drops the lock. `byUserId` scopes the release to its holder so one member
 * cannot unlock another member's editor; pass `{ force: true }` for the
 * OnlyOffice save callback, which releases on the document server's behalf and
 * has no authenticated user of its own.
 */
export function releaseLock(
  db: Db,
  roomId: string,
  relPath: string,
  byUserId: string | null,
  opts: { force?: boolean } = {},
): boolean {
  const stmts = statementsFor(db.sqlite)
  const existing = stmts.get.get(roomId, relPath) as LockRow | undefined
  if (!existing) return false
  if (!opts.force && byUserId !== null && existing.user_id !== byUserId) return false
  stmts.del.run(roomId, relPath)
  return true
}

/** The live lock on `relPath`, or null. Lapsed rows are deleted on the way out. */
export function getLock(db: Db, roomId: string, relPath: string, now = Date.now()): FileLock | null {
  const stmts = statementsFor(db.sqlite)
  const row = stmts.get.get(roomId, relPath) as LockRow | undefined
  if (!row) return null
  if (row.expires_at <= now) {
    stmts.del.run(roomId, relPath)
    return null
  }
  return rowToLock(row)
}

/** All live locks in a room, keyed by relPath. One query per file listing. */
export function listRoomLocks(db: Db, roomId: string, now = Date.now()): Map<string, FileLock> {
  const stmts = statementsFor(db.sqlite)
  // Opportunistic global sweep — cheap, indexed, and keeps the table from
  // accumulating rows for rooms nobody opens any more.
  stmts.delExpired.run(now)
  const rows = stmts.listRoom.all(roomId, now) as LockRow[]
  const out = new Map<string, FileLock>()
  for (const row of rows) out.set(row.rel_path, rowToLock(row))
  return out
}

/**
 * True when someone OTHER than `userId` holds a live lock. This is the check
 * the destructive routes (move/delete) use; your own editor lock must not stop
 * you from filing or deleting your own file.
 */
export function lockHeldByOther(
  db: Db,
  roomId: string,
  relPath: string,
  userId: string,
  now = Date.now(),
): FileLock | null {
  const lock = getLock(db, roomId, relPath, now)
  if (!lock || lock.userId === userId) return null
  return lock
}
