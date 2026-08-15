import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Db } from '../db'
import { extractArchive } from './archive'
import { createBackup } from './create'
import { absolutizeFileVersionBlobPaths } from './fileVersionPaths'
import type { BackupManifest } from './manifest'
import { fileVersionsRoot } from './paths'

export interface RestoreOptions {
  db: Db
  dbPath: string
  workspacesDir: string
  backupDir?: string
}

export interface RestoreResult {
  ok: true
  restoredFrom: string
  manifest: BackupManifest
  /** Absolute path of the safety-net backup taken automatically right before
   * this restore overwrote anything, so a bad restore can itself be undone. */
  preRestoreBackupPath: string
  requiresRestart: true
  message: string
}

/**
 * FRAMEWORK STAGE — this path is written for correctness of shape and has
 * NOT been exercised against a real corrupt/partial archive, a cross-device
 * rename failure, or a concurrent write landing mid-restore. Treat it as "the
 * interface and the happy path are right"; harden before relying on it for a
 * real incident.
 *
 * The live `db` connection was opened at process startup and keeps its file
 * handle / WAL state pinned to the OLD database file for as long as this
 * process runs — there is no supported way to hot-swap the file underneath an
 * open better-sqlite3 handle. So this function does not attempt to. It:
 *   1. extracts the archive to a scratch dir and sanity-checks manifest.json
 *   2. takes a fresh backup of the CURRENT state first (so a bad restore is
 *      itself recoverable)
 *   3. swaps the workspaces tree, file-versions tree, and db file on disk
 *   4. returns requiresRestart: true — the caller (route handler / UI) MUST
 *      tell the operator to restart the server process before the restored
 *      database is actually in effect. Nothing in this process picks that up
 *      live.
 */
export async function restoreBackup(archivePath: string, opts: RestoreOptions): Promise<RestoreResult> {
  const { db, dbPath, workspacesDir } = opts
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-restore-'))
  try {
    await extractArchive(archivePath, staging)

    const manifestPath = path.join(staging, 'manifest.json')
    if (!fs.existsSync(manifestPath)) {
      throw new Error('备份包缺少 manifest.json，可能已损坏或不是 Crewmind 备份')
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest
    if (!manifest.parts?.db?.included) {
      throw new Error('该备份不包含数据库，无法用于恢复')
    }

    // Safety net BEFORE touching anything: if the swap below goes wrong, the
    // operator can restore this one to get back to where they started.
    const preRestore = await createBackup({ db, dbPath, workspacesDir, backupDir: opts.backupDir })

    const newWorkspaces = path.join(staging, 'workspaces')
    if (fs.existsSync(newWorkspaces)) {
      swapDirInto(workspacesDir, newWorkspaces)
    }

    const newFileVersions = path.join(staging, 'file-versions')
    if (fs.existsSync(newFileVersions)) {
      swapDirInto(fileVersionsRoot(workspacesDir), newFileVersions)
    }

    const newDb = path.join(staging, 'crewmind.db')
    if (fs.existsSync(newDb)) {
      // Inverse of create.ts's relativizeFileVersionBlobPaths — re-absolutize
      // file_versions.blob_path against THIS server's own fileVersionsRoot
      // before the file is swapped in, so version downloads read the tree
      // that was just restored instead of wherever the backup was taken from.
      absolutizeFileVersionBlobPaths(newDb, fileVersionsRoot(workspacesDir))
      swapDbFileInto(dbPath, newDb)
    }

    return {
      ok: true,
      restoredFrom: archivePath,
      manifest,
      preRestoreBackupPath: preRestore.path,
      requiresRestart: true,
      message: '恢复完成：数据库连接是服务端进程启动时建立的，请重启服务端以使恢复生效。',
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

/**
 * Replaces `target` with `source`'s contents, keeping the old `target` aside
 * under a `.pre-restore-<ts>` suffix until the copy succeeds, and rolling
 * back to it if the copy throws partway through. Not a true atomic swap (a
 * rename would be, but source/target may not share a filesystem in every
 * deployment) — just "don't leave nothing behind on failure".
 */
function swapDirInto(target: string, source: string): void {
  const aside = `${target}.pre-restore-${Date.now()}`
  const targetExisted = fs.existsSync(target)
  if (targetExisted) fs.renameSync(target, aside)
  try {
    fs.cpSync(source, target, { recursive: true })
    if (targetExisted) fs.rmSync(aside, { recursive: true, force: true })
  } catch (err) {
    fs.rmSync(target, { recursive: true, force: true })
    if (targetExisted) fs.renameSync(aside, target)
    throw err
  }
}

/**
 * Same idea as swapDirInto but for the single db file plus its WAL/SHM
 * siblings, so a stale WAL never shadows the restored data after restart.
 */
function swapDbFileInto(targetDbPath: string, sourceDbPath: string): void {
  const suffixes = ['', '-wal', '-shm']
  const asides: Array<{ from: string; to: string } | null> = suffixes.map((suffix) => {
    const p = targetDbPath + suffix
    if (!fs.existsSync(p)) return null
    const aside = `${p}.pre-restore-${Date.now()}`
    fs.renameSync(p, aside)
    return { from: aside, to: p }
  })
  try {
    fs.copyFileSync(sourceDbPath, targetDbPath)
    for (const a of asides) {
      if (a) fs.rmSync(a.from, { force: true })
    }
  } catch (err) {
    fs.rmSync(targetDbPath, { force: true })
    for (const a of asides) {
      if (a) fs.renameSync(a.from, a.to)
    }
    throw err
  }
}
