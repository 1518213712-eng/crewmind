import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { nanoid } from 'nanoid'
import type {
  AgentEvent,
  ChatMessage,
  ForwardBundle,
  MessageFile,
  MessageKind,
  MessageReactionGroup,
  ProviderKind,
  ReactionEmoji,
  Room,
  RoomLastMessage,
  RoomListMeta,
  SubscriptionRuntime,
  Team,
  User,
  WireProtocol,
} from '../../../packages/shared/src/protocol'
import type { AccountRecord, InviteCode, InviteRole } from './accounts/types'
import { INVITE_TTL_MS, SESSION_TTL_MS } from './accounts/types'
import {
  decryptSecret,
  encryptSecret,
  ensureMasterKey,
  isEncrypted,
  tightenFilePermissions,
} from './crypto/secrets'
import type { StoredProvider } from './providers/types'

export type Db = ReturnType<typeof openDb>

/**
 * How stale a session's `last_seen_at` may get before a read refreshes it.
 * Session lookup happens on every authenticated request, so this keeps the
 * hot path a pure read almost all of the time.
 */
const LAST_SEEN_REFRESH_MS = 60_000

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
  /** Team scope (protocol.ts Provider.teamId). Unset = global/shared. */
  teamId?: string
}

/**
 * A row of the `approvals` table (路线 1 · 工作台). `decision: null` means
 * still pending — see protocol.ts `ApprovalDecision` / `approval_prompt` for
 * the semantics (no timeout, no auto-accept).
 */
export interface ApprovalRecord {
  approvalId: string
  taskId: string
  roomId: string
  askedOfId: string
  action: 'command' | 'patch' | 'network'
  summary: string
  detail?: string
  decision: 'accept' | 'reject' | null
  /** Display name of whoever resolved it; null for a cancel-triggered auto-reject. */
  resolvedBy: string | null
  createdAt: number
  resolvedAt: number | null
}

/**
 * A user's saved preference for one room (Wave A3/A4, 2026-08-21). See
 * protocol.ts's GET/PUT /api/me/room-prefs comment for the wire contract
 * this mirrors exactly — pure personal presentation, never broadcast.
 */
export interface RoomPref {
  roomId: string
  pinned: boolean
  muted: boolean
}

/** Partial PUT body for a room pref. `undefined` means "leave unchanged". */
export interface RoomPrefPatch {
  pinned?: boolean
  muted?: boolean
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
  /**
   * Team scope migration (owner API only — see protocol.ts "PATCH
   * /api/owner/providers/:id (可改 teamId 迁移作用域)"). undefined = leave
   * unchanged; null = clear back to global/shared; a string = scope to that
   * team.
   */
  teamId?: string | null
}

/**
 * 引用回复摘要 (Wave A1, 2026-08-21, see protocol.ts ChatMessage.replyTo).
 * Called by wsHub.ts's send_message handler on the ALREADY-FETCHED original
 * message (before it is stored on the new message's reply_to_digest column)
 * — this is the one-time snapshot, never recomputed later. Digest rules
 * per the protocol comment: file -> «[文件] 名称», forward -> bundle title,
 * plain text -> truncated to 80 Unicode code points (Array.from, not
 * `.slice`, so a surrogate pair / combining emoji at the boundary is never
 * cut in half). Deliberately independent of the private lastMessageDigest()
 * closure inside openDb() below — that one reads a raw MessageRow (avoiding
 * a redundant JSON.parse for the room-list digest hot path); this one reads
 * an already-deserialized ChatMessage, which is what getMessageById() hands
 * back to the caller.
 */
export function buildReplyDigest(message: ChatMessage): string {
  if (message.file) return `«[文件] ${message.file.name}»`
  if (message.forward) return message.forward.title
  const codepoints = Array.from(message.text)
  return codepoints.length > 80 ? codepoints.slice(0, 80).join('') : message.text
}

