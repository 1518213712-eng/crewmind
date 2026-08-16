// Per-user room-list folders — pure personal presentation. See protocol.ts,
// "Room folders" (决策 2026-08-16), for the full contract: Slack-sections
// semantics, no WS frames, membership/unread/previews all untouched.
//
// Self-contained, in the style of ../habits/store.ts: the tables are created
// lazily here rather than in db.ts.
//
// Two tables:
//   room_folders            — (id, user_id, name, sort_order) one row per folder.
//   room_folder_assignments — (user_id, room_id) -> folder_id. A room absent
//                             from this table sits in the implicit ungrouped
//                             section. PRIMARY KEY (user_id, room_id) is what
//                             makes "one folder per room per user" automatic.
//
// STALE ASSIGNMENTS: a row can outlive the user's membership in that room
// (they left, or were removed). `assignmentsFor()` prunes those against
// room_members on every read — see protocol.ts's GET /api/me/folders comment.
// This module reads room_members (owned by db.ts) directly, the same way
// search/index.ts reads messages/rooms directly: same underlying db.sqlite
// handle, no ownership boundary crossed by a raw SELECT.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { RoomFolder } from '../../../../packages/shared/src/protocol'

export type SqliteDb = Database.Database

interface RawFolderRow {
  id: string
  user_id: string
  name: string
  sort_order: number
  created_at: number
}

function rowToFolder(row: RawFolderRow): RoomFolder {
  return { id: row.id, name: row.name, order: row.sort_order }
}

interface Statements {
  insert: Database.Statement
  byId: Database.Statement
  listByUser: Database.Statement
  nameTaken: Database.Statement
  nameTakenExcluding: Database.Statement
  maxOrder: Database.Statement
  remove: Database.Statement
  removeAssignmentsForFolder: Database.Statement
  upsertAssignment: Database.Statement
  clearAssignment: Database.Statement
  assignmentsForUser: Database.Statement
  pruneStale: Database.Statement
  removeAssignmentsForRoom: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS room_folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    -- A folder name is unique within one user's OWN list, never across users
    -- (protocol.ts: "unique per user, 409 on dup"). This index is the real
    -- guarantee under concurrent requests; the app-level SELECT before INSERT
    -- just keeps the common-case error message clean.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_room_folders_user_name ON room_folders (user_id, name);
    CREATE INDEX IF NOT EXISTS idx_room_folders_user_order ON room_folders (user_id, sort_order);

    -- Which folder (if any) a room sits in, per user. Absence = ungrouped.
    CREATE TABLE IF NOT EXISTS room_folder_assignments (
      user_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      folder_id TEXT NOT NULL,
      PRIMARY KEY (user_id, room_id)
    );
    CREATE INDEX IF NOT EXISTS idx_room_folder_assignments_folder ON room_folder_assignments (folder_id);
    CREATE INDEX IF NOT EXISTS idx_room_folder_assignments_room ON room_folder_assignments (room_id);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    insert: sqlite.prepare(
      `INSERT INTO room_folders (id, user_id, name, sort_order, created_at)
       VALUES (@id, @userId, @name, @order, @createdAt)`,
    ),
    byId: sqlite.prepare(`SELECT * FROM room_folders WHERE id = ? AND user_id = ?`),
    listByUser: sqlite.prepare(
      `SELECT * FROM room_folders WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC`,
    ),
    nameTaken: sqlite.prepare(`SELECT 1 FROM room_folders WHERE user_id = ? AND name = ? LIMIT 1`),
    nameTakenExcluding: sqlite.prepare(
      `SELECT 1 FROM room_folders WHERE user_id = ? AND name = ? AND id != ? LIMIT 1`,
    ),
    maxOrder: sqlite.prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM room_folders WHERE user_id = ?`),
    remove: sqlite.prepare(`DELETE FROM room_folders WHERE id = ? AND user_id = ?`),
    removeAssignmentsForFolder: sqlite.prepare(
      `DELETE FROM room_folder_assignments WHERE user_id = ? AND folder_id = ?`,
    ),
    upsertAssignment: sqlite.prepare(
      `INSERT INTO room_folder_assignments (user_id, room_id, folder_id) VALUES (@userId, @roomId, @folderId)
       ON CONFLICT(user_id, room_id) DO UPDATE SET folder_id = excluded.folder_id`,
    ),
    clearAssignment: sqlite.prepare(`DELETE FROM room_folder_assignments WHERE user_id = ? AND room_id = ?`),
    assignmentsForUser: sqlite.prepare(
      `SELECT room_id, folder_id FROM room_folder_assignments WHERE user_id = ?`,
    ),
    // Assignments whose room the user is no longer a member of. Referenced
    // table is room_members, owned by db.ts — see file header.
    pruneStale: sqlite.prepare(
      `DELETE FROM room_folder_assignments
       WHERE user_id = ? AND room_id NOT IN (SELECT room_id FROM room_members WHERE user_id = ?)`,
    ),
    removeAssignmentsForRoom: sqlite.prepare(`DELETE FROM room_folder_assignments WHERE room_id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export type CreateFolderResult = { ok: true; folder: RoomFolder } | { ok: false; error: 'conflict' }

export type PatchFolderResult =
  | { ok: true; folder: RoomFolder }
  | { ok: false; error: 'not_found' | 'conflict' }

export interface RoomFolderPatch {
  name?: string
  order?: number
}

export interface FolderStore {
  list(userId: string): RoomFolder[]
  get(userId: string, folderId: string): RoomFolder | null
  create(userId: string, name: string): CreateFolderResult
  patch(userId: string, folderId: string, patch: RoomFolderPatch): PatchFolderResult
  /** Deletes the folder and every assignment of it (those rooms fall back to ungrouped). */
  remove(userId: string, folderId: string): boolean
  /** Prunes assignments pointing at rooms the user has since left, then returns the survivors as roomId -> folderId. */
  assignmentsFor(userId: string): Record<string, string>
  /** `folderId: null` moves the room back to the implicit ungrouped section. */
  assign(userId: string, roomId: string, folderId: string | null): void
  /** Purge hook (routes/purge.ts): wipes every user's assignment for a room being deleted. */
  removeAssignmentsForRoom(roomId: string): number
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string' &&
    (err as { code: string }).code.startsWith('SQLITE_CONSTRAINT')
  )
}

