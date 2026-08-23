// REST client for the Crewmind protocol (see packages/shared/src/protocol.ts).
// All requests go through the Vite dev proxy at /api -> http://localhost:8787.

import type {
  AgentEvent,
  Announcement,
  Budget,
  ClientVersionPolicy,
  ChatMessage,
  FilePreview,
  FileVersion,
  ModelChoice,
  Provider,
  ProviderKind,
  Room,
  RoomFolder,
  RoomWithMeta,
  SubscriptionRuntime,
  TaskSummary,
  Team,
  UsageRecord,
  UsageSummary,
  User,
  WireProtocol,
  WorkspaceFile,
} from '@shared/protocol'

export class ApiError extends Error {
  status: number
  /**
   * False when the error body couldn't be parsed as JSON. Every response
   * Crewmind's own Fastify server produces — including its default
   * unhandled-exception handler — is JSON (see apps/server/src/index.ts;
   * no custom setErrorHandler, so Fastify's own `{statusCode,error,message}`
   * default applies). A non-JSON error body therefore means this response
   * never reached the app server at all: in this project's own deploy
   * topology the SPA and the API share an origin via a proxy in front of
   * the API (Vite's dev/preview proxy locally — see vite.config.ts — or an
   * equivalent reverse proxy in production), so "API process is down" shows
   * up as *that proxy's own* error page (plain text/HTML, not JSON), not as
   * a raw fetch rejection. See `isNetworkFailure`.
   */
  bodyWasJson: boolean
  /**
   * Machine-readable error tag, when the server's error body carried one
   * (e.g. `code: 'doc_service_down'` from the preview/editor endpoints — see
   * protocol.ts's file preview & editor session section). Undefined for the
   * many endpoints that only ever send a human `error` string; callers that
   * need to branch on failure kind check this instead of matching `message`
   * text, which is meant for display, not comparison.
   */
  code?: string
  constructor(status: number, message: string, bodyWasJson = true, code?: string) {
    super(message)
    this.status = status
    this.bodyWasJson = bodyWasJson
    this.code = code
  }
}

/**
 * True when a bootstrap-phase request effectively got no answer from the
 * Crewmind server itself — either `fetch` rejected outright (DNS/connection
 * refused), the `timeoutMs` below fired, or a same-origin proxy answered on
 * the app server's behalf with a non-JSON 5xx (see `ApiError.bodyWasJson`).
 * False for anything the app server actually produced, including 401/404/a
 * genuine application 500 — those are real rejections, not "server down".
 * Bootstrap-phase callers (AppContext's session restore, the unauthenticated
 * bootstrap-status probe) use this to tell "server is down" apart from
 * "session invalid" or "request rejected", which need very different
 * handling (see ServerDownScreen.tsx / AppContext.tsx).
 */
export function isNetworkFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true
  return !err.bodyWasJson && err.status >= 500
}

/**
 * `timeoutMs` is opt-in and only meant for the small set of bootstrap calls
 * (getMe / getBootstrapStatus) that need to notice a server that accepts the
 * TCP connection but never answers — everything else keeps its old
 * "wait forever, `reportError` handles a real rejection" behavior unchanged.
 */
