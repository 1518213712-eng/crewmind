import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { contentDispositionHeader, roomWorkspaceDir } from '../files'
import { getPreview, getPreviewAsset } from '../preview'
import { getVersionBlob, listVersions } from '../preview/versionStore'

export interface PreviewRoutesDeps {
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

/**
 * Non-members get the same 404 as a missing room: answering 403 would confirm
 * the room exists, which is the leak membership is meant to prevent.
 */
function requireRoom(db: Db, id: string, userId: string, reply: FastifyReply) {
  const room = db.getRoomById(id)
  if (!room || !db.isRoomMember(id, userId)) {
    reply.code(404)
    reply.send({ error: 'Room not found' })
    return null
  }
  return room
}

function requireRelPath(request: FastifyRequest, reply: FastifyReply): string | null {
  const { path: relPath } = request.query as { path?: string }
  if (!relPath) {
    reply.code(400)
    reply.send({ error: 'path query param is required' })
    return null
  }
  return relPath
}

/**
 * File preview & version-history endpoints (see protocol.ts for the contract).
 */
export function registerPreviewRoutes(app: FastifyInstance, deps: PreviewRoutesDeps): void {
  const { db, workspacesDir } = deps

  app.get('/api/rooms/:id/files/preview', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return
    const relPath = requireRelPath(request, reply)
    if (!relPath) return

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const { preview, serviceDown } = await getPreview(id, workspaceDir, relPath)
    if (serviceDown) {
      reply.code(503)
      return { error: preview.error ?? '文档服务未启动，请在总控台启动文档服务后重试', code: 'doc_service_down' }
    }
    return { preview }
  })

  app.get('/api/rooms/:id/files/preview/asset', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return
    const relPath = requireRelPath(request, reply)
    if (!relPath) return

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const asset = await getPreviewAsset(id, workspaceDir, relPath)
    if (!asset.ok) {
      if (asset.serviceDown) {
        reply.code(503)
        return { error: asset.error ?? '文档服务未启动，请在总控台启动文档服务后重试', code: 'doc_service_down' }
      }
      reply.code(404)
      return { error: 'No preview asset available for this file' }
    }

    reply.header('Content-Type', asset.contentType)
    reply.header(
      'Content-Disposition',
      contentDispositionHeader(path.basename(asset.absPath) || path.basename(relPath), 'inline'),
    )
    return reply.send(fs.createReadStream(asset.absPath))
  })

  app.get('/api/rooms/:id/files/versions', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoom(db, id, user.id, reply)) return
    const relPath = requireRelPath(request, reply)
    if (!relPath) return

    const versions = listVersions(db, id, relPath)
    return { versions }
  })

  app.get('/api/rooms/:id/files/versions/:versionId/download', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id, versionId } = request.params as { id: string; versionId: string }
    if (!requireRoom(db, id, user.id, reply)) return

    const blob = getVersionBlob(db, id, versionId)
    if (!blob || !fs.existsSync(blob.blobPath)) {
      reply.code(404)
      return { error: 'Version not found' }
    }

    reply.header('Content-Disposition', contentDispositionHeader(path.basename(blob.relPath)))
    reply.header('Content-Type', 'application/octet-stream')
    return reply.send(fs.createReadStream(blob.blobPath))
  })
}
