// Owner API — 总控面板专用（服务器拥有者，不是产品内管理员）. See protocol.ts
// "Owner API" for the full contract and the auth model (X-Owner-Key +
// loopback, see ../owner/auth.ts's requireOwner).
//
// Every endpoint here WRAPS an existing service rather than reimplementing
// it, so there is exactly one write-path per operation — see the comment at
// each handler for which module owns the actual logic. The two exceptions
// are the announcements/version-policy tables, which exist ONLY for this
// API (../owner/store.ts) because nothing else in the product writes them.
//
// This file also carries the two PUBLIC read endpoints from the same
// protocol section — GET /api/announcements and GET /api/version-policy —
// since they read the tables this file owns and the contract groups them
// together.

import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Announcement, Provider, SubscriptionRuntime } from '../../../../packages/shared/src/protocol'
import { listAccountsForAdmin } from '../accounts/adminQueries'
import { createAccountDirect, deleteAccount, deleteInvite, issueInvite, resetPassword, setUserAdmin } from '../accounts/service'
import { normalizeInviteRole } from '../accounts/types'
import { createBackup } from '../backup/create'
import { dirSizeBytes } from '../backup/fsutil'
import { backupDir, crewmindVersion, resolveBackupPath } from '../backup/paths'
import { restoreBackup } from '../backup/restore'
import type { Db, ProviderPatch } from '../db'
import { getServerHealth } from '../owner/health'
import { requireOwner } from '../owner/auth'
import { streamMigrationBundle } from '../owner/migrationBundle'
import {
  CLIENT_PLATFORMS,
  createAnnouncement,
  deleteAnnouncement,
  getVersionPolicy,
  listActiveAnnouncements,
  listAllAnnouncements,
  putVersionPolicy,
  type VersionPolicyPatch,
} from '../owner/store'
import { userFromAuthHeader } from '../auth'
import { detectAllRuntimes, detectSubscriptionRuntime } from '../providers/detect'
import { parseNewProviderInput, parseProviderPatch } from './providers'
import { toPublicProvider, type StoredProvider } from '../providers/types'
import {
  buildMcpImportInput,
  CapabilityInputError,
  createCapabilityStore,
  SkillZipError,
  uploadSkillZip,
  type CapabilityStore,
} from '../skills'
import { toPublicMcpServer, toPublicSkill } from '../skills/types'
import { summarize, teamUsage } from '../usage/store'

/** Serializes a provider for the wire, attaching availability for subscriptions — same shape routes/providers.ts's `publicOf` produces. */
async function publicProviderView(p: StoredProvider) {
  if (p.kind !== 'subscription') return toPublicProvider(p)
  return toPublicProvider(p, await detectSubscriptionRuntime(p.runtime ?? 'claude-code'))
}

export interface OwnerRoutesDeps {
  db: Db
  dbPath: string
  workspacesDir: string
  /**
   * Pushes a freshly-created announcement to EVERY online connection
   * (not room-scoped — this is a site-wide banner). Wired to WsHub in
   * index.ts via the same late-bound closure pattern every other route
   * module uses for hub access.
   */
  broadcastAnnouncement: (announcement: Announcement) => void
}

/**
 * Sentinel "actor id" the owner console acts as when calling into services
 * written for a human admin (resetPassword/deleteAccount/issueInvite all take
 * an actor id — for self-protection checks and attribution). The owner
 * console is a machine credential, not a user account, so there is no real
 * id to pass; this string can never collide with a real (nanoid-generated)
 * user id, which is all the self-protection check in accounts/service.ts
 * (`targetUserId === actorId`) needs to stay correct.
 */
const OWNER_ACTOR_ID = 'owner-console'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
const SEMVER_RE = /^\d+\.\d+\.\d+$/

