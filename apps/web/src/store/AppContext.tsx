import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import type { AgentEvent, ChatMessage, ConflictChoice, ModelChoice, Provider, Room, TaskSummary, User } from '@shared/protocol'
import * as api from '../api'
import { ApiError } from '../api'
import type { AuthUser, NewProviderInput, ProviderPatchInput, ProviderPreset, ProviderTestResult, UnreadCount } from '../api'
import { CrewmindSocket, type WsStatus } from '../ws'
import { dedupeEvents, dedupeMessages } from '../utils/timeline'
import * as notifications from '../notifications'
import { clearAuthImageCache } from '../authImage'

const STORAGE_KEY = 'crewmind_auth'

type AuthStatus = 'unauthenticated' | 'restoring' | 'authenticated'

/** A `conflict_prompt` event this client's user has been asked to resolve. */
export type ConflictPromptEvent = Extract<AgentEvent, { type: 'conflict_prompt' }>

interface RoomData {
  messages: ChatMessage[]
  events: AgentEvent[]
  presence: User[]
  historyLoaded: boolean
}

interface AppState {
  token: string | null
  user: User | null
  /** Whether the signed-in account administers this server (can issue invites). */
  isAdmin: boolean
  authStatus: AuthStatus
  wsStatus: WsStatus
  rooms: Room[]
  roomsLoaded: boolean
  currentRoomId: string | null
  roomData: Record<string, RoomData>
  /** Live task lists per room, kept in sync via room_tasks (full replace) + task_update (upsert). */
  roomTasks: Record<string, TaskSummary[]>
  /**
   * Every user this client knows about, by id — the ONLY place a display
   * avatar comes from. Messages carry `senderName` (an IM-style snapshot of
   * the name at send time) but never an avatar, so a rename/re-avatar has to
   * be picked up from a live source: seeded from GET /api/users on sign-in,
   * then kept current by every `presence` frame (the server re-broadcasts
   * presence to all of a user's rooms after PATCH /api/me — see wsHub.ts).
   */
  users: Record<string, User>
  /**
   * conflict_prompt events addressed to the current user (askedOfId === user.id)
   * that have not yet been resolved. ConflictDialog renders the earliest one.
   */
  activeConflicts: ConflictPromptEvent[]
  /**
   * How a conflict THIS user was asked about got resolved, keyed by promptId —
   * populated from `conflict_resolved` so ConflictDialog can tell the
   * difference between "I answered it" and "it timed out to the server
   * default while I was away" and say so instead of just vanishing.
   */
  resolvedConflictInfo: Record<string, { choice: ConflictChoice; resolvedBy: string | null }>
  /** Unread message counts per room, keyed by roomId. Absent = 0/unknown. */
  unreadCounts: Record<string, { unread: number; mentioned: boolean }>
  lastError: string | null
  providers: Provider[]
  providerPresets: ProviderPreset[]
  providersLoaded: boolean
  models: ModelChoice[]
  modelsLoaded: boolean
}

type Action =
  // `isAdmin` is omitted by the WebSocket `authed` frame, whose User payload is
  // the minimal protocol shape; leaving it undefined keeps the flag already
  // established by register/login/me rather than silently demoting the user.
  | { type: 'SET_AUTH'; token: string; user: User; isAdmin?: boolean }
  | { type: 'LOGOUT' }
  | { type: 'SET_WS_STATUS'; status: WsStatus }
  | { type: 'SET_ROOMS'; rooms: Room[] }
  | { type: 'ADD_ROOM'; room: Room }
  | { type: 'SELECT_ROOM'; roomId: string }
  | { type: 'PRELOAD_ROOM'; roomId: string; messages: ChatMessage[]; events: AgentEvent[] }
  | { type: 'ROOM_HISTORY'; roomId: string; messages: ChatMessage[]; events: AgentEvent[] }
  | { type: 'ADD_MESSAGE'; message: ChatMessage }
  | { type: 'ADD_EVENT'; event: AgentEvent }
  | { type: 'SET_PRESENCE'; roomId: string; users: User[] }
  /** Folds users into the id→User directory. Never removes: absent ≠ gone, just not in this frame. */
  | { type: 'MERGE_USERS'; users: User[] }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SET_PROVIDERS'; providers: Provider[]; presets: ProviderPreset[] }
  | { type: 'SET_MODELS'; models: ModelChoice[] }
  | { type: 'UPSERT_PROVIDER'; provider: Provider }
  | { type: 'REMOVE_PROVIDER'; id: string }
  | { type: 'UPDATE_ROOM'; room: Room }
  | { type: 'ROOM_UPSERT'; room: Room }
  | { type: 'ROOM_TASKS'; roomId: string; tasks: TaskSummary[] }
  | { type: 'TASK_UPDATE'; task: TaskSummary }
  | { type: 'CONFLICT_PROMPT_REMOVE'; promptId: string }
  | { type: 'CLEAR_RESOLVED_CONFLICT_INFO'; promptId: string }
  | { type: 'SET_UNREAD'; counts: Record<string, { unread: number; mentioned: boolean }> }
  | { type: 'INCREMENT_UNREAD'; roomId: string; mentioned: boolean }
  | { type: 'CLEAR_UNREAD'; roomId: string }

