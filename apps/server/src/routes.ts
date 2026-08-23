import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { nanoid } from 'nanoid'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME } from '../../../packages/shared/src/protocol'
import type {
  AgentEvent,
  ChatMessage,
  ForwardBundle,
  ForwardedRecordItem,
  MessageFile,
  Room,
  TaskSummary,
  User,
  WorkspaceFile,
} from '../../../packages/shared/src/protocol'
import { createRateLimiter } from './accounts/rateLimit'
import {
  deleteInvite,
  getBootstrapStatus,
  issueInvite,
  loginAccount,
  registerAccount,
  type ServiceResult,
} from './accounts/service'
import { normalizeInviteRole, validateName } from './accounts/types'
import { authUserFromAuthHeader, tokenFromAuthHeader, userFromAuthHeader } from './auth'
import { config } from './config'
import type { Db } from './db'
import {
  contentDispositionHeader,
  copyIntoUploads,
  describeWorkspaceFile,
  detectAvatarFormat,
  ensureRoomWorkspace,
  findAvatarFile,
  listWorkspaceFiles,
  resolveSafeWorkspacePath,
  roomUploadsDir,
  roomWorkspaceDir,
  sanitizeUploadFilename,
  uniqueNameIn,
  writeAvatarFile,
} from './files'
import { listRoomLocks } from './sharedfolder/locks'
import { isPartition } from './sharedfolder/partitions'

/** `avatar` on PATCH /api/me: `preset:` + lowercase letters/digits/hyphens only. */
const PRESET_AVATAR_RE = /^preset:[a-z0-9-]+$/
/** Uploaded avatar hard cap — small on purpose, this is a tiny profile thumbnail. */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024

