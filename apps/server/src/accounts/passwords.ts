// Password hashing for Crewmind accounts.
//
// Uses node:crypto's scrypt — a memory-hard KDF — with a per-user random salt.
// No third-party dependency, and deliberately NOT a bare SHA-256: a plain hash
// of a human-chosen password falls to a GPU wordlist in seconds, while scrypt
// with these parameters costs ~16MB of memory per guess.

import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto'

/** scrypt cost parameters. N*r*128 bytes of memory per hash => 16 MiB here. */
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LENGTH = 64
const SALT_BYTES = 16

/**
 * Minimum password length. Short enough that a self-hosted team will actually
 * use it, long enough that the scrypt cost above makes offline cracking
 * expensive.
 */
export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 200

export interface PasswordHash {
  /** Hex-encoded scrypt output. */
  hash: string
  /** Hex-encoded random salt, unique per user. */
  salt: string
}

function derive(password: string, saltHex: string): Buffer {
  return scryptSync(password.normalize('NFKC'), Buffer.from(saltHex, 'hex'), KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    // scryptSync's default maxmem (32 MiB) is only just above what these
    // parameters need; state it explicitly so a future N bump fails loudly
    // here rather than intermittently at runtime.
    maxmem: 64 * 1024 * 1024,
  })
}

/** Hashes `password` under a freshly generated salt. */
export function hashPassword(password: string): PasswordHash {
  const salt = randomBytes(SALT_BYTES).toString('hex')
  return { hash: derive(password, salt).toString('hex'), salt }
}

/**
 * Constant-time verification. Returns false (rather than throwing) for any
 * malformed / missing stored credential, so a legacy passwordless row simply
 * never authenticates.
 */
export function verifyPassword(password: string, storedHash: string | null, storedSalt: string | null): boolean {
  if (!storedHash || !storedSalt) return false
  let expected: Buffer
  try {
    expected = Buffer.from(storedHash, 'hex')
  } catch {
    return false
  }
  if (expected.length !== KEY_LENGTH) return false
  let actual: Buffer
  try {
    actual = derive(password, storedSalt)
  } catch {
    return false
  }
  return timingSafeEqual(expected, actual)
}

/**
 * Burns roughly the same CPU as a real verification without revealing whether
 * an account exists. Called on the "no such user" branch of login so the
 * response time doesn't turn into a username oracle.
 */
export function dummyVerify(password: string): void {
  try {
    derive(password, randomBytes(SALT_BYTES).toString('hex'))
  } catch {
    // Nothing to do — this call exists purely for its timing.
  }
}

/** Returns an error message, or null when the password is acceptable. */
export function validatePassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) return '请输入密码'
  if (password.length < MIN_PASSWORD_LENGTH) return `密码至少需要 ${MIN_PASSWORD_LENGTH} 位`
  if (password.length > MAX_PASSWORD_LENGTH) return '密码过长'
  return null
}

// Same alphabet as accounts/codes.ts's invite codes: drops 0/O and 1/I/L,
// which are the pairs people misread when an admin reads a temporary
// password aloud or pastes it into a chat message.
const TEMP_PASSWORD_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const TEMP_PASSWORD_LENGTH = 12

/**
 * Generates a readable one-off password for an admin-initiated reset.
 *
 * 12 characters out of a 32-symbol alphabet is ~60 bits of entropy — far more
 * than the offline-cracking budget scrypt already provides, with room to
 * spare for the fact that an admin has to relay this to someone by hand.
 */
export function generateTemporaryPassword(): string {
  let out = ''
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) {
    // randomInt is CSPRNG-backed and rejection-samples, so no modulo bias.
    out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)]
  }
  return out
}
