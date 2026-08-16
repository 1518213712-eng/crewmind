// Room-level capability enablement — which installed skills/MCP servers a
// ROOM has actually switched on, as opposed to merely *installed* on the
// server (see ../skills/store.ts's CapabilityStore for that, server-wide,
// list).
//
// This is the table the 管家询问式能力加载 flow (protocol.ts's
// `capability_prompt`/`capability_resolved` events, 2026-08-16) writes to on
// acceptance, and the table `GET/PUT /api/rooms/:id/capabilities`
// (routes/roomCapabilities.ts) reads/writes directly for the "群设置" path.
// A capability is opt-in per room, forever, until explicitly turned off —
// there is no server-wide "on for everyone" switch here; see
// skills/store.ts's `origin: 'official'` for the closest thing to that
// (official packs are RECOMMENDED, never force-enabled).
//
// ---------------------------------------------------------------------------
// FOR THE BUTLER / TASK-DISPATCH SIDE (consumers of this module)
// ---------------------------------------------------------------------------
// The one function you want is `enabledCapabilitiesForRoom(sqlite, roomId)`
// — a read-only, dependency-free accessor: pass the raw `db.sqlite` handle
// and a room id, get back `{ skillIds, mcpServerIds }`. That IS the set the
// butler auto-attaches to every new task in the room without asking again
// (per the capability_prompt doc comment in protocol.ts: "installed-but-not-
// enabled packs are what trigger the ask"). It does not filter by whether the
// underlying skill/MCP server is still `enabled`/exists in the registry —
// that check belongs where the ids are actually resolved into runtime
// attachments (skills/store.ts's `CapabilityStore.resolveForTask`, which
// already silently drops a disabled/deleted id), so this module never needs
// to import the capability registry at all.
//
// Self-contained lazy-created table, same pattern as ../habits/store.ts.

import type Database from 'better-sqlite3'

export type SqliteDb = Database.Database

/**
 * Matches the inline `kind: 'skill' | 'mcp'` literal used throughout
 * protocol.ts (e.g. the `capability_prompt` AgentEvent and the
 * `PUT /api/rooms/:id/capabilities` body) — not itself a protocol.ts export,
 * so defined locally rather than touching that file for a type alias.
 */
export type CapabilityKind = 'skill' | 'mcp'

interface RoomCapabilityRow {
  room_id: string
  kind: string
  capability_id: string
  enabled_by: string
  created_at: number
}

export interface RoomCapabilities {
  skillIds: string[]
  mcpServerIds: string[]
}

/** One row of the room's enablement table, for an audit/detail view (who enabled what, when). */
export interface RoomCapabilityGrant {
  roomId: string
  kind: CapabilityKind
  capabilityId: string
  /** User id, or a sentinel like 'butler' for an accepted capability_prompt — this store does not validate the value. */
  enabledBy: string
  createdAt: number
}

function rowToGrant(row: RoomCapabilityRow): RoomCapabilityGrant {
  return {
    roomId: row.room_id,
    kind: row.kind === 'mcp' ? 'mcp' : 'skill',
    capabilityId: row.capability_id,
    enabledBy: row.enabled_by,
    createdAt: row.created_at,
  }
}

