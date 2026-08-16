// Capability registry CRUD — the eight endpoints from the protocol's
// "capabilities the butler draws on" section, plus the two upload/import
// endpoints from the 能力包体系 (2026-08-16) addendum.
//
// GET    /api/skills                                          -> { skills: SkillPack[] }
// POST   /api/skills    { name?, description?, path }         -> { skill }
// PATCH  /api/skills/:id                                      -> { skill }
// DELETE /api/skills/:id                                      -> { ok: true }   400 for built-ins
// POST   /api/skills/upload   (multipart "file" zip, admin)   -> { skill }      origin 'team'
// GET    /api/mcp-servers                                     -> { servers: McpServer[] }
// POST   /api/mcp-servers { name, description, transport, ... } -> { server }
// PATCH  /api/mcp-servers/:id                                 -> { server }
// DELETE /api/mcp-servers/:id                                 -> { ok: true }
// POST   /api/mcp-servers/import { manifest } (admin)         -> { server }     origin 'team'
//
// SECURITY: every MCP server leaves this module through toPublicMcpServer(),
// which drops env VALUES and exposes only `envKeys`. Env is write-only — the
// same discipline routes/providers.ts applies to `apiKey`. Raw StoredMcpServer
// values must never be returned, and no error message here may quote one.
//
// Upload/import are ADMIN-gated (unlike the plain CRUD above, which is
// member-only) because they write to the server's filesystem (skill zip ->
// skills dir) or register a config manifest sight-unseen — the same trust
// level as routes/owner.ts's library endpoints, just scoped to this team
// rather than distributed server-wide. Both wrap the exact same
// skills/upload.ts helpers routes/owner.ts's official-origin equivalents call,
// so "what counts as a valid zip / manifest" can never diverge between the two
// entry points.

import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authUserFromAuthHeader, userFromAuthHeader } from '../auth'
import { config } from '../config'
import { skillsDir } from '../skills/paths'
import type { Db } from '../db'
import {
  buildMcpImportInput,
  CapabilityInputError,
  createCapabilityStore,
  seedBuiltinSkillsIfEmpty,
  SkillZipError,
  uploadSkillZip,
  type CapabilityStore,
  type McpPatch,
  type NewMcpInput,
  type SkillPatch,
} from '../skills'
import { toPublicMcpServer, toPublicSkill } from '../skills/types'

export interface SkillRoutesDeps {
  db: Db
  /** Root under which uploaded skill zips are unpacked — see skills/paths.ts's skillsDir(). */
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

/** Same 403-not-404 convention as routes.ts's requireAdmin: existence isn't a secret. */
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

/** null = malformed (not an array of strings); [] = an explicit empty list. */
function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    out.push(item)
  }
  return out
}

/** null = malformed. Values are coerced to strings; keys must be non-empty. */
function asEnvMap(value: unknown): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const out: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const name = key.trim()
    if (!name) return null
    if (typeof raw !== 'string') return null
    out[name] = raw
  }
  return out
}

