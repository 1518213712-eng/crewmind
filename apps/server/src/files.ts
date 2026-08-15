import fs from 'node:fs'
import path from 'node:path'
import type { WorkspaceFile } from '../../../packages/shared/src/protocol'

const EXCLUDED_DIR_NAMES = new Set(['node_modules', '.claude'])

export function roomWorkspaceDir(workspacesDir: string, roomId: string): string {
  return path.join(workspacesDir, roomId)
}

export function roomUploadsDir(workspacesDir: string, roomId: string): string {
  return path.join(roomWorkspaceDir(workspacesDir, roomId), 'uploads')
}

export function ensureRoomWorkspace(workspacesDir: string, roomId: string) {
  fs.mkdirSync(roomUploadsDir(workspacesDir, roomId), { recursive: true })
}

/**
 * Resolves a client-supplied relative path against the room workspace root,
 * rejecting any path that would escape the workspace (path traversal guard).
 * Returns the absolute path, or null if the path is unsafe or doesn't exist.
 */
export function resolveSafeWorkspacePath(workspaceDir: string, relPath: string): string | null {
  const root = path.resolve(workspaceDir)
  const target = path.resolve(root, relPath)
  if (target !== root && !target.startsWith(root + path.sep)) {
    return null
  }
  return target
}

function walk(root: string, dir: string, opts: { excludeUploads: boolean }, out: WorkspaceFile[], roomId: string) {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (EXCLUDED_DIR_NAMES.has(entry.name)) continue
    const abs = path.join(dir, entry.name)
    const relPath = path.relative(root, abs)
    if (opts.excludeUploads && relPath.split(path.sep)[0] === 'uploads') continue

    if (entry.isDirectory()) {
      walk(root, abs, opts, out, roomId)
    } else if (entry.isFile()) {
      const stat = fs.statSync(abs)
      out.push({
        name: entry.name,
        relPath: relPath.split(path.sep).join('/'),
        size: stat.size,
        mtime: stat.mtimeMs,
        downloadUrl: `/api/rooms/${roomId}/files/download?path=${encodeURIComponent(relPath.split(path.sep).join('/'))}`,
      })
    }
  }
}

export function listWorkspaceFiles(
  workspaceDir: string,
  roomId: string,
  opts: { excludeUploads: boolean } = { excludeUploads: false }
): WorkspaceFile[] {
  const root = path.resolve(workspaceDir)
  const out: WorkspaceFile[] = []
  walk(root, root, opts, out, roomId)
  return out
}
