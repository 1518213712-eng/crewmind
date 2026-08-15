// Task-thread persistence. Self-contained (does NOT touch db.ts): the tables
// are created lazily here, mirroring ../preview/versionStore.ts and
// ../usage/store.ts, so this feature ships without editing the shared schema
// file other agents are working against.
//
// SESSIONS MOVED OUT OF THIS TABLE. `agent_tasks.session_key` used to hold one
// session id per TASK, back when every `@agent` mention spawned a throwaway
// agent instance. Agents are now persistent hires, so the session hangs off the
// agent (`agent_members.session_key`, see ../agents/store.ts) and every task
// assigned to a colleague resumes that colleague's one conversation — which is
// the entire mechanism behind "this agent remembers what it did last week".
//
// The column survives only so old databases still open. `discardLegacySessions`
// clears it once at boot: those ids belong to conversations nobody will ever
// resume (they were per-task and their tasks are finished), and leaving them in
// place would invite exactly the wrong kind of resume attempt later.

import type Database from 'better-sqlite3'
import type { TaskStatus, TaskSummary } from '../../../../packages/shared/src/protocol'

/** Just the raw better-sqlite3 handle — `db.sqlite`. Kept structural so tests can pass their own. */
export type SqliteDb = Database.Database

export interface TaskRow {
  taskId: string
  roomId: string
  status: TaskStatus
  prompt: string
  requestedBy: string
  requestedById: string
  model: string
  providerId?: string
  createdAt: number
  /** Which hired agent owns this task. Absent only on legacy rows. */
  agentMemberId?: string
  agentName?: string
}

interface RawTaskRow {
  task_id: string
  room_id: string
  status: string
  prompt: string
  requested_by: string
  requested_by_id: string
  model: string
  provider_id: string | null
  session_key: string | null
  agent_member_id: string | null
  agent_name: string | null
  created_at: number
  updated_at: number
}

const TASK_STATUSES: TaskStatus[] = ['queued', 'running', 'done', 'error', 'cancelled']

function toStatus(raw: string): TaskStatus {
  return (TASK_STATUSES as string[]).includes(raw) ? (raw as TaskStatus) : 'error'
}

function rowToSummary(row: RawTaskRow): TaskSummary {
  const summary: TaskSummary = {
    taskId: row.task_id,
    roomId: row.room_id,
    status: toStatus(row.status),
    prompt: row.prompt,
    requestedBy: row.requested_by,
    requestedById: row.requested_by_id,
    model: row.model,
    createdAt: row.created_at,
  }
  if (row.provider_id) summary.providerId = row.provider_id
  if (row.agent_member_id) summary.agentMemberId = row.agent_member_id
  if (row.agent_name) summary.agentName = row.agent_name
  return summary
}

interface Statements {
  upsert: Database.Statement
  setStatus: Database.Statement
  setPrompt: Database.Statement
  listRoom: Database.Statement
  lastTaskByAgent: Database.Statement
  sweep: Database.Statement
  countLegacySessions: Database.Statement
  clearLegacySessions: Database.Statement
  insertThreadMessage: Database.Statement
  listThreadMessageIds: Database.Statement
  threadIdOf: Database.Statement
  getCursor: Database.Statement
  setCursor: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS agent_tasks (
      task_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      status TEXT NOT NULL,
      prompt TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      requested_by_id TEXT NOT NULL,
      model TEXT NOT NULL,
      provider_id TEXT,
      session_key TEXT,
      agent_member_id TEXT,
      agent_name TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_tasks_room_created ON agent_tasks (room_id, created_at);

    -- Which chat messages were addressed to a task thread rather than the main
    -- flow. ChatMessage.threadId has no column in the shared messages table
    -- yet (db.ts is owned elsewhere), so the association is recorded here; the
    -- chat-context builder uses it to keep thread chatter out of the
    -- background it injects into new tasks.
    CREATE TABLE IF NOT EXISTS agent_thread_messages (
      message_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_thread_messages_room ON agent_thread_messages (room_id, created_at);

    -- High-water mark of the main chat flow, per room: everything at or before
    -- this point has already been handed to some task as background context.
    CREATE TABLE IF NOT EXISTS agent_context_cursor (
      room_id TEXT PRIMARY KEY,
      cursor_at INTEGER NOT NULL,
      cursor_id TEXT NOT NULL
    );
  `)

  // Additive migration for databases created before tasks belonged to a hired
  // agent. SQLite has no `ADD COLUMN IF NOT EXISTS`, so the columns are probed
  // first; this is a no-op on every boot after the first.
  const columns = sqlite.prepare(`PRAGMA table_info(agent_tasks)`).all() as { name: string }[]
  const has = (name: string) => columns.some((c) => c.name === name)
  if (!has('agent_member_id')) sqlite.exec(`ALTER TABLE agent_tasks ADD COLUMN agent_member_id TEXT`)
  if (!has('agent_name')) sqlite.exec(`ALTER TABLE agent_tasks ADD COLUMN agent_name TEXT`)

  // Only now, once the column is guaranteed to exist on pre-existing tables
  // too. Creating it alongside the table above would fail on any database that
  // predates hired agents, because CREATE TABLE IF NOT EXISTS is a no-op there
  // and the ALTER had not run yet.
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_agent_tasks_agent ON agent_tasks (agent_member_id, created_at)`)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)

