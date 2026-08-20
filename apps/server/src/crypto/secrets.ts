/*
 * Encryption at rest for the credentials this server has to keep: provider API
 * keys and MCP server env values.
 *
 * THREAT MODEL (the short version; docs/SECURITY.md has the long one):
 *   Protects against — someone getting a copy of `crewmind.db`, a backup
 *   archive, or a migration bundle. Those carry ciphertext only; the master key
 *   lives in `.env`, which is never packed into either.
 *   Does NOT protect against — someone who already has the master key, root on
 *   this box, or the ability to read this process's memory. Nothing a
 *   self-hosted server can do about that: the agent must be able to present a
 *   usable key to the vendor, so a usable key necessarily exists at runtime.
 *
 * FORMAT — `enc:v1:<iv_b64>:<tag_b64>:<ct_b64>`
 *   AES-256-GCM, a fresh random 12-byte IV per value (so two providers sharing
 *   the same key produce different ciphertext, and re-saving the same key never
 *   repeats an IV), 16-byte auth tag, base64 for every part. The `enc:v1:`
 *   prefix is the version marker AND the "is this already encrypted?" test —
 *   anything without it is a legacy plaintext value, which every read path
 *   still accepts so an upgrade never loses a credential.
 *
 * MASTER KEY — `CREWMIND_SECRET_KEY`, 32 bytes as base64 or hex.
 *   Generated and appended to the repo-root `.env` on first boot if absent
 *   (see ensureMasterKey), because a self-hosted team box has nowhere better to
 *   put it and a server that refuses to start until a human runs `openssl rand`
 *   just gets its encryption turned off.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../config'

const PREFIX = 'enc:v1:'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
/** Domain separation: a ciphertext from this app won't verify anywhere else. */
const AAD = Buffer.from('crewmind-secret-v1')

export const MASTER_KEY_ENV = 'CREWMIND_SECRET_KEY'

/** Cached parse of the env var. `null` = not resolved yet this process. */
let cachedKey: Buffer | null = null
/** Set once we know the env var is absent/broken, so we warn only once. */
let warnedMissing = false

/**
 * Accepts base64 (with or without padding) or hex, and insists on exactly 32
 * bytes. Anything else returns null rather than silently deriving a key from
 * garbage — a truncated paste must fail loudly, not encrypt with 9 bytes.
 */
export function parseMasterKey(raw: string | undefined): Buffer | null {
  const value = (raw ?? '').trim()
  if (!value) return null
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex')
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    // base64 and base64url both round-trip through Node's 'base64' decoder.
    const buf = Buffer.from(value, 'base64')
    if (buf.length === KEY_BYTES) return buf
  }
  return null
}

/** A fresh 32-byte key, base64-encoded — the exact form written to `.env`. */
export function generateMasterKey(): string {
  return crypto.randomBytes(KEY_BYTES).toString('base64')
}

/**
 * Re-reads `process.env[CREWMIND_SECRET_KEY]`, discarding the cache. Exported
 * for tests, which swap keys to prove that the wrong key cannot decrypt.
 */
export function reloadMasterKey(): Buffer | null {
  cachedKey = parseMasterKey(process.env[MASTER_KEY_ENV])
  return cachedKey
}

function masterKey(): Buffer | null {
  if (cachedKey) return cachedKey
  const parsed = reloadMasterKey()
  if (!parsed && !warnedMissing) {
    warnedMissing = true
    console.warn(
      `[secrets] ${MASTER_KEY_ENV} is missing or not a valid 32-byte base64/hex key — ` +
        'stored credentials cannot be encrypted or decrypted.',
    )
  }
  return parsed
}

/** True for a value already in `enc:v1:` form (i.e. do not encrypt it again). */
export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

