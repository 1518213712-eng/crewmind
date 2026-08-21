/**
 * Reads the DeepSeek API key out of the Crewmind SQLite DB at runtime.
 *
 * The key is NEVER written to disk, logged, or returned in any capture file —
 * it lives only in this process's memory and in the outbound Authorization
 * header. Decryption mirrors apps/server/src/crypto/secrets.ts (AES-256-GCM,
 * `enc:v1:<iv_b64>:<tag_b64>:<ct_b64>`, AAD "crewmind-secret-v1").
 *
 * Read-only: opens the DB readonly, never touches .env except to read it.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const CREWMIND = path.join(os.homedir(), 'dev', 'Crewmind')
const AAD = Buffer.from('crewmind-secret-v1')

function masterKey() {
  const text = fs.readFileSync(path.join(CREWMIND, '.env'), 'utf8')
  const m = text.match(/^\s*(?:export\s+)?CREWMIND_SECRET_KEY\s*=\s*(.*)$/m)
  if (!m) return null
  const raw = m[1].trim().replace(/^["']|["']$/g, '')
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex')
  const buf = Buffer.from(raw, 'base64')
  return buf.length === 32 ? buf : null
}

function decrypt(stored) {
  if (!stored?.startsWith('enc:v1:')) return stored
  const [ivB64, tagB64, ctB64] = stored.slice(7).split(':')
  const key = masterKey()
  if (!key) return null
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
  d.setAAD(AAD)
  d.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([d.update(Buffer.from(ctB64, 'base64')), d.final()]).toString('utf8')
}

/** { apiKey, baseUrl, models } for the provider row named `name`. */
export function loadProvider(name = 'DeepSeek') {
  if (process.env.CODEX_BRIDGE_UPSTREAM_KEY) {
    return {
      apiKey: process.env.CODEX_BRIDGE_UPSTREAM_KEY,
      baseUrl: process.env.CODEX_BRIDGE_UPSTREAM_URL || 'https://api.deepseek.com/v1',
      models: [],
      source: 'env',
    }
  }
  const Database = require(path.join(CREWMIND, 'node_modules', 'better-sqlite3'))
  const db = new Database(path.join(CREWMIND, 'apps', 'server', 'crewmind.db'), { readonly: true })
  const row = db
    .prepare('SELECT base_url, api_key, models FROM providers WHERE name = ? AND enabled = 1')
    .get(name)
  db.close()
  if (!row) throw new Error(`no enabled provider named ${name}`)
  const apiKey = decrypt(row.api_key)
  if (!apiKey) throw new Error('could not decrypt provider api_key (bad or missing master key)')
  return {
    apiKey,
    baseUrl: row.base_url || 'https://api.deepseek.com/v1',
    models: JSON.parse(row.models || '[]'),
    source: 'crewmind-db',
  }
}
