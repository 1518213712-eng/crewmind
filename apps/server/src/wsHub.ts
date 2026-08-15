import type { Server as HttpServer } from 'node:http'
import { nanoid } from 'nanoid'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { AGENT_MENTION } from '../../../packages/shared/src/protocol'
import type { AgentEvent, ChatMessage, ClientFrame, ServerFrame, User } from '../../../packages/shared/src/protocol'
import type { Db } from './db'

interface SocketState {
  user: User | null
  rooms: Set<string>
}

export interface WsHub {
  broadcastEvent(roomId: string, event: AgentEvent): void
  broadcastMessage(roomId: string, message: ChatMessage): void
}

export interface WsHubDeps {
  db: Db
  /** Called when a chat message starts with the agent mention; `prompt` is the remainder. */
  onAgentMention: (roomId: string, prompt: string, requestedBy: User) => void
}

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data).toString('utf8')
}

export function createWsHub(server: HttpServer, deps: WsHubDeps): WsHub {
  const { db, onAgentMention } = deps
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
        const room = db.getRoomById(frame.roomId)
        if (!room) {
          send(ws, { type: 'error', error: 'Room not found' })
          return
        }
        addToRoom(ws, frame.roomId)
        const messages = db.listRecentMessages(frame.roomId, 200)
        const events = db.listAgentEvents(frame.roomId)
        send(ws, { type: 'room_history', roomId: frame.roomId, messages, events })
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
        const room = db.getRoomById(frame.roomId)
        if (!room) {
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
        }
        db.insertMessage(message)
        broadcastToRoom(frame.roomId, { type: 'message', message })

        const trimmed = text.trim()
        if (trimmed.toLowerCase().startsWith(AGENT_MENTION.toLowerCase())) {
          const prompt = trimmed.slice(AGENT_MENTION.length).trim()
          if (prompt) onAgentMention(frame.roomId, prompt, state.user)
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
  }
}
