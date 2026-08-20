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

/**
 * Shipped inside every archive. The security paragraph is the point: a backup
 * is the file most likely to end up somewhere it shouldn't (a network drive, a
 * chat attachment, an old laptop), so it has to say for itself what it does and
 * does not carry.
 */
const BACKUP_README = `# Crewmind 备份包

包含：

- \`crewmind.db\` —— 数据库快照（群聊、成员、任务、日程、供应商配置…）
- \`workspaces/\` —— 每个群的工作区文件
- \`file-versions/\` —— 文件历史版本（撤销 agent 改动用的）
- \`manifest.json\` —— 生成时间、版本、各表行数

## 关于密钥

数据库里存的供应商 API key 与 MCP 凭据是 **AES-256-GCM 密文**（\`enc:v1:…\`），
解密要用服务器 \`.env\` 里的 \`CREWMIND_SECRET_KEY\`。

**这个包里没有 \`.env\`，也没有那把主密钥**——所以即使这个文件泄露了，里面的
供应商密钥也拿不出来。代价是：把这个备份恢复到一台**不同**的机器上时，除非你
另行把 \`CREWMIND_SECRET_KEY\` 也安全地带过去，否则那些密钥解不开，需要在
「模型供给」里重新填写。恢复到原机器（\`.env\` 还在）则不受影响。

其余数据（聊天记录、文件、成员、日程、历史版本）**没有加密**，请把这个文件本身
当作敏感资料保管。

## 怎么恢复

管理后台「备份」页 -> 恢复；或 \`POST /api/owner/backups/:name/restore\`。
恢复会先自动生成一份当前状态的安全快照，再覆盖。

详见仓库里的 \`docs/SECURITY.md\`。
`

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

    // Plain-language note for whoever opens this archive by hand, months from
    // now, on a machine that no longer runs Crewmind. restore.ts reads only the
    // four known paths above, so an extra file here is inert.
    fs.writeFileSync(path.join(staging, 'README.md'), BACKUP_README)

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
