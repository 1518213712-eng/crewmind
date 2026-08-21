// Room-level capability enablement — REST surface. See protocol.ts:
//
// GET /api/rooms/:id/capabilities                             -> { skillIds: string[], mcpServerIds: string[] }
// PUT /api/rooms/:id/capabilities { kind, capabilityId, enabled } -> { ok: true }
//
// Member-only (any room member, not admin-only) — same door as
// routes/habits.ts: this is 群设置, not a server-admin action. The other
// writer of this same table is an accepted `capability_prompt` (butler-side,
// owned by the parallel capability-matching workstream), which calls
// ../roomCapabilities/store.ts directly rather than going through HTTP.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { User } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import { createCapabilityStore } from '../skills'
import type { Db } from '../db'
import { createRoomCapabilityStore, type CapabilityKind, type RoomCapabilityStore } from '../roomCapabilities/store'

export interface RoomCapabilityRoutesDeps {
  db: Db
}

export function registerRoomCapabilityRoutes(app: FastifyInstance, deps: RoomCapabilityRoutesDeps): void {
  const { db } = deps
  const roomCapabilities: RoomCapabilityStore = createRoomCapabilityStore(db.sqlite)
  // Only used here to validate a capabilityId actually exists before writing
  // it into room_capabilities — see PUT below. Reuses the same cached
  // statementsFor(sqlite) instance skills/store.ts's own routes construct.
  const capabilityRegistry = createCapabilityStore(db.sqlite)

  /** Auth + membership in one step. Returns { user, roomId }, or null after replying. */
  function requireMember(request: FastifyRequest, reply: FastifyReply): { user: User; roomId: string } | null {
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
    return { user, roomId: id }
  }

  // --- GET /api/rooms/:id/capabilities --------------------------------------
  app.get('/api/rooms/:id/capabilities', async (request, reply) => {
    const ctx = requireMember(request, reply)
    if (!ctx) return
    return roomCapabilities.listForRoom(ctx.roomId)
  })

  // --- PUT /api/rooms/:id/capabilities ---------------------------------------
  app.put('/api/rooms/:id/capabilities', async (request, reply) => {
    const ctx = requireMember(request, reply)
    if (!ctx) return
    const { user, roomId } = ctx

    // 成员私聊: a dm room has no agent to grant a skill/MCP server to for its
    // whole life (protocol.ts Room.kind 'dm') — same family of guard as the
    // hire/model-switch endpoints in routes/agents.ts.
    if (db.getRoomById(roomId)?.kind === 'dm') {
      reply.code(400)
      return { error: 'DM 房间不支持 agent 能力' }
    }

    const body = (request.body ?? {}) as { kind?: unknown; capabilityId?: unknown; enabled?: unknown }
    if (body.kind !== 'skill' && body.kind !== 'mcp') {
      reply.code(400)
      return { error: "kind must be 'skill' or 'mcp'" }
    }
    const kind: CapabilityKind = body.kind
    if (typeof body.capabilityId !== 'string' || !body.capabilityId.trim()) {
      reply.code(400)
      return { error: 'capabilityId is required' }
    }
    const capabilityId = body.capabilityId.trim()
    if (typeof body.enabled !== 'boolean') {
      reply.code(400)
      return { error: 'enabled must be a boolean' }
    }

    // Validated against the server-wide registry so a room can never end up
    // with a dangling capability id (typo'd, or referring to a since-deleted
    // pack) — GET /api/skills / GET /api/mcp-servers is what the client uses
    // to build the list of ids this PUT is allowed to take.
    const exists = kind === 'skill' ? capabilityRegistry.getSkill(capabilityId) : capabilityRegistry.getMcpServer(capabilityId)
    if (!exists) {
      reply.code(404)
      return { error: kind === 'skill' ? 'Skill not found' : 'MCP server not found' }
    }

    roomCapabilities.setCapability({ roomId, kind, capabilityId, enabled: body.enabled, enabledBy: user.id })
    return { ok: true }
  })
}
