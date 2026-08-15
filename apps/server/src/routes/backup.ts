// Backup & restore REST surface (developer console).
//
// SCOPE NOTE: unlike every other route module in this codebase, these
// endpoints are NOT room-scoped. A backup contains every room's data, the
// whole database, and the whole file-version history — so every endpoint
// here requires an administrator, not merely a logged-in user.

import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authUserFromAuthHeader } from '../auth'
import { createBackup } from '../backup/create'
import { dirSizeBytes } from '../backup/fsutil'
import { backupDir, resolveBackupPath } from '../backup/paths'
import { restoreBackup } from '../backup/restore'
import type { Db } from '../db'

export interface BackupRoutesDeps {
  db: Db
  /** Same as config.dbPath — passed in rather than imported so this module
   * doesn't couple to config.ts internals. */
  dbPath: string
  workspacesDir: string
}

interface BackupEntry {
  name: string
  path: string
  sizeBytes: number
  createdAt: number
}

function requireAuth(db: Db, request: FastifyRequest, reply: FastifyReply) {
  const user = authUserFromAuthHeader(db, request.headers.authorization)
  if (!user) {
    reply.code(401)
    reply.send({ error: 'Unauthorized' })
    return null
  }
  // A backup crosses every room boundary (whole DB, every workspace), so the
  // bar is administrator — not merely "logged in" like room-scoped routes.
  if (!user.isAdmin) {
    reply.code(403)
    reply.send({ error: '仅管理员可以操作备份' })
    return null
  }
  return user
}

function listBackupEntries(dir: string): BackupEntry[] {
  if (!fs.existsSync(dir)) return []
  const names = fs.readdirSync(dir)
  const out: BackupEntry[] = []
  for (const name of names) {
    // Reuses the exact same name-shape + containment check the :name routes
    // use, so "what shows up in the list" and "what a name route will
    // resolve" can never disagree.
    const resolved = resolveBackupPath(dir, name)
    if (!resolved) continue
    let stat: fs.Stats
    try {
      stat = fs.statSync(resolved)
    } catch {
      continue
    }
    const sizeBytes = stat.isDirectory() ? dirSizeBytes(resolved) : stat.size
    out.push({ name, path: resolved, sizeBytes, createdAt: stat.mtimeMs })
  }
  out.sort((a, b) => b.createdAt - a.createdAt)
  return out
}

function contentTypeFor(name: string): string {
  if (name.endsWith('.tar.gz')) return 'application/gzip'
  if (name.endsWith('.zip')) return 'application/zip'
  return 'application/octet-stream'
}

export function registerBackupRoutes(app: FastifyInstance, deps: BackupRoutesDeps): void {
  const { db, dbPath, workspacesDir } = deps

  app.get('/api/backups', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    return { backups: listBackupEntries(backupDir(workspacesDir)) }
  })

  app.post('/api/backups', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    try {
      const result = await createBackup({ db, dbPath, workspacesDir })
      const entry: BackupEntry = {
        name: result.name,
        path: result.path,
        sizeBytes: result.sizeBytes,
        createdAt: result.manifest.createdAt,
      }
      return { backup: entry, manifest: result.manifest }
    } catch (err) {
      request.log.error({ err }, '[backup] create failed')
      reply.code(500)
      return { error: err instanceof Error ? err.message : '备份失败' }
    }
  })

  app.get('/api/backups/:name/download', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { name } = request.params as { name: string }
    const resolved = resolveBackupPath(backupDir(workspacesDir), name)
    if (!resolved) {
      reply.code(404)
      return { error: 'Backup not found' }
    }
    const stat = fs.statSync(resolved)
    if (stat.isDirectory()) {
      // Fallback "dir" format only happens when the server has neither tar
      // nor zip on PATH — extremely unlikely on macOS/Linux. Framework-stage
      // choice: don't also implement on-the-fly zipping for that corner.
      reply.code(501)
      return {
        error: '该备份是目录格式（服务器缺少 tar/zip），暂不支持通过接口下载，请直接从服务器文件系统复制该目录',
      }
    }
    reply.header('Content-Type', contentTypeFor(resolved))
    reply.header('Content-Disposition', `attachment; filename="${path.basename(resolved)}"`)
    return reply.send(fs.createReadStream(resolved))
  })

  app.delete('/api/backups/:name', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { name } = request.params as { name: string }
    const resolved = resolveBackupPath(backupDir(workspacesDir), name)
    if (!resolved) {
      reply.code(404)
      return { error: 'Backup not found' }
    }
    fs.rmSync(resolved, { recursive: true, force: true })
    return { ok: true }
  })

  app.post('/api/backups/:name/restore', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    const { name } = request.params as { name: string }
    const resolved = resolveBackupPath(backupDir(workspacesDir), name)
    if (!resolved) {
      reply.code(404)
      return { error: 'Backup not found' }
    }
    try {
      return await restoreBackup(resolved, { db, dbPath, workspacesDir })
    } catch (err) {
      request.log.error({ err }, '[backup] restore failed')
      reply.code(500)
      return { error: err instanceof Error ? err.message : '恢复失败' }
    }
  })
}
