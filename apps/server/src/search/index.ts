// Unified search — messages, tasks, files, and group knowledge in one index.
//
// STORAGE DECISION: this module owns its own tables inside the shared
// `db.sqlite` handle (same self-contained pattern as preview/versionStore.ts).
// It does not touch db.ts and does not add columns to any table another
// module owns.
//
// INDEXING STRATEGY (read this before "fixing" staleness):
//   - Full rebuild once at server startup (see routes/search.ts). Self-hosted
//     data volumes are small, so a synchronous full scan on boot is simple
//     and reliable — no separate migration/backfill machinery needed.
//   - After boot, nothing hooks the write paths that create messages, tasks,
//     files, or knowledge edits — those live in modules this feature does not
//     own (agent/manager.ts, files.ts, knowledge/store.ts, ...) and are being
//     worked on by other agents in parallel. Hooking them would mean editing
//     files outside this module's ownership.
//   - Instead, `search()` lazily refreshes any room whose index is more than
//     REFRESH_INTERVAL_MS stale, right before running the query. Worst case a
//     search is up to ~60s behind the latest write for a room nobody has
//     searched in a while; the moment someone searches, that room's index is
//     rebuilt on the spot. This trades a little staleness for zero coupling
//     to other modules' write paths.
//
// FTS5 / trigram NOTES:
//   - `better-sqlite3` on this machine ships FTS5 with the trigram tokenizer
//     compiled in (verified locally). If it isn't available in some other
//     deployment, `detectFts5()` catches the CREATE VIRTUAL TABLE failure and
//     the module falls back to a plain table searched with LIKE — slower and
//     not relevance-ranked, but never broken.
//   - The trigram tokenizer needs at least 3 characters to form a single
//     trigram token. A MATCH query shorter than that (very common for
//     2-character Chinese words like "方案" or "预算") silently returns zero
//     rows — not a bug, just how trigram works. To keep short queries useful,
//     `search()` uses a LIKE fallback (against the same table) whenever the
//     query has fewer than 3 code points, FTS5 or not.

import type Database from 'better-sqlite3'
import { isTaskEvent, type AgentEvent } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'
import { listWorkspaceFiles, roomWorkspaceDir } from '../files'
import { readRoomKnowledge } from '../knowledge/store'

export type SearchKind = 'message' | 'task' | 'file' | 'knowledge' | 'room' | 'member'

export const SEARCH_KINDS: SearchKind[] = ['message', 'task', 'file', 'knowledge', 'room', 'member']

export interface SearchHit {
  kind: SearchKind
  roomId: string
  roomName: string
  /**
   * Message id / task id / workspace-relative file path / fixed 'CREWMIND.md'
   * / room id (kind 'room') / member id — a user id or agent-member id (kind
   * 'member').
   */
  refId: string
  title: string
  /**
   * Highlighted excerpt. The matched span is wrapped between the sentinel
   * characters `HL_START` (U+0001) and `HL_END` (U+0002) — split on these
   * and render the middle segment as a highlight; never inject the string as
   * HTML (body/title text is user- or agent-authored).
   */
  snippet: string
  createdAt: number
  /**
   * kind 'member' only: whether the match is a human account or a hired
   * agent colleague. `roomId`/`roomName` on a member hit are the room where
   * the requester and this member are both present — that's the room the hit
   * should navigate to. A member in several shared rooms produces one hit per
   * room, since "where do I find them" is exactly what this kind answers.
   */
  memberType?: 'user' | 'agent'
}

export interface SearchOptions {
  kind?: SearchKind
  /** Restrict to one room. Omit to search every room the caller belongs to. */
  roomId?: string
  limit?: number
}

/** Sentinel highlight boundaries — see `SearchHit.snippet` doc above. */
export const HL_START = '\u0001'
export const HL_END = '\u0002'

const REFRESH_INTERVAL_MS = 60_000
const DEFAULT_LIMIT = 30
const MAX_LIMIT = 200

type SqliteDb = Db['sqlite']

// ===========================================================================
// FTS5 availability probe
// ===========================================================================

let ftsAvailableCache: boolean | null = null

