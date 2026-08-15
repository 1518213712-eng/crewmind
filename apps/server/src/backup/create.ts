import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Db } from '../db'
import { bestAvailableFormat, createArchive } from './archive'
import { relativizeFileVersionBlobPaths } from './fileVersionPaths'
import { backupTimestamp, dirSizeBytes } from './fsutil'
import { tableRowCounts, type BackupManifest } from './manifest'
import { backupDir, crewmindVersion, fileVersionsRoot } from './paths'

export interface CreateBackupOptions {
  db: Db
  dbPath: string
  workspacesDir: string
  /** Override for tests / restore's pre-restore safety snapshot. Defaults to backupDir(workspacesDir). */
  backupDir?: string
}

export interface CreateBackupResult {
  /** Absolute path of the finished archive (or, in the archiver-less fallback, directory). */
  path: string
  /** Filename only — what routes/backup.ts and the UI key backups by. */
  name: string
  sizeBytes: number
  manifest: BackupManifest
}

/**
 * Snapshots the SQLite DB, the workspaces tree, and the immutable
 * file-version blobs, then packs them with a manifest.json into one archive
 * under CREWMIND_BACKUP_DIR (default: a sibling `backups/` next to the
 * workspaces dir).
 *
 * Deliberately excludes `.preview-cache/`: it's a derived rendering cache,
 * fully rebuildable from the source files that ARE backed up, so shipping it
 * would only inflate every archive with zero recovery benefit.
 */
export async function createBackup(opts: CreateBackupOptions): Promise<CreateBackupResult> {
  const { db, dbPath, workspacesDir } = opts
  const destDir = opts.backupDir ?? backupDir(workspacesDir)
  fs.mkdirSync(destDir, { recursive: true })

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-backup-'))
  try {
    // 1. Consistent DB snapshot. db.sqlite.backup() is better-sqlite3's
    // online-backup API (SQLite's own backup C API under the hood) — safe to
    // call against a live, concurrently-written WAL-mode database. A plain
    // fs.copyFile of the .db file would risk grabbing it mid-write and
    // shipping a torn/corrupt copy — that's exactly what this avoids.
    const dbSnapshotPath = path.join(staging, 'crewmind.db')
    const dbIncluded = fs.existsSync(dbPath)
    if (dbIncluded) {
      await db.sqlite.backup(dbSnapshotPath)
    }

    // 2. Row counts, read back off the just-taken snapshot (not the live db)
    // so the manifest describes exactly the bytes being shipped, not a
    // slightly-later live state that could have moved on by the time this
    // function returns.
    let tables: Record<string, number> = {}
    if (dbIncluded) {
      const snapshot = new Database(dbSnapshotPath, { readonly: true })
      try {
        tables = tableRowCounts(snapshot)
      } finally {
        snapshot.close()
      }

      // Portability fix — see fileVersionPaths.ts doc comment: file_versions
      // rows carry an ABSOLUTE blob path baked in by preview/versionStore.ts.
      // Rewrite them to be relative to fileVersionsRoot before archiving, or
      // every version download 404s (or worse, silently reads stale data at
      // the same path on the machine being restored to) once this backup is
      // restored anywhere but this exact absolute path. Needs its own
      // writable connection, opened after the readonly one above is closed.
      relativizeFileVersionBlobPaths(dbSnapshotPath, fileVersionsRoot(workspacesDir))

      // Opening the snapshot (even readonly, even briefly) against a file
      // whose header still says "WAL-capable" — inherited from the live WAL
      // source db this was backed up from — can leave a `-shm` (and
      // occasionally an empty `-wal`) sidecar next to it. Both are harmless
      // (verified: restoring only ever reads the single `crewmind.db` file;
      // these siblings are never consulted), but leaving them in the archive
      // is confusing for anyone who opens it by hand. Drop them before
      // archiving; nothing downstream needs them.
      for (const suffix of ['-wal', '-shm']) {
        fs.rmSync(dbSnapshotPath + suffix, { force: true })
      }
    }

    // 3. Workspaces tree: uploads/outputs/archive/CREWMIND.md for every room.
    const workspacesIncluded = fs.existsSync(workspacesDir)
    if (workspacesIncluded) {
      fs.cpSync(workspacesDir, path.join(staging, 'workspaces'), { recursive: true })
    }

    // 4. Immutable version blobs — the "undo the agent's mistake" safety net;
    // the product brief calls this out explicitly as must-back-up.
    const fvSrc = fileVersionsRoot(workspacesDir)
    const fileVersionsIncluded = fs.existsSync(fvSrc)
    if (fileVersionsIncluded) {
      fs.cpSync(fvSrc, path.join(staging, 'file-versions'), { recursive: true })
    }

    // .preview-cache is intentionally never staged here — see the function
    // doc comment above.

    const format = bestAvailableFormat()
    const manifest: BackupManifest = {
      manifestVersion: 1,
      crewmindVersion: crewmindVersion(),
      createdAt: Date.now(),
      format,
      parts: {
        db: { included: dbIncluded, tables },
        workspaces: { included: workspacesIncluded },
        fileVersions: { included: fileVersionsIncluded },
      },
    }
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2))

    const ext = format === 'tar.gz' ? '.tar.gz' : format === 'zip' ? '.zip' : ''
    const name = `crewmind-backup-${backupTimestamp()}${ext}`
    const archivePath = path.join(destDir, name)
    await createArchive(format, staging, archivePath)

    const stat = fs.statSync(archivePath)
    const sizeBytes = stat.isDirectory() ? dirSizeBytes(archivePath) : stat.size

    return { path: archivePath, name, sizeBytes, manifest }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}
