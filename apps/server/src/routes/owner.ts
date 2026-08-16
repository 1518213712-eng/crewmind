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
import type { Announcement } from '../../../../packages/shared/src/protocol'
import { listAccountsForAdmin } from '../accounts/adminQueries'
import { deleteAccount, issueInvite, resetPassword } from '../accounts/service'
import { createBackup } from '../backup/create'
import { dirSizeBytes } from '../backup/fsutil'
import { backupDir, crewmindVersion, resolveBackupPath } from '../backup/paths'
import { restoreBackup } from '../backup/restore'
import type { Db } from '../db'
import { getServerHealth } from '../owner/health'
import { requireOwner } from '../owner/auth'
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
import { summarize } from '../usage/store'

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

  // --- invites --------------------------------------------------------------
  // Wraps accounts/service.ts's issueInvite and db.listUnusedInviteCodes —
  // the exact functions POST/GET /api/invites call.
  app.get('/api/owner/invites', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    return { invites: db.listUnusedInviteCodes() }
  })

  app.post('/api/owner/invites', async (request, reply) => {
    if (!requireOwner(request, reply)) return
    const invite = issueInvite(db, OWNER_ACTOR_ID)
    return { code: invite.code, expiresAt: invite.expiresAt }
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
}
