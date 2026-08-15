import type { Db } from '../db'

export type BackupFormat = 'tar.gz' | 'zip' | 'dir'

export interface BackupManifest {
  manifestVersion: 1
  crewmindVersion: string
  createdAt: number
  format: BackupFormat
  parts: {
    db: { included: boolean; tables: Record<string, number> }
    workspaces: { included: boolean }
    fileVersions: { included: boolean }
  }
}

/**
 * Row count per table, read straight off `sqlite_master` so this stays
 * correct as db.ts's schema evolves elsewhere — nothing here is allowed to
 * hardcode table names. Used both to populate the manifest at backup time and
 * (at restore time, by a human reading the manifest) as a sanity check that
 * the restored database has the row counts it claims to.
 */
export function tableRowCounts(sqlite: Db['sqlite']): Record<string, number> {
  const tables = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[]
  const counts: Record<string, number> = {}
  for (const t of tables) {
    const row = sqlite.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }
    counts[t.name] = row.n
  }
  return counts
}