async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
  timeoutMs?: number,
): Promise<T> {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let signal = options.signal
  if (timeoutMs !== undefined) {
    const controller = new AbortController()
    timer = setTimeout(() => controller.abort(), timeoutMs)
    signal = controller.signal
  }
  let res: Response
  try {
    res = await fetch(path, { ...options, headers, signal })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  if (!res.ok) {
    let message = res.statusText
    let bodyWasJson = true
    let code: string | undefined
    try {
      const data = (await res.json()) as { error?: string; code?: string }
      if (data?.error) message = data.error
      if (typeof data?.code === 'string') code = data.code
    } catch {
      // Not JSON — see ApiError.bodyWasJson: this is what a proxy's own
      // error page looks like when the app server behind it never answered.
      bodyWasJson = false
    }
    throw new ApiError(res.status, message, bodyWasJson, code)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

// --- Accounts & sessions ---
// The server's `User` payload on these endpoints carries `isAdmin` on top of
// the shared protocol's { id, name }. It is declared here rather than in the
// shared protocol so the chat surfaces keep rendering the minimal shape.

export interface AuthUser extends User {
  isAdmin: boolean
}

export interface AuthResult {
  token: string
  user: AuthUser
  /** True when registering claimed a pre-existing passwordless account. */
  claimed?: boolean
}

export interface BootstrapStatus {
  /** No account exists yet: registration skips the invite code and grants admin. */
  needsBootstrap: boolean
  /** Legacy passwordless users whose names can still be claimed. */
  claimableAccounts: number
}

/**
 * Unauthenticated — also the FIRST request a fresh (never-logged-in) client
 * makes, so AppContext uses it to detect "server unreachable" the same way
 * it uses `getMe` for a cached-token restore. `timeoutMs` bounds the wait
 * for a server that accepts the connection but never answers.
 */
export function getBootstrapStatus(timeoutMs?: number): Promise<BootstrapStatus> {
  return request('/api/auth/bootstrap-status', {}, undefined, timeoutMs)
}

export function register(name: string, password: string, inviteCode?: string): Promise<AuthResult> {
  return request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(inviteCode ? { name, password, inviteCode } : { name, password }),
  })
}

export function login(name: string, password: string): Promise<AuthResult> {
  return request('/api/auth/login', { method: 'POST', body: JSON.stringify({ name, password }) })
}

export function logout(token: string): Promise<{ ok: true }> {
  return request('/api/auth/logout', { method: 'POST' }, token)
}

/**
 * Validates a stored token on startup. Throws ApiError(401) when it is dead,
 * or a plain (non-ApiError) error — see `isNetworkFailure` — when the server
 * couldn't be reached at all within `timeoutMs`.
 */
export function getMe(token: string, timeoutMs?: number): Promise<{ user: AuthUser; activeSessions: number }> {
  return request('/api/auth/me', {}, token, timeoutMs)
}

/**
 * 'member' (default, unmarked) registers a regular teammate; 'admin' registers
 * a product-admin who also gets an auto-created team space — see protocol.ts's
 * "邀请码分型" (2026-08-23). A code with no role on record (issued before this
 * split existed) is interpreted as 'member'.
 */
export type InviteRole = 'member' | 'admin'

export interface Invite {
  code: string
  createdBy: string
  createdAt: number
  usedBy: string | null
  usedAt: number | null
  expiresAt: number | null
  role: InviteRole
}

/** Admin only. `role` defaults to 'member' when omitted. */
export function createInvite(
  token: string,
  role?: InviteRole,
): Promise<{ code: string; expiresAt: number | null; role: InviteRole }> {
  return request('/api/invites', { method: 'POST', body: JSON.stringify({ role }) }, token)
}

/** Admin only. */
export function listInvites(token: string): Promise<{ invites: Invite[] }> {
  return request('/api/invites', {}, token)
}

/**
 * Admin only. Deletes an UNUSED invite code — used codes are audit history and
 * the server answers 400 for them (protocol.ts "invites (admin)").
 */
export function deleteInvite(token: string, code: string): Promise<{ ok: true }> {
  return request(`/api/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }, token)
}

// --- Password change & recovery ---
// Self-hosted Crewmind has no outbound mail, so there is no "forgot password"
// email link: a signed-in user changes their own password here, and an admin
// resets a locked-out teammate's via the /api/admin/users endpoints below.

/** Self-service. Revokes every OTHER session for this account on success — the caller's own session stays valid. */
export function changePassword(token: string, currentPassword: string, newPassword: string): Promise<{ ok: true }> {
  return request('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }, token)
}

/**
 * Re-checks the caller's own password (see protocol.ts, "admin sudo gate").
 * Issues no new session and changes nothing server-side — it exists so the
 * client can gate switching into admin mode behind a fresh password prompt.
 * 401 on a wrong password, 429 (rate-limited) after repeated wrong guesses.
 */
export function verifyPassword(token: string, password: string): Promise<{ ok: true }> {
  return request('/api/auth/verify-password', { method: 'POST', body: JSON.stringify({ password }) }, token)
}

export interface AdminUser {
  id: string
  name: string
  isAdmin: boolean
  /** False for a legacy account that was never claimed with a password. */
  hasPassword: boolean
  lastSeenAt?: number
}

/** Admin only. */
export function adminListUsers(token: string): Promise<{ users: AdminUser[] }> {
  return request('/api/admin/users', {}, token)
}

/**
 * Admin only. Omit `newPassword` to have the server mint a temporary one
 * (returned as `temporaryPassword` for the admin to relay off-band). Revokes
 * every session the target user had; they must sign back in everywhere.
 */
export function adminResetPassword(
  token: string,
  userId: string,
  newPassword?: string,
): Promise<{ ok: true; temporaryPassword?: string }> {
  return request(
    `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
    { method: 'POST', body: JSON.stringify(newPassword ? { newPassword } : {}) },
    token,
  )
}

/**
 * Admin only, and cannot target yourself (the server rejects that with 400).
 * Deletes the account, its sessions and its room memberships, and frees the
 * name for re-registration. Messages, files and usage records are kept under
 * the snapshot name; the removed member's personal workspace is archived
 * (not deleted), and their online connections are closed.
 */
export function adminDeleteUser(token: string, userId: string): Promise<{ ok: true }> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' }, token)
}