function emptyRoomData(): RoomData {
  return { messages: [], events: [], presence: [], historyLoaded: false }
}

function ensureRoom(state: AppState, roomId: string): Record<string, RoomData> {
  if (state.roomData[roomId]) return state.roomData
  return { ...state.roomData, [roomId]: emptyRoomData() }
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_AUTH':
      return {
        ...state,
        token: action.token,
        user: action.user,
        users: { ...state.users, [action.user.id]: action.user },
        isAdmin: action.isAdmin ?? state.isAdmin,
        authStatus: 'authenticated',
        lastError: null,
      }
    case 'LOGOUT':
      return {
        ...state,
        token: null,
        user: null,
        isAdmin: false,
        authStatus: 'unauthenticated',
        rooms: [],
        roomsLoaded: false,
        currentRoomId: null,
        roomData: {},
        roomTasks: {},
        users: {},
        activeConflicts: [],
        resolvedConflictInfo: {},
        unreadCounts: {},
        providers: [],
        providerPresets: [],
        providersLoaded: false,
        models: [],
        modelsLoaded: false,
      }
    case 'SET_WS_STATUS':
      return { ...state, wsStatus: action.status }
    case 'SET_ROOMS':
      return { ...state, rooms: action.rooms, roomsLoaded: true }
    case 'ADD_ROOM':
      return { ...state, rooms: state.rooms.some((r) => r.id === action.room.id) ? state.rooms : [...state.rooms, action.room] }
    case 'SELECT_ROOM':
      return { ...state, currentRoomId: action.roomId, roomData: ensureRoom(state, action.roomId) }
    case 'PRELOAD_ROOM': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      if (existing.historyLoaded) return { ...state, roomData }
      return {
        ...state,
        roomData: {
          ...roomData,
          [action.roomId]: {
            ...existing,
            messages: dedupeMessages([...existing.messages, ...action.messages]),
            events: dedupeEvents([...existing.events, ...action.events]),
          },
        },
      }
    }
    case 'ROOM_HISTORY': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      return {
        ...state,
        roomData: {
          ...roomData,
          [action.roomId]: {
            ...existing,
            messages: dedupeMessages(action.messages),
            events: dedupeEvents(action.events),
            historyLoaded: true,
          },
        },
      }
    }
    case 'ADD_MESSAGE': {
      const roomId = action.message.roomId
      const roomData = ensureRoom(state, roomId)
      const existing = roomData[roomId]!
      if (existing.messages.some((m) => m.id === action.message.id)) return { ...state, roomData }
      return {
        ...state,
        roomData: { ...roomData, [roomId]: { ...existing, messages: [...existing.messages, action.message] } },
      }
    }
    case 'ADD_EVENT': {
      const event = action.event
      const roomId = event.roomId
      const roomData = ensureRoom(state, roomId)
      const existing = roomData[roomId]!
      let activeConflicts = state.activeConflicts
      let resolvedConflictInfo = state.resolvedConflictInfo
      if (event.type === 'conflict_prompt') {
        // Only the person asked to decide sees the modal; dedupe on promptId
        // in case a reconnect replays room history.
        if (state.user && event.askedOfId === state.user.id && !activeConflicts.some((c) => c.promptId === event.promptId)) {
          activeConflicts = [...activeConflicts, event]
        }
      } else if (event.type === 'conflict_resolved') {
        // Only track resolution info for conflicts WE were tracking (i.e. we
        // were the one asked) — that's the only case ConflictDialog needs to
        // explain a dialog disappearing out from under the user.
        const wasOurs = activeConflicts.some((c) => c.promptId === event.promptId)
        activeConflicts = activeConflicts.filter((c) => c.promptId !== event.promptId)
        if (wasOurs) {
          resolvedConflictInfo = {
            ...resolvedConflictInfo,
            [event.promptId]: { choice: event.choice, resolvedBy: event.resolvedBy },
          }
        }
      }
      return {
        ...state,
        activeConflicts,
        resolvedConflictInfo,
        roomData: { ...roomData, [roomId]: { ...existing, events: [...existing.events, event] } },
      }
    }
    case 'SET_PRESENCE': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      // A presence frame is also the freshest name/avatar we will ever get for
      // the people in it — fold it into the directory in the same reducer pass
      // so a rename shows up everywhere at once, not just in this room.
      const users = { ...state.users }
      for (const u of action.users) users[u.id] = u
      return {
        ...state,
        users,
        roomData: { ...roomData, [action.roomId]: { ...existing, presence: action.users } },
      }
    }
    case 'MERGE_USERS': {
      const users = { ...state.users }
      for (const u of action.users) users[u.id] = u
      return { ...state, users }
    }
    case 'SET_ERROR':
      return { ...state, lastError: action.error }
    case 'SET_PROVIDERS':
      return { ...state, providers: action.providers, providerPresets: action.presets, providersLoaded: true }
    case 'SET_MODELS':
      return { ...state, models: action.models, modelsLoaded: true }
    case 'UPSERT_PROVIDER': {
      const exists = state.providers.some((p) => p.id === action.provider.id)
      return {
        ...state,
        providers: exists
          ? state.providers.map((p) => (p.id === action.provider.id ? action.provider : p))
          : [...state.providers, action.provider],
      }
    }
    case 'REMOVE_PROVIDER':
      return {
        ...state,
        providers: state.providers.filter((p) => p.id !== action.id),
        // A deleted provider is detached server-side too — clear it from any room locally.
        rooms: state.rooms.map((r) =>
          r.providerId === action.id ? { ...r, providerId: undefined, model: undefined } : r,
        ),
      }
    case 'UPDATE_ROOM':
      return { ...state, rooms: state.rooms.map((r) => (r.id === action.room.id ? action.room : r)) }
    case 'ROOM_UPSERT': {
      const exists = state.rooms.some((r) => r.id === action.room.id)
      return {
        ...state,
        rooms: exists ? state.rooms.map((r) => (r.id === action.room.id ? action.room : r)) : [...state.rooms, action.room],
      }
    }
    case 'ROOM_TASKS':
      return { ...state, roomTasks: { ...state.roomTasks, [action.roomId]: action.tasks } }
    case 'TASK_UPDATE': {
      const roomId = action.task.roomId
      const list = state.roomTasks[roomId] ?? []
      const exists = list.some((t) => t.taskId === action.task.taskId)
      const nextList = exists ? list.map((t) => (t.taskId === action.task.taskId ? action.task : t)) : [...list, action.task]
      return { ...state, roomTasks: { ...state.roomTasks, [roomId]: nextList } }
    }
    case 'CONFLICT_PROMPT_REMOVE':
      return { ...state, activeConflicts: state.activeConflicts.filter((c) => c.promptId !== action.promptId) }
    case 'CLEAR_RESOLVED_CONFLICT_INFO': {
      if (!(action.promptId in state.resolvedConflictInfo)) return state
      const next = { ...state.resolvedConflictInfo }
      delete next[action.promptId]
      return { ...state, resolvedConflictInfo: next }
    }
    case 'SET_UNREAD':
      return { ...state, unreadCounts: action.counts }
    case 'INCREMENT_UNREAD': {
      const existing = state.unreadCounts[action.roomId] ?? { unread: 0, mentioned: false }
      return {
        ...state,
        unreadCounts: {
          ...state.unreadCounts,
          [action.roomId]: { unread: existing.unread + 1, mentioned: existing.mentioned || action.mentioned },
        },
      }
    }
    case 'CLEAR_UNREAD':
      return { ...state, unreadCounts: { ...state.unreadCounts, [action.roomId]: { unread: 0, mentioned: false } } }
    default:
      return state
  }
}

