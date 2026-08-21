import type { Server as HttpServer } from 'node:http'
import { nanoid } from 'nanoid'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import {
  AGENT_MENTION,
  AGENT_SENDER_ID,
  AGENT_SENDER_NAME,
  BUTLER_MENTION,
  EDIT_WINDOW_MS,
  REACTION_EMOJIS,
  RECALL_WINDOW_MS,
} from '../../../packages/shared/src/protocol'
import type {
  AgentEvent,
  Announcement,
  ApprovalDecision,
  ChatMessage,
  ClientFrame,
  ConflictChoice,
  ServerFrame,
  TaskSummary,
  User,
} from '../../../packages/shared/src/protocol'
import { buildReplyDigest, type Db } from './db'
import { removeMessageFromIndex, updateMessageInIndex } from './search/index'

interface SocketState {
  user: User | null
  rooms: Set<string>
}

export interface WsHub {
  broadcastEvent(roomId: string, event: AgentEvent): void
  broadcastMessage(roomId: string, message: ChatMessage): void
  /** Pushes one changed task to everyone in its room (`task_update`). */
  broadcastTaskUpdate(task: TaskSummary): void
  /** Pushes a room's full task list (`room_tasks`). */
  broadcastRoomTasks(roomId: string, tasks: TaskSummary[]): void
  /**
   * Refreshes the cached `User` on every LIVE socket authenticated as
   * `userId` (renamed / re-avatared via `PATCH /api/me` or `POST
   * /api/me/avatar`) and re-broadcasts `presence` to every room those sockets
   * are currently in. Without this, a member list wouldn't pick up a rename
   * or new avatar until the affected user's socket reconnects — `state.user`
   * is set once at the `auth` frame and otherwise never re-read from the db.
   * A no-op if the user has no live socket right now.
   */
  refreshUserPresence(userId: string): void
  /**
   * Sends a `room_upsert` (room + THAT user's meta) to every live connection
   * authenticated as `userId`. Used when a member is added to a room over REST
   * (POST /api/rooms/:id/members), so their sidebar gains the row without a
   * reload. A no-op when the user is offline — GET /api/rooms covers them on
   * their next load.
   */
  sendRoomUpsert(userId: string, roomId: string): void
  /**
   * Closes every live socket authenticated as `userId`. Used by admin member
   * removal (DELETE /api/admin/users/:userId): the account and its sessions
   * are already gone by the time this is called, but a socket that
   * authenticated before the deletion stays open until it reconnects or
   * sends another frame — this is what makes the removal take effect for an
   * online member immediately instead of on their next reconnect attempt.
   */
  closeUserSockets(userId: string): void
  /**
   * Pushes a freshly-posted owner announcement to EVERY authenticated live
   * connection, regardless of which room(s) it's joined — this is a
   * site-wide banner (see routes/owner.ts, protocol.ts `Announcement`), not
   * room-scoped content, so it does not go through broadcastToRoom.
   */
  broadcastAnnouncement(announcement: Announcement): void
  /**
   * Sends `item_delta` to a room — WS-only, never persisted (protocol.ts,
   * "Work items & approvals"). A joiner mid-item simply sees nothing until
   * the next item_completed; there is no history to replay for this frame.
   */
  broadcastItemDelta(roomId: string, taskId: string, itemId: string, delta: string): void
}

export interface WsHubDeps {
  db: Db
  /**
   * A bare `@agent` with no threadId. Goes through the butler, exactly like
   * `@butler` does — see the note at the mention branch in `handleFrame`.
   * `triggerMessageId` lets the manager exclude the mention itself from the
   * chat context it injects.
   */
  onAgentMention: (roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string) => void
  /**
   * A message addressed to ONE named colleague: `@<agent name> …`, or a frame
   * carrying an explicit `agentMemberId` from the UI. Returns false when the
   * agent is gone or archived, so the sender can be told rather than left
   * waiting for a reply that will never come.
   *
   * Optional, like the callbacks below, so index.ts keeps compiling until wired.
   */
  onAgentMessage?: (
    roomId: string,
    agentMemberId: string,
    prompt: string,
    requestedBy: User,
    triggerMessageId?: string,
  ) => boolean
  /** Active colleagues in a room, used to resolve `@<name>`. */
  listActiveAgents?: (roomId: string) => { id: string; name: string }[]
  /**
   * Called when a chat message starts with `@butler` OR `@agent`; `prompt` is
   * the remainder. Optional so this hub can be constructed before the butler's
   * dispatch callback exists; when it is absent `onAgentMention` is used
   * instead, which reaches the same code.
   */
  onButlerMention?: (roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string) => void
  /**
   * A message addressed to an existing task thread. Returns false when the
   * task is unknown, so the sender can be told rather than left waiting.
   *
   * Optional, like the callbacks above, so index.ts keeps compiling until it
   * is wired; without it a threaded message is stored and broadcast as ordinary
   * chat and simply never reaches an agent.
   */
  onThreadMessage?: (roomId: string, taskId: string, prompt: string, requestedBy: User) => boolean
  onCancelTask?: (roomId: string, taskId: string, by: User) => boolean
  onResolveConflict?: (promptId: string, choice: ConflictChoice, by: User) => boolean
  /**
   * Answers a `capability_prompt` (管家询问式能力加载). The manager enforces
   * that only the asked user (`askedOfId`) may answer; false covers "already
   * settled / timed out / not addressed to you" alike so the reply never leaks
   * whether a prompt id exists.
   */
  onResolveCapability?: (promptId: string, accept: boolean, by: User) => boolean
  /**
   * Answers an `approval_prompt`. The manager enforces that only the asked
   * user (`askedOfId`, from the stored approval row) may answer and that a
   * second resolve of the same id is rejected — both collapse to `false` here
   * so the reply never leaks which case it was, same pattern as
   * `onResolveCapability`.
   */
  onResolveApproval?: (approvalId: string, decision: ApprovalDecision, by: User) => boolean
  /** Full task list for a room, sent on join. */
  listRoomTasks?: (roomId: string) => TaskSummary[]
}

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data).toString('utf8')
}

