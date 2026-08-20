// REST client for the "shared folder" slice of the Crewmind protocol:
// partitions, move/delete, the embedded editor session, and edit locks.
// Kept separate from ../api.ts (owned by another workstream) but mirrors its
// request/error style so the two modules feel like one API surface.
//
// See packages/shared/src/protocol.ts, section "shared folder: partitions,
// editing, locks" for the endpoint contracts this module implements.

import type { EditorSession, FileLock, FilePartition, WorkspaceFile } from '@shared/protocol'
import type { ResolvedTheme } from './theme'

export class SharedFolderApiError extends Error {
  status: number
  /**
   * Machine-readable error tag, when the server sent one (e.g.
   * `doc_service_not_configured` / `doc_service_down` from
   * `POST /files/editor` — see protocol.ts and sharedfolder/onlyoffice.ts).
   * Undefined for endpoints that only ever send a human `error` string.
   */
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(path, { ...options, headers })
  if (!res.ok) {
    let message = res.statusText
    let code: string | undefined
    try {
      const data = (await res.json()) as { error?: string; code?: string }
      if (data?.error) message = data.error
      if (typeof data?.code === 'string') code = data.code
    } catch {
      // ignore body parse errors, fall back to statusText
    }
    throw new SharedFolderApiError(res.status, message, code)
  }
  if (res.status === 204) return undefined as T
  // DELETE endpoints here return `{ ok: true }`; some callers don't care about
  // the body, but parsing is cheap and keeps the return type honest.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

function roomFilesUrl(roomId: string): string {
  return `/api/rooms/${encodeURIComponent(roomId)}/files`
}

/** Omit `partition` to fetch every file across all three partitions. */
export function listFiles(
  token: string,
  roomId: string,
  partition?: FilePartition,
): Promise<{ files: WorkspaceFile[] }> {
  const qs = partition ? `?partition=${encodeURIComponent(partition)}` : ''
  return request(`${roomFilesUrl(roomId)}${qs}`, {}, token)
}

export function moveFile(
  token: string,
  roomId: string,
  path: string,
  partition: FilePartition,
): Promise<{ file: WorkspaceFile }> {
  return request(
    `${roomFilesUrl(roomId)}/move`,
    { method: 'POST', body: JSON.stringify({ path, partition }) },
    token,
  )
}

/** Server keeps a version snapshot before removing, so this is recoverable via version history. */
export function deleteFile(token: string, roomId: string, path: string): Promise<{ ok: true }> {
  return request(`${roomFilesUrl(roomId)}?path=${encodeURIComponent(path)}`, { method: 'DELETE' }, token)
}

/**
 * 503 means the room has no document server configured — caller should degrade, not throw up an error screen.
 *
 * `theme` is the client's *resolved* theme ('light' | 'dark') at the moment the
 * editor opens; the server maps it onto OnlyOffice's `uiTheme` so the embedded
 * editor chrome matches the app instead of flashing white on dark. Captured
 * once per session on purpose — switching the app theme mid-edit must not tear
 * the editor session down.
 */
export function getEditorSession(
  token: string,
  roomId: string,
  path: string,
  theme?: ResolvedTheme,
): Promise<{ session: EditorSession }> {
  return request(`${roomFilesUrl(roomId)}/editor`, { method: 'POST', body: JSON.stringify({ path, theme }) }, token)
}

/** Also serves as the heartbeat — call again periodically (every ~30s) while the editor stays open. */
export function acquireLock(token: string, roomId: string, path: string): Promise<{ lock: FileLock }> {
  return request(`${roomFilesUrl(roomId)}/lock`, { method: 'POST', body: JSON.stringify({ path }) }, token)
}

/**
 * Releases the edit lock. Pass `keepalive: true` when calling from a
 * `beforeunload` handler so the request has a chance to land after the page
 * starts tearing down; the promise is not meant to be awaited there (unload
 * handlers can't wait on it), so treat this as best-effort. Locks also expire
 * server-side on their own if the heartbeat stops, so a failed release here
 * never leaves the file stuck forever.
 */
export function releaseLock(
  token: string,
  roomId: string,
  path: string,
  opts?: { keepalive?: boolean },
): Promise<{ ok: true }> {
  return request(
    `${roomFilesUrl(roomId)}/lock?path=${encodeURIComponent(path)}`,
    { method: 'DELETE', keepalive: opts?.keepalive },
    token,
  )
}