export function openDb(dbPath: string) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  // Must run BEFORE the first row is read or written: it is what guarantees a
  // master key exists for the provider-key encryption below (generating one
  // into .env on a first boot). Idempotent and cheap on every later boot.
  ensureMasterKey()
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')

  // The database holds session tokens, password hashes and (encrypted)
  // credentials. On a shared box a mode-644 db file is readable by every local
  // account, so narrow it — plus the two WAL sidecars, which contain the same
  // rows in flight. Best-effort: a failure warns and boots anyway (see
  // tightenFilePermissions).
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) tightenFilePermissions(dbPath + suffix)
  }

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

    CREATE TABLE IF NOT EXISTS room_members (
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members (user_id);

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
      -- Nullable: room-level agent-lifecycle events (hiring, retiring, context
      -- warnings) belong to no task. See isTaskEvent() in the protocol.
      task_id TEXT,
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

    -- Teams — 团队空间 (2026-08-22, see protocol.ts Team). An admin-created
    -- space that scopes which model sources (providers) a room may use;
    -- never affects room VISIBILITY, which stays memberIds-only. A server may
    -- host several teams; a user may belong to several teams at once.
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      admin_user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_teams_created ON teams (created_at);

    -- Team membership, many-to-many. The team's adminUserId is ALSO a row
    -- here (createTeam adds it) — team_members is the single source of truth
    -- for "who is in this team", adminUserId only records who is responsible.
    CREATE TABLE IF NOT EXISTS team_members (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (team_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members (user_id);

    -- Per-user read cursor for a room, used to derive unread counts. A
    -- missing row means "never read" (everything not sent by the user is
    -- unread) rather than "read everything", so a brand new membership
    -- starts with correctly-unread history instead of silently caught up.
    CREATE TABLE IF NOT EXISTS room_reads (
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_read_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );

    -- Message-anchored read cursor, one row per (user, room): "I have read up
    -- to and including this message". This is what the room-list unread count,
    -- the «以下是新消息» divider and room_history.lastReadMessageId all derive
    -- from. A missing row means "never read" (everything is unread). Distinct
    -- from the older room_reads table above, which is timestamp-based and kept
    -- for the legacy /api/unread + /api/rooms/:id/read endpoints; new code
    -- (mark_read frame, room_preview, GET /api/rooms meta) uses THIS table.
    -- Ordering comparisons use messages.rowid (insertion order), never string
    -- comparison of ids.
    CREATE TABLE IF NOT EXISTS read_state (
      user_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      last_read_message_id TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, room_id)
    );

    -- One-shot registration tickets. A code is consumed by the UPDATE in
    -- consumeInviteCode(), whose WHERE clause is what makes "one time only"
    -- true even under concurrent redemption.
    CREATE TABLE IF NOT EXISTS invite_codes (
      code TEXT PRIMARY KEY,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      used_by TEXT,
      used_at INTEGER,
      expires_at INTEGER,
      -- 邀请码分型 (2026-08-23, see protocol.ts). 'member' | 'admin' | NULL.
      -- NULL only ever occurs on a row that predates this column (the
      -- ensureColumn migration below adds it as NULL on every existing row,
      -- since SQLite has no way to backfill a "correct" value) and is always
      -- interpreted as 'member' by inviteRowToCode — see that function.
      role TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invite_codes_created ON invite_codes (created_at);

    -- Login sessions. These REPLACE the permanent per-user token that used to
    -- live on users.token: a token here is per-device, expires, and can be
    -- revoked individually (logout) or in bulk (password reset / lost phone).
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

    -- 路线 1 · 工作台 approvals (2026-08-21, see protocol.ts "Work items &
    -- approvals"). One row per approval_prompt. 'decision' is NULL while
    -- pending — that is the idempotency guard resolve_approval checks against
    -- (a second resolve of an already-decided row is rejected) and what a
    -- cancelled task's pending approvals get flipped away from. Never queried
    -- by anything but approvalId/taskId, so no extra indexes beyond those.
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      asked_of_id TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      detail TEXT,
      decision TEXT,
      resolved_by TEXT,
      created_at INTEGER NOT NULL,
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_approvals_task ON approvals (task_id);

    -- Per-user room-list preferences (Wave A3/A4, 2026-08-21 — see
    -- protocol.ts's GET/PUT /api/me/room-prefs comment for the full
    -- contract). One row per (user, room) the user has ever touched; a
    -- missing row means "unpinned, unmuted" (the default every room starts
    -- at), same absence-means-default convention as room_reads/read_state
    -- above. Pure personal presentation, like room_folders — never
    -- broadcast, REST-pull + client-side optimistic update only. PRIMARY KEY
    -- (user_id, room_id) with user_id leading covers "list this user's
    -- prefs" without a second index, same as room_folder_assignments.
    CREATE TABLE IF NOT EXISTS room_prefs (
      user_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      muted INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, room_id)
    );

    -- 表情回应 (Wave A2, 2026-08-21 — see protocol.ts REACTION_EMOJIS /
    -- MessageReactionGroup for the full contract). One row per (message,
    -- user): the PRIMARY KEY is what makes "一人一条消息最多一个" true at the
    -- storage layer, not just in the wsHub handler — re-reacting with the
    -- same emoji DELETEs the row (toggle off), a different emoji UPDATEs it
    -- in place (replace), so a user can never accumulate two rows on one
    -- message. created_at is what orders a group's userIds/userNames
    -- ("顺序=点的先后") when aggregating for the message_reactions frame /
    -- inline ChatMessage.reactions — see getReactionsForMessage() below.
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_message_reactions_message ON message_reactions (message_id);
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
  // 邀请码分型 (2026-08-23): additive column on an already-existing
  // invite_codes table. Every pre-existing row reads back as NULL, which
  // inviteRowToCode treats as 'member' — the exact behaviour every invite
  // code had before this column existed.
  ensureColumn('invite_codes', 'role', 'TEXT')
  ensureColumn('rooms', 'provider_id', 'TEXT')
  ensureColumn('rooms', 'model', 'TEXT')
  ensureColumn('rooms', 'is_personal', 'INTEGER DEFAULT 0')
  // "Deleting" a group sets this instead of removing anything. A room can hold
  // months of a team's output and the workspace directory stays on disk either
  // way, so an irreversible DELETE would be a disaster with no upside. Every
  // read path below treats a non-null `archived_at` as "gone".
  ensureColumn('rooms', 'archived_at', 'INTEGER')
  // 路线 1 · 模式切换 (2026-08-21): NULL/'chat' = ordinary group room (the
  // default every pre-existing row reads as); 'workbench' = a one-person ×
  // one-colleague deep-work session (Room.kind in the protocol). The bound
  // colleague rides alongside on the same row — a workbench session has
  // exactly one agent for its whole life, so there is nothing to join against.
  ensureColumn('rooms', 'kind', 'TEXT')
  ensureColumn('rooms', 'bound_agent_member_id', 'TEXT')
  // 团队空间归属 (2026-08-22, see protocol.ts Room.teamId). NULL on every
  // pre-existing row = "not in any team", which reads back exactly as before
  // this column existed (only global providers were ever selectable). Set
  // going forward either automatically at createRoom() time (creator belongs
  // to exactly one team) or by an admin via PATCH /api/rooms/:id/team.
  ensureColumn('rooms', 'team_id', 'TEXT')
  // 团队作用域 (2026-08-22, see protocol.ts Provider.teamId). NULL on every
  // pre-existing row = global/shared (every room may use it) — the exact
  // behaviour a provider had before this column existed, so nothing already
  // configured loses reach. Set only when a provider is deliberately scoped
  // to one team (POST/PATCH .../providers with teamId, or an owner-console
  // "authorize this login for this team" action).
  ensureColumn('providers', 'team_id', 'TEXT')
  // Task threads: a message with thread_id belongs to that task's agent rather
  // than the main chat flow. Without persisting it, threads collapse on reload.
  ensureColumn('messages', 'thread_id', 'TEXT')
  // Forwarded chat-record bundles (微信式合并转发, see ForwardBundle in the
  // protocol). NULL on every pre-existing row and on every ordinary message —
  // messageRowToChatMessage() below turns that NULL into `forward: undefined`
  // rather than a stored 'null' string, so old rows read back exactly as they
  // did before this column existed.
  ensureColumn('messages', 'forward_json', 'TEXT')
  // IM file-message semantics: a message with `file` set IS a file (see
  // MessageFile in the protocol). NULL on every pre-existing row and on every
  // ordinary text message — messageRowToChatMessage() below turns that NULL
  // into `file: undefined` rather than a stored 'null' string, so old rows
  // read back exactly as they did before this column existed. Populated going
  // forward by the upload endpoint in routes.ts, which now creates a real
  // message for every human upload instead of only emitting `file_uploaded`.
  ensureColumn('messages', 'file_json', 'TEXT')
  // Recall (撤回): a non-null value marks the message as recalled at that
  // time. The ORIGINAL text/file/forward stay in the row for audit, but
  // messageRowToChatMessage() below blanks them on the way out — no
  // serialization path ever returns the original content of a recalled
  // message. NULL on every pre-existing row = not recalled, so old rows read
  // back exactly as before. Migration verified against a copy of the real dev
  // db (2026-08-16) before landing here.
  ensureColumn('messages', 'recalled_at', 'INTEGER')
  // Which hired colleague actually said an agent message (ChatMessage.
  // agentMemberId in the protocol). `sender_id` stays the historical 'agent'
  // placeholder for compatibility — this column is additive, populated going
  // forward by agent/manager.ts on task-reply inserts (the butler's own
  // messages never set it). NULL on every pre-existing row and on every
  // butler message; messageRowToChatMessage() below turns that NULL into
  // `agentMemberId: undefined` rather than a stored 'null' string, so old
  // rows read back exactly as they did before this column existed and the
  // web client's existing butler_plan self-heal keeps covering them.
  ensureColumn('messages', 'agent_member_id', 'TEXT')
  // 引用回复 (Wave A1, 2026-08-21, see protocol.ts ChatMessage.replyTo): three
  // columns together are the SNAPSHOT wsHub.ts's send_message handler takes
  // at send time — sender name + a truncated/kind-appropriate digest of the
  // ORIGINAL message, computed once and frozen. They do NOT reference the
  // live state of the original row, so a later recall of the original message
  // does not retroactively change (or blank) an already-sent reply's quote —
  // that is the point (see the doc comment on ChatMessage.replyTo). NULL on
  // every pre-existing row and on every message that isn't a reply;
  // messageRowToChatMessage() below turns that NULL into `replyTo: undefined`
  // rather than a stored 'null' string, so old rows read back exactly as they
  // did before this column existed. Migration verified against a copy of the
  // real dev db (2026-08-21) before landing here.
  ensureColumn('messages', 'reply_to_message_id', 'TEXT')
  ensureColumn('messages', 'reply_to_sender_name', 'TEXT')
  ensureColumn('messages', 'reply_to_digest', 'TEXT')
  // 结构化提及 (Wave B, 2026-08-22, see protocol.ts ChatMessage.mentions):
  // JSON-serialized `{ userIds?: string[]; all?: boolean }`, written once at
  // send time by wsHub.ts's send_message handler after validating every id
  // against the room's HUMAN member list (out-of-room ids are silently
  // dropped, never stored). NULL on every pre-existing row and on every
  // message a client sends without the field — messageRowToChatMessage()
  // below turns that NULL into `mentions: undefined`, and this is the exact
  // signal getRoomListMeta() below uses to pick judge: NULL -> fall back to
  // the legacy display-name substring scan (unchanged, still needed for
  // every message that predates this column); non-NULL -> trust ONLY the
  // structured ids here, never re-scan the text. This dual-track split is
  // deliberate and NOT meant to be permanent — see the retirement note on
  // getRoomListMeta() for when the substring branch can finally go.
  // Migration verified against a copy of the real dev db before landing
  // here (see report).
  ensureColumn('messages', 'mentions_json', 'TEXT')
  // 消息编辑 (Wave B, 2026-08-22, see protocol.ts ChatMessage.editedAt /
  // EDIT_WINDOW_MS): set by wsHub.ts's edit_message handler alongside the
  // `text` UPDATE it performs — never written at insert time. NULL means
  // "never edited", the state of every pre-existing row and every message
  // going forward until its author edits it. No history of prior text is
  // kept at the protocol/DB-row level (protocol.ts is explicit: "不保留历史
  // 版本") — the UPDATE overwrites `text` in place, so the previous wording
  // is gone the moment this column is set. Migration verified against a
  // copy of the real dev db before landing here (see report).
  ensureColumn('messages', 'edited_at', 'INTEGER')

  // Real accounts. Added as nullable columns so every pre-existing user row
  // survives the upgrade untouched: a legacy user simply has no credential and
  // therefore cannot log in until someone claims the name (see
  // accounts/service.ts). Their rooms, messages and memberships are unaffected.
  ensureColumn('users', 'password_hash', 'TEXT')
  ensureColumn('users', 'salt', 'TEXT')
  ensureColumn('users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0')
  // Profile picture: either `preset:<id>` (client-side art asset) or a server
  // URL for an uploaded image (`/api/users/:id/avatar?v=<mtime>`), set via
  // PATCH /api/me / POST /api/me/avatar. NULL = render the initial-letter
  // tile, same "absent" semantics as every pre-existing row after this
  // upgrade.
  ensureColumn('users', 'avatar', 'TEXT')

  // --- encrypt-at-rest migration for provider API keys --------------------
  // Every pre-existing `providers.api_key` was written in plain text, which is
  // exactly what makes a leaked backup a leaked credential. Encrypt them in
  // place, once. Rows already in `enc:v1:` form are skipped, so this is a
  // no-op on the second and every later boot, and it is a plain UPDATE of one
  // column — nothing else about the row is touched and no row is added or
  // removed. Verified against a copy of the real dev db (2026-08-20) before
  // landing: same row count, every key decrypted back to its original value,
  // second run reported 0 rows.
  //
  // If no master key could be established (see ensureMasterKey), encryptSecret
  // returns its input unchanged and this loop finds nothing to write — the
  // deployment stays exactly as it was rather than becoming unreadable.
  {
    const rows = sqlite
      .prepare(`SELECT id, api_key FROM providers WHERE api_key IS NOT NULL AND api_key != ''`)
      .all() as { id: string; api_key: string }[]
    const pending = rows.filter((r) => !isEncrypted(r.api_key))
    if (pending.length > 0) {
      const update = sqlite.prepare(`UPDATE providers SET api_key = ? WHERE id = ?`)
      const migrate = sqlite.transaction(() => {
        let n = 0
        for (const row of pending) {
          const encrypted = encryptSecret(row.api_key)
          // Guard against the no-master-key case writing plaintext back.
          if (!isEncrypted(encrypted)) continue
          update.run(encrypted, row.id)
          n++
        }
        return n
      })
      const migrated = migrate()
      if (migrated > 0) {
        console.log(`[db] encrypted ${migrated} plaintext provider API key(s) at rest (AES-256-GCM)`)
      } else {
        console.warn(
          `[db] ${pending.length} provider API key(s) are still stored in PLAIN TEXT: no usable ` +
            'CREWMIND_SECRET_KEY. See docs/SECURITY.md.',
        )
      }
    }
  }

  // `agent_events.task_id` was NOT NULL before room-level agent-lifecycle
  // events existed. SQLite can't drop a constraint in place, so rebuild the
  // table when an old database still carries it — otherwise every hire/retire
  // record fails to insert and vanishes on reload.
  {
    const cols = sqlite.prepare(`PRAGMA table_info(agent_events)`).all() as {
      name: string
      notnull: number
    }[]
    const taskIdCol = cols.find((c) => c.name === 'task_id')
    if (taskIdCol && taskIdCol.notnull === 1) {
      sqlite.exec(`
        BEGIN;
        CREATE TABLE agent_events_new (
          id TEXT PRIMARY KEY,
          task_id TEXT,
          room_id TEXT NOT NULL,
          json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        INSERT INTO agent_events_new SELECT id, task_id, room_id, json, created_at FROM agent_events;
        DROP TABLE agent_events;
        ALTER TABLE agent_events_new RENAME TO agent_events;
        CREATE INDEX IF NOT EXISTS idx_agent_events_room_created ON agent_events (room_id, created_at);
        COMMIT;
      `)
      console.log('[db] relaxed agent_events.task_id to nullable for room-level events')
    }
  }

  // --- one-time backfill: rooms that predate room_members get every existing
  // user added as a member, so pre-upgrade test data doesn't vanish behind
  // the new visibility rule. Rooms created after room_members exists always
  // get their creator inserted at creation time, so this only ever matches
  // legacy rows and is a no-op on subsequent boots.
  {
    const orphanRooms = sqlite
      .prepare(
        `SELECT r.id FROM rooms r
         LEFT JOIN room_members m ON m.room_id = r.id
         WHERE m.room_id IS NULL
         GROUP BY r.id`
      )
      .all() as { id: string }[]
    if (orphanRooms.length > 0) {
      const allUsers = sqlite.prepare(`SELECT id FROM users`).all() as { id: string }[]
      const insertMember = sqlite.prepare(
        `INSERT OR IGNORE INTO room_members (room_id, user_id, added_at) VALUES (?, ?, ?)`
      )
      const backfill = sqlite.transaction(() => {
        const now = Date.now()
        let inserted = 0
        for (const room of orphanRooms) {
          for (const u of allUsers) {
            const info = insertMember.run(room.id, u.id, now)
            if (info.changes > 0) inserted++
          }
        }
        return inserted
      })
      const inserted = backfill()
      console.log(
        `[db] backfilled membership for ${orphanRooms.length} legacy room(s) with no members: ` +
          `added ${allUsers.length} existing user(s) each (${inserted} membership row(s) inserted)`
      )
    }
  }

  // --- users ---
  const insertUserStmt = sqlite.prepare(
    `INSERT INTO users (id, name, token, password_hash, salt, is_admin, created_at)
     VALUES (@id, @name, @token, @passwordHash, @salt, @isAdmin, @createdAt)`
  )
  const getUserByIdStmt = sqlite.prepare(`SELECT id, name, avatar FROM users WHERE id = ?`)
  const listUsersStmt = sqlite.prepare(`SELECT id, name, avatar FROM users ORDER BY created_at ASC`)

  // --- accounts (credentials) ---
  // Name matching is case-insensitive because the name IS the login identity
  // now; "Calvin" and "calvin" must not become two accounts. SQLite's LOWER()
  // only folds ASCII, which is exactly right here: CJK names have no case.
  const findAccountsByNameStmt = sqlite.prepare(
    `SELECT id, name, password_hash, salt, is_admin, avatar, created_at
     FROM users WHERE LOWER(name) = LOWER(?) ORDER BY created_at ASC`
  )
  const getAccountByIdStmt = sqlite.prepare(
    `SELECT id, name, password_hash, salt, is_admin, avatar, created_at FROM users WHERE id = ?`
  )
  const setPasswordStmt = sqlite.prepare(
    `UPDATE users SET password_hash = ?, salt = ? WHERE id = ?`
  )
  const setAdminStmt = sqlite.prepare(`UPDATE users SET is_admin = ? WHERE id = ?`)
  // Rename: the display name IS the login identity, but sessions key off
  // user id (not name), so renaming never invalidates an existing token — see
  // updateUserName() below.
  const updateUserNameStmt = sqlite.prepare(`UPDATE users SET name = ? WHERE id = ?`)
  const updateUserAvatarStmt = sqlite.prepare(`UPDATE users SET avatar = ? WHERE id = ?`)
  const countWithPasswordStmt = sqlite.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE password_hash IS NOT NULL AND password_hash != ''`
  )
  const countClaimableStmt = sqlite.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE password_hash IS NULL OR password_hash = ''`
  )
  const hasPersonalRoomStmt = sqlite.prepare(
    `SELECT 1 FROM rooms r JOIN room_members m ON m.room_id = r.id
     WHERE m.user_id = ? AND r.is_personal = 1 AND r.archived_at IS NULL LIMIT 1`
  )

  // --- sessions ---
  const insertSessionStmt = sqlite.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at, last_seen_at)
     VALUES (@token, @userId, @createdAt, @expiresAt, @lastSeenAt)`
  )
  const getSessionAccountStmt = sqlite.prepare(
    `SELECT u.id AS id, u.name AS name, u.password_hash AS password_hash, u.salt AS salt,
            u.is_admin AS is_admin, u.avatar AS avatar, u.created_at AS created_at, s.last_seen_at AS last_seen_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > ?`
  )
  const touchSessionStmt = sqlite.prepare(`UPDATE sessions SET last_seen_at = ? WHERE token = ?`)
  const deleteSessionStmt = sqlite.prepare(`DELETE FROM sessions WHERE token = ?`)
  const deleteUserSessionsStmt = sqlite.prepare(`DELETE FROM sessions WHERE user_id = ?`)
  const deleteExpiredSessionsStmt = sqlite.prepare(`DELETE FROM sessions WHERE expires_at <= ?`)
  const countUserSessionsStmt = sqlite.prepare(
    `SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?`
  )

  // --- invite codes ---
  const insertInviteStmt = sqlite.prepare(
    `INSERT INTO invite_codes (code, created_by, created_at, used_by, used_at, expires_at, role)
     VALUES (@code, @createdBy, @createdAt, NULL, NULL, @expiresAt, @role)`
  )
  // Consuming is a single conditional UPDATE rather than SELECT-then-UPDATE:
  // `used_by IS NULL` in the WHERE clause is what makes redemption atomic, so
  // two people racing on the same code cannot both get in.
  const consumeInviteStmt = sqlite.prepare(
    `UPDATE invite_codes SET used_by = @usedBy, used_at = @usedAt
     WHERE code = @code AND used_by IS NULL AND (expires_at IS NULL OR expires_at > @now)`
  )
  // Registration consumes a code before it knows the new user's id (consuming
  // first is what makes the one-shot guarantee race-proof), then rebinds the
  // record to the account it actually created.
  const attributeInviteStmt = sqlite.prepare(
    `UPDATE invite_codes SET used_by = ? WHERE code = ? AND used_by = 'pending'`
  )
  const listUnusedInvitesStmt = sqlite.prepare(
    `SELECT code, created_by, created_at, used_by, used_at, expires_at, role
     FROM invite_codes
     WHERE used_by IS NULL AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY created_at DESC`
  )
  const getInviteByCodeStmt = sqlite.prepare(
    `SELECT code, created_by, created_at, used_by, used_at, expires_at, role
     FROM invite_codes WHERE code = ?`
  )

  // --- rooms ---
  const insertRoomStmt = sqlite.prepare(
    `INSERT INTO rooms (id, name, session_id, is_personal, kind, bound_agent_member_id, team_id, created_at)
     VALUES (@id, @name, @sessionId, @isPersonal, @kind, @boundAgentMemberId, @teamId, @createdAt)`
  )
  const listRoomsForUserStmt = sqlite.prepare(
    `SELECT r.id, r.name, r.session_id, r.provider_id, r.model, r.is_personal, r.archived_at,
            r.kind, r.bound_agent_member_id, r.team_id, r.created_at
     FROM rooms r
     JOIN room_members m ON m.room_id = r.id
     WHERE m.user_id = ? AND r.archived_at IS NULL
     ORDER BY r.created_at ASC`
  )
  const listArchivedRoomsForUserStmt = sqlite.prepare(
    `SELECT r.id, r.name, r.session_id, r.provider_id, r.model, r.is_personal, r.archived_at,
            r.kind, r.bound_agent_member_id, r.team_id, r.created_at
     FROM rooms r
     JOIN room_members m ON m.room_id = r.id
     WHERE m.user_id = ? AND r.archived_at IS NOT NULL
     ORDER BY r.archived_at DESC`
  )
  /**
   * POST /api/dm idempotency: the one existing live 'dm' room (if any) whose
   * membership is exactly {userId1, userId2} — two separate joins on the same
   * room_members table so the query doesn't care which id is "first".
   */
  const findDmRoomStmt = sqlite.prepare(
    `SELECT r.id FROM rooms r
     JOIN room_members m1 ON m1.room_id = r.id AND m1.user_id = ?
     JOIN room_members m2 ON m2.room_id = r.id AND m2.user_id = ?
     WHERE r.kind = 'dm' AND r.archived_at IS NULL
     LIMIT 1`
  )
  /**
   * POST /api/dm visibility gate: true iff the two users are both members of
   * at least one live room together (any kind — a shared 'dm' room counts
   * too, so a past DM keeps two people mutually addressable).
   */
  const usersShareRoomStmt = sqlite.prepare(
    `SELECT 1 FROM room_members m1
     JOIN room_members m2 ON m1.room_id = m2.room_id
     JOIN rooms r ON r.id = m1.room_id
     WHERE m1.user_id = ? AND m2.user_id = ? AND r.archived_at IS NULL
     LIMIT 1`
  )
  const getRoomByIdStmt = sqlite.prepare(
    `SELECT id, name, session_id, provider_id, model, is_personal, archived_at,
            kind, bound_agent_member_id, team_id, created_at
     FROM rooms WHERE id = ?`
  )
  const archiveRoomStmt = sqlite.prepare(
    `UPDATE rooms SET archived_at = ? WHERE id = ? AND archived_at IS NULL`
  )
  const restoreRoomStmt = sqlite.prepare(
    `UPDATE rooms SET archived_at = NULL WHERE id = ? AND archived_at IS NOT NULL`
  )
  const updateRoomSessionIdStmt = sqlite.prepare(`UPDATE rooms SET session_id = ? WHERE id = ?`)
  const updateRoomNameStmt = sqlite.prepare(`UPDATE rooms SET name = ? WHERE id = ?`)
  const updateRoomBoundAgentStmt = sqlite.prepare(
    `UPDATE rooms SET bound_agent_member_id = ? WHERE id = ?`
  )
  const updateRoomTeamStmt = sqlite.prepare(`UPDATE rooms SET team_id = ? WHERE id = ?`)
  const updateRoomModelStmt = sqlite.prepare(
    `UPDATE rooms SET provider_id = ?, model = ? WHERE id = ?`
  )
  const clearRoomProviderStmt = sqlite.prepare(
    `UPDATE rooms SET provider_id = NULL, model = NULL WHERE provider_id = ?`
  )

  // --- room_members ---
  const addRoomMemberStmt = sqlite.prepare(
    `INSERT OR IGNORE INTO room_members (room_id, user_id, added_at) VALUES (?, ?, ?)`
  )
  const removeRoomMemberStmt = sqlite.prepare(
    `DELETE FROM room_members WHERE room_id = ? AND user_id = ?`
  )
  const isRoomMemberStmt = sqlite.prepare(
    `SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? LIMIT 1`
  )
  const listRoomMemberIdsStmt = sqlite.prepare(
    `SELECT user_id FROM room_members WHERE room_id = ? ORDER BY added_at ASC`
  )

  // --- providers ---
  const insertProviderStmt = sqlite.prepare(
    `INSERT INTO providers (id, name, kind, enabled, models, wire, base_url, api_key, runtime, team_id, created_at)
     VALUES (@id, @name, @kind, @enabled, @models, @wire, @baseUrl, @apiKey, @runtime, @teamId, @createdAt)`
  )
  const listProvidersStmt = sqlite.prepare(`SELECT * FROM providers ORDER BY created_at ASC`)
  const getProviderByIdStmt = sqlite.prepare(`SELECT * FROM providers WHERE id = ?`)
  const deleteProviderStmt = sqlite.prepare(`DELETE FROM providers WHERE id = ?`)
  const countProvidersStmt = sqlite.prepare(`SELECT COUNT(*) AS n FROM providers`)
  const listProviderIdsForTeamStmt = sqlite.prepare(`SELECT id FROM providers WHERE team_id = ?`)

  // --- teams ---
  const insertTeamStmt = sqlite.prepare(
    `INSERT INTO teams (id, name, admin_user_id, created_at) VALUES (@id, @name, @adminUserId, @createdAt)`
  )
  const listTeamsStmt = sqlite.prepare(`SELECT * FROM teams ORDER BY created_at ASC`)
  const getTeamByIdStmt = sqlite.prepare(`SELECT * FROM teams WHERE id = ?`)
  const deleteTeamStmt = sqlite.prepare(`DELETE FROM teams WHERE id = ?`)
  const listTeamsForUserStmt = sqlite.prepare(
    `SELECT t.* FROM teams t
     JOIN team_members m ON m.team_id = t.id
     WHERE m.user_id = ?
     ORDER BY t.created_at ASC`
  )
  const addTeamMemberStmt = sqlite.prepare(
    `INSERT OR IGNORE INTO team_members (team_id, user_id, added_at) VALUES (?, ?, ?)`
  )
  const removeTeamMemberStmt = sqlite.prepare(
    `DELETE FROM team_members WHERE team_id = ? AND user_id = ?`
  )
  const listTeamMemberIdsStmt = sqlite.prepare(
    `SELECT user_id FROM team_members WHERE team_id = ? ORDER BY added_at ASC`
  )
  /** Used by createRoom's 建群自动归属 — see the doc comment there. */
  const listTeamIdsForUserStmt = sqlite.prepare(`SELECT team_id FROM team_members WHERE user_id = ?`)
  const clearRoomsTeamStmt = sqlite.prepare(`UPDATE rooms SET team_id = NULL WHERE team_id = ?`)

  // --- messages ---
  const insertMessageStmt = sqlite.prepare(
    `INSERT INTO messages (id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, created_at, agent_member_id, reply_to_message_id, reply_to_sender_name, reply_to_digest, mentions_json, edited_at)
     VALUES (@id, @roomId, @kind, @senderId, @senderName, @text, @taskId, @threadId, @forwardJson, @fileJson, @createdAt, @agentMemberId, @replyToMessageId, @replyToSenderName, @replyToDigest, @mentionsJson, @editedAt)`
  )
  const listRecentMessagesStmt = sqlite.prepare(
    `SELECT * FROM (
       SELECT id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, recalled_at, created_at, agent_member_id, reply_to_message_id, reply_to_sender_name, reply_to_digest, mentions_json, edited_at
       FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?
     ) ORDER BY created_at ASC`
  )
  const getMessageByIdStmt = sqlite.prepare(
    `SELECT id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, recalled_at, created_at, agent_member_id, reply_to_message_id, reply_to_sender_name, reply_to_digest, mentions_json, edited_at
     FROM messages WHERE room_id = ? AND id = ?`
  )
  // The WHERE clause is the whole recall policy at the storage layer: only a
  // not-yet-recalled row can be recalled, so a double recall is a no-op the
  // caller can detect via changes === 0. Sender/window checks live in the
  // caller (wsHub) — they need the row anyway to report precise errors.
  const recallMessageStmt = sqlite.prepare(
    `UPDATE messages SET recalled_at = ? WHERE id = ? AND room_id = ? AND recalled_at IS NULL`
  )
  // 消息编辑 (Wave B): mirrors recallMessageStmt's storage-layer guard —
  // `recalled_at IS NULL` means an already-recalled message can never be
  // edited back to life through this statement, no matter what the caller
  // checked earlier. Sender identity / edit-window / kind (file, forward)
  // checks all live in the caller (wsHub.ts), same division of labor as
  // recall.
  const editMessageStmt = sqlite.prepare(
    `UPDATE messages SET text = @text, edited_at = @editedAt WHERE id = @messageId AND room_id = @roomId AND recalled_at IS NULL`
  )
  /**
   * Bulk-fetch by primary key, scoped to a room. Built with a dynamic `IN (...)`
   * placeholder list rather than kept as a prepared statement, since the
   * argument count varies per call; the only caller (forwarding, capped at 100
   * ids) is nowhere near hot enough for that to matter.
   */
  function getMessagesByIdsStmt(count: number) {
    const placeholders = Array(count).fill('?').join(', ')
    return sqlite.prepare(
      `SELECT id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, recalled_at, created_at, agent_member_id, reply_to_message_id, reply_to_sender_name, reply_to_digest, mentions_json, edited_at
       FROM messages WHERE room_id = ? AND id IN (${placeholders})`
    )
  }

  // --- message_reactions (Wave A2) ---
  const getReactionStmt = sqlite.prepare(
    `SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?`
  )
  // Upsert: a second react_message from the same user on the same message
  // replaces the row in place (emoji + created_at both move to the new
  // click) rather than ever holding two rows — the caller (wsHub) decides
  // whether to call this or removeReaction based on whether the emoji
  // matches the existing one (see REACTION_EMOJIS toggle semantics in
  // protocol.ts).
  const upsertReactionStmt = sqlite.prepare(
    `INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
     VALUES (@messageId, @userId, @emoji, @createdAt)
     ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
  )
  const deleteReactionStmt = sqlite.prepare(
    `DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?`
  )
  const deleteReactionsForMessageStmt = sqlite.prepare(
    `DELETE FROM message_reactions WHERE message_id = ?`
  )
  // Ordered by created_at ASC = click order, which is exactly what
  // "顺序=点的先后" (protocol.ts MessageReactionGroup.userNames) asks for —
  // reactionRowsToGroups() below preserves that order both within a group
  // (userIds/userNames) and across groups (the group for the emoji that was
  // FIRST clicked on this message comes first).
  const listReactionsForMessageStmt = sqlite.prepare(
    `SELECT r.emoji AS emoji, r.user_id AS user_id, u.name AS user_name
     FROM message_reactions r JOIN users u ON u.id = r.user_id
     WHERE r.message_id = ?
     ORDER BY r.created_at ASC`
  )

  // --- agent_events ---
  const insertAgentEventStmt = sqlite.prepare(
    `INSERT INTO agent_events (id, task_id, room_id, json, created_at) VALUES (@id, @taskId, @roomId, @json, @createdAt)`
  )
  const listAgentEventsStmt = sqlite.prepare(
    `SELECT json FROM agent_events WHERE room_id = ? ORDER BY created_at ASC`
  )

  // --- Wave B1 history pagination (2026-08-21, see protocol.ts's GET
  // /api/rooms/:id/messages comment, commit 6af9504) --------------------
  // `messages.id` is TEXT PRIMARY KEY, not INTEGER PRIMARY KEY, so it is
  // NOT a rowid alias — the table still carries SQLite's ordinary implicit
  // `rowid`, monotonically increasing with insertion order. Used as the
  // tiebreaker for messages sharing the same `created_at` millisecond, so
  // keyset pagination stays stable/gapless/dupe-free under same-millisecond
  // bursts (e.g. several agent events landing in the same tick).
  //
  // Cursor lookup: resolve a messageId (scoped to room, so a foreign/stale
  // id never resolves) to its (created_at, rowid) tuple.
  const getMessageCursorStmt = sqlite.prepare(
    `SELECT created_at AS createdAt, rowid AS rowSeq FROM messages WHERE room_id = ? AND id = ?`
  )
  // One page strictly older than a (createdAt, rowSeq) cursor tuple,
  // closest-to-cursor first (DESC) — reversed to oldest-first in JS by the
  // caller, same convention as listRecentMessagesStmt above. The caller
  // asks for `limit + 1` rows so "does another page exist beyond this one"
  // can be read off the result without a second round-trip.
  const listMessagesBeforeStmt = sqlite.prepare(
    `SELECT id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, recalled_at, created_at, agent_member_id, reply_to_message_id, reply_to_sender_name, reply_to_digest, mentions_json, edited_at
     FROM messages
     WHERE room_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`
  )
  // hasMore for the *default* (no `before`) page only — the before-cursor
  // page above gets hasMore for free from the limit+1 trick, no separate
  // query needed. This one is only worth calling when the default page came
  // back exactly `limit` rows long (fewer rows already proves "reached the
  // start of history", no query needed either).
  const hasOlderMessagesStmt = sqlite.prepare(
    `SELECT 1 FROM messages WHERE room_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?)) LIMIT 1`
  )
  // Task events windowed to a page's own [oldest, newest] createdAt span,
  // inclusive of both ends ("含边界" per the protocol comment) — used only
  // on the `before` path. The default/no-before path keeps calling
  // listAgentEvents() (ALL events, unwindowed) unchanged, per the "existing
  // behaviour untouched when before is absent" rule.
  const listAgentEventsInWindowStmt = sqlite.prepare(
    `SELECT json FROM agent_events WHERE room_id = ? AND created_at BETWEEN ? AND ? ORDER BY created_at ASC`
  )

  // --- approvals (路线 1 · 工作台) ---
  const insertApprovalStmt = sqlite.prepare(
    `INSERT INTO approvals (id, task_id, room_id, asked_of_id, action, summary, detail, decision, resolved_by, created_at, resolved_at)
     VALUES (@id, @taskId, @roomId, @askedOfId, @action, @summary, @detail, NULL, NULL, @createdAt, NULL)`
  )
  const getApprovalStmt = sqlite.prepare(`SELECT * FROM approvals WHERE id = ?`)
  const resolveApprovalStmt = sqlite.prepare(
    `UPDATE approvals SET decision = @decision, resolved_by = @resolvedBy, resolved_at = @resolvedAt
     WHERE id = @id AND decision IS NULL`
  )
  const listPendingApprovalsForTaskStmt = sqlite.prepare(
    `SELECT * FROM approvals WHERE task_id = ? AND decision IS NULL`
  )

  // --- room_prefs (per-user pinned/muted, Wave A3/A4) ---
  const getRoomPrefStmt = sqlite.prepare(
    `SELECT * FROM room_prefs WHERE user_id = ? AND room_id = ?`
  )
  const listRoomPrefsStmt = sqlite.prepare(
    `SELECT * FROM room_prefs WHERE user_id = ?`
  )
  // Merge upsert: caller has already resolved the partial PUT patch against
  // the existing row (or defaults) in JS, so this always writes a complete
  // row. ON CONFLICT is what makes the endpoint idempotent — a repeated PUT
  // with the same body writes the same row again rather than erroring.
  const upsertRoomPrefStmt = sqlite.prepare(
    `INSERT INTO room_prefs (user_id, room_id, pinned, muted, updated_at)
     VALUES (@userId, @roomId, @pinned, @muted, @updatedAt)
     ON CONFLICT(user_id, room_id) DO UPDATE SET
       pinned = excluded.pinned, muted = excluded.muted, updated_at = excluded.updated_at`
  )

  // --- room_reads / unread counts ---
  // Read cursor only ever moves forward: MAX(...) guards against a stale
  // client (e.g. a slow tab) pushing `at` backwards over a newer cursor
  // written by another tab of the same user.
  const markRoomReadStmt = sqlite.prepare(
    `INSERT INTO room_reads (room_id, user_id, last_read_at) VALUES (@roomId, @userId, @at)
     ON CONFLICT(room_id, user_id) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at)`
  )
  // For every room the user is a member of: count messages not sent by them
  // that landed after their read cursor (absent cursor = epoch 0, i.e.
  // everything is unread), and whether any of those mention their name.
  // `@mentionNeedle != ''` guards the LIKE against matching everything when
  // a user somehow has an empty name.
  const getUnreadCountsStmt = sqlite.prepare(`
    SELECT
      rm.room_id AS roomId,
      (SELECT COUNT(*) FROM messages m
         WHERE m.room_id = rm.room_id
           AND m.sender_id != @userId
           AND m.created_at > COALESCE(rr.last_read_at, 0)) AS unread,
      (SELECT COUNT(*) FROM messages m
         WHERE m.room_id = rm.room_id
           AND m.sender_id != @userId
           AND m.created_at > COALESCE(rr.last_read_at, 0)
           AND @mentionNeedle != ''
           AND m.text LIKE '%' || @mentionNeedle || '%') AS mentionedCount
    FROM room_members rm
    LEFT JOIN room_reads rr ON rr.room_id = rm.room_id AND rr.user_id = rm.user_id
    WHERE rm.user_id = @userId
  `)

  // --- read_state (message-anchored read cursor) + room-list meta ----------
  // The DO UPDATE ... WHERE clause is what makes the cursor forward-only:
  // ordering is by messages.rowid (insertion order — ids are opaque and
  // created_at can tie), and a candidate that does not strictly advance the
  // cursor leaves the row untouched (changes === 0).
  const advanceReadStateStmt = sqlite.prepare(
    `INSERT INTO read_state (user_id, room_id, last_read_message_id, updated_at)
     VALUES (@userId, @roomId, @messageId, @updatedAt)
     ON CONFLICT(user_id, room_id) DO UPDATE SET
       last_read_message_id = excluded.last_read_message_id,
       updated_at = excluded.updated_at
     WHERE (SELECT m.rowid FROM messages m WHERE m.id = excluded.last_read_message_id AND m.room_id = excluded.room_id)
           > COALESCE((SELECT m2.rowid FROM messages m2 WHERE m2.id = read_state.last_read_message_id AND m2.room_id = read_state.room_id), 0)`
  )
  const getReadStateStmt = sqlite.prepare(
    `SELECT last_read_message_id FROM read_state WHERE user_id = ? AND room_id = ?`
  )
  const messageRowidStmt = sqlite.prepare(`SELECT rowid FROM messages WHERE id = ? AND room_id = ?`)
  // Everything after the cursor counts as unread — agent and system messages
  // included. Own messages don't inflate the count because every path that
  // inserts a message AS a user also advances that user's cursor to it.
  const unreadCountStmt = sqlite.prepare(
    `SELECT COUNT(*) AS n FROM messages
     WHERE room_id = @roomId
       AND rowid > COALESCE((SELECT rowid FROM messages WHERE id = @lastReadId AND room_id = @roomId), 0)`
  )
  // 提及判定，双轨 (Wave B, 2026-08-22 — see the ensureColumn('messages',
  // 'mentions_json', ...) comment above for the full rationale). Recalled
  // messages are excluded from both: their content is gone, so they can no
  // longer summon anyone.
  //
  // TRACK 1 — legacy substring (unchanged behavior, scoped to OLD messages
  // only via `mentions_json IS NULL`): the empty-needle guard mirrors
  // getUnreadCountsStmt. This track is what every message sent before this
  // column existed will use forever — their content is frozen, there is
  // nothing to backfill structured ids onto.
  const unreadMentionLegacyStmt = sqlite.prepare(
    `SELECT 1 AS x FROM messages
     WHERE room_id = @roomId
       AND rowid > COALESCE((SELECT rowid FROM messages WHERE id = @lastReadId AND room_id = @roomId), 0)
       AND recalled_at IS NULL
       AND mentions_json IS NULL
       AND @needle != ''
       AND text LIKE '%' || @needle || '%'
     LIMIT 1`
  )
  // TRACK 2 — structured (any message that HAS a mentions_json, i.e. was
  // sent through the @ picker once Composer.tsx starts populating
  // send_message.mentions): fetched raw and judged in JS by
  // messageMentionsUser() below, never by re-scanning `text`. The row count
  // here is bounded by how many unread structured-mention messages exist in
  // the room, which is small in practice (unread counts are capped at 99
  // for display for the same reason).
  const unreadMentionsStructuredStmt = sqlite.prepare(
    `SELECT mentions_json FROM messages
     WHERE room_id = @roomId
       AND rowid > COALESCE((SELECT rowid FROM messages WHERE id = @lastReadId AND room_id = @roomId), 0)
       AND recalled_at IS NULL
       AND mentions_json IS NOT NULL`
  )
  /**
   * Judges one already-fetched `mentions_json` string against `userId`.
   * `all` means "every human member" (never agents — mentions.all is a
   * human-only concept per protocol.ts), which is exactly the audience
   * getRoomListMeta() is already computing FOR (a specific human room
   * member), so no further membership check is needed here. Malformed JSON
   * degrades to "does not mention" rather than throwing — same
   * degrade-not-crash convention as messageRowToChatMessage()'s
   * forward_json/file_json/mentions_json parsing.
   */
  function messageMentionsUser(mentionsJson: string, userId: string): boolean {
    try {
      const parsed = JSON.parse(mentionsJson) as { userIds?: string[]; all?: boolean }
      if (parsed.all) return true
      return Array.isArray(parsed.userIds) && parsed.userIds.includes(userId)
    } catch {
      return false
    }
  }
  const lastMessageStmt = sqlite.prepare(
    `SELECT id, room_id, kind, sender_id, sender_name, text, task_id, thread_id, forward_json, file_json, recalled_at, created_at, agent_member_id
     FROM messages WHERE room_id = ? ORDER BY rowid DESC LIMIT 1`
  )

  type UserRow = { id: string; name: string; avatar: string | null }
  type AccountRow = {
    id: string
    name: string
    password_hash: string | null
    salt: string | null
    is_admin: number | null
    avatar: string | null
    created_at: number
  }
  type InviteRow = {
    code: string
    created_by: string
    created_at: number
    used_by: string | null
    used_at: number | null
    expires_at: number | null
    role: string | null
  }
  type RoomRow = {
    id: string
    name: string
    session_id: string | null
    provider_id: string | null
    model: string | null
    is_personal: number | null
    archived_at: number | null
    kind: string | null
    bound_agent_member_id: string | null
    team_id: string | null
    created_at: number
  }
  type TeamRow = {
    id: string
    name: string
    admin_user_id: string
    created_at: number
  }
  type ApprovalRow = {
    id: string
    task_id: string
    room_id: string
    asked_of_id: string
    action: string
    summary: string
    detail: string | null
    decision: string | null
    resolved_by: string | null
    created_at: number
    resolved_at: number | null
  }
  type RoomPrefRow = {
    user_id: string
    room_id: string
    pinned: number
    muted: number
    updated_at: number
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
    team_id: string | null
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
    thread_id: string | null
    forward_json: string | null
    file_json: string | null
    recalled_at: number | null
    created_at: number
    agent_member_id: string | null
    reply_to_message_id: string | null
    reply_to_sender_name: string | null
    reply_to_digest: string | null
    mentions_json: string | null
    edited_at: number | null
  }

  /**
   * Groups raw (emoji, user_id, user_name) rows — already ordered by
   * created_at ASC by the caller's SQL — into MessageReactionGroup[]. Both the
   * within-group order (userIds/userNames) and the across-group order (which
   * emoji's group comes first) follow first-appearance in `rows`, i.e. click
   * order end to end — see the doc comment on listReactionsForMessageStmt.
   */
  function reactionRowsToGroups(
    rows: { emoji: ReactionEmoji; user_id: string; user_name: string }[],
  ): MessageReactionGroup[] {
    const order: ReactionEmoji[] = []
    const groups = new Map<ReactionEmoji, MessageReactionGroup>()
    for (const row of rows) {
      let group = groups.get(row.emoji)
      if (!group) {
        group = { emoji: row.emoji, userIds: [], userNames: [] }
        groups.set(row.emoji, group)
        order.push(row.emoji)
      }
      group.userIds.push(row.user_id)
      group.userNames.push(row.user_name)
    }
    return order.map((emoji) => groups.get(emoji) as MessageReactionGroup)
  }

  /** The full reaction aggregation for one message — empty array if none. */
  function reactionGroupsForMessage(messageId: string): MessageReactionGroup[] {
    const rows = listReactionsForMessageStmt.all(messageId) as {
      emoji: ReactionEmoji
      user_id: string
      user_name: string
    }[]
    return reactionRowsToGroups(rows)
  }

  function messageRowToChatMessage(row: MessageRow): ChatMessage {
    const message: ChatMessage = {
      id: row.id,
      roomId: row.room_id,
      kind: row.kind,
      senderId: row.sender_id,
      senderName: row.sender_name,
      text: row.text,
      createdAt: row.created_at,
      taskId: row.task_id ?? undefined,
      threadId: row.thread_id ?? undefined,
      agentMemberId: row.agent_member_id ?? undefined,
    }
    // Recalled: the row stays in the timeline at its place, but the content is
    // gone from EVERY serialization exit (this function is the single row ->
    // ChatMessage conversion, so history, REST reads, and forward sources are
    // all covered at once). The original stays in the DB for audit only.
    // `replyTo` and `reactions` are deliberately left unset on this early
    // return too: a recalled message's own quote-in / reaction aggregation
    // are gone from every serialization exit the same way text/file/forward
    // are (recall_message in wsHub.ts actively clears the reactions rows;
    // replyTo simply isn't populated below). `mentions`/`editedAt` (Wave B)
    // join that list for the same reason: both describe the now-hidden text
    // (who it summoned, whether it was edited), so a recalled bubble reads
    // as a clean withdrawal with no leftover metadata about content nobody
    // can see anymore.
    if (row.recalled_at !== null && row.recalled_at !== undefined) {
      message.text = ''
      message.recalledAt = row.recalled_at
      return message
    }
    if (row.forward_json) {
      try {
        message.forward = JSON.parse(row.forward_json) as ForwardBundle
      } catch (err) {
        // Corrupt JSON degrades to "no bundle" rather than taking the whole
        // message (and every message around it) down with a parse throw.
        console.error(`[db] failed to parse forward_json for message ${row.id}:`, err)
      }
    }
    if (row.file_json) {
      try {
        message.file = JSON.parse(row.file_json) as MessageFile
      } catch (err) {
        // Same degrade-not-crash treatment as forward_json above.
        console.error(`[db] failed to parse file_json for message ${row.id}:`, err)
      }
    }
    // 结构化提及 (Wave B): same degrade-not-crash treatment as forward_json/
    // file_json above. Presence of this field (vs. undefined) is exactly the
    // signal getRoomListMeta() below branches on — see the ensureColumn
    // comment on `mentions_json` for the full dual-track rationale.
    if (row.mentions_json) {
      try {
        message.mentions = JSON.parse(row.mentions_json) as ChatMessage['mentions']
      } catch (err) {
        console.error(`[db] failed to parse mentions_json for message ${row.id}:`, err)
      }
    }
    // 消息编辑 (Wave B): a plain timestamp, no parsing needed. Also stripped
    // on the recalled-message early return above, for the same reason
    // `mentions` is — it describes state of the now-hidden text, and a
    // recalled bubble should read as a clean withdrawal with no leftover
    // "was this edited" metadata about content nobody can see anymore.
    if (row.edited_at !== null && row.edited_at !== undefined) {
      message.editedAt = row.edited_at
    }
    // 引用回复 (Wave A1): the three columns are the frozen send-time snapshot
    // (see the ensureColumn comment above) — read back verbatim, never
    // recomputed against the referenced message's current state.
    if (row.reply_to_message_id) {
      message.replyTo = {
        messageId: row.reply_to_message_id,
        senderName: row.reply_to_sender_name ?? '',
        digest: row.reply_to_digest ?? '',
      }
    }
    // 表情回应 (Wave A2): inlined on every serialization exit through this
    // function (room_history, getMessageById, getMessagesByIds), per
    // protocol.ts's "empty array === omitted" convention.
    const reactions = reactionGroupsForMessage(row.id)
    if (reactions.length > 0) {
      message.reactions = reactions
    }
    return message
  }

  /**
   * One-line room-list digest of a message row, prepared server-side per the
   * RoomLastMessage contract: file -> «[文件] 名称», forward -> bundle title,
   * recalled -> «撤回了一条消息» (client prefixes the sender name), plain ->
   * raw text (client truncates).
   */
  function lastMessageDigest(row: MessageRow): string {
    if (row.recalled_at !== null && row.recalled_at !== undefined) return '撤回了一条消息'
    if (row.file_json) {
      try {
        const file = JSON.parse(row.file_json) as MessageFile
        if (file && typeof file.name === 'string') return `[文件] ${file.name}`
      } catch {
        // fall through to text
      }
    }
    if (row.forward_json) {
      try {
        const bundle = JSON.parse(row.forward_json) as ForwardBundle
        if (bundle && typeof bundle.title === 'string') return bundle.title
      } catch {
        // fall through to text
      }
    }
    return row.text
  }

  function accountRowToRecord(row: AccountRow): AccountRecord {
    const passwordHash = row.password_hash || null
    return {
      id: row.id,
      name: row.name,
      passwordHash,
      salt: row.salt || null,
      isAdmin: row.is_admin === 1,
      avatar: row.avatar || null,
      createdAt: row.created_at,
      // A row with no credential is a legacy `POST /api/join` user: it owns
      // rooms and history, so the name stays claimable instead of being taken.
      claimable: !passwordHash,
    }
  }

  function inviteRowToCode(row: InviteRow): InviteCode {
    return {
      code: row.code,
      createdBy: row.created_by,
      createdAt: row.created_at,
      usedBy: row.used_by,
      usedAt: row.used_at,
      expiresAt: row.expires_at,
      // NULL (pre-migration rows, or any unrecognized value) reads as
      // 'member' — the behaviour every invite code had before role existed.
      role: row.role === 'admin' ? 'admin' : 'member',
    }
  }

  function roomMemberIds(roomId: string): string[] {
    const rows = listRoomMemberIdsStmt.all(roomId) as { user_id: string }[]
    return rows.map((r) => r.user_id)
  }

  function roomRowToRoom(row: RoomRow): Room {
    const room: Room = {
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      memberIds: roomMemberIds(row.id),
    }
    if (row.provider_id) room.providerId = row.provider_id
    if (row.model) room.model = row.model
    if (row.is_personal) room.isPersonal = true
    if (row.kind === 'workbench' || row.kind === 'dm') room.kind = row.kind
    if (row.bound_agent_member_id) room.boundAgentMemberId = row.bound_agent_member_id
    if (row.team_id) room.teamId = row.team_id
    return room
  }

  /** Team membership, ordered by join time — see team_members' PK comment. */
  function teamMemberIds(teamId: string): string[] {
    const rows = listTeamMemberIdsStmt.all(teamId) as { user_id: string }[]
    return rows.map((r) => r.user_id)
  }

  function teamRowToTeam(row: TeamRow): Team {
    return {
      id: row.id,
      name: row.name,
      adminUserId: row.admin_user_id,
      createdAt: row.created_at,
      memberIds: teamMemberIds(row.id),
    }
  }

  function approvalRowToApproval(row: ApprovalRow): ApprovalRecord {
    return {
      approvalId: row.id,
      taskId: row.task_id,
      roomId: row.room_id,
      askedOfId: row.asked_of_id,
      action: row.action as 'command' | 'patch' | 'network',
      summary: row.summary,
      detail: row.detail ?? undefined,
      decision: row.decision === 'accept' || row.decision === 'reject' ? row.decision : null,
      resolvedBy: row.resolved_by,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    }
  }

  function roomPrefRowToPref(row: RoomPrefRow): RoomPref {
    return { roomId: row.room_id, pinned: row.pinned === 1, muted: row.muted === 1 }
  }

  /**
   * Deletes one provider row and detaches any room that pointed straight at
   * it (back to the server default). Shared by the public `deleteProvider`
   * and `deleteTeam`'s cascade so there is exactly one place a provider row
   * actually goes away — see deleteTeam's doc comment for why the cascade
   * must NOT promote a team-scoped provider to global instead of deleting it.
   */
  function deleteProviderRow(providerId: string): boolean {
    clearRoomProviderStmt.run(providerId)
    return deleteProviderStmt.run(providerId).changes > 0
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
    if (row.api_key) {
      // THE decryption boundary for provider keys. Everything upstream of this
      // function (resolve.ts, butler.ts, the runtimes, the connectivity test)
      // sees plaintext and needs no crypto awareness; everything downstream is
      // ciphertext. A null means the master key changed — leave `apiKey`
      // undefined and flag it, so no caller can mistake ciphertext for a key.
      const plain = decryptSecret(row.api_key)
      if (plain === null) stored.apiKeyUnreadable = true
      else stored.apiKey = plain
    }
    if (row.runtime === 'claude-code' || row.runtime === 'codex') stored.runtime = row.runtime
    if (row.team_id) stored.teamId = row.team_id
    return stored
  }

  // --- boot housekeeping for the account system ---------------------------
  // Expired sessions are dead weight; clearing them on boot keeps the table
  // from growing without bound on a long-lived server.
  {
    const pruned = deleteExpiredSessionsStmt.run(Date.now()).changes
    if (pruned > 0) console.log(`[db] pruned ${pruned} expired session(s)`)
  }

  // Tell the operator what the upgrade left behind. These are users created by
  // the old passwordless join endpoint: they still own rooms and history, they
  // just have no credential yet. Registering with the same name claims one.
  {
    const claimable = (countClaimableStmt.get() as { n: number }).n
    const withPassword = (countWithPasswordStmt.get() as { n: number }).n
    if (claimable > 0) {
      console.log(
        `[db] ${claimable} legacy account(s) have no password and cannot log in. ` +
          `Registering with the same name claims one, inheriting its rooms and history.`
      )
    }
    if (withPassword === 0) {
      console.log('[db] no account has a password yet — the next registration becomes the admin.')
    }
  }

  return {
    sqlite,

    /**
     * Creates a real account. `passwordHash`/`salt` come from
     * accounts/passwords.ts — this layer never touches crypto.
     *
     * The legacy `users.token` column is NOT NULL UNIQUE and cannot be dropped
     * in place, so it is filled with a random value that nothing reads: all
     * authentication now goes through the `sessions` table.
     */
    createAccount(input: {
      name: string
      passwordHash: string
      salt: string
      isAdmin?: boolean
    }): AccountRecord {
      const id = nanoid()
      const createdAt = Date.now()
      insertUserStmt.run({
        id,
        name: input.name,
        token: nanoid(48),
        passwordHash: input.passwordHash,
        salt: input.salt,
        isAdmin: input.isAdmin ? 1 : 0,
        createdAt,
      })
      return {
        id,
        name: input.name,
        passwordHash: input.passwordHash,
        salt: input.salt,
        isAdmin: input.isAdmin === true,
        avatar: null,
        createdAt,
        claimable: false,
      }
    },

    /**
     * Every account whose name matches case-insensitively, oldest first.
     *
     * Returns a list rather than a single row on purpose: the old passwordless
     * join endpoint had no uniqueness check, so an existing database really can
     * hold several users called "Calvin". The claim logic in accounts/service.ts
     * needs to see all of them to decide safely.
     */
    findAccountsByName(name: string): AccountRecord[] {
      const rows = findAccountsByNameStmt.all(name.trim()) as AccountRow[]
      return rows.map(accountRowToRecord)
    },

    getAccountById(id: string): AccountRecord | null {
      const row = getAccountByIdStmt.get(id) as AccountRow | undefined
      return row ? accountRowToRecord(row) : null
    },

    /** Sets (or replaces) a user's credential. This is how a legacy account is claimed. */
    setPassword(userId: string, passwordHash: string, salt: string): void {
      setPasswordStmt.run(passwordHash, salt, userId)
    },

    setAdmin(userId: string, isAdmin: boolean): void {
      setAdminStmt.run(isAdmin ? 1 : 0, userId)
    },

    /** Accounts that have a real credential. Zero means the server still needs bootstrapping. */
    countAccountsWithPassword(): number {
      return (countWithPasswordStmt.get() as { n: number }).n
    },

    /** Legacy passwordless users still waiting to be claimed. */
    countClaimableAccounts(): number {
      return (countClaimableStmt.get() as { n: number }).n
    },

    hasPersonalRoom(userId: string): boolean {
      return hasPersonalRoomStmt.get(userId) !== undefined
    },

    // --- sessions ---------------------------------------------------------

    /** Mints a session token for `userId`, valid for `ttlMs`. */
    createSession(userId: string, ttlMs: number = SESSION_TTL_MS): { token: string; expiresAt: number } {
      const token = nanoid(48)
      const createdAt = Date.now()
      const expiresAt = createdAt + ttlMs
      insertSessionStmt.run({ token, userId, createdAt, expiresAt, lastSeenAt: createdAt })
      return { token, expiresAt }
    },

    /**
     * Resolves a session token to its account, refreshing `last_seen_at`.
     *
     * The refresh is throttled to once a minute per token: this runs on every
     * authenticated request, and an unconditional UPDATE would turn each read
     * into a write.
     */
    getAccountByToken(token: string): AccountRecord | null {
      const row = getSessionAccountStmt.get(token, Date.now()) as
        | (AccountRow & { last_seen_at: number })
        | undefined
      if (!row) return null
      const now = Date.now()
      if (now - row.last_seen_at > LAST_SEEN_REFRESH_MS) touchSessionStmt.run(now, token)
      return accountRowToRecord(row)
    },

    /**
     * Session-token lookup in the shape the rest of the server expects.
     *
     * Kept under its original name and signature because wsHub.ts calls it
     * directly for the `auth` frame; only the storage behind it changed, from
     * the permanent `users.token` column to an expiring session row.
     */
    getUserByToken(token: string): User | null {
      const row = getSessionAccountStmt.get(token, Date.now()) as
        | (AccountRow & { last_seen_at: number })
        | undefined
      if (!row) return null
      const now = Date.now()
      if (now - row.last_seen_at > LAST_SEEN_REFRESH_MS) touchSessionStmt.run(now, token)
      return { id: row.id, name: row.name, avatar: row.avatar || undefined }
    },

    /** Logout: invalidates exactly one device's token. */
    revokeSession(token: string): boolean {
      return deleteSessionStmt.run(token).changes > 0
    },

    /** Signs a user out everywhere — for a lost device or a password change. */
    revokeAllSessions(userId: string): number {
      return deleteUserSessionsStmt.run(userId).changes
    },

    /** Live (unexpired) session count for a user, i.e. how many devices are signed in. */
    countActiveSessions(userId: string): number {
      return (countUserSessionsStmt.get(userId, Date.now()) as { n: number }).n
    },

    // --- invite codes -----------------------------------------------------

    createInviteCode(
      code: string,
      createdBy: string,
      ttlMs: number = INVITE_TTL_MS,
      role: InviteRole = 'member',
    ): InviteCode {
      const createdAt = Date.now()
      const expiresAt = createdAt + ttlMs
      insertInviteStmt.run({ code, createdBy, createdAt, expiresAt, role })
      return { code, createdBy, createdAt, usedBy: null, usedAt: null, expiresAt, role }
    },

    /**
     * Atomically burns a code. Returns false when it does not exist, was
     * already used, or has expired — the caller cannot tell these apart, which
     * is fine: they all mean "this code will not let you in".
     */
    consumeInviteCode(code: string, usedBy: string): boolean {
      const now = Date.now()
      return consumeInviteStmt.run({ code, usedBy, usedAt: now, now }).changes > 0
    },

    /** Points an already-consumed code at the account that ended up using it. */
    attributeInviteCode(code: string, userId: string): void {
      attributeInviteStmt.run(userId, code)
    },

    listUnusedInviteCodes(): InviteCode[] {
      const rows = listUnusedInvitesStmt.all(Date.now()) as InviteRow[]
      return rows.map(inviteRowToCode)
    },

    /**
     * Looks up a code regardless of used/expired state — used right after
     * {@link consumeInviteCode} to read back the `role` it was issued with,
     * since consuming only sets `used_by` and never deletes the row.
     */
    getInviteCode(code: string): InviteCode | null {
      const row = getInviteByCodeStmt.get(code) as InviteRow | undefined
      return row ? inviteRowToCode(row) : null
    },

    getUserById(id: string): User | null {
      const row = getUserByIdStmt.get(id) as UserRow | undefined
      return row ? { id: row.id, name: row.name, avatar: row.avatar || undefined } : null
    },

    listUsers(): User[] {
      const rows = listUsersStmt.all() as UserRow[]
      return rows.map((r) => ({ id: r.id, name: r.name, avatar: r.avatar || undefined }))
    },

    /**
     * Renames an account. The display name IS the login identity (see
     * accounts/service.ts), but nothing here touches `sessions` — those key
     * off `user_id`, not name, so every existing token (on every device)
     * stays valid straight through a rename. Uniqueness is the caller's job
     * (routes.ts, via `findAccountsByName`), same division as registration.
     */
    updateUserName(userId: string, name: string): void {
      updateUserNameStmt.run(name, userId)
    },

    /** Sets or clears (`null`) a user's avatar. See `User.avatar` in the protocol for the accepted shapes. */
    updateUserAvatar(userId: string, avatar: string | null): void {
      updateUserAvatarStmt.run(avatar, userId)
    },

    /**
     * Creates a room and adds `creatorId` as its first (and, for personal
     * workspaces and workbench sessions, only) member.
     *
     * `options.kind: 'workbench'` + `boundAgentMemberId` land the 路线 1
     * 工作台 room in one write — see Room.kind in the protocol. The bound
     * agent must already exist (hired by the caller first, same as any other
     * agent_joined flow); this layer just records the id, it does not hire.
     *
     * `options.kind: 'dm'` (2026-08-21 成员私聊) lands a bare two-human room:
     * this call only adds `creatorId`, same as any other kind — the caller
     * (routes.ts `POST /api/dm`) adds the second member with `addRoomMember`
     * right after, so the two-INSERT sequence stays outside this layer rather
     * than teaching `createRoom` a second-member special case.
     */
    createRoom(
      name: string,
      creatorId: string,
      isPersonal = false,
      options?: { kind?: 'workbench' | 'dm'; boundAgentMemberId?: string },
    ): Room {
      const id = nanoid()
      const createdAt = Date.now()
      const kind = options?.kind ?? null
      const boundAgentMemberId = options?.boundAgentMemberId ?? null
      // 建群自动归属 (2026-08-22, see protocol.ts Room.teamId): if the creator
      // belongs to EXACTLY one team, the new room inherits it; 0 or >1 teams
      // leaves it unassigned (an admin sorts it out later via PATCH
      // /api/rooms/:id/team). Applies uniformly to every room kind — chat,
      // workbench, dm and personal workspaces alike — since they all funnel
      // through this one constructor.
      const memberTeamIds = listTeamIdsForUserStmt.all(creatorId) as { team_id: string }[]
      const teamId = memberTeamIds.length === 1 ? (memberTeamIds[0]?.team_id ?? null) : null
      const tx = sqlite.transaction(() => {
        insertRoomStmt.run({
          id,
          name,
          sessionId: null,
          isPersonal: isPersonal ? 1 : 0,
          kind,
          boundAgentMemberId,
          teamId,
          createdAt,
        })
        addRoomMemberStmt.run(id, creatorId, createdAt)
      })
      tx()
      const room: Room = { id, name, createdAt, memberIds: [creatorId] }
      if (isPersonal) room.isPersonal = true
      if (kind === 'workbench' || kind === 'dm') room.kind = kind
      if (boundAgentMemberId) room.boundAgentMemberId = boundAgentMemberId
      if (teamId) room.teamId = teamId
      return room
    },

    /** Admin re-assignment of a room's team — see PATCH /api/rooms/:id/team. */
    updateRoomTeam(id: string, teamId: string | null): Room | null {
      updateRoomTeamStmt.run(teamId, id)
      const row = getRoomByIdStmt.get(id) as RoomRow | undefined
      return row ? roomRowToRoom(row) : null
    },

    /** Returns only LIVE rooms `userId` is a member of. Archived ones are excluded. */
    listRoomsForUser(userId: string): Room[] {
      const rows = listRoomsForUserStmt.all(userId) as RoomRow[]
      return rows.map(roomRowToRoom)
    },

    /**
     * Rooms this user archived. Nothing in the product surfaces these yet — the
     * accessor exists so the data is reachable without a manual SQL session,
     * which is the entire point of archiving rather than deleting.
     */
    listArchivedRoomsForUser(userId: string): (Room & { archivedAt: number })[] {
      const rows = listArchivedRoomsForUserStmt.all(userId) as RoomRow[]
      return rows.map((row) => ({ ...roomRowToRoom(row), archivedAt: row.archived_at ?? 0 }))
    },

    /**
     * A LIVE room, or null.
     *
     * Archived rooms deliberately read as missing here, and that single line is
     * what makes "delete the group" mean something across the whole server:
     * every REST module, the websocket hub and the agent manager gate on this
     * call, so an archived room stops accepting tasks, messages, uploads and
     * member changes without any of them needing to know archiving exists.
     * Use {@link getRoomByIdIncludingArchived} when you specifically want the
     * row back regardless of state.
     */
    getRoomById(id: string): (Room & { sessionId: string | null }) | null {
      const row = getRoomByIdStmt.get(id) as RoomRow | undefined
      if (!row || row.archived_at !== null) return null
      return { ...roomRowToRoom(row), sessionId: row.session_id }
    },

    /** The room row whether or not it was archived. For archive/restore paths only. */
    getRoomByIdIncludingArchived(
      id: string,
    ): (Room & { sessionId: string | null; archivedAt: number | null }) | null {
      const row = getRoomByIdStmt.get(id) as RoomRow | undefined
      if (!row) return null
      return { ...roomRowToRoom(row), sessionId: row.session_id, archivedAt: row.archived_at }
    },

    /**
     * Marks a room as gone WITHOUT destroying anything: messages, events, tasks,
     * versions, agents and the workspace directory all stay exactly where they
     * are. Returns false when the room does not exist or was already archived.
     */
    archiveRoom(id: string, at: number = Date.now()): boolean {
      return archiveRoomStmt.run(at, id).changes > 0
    },

    /** Undoes {@link archiveRoom}. The room and everything in it comes back intact. */
    restoreRoom(id: string): boolean {
      return restoreRoomStmt.run(id).changes > 0
    },

    addRoomMember(roomId: string, userId: string) {
      addRoomMemberStmt.run(roomId, userId, Date.now())
    },

    removeRoomMember(roomId: string, userId: string) {
      removeRoomMemberStmt.run(roomId, userId)
    },

    isRoomMember(roomId: string, userId: string): boolean {
      return isRoomMemberStmt.get(roomId, userId) !== undefined
    },

    /** The existing live 'dm' room between these two users, if any. See `findDmRoomStmt`. */
    findDmRoom(userId1: string, userId2: string): Room | null {
      const row = findDmRoomStmt.get(userId1, userId2) as { id: string } | undefined
      if (!row) return null
      const roomRow = getRoomByIdStmt.get(row.id) as RoomRow | undefined
      return roomRow && roomRow.archived_at === null ? roomRowToRoom(roomRow) : null
    },

    /** True iff `userId1` and `userId2` are both members of at least one live room. */
    usersShareRoom(userId1: string, userId2: string): boolean {
      return usersShareRoomStmt.get(userId1, userId2) !== undefined
    },

    updateRoomSessionId(id: string, sessionId: string) {
      updateRoomSessionIdStmt.run(sessionId, id)
    },

    /**
     * PATCH /api/rooms/:id rename. Caller (routes.ts) has already applied the
     * per-kind authorization + 1..60-char validation from protocol.ts; this is
     * a plain unconditional write.
     */
    updateRoomName(id: string, name: string) {
      updateRoomNameStmt.run(name, id)
    },

    /**
     * Point a room at a (provider, model) pair. Passing null for both resets
     * the room to the server default. Changing the pair does NOT clear the
     * stored session id — the session key is namespaced by runtime+provider,
     * so a mismatched id is simply ignored and a fresh session starts.
     */
    updateRoomModel(id: string, providerId: string | null, model: string | null) {
      updateRoomModelStmt.run(providerId, model, id)
    },

    /**
     * Binds a workbench session to its one colleague, once hiring finishes.
     * `createRoom`'s `options.kind` sets `kind` at creation time; the bound
     * agent is set here, one call later, because a fresh room has to exist
     * before an agent can be hired INTO it (see agents/service.ts `hire`).
     */
    setRoomBoundAgent(id: string, agentMemberId: string) {
      updateRoomBoundAgentStmt.run(agentMemberId, id)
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
        threadId: message.threadId ?? null,
        forwardJson: message.forward ? JSON.stringify(message.forward) : null,
        fileJson: message.file ? JSON.stringify(message.file) : null,
        createdAt: message.createdAt,
        agentMemberId: message.agentMemberId ?? null,
        replyToMessageId: message.replyTo?.messageId ?? null,
        replyToSenderName: message.replyTo?.senderName ?? null,
        replyToDigest: message.replyTo?.digest ?? null,
        mentionsJson: message.mentions ? JSON.stringify(message.mentions) : null,
        // Never set on insert — a message starts unedited by definition, and
        // edit_message()/editMessageStmt below is the only writer of this
        // column going forward.
        editedAt: message.editedAt ?? null,
      })
    },

    listRecentMessages(roomId: string, limit: number): ChatMessage[] {
      const rows = listRecentMessagesStmt.all(roomId, limit) as MessageRow[]
      return rows.map(messageRowToChatMessage)
    },

    /**
     * Every message in `ids` that actually belongs to `roomId`, in no
     * particular order. Ids that don't exist, or exist in a different room,
     * are silently absent from the result — callers that need "all ids
     * resolved" compare the returned count/set against the input themselves
     * (see the forward endpoint in routes.ts).
     */
    getMessagesByIds(roomId: string, ids: string[]): ChatMessage[] {
      if (ids.length === 0) return []
      const rows = getMessagesByIdsStmt(ids.length).all(roomId, ...ids) as MessageRow[]
      return rows.map(messageRowToChatMessage)
    },

    insertAgentEvent(event: AgentEvent, id: string = nanoid()) {
      insertAgentEventStmt.run({
        id,
        // Room-level agent-lifecycle events have no task.
        taskId: 'taskId' in event ? event.taskId : null,
        roomId: event.roomId,
        json: JSON.stringify(event),
        createdAt: event.createdAt,
      })
    },

    listAgentEvents(roomId: string): AgentEvent[] {
      const rows = listAgentEventsStmt.all(roomId) as { json: string }[]
      return rows.map((r) => JSON.parse(r.json) as AgentEvent)
    },

    // --- Wave B1 history pagination ----------------------------------------

    /**
     * One page strictly older than `beforeMessageId` (not including it),
     * oldest -> newest — same ordering convention as listRecentMessages().
     * Returns null when `beforeMessageId` doesn't resolve to a message in
     * this room (foreign/stale id); routes.ts turns that into a 400 rather
     * than silently degrading to some other page.
     */
    listMessagesBefore(
      roomId: string,
      beforeMessageId: string,
      limit: number
    ): { messages: ChatMessage[]; hasMore: boolean } | null {
      const cursor = getMessageCursorStmt.get(roomId, beforeMessageId) as
        | { createdAt: number; rowSeq: number }
        | undefined
      if (!cursor) return null
      // Ask for one extra row to detect "more remain" without a second query.
      const rows = listMessagesBeforeStmt.all(
        roomId,
        cursor.createdAt,
        cursor.createdAt,
        cursor.rowSeq,
        limit + 1
      ) as MessageRow[]
      const hasMore = rows.length > limit
      const page = hasMore ? rows.slice(0, limit) : rows
      // DESC (closest-to-cursor-first) -> ASC (oldest-first).
      page.reverse()
      return { messages: page.map(messageRowToChatMessage), hasMore }
    },

    /**
     * hasMore for the default (no `before`) page: true when at least one
     * message exists older than `oldestMessageId`. Only worth calling when
     * that page came back full (== limit rows) — routes.ts skips the call
     * otherwise (a partial page already means "reached the start of
     * history").
     */
    hasOlderMessages(roomId: string, oldestMessageId: string): boolean {
      const cursor = getMessageCursorStmt.get(roomId, oldestMessageId) as
        | { createdAt: number; rowSeq: number }
        | undefined
      if (!cursor) return false
      return (
        hasOlderMessagesStmt.get(roomId, cursor.createdAt, cursor.createdAt, cursor.rowSeq) !== undefined
      )
    },

    /**
     * Task events whose createdAt falls within [fromCreatedAt, toCreatedAt],
     * inclusive of both ends — the `before`-page event window (see
     * protocol.ts's GET /api/rooms/:id/messages comment).
     */
    listAgentEventsInWindow(roomId: string, fromCreatedAt: number, toCreatedAt: number): AgentEvent[] {
      const rows = listAgentEventsInWindowStmt.all(roomId, fromCreatedAt, toCreatedAt) as {
        json: string
      }[]
      return rows.map((r) => JSON.parse(r.json) as AgentEvent)
    },

    // --- approvals (路线 1 · 工作台) ---------------------------------------

    /** Records a fresh `approval_prompt`. Storage only — emitting the event is the manager's job. */
    insertApproval(input: {
      approvalId: string
      taskId: string
      roomId: string
      askedOfId: string
      action: 'command' | 'patch' | 'network'
      summary: string
      detail?: string
      createdAt: number
    }): void {
      insertApprovalStmt.run({
        id: input.approvalId,
        taskId: input.taskId,
        roomId: input.roomId,
        askedOfId: input.askedOfId,
        action: input.action,
        summary: input.summary,
        detail: input.detail ?? null,
        createdAt: input.createdAt,
      })
    },

    getApproval(approvalId: string): ApprovalRecord | null {
      const row = getApprovalStmt.get(approvalId) as ApprovalRow | undefined
      return row ? approvalRowToApproval(row) : null
    },

    /**
     * Flips a pending approval to a decision. The `decision IS NULL` guard in
     * the UPDATE is what makes this idempotent: a second resolve of the same
     * row (double-click, race between two tabs, or a cancel racing a human's
     * answer) simply changes nothing and reports false — the caller (manager)
     * turns that into the `error` frame documented on `resolve_approval`.
     */
    resolveApproval(
      approvalId: string,
      decision: 'accept' | 'reject',
      resolvedBy: string | null,
      resolvedAt: number = Date.now(),
    ): boolean {
      return resolveApprovalStmt.run({ id: approvalId, decision, resolvedBy, resolvedAt }).changes > 0
    },

    /** Every still-pending approval for a task — what `cancelTask` must void. */
    listPendingApprovalsForTask(taskId: string): ApprovalRecord[] {
      const rows = listPendingApprovalsForTaskStmt.all(taskId) as ApprovalRow[]
      return rows.map(approvalRowToApproval)
    },

    // --- room_prefs (per-user pinned/muted, Wave A3/A4) --------------------

    /** Every saved pref for `userId`. Rooms with no row default to unpinned/unmuted client-side. */
    listRoomPrefs(userId: string): RoomPref[] {
      const rows = listRoomPrefsStmt.all(userId) as RoomPrefRow[]
      return rows.map(roomPrefRowToPref)
    },

    getRoomPref(userId: string, roomId: string): RoomPref | null {
      const row = getRoomPrefStmt.get(userId, roomId) as RoomPrefRow | undefined
      return row ? roomPrefRowToPref(row) : null
    },

    /**
     * Applies a partial patch on top of the existing row (or defaults) and
     * writes a full row back. Idempotent: re-applying the same patch writes
     * the same values again via the ON CONFLICT upsert, so a retried PUT
     * (client retry, double-click) never errors or drifts.
     */
    putRoomPref(userId: string, roomId: string, patch: RoomPrefPatch): RoomPref {
      const existing = getRoomPrefStmt.get(userId, roomId) as RoomPrefRow | undefined
      const pinned = patch.pinned ?? (existing ? existing.pinned === 1 : false)
      const muted = patch.muted ?? (existing ? existing.muted === 1 : false)
      upsertRoomPrefStmt.run({
        userId,
        roomId,
        pinned: pinned ? 1 : 0,
        muted: muted ? 1 : 0,
        updatedAt: Date.now(),
      })
      return { roomId, pinned, muted }
    },

    /** Advances `userId`'s read cursor for `roomId` to `at` (default now). Never moves it backwards. */
    markRoomRead(roomId: string, userId: string, at: number = Date.now()): void {
      markRoomReadStmt.run({ roomId, userId, at })
    },

    /**
     * Unread counts for every room `userId` is a member of. `unread` excludes
     * the user's own messages; `mentioned` is true when any unread message's
     * text contains the user's display name (simple substring match).
     */
    getUnreadCounts(userId: string): { roomId: string; unread: number; mentioned: boolean }[] {
      const user = getUserByIdStmt.get(userId) as UserRow | undefined
      const mentionNeedle = user?.name ?? ''
      const rows = getUnreadCountsStmt.all({ userId, mentionNeedle }) as {
        roomId: string
        unread: number
        mentionedCount: number
      }[]
      return rows.map((r) => ({ roomId: r.roomId, unread: r.unread, mentioned: r.mentionedCount > 0 }))
    },

    // --- recall / message-anchored read state / room-list meta -------------

    /** One message, scoped to a room, sanitized (a recalled message reads back with no content). */
    getMessageById(roomId: string, messageId: string): ChatMessage | null {
      const row = getMessageByIdStmt.get(roomId, messageId) as MessageRow | undefined
      return row ? messageRowToChatMessage(row) : null
    },

    /**
     * Marks a message recalled. Returns false when it does not exist in this
     * room or was already recalled. Policy checks (own message, recall window)
     * are the caller's job — this is just the storage flip.
     */
    recallMessage(roomId: string, messageId: string, at: number = Date.now()): boolean {
      return recallMessageStmt.run(at, messageId, roomId).changes > 0
    },

    /**
     * Overwrites a message's text in place and stamps `editedAt` (Wave B).
     * Returns false when it does not exist in this room or is recalled —
     * see editMessageStmt's WHERE clause, the storage-layer half of "已撤回
     * 不可编辑". Policy checks (own message, edit window, not file/forward,
     * non-blank text) are the caller's job (wsHub.ts), same division as
     * recallMessage above. No history of the previous text is kept — this
     * IS the overwrite, not an append.
     */
    editMessage(roomId: string, messageId: string, text: string, editedAt: number = Date.now()): boolean {
      return editMessageStmt.run({ roomId, messageId, text, editedAt }).changes > 0
    },

    // --- message_reactions (Wave A2) ----------------------------------------

    /** The emoji `userId` currently has on `messageId`, or null if none. */
    getReaction(messageId: string, userId: string): ReactionEmoji | null {
      const row = getReactionStmt.get(messageId, userId) as { emoji: ReactionEmoji } | undefined
      return row?.emoji ?? null
    },

    /** Sets (or replaces) `userId`'s single reaction on `messageId`. */
    setReaction(messageId: string, userId: string, emoji: ReactionEmoji, createdAt: number = Date.now()): void {
      upsertReactionStmt.run({ messageId, userId, emoji, createdAt })
    },

    /** Removes `userId`'s reaction from `messageId`, if any (no-op if absent). */
    removeReaction(messageId: string, userId: string): void {
      deleteReactionStmt.run(messageId, userId)
    },

    /** Full current aggregation for one message — see reactionGroupsForMessage(). */
    getReactionsForMessage(messageId: string): MessageReactionGroup[] {
      return reactionGroupsForMessage(messageId)
    },

    /**
     * Deletes every reaction on `messageId` — called when a message is
     * recalled (protocol.ts: "撤回消息时顺带清掉它的 reactions"). Returns
     * true iff any row existed, so the caller can decide whether the
     * follow-up empty `message_reactions` broadcast is worth sending.
     */
    clearReactionsForMessage(messageId: string): boolean {
      return deleteReactionsForMessageStmt.run(messageId).changes > 0
    },

    /**
     * Advances `userId`'s message-anchored read cursor for `roomId` to
     * `messageId`. FORWARD-ONLY, compared by messages.rowid (insertion order),
     * never by id string. Returns false when the message is unknown to the
     * room or the cursor would not strictly advance — both are harmless
     * no-ops, not errors.
     */
    advanceReadState(roomId: string, userId: string, messageId: string): boolean {
      const exists = messageRowidStmt.get(messageId, roomId)
      if (!exists) return false
      return (
        advanceReadStateStmt.run({ userId, roomId, messageId, updatedAt: Date.now() }).changes > 0
      )
    },

    /** The message id `userId` has read up to in `roomId`, or null = never read. */
    getLastReadMessageId(roomId: string, userId: string): string | null {
      const row = getReadStateStmt.get(userId, roomId) as
        | { last_read_message_id: string }
        | undefined
      return row?.last_read_message_id ?? null
    },

    /**
     * This user's room-list view of one room: latest-message digest, unread
     * count (capped at 99 per protocol), and whether any unread message
     * @-mentions them. Strictly per-user — never broadcast the result.
     *
     * 双轨判定 (Wave B): an unread message with a structured `mentions_json`
     * is judged ONLY by messageMentionsUser() — id membership or `all`,
     * never a text scan. An unread message WITHOUT one (every message sent
     * before this feature, and — until Composer.tsx starts populating
     * send_message.mentions — every message sent today) still falls back to
     * the legacy `@<displayName>` substring scan via
     * unreadMentionLegacyStmt. This is what drives the room-list badge, the
     * `@` notification sound and RoomListMeta.unreadMention alike — they all
     * read this one field, so there is exactly one judgment source, just two
     * tracks feeding it depending on which era the message is from.
     *
     * RETIREMENT: the substring track can be deleted once (a) the web
     * Composer always sends structured `mentions` on every send (no more
     * plain-text @typing) AND (b) enough time has passed that no room's
     * unread window can still contain a pre-migration message (in practice:
     * once nobody has an unread backlog old enough to predate this column —
     * conservatively, once every account has read past this deploy at least
     * once). Until both hold, deleting it would silently stop badging older
     * unread mentions that are still sitting unread.
     */
    getRoomListMeta(roomId: string, userId: string): RoomListMeta {
      const lastReadId =
        (getReadStateStmt.get(userId, roomId) as { last_read_message_id: string } | undefined)
          ?.last_read_message_id ?? null
      const unread = (unreadCountStmt.get({ roomId, lastReadId }) as { n: number }).n
      const user = getUserByIdStmt.get(userId) as UserRow | undefined
      // The needle includes the '@': the badge is about being summoned, not
      // about any passing use of the name. LIKE is ASCII-case-insensitive,
      // matching the existing case-insensitive mention convention (CJK names
      // have no case). Track 1 only — track 2 never touches text.
      const needle = user?.name ? `@${user.name}` : ''
      let mentioned = unreadMentionLegacyStmt.get({ roomId, lastReadId, needle }) !== undefined
      if (!mentioned) {
        const structuredRows = unreadMentionsStructuredStmt.all({ roomId, lastReadId }) as {
          mentions_json: string
        }[]
        mentioned = structuredRows.some((r) => messageMentionsUser(r.mentions_json, userId))
      }
      const meta: RoomListMeta = {
        unreadCount: Math.min(unread, 99),
        unreadMention: mentioned,
      }
      const lastRow = lastMessageStmt.get(roomId) as MessageRow | undefined
      if (lastRow) {
        const lastMessage: RoomLastMessage = {
          senderId: lastRow.sender_id,
          senderName: lastRow.sender_name,
          kind: lastRow.kind,
          text: lastMessageDigest(lastRow),
          createdAt: lastRow.created_at,
        }
        if (lastRow.recalled_at !== null && lastRow.recalled_at !== undefined) {
          lastMessage.recalled = true
        }
        meta.lastMessage = lastMessage
      }
      return meta
    },

    // --- providers --------------------------------------------------------
    // These return StoredProvider (apiKey included). Route handlers MUST pass
    // them through toPublicProvider() before responding.

    createProvider(input: NewProviderInput): StoredProvider {
      const id = nanoid()
      const createdAt = Date.now()
      insertProviderStmt.run({
        id,
        name: input.name,
        kind: input.kind,
        enabled: input.enabled === false ? 0 : 1,
        models: JSON.stringify(input.models ?? []),
        wire: input.wire ?? null,
        baseUrl: input.baseUrl || null,
        // THE encryption boundary. Callers hand us a plaintext key; the column
        // only ever receives `enc:v1:…` (or, with no master key available,
        // whatever it received — see encryptSecret's degradation note).
        apiKey: input.apiKey ? encryptSecret(input.apiKey) : null,
        runtime: input.runtime ?? null,
        teamId: input.teamId ?? null,
        createdAt,
      })
      const created = getProviderByIdStmt.get(id) as ProviderRow
      return providerRowToStored(created)
    },

    listProviders(): StoredProvider[] {
      const rows = listProvidersStmt.all() as ProviderRow[]
      return rows.map(providerRowToStored)
    },

    getProviderById(id: string): StoredProvider | null {
      const row = getProviderByIdStmt.get(id) as ProviderRow | undefined
      return row ? providerRowToStored(row) : null
    },

    countProviders(): number {
      const row = countProvidersStmt.get() as { n: number }
      return row.n
    },

    /** Applies only the keys present in `patch`; returns the updated row. */
    updateProvider(id: string, patch: ProviderPatch): StoredProvider | null {
      const existing = getProviderByIdStmt.get(id) as ProviderRow | undefined
      if (!existing) return null

      const sets: string[] = []
      const values: unknown[] = []
      if (patch.name !== undefined) {
        sets.push('name = ?')
        values.push(patch.name)
      }
      if (patch.enabled !== undefined) {
        sets.push('enabled = ?')
        values.push(patch.enabled ? 1 : 0)
      }
      if (patch.models !== undefined) {
        sets.push('models = ?')
        values.push(JSON.stringify(patch.models))
      }
      if (patch.wire !== undefined) {
        sets.push('wire = ?')
        values.push(patch.wire)
      }
      if (patch.baseUrl !== undefined) {
        sets.push('base_url = ?')
        values.push(patch.baseUrl || null)
      }
      if (patch.apiKey !== undefined) {
        // '' is an explicit "forget the stored key"; undefined never gets here.
        // A replacement key is encrypted with a fresh IV, same as on create.
        sets.push('api_key = ?')
        values.push(patch.apiKey ? encryptSecret(patch.apiKey) : null)
      }
      if (patch.runtime !== undefined) {
        sets.push('runtime = ?')
        values.push(patch.runtime)
      }
      if (patch.teamId !== undefined) {
        // null clears back to global/shared; a string re-scopes to that team.
        // See ProviderPatch.teamId's doc comment — owner-API only.
        sets.push('team_id = ?')
        values.push(patch.teamId)
      }

      if (sets.length > 0) {
        sqlite.prepare(`UPDATE providers SET ${sets.join(', ')} WHERE id = ?`).run(...values, id)
      }
      const row = getProviderByIdStmt.get(id) as ProviderRow
      return providerRowToStored(row)
    },

    /** Deletes a provider and detaches any room that pointed at it. */
    deleteProvider(id: string): boolean {
      const tx = sqlite.transaction((providerId: string) => deleteProviderRow(providerId))
      return tx(id) as boolean
    },

    // --- teams --------------------------------------------------------------
    // See protocol.ts Team. Room visibility is untouched by any of this —
    // team membership only scopes which providers a room's model picker and
    // resolveTaskTarget/targetForAgent may see (providers/resolve.ts's
    // providerVisibleToRoom).

    /** `adminUserId` is added as a member too — team_members is the single source of truth for membership. */
    createTeam(name: string, adminUserId: string): Team {
      const id = nanoid()
      const createdAt = Date.now()
      const tx = sqlite.transaction(() => {
        insertTeamStmt.run({ id, name, adminUserId, createdAt })
        addTeamMemberStmt.run(id, adminUserId, createdAt)
      })
      tx()
      return { id, name, adminUserId, createdAt, memberIds: [adminUserId] }
    },

    listTeams(): Team[] {
      const rows = listTeamsStmt.all() as TeamRow[]
      return rows.map(teamRowToTeam)
    },

    /** Teams `userId` belongs to (any role) — used for GET /api/teams as a non-admin. */
    listTeamsForUser(userId: string): Team[] {
      const rows = listTeamsForUserStmt.all(userId) as TeamRow[]
      return rows.map(teamRowToTeam)
    },

    getTeam(id: string): Team | null {
      const row = getTeamByIdStmt.get(id) as TeamRow | undefined
      return row ? teamRowToTeam(row) : null
    },

    /** Applies only the keys present in `patch`; returns the updated row, or null if `id` doesn't exist. */
    updateTeam(id: string, patch: { name?: string; adminUserId?: string }): Team | null {
      const existing = getTeamByIdStmt.get(id) as TeamRow | undefined
      if (!existing) return null
      const sets: string[] = []
      const values: unknown[] = []
      if (patch.name !== undefined) {
        sets.push('name = ?')
        values.push(patch.name)
      }
      if (patch.adminUserId !== undefined) {
        sets.push('admin_user_id = ?')
        values.push(patch.adminUserId)
      }
      if (sets.length > 0) {
        sqlite.prepare(`UPDATE teams SET ${sets.join(', ')} WHERE id = ?`).run(...values, id)
      }
      const row = getTeamByIdStmt.get(id) as TeamRow
      return teamRowToTeam(row)
    },

    /**
     * Deletes a team and its whole scope, atomically:
     *   - every provider ROW scoped to this team is deleted outright (reusing
     *     the exact same per-row deletion `deleteProvider` uses — including
     *     detaching any room that pointed straight at one), NEVER promoted to
     *     global. A team-private API key must not become every room's key
     *     just because the team that owned it went away.
     *   - every room that belonged to this team has its `teamId` cleared
     *     (back to "unassigned"; the room and its history are untouched).
     *   - membership rows are dropped, then the team row itself.
     * Agent members pinned to one of the deleted providers are left as-is —
     * same graceful-degradation contract `targetForAgent` already has for any
     * missing/disabled provider (falls back to the room default, logs a
     * warning, on that colleague's next task).
     */
    deleteTeam(id: string): boolean {
      const tx = sqlite.transaction((teamId: string) => {
        const providerIds = (listProviderIdsForTeamStmt.all(teamId) as { id: string }[]).map((r) => r.id)
        for (const providerId of providerIds) deleteProviderRow(providerId)
        clearRoomsTeamStmt.run(teamId)
        sqlite.prepare(`DELETE FROM team_members WHERE team_id = ?`).run(teamId)
        return deleteTeamStmt.run(teamId).changes > 0
      })
      return tx(id) as boolean
    },

    /** Returns the updated team, or null if `teamId` doesn't exist. Idempotent (INSERT OR IGNORE). */
    addTeamMember(teamId: string, userId: string): Team | null {
      if (!getTeamByIdStmt.get(teamId)) return null
      addTeamMemberStmt.run(teamId, userId, Date.now())
      return teamRowToTeam(getTeamByIdStmt.get(teamId) as TeamRow)
    },

    /** Returns the updated team, or null if `teamId` doesn't exist. Removing the last member (even the admin) is allowed — the team row itself is untouched. */
    removeTeamMember(teamId: string, userId: string): Team | null {
      if (!getTeamByIdStmt.get(teamId)) return null
      removeTeamMemberStmt.run(teamId, userId)
      return teamRowToTeam(getTeamByIdStmt.get(teamId) as TeamRow)
    },

    /** Real accounts that belong to no team at all — GET /api/owner/teams's `unassignedUserIds`. */
    listUnassignedUserIds(): string[] {
      const rows = sqlite
        .prepare(`SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM team_members)`)
        .all() as { id: string }[]
      return rows.map((r) => r.id)
    },
  }
}