const VALID_CHOICES: ConflictChoice[] = ['queue', 'merge', 'replace']

/**
 * `@小柯` (the butler's product-wide display name) addresses the butler
 * exactly like `@agent` / `@butler` — same target, just spelled with the name
 * everyone actually sees on its messages. Built from `AGENT_SENDER_NAME`
 * rather than hardcoded so a future rename stays in one place (protocol.ts).
 */
const AGENT_NAME_MENTION = `@${AGENT_SENDER_NAME}`

/**
 * Strips a leading `@agent` / `@butler` / `@小柯` from a threaded message.
 * Inside a task thread the addressee is already unambiguous, but people type
 * the mention out of habit and it should not end up in the instruction.
 */
function stripMention(text: string): string {
  const lower = text.toLowerCase()
  for (const mention of [BUTLER_MENTION, AGENT_MENTION, AGENT_NAME_MENTION]) {
    if (lower.startsWith(mention.toLowerCase())) return text.slice(mention.length).trim()
  }
  return text
}

/**
 * 路线 1 · workbench 免 @ 直达: strips a leading `@<name>` / `@agent` /
 * `@butler` / `@小柯` when present, otherwise returns the text unchanged. A
 * workbench room has exactly one colleague, so whether the human typed the
 * mention out of habit or not, the instruction content must come out
 * identical — there is nobody else it could have been addressed to.
 */
function stripWorkbenchMention(trimmed: string, roster: { id: string; name: string }[]): string {
  if (!trimmed.startsWith('@')) return trimmed
  const addressed = roster.length > 0 ? resolveAgentAddress(trimmed, roster) : null
  if (addressed) return addressed.prompt
  return stripMention(trimmed)
}

// ===========================================================================
// Addressing: `@<agent name>`
// ===========================================================================
//
// Agent names are chosen by humans, so they are messy: they contain spaces
// (「文档专员 小王」), they contain CJK with no word boundaries at all
// (「@小王帮我改一下」), one can be a prefix of another (小王 / 小王二), and
// people type inconsistent whitespace. Three rules cover all of it:
//
//   1. Match case-insensitively, and let one run of whitespace in the name
//      match any run of whitespace in the text — so 「文档专员  小王」finds
//      「文档专员 小王」.
//   2. Require NO delimiter after the name. CJK has no spaces, so demanding one
//      would break the most common way people actually type.
//   3. Because of (2), try the LONGEST name first. That is what makes
//      「@小王二…」resolve to 小王二 rather than to 小王 with a stray 二 in the
//      instruction — the failure mode this rule exists to prevent.
//
// Rule 3 is why this is a scan over the roster rather than a regex.

/**
 * How many characters of `text` the name consumes, or null if it doesn't match
 * at position 0. Comparison is case-folded and whitespace-elastic.
 */
export function matchNamePrefix(text: string, name: string): number | null {
  const haystack = text.toLowerCase()
  const needle = name.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!needle) return null

  let i = 0
  let j = 0
  while (j < needle.length) {
    if (needle[j] === ' ') {
      if (i >= haystack.length || !/\s/.test(haystack[i] as string)) return null
      while (j < needle.length && needle[j] === ' ') j++
      while (i < haystack.length && /\s/.test(haystack[i] as string)) i++
      continue
    }
    if (i >= haystack.length || haystack[i] !== needle[j]) return null
    i++
    j++
  }
  return i
}

export interface AgentAddress {
  agentMemberId: string
  agentName: string
  /** The instruction with the `@name` removed. */
  prompt: string
}

/**
 * Resolves a leading `@<agent name>` against a room's active roster, longest
 * name first. `text` must already be trimmed and start with '@'.
 */