/**
 * Encrypts one secret. Returns `enc:v1:…`.
 *
 * Idempotent on an already-encrypted value (returned untouched), so a caller
 * that re-saves a row it just read cannot double-wrap it.
 *
 * DEGRADATION: with no usable master key this returns the plaintext unchanged
 * rather than throwing. Refusing to store the key would break the product for
 * anyone whose `.env` is read-only, and a legible plaintext value is exactly
 * the state every pre-encryption deployment is already in — no worse, and
 * fixed automatically the next boot that can write a key.
 */
export function encryptSecret(plain: string): string {
  if (!plain) return plain
  if (isEncrypted(plain)) return plain
  const key = masterKey()
  if (!key) return plain

  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv)
  cipher.setAAD(AAD)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

/**
 * Decrypts a stored value.
 *
 *   - no `enc:v1:` prefix -> a legacy plaintext value; returned as-is.
 *   - decryptable         -> the plaintext.
 *   - anything else       -> null (wrong master key, truncated column,
 *                            tampered ciphertext).
 *
 * NEVER throws, and never returns the ciphertext: a null tells the caller "this
 * credential is unreadable", and every caller must degrade to a clear error
 * instead of handing the raw column value to a vendor as if it were a key.
 */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined || stored === '') return stored ?? null
  if (!isEncrypted(stored)) return stored

  const parts = stored.slice(PREFIX.length).split(':')
  if (parts.length !== 3) return null
  const ivB64 = parts[0] ?? ''
  const tagB64 = parts[1] ?? ''
  const ctB64 = parts[2] ?? ''
  try {
    const iv = Buffer.from(ivB64, 'base64')
    const tag = Buffer.from(tagB64, 'base64')
    const ct = Buffer.from(ctB64, 'base64')
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null
    const key = masterKey()
    if (!key) return null
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
    decipher.setAAD(AAD)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    // Wrong key, wrong AAD, corrupt base64, failed tag check — all the same
    // answer to the caller.
    return null
  }
}

// ===========================================================================
// Master key bootstrap
// ===========================================================================

/**
 * Tightens a file to owner-only (0600) when it is currently wider.
 *
 * Best-effort by design: a bind-mounted volume, a FAT filesystem or a
 * non-owning uid all make chmod fail, and none of those are worth refusing to
 * boot over. Returns true only when it actually changed something.
 */