// --- Own profile (name + avatar) ---
//
// Renaming keeps the account: the display name IS the login identity, but
// sessions key off user id, so every existing token stays valid through a
// rename. A name collision comes back as ApiError(409) with the server's own
// Chinese message — callers surface it verbatim rather than inventing one.

/** `avatar` accepts only `preset:<id>` here (or null to clear); uploads go through `uploadAvatar`. */
export function updateProfile(
  token: string,
  patch: { name?: string; avatar?: string | null },
): Promise<{ user: User }> {
  return request('/api/me', { method: 'PATCH', body: JSON.stringify(patch) }, token)
}

/** Image ≤2MB (png/jpeg/webp). The server sniffs magic bytes, not the filename. */
export function uploadAvatar(token: string, file: Blob, filename = 'avatar.png'): Promise<{ user: User }> {
  const form = new FormData()
  form.append('file', file, filename)
  return request('/api/me/avatar', { method: 'POST', body: form }, token)
}

// --- Forwarding chat records (微信式合并转发) ---

/**
 * Snapshots `messageIds` from the SOURCE room into one bundle message posted in
 * `targetRoomId` as the caller. Files carried by the selected messages are
 * copied into the target room's workspace server-side, so the created message's
 * `forward.records[].file.relPath` always points at the TARGET room.
 */
export function forwardMessages(
  token: string,
  sourceRoomId: string,
  targetRoomId: string,
  messageIds: string[],
): Promise<{ message: ChatMessage }> {
  return request(
    `/api/rooms/${encodeURIComponent(sourceRoomId)}/forward`,
    { method: 'POST', body: JSON.stringify({ targetRoomId, messageIds }) },
    token,
  )
}

/** Download URL for a file that lives in a room's workspace (bearer-authed like everything else). */
export function roomFileDownloadUrl(roomId: string, relPath: string): string {
  return `/api/rooms/${encodeURIComponent(roomId)}/files/download?path=${encodeURIComponent(relPath)}`
}

/**
 * 协议定稿后（2026-08）每个房间都带调用者自己的未读 / 预览 meta
 * （RoomWithMeta）。服务端旧版本还没实现 meta 时这些字段在运行时是
 * undefined —— 调用方要按"没有未读、没有摘要"兜底，不要假定值一定在。
 */
export function listRooms(token: string): Promise<{ rooms: RoomWithMeta[] }> {
  return request('/api/rooms', {}, token)
}

/**
 * `opts.kind: 'workbench'` creates a 路线 1 · 工作台会话 instead of a group
 * room (protocol.ts Room.kind) — the server auto-hires the bound colleague;
 * there is no "pick an existing colleague" path (an agent is scoped to the
 * room it was hired into, and this room doesn't exist yet when the request
 * is made), so no `agentMemberId` is ever sent from here.
 */
