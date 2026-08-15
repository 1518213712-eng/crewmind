// WebSocket client for the Crewmind protocol. Connects to /ws (proxied to the
// server in dev), authenticates, tracks the currently joined room, and
// reconnects with exponential backoff — re-authing and re-joining afterward.

import type { ClientFrame, ConflictChoice, ServerFrame } from '@shared/protocol'

export type WsStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

const INITIAL_BACKOFF_MS = 500
const MAX_BACKOFF_MS = 15000

export class CrewmindSocket {
  private socket: WebSocket | null = null
  private token: string | null = null
  private currentRoomId: string | null = null
  private backoffMs = INITIAL_BACKOFF_MS
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private closedByUser = false
  private hasConnectedOnce = false

  onFrame: (frame: ServerFrame) => void = () => {}
  onStatus: (status: WsStatus) => void = () => {}

  connect(token: string): void {
    this.token = token
    this.closedByUser = false
    this.open()
  }

  private open(): void {
    if (!this.token) return
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${proto}://${window.location.host}/ws`
    this.onStatus(this.hasConnectedOnce ? 'reconnecting' : 'connecting')

    const socket = new WebSocket(url)
    this.socket = socket

    socket.onopen = () => {
      this.backoffMs = INITIAL_BACKOFF_MS
      this.hasConnectedOnce = true
      this.send({ type: 'auth', token: this.token! })
      if (this.currentRoomId) {
        this.send({ type: 'join_room', roomId: this.currentRoomId })
      }
      this.onStatus('open')
    }

    socket.onmessage = (ev) => {
      try {
        const frame = JSON.parse(ev.data as string) as ServerFrame
        this.onFrame(frame)
      } catch {
        // ignore malformed frames
      }
    }

    socket.onclose = () => {
      if (this.closedByUser) {
        this.onStatus('closed')
        return
      }
      this.scheduleReconnect()
    }

    socket.onerror = () => {
      socket.close()
    }
  }

  private scheduleReconnect(): void {
    this.onStatus('reconnecting')
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS)
      this.open()
    }, this.backoffMs)
  }

  joinRoom(roomId: string): void {
    this.currentRoomId = roomId
    this.send({ type: 'join_room', roomId })
  }

  leaveRoom(roomId: string): void {
    if (this.currentRoomId === roomId) this.currentRoomId = null
    this.send({ type: 'leave_room', roomId })
  }

  /** `threadId` addresses an existing task's agent; omit it to start a new task. */
  sendMessage(roomId: string, text: string, threadId?: string): void {
    this.send({ type: 'send_message', roomId, text, ...(threadId ? { threadId } : {}) })
  }

  cancelTask(roomId: string, taskId: string): void {
    this.send({ type: 'cancel_task', roomId, taskId })
  }

  resolveConflict(promptId: string, choice: ConflictChoice): void {
    this.send({ type: 'resolve_conflict', promptId, choice })
  }

  private send(frame: ClientFrame): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(frame))
    }
  }

  close(): void {
    this.closedByUser = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.socket?.close()
    this.socket = null
  }
}
