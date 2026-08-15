// Team knowledge REST surface.
//
// GET  /api/rooms/:id/knowledge          -> { content, updatedAt }
// PUT  /api/rooms/:id/knowledge          { content } -> { content, updatedAt }
// POST /api/rooms/:id/knowledge/append   { text }    -> { content, updatedAt }
//
// The append endpoint exists so the client can offer a "把这条记进群知识"
// button on an agent reply. Nothing on the server writes knowledge on its own:
// an agent's closing paragraph reads like a normative conclusion far more often
// than it is one, and auto-appending would steadily poison the document that
// primes every later task in the room. A human decides; the server stores.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import {
  MAX_KNOWLEDGE_BYTES,
  appendRoomKnowledge,
  knowledgeByteLength,
  readRoomKnowledge,
  writeRoomKnowledge,
} from '../knowledge/store'

export interface KnowledgeRoutesDeps {
  db: Db
  workspacesDir: string
}

export function registerKnowledgeRoutes(app: FastifyInstance, deps: KnowledgeRoutesDeps): void {
  const { db, workspacesDir } = deps

  /**
   * Auth + membership in one step. Non-members get 404 rather than 403, for the
   * same reason routes/providers.ts does: a 403 would confirm the room exists.
   */
  function requireMember(request: FastifyRequest, reply: FastifyReply): string | null {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    const { id } = request.params as { id: string }
    if (!db.getRoomById(id) || !db.isRoomMember(id, user.id)) {
      reply.code(404)
      reply.send({ error: 'Room not found' })
      return null
    }
    return id
  }

  // --- GET /api/rooms/:id/knowledge ---------------------------------------
  app.get('/api/rooms/:id/knowledge', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    // A room that has never had knowledge written reads back as empty rather
    // than 404: "no knowledge yet" is a normal state, not a missing resource.
    return readRoomKnowledge(workspacesDir, roomId)
  })

  // --- PUT /api/rooms/:id/knowledge ---------------------------------------
  app.put('/api/rooms/:id/knowledge', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return

    const body = (request.body ?? {}) as Record<string, unknown>
    if (typeof body.content !== 'string') {
      reply.code(400)
      return { error: 'content must be a string' }
    }
    // Checked before touching disk so an oversized body never half-writes.
    if (knowledgeByteLength(body.content) > MAX_KNOWLEDGE_BYTES) {
      reply.code(400)
      return {
        error: `群知识超出上限：${knowledgeByteLength(body.content)} 字节 > ${MAX_KNOWLEDGE_BYTES} 字节（64KB）`,
      }
    }

    const result = writeRoomKnowledge(workspacesDir, roomId, body.content)
    if (!result.ok) {
      reply.code(400)
      return { error: result.error }
    }
    return result.knowledge
  })

  // --- POST /api/rooms/:id/knowledge/append -------------------------------
  app.post('/api/rooms/:id/knowledge/append', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return

    const body = (request.body ?? {}) as Record<string, unknown>
    if (typeof body.text !== 'string' || !body.text.trim()) {
      reply.code(400)
      return { error: 'text must be a non-empty string' }
    }

    const result = appendRoomKnowledge(workspacesDir, roomId, body.text)
    if (!result.ok) {
      reply.code(400)
      return { error: result.error }
    }
    return result.knowledge
  })
}
