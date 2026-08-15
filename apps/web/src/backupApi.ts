// REST client for the "backup & restore" slice of the Crewmind server
// (apps/server/src/routes/backup.ts). Kept separate from ../api.ts (owned by
// another workstream) but mirrors its request/error style so the two modules
// feel like one API surface. Types here are declared locally rather than
// imported from @shared/protocol because backup/restore isn't part of the
// cross-cutting wire protocol — it's a developer-console-only feature.

export class BackupApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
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
    try {
      const data = (await res.json()) as { error?: string }
      if (data?.error) message = data.error
    } catch {
      // ignore body parse errors, fall back to statusText
    }
    throw new BackupApiError(res.status, message)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export interface BackupEntry {
  name: string
  path: string
  sizeBytes: number
  createdAt: number
}

export interface BackupManifest {
  manifestVersion: number
  crewmindVersion: string
  createdAt: number
  format: 'tar.gz' | 'zip' | 'dir'
  parts: {
    db: { included: boolean; tables: Record<string, number> }
    workspaces: { included: boolean }
    fileVersions: { included: boolean }
  }
}

export interface RestoreResult {
  ok: true
  restoredFrom: string
  manifest: BackupManifest
  preRestoreBackupPath: string
  requiresRestart: true
  message: string
}

export function listBackups(token: string): Promise<{ backups: BackupEntry[] }> {
  return request('/api/backups', {}, token)
}

export function createBackupNow(token: string): Promise<{ backup: BackupEntry; manifest: BackupManifest }> {
  return request('/api/backups', { method: 'POST' }, token)
}

export function deleteBackup(token: string, name: string): Promise<{ ok: true }> {
  return request(`/api/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }, token)
}

export function restoreBackupNow(token: string, name: string): Promise<RestoreResult> {
  return request(`/api/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' }, token)
}

function downloadUrl(name: string): string {
  return `/api/backups/${encodeURIComponent(name)}/download`
}

// Downloads are bearer-authed like every other endpoint, so a plain <a href>
// won't carry credentials — fetch the bytes ourselves and hand the browser a
// blob to save instead (same pattern as api.ts's downloadFile).
export async function downloadBackup(token: string, name: string): Promise<void> {
  const res = await fetch(downloadUrl(name), { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new BackupApiError(res.status, res.statusText)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
