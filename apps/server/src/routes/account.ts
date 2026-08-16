// Self-service password change + admin password recovery for locked-out
// teammates.
//
// GET  /api/admin/users                            -> { users }
// POST /api/auth/password       { currentPassword, newPassword }      -> { ok: true }
// POST /api/auth/verify-password { password }                        -> { ok: true }
// POST /api/admin/users/:userId/reset-password { newPassword? }       -> { ok: true, temporaryPassword? }
//
// Crewmind is self-hosted with no outbound mail, so there is no "forgot
// password, click this link" flow — this module is the entire recovery
// story: a user who still has a session can change their own password, and
// an admin can reset anyone else's when they don't. The heavy lifting (what
// makes a password change valid, which sessions get revoked) lives in
// accounts/service.ts; this file is only the HTTP shell, mirroring
// routes/agents.ts.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { listAccountsForAdmin } from '../accounts/adminQueries'
import { createRateLimiter } from '../accounts/rateLimit'
import { changePassword, deleteAccount, resetPassword, verifyOwnPassword } from '../accounts/service'
import type { AuthUser } from '../accounts/types'
import { authUserFromAuthHeader, tokenFromAuthHeader } from '../auth'
import type { Db } from '../db'

export interface AccountRoutesDeps {
  db: Db
  /**
   * Closes the removed user's live websocket connections. Optional (and a
   * no-op if omitted) purely so tests that only care about the HTTP/DB
   * behavior of member removal don't need a real WsHub — production wiring
   * in index.ts always supplies it.
   */
  closeUserSockets?: (userId: string) => void
}

/**
 * Failed password-change attempts, keyed by user id (not IP): the caller is
 * already authenticated by the time this runs, so the thing worth throttling
 * is "someone with a stolen session hammering guesses at the CURRENT
 * password", which is a per-account risk regardless of source address.
 */
const CHANGE_PASSWORD_RATE_LIMIT = { limit: 5, windowMs: 5 * 60_000 }

/**
 * Same reasoning as {@link CHANGE_PASSWORD_RATE_LIMIT}, keyed by user id
 * rather than IP: the caller already holds a valid session by the time this
 * route runs, so what's worth throttling is guesses against THIS account's
 * current password, regardless of source address. `/api/auth/login`'s
 * limiter (routes.ts's `authLimiter`) is IP-keyed and built for the
 * unauthenticated case (register/login), which doesn't fit here — this
 * reuses the same `createRateLimiter` mechanism with its own instance,
 * mirroring the sibling `/api/auth/password` endpoint right above it.
 */
const VERIFY_PASSWORD_RATE_LIMIT = { limit: 5, windowMs: 60_000 }

export function registerAccountRoutes(app: FastifyInstance, deps: AccountRoutesDeps): void {
  const { db } = deps
  const changePasswordLimiter = createRateLimiter(CHANGE_PASSWORD_RATE_LIMIT)
  const verifyPasswordLimiter = createRateLimiter(VERIFY_PASSWORD_RATE_LIMIT)

  /** Auth only. Returns both the account and the session token making this request. */
  function requireUser(request: FastifyRequest, reply: FastifyReply): { user: AuthUser; token: string } | null {
    const token = tokenFromAuthHeader(request.headers.authorization)
    const user = token ? authUserFromAuthHeader(db, request.headers.authorization) : null
    if (!token || !user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    return { user, token }
  }

  /** Same 403-not-404 convention as routes.ts's requireAdmin: the endpoint's existence isn't a secret. */
  function requireAdmin(request: FastifyRequest, reply: FastifyReply): AuthUser | null {
    const user = authUserFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    if (!user.isAdmin) {
      reply.code(403)
      reply.send({ error: '需要管理员权限' })
      return null
    }
    return user
  }

  // --- POST /api/auth/password ---------------------------------------------
  app.post('/api/auth/password', async (request, reply) => {
    const ctx = requireUser(request, reply)
    if (!ctx) return
    const { user, token } = ctx

    const limitKey = user.id
    const limit = changePasswordLimiter.check(limitKey)
    if (!limit.allowed) {
      reply.code(429)
      reply.header('Retry-After', String(limit.retryAfterSec))
      return { error: `操作过于频繁，请 ${limit.retryAfterSec} 秒后再试` }
    }

    const body = (request.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown }
    const result = changePassword(db, user.id, token, {
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    })
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    // A completed change proves the caller really knew the old password;
    // clear their budget so a few earlier typos don't linger as a throttle.
    changePasswordLimiter.reset(limitKey)
    return { ok: true }
  })

  // --- POST /api/auth/verify-password ---------------------------------------
  // See protocol.ts, "admin sudo gate", for the full contract: re-checks the
  // caller's own password, issues no session, mutates nothing. The client
  // uses a pass here to gate the switch into admin mode; `isAdmin` on every
  // real admin endpoint remains the actual security boundary.
  app.post('/api/auth/verify-password', async (request, reply) => {
    const ctx = requireUser(request, reply)
    if (!ctx) return
    const { user } = ctx

    const limitKey = user.id
    const limit = verifyPasswordLimiter.check(limitKey)
    if (!limit.allowed) {
      reply.code(429)
      reply.header('Retry-After', String(limit.retryAfterSec))
      return { error: `操作过于频繁，请 ${limit.retryAfterSec} 秒后再试` }
    }

    const body = (request.body ?? {}) as { password?: unknown }
    const result = verifyOwnPassword(db, user.id, { password: body.password })
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    // A correct password proves the caller isn't the one being throttled;
    // clear their budget so a couple of earlier typos don't linger.
    verifyPasswordLimiter.reset(limitKey)
    return { ok: true }
  })

  // --- GET /api/admin/users -------------------------------------------------
  app.get('/api/admin/users', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    return { users: listAccountsForAdmin(db) }
  })

  // --- POST /api/admin/users/:userId/reset-password -------------------------
  app.post('/api/admin/users/:userId/reset-password', async (request, reply) => {
    const admin = requireAdmin(request, reply)
    if (!admin) return

    const { userId } = request.params as { userId: string }
    const body = (request.body ?? {}) as { newPassword?: unknown }
    const result = resetPassword(db, admin.id, userId, { newPassword: body.newPassword })
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return {
      ok: true,
      ...(result.value.temporaryPassword ? { temporaryPassword: result.value.temporaryPassword } : {}),
    }
  })

  // --- DELETE /api/admin/users/:userId ---------------------------------------
  // See protocol.ts, "admin: member removal", for the full contract.
  app.delete('/api/admin/users/:userId', async (request, reply) => {
    const admin = requireAdmin(request, reply)
    if (!admin) return

    const { userId } = request.params as { userId: string }
    const result = deleteAccount(db, admin.id, userId)
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    // Best-effort: an online member whose socket doesn't close right away just
    // finds out on their next frame/reconnect, which is a cosmetic delay, not
    // a reason to fail a removal that has already committed to the db.
    try {
      deps.closeUserSockets?.(userId)
    } catch (err) {
      console.error(`[account] failed to close sockets for removed user ${userId}:`, err)
    }
    return { ok: true }
  })
}
