import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type {
  ModelChoice,
  ProviderKind,
  Room,
  SubscriptionRuntime,
  WireProtocol,
} from '../../../../packages/shared/src/protocol'
import { authUserFromAuthHeader, userFromAuthHeader } from '../auth'
import type { Db, NewProviderInput, ProviderPatch } from '../db'
import { detectAllRuntimes, detectSubscriptionRuntime } from '../providers/detect'
import { PROVIDER_PRESETS } from '../providers/presets'
import { providerVisibleToRoom } from '../providers/resolve'
import { seedProvidersIfEmpty } from '../providers/seed'
import { testProvider } from '../providers/test'
import { toPublicProvider, type StoredProvider } from '../providers/types'

export interface ProviderRoutesDeps {
  db: Db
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
 * Gates the provider CRUD surface on administrator rights (安全修复,
 * 2026-08-22 — see protocol.ts's Teams section note: this endpoint set used
 * to only check login, so any member could read/write every provider's
 * config, including whether an API key was set). Same 401/403 shape as
 * routes.ts's requireAdmin, which every other admin-gated module mirrors
 * locally rather than importing (that function isn't exported).
 */
function requireAdmin(db: Db, request: FastifyRequest, reply: FastifyReply) {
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

const KINDS: ProviderKind[] = ['api', 'subscription']
const WIRES: WireProtocol[] = ['anthropic', 'openai']
const RUNTIMES: SubscriptionRuntime[] = ['claude-code', 'codex']

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    const trimmed = item.trim()
    if (trimmed) out.push(trimmed)
  }
  return out
}

/** Serializes a provider for the wire, attaching availability for subscriptions. */
async function publicOf(p: StoredProvider) {
  if (p.kind !== 'subscription') return toPublicProvider(p)
  return toPublicProvider(p, await detectSubscriptionRuntime(p.runtime ?? 'claude-code'))
}

/**
 * Parses & validates a `POST /api/providers` body into `NewProviderInput`.
 * Exported so routes/owner.ts's `POST /api/owner/providers` can reuse the
 * EXACT same validation (`teamId` is the only field that door adds on top —
 * see protocol.ts: "POST /api/owner/providers { teamId?, ...同 POST
 * /api/providers }") rather than re-implementing (and inevitably drifting
 * from) these rules a second time.
 */
export function parseNewProviderInput(
  body: Record<string, unknown>,
): { ok: true; input: NewProviderInput } | { ok: false; error: string } {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return { ok: false, error: 'name is required' }

  const kind = body.kind as ProviderKind
  if (!KINDS.includes(kind)) return { ok: false, error: `kind must be one of ${KINDS.join(' | ')}` }

  const models = body.models === undefined ? [] : asStringArray(body.models)
  if (models === null) return { ok: false, error: 'models must be an array of strings' }

  const input: NewProviderInput = { name, kind, models }

  if (kind === 'api') {
    const wire = (body.wire ?? 'anthropic') as WireProtocol
    if (!WIRES.includes(wire)) return { ok: false, error: `wire must be one of ${WIRES.join(' | ')}` }
    input.wire = wire
    if (typeof body.baseUrl === 'string') input.baseUrl = body.baseUrl.trim()
    if (typeof body.apiKey === 'string') input.apiKey = body.apiKey.trim()
  } else {
    const runtime = body.runtime as SubscriptionRuntime
    if (!RUNTIMES.includes(runtime)) return { ok: false, error: `runtime must be one of ${RUNTIMES.join(' | ')}` }
    input.runtime = runtime
  }

  if (typeof body.enabled === 'boolean') input.enabled = body.enabled
  return { ok: true, input }
}

/**
 * Parses & validates a `PATCH /api/providers/:id` body into `ProviderPatch`.
 * Exported for the same reuse-not-reimplement reason as
 * `parseNewProviderInput` above — routes/owner.ts's `PATCH
 * /api/owner/providers/:id` layers `teamId` (which only that door may set)
 * on top of whatever this returns.
 */
export function parseProviderPatch(
  body: Record<string, unknown>,
): { ok: true; patch: ProviderPatch } | { ok: false; error: string } {
  const patch: ProviderPatch = {}

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return { ok: false, error: 'name must be a non-empty string' }
    patch.name = name
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return { ok: false, error: 'enabled must be a boolean' }
    patch.enabled = body.enabled
  }
  if (body.models !== undefined) {
    const models = asStringArray(body.models)
    if (models === null) return { ok: false, error: 'models must be an array of strings' }
    patch.models = models
  }
  if (body.baseUrl !== undefined) {
    if (typeof body.baseUrl !== 'string') return { ok: false, error: 'baseUrl must be a string' }
    patch.baseUrl = body.baseUrl.trim()
  }
  if (body.wire !== undefined) {
    const wire = body.wire as WireProtocol
    if (!WIRES.includes(wire)) return { ok: false, error: `wire must be one of ${WIRES.join(' | ')}` }
    patch.wire = wire
  }
  if (body.apiKey !== undefined) {
    if (typeof body.apiKey !== 'string') return { ok: false, error: 'apiKey must be a string' }
    // '' is an explicit "forget the stored key".
    patch.apiKey = body.apiKey.trim()
  }