export function registerSkillRoutes(app: FastifyInstance, deps: SkillRoutesDeps): void {
  const { db, workspacesDir } = deps
  const store: CapabilityStore = createCapabilityStore(db.sqlite)

  // First-run seeding lives here rather than in index.ts, which this feature
  // does not own — mirroring routes/providers.ts and routes/roles.ts. It only
  // ever RECORDS PATHS to skills the deployment already installed; nothing is
  // copied (see skills/store.ts for the licensing reason).
  seedBuiltinSkillsIfEmpty(db.sqlite)

  /** Maps a user-fixable store rejection onto a 400. */
  function handleInputError(err: unknown, reply: FastifyReply): { error: string } | null {
    if (err instanceof CapabilityInputError) {
      reply.code(400)
      return { error: err.message }
    }
    return null
  }

  // =========================================================================
  // Skills
  // =========================================================================

  // --- GET /api/skills ----------------------------------------------------
  app.get('/api/skills', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    return { skills: store.listSkills().map(toPublicSkill) }
  })

  // --- POST /api/skills ---------------------------------------------------
  app.post('/api/skills', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const body = (request.body ?? {}) as Record<string, unknown>

    const path = typeof body.path === 'string' ? body.path : ''
    if (!path.trim()) {
      reply.code(400)
      return { error: 'path is required' }
    }
    if (body.name !== undefined && typeof body.name !== 'string') {
      reply.code(400)
      return { error: 'name must be a string' }
    }
    if (body.description !== undefined && typeof body.description !== 'string') {
      reply.code(400)
      return { error: 'description must be a string' }
    }
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      reply.code(400)
      return { error: 'enabled must be a boolean' }
    }

    try {
      // The store validates that the path exists AND holds a SKILL.md, and
      // fills name/description from that file's frontmatter when the caller
      // left them blank.
      const skill = store.createSkill({
        path,
        name: body.name as string | undefined,
        description: body.description as string | undefined,
        enabled: body.enabled as boolean | undefined,
        // `isBuiltin` is NOT accepted from the client: built-in status is a
        // property of how a pack got here (seeding), not something a caller
        // can claim, and it is what protects a pack from deletion.
        isBuiltin: false,
      })
      reply.code(201)
      return { skill: toPublicSkill(skill) }
    } catch (err) {
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })

  // --- PATCH /api/skills/:id ----------------------------------------------
  app.patch('/api/skills/:id', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { id } = request.params as { id: string }
    if (!store.getSkill(id)) {
      reply.code(404)
      return { error: 'Skill not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const patch: SkillPatch = {}

    if (body.name !== undefined) {
      if (typeof body.name !== 'string') {
        reply.code(400)
        return { error: 'name must be a string' }
      }
      patch.name = body.name
    }
    if (body.description !== undefined) {
      if (typeof body.description !== 'string') {
        reply.code(400)
        return { error: 'description must be a string' }
      }
      patch.description = body.description
    }
    if (body.path !== undefined) {
      if (typeof body.path !== 'string') {
        reply.code(400)
        return { error: 'path must be a string' }
      }
      patch.path = body.path
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        reply.code(400)
        return { error: 'enabled must be a boolean' }
      }
      patch.enabled = body.enabled
    }

    try {
      const updated = store.updateSkill(id, patch)
      if (!updated) {
        reply.code(404)
        return { error: 'Skill not found' }
      }
      return { skill: toPublicSkill(updated) }
    } catch (err) {
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })

  // --- DELETE /api/skills/:id ---------------------------------------------
  app.delete('/api/skills/:id', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { id } = request.params as { id: string }
    const skill = store.getSkill(id)
    if (!skill) {
      reply.code(404)
      return { error: 'Skill not found' }
    }
    // Built-ins mirror built-in roles: editable (including `enabled: false`,
    // which is the real "stop using this"), but not deletable.
    if (skill.isBuiltin) {
      reply.code(400)
      return { error: '内置技能不能删除；如果不想用它，把 enabled 改成 false。' }
    }
    const ok = store.deleteSkill(id)
    // 上传解包出来的目录一并清掉，否则磁盘上会攒孤儿技能目录。只清位于
    // skillsDir 之内的路径——手工登记的外部路径（管理员自己放的目录）不动。
    if (ok && skill.path) {
      try {
        const root = path.resolve(skillsDir(config.workspacesDir))
        const target = path.resolve(skill.path)
        if (target.startsWith(root + path.sep) && fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true })
        }
      } catch (err) {
        console.error(`[skills] failed to remove skill dir for ${id}:`, err)
      }
    }
    return { ok }
  })

  // --- POST /api/skills/upload ---------------------------------------------
  // multipart "file" zip, admin only. See skills/upload.ts (uploadSkillZip)
  // and skills/zip.ts (extractSkillZip) for the validation/extraction —
  // size cap, zip-slip defense, and the SKILL.md-name/description requirement
  // all live there, shared with routes/owner.ts's official-origin equivalent.
  app.post('/api/skills/upload', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return

    const data = await request.file()
    if (!data) {
      reply.code(400)
      return { error: 'file is required (multipart field "file")' }
    }
    const buf = await data.toBuffer()

    try {
      const skill = await uploadSkillZip({ store, workspacesDir, buf, origin: 'team', uploadedBy: admin.name })
      reply.code(201)
      return { skill: toPublicSkill(skill) }
    } catch (err) {
      if (err instanceof SkillZipError) {
        reply.code(400)
        return { error: err.message }
      }
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })

  // =========================================================================
  // MCP servers
  // =========================================================================

  // --- GET /api/mcp-servers -----------------------------------------------
  app.get('/api/mcp-servers', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    return { servers: store.listMcpServers().map(toPublicMcpServer) }
  })

  // --- POST /api/mcp-servers ----------------------------------------------
  app.post('/api/mcp-servers', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const body = (request.body ?? {}) as Record<string, unknown>

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }

    const transport = body.transport
    if (transport !== 'stdio' && transport !== 'http') {
      reply.code(400)
      return { error: "transport must be 'stdio' or 'http'" }
    }

    const input: NewMcpInput = { name, transport }

    if (body.description !== undefined) {
      if (typeof body.description !== 'string') {
        reply.code(400)
        return { error: 'description must be a string' }
      }
      input.description = body.description
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        reply.code(400)
        return { error: 'enabled must be a boolean' }
      }
      input.enabled = body.enabled
    }

    if (transport === 'stdio') {
      if (typeof body.command !== 'string' || !body.command.trim()) {
        reply.code(400)
        return { error: "transport 'stdio' requires a command" }
      }
      input.command = body.command
      if (body.args !== undefined) {
        const args = asStringArray(body.args)
        if (args === null) {
          reply.code(400)
          return { error: 'args must be an array of strings' }
        }
        input.args = args
      }
    } else {
      if (typeof body.url !== 'string' || !body.url.trim()) {
        reply.code(400)
        return { error: "transport 'http' requires a url" }
      }
      input.url = body.url
    }

    if (body.env !== undefined) {
      const env = asEnvMap(body.env)
      if (env === null) {
        reply.code(400)
        return { error: 'env must be an object of string values with non-empty keys' }
      }
      input.env = env
    }

    try {
      const server = store.createMcpServer(input)
      reply.code(201)
      // toPublicMcpServer drops every env VALUE — the response carries
      // `envKeys` only, so a secret can never round-trip back to a client.
      return { server: toPublicMcpServer(server) }
    } catch (err) {
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })

  // --- PATCH /api/mcp-servers/:id -----------------------------------------
  app.patch('/api/mcp-servers/:id', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { id } = request.params as { id: string }
    const existing = store.getMcpServer(id)
    if (!existing) {
      reply.code(404)
      return { error: 'MCP server not found' }
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const patch: McpPatch = {}

    if (body.name !== undefined) {
      if (typeof body.name !== 'string') {
        reply.code(400)
        return { error: 'name must be a string' }
      }
      patch.name = body.name
    }
    if (body.description !== undefined) {
      if (typeof body.description !== 'string') {
        reply.code(400)
        return { error: 'description must be a string' }
      }
      patch.description = body.description
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        reply.code(400)
        return { error: 'enabled must be a boolean' }
      }
      patch.enabled = body.enabled
    }
    // `transport` is intentionally not patchable: flipping it would leave the
    // row carrying fields that belong to the other transport. Delete and
    // recreate instead.
    if (body.transport !== undefined && body.transport !== existing.transport) {
      reply.code(400)
      return { error: 'transport cannot be changed; delete this server and create a new one' }
    }
    if (body.command !== undefined) {
      if (typeof body.command !== 'string') {
        reply.code(400)
        return { error: 'command must be a string' }
      }
      patch.command = body.command
    }
    if (body.args !== undefined) {
      const args = asStringArray(body.args)
      if (args === null) {
        reply.code(400)
        return { error: 'args must be an array of strings' }
      }
      patch.args = args
    }
    if (body.url !== undefined) {
      if (typeof body.url !== 'string') {
        reply.code(400)
        return { error: 'url must be a string' }
      }
      patch.url = body.url
    }
    if (body.env !== undefined) {
      const env = asEnvMap(body.env)
      if (env === null) {
        reply.code(400)
        return { error: 'env must be an object of string values with non-empty keys' }
      }
      // Write-only, replace-whole-map. `{}` forgets every stored secret, which
      // is the only way to clear one given values are never readable back.
      patch.env = env
    }

    try {
      const updated = store.updateMcpServer(id, patch)
      if (!updated) {
        reply.code(404)
        return { error: 'MCP server not found' }
      }
      return { server: toPublicMcpServer(updated) }
    } catch (err) {
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })

  // --- DELETE /api/mcp-servers/:id ----------------------------------------
  app.delete('/api/mcp-servers/:id', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { id } = request.params as { id: string }
    if (!store.getMcpServer(id)) {
      reply.code(404)
      return { error: 'MCP server not found' }
    }
    return { ok: store.deleteMcpServer(id) }
  })

  // --- POST /api/mcp-servers/import -----------------------------------------
  // { manifest } JSON body, admin only. A "pack" here is config, never
  // binaries — see skills/upload.ts's buildMcpImportInput, which is what
  // enforces "env VALUES are never accepted, only envKeys".
  app.post('/api/mcp-servers/import', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return

    const body = (request.body ?? {}) as { manifest?: unknown }
    try {
      const input: NewMcpInput = buildMcpImportInput(body.manifest, 'team', admin.name)
      const server = store.createMcpServer(input)
      reply.code(201)
      return { server: toPublicMcpServer(server) }
    } catch (err) {
      const handled = handleInputError(err, reply)
      if (handled) return handled
      throw err
    }
  })
}
