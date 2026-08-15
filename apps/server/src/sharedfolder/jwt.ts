// Minimal HS256 JWT, implemented on node:crypto.
//
// Scope note: this exists ONLY to speak the dialect the OnlyOffice document
// server speaks (it signs and verifies compact JWS with HS256 and nothing
// else). It is not a general-purpose JWT library and should not grow into one
// — in particular it hard-refuses any `alg` other than HS256, which is the
// classic way these get broken (`alg: none`, or an RS256 token verified with
// the public key as an HMAC secret).

import crypto from 'node:crypto'

const HEADER = { alg: 'HS256', typ: 'JWT' } as const

function encodeSegment(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function hmac(signingInput: string, secret: string): Buffer {
  return crypto.createHmac('sha256', secret).update(signingInput).digest()
}

/** Signs `payload` as a compact HS256 JWT. */
export function signHs256(payload: Record<string, unknown>, secret: string): string {
  const signingInput = `${encodeSegment(HEADER)}.${encodeSegment(payload)}`
  return `${signingInput}.${hmac(signingInput, secret).toString('base64url')}`
}

export type VerifyResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string }

export interface VerifyOptions {
  /** Overridable for tests. Seconds-since-epoch comparisons use this. */
  now?: number
  /** Leeway for `exp` / `nbf`, in seconds. Absorbs clock skew between hosts. */
  clockToleranceSec?: number
}

/**
 * Verifies signature, algorithm and (when present) `exp`/`nbf`. Returns a
 * result object rather than throwing: every caller here has to answer the
 * document server with `{ error: 1 }` on failure, not blow up the request.
 */
export function verifyHs256(token: unknown, secret: string, opts: VerifyOptions = {}): VerifyResult {
  if (typeof token !== 'string' || token.length === 0) return { ok: false, error: 'missing token' }

  const parts = token.split('.')
  if (parts.length !== 3) return { ok: false, error: 'malformed token' }
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string]

  let header: unknown
  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, error: 'malformed header' }
  }
  if (
    typeof header !== 'object' ||
    header === null ||
    (header as { alg?: unknown }).alg !== 'HS256'
  ) {
    return { ok: false, error: 'unsupported alg (only HS256 is accepted)' }
  }

  const expected = hmac(`${encodedHeader}.${encodedPayload}`, secret)
  const actual = Buffer.from(encodedSignature, 'base64url')
  // Length check first: timingSafeEqual throws on a length mismatch, and a
  // wrong-length signature is already a definitive failure.
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return { ok: false, error: 'bad signature' }
  }

  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, error: 'malformed payload' }
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, error: 'payload is not an object' }
  }

  const claims = payload as Record<string, unknown>
  const now = opts.now ?? Math.floor(Date.now() / 1000)
  const tolerance = opts.clockToleranceSec ?? 60

  if (typeof claims.exp === 'number' && now > claims.exp + tolerance) {
    return { ok: false, error: 'token expired' }
  }
  if (typeof claims.nbf === 'number' && now + tolerance < claims.nbf) {
    return { ok: false, error: 'token not yet valid' }
  }

  return { ok: true, payload: claims }
}
