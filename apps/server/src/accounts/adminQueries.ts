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

/**
 * Live (unarchived) personal-workspace room ids `userId` belongs to.
 *
 * Almost always zero or one — {@link ensurePersonalRoom} in accounts/service.ts
 * only ever creates a second one if the first was archived first — but this
 * returns every match rather than assuming, so member removal below archives
 * all of them instead of silently leaving a stray one live.
 */
export function personalRoomIdsForUser(db: Db, userId: string): string[] {
  const rows = db.sqlite
    .prepare(
      `SELECT r.id AS id FROM rooms r
       JOIN room_members m ON m.room_id = r.id
       WHERE m.user_id = ? AND r.is_personal = 1 AND r.archived_at IS NULL`,
    )
    .all(userId) as { id: string }[]
  return rows.map((row) => row.id)
}

/** Drops every room membership `userId` holds, live or archived. Used by admin member removal. */
export function removeAllRoomMemberships(db: Db, userId: string): number {
  return db.sqlite.prepare(`DELETE FROM room_members WHERE user_id = ?`).run(userId).changes
}

/**
 * Physically removes the account row.
 *
 * Nothing else in the schema holds a foreign key to `users.id` — messages and
 * agent_events snapshot the sender's name/id at write time (see ChatMessage),
 * which is what lets them outlive the row on purpose (IM semantics: history
 * belongs to the room, not the person). So this is safe to do outright rather
 * than soft-deleting: the whole point of admin member removal is that the
 * name becomes registrable again as a brand-new account the moment this
 * commits, not merely "claimable" the way a legacy passwordless row is.
 */
export function deleteAccountRow(db: Db, userId: string): boolean {
  return db.sqlite.prepare(`DELETE FROM users WHERE id = ?`).run(userId).changes > 0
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