export function tightenFilePermissions(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath)
    const mode = stat.mode & 0o777
    if ((mode & 0o077) === 0) return false
    fs.chmodSync(filePath, 0o600)
    console.warn(
      `[secrets] ${filePath} was mode ${mode.toString(8)} (readable by other users); tightened to 600.`,
    )
    return true
  } catch (err) {
    console.warn(
      `[secrets] could not tighten permissions on ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    )
    return false
  }
}

const KEY_LINE_RE = new RegExp(`^\\s*(export\\s+)?${MASTER_KEY_ENV}\\s*=`, 'm')

function keyBlock(key: string): string {
  return [
    '',
    '# --- 凭据加密主密钥（首次启动自动生成，请务必备份）---',
    '# 服务器用它 AES-256-GCM 加密数据库里存的供应商 API key 与 MCP 凭据。',
    '# 丢了这一行：数据库和备份都还在，但里面的密钥再也解不开，只能一个个重填。',
    '# 不要提交到 git，不要放进聊天记录；迁移包与备份都已刻意排除本文件。',
    `${MASTER_KEY_ENV}=${key}`,
    '',
  ].join('\n')
}

/**
 * Appends a freshly generated master key to the repo-root `.env`, atomically.
 *
 * "Atomically" matters because `.env` also holds the owner key, the tunnel
 * hostnames and the OnlyOffice secret: a truncated write here would take the
 * deployment down. So: read, append, write a sibling temp file at 0600, rename
 * over the original. Every pre-existing byte is preserved verbatim — this only
 * ever adds lines at the end.
 */
function appendMasterKeyToEnvFile(envPath: string, key: string): boolean {
  try {
    let existing = ''
    if (fs.existsSync(envPath)) existing = fs.readFileSync(envPath, 'utf8')
    if (KEY_LINE_RE.test(existing)) return false // already there; caller re-reads
    const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    const next = existing + separator + keyBlock(key)

    const tmp = path.join(path.dirname(envPath), `.env.${process.pid}.${Date.now()}.tmp`)
    fs.writeFileSync(tmp, next, { mode: 0o600 })
    fs.renameSync(tmp, envPath)
    return true
  } catch (err) {
    console.error(
      `[secrets] failed to write ${MASTER_KEY_ENV} to ${envPath}: ` +
        `${err instanceof Error ? err.message : String(err)}`,
    )
    return false
  }
}

/** Reads CREWMIND_SECRET_KEY back out of an .env file, if present. */
function readKeyFromEnvFile(envPath: string): string | undefined {
  try {
    const text = fs.readFileSync(envPath, 'utf8')
    const match = text.match(new RegExp(`^\\s*(?:export\\s+)?${MASTER_KEY_ENV}\\s*=\\s*(.*)$`, 'm'))
    const raw = match?.[1]
    if (raw === undefined) return undefined
    return raw.trim().replace(/^["']|["']$/g, '')
  } catch {
    return undefined
  }
}

let bootstrapped = false

/**
 * Idempotent boot step: make sure a master key exists, is loaded into
 * process.env, and that `.env` is not world-readable.
 *
 * Called from openDb() so it runs before anything can read or write a stored
 * credential — including in one-off scripts and tests that open a database
 * directly.
 */
export function ensureMasterKey(): void {
  if (bootstrapped) return
  bootstrapped = true

  const envPath = path.join(config.repoRoot, '.env')

  // Already configured (env var, or a .env line dotenv picked up) — nothing to
  // generate; just make sure the file isn't readable by every local account.
  if (parseMasterKey(process.env[MASTER_KEY_ENV])) {
    if (fs.existsSync(envPath)) tightenFilePermissions(envPath)
    reloadMasterKey()
    return
  }

  // dotenv only loads the repo-root .env; a key written by a previous boot of a
  // differently-rooted process would still be sitting in the file.
  const fromFile = readKeyFromEnvFile(envPath)
  if (fromFile && parseMasterKey(fromFile)) {
    process.env[MASTER_KEY_ENV] = fromFile
    tightenFilePermissions(envPath)
    reloadMasterKey()
    return
  }

  const key = generateMasterKey()
  const written = appendMasterKeyToEnvFile(envPath, key)
  if (written) {
    process.env[MASTER_KEY_ENV] = key
    tightenFilePermissions(envPath)
    reloadMasterKey()
    console.warn(
      [
        '',
        '  ╔══════════════════════════════════════════════════════════════════╗',
        '  ║  已生成凭据加密主密钥 CREWMIND_SECRET_KEY，并写入 .env            ║',
        '  ╚══════════════════════════════════════════════════════════════════╝',
        `  文件：${envPath}`,
        '  作用：数据库里存的供应商 API key / MCP 凭据都用它加密，备份和迁移包',
        '        里只有密文。',
        '  请立刻把这一行单独备份到密码管理器等安全的地方。',
        '  丢失后果：所有已保存的供应商密钥都无法解密，需要在「模型供给」里逐个',
        '            重新填写（其他数据不受影响）。',
        '',
      ].join('\n'),
    )
    return
  }

  // Could not persist it. Encrypting with a key that dies with this process
  // would make every stored credential unreadable on the next boot, which is
  // strictly worse than the plaintext status quo — so stay unencrypted and say
  // so loudly.
  console.error(
    `[secrets] could not create ${MASTER_KEY_ENV} in ${envPath}. Stored credentials will remain ` +
      'in PLAIN TEXT until this file is writable, or until you set the variable yourself ' +
      '(e.g. `openssl rand -base64 32`).',
  )
}

/** True when encryption is actually operative (a usable master key is loaded). */
export function encryptionAvailable(): boolean {
  return masterKey() !== null
}