  const stmts: Statements = {
    upsert: sqlite.prepare(
      `INSERT INTO agent_tasks
         (task_id, room_id, status, prompt, requested_by, requested_by_id, model, provider_id,
          agent_member_id, agent_name, created_at, updated_at)
       VALUES
         (@taskId, @roomId, @status, @prompt, @requestedBy, @requestedById, @model, @providerId,
          @agentMemberId, @agentName, @createdAt, @updatedAt)
       ON CONFLICT(task_id) DO UPDATE SET
         status = excluded.status,
         prompt = excluded.prompt,
         requested_by = excluded.requested_by,
         requested_by_id = excluded.requested_by_id,
         model = excluded.model,
         provider_id = excluded.provider_id,
         agent_member_id = excluded.agent_member_id,
         agent_name = excluded.agent_name,
         updated_at = excluded.updated_at`,
    ),
    setStatus: sqlite.prepare(`UPDATE agent_tasks SET status = ?, updated_at = ? WHERE task_id = ?`),
    setPrompt: sqlite.prepare(`UPDATE agent_tasks SET prompt = ?, updated_at = ? WHERE task_id = ?`),
    countLegacySessions: sqlite.prepare(
      `SELECT COUNT(*) AS n FROM agent_tasks WHERE session_key IS NOT NULL`,
    ),
    clearLegacySessions: sqlite.prepare(`UPDATE agent_tasks SET session_key = NULL WHERE session_key IS NOT NULL`),
    listRoom: sqlite.prepare(
      `SELECT * FROM (
         SELECT * FROM agent_tasks WHERE room_id = ? ORDER BY created_at DESC LIMIT ?
       ) ORDER BY created_at ASC`,
    ),
    // "Who did we hand something to most recently", per colleague. The butler's
    // reuse rule uses it to break ties between several idle colleagues: the one
    // the room used last is the one whose memory is most likely to be relevant.
    // `updated_at` rather than `created_at` because a thread that was still
    // being talked to yesterday is more recent than one merely opened first.
    lastTaskByAgent: sqlite.prepare(
      `SELECT agent_member_id AS agent_member_id, MAX(updated_at) AS last_at
         FROM agent_tasks
        WHERE room_id = ? AND agent_member_id IS NOT NULL
        GROUP BY agent_member_id`,
    ),
    // Nothing survives a restart: no agent process is still attached to a row
    // that claims to be running, and no in-memory queue exists to admit a
    // queued one. Both are closed out as cancelled so `room_tasks` never shows
    // a ghost that can't be cancelled or resumed.
    sweep: sqlite.prepare(
      `UPDATE agent_tasks SET status = 'cancelled', updated_at = ? WHERE status IN ('running', 'queued')`,
    ),
    insertThreadMessage: sqlite.prepare(
      `INSERT OR REPLACE INTO agent_thread_messages (message_id, task_id, room_id, created_at)
       VALUES (@messageId, @taskId, @roomId, @createdAt)`,
    ),
    listThreadMessageIds: sqlite.prepare(
      `SELECT message_id FROM agent_thread_messages WHERE room_id = ? AND created_at >= ?`,
    ),
    threadIdOf: sqlite.prepare(`SELECT task_id FROM agent_thread_messages WHERE message_id = ?`),
    getCursor: sqlite.prepare(`SELECT cursor_at, cursor_id FROM agent_context_cursor WHERE room_id = ?`),
    setCursor: sqlite.prepare(
      `INSERT INTO agent_context_cursor (room_id, cursor_at, cursor_id) VALUES (@roomId, @cursorAt, @cursorId)
       ON CONFLICT(room_id) DO UPDATE SET cursor_at = excluded.cursor_at, cursor_id = excluded.cursor_id`,
    ),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface ContextCursor {
  cursorAt: number
  cursorId: string
}

export interface TaskStore {
  upsertTask(row: TaskRow): void
  setStatus(taskId: string, status: TaskStatus): void
  setPrompt(taskId: string, prompt: string): void
  listRoomTasks(roomId: string, limit?: number): TaskSummary[]
  /** agentMemberId -> when that colleague was last given (or last worked on) something. */
  lastTaskAtByAgent(roomId: string): Map<string, number>
  /** Closes out rows left `running`/`queued` by a previous process. Call once at boot. */
  sweepStale(): void
  /**
   * Drops the per-task session ids left by the pre-agent-member design and
   * returns how many were discarded, so the caller can say so in the boot log.
   * Sessions belong to agents now; see the note at the top of this file.
   */
  discardLegacySessions(): number
  markThreadMessage(messageId: string, taskId: string, roomId: string, createdAt: number): void
  /** Message ids in `roomId` that belong to a task thread, from `sinceMs` onward. */
  threadMessageIds(roomId: string, sinceMs: number): Set<string>
  threadIdOfMessage(messageId: string): string | null
  getContextCursor(roomId: string): ContextCursor | null
  setContextCursor(roomId: string, cursor: ContextCursor): void
}

export function createTaskStore(sqlite: SqliteDb): TaskStore {
  const stmts = statementsFor(sqlite)

  return {
    upsertTask(row) {
      const now = Date.now()
      stmts.upsert.run({
        taskId: row.taskId,
        roomId: row.roomId,
        status: row.status,
        prompt: row.prompt,
        requestedBy: row.requestedBy,
        requestedById: row.requestedById,
        model: row.model,
        providerId: row.providerId ?? null,
        agentMemberId: row.agentMemberId ?? null,
        agentName: row.agentName ?? null,
        createdAt: row.createdAt,
        updatedAt: now,
      })
    },

    setStatus(taskId, status) {
      stmts.setStatus.run(status, Date.now(), taskId)
    },

    setPrompt(taskId, prompt) {
      stmts.setPrompt.run(prompt, Date.now(), taskId)
    },

    listRoomTasks(roomId, limit = 50) {
      const rows = stmts.listRoom.all(roomId, limit) as RawTaskRow[]
      return rows.map(rowToSummary)
    },

    lastTaskAtByAgent(roomId) {
      const rows = stmts.lastTaskByAgent.all(roomId) as { agent_member_id: string; last_at: number }[]
      const map = new Map<string, number>()
      for (const row of rows) {
        if (row.agent_member_id) map.set(row.agent_member_id, row.last_at ?? 0)
      }
      return map
    },

    sweepStale() {
      stmts.sweep.run(Date.now())
    },

    discardLegacySessions() {
      const row = stmts.countLegacySessions.get() as { n: number } | undefined
      const count = row?.n ?? 0
      if (count > 0) stmts.clearLegacySessions.run()
      return count
    },

    markThreadMessage(messageId, taskId, roomId, createdAt) {
      stmts.insertThreadMessage.run({ messageId, taskId, roomId, createdAt })
    },

    threadMessageIds(roomId, sinceMs) {
      const rows = stmts.listThreadMessageIds.all(roomId, sinceMs) as { message_id: string }[]
      return new Set(rows.map((r) => r.message_id))
    },

    threadIdOfMessage(messageId) {
      const row = stmts.threadIdOf.get(messageId) as { task_id: string } | undefined
      return row?.task_id ?? null
    },

    getContextCursor(roomId) {
      const row = stmts.getCursor.get(roomId) as { cursor_at: number; cursor_id: string } | undefined
      return row ? { cursorAt: row.cursor_at, cursorId: row.cursor_id } : null
    },

    setContextCursor(roomId, cursor) {
      stmts.setCursor.run({ roomId, cursorAt: cursor.cursorAt, cursorId: cursor.cursorId })
    },
  }
}