interface Statements {
  listByRoom: Database.Statement
  get: Database.Statement
  insert: Database.Statement
  remove: Database.Statement
  removeAllForRoom: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS room_capabilities (
      room_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('skill', 'mcp')),
      capability_id TEXT NOT NULL,
      enabled_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, kind, capability_id)
    );
    CREATE INDEX IF NOT EXISTS idx_room_capabilities_room ON room_capabilities (room_id);
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    listByRoom: sqlite.prepare(
      `SELECT * FROM room_capabilities WHERE room_id = ? ORDER BY created_at ASC`,
    ),
    get: sqlite.prepare(
      `SELECT * FROM room_capabilities WHERE room_id = ? AND kind = ? AND capability_id = ?`,
    ),
    // INSERT OR IGNORE: enabling an already-enabled capability is a no-op that
    // keeps the original enabled_by/created_at — re-accepting a capability_prompt
    // for something 群设置 already turned on should not rewrite the audit trail.
    insert: sqlite.prepare(
      `INSERT OR IGNORE INTO room_capabilities (room_id, kind, capability_id, enabled_by, created_at)
       VALUES (@roomId, @kind, @capabilityId, @enabledBy, @createdAt)`,
    ),
    remove: sqlite.prepare(
      `DELETE FROM room_capabilities WHERE room_id = ? AND kind = ? AND capability_id = ?`,
    ),
    removeAllForRoom: sqlite.prepare(`DELETE FROM room_capabilities WHERE room_id = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface SetRoomCapabilityInput {
  roomId: string
  kind: CapabilityKind
  capabilityId: string
  enabled: boolean
  /** User id doing the enabling, or a sentinel like 'butler' for an accepted capability_prompt. Ignored when `enabled: false`. */
  enabledBy: string
}

export interface RoomCapabilityStore {
  /** Everything this room has switched on, split by kind. What the butler auto-attaches without asking again. */
  listForRoom(roomId: string): RoomCapabilities
  /** Every grant row for a room, audit-detail shape (includes enabledBy/createdAt). */
  listGrantsForRoom(roomId: string): RoomCapabilityGrant[]
  /** True when this exact (room, kind, capabilityId) is enabled. */
  isEnabled(roomId: string, kind: CapabilityKind, capabilityId: string): boolean
  /**
   * Enables or disables one capability for the room.
   * - enabled: true  -> insert-if-absent (no-op, keeps original attribution, if already enabled).
   * - enabled: false -> delete-if-present (no-op if not enabled).
   */
  setCapability(input: SetRoomCapabilityInput): void
  /** Drops every row for a room. Called by routes/purge.ts on a full room purge. */
  deleteAllForRoom(roomId: string): void
}

export function createRoomCapabilityStore(sqlite: SqliteDb): RoomCapabilityStore {
  const stmts = statementsFor(sqlite)

  function listGrantsForRoom(roomId: string): RoomCapabilityGrant[] {
    return (stmts.listByRoom.all(roomId) as RoomCapabilityRow[]).map(rowToGrant)
  }

  return {
    listForRoom(roomId) {
      const grants = listGrantsForRoom(roomId)
      const skillIds: string[] = []
      const mcpServerIds: string[] = []
      for (const g of grants) {
        if (g.kind === 'mcp') mcpServerIds.push(g.capabilityId)
        else skillIds.push(g.capabilityId)
      }
      return { skillIds, mcpServerIds }
    },

    listGrantsForRoom,

    isEnabled(roomId, kind, capabilityId) {
      return stmts.get.get(roomId, kind, capabilityId) !== undefined
    },

    setCapability({ roomId, kind, capabilityId, enabled, enabledBy }) {
      if (enabled) {
        stmts.insert.run({ roomId, kind, capabilityId, enabledBy, createdAt: Date.now() })
      } else {
        stmts.remove.run(roomId, kind, capabilityId)
      }
    },

    deleteAllForRoom(roomId) {
      stmts.removeAllForRoom.run(roomId)
    },
  }
}

/**
 * Convenience read-only accessor for callers that don't want to construct a
 * full store — this is the one the butler/task-dispatch side should reach
 * for. Equivalent to `createRoomCapabilityStore(sqlite).listForRoom(roomId)`.
 *
 * Signature: `enabledCapabilitiesForRoom(sqlite: Database.Database, roomId: string): { skillIds: string[]; mcpServerIds: string[] }`
 * — pass `db.sqlite` (the same handle every other store module in this
 * server takes), get back the room's currently-enabled capability ids split
 * by kind. Never throws; an unknown roomId simply yields `{ skillIds: [],
 * mcpServerIds: [] }` (empty result, same as a room that exists but has
 * enabled nothing).
 */
export function enabledCapabilitiesForRoom(sqlite: SqliteDb, roomId: string): RoomCapabilities {
  return createRoomCapabilityStore(sqlite).listForRoom(roomId)
}