export function createRoom(token: string, name: string, opts?: { kind?: 'workbench' }): Promise<{ room: Room }> {
  return request(
    '/api/rooms',
    { method: 'POST', body: JSON.stringify({ name, ...(opts?.kind ? { kind: opts.kind } : {}) }) },
    token,
  )
}

/**
 * 房间重命名（protocol.ts PATCH /api/rooms/:id，体验补全 F1）。语义按
 * room.kind 在服务端分流——chat 全员可改+落一条 system 消息，workbench
 * 仅会话唯一成员可改，dm 一律 400——这层只是薄封装，判断留给服务端。
 */
export function renameRoom(token: string, roomId: string, name: string): Promise<{ room: Room }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}`, { method: 'PATCH', body: JSON.stringify({ name }) }, token)
}

/**
 * 成员私聊（protocol.ts Room.kind 'dm'，POST /api/dm 注释里的完整语义）。
 * 幂等：同一对成员重复调用返回既有 dm 房而不是新建一间——调用方不需要
 * 自己先查一遍"是不是已经聊过"，直接调就是"打开/创建这段私聊"这一个动作。
 */
export function createDm(token: string, userId: string): Promise<{ room: Room }> {
  return request('/api/dm', { method: 'POST', body: JSON.stringify({ userId }) }, token)
}

// --- Archived rooms ---
//
// "Deleting" a room only sets `archived_at` server-side: the workspace, the
// history and the file versions all survive (see routes.ts). Archiving is only
// a real alternative to deletion if it can be undone from the product, which
// is what these two endpoints are for.

/** An archived room carries the moment it was archived, which the plain Room shape has no field for. */
export interface ArchivedRoom extends Room {
  archivedAt: number
}

/** Rooms the caller is a member of that are currently archived, newest-archived first. */
export function listArchivedRooms(token: string): Promise<{ rooms: ArchivedRoom[] }> {
  return request('/api/rooms/archived', {}, token)
}

/** Un-archives a room. 400 when the room was not archived to begin with. */
export function restoreRoom(token: string, roomId: string): Promise<{ room: Room }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/restore`, { method: 'POST' }, token)
}

/**
 * Admin only, and irreversible. The room must already be ARCHIVED (400
 * otherwise) — archive first, purge second, so the destructive path always
 * has a deliberate two-step shape. Deletes messages, events, versions, the
 * workspace directory, memory, schedules, agent members, read state and
 * folder assignments. Usage records survive (billing history).
 */
export function purgeRoom(token: string, roomId: string): Promise<{ ok: true }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/purge`, { method: 'DELETE' }, token)
}

// --- Room folders (per-user sidebar organization, 决策 2026-08-16) ---
//
// Folders are personal: how one member groups the room list never affects
// anyone else. Pure presentation — membership, unread state and previews are
// untouched. REST only, no WS frames (see protocol.ts).

/** Rooms the caller has since left are pruned from `assignments` server-side. */
export function listFolders(token: string): Promise<{ folders: RoomFolder[]; assignments: Record<string, string> }> {
  return request('/api/me/folders', {}, token)
}

/** `name` must be 1–24 chars, unique per user — a collision comes back as ApiError(409). */
export function createFolder(token: string, name: string): Promise<{ folder: RoomFolder }> {
  return request('/api/me/folders', { method: 'POST', body: JSON.stringify({ name }) }, token)
}

export function renameFolder(token: string, id: string, name: string): Promise<{ folder: RoomFolder }> {
  return request(`/api/me/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) }, token)
}

/** The folder's rooms fall back to ungrouped — nothing about the rooms themselves changes. */
export function deleteFolder(token: string, id: string): Promise<{ ok: true }> {
  return request(`/api/me/folders/${encodeURIComponent(id)}`, { method: 'DELETE' }, token)
}

/** `folderId: null` moves the room back to ungrouped. */
export function assignRoomFolder(token: string, roomId: string, folderId: string | null): Promise<{ ok: true }> {
  return request(
    '/api/me/folders/assign',
    { method: 'PUT', body: JSON.stringify({ roomId, folderId }) },
    token,
  )
}

