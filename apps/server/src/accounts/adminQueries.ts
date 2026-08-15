// Extra SQL for account/password management that isn't part of db.ts's
// surface.
//
// db.ts is owned by a parallel workstream while this file is being written,
// so rather than adding methods there, these prepare statements directly
// against `db.sqlite` (which db.ts already exposes for exactly this kind of
// situation). Nothing here changes schema — both queries read/write columns
// db.ts already created (`users`, `sessions`).

import type { Db } from '../db'

/**
 * Revokes every session for `userId` except `keepToken`.
 *
 * Used after a self-service password change: the change itself is proof the
 * caller controls THIS device, so it stays signed in while every other
 * device is forced to re-authenticate with the new password. This is the
 * "someone else might have my old password" response — see
 * accounts/service.ts's changePassword.
 */
export function revokeOtherSessions(db: Db, userId: string, keepToken: string): number {
  const info = db.sqlite.prepare(`DELETE FROM sessions WHERE user_id = ? AND token != ?`).run(userId, keepToken)
  return info.changes
}

export interface AdminUserRow {
  id: string
  name: string
  isAdmin: boolean
  /** False for a legacy passwordless row that has never been claimed. */
  hasPassword: boolean
  /** Most recent activity across this user's still-live sessions. Omitted when they have none. */
  lastSeenAt?: number
}

type RawAdminUserRow = {
  id: string
  name: string
  is_admin: number
  has_password: number
  last_seen_at: number | null
}

/**
 * Every account, in the shape the admin user-management UI is allowed to see.
 *
 * Deliberately selects only id/name/is_admin plus two derived booleans/
 * numbers — password_hash, salt and session tokens never leave the database
 * through this query, so there is no accidental-leak surface to review here.
 */
export function listAccountsForAdmin(db: Db): AdminUserRow[] {
  const rows = db.sqlite
    .prepare(
      `SELECT
         u.id AS id,
         u.name AS name,
         u.is_admin AS is_admin,
         (u.password_hash IS NOT NULL AND u.password_hash != '') AS has_password,
         (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > @now) AS last_seen_at
       FROM users u
       ORDER BY u.created_at ASC`,
    )
    .all({ now: Date.now() }) as RawAdminUserRow[]

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isAdmin: row.is_admin === 1,
    hasPassword: row.has_password === 1,
    ...(row.last_seen_at ? { lastSeenAt: row.last_seen_at } : {}),
  }))
}