function parseTimeRange(query: unknown): { since: number; until: number } {
  const q = (query ?? {}) as { since?: string; until?: string }
  const untilParsed = q.until ? Number(q.until) : NaN
  const until = Number.isFinite(untilParsed) ? untilParsed : Date.now()
  const sinceParsed = q.since ? Number(q.since) : NaN
  const since = Number.isFinite(sinceParsed) ? sinceParsed : until - THIRTY_DAYS_MS
  return { since, until }
}

// --- backups: a parallel listing/naming helper, deliberately NOT shared with
// routes/backup.ts (which has its own product-admin gate we must not touch —
// see the module comment there). Both call the same backup/* service layer
// underneath (createBackup/restoreBackup/backupDir/resolveBackupPath), so the
// two entry points can never disagree about what a backup IS — only about who
// may reach it. ----------------------------------------------------------

interface OwnerBackupEntry {
  id: string
  sizeBytes: number
  createdAt: number
}

function listOwnerBackups(dir: string): OwnerBackupEntry[] {
  if (!fs.existsSync(dir)) return []
  const names = fs.readdirSync(dir)
  const out: OwnerBackupEntry[] = []
  for (const name of names) {
    const resolved = resolveBackupPath(dir, name)
    if (!resolved) continue
    let stat: fs.Stats
    try {
      stat = fs.statSync(resolved)
    } catch {
      continue
    }
    const sizeBytes = stat.isDirectory() ? dirSizeBytes(resolved) : stat.size
    out.push({ id: name, sizeBytes, createdAt: stat.mtimeMs })
  }
  out.sort((a, b) => b.createdAt - a.createdAt)
  return out
}

function backupContentType(name: string): string {
  if (name.endsWith('.tar.gz')) return 'application/gzip'
  if (name.endsWith('.zip')) return 'application/zip'
  return 'application/octet-stream'
}