export interface RouteDeps {
  db: Db
  workspacesDir: string
  /** Live task state, owned by the agent manager. */
  listRoomTasks: (roomId: string) => TaskSummary[]
  /**
   * Stops every live task in a room. Wired to `AgentManager.cancelRoomTasks` in
   * index.ts; optional so index.ts (another workstream) keeps compiling before
   * it is. Without it, archiving a room leaves its in-flight tasks running to
   * completion — they still finish safely, they just spend money on output
   * nobody will read.
   */
  cancelRoomTasks?: (roomId: string, by: User) => number
  /**
   * Switches off a room's standing instructions. Wired to
   * `ScheduleRunner.stopRoom` in index.ts. Optional for the same reason; the
   * schedule runner also refuses to fire into an archived room on its own, so
   * this is belt-and-braces rather than the only guard.
   */
  stopRoomSchedules?: (roomId: string) => number
  /**
   * Broadcasts a room-level AgentEvent over the websocket, after it has been
   * persisted. Wired to `WsHub.broadcastEvent` in index.ts via the same
   * late-bound closure trick the agent-member service uses (`hub` doesn't
   * exist yet at the point `registerRoutes` runs — see index.ts). Optional so
   * this module still compiles, and so a persisted-but-not-yet-broadcast event
   * is never a hard failure: the recipient still sees it on their next reload
   * via `GET /api/rooms/:id/messages` / `room_history`.
   */
  broadcastEvent?: (roomId: string, event: AgentEvent) => void
  /** Same idea as `broadcastEvent`, for chat messages (e.g. the room welcome message). */
  broadcastMessage?: (roomId: string, message: ChatMessage) => void
  /**
   * Pushes a fresh `presence` to every room a just-renamed/re-avatared user is
   * currently connected to, so open member lists pick up the new value without
   * requiring a reconnect. Wired to `WsHub.refreshUserPresence` in index.ts via
   * the same late-bound closure trick as `broadcastEvent`/`broadcastMessage`;
   * optional for the same reason, and its absence is harmless — the next
   * `join_room` (room switch, reload) always reads the current name/avatar
   * straight from the db regardless.
   */
  refreshUserPresence?: (userId: string) => void
  /**
   * Sends a `room_upsert` (room + that user's own meta) to one user's live
   * connections. Wired to `WsHub.sendRoomUpsert` in index.ts via the same
   * late-bound closure as the callbacks above; optional for the same reason.
   * Used when a member is added to a room, so their sidebar gains the row
   * immediately; offline users simply see it on their next GET /api/rooms.
   */
  sendRoomUpsert?: (userId: string, roomId: string) => void
  /**
   * Hires a colleague for a room that has none yet, exactly like a room's
   * first `@agent` mention does — same shared AgentMemberService instance
   * (index.ts), same naming/system-message side effect. Used by workbench
   * room creation when the caller doesn't hand in an existing agentMemberId.
   * Optional so this module keeps compiling before index.ts wires it.
   */
  hireDefaultAgent?: (roomId: string, invitedBy: string) => { id: string; name: string } | null
  /** Looks up one hired colleague by id, for validating a workbench room's `agentMemberId`. */
  getAgentMember?: (agentMemberId: string) => { id: string; roomId: string; status: string } | null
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

/**
 * Gates an endpoint on administrator rights.
 *
 * A non-admin gets 403 rather than 404: unlike room ids, the existence of the
 * invite endpoints is not a secret, and a clear "you are not an admin" is more
 * useful to a confused teammate than a phantom missing route.
 */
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

/**
 * Loads a room and checks `user` is one of its members. Non-members get the
 * same 404 as a genuinely missing room (rather than 403) so the response
 * never reveals whether a room id they don't belong to actually exists.
 */
function requireRoomMembership(db: Db, user: User, roomId: string, reply: FastifyReply) {
  const room = db.getRoomById(roomId)
  if (!room || !db.isRoomMember(roomId, user.id)) {
    reply.code(404)
    reply.send({ error: 'Room not found' })
    return null
  }
  return room
}

/**
 * Online-guessing brake for the credential endpoints: 10 attempts per IP per
 * minute. Built per `registerRoutes` call rather than as module state so each
 * server instance (including each test) starts with clean counters.
 */
const AUTH_RATE_LIMIT = { limit: 10, windowMs: 60_000 }

/**
 * Fixed butler-voice copy for a brand new group's first message — never model
 * generated, so creating a room never costs a token.
 */
const GROUP_WELCOME_TEXT =
  '这个群建好了。有需要就 @agent 说一声，我会安排同事去做；文件传到共享文件夹，做完的东西会出现在「产出」分区。想找固定的某位同事，直接 @ 对方的名字就行。'

export function registerRoutes(app: FastifyInstance, deps: RouteDeps) {
  const {
    db,
    workspacesDir,
    listRoomTasks,
    cancelRoomTasks,
    stopRoomSchedules,
    broadcastEvent,
    broadcastMessage,
    refreshUserPresence,
    sendRoomUpsert,
    hireDefaultAgent,
    getAgentMember,
  } = deps

  const authLimiter = createRateLimiter(AUTH_RATE_LIMIT)

  /**
   * Persists then broadcasts a room-level AgentEvent. Mirrors the exact
   * persist-then-broadcast order agents/service.ts uses for `agent_joined` /
   * `agent_archived` etc: persisted first, so a page reload never loses it
   * even if nobody was connected to see the live broadcast; broadcast after,
   * so anyone already in the room sees it appear immediately.
   */
  function emitRoomEvent(roomId: string, event: AgentEvent) {
    try {
      db.insertAgentEvent(event)
    } catch (err) {
      console.error(`[routes] failed to persist ${event.type} in room ${roomId}:`, err)
    }
    broadcastEvent?.(roomId, event)
  }

  /**
   * Inserts a chat message as if the butler said it, and broadcasts it.
   * `kind: 'agent'` + `senderId: AGENT_SENDER_ID` is what the client renders
   * with the butler's avatar and the "管家" role badge (see
   * ChatMessageBubble.tsx) — `kind: 'system'` would render as anonymous grey
   * text with no sender shown at all, which defeats the point of a welcome
   * message that is supposed to visibly come from the butler.
   *
   * No task, no model call: `text` is always a hardcoded string from this
   * file, inserted directly into the message table — never routed through the
   * agent manager, so posting it never costs a token.
   */
  function postWelcomeMessage(roomId: string, text: string) {
    const message: ChatMessage = {
      id: nanoid(),
      roomId,
      kind: 'agent',
      senderId: AGENT_SENDER_ID,
      senderName: AGENT_SENDER_NAME,
      text,
      createdAt: Date.now(),
    }
    try {
      db.insertMessage(message)
    } catch (err) {
      console.error(`[routes] failed to persist welcome message in room ${roomId}:`, err)
    }
    broadcastMessage?.(roomId, message)
  }

  /**
   * Inserts a `kind: 'system'` message (anonymous grey text, no sender
   * bubble — see ChatMessageBubble.tsx) and broadcasts it. Used for audit
   * trails like a group rename, mirroring agents/service.ts's
   * `postSystemMessage` (a separate copy: that module owns its own
   * `broadcastMessage` closure and isn't imported here).
   */
  function postSystemMessage(roomId: string, text: string) {
    const message: ChatMessage = {
      id: nanoid(),
      roomId,
      kind: 'system',
      senderId: AGENT_SENDER_ID,
      senderName: AGENT_SENDER_NAME,
      text,
      createdAt: Date.now(),
    }
    try {
      db.insertMessage(message)
    } catch (err) {
      console.error(`[routes] failed to persist system message in room ${roomId}:`, err)
    }
    broadcastMessage?.(roomId, message)
  }

  /**
   * Applies the limiter and writes the 429 itself. Returns false when the
   * caller should stop. Keyed by IP *and* endpoint so a burst of failed logins
   * doesn't lock the same person out of registering.
   */
  function allowAuthAttempt(endpoint: string, request: FastifyRequest, reply: FastifyReply): boolean {
    const result = authLimiter.check(`${request.ip}:${endpoint}`)
    if (result.allowed) return true
    reply.code(429)
    reply.header('Retry-After', String(result.retryAfterSec))
    reply.send({ error: `操作过于频繁，请 ${result.retryAfterSec} 秒后再试` })
    return false
  }

  /** Sends a service-layer failure verbatim; returns the success value otherwise. */
  function unwrap<T>(result: ServiceResult<T>, reply: FastifyReply): T | null {
    if (result.ok) return result.value
    reply.code(result.status)
    reply.send({ error: result.error })
    return null
  }

  /**
   * Whether this server still has no accounts. The join page calls it before
   * rendering, so it can hide the invite-code field and tell the first person
   * that they are about to become the administrator.
   *
   * Unauthenticated by necessity — it is what an unauthenticated client needs
   * in order to draw the form. It leaks only whether the server is claimed,
   * which anyone could learn by attempting a registration anyway.
   */
  app.get('/api/auth/bootstrap-status', async () => {
    return getBootstrapStatus(db)
  })

  app.post('/api/auth/register', async (request, reply) => {
    if (!allowAuthAttempt('register', request, reply)) return
    const body = (request.body ?? {}) as { name?: unknown; password?: unknown; inviteCode?: unknown }
    const result = registerAccount(
      { db, workspacesDir },
      { name: body.name, password: body.password, inviteCode: body.inviteCode },
    )
    const value = unwrap(result, reply)
    if (!value) return
    // A completed registration proves the caller is legitimate; clear their
    // budget so setting up a second device right away isn't throttled.
    authLimiter.reset(`${request.ip}:register`)
    return { token: value.token, user: value.user, claimed: value.claimed === true }
  })

  app.post('/api/auth/login', async (request, reply) => {
    if (!allowAuthAttempt('login', request, reply)) return
    const body = (request.body ?? {}) as { name?: unknown; password?: unknown }
    const result = loginAccount(db, { name: body.name, password: body.password })
    const value = unwrap(result, reply)
    if (!value) return
    authLimiter.reset(`${request.ip}:login`)
    return { token: value.token, user: value.user }
  })

  /**
   * Revokes just this device's session. Idempotent: an already-dead token
   * still reports success, since the caller's goal (being logged out) holds
   * either way.
   */
  app.post('/api/auth/logout', async (request) => {
    const token = tokenFromAuthHeader(request.headers.authorization)
    if (token) db.revokeSession(token)
    return { ok: true }
  })

  /** Validates a stored token on app start and returns the account behind it. */
  app.get('/api/auth/me', async (request, reply) => {
    const user = authUserFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      return { error: 'Unauthorized' }
    }
    return { user, activeSessions: db.countActiveSessions(user.id) }
  })

