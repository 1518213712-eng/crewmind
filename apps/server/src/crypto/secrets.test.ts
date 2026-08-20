/*
 * Unit tests for crypto/secrets.ts and crypto/redact.ts.
 *
 * Run:  npx tsx apps/server/src/crypto/secrets.test.ts   (from the repo root)
 *
 * Never touches the real .env: every case sets CREWMIND_SECRET_KEY in
 * process.env and calls reloadMasterKey(), so ensureMasterKey() (the only thing
 * that writes a file) is never reached.
 */

import crypto from 'node:crypto'
import {
  decryptSecret,
  encryptSecret,
  encryptionAvailable,
  generateMasterKey,
  isEncrypted,
  parseMasterKey,
  reloadMasterKey,
  MASTER_KEY_ENV,
} from './secrets'
import { keyFingerprint, redact, redactError } from './redact'

let passed = 0
let failed = 0
function assert(cond: unknown, label: string) {
  if (cond) {
    passed++
    console.log(`  ok  ${label}`)
  } else {
    failed++
    console.error(`FAIL  ${label}`)
  }
}
function eq(actual: unknown, expected: unknown, label: string) {
  assert(actual === expected, `${label}${actual === expected ? '' : ` (got ${String(actual)})`}`)
}

function useKey(raw: string) {
  process.env[MASTER_KEY_ENV] = raw
  reloadMasterKey()
}

const KEY_A = generateMasterKey()
const KEY_B = generateMasterKey()

console.log('crypto/secrets — master key parsing')
{
  assert(parseMasterKey(KEY_A)?.length === 32, 'base64 32-byte key parses')
  assert(parseMasterKey(crypto.randomBytes(32).toString('hex'))?.length === 32, 'hex key parses')
  eq(parseMasterKey(undefined), null, 'undefined -> null')
  eq(parseMasterKey(''), null, 'empty -> null')
  eq(parseMasterKey('too-short'), null, 'garbage -> null')
  eq(parseMasterKey(crypto.randomBytes(16).toString('base64')), null, '16-byte key rejected')
  eq(parseMasterKey(crypto.randomBytes(48).toString('base64')), null, '48-byte key rejected')
  assert(parseMasterKey(`  ${KEY_A}  `)?.length === 32, 'surrounding whitespace tolerated')
}

console.log('crypto/secrets — round trip')
{
  useKey(KEY_A)
  assert(encryptionAvailable(), 'encryption reports available with a good key')

  const secret = 'sk-f0d7abcdefghijklmnopqrstuvwxyz012'
  const enc = encryptSecret(secret)
  assert(isEncrypted(enc), 'ciphertext carries the enc:v1: prefix')
  assert(!enc.includes(secret), 'ciphertext does not contain the plaintext')
  assert(enc.split(':').length === 5, 'format is enc:v1:<iv>:<tag>:<ct>')
  eq(decryptSecret(enc), secret, 'round trip returns the original')

  const unicode = '密钥-🔐-value'
  eq(decryptSecret(encryptSecret(unicode)), unicode, 'round trip survives utf-8')

  const long = 'x'.repeat(4096)
  eq(decryptSecret(encryptSecret(long)), long, 'round trip survives a 4KB value')
}

console.log('crypto/secrets — ciphertext is never repeated')
{
  useKey(KEY_A)
  const secret = 'sk-same-value-every-time-0123456789'
  const seen = new Set<string>()
  for (let i = 0; i < 20; i++) seen.add(encryptSecret(secret))
  eq(seen.size, 20, 'the same plaintext encrypts to 20 distinct ciphertexts (fresh IV each time)')
  for (const c of seen) eq(decryptSecret(c), secret, 'every one of them still decrypts')
}

