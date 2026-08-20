// The capability registry: which Agent Skills and which MCP servers exist on
// this server, for the butler to draw on per task.
//
// Storage is two self-contained tables created lazily here, in the same style
// as ../preview/versionStore.ts and ../roles/principles.ts, so this ships
// without touching db.ts (owned elsewhere).
//
// ---------------------------------------------------------------------------
// Skills are REFERENCED, never vendored
// ---------------------------------------------------------------------------
// A `SkillPack` row is a POINTER (`path`) at a skill directory that the
// deployment installed itself. Crewmind does not copy skill content into this
// repository, and the seeding below deliberately only ever RECORDS PATHS.
//
// That is a licensing constraint, not just a preference: Anthropic's official
// document skills (docx / pptx / xlsx, and the rest of anthropics/skills) are
// SOURCE-AVAILABLE BUT NOT FREELY REDISTRIBUTABLE — their license permits use
// but forbids modification and redistribution. Copying their SKILL.md or
// scripts into this repo would be a license violation and is therefore
// forbidden. The deployer installs them (e.g. into ~/.claude/skills/ or an
// image layer) and points CREWMIND_BUILTIN_SKILLS_DIR at the result; we store
// the path and nothing else.
//
// Seeding is therefore best described as "adopt what is already installed on
// this machine", not "ship skills".

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { CapabilityOrigin } from '../../../../packages/shared/src/protocol'
import { decryptSecret, encryptSecret, isEncrypted } from '../crypto/secrets'
import type { ResolvedMcpServer, StoredMcpServer, StoredSkillPack } from './types'
import { toResolvedMcpServer } from './types'

export type SqliteDb = Database.Database

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Hard cap on a SKILL.md we are willing to read for frontmatter. */
const MAX_SKILL_MD_BYTES = 1024 * 1024

// ===========================================================================
// SKILL.md discovery & frontmatter
// ===========================================================================

export interface SkillPathCheck {
  ok: boolean
  /** Absolute, normalized directory path (present when ok). */
  dir?: string
  /** Absolute path to SKILL.md (present when ok). */
  skillMdPath?: string
  /** Human-readable reason, present when ok is false. Safe to return in a 400. */
  error?: string
}

/**
 * Validates that `rawPath` is a directory that actually contains a SKILL.md —
 * the Agent Skills standard layout. Routes turn a failure into a 400 rather
 * than storing a pointer that will silently do nothing at task time.
 */
export function checkSkillPath(rawPath: string): SkillPathCheck {
  const trimmed = rawPath.trim()
  if (!trimmed) return { ok: false, error: 'path is required' }

  const dir = path.resolve(trimmed)

  let stat: fs.Stats
  try {
    stat = fs.statSync(dir)
  } catch {
    return { ok: false, error: `路径不存在：${dir}` }
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: `路径不是目录：${dir}（技能应指向包含 SKILL.md 的目录）` }
  }

  const skillMdPath = path.join(dir, 'SKILL.md')
  try {
    if (!fs.statSync(skillMdPath).isFile()) {
      return { ok: false, error: `目录中的 SKILL.md 不是文件：${skillMdPath}` }
    }
  } catch {
    return { ok: false, error: `目录中缺少 SKILL.md：${dir}` }
  }

  return { ok: true, dir, skillMdPath }
}

export interface SkillFrontmatter {
  name?: string
  description?: string
}

/**
 * Pulls `name` / `description` out of a SKILL.md YAML frontmatter block.
 *
 * Deliberately NOT a YAML parser (no dependency for two scalar fields).
 * It handles what real SKILL.md files use: `key: value`, single/double quoted
 * values, and values folded across indented continuation lines. Anything more
 * exotic (nested maps, block scalars with explicit indentation indicators,
 * anchors) simply yields undefined for that field, and the caller falls back to
 * whatever the user typed — never an exception.
 */
