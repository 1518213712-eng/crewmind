// Scheduled work — REST surface.
//
// GET    /api/rooms/:id/schedules                             -> { schedules }
// POST   /api/rooms/:id/schedules  { prompt, cron, timezone?, label? } -> { schedule }
// PATCH  /api/rooms/:id/schedules/:scheduleId                 -> { schedule }
// DELETE /api/rooms/:id/schedules/:scheduleId                 -> { ok: true }
// POST   /api/rooms/:id/schedules/:scheduleId/run             -> { taskId }
//
// Every route is bearer-authenticated AND membership-checked, and non-members
// get 404 rather than 403 — same reason as routes/agents.ts and routes/habits.ts:
// a 403 would confirm the room exists.
//
// A schedule id from another room is 404 even for a legitimate member of THIS
// room, so membership in one room never becomes a handle on another's.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Schedule } from '../../../../packages/shared/src/protocol'
import { userFromAuthHeader } from '../auth'
import { config } from '../config'
import type { Db } from '../db'
import {
  createScheduleStore,
  describeCron,
  isValidCron,
  isValidTimezone,
  nextRunAt,
  type SchedulePatch,
  type ScheduleRunner,
  type ScheduleStore,
} from '../schedules'

export interface ScheduleRoutesDeps {
  db: Db
  /**
   * The live runner, so `/run` fires through the same path the timer uses.
   *
   * Optional only so index.ts (owned by another workstream) keeps compiling
   * before it is wired: without it `/run` answers 503 and the CRUD endpoints
   * still work, which is a usable degraded state rather than a broken route.
   */
  runner?: ScheduleRunner
}

/** How long a standing instruction may be. Same order as a chat message. */
const MAX_PROMPT_CHARS = 8_000
const MAX_LABEL_CHARS = 120

