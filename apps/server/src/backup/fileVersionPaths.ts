import path from 'node:path'
import Database from 'better-sqlite3'

// ===========================================================================
// Why this file exists
// ===========================================================================
//
// `file_versions.blob_path` (schema + writer owned by preview/versionStore.ts,
// NOT edited here) stores an ABSOLUTE filesystem path baked in at capture
// time: `<workspacesDir>/../.file-versions/<roomId>/<versionId>`. That is the
// right contract for a live server, but it makes a backup ARCHIVE
// non-portable: restore it to any different absolute path — a new machine, a
// new install directory, a container, even just a differently-named sibling
// folder — and every row still points at the OLD path.
//
// Verified against a real backup/restore round trip: downloading a version
// from the RESTORED server actually read bytes from the ORIGINAL server's
// `.file-versions` tree, not from the copy that had just been restored
// alongside it. On a single dev machine this is merely wrong; on a real
// disaster-recovery restore (new host, old path gone) it 404s every version
// download instead of serving the data that was just restored — silently
// defeating the "immutable version blobs are must-back-up" guarantee the
// product brief calls out (see create.ts's doc comment).
//
// Fix, scoped entirely to the backup module (versionStore.ts's contract is
// unchanged: blob_path is absolute on every live server, before and after):
//   - relativizeFileVersionBlobPaths: right before archiving, rewrite each
//     row from an absolute path to a path relative to fileVersionsRoot.
//   - absolutizeFileVersionBlobPaths: right after extracting (before the
//     staged db file is swapped into place), rewrite relative paths back to
//     absolute, anchored at the RESTORING server's own fileVersionsRoot.
//
// Backward compatibility: a backup taken before this fix has absolute paths
// in its archived db. absolutizeFileVersionBlobPaths leaves any row whose
// blob_path is already absolute untouched — there is no safe way to
// reinterpret it (we don't know what the original fvRoot even was), so this
// reproduces exactly today's pre-fix behavior for old archives (works by
// coincidence when restoring to the same path, 404s otherwise) rather than
// mis-rewriting it into something worse.

function hasFileVersionsTable(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'file_versions'`)
    .get()
  return row !== undefined
}

interface BlobPathRow {
  id: string
  blob_path: string
}

/**
 * Rewrites every `file_versions.blob_path` in the database at `dbPath` from
 * an absolute path under `fvRoot` to a path relative to it. Called on the
 * STAGED snapshot in create.ts, before that file is archived — never touches
 * the live server's database.
 */
export function relativizeFileVersionBlobPaths(dbPath: string, fvRoot: string): void {
  const sqlite = new Database(dbPath)
  try {
    if (!hasFileVersionsTable(sqlite)) return
    const rows = sqlite.prepare(`SELECT id, blob_path FROM file_versions`).all() as BlobPathRow[]
    if (rows.length === 0) return
    const update = sqlite.prepare(`UPDATE file_versions SET blob_path = ? WHERE id = ?`)
    const tx = sqlite.transaction(() => {
      for (const row of rows) {
        if (!path.isAbsolute(row.blob_path)) continue // unexpected shape; leave untouched
        const rel = path.relative(fvRoot, row.blob_path)
        // Only rewrite blobs that actually live under fvRoot (the only shape
        // versionStore.ts ever writes) and where relativizing stayed inside
        // it — anything else is data this function doesn't understand, so it
        // is safer to leave it as-is than to guess.
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue
        update.run(rel, row.id)
      }
    })
    tx()
  } finally {
    sqlite.close()
  }
}

/**
 * Inverse of {@link relativizeFileVersionBlobPaths}. Rewrites every relative
 * `file_versions.blob_path` back to an absolute path anchored at `fvRoot`.
 * Called on the STAGED extracted db in restore.ts, before it is swapped in as
 * the live database file.
 *
 * Rows that are already absolute (backups taken before this fix existed) are
 * left untouched — see the module doc comment for why.
 */
export function absolutizeFileVersionBlobPaths(dbPath: string, fvRoot: string): void {
  const sqlite = new Database(dbPath)
  try {
    if (!hasFileVersionsTable(sqlite)) return
    const rows = sqlite.prepare(`SELECT id, blob_path FROM file_versions`).all() as BlobPathRow[]
    if (rows.length === 0) return
    const update = sqlite.prepare(`UPDATE file_versions SET blob_path = ? WHERE id = ?`)
    const tx = sqlite.transaction(() => {
      for (const row of rows) {
        if (path.isAbsolute(row.blob_path)) continue // old-style backup — see doc comment
        update.run(path.join(fvRoot, row.blob_path), row.id)
      }
    })
    tx()
  } finally {
    sqlite.close()
  }
}