export function parseSkillFrontmatter(source: string): SkillFrontmatter {
  // Tolerate a BOM and CRLF line endings.
  const text = source.replace(/^﻿/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return {}
  const end = text.indexOf('\n---', 3)
  if (end === -1) return {}
  const block = text.slice(4, end)

  const out: SkillFrontmatter = {}
  const lines = block.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    // Only top-level keys (no leading whitespace) are considered.
    const match = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const key = (match[1] ?? '').toLowerCase()
    if (key !== 'name' && key !== 'description') continue

    let value = (match[2] ?? '').trim()

    // Block scalar (`|`, `>`, with optional chomping indicator): take the
    // indented lines that follow.
    if (/^[|>][-+]?$/.test(value)) {
      const parts: string[] = []
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? ''
        if (next.trim() && !/^\s/.test(next)) break
        parts.push(next.trim())
        i = j
      }
      value = parts.join(' ').trim()
    } else {
      // Plain scalar folded across indented continuation lines.
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? ''
        if (!next.trim()) break
        if (!/^\s/.test(next)) break
        // A continuation line must not itself look like a new top-level key.
        value += ` ${next.trim()}`
        i = j
      }
      // Strip matching surrounding quotes.
      const quoted = /^(['"])([\s\S]*)\1$/.exec(value)
      if (quoted) value = quoted[2] ?? ''
    }

    value = value.trim()
    if (!value) continue
    if (key === 'name') out.name = value
    else out.description = value
  }

  return out
}

/** Reads a skill directory's SKILL.md frontmatter. Never throws. */
export function readSkillFrontmatter(skillDir: string): SkillFrontmatter {
  const skillMdPath = path.join(path.resolve(skillDir), 'SKILL.md')
  try {
    const stat = fs.statSync(skillMdPath)
    if (!stat.isFile() || stat.size > MAX_SKILL_MD_BYTES) return {}
    return parseSkillFrontmatter(fs.readFileSync(skillMdPath, 'utf8'))
  } catch {
    return {}
  }
}

/** Full SKILL.md body (frontmatter included). Null when unreadable/oversized. */
export function readSkillMarkdown(skillDir: string): string | null {
  const skillMdPath = path.join(path.resolve(skillDir), 'SKILL.md')
  try {
    const stat = fs.statSync(skillMdPath)
    if (!stat.isFile() || stat.size > MAX_SKILL_MD_BYTES) return null
    return fs.readFileSync(skillMdPath, 'utf8')
  } catch {
    return null
  }
}

// ===========================================================================
// Schema
// ===========================================================================

interface SkillRow {
  id: string
  name: string
  description: string
  path: string
  enabled: number
  is_builtin: number
  origin: string
  uploaded_by: string | null
  created_at: number
}

interface McpRow {
  id: string
  name: string
  description: string
  transport: string
  command: string | null
  args: string | null
  url: string | null
  env: string | null
  enabled: number
  origin: string
  uploaded_by: string | null
  created_at: number
}

/** Tolerates a corrupt/pre-migration column value rather than throwing. */
function toOrigin(raw: string | null | undefined, isBuiltin: boolean): CapabilityOrigin {
  if (raw === 'builtin' || raw === 'official' || raw === 'team') return raw
  return isBuiltin ? 'builtin' : 'team'
}

function rowToSkill(row: SkillRow): StoredSkillPack {
  const out: StoredSkillPack = {
    id: row.id,
    name: row.name,
    description: row.description,
    path: row.path,
    enabled: row.enabled !== 0,
    isBuiltin: row.is_builtin !== 0,
    origin: toOrigin(row.origin, row.is_builtin !== 0),
    createdAt: row.created_at,
  }
  if (row.uploaded_by) out.uploadedBy = row.uploaded_by
  return out
}

/** Tolerates a corrupt JSON column rather than taking a listing down. */
function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    const parsed: unknown = JSON.parse(raw)
    return (parsed ?? fallback) as T
  } catch {
    return fallback
  }
}

function rowToMcp(row: McpRow): StoredMcpServer {
  const transport: 'stdio' | 'http' = row.transport === 'http' ? 'http' : 'stdio'
  const out: StoredMcpServer = {
    id: row.id,
    name: row.name,
    description: row.description,
    transport,
    enabled: row.enabled !== 0,
    origin: toOrigin(row.origin, false),
    createdAt: row.created_at,
  }
  if (row.uploaded_by) out.uploadedBy = row.uploaded_by
  if (transport === 'stdio') {
    if (row.command) out.command = row.command
    const args = parseJson<string[]>(row.args, [])
    if (Array.isArray(args) && args.length > 0) out.args = args
  } else if (row.url) {
    out.url = row.url
  }
  out.env = decryptEnv(row.env, row.name)
  if (!out.env) delete out.env
  return out
}

