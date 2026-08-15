import fs from 'node:fs'
import path from 'node:path'

/**
 * Recursively sums file sizes under `dir`. Needed for the `sizeBytes` of a
 * directory-format backup: the tar.gz/zip formats are a single file (a plain
 * `fs.statSync().size`), but the archiver-less fallback ships as a raw
 * directory copy, which has no single size of its own.
 */
export function dirSizeBytes(dir: string): number {
  let total = 0
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      total += dirSizeBytes(abs)
      continue
    }
    if (!entry.isFile()) continue
    try {
      total += fs.statSync(abs).size
    } catch {
      // Skip unreadable/vanished files rather than failing the whole count.
    }
  }
  return total
}

/**
 * Filesystem-safe, sortable timestamp for backup file names, e.g.
 * `2026-08-15T07-30-00-123Z`. Sortable lexically = sortable by creation time,
 * which is what the backup list UI wants without re-parsing every name.
 */
export function backupTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-')
}
