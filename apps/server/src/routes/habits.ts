// The room's routing habits — REST surface.
//
// GET    /api/rooms/:id/habits                                -> { habits }
// PATCH  /api/rooms/:id/habits/:habitId { plan?, pattern?, pinned? } -> { habit }
// DELETE /api/rooms/:id/habits/:habitId                       -> { ok: true }
//
// Every route is bearer-authenticated AND membership-checked. Non-members get
// 404 rather than 403, for the same reason routes/agents.ts and
// routes/knowledge.ts do: a 403 would confirm the room exists.
//
// THIS IS THE POINT OF THE FEATURE. The butler accumulating decisions is only
// acceptable because a human can read them, rewrite them and freeze them. A
// PATCH that touches `plan` or `pattern` PINS the row (see ../habits/store.ts),
// so the butler can never quietly revert an edit — that is the difference
// between a configuration and a cache.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { TaskPlan } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { coercePlan, createHabitStore, type HabitPatch, type HabitStore } from '../habits'

export interface HabitRoutesDeps {
  db: Db
}

export function registerHabitRoutes(app: FastifyInstance, deps: HabitRoutesDeps): void {
  const { db } = deps
  const habits: HabitStore = createHabitStore(db.sqlite)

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

  // --- GET /api/rooms/:id/habits ------------------------------------------
  app.get('/api/rooms/:id/habits', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    return { habits: habits.list(roomId) }
  })

  // --- PATCH /api/rooms/:id/habits/:habitId --------------------------------
  app.patch('/api/rooms/:id/habits/:habitId', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const { habitId } = request.params as { habitId: string }

    const existing = habits.get(habitId)
    // Scoped to the room in the path: a habit id from another room must not be
    // editable just because the caller is a member of some room.
    if (!existing || existing.roomId !== roomId) {
      reply.code(404)
      return { error: 'Habit not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const patch: HabitPatch = {}

    if (body.pattern !== undefined) {
      if (typeof body.pattern !== 'string') {
        reply.code(400)
        return { error: 'pattern must be a string' }
      }
      patch.pattern = body.pattern.trim()
    }
    if (body.plan !== undefined) {
      const plan: TaskPlan | null = coercePlan(body.plan)
      // A malformed plan is rejected rather than merged: half-applying it would
      // leave a row that routes tasks onto a model nobody chose.
      if (!plan) {
        reply.code(400)
        return { error: 'plan must be a TaskPlan with at least a non-empty `model`' }
      }
      if (plan.providerId && !db.getProviderById(plan.providerId)) {
        reply.code(400)
        return { error: 'Unknown providerId in plan' }
      }
      patch.plan = plan
    }
    if (body.pinned !== undefined) {
      if (typeof body.pinned !== 'boolean') {
        reply.code(400)
        return { error: 'pinned must be a boolean' }
      }
      patch.pinned = body.pinned
    }

    if (Object.keys(patch).length === 0) {
      reply.code(400)
      return { error: '至少要修改 plan / pattern / pinned 之一' }
    }

    // Editing the substance IS pinning. A human who rewrote a plan and then
    // watched the butler overwrite it on the next matching task would rightly
    // call that a bug, so the intent is recorded explicitly here rather than
    // being inferred later.
    if (patch.pinned === undefined && (patch.plan !== undefined || patch.pattern !== undefined)) {
      patch.pinned = true
    }

    const updated = habits.patch(habitId, patch)
    if (!updated) {
      reply.code(404)
      return { error: 'Habit not found' }
    }
    return { habit: updated }
  })

  // --- DELETE /api/rooms/:id/habits/:habitId -------------------------------
  app.delete('/api/rooms/:id/habits/:habitId', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const { habitId } = request.params as { habitId: string }

    const existing = habits.get(habitId)
    if (!existing || existing.roomId !== roomId) {
      reply.code(404)
      return { error: 'Habit not found' }
    }
    // Deleting is safe and reversible in the only sense that matters: the next
    // task of that shape simply re-derives a plan and writes a fresh row.
    habits.remove(habitId)
    return { ok: true }
  })
}