// --- Room prefs: pinned / muted (Wave A3/A4, 2026-08-21) ---
//
// Same personal-presentation shape as folders above: `pinned` drives the
// sidebar's pinned-group sort order, `muted` silences the @ mention chime,
// the popup notification and this room's contribution to the tab badge —
// see protocol.ts's GET/PUT /api/me/room-prefs comment for the full
// contract. REST only, no WS frames; a room with no row is unpinned/unmuted.

/** Mirrors db.ts's `RoomPref` on the server — kept local since protocol.ts documents this endpoint by comment only. */
export interface RoomPref {
  roomId: string
  pinned: boolean
  muted: boolean
}

export function listRoomPrefs(token: string): Promise<{ prefs: RoomPref[] }> {
  return request('/api/me/room-prefs', {}, token)
}

/** Partial patch — omitted fields are left unchanged server-side. */
export function putRoomPref(
  token: string,
  roomId: string,
  patch: { pinned?: boolean; muted?: boolean },
): Promise<{ pref: RoomPref }> {
  return request(
    `/api/me/room-prefs/${encodeURIComponent(roomId)}`,
    { method: 'PUT', body: JSON.stringify(patch) },
    token,
  )
}

/**
 * Full task list for a room. The live `room_tasks` WS frame is the primary
 * source; this is the fallback for surfaces that open before (or without) a
 * socket join — and the only way to read tasks for a room that is not the
 * currently-joined one.
 */
export function listRoomTasks(token: string, roomId: string): Promise<{ tasks: TaskSummary[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/tasks`, {}, token)
}

// --- Users & room membership ---

export function listUsers(token: string): Promise<{ users: User[] }> {
  return request('/api/users', {}, token)
}

export function addRoomMember(token: string, roomId: string, userId: string): Promise<{ room: Room }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/members`,
    { method: 'POST', body: JSON.stringify({ userId }) },
    token,
  )
}

export function removeRoomMember(token: string, roomId: string, userId: string): Promise<{ room: Room }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
    token,
  )
}

/**
 * Wave B1 历史分页（protocol.ts GET /api/rooms/:id/messages 注释，服务端
 * commit 77c6e5c）。不传 `before` = 最新一页（旧行为不变，只是多了
 * `hasMore`）；传 `before`=某条消息 id，取严格更早的一页（不含该条本身），
 * 服务端按 createdAt/rowid 倒序取够数量后正序（旧→新）返回，`events` 同页
 * 带一个时间窗（本页最老到最新消息之间），调用方与既有事件按唯一序去重。
 */
export function listMessages(
  token: string,
  roomId: string,
  opts?: { limit?: number; before?: string },
): Promise<{ messages: ChatMessage[]; events: AgentEvent[]; hasMore: boolean }> {
  const params = new URLSearchParams()
  params.set('limit', String(opts?.limit ?? 200))
  if (opts?.before) params.set('before', opts.before)
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages?${params.toString()}`, {}, token)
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

// （旧的 /api/unread 与 POST /api/rooms/:id/read 已下线：未读一律来自
//  GET /api/rooms 的 RoomListMeta 与 room_preview 帧，已读上报走 mark_read 帧。）

// --- Preview & version history ---

export function getFilePreview(token: string, roomId: string, relPath: string): Promise<{ preview: FilePreview }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/files/preview?path=${encodeURIComponent(relPath)}`,
    {},
    token,
  )
}

