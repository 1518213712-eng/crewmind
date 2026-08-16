// Server vitals for the owner console's health panel. Nothing here is
// product data — it is process/disk/container plumbing, so it lives beside
// the rest of the owner API rather than in db.ts.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { dirSizeBytes } from '../backup/fsutil'

const execFileAsync = promisify(execFile)

/** How long a workspaces-directory size scan is reused before recomputing. Recursive `du`-style walks are the one part of this endpoint that isn't O(1), so a 60s cache keeps repeated console polling cheap. */
const WORKSPACES_SIZE_CACHE_MS = 60_000

let workspacesSizeCache: { dir: string; bytes: number; computedAt: number } | null = null

function cachedWorkspacesSizeBytes(workspacesDir: string): number {
  const now = Date.now()
  if (
    workspacesSizeCache &&
    workspacesSizeCache.dir === workspacesDir &&
    now - workspacesSizeCache.computedAt < WORKSPACES_SIZE_CACHE_MS
  ) {
    return workspacesSizeCache.bytes
  }
  const bytes = dirSizeBytes(workspacesDir)
  workspacesSizeCache = { dir: workspacesDir, bytes, computedAt: now }
  return bytes
}

function dbSizeBytes(dbPath: string): number {
  try {
    return fs.statSync(dbPath).size
  } catch {
    return 0
  }
}

/** Bytes free on the filesystem holding `dir`, or null if the platform doesn't support statfs. */
function diskFreeBytes(dir: string): number | null {
  try {
    // Node's statfsSync exists on Linux/macOS; not guaranteed on every
    // platform, hence the try/catch rather than a feature check.
    const stat = fs.statfsSync(dir)
    return stat.bavail * stat.bsize
  } catch {
    return null
  }
}

export interface ContainerStatus {
  name: string
  running: boolean
}

/**
 * Best-effort `docker ps` probe. Returns undefined (field omitted entirely,
 * per protocol's `containers?`) when docker isn't installed, isn't running,
 * or the caller lacks permission — a self-hosted deployment without Docker
 * at all is a completely normal setup, not an error.
 */
async function probeDockerContainers(): Promise<ContainerStatus[] | undefined> {
  try {
    const { stdout } = await execFileAsync('docker', ['ps', '-a', '--format', '{{.Names}}\t{{.State}}'], {
      timeout: 3_000,
    })
    const containers: ContainerStatus[] = []
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const [name, state] = trimmed.split('\t')
      if (!name) continue
      containers.push({ name, running: state === 'running' })
    }
    return containers
  } catch {
    return undefined
  }
}

export interface ServerHealth {
  server: {
    uptimeSec: number
    pid: number
    nodeVersion: string
  }
  dbSizeBytes: number
  workspacesSizeBytes: number
  diskFreeBytes: number | null
  containers?: ContainerStatus[]
}

export async function getServerHealth(opts: { dbPath: string; workspacesDir: string }): Promise<ServerHealth> {
  const { dbPath, workspacesDir } = opts
  const diskDir = fs.existsSync(workspacesDir) ? workspacesDir : path.dirname(dbPath)
  const containers = await probeDockerContainers()
  return {
    server: {
      uptimeSec: Math.floor(process.uptime()),
      pid: process.pid,
      nodeVersion: process.version,
    },
    dbSizeBytes: dbSizeBytes(dbPath),
    workspacesSizeBytes: cachedWorkspacesSizeBytes(workspacesDir),
    diskFreeBytes: diskFreeBytes(diskDir),
    ...(containers ? { containers } : {}),
  }
}
