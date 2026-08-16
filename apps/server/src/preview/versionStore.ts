import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { FileVersion } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'
import { resolveSafeWorkspacePath } from '../files'

// ===========================================================================
// Wiring note for apps/server/src/agent/manager.ts (owned by another agent;
// not edited here — this module just exports what it needs):
//
// At the end of a successful task, `manager.ts` already calls
// `scanForOutputFiles(roomId, workspaceDir, taskId, startedAt)` to emit
// `file_output` events for anything the agent touched. Right after building
// that `files` list (or reusing the same `listWorkspaceFiles(...)` call), it
// should also call:
//
//   import { captureVersionsForTask } from '../preview/versionStore'
//   ...
//   const versions = captureVersionsForTask(
//     db,
//     roomId,
//     workspaceDir,
//     taskId,
//     files.map((f) => f.relPath),
//   )
//   for (const version of versions) {
//     emit(roomId, { type: 'file_version', taskId, roomId, version, createdAt: Date.now() })
//   }
//
// `captureVersionsForTask` is idempotent-ish per call (it dedupes by content
// hash against the previous version), so it's safe to pass every scanned
// file — unchanged files are silently skipped and return no FileVersion.
// ===========================================================================

type SqliteDb = Db['sqlite']

interface VersionRow {
  id: string
  room_id: string
  rel_path: string
  version: number
  size: number
  sha256: string
  task_id: string | null
  blob_path: string
  created_at: number
}

function rowToFileVersion(row: VersionRow): FileVersion {
  return {
    id: row.id,
    roomId: row.room_id,
    relPath: row.rel_path,
    version: row.version,
    size: row.size,
    taskId: row.task_id ?? undefined,
    createdAt: row.created_at,
    downloadUrl: `/api/rooms/${row.room_id}/files/versions/${row.id}/download`,
  }
}

interface Statements {
  insert: Database.Statement
  latest: Database.Statement
  list: Database.Statement
  byId: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS file_versions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      version INTEGER NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      task_id TEXT,
      blob_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_file_versions_room_path_version
      ON file_versions (room_id, rel_path, version);
    CREATE INDEX IF NOT EXISTS idx_file_versions_room_path_created
      ON file_versions (room_id, rel_path, created_at);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    insert: sqlite.prepare(
      `INSERT INTO file_versions (id, room_id, rel_path, version, size, sha256, task_id, blob_path, created_at)
       VALUES (@id, @roomId, @relPath, @version, @size, @sha256, @taskId, @blobPath, @createdAt)`,
    ),
    latest: sqlite.prepare(
      `SELECT * FROM file_versions WHERE room_id = ? AND rel_path = ? ORDER BY version DESC LIMIT 1`,
    ),
    list: sqlite.prepare(
      `SELECT * FROM file_versions WHERE room_id = ? AND rel_path = ? ORDER BY version ASC`,
    ),
    byId: sqlite.prepare(`SELECT * FROM file_versions WHERE id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

/** `<workspacesDir>/../.file-versions/<roomId>/` — sibling of the workspaces dir so version
 * blobs never show up in a room's own file listing or get scanned as agent output.
 * Exported so routes/purge.ts can find the exact same directory to delete on purge —
 * duplicating this path formula there would risk it silently drifting out of sync. */
export function versionsRootFor(workspaceDir: string, roomId: string): string {
  const workspacesDir = path.dirname(workspaceDir)
  return path.join(workspacesDir, '..', '.file-versions', roomId)
}

function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

/**
 * Captures a new immutable snapshot of `relPath` if its content differs from
 * the most recent captured version (compared by size + sha256). Returns the
 * new FileVersion, or null if the file is missing/unreadable or unchanged.
 */
export function captureVersion(
  db: Db,
  roomId: string,
  workspaceDir: string,
  relPath: string,
  taskId?: string,
): FileVersion | null {
  const sourceAbs = resolveSafeWorkspacePath(workspaceDir, relPath)
  if (!sourceAbs) return null
  let stat: fs.Stats
  try {
    stat = fs.statSync(sourceAbs)
  } catch {
    return null
  }
  if (!stat.isFile()) return null

  const content = fs.readFileSync(sourceAbs)
  const sha256 = sha256Of(content)

  const stmts = statementsFor(db.sqlite)
  const latestRow = stmts.latest.get(roomId, relPath) as VersionRow | undefined
  if (latestRow && latestRow.size === stat.size && latestRow.sha256 === sha256) {
    return null // content unchanged since the last capture — skip
  }

  const nextVersion = (latestRow?.version ?? 0) + 1
  const id = nanoid()
  const versionsRoot = versionsRootFor(workspaceDir, roomId)
  fs.mkdirSync(versionsRoot, { recursive: true })
  const blobPath = path.join(versionsRoot, id)
  fs.writeFileSync(blobPath, content)

  const createdAt = Date.now()
  stmts.insert.run({
    id,
    roomId,
    relPath,
    version: nextVersion,
    size: stat.size,
    sha256,
    taskId: taskId ?? null,
    blobPath,
    createdAt,
  })

  return {
    id,
    roomId,
    relPath,
    version: nextVersion,
    size: stat.size,
    taskId,
    createdAt,
    downloadUrl: `/api/rooms/${roomId}/files/versions/${id}/download`,
  }
}

/** Convenience wrapper: captures a version for each of `relPaths`, returning only the ones that actually changed. */
export function captureVersionsForTask(
  db: Db,
  roomId: string,
  workspaceDir: string,
  taskId: string,
  relPaths: string[],
): FileVersion[] {
  const out: FileVersion[] = []
  for (const relPath of relPaths) {
    const version = captureVersion(db, roomId, workspaceDir, relPath, taskId)
    if (version) out.push(version)
  }
  return out
}

export function listVersions(db: Db, roomId: string, relPath: string): FileVersion[] {
  const stmts = statementsFor(db.sqlite)
  const rows = stmts.list.all(roomId, relPath) as VersionRow[]
  return rows.map(rowToFileVersion)
}

/** Looks up a version's blob path by id, scoped to `roomId` so a versionId from another room can't be fetched. */
export function getVersionBlob(db: Db, roomId: string, versionId: string): { blobPath: string; relPath: string } | null {
  const stmts = statementsFor(db.sqlite)
  const row = stmts.byId.get(versionId) as VersionRow | undefined
  if (!row || row.room_id !== roomId) return null
  return { blobPath: row.blob_path, relPath: row.rel_path }
}
