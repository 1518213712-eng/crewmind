// The room's hired agents — REST surface.
//
// GET    /api/rooms/:id/agents?status=active|archived|all -> { agents }
// POST   /api/rooms/:id/agents  { roleId, name, avatar?, providerId?, model? } -> { agent }
// PATCH  /api/rooms/:id/agents/:agentId { name?, avatar?, providerId?, model? } -> { agent }
// POST   /api/rooms/:id/agents/:agentId/compact -> { agent }
// POST   /api/rooms/:id/agents/:agentId/archive { successorId?, hireSuccessor? }
//        -> { agent, successor? }
// GET    /api/rooms/:id/memory?limit= -> { entries }
//
// Every route is bearer-authenticated AND membership-checked. Non-members get
// 404 rather than 403, for the same reason routes/knowledge.ts does: a 403
// would confirm the room exists.
//
// The heavy lifting lives in ../agents/service.ts, which is constructed once in
// index.ts and shared with the agent manager — so a colleague hired here and a
// colleague hired by an `@agent` mention are the same kind of thing, in the
// same table, with the same events.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AgentMemberService, StatusFilter } from '../agents'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { providerVisibleToRoom } from '../providers/resolve'

export interface AgentRoutesDeps {
  db: Db
  agents: AgentMemberService
}

const STATUS_FILTERS: StatusFilter[] = ['active', 'archived', 'all']

