// Shared shapes for the account system.
//
// `User` in the shared protocol is deliberately minimal ({ id, name }) because
// it is what every chat surface renders. `AuthUser` is the richer view the auth
// endpoints return; it is a structural superset, so anything that accepts a
// `User` accepts an `AuthUser` too.

import type { User } from '../../../../packages/shared/src/protocol'

export interface AuthUser extends User {
  /** The first account registered on a server is its administrator. */
  isAdmin: boolean
}

/** A user row including credential columns. Never leaves the server. */
export interface AccountRecord {
  id: string
  name: string
  passwordHash: string | null
  salt: string | null
  isAdmin: boolean
  /** `preset:<id>` or an uploaded-avatar server URL. Null = no avatar set. */
  avatar: string | null
  createdAt: number
  /**
   * A legacy row created by the old passwordless `POST /api/join`. It owns real
   * rooms and history, so it must stay claimable rather than be deleted.
   */
  claimable: boolean
}

export interface InviteCode {
  code: string
  createdBy: string
  createdAt: number
  usedBy: string | null
  usedAt: number | null
  expiresAt: number | null
}

export interface SessionRecord {
  token: string
  userId: string
  createdAt: number
  expiresAt: number
  lastSeenAt: number
}

/**
 * Login failures ALWAYS use this one message. Distinguishing "no such user"
 * from "wrong password" hands an attacker a free account-enumeration oracle,
 * which matters more than usual here: names are public in the member list.
 */
export const LOGIN_FAILED_MESSAGE = '用户名或密码错误'

/** Session lifetime. Long enough that a phone stays logged in between uses. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Invite codes expire on their own so a leaked one doesn't stay useful forever. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export const MAX_NAME_LENGTH = 40

/** Returns an error message, or null when the display name is acceptable. */
export function validateName(name: unknown): string | null {
  if (typeof name !== 'string') return '请输入昵称'
  const trimmed = name.trim()
  if (!trimmed) return '请输入昵称'
  if (trimmed.length > MAX_NAME_LENGTH) return `昵称最多 ${MAX_NAME_LENGTH} 个字符`
  return null
}