function detectFts5(sqlite: SqliteDb): boolean {
  if (ftsAvailableCache !== null) return ftsAvailableCache
  try {
    sqlite.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS __crewmind_search_fts5_probe USING fts5(x, tokenize='trigram')`)
    sqlite.exec(`DROP TABLE IF EXISTS __crewmind_search_fts5_probe`)
    ftsAvailableCache = true
  } catch {
    ftsAvailableCache = false
  }
  return ftsAvailableCache
}

/** Table name actually backing the index, chosen once per process. */
function tableName(sqlite: SqliteDb): string {
  return detectFts5(sqlite) ? 'search_fts' : 'search_plain'
}

// ===========================================================================
// Schema
// ===========================================================================

let schemaReady = false

function ensureSchema(sqlite: SqliteDb): void {
  if (schemaReady) return
  if (detectFts5(sqlite)) {
    sqlite.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        kind UNINDEXED,
        room_id UNINDEXED,
        room_name UNINDEXED,
        ref_id UNINDEXED,
        title,
        body,
        created_at UNINDEXED,
        tokenize='trigram'
      );
    `)
  } else {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS search_plain (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        room_id TEXT NOT NULL,
        room_name TEXT NOT NULL,
        ref_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_search_plain_room ON search_plain (room_id);
    `)
  }
  schemaReady = true
}

interface Statements {
  deleteRoom: Database.Statement
  insert: Database.Statement
}

let statementsCache: Statements | null = null

function statementsFor(sqlite: SqliteDb): Statements {
  ensureSchema(sqlite)
  if (statementsCache) return statementsCache
  const table = tableName(sqlite)
  statementsCache = {
    deleteRoom: sqlite.prepare(`DELETE FROM ${table} WHERE room_id = ?`),
    insert: sqlite.prepare(
      `INSERT INTO ${table} (kind, room_id, room_name, ref_id, title, body, created_at)
       VALUES (@kind, @roomId, @roomName, @refId, @title, @body, @createdAt)`,
    ),
  }
  return statementsCache
}

// ===========================================================================
// Indexing — one room at a time, full delete + re-insert (see module doc)
// ===========================================================================

interface RoomRow {
  id: string
  name: string
}

function listAllRoomRows(sqlite: SqliteDb): RoomRow[] {
  return sqlite.prepare(`SELECT id, name FROM rooms`).all() as RoomRow[]
}

function roomNameOf(sqlite: SqliteDb, roomId: string): string {
  const row = sqlite.prepare(`SELECT name FROM rooms WHERE id = ?`).get(roomId) as { name: string } | undefined
  return row?.name ?? roomId
}

function indexMessages(sqlite: SqliteDb, roomId: string, roomName: string, insert: Database.Statement): number {
  // Recalled messages are excluded outright: their content must never reach a
  // client again through ANY exit, and a search hit on the original text would
  // be exactly that. (Live recalls also purge the row immediately via
  // removeMessageFromIndex below — this filter keeps rebuilds consistent.)
  const rows = sqlite
    .prepare(`SELECT id, sender_name, text, created_at FROM messages WHERE room_id = ? AND recalled_at IS NULL`)
    .all(roomId) as { id: string; sender_name: string; text: string; created_at: number }[]
  for (const row of rows) {
    insert.run({
      kind: 'message',
      roomId,
      roomName,
      refId: row.id,
      title: row.sender_name,
      body: row.text,
      createdAt: row.created_at,
    })
  }
  return rows.length
}

/**
 * Tasks live as a scattered pair of events in agent_events — `task_started`
 * (carries the prompt) and `task_done` (carries the result text). They are
 * folded into ONE search row per taskId so a search for either the ask or the
 * outcome finds the same task.
 */
function indexTasks(sqlite: SqliteDb, roomId: string, roomName: string, insert: Database.Statement): number {
  const rows = sqlite.prepare(`SELECT json FROM agent_events WHERE room_id = ?`).all(roomId) as { json: string }[]
  const tasks = new Map<string, { prompt?: string; resultText?: string; createdAt: number }>()
  for (const row of rows) {
    let event: AgentEvent
    try {
      event = JSON.parse(row.json) as AgentEvent
    } catch {
      continue
    }
    if (!isTaskEvent(event)) continue
    if (event.type === 'task_started') {
      const existing = tasks.get(event.taskId) ?? { createdAt: event.createdAt }
      existing.prompt = event.prompt
      existing.createdAt = event.createdAt
      tasks.set(event.taskId, existing)
    } else if (event.type === 'task_done') {
      const existing = tasks.get(event.taskId) ?? { createdAt: event.createdAt }
      existing.resultText = event.resultText
      tasks.set(event.taskId, existing)
    }
  }
  let count = 0
  for (const [taskId, t] of tasks) {
    if (!t.prompt && !t.resultText) continue
    insert.run({
      kind: 'task',
      roomId,
      roomName,
      refId: taskId,
      title: t.prompt ?? '(未命名任务)',
      body: t.resultText ?? '',
      createdAt: t.createdAt,
    })
    count++
  }
  return count
}

function indexFiles(workspacesDir: string, roomId: string, roomName: string, insert: Database.Statement): number {
  const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)
  let files: ReturnType<typeof listWorkspaceFiles>
  try {
    files = listWorkspaceFiles(workspaceDir, roomId)
  } catch {
    return 0
  }
  for (const f of files) {
    insert.run({
      kind: 'file',
      roomId,
      roomName,
      refId: f.relPath,
      title: f.name,
      body: `${f.name} ${f.relPath}`,
      createdAt: f.mtime,
    })
  }
  return files.length
}

function indexKnowledge(workspacesDir: string, roomId: string, roomName: string, insert: Database.Statement): number {
  const knowledge = readRoomKnowledge(workspacesDir, roomId)
  if (!knowledge.content.trim()) return 0
  insert.run({
    kind: 'knowledge',
    roomId,
    roomName,
    refId: 'CREWMIND.md',
    title: '群知识',
    body: knowledge.content,
    createdAt: knowledge.updatedAt || Date.now(),
  })
  return 1
}

/** In-memory "when was this room last (re)indexed" — drives the lazy refresh. Reset on process restart, which is fine: reindexAll() already covers boot. */
const lastIndexedAt = new Map<string, number>()

/** Rebuilds the index for exactly one room: delete-then-reinsert, in a transaction so readers never see a half-populated room. */
export function reindexRoom(db: Db, workspacesDir: string, roomId: string): void {
  const sqlite = db.sqlite
  const { deleteRoom, insert } = statementsFor(sqlite)
  const roomName = roomNameOf(sqlite, roomId)
  const tx = sqlite.transaction(() => {
    deleteRoom.run(roomId)
    indexMessages(sqlite, roomId, roomName, insert)
    indexTasks(sqlite, roomId, roomName, insert)
    indexFiles(workspacesDir, roomId, roomName, insert)
    indexKnowledge(workspacesDir, roomId, roomName, insert)
  })
  tx()
  lastIndexedAt.set(roomId, Date.now())
}

/**
 * Removes every indexed row for a room outright, with no reinsert — unlike
 * {@link reindexRoom}, which deletes-then-rebuilds. Used by routes/purge.ts
 * when the room itself is being destroyed, so there is nothing left to
 * rebuild from. Idempotent; safe to call on a room that was never indexed.
 */
export function removeRoomFromIndex(db: Db, roomId: string): void {
  const sqlite = db.sqlite
  const { deleteRoom } = statementsFor(sqlite)
  deleteRoom.run(roomId)
  lastIndexedAt.delete(roomId)
}

/** Full rebuild of every room. Meant to run once at server startup. Returns the total row count indexed, for the boot log. */
export function reindexAll(db: Db, workspacesDir: string): number {
  const sqlite = db.sqlite
  ensureSchema(sqlite)
  const rooms = listAllRoomRows(sqlite)
  for (const room of rooms) reindexRoom(db, workspacesDir, room.id)
  const table = tableName(sqlite)
  const row = sqlite.prepare(`SELECT COUNT(*) as n FROM ${table}`).get() as { n: number }
  return row.n
}

/**
 * Drops one message from the index immediately. Called when a message is
 * recalled (wsHub.ts): the lazy per-room refresh can lag up to
 * REFRESH_INTERVAL_MS, and during that window a search would still surface the
 * recalled original — this closes that window. Idempotent; a message that was
 * never indexed (or a room never searched) is a harmless zero-row delete.
 */
export function removeMessageFromIndex(db: Db, roomId: string, messageId: string): void {
  const sqlite = db.sqlite
  ensureSchema(sqlite)
  const table = tableName(sqlite)
  try {
    sqlite
      .prepare(`DELETE FROM ${table} WHERE kind = 'message' AND room_id = ? AND ref_id = ?`)
      .run(roomId, messageId)
  } catch (err) {
    console.error(`[search] failed to purge recalled message ${messageId} from the index:`, err)
  }
}

/**
 * Refreshes one message's indexed text immediately after an edit (Wave B,
 * wsHub.ts edit_message). Same staleness reasoning as removeMessageFromIndex
 * right above: the lazy per-room refresh can lag up to REFRESH_INTERVAL_MS,
 * and during that window a search must not keep matching the pre-edit
 * wording, nor miss the new one. Implemented as delete-then-reinsert — this
 * table is written that way everywhere else (indexMessages/reindexRoom), so
 * there is no separate UPDATE code path to keep in sync with the schema.
 * Idempotent-ish: a message that was never indexed just gets a fresh insert
 * with no matching delete (same as a brand new message would).
 */
export function updateMessageInIndex(
  db: Db,
  roomId: string,
  messageId: string,
  senderName: string,
  text: string,
  createdAt: number,
): void {
  const sqlite = db.sqlite
  ensureSchema(sqlite)
  const table = tableName(sqlite)
  try {
    sqlite
      .prepare(`DELETE FROM ${table} WHERE kind = 'message' AND room_id = ? AND ref_id = ?`)
      .run(roomId, messageId)
    const { insert } = statementsFor(sqlite)
    insert.run({
      kind: 'message',
      roomId,
      roomName: roomNameOf(sqlite, roomId),
      refId: messageId,
      title: senderName,
      body: text,
      createdAt,
    })
  } catch (err) {
    console.error(`[search] failed to refresh edited message ${messageId} in the index:`, err)
  }
}

function maybeRefreshRoom(db: Db, workspacesDir: string, roomId: string): void {
  const last = lastIndexedAt.get(roomId) ?? 0
  if (Date.now() - last > REFRESH_INTERVAL_MS) {
    reindexRoom(db, workspacesDir, roomId)
  }
}

// ===========================================================================
// Query
// ===========================================================================

interface FtsRow {
  kind: SearchKind
  room_id: string
  room_name: string
  ref_id: string
  title: string
  body: string
  created_at: number
  snip: string
}

interface PlainRow {
  kind: SearchKind
  room_id: string
  room_name: string
  ref_id: string
  title: string
  body: string
  created_at: number
}

function codePointLength(s: string): number {
  return Array.from(s).length
}

/** Wraps a raw user query as a single FTS5 phrase literal so operators/punctuation in the query (OR, NOT, *, ", ...) can never be parsed as FTS5 query syntax. */
function quoteFtsPhrase(q: string): string {
  return `"${q.replace(/"/g, '""')}"`
}

