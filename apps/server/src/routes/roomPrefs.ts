// Per-user room-list preferences (pinned / muted) — REST surface. See
// protocol.ts's GET/PUT /api/me/room-prefs comment (Wave A3/A4, 2026-08-21)
// for the full contract this mirrors exactly: pure presentation, personal to
// the caller, no WS frames — same shape as routes/folders.ts.
//
// GET /api/me/room-prefs          -> { prefs: { roomId, pinned, muted }[] }
// PUT /api/me/room-prefs/:roomId  { pinned?, muted? } -> { pref }
//
// Same not-yours-looks-like-missing convention as folders.ts: a room the
// caller isn't a member of answers 404, never 403 — room ids are otherwise
// opaque, so there's nothing to protect by distinguishing "not yours" from
// "doesn't exist".

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { User } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import type { Db, RoomPrefPatch } from '../db'

export interface RoomPrefRoutesDeps {
  db: Db
}

const ROOM_NOT_FOUND_ERROR = 'Room not found'

export function registerRoomPrefRoutes(app: FastifyInstance, deps: RoomPrefRoutesDeps): void {
  const { db } = deps

  function requireUser(request: FastifyRequest, reply: FastifyReply): User | null {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    return user
  }

  // --- GET /api/me/room-prefs ---------------------------------------------
  app.get('/api/me/room-prefs', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    return { prefs: db.listRoomPrefs(user.id) }
  })

  // --- PUT /api/me/room-prefs/:roomId ---------------------------------------
  app.put('/api/me/room-prefs/:roomId', async (request, reply) => {
    const user = requireUser(request, reply)
    if (!user) return
    const { roomId } = request.params as { roomId: string }

    // Caller must be a member of the room — a pref for a room you can't see
    // is meaningless, and this also keeps the endpoint from confirming a
    // room id exists to an outsider.
    if (!db.isRoomMember(roomId, user.id)) {
      reply.code(404)
      return { error: ROOM_NOT_FOUND_ERROR }
    }

    const body = (request.body ?? {}) as { pinned?: unknown; muted?: unknown }
    const patch: RoomPrefPatch = {}
    if (body.pinned !== undefined) {
      if (typeof body.pinned !== 'boolean') {
        reply.code(400)
        return { error: 'pinned must be a boolean' }
      }
      patch.pinned = body.pinned
    }
    if (body.muted !== undefined) {
      if (typeof body.muted !== 'boolean') {
        reply.code(400)
        return { error: 'muted must be a boolean' }
      }
      patch.muted = body.muted
    }

    const pref = db.putRoomPref(user.id, roomId, patch)
    return { pref }
  })
}