  return { ok: true, patch }
}

/**
 * Provider & model management endpoints (see protocol.ts for the contract).
 *
 * SECURITY: every provider leaves this module through toPublicProvider(),
 * which drops the stored API key and exposes only `hasApiKey`. Raw
 * StoredProvider values must never be returned directly.
 */
export function registerProviderRoutes(app: FastifyInstance, deps: ProviderRoutesDeps): void {
  const { db } = deps

  // First-run seeding lives here (rather than in index.ts, which this feature
  // does not own). It is fire-and-forget so a slow subscription probe can't
  // delay the listen(); the table is only ever seeded when it's empty.
  void seedProvidersIfEmpty(db).catch((err) => {
    console.error('[providers] seeding failed:', err)
  })

  // --- GET /api/providers -------------------------------------------------
  app.get('/api/providers', async (request, reply) => {
    if (!requireAdmin(db, request, reply)) return
    const stored = db.listProviders()
    const availability = await detectAllRuntimes()
    const providers = stored.map((p) =>
      p.kind === 'subscription'
        ? toPublicProvider(p, availability[p.runtime ?? 'claude-code'])
        : toPublicProvider(p),
    )
    return { providers, presets: PROVIDER_PRESETS }
  })

  // --- POST /api/providers ------------------------------------------------
  app.post('/api/providers', async (request, reply) => {
    if (!requireAdmin(db, request, reply)) return
    const body = (request.body ?? {}) as Record<string, unknown>
    const parsed = parseNewProviderInput(body)
    if (!parsed.ok) {
      reply.code(400)
      return { error: parsed.error }
    }

    const created = db.createProvider(parsed.input)
    reply.code(201)
    return { provider: await publicOf(created) }
  })

  // --- PATCH /api/providers/:id -------------------------------------------
  app.patch('/api/providers/:id', async (request, reply) => {
    if (!requireAdmin(db, request, reply)) return
    const { id } = request.params as { id: string }
    const existing = db.getProviderById(id)
    if (!existing) {
      reply.code(404)
      return { error: 'Provider not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const parsed = parseProviderPatch(body)
    if (!parsed.ok) {
      reply.code(400)
      return { error: parsed.error }
    }

    const updated = db.updateProvider(id, parsed.patch)
    if (!updated) {
      reply.code(404)
      return { error: 'Provider not found' }
    }
    return { provider: await publicOf(updated) }
  })

  // --- DELETE /api/providers/:id ------------------------------------------
  app.delete('/api/providers/:id', async (request, reply) => {
    if (!requireAdmin(db, request, reply)) return
    const { id } = request.params as { id: string }
    // Rooms pointing at this provider are detached back to the server default.
    const deleted = db.deleteProvider(id)
    if (!deleted) {
      reply.code(404)
      return { error: 'Provider not found' }
    }
    return { ok: true }
  })

  // --- POST /api/providers/:id/test ---------------------------------------
  app.post('/api/providers/:id/test', async (request, reply) => {
    if (!requireAdmin(db, request, reply)) return
    const { id } = request.params as { id: string }
    const provider = db.getProviderById(id)
    if (!provider) {
      reply.code(404)
      return { error: 'Provider not found' }
    }
    // Always 200: the check ran, and its verdict is in the body.
    return await testProvider(provider)
  })

  // --- GET /api/models ----------------------------------------------------
  // ?roomId= scopes the list to what that room may actually select (its own
  // team's providers + every global one) — caller must be a member of that
  // room. No roomId at all is the management-console view (full, unscoped
  // list, so an admin can see what to hand out), gated on isAdmin — see
  // protocol.ts's Teams section "作用域解析规则".
  app.get('/api/models', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return

    const query = (request.query ?? {}) as { roomId?: unknown }
    const roomId = typeof query.roomId === 'string' && query.roomId ? query.roomId : undefined

    let room: Room | null = null
    if (roomId) {
      room = db.getRoomById(roomId)
      // Non-members get 404 rather than 403 — same "don't confirm a room id
      // exists" reasoning as PATCH /api/rooms/:id/model below.
      if (!room || !db.isRoomMember(roomId, user.id)) {
        reply.code(404)
        return { error: 'Room not found' }
      }
    } else {
      const admin = authUserFromAuthHeader(db, request.headers.authorization)
      if (!admin?.isAdmin) {
        reply.code(403)
        return { error: '需要管理员权限' }
      }
    }

    const availability = await detectAllRuntimes()
    const models: ModelChoice[] = []
    for (const p of db.listProviders()) {
      if (!p.enabled) continue
      if (room && !providerVisibleToRoom(p, room)) continue
      // A subscription runtime that isn't installed/signed in on this machine
      // would only produce failing tasks, so keep it out of the picker.
      if (p.kind === 'subscription' && !availability[p.runtime ?? 'claude-code'].available) continue
      for (const model of p.models) {
        models.push({ providerId: p.id, providerName: p.name, kind: p.kind, model })
      }
    }
    return { models }
  })

  // --- PATCH /api/rooms/:id/model -----------------------------------------
  app.patch('/api/rooms/:id/model', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomById(id)
    // Non-members get 404 rather than 403: a 403 would confirm the room exists.
    if (!room || !db.isRoomMember(id, user.id)) {
      reply.code(404)
      return { error: 'Room not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const providerId = body.providerId
    const model = body.model

    // Both null clears the selection and returns the room to the server default.
    if (providerId === null || providerId === '') {
      db.updateRoomModel(id, null, null)
      return { room: publicRoom(id) }
    }

    if (typeof providerId !== 'string' || typeof model !== 'string' || !model) {
      reply.code(400)
      return { error: 'providerId and model are required (or providerId: null to reset)' }
    }

    const provider = db.getProviderById(providerId)
    if (!provider) {
      reply.code(400)
      return { error: 'Unknown providerId' }
    }
    // Team scope (2026-08-22): a provider scoped to another team is 400, same
    // status as "unknown providerId" — from this room's point of view it
    // might as well not exist. See providers/resolve.ts's providerVisibleToRoom.
    if (!providerVisibleToRoom(provider, room)) {
      reply.code(400)
      return { error: `Provider "${provider.name}" is not in this room's team scope` }
    }
    if (!provider.models.includes(model)) {
      reply.code(400)
      return { error: `Model "${model}" is not in provider "${provider.name}"'s model list` }
    }

    db.updateRoomModel(id, providerId, model)
    return { room: publicRoom(id) }
  })

  /** Re-reads the room and drops the internal `sessionId` before responding. */
  function publicRoom(roomId: string): Room | null {
    const row = db.getRoomById(roomId)
    if (!row) return null
    const room: Room = {
      id: row.id,
      name: row.name,
      createdAt: row.createdAt,
      memberIds: row.memberIds,
    }
    if (row.isPersonal) room.isPersonal = row.isPersonal
    if (row.providerId) room.providerId = row.providerId
    if (row.model) room.model = row.model
    if (row.teamId) room.teamId = row.teamId
    return room
  }
}