/** Escapes SQL LIKE wildcards in user input so a literal `%` or `_` in the query doesn't act as one. */
function escapeLikeParam(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`)
}

/** Best-effort highlight for the LIKE fallback path, where FTS5's snippet() has no match context to bracket. */
function manualSnippet(text: string, query: string, context = 20): string {
  const body = text || ''
  const idx = body.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) {
    return body.length > 60 ? `${body.slice(0, 60)}…` : body
  }
  const start = Math.max(0, idx - context)
  const end = Math.min(body.length, idx + query.length + context)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < body.length ? '…' : ''
  return (
    prefix +
    body.slice(start, idx) +
    HL_START +
    body.slice(idx, idx + query.length) +
    HL_END +
    body.slice(idx + query.length, end) +
    suffix
  )
}

// ===========================================================================
// Rooms & members — deliberately NOT in the FTS index (see module doc: "rooms
// / users / agent_members 表量小"). These three tables are tiny even for a
// large team, so every search just LIKEs them live instead of paying for
// index upkeep on write paths this module doesn't own (room rename, member
// add/remove, agent hire/archive all live elsewhere).
// ===========================================================================

interface RoomHitRow {
  id: string
  name: string
  created_at: number
}

/** Rooms whose NAME matches, restricted to rooms the requester can see. */
function searchRoomHits(sqlite: SqliteDb, memberRoomIds: string[], query: string, limit: number): SearchHit[] {
  if (limit <= 0) return []
  const placeholders = memberRoomIds.map(() => '?').join(',')
  const likeParam = `%${escapeLikeParam(query)}%`
  let rows: RoomHitRow[]
  try {
    rows = sqlite
      .prepare(
        `SELECT id, name, created_at FROM rooms
         WHERE archived_at IS NULL AND id IN (${placeholders}) AND name LIKE ? ESCAPE '\\'
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...memberRoomIds, likeParam, limit) as RoomHitRow[]
  } catch (err) {
    console.error('[search] room lookup failed:', err)
    return []
  }
  return rows.map((row) => ({
    kind: 'room' as const,
    roomId: row.id,
    roomName: row.name,
    refId: row.id,
    title: row.name,
    snippet: manualSnippet(row.name, query),
    createdAt: row.created_at,
  }))
}

