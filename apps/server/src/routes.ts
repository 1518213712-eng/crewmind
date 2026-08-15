import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { nanoid } from 'nanoid'
import type { WorkspaceFile } from '../../../packages/shared/src/protocol'
import { userFromAuthHeader } from './auth'
import type { Db } from './db'
import {
  ensureRoomWorkspace,
  listWorkspaceFiles,
  resolveSafeWorkspacePath,
  roomUploadsDir,
  roomWorkspaceDir,
} from './files'

export interface RouteDeps {
  db: Db
  workspacesDir: string
}

function requireAuth(db: Db, request: FastifyRequest, reply: FastifyReply) {
  const user = userFromAuthHeader(db, request.headers.authorization)
  if (!user) {
    reply.code(401)
    reply.send({ error: 'Unauthorized' })
    return null
  }
  return user
}

export function registerRoutes(app: FastifyInstance, deps: RouteDeps) {
  const { db, workspacesDir } = deps

  app.post('/api/join', async (request, reply) => {
    const body = request.body as { name?: unknown } | undefined
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    const { user, token } = db.createUser(name)
    return { token, user }
  })

  app.get('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { rooms: db.listRooms() }
  })

  app.post('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const body = request.body as { name?: unknown } | undefined
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    const room = db.createRoom(name)
    ensureRoomWorkspace(workspacesDir, room.id)
    return { room }
  })

  app.get('/api/rooms/:id/messages', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomById(id)
    if (!room) {
      reply.code(404)
      return { error: 'Room not found' }
    }
    const { limit } = request.query as { limit?: string }
    const parsed = limit ? parseInt(limit, 10) : 200
    const safeLimit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 200
    const messages = db.listRecentMessages(id, safeLimit)
    const events = db.listAgentEvents(id)
    return { messages, events }
  })

  app.get('/api/rooms/:id/files', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomById(id)
    if (!room) {
      reply.code(404)
      return { error: 'Room not found' }
    }
    ensureRoomWorkspace(workspacesDir, id)
    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const files = listWorkspaceFiles(workspaceDir, id, { excludeUploads: false })
    return { files }
  })

  app.post('/api/rooms/:id/files', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomById(id)
    if (!room) {
      reply.code(404)
      return { error: 'Room not found' }
    }

    const data = await request.file()
    if (!data) {
      reply.code(400)
      return { error: 'file is required (multipart field "file")' }
    }

    ensureRoomWorkspace(workspacesDir, id)
    const uploadsDir = roomUploadsDir(workspacesDir, id)
    const originalBase = path.basename(data.filename || 'upload').replace(/[^\w.\-]+/g, '_') || 'upload'
    const storedName = `${nanoid(8)}-${originalBase}`
    const destPath = path.join(uploadsDir, storedName)

    await pipeline(data.file, fs.createWriteStream(destPath))

    const stat = fs.statSync(destPath)
    const relPath = ['uploads', storedName].join('/')
    const file: WorkspaceFile = {
      name: storedName,
      relPath,
      size: stat.size,
      mtime: stat.mtimeMs,
      downloadUrl: `/api/rooms/${id}/files/download?path=${encodeURIComponent(relPath)}`,
    }
    return { file }
  })

  app.get('/api/rooms/:id/files/download', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomById(id)
    if (!room) {
      reply.code(404)
      return { error: 'Room not found' }
    }

    const { path: relPath } = request.query as { path?: string }
    if (!relPath) {
      reply.code(400)
      return { error: 'path query param is required' }
    }

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const target = resolveSafeWorkspacePath(workspaceDir, relPath)
    if (!target) {
      reply.code(400)
      return { error: 'invalid path' }
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      reply.code(404)
      return { error: 'File not found' }
    }

    reply.header('Content-Disposition', `attachment; filename="${path.basename(target)}"`)
    reply.header('Content-Type', 'application/octet-stream')
    return reply.send(fs.createReadStream(target))
  })
}