export function registerAgentRoutes(app: FastifyInstance, deps: AgentRoutesDeps): void {
  const { db, agents } = deps

  /** Auth + membership in one step. Returns the room id, or null after replying. */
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

  /**
   * `requireMember` plus the 成员私聊 guard: a 'dm' room has no agents for
   * its whole life (protocol.ts Room.kind 'dm') — no hiring, no model
   * switching, no compacting, no archiving. Used only on the mutating routes
   * below; the read-only GET routes stay on plain `requireMember` since a dm
   * room legitimately answers them with an empty roster.
   */
  function requireNonDmMember(request: FastifyRequest, reply: FastifyReply): string | null {
    const roomId = requireMember(request, reply)
    if (!roomId) return null
    if (db.getRoomById(roomId)?.kind === 'dm') {
      reply.code(400)
      reply.send({ error: 'DM 房间不支持 agent' })
      return null
    }
    return roomId
  }

  /** The authenticated caller, for attribution on events and system messages. */
  function callerOf(request: FastifyRequest) {
    return userFromAuthHeader(db, request.headers.authorization)
  }

  // --- GET /api/rooms/:id/agents ------------------------------------------
  app.get('/api/rooms/:id/agents', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return

    const raw = (request.query as { status?: string } | undefined)?.status
    const status: StatusFilter = (STATUS_FILTERS as string[]).includes(raw ?? '')
      ? (raw as StatusFilter)
      : 'active'
    return { agents: agents.list(roomId, status).map((a) => agents.toPublic(a)) }
  })

  // --- POST /api/rooms/:id/agents -----------------------------------------
  app.post('/api/rooms/:id/agents', async (request, reply) => {
    const roomId = requireNonDmMember(request, reply)
    if (!roomId) return
    const user = callerOf(request)
    const body = (request.body ?? {}) as Record<string, unknown>

    // The name is REQUIRED here, unlike on the auto-hire path. A colleague you
    // deliberately hire is one you will address by name, and letting the server
    // pick it would produce a room full of identically-named 通用助手.
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }

    if (body.roleId !== undefined && typeof body.roleId !== 'string') {
      reply.code(400)
      return { error: 'roleId must be a string' }
    }
    if (body.avatar !== undefined && typeof body.avatar !== 'string') {
      reply.code(400)
      return { error: 'avatar must be a string (an emoji)' }
    }
    if (body.providerId !== undefined && typeof body.providerId !== 'string') {
      reply.code(400)
      return { error: 'providerId must be a string' }
    }
    if (typeof body.providerId === 'string' && body.providerId) {
      const provider = db.getProviderById(body.providerId)
      if (!provider) {
        reply.code(400)
        return { error: 'Unknown providerId' }
      }
      // Team scope (2026-08-22): hiring a colleague pinned to another team's
      // provider would let that room's tasks quietly run on it — same 400
      // "might as well not exist" treatment as PATCH /api/rooms/:id/model.
      if (!providerVisibleToRoom(provider, db.getRoomById(roomId))) {
        reply.code(400)
        return { error: `Provider "${provider.name}" is not in this room's team scope` }
      }
    }
    if (body.model !== undefined && typeof body.model !== 'string') {
      reply.code(400)
      return { error: 'model must be a string' }
    }

    const result = agents.hire(
      roomId,
      {
        ...(typeof body.roleId === 'string' && body.roleId ? { roleId: body.roleId } : {}),
        name,
        ...(typeof body.avatar === 'string' && body.avatar.trim() ? { avatar: body.avatar.trim() } : {}),
        ...(typeof body.providerId === 'string' && body.providerId ? { providerId: body.providerId } : {}),
        ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}),
      },
      user?.name ?? 'unknown',
    )

    if (!result.ok) {
      reply.code(result.reason === 'room_not_found' ? 404 : 400)
      return { error: result.error }
    }
    reply.code(201)
    return { agent: agents.toPublic(result.agent) }
  })

  // --- PATCH /api/rooms/:id/agents/:agentId --------------------------------
  app.patch('/api/rooms/:id/agents/:agentId', async (request, reply) => {
    const roomId = requireNonDmMember(request, reply)
    if (!roomId) return
    const { agentId } = request.params as { agentId: string }

    const existing = agents.get(agentId)
    if (!existing || existing.roomId !== roomId) {
      reply.code(404)
      return { error: 'Agent not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const patch: { name?: string; avatar?: string | null; providerId?: string | null; model?: string } = {}

    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        reply.code(400)
        return { error: 'name must be a non-empty string' }
      }
      patch.name = body.name.trim()
    }
    if (body.avatar !== undefined) {
      if (body.avatar !== null && typeof body.avatar !== 'string') {
        reply.code(400)
        return { error: 'avatar must be a string or null' }
      }
      patch.avatar = typeof body.avatar === 'string' ? body.avatar.trim() || null : null
    }
    if (body.providerId !== undefined) {
      if (body.providerId !== null && typeof body.providerId !== 'string') {
        reply.code(400)
        return { error: 'providerId must be a string or null' }
      }
      if (typeof body.providerId === 'string' && body.providerId) {
        const provider = db.getProviderById(body.providerId)
        if (!provider) {
          reply.code(400)
          return { error: 'Unknown providerId' }
        }
        // Team scope (2026-08-22) — see the same check on POST above.
        if (!providerVisibleToRoom(provider, db.getRoomById(roomId))) {
          reply.code(400)
          return { error: `Provider "${provider.name}" is not in this room's team scope` }
        }
      }
      patch.providerId = body.providerId
    }
    if (body.model !== undefined) {
      if (typeof body.model !== 'string') {
        reply.code(400)
        return { error: 'model must be a string' }
      }
      patch.model = body.model
    }

    const result = agents.update(roomId, agentId, patch)
    if (!result.ok) {
      reply.code(result.reason === 'room_not_found' ? 404 : 400)
      return { error: result.error }
    }

    // CAVEAT worth surfacing in the UI: session ids are namespaced by
    // runtime+provider (providers/resolve.ts), so moving an agent to a
    // different provider means its next task starts a fresh conversation. Its
    // room-memory digests survive; the verbatim transcript does not. Renaming
    // and re-avataring are free.
    return { agent: agents.toPublic(result.agent) }
  })

  // --- POST /api/rooms/:id/agents/:agentId/compact -------------------------
  app.post('/api/rooms/:id/agents/:agentId/compact', async (request, reply) => {
    const roomId = requireNonDmMember(request, reply)
    if (!roomId) return
    const { agentId } = request.params as { agentId: string }
    const existing = agents.get(agentId)
    if (!existing || existing.roomId !== roomId) {
      reply.code(404)
      return { error: 'Agent not found' }
    }
    if (existing.status !== 'active') {
      reply.code(400)
      return { error: '已归档的 agent 不需要整理记忆' }
    }

    const updated = agents.compact(roomId, agentId, callerOf(request))
    if (!updated) {
      reply.code(404)
      return { error: 'Agent not found' }
    }
    return { agent: agents.toPublic(updated) }
  })

  // --- POST /api/rooms/:id/agents/:agentId/archive -------------------------
  app.post('/api/rooms/:id/agents/:agentId/archive', async (request, reply) => {
    const roomId = requireNonDmMember(request, reply)
    if (!roomId) return
    const { agentId } = request.params as { agentId: string }
    const body = (request.body ?? {}) as Record<string, unknown>

    if (body.successorId !== undefined && typeof body.successorId !== 'string') {
      reply.code(400)
      return { error: 'successorId must be a string' }
    }
    if (body.hireSuccessor !== undefined && typeof body.hireSuccessor !== 'boolean') {
      reply.code(400)
      return { error: 'hireSuccessor must be a boolean' }
    }

    const result = agents.archive(
      roomId,
      agentId,
      {
        ...(typeof body.successorId === 'string' && body.successorId ? { successorId: body.successorId } : {}),
        ...(body.hireSuccessor === true ? { hireSuccessor: true } : {}),
      },
      callerOf(request),
    )
    if (!result.ok) {
      reply.code(result.reason === 'not_found' ? 404 : 400)
      return { error: result.error }
    }
    return {
      agent: agents.toPublic(result.agent),
      ...(result.successor ? { successor: agents.toPublic(result.successor) } : {}),
    }
  })

  // --- GET /api/rooms/:id/memory ------------------------------------------
  app.get('/api/rooms/:id/memory', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const raw = (request.query as { limit?: string } | undefined)?.limit
    const parsed = raw === undefined ? 50 : Number(raw)
    const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 500) : 50
    return { entries: agents.listMemory(roomId, limit) }
  })
}