interface UserMemberHitRow {
  user_id: string
  user_name: string
  room_id: string
  room_name: string
  added_at: number
}

interface AgentMemberHitRow {
  agent_id: string
  agent_name: string
  room_id: string
  room_name: string
  created_at: number
}

/**
 * Human members and agent colleagues whose NAME matches, one hit per (member,
 * shared room) pair — "shared" meaning the requester is also a member of that
 * room, which is what keeps this from leaking who's in rooms the requester
 * cannot see. Agent hits are restricted to `status = 'active'`: an archived
 * colleague isn't addressable any more, so surfacing it as a search result
 * would just be a dead end.
 */
function searchMemberHits(sqlite: SqliteDb, memberRoomIds: string[], query: string, limit: number): SearchHit[] {
  if (limit <= 0) return []
  const placeholders = memberRoomIds.map(() => '?').join(',')
  const likeParam = `%${escapeLikeParam(query)}%`

  let userRows: UserMemberHitRow[] = []
  try {
    userRows = sqlite
      .prepare(
        `SELECT u.id as user_id, u.name as user_name, rm.room_id as room_id, r.name as room_name, rm.added_at as added_at
         FROM room_members rm
         JOIN users u ON u.id = rm.user_id
         JOIN rooms r ON r.id = rm.room_id
         WHERE rm.room_id IN (${placeholders}) AND r.archived_at IS NULL AND u.name LIKE ? ESCAPE '\\'
         ORDER BY rm.added_at DESC
         LIMIT ?`,
      )
      .all(...memberRoomIds, likeParam, limit) as UserMemberHitRow[]
  } catch (err) {
    console.error('[search] user member lookup failed:', err)
  }

  let agentRows: AgentMemberHitRow[] = []
  try {
    agentRows = sqlite
      .prepare(
        `SELECT am.id as agent_id, am.name as agent_name, am.room_id as room_id, r.name as room_name, am.created_at as created_at
         FROM agent_members am
         JOIN rooms r ON r.id = am.room_id
         WHERE am.room_id IN (${placeholders}) AND r.archived_at IS NULL AND am.status = 'active' AND am.name LIKE ? ESCAPE '\\'
         ORDER BY am.created_at DESC
         LIMIT ?`,
      )
      .all(...memberRoomIds, likeParam, limit) as AgentMemberHitRow[]
  } catch (err) {
    // agent_members may not exist yet in a database that hasn't booted the
    // agents module at all (e.g. a narrowly-scoped test) — that's a normal
    // "no agent hits" state, not a failure worth logging as an error.
    if (!(err instanceof Error && /no such table/i.test(err.message))) {
      console.error('[search] agent member lookup failed:', err)
    }
  }

  const hits: SearchHit[] = [
    ...userRows.map((row) => ({
      kind: 'member' as const,
      roomId: row.room_id,
      roomName: row.room_name,
      refId: row.user_id,
      title: row.user_name,
      snippet: manualSnippet(row.user_name, query),
      createdAt: row.added_at,
      memberType: 'user' as const,
    })),
    ...agentRows.map((row) => ({
      kind: 'member' as const,
      roomId: row.room_id,
      roomName: row.room_name,
      refId: row.agent_id,
      title: row.agent_name,
      snippet: manualSnippet(row.agent_name, query),
      createdAt: row.created_at,
      memberType: 'agent' as const,
    })),
  ]
  hits.sort((a, b) => b.createdAt - a.createdAt)
  return hits.slice(0, limit)
}

