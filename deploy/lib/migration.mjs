// Detects "this repo directory is a freshly-unpacked migration bundle that
// hasn't been restored yet" so the console can show a one-click-restore
// banner on the 部署运维 tab (see page.mjs's #migrationBanner).
//
// Convention (mirrors what POST /api/owner/migration-bundle packs, per
// protocol.ts's "migration bundle" comment — A1 owns that endpoint; this
// module only needs to agree on the on-disk shape it produces):
//   - MIGRATE.md at the repo root — the human-readable restore instructions
//     that ship inside the bundle. Its presence is the primary signal: a
//     normal `git clone` / fresh checkout never has this file.
//   - backups/ (same directory the server's own backupDir() defaults to,
//     honoring CREWMIND_BACKUP_DIR / CREWMIND_WORKSPACES_DIR overrides if
//     the unpacked .env already sets them) containing at least one backup
//     archive matching the standard `crewmind-backup-*` name.
//   - The database is missing or empty — i.e. nobody has deployed on this
//     machine yet. Once a real deploy happens the db gets created/populated
//     and the banner should stop offering a restore (the whole point is to
//     catch the "just unpacked, about to deploy for the first time" window).
//
// If A1 finishes MIGRATE.md with a different/more specific marker later,
// this can be tightened to read it; until then this structural check is the
// documented, implemented convention.
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT, SERVER_DIR, ENV_PATH } from './paths.mjs'
import { readEnvKeys } from './envfile.mjs'

// Same shape backup/paths.ts (server side) validates backup filenames
// against — kept in sync by hand since this file must not import server code.
const BACKUP_NAME_RE = /^crewmind-backup-[0-9TZ-]+(\.tar\.gz|\.zip)?$/

function defaultPaths() {
  const env = readEnvKeys(ENV_PATH, ['CREWMIND_DB_PATH', 'CREWMIND_WORKSPACES_DIR', 'CREWMIND_BACKUP_DIR'])
  // Mirrors apps/server/src/config.ts: dbPath/workspacesDir are resolved
  // against the server process's cwd, which deploy/lib/runtime.mjs always
  // sets to SERVER_DIR (apps/server).
  const dbPath = path.resolve(SERVER_DIR, env.CREWMIND_DB_PATH || './crewmind.db')
  const workspacesDir = path.resolve(SERVER_DIR, env.CREWMIND_WORKSPACES_DIR || '../../workspaces')
  // Mirrors apps/server/src/backup/paths.ts's backupDir().
  const backupsDir = env.CREWMIND_BACKUP_DIR && env.CREWMIND_BACKUP_DIR.trim()
    ? path.resolve(SERVER_DIR, env.CREWMIND_BACKUP_DIR.trim())
    : path.resolve(workspacesDir, '..', 'backups')
  return { dbPath, backupsDir }
}

function isDbEmpty(dbPath) {
  try {
    return fs.statSync(dbPath).size === 0
  } catch {
    return true // missing = empty
  }
}

/** First line of MIGRATE.md, trimmed and capped, for the banner's copy. */
function readMigrateSummary(migratePath) {
  try {
    const text = fs.readFileSync(migratePath, 'utf8')
    const firstLine = text.split('\n').find((l) => l.trim().length > 0) || ''
    const cleaned = firstLine.replace(/^#+\s*/, '').trim()
    return cleaned.length > 80 ? cleaned.slice(0, 80) + '…' : cleaned
  } catch {
    return ''
  }
}

/**
 * 「这台机器从未部署过」—— 数据库不存在或为空。服务器页签的首次使用引导卡
 * 用它决定要不要显示：部署跑完、服务端起过一次之后 db 就有内容了，引导自动消失。
 */
export function isFreshInstall() {
  const { dbPath } = defaultPaths()
  return isDbEmpty(dbPath)
}

/**
 * Returns { detected: false } or { detected: true, backupId, migratePath,
 * migrateSummary }. `backupId` is the newest matching backup's filename —
 * the same string the Owner API's `backups[].id` uses (see
 * apps/server/src/routes/owner.ts: `id: result.name`), so the console can
 * hand it straight to POST /api/owner/backups/:id/restore.
 */
export function detectMigrationBundle() {
  const migratePath = path.join(REPO_ROOT, 'MIGRATE.md')
  if (!fs.existsSync(migratePath)) return { detected: false }

  const { dbPath, backupsDir } = defaultPaths()
  if (!isDbEmpty(dbPath)) return { detected: false }

  let entries = []
  try {
    entries = fs.readdirSync(backupsDir)
  } catch {
    return { detected: false }
  }
  const backupFiles = entries.filter((f) => BACKUP_NAME_RE.test(f))
  if (backupFiles.length === 0) return { detected: false }

  let newest = null
  for (const f of backupFiles) {
    let mtimeMs = 0
    try {
      mtimeMs = fs.statSync(path.join(backupsDir, f)).mtimeMs
    } catch {
      continue
    }
    if (!newest || mtimeMs > newest.mtimeMs) newest = { file: f, mtimeMs }
  }
  if (!newest) return { detected: false }

  return {
    detected: true,
    backupId: newest.file,
    migratePath,
    migrateSummary: readMigrateSummary(migratePath),
  }
}