export function createFolderStore(sqlite: SqliteDb): FolderStore {
  const stmts = statementsFor(sqlite)

  function get(userId: string, folderId: string): RoomFolder | null {
    const row = stmts.byId.get(folderId, userId) as RawFolderRow | undefined
    return row ? rowToFolder(row) : null
  }

  return {
    list(userId) {
      const rows = stmts.listByUser.all(userId) as RawFolderRow[]
      return rows.map(rowToFolder)
    },

    get,

    create(userId, name) {
      if (stmts.nameTaken.get(userId, name)) return { ok: false, error: 'conflict' }
      const order = (stmts.maxOrder.get(userId) as { m: number }).m + 1
      const id = nanoid()
      try {
        stmts.insert.run({ id, userId, name, order, createdAt: Date.now() })
      } catch (err) {
        // Race: two requests created the same name between the SELECT above and
        // this INSERT. The unique index is the real guarantee.
        if (isUniqueViolation(err)) return { ok: false, error: 'conflict' }
        throw err
      }
      return { ok: true, folder: get(userId, id)! }
    },

    patch(userId, folderId, patch) {
      if (!get(userId, folderId)) return { ok: false, error: 'not_found' }
      if (patch.name !== undefined && stmts.nameTakenExcluding.get(userId, patch.name, folderId)) {
        return { ok: false, error: 'conflict' }
      }
      const sets: string[] = []
      const values: unknown[] = []
      if (patch.name !== undefined) {
        sets.push('name = ?')
        values.push(patch.name)
      }
      if (patch.order !== undefined) {
        sets.push('sort_order = ?')
        values.push(patch.order)
      }
      if (sets.length > 0) {
        sqlite
          .prepare(`UPDATE room_folders SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
          .run(...values, folderId, userId)
      }
      return { ok: true, folder: get(userId, folderId)! }
    },

    remove(userId, folderId) {
      const removed = stmts.remove.run(folderId, userId).changes > 0
      if (removed) stmts.removeAssignmentsForFolder.run(userId, folderId)
      return removed
    },

    assignmentsFor(userId) {
      stmts.pruneStale.run(userId, userId)
      const rows = stmts.assignmentsForUser.all(userId) as { room_id: string; folder_id: string }[]
      const map: Record<string, string> = {}
      for (const row of rows) map[row.room_id] = row.folder_id
      return map
    },

    assign(userId, roomId, folderId) {
      if (folderId === null) {
        stmts.clearAssignment.run(userId, roomId)
        return
      }
      stmts.upsertAssignment.run({ userId, roomId, folderId })
    },

    removeAssignmentsForRoom(roomId) {
      return stmts.removeAssignmentsForRoom.run(roomId).changes
    },
  }
}