export function listFileVersions(
  token: string,
  roomId: string,
  relPath: string,
): Promise<{ versions: FileVersion[] }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/files/versions?path=${encodeURIComponent(relPath)}`,
    {},
    token,
  )
}

export function previewAssetUrl(roomId: string, relPath: string): string {
  return `/api/rooms/${encodeURIComponent(roomId)}/files/preview/asset?path=${encodeURIComponent(relPath)}`
}

// Rendered preview assets (pdf/image) are also bearer-authed, so — same as
// downloadFile — fetch the bytes and hand the caller an object URL. Caller
// owns the URL and must revoke it when it's no longer displayed.
export async function fetchPreviewAssetUrl(token: string, roomId: string, relPath: string): Promise<string> {
  const res = await fetch(previewAssetUrl(roomId, relPath), { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) {
    // Parse the JSON error body (same shape `request()` handles) rather than
    // just the bare status text, so a `doc_service_down` 503 here (e.g. the
    // document service goes away between the metadata call and this byte
    // fetch) still carries its `code` for FilePreviewPane to recognize.
    let message = res.statusText
    let code: string | undefined
    try {
      const data = (await res.json()) as { error?: string; code?: string }
      if (data?.error) message = data.error
      if (typeof data?.code === 'string') code = data.code
    } catch {
      // not JSON — fall back to statusText
    }
    throw new ApiError(res.status, message, true, code)
  }
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

// --- Providers & models ---
// Mirrors apps/server/src/providers/presets.ts — this shape isn't part of the
// shared protocol package, so it's declared here for the web client only.

export interface ProviderPreset {
  /** Stable preset key (not a provider id — creating from a preset mints a fresh id). */
  key: string
  name: string
  kind: ProviderKind
  /** kind 'api' */
  wire?: WireProtocol
  /** kind 'api'. Empty string = the vendor's official default endpoint. */
  baseUrl?: string
  /** kind 'subscription' */
  runtime?: SubscriptionRuntime
  /** Default model list; the user can replace it wholesale. */
  models: string[]
  /** Shown as a hint in the provider editor. */
  note?: string
}

export interface NewProviderInput {
  name: string
  kind: ProviderKind
  wire?: WireProtocol
  baseUrl?: string
  apiKey?: string
  runtime?: SubscriptionRuntime
  models?: string[]
}

/** Fields accepted on PATCH. Omitting a field leaves it unchanged server-side. */
export interface ProviderPatchInput {
  name?: string
  baseUrl?: string
  wire?: WireProtocol
  apiKey?: string
  models?: string[]
  enabled?: boolean
}

export interface ProviderTestResult {
  ok: boolean
  error?: string
  models?: string[]
}

export function listProviders(token: string): Promise<{ providers: Provider[]; presets: ProviderPreset[] }> {
  return request('/api/providers', {}, token)
}

export function createProvider(token: string, input: NewProviderInput): Promise<{ provider: Provider }> {
  return request('/api/providers', { method: 'POST', body: JSON.stringify(input) }, token)
}

export function updateProvider(
  token: string,
  id: string,
  patch: ProviderPatchInput,
): Promise<{ provider: Provider }> {
  return request(`/api/providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }, token)
}

export function deleteProvider(token: string, id: string): Promise<{ ok: true }> {
  return request(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }, token)
}

export function testProviderConnection(token: string, id: string): Promise<ProviderTestResult> {
  return request(`/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST' }, token)
}

/**
 * `roomId` scopes the list to what that room may actually select (its own
 * team's providers + every global one) — caller must be a member of that
 * room. Omitting it is the management-console view (full, unscoped list),
 * which the server only serves to isAdmin (see protocol.ts's Teams section
 * "作用域解析规则" — a plain member gets 403 without a roomId).
 */
export function listModels(token: string, roomId?: string): Promise<{ models: ModelChoice[] }> {
  return request(roomId ? `/api/models?roomId=${encodeURIComponent(roomId)}` : '/api/models', {}, token)
}

// `providerId: null` clears the room's choice back to the server default.
export function updateRoomModel(
  token: string,
  roomId: string,
  providerId: string | null,
  model: string | null,
): Promise<{ room: Room }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/model`,
    { method: 'PATCH', body: JSON.stringify({ providerId, model }) },
    token,
  )
}

// --- Teams — 团队空间 (2026-08-22, see protocol.ts's "Teams — 团队空间" section) ---
//
// A team scopes which model sources a room may use (Provider.teamId /
// Room.teamId) — it changes nothing about who can see a room. Every mutating
// endpoint here is isAdmin-only; GET is open to any signed-in member but
// returns only the teams they belong to unless they are an admin.

/** isAdmin: every team on the server. Otherwise: only the caller's own teams (read-only). */
export function listTeams(token: string): Promise<{ teams: Team[] }> {
  return request('/api/teams', {}, token)
}

