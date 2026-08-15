import type { User } from '../../../packages/shared/src/protocol'
import type { AuthUser } from './accounts/types'
import type { Db } from './db'

/** Extracts the bearer token from an Authorization header, if present. */
export function tokenFromAuthHeader(authHeader: string | undefined): string | null {
  if (!authHeader) return null
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
  if (!match) return null
  return match[1] || null
}

/**
 * Resolves a request's bearer token to its user.
 *
 * Signature is unchanged from the pre-accounts version because every route
 * module in the server calls it; only what backs it changed. The token is now
 * a row in `sessions` — it expires, it refreshes `last_seen_at` on use, and
 * logout can revoke it — instead of the permanent `users.token` value that
 * could never be withdrawn once handed out.
 */
export function userFromAuthHeader(db: Db, authHeader: string | undefined): User | null {
  const token = tokenFromAuthHeader(authHeader)
  if (!token) return null
  return db.getUserByToken(token)
}

/**
 * Same lookup, but carrying `isAdmin`. Used by the endpoints that gate on
 * administrator rights; the plain `User` view above stays minimal because
 * that is what the chat surfaces render.
 */
export function authUserFromAuthHeader(db: Db, authHeader: string | undefined): AuthUser | null {
  const token = tokenFromAuthHeader(authHeader)
  if (!token) return null
  const account = db.getAccountByToken(token)
  if (!account) return null
  return {
    id: account.id,
    name: account.name,
    isAdmin: account.isAdmin,
    ...(account.avatar ? { avatar: account.avatar } : {}),
  }
}
