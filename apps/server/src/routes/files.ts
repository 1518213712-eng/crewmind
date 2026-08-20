// Shared-folder REST endpoints: partitions, in-browser editing, and edit locks.
//
// The listing and upload endpoints stay in ../routes.ts (they predate this
// module and moving them would break the wiring in index.ts, which this
// workstream does not own). Everything NEW lives here.
//
// AUTH: every endpoint takes `Authorization: Bearer <token>` and checks room
// membership — with exactly two deliberate exceptions, both talking to the
// OnlyOffice document server, which is not one of our users:
//   GET  /api/rooms/:id/files/onlyoffice/download  — authorized by a one-shot ticket
//   POST /api/onlyoffice/callback                  — authorized by JWT + our own ticket
// Both are documented at their handlers.

import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AgentEvent, FilePartition, User } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import { config } from '../config'
import type { Db } from '../db'
import {
  contentDispositionHeader,
  describeWorkspaceFile,
  ensureRoomWorkspace,
  resolveSafeWorkspacePath,
  roomPartitionDir,
  roomWorkspaceDir,
  uniqueNameIn,
} from '../files'
import { captureVersion } from '../preview/versionStore'
import { redeemDownloadToken } from '../sharedfolder/downloadTokens'
import { acquireLock, lockHeldByOther, releaseLock } from '../sharedfolder/locks'
import { migrateWorkspacePartitions } from '../sharedfolder/migrate'
import { buildEditorSession, handleOnlyofficeCallback } from '../sharedfolder/onlyoffice'
import { PARTITION_DIRS, isKnowledgeRootFile, isPartition } from '../sharedfolder/partitions'

export interface FileRoutesDeps {
  db: Db
  workspacesDir: string
  /** Delivers room-level events (e.g. file_edited) to connected clients. */
  broadcastEvent?: (roomId: string, event: AgentEvent) => void
}

function requireAuth(db: Db, request: FastifyRequest, reply: FastifyReply): User | null {
  const user = userFromAuthHeader(db, request.headers.authorization)
  if (!user) {
    reply.code(401)
    reply.send({ error: 'Unauthorized' })
    return null
  }
  return user
}

/** Non-members get the same 404 as a missing room, so the response never confirms it exists. */
function requireRoom(db: Db, id: string, userId: string, reply: FastifyReply) {
  const room = db.getRoomById(id)
  if (!room || !db.isRoomMember(id, userId)) {
    reply.code(404)
    reply.send({ error: 'Room not found' })
    return null
  }
  return room
}

/**
 * Resolves a caller-supplied path to an existing regular file inside the room
 * workspace, or answers the request and returns null.
 *
 * Every write path in this module goes through here — the traversal guard is
 * not optional and is not re-implemented anywhere.
 */
function resolveExistingFile(
  workspacesDir: string,
  roomId: string,
  relPath: string,
  reply: FastifyReply,
): { abs: string; stat: fs.Stats } | null {
  const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)
  const abs = resolveSafeWorkspacePath(workspaceDir, relPath)
  if (!abs) {
    reply.code(400)
    reply.send({ error: 'invalid path' })
    return null
  }
  let stat: fs.Stats
  try {
    stat = fs.statSync(abs)
  } catch {
    reply.code(404)
    reply.send({ error: 'File not found' })
    return null
  }
  if (!stat.isFile()) {
    reply.code(404)
    reply.send({ error: 'File not found' })
    return null
  }
  return { abs, stat }
}

function bodyPath(request: FastifyRequest): string {
  const body = request.body as { path?: unknown } | undefined
  return typeof body?.path === 'string' ? body.path.trim() : ''
}

function queryPath(request: FastifyRequest): string {
  const { path: relPath } = request.query as { path?: string }
  return typeof relPath === 'string' ? relPath.trim() : ''
}

// uniqueNameIn moved to ../files.ts so the upload endpoint (routes.ts) can
// share the exact same collision-avoidance behavior.