/** Admin only. `adminUserId` is filled in server-side as the caller. */
export function createTeam(token: string, name: string): Promise<{ team: Team }> {
  return request('/api/teams', { method: 'POST', body: JSON.stringify({ name }) }, token)
}

export function renameTeam(token: string, id: string, name: string): Promise<{ team: Team }> {
  return request(`/api/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) }, token)
}

/**
 * Admin only. Cascades server-side: the team's own scoped providers are
 * deleted outright (never promoted to global — that would leak a team's
 * private key to the whole server), and every room that belonged to it has
 * its `teamId` cleared back to unassigned.
 */
export function deleteTeam(token: string, id: string): Promise<{ ok: true }> {
  return request(`/api/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }, token)
}

export function addTeamMember(token: string, teamId: string, userId: string): Promise<{ team: Team }> {
  return request(
    `/api/teams/${encodeURIComponent(teamId)}/members`,
    { method: 'POST', body: JSON.stringify({ userId }) },
    token,
  )
}

export function removeTeamMember(token: string, teamId: string, userId: string): Promise<{ team: Team }> {
  return request(
    `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
    token,
  )
}

/**
 * Admin only. `teamId: null` clears the room back to unassigned. If the
 * room (or one of its agents) was pinned to a provider outside the new
 * scope, the server falls that pin back to "unspecified" as part of the
 * same request — see protocol.ts's PATCH /api/rooms/:id/team.
 */
export function updateRoomTeam(token: string, roomId: string, teamId: string | null): Promise<{ room: Room }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/team`,
    { method: 'PATCH', body: JSON.stringify({ teamId }) },
    token,
  )
}

// --- Usage accounting & budgets ---

export function getUsageSummary(token: string, since: number, until: number): Promise<{ summary: UsageSummary }> {
  return request(`/api/usage?since=${since}&until=${until}`, {}, token)
}

export function listUsageRecords(token: string, limit = 100): Promise<{ records: UsageRecord[] }> {
  return request(`/api/usage/records?limit=${limit}`, {}, token)
}

export function listBudgets(token: string): Promise<{ budgets: Budget[] }> {
  return request('/api/budgets', {}, token)
}

export interface PutBudgetInput {
  scope: Budget['scope']
  scopeId: string | null
  label?: string
  limitUsd: number | null
  periodDays: number
}

export function putBudget(token: string, input: PutBudgetInput): Promise<{ budget: Budget }> {
  return request('/api/budgets', { method: 'PUT', body: JSON.stringify(input) }, token)
}

// --- Announcements & client version policy (总控面板 → 用户端) ---
// 服务端并行施工中：这两个端点没上线时返回 404，调用方（AnnouncementBanner /
// UpdatePrompt）按「没有公告 / 没有门禁」静默降级，绝不弹错误横幅。

/** Active announcements only (any authed user). Newest is what the banner shows. */
export function listAnnouncements(token: string): Promise<{ announcements: Announcement[] }> {
  return request('/api/announcements', {}, token)
}

/** Per-platform version gates; the web client self-compares against `minVersions.web` / `latestVersions.web`. */
export function getVersionPolicy(token: string): Promise<{ policy: ClientVersionPolicy }> {
  return request('/api/version-policy', {}, token)
}

// --- Developer console: server-side runtime config ---
// NOTE: `GET /api/config` is not implemented server-side yet (as of this
// writing). The shape below is a proposed contract for the developer console
// to render; callers should treat a 404 (ApiError with status 404) as "not
// available yet" and degrade gracefully rather than erroring out.

export interface ServerConfig {
  /** Max number of tasks a room may run in parallel. */
  maxParallelTasks: number
  /** How many recent chat messages are fed into a task's group context. */
  groupContextMessages: number
  /** Default subscription runtime used when a room has no provider override. */
  defaultRuntime: string
  /** Path to the Codex CLI binary detected on the server, if any. */
  codexBinaryPath: string | null
  /** Root directory under which room workspaces are stored. */
  workspaceDir: string
}

export function getServerConfig(token: string): Promise<{ config: ServerConfig }> {
  return request('/api/config', {}, token)
}
