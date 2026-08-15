// Agent members + room memory — persistence.
//
// Self-contained, in the style of ../preview/versionStore.ts, ../tasks/store.ts
// and ../habits/store.ts: the tables are created lazily here rather than in
// db.ts, so this feature ships without touching the shared schema file other
// workstreams are editing.
//
// Three tables live here:
//
//   agent_members   The room's hired colleagues. THE session id now hangs off
//                   this row (`session_key`) rather than off a task, which is
//                   the whole mechanism behind "an agent remembers": every task
//                   assigned to an agent resumes the same conversation.
//
//   room_memory     A room-level digest stream every agent in the room reads.
//                   Deliberately NOT a shared session — gluing two agents'
//                   conversations together would make them one agent. They stay
//                   separate colleagues who read the same standup notes.
//
//   agent_handoff   A one-shot block of text to inject into an agent's NEXT
//                   first turn. Written by compact (its own packed history) and
//                   by archive (a predecessor's packed history), consumed once.

import type Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type { AgentMemberStatus, RoomMemoryEntry } from '../../../../packages/shared/src/protocol'
import { PLACEHOLDER_ROLE_ID } from '../roles'

export type SqliteDb = Database.Database

/** The stored shape. `contextUsage` is derived, so it lives in the service, not here. */
export interface AgentMemberRow {
  id: string
  roomId: string
  /** Always PLACEHOLDER_ROLE_ID. Kept because the column is NOT NULL. */
  roleId: string
  name: string
  avatar?: string
  providerId?: string
  model: string
  status: AgentMemberStatus
  /** `<runtime>:<providerId>:<id>` — namespaced exactly like the old per-task key. */
  sessionKey?: string
  contextTokens: number
  createdAt: number
  archivedAt?: number
  farewell?: string
  successorId?: string
}

export interface NewAgentMemberInput {
  roomId: string
  /**
   * COMPATIBILITY ONLY. `role_id` is still `NOT NULL` in SQLite and
   * `AgentMember.roleId` is still in the frozen protocol, but roles were removed
   * as a product concept (see ../roles/principles.ts). Omit it — the placeholder
   * is written for every agent and nothing ever reads it back.
   */
  roleId?: string
  name: string
  avatar?: string
  providerId?: string
  model: string
}

/** `undefined` means "leave unchanged"; `null` on an optional column clears it. */
export interface AgentMemberPatch {
  name?: string
  avatar?: string | null
  providerId?: string | null
  model?: string
}

export interface ArchiveInput {
  farewell: string
  successorId?: string
  archivedAt: number
}

export type StatusFilter = 'active' | 'archived' | 'all'

interface RawAgentRow {
  id: string
  room_id: string
  role_id: string
  name: string
  avatar: string | null
  provider_id: string | null
  model: string
  status: string
  session_key: string | null
  context_tokens: number
  created_at: number
  archived_at: number | null
  farewell: string | null
  successor_id: string | null
}

interface RawMemoryRow {
  id: string
  room_id: string
  agent_member_id: string | null
  author_name: string
  summary: string
  created_at: number
}

function rowToMember(row: RawAgentRow): AgentMemberRow {
  const member: AgentMemberRow = {
    id: row.id,
    roomId: row.room_id,
    roleId: row.role_id,
    name: row.name,
    model: row.model,
    status: row.status === 'archived' ? 'archived' : 'active',
    contextTokens: row.context_tokens ?? 0,
    createdAt: row.created_at,
  }
  if (row.avatar) member.avatar = row.avatar
  if (row.provider_id) member.providerId = row.provider_id
  if (row.session_key) member.sessionKey = row.session_key
  if (row.archived_at) member.archivedAt = row.archived_at
  if (row.farewell) member.farewell = row.farewell
  if (row.successor_id) member.successorId = row.successor_id
  return member
}

function rowToMemory(row: RawMemoryRow): RoomMemoryEntry {
  const entry: RoomMemoryEntry = {
    id: row.id,
    roomId: row.room_id,
    authorName: row.author_name,
    summary: row.summary,
    createdAt: row.created_at,
  }
  if (row.agent_member_id) entry.agentMemberId = row.agent_member_id
  return entry
}

/**
 * Names are compared with case folded and surrounding whitespace stripped, so
 * "小王 " and "小王" are the same colleague. This is the same normalisation the
 * `@<name>` resolver in wsHub.ts uses — the two MUST agree, or a name could be
 * created that nothing can address.
 */
export function normalizeAgentName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

