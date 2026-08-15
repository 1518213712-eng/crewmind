import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import type { AgentEvent, ChatMessage, Room, User } from '@shared/protocol'
import * as api from '../api'
import { CrewmindSocket, type WsStatus } from '../ws'
import { dedupeEvents, dedupeMessages } from '../utils/timeline'

const STORAGE_KEY = 'crewmind_auth'

type AuthStatus = 'unauthenticated' | 'restoring' | 'authenticated'

interface RoomData {
  messages: ChatMessage[]
  events: AgentEvent[]
  presence: User[]
  historyLoaded: boolean
}

interface AppState {
  token: string | null
  user: User | null
  authStatus: AuthStatus
  wsStatus: WsStatus
  rooms: Room[]
  roomsLoaded: boolean
  currentRoomId: string | null
  roomData: Record<string, RoomData>
  lastError: string | null
}

type Action =
  | { type: 'SET_AUTH'; token: string; user: User }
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
  | { type: 'SET_ERROR'; error: string | null }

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
      return { ...state, token: action.token, user: action.user, authStatus: 'authenticated', lastError: null }
    case 'LOGOUT':
      return {
        ...state,
        token: null,
        user: null,
        authStatus: 'unauthenticated',
        rooms: [],
        roomsLoaded: false,
        currentRoomId: null,
        roomData: {},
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
      const roomId = action.event.roomId
      const roomData = ensureRoom(state, roomId)
      const existing = roomData[roomId]!
      return {
        ...state,
        roomData: { ...roomData, [roomId]: { ...existing, events: [...existing.events, action.event] } },
      }
    }
    case 'SET_PRESENCE': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      return {
        ...state,
        roomData: { ...roomData, [action.roomId]: { ...existing, presence: action.users } },
      }
    }
    case 'SET_ERROR':
      return { ...state, lastError: action.error }
    default:
      return state
  }
}

function loadCachedAuth(): { token: string; user: User } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { token: string; user: User }
    if (!parsed?.token || !parsed?.user) return null
    return parsed
  } catch {
    return null
  }
}

function persistAuth(token: string, user: User): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, user }))
}

function clearAuth(): void {
  localStorage.removeItem(STORAGE_KEY)
}

function initialState(): AppState {
  const cached = loadCachedAuth()
  return {
    token: cached?.token ?? null,
    user: cached?.user ?? null,
    authStatus: cached ? 'restoring' : 'unauthenticated',
    wsStatus: 'closed',
    rooms: [],
    roomsLoaded: false,
    currentRoomId: null,
    roomData: {},
    lastError: null,
  }
}

interface AppActions {
  login: (name: string) => Promise<void>
  logout: () => void
  selectRoom: (roomId: string) => Promise<void>
  createRoom: (name: string) => Promise<Room>
  sendMessage: (text: string) => void
  uploadFile: (file: File) => Promise<void>
  dismissError: () => void
  currentRoomData: () => RoomData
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
          break
        case 'room_history':
          dispatch({ type: 'ROOM_HISTORY', roomId: frame.roomId, messages: frame.messages, events: frame.events })
          break
        case 'message':
          dispatch({ type: 'ADD_MESSAGE', message: frame.message })
          break
        case 'agent_event':
          dispatch({ type: 'ADD_EVENT', event: frame.event })
          break
        case 'presence':
          dispatch({ type: 'SET_PRESENCE', roomId: frame.roomId, users: frame.users })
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

  // Load the room list once authenticated.
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listRooms(state.token)
      .then(({ rooms }) => dispatch({ type: 'SET_ROOMS', rooms }))
      .catch((err: unknown) => dispatch({ type: 'SET_ERROR', error: err instanceof Error ? err.message : String(err) }))
  }, [state.authStatus, state.token])

  const login = useCallback(async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('请输入昵称')
    const { token, user } = await api.join(trimmed)
    persistAuth(token, user)
    dispatch({ type: 'SET_AUTH', token, user })
  }, [])

  const logout = useCallback(() => {
    clearAuth()
    socketRef.current?.close()
    dispatch({ type: 'LOGOUT' })
  }, [])

  const selectRoom = useCallback(
    async (roomId: string) => {
      dispatch({ type: 'SELECT_ROOM', roomId })
      socketRef.current?.joinRoom(roomId)
      const token = stateRef.current.token
      if (!token) return
      try {
        const { messages, events } = await api.listMessages(token, roomId)
        dispatch({ type: 'PRELOAD_ROOM', roomId, messages, events })
      } catch (err) {
        dispatch({ type: 'SET_ERROR', error: err instanceof Error ? err.message : String(err) })
      }
    },
    [],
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

  const sendMessage = useCallback((text: string) => {
    const roomId = stateRef.current.currentRoomId
    if (!roomId) return
    const trimmed = text.trim()
    if (!trimmed) return
    socketRef.current?.sendMessage(roomId, trimmed)
  }, [])

  const uploadFile = useCallback(async (file: File) => {
    const token = stateRef.current.token
    const roomId = stateRef.current.currentRoomId
    if (!token || !roomId) return
    const { file: uploaded } = await api.uploadFile(token, roomId, file)
    const localMessage: ChatMessage = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      roomId,
      kind: 'system',
      senderId: 'system',
      senderName: '系统',
      text: `已上传文件「${uploaded.name}」`,
      createdAt: Date.now(),
    }
    dispatch({ type: 'ADD_MESSAGE', message: localMessage })
  }, [])

  const dismissError = useCallback(() => dispatch({ type: 'SET_ERROR', error: null }), [])

  const currentRoomData = useCallback((): RoomData => {
    const roomId = stateRef.current.currentRoomId
    if (!roomId) return emptyRoomData()
    return stateRef.current.roomData[roomId] ?? emptyRoomData()
  }, [])

  const actions = useMemo<AppActions>(
    () => ({ login, logout, selectRoom, createRoom, sendMessage, uploadFile, dismissError, currentRoomData }),
    [login, logout, selectRoom, createRoom, sendMessage, uploadFile, dismissError, currentRoomData],
  )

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
