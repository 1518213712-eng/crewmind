// REST client for the Crewmind protocol (see packages/shared/src/protocol.ts).
// All requests go through the Vite dev proxy at /api -> http://localhost:8787.

import type { AgentEvent, ChatMessage, Room, User, WorkspaceFile } from '@shared/protocol'

export class ApiError extends Error {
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
    throw new ApiError(res.status, message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export function join(name: string): Promise<{ token: string; user: User }> {
  return request('/api/join', { method: 'POST', body: JSON.stringify({ name }) })
}

export function listRooms(token: string): Promise<{ rooms: Room[] }> {
  return request('/api/rooms', {}, token)
}

export function createRoom(token: string, name: string): Promise<{ room: Room }> {
  return request('/api/rooms', { method: 'POST', body: JSON.stringify({ name }) }, token)
}

export function listMessages(
  token: string,
  roomId: string,
  limit = 200,
): Promise<{ messages: ChatMessage[]; events: AgentEvent[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages?limit=${limit}`, {}, token)
}

export function listFiles(token: string, roomId: string): Promise<{ files: WorkspaceFile[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/files`, {}, token)
}

export function uploadFile(token: string, roomId: string, file: File): Promise<{ file: WorkspaceFile }> {
  const form = new FormData()
  form.append('file', file)
  return request(`/api/rooms/${encodeURIComponent(roomId)}/files`, { method: 'POST', body: form }, token)
}

// Downloads honor the same Bearer auth as every other endpoint, so a plain
// <a href> won't carry credentials. Fetch the bytes ourselves and hand the
// browser a blob to save instead.
export async function downloadFile(token: string, downloadUrl: string, suggestedName: string): Promise<void> {
  const res = await fetch(downloadUrl, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