interface Statements {
  insert: Database.Statement
  byId: Database.Statement
  listAll: Database.Statement
  listByStatus: Database.Statement
  listActiveAll: Database.Statement
  setSession: Database.Statement
  setContextTokens: Database.Statement
  addContextTokens: Database.Statement
  archive: Database.Statement
  insertMemory: Database.Statement
  listMemory: Database.Statement
  listMemoryByAgent: Database.Statement
  setHandoff: Database.Statement
  getHandoff: Database.Statement
  deleteHandoff: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS agent_members (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      name TEXT NOT NULL,
      avatar TEXT,
      provider_id TEXT,
      model TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      session_key TEXT,
      context_tokens INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      archived_at INTEGER,
      farewell TEXT,
      successor_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_members_room ON agent_members (room_id, status, created_at);

    -- The room's shared digest stream. One row per finished task, plus whatever
    -- handovers write. Read by EVERY agent in the room, which is what makes
    -- colleagues aware of each other without sharing a conversation.
    CREATE TABLE IF NOT EXISTS room_memory (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      agent_member_id TEXT,
      author_name TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_room_memory_room_created ON room_memory (room_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_room_memory_agent ON room_memory (agent_member_id, created_at);

    -- One-shot context for an agent's next first turn. Survives a restart on
    -- purpose: a handover that evaporated because the server bounced between
    -- the archive call and the successor's first task would be silently lost
    -- work, and nothing downstream could tell.
    CREATE TABLE IF NOT EXISTS agent_handoff (
      agent_member_id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)

  const stmts: Statements = {
    insert: sqlite.prepare(
      `INSERT INTO agent_members
         (id, room_id, role_id, name, avatar, provider_id, model, status, session_key,
          context_tokens, created_at, archived_at, farewell, successor_id)
       VALUES
         (@id, @roomId, @roleId, @name, @avatar, @providerId, @model, 'active', NULL,
          0, @createdAt, NULL, NULL, NULL)`,
    ),
    byId: sqlite.prepare(`SELECT * FROM agent_members WHERE id = ?`),
    listAll: sqlite.prepare(`SELECT * FROM agent_members WHERE room_id = ? ORDER BY created_at ASC`),
    listByStatus: sqlite.prepare(
      `SELECT * FROM agent_members WHERE room_id = ? AND status = ? ORDER BY created_at ASC`,
    ),
    listActiveAll: sqlite.prepare(`SELECT * FROM agent_members WHERE status = 'active' ORDER BY created_at ASC`),
    setSession: sqlite.prepare(`UPDATE agent_members SET session_key = ? WHERE id = ?`),
    setContextTokens: sqlite.prepare(`UPDATE agent_members SET context_tokens = ? WHERE id = ?`),
    addContextTokens: sqlite.prepare(
      `UPDATE agent_members SET context_tokens = MAX(context_tokens + @delta, @floor) WHERE id = @id`,
    ),
    archive: sqlite.prepare(
      `UPDATE agent_members
          SET status = 'archived', archived_at = @archivedAt, farewell = @farewell, successor_id = @successorId
        WHERE id = @id`,
    ),
    insertMemory: sqlite.prepare(
      `INSERT INTO room_memory (id, room_id, agent_member_id, author_name, summary, created_at)
       VALUES (@id, @roomId, @agentMemberId, @authorName, @summary, @createdAt)`,
    ),
    // Newest N, then flipped back to chronological order: the prompt reads
    // oldest-first, but the WINDOW has to be taken from the newest end.
    listMemory: sqlite.prepare(
      `SELECT * FROM (
         SELECT * FROM room_memory WHERE room_id = ? ORDER BY created_at DESC, id DESC LIMIT ?
       ) ORDER BY created_at ASC, id ASC`,
    ),
    listMemoryByAgent: sqlite.prepare(
      `SELECT * FROM (
         SELECT * FROM room_memory WHERE agent_member_id = ? ORDER BY created_at DESC, id DESC LIMIT ?
       ) ORDER BY created_at ASC, id ASC`,
    ),
    setHandoff: sqlite.prepare(
      `INSERT INTO agent_handoff (agent_member_id, text, created_at) VALUES (@agentMemberId, @text, @createdAt)
       ON CONFLICT(agent_member_id) DO UPDATE SET text = excluded.text, created_at = excluded.created_at`,
    ),
    getHandoff: sqlite.prepare(`SELECT text FROM agent_handoff WHERE agent_member_id = ?`),
    deleteHandoff: sqlite.prepare(`DELETE FROM agent_handoff WHERE agent_member_id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface AgentMemberStore {
  list(roomId: string, status?: StatusFilter): AgentMemberRow[]
  listActive(roomId: string): AgentMemberRow[]
  get(id: string): AgentMemberRow | null
  /** Active agent in `roomId` whose name matches after {@link normalizeAgentName}. */
  findActiveByName(roomId: string, name: string): AgentMemberRow | null
  /**
   * Whether an ACTIVE agent already answers to this name. Archived agents are
   * deliberately excluded: names only have to be unambiguous among the
   * colleagues you can still address, and permanently burning a name because
   * somebody once retired an agent called 小王 would be a strange rule to
   * explain to a team.
   */
  nameTaken(roomId: string, name: string): boolean
  create(input: NewAgentMemberInput): AgentMemberRow
  update(id: string, patch: AgentMemberPatch): AgentMemberRow | null
  setSessionKey(id: string, sessionKey: string | null): void
  /**
   * Adds `delta` to the running estimate, never letting it fall below `floor`.
   * The floor exists because a single turn's reported prompt size is itself
   * evidence of how big the context already is — see the note in service.ts.
   */
  addContextTokens(id: string, delta: number, floor: number): void
  setContextTokens(id: string, value: number): void
  archive(id: string, input: ArchiveInput): AgentMemberRow | null

  // --- room memory ---
  appendMemory(input: { roomId: string; agentMemberId?: string; authorName: string; summary: string }): RoomMemoryEntry
  /** Oldest-first window of the room's most recent `limit` entries. */
  listMemory(roomId: string, limit: number): RoomMemoryEntry[]
  listMemoryByAgent(agentMemberId: string, limit: number): RoomMemoryEntry[]

  // --- one-shot handoff context ---
  setHandoff(agentMemberId: string, text: string): void
  /** Reads and DELETES the pending handoff. Injected exactly once. */
  takeHandoff(agentMemberId: string): string | null
}

export function createAgentMemberStore(sqlite: SqliteDb): AgentMemberStore {
  const stmts = statementsFor(sqlite)

  function get(id: string): AgentMemberRow | null {
    const row = stmts.byId.get(id) as RawAgentRow | undefined
    return row ? rowToMember(row) : null
  }

  function list(roomId: string, status: StatusFilter = 'active'): AgentMemberRow[] {
    const rows = (
      status === 'all' ? stmts.listAll.all(roomId) : stmts.listByStatus.all(roomId, status)
    ) as RawAgentRow[]
    return rows.map(rowToMember)
  }

  return {
    list,
    listActive: (roomId) => list(roomId, 'active'),
    get,

    findActiveByName(roomId, name) {
      const wanted = normalizeAgentName(name)
      if (!wanted) return null
      return list(roomId, 'active').find((a) => normalizeAgentName(a.name) === wanted) ?? null
    },

    nameTaken(roomId, name) {
      const wanted = normalizeAgentName(name)
      if (!wanted) return false
      return list(roomId, 'active').some((a) => normalizeAgentName(a.name) === wanted)
    },

    create(input) {
      const id = nanoid()
      stmts.insert.run({
        id,
        roomId: input.roomId,
        roleId: input.roleId ?? PLACEHOLDER_ROLE_ID,
        name: input.name.trim(),
        avatar: input.avatar || null,
        providerId: input.providerId || null,
        model: input.model,
        createdAt: Date.now(),
      })
      return get(id) as AgentMemberRow
    },

    update(id, patch) {
      if (!get(id)) return null
      const sets: string[] = []
      const values: unknown[] = []
      const push = (column: string, value: unknown) => {
        sets.push(`${column} = ?`)
        values.push(value)
      }
      if (patch.name !== undefined) push('name', patch.name.trim())
      if (patch.avatar !== undefined) push('avatar', patch.avatar || null)
      if (patch.providerId !== undefined) push('provider_id', patch.providerId || null)
      if (patch.model !== undefined) push('model', patch.model)
      if (sets.length > 0) {
        sqlite.prepare(`UPDATE agent_members SET ${sets.join(', ')} WHERE id = ?`).run(...values, id)
      }
      return get(id)
    },

    setSessionKey(id, sessionKey) {
      stmts.setSession.run(sessionKey, id)
    },

    addContextTokens(id, delta, floor) {
      stmts.addContextTokens.run({ id, delta: Math.max(0, Math.round(delta)), floor: Math.max(0, Math.round(floor)) })
    },

    setContextTokens(id, value) {
      stmts.setContextTokens.run(Math.max(0, Math.round(value)), id)
    },

    archive(id, input) {
      stmts.archive.run({
        id,
        archivedAt: input.archivedAt,
        farewell: input.farewell,
        successorId: input.successorId || null,
      })
      return get(id)
    },

    appendMemory(input) {
      const entry: RoomMemoryEntry = {
        id: nanoid(),
        roomId: input.roomId,
        authorName: input.authorName,
        summary: input.summary,
        createdAt: Date.now(),
      }
      if (input.agentMemberId) entry.agentMemberId = input.agentMemberId
      stmts.insertMemory.run({
        id: entry.id,
        roomId: entry.roomId,
        agentMemberId: input.agentMemberId ?? null,
        authorName: entry.authorName,
        summary: entry.summary,
        createdAt: entry.createdAt,
      })
      return entry
    },

    listMemory(roomId, limit) {
      if (limit <= 0) return []
      return (stmts.listMemory.all(roomId, limit) as RawMemoryRow[]).map(rowToMemory)
    },

    listMemoryByAgent(agentMemberId, limit) {
      if (limit <= 0) return []
      return (stmts.listMemoryByAgent.all(agentMemberId, limit) as RawMemoryRow[]).map(rowToMemory)
    },

    setHandoff(agentMemberId, text) {
      stmts.setHandoff.run({ agentMemberId, text, createdAt: Date.now() })
    },

    takeHandoff(agentMemberId) {
      const row = stmts.getHandoff.get(agentMemberId) as { text: string } | undefined
      if (!row) return null
      stmts.deleteHandoff.run(agentMemberId)
      return row.text
    },
  }
}