interface CachedAuth {
  token: string
  user: User
  isAdmin?: boolean
}

function loadCachedAuth(): CachedAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CachedAuth
    if (!parsed?.token || !parsed?.user) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * The cached token is a hint, never an authority: `GET /api/auth/me` on
 * startup is what actually decides whether it is still a live session, since
 * session tokens now expire and can be revoked from another device.
 */
function persistAuth(token: string, user: User, isAdmin?: boolean): void {
  const cached = isAdmin === undefined ? loadCachedAuth() : null
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ token, user, isAdmin: isAdmin ?? cached?.isAdmin ?? false }),
  )
}

function clearAuth(): void {
  localStorage.removeItem(STORAGE_KEY)
}

function initialState(): AppState {
  const cached = loadCachedAuth()
  return {
    token: cached?.token ?? null,
    user: cached?.user ?? null,
    isAdmin: cached?.isAdmin ?? false,
    authStatus: cached ? 'restoring' : 'unauthenticated',
    wsStatus: 'closed',
    rooms: [],
    roomsLoaded: false,
    currentRoomId: null,
    roomData: {},
    roomTasks: {},
    users: cached?.user ? { [cached.user.id]: cached.user } : {},
    activeConflicts: [],
    resolvedConflictInfo: {},
    unreadCounts: {},
    lastError: null,
    providers: [],
    providerPresets: [],
    providersLoaded: false,
    models: [],
    modelsLoaded: false,
  }
}

