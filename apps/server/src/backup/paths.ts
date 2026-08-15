import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// apps/server/src/backup/paths.ts -> repo root is four levels up.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..')

/**
 * Where finished backup archives are written. Overridable via
 * CREWMIND_BACKUP_DIR (resolved against the server's cwd, same convention as
 * every other CREWMIND_*_DIR/PATH env var in config.ts — see that file for
 * precedent; this module reads process.env directly rather than adding a
 * field there, per the backup feature's file-ownership split). Defaults to a
 * `backups/` directory sibling to the workspaces root.
 */
export function backupDir(workspacesDir: string): string {
  const raw = process.env.CREWMIND_BACKUP_DIR
  if (raw && raw.trim()) return path.resolve(process.cwd(), raw.trim())
  return path.resolve(workspacesDir, '..', 'backups')
}

/**
 * `<workspacesDir>/../.file-versions` — ALL rooms. Unlike the per-room helper
 * of the same shape in preview/versionStore.ts, a whole-server backup needs
 * the entire tree, not one room's slice of it.
 */
export function fileVersionsRoot(workspacesDir: string): string {
  return path.resolve(workspacesDir, '..', '.file-versions')
}

/**
 * `<workspacesDir>/../.preview-cache` — deliberately never included in a
 * backup (see backup/create.ts doc comment). Exported so restore/tests can
 * assert it was left untouched.
 */
export function previewCacheRoot(workspacesDir: string): string {
  return path.resolve(workspacesDir, '..', '.preview-cache')
}

/**
 * Reads the repo root package.json's `version`, stamped into every manifest
 * so a restore can tell (roughly) how old a backup is relative to the
 * running server. Never throws — an unreadable/missing package.json degrades
 * to '0.0.0' rather than failing the backup.
 */
export function crewmindVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
    const pkg = JSON.parse(raw) as { version?: string }
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

// Backup file/dir names are always `crewmind-backup-<timestamp>[.tar.gz|.zip]`
// where <timestamp> is an ISO string with `:`/`.` replaced by `-` (see
// fsutil.ts backupTimestamp). Validating against this shape before touching
// the filesystem is the path-traversal guard for the :name route param.
const BACKUP_NAME_RE = /^crewmind-backup-[0-9TZ-]+(\.tar\.gz|\.zip)?$/

export function isValidBackupName(name: string): boolean {
  return BACKUP_NAME_RE.test(name)
}

/**
 * Resolves a client-supplied backup name to an absolute path inside `dir`,
 * rejecting anything that doesn't match the expected name shape or that
 * would (via `..`, an absolute path, a symlink-y basename, etc.) resolve
 * outside `dir`. Returns null if the name is unsafe or nothing exists there.
 */
export function resolveBackupPath(dir: string, name: string): string | null {
  const base = path.basename(name)
  if (!isValidBackupName(base)) return null
  const root = path.resolve(dir)
  const resolved = path.resolve(root, base)
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null
  if (!fs.existsSync(resolved)) return null
  return resolved
}
