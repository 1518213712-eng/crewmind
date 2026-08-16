// Room purge — the one genuinely irreversible room operation. See
// protocol.ts, "DELETE /api/rooms/:id/purge" (决策 2026-08-16), for the full
// contract this mirrors exactly.
//
// TWO-STEP BY DESIGN: DELETE /api/rooms/:id (routes.ts) archives a room —
// members-only, fully reversible via POST /api/rooms/:id/restore. THIS route
// only operates on an already-archived room (400 otherwise), so the
// destructive path always requires a deliberate "archive it, then come back
// and purge it" sequence. It is also ADMIN ONLY, unlike every other room
// action in this server (routes.ts's "everyone may act" convention) — purge
// is the one place that convention deliberately breaks.
//
// WHAT SURVIVES: usage_records (billing history, already denormalized with
// roomName — see usage/store.ts) is never touched here.
//
// WHAT'S DELETED (matches the protocol comment, plus task/lock bookkeeping
// that would otherwise dangle once the room and its agent members are gone):
// messages, agent_events, room_members, room_reads, read_state, file_versions,
// room_memory, agent_handoff, agent_members, routing_habits, schedules,
// agent_tasks, agent_thread_messages, agent_context_cursor, file_locks,
// room_folder_assignments, room_capabilities, the search index, and the rooms
// row itself. Every table not owned by db.ts (agent_members, room_memory,
// ... — see each module's own ensureSchema()) may not exist yet on a server
// where that feature was never touched, hence the sqlite_master guard below.
//
// DISK: the workspace directory, the file-versions cache and the preview-
// cache directory are removed AFTER the db transaction commits — the db row
// being gone is what makes the room "purged"; disk cleanup is best-effort on
// top of that and never rolls the transaction back if it fails (mirrors the
// close-sockets-is-best-effort pattern in routes/account.ts). Path safety:
// `roomId` is validated to contain no separators before any fs call, and the
// resolved target must sit strictly inside its expected root — an id crafted
// like `../../etc` can never make it out of `workspaces/`, `.file-versions/`
// or `.preview-cache/`.

import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authUserFromAuthHeader } from '../auth'
import type { AuthUser } from '../accounts/types'
import type { Db } from '../db'
import { roomWorkspaceDir } from '../files'
import { previewCacheRootFor } from '../preview'
import { versionsRootFor } from '../preview/versionStore'
import { removeRoomFromIndex } from '../search'

export interface PurgeRoutesDeps {
  db: Db
  workspacesDir: string
}

/** Tables owned by feature modules (agents/, habits/, schedules/, ...) whose
 * schema is created lazily on first use — may genuinely not exist yet. */