export function resolveAgentAddress(
  text: string,
  roster: { id: string; name: string }[],
): AgentAddress | null {
  const afterAt = text.slice(1)
  const byLongest = [...roster].sort((a, b) => b.name.trim().length - a.name.trim().length)
  for (const agent of byLongest) {
    const consumed = matchNamePrefix(afterAt, agent.name)
    if (consumed === null) continue
    return {
      agentMemberId: agent.id,
      agentName: agent.name,
      prompt: afterAt.slice(consumed).trim(),
    }
  }
  return null
}

export function createWsHub(server: HttpServer, deps: WsHubDeps): WsHub {
  const {
    db,
    onAgentMention,
    onAgentMessage,
    listActiveAgents,
    onButlerMention,
    onThreadMessage,
    onCancelTask,
    onResolveConflict,
    onResolveCapability,
    onResolveApproval,
    listRoomTasks,
  } = deps
  const wss = new WebSocketServer({ server, path: '/ws' })

  const states = new Map<WebSocket, SocketState>()
  const connectionsByRoom = new Map<string, Set<WebSocket>>()

  function send(ws: WebSocket, frame: ServerFrame) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(frame))
    }
  }

  function broadcastToRoom(roomId: string, frame: ServerFrame) {
    const sockets = connectionsByRoom.get(roomId)
    if (!sockets) return
    for (const ws of sockets) send(ws, frame)
  }

  function roomPresence(roomId: string): User[] {
    const sockets = connectionsByRoom.get(roomId)
    if (!sockets) return []
    const byId = new Map<string, User>()
    for (const ws of sockets) {
      const user = states.get(ws)?.user
      if (user) byId.set(user.id, user)
    }
    return [...byId.values()]
  }

  function broadcastPresence(roomId: string) {
    broadcastToRoom(roomId, { type: 'presence', roomId, users: roomPresence(roomId) })
  }

  // --- room-list previews (per-user sidebar state) --------------------------
  //
  // `room_preview` is a PER-CONNECTION frame, never a room broadcast: the meta
  // it carries (unread count, mention flag) is one user's view. It also must
  // reach members who are NOT currently joined to the room's socket set — the
  // whole point of the sidebar is telling you about rooms you are not looking
  // at — so recipients are found by user id across ALL live sockets, not via
  // connectionsByRoom.

  /** Every live socket authenticated as `userId`, across all rooms. */
  function socketsOfUser(userId: string): WebSocket[] {
    const sockets: WebSocket[] = []
    for (const [ws, state] of states) {
      if (state.user?.id === userId) sockets.push(ws)
    }
    return sockets
  }

  /** Computes `userId`'s meta for the room once and sends it to all their sockets. */
  function sendPreviewToUser(roomId: string, userId: string) {
    const sockets = socketsOfUser(userId)
    if (sockets.length === 0) return
    const meta = db.getRoomListMeta(roomId, userId)
    for (const ws of sockets) send(ws, { type: 'room_preview', roomId, meta })
  }

  /**
   * Pushes a fresh `room_preview` to every ONLINE member of the room, each one
   * computed from that member's own read state. Called whenever the room's
   * digest or anyone's unread state may have changed: a new message (any
   * kind), a recall. `mark_read` instead targets just the one user via
   * sendPreviewToUser.
   */
  function pushRoomPreviews(roomId: string) {
    const room = db.getRoomById(roomId)
    if (!room) return
    const members = new Set(room.memberIds)
    const onlineMemberIds = new Set<string>()
    for (const state of states.values()) {
      const id = state.user?.id
      if (id && members.has(id)) onlineMemberIds.add(id)
    }
    for (const userId of onlineMemberIds) sendPreviewToUser(roomId, userId)
  }

  function addToRoom(ws: WebSocket, roomId: string) {
    let set = connectionsByRoom.get(roomId)
    if (!set) {
      set = new Set()
      connectionsByRoom.set(roomId, set)
    }
    set.add(ws)
    states.get(ws)?.rooms.add(roomId)
  }

  function removeFromRoom(ws: WebSocket, roomId: string) {
    connectionsByRoom.get(roomId)?.delete(ws)
    states.get(ws)?.rooms.delete(roomId)
  }

  function handleFrame(ws: WebSocket, frame: ClientFrame) {
    const state = states.get(ws)
    if (!state) return

    switch (frame.type) {
      case 'auth': {
        const user = db.getUserByToken(frame.token)
        if (!user) {
          send(ws, { type: 'error', error: 'Invalid token' })
          return
        }
        state.user = user
        send(ws, { type: 'authed', user })
        return
      }

      case 'join_room': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Membership is enforced here too, not just on REST: without this a
        // non-member could open the room's socket, read its history and steer
        // its agents. Non-members get the same message as a missing room so the
        // reply never confirms the room exists.
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        addToRoom(ws, frame.roomId)
        const messages = db.listRecentMessages(frame.roomId, 200)
        const events = db.listAgentEvents(frame.roomId)
        // Where THIS user had read up to before joining (null = never read):
        // the client anchors the «以下是新消息» divider on the first message
        // after it. Read BEFORE any mark_read this visit will send.
        const lastReadMessageId = db.getLastReadMessageId(frame.roomId, state.user.id)
        send(ws, { type: 'room_history', roomId: frame.roomId, messages, events, lastReadMessageId })
        // A joiner needs the live task list up front: the event log alone can't
        // say which of the room's agents are still working right now.
        if (listRoomTasks) {
          send(ws, { type: 'room_tasks', roomId: frame.roomId, tasks: listRoomTasks(frame.roomId) })
        }
        broadcastPresence(frame.roomId)
        return
      }

      case 'leave_room': {
        removeFromRoom(ws, frame.roomId)
        broadcastPresence(frame.roomId)
        return
      }

      case 'send_message': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Membership is enforced here too, not just on REST: without this a
        // non-member could open the room's socket, read its history and steer
        // its agents. Non-members get the same message as a missing room so the
        // reply never confirms the room exists.
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        const text = frame.text
        if (!text || !text.trim()) return

        // 引用回复 (Wave A1): resolve BEFORE any insert/broadcast, so a
        // rejected quote never touches the db (protocol.ts ChatMessage.
        // replyTo: "不存在/跨房→error 帧不落库"). db.getMessageById() is
        // already room-scoped, so a replyToMessageId from another room comes
        // back `null` here exactly like a bogus id — same opaque error, same
        // "no leak of whether it exists elsewhere" as recall_message/mark_read
        // above. A reply to an already-recalled message is refused too (微信
        // semantics: something withdrawn can no longer be quoted) — but a
        // reply already sent before the ORIGINAL got recalled keeps its
        // snapshot as-is; that is enforced simply by never re-deriving it
        // (see buildReplyDigest's doc comment).
        let replyTo: NonNullable<ChatMessage['replyTo']> | undefined
        if (frame.replyToMessageId) {
          const original = db.getMessageById(frame.roomId, frame.replyToMessageId)
          if (!original) {
            send(ws, { type: 'error', error: '引用的消息不存在。' })
            return
          }
          if (original.recalledAt !== undefined) {
            send(ws, { type: 'error', error: '引用的消息已经撤回，无法引用。' })
            return
          }
          replyTo = {
            messageId: original.id,
            senderName: original.senderName,
            digest: buildReplyDigest(original),
          }
        }

        // Defensive: a client that sends without join_room still needs to
        // receive its own broadcast.
        addToRoom(ws, frame.roomId)

        // Send receipt: the client's opaque id is echoed on the broadcast so
        // the sender's optimistic bubble can flip to "sent". Not persisted —
        // history replay has no pending bubble to match. Length-capped so a
        // hostile client can't inflate every member's broadcast.
        const clientMsgId =
          typeof frame.clientMsgId === 'string' && frame.clientMsgId.length > 0
            ? frame.clientMsgId.slice(0, 200)
            : undefined

        // 结构化提及 (Wave B): the field's mere PRESENCE on the outgoing
        // message is what flips a reader's judgment from the legacy
        // substring scan to structured-only (see db.ts's ensureColumn +
        // getRoomListMeta comments) — so this is built only when the client
        // actually sent a `mentions` object, never synthesized. `userIds` is
        // validated against `room.memberIds`, which is the room's HUMAN
        // member list (agents live in a separate roster, never in
        // room_members) — an id outside it is silently dropped rather than
        // erroring, per spec ("越界的静默剔除"). `all` is normalized to a
        // bare `true`/absent so a client-sent `false` never gets persisted
        // as a truthy-looking key.
        let mentions: NonNullable<ChatMessage['mentions']> | undefined
        if (frame.mentions && typeof frame.mentions === 'object') {
          const memberSet = new Set(room.memberIds)
          const rawIds = Array.isArray(frame.mentions.userIds) ? frame.mentions.userIds : []
          const validIds = [
            ...new Set(rawIds.filter((id): id is string => typeof id === 'string' && memberSet.has(id))),
          ]
          const all = frame.mentions.all === true
          mentions = {}
          if (validIds.length > 0) mentions.userIds = validIds
          if (all) mentions.all = true
        }

        const message: ChatMessage = {
          id: nanoid(),
          roomId: frame.roomId,
          kind: 'user',
          senderId: state.user.id,
          senderName: state.user.name,
          text,
          createdAt: Date.now(),
          ...(clientMsgId ? { clientMsgId } : {}),
          ...(frame.threadId ? { threadId: frame.threadId, taskId: frame.threadId } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(mentions ? { mentions } : {}),
        }
        db.insertMessage(message)
        // One's own message is read the moment it is sent — advancing the
        // cursor here (BEFORE previews are computed) is what keeps a user's
        // own messages from bumping their own unread count. It also folds in
        // everything earlier in the room, which is exactly WeChat's behavior:
        // you cannot speak into a conversation you haven't seen.
        db.advanceReadState(frame.roomId, state.user.id, message.id)
        broadcastToRoom(frame.roomId, { type: 'message', message })
        pushRoomPreviews(frame.roomId)

        // Defensive: agent/butler replies are broadcast directly via
        // broadcastMessage() and never flow back through this handler, so
        // senderId here is always a real connected user's — never
        // AGENT_SENDER_ID. The check is kept explicit anyway so a mention
        // never fires off of the agent's own output, even if that invariant
        // changes later.
        const isFromAgent = message.senderId === AGENT_SENDER_ID
        if (isFromAgent) return

        // 成员私聊 (protocol.ts Room.kind 'dm'): no agent, no butler, ever.
        // The plain message above is the entire IM mechanism a dm room gets —
        // stop here before any dispatch path. This matters beyond the
        // `frame.agentMemberId` case (which self-defends: the manager refuses
        // an agent whose `roomId` doesn't match) because the bare `@agent` /
        // `@butler` mention below does NOT depend on the room having any
        // roster — in an ordinary group room that is exactly how its FIRST
        // colleague gets hired. Left unguarded, typing `@agent` into a dm
        // would silently hire a colleague and start a real (billable) task,
        // which is the one thing the dm contract promises can never happen.
        if (room.kind === 'dm') return

        const trimmed = text.trim()

        // An explicit agentMemberId is the UI saying "send this to THAT
        // colleague". It outranks everything, and the text is NOT parsed: the
        // addressee is already decided, so a `@somebody` inside the message is
        // part of what the user wants to say, not a routing instruction.
        if (frame.agentMemberId) {
          const prompt = trimmed
          if (!prompt) return
          const delivered =
            onAgentMessage?.(frame.roomId, frame.agentMemberId, prompt, state.user, message.id) ?? false
          if (!delivered) {
            send(ws, { type: 'error', error: '该 agent 不存在或已归档，无法接受新任务。' })
          }
          return
        }

        // A threadId addresses an existing task's agent. That takes precedence
        // over any mention in the text: inside a thread you are talking to that
        // task, and typing `@agent` must not fork a second one.
        if (frame.threadId) {
          const prompt = stripMention(trimmed)
          if (!prompt) return
          const delivered = onThreadMessage?.(frame.roomId, frame.threadId, prompt, state.user) ?? false
          if (!delivered) {
            send(ws, { type: 'error', error: '该任务已不存在，无法继续对话。' })
          }
          return
        }

        // 路线 1 · workbench 免 @ 直达 (用户原话："工作台里不需要艾特，发消息 agent
        // 就响应，因为不是群聊"): a workbench room has exactly one bound colleague
        // (`room.boundAgentMemberId`), so ANY plain message the human sends is
        // unambiguously addressed to them — there is no roster to guess from and
        // no butler to route through (workbench 无小柯). `@` stays cosmetically
        // accepted (people type it out of habit and it's the protocol-frozen
        // spelling for the other room kinds) but does not change where the
        // message goes or what it does; stripWorkbenchMention only trims it off
        // the prompt text. No task running -> dispatch fresh (same manager entry
        // `onAgentMessage`/`startTaskForAgent` the roster path already uses).
        // A task already running/queued for the bound colleague -> route into
        // THAT task's thread via `onThreadMessage`, which is what gives a
        // running task the S1 directMerge steer (manager.ts `sendToThread`)
        // instead of colliding into `startTask`'s conflict-prompt path — a
        // workbench never shows a conflict_prompt (see protocol.ts).
        if (room.kind === 'workbench') {
          const boundAgentMemberId = room.boundAgentMemberId
          if (!boundAgentMemberId) return
          const roster = listActiveAgents?.(frame.roomId) ?? []
          const prompt = stripWorkbenchMention(trimmed, roster)
          if (!prompt) return
          const tasks = listRoomTasks?.(frame.roomId) ?? []
          const inFlight = tasks.find(
            (t) => t.agentMemberId === boundAgentMemberId && (t.status === 'running' || t.status === 'queued'),
          )
          if (inFlight) {
            const delivered = onThreadMessage?.(frame.roomId, inFlight.taskId, prompt, state.user) ?? false
            if (!delivered) {
              send(ws, { type: 'error', error: '任务已结束，请重新发一条开始新任务。' })
            }
            return
          }
          const delivered =
            onAgentMessage?.(frame.roomId, boundAgentMemberId, prompt, state.user, message.id) ?? false
          if (!delivered) {
            send(ws, { type: 'error', error: '同事暂时无法接活，请稍后再试。' })
          }
          return
        }

        if (!trimmed.startsWith('@')) return

        // A NAMED colleague wins over the generic mentions. Checked first on
        // purpose: an agent actually called 「agent助手」must resolve to that
        // colleague rather than to `@agent` with 「助手」left in the prompt.
        const roster = listActiveAgents?.(frame.roomId) ?? []
        const addressed = roster.length > 0 ? resolveAgentAddress(trimmed, roster) : null
        if (addressed) {
          if (!addressed.prompt) return
          const delivered =
            onAgentMessage?.(
              frame.roomId,
              addressed.agentMemberId,
              addressed.prompt,
              state.user,
              message.id,
            ) ?? false
          if (!delivered) {
            send(ws, {
              type: 'error',
              error: `「${addressed.agentName}」目前无法接活（可能刚被归档），请换一位同事。`,
            })
          }
          return
        }

        // `@agent` and `@butler` are ONE path.
        //
        // They used to differ: `@agent` guessed a colleague from the roster and
        // `@butler` classified and assigned. There is no difference to preserve
        // any more — users always talk to the butler and the butler arranges
        // everything. Both spellings survive only because both constants are in
        // the frozen protocol and people already type both.
        //
        // Both callbacks are still invoked-by-preference rather than merged into
        // one, because index.ts (owned by another workstream) wires them
        // separately; on the manager side `startTask` simply delegates to
        // `startViaButler`, so either wiring lands in the same place.
        const lower = trimmed.toLowerCase()
        const mention = [BUTLER_MENTION, AGENT_MENTION, AGENT_NAME_MENTION].find((m) =>
          lower.startsWith(m.toLowerCase()),
        )
        if (mention) {
          const prompt = trimmed.slice(mention.length).trim()
          if (!prompt) return
          if (onButlerMention) onButlerMention(frame.roomId, prompt, state.user, message.id)
          else onAgentMention(frame.roomId, prompt, state.user, message.id)
        }
        return
      }

      case 'cancel_task': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Anyone in the room may stop any task — the manager attributes it in
        // both the `task_cancelled` event and a system chat message, so the
        // audit trail rather than a permission check is what keeps it honest.
        const stopped = onCancelTask?.(frame.roomId, frame.taskId, state.user) ?? false
        if (!stopped) {
          send(ws, { type: 'error', error: '该任务已经结束或不存在。' })
        }
        return
      }

      case 'resolve_conflict': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        if (!VALID_CHOICES.includes(frame.choice)) {
          send(ws, { type: 'error', error: 'Invalid conflict choice' })
          return
        }
        const resolved = onResolveConflict?.(frame.promptId, frame.choice, state.user) ?? false
        if (!resolved) {
          // Almost always a race with the 15s default — the room already saw a
          // `conflict_resolved` for it.
          send(ws, { type: 'error', error: '该冲突已被处理或已超时自动排队。' })
        }
        return
      }

      case 'resolve_capability': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        if (typeof frame.accept !== 'boolean') {
          send(ws, { type: 'error', error: 'Invalid capability answer' })
          return
        }
        const resolved = onResolveCapability?.(frame.promptId, frame.accept, state.user) ?? false
        if (!resolved) {
          // One message covers "settled / expired / not addressed to you" so
          // the reply never confirms whether a prompt id exists.
          send(ws, { type: 'error', error: '该询问已被处理、已超时，或这个问题不是问你的。' })
        }
        return
      }

      case 'resolve_approval': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        if (frame.decision !== 'accept' && frame.decision !== 'reject') {
          send(ws, { type: 'error', error: 'Invalid approval decision' })
          return
        }
        const resolved = onResolveApproval?.(frame.approvalId, frame.decision, state.user) ?? false
        if (!resolved) {
          // Same opacity as resolve_capability: "unknown / already resolved /
          // not addressed to you" all collapse to one message (protocol.ts:
          // resolve_approval is idempotent, a second resolve is an error).
          send(ws, { type: 'error', error: '该审批已被处理，或这个请求不是问你的。' })
        }
        return
      }

      case 'recall_message': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Same membership-or-404 opacity as join/send.
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        const message = db.getMessageById(frame.roomId, frame.messageId)
        if (!message) {
          send(ws, { type: 'error', error: '消息不存在，无法撤回。' })
          return
        }
        if (message.senderId !== state.user.id) {
          send(ws, { type: 'error', error: '只能撤回自己发送的消息。' })
          return
        }
        if (message.recalledAt !== undefined) {
          send(ws, { type: 'error', error: '该消息已经撤回过了。' })
          return
        }
        // Server-authoritative clock, checked against the message's own
        // createdAt (also server-stamped) — client clock drift can't widen
        // the window.
        const recalledAt = Date.now()
        if (recalledAt - message.createdAt > RECALL_WINDOW_MS) {
          send(ws, { type: 'error', error: '超过 2 分钟的消息不能撤回了。' })
          return
        }
        if (!db.recallMessage(frame.roomId, frame.messageId, recalledAt)) {
          // Raced with another tab of the same user; the room already saw it.
          send(ws, { type: 'error', error: '该消息已经撤回过了。' })
          return
        }
        // The original text must not stay findable through search while the
        // lazy index refresh catches up. (Recalling a FILE message deliberately
        // does NOT touch the file itself — the shared folder is the source of
        // truth for files; only the announcement is withdrawn.)
        removeMessageFromIndex(db, frame.roomId, frame.messageId)
        // 表情回应 (Wave A2): a recalled message's reactions go with it
        // (protocol.ts: "撤回消息时顺带清掉它的 reactions"). Broadcast the
        // empty aggregation unconditionally — cheap, idempotent, and it is
        // what makes any client that had a stale reaction bubble on screen
        // converge to "no reactions" the same tick as the recall itself.
        db.clearReactionsForMessage(frame.messageId)
        // Whole-room broadcast, recaller included — everyone replaces the
        // message in place with the system line.
        broadcastToRoom(frame.roomId, {
          type: 'message_recalled',
          roomId: frame.roomId,
          messageId: frame.messageId,
          senderId: message.senderId,
          senderName: message.senderName,
          recalledAt,
        })
        broadcastToRoom(frame.roomId, {
          type: 'message_reactions',
          roomId: frame.roomId,
          messageId: frame.messageId,
          reactions: [],
        })
        // The sidebar digest may have been this message; unread mentions may
        // have vanished with it. Recompute per member.
        pushRoomPreviews(frame.roomId)
        return
      }

      case 'edit_message': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Same membership-or-404 opacity as join/send/recall.
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        const message = db.getMessageById(frame.roomId, frame.messageId)
        if (!message) {
          send(ws, { type: 'error', error: '消息不存在，无法编辑。' })
          return
        }
        if (message.senderId !== state.user.id) {
          send(ws, { type: 'error', error: '只能编辑自己发送的消息。' })
          return
        }
        // getMessageById() already blanks a recalled message's content, but
        // the explicit check gives a precise error instead of falling
        // through to "编辑后的内容不能为空" on the now-empty text.
        if (message.recalledAt !== undefined) {
          send(ws, { type: 'error', error: '该消息已经撤回，无法编辑。' })
          return
        }
        // 纯文本消息 only — a file announcement or a forwarded bundle has no
        // freeform text of its own to replace (protocol.ts ChatMessage.
        // editedAt: "仅纯文本消息（file/forward/已撤回不可编辑）").
        if (message.file || message.forward) {
          send(ws, { type: 'error', error: '文件或转发消息不能编辑文本。' })
          return
        }
        // Server-authoritative clock against the message's own (also
        // server-stamped) createdAt — same anti-drift reasoning as
        // recall_message's RECALL_WINDOW_MS check above, just a longer
        // window (EDIT_WINDOW_MS, see protocol.ts).
        const editedAt = Date.now()
        if (editedAt - message.createdAt > EDIT_WINDOW_MS) {
          send(ws, { type: 'error', error: '超过 15 分钟的消息不能编辑了。' })
          return
        }
        // Same non-blank check as send_message (trim to validate, store the
        // raw frame text — leading/trailing whitespace inside a message is
        // content, not padding).
        const text = frame.text
        if (!text || !text.trim()) {
          send(ws, { type: 'error', error: '编辑后的内容不能为空。' })
          return
        }
        if (!db.editMessage(frame.roomId, frame.messageId, text, editedAt)) {
          // Raced with a recall (or another edit racing the same window
          // check) between the reads above and this write.
          send(ws, { type: 'error', error: '编辑失败，请重试。' })
          return
        }
        // Keep the search index from serving the pre-edit wording (or
        // missing the new one) until its next lazy per-room refresh — same
        // "close the staleness window immediately" move recall_message makes
        // via removeMessageFromIndex above. Reactions and this message's OWN
        // replyTo (its quote of an EARLIER message) are untouched by design:
        // an edit only ever changes `text`/`edited_at`. Other messages that
        // quote THIS one keep their frozen replyTo snapshot exactly as
        // recall already establishes — nothing here re-derives it, so it
        // simply never sees the new text (protocol.ts: 快照语义与撤回一致).
        updateMessageInIndex(db, frame.roomId, frame.messageId, message.senderName, text, message.createdAt)
        broadcastToRoom(frame.roomId, {
          type: 'message_edited',
          roomId: frame.roomId,
          messageId: frame.messageId,
          text,
          editedAt,
        })
        // The sidebar digest may have been this message (room_preview's
        // lastMessage) — recompute per member, same as recall_message.
        pushRoomPreviews(frame.roomId)
        return
      }

      case 'mark_read': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        // Forward-only by design; an older-than-cursor or unknown id is a
        // silent no-op (a slow tab must not rewind a faster one). The fresh
        // preview is sent regardless so every tab of this user converges,
        // including the one whose no-op mark_read this was.
        db.advanceReadState(frame.roomId, state.user.id, frame.messageId)
        sendPreviewToUser(frame.roomId, state.user.id)
        return
      }

      case 'react_message': {
        if (!state.user) {
          send(ws, { type: 'error', error: 'Not authenticated' })
          return
        }
        // Runtime guard: `frame.emoji` is typed ReactionEmoji at compile time,
        // but this frame came off the wire as parsed JSON — a hostile or
        // stale client can send any string. REACTION_EMOJIS is the protocol's
        // exported source of truth (imported, not copied — see AGENT_BRIEF's
        // "协议不许改" plus the task's explicit "import 它别复制").
        if (!(REACTION_EMOJIS as readonly string[]).includes(frame.emoji)) {
          send(ws, { type: 'error', error: '不支持的表情。' })
          return
        }
        // Same membership-or-404 opacity as every other room-scoped frame.
        const room = db.getRoomById(frame.roomId)
        if (!room || !db.isRoomMember(frame.roomId, state.user.id)) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        const message = db.getMessageById(frame.roomId, frame.messageId)
        if (!message) {
          send(ws, { type: 'error', error: '消息不存在，无法回应。' })
          return
        }
        if (message.recalledAt !== undefined) {
          send(ws, { type: 'error', error: '该消息已经撤回，无法回应。' })
          return
        }
        // Toggle semantics (protocol.ts react_message doc): same emoji again
        // = cancel (DELETE); a different emoji = replace (UPDATE via the
        // upsert in setReaction). The PRIMARY KEY (message_id, user_id) on
        // message_reactions is what guarantees "一人一条消息最多一个" even if
        // this read-then-write ever raced with itself.
        const existing = db.getReaction(frame.messageId, state.user.id)
        if (existing === frame.emoji) {
          db.removeReaction(frame.messageId, state.user.id)
        } else {
          db.setReaction(frame.messageId, state.user.id, frame.emoji)
        }
        // Full aggregation, whole room — never an incremental delta (protocol.
        // ts: "该消息的**全量**聚合，不发增量").
        broadcastToRoom(frame.roomId, {
          type: 'message_reactions',
          roomId: frame.roomId,
          messageId: frame.messageId,
          reactions: db.getReactionsForMessage(frame.messageId),
        })
        return
      }
    }
  }

  wss.on('connection', (ws: WebSocket) => {
    states.set(ws, { user: null, rooms: new Set() })

    ws.on('message', (data: RawData) => {
      let frame: ClientFrame
      try {
        frame = JSON.parse(rawDataToString(data))
      } catch {
        send(ws, { type: 'error', error: 'Invalid JSON frame' })
        return
      }
      try {
        handleFrame(ws, frame)
      } catch (err) {
        console.error('[ws] error handling frame:', err)
        send(ws, { type: 'error', error: 'Internal error' })
      }
    })

    ws.on('close', () => {
      const state = states.get(ws)
      if (state) {
        const rooms = [...state.rooms]
        for (const roomId of rooms) {
          connectionsByRoom.get(roomId)?.delete(ws)
        }
        states.delete(ws)
        for (const roomId of rooms) broadcastPresence(roomId)
      }
    })
  })

  return {
    broadcastEvent(roomId, event) {
      broadcastToRoom(roomId, { type: 'agent_event', event })
    },
    broadcastMessage(roomId, message) {
      broadcastToRoom(roomId, { type: 'message', message })
      // Every message changes the room's digest and most members' unread
      // counts. Doing it HERE covers every external message source at once —
      // agent replies (manager), the room welcome, file-upload messages and
      // forwards (routes.ts). REST paths that insert AS a user advance that
      // user's read cursor before calling this, so their own send never counts
      // against them.
      pushRoomPreviews(roomId)
    },
    broadcastTaskUpdate(task) {
      broadcastToRoom(task.roomId, { type: 'task_update', task })
    },
    broadcastRoomTasks(roomId, tasks) {
      broadcastToRoom(roomId, { type: 'room_tasks', roomId, tasks })
    },
    refreshUserPresence(userId) {
      const fresh = db.getUserById(userId)
      if (!fresh) return
      const roomsToRefresh = new Set<string>()
      for (const state of states.values()) {
        if (state.user?.id !== userId) continue
        state.user = fresh
        for (const roomId of state.rooms) roomsToRefresh.add(roomId)
      }
      for (const roomId of roomsToRefresh) broadcastPresence(roomId)
    },
    sendRoomUpsert(userId, roomId) {
      const room = db.getRoomById(roomId)
      if (!room || !db.isRoomMember(roomId, userId)) return
      const sockets = socketsOfUser(userId)
      if (sockets.length === 0) return
      // getRoomById's return carries the internal sessionId — strip it; the
      // frame must carry exactly Room + this user's meta.
      const { sessionId: _sessionId, ...publicRoom } = room
      const meta = db.getRoomListMeta(roomId, userId)
      const frame: ServerFrame = { type: 'room_upsert', room: { ...publicRoom, ...meta } }
      for (const ws of sockets) send(ws, frame)
    },
    closeUserSockets(userId) {
      // The 'close' listener registered in wss.on('connection') above does the
      // actual cleanup (states/connectionsByRoom/presence) — closing the
      // socket here is enough to trigger it, no need to duplicate that logic.
      for (const ws of socketsOfUser(userId)) ws.close(4001, 'account removed')
    },
    broadcastAnnouncement(announcement) {
      // Every authenticated socket, not just ones sitting in a room right
      // now — a site-wide banner must reach a connection that is only ever
      // idle on the sidebar. Unauthenticated sockets (mid-handshake) have
      // nothing to render it against, so they're skipped rather than erroring.
      for (const [ws, state] of states) {
        if (state.user) send(ws, { type: 'announcement', announcement })
      }
    },
    broadcastItemDelta(roomId, taskId, itemId, delta) {
      broadcastToRoom(roomId, { type: 'item_delta', roomId, taskId, itemId, delta })
    },
  }
}
