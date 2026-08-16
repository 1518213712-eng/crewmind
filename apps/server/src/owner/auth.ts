// Owner API authentication — the deploy console's machine credential, NOT a
// user account. See protocol.ts "Owner API" for the contract this guards.
//
// Two independent checks, both mandatory:
//   1. `X-Owner-Key` header equals process.env.CREWMIND_OWNER_KEY.
//   2. The request physically arrives from loopback (request.ip).
// Missing/wrong key -> 401. Right key from a non-loopback address -> 403.
//
// An EMPTY/unset CREWMIND_OWNER_KEY disables the entire owner surface: every
// request answers 404, as if the routes did not exist. That is the correct
// default for a server nobody has opted into console management for (see
// .env.example), and it means a probe can't even learn "the feature exists
// but I have the wrong key" when the operator never configured it.

import type { FastifyReply, FastifyRequest } from 'fastify'

// Covers IPv4 loopback (127.0.0.0/8), IPv6 loopback, and the IPv4-mapped IPv6
// form Node reports on dual-stack sockets (::ffff:127.0.0.1).
const LOOPBACK_RE = /^(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/

export function isLoopbackAddress(ip: string | undefined | null): boolean {
  if (!ip) return false
  return LOOPBACK_RE.test(ip.trim())
}

function ownerKeyHeader(request: FastifyRequest): string | undefined {
  const raw = request.headers['x-owner-key']
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw[0]
  return undefined
}

/**
 * Gates an owner-API route. Returns true when the request may proceed. On
 * failure it sets the reply status/body itself (same convention as
 * routes.ts's requireAdmin) and returns false — callers just `if (!requireOwner(...)) return`.
 */
export function requireOwner(request: FastifyRequest, reply: FastifyReply): boolean {
  const expected = process.env.CREWMIND_OWNER_KEY?.trim()
  if (!expected) {
    reply.code(404)
    reply.send({ error: 'Not found' })
    return false
  }

  const provided = ownerKeyHeader(request)
  if (!provided || provided !== expected) {
    reply.code(401)
    reply.send({ error: 'Unauthorized' })
    return false
  }

  if (!isLoopbackAddress(request.ip)) {
    reply.code(403)
    reply.send({ error: '总控面板仅限本机访问' })
    return false
  }

  return true
}
