// Teams — 团队空间 (2026-08-22, see protocol.ts "Teams — 团队空间" section for
// the full contract). In-app surface only: GET/POST/PATCH/DELETE /api/teams,
// the member endpoints, and PATCH /api/rooms/:id/team. The owner-console
// mirror (routes/owner.ts) wraps the exact same db.ts CRUD, just behind
// requireOwner instead of requireAdmin.
//
// Every mutating endpoint here is isAdmin-gated. The product currently has
// one global admin bit (users.is_admin), not a per-team ACL, so "isAdmin"
// means "may manage ANY team" — Team.adminUserId only records who is
// responsible for a given space, it is not itself an access check.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Room } from '../../../../packages/shared/src/protocol'
import type { AgentMemberService } from '../agents'
import { authUserFromAuthHeader, userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { providerVisibleToRoom } from '../providers/resolve'

export interface TeamRoutesDeps {
  db: Db
  agents: AgentMemberService
}

export function registerTeamRoutes(app: FastifyInstance, deps: TeamRoutesDeps): void {
  const { db, agents } = deps

  function requireAuth(request: FastifyRequest, reply: FastifyReply) {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    return user
  }

  /** Same 401/403 shape as routes.ts's requireAdmin — see routes/providers.ts's copy for why this isn't imported. */
  function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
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

  /** Re-reads the room and drops the internal `sessionId` before responding — same pattern as routes/providers.ts's publicRoom. */
  function publicRoom(roomId: string): Room | null {
    const row = db.getRoomById(roomId)
    if (!row) return null
    const { sessionId, ...room } = row
    return room
  }

  // --- GET /api/teams -------------------------------------------------------
  // isAdmin: every team on the server. Otherwise: only the teams this caller
  // belongs to (read-only — for build-my-room-and-see-my-team-hint UI).
  app.get('/api/teams', async (request, reply) => {
    const user = requireAuth(request, reply)
    if (!user) return
    const authUser = authUserFromAuthHeader(db, request.headers.authorization)
    const teams = authUser?.isAdmin ? db.listTeams() : db.listTeamsForUser(user.id)
    return { teams }
  })

  // --- POST /api/teams { name } ----------------------------------------------
  app.post('/api/teams', async (request, reply) => {
    const admin = requireAdmin(request, reply)
    if (!admin) return
    const body = (request.body ?? {}) as Record<string, unknown>
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    // adminUserId = 本人 (protocol.ts): the admin who creates a space is its
    // responsible admin, and is also seeded as its first member.
    const team = db.createTeam(name, admin.id)
    reply.code(201)
    return { team }
  })

  // --- PATCH /api/teams/:id { name? } -----------------------------------------
  app.patch('/api/teams/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    const { id } = request.params as { id: string }
    if (!db.getTeam(id)) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    const body = (request.body ?? {}) as Record<string, unknown>
    if (body.name === undefined) {
      return { team: db.getTeam(id) }
    }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name must be a non-empty string' }
    }
    return { team: db.updateTeam(id, { name }) }
  })

  // --- DELETE /api/teams/:id --------------------------------------------------
  // Cascade lives in db.deleteTeam: scoped providers are actually deleted
  // (never promoted to global), member rooms' teamId is cleared. See its doc
  // comment.
  app.delete('/api/teams/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    const { id } = request.params as { id: string }
    const deleted = db.deleteTeam(id)
    if (!deleted) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    return { ok: true }
  })

  // --- POST /api/teams/:id/members { userId } ----------------------------------
  app.post('/api/teams/:id/members', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    const { id } = request.params as { id: string }
    if (!db.getTeam(id)) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    const body = (request.body ?? {}) as Record<string, unknown>
    const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
    if (!userId) {
      reply.code(400)
      return { error: 'userId is required' }
    }
    if (!db.getUserById(userId)) {
      reply.code(400)
      return { error: 'Unknown userId' }
    }
    const team = db.addTeamMember(id, userId)
    if (!team) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    return { team }
  })

  // --- DELETE /api/teams/:id/members/:userId -------------------------------------
  app.delete('/api/teams/:id/members/:userId', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    const { id, userId } = request.params as { id: string; userId: string }
    if (!db.getTeam(id)) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    const team = db.removeTeamMember(id, userId)
    if (!team) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    return { team }
  })

  // --- PATCH /api/rooms/:id/team { teamId: string | null } -----------------------
  app.patch('/api/rooms/:id/team', async (request, reply) => {
    if (!requireAdmin(request, reply)) return
    const { id } = request.params as { id: string }
    if (!db.getRoomById(id)) {
      reply.code(404)
      return { error: 'Room not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const raw = body.teamId
    const teamId = raw === undefined || raw === '' ? null : raw
    if (teamId !== null && typeof teamId !== 'string') {
      reply.code(400)
      return { error: 'teamId must be a string or null' }
    }
    if (teamId !== null && !db.getTeam(teamId)) {
      reply.code(400)
      return { error: 'Unknown teamId' }
    }

    const updated = db.updateRoomTeam(id, teamId)
    if (!updated) {
      reply.code(404)
      return { error: 'Room not found' }
    }

    // Cascade: a pin — the room's own model selection, or an agent's
    // hire-time pin — that falls outside the new scope is cleared back to
    // "unspecified", exactly the existing "provider went away" semantics
    // (targetForAgent/resolveTaskTarget already treat that as "fall back to
    // the room default"). See protocol.ts's PATCH /api/rooms/:id/team.
    if (updated.providerId) {
      const provider = db.getProviderById(updated.providerId)
      if (!provider || !providerVisibleToRoom(provider, updated)) {
        db.updateRoomModel(id, null, null)
      }
    }
    for (const agent of agents.list(id, 'active')) {
      if (!agent.providerId) continue
      const provider = db.getProviderById(agent.providerId)
      if (!provider || !providerVisibleToRoom(provider, updated)) {
        agents.update(id, agent.id, { providerId: null })
      }
    }

    return { room: publicRoom(id) }
  })
}