function tableExists(sqlite: Db['sqlite'], table: string): boolean {
  return (
    sqlite
      .prepare(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?`)
      .get(table) !== undefined
  )
}

function deleteWhere(sqlite: Db['sqlite'], table: string, column: string, value: string): void {
  if (!tableExists(sqlite, table)) return
  sqlite.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(value)
}

/**
 * Deletes every row belonging to `roomId` across the whole schema, in one
 * transaction, EXCEPT usage_records. Table/column names verified against the
 * actual CREATE TABLE statements in db.ts, agents/store.ts, habits/store.ts,
 * schedules/store.ts, preview/versionStore.ts, sharedfolder/locks.ts and
 * tasks/store.ts — not guessed.
 */
function purgeRoomData(db: Db, roomId: string): void {
  const sqlite = db.sqlite
  const tx = sqlite.transaction(() => {
    // agent_handoff is keyed by agent_member_id, not room_id — resolve via
    // the room's agent_members first.
    if (tableExists(sqlite, 'agent_handoff') && tableExists(sqlite, 'agent_members')) {
      sqlite
        .prepare(
          `DELETE FROM agent_handoff WHERE agent_member_id IN (SELECT id FROM agent_members WHERE room_id = ?)`,
        )
        .run(roomId)
    }
    deleteWhere(sqlite, 'agent_members', 'room_id', roomId)
    deleteWhere(sqlite, 'room_memory', 'room_id', roomId)
    deleteWhere(sqlite, 'routing_habits', 'room_id', roomId)
    deleteWhere(sqlite, 'file_versions', 'room_id', roomId)
    deleteWhere(sqlite, 'schedules', 'room_id', roomId)
    deleteWhere(sqlite, 'file_locks', 'room_id', roomId)
    deleteWhere(sqlite, 'agent_tasks', 'room_id', roomId)
    deleteWhere(sqlite, 'agent_thread_messages', 'room_id', roomId)
    deleteWhere(sqlite, 'agent_context_cursor', 'room_id', roomId)
    deleteWhere(sqlite, 'room_folder_assignments', 'room_id', roomId)
    // 能力包体系 (2026-08-16): room-level capability enablement — see
    // ../roomCapabilities/store.ts. A room's opt-in list is meaningless once
    // the room itself is gone.
    deleteWhere(sqlite, 'room_capabilities', 'room_id', roomId)
    // Not in the protocol's explicit list, but a scope='room' budget row
    // (see Budget in protocol.ts) would otherwise survive as a phantom entry
    // pointing at a room that no longer exists — usage_records is billing
    // HISTORY and stays; a budget CAP is config, and config for a gone room
    // is dead weight, not a record worth keeping.
    if (tableExists(sqlite, 'budgets')) {
      sqlite.prepare(`DELETE FROM budgets WHERE scope = 'room' AND scope_id = ?`).run(roomId)
    }
    // read_state / room_reads / agent_events / messages / room_members / rooms
    // are all created unconditionally by openDb(), so no guard needed.
    sqlite.prepare(`DELETE FROM read_state WHERE room_id = ?`).run(roomId)
    sqlite.prepare(`DELETE FROM room_reads WHERE room_id = ?`).run(roomId)
    // Full-text/plain search index: table choice (search_fts vs search_plain)
    // is decided at runtime by search/index.ts — reuse its own logic rather
    // than re-guessing which table backs it here.
    removeRoomFromIndex(db, roomId)
    sqlite.prepare(`DELETE FROM agent_events WHERE room_id = ?`).run(roomId)
    sqlite.prepare(`DELETE FROM messages WHERE room_id = ?`).run(roomId)
    sqlite.prepare(`DELETE FROM room_members WHERE room_id = ?`).run(roomId)
    sqlite.prepare(`DELETE FROM rooms WHERE id = ?`).run(roomId)
    // usage_records: deliberately untouched. Billing history survives the room.
  })
  tx()
}

/** Resolves `child` and verifies it sits strictly inside `parent` (or equals it). Null on escape. */
function assertWithin(parent: string, child: string): string | null {
  const resolvedParent = path.resolve(parent)
  const resolvedChild = path.resolve(child)
  if (resolvedChild === resolvedParent) return resolvedChild
  if (resolvedChild.startsWith(resolvedParent + path.sep)) return resolvedChild
  return null
}

/**
 * Best-effort disk cleanup for a room already purged from the db. Never
 * throws — a failure here is logged and swallowed, since the db state is
 * already the source of truth and is already gone.
 */
function removeRoomDirs(workspacesDir: string, roomId: string): void {
  // Defense in depth on top of assertWithin() below: a roomId that could ever
  // reach a path separator or a bare "..": refuse before touching the disk.
  if (!roomId || roomId.includes('/') || roomId.includes('\\') || roomId === '.' || roomId === '..') {
    console.error(`[purge] refusing disk cleanup for suspicious roomId ${JSON.stringify(roomId)}`)
    return
  }

  const roomWorkspace = roomWorkspaceDir(workspacesDir, roomId)
  const versionsDir = versionsRootFor(roomWorkspace, roomId)
  const previewDir = previewCacheRootFor(roomWorkspace, roomId)

  const targets: Array<{ label: string; dir: string; root: string }> = [
    { label: 'workspace', dir: roomWorkspace, root: workspacesDir },
    { label: 'file-versions', dir: versionsDir, root: path.join(workspacesDir, '..', '.file-versions') },
    { label: 'preview-cache', dir: previewDir, root: path.join(workspacesDir, '..', '.preview-cache') },
  ]

  for (const { label, dir, root } of targets) {
    const safe = assertWithin(root, dir)
    if (!safe) {
      console.error(`[purge] refusing to remove ${label} dir outside its root: ${dir}`)
      continue
    }
    try {
      fs.rmSync(safe, { recursive: true, force: true })
    } catch (err) {
      console.error(`[purge] failed to remove ${label} dir for room ${roomId}:`, err)
    }
  }
}

export function registerPurgeRoutes(app: FastifyInstance, deps: PurgeRoutesDeps): void {
  const { db, workspacesDir } = deps

  /** Same 403-not-404 convention as routes/account.ts: purge's existence isn't a secret. */
  function requireAdmin(request: FastifyRequest, reply: FastifyReply): AuthUser | null {
    const user = authUserFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    if (!user.isAdmin) {
      reply.code(403)
      reply.send({ error: '需要管理员权限' })
      return null
    }
    return user
  }

  app.delete('/api/rooms/:id/purge', async (request, reply) => {
    const admin = requireAdmin(request, reply)
    if (!admin) return

    const { id } = request.params as { id: string }
    const room = db.getRoomByIdIncludingArchived(id)
    if (!room) {
      reply.code(404)
      return { error: 'Room not found' }
    }
    if (!room.archivedAt) {
      reply.code(400)
      return { error: '请先删除（归档）该群聊，再执行彻底删除' }
    }

    purgeRoomData(db, id)
    // Disk cleanup only after the transaction has committed — see file header.
    removeRoomDirs(workspacesDir, id)

    return { ok: true }
  })
}