export function registerScheduleRoutes(app: FastifyInstance, deps: ScheduleRoutesDeps): void {
  const { db, runner } = deps
  const store: ScheduleStore = createScheduleStore(db.sqlite)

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

  /** The schedule named in the path, scoped to the room in the path. */
  function requireSchedule(roomId: string, request: FastifyRequest, reply: FastifyReply): Schedule | null {
    const { scheduleId } = request.params as { scheduleId: string }
    const schedule = store.get(scheduleId)
    if (!schedule || schedule.roomId !== roomId) {
      reply.code(404)
      reply.send({ error: 'Schedule not found' })
      return null
    }
    return schedule
  }

  // --- GET /api/rooms/:id/schedules ----------------------------------------
  app.get('/api/rooms/:id/schedules', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    return { schedules: store.listByRoom(roomId) }
  })

  // --- POST /api/rooms/:id/schedules ---------------------------------------
  app.post('/api/rooms/:id/schedules', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      return { error: 'Unauthorized' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) {
      reply.code(400)
      return { error: 'prompt is required' }
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      reply.code(400)
      return { error: `prompt 最长 ${MAX_PROMPT_CHARS} 个字符` }
    }

    const cron = typeof body.cron === 'string' ? body.cron.trim() : ''
    if (!cron || !isValidCron(cron)) {
      reply.code(400)
      return { error: 'cron 必须是标准 5 段表达式（分 时 日 月 周）' }
    }

    // An unknown zone would make every future `nextRunAt` throw, so it is
    // rejected here rather than becoming a row that silently never fires.
    const timezone =
      typeof body.timezone === 'string' && body.timezone.trim()
        ? body.timezone.trim()
        : config.defaultTimezone
    if (!isValidTimezone(timezone)) {
      reply.code(400)
      return { error: `未知的时区 "${timezone}"` }
    }

    if (body.label !== undefined && typeof body.label !== 'string') {
      reply.code(400)
      return { error: 'label must be a string' }
    }
    const label = (typeof body.label === 'string' ? body.label.trim() : '') || describeCron(cron)
    if (label.length > MAX_LABEL_CHARS) {
      reply.code(400)
      return { error: `label 最长 ${MAX_LABEL_CHARS} 个字符` }
    }

    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      reply.code(400)
      return { error: 'enabled must be a boolean' }
    }
    const enabled = body.enabled !== false

    const next = enabled ? nextRunAt(cron, timezone, Date.now()) : null
    if (enabled && next === null) {
      reply.code(400)
      return { error: '这个 cron 表达式永远不会触发（例如 2 月 30 日）' }
    }

    const schedule = store.create({
      roomId,
      prompt,
      label,
      cron,
      timezone,
      enabled,
      createdBy: user.id,
      createdByName: user.name,
      nextRunAt: next,
    })
    reply.code(201)
    return { schedule }
  })

  // --- PATCH /api/rooms/:id/schedules/:scheduleId ---------------------------
  app.patch('/api/rooms/:id/schedules/:scheduleId', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const existing = requireSchedule(roomId, request, reply)
    if (!existing) return

    const body = (request.body ?? {}) as Record<string, unknown>
    const patch: SchedulePatch = {}

    if (body.prompt !== undefined) {
      if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
        reply.code(400)
        return { error: 'prompt must be a non-empty string' }
      }
      if (body.prompt.trim().length > MAX_PROMPT_CHARS) {
        reply.code(400)
        return { error: `prompt 最长 ${MAX_PROMPT_CHARS} 个字符` }
      }
      patch.prompt = body.prompt.trim()
    }

    if (body.cron !== undefined) {
      if (typeof body.cron !== 'string' || !isValidCron(body.cron.trim())) {
        reply.code(400)
        return { error: 'cron 必须是标准 5 段表达式（分 时 日 月 周）' }
      }
      patch.cron = body.cron.trim()
    }

    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !isValidTimezone(body.timezone.trim())) {
        reply.code(400)
        return { error: '未知的时区' }
      }
      patch.timezone = body.timezone.trim()
    }

    if (body.label !== undefined) {
      if (typeof body.label !== 'string') {
        reply.code(400)
        return { error: 'label must be a string' }
      }
      const label = body.label.trim()
      if (label.length > MAX_LABEL_CHARS) {
        reply.code(400)
        return { error: `label 最长 ${MAX_LABEL_CHARS} 个字符` }
      }
      // Clearing the label falls back to a description of the (possibly new)
      // expression rather than leaving the row nameless in the UI.
      patch.label = label || describeCron(patch.cron ?? existing.cron)
    }

    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        reply.code(400)
        return { error: 'enabled must be a boolean' }
      }
      patch.enabled = body.enabled
    }

    if (Object.keys(patch).length === 0) {
      reply.code(400)
      return { error: '至少要修改 prompt / cron / timezone / label / enabled 之一' }
    }

    // The next firing is derived, never client-supplied: recompute whenever
    // anything it depends on moved, so a re-enabled or re-timed schedule can
    // never carry a stale (already-past) due timestamp into the runner.
    const enabledAfter = patch.enabled ?? existing.enabled
    const cronAfter = patch.cron ?? existing.cron
    const tzAfter = patch.timezone ?? existing.timezone
    if (!enabledAfter) {
      patch.nextRunAt = null
    } else if (patch.cron !== undefined || patch.timezone !== undefined || patch.enabled === true) {
      const next = nextRunAt(cronAfter, tzAfter, Date.now())
      if (next === null) {
        reply.code(400)
        return { error: '这个 cron 表达式永远不会触发（例如 2 月 30 日）' }
      }
      patch.nextRunAt = next
    }

    const updated = store.patch(existing.id, patch)
    if (!updated) {
      reply.code(404)
      return { error: 'Schedule not found' }
    }
    return { schedule: updated }
  })

  // --- DELETE /api/rooms/:id/schedules/:scheduleId --------------------------
  app.delete('/api/rooms/:id/schedules/:scheduleId', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const existing = requireSchedule(roomId, request, reply)
    if (!existing) return
    // Deleting a schedule is genuinely reversible — it is two fields of text —
    // so unlike a room this is a real delete rather than an archive.
    store.remove(existing.id)
    return { ok: true }
  })

  // --- POST /api/rooms/:id/schedules/:scheduleId/run ------------------------
  app.post('/api/rooms/:id/schedules/:scheduleId/run', async (request, reply) => {
    const roomId = requireMember(request, reply)
    if (!roomId) return
    const existing = requireSchedule(roomId, request, reply)
    if (!existing) return

    if (!runner) {
      reply.code(503)
      return { error: '定时任务调度器尚未启动' }
    }

    // Attributed to whoever pressed the button, not to the schedule's author:
    // this run happened because a person asked for it now.
    const by = userFromAuthHeader(db, request.headers.authorization)
    const result = runner.runNow(existing.id, by)
    if (!result.ok) {
      reply.code(result.reason === 'not_found' ? 404 : 400)
      return { error: result.error }
    }
    return { taskId: result.taskId }
  })
}