interface AppActions {
  /** Signs in with an existing account. */
  login: (name: string, password: string) => Promise<void>
  /**
   * Creates an account, or claims a legacy passwordless one of the same name.
   * `inviteCode` is required unless the server is still unclaimed.
   * Resolves with true when an existing account was claimed.
   */
  register: (name: string, password: string, inviteCode?: string) => Promise<boolean>
  logout: () => void
  selectRoom: (roomId: string) => Promise<void>
  createRoom: (name: string) => Promise<Room>
  /** `threadId` addresses an existing task's agent; omit it to start a new task. */
  sendMessage: (text: string, threadId?: string) => void
  cancelTask: (taskId: string) => void
  /** Re-sends a failed/cancelled task's prompt into its own thread, reusing the same agent's context. */
  retryTask: (taskId: string) => void
  resolveConflict: (promptId: string, choice: ConflictChoice) => void
  /** Clears a conflict prompt locally without notifying the server — used when the client-side countdown expires. */
  dismissConflict: (promptId: string) => void
  /** Consumes the transient "how did this conflict resolve" note once ConflictDialog has shown it. */
  clearResolvedConflictInfo: (promptId: string) => void
  uploadFile: (file: File) => Promise<void>
  /** Rename and/or pick a preset avatar. Rejects with ApiError(409) on a name collision. */
  updateProfile: (patch: { name?: string; avatar?: string | null }) => Promise<User>
  /** Replace the avatar with an uploaded image (≤2MB, png/jpeg/webp). */
  uploadAvatar: (file: Blob) => Promise<User>
  dismissError: () => void
  currentRoomData: () => RoomData
  loadProviders: () => Promise<void>
  loadModels: () => Promise<void>
  createProvider: (input: NewProviderInput) => Promise<Provider>
  updateProvider: (id: string, patch: ProviderPatchInput) => Promise<Provider>
  deleteProvider: (id: string) => Promise<void>
  testProvider: (id: string) => Promise<ProviderTestResult>
  updateRoomModel: (roomId: string, providerId: string | null, model: string | null) => Promise<Room>
}

interface AppContextValue {
  state: AppState
  actions: AppActions
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [state, dispatch] = useReducer(reducer, undefined, initialState)
  const socketRef = useRef<CrewmindSocket | null>(null)
  const authConfirmedRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  // Lets the long-lived WS frame handler (created once per socket, not per
  // render) call the latest `actions` — e.g. to jump to a room when a
  // notification is clicked — without having to re-subscribe on every render.
  const actionsRef = useRef<AppActions | null>(null)

  /**
   * Drops local auth and returns to the login page. Called when the server
   * says our token is no longer good — expired, or revoked from another
   * device — so a dead session can't leave the app wedged on a shell that
   * fails every request.
   */
  const forceSignOut = useCallback(() => {
    clearAuth()
    // Blob URLs minted from the previous account's bearer token must not
    // survive the sign-out — they are that account's bytes.
    clearAuthImageCache()
    socketRef.current?.close()
    dispatch({ type: 'LOGOUT' })
  }, [])

