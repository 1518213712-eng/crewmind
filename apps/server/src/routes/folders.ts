// Per-user room-list folders — REST surface. See protocol.ts, "Room folders"
// (决策 2026-08-16), for the full contract this mirrors exactly: pure
// presentation, personal to the caller, no WS frames.
//
// GET    /api/me/folders                       -> { folders, assignments }
// POST   /api/me/folders        { name }        -> { folder }   (409 on dup)
// PATCH  /api/me/folders/:id    { name?, order? } -> { folder }
// DELETE /api/me/folders/:id                    -> { ok: true }
// PUT    /api/me/folders/assign { roomId, folderId } -> { ok: true }
//
// Every route follows the codebase's not-yours-looks-like-missing convention
// (see routes/habits.ts's comment): a folder or room the caller can't touch
// answers 404, the same as a genuinely nonexistent one, never 403 — folder ids
// and room ids are otherwise-opaque, so there's nothing to protect by
// distinguishing "not yours" from "doesn't exist".

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { User } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { createFolderStore, type FolderStore } from '../folders'

export interface FolderRoutesDeps {
  db: Db
}

const NAME_MIN = 1
const NAME_MAX = 24

/** Trims and length-checks a folder name. Returns null when invalid. */
function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length < NAME_MIN || trimmed.length > NAME_MAX) return null
  return trimmed
}

const DUP_NAME_ERROR = '已存在同名文件夹'
const FOLDER_NOT_FOUND_ERROR = 'Folder not found'
const ROOM_NOT_FOUND_ERROR = 'Room not found'

export function registerFolderRoutes(app: FastifyInstance, deps: FolderRoutesDeps): void {
  const { db } = deps
  const folders: FolderStore = createFolderStore(db.sqlite)

  function requireUser(request: FastifyRequest, reply: FastifyReply): User | null {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    return user
  }

  // --- GET /api/me/folders ---------------------------------------------
  app.get('/api/me/folders', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    // assignmentsFor() prunes rooms the user has since left before reading.
    return { folders: folders.list(user.id), assignments: folders.assignmentsFor(user.id) }
  })

  // --- POST /api/me/folders ----------------------------------------------
  app.post('/api/me/folders', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    const body = (request.body ?? {}) as { name?: unknown }
    const name = normalizeName(body.name)
    if (!name) {
      reply.code(400)
      return { error: `name must be ${NAME_MIN}-${NAME_MAX} characters` }
    }
    const result = folders.create(user.id, name)
    if (!result.ok) {
      reply.code(409)
      return { error: DUP_NAME_ERROR }
    }
    return { folder: result.folder }
  })

  // --- PATCH /api/me/folders/:id ------------------------------------------
  app.patch('/api/me/folders/:id', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const body = (request.body ?? {}) as { name?: unknown; order?: unknown }

    const patch: { name?: string; order?: number } = {}
    if (body.name !== undefined) {
      const name = normalizeName(body.name)
      if (!name) {
        reply.code(400)
        return { error: `name must be ${NAME_MIN}-${NAME_MAX} characters` }
      }
      patch.name = name
    }
    if (body.order !== undefined) {
      if (typeof body.order !== 'number' || !Number.isFinite(body.order)) {
        reply.code(400)
        return { error: 'order must be a number' }
      }
      patch.order = body.order
    }

    const result = folders.patch(user.id, id, patch)
    if (!result.ok) {
      if (result.error === 'conflict') {
        reply.code(409)
        return { error: DUP_NAME_ERROR }
      }
      reply.code(404)
      return { error: FOLDER_NOT_FOUND_ERROR }
    }
    return { folder: result.folder }
  })

  // --- DELETE /api/me/folders/:id -----------------------------------------
  app.delete('/api/me/folders/:id', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!folders.remove(user.id, id)) {
      reply.code(404)
      return { error: FOLDER_NOT_FOUND_ERROR }
    }
    return { ok: true }
  })

  // --- PUT /api/me/folders/assign ------------------------------------------
  app.put('/api/me/folders/assign', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    const body = (request.body ?? {}) as { roomId?: unknown; folderId?: unknown }

    if (typeof body.roomId !== 'string' || !body.roomId) {
      reply.code(400)
      return { error: 'roomId is required' }
    }
    const roomId = body.roomId

    let folderId: string | null
    if (body.folderId === null || body.folderId === undefined) {
      folderId = null
    } else if (typeof body.folderId === 'string' && body.folderId) {
      folderId = body.folderId
    } else {
      reply.code(400)
      return { error: 'folderId must be a string or null' }
    }

    // Caller must be a member of the room.
    if (!db.isRoomMember(roomId, user.id)) {
      reply.code(404)
      return { error: ROOM_NOT_FOUND_ERROR }
    }
    // The folder, if any, must be the caller's own.
    if (folderId !== null && !folders.get(user.id, folderId)) {
      reply.code(404)
      return { error: FOLDER_NOT_FOUND_ERROR }
    }

    folders.assign(user.id, roomId, folderId)
    return { ok: true }
  })
}
