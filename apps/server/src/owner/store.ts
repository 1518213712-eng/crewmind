// Self-contained storage for the owner API's own tables: site-wide
// announcements and the client version policy. Tables are created lazily
// here, mirroring ../schedules/store.ts and ../usage/store.ts, so this
// feature ships without touching db.ts's shared schema block.
//
// Both tables are written ONLY through routes/owner.ts (gated by the 总控
// machine credential, see owner/auth.ts) — see protocol.ts "Announcements &
// client version policy" for why this is deliberately NOT reachable from the
// product's own admin surface.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { Announcement, ClientPlatform, ClientVersionPolicy } from '../../../../packages/shared/src/protocol'

type SqliteDb = Database.Database

export const CLIENT_PLATFORMS: ClientPlatform[] = ['web', 'ios', 'macos']

interface AnnouncementRow {
  id: string
  text: string
  level: string
  created_at: number
  expires_at: number | null
}

interface VersionPolicyRow {
  id: number
  min_versions: string
  latest_versions: string
  notes: string | null
  updated_at: number
}

const schemaInitialized = new WeakSet<SqliteDb>()

function ensureSchema(sqlite: SqliteDb) {
  if (schemaInitialized.has(sqlite)) return
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements (created_at);

    -- Single row (id fixed at 1) holding the whole policy, so a GET is one
    -- indexed lookup and a PUT is one upsert. See protocol.ts ClientVersionPolicy.
    CREATE TABLE IF NOT EXISTS version_policy (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      min_versions TEXT NOT NULL,
      latest_versions TEXT NOT NULL,
      notes TEXT,
      updated_at INTEGER NOT NULL
    );
  `)
  schemaInitialized.add(sqlite)
}

function rowToAnnouncement(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    text: row.text,
    level: row.level === 'warning' ? 'warning' : 'info',
    createdAt: row.created_at,
    ...(row.expires_at != null ? { expiresAt: row.expires_at } : {}),
  }
}

export interface NewAnnouncementInput {
  text: string
  level?: 'info' | 'warning'
  /** Epoch ms; null/undefined = until deleted. */
  expiresAt?: number | null
}

export function createAnnouncement(sqlite: SqliteDb, input: NewAnnouncementInput): Announcement {
  ensureSchema(sqlite)
  const id = nanoid()
  const created_at = Date.now()
  const level = input.level === 'warning' ? 'warning' : 'info'
  const expires_at = input.expiresAt ?? null
  sqlite
    .prepare(`INSERT INTO announcements (id, text, level, created_at, expires_at) VALUES (@id, @text, @level, @created_at, @expires_at)`)
    .run({ id, text: input.text, level, created_at, expires_at })
  return rowToAnnouncement({ id, text: input.text, level, created_at, expires_at })
}

/** Active only: not expired. What GET /api/announcements (any authed user) returns. */
export function listActiveAnnouncements(sqlite: SqliteDb): Announcement[] {
  ensureSchema(sqlite)
  const rows = sqlite
    .prepare(
      `SELECT id, text, level, created_at, expires_at FROM announcements
       WHERE expires_at IS NULL OR expires_at > @now
       ORDER BY created_at DESC`,
    )
    .all({ now: Date.now() }) as AnnouncementRow[]
  return rows.map(rowToAnnouncement)
}

/** Everything, including expired (nothing is ever soft-deleted — DELETE hard-removes the row). Owner console only. */
export function listAllAnnouncements(sqlite: SqliteDb): Announcement[] {
  ensureSchema(sqlite)
  const rows = sqlite
    .prepare(`SELECT id, text, level, created_at, expires_at FROM announcements ORDER BY created_at DESC`)
    .all() as AnnouncementRow[]
  return rows.map(rowToAnnouncement)
}

export function deleteAnnouncement(sqlite: SqliteDb, id: string): boolean {
  ensureSchema(sqlite)
  return sqlite.prepare(`DELETE FROM announcements WHERE id = ?`).run(id).changes > 0
}

function defaultPolicy(defaultVersion: string): ClientVersionPolicy {
  const zero = {} as Record<ClientPlatform, string>
  const latest = {} as Record<ClientPlatform, string>
  for (const platform of CLIENT_PLATFORMS) {
    zero[platform] = '0.0.0'
    latest[platform] = defaultVersion
  }
  return { minVersions: zero, latestVersions: latest, updatedAt: 0 }
}

function rowToPolicy(row: VersionPolicyRow): ClientVersionPolicy {
  return {
    minVersions: JSON.parse(row.min_versions),
    latestVersions: JSON.parse(row.latest_versions),
    ...(row.notes ? { notes: row.notes } : {}),
    updatedAt: row.updated_at,
  }
}

/**
 * Reads the single policy row. Nothing is written on a plain read — the
 * default (min "0.0.0" everywhere, latest = the running server's own package
 * version everywhere) is synthesized in memory until the first PUT actually
 * persists a row, so an untouched server never pays a write for a GET.
 */
export function getVersionPolicy(sqlite: SqliteDb, defaultVersion: string): ClientVersionPolicy {
  ensureSchema(sqlite)
  const row = sqlite.prepare(`SELECT * FROM version_policy WHERE id = 1`).get() as VersionPolicyRow | undefined
  if (row) return rowToPolicy(row)
  return defaultPolicy(defaultVersion)
}

export interface VersionPolicyPatch {
  minVersions?: Partial<Record<ClientPlatform, string>>
  latestVersions?: Partial<Record<ClientPlatform, string>>
  notes?: string
}

/** Merges `patch` onto the current (or default) policy and persists the result. */
export function putVersionPolicy(sqlite: SqliteDb, patch: VersionPolicyPatch, defaultVersion: string): ClientVersionPolicy {
  ensureSchema(sqlite)
  const current = getVersionPolicy(sqlite, defaultVersion)
  const minVersions = { ...current.minVersions, ...patch.minVersions }
  const latestVersions = { ...current.latestVersions, ...patch.latestVersions }
  const notes = patch.notes !== undefined ? patch.notes : current.notes
  const updated_at = Date.now()
  sqlite
    .prepare(
      `INSERT INTO version_policy (id, min_versions, latest_versions, notes, updated_at)
       VALUES (1, @minVersions, @latestVersions, @notes, @updated_at)
       ON CONFLICT (id) DO UPDATE SET
         min_versions = excluded.min_versions,
         latest_versions = excluded.latest_versions,
         notes = excluded.notes,
         updated_at = excluded.updated_at`,
    )
    .run({
      minVersions: JSON.stringify(minVersions),
      latestVersions: JSON.stringify(latestVersions),
      notes: notes ?? null,
      updated_at,
    })
  return { minVersions, latestVersions, ...(notes ? { notes } : {}), updatedAt: updated_at }
}