export function registerOwnerRoutes(app: FastifyInstance, deps: OwnerRoutesDeps): void {
  const { db, dbPath, workspacesDir, broadcastAnnouncement } = deps
  const defaultVersion = crewmindVersion()

  function requireAuthedUser(request: FastifyRequest, reply: FastifyReply) {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      reply.send({ error: 'Unauthorized' })
      return null
    }
    return user
  }

  // ===========================================================================
  // Public reads (any authenticated user) — protocol.ts "Announcements &
  // client version policy"
  // ===========================================================================

  app.get('/api/announcements', async (request, reply) => {
    if (!requireAuthedUser(request, reply)) return
    return { announcements: listActiveAnnouncements(db.sqlite) }
  })

  app.get('/api/version-policy', async (request, reply) => {
    if (!requireAuthedUser(request, reply)) return
    return { policy: getVersionPolicy(db.sqlite, defaultVersion) }
  })

  // ===========================================================================
  // Owner API — every route below requires requireOwner()
  // ===========================================================================

  // --- users --------------------------------------------------------------
  // Wraps accounts/adminQueries.ts's listAccountsForAdmin (same query the
  // product admin panel uses at GET /api/admin/users), with roomCount merged
  // in via db.listRoomsForUser — that accessor already exists and already
  // encodes "live rooms only", so this reuses it rather than writing a second
  // room-count query.
  app.get('/api/owner/users', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const users = listAccountsForAdmin(db).map((u) => ({
      ...u,
      roomCount: db.listRoomsForUser(u.id).length,
    }))
    return { users }
  })

  // Wraps accounts/service.ts's resetPassword — the exact function
  // POST /api/admin/users/:userId/reset-password calls.
  app.post('/api/owner/users/:userId/reset-password', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { userId } = request.params as { userId: string }
    const body = (request.body ?? {}) as { newPassword?: unknown }
    const result = resetPassword(db, OWNER_ACTOR_ID, userId, { newPassword: body.newPassword })
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return {
      ok: true,
      ...(result.value.temporaryPassword ? { temporaryPassword: result.value.temporaryPassword } : {}),
    }
  })

  // Wraps accounts/service.ts's deleteAccount — the exact function
  // DELETE /api/admin/users/:userId calls (archives personal rooms, drops
  // memberships, revokes sessions, deletes the account row).
  app.delete('/api/owner/users/:userId', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { userId } = request.params as { userId: string }
    const result = deleteAccount(db, OWNER_ACTOR_ID, userId)
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return { ok: true }
  })

  // Wraps accounts/service.ts's createAccountDirect — bypasses the
  // invite-code flow entirely (owner console only). No `password` => a
  // temporary one is minted and echoed back exactly once (never stored in
  // plaintext, never retrievable again). `isAdmin: true` triggers the same
  // 自动建空间 rule an admin-role invite code does (see createAutoAdminSpace).
  // Name collision -> 409.
  app.post('/api/owner/users', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as { name?: unknown; password?: unknown; isAdmin?: unknown }
    const result = createAccountDirect(
      { db, workspacesDir },
      { name: body.name, password: body.password, isAdmin: body.isAdmin },
    )
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return {
      user: result.value.user,
      ...(result.value.temporaryPassword ? { temporaryPassword: result.value.temporaryPassword } : {}),
    }
  })

  // --- invites --------------------------------------------------------------
  // Wraps accounts/service.ts's issueInvite and db.listUnusedInviteCodes —
  // the exact functions POST/GET /api/invites call.
  app.get('/api/owner/invites', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { invites: db.listUnusedInviteCodes() }
  })

  // `role` (optional, default 'member') — same field, same issueInvite write
  // path as the in-app admin's POST /api/invites; see accounts/types.ts's
  // InviteRole.
  app.post('/api/owner/invites', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as { role?: unknown }
    const role = normalizeInviteRole(body.role)
    const invite = issueInvite(db, OWNER_ACTOR_ID, role)
    return { code: invite.code, expiresAt: invite.expiresAt, role: invite.role }
  })

  // Wraps accounts/service.ts's deleteInvite — the exact function
  // DELETE /api/invites/:code calls. Used codes are registration history and
  // stay (400); only an unused code is actually deletable.
  app.delete('/api/owner/invites/:code', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { code } = request.params as { code: string }
    const result = deleteInvite(db, code)
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return { ok: true }
  })

  // --- user roles -----------------------------------------------------------
  // Wraps accounts/service.ts's setUserAdmin — see that function's doc comment
  // for the last-admin protection and the "why no separate session
  // invalidation step is needed" reasoning (isAdmin is read live from the db
  // on every request, never cached on a session). Promoting an EXISTING
  // member here deliberately does NOT auto-create a team space — only
  // admin-role invite registration and POST /api/owner/users (above) do.
  app.patch('/api/owner/users/:userId', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { userId } = request.params as { userId: string }
    const body = (request.body ?? {}) as { isAdmin?: unknown }
    if (typeof body.isAdmin !== 'boolean') {
      reply.code(400)
      return { error: 'isAdmin must be a boolean' }
    }
    const result = setUserAdmin(db, userId, body.isAdmin)
    if (!result.ok) {
      reply.code(result.status)
      return { error: result.error }
    }
    return { user: result.value.user }
  })

  // --- version policy ---------------------------------------------------------
  app.get('/api/owner/version-policy', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { policy: getVersionPolicy(db.sqlite, defaultVersion) }
  })

  app.put('/api/owner/version-policy', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as {
      minVersions?: unknown
      latestVersions?: unknown
      notes?: unknown
    }

    function validateVersionMap(raw: unknown, field: string): Partial<Record<string, string>> | { error: string } {
      if (raw === undefined) return {}
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return { error: `${field} must be an object` }
      }
      const out: Partial<Record<string, string>> = {}
      for (const [platform, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!CLIENT_PLATFORMS.includes(platform as (typeof CLIENT_PLATFORMS)[number])) {
          return { error: `${field}: unknown platform "${platform}"` }
        }
        if (typeof value !== 'string' || !SEMVER_RE.test(value)) {
          return { error: `${field}.${platform} must be a semver string like "1.2.3"` }
        }
        out[platform] = value
      }
      return out
    }

    const minVersions = validateVersionMap(body.minVersions, 'minVersions')
    if ('error' in minVersions) {
      reply.code(400)
      return { error: minVersions.error }
    }
    const latestVersions = validateVersionMap(body.latestVersions, 'latestVersions')
    if ('error' in latestVersions) {
      reply.code(400)
      return { error: latestVersions.error }
    }
    if (body.notes !== undefined && typeof body.notes !== 'string') {
      reply.code(400)
      return { error: 'notes must be a string' }
    }

    const patch: VersionPolicyPatch = {
      ...(Object.keys(minVersions).length ? { minVersions } : {}),
      ...(Object.keys(latestVersions).length ? { latestVersions } : {}),
      ...(body.notes !== undefined ? { notes: body.notes as string } : {}),
    }
    const policy = putVersionPolicy(db.sqlite, patch, defaultVersion)
    return { policy }
  })

  // --- announcements ----------------------------------------------------------
  app.get('/api/owner/announcements', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { announcements: listAllAnnouncements(db.sqlite) }
  })

  app.post('/api/owner/announcements', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as { text?: unknown; level?: unknown; expiresAt?: unknown }
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) {
      reply.code(400)
      return { error: 'text is required' }
    }
    const level = body.level === 'warning' ? 'warning' : 'info'
    let expiresAt: number | null = null
    if (body.expiresAt !== undefined && body.expiresAt !== null) {
      const parsed = Number(body.expiresAt)
      if (!Number.isFinite(parsed)) {
        reply.code(400)
        return { error: 'expiresAt must be an epoch-ms number or null' }
      }
      expiresAt = parsed
    }
    const announcement = createAnnouncement(db.sqlite, { text, level, expiresAt })
    // Site-wide banner: every online connection, not one room. See WsHub.broadcastAnnouncement.
    broadcastAnnouncement(announcement)
    return { announcement }
  })

  app.delete('/api/owner/announcements/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    deleteAnnouncement(db.sqlite, id)
    return { ok: true }
  })

  // --- health -------------------------------------------------------------
  app.get('/api/owner/health', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return getServerHealth({ dbPath, workspacesDir })
  })

  // --- usage ----------------------------------------------------------------
  // Wraps usage/store.ts's summarize — the exact function GET /api/usage
  // calls. Already server-wide (no room/user filter), so nothing extra is
  // needed to make this "server-wide" per the protocol comment.
  app.get('/api/owner/usage', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { since, until } = parseTimeRange(request.query)
    const summary = summarize(db, since, until)
    return { summary }
  })

  // Wraps usage/store.ts's teamUsage — see protocol.ts's comment on this
  // route for the attribution rule (current rooms.team_id, not a historical
  // snapshot), the "未归属" bucket, and costUsd semantics. Source for the
  // owner console's 订阅 tab per-team heatmap.
  app.get('/api/owner/usage/teams', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { since, until } = parseTimeRange(request.query)
    const teams = teamUsage(db, since, until)
    return { teams }
  })

  // --- backups ----------------------------------------------------------------
  // Wraps the backup/* SERVICE layer directly (createBackup, restoreBackup,
  // backupDir, resolveBackupPath) — the same functions routes/backup.ts
  // calls. Deliberately does NOT reuse routes/backup.ts itself: that module
  // gates on product-admin, which is a different door than this one, and the
  // instruction is to leave it untouched. See listOwnerBackups above.
  app.get('/api/owner/backups', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { backups: listOwnerBackups(backupDir(workspacesDir)) }
  })

  app.post('/api/owner/backups', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    try {
      const result = await createBackup({ db, dbPath, workspacesDir })
      return { backup: { id: result.name, sizeBytes: result.sizeBytes, createdAt: result.manifest.createdAt } }
    } catch (err) {
      request.log.error({ err }, '[owner] backup create failed')
      reply.code(500)
      return { error: err instanceof Error ? err.message : '备份失败' }
    }
  })

  app.post('/api/owner/backups/:id/restore', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    const resolved = resolveBackupPath(backupDir(workspacesDir), id)
    if (!resolved) {
      reply.code(404)
      return { error: 'Backup not found' }
    }
    try {
      return await restoreBackup(resolved, { db, dbPath, workspacesDir })
    } catch (err) {
      request.log.error({ err }, '[owner] backup restore failed')
      reply.code(500)
      return { error: err instanceof Error ? err.message : '恢复失败' }
    }
  })

  app.get('/api/owner/backups/:id/download', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    const resolved = resolveBackupPath(backupDir(workspacesDir), id)
    if (!resolved) {
      reply.code(404)
      return { error: 'Backup not found' }
    }
    const stat = fs.statSync(resolved)
    if (stat.isDirectory()) {
      reply.code(501)
      return {
        error: '该备份是目录格式（服务器缺少 tar/zip），暂不支持通过接口下载，请直接从服务器文件系统复制该目录',
      }
    }
    reply.header('Content-Type', backupContentType(resolved))
    reply.header('Content-Disposition', `attachment; filename="${path.basename(resolved)}"`)
    return reply.send(fs.createReadStream(resolved))
  })

  // ===========================================================================
  // Teams — 团队空间 (2026-08-22, see protocol.ts "Teams — 团队空间" section)
  // ===========================================================================
  // Wraps the exact same db.ts CRUD routes/teams.ts's in-app door uses — the
  // only difference here is the gate (requireOwner instead of requireAdmin)
  // and that adminUserId is caller-supplied rather than always "本人" (the
  // owner console is a machine credential, it has no "self" to default to).

  app.get('/api/owner/teams', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { teams: db.listTeams(), unassignedUserIds: db.listUnassignedUserIds() }
  })

  app.post('/api/owner/teams', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as { name?: unknown; adminUserId?: unknown }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    const adminUserId = typeof body.adminUserId === 'string' ? body.adminUserId.trim() : ''
    if (!adminUserId) {
      reply.code(400)
      return { error: 'adminUserId is required' }
    }
    // 成员校验 (per the task brief): a team's adminUserId must actually be an
    // administrator — otherwise the "谁负责这个空间" record on the team row
    // would point at someone with no authority to act on it.
    const account = db.getAccountById(adminUserId)
    if (!account || !account.isAdmin) {
      reply.code(400)
      return { error: 'adminUserId must belong to an existing administrator' }
    }
    const team = db.createTeam(name, adminUserId)
    reply.code(201)
    return { team }
  })

  app.patch('/api/owner/teams/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    if (!db.getTeam(id)) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    const body = (request.body ?? {}) as { name?: unknown; adminUserId?: unknown }
    const patch: { name?: string; adminUserId?: string } = {}
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name) {
        reply.code(400)
        return { error: 'name must be a non-empty string' }
      }
      patch.name = name
    }
    if (body.adminUserId !== undefined) {
      const adminUserId = typeof body.adminUserId === 'string' ? body.adminUserId.trim() : ''
      if (!adminUserId) {
        reply.code(400)
        return { error: 'adminUserId must be a non-empty string' }
      }
      const account = db.getAccountById(adminUserId)
      if (!account || !account.isAdmin) {
        reply.code(400)
        return { error: 'adminUserId must belong to an existing administrator' }
      }
      patch.adminUserId = adminUserId
    }
    return { team: db.updateTeam(id, patch) }
  })

  // Cascade lives in db.deleteTeam — scoped providers are actually deleted
  // (never promoted to global), member rooms' teamId is cleared. See its doc
  // comment.
  app.delete('/api/owner/teams/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    const deleted = db.deleteTeam(id)
    if (!deleted) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    return { ok: true }
  })

  app.post('/api/owner/teams/:id/members', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    if (!db.getTeam(id)) {
      reply.code(404)
      return { error: 'Team not found' }
    }
    const body = (request.body ?? {}) as { userId?: unknown }
    const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
    if (!userId) {
      reply.code(400)
      return { error: 'userId is required' }
    }
    // 成员校验: the userId must reference a real account.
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

  app.delete('/api/owner/teams/:id/members/:userId', async (request, reply) => {
    if (!requireOwner(request, reply)) return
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

  // --- providers (owner view: every team's + global, filterable) -------------
  // Wraps the exact same db.ts CRUD + validation routes/providers.ts's
  // in-app door uses (parseNewProviderInput/parseProviderPatch), with
  // `teamId` layered on top — the one field only this door may set (see
  // protocol.ts: in-app POST/PATCH /api/providers deliberately has no
  // teamId, so a provider only ever becomes team-scoped through an explicit
  // owner-console action).
  app.get('/api/owner/providers', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const query = (request.query ?? {}) as { teamId?: unknown }
    const all = db.listProviders()
    let filtered = all
    if (query.teamId === 'global') {
      filtered = all.filter((p) => !p.teamId)
    } else if (typeof query.teamId === 'string' && query.teamId) {
      filtered = all.filter((p) => p.teamId === query.teamId)
    }
    const availability = await detectAllRuntimes()
    const providers = filtered.map((p) =>
      p.kind === 'subscription' ? toPublicProvider(p, availability[p.runtime ?? 'claude-code']) : toPublicProvider(p),
    )
    return { providers }
  })

  app.post('/api/owner/providers', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as Record<string, unknown>
    const parsed = parseNewProviderInput(body)
    if (!parsed.ok) {
      reply.code(400)
      return { error: parsed.error }
    }
    const teamId = typeof body.teamId === 'string' && body.teamId ? body.teamId : undefined
    if (teamId && !db.getTeam(teamId)) {
      reply.code(400)
      return { error: 'Unknown teamId' }
    }
    const created = db.createProvider({ ...parsed.input, ...(teamId ? { teamId } : {}) })
    reply.code(201)
    return { provider: await publicProviderView(created) }
  })

  app.patch('/api/owner/providers/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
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
    const patch: ProviderPatch = { ...parsed.patch }
    if (body.teamId !== undefined) {
      if (body.teamId === null) {
        patch.teamId = null
      } else if (typeof body.teamId === 'string' && body.teamId) {
        if (!db.getTeam(body.teamId)) {
          reply.code(400)
          return { error: 'Unknown teamId' }
        }
        patch.teamId = body.teamId
      } else {
        reply.code(400)
        return { error: 'teamId must be a string or null' }
      }
    }
    const updated = db.updateProvider(id, patch)
    if (!updated) {
      reply.code(404)
      return { error: 'Provider not found' }
    }
    return { provider: await publicProviderView(updated) }
  })

  app.delete('/api/owner/providers/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { id } = request.params as { id: string }
    const deleted = db.deleteProvider(id)
    if (!deleted) {
      reply.code(404)
      return { error: 'Provider not found' }
    }
    return { ok: true }
  })

  // --- subscriptions (server-host login probe, for the "订阅" tab) -----------
  // Wraps detect.ts's detectAllRuntimes — a READ-ONLY probe of what's
  // actually logged in on this machine, not a query over provider rows (a
  // subscription runtime may be available with zero provider rows pointing
  // at it yet — that's exactly the "authorize this login for a team" gap
  // this tab exists to show). Synthesizes Provider-shaped entries so the
  // console can render them with the same component as a real provider row.
  app.get('/api/owner/subscriptions', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const availability = await detectAllRuntimes()
    const runtimes: Provider[] = (Object.keys(availability) as SubscriptionRuntime[]).map((runtime) => {
      const avail = availability[runtime]
      const entry: Provider = {
        id: `runtime:${runtime}`,
        name: runtime === 'codex' ? 'Codex (ChatGPT subscription)' : 'Claude Code (Claude subscription)',
        kind: 'subscription',
        enabled: true,
        models: [],
        createdAt: 0,
        runtime,
        available: avail.available,
      }
      if (!avail.available && avail.reason) entry.unavailableReason = avail.reason
      return entry
    })
    return { runtimes }
  })

  // ===========================================================================
  // Capability library (官方包分发 + 全站登记簿, 2026-08-16)
  // ===========================================================================
  // Wraps the exact same skills/store.ts CapabilityStore and skills/upload.ts
  // helpers routes/skills.ts's team-scoped endpoints use — the only
  // difference at this door is `origin: 'official'` (and no `uploadedBy`: the
  // owner console is a machine credential, not a user — see OWNER_ACTOR_ID
  // above; official packs simply carry no uploader name).
  const capabilities: CapabilityStore = createCapabilityStore(db.sqlite)

  app.get('/api/owner/library', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return {
      skills: capabilities.listSkills().map(toPublicSkill),
      mcpServers: capabilities.listMcpServers().map(toPublicMcpServer),
    }
  })

  app.post('/api/owner/library/skills', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const data = await request.file()
    if (!data) {
      reply.code(400)
      return { error: 'file is required (multipart field "file")' }
    }
    const buf = await data.toBuffer()
    try {
      const skill = await uploadSkillZip({ store: capabilities, workspacesDir, buf, origin: 'official' })
      reply.code(201)
      return { skill: toPublicSkill(skill) }
    } catch (err) {
      if (err instanceof SkillZipError || err instanceof CapabilityInputError) {
        reply.code(400)
        return { error: err.message }
      }
      throw err
    }
  })

  app.post('/api/owner/library/mcp', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const body = (request.body ?? {}) as { manifest?: unknown }
    try {
      const input = buildMcpImportInput(body.manifest, 'official')
      const server = capabilities.createMcpServer(input)
      reply.code(201)
      return { server: toPublicMcpServer(server) }
    } catch (err) {
      if (err instanceof CapabilityInputError) {
        reply.code(400)
        return { error: err.message }
      }
      throw err
    }
  })

  // Owner may delete ANY registered pack regardless of origin — including a
  // builtin one, which is a deliberate difference from `DELETE
  // /api/skills/:id` (member door, blocks isBuiltin with a 400). The owner
  // console is the one place with authority over the whole registry; a
  // deleted builtin's underlying installed directory is untouched, only its
  // registration row goes away (it will not reappear on restart: seeding only
  // runs while the table is empty — see skills/store.ts's
  // seedBuiltinSkillsIfEmpty).
  app.delete('/api/owner/library/:kind/:id', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const { kind, id } = request.params as { kind: string; id: string }
    if (kind === 'skills') {
      if (!capabilities.getSkill(id)) {
        reply.code(404)
        return { error: 'Skill not found' }
      }
      return { ok: capabilities.deleteSkill(id) }
    }
    if (kind === 'mcp') {
      if (!capabilities.getMcpServer(id)) {
        reply.code(404)
        return { error: 'MCP server not found' }
      }
      return { ok: capabilities.deleteMcpServer(id) }
    }
    reply.code(400)
    return { error: "kind must be 'skills' or 'mcp'" }
  })

  // ===========================================================================
  // Migration bundle (一键搬家, 2026-08-16)
  // ===========================================================================
  app.post('/api/owner/migration-bundle', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    try {
      // MUST be `return`ed, not merely awaited — see streamMigrationBundle's
      // doc comment: Fastify only waits for the streamed body to drain when
      // the FastifyReply return value propagates back to the route handler.
      return await streamMigrationBundle(reply, { db, dbPath, workspacesDir })
    } catch (err) {
      request.log.error({ err }, '[owner] migration bundle failed')
      if (!reply.sent) {
        reply.code(500)
        return { error: err instanceof Error ? err.message : '生成迁移包失败' }
      }
    }
  })
}
