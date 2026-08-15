// Short-lived, limited-use download tickets for the OnlyOffice document server.
//
// WHY THIS EXISTS: `document.url` in the editor config is fetched by the
// document server itself, not by the browser. It is a plain server-to-server
// GET with no Authorization header — our bearer tokens are simply not available
// on that request. So the URL has to carry its own credential, and that
// credential must be far weaker than a session token: scoped to exactly one
// (room, file), valid for minutes, and useless once the editor has loaded.
//
// USE COUNT: strictly single-use is the obvious design and it is wrong here.
// The document server retries a failed fetch, and with a one-shot ticket the
// retry is guaranteed to fail too — turning a transient blip into "the editor
// won't open" with no recovery except reopening the file. A small use budget
// keeps the ticket effectively one-time while leaving the retry path intact.
//
// Storage is in-process on purpose: a restarted server SHOULD invalidate
// outstanding tickets, and the editor mints a fresh one every time it opens.

import crypto from 'node:crypto'

/** How long a ticket stays usable. The document server fetches immediately. */
const TTL_MS = 5 * 60 * 1000

/** Fetch attempts one ticket allows. >1 solely to survive a retry; see above. */
const MAX_USES = 3

interface Ticket {
  roomId: string
  relPath: string
  expiresAt: number
  usesLeft: number
}

const tickets = new Map<string, Ticket>()

function sweep(now: number) {
  for (const [token, ticket] of tickets) {
    if (ticket.expiresAt <= now || ticket.usesLeft <= 0) tickets.delete(token)
  }
}

/** Mints a ticket that authorizes downloading exactly `relPath` from `roomId`. */
export function issueDownloadToken(roomId: string, relPath: string, now = Date.now()): string {
  sweep(now)
  const token = crypto.randomBytes(32).toString('base64url')
  tickets.set(token, { roomId, relPath, expiresAt: now + TTL_MS, usesLeft: MAX_USES })
  return token
}

export type RedeemResult =
  | { ok: true; roomId: string; relPath: string }
  | { ok: false; error: string }

/**
 * Spends one use of `token`. The caller must still resolve `relPath` through
 * the workspace path guard — a ticket says "this file was authorized", not
 * "this path is safe", and the two checks are deliberately independent.
 */
export function redeemDownloadToken(token: unknown, now = Date.now()): RedeemResult {
  if (typeof token !== 'string' || token.length === 0) return { ok: false, error: 'missing token' }
  const ticket = tickets.get(token)
  if (!ticket) return { ok: false, error: 'unknown or already-spent token' }
  if (ticket.expiresAt <= now) {
    tickets.delete(token)
    return { ok: false, error: 'token expired' }
  }
  ticket.usesLeft -= 1
  if (ticket.usesLeft <= 0) tickets.delete(token)
  return { ok: true, roomId: ticket.roomId, relPath: ticket.relPath }
}

/** Test helper. Never called by request handlers. */
export function clearDownloadTokens(): void {
  tickets.clear()
}