export function registerFileRoutes(app: FastifyInstance, deps: FileRoutesDeps): void {
  const { db, workspacesDir, broadcastEvent } = deps

  /** Persist + broadcast, same contract as routes.ts's emitRoomEvent. */
  function emitRoomEvent(roomId: string, event: AgentEvent) {
    try {
      db.insertAgentEvent(event)
    } catch (err) {
      console.error(`[files] failed to persist ${event.type} in room ${roomId}:`, err)
    }
    broadcastEvent?.(roomId, event)
  }

  // One-time, non-destructive upgrade of existing workspaces. Runs here rather
  // than in index.ts (not owned by this workstream); it is idempotent and
  // cheap, so registration time is a fine place for it.
  try {
    migrateWorkspacePartitions(workspacesDir)
  } catch (err) {
    console.error('[sharedfolder] partition upgrade failed; continuing with the existing layout:', err)
  }

  // --- move -----------------------------------------------------------------

  /**
   * The ONLY physical move in the shared folder, and it is human-triggered.
   * A snapshot is captured at the OLD path first: version history is keyed by
   * relPath, so the move starts a fresh chain and the pre-move state would
   * otherwise only be reachable under a name that no longer exists.
   */
  app.post('/api/rooms/:id/files/move', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const relPath = bodyPath(request)
    if (!relPath) {
      reply.code(400)
      return { error: 'path is required' }
    }
    const body = request.body as { partition?: unknown } | undefined
    if (!isPartition(body?.partition)) {
      reply.code(400)
      return { error: `partition must be one of: ${Object.keys(PARTITION_DIRS).join(', ')}` }
    }
    const partition: FilePartition = body.partition

    if (isKnowledgeRootFile(relPath)) {
      reply.code(400)
      return { error: '团队知识文档（CREWMIND.md）不属于任何分区，不能移动' }
    }

    const held = lockHeldByOther(db, id, relPath, user.id)
    if (held) {
      reply.code(409)
      return { error: `${held.userName} 正在编辑这个文件，暂时不能移动`, lock: held }
    }

    const resolved = resolveExistingFile(workspacesDir, id, relPath, reply)
    if (!resolved) return

    ensureRoomWorkspace(workspacesDir, id)
    const targetDir = roomPartitionDir(workspacesDir, id, partition)
    const basename = path.posix.basename(relPath)

    let targetName: string
    try {
      targetName = uniqueNameIn(targetDir, basename)
    } catch (err) {
      reply.code(500)
      return { error: err instanceof Error ? err.message : String(err) }
    }
    const targetRel = `${PARTITION_DIRS[partition]}/${targetName}`
    const targetAbs = path.join(targetDir, targetName)

    if (path.resolve(targetAbs) === path.resolve(resolved.abs)) {
      // Already where it was asked to go — report success with the file as-is
      // rather than a confusing no-op error.
      return { file: describeWorkspaceFile(id, relPath, resolved.stat) }
    }

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    try {
      captureVersion(db, id, workspaceDir, relPath)
    } catch (err) {
      console.error(`[sharedfolder] pre-move snapshot failed for ${relPath} in room ${id}:`, err)
    }

    try {
      fs.renameSync(resolved.abs, targetAbs)
    } catch (err) {
      reply.code(500)
      return { error: `move failed: ${err instanceof Error ? err.message : String(err)}` }
    }

    // The lock (if the caller held it themselves) refers to a path that no
    // longer exists; drop it rather than leave an unreleasable entry behind.
    releaseLock(db, id, relPath, user.id)

    let stat: fs.Stats
    try {
      stat = fs.statSync(targetAbs)
    } catch {
      reply.code(500)
      return { error: 'move failed: destination is unreadable' }
    }
    return { file: describeWorkspaceFile(id, targetRel, stat) }
  })

  // --- delete ---------------------------------------------------------------

  /**
   * Deletion is recoverable by construction: a snapshot is captured first, so
   * the bytes survive in the immutable version store and stay downloadable via
   * GET /files/versions even though the workspace entry is gone.
   */
  app.delete('/api/rooms/:id/files', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const relPath = queryPath(request)
    if (!relPath) {
      reply.code(400)
      return { error: 'path query param is required' }
    }
    if (isKnowledgeRootFile(relPath)) {
      reply.code(400)
      return { error: '团队知识文档（CREWMIND.md）请在群知识面板里编辑，不能在这里删除' }
    }

    const held = lockHeldByOther(db, id, relPath, user.id)
    if (held) {
      reply.code(409)
      return { error: `${held.userName} 正在编辑这个文件，暂时不能删除`, lock: held }
    }

    const resolved = resolveExistingFile(workspacesDir, id, relPath, reply)
    if (!resolved) return

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    try {
      // A null return is not a failure: it means the current bytes are already
      // identical to the newest stored version, which is just as recoverable.
      // Only a thrown error means nothing was preserved.
      captureVersion(db, id, workspaceDir, relPath)
    } catch (err) {
      // Refusing here is the point of the endpoint. A delete we cannot undo is
      // a different, worse operation than the one the user asked for.
      console.error(`[sharedfolder] pre-delete snapshot failed for ${relPath} in room ${id}:`, err)
      reply.code(500)
      return { error: '删除前的版本快照失败，为避免不可恢复的删除，已中止' }
    }

    try {
      fs.unlinkSync(resolved.abs)
    } catch (err) {
      reply.code(500)
      return { error: `delete failed: ${err instanceof Error ? err.message : String(err)}` }
    }
    releaseLock(db, id, relPath, user.id)
    return { ok: true }
  })

  // --- locks ----------------------------------------------------------------

  /** Takes the lock, and doubles as the heartbeat: every call pushes `expiresAt` out. */
  app.post('/api/rooms/:id/files/lock', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const relPath = bodyPath(request)
    if (!relPath) {
      reply.code(400)
      return { error: 'path is required' }
    }
    const resolved = resolveExistingFile(workspacesDir, id, relPath, reply)
    if (!resolved) return

    const result = acquireLock(db, id, relPath, user, { ttlMs: config.fileLockTtlMs })
    if (!result.ok) {
      reply.code(409)
      return { error: `${result.lock.userName} 正在编辑这个文件`, lock: result.lock }
    }
    return { lock: result.lock }
  })

  app.delete('/api/rooms/:id/files/lock', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const relPath = queryPath(request)
    if (!relPath) {
      reply.code(400)
      return { error: 'path query param is required' }
    }
    // Scoped to the holder: releasing is not a way to evict somebody else's
    // editor. A lock held by another member lapses on its own instead.
    releaseLock(db, id, relPath, user.id)
    return { ok: true }
  })

  // --- editor ---------------------------------------------------------------

  app.post('/api/rooms/:id/files/editor', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const relPath = bodyPath(request)
    if (!relPath) {
      reply.code(400)
      return { error: 'path is required' }
    }

    // Optional app-theme hint -> OnlyOffice uiTheme. Rejected (not ignored)
    // when present but not a known value, so a client typo surfaces instead of
    // silently opening the wrong theme.
    const body = request.body as { theme?: unknown } | undefined
    let theme: 'light' | 'dark' | undefined
    if (body?.theme !== undefined) {
      if (body.theme !== 'light' && body.theme !== 'dark') {
        reply.code(400)
        return { error: "theme must be 'light' or 'dark'" }
      }
      theme = body.theme
    }

    const held = lockHeldByOther(db, id, relPath, user.id)
    if (held) {
      reply.code(409)
      return { error: `${held.userName} 正在编辑这个文件`, lock: held }
    }

    const result = await buildEditorSession({ roomId: id, relPath, user, workspacesDir, ...(theme ? { theme } : {}) })
    if (!result.ok) {
      reply.code(result.status)
      return result.code ? { error: result.error, code: result.code } : { error: result.error }
    }

    // Opening the editor takes the lock immediately. Waiting for the client's
    // first heartbeat would leave a window where an agent could start writing
    // the file the human is already looking at.
    const lock = acquireLock(db, id, relPath, user, { ttlMs: config.fileLockTtlMs })
    const response: { session: typeof result.session; lock?: unknown } = { session: result.session }
    if (lock.ok) response.lock = lock.lock
    return response
  })

  /**
   * The document server fetches the file here. NO BEARER AUTH BY DESIGN — this
   * is a server-to-server GET that carries no Authorization header. The
   * one-shot ticket is the whole credential, and it is bound to exactly one
   * (room, path) pair; the traversal guard still runs on top of it.
   */
  app.get('/api/rooms/:id/files/onlyoffice/download', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { token } = request.query as { token?: string }

    const redeemed = redeemDownloadToken(token)
    if (!redeemed.ok) {
      reply.code(401)
      return { error: redeemed.error }
    }
    if (redeemed.roomId !== id) {
      reply.code(401)
      return { error: 'token does not match this room' }
    }

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const abs = resolveSafeWorkspacePath(workspaceDir, redeemed.relPath)
    if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      reply.code(404)
      return { error: 'File not found' }
    }

    reply.header('Content-Type', 'application/octet-stream')
    reply.header('Content-Disposition', contentDispositionHeader(path.basename(abs)))
    return reply.send(fs.createReadStream(abs))
  })

  /**
   * Save callback from the document server. NO BEARER AUTH BY DESIGN — the
   * document server is not one of our users. Authenticity comes from the JWT in
   * the body; authorization over WHICH file may be written comes from the
   * ticket we signed into the callback URL ourselves. See ../sharedfolder/onlyoffice.ts.
   */
  app.post('/api/onlyoffice/callback', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    const query = request.query as { token?: unknown }

    // Some document server versions put the signed body in the Authorization
    // header instead of the body's `token` field. Accept either.
    if (body.token === undefined) {
      const header = request.headers.authorization
      const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null
      if (match) body.token = match[1]
    }

    let result
    try {
      result = await handleOnlyofficeCallback(query, body, {
        db,
        workspacesDir,
        onSaved: ({ roomId, relPath, version, editedById }) => {
          // Surfaces the human edit in the main flow ("小王 编辑了 方案.docx").
          // Distinct from file_version, which lives inside a task's card.
          const editor = db.getUserById(editedById)
          emitRoomEvent(roomId, {
            type: 'file_edited',
            roomId,
            relPath,
            version,
            editedBy: editor?.name ?? '成员',
            createdAt: Date.now(),
          })
        },
      })
    } catch (err) {
      console.error('[onlyoffice] unexpected error handling callback:', err)
      result = { error: 1 as const, message: 'internal error' }
    }

    // Always HTTP 200: the document server reads the `error` field, and a
    // non-200 status makes it report an opaque failure to the user instead.
    reply.code(200)
    return result
  })

}
