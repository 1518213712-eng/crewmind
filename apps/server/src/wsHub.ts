import type { Server as HttpServer } from 'node:http'
import { nanoid } from 'nanoid'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { AGENT_MENTION, AGENT_SENDER_ID, AGENT_SENDER_NAME, BUTLER_MENTION } from '../../../packages/shared/src/protocol'
import type {
  AgentEvent,
  ChatMessage,
  ClientFrame,
  ConflictChoice,
  ServerFrame,
  TaskSummary,
  User,
} from '../../../packages/shared/src/protocol'
import type { Db } from './db'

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
        send(ws, { type: 'room_history', roomId: frame.roomId, messages, events })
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

        // Defensive: a client that sends without join_room still needs to
        // receive its own broadcast.
        addToRoom(ws, frame.roomId)

        const message: ChatMessage = {
          id: nanoid(),
          roomId: frame.roomId,
          kind: 'user',
          senderId: state.user.id,
          senderName: state.user.name,
          text,
          createdAt: Date.now(),
          ...(frame.threadId ? { threadId: frame.threadId, taskId: frame.threadId } : {}),
        }
        db.insertMessage(message)
        broadcastToRoom(frame.roomId, { type: 'message', message })

        // Defensive: agent/butler replies are broadcast directly via
        // broadcastMessage() and never flow back through this handler, so
        // senderId here is always a real connected user's — never
        // AGENT_SENDER_ID. The check is kept explicit anyway so a mention
        // never fires off of the agent's own output, even if that invariant
        // changes later.
        const isFromAgent = message.senderId === AGENT_SENDER_ID
        if (isFromAgent) return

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
  }
}