console.log('crypto/secrets — wrong master key')
{
  useKey(KEY_A)
  const enc = encryptSecret('sk-secret-under-key-a-0123456789')
  useKey(KEY_B)
  eq(decryptSecret(enc), null, 'a different master key returns null, not a throw and not ciphertext')
  useKey(KEY_A)
  eq(decryptSecret(enc), 'sk-secret-under-key-a-0123456789', 'the right key still works afterwards')
}

console.log('crypto/secrets — tampering and corruption')
{
  useKey(KEY_A)
  const enc = encryptSecret('sk-tamper-me-0123456789')
  const parts = enc.split(':')

  // Flip one base64 char of the ciphertext body.
  const body = parts[4] ?? ''
  const flipped = (body.startsWith('A') ? 'B' : 'A') + body.slice(1)
  eq(decryptSecret([...parts.slice(0, 4), flipped].join(':')), null, 'flipped ciphertext -> null (GCM tag)')
  eq(decryptSecret(`${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}`), null, 'missing section -> null')
  eq(decryptSecret('enc:v1:not-base64'), null, 'malformed value -> null')
  eq(decryptSecret('enc:v1:::'), null, 'empty sections -> null')
  eq(decryptSecret(enc.replace('enc:v1:', 'enc:v9:')), enc.replace('enc:v1:', 'enc:v9:'), 'unknown prefix reads as plaintext')
}

console.log('crypto/secrets — legacy plaintext compatibility')
{
  useKey(KEY_A)
  eq(decryptSecret('sk-legacy-plaintext-key'), 'sk-legacy-plaintext-key', 'plaintext passes through unchanged')
  eq(decryptSecret(''), '', 'empty string passes through')
  eq(decryptSecret(null), null, 'null passes through')
  eq(decryptSecret(undefined), null, 'undefined -> null')
  const enc = encryptSecret('sk-abc-0123456789')
  eq(encryptSecret(enc), enc, 'encryptSecret is idempotent on an already-encrypted value')
  eq(encryptSecret(''), '', 'empty string is not encrypted')
}

console.log('crypto/secrets — no usable master key')
{
  delete process.env[MASTER_KEY_ENV]
  reloadMasterKey()
  assert(!encryptionAvailable(), 'encryption reports unavailable')
  eq(encryptSecret('sk-plain'), 'sk-plain', 'degrades to storing plaintext rather than throwing')
  eq(decryptSecret('sk-plain'), 'sk-plain', 'legacy plaintext still readable')
  useKey(KEY_A)
  const enc = encryptSecret('sk-needs-a-key-0123456789')
  delete process.env[MASTER_KEY_ENV]
  reloadMasterKey()
  eq(decryptSecret(enc), null, 'existing ciphertext reads as unreadable, never as ciphertext-as-key')
  useKey(KEY_A)
}

console.log('crypto/redact')
{
  const key = 'sk-f0d7cafe0123456789abcdefghijklmn'
  eq(
    redact(`Incorrect API key provided: ${key}. You can find your key at ...`, key),
    'Incorrect API key provided: sk-***. You can find your key at ...',
    'exact known key is blanked',
  )
  assert(!redact(`HTTP 401: {"message":"bad key ${key}"}`).includes(key), 'unknown key matched by pattern')
  assert(!redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456').includes('abcdefghij'), 'bearer token blanked')
  assert(!redact('{"api_key":"abcdef0123456789ghijk"}').includes('abcdef0123456789'), 'api_key json field blanked')
  assert(!redact('ghp_abcdefghijklmnopqrstuvwxyz0123').includes('abcdefghij'), 'github token blanked')
  eq(redact('connection refused (ECONNREFUSED)'), 'connection refused (ECONNREFUSED)', 'ordinary prose untouched')
  eq(redact(''), '', 'empty input is safe')
  eq(redactError(new Error(`timeout calling ${key}`), key), 'timeout calling sk-***', 'redactError unwraps and blanks')
  assert(!keyFingerprint(key).includes('cafe0123'), 'fingerprint shows only a short head')
  eq(keyFingerprint(null), '(none)', 'fingerprint of nothing')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