/**
 * THE decryption boundary for MCP credentials (mirror of db.ts's provider-key
 * boundary). Each VALUE in the stored map is `enc:v1:…` ciphertext; names stay
 * in the clear so the UI can list `envKeys` without a master key.
 *
 * A value that will not decrypt (master key rotated or lost) is DROPPED, not
 * passed through: handing raw ciphertext to an MCP server as if it were a token
 * would produce a baffling auth failure inside somebody else's process. Dropping
 * it makes the name disappear from `envKeys`, which is the same UI state as
 * "never set" — i.e. the one that prompts the operator to type it in again.
 */
function decryptEnv(raw: string | null, serverName: string): Record<string, string> | undefined {
  const stored = parseJson<Record<string, string>>(raw, {})
  if (!stored || typeof stored !== 'object') return undefined
  const out: Record<string, string> = {}
  const unreadable: string[] = []
  for (const [name, value] of Object.entries(stored)) {
    if (typeof value !== 'string') continue
    const plain = decryptSecret(value)
    if (plain === null) unreadable.push(name)
    else out[name] = plain
  }
  if (unreadable.length > 0) {
    // Names only — the values are exactly what must not reach a log.
    console.warn(
      `[mcp] server "${serverName}": ${unreadable.length} stored credential(s) could not be ` +
        `decrypted and were dropped (${unreadable.join(', ')}). Re-enter them in 能力库; see docs/SECURITY.md.`,
    )
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** THE encryption boundary: plaintext values in, `enc:v1:…` values out. */
function encryptEnv(env: Record<string, string> | undefined): string | null {
  if (!env || Object.keys(env).length === 0) return null
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) out[name] = encryptSecret(value)
  return JSON.stringify(out)
}

interface Statements {
  listSkills: Database.Statement
  getSkill: Database.Statement
  getSkillByPath: Database.Statement
  insertSkill: Database.Statement
  deleteSkill: Database.Statement
  countSkills: Database.Statement
  listMcp: Database.Statement
  getMcp: Database.Statement
  insertMcp: Database.Statement
  deleteMcp: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

/**
 * Additive column migration, same pattern as db.ts's ensureColumn: PRAGMA
 * table_info is checked first so this is a no-op on an already-migrated DB
 * (SQLite has no `ADD COLUMN IF NOT EXISTS`). Returns true only when the
 * column was actually just added, so callers can run a one-time backfill.
 */
function ensureColumn(sqlite: SqliteDb, table: string, column: string, definition: string): boolean {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((c) => c.name === column)) return false
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  return true
}

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS skill_packs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_packs_path ON skill_packs (path);

    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      transport TEXT NOT NULL,
      command TEXT,
      args TEXT,
      url TEXT,
      env TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
  `)

  // 能力包体系 (2026-08-16): provenance columns, added after both tables
  // already existed in the field. `origin` defaults to 'team' at ALTER time —
  // right for every pre-existing MCP row (no builtin concept there) and for
  // every pre-existing skill row EXCEPT the builtin ones, which the one-time
  // backfill below corrects. `uploaded_by` has no default: NULL means
  // "unknown/not team-uploaded", exactly toOrigin()/rowToSkill()'s existing
  // "falsy = omit" handling for that column.
  const skillOriginJustAdded = ensureColumn(sqlite, 'skill_packs', 'origin', `TEXT NOT NULL DEFAULT 'team'`)
  ensureColumn(sqlite, 'skill_packs', 'uploaded_by', 'TEXT')
  if (skillOriginJustAdded) {
    const { changes } = sqlite.prepare(`UPDATE skill_packs SET origin = 'builtin' WHERE is_builtin = 1`).run()
    console.log(`[skills] migrated skill_packs: added origin/uploaded_by (backfilled ${changes} builtin row(s))`)
  }

  ensureColumn(sqlite, 'mcp_servers', 'origin', `TEXT NOT NULL DEFAULT 'team'`)
  ensureColumn(sqlite, 'mcp_servers', 'uploaded_by', 'TEXT')

  // --- encrypt-at-rest migration for MCP credentials ----------------------
  // Same discipline (and same one-shot idempotency) as db.ts's provider-key
  // migration: every VALUE in a stored env map that isn't already `enc:v1:…`
  // gets encrypted in place. Names are left alone — they are not secrets, and
  // the UI has to list them without a master key. A row whose values are all
  // encrypted already is not rewritten, so a second boot writes nothing.
  {
    const rows = sqlite
      .prepare(`SELECT id, name, env FROM mcp_servers WHERE env IS NOT NULL AND env != ''`)
      .all() as { id: string; name: string; env: string }[]
    const update = sqlite.prepare(`UPDATE mcp_servers SET env = ? WHERE id = ?`)
    let migrated = 0
    for (const row of rows) {
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(row.env) as Record<string, unknown>
      } catch {
        continue // corrupt column; rowToMcp already tolerates it
      }
      if (!parsed || typeof parsed !== 'object') continue
      const next: Record<string, string> = {}
      let changed = false
      for (const [name, value] of Object.entries(parsed)) {
        if (typeof value !== 'string') continue
        if (isEncrypted(value)) {
          next[name] = value
          continue
        }
        const encrypted = encryptSecret(value)
        next[name] = encrypted
        if (isEncrypted(encrypted)) changed = true
      }
      if (!changed) continue
      update.run(JSON.stringify(next), row.id)
      migrated++
    }
    if (migrated > 0) {
      console.log(`[mcp] encrypted stored credentials for ${migrated} MCP server(s) at rest (AES-256-GCM)`)
    }
  }
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    listSkills: sqlite.prepare(`SELECT * FROM skill_packs ORDER BY is_builtin DESC, created_at ASC`),
    getSkill: sqlite.prepare(`SELECT * FROM skill_packs WHERE id = ?`),
    getSkillByPath: sqlite.prepare(`SELECT * FROM skill_packs WHERE path = ?`),
    insertSkill: sqlite.prepare(
      `INSERT INTO skill_packs (id, name, description, path, enabled, is_builtin, origin, uploaded_by, created_at)
       VALUES (@id, @name, @description, @path, @enabled, @isBuiltin, @origin, @uploadedBy, @createdAt)`,
    ),
    deleteSkill: sqlite.prepare(`DELETE FROM skill_packs WHERE id = ?`),
    countSkills: sqlite.prepare(`SELECT COUNT(*) AS n FROM skill_packs`),
    listMcp: sqlite.prepare(`SELECT * FROM mcp_servers ORDER BY created_at ASC`),
    getMcp: sqlite.prepare(`SELECT * FROM mcp_servers WHERE id = ?`),
    insertMcp: sqlite.prepare(
      `INSERT INTO mcp_servers (id, name, description, transport, command, args, url, env, enabled, origin, uploaded_by, created_at)
       VALUES (@id, @name, @description, @transport, @command, @args, @url, @env, @enabled, @origin, @uploadedBy, @createdAt)`,
    ),
    deleteMcp: sqlite.prepare(`DELETE FROM mcp_servers WHERE id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

// ===========================================================================
// Store
// ===========================================================================

export interface NewSkillInput {
  name?: string
  description?: string
  path: string
  enabled?: boolean
  isBuiltin?: boolean
  /**
   * Provenance. NOT accepted from an arbitrary client body — same discipline
   * as `isBuiltin` (see routes/skills.ts). Callers that upload/import on a
   * user's behalf (routes/skills.ts's zip upload, routes/owner.ts's library
   * endpoints) pass this explicitly; the plain POST /api/skills route leaves
   * it unset, which defaults to 'builtin' when isBuiltin is true, else 'team'.
   */
  origin?: CapabilityOrigin
  /** Display name of who uploaded it. Only meaningful for origin 'team'. */
  uploadedBy?: string
}

export interface SkillPatch {
  name?: string
  description?: string
  path?: string
  enabled?: boolean
}

export interface NewMcpInput {
  name: string
  description?: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  env?: Record<string, string>
  enabled?: boolean
  /** Provenance. Same "not accepted from an arbitrary client body" rule as NewSkillInput.origin. Defaults to 'team'. */
  origin?: CapabilityOrigin
  /** Display name of who imported it. Only meaningful for origin 'team'. */
  uploadedBy?: string
}

export interface McpPatch {
  name?: string
  description?: string
  command?: string
  args?: string[]
  url?: string
  /**
   * Write-only. Present = REPLACE the whole stored env map (an empty object
   * therefore forgets every stored secret); absent = leave it untouched.
   */
  env?: Record<string, string>
  enabled?: boolean
}

/** Thrown for input the caller can fix; routes map this onto a 400. */
export class CapabilityInputError extends Error {}

export interface CapabilityStore {
  listSkills(): StoredSkillPack[]
  listEnabledSkills(): StoredSkillPack[]
  getSkill(id: string): StoredSkillPack | null
  /** @throws CapabilityInputError when the path is missing or has no SKILL.md */
  createSkill(input: NewSkillInput): StoredSkillPack
  /** @throws CapabilityInputError on a bad path */
  updateSkill(id: string, patch: SkillPatch): StoredSkillPack | null
  deleteSkill(id: string): boolean

  listMcpServers(): StoredMcpServer[]
  listEnabledMcpServers(): StoredMcpServer[]
  getMcpServer(id: string): StoredMcpServer | null
  /** @throws CapabilityInputError on a transport/field mismatch */
  createMcpServer(input: NewMcpInput): StoredMcpServer
  updateMcpServer(id: string, patch: McpPatch): StoredMcpServer | null
  deleteMcpServer(id: string): boolean

  /** In-process only — the result carries raw env values. */
  resolveForTask(skillIds: string[], mcpServerIds: string[]): {
    skills: StoredSkillPack[]
    mcpServers: ResolvedMcpServer[]
  }
}

export function createCapabilityStore(sqlite: SqliteDb): CapabilityStore {
  const stmts = statementsFor(sqlite)

  function getSkill(id: string): StoredSkillPack | null {
    const row = stmts.getSkill.get(id) as SkillRow | undefined
    return row ? rowToSkill(row) : null
  }

  function getMcpServer(id: string): StoredMcpServer | null {
    const row = stmts.getMcp.get(id) as McpRow | undefined
    return row ? rowToMcp(row) : null
  }

  function writeSkill(s: StoredSkillPack): StoredSkillPack {
    sqlite
      .prepare(
        `INSERT INTO skill_packs (id, name, description, path, enabled, is_builtin, origin, uploaded_by, created_at)
         VALUES (@id, @name, @description, @path, @enabled, @isBuiltin, @origin, @uploadedBy, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, description = excluded.description,
           path = excluded.path, enabled = excluded.enabled`,
      )
      .run({
        id: s.id,
        name: s.name,
        description: s.description,
        path: s.path,
        enabled: s.enabled ? 1 : 0,
        isBuiltin: s.isBuiltin ? 1 : 0,
        origin: s.origin,
        uploadedBy: s.uploadedBy ?? null,
        createdAt: s.createdAt,
      })
    return s
  }

  function writeMcp(s: StoredMcpServer): StoredMcpServer {
    sqlite
      .prepare(
        `INSERT INTO mcp_servers (id, name, description, transport, command, args, url, env, enabled, origin, uploaded_by, created_at)
         VALUES (@id, @name, @description, @transport, @command, @args, @url, @env, @enabled, @origin, @uploadedBy, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, description = excluded.description,
           transport = excluded.transport, command = excluded.command,
           args = excluded.args, url = excluded.url, env = excluded.env,
           enabled = excluded.enabled`,
      )
      .run({
        id: s.id,
        name: s.name,
        description: s.description,
        transport: s.transport,
        command: s.command ?? null,
        args: s.args && s.args.length > 0 ? JSON.stringify(s.args) : null,
        url: s.url ?? null,
        env: encryptEnv(s.env),
        enabled: s.enabled ? 1 : 0,
        origin: s.origin,
        uploadedBy: s.uploadedBy ?? null,
        createdAt: s.createdAt,
      })
    return s
  }

  return {
    listSkills() {
      return (stmts.listSkills.all() as SkillRow[]).map(rowToSkill)
    },

    listEnabledSkills() {
      return (stmts.listSkills.all() as SkillRow[]).map(rowToSkill).filter((s) => s.enabled)
    },

    getSkill,

    createSkill(input) {
      const check = checkSkillPath(input.path)
      if (!check.ok || !check.dir) throw new CapabilityInputError(check.error ?? 'invalid path')
      const dir = check.dir

      const existing = stmts.getSkillByPath.get(dir) as SkillRow | undefined
      if (existing) throw new CapabilityInputError(`该路径已注册为技能「${existing.name}」`)

      // The user's own name/description win; frontmatter fills the gaps.
      const fm = readSkillFrontmatter(dir)
      const name = (input.name ?? '').trim() || fm.name || path.basename(dir)
      const description = (input.description ?? '').trim() || fm.description || ''
      const isBuiltin = input.isBuiltin ?? false
      const origin: CapabilityOrigin = input.origin ?? (isBuiltin ? 'builtin' : 'team')

      const skill: StoredSkillPack = {
        id: nanoid(),
        name,
        description,
        path: dir,
        enabled: input.enabled ?? true,
        isBuiltin,
        origin,
        ...(input.uploadedBy ? { uploadedBy: input.uploadedBy } : {}),
        createdAt: Date.now(),
      }
      stmts.insertSkill.run({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        path: skill.path,
        enabled: skill.enabled ? 1 : 0,
        isBuiltin: skill.isBuiltin ? 1 : 0,
        origin: skill.origin,
        uploadedBy: skill.uploadedBy ?? null,
        createdAt: skill.createdAt,
      })
      return skill
    },

    updateSkill(id, patch) {
      const existing = getSkill(id)
      if (!existing) return null
      const next: StoredSkillPack = { ...existing }

      if (patch.path !== undefined) {
        const check = checkSkillPath(patch.path)
        if (!check.ok || !check.dir) throw new CapabilityInputError(check.error ?? 'invalid path')
        const clash = stmts.getSkillByPath.get(check.dir) as SkillRow | undefined
        if (clash && clash.id !== id) {
          throw new CapabilityInputError(`该路径已注册为技能「${clash.name}」`)
        }
        next.path = check.dir
      }
      if (patch.name !== undefined) {
        const name = patch.name.trim()
        if (!name) throw new CapabilityInputError('name 不能为空')
        next.name = name
      }
      if (patch.description !== undefined) next.description = patch.description.trim()
      if (patch.enabled !== undefined) next.enabled = patch.enabled

      return writeSkill(next)
    },

    deleteSkill(id) {
      return stmts.deleteSkill.run(id).changes > 0
    },

    listMcpServers() {
      return (stmts.listMcp.all() as McpRow[]).map(rowToMcp)
    },

    listEnabledMcpServers() {
      return (stmts.listMcp.all() as McpRow[]).map(rowToMcp).filter((s) => s.enabled)
    },

    getMcpServer,

    createMcpServer(input) {
      const name = input.name.trim()
      if (!name) throw new CapabilityInputError('name is required')
      if (input.transport !== 'stdio' && input.transport !== 'http') {
        throw new CapabilityInputError("transport must be 'stdio' or 'http'")
      }
      const server: StoredMcpServer = {
        id: nanoid(),
        name,
        description: (input.description ?? '').trim(),
        transport: input.transport,
        enabled: input.enabled ?? true,
        origin: input.origin ?? 'team',
        ...(input.uploadedBy ? { uploadedBy: input.uploadedBy } : {}),
        createdAt: Date.now(),
      }
      if (input.transport === 'stdio') {
        const command = (input.command ?? '').trim()
        if (!command) throw new CapabilityInputError("transport 'stdio' requires a command")
        server.command = command
        if (input.args && input.args.length > 0) server.args = input.args
      } else {
        const url = (input.url ?? '').trim()
        if (!url) throw new CapabilityInputError("transport 'http' requires a url")
        server.url = url
      }
      if (input.env && Object.keys(input.env).length > 0) server.env = input.env
      return writeMcp(server)
    },

    updateMcpServer(id, patch) {
      const existing = getMcpServer(id)
      if (!existing) return null
      const next: StoredMcpServer = { ...existing }

      if (patch.name !== undefined) {
        const name = patch.name.trim()
        if (!name) throw new CapabilityInputError('name 不能为空')
        next.name = name
      }
      if (patch.description !== undefined) next.description = patch.description.trim()
      if (patch.enabled !== undefined) next.enabled = patch.enabled

      if (next.transport === 'stdio') {
        if (patch.command !== undefined) {
          const command = patch.command.trim()
          if (!command) throw new CapabilityInputError("transport 'stdio' requires a command")
          next.command = command
        }
        if (patch.args !== undefined) next.args = patch.args.length > 0 ? patch.args : undefined
      } else if (patch.url !== undefined) {
        const url = patch.url.trim()
        if (!url) throw new CapabilityInputError("transport 'http' requires a url")
        next.url = url
      }

      // Write-only replace-whole-map semantics. `{}` is an explicit "forget
      // every stored secret", which is the only way a user can clear one given
      // they can never read the current values back.
      if (patch.env !== undefined) {
        next.env = Object.keys(patch.env).length > 0 ? patch.env : undefined
      }

      return writeMcp(next)
    },

    deleteMcpServer(id) {
      return stmts.deleteMcp.run(id).changes > 0
    },

    resolveForTask(skillIds, mcpServerIds) {
      const skills: StoredSkillPack[] = []
      for (const id of skillIds) {
        const s = getSkill(id)
        // A disabled or deleted capability is silently dropped: the plan may
        // have come from a cached RoutingHabit written before it was turned off.
        if (s && s.enabled) skills.push(s)
      }
      const mcpServers: ResolvedMcpServer[] = []
      for (const id of mcpServerIds) {
        const s = getMcpServer(id)
        if (s && s.enabled) mcpServers.push(toResolvedMcpServer(s))
      }
      return { skills, mcpServers }
    },
  }
}

// ===========================================================================
// First-run seeding
// ===========================================================================

/**
 * Directories scanned for already-installed skills on first boot. Each
 * IMMEDIATE CHILD that contains a SKILL.md becomes a built-in `SkillPack` row
 * pointing at it.
 *
 * Nothing is copied — see the licensing note at the top of this file. If you
 * want Anthropic's docx/pptx/xlsx skills available here, install them yourself
 * (they are source-available but NOT redistributable, so Crewmind cannot ship
 * them) and point CREWMIND_BUILTIN_SKILLS_DIR at the directory holding them.
 *
 * `apps/server/src/skills/builtin/` is scanned too and is intentionally absent
 * from the repo: it is the drop-in slot for a deployment's own skills (or a
 * Docker image layer), not a place for vendored third-party content.
 */
function builtinSkillRoots(): string[] {
  const roots: string[] = []
  // Config is read straight from process.env (dotenv is loaded by config.ts).
  const configured = process.env.CREWMIND_BUILTIN_SKILLS_DIR?.trim()
  if (configured) {
    for (const part of configured.split(path.delimiter)) {
      const p = part.trim()
      if (p) roots.push(path.resolve(p))
    }
  }
  roots.push(path.join(__dirname, 'builtin'))
  return roots
}

/**
 * Records every installed skill found under the built-in roots, once, when the
 * registry is still empty. Never throws: a missing directory or an unreadable
 * skill must not stop the server from booting.
 */
export function seedBuiltinSkillsIfEmpty(sqlite: SqliteDb): void {
  try {
    const stmts = statementsFor(sqlite)
    const { n } = stmts.countSkills.get() as { n: number }
    if (n > 0) return

    const store = createCapabilityStore(sqlite)
    let seeded = 0

    for (const root of builtinSkillRoots()) {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(root, { withFileTypes: true })
      } catch {
        continue // Root absent — the common case.
      }
      for (const entry of entries) {
        // Follow symlinked skill dirs too, which is how most installs look.
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
        const dir = path.join(root, entry.name)
        if (!checkSkillPath(dir).ok) continue
        try {
          store.createSkill({ path: dir, isBuiltin: true })
          seeded++
        } catch {
          // Duplicate path or unreadable frontmatter — skip this one only.
        }
      }
    }

    if (seeded > 0) console.log(`[skills] recorded ${seeded} installed skill(s) as built-in`)
  } catch (err) {
    console.error('[skills] seeding failed:', err)
  }
}
