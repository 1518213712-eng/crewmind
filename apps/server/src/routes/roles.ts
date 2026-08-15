// The global agent working principles — REST surface.
//
// GET  /api/roles/working-principles  -> { content, updatedAt, isDefault, default }
// PUT  /api/roles/working-principles  { content } -> { content, updatedAt, isDefault }
//      An empty/whitespace `content` RESETS to the shipped default rather than
//      storing a blank document, because an agent with no preamble at all is a
//      worse outcome than an unedited one.
//
// The old role CRUD (GET/POST /api/roles, PATCH/DELETE /api/roles/:id) answers
// **410 Gone**. Roles were removed as a product concept (see
// ../roles/principles.ts for why). 410 rather than 404 on purpose: a client
// calling these is not mistyping a path, it is running against a version of the
// product that no longer exists, and the body says so in a sentence a developer
// can act on. Silently 404-ing would leave the old admin UI showing an empty
// role list as if the team had simply deleted them all.
//
// The path prefix stays `/api/roles` because the protocol's endpoint table
// (frozen) lists it there.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import {
  DEFAULT_WORKING_PRINCIPLES,
  WORKING_PRINCIPLES_MAX_BYTES,
  createSettingsStore,
  type SettingsStore,
} from '../roles'

export interface RoleRoutesDeps {
  db: Db
}

/** What every retired role endpoint answers with. */
const GONE_BODY = {
  error:
    '角色（agent roles）已下线：agent 不再有专精分工，所有 agent 共用一份全局「工作准则」，' +
    '任务需要的模型/技能/MCP 由管家按任务决定。请改用 GET/PUT /api/roles/working-principles。',
  replacement: '/api/roles/working-principles',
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

export function registerRoleRoutes(app: FastifyInstance, deps: RoleRoutesDeps): void {
  const { db } = deps
  // Constructing the store creates the `app_settings` table on first boot,
  // mirroring how this module used to seed the built-in roles.
  const settings: SettingsStore = createSettingsStore(db.sqlite)

  // --- GET /api/roles/working-principles ----------------------------------
  app.get('/api/roles/working-principles', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const current = settings.getWorkingPrinciples()
    // `default` ships alongside so the editor can offer "恢复默认" without
    // hard-coding a copy of the text that would drift from the server's.
    return { ...current, default: DEFAULT_WORKING_PRINCIPLES, maxBytes: WORKING_PRINCIPLES_MAX_BYTES }
  })

  // --- PUT /api/roles/working-principles ----------------------------------
  app.put('/api/roles/working-principles', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const body = (request.body ?? {}) as Record<string, unknown>

    if (typeof body.content !== 'string') {
      reply.code(400)
      return { error: 'content must be a string' }
    }
    // Measured in BYTES, not characters: this text is prepended to every new
    // task in every room, so the cost that matters is what goes on the wire.
    if (Buffer.byteLength(body.content, 'utf8') > WORKING_PRINCIPLES_MAX_BYTES) {
      reply.code(400)
      return { error: `content 超过 ${WORKING_PRINCIPLES_MAX_BYTES} 字节上限（它会被注入每一个新任务）` }
    }

    return settings.setWorkingPrinciples(body.content)
  })

  // --- retired role CRUD: 410 Gone ----------------------------------------
  const gone = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.code(410)
    return GONE_BODY
  }

  app.get('/api/roles', gone)
  app.post('/api/roles', gone)
  app.patch('/api/roles/:id', gone)
  app.delete('/api/roles/:id', gone)
}
