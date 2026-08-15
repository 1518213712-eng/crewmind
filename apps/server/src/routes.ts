import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { nanoid } from 'nanoid'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME } from '../../../packages/shared/src/protocol'
import type { AgentEvent, ChatMessage, Room, TaskSummary, User, WorkspaceFile } from '../../../packages/shared/src/protocol'
import { createRateLimiter } from './accounts/rateLimit'
import {
  getBootstrapStatus,
  issueInvite,
  loginAccount,
  registerAccount,
  type ServiceResult,
} from './accounts/service'
import { authUserFromAuthHeader, tokenFromAuthHeader, userFromAuthHeader } from './auth'
import { config } from './config'
import type { Db } from './db'
import {
  contentDispositionHeader,
  describeWorkspaceFile,
  ensureRoomWorkspace,
  listWorkspaceFiles,
  resolveSafeWorkspacePath,
  roomUploadsDir,
  roomWorkspaceDir,
  sanitizeUploadFilename,
  uniqueNameIn,
} from './files'
import { listRoomLocks } from './sharedfolder/locks'
import { isPartition } from './sharedfolder/partitions'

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
  const { db, workspacesDir, listRoomTasks, cancelRoomTasks, stopRoomSchedules, broadcastEvent, broadcastMessage } = deps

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

  /** Mints a one-shot invite code. Admin only. */
  app.post('/api/invites', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return
    const invite = issueInvite(db, admin.id)
    return { code: invite.code, expiresAt: invite.expiresAt }
  })

  /** Lists codes that are still redeemable. Admin only. */
  app.get('/api/invites', async (request, reply) => {
    const admin = requireAdmin(db, request, reply)
    if (!admin) return
    return { invites: db.listUnusedInviteCodes() }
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

  app.get('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { rooms: db.listRoomsForUser(user.id) }
  })

  app.post('/api/rooms', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const body = request.body as { name?: unknown } | undefined
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) {
      reply.code(400)
      return { error: 'name is required' }
    }
    const room = db.createRoom(name, user.id)
    ensureRoomWorkspace(workspacesDir, room.id)
    postWelcomeMessage(room.id, GROUP_WELCOME_TEXT)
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
    const { limit } = request.query as { limit?: string }
    const parsed = limit ? parseInt(limit, 10) : 200
    const safeLimit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 200
    const messages = db.listRecentMessages(id, safeLimit)
    const events = db.listAgentEvents(id)
    return { messages, events }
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

    // Surfaced in the main flow ("小王 上传了 方案.docx") so the room sees new
    // material arrive without anyone having to open the files panel.
    emitRoomEvent(id, {
      type: 'file_uploaded',
      roomId: id,
      file,
      uploadedBy: user.name,
      createdAt: Date.now(),
    })

    return { file }
  })

  /** Unread counts for every room the caller belongs to — powers the sidebar badges. */
  app.get('/api/unread', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { counts: db.getUnreadCounts(user.id) }
  })

  /** Marks a room read as of `at` (default now). Used when the client opens a room. */
  app.post('/api/rooms/:id/read', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { id } = request.params as { id: string }
    if (!requireRoomMembership(db, user, id, reply)) return

    const body = request.body as { at?: unknown } | undefined
    const at = typeof body?.at === 'number' && Number.isFinite(body.at) ? body.at : Date.now()
    db.markRoomRead(id, user.id, at)
    return { ok: true }
  })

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
}