/**
 * Searches messages, tasks, files, group knowledge, room names, and member
 * (human + agent) names across every room `userId` belongs to (or just
 * `opts.roomId`, if given AND the user is actually a member — otherwise that
 * room contributes nothing, silently, same "don't confirm what you can't see"
 * posture as the rest of the API).
 */
export function search(db: Db, workspacesDir: string, userId: string, rawQuery: string, opts: SearchOptions = {}): SearchHit[] {
  const query = rawQuery.trim()
  if (!query) return []

  const sqlite = db.sqlite
  ensureSchema(sqlite)

  let memberRoomIds: string[]
  if (opts.roomId) {
    memberRoomIds = db.isRoomMember(opts.roomId, userId) ? [opts.roomId] : []
  } else {
    memberRoomIds = db.listRoomsForUser(userId).map((r) => r.id)
  }
  if (memberRoomIds.length === 0) return []

  // Lazy refresh — see module doc for why this isn't a write-path hook.
  for (const roomId of memberRoomIds) maybeRefreshRoom(db, workspacesDir, roomId)

  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1), MAX_LIMIT)

  const wantsIndexed = !opts.kind || (opts.kind !== 'room' && opts.kind !== 'member')
  const wantsRooms = !opts.kind || opts.kind === 'room'
  const wantsMembers = !opts.kind || opts.kind === 'member'

  // An unfiltered ("all kinds") search gives rooms/members a small budget
  // each so a room- or person-name match surfaces without crowding out
  // message/task/file/knowledge results, which are usually what a query is
  // actually after. A kind-filtered search (`?kind=room` / `?kind=member`)
  // gets the caller's full limit — there's nothing else competing for it.
  const extraLimit = opts.kind ? limit : Math.min(5, limit)
  const roomHits = wantsRooms ? searchRoomHits(sqlite, memberRoomIds, query, extraLimit) : []
  const memberHits = wantsMembers ? searchMemberHits(sqlite, memberRoomIds, query, extraLimit) : []

  if (!wantsIndexed) {
    return [...roomHits, ...memberHits].slice(0, limit)
  }

  const remaining = Math.max(limit - roomHits.length - memberHits.length, 0)
  const table = tableName(sqlite)
  const useFts = table === 'search_fts' && codePointLength(query) >= 3

  const roomPlaceholders = memberRoomIds.map(() => '?').join(',')
  // opts.kind is guaranteed to be one of the four indexed kinds here (room /
  // member already returned above), so this only ever filters the FTS table.
  const kindClause = opts.kind ? ' AND kind = ?' : ''

  let indexedHits: SearchHit[]
  if (useFts) {
    const sql = `
      SELECT kind, room_id, room_name, ref_id, title, body, created_at,
             snippet(${table}, -1, ?, ?, '…', 12) as snip
      FROM ${table}
      WHERE ${table} MATCH ?
        AND room_id IN (${roomPlaceholders})
        ${kindClause}
      ORDER BY rank, created_at DESC
      LIMIT ?
    `
    const params: unknown[] = [HL_START, HL_END, quoteFtsPhrase(query), ...memberRoomIds]
    if (opts.kind) params.push(opts.kind)
    params.push(remaining)
    const rows = sqlite.prepare(sql).all(...params) as FtsRow[]
    indexedHits = rows.map((row) => ({
      kind: row.kind,
      roomId: row.room_id,
      roomName: row.room_name,
      refId: row.ref_id,
      title: row.title,
      snippet: row.snip,
      createdAt: row.created_at,
    }))
  } else {
    // LIKE fallback: FTS5 unavailable, OR the query is too short for a
    // trigram token to exist (see module doc). Works against either backing
    // table.
    const likeParam = `%${escapeLikeParam(query)}%`
    const sql = `
      SELECT kind, room_id, room_name, ref_id, title, body, created_at
      FROM ${table}
      WHERE (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')
        AND room_id IN (${roomPlaceholders})
        ${kindClause}
      ORDER BY created_at DESC
      LIMIT ?
    `
    const params: unknown[] = [likeParam, likeParam, ...memberRoomIds]
    if (opts.kind) params.push(opts.kind)
    params.push(remaining)
    const rows = sqlite.prepare(sql).all(...params) as PlainRow[]
    indexedHits = rows.map((row) => ({
      kind: row.kind,
      roomId: row.room_id,
      roomName: row.room_name,
      refId: row.ref_id,
      title: row.title,
      snippet: manualSnippet(row.body || row.title, query),
      createdAt: row.created_at,
    }))
  }

  return [...roomHits, ...memberHits, ...indexedHits]
}