  /**
   * The single funnel for failed API calls: a 401 means the session is gone
   * and is handled by signing out, anything else surfaces in the error banner.
   */
  const reportError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        forceSignOut()
        return
      }
      dispatch({ type: 'SET_ERROR', error: err instanceof Error ? err.message : String(err) })
    },
    [forceSignOut],
  )

  /**
   * Notifies only when the user isn't already looking at the room the event
   * belongs to (page hidden, or a different room open) — see notifications.ts.
   * Clicking the notification focuses the window and jumps to that room.
   */
  const notifyIfNeeded = useCallback((params: { roomId: string; title: string; body?: string; tag: string }) => {
    const cur = stateRef.current
    const pageHidden = typeof document !== 'undefined' ? document.hidden : true
    if (!notifications.shouldNotify({ pageHidden, eventRoomId: params.roomId, currentRoomId: cur.currentRoomId })) return
    notifications.notify({
      title: params.title,
      body: params.body,
      tag: params.tag,
      onClick: () => actionsRef.current?.selectRoom(params.roomId),
    })
  }, [])

  /**
   * The three notification triggers this feature owns: someone @mentioned me
   * (handled where messages are processed), my own task finishing/failing,
   * and a conflict waiting on my decision.
   */
  const maybeNotifyForEvent = useCallback(
    (event: AgentEvent) => {
      const cur = stateRef.current
      if (!cur.user || !('roomId' in event)) return
      const roomId = event.roomId

      if (event.type === 'conflict_prompt') {
        if (event.askedOfId !== cur.user.id) return
        notifyIfNeeded({ roomId, title: '有冲突等待你决定', body: event.newPrompt, tag: `conflict-${event.promptId}` })
        return
      }

      if (event.type === 'task_done' || event.type === 'task_error') {
        const task = (cur.roomTasks[roomId] ?? []).find((t) => t.taskId === event.taskId)
        if (!task || task.requestedById !== cur.user.id) return
        const ok = event.type === 'task_done' && event.ok
        notifyIfNeeded({ roomId, title: ok ? '任务完成' : '任务失败', body: task.prompt, tag: `task-${event.taskId}` })
      }
    },
    [notifyIfNeeded],
  )

  // Establish (or re-establish) the WS connection whenever we have a token.
  useEffect(() => {
    if (!state.token) return

    const socket = new CrewmindSocket()
    socketRef.current = socket
    authConfirmedRef.current = false

    socket.onStatus = (status) => {
      dispatch({ type: 'SET_WS_STATUS', status })
      if (status === 'connecting' || status === 'reconnecting') {
        authConfirmedRef.current = false
      }
    }

    socket.onFrame = (frame) => {
      switch (frame.type) {
        case 'authed':
          authConfirmedRef.current = true
          persistAuth(state.token!, frame.user)
          dispatch({ type: 'SET_AUTH', token: state.token!, user: frame.user })
          // One-time permission ask; ensurePermission() itself no-ops after a decline.
          notifications.ensurePermission()
          break
        case 'room_history':
          dispatch({ type: 'ROOM_HISTORY', roomId: frame.roomId, messages: frame.messages, events: frame.events })
          break
        case 'message': {
          dispatch({ type: 'ADD_MESSAGE', message: frame.message })
          const cur = stateRef.current
          if (cur.user && frame.message.senderId !== cur.user.id) {
            const mentioned = notifications.textMentionsUser(frame.message.text, cur.user.name)
            // Badge updates regardless of visibility — it's the room list, not a popup.
            if (frame.message.roomId !== cur.currentRoomId) {
              dispatch({ type: 'INCREMENT_UNREAD', roomId: frame.message.roomId, mentioned })
            }
            if (mentioned) {
              notifyIfNeeded({
                roomId: frame.message.roomId,
                title: `${frame.message.senderName} 提到了你`,
                body: frame.message.text,
                tag: `mention-${frame.message.roomId}`,
              })
            }
          }
          break
        }
        case 'agent_event':
          dispatch({ type: 'ADD_EVENT', event: frame.event })
          maybeNotifyForEvent(frame.event)
          break
        case 'presence':
          dispatch({ type: 'SET_PRESENCE', roomId: frame.roomId, users: frame.users })
          break
        case 'room_tasks':
          dispatch({ type: 'ROOM_TASKS', roomId: frame.roomId, tasks: frame.tasks })
          break
        case 'task_update':
          dispatch({ type: 'TASK_UPDATE', task: frame.task })
          break
        case 'room_upsert':
          dispatch({ type: 'ROOM_UPSERT', room: frame.room })
          break
        case 'error':
          if (!authConfirmedRef.current && stateRef.current.authStatus === 'restoring') {
            // The cached token was rejected by the server — bounce back to the join page.
            clearAuth()
            dispatch({ type: 'LOGOUT' })
            socket.close()
          } else {
            dispatch({ type: 'SET_ERROR', error: frame.error })
          }
          break
        default:
          break
      }
    }

    socket.connect(state.token)

    return () => {
      socket.close()
      socketRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.token])

  // Validate a token restored from localStorage before trusting it. Sessions
  // expire and can be revoked from another device, so a cached token is only a
  // candidate until /api/auth/me confirms it — and confirming it is also how
  // this device learns whether the account is an admin.
  useEffect(() => {
    if (state.authStatus !== 'restoring' || !state.token) return
    const token = state.token
    let cancelled = false
    api
      .getMe(token)
      .then(({ user }) => {
        if (cancelled) return
        // `avatar` rides along: it is part of the protocol User shape and the
        // only way this device knows what to draw before the first presence
        // frame arrives. `isAdmin` is the one field that stays out of the
        // chat-surface User (see AuthUser in api.ts).
        const me: User = { id: user.id, name: user.name, avatar: user.avatar }
        persistAuth(token, me, user.isAdmin)
        dispatch({ type: 'SET_AUTH', token, user: me, isAdmin: user.isAdmin })
      })
      .catch(() => {
        // Any failure here (401, or a server that isn't reachable) leaves the
        // stored token unusable for this run; bounce to the login page rather
        // than render a shell whose every request will fail.
        if (!cancelled) forceSignOut()
      })
    return () => {
      cancelled = true
    }
  }, [state.authStatus, state.token, forceSignOut])

  // Load the room list once authenticated.
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listRooms(state.token)
      .then(({ rooms }) => dispatch({ type: 'SET_ROOMS', rooms }))
      .catch(reportError)
  }, [state.authStatus, state.token, reportError])

  // Seed the id→User directory once authenticated. This is what lets a message
  // row draw the sender's CURRENT avatar even for people who aren't online
  // right now (presence frames only cover who's connected). Best-effort: a
  // failure just means everyone falls back to the initial-letter tile.
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listUsers(state.token)
      .then(({ users }) => dispatch({ type: 'MERGE_USERS', users }))
      .catch(() => {})
  }, [state.authStatus, state.token])

  // Load unread counts once authenticated. Per-room counts are then kept
  // live locally (incremented on inbound messages, cleared on room entry)
  // rather than re-polled.
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .getUnreadCounts(state.token)
      .then(({ counts }: { counts: UnreadCount[] }) => {
        const map: Record<string, { unread: number; mentioned: boolean }> = {}
        for (const c of counts) map[c.roomId] = { unread: c.unread, mentioned: c.mentioned }
        dispatch({ type: 'SET_UNREAD', counts: map })
      })
      .catch(() => {
        // Unread badges are a nice-to-have; a failed fetch just leaves them empty.
      })
  }, [state.authStatus, state.token])

  const applyAuth = useCallback((token: string, user: AuthUser) => {
    const me: User = { id: user.id, name: user.name, avatar: user.avatar }
    persistAuth(token, me, user.isAdmin)
    dispatch({ type: 'SET_AUTH', token, user: me, isAdmin: user.isAdmin })
  }, [])

  const login = useCallback(
    async (name: string, password: string) => {
      const trimmed = name.trim()
      if (!trimmed) throw new Error('请输入昵称')
      if (!password) throw new Error('请输入密码')
      const { token, user } = await api.login(trimmed, password)
      applyAuth(token, user)
    },
    [applyAuth],
  )

  const register = useCallback(
    async (name: string, password: string, inviteCode?: string) => {
      const trimmed = name.trim()
      if (!trimmed) throw new Error('请输入昵称')
      if (!password) throw new Error('请输入密码')
      const { token, user, claimed } = await api.register(trimmed, password, inviteCode?.trim() || undefined)
      applyAuth(token, user)
      return claimed === true
    },
    [applyAuth],
  )

  const logout = useCallback(() => {
    const token = stateRef.current.token
    // Revoke the session server-side so the token is dead everywhere, not just
    // forgotten by this browser. Fire-and-forget: the local sign-out must not
    // depend on the network, and the token is being discarded regardless.
    if (token) void api.logout(token).catch(() => {})
    clearAuth()
    clearAuthImageCache()
    socketRef.current?.close()
    dispatch({ type: 'LOGOUT' })
  }, [])

  const selectRoom = useCallback(
    async (roomId: string) => {
      dispatch({ type: 'SELECT_ROOM', roomId })
      // Entering a room reads it: clear the badge immediately (optimistic —
      // this room's messages are about to be visible) and tell the server so
      // the count stays correct across reloads/other devices.
      dispatch({ type: 'CLEAR_UNREAD', roomId })
      socketRef.current?.joinRoom(roomId)
      const token = stateRef.current.token
      if (!token) return
      try {
        const { messages, events } = await api.listMessages(token, roomId)
        dispatch({ type: 'PRELOAD_ROOM', roomId, messages, events })
      } catch (err) {
        reportError(err)
      }
      api.markRoomRead(token, roomId).catch(() => {
        // Best-effort — a failed mark-read just means the badge may reappear on next load.
      })
    },
    [reportError],
  )

  const createRoom = useCallback(async (name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const trimmed = name.trim()
    if (!trimmed) throw new Error('请输入群名称')
    const { room } = await api.createRoom(token, trimmed)
    dispatch({ type: 'ADD_ROOM', room })
    return room
  }, [])

  const sendMessage = useCallback((text: string, threadId?: string) => {
    const roomId = stateRef.current.currentRoomId
    if (!roomId) return
    const trimmed = text.trim()
    if (!trimmed) return
    socketRef.current?.sendMessage(roomId, trimmed, threadId)
  }, [])

  const cancelTask = useCallback((taskId: string) => {
    const roomId = stateRef.current.currentRoomId
    if (!roomId) return
    socketRef.current?.cancelTask(roomId, taskId)
  }, [])

  // A failed/cancelled task's thread is still a durable place to keep
  // talking to the same agent (see tasks/scheduler.ts's `sendToThread`,
  // which reopens the thread on the same session for done/error/cancelled
  // tasks) — so "retry" is just another threaded message, not a new task.
  const retryTask = useCallback(
    (taskId: string) => {
      sendMessage('刚才的任务失败了，请重试。', taskId)
    },
    [sendMessage],
  )

  const resolveConflict = useCallback((promptId: string, choice: ConflictChoice) => {
    socketRef.current?.resolveConflict(promptId, choice)
    // Optimistically close the dialog; the server's conflict_resolved echo
    // (or a fresh conflict_prompt, if resolution raced a new instruction)
    // will keep state consistent either way.
    dispatch({ type: 'CONFLICT_PROMPT_REMOVE', promptId })
  }, [])

  const clearResolvedConflictInfo = useCallback((promptId: string) => {
    dispatch({ type: 'CLEAR_RESOLVED_CONFLICT_INFO', promptId })
  }, [])

  const dismissConflict = useCallback((promptId: string) => {
    dispatch({ type: 'CONFLICT_PROMPT_REMOVE', promptId })
  }, [])

  /**
   * Uploading is now message-first: the server turns the upload into a real
   * `ChatMessage` carrying `file` and broadcasts it (see the upload route), so
   * the sender gets the same file message as everybody else, over the socket,
   * within the same tick. The old optimistic 「已上传文件「X」」 system line is
   * gone — it existed only because `file_uploaded` was an EVENT with no
   * message behind it, and keeping it now would show the same upload twice.
   */
  const uploadFile = useCallback(async (file: File) => {
    const token = stateRef.current.token
    const roomId = stateRef.current.currentRoomId
    if (!token || !roomId) return
    await api.uploadFile(token, roomId, file)
  }, [])

  /**
   * Own profile edit. The returned User is authoritative (the server may have
   * normalized the name, and an uploaded avatar comes back with a fresh `?v=`
   * cache-buster), so it replaces both `state.user` and this device's cached
   * auth blob. Everyone else learns about it from the presence frames the
   * server pushes to all of this user's rooms.
   */
  const updateProfile = useCallback(async (patch: { name?: string; avatar?: string | null }) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { user } = await api.updateProfile(token, patch)
    persistAuth(token, user)
    dispatch({ type: 'SET_AUTH', token, user })
    return user
  }, [])

  const uploadAvatar = useCallback(async (file: Blob) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { user } = await api.uploadAvatar(token, file)
    // A re-upload reuses the same path with a new `?v=`, so the old blob in
    // the image cache is dead weight, not a conflict — the new URL misses and
    // fetches fresh. Nothing to invalidate by hand.
    persistAuth(token, user)
    dispatch({ type: 'SET_AUTH', token, user })
    return user
  }, [])

  const dismissError = useCallback(() => dispatch({ type: 'SET_ERROR', error: null }), [])

  const currentRoomData = useCallback((): RoomData => {
    const roomId = stateRef.current.currentRoomId
    if (!roomId) return emptyRoomData()
    return stateRef.current.roomData[roomId] ?? emptyRoomData()
  }, [])

  const loadProviders = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { providers, presets } = await api.listProviders(token)
    dispatch({ type: 'SET_PROVIDERS', providers, presets })
  }, [])

  const loadModels = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { models } = await api.listModels(token)
    dispatch({ type: 'SET_MODELS', models })
  }, [])

  const createProviderAction = useCallback(async (input: NewProviderInput) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { provider } = await api.createProvider(token, input)
    dispatch({ type: 'UPSERT_PROVIDER', provider })
    return provider
  }, [])

  const updateProviderAction = useCallback(async (id: string, patch: ProviderPatchInput) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { provider } = await api.updateProvider(token, id, patch)
    dispatch({ type: 'UPSERT_PROVIDER', provider })
    return provider
  }, [])

  const deleteProviderAction = useCallback(async (id: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    await api.deleteProvider(token, id)
    dispatch({ type: 'REMOVE_PROVIDER', id })
  }, [])

  const testProviderAction = useCallback(async (id: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    return await api.testProviderConnection(token, id)
  }, [])

  const updateRoomModelAction = useCallback(
    async (roomId: string, providerId: string | null, model: string | null) => {
      const token = stateRef.current.token
      if (!token) throw new Error('未登录')
      const { room } = await api.updateRoomModel(token, roomId, providerId, model)
      dispatch({ type: 'UPDATE_ROOM', room })
      return room
    },
    [],
  )

  const actions = useMemo<AppActions>(
    () => ({
      login,
      register,
      logout,
      selectRoom,
      createRoom,
      sendMessage,
      cancelTask,
      retryTask,
      resolveConflict,
      dismissConflict,
      clearResolvedConflictInfo,
      uploadFile,
      updateProfile,
      uploadAvatar,
      dismissError,
      currentRoomData,
      loadProviders,
      loadModels,
      createProvider: createProviderAction,
      updateProvider: updateProviderAction,
      deleteProvider: deleteProviderAction,
      testProvider: testProviderAction,
      updateRoomModel: updateRoomModelAction,
    }),
    [
      login,
      register,
      logout,
      selectRoom,
      createRoom,
      sendMessage,
      cancelTask,
      retryTask,
      resolveConflict,
      dismissConflict,
      clearResolvedConflictInfo,
      uploadFile,
      updateProfile,
      uploadAvatar,
      dismissError,
      currentRoomData,
      loadProviders,
      loadModels,
      createProviderAction,
      updateProviderAction,
      deleteProviderAction,
      testProviderAction,
      updateRoomModelAction,
    ],
  )
  actionsRef.current = actions

  const value = useMemo<AppContextValue>(() => ({ state, actions }), [state, actions])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}

export function useRoomData(roomId: string | null): RoomData {
  const { state } = useApp()
  return useMemo(() => {
    if (!roomId) return emptyRoomData()
    return state.roomData[roomId] ?? emptyRoomData()
  }, [state.roomData, roomId])
}

const EMPTY_TASKS: TaskSummary[] = []

/** Live TaskSummary list for a room, kept in sync via room_tasks / task_update. */
export function useRoomTasks(roomId: string | null): TaskSummary[] {
  const { state } = useApp()
  return useMemo(() => {
    if (!roomId) return EMPTY_TASKS
    return state.roomTasks[roomId] ?? EMPTY_TASKS
  }, [state.roomTasks, roomId])
}