  /**
   * Mints a one-shot invite code. Admin only. `role` (optional, default
   * 'member') decides what the redeemer becomes on registration — see
   * accounts/types.ts's InviteRole and protocol.ts's "邀请码分型". Same
   * `issueInvite` write path as `POST /api/owner/invites`.
   */
  app.post('/api/invites', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return
    const body = (request.body ?? {}) as { role?: unknown }
    const role = normalizeInviteRole(body.role)
    const invite = issueInvite(db, admin.id, role)
    return { code: invite.code, expiresAt: invite.expiresAt, role: invite.role }
  })

  /** Lists codes that are still redeemable. Admin only. */
  app.get('/api/invites', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return
    return { invites: db.listUnusedInviteCodes() }
  })

  /**
   * Deletes an unused invite code. Admin only. A USED code is registration
   * history and stays (400) — see accounts/service.ts's deleteInvite, the
   * single write path this and `DELETE /api/owner/invites/:code` both call.
   */
  app.delete('/api/invites/:code', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return
    const { code } = request.params as { code: string }
    const result = deleteInvite(db, code)
    if (!unwrap(result, reply)) return
    return { ok: true }
  })

  /**
   * Read-only view of the server's effective runtime settings, for the
   * developer console. These come from environment variables and only change
   * on restart, so the console shows them rather than pretending to edit them.
   * No secrets here — API keys stay server-side.
   */
  app.get('/api/config', async (request, reply) => {
    if (!requireAuth(db, request, reply)) return
    return {
      config: {
        maxParallelTasks: config.maxParallelTasks,
        groupContextMessages: config.chatContextMessages,
        defaultRuntime: config.runtime,
        codexBinaryPath: fs.existsSync(config.codexBin) ? config.codexBin : null,
        workspaceDir: config.workspacesDir,
      },
    }
  })

  app.get('/api/rooms/:id/tasks', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoomMembership(db, user, id, reply)) return
    return { tasks: listRoomTasks(id) }
  })

  /**
   * DEPRECATED — replaced by `POST /api/auth/register`.
   *
   * This used to mint a brand new user on every call, with no password and no
   * deduplication, which is exactly the bug the account system exists to fix:
   * the same person on a laptop and a phone became two unrelated users with
   * separate workspaces, memberships and unread state.
   *
   * It answers 410 Gone rather than quietly behaving like register, because an
   * old client silently succeeding here would keep creating the ghost accounts
   * this endpoint was retired for.
   */
  app.post('/api/join', async (_request, reply) => {
    reply.code(410)
    return {
      error: '该接口已废弃，请改用 /api/auth/register 注册或 /api/auth/login 登录',
      replacement: '/api/auth/register',
    }
  })

  app.get('/api/users', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { users: db.listUsers() }
  })

  /**
   * Own-profile edit: rename and/or set a preset avatar. Uploaded avatars go
   * through `POST /api/me/avatar` below — this endpoint only accepts the
   * `preset:<id>` form, which is a pure string (the client maps `<id>` to a
   * built-in art asset) and needs no file handling at all.
   *
   * Renaming keeps the account: the display name IS the login identity (see
   * accounts/service.ts), but sessions key off user id, never name, so every
   * existing token — on every device — stays valid straight through a rename.
   * Uniqueness is enforced case-insensitively against every OTHER account,
   * mirroring registration's collision rule in accounts/service.ts.
   */
  app.patch('/api/me', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return

    const body = (request.body ?? {}) as { name?: unknown; avatar?: unknown }
    const wantsName = body.name !== undefined
    const wantsAvatar = body.avatar !== undefined
    if (!wantsName && !wantsAvatar) {
      reply.code(400)
      return { error: 'name or avatar is required' }
    }

    let nextName: string | undefined
    if (wantsName) {
      const nameError = validateName(body.name)
      if (nameError) {
        reply.code(400)
        return { error: nameError }
      }
      const trimmed = (body.name as string).trim()
      // Always checked, even when `trimmed` case-folds the same as the
      // caller's OWN current name (e.g. "Calvin" -> "calvin"): the exclusion
      // that matters is by id (`a.id !== user.id`), not by name equality —
      // a bare case-insensitive skip here would also skip the case where
      // ANOTHER account already holds that exact case-folded name.
      const conflict = db.findAccountsByName(trimmed).find((a) => a.id !== user.id)
      if (conflict) {
        reply.code(409)
        return { error: '该昵称已被占用，请换一个' }
      }
      nextName = trimmed
    }

    let nextAvatar: string | null | undefined
    if (wantsAvatar) {
      if (body.avatar === null) {
        nextAvatar = null
      } else if (typeof body.avatar === 'string' && PRESET_AVATAR_RE.test(body.avatar)) {
        nextAvatar = body.avatar
      } else {
        reply.code(400)
        return { error: 'avatar must be preset:<id> (lowercase letters, digits, hyphens) or null to clear' }
      }
    }

    if (nextName !== undefined) db.updateUserName(user.id, nextName)
    if (nextAvatar !== undefined) db.updateUserAvatar(user.id, nextAvatar)

    refreshUserPresence?.(user.id)
    return { user: db.getUserById(user.id) }
  })

  /**
   * Uploaded-avatar path: multipart image, sniffed by magic bytes (never
   * trusts the client's filename extension or declared mimetype — see
   * detectAvatarFormat in files.ts), capped at 2MB, stored at
   * `<workspacesDir>/../avatars/<userId>.<ext>` (overwriting whatever this
   * user had before, in any format). `user.avatar` is set to the server URL
   * the image is now served back at, cache-busted with the file's mtime so a
   * re-upload is never masked by a stale browser cache.
   */
  app.post('/api/me/avatar', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return

    const data = await request.file()
    if (!data) {
      reply.code(400)
      return { error: 'file is required (multipart field "file")' }
    }

    const buf = await data.toBuffer()
    if (buf.length === 0) {
      reply.code(400)
      return { error: 'file is empty' }
    }
    if (buf.length > MAX_AVATAR_BYTES) {
      reply.code(400)
      return { error: '头像文件不能超过 2MB' }
    }

    const format = detectAvatarFormat(buf)
    if (!format) {
      reply.code(400)
      return { error: '仅支持 PNG / JPEG / WebP 格式的图片' }
    }

    const destPath = writeAvatarFile(workspacesDir, user.id, buf, format)
    const mtimeMs = Math.floor(fs.statSync(destPath).mtimeMs)
    const avatarUrl = `/api/users/${user.id}/avatar?v=${mtimeMs}`
    db.updateUserAvatar(user.id, avatarUrl)

    refreshUserPresence?.(user.id)
    return { user: db.getUserById(user.id) }
  })

  /**
   * Serves a stored avatar image. Any authenticated member may fetch anyone's
   * — avatars are not room-scoped, and gating them by shared-room membership
   * would make a plain `<img src>` in a member list impossible to render
   * without a signed URL. Cache-Control is `private` (never a shared proxy
   * cache) with a day-long max-age; the `?v=` query param embedded in
   * `user.avatar` is what actually busts a stale copy after a re-upload, not
   * this header.
   */
  app.get('/api/users/:id/avatar', async (request, reply) => {
    const requester = requireAuth(db, request, reply)
    if (!requester) return

    const { id } = request.params as { id: string }
    if (!/^[\w-]+$/.test(id)) {
      reply.code(400)
      return { error: 'invalid user id' }
    }

    const found = findAvatarFile(workspacesDir, id)
    if (!found) {
      reply.code(404)
      return { error: 'Avatar not found' }
    }

    reply.header('Content-Type', found.mime)
    reply.header('Cache-Control', 'private, max-age=86400')
    return reply.send(fs.createReadStream(found.path))
  })

  app.get('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    // RoomWithMeta[]: each room carries THE CALLER'S OWN sidebar meta (last
    // message digest, unread count capped at 99, unread-mention flag). The
    // meta is per-user by definition — never cache this response across users.
    const rooms = db
      .listRoomsForUser(user.id)
      .map((room) => ({ ...room, ...db.getRoomListMeta(room.id, user.id) }))
    return { rooms }
  })

  app.post('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const body = request.body as { name?: unknown; kind?: unknown; agentMemberId?: unknown } | undefined
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    const kind = body?.kind === 'workbench' ? 'workbench' : undefined

    if (kind !== 'workbench') {
      const room = db.createRoom(name, user.id)
      ensureRoomWorkspace(workspacesDir, room.id)
      postWelcomeMessage(room.id, GROUP_WELCOME_TEXT)
      return { room }
    }

    // 路线 1 · 工作台 (2026-08-21, protocol.ts Room.kind): one person × one
    // colleague. `createRoom` already makes the caller the room's only member
    // (memberIds: [creatorId]) — that alone is the single-member guarantee;
    // POST /api/rooms/:id/members additionally refuses to add a second one.
    let room = db.createRoom(name, user.id, false, { kind: 'workbench' })
    ensureRoomWorkspace(workspacesDir, room.id)

    const requestedAgentId =
      typeof body?.agentMemberId === 'string' ? body.agentMemberId.trim() : ''
    let boundAgentId: string | null = null
    let boundAgentName: string | null = null

    if (requestedAgentId) {
      // Must be a colleague ALREADY hired into THIS room — an id from another
      // room is refused rather than silently rebinding it, which would leave
      // agent_members.room_id and the workbench's bound_agent_member_id
      // pointing at two different rooms (agents/service.ts: an agent member
      // belongs to exactly one room for its whole life).
      const agent = getAgentMember?.(requestedAgentId)
      if (!agent || agent.roomId !== room.id || agent.status !== 'active') {
        reply.code(400)
        return { error: '指定的 agentMemberId 不存在，或不属于这个刚创建的工作台。' }
      }
      boundAgentId = agent.id
    } else {
      //缺省：给这个工作台雇一位同事，走既有雇佣逻辑（与 @agent 首次触发自动雇佣共用同一实现）。
      const hired = hireDefaultAgent?.(room.id, user.name) ?? null
      if (!hired) {
        console.error(`[routes] failed to hire a default colleague for workbench room ${room.id}`)
      } else {
        boundAgentId = hired.id
        boundAgentName = hired.name
      }
    }

    if (boundAgentId) {
      db.setRoomBoundAgent(room.id, boundAgentId)
      room = { ...room, boundAgentMemberId: boundAgentId }
    }

    if (boundAgentName) {
      // hireDefaultAgent already posted its own "刚雇了一位…" system message
      // (agents/service.ts) — this adds the workbench-flavored welcome on top,
      // symmetric with GROUP_WELCOME_TEXT for a plain chat room.
      postWelcomeMessage(
        room.id,
        `这是你和${boundAgentName}的工作台，就你们两个。有什么活直接说，改主意了也可以随时打断 TA 重新说一遍——不用像群聊那样等确认。`,
      )
    }

    return { room }
  })

  /**
   * 成员私聊 (2026-08-21, protocol.ts Room.kind 'dm'). Idempotent: repeat
   * calls for the same pair return the existing dm room rather than creating
   * a duplicate. A pure IM room — this path deliberately does NOT call
   * `ensureRoomWorkspace`'s sibling welcome helper, hire any colleague, or
   * touch the butler in any way, unlike `POST /api/rooms` above. It DOES
   * still call `ensureRoomWorkspace` so files/uploads (an "existing room
   * mechanism" per the dm contract) work the moment the room exists.
   */
  app.post('/api/dm', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return

    const body = request.body as { userId?: unknown } | undefined
    const targetId = typeof body?.userId === 'string' ? body.userId.trim() : ''
    if (!targetId) {
      reply.code(400)
      return { error: 'userId is required' }
    }
    if (targetId === user.id) {
      reply.code(400)
      return { error: '不能与自己私聊' }
    }
    // Agent members live in a separate table (agent_members) from human
    // `users` and share no id space guarantee with them in principle, but in
    // practice both are nanoid()s from the same alphabet — so this check
    // must run BEFORE the "not found" 404 below, or an agent id would just
    // read as an unknown user id and come back 404 instead of the 400 the
    // contract calls for.
    if (getAgentMember?.(targetId)) {
      reply.code(400)
      return { error: '不能与 agent 私聊' }
    }
    const targetUser = db.getUserById(targetId)
    if (!targetUser) {
      reply.code(404)
      return { error: 'User not found' }
    }
    // Visibility isolation: only a user who shares at least one live room
    // with the caller can be DM'd. Failing this looks identical to "no such
    // user" (404) — never confirm a real-but-invisible id exists.
    if (!db.usersShareRoom(user.id, targetId)) {
      reply.code(404)
      return { error: 'User not found' }
    }

    const existing = db.findDmRoom(user.id, targetId)
    if (existing) {
      return { room: existing }
    }

    let room = db.createRoom(`${user.name} / ${targetUser.name}`, user.id, false, { kind: 'dm' })
    db.addRoomMember(room.id, targetId)
    room = db.getRoomById(room.id) ?? room
    ensureRoomWorkspace(workspacesDir, room.id)
    // Mirrors POST /api/rooms/:id/members: the callee's sidebar should gain
    // the dm right away if they're online, without waiting on a reconnect.
    sendRoomUpsert?.(targetId, room.id)
    return { room }
  })

  /**
   * "Delete the group" — which archives it and destroys nothing.
   *
   * ---------------------------------------------------------------------------
   * WHY THIS IS NOT A DELETE
   * ---------------------------------------------------------------------------
   * A room can hold months of a team's output: the transcript, the task history,
   * every file version, the routing habits, the hired agents' memory. A real
   * DELETE would make one mis-click unrecoverable, and there is no upside — the
   * bytes are on a self-hosted disk the team already owns.
   *
   * So the room gets `archived_at` set (db.ts), which makes `getRoomById` return
   * null and therefore makes the room invisible and inert across every route,
   * the websocket hub and the agent manager at once. The WORKSPACE DIRECTORY IS
   * LEFT EXACTLY WHERE IT IS, under `workspaces/<roomId>/`, deliberately not
   * renamed to something like `<roomId>.archived`: the version store, the
   * preview cache, the search index and the backup job all address workspaces by
   * room id, so a rename would silently orphan all four and turn a reversible
   * archive into a half-broken one. An operator who genuinely wants the disk
   * space back deletes the directory by hand, which is the one operation that
   * should require a human.
   *
   * Two things ARE stopped, because they cost money and produce output nobody
   * can see: in-flight tasks are cancelled, and the room's schedules are
   * switched off.
   */
  // Archiving is only a real alternative to deleting if it can be undone from
  // the product. Without these two routes the "history is kept" promise would
  // be true on disk and useless in practice.
  app.get('/api/rooms/archived', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { rooms: db.listArchivedRoomsForUser(user.id) }
  })

  app.post('/api/rooms/:id/restore', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = db.getRoomByIdIncludingArchived(id)
    // Membership is checked against the archived row: an archived room is
    // invisible to getRoomById, so requireRoomMembership would 404 here.
    if (!room || !db.isRoomMember(id, user.id)) {
      reply.code(404)
      return { error: 'Room not found' }
    }
    if (!room.archivedAt) {
      reply.code(400)
      return { error: '该群聊未被删除，无需恢复' }
    }
    db.restoreRoom(id)
    return { room: db.getRoomById(id) }
  })

  /**
   * Room rename (protocol.ts, 2026-08-21). Semantics fork on `kind`:
   *  - 'chat' (incl. undefined, the default, and `isPersonal` chat rooms):
   *    any member may rename — mirrors 微信's "anyone can edit the group
   *    name" convention. Posts a `kind: 'system'` "X 将群名改为“Y”"
   *    message into the room (visible audit trail) and broadcasts
   *    `room_upsert` to every member so open sidebars/headers update live.
   *  - 'workbench': only its one human member may rename (there is exactly
   *    one — `requireRoomMembership` already proves that). No system
   *    message: a session renaming itself needs no announcement.
   *  - 'dm': 400 — a dm's displayed name is always derived ("the other
   *    person"), never stored, so there is nothing to rename.
   */
  app.patch('/api/rooms/:id', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    if (room.kind === 'dm') {
      reply.code(400)
      return { error: 'DM 没有可改的群名' }
    }
    // Workbench: "the session's sole member may rename it" is enforced here,
    // not just inferred from `requireRoomMembership` passing — a workbench
    // room is supposed to have exactly one human member for its whole life
    // (POST /members 400s on it), but this endpoint checks the invariant
    // directly rather than assuming it, so a future bug elsewhere can't turn
    // into a second person silently renaming someone else's session.
    if (room.kind === 'workbench' && (room.memberIds.length !== 1 || room.memberIds[0] !== user.id)) {
      reply.code(403)
      return { error: '只有工作台会话的所有者可以重命名' }
    }

    const body = request.body as { name?: unknown } | undefined
    const trimmed = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!trimmed || trimmed.length > 60) {
      reply.code(400)
      return { error: 'name must be 1..60 characters' }
    }

    const previousName = room.name
    db.updateRoomName(id, trimmed)

    if (room.kind === 'chat' || room.kind === undefined) {
      if (trimmed !== previousName) {
        postSystemMessage(id, `${user.name} 将群名改为"${trimmed}"`)
      }
      for (const memberId of room.memberIds) {
        sendRoomUpsert?.(memberId, id)
      }
    }

    return { room: db.getRoomById(id) }
  })

  app.delete('/api/rooms/:id', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    // A personal workspace is auto-created on first login and would simply be
    // recreated on the next one, so "deleting" it can only ever mean losing its
    // contents for nothing.
    if (room.isPersonal) {
      reply.code(400)
      return { error: '个人工作台不能删除' }
    }

    let cancelledTasks = 0
    try {
      cancelledTasks = cancelRoomTasks?.(id, user) ?? 0
    } catch (err) {
      console.error(`[rooms] failed to cancel tasks while archiving room ${id}:`, err)
    }

    let stoppedSchedules = 0
    try {
      stoppedSchedules = stopRoomSchedules?.(id) ?? 0
    } catch (err) {
      console.error(`[rooms] failed to stop schedules while archiving room ${id}:`, err)
    }

    // Archived last: had it gone first, the cancel pass above would have looked
    // the room up through `getRoomById` and found nothing.
    const archived = db.archiveRoom(id)
    if (!archived) {
      // Someone else archived it between the membership check and here.
      reply.code(404)
      return { error: 'Room not found' }
    }

    return { ok: true, cancelledTasks, stoppedSchedules }
  })

  app.post('/api/rooms/:id/members', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    if (room.isPersonal) {
      reply.code(400)
      return { error: 'Cannot add members to a personal workspace' }
    }
    // 路线 1 · 工作台: one person × one colleague, for the room's whole life —
    // see Room.kind in the protocol. Enforced here too, not just at creation,
    // so the invariant survives someone hitting this endpoint directly.
    if (room.kind === 'workbench') {
      reply.code(400)
      return { error: 'Cannot add members to a workbench session' }
    }
    // 成员私聊: a dm is exactly its original two members, for the room's
    // whole life — see Room.kind 'dm' in the protocol. Same shape as the
    // workbench guard just above.
    if (room.kind === 'dm') {
      reply.code(400)
      return { error: 'Cannot add members to a DM' }
    }

    const body = request.body as { userId?: unknown } | undefined
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : ''
    if (!userId) {
      reply.code(400)
      return { error: 'userId is required' }
    }
    const targetUser = db.getUserById(userId)
    if (!targetUser) {
      reply.code(400)
      return { error: 'user not found' }
    }

    db.addRoomMember(id, userId)
    // The new member's sidebar should gain the room right away when they are
    // online. Their meta starts as "never read" — the room's whole history is
    // correctly unread (capped at 99), which is what a fresh membership means.
    sendRoomUpsert?.(userId, id)
    return { room: db.getRoomById(id) }
  })

  app.delete('/api/rooms/:id/members/:userId', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id, userId } = request.params as { id: string; userId: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    if (room.isPersonal) {
      reply.code(400)
      return { error: 'Cannot remove members from a personal workspace' }
    }
    if (room.kind === 'dm') {
      reply.code(400)
      return { error: 'Cannot remove members from a DM' }
    }
    if (!db.isRoomMember(id, userId)) {
      reply.code(400)
      return { error: 'user is not a member of this room' }
    }

    db.removeRoomMember(id, userId)
    return { room: db.getRoomById(id) }
  })

  app.get('/api/rooms/:id/messages', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return
    const { limit, before } = request.query as { limit?: string; before?: string }
    const parsed = limit ? parseInt(limit, 10) : 200
    const safeLimit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 200

    // Wave B1 history pagination (protocol.ts commit 6af9504): `before` is a
    // messageId to page strictly older than (not including it). Windowed
    // events + hasMore only apply on this branch — see db.ts's
    // listMessagesBefore/listAgentEventsInWindow for the cursor semantics.
    if (before) {
      const page = db.listMessagesBefore(id, before, safeLimit)
      if (!page) {
        reply.code(400)
        return { error: 'before message not found in this room' }
      }
      const oldest = page.messages.at(0)
      const newest = page.messages.at(-1)
      const events = oldest && newest ? db.listAgentEventsInWindow(id, oldest.createdAt, newest.createdAt) : []
      return { messages: page.messages, events, hasMore: page.hasMore }
    }

    // Default page (no `before`): byte-for-byte the pre-B1 query/behaviour —
    // only `hasMore` is new, an additive field old clients simply ignore.
    // Computed without an extra query unless the page came back full (a
    // partial page already proves "reached the start of history").
    const messages = db.listRecentMessages(id, safeLimit)
    const events = db.listAgentEvents(id)
    const oldestOfPage = messages.at(0)
    const hasMore = messages.length === safeLimit && oldestOfPage !== undefined && db.hasOlderMessages(id, oldestOfPage.id)
    return { messages, events, hasMore }
  })

  /**
   * The room's shared folder. Every file carries its `partition` (derived from
   * its path — see sharedfolder/partitions.ts), whether the embedded editor can
   * open it, and any live edit lock.
   *
   * `?partition=` narrows the listing; an unknown value is rejected rather than
   * silently ignored, so a client typo shows up as an error instead of as a
   * folder that appears to hold every file in the room.
   *
   * CREWMIND.md is deliberately absent: the team knowledge document belongs to
   * no partition and has its own editor at /api/rooms/:id/knowledge.
   */
  app.get('/api/rooms/:id/files', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    const { partition } = request.query as { partition?: string }
    if (partition !== undefined && !isPartition(partition)) {
      reply.code(400)
      return { error: 'partition must be one of: uploads, outputs, archive' }
    }

    ensureRoomWorkspace(workspacesDir, id)
    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const files = listWorkspaceFiles(workspaceDir, id, {
      locks: listRoomLocks(db, id),
      ...(partition ? { partition } : {}),
    })
    return { files }
  })

  app.post('/api/rooms/:id/files', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    const data = await request.file()
    if (!data) {
      reply.code(400)
      return { error: 'file is required (multipart field "file")' }
    }

    ensureRoomWorkspace(workspacesDir, id)
    const uploadsDir = roomUploadsDir(workspacesDir, id)
    // Unicode-preserving: keeps Chinese (and any other non-ASCII) filenames
    // intact instead of nuking them into underscores. No id prefix — the
    // file is stored under its own name, with `uniqueNameIn` appending
    // "-2", "-3", … only on an actual collision. See files.ts for both.
    const originalName = sanitizeUploadFilename(data.filename)
    const storedName = uniqueNameIn(uploadsDir, originalName)
    const destPath = path.join(uploadsDir, storedName)

    await pipeline(data.file, fs.createWriteStream(destPath))

    const stat = fs.statSync(destPath)
    // Uploads keep their historical home. That directory name is what makes
    // the partition change a zero-migration one for existing workspaces.
    const relPath = ['uploads', storedName].join('/')
    const file: WorkspaceFile = describeWorkspaceFile(id, relPath, stat)

    // IM file-message semantics: "sending a file" is a message like any
    // other, not a side-channel event. This is what makes a human's upload
    // selectable/quotable/forwardable (see the forward endpoint below) — the
    // old `file_uploaded` event carried no message id at all, so a selected
    // message could never be "the upload". `text` is set to the filename
    // (never blank) purely so full-text search — which indexes `messages.text`
    // directly, see search/index.ts's indexMessages() — finds file messages
    // for free, with no change to the search module.
    const messageFile: MessageFile = { name: file.name, relPath: file.relPath, size: file.size }
    const message: ChatMessage = {
      id: nanoid(),
      roomId: id,
      kind: 'user',
      senderId: user.id,
      senderName: user.name,
      text: file.name,
      createdAt: Date.now(),
      file: messageFile,
    }
    try {
      db.insertMessage(message)
      // Sending (here: uploading) is reading — advance the uploader's own
      // cursor BEFORE the broadcast recomputes previews, so their own file
      // message never counts against their unread.
      db.advanceReadState(id, user.id, message.id)
    } catch (err) {
      console.error(`[routes] failed to persist file message in room ${id}:`, err)
    }
    broadcastMessage?.(id, message)

    return { file }
  })

  // （旧的 GET /api/unread 与 POST /api/rooms/:id/read 已下线：时间戳版读态
  //  与 RoomListMeta 并存时会互相打架——web 曾拿它做兜底把真数据洗成 0。
  //  未读一律 GET /api/rooms 的 meta + room_preview 帧，已读上报走 mark_read 帧。）

  app.get('/api/rooms/:id/files/download', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    const room = requireRoomMembership(db, user, id, reply)
    if (!room) return

    const { path: relPath } = request.query as { path?: string }
    if (!relPath) {
      reply.code(400)
      return { error: 'path query param is required' }
    }

    const workspaceDir = roomWorkspaceDir(workspacesDir, id)
    const target = resolveSafeWorkspacePath(workspaceDir, relPath)
    if (!target) {
      reply.code(400)
      return { error: 'invalid path' }
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      reply.code(404)
      return { error: 'File not found' }
    }

    reply.header('Content-Disposition', contentDispositionHeader(path.basename(target)))
    reply.header('Content-Type', 'application/octet-stream')
    return reply.send(fs.createReadStream(target))
  })

  /**
   * 微信式合并转发 — snapshots up to 100 messages from THIS (source) room into
   * a single `ForwardBundle` message posted in the target room, as the caller.
   *
   * ---------------------------------------------------------------------------
   * WHAT "THIS MESSAGE CARRIES A FILE" MEANS HERE
   * ---------------------------------------------------------------------------
   * Two ways a message can carry a file, checked in this order:
   *
   *  1. `message.file` is set directly. This is now the common case: a human
   *     upload IS a real `ChatMessage` with `file` populated (see the upload
   *     handler above) — no join needed, the file is just `m.file`.
   *  2. Otherwise, an agent's task-reply (`kind === 'agent' && taskId &&
   *     threadId === taskId`) is treated as carrying the MOST RECENT
   *     `file_output` event recorded for that task. This is the one
   *     message<->file join this schema still has no foreign key for: a
   *     task's real reply message is inserted with BOTH `taskId` AND
   *     `threadId` set to the same task id (agent/manager.ts) — the ack
   *     bubble published at the start of a turn has `taskId` but no
   *     `threadId`. A task that produced several distinct output files only
   *     carries the last one forward — `ForwardedRecordItem.file` is singular
   *     by protocol, so multi-file tasks are a known, accepted gap (documented
   *     in the handoff).
   *
   * Every other message (plain user text, ack bubbles, system lines) forwards
   * as text only.
   */
  app.post('/api/rooms/:id/forward', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id: sourceRoomId } = request.params as { id: string }
    const sourceRoom = requireRoomMembership(db, user, sourceRoomId, reply)
    if (!sourceRoom) return

    const body = request.body as { targetRoomId?: unknown; messageIds?: unknown } | undefined

    const targetRoomId = typeof body?.targetRoomId === 'string' ? body.targetRoomId.trim() : ''
    if (!targetRoomId) {
      reply.code(400)
      return { error: 'targetRoomId is required' }
    }

    if (!Array.isArray(body?.messageIds) || body.messageIds.some((x) => typeof x !== 'string')) {
      reply.code(400)
      return { error: 'messageIds must be an array of strings' }
    }
    const messageIds = body.messageIds as string[]
    if (messageIds.length === 0) {
      reply.code(400)
      return { error: 'messageIds must not be empty' }
    }
    if (messageIds.length > 100) {
      reply.code(400)
      return { error: 'cannot forward more than 100 messages at once' }
    }

    // Same 404-for-non-member policy as every other room endpoint, checked
    // AFTER the body is validated so a malformed request never leaks whether
    // targetRoomId exists via a 400-vs-404 timing/ordering difference.
    const targetRoom = requireRoomMembership(db, user, targetRoomId, reply)
    if (!targetRoom) return

    // Repeated ids collapse to one record each; the request-size cap above is
    // checked against the raw array so it still reflects what the caller sent.
    const uniqueIds = [...new Set(messageIds)]
    const found = db.getMessagesByIds(sourceRoomId, uniqueIds)
    const byId = new Map(found.map((m) => [m.id, m]))
    const missing = uniqueIds.filter((mid) => !byId.has(mid))
    if (missing.length > 0) {
      reply.code(400)
      return { error: `messageIds must all belong to the source room (missing: ${missing.slice(0, 5).join(', ')})` }
    }

    // Server-normalized to chronological order regardless of the order the
    // client sent ids in.
    const orderedMessages = uniqueIds
      .map((mid) => byId.get(mid)!)
      .sort((a, b) => a.createdAt - b.createdAt)

    // The one real message->file join key this schema has: a task's reply
    // message (taskId === threadId) carries the MOST RECENT file_output
    // recorded for that taskId. Built once per request from the source room's
    // full event history.
    const latestOutputByTask = new Map<string, Extract<AgentEvent, { type: 'file_output' }>>()
    for (const event of db.listAgentEvents(sourceRoomId)) {
      if (event.type !== 'file_output') continue
      const current = latestOutputByTask.get(event.taskId)
      if (!current || event.createdAt >= current.createdAt) latestOutputByTask.set(event.taskId, event)
    }

    ensureRoomWorkspace(workspacesDir, targetRoomId)
    const sourceWorkspaceDir = roomWorkspaceDir(workspacesDir, sourceRoomId)

    const records: ForwardedRecordItem[] = orderedMessages.map((m) => {
      const record: ForwardedRecordItem = {
        senderName: m.senderName,
        kind: m.kind,
        text: m.text,
        sentAt: m.createdAt,
      }

      // Priority 1: the message IS a file (human upload — see the upload
      // handler above). Priority 2, only when (1) doesn't apply: an agent's
      // task-reply carries the most recent file_output for that task (see the
      // doc comment above this route).
      let sourceRelPath: string | null = null
      let sourceName: string | null = null
      if (m.file) {
        sourceRelPath = m.file.relPath
        sourceName = m.file.name
      } else {
        const isTaskReply = m.kind === 'agent' && Boolean(m.taskId) && m.threadId === m.taskId
        const outputEvent = isTaskReply ? latestOutputByTask.get(m.taskId as string) : undefined
        if (outputEvent) {
          sourceRelPath = outputEvent.file.relPath
          sourceName = outputEvent.file.name
        }
      }

      if (sourceRelPath && sourceName) {
        const sourceAbsPath = resolveSafeWorkspacePath(sourceWorkspaceDir, sourceRelPath)
        const copied = sourceAbsPath ? copyIntoUploads(workspacesDir, targetRoomId, sourceAbsPath, sourceName) : null
        // Source file vanished (moved/deleted since it was sent/produced) or
        // its recorded relPath no longer resolves safely inside the
        // workspace — either way the record degrades to text-only rather
        // than the whole forward failing.
        if (copied) {
          record.file = { name: copied.name, relPath: copied.relPath, size: copied.size }
        }
      }

      return record
    })

    const bundle: ForwardBundle = {
      title: `「${sourceRoom.name}」的聊天记录`,
      sourceRoomName: sourceRoom.name,
      records,
    }

    // Degradation text for full-text search and any client that doesn't yet
    // understand `forward` — the bundle's own record text is deliberately NOT
    // indexed (see routes.ts forward endpoint doc / handoff notes): it is a
    // denormalized snapshot of text that was already indexed once, in the
    // source room, at the time it was first sent.
    const message: ChatMessage = {
      id: nanoid(),
      roomId: targetRoomId,
      kind: 'user',
      senderId: user.id,
      senderName: user.name,
      text: `[聊天记录] ${bundle.title}`,
      createdAt: Date.now(),
      forward: bundle,
    }
    db.insertMessage(message)
    // Same "sending is reading" rule as the upload handler: the forwarder's
    // own bundle must not raise their unread count in the TARGET room.
    db.advanceReadState(targetRoomId, user.id, message.id)
    broadcastMessage?.(targetRoomId, message)

    return { message }
  })
}
