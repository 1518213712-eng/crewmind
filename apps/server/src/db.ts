import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type {
  AgentEvent,
  ChatMessage,
  MessageKind,
  ProviderKind,
  Room,
  SubscriptionRuntime,
  User,
  WireProtocol,
} from '../../../packages/shared/src/protocol'
import type { StoredProvider } from './providers/types'

export type Db = ReturnType<typeof openDb>

/** Fields accepted when creating a provider. `id`/`createdAt` are generated. */
export interface NewProviderInput {
  name: string
  kind: ProviderKind
  enabled?: boolean
  models?: string[]
  wire?: WireProtocol
  baseUrl?: string
  apiKey?: string
  runtime?: SubscriptionRuntime
}

/** Fields accepted on PATCH. `undefined` means "leave unchanged". */
export interface ProviderPatch {
  name?: string
  enabled?: boolean
  models?: string[]
  wire?: WireProtocol
  baseUrl?: string
  /** '' clears the stored key; undefined leaves it untouched. */
  apiKey?: string
  runtime?: SubscriptionRuntime
}

export function openDb(dbPath: string) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      session_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      text TEXT NOT NULL,
      task_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages (room_id, created_at);

    CREATE TABLE IF NOT EXISTS agent_events (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_events_room_created ON agent_events (room_id, created_at);

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      models TEXT NOT NULL DEFAULT '[]',
      wire TEXT,
      base_url TEXT,
      api_key TEXT,
      runtime TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_providers_created ON providers (created_at);
  `)

  // --- migrations ---------------------------------------------------------
  // Additive column migrations for databases created before providers existed.
  // PRAGMA table_info is checked first so this is a no-op on an already
  // migrated DB (SQLite has no `ADD COLUMN IF NOT EXISTS`).
  function ensureColumn(table: string, column: string, definition: string) {
    const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (columns.some((c) => c.name === column)) return
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
  ensureColumn('rooms', 'provider_id', 'TEXT')
  ensureColumn('rooms', 'model', 'TEXT')

  // --- users ---
  const insertUserStmt = sqlite.prepare(
    `INSERT INTO users (id, name, token, created_at) VALUES (@id, @name, @token, @createdAt)`
  )
  const getUserByTokenStmt = sqlite.prepare(`SELECT id, name FROM users WHERE token = ?`)

  // --- rooms ---
  const insertRoomStmt = sqlite.prepare(
    `INSERT INTO rooms (id, name, session_id, created_at) VALUES (@id, @name, @sessionId, @createdAt)`
  )
  const listRoomsStmt = sqlite.prepare(
    `SELECT id, name, session_id, provider_id, model, created_at FROM rooms ORDER BY created_at ASC`
  )
  const getRoomByIdStmt = sqlite.prepare(
    `SELECT id, name, session_id, provider_id, model, created_at FROM rooms WHERE id = ?`
  )
  const updateRoomSessionIdStmt = sqlite.prepare(`UPDATE rooms SET session_id = ? WHERE id = ?`)
  const updateRoomModelStmt = sqlite.prepare(
    `UPDATE rooms SET provider_id = ?, model = ? WHERE id = ?`
  )
  const clearRoomProviderStmt = sqlite.prepare(
    `UPDATE rooms SET provider_id = NULL, model = NULL WHERE provider_id = ?`
  )

  // --- providers ---
  const insertProviderStmt = sqlite.prepare(
    `INSERT INTO providers (id, name, kind, enabled, models, wire, base_url, api_key, runtime, created_at)
     VALUES (@id, @name, @kind, @enabled, @models, @wire, @baseUrl, @apiKey, @runtime, @createdAt)`
  )
  const listProvidersStmt = sqlite.prepare(`SELECT * FROM providers ORDER BY created_at ASC`)
  const getProviderByIdStmt = sqlite.prepare(`SELECT * FROM providers WHERE id = ?`)
  const deleteProviderStmt = sqlite.prepare(`DELETE FROM providers WHERE id = ?`)
  const countProvidersStmt = sqlite.prepare(`SELECT COUNT(*) AS n FROM providers`)

  // --- messages ---
  const insertMessageStmt = sqlite.prepare(
    `INSERT INTO messages (id, room_id, kind, sender_id, sender_name, text, task_id, created_at)
     VALUES (@id, @roomId, @kind, @senderId, @senderName, @text, @taskId, @createdAt)`
  )
  const listRecentMessagesStmt = sqlite.prepare(
    `SELECT * FROM (
       SELECT id, room_id, kind, sender_id, sender_name, text, task_id, created_at
       FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?
     ) ORDER BY created_at ASC`
  )

  // --- agent_events ---
  const insertAgentEventStmt = sqlite.prepare(
    `INSERT INTO agent_events (id, task_id, room_id, json, created_at) VALUES (@id, @taskId, @roomId, @json, @createdAt)`
  )
  const listAgentEventsStmt = sqlite.prepare(
    `SELECT json FROM agent_events WHERE room_id = ? ORDER BY created_at ASC`
  )

  type UserRow = { id: string; name: string }
  type RoomRow = {
    id: string
    name: string
    session_id: string | null
    provider_id: string | null
    model: string | null
    created_at: number
  }
  type ProviderRow = {
    id: string
    name: string
    kind: string
    enabled: number
    models: string
    wire: string | null
    base_url: string | null
    api_key: string | null
    runtime: string | null
    created_at: number
  }
  type MessageRow = {
    id: string
    room_id: string
    kind: MessageKind
    sender_id: string
    sender_name: string
    text: string
    task_id: string | null
    created_at: number
  }

  function messageRowToChatMessage(row: MessageRow): ChatMessage {
    return {
      id: row.id,
      roomId: row.room_id,
      kind: row.kind,
      senderId: row.sender_id,
      senderName: row.sender_name,
      text: row.text,
      createdAt: row.created_at,
      taskId: row.task_id ?? undefined,
    }
  }

  function roomRowToRoom(row: RoomRow): Room {
    const room: Room = { id: row.id, name: row.name, createdAt: row.created_at }
    if (row.provider_id) room.providerId = row.provider_id
    if (row.model) room.model = row.model
    return room
  }

  function providerRowToStored(row: ProviderRow): StoredProvider {
    let models: string[] = []
    try {
      const parsed = JSON.parse(row.models) as unknown
      if (Array.isArray(parsed)) models = parsed.filter((m): m is string => typeof m === 'string')
    } catch {
      // Corrupt JSON in the models column degrades to "no models" rather than
      // taking the whole provider list down.
    }
    const stored: StoredProvider = {
      id: row.id,
      name: row.name,
      kind: row.kind === 'subscription' ? 'subscription' : 'api',
      enabled: row.enabled !== 0,
      models,
      createdAt: row.created_at,
    }
    if (row.wire === 'anthropic' || row.wire === 'openai') stored.wire = row.wire
    if (row.base_url) stored.baseUrl = row.base_url
    if (row.api_key) stored.apiKey = row.api_key
    if (row.runtime === 'claude-code' || row.runtime === 'codex') stored.runtime = row.runtime
    return stored
  }

  return {
    sqlite,

    createUser(name: string): { user: User; token: string } {
      const id = nanoid()
      const token = nanoid(48)
      insertUserStmt.run({ id, name, token, createdAt: Date.now() })
      return { user: { id, name }, token }
    },

    getUserByToken(token: string): User | null {
      const row = getUserByTokenStmt.get(token) as UserRow | undefined
      return row ? { id: row.id, name: row.name } : null
    },

    createRoom(name: string): Room {
      const id = nanoid()
      const createdAt = Date.now()
      insertRoomStmt.run({ id, name, sessionId: null, createdAt })
      return { id, name, createdAt }
    },

    listRooms(): Room[] {
      const rows = listRoomsStmt.all() as { id: string; name: string; created_at: number }[]
      return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }))
    },

    getRoomById(id: string): (Room & { sessionId: string | null }) | null {
      const row = getRoomByIdStmt.get(id) as RoomRow | undefined
      if (!row) return null
      return { ...roomRowToRoom(row), sessionId: row.session_id }
    },

    updateRoomSessionId(id: string, sessionId: string) {
      updateRoomSessionIdStmt.run(sessionId, id)
    },

    insertMessage(message: ChatMessage) {
      insertMessageStmt.run({
        id: message.id,
        roomId: message.roomId,
        kind: message.kind,
        senderId: message.senderId,
        senderName: message.senderName,
        text: message.text,
        taskId: message.taskId ?? null,
        createdAt: message.createdAt,
      })
    },

    listRecentMessages(roomId: string, limit: number): ChatMessage[] {
      const rows = listRecentMessagesStmt.all(roomId, limit) as MessageRow[]
      return rows.map(messageRowToChatMessage)
    },

    insertAgentEvent(event: AgentEvent, id: string = nanoid()) {
      insertAgentEventStmt.run({
        id,
        taskId: event.taskId,
        roomId: event.roomId,
        json: JSON.stringify(event),
        createdAt: event.createdAt,
      })
    },

    listAgentEvents(roomId: string): AgentEvent[] {
      const rows = listAgentEventsStmt.all(roomId) as { json: string }[]
      return rows.map((r) => JSON.parse(r.json) as AgentEvent)
    },
  }
}
