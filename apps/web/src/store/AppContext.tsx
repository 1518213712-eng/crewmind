import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import type {
  AgentEvent,
  Announcement,
  ApprovalDecision,
  ChatMessage,
  ConflictChoice,
  MessageReactionGroup,
  ModelChoice,
  Provider,
  ReactionEmoji,
  Room,
  RoomFolder,
  RoomListMeta,
  RoomWithMeta,
  TaskSummary,
  Team,
  User,
} from '@shared/protocol'
import { BUTLER_DISPLAY_NAME } from '@shared/protocol'
import * as api from '../api'
import { ApiError } from '../api'
import type { AuthUser, NewProviderInput, ProviderPatchInput, ProviderPreset, ProviderTestResult, RoomPref } from '../api'
import { CrewmindSocket, type WsStatus } from '../ws'
import { dedupeEvents, dedupeMessages } from '../utils/timeline'
import { newClientMsgId, sendClientFrame } from '../utils/clientFrames'
import { messageDigestText, RECALL_DIGEST_TEXT } from '../utils/preview'
import { applyTabUnread } from '../utils/favicon'
import { playMentionChime } from '../utils/mentionSound'
import * as notifications from '../notifications'
import { clearAuthImageCache } from '../authImage'

const STORAGE_KEY = 'crewmind_auth'

type AuthStatus = 'unauthenticated' | 'restoring' | 'authenticated'

/** A `conflict_prompt` event this client's user has been asked to resolve. */
export type ConflictPromptEvent = Extract<AgentEvent, { type: 'conflict_prompt' }>

/** A `capability_prompt` event this client's user has been asked to resolve（管家询问式能力加载）。 */
export type CapabilityPromptEvent = Extract<AgentEvent, { type: 'capability_prompt' }>

interface RoomData {
  messages: ChatMessage[]
  events: AgentEvent[]
  presence: User[]
  historyLoaded: boolean
  /**
   * Wave B1 历史上翻：本端最老一页之前是否还有更早的消息。默认 `true`
   * （乐观假设"还有"，第一次真正上翻时向服务端要一次就能拿到权威值）——
   * 这样一次多余的网络请求换来实现上不用另设"未知"三态。一旦某次
   * `before` 分页拿到 `hasMore: false`，就此钉死，Timeline 据此显示
   * 「已经到最早的消息了」且不再触发新请求。
   */
  hasMoreHistory: boolean
  /**
   * 上翻加载请求进行中——Timeline 的顶部哨兵靠这个字段防抖（同一页请求
   * 进行中不重发），也是「正在加载更早的消息…」提示行的开关。
   */
  loadingOlder: boolean
}

/** 发送中 / 失败的乐观消息（协议 clientMsgId 语义）。收到回执即从队列删除。 */
export interface PendingMessage {
  clientMsgId: string
  roomId: string
  text: string
  threadId?: string
  createdAt: number
  status: 'sending' | 'failed'
  /**
   * 引用回复（Wave A1）：发送时 Composer 已经知道在引用哪一条（本地渲染用，
   * 不是服务端快照——服务端收到 replyToMessageId 后会自己重新查一份权威
   * 快照写回真消息）。乐观气泡据此显示引用条，回执到达后被真消息整个替换。
   */
  replyTo?: { messageId: string; senderName: string; digest: string }
  /**
   * 结构化提及（Wave B）：Composer 的 @ 选择器在文本仍含相应绑定 token 时
   * 解析出的确定 userId 集合（`all` = @所有人）。乐观气泡不需要拿它做
   * 任何渲染——真消息回来后会带上权威的 `mentions` 字段——留在这里只是
   * 为了断线重发时 `sendPendingFrame` 能把它带上，不丢失这次提及。
   */
  mentions?: { userIds?: string[]; all?: boolean }
}

/** 无回执判定失败的等待窗口。 */
const SEND_TIMEOUT_MS = 10_000

/**
 * Wave B1 上翻加载一页拿多少条。比首屏默认页（200）小很多——上翻是逐屏
 * 触发的高频小动作，页越小前插越轻（DOM 增量小，滚动补偿的量也小），
 * 不像首屏只需要拉这一次、宁可多拿一点减少"刚进群又要翻一页"的概率。
 */
const HISTORY_PAGE_SIZE = 60

/** How long a boot-phase request (getMe / getBootstrapStatus) waits for a
 * response before treating the server as unreachable — see ServerDownScreen. */
const BOOT_TIMEOUT_MS = 8_000
/** Auto-retry cadence while ServerDownScreen is showing. */
const SERVER_DOWN_POLL_MS = 5_000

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
  /**
   * capability_prompt events addressed to the current user (askedOfId === user.id)
   * that have not yet been resolved. CapabilityDialog renders the earliest one.
   * 与 activeConflicts 同构 —— 管家问「要为本群启用这个包吗」，只问被点名的人。
   */
  activeCapabilityPrompts: CapabilityPromptEvent[]
  /**
   * How a capability ask THIS user got resolved, keyed by promptId — from
   * `capability_resolved`, so CapabilityDialog can say "超时按未启用处理了/
   * 已被别人处理" instead of just vanishing. Mirrors resolvedConflictInfo.
   */
  resolvedCapabilityInfo: Record<string, { accepted: boolean; resolvedBy: string | null }>
  /**
   * 路线 1 · 工作台：正在运行的 item 的累积流式文本，按 itemId 索引。
   * WS-only（item_delta 从不落库）——item_started 到达时清掉旧条目，
   * item_completed 到达后也清掉（渲染改信 item 自己的 outputTail/diff）。
   * 断线重连 / 中途加入的客户端永远看不到半截 delta，只会等到下一条
   * item_completed 直接呈现终态，这是协议注释里写明的降级路径。
   */
  itemDeltas: Record<string, string>
  /**
   * Per-room 群列表 meta（微信式预览）：最近一条摘要 + 本人的未读数。
   * 权威来源是 GET /api/rooms 的 RoomWithMeta 与 room_preview 帧；
   * 服务端帧没到位时由本地 message 帧尽力推导，帧一到就整体覆盖。
   */
  roomMeta: Record<string, RoomListMeta>
  /**
   * 进群那一刻服务端报的 lastReadMessageId（room_history 帧）。
   * null = 从没读过；键不存在 = 服务端没给（功能未上线）。
   * 「以下是新消息」分隔线只认这个快照，不随后续 mark_read 移动（微信语义）。
   */
  lastReadAtJoin: Record<string, string | null>
  /**
   * 每房收到 ws `room_history` 帧的次数。Timeline 用它区分「进房时留在
   * store 里的旧历史」与「本次 join 换回来的新历史」——重进已缓存的房间时
   * historyLoaded 一直是 true、lastReadAtJoin 还是上次的值，若不等新帧就
   * 定格锚点，「以下是新消息」会按过期读态画在早已读过的消息上。
   */
  historyStamp: Record<string, number>
  /** 各房间的乐观发送队列（协议 clientMsgId 语义）。 */
  pendingMessages: Record<string, PendingMessage[]>
  lastError: string | null
  providers: Provider[]
  providerPresets: ProviderPreset[]
  providersLoaded: boolean
  models: ModelChoice[]
  modelsLoaded: boolean
  /**
   * Scope the loaded `models` were fetched for: a roomId, or null for the
   * unscoped admin-console view (see `loadModels`/GET /api/models's `roomId`
   * query — protocol.ts's Teams section "作用域解析规则"). Callers compare
   * this against the roomId they need before trusting the cached list —
   * different rooms can belong to different teams, so a list fetched for
   * room A is not necessarily valid for room B.
   */
  modelsRoomId: string | null
  /** 团队空间 (2026-08-22, see protocol.ts's "Teams — 团队空间" section). */
  teams: Team[]
  teamsLoaded: boolean
  /**
   * 侧栏文件夹分组（决策 2026-08-16，见 protocol.ts「Room folders」）。
   * REST only —— 没有 WS 帧，登录后拉一次，本地增删改乐观更新。
   */
  folders: RoomFolder[]
  /** roomId -> folderId。缺键 = 未分组。 */
  folderAssignments: Record<string, string>
  foldersLoaded: boolean
  /**
   * 会话层置顶/免打扰（Wave A3/A4, 2026-08-21，见 protocol.ts GET/PUT
   * /api/me/room-prefs 注释）。同文件夹一样纯 REST + 本地乐观更新，没有
   * WS 帧。roomId -> {pinned, muted}；缺键 = 未置顶 + 未免打扰（默认态）。
   */
  roomPrefs: Record<string, { pinned: boolean; muted: boolean }>
  roomPrefsLoaded: boolean
  /**
   * ws `announcement` 帧推来的站点公告（总控面板发布）。存量列表由
   * AnnouncementBanner 自己 GET /api/announcements 拉（端点 404 = 静默），
   * store 只负责实时帧 —— 横幅把两路合并、按 id 去重后取最新一条展示。
   */
  announcements: Announcement[]
  /**
   * True only while the app is still in its BOOT phase (restoring a cached
   * session, or the fresh-user bootstrap-status probe) and that phase's
   * request couldn't reach the server at all — see `api.isNetworkFailure`.
   * App.tsx renders ServerDownScreen instead of JoinPage/MainLayout while
   * this is true. Deliberately never touched once `authStatus` reaches
   * 'authenticated': a mid-session disconnect is the ws reconnect banner's
   * job (RoomList.tsx), not this screen's.
   */
  serverDown: boolean
  /**
   * Bumped by `retryConnection()` — the manual "重试" button and the 5s
   * auto-poll both just call it. Included in the boot effects' dependency
   * arrays purely to force them to re-run; the number itself is never read.
   */
  bootRetryTick: number
  /**
   * Result of the unauthenticated bootstrap-status probe, now owned by
   * AppContext (not JoinPage) so both boot paths funnel through the same
   * serverDown detection. null until the first successful probe.
   */
  bootstrapStatus: api.BootstrapStatus | null
}

type Action =
  // `isAdmin` is omitted by the WebSocket `authed` frame, whose User payload is
  // the minimal protocol shape; leaving it undefined keeps the flag already
  // established by register/login/me rather than silently demoting the user.
  | { type: 'SET_AUTH'; token: string; user: User; isAdmin?: boolean }
  | { type: 'LOGOUT' }
  | { type: 'SET_WS_STATUS'; status: WsStatus }
  | { type: 'SET_ROOMS'; rooms: RoomWithMeta[] }
  | { type: 'ADD_ROOM'; room: Room }
  | { type: 'SELECT_ROOM'; roomId: string }
  | { type: 'PRELOAD_ROOM'; roomId: string; messages: ChatMessage[]; events: AgentEvent[]; hasMore: boolean }
  | { type: 'ROOM_HISTORY'; roomId: string; messages: ChatMessage[]; events: AgentEvent[]; lastReadMessageId?: string | null }
  /** Wave B1 上翻加载：请求已发出，Timeline 顶部哨兵防抖 + 「正在加载」提示行的开关。 */
  | { type: 'LOAD_OLDER_START'; roomId: string }
  /** 上一页的响应到达：前插消息/事件，落地权威的 hasMore。 */
  | { type: 'LOAD_OLDER_DONE'; roomId: string; messages: ChatMessage[]; events: AgentEvent[]; hasMore: boolean }
  /** 请求失败——只翻回 loadingOlder，hasMoreHistory 保持原值，不悲观地钉死。 */
  | { type: 'LOAD_OLDER_FAILED'; roomId: string }
  | { type: 'ADD_MESSAGE'; message: ChatMessage }
  | { type: 'MESSAGE_RECALLED'; roomId: string; messageId: string; senderId: string; senderName: string; recalledAt: number }
  /**
   * Wave B 消息编辑：原位改写一条消息的 text/editedAt。三处共用一个 case——
   * 乐观应用（提交编辑那一刻）、服务端确认（`message_edited` 帧覆盖）、
   * 失败回滚（`error` 帧到达时改回 previousText/previousEditedAt）——
   * 语义都是"这条消息现在长这样"，不需要分成三种 action。
   */
  | { type: 'MESSAGE_TEXT_SET'; roomId: string; messageId: string; text: string; editedAt?: number }
  /** 表情回应（Wave A2）：`message_reactions` 帧是该消息的全量聚合，原位覆盖。 */
  | { type: 'MESSAGE_REACTIONS_SET'; roomId: string; messageId: string; reactions: MessageReactionGroup[] }
  | { type: 'ROOM_PREVIEW'; roomId: string; meta: RoomListMeta }
  | { type: 'CLEAR_ROOM_UNREAD'; roomId: string }
  | { type: 'PENDING_ADD'; message: PendingMessage }
  | { type: 'PENDING_STATUS'; roomId: string; clientMsgId: string; status: PendingMessage['status'] }
  | { type: 'ADD_EVENT'; event: AgentEvent }
  /**
   * 路线 1 · 工作台：一条 `item_delta` 帧（WS-only，不落库，见 protocol.ts
   * "Work items & approvals"）。按 itemId 累加文本；item_started/item_completed
   * 到达时清空对应条目（ADD_EVENT 里做），过程视图收到 completed 之后就该信
   * 权威的 item.outputTail/diff，不再信累积中的 delta。
   */
  | { type: 'ITEM_DELTA'; itemId: string; delta: string }
  | { type: 'SET_PRESENCE'; roomId: string; users: User[] }
  /** Folds users into the id→User directory. Never removes: absent ≠ gone, just not in this frame. */
  | { type: 'MERGE_USERS'; users: User[] }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SET_PROVIDERS'; providers: Provider[]; presets: ProviderPreset[] }
  /** `roomId` mirrors what GET /api/models was called with — undefined = unscoped admin view. */
  | { type: 'SET_MODELS'; models: ModelChoice[]; roomId?: string }
  | { type: 'UPSERT_PROVIDER'; provider: Provider }
  | { type: 'REMOVE_PROVIDER'; id: string }
  | { type: 'SET_TEAMS'; teams: Team[] }
  | { type: 'UPSERT_TEAM'; team: Team }
  | { type: 'REMOVE_TEAM'; id: string }
  | { type: 'UPDATE_ROOM'; room: Room }
  | { type: 'ROOM_UPSERT'; room: RoomWithMeta }
  | { type: 'ROOM_TASKS'; roomId: string; tasks: TaskSummary[] }
  | { type: 'TASK_UPDATE'; task: TaskSummary }
  | { type: 'CONFLICT_PROMPT_REMOVE'; promptId: string }
  | { type: 'CLEAR_RESOLVED_CONFLICT_INFO'; promptId: string }
  | { type: 'CAPABILITY_PROMPT_REMOVE'; promptId: string }
  | { type: 'CLEAR_RESOLVED_CAPABILITY_INFO'; promptId: string }
  | { type: 'SET_FOLDERS'; folders: RoomFolder[]; assignments: Record<string, string> }
  | { type: 'UPSERT_FOLDER'; folder: RoomFolder }
  | { type: 'REMOVE_FOLDER'; id: string }
  | { type: 'SET_ROOM_FOLDER'; roomId: string; folderId: string | null }
  | { type: 'SET_ROOM_PREFS'; prefs: RoomPref[] }
  | { type: 'SET_ROOM_PREF'; roomId: string; pinned: boolean; muted: boolean }
  | { type: 'ANNOUNCEMENT_ADD'; announcement: Announcement }
  | { type: 'SET_SERVER_DOWN'; down: boolean }
  | { type: 'SET_BOOTSTRAP_STATUS'; status: api.BootstrapStatus }
  | { type: 'BOOT_RETRY' }

function emptyRoomData(): RoomData {
  return { messages: [], events: [], presence: [], historyLoaded: false, hasMoreHistory: true, loadingOlder: false }
}

function ensureRoom(state: AppState, roomId: string): Record<string, RoomData> {
  if (state.roomData[roomId]) return state.roomData
  return { ...state.roomData, [roomId]: emptyRoomData() }
}

const EMPTY_META: RoomListMeta = { unreadCount: 0, unreadMention: false }

/**
 * 从 RoomWithMeta 上剥出 meta。旧服务端不带这些字段时（运行时 undefined，
 * 类型上却是 required），兜到"没有未读"。
 */
function metaOfRoom(room: RoomWithMeta): RoomListMeta {
  return {
    lastMessage: room.lastMessage,
    unreadCount: typeof room.unreadCount === 'number' ? room.unreadCount : 0,
    unreadMention: room.unreadMention === true,
  }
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
        // Reaching 'authenticated' proves the server just answered us —
        // whatever boot-phase down state was showing is stale.
        serverDown: false,
      }
    case 'LOGOUT':
      return {
        ...state,
        token: null,
        user: null,
        isAdmin: false,
        authStatus: 'unauthenticated',
        serverDown: false,
        bootstrapStatus: null,
        rooms: [],
        roomsLoaded: false,
        currentRoomId: null,
        roomData: {},
        roomTasks: {},
        users: {},
        activeConflicts: [],
        resolvedConflictInfo: {},
        activeCapabilityPrompts: [],
        resolvedCapabilityInfo: {},
        itemDeltas: {},
        roomMeta: {},
        lastReadAtJoin: {},
        historyStamp: {},
        pendingMessages: {},
        providers: [],
        providerPresets: [],
        providersLoaded: false,
        models: [],
        modelsLoaded: false,
        modelsRoomId: null,
        teams: [],
        teamsLoaded: false,
        folders: [],
        folderAssignments: {},
        foldersLoaded: false,
        roomPrefs: {},
        roomPrefsLoaded: false,
        announcements: [],
      }
    case 'SET_WS_STATUS':
      return { ...state, wsStatus: action.status }
    case 'SET_ROOMS': {
      // 每个房间随身带着本人的未读 / 预览 meta —— 一次拉取种满整个侧栏
      const roomMeta = { ...state.roomMeta }
      for (const room of action.rooms) roomMeta[room.id] = metaOfRoom(room)
      return { ...state, rooms: action.rooms, roomsLoaded: true, roomMeta }
    }
    case 'ADD_ROOM':
      return { ...state, rooms: state.rooms.some((r) => r.id === action.room.id) ? state.rooms : [...state.rooms, action.room] }
    case 'SELECT_ROOM':
      return { ...state, currentRoomId: action.roomId, roomData: ensureRoom(state, action.roomId) }
    case 'PRELOAD_ROOM': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      if (existing.historyLoaded) {
        // 消息本身已经由 WS 的 room_history 帧到位了（两路并发拉取，见
        // selectRoom 旁的注释），但这次 REST 响应仍然带着权威的 hasMore——
        // room_history 帧本身没有这个字段（协议里没给），这是它唯一的
        // 来源，白拿不丢。
        return {
          ...state,
          roomData: { ...roomData, [action.roomId]: { ...existing, hasMoreHistory: action.hasMore } },
        }
      }
      return {
        ...state,
        roomData: {
          ...roomData,
          [action.roomId]: {
            ...existing,
            messages: dedupeMessages([...existing.messages, ...action.messages]),
            events: dedupeEvents([...existing.events, ...action.events]),
            hasMoreHistory: action.hasMore,
          },
        },
      }
    }
    case 'ROOM_HISTORY': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      return {
        ...state,
        historyStamp: {
          ...state.historyStamp,
          [action.roomId]: (state.historyStamp[action.roomId] ?? 0) + 1,
        },
        // 服务端没实现 lastReadMessageId 时字段是 undefined —— 不写键，
        // Timeline 据此区分"没未读"与"服务端没给"。
        lastReadAtJoin:
          action.lastReadMessageId !== undefined
            ? { ...state.lastReadAtJoin, [action.roomId]: action.lastReadMessageId }
            : state.lastReadAtJoin,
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
    case 'LOAD_OLDER_START': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      if (existing.loadingOlder) return { ...state, roomData }
      return { ...state, roomData: { ...roomData, [action.roomId]: { ...existing, loadingOlder: true } } }
    }
    case 'LOAD_OLDER_DONE': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      // 前插：更早的一页在前，本端已有的在后——两边各自内部已经是旧→新，
      // 拼接后整体仍然旧→新。按 id 去重防边界重叠（`before` 是严格早于，
      // 理论上不会重叠，留着是防御）；events 按唯一序去重——服务端给的是
      // 本页的时间窗，可能与既有事件交叠（协议注释原话）。
      return {
        ...state,
        roomData: {
          ...roomData,
          [action.roomId]: {
            ...existing,
            messages: dedupeMessages([...action.messages, ...existing.messages]),
            events: dedupeEvents([...action.events, ...existing.events]),
            hasMoreHistory: action.hasMore,
            loadingOlder: false,
          },
        },
      }
    }
    case 'LOAD_OLDER_FAILED': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      return { ...state, roomData: { ...roomData, [action.roomId]: { ...existing, loadingOlder: false } } }
    }
    case 'ADD_MESSAGE': {
      const message = action.message
      const roomId = message.roomId
      // 回执：带相同 clientMsgId 的真消息到达 → 乐观气泡出列（翻转为已发送）
      let pendingMessages = state.pendingMessages
      if (message.clientMsgId) {
        const queue = pendingMessages[roomId]
        if (queue?.some((p) => p.clientMsgId === message.clientMsgId)) {
          pendingMessages = {
            ...pendingMessages,
            [roomId]: queue.filter((p) => p.clientMsgId !== message.clientMsgId),
          }
        }
      }
      const roomData = ensureRoom(state, roomId)
      const existing = roomData[roomId]!
      if (existing.messages.some((m) => m.id === message.id)) {
        return { ...state, roomData, pendingMessages }
      }
      // 本地推导群列表 meta（服务端 room_preview 到位后会整体覆盖这个估计）：
      // 摘要永远更新；未读只在"别人发的 + 不是当前正看着的房间"时 +1。
      const own = state.user !== null && message.senderId === state.user.id
      const isActive = roomId === state.currentRoomId
      const prevMeta = state.roomMeta[roomId] ?? EMPTY_META
      const mentioned =
        !own &&
        state.user !== null &&
        message.kind !== 'system' &&
        notifications.messageMentionsUser(message, state.user.id, state.user.name)
      const countsAsUnread = !own && !isActive && message.kind !== 'system'
      const nextMeta: RoomListMeta = {
        lastMessage: {
          senderId: message.senderId,
          senderName: message.senderName,
          kind: message.kind,
          text: messageDigestText(message),
          createdAt: message.createdAt,
          ...(message.recalledAt ? { recalled: true as const } : {}),
        },
        unreadCount: countsAsUnread ? Math.min(prevMeta.unreadCount + 1, 99) : prevMeta.unreadCount,
        unreadMention: prevMeta.unreadMention || (countsAsUnread && mentioned),
      }
      return {
        ...state,
        pendingMessages,
        roomMeta: { ...state.roomMeta, [roomId]: nextMeta },
        roomData: { ...roomData, [roomId]: { ...existing, messages: [...existing.messages, message] } },
      }
    }
    case 'MESSAGE_RECALLED': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      // 原位改写：置 recalledAt、清空内容 —— 渲染层据此换成居中系统行
      const messages = existing.messages.map((m) =>
        m.id === action.messageId
          ? { ...m, recalledAt: action.recalledAt, text: '', file: undefined, forward: undefined }
          : m,
      )
      // 撤回的是最新一条时，群列表摘要跟着改（服务端 room_preview 会再覆盖一次）
      let roomMeta = state.roomMeta
      const prevMeta = roomMeta[action.roomId]
      const newest = existing.messages.length > 0 ? existing.messages[existing.messages.length - 1] : null
      if (prevMeta?.lastMessage && newest && newest.id === action.messageId) {
        roomMeta = {
          ...roomMeta,
          [action.roomId]: {
            ...prevMeta,
            lastMessage: {
              senderId: action.senderId,
              senderName: action.senderName,
              kind: newest.kind,
              text: RECALL_DIGEST_TEXT,
              createdAt: prevMeta.lastMessage.createdAt,
              recalled: true,
            },
          },
        }
      }
      return {
        ...state,
        roomMeta,
        roomData: { ...roomData, [action.roomId]: { ...existing, messages } },
      }
    }
    case 'MESSAGE_TEXT_SET': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      if (!existing.messages.some((m) => m.id === action.messageId)) return state
      const messages = existing.messages.map((m) =>
        m.id === action.messageId ? { ...m, text: action.text, editedAt: action.editedAt } : m,
      )
      return { ...state, roomData: { ...roomData, [action.roomId]: { ...existing, messages } } }
    }
    case 'MESSAGE_REACTIONS_SET': {
      const roomData = ensureRoom(state, action.roomId)
      const existing = roomData[action.roomId]!
      // 原位覆盖：不存在这条消息（比如它在更早的历史窗口外）就静默丢弃，
      // 不报错——这条帧本来就是"尽力而为"的实时广播，不是回执。
      if (!existing.messages.some((m) => m.id === action.messageId)) return state
      const messages = existing.messages.map((m) =>
        m.id === action.messageId ? { ...m, reactions: action.reactions } : m,
      )
      return { ...state, roomData: { ...roomData, [action.roomId]: { ...existing, messages } } }
    }
    case 'ROOM_PREVIEW':
      return { ...state, roomMeta: { ...state.roomMeta, [action.roomId]: action.meta } }
    case 'CLEAR_ROOM_UNREAD': {
      const prev = state.roomMeta[action.roomId] ?? EMPTY_META
      if (prev.unreadCount === 0 && !prev.unreadMention) return state
      return {
        ...state,
        roomMeta: { ...state.roomMeta, [action.roomId]: { ...prev, unreadCount: 0, unreadMention: false } },
      }
    }
    case 'PENDING_ADD': {
      const queue = state.pendingMessages[action.message.roomId] ?? []
      return {
        ...state,
        pendingMessages: { ...state.pendingMessages, [action.message.roomId]: [...queue, action.message] },
      }
    }
    case 'PENDING_STATUS': {
      const queue = state.pendingMessages[action.roomId]
      if (!queue?.some((p) => p.clientMsgId === action.clientMsgId && p.status !== action.status)) return state
      return {
        ...state,
        pendingMessages: {
          ...state.pendingMessages,
          [action.roomId]: queue.map((p) =>
            p.clientMsgId === action.clientMsgId ? { ...p, status: action.status } : p,
          ),
        },
      }
    }
    case 'ADD_EVENT': {
      const event = action.event
      const roomId = event.roomId
      const roomData = ensureRoom(state, roomId)
      const existing = roomData[roomId]!
      let activeConflicts = state.activeConflicts
      let resolvedConflictInfo = state.resolvedConflictInfo
      let activeCapabilityPrompts = state.activeCapabilityPrompts
      let resolvedCapabilityInfo = state.resolvedCapabilityInfo
      let itemDeltas = state.itemDeltas
      if (event.type === 'item_started' || event.type === 'item_completed') {
        // started 清掉可能残留的旧 delta（防御性重置）；completed 之后渲染
        // 改信 item 自己的终态字段，累积中的 delta 不再需要。
        if (itemDeltas[event.item.itemId] !== undefined) {
          const next = { ...itemDeltas }
          delete next[event.item.itemId]
          itemDeltas = next
        }
      } else if (event.type === 'conflict_prompt') {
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
      } else if (event.type === 'capability_prompt') {
        // Same shape as conflict_prompt: only the asked person gets the modal;
        // dedupe on promptId against reconnect history replays.
        if (
          state.user &&
          event.askedOfId === state.user.id &&
          !activeCapabilityPrompts.some((c) => c.promptId === event.promptId)
        ) {
          activeCapabilityPrompts = [...activeCapabilityPrompts, event]
        }
      } else if (event.type === 'capability_resolved') {
        const wasOurs = activeCapabilityPrompts.some((c) => c.promptId === event.promptId)
        activeCapabilityPrompts = activeCapabilityPrompts.filter((c) => c.promptId !== event.promptId)
        if (wasOurs) {
          resolvedCapabilityInfo = {
            ...resolvedCapabilityInfo,
            [event.promptId]: { accepted: event.accepted, resolvedBy: event.resolvedBy },
          }
        }
      }
      return {
        ...state,
        activeConflicts,
        resolvedConflictInfo,
        activeCapabilityPrompts,
        resolvedCapabilityInfo,
        itemDeltas,
        roomData: { ...roomData, [roomId]: { ...existing, events: [...existing.events, event] } },
      }
    }
    case 'ITEM_DELTA': {
      const prev = state.itemDeltas[action.itemId] ?? ''
      return { ...state, itemDeltas: { ...state.itemDeltas, [action.itemId]: prev + action.delta } }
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
      return { ...state, models: action.models, modelsLoaded: true, modelsRoomId: action.roomId ?? null }
    case 'SET_TEAMS':
      return { ...state, teams: action.teams, teamsLoaded: true }
    case 'UPSERT_TEAM': {
      const exists = state.teams.some((t) => t.id === action.team.id)
      return {
        ...state,
        teams: exists ? state.teams.map((t) => (t.id === action.team.id ? action.team : t)) : [...state.teams, action.team],
      }
    }
    case 'REMOVE_TEAM':
      return { ...state, teams: state.teams.filter((t) => t.id !== action.id) }
    case 'UPSERT_PROVIDER': {
      const exists = state.providers.some((p) => p.id === action.provider.id)
      return {
        ...state,
        providers: exists
          ? state.providers.map((p) => (p.id === action.provider.id ? action.provider : p))
          : [...state.providers, action.provider],
        // 供应商增删改都可能改变某个房间能看到的模型清单（新增模型/改密钥可用性/停用等）。
        // 就地标记缓存失效，下次 ModelPicker/HireAgentDialog/ColleagueProfile 打开时必重拉；
        // 不清空 state.models 本身，避免选择器在重拉完成前闪一下空列表。
        modelsLoaded: false,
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
        modelsLoaded: false,
      }
    case 'UPDATE_ROOM':
      return { ...state, rooms: state.rooms.map((r) => (r.id === action.room.id ? action.room : r)) }
    case 'ROOM_UPSERT': {
      const exists = state.rooms.some((r) => r.id === action.room.id)
      return {
        ...state,
        rooms: exists ? state.rooms.map((r) => (r.id === action.room.id ? action.room : r)) : [...state.rooms, action.room],
        // room_upsert 随身带本人的 meta，侧栏行到达即完整
        roomMeta: { ...state.roomMeta, [action.room.id]: metaOfRoom(action.room) },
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
    case 'CAPABILITY_PROMPT_REMOVE':
      return {
        ...state,
        activeCapabilityPrompts: state.activeCapabilityPrompts.filter((c) => c.promptId !== action.promptId),
      }
    case 'CLEAR_RESOLVED_CAPABILITY_INFO': {
      if (!(action.promptId in state.resolvedCapabilityInfo)) return state
      const next = { ...state.resolvedCapabilityInfo }
      delete next[action.promptId]
      return { ...state, resolvedCapabilityInfo: next }
    }
    case 'SET_FOLDERS':
      return { ...state, folders: action.folders, folderAssignments: action.assignments, foldersLoaded: true }
    case 'UPSERT_FOLDER': {
      const exists = state.folders.some((f) => f.id === action.folder.id)
      return {
        ...state,
        folders: exists
          ? state.folders.map((f) => (f.id === action.folder.id ? action.folder : f))
          : [...state.folders, action.folder],
      }
    }
    case 'REMOVE_FOLDER': {
      // 文件夹被删只散伙不删群：指向它的分配一并清掉，房间落回未分组。
      const assignments = { ...state.folderAssignments }
      for (const roomId of Object.keys(assignments)) {
        if (assignments[roomId] === action.id) delete assignments[roomId]
      }
      return { ...state, folders: state.folders.filter((f) => f.id !== action.id), folderAssignments: assignments }
    }
    case 'SET_ROOM_FOLDER': {
      const assignments = { ...state.folderAssignments }
      if (action.folderId === null) delete assignments[action.roomId]
      else assignments[action.roomId] = action.folderId
      return { ...state, folderAssignments: assignments }
    }
    case 'SET_ROOM_PREFS': {
      const roomPrefs: Record<string, { pinned: boolean; muted: boolean }> = {}
      for (const p of action.prefs) roomPrefs[p.roomId] = { pinned: p.pinned, muted: p.muted }
      return { ...state, roomPrefs, roomPrefsLoaded: true }
    }
    case 'SET_ROOM_PREF':
      return {
        ...state,
        roomPrefs: { ...state.roomPrefs, [action.roomId]: { pinned: action.pinned, muted: action.muted } },
      }
    case 'ANNOUNCEMENT_ADD': {
      // 重连会重放帧 —— 同 id 以最新一帧为准，别追加成两条。
      const exists = state.announcements.some((a) => a.id === action.announcement.id)
      return {
        ...state,
        announcements: exists
          ? state.announcements.map((a) => (a.id === action.announcement.id ? action.announcement : a))
          : [...state.announcements, action.announcement],
      }
    }
    case 'SET_SERVER_DOWN':
      return state.serverDown === action.down ? state : { ...state, serverDown: action.down }
    case 'SET_BOOTSTRAP_STATUS':
      return { ...state, bootstrapStatus: action.status, serverDown: false }
    case 'BOOT_RETRY':
      return { ...state, bootRetryTick: state.bootRetryTick + 1 }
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
    activeCapabilityPrompts: [],
    resolvedCapabilityInfo: {},
    itemDeltas: {},
    roomMeta: {},
    lastReadAtJoin: {},
    historyStamp: {},
    pendingMessages: {},
    lastError: null,
    providers: [],
    providerPresets: [],
    providersLoaded: false,
    models: [],
    modelsLoaded: false,
    modelsRoomId: null,
    teams: [],
    teamsLoaded: false,
    folders: [],
    folderAssignments: {},
    foldersLoaded: false,
    roomPrefs: {},
    roomPrefsLoaded: false,
    announcements: [],
    serverDown: false,
    bootRetryTick: 0,
    bootstrapStatus: null,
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
  createRoom: (name: string, opts?: { kind?: 'workbench' }) => Promise<Room>
  /** 成员私聊（W2，protocol.ts Room.kind 'dm'）。幂等：见 startDm 实现旁的注释。 */
  startDm: (userId: string) => Promise<Room>
  /** Re-fetches the room list from the server. Used by the mobile list page's pull-to-refresh. */
  reloadRooms: () => Promise<void>
  /** Wave B1：上翻加载一页更早的历史。自带防抖与终止条件，调用方直接喊就行——见实现旁的注释。 */
  loadOlderMessages: (roomId: string) => Promise<void>
  /**
   * `threadId` addresses an existing task's agent; omit it to start a new task.
   * `replyTo`（Wave A1）：本地已知的引用信息，用于乐观 pending 气泡渲染引用条；
   * 真正发上去的只有 `replyTo.messageId`（协议 `send_message.replyToMessageId`），
   * 服务端收到后自己重新查一份权威快照写回真消息，不信任客户端带来的文案。
   */
  sendMessage: (
    text: string,
    threadId?: string,
    replyTo?: { messageId: string; senderName: string; digest: string },
    mentions?: { userIds?: string[]; all?: boolean },
  ) => void
  /** 点失败气泡旁的红色感叹号 → 用同一个 clientMsgId 重发。 */
  retryPending: (clientMsgId: string) => void
  /** 撤回自己的消息（服务端校验身份与 RECALL_WINDOW_MS 窗口）。 */
  recallMessage: (roomId: string, messageId: string) => void
  /**
   * 编辑自己的纯文本消息（Wave B，服务端校验身份 / EDIT_WINDOW_MS 窗口 /
   * 非文件非转发非已撤回）。本地乐观改写，失败回滚——见实现旁的注释。
   */
  editMessage: (roomId: string, messageId: string, text: string) => void
  /** 表情回应（Wave A2）：同一 emoji 再点=取消，点别的=替换，服务端权威判定。 */
  reactMessage: (roomId: string, messageId: string, emoji: ReactionEmoji) => void
  /** 「看到最新一条了」的已读上报（节流由调用方 Timeline 负责）。 */
  markRead: (roomId: string, messageId: string) => void
  cancelTask: (taskId: string) => void
  /** Re-sends a failed/cancelled task's prompt into its own thread, reusing the same agent's context. */
  retryTask: (taskId: string) => void
  resolveConflict: (promptId: string, choice: ConflictChoice) => void
  /** Clears a conflict prompt locally without notifying the server — used when the client-side countdown expires. */
  dismissConflict: (promptId: string) => void
  /** Consumes the transient "how did this conflict resolve" note once ConflictDialog has shown it. */
  clearResolvedConflictInfo: (promptId: string) => void
  /** Answers a capability_prompt（管家询问式能力加载）：accept=true 为本群永续启用该包。 */
  resolveCapability: (promptId: string, accept: boolean) => void
  /** Clears a capability prompt locally without notifying the server — used when the client-side countdown expires. */
  dismissCapabilityPrompt: (promptId: string) => void
  /** Consumes the transient "how did this ask resolve" note once CapabilityDialog has shown it. */
  clearResolvedCapabilityInfo: (promptId: string) => void
  /**
   * 路线 1 · 工作台：应答一条 approval_prompt。乐观发送，权威回声是
   * `approval_resolved`（已经落进 roomData.events，ApprovalCard 直接从
   * 事件流读终态，这里不需要额外维护"待处理"列表）。
   */
  resolveApproval: (approvalId: string, decision: ApprovalDecision) => void
  uploadFile: (file: File) => Promise<void>
  /** Rename and/or pick a preset avatar. Rejects with ApiError(409) on a name collision. */
  updateProfile: (patch: { name?: string; avatar?: string | null }) => Promise<User>
  /** Replace the avatar with an uploaded image (≤2MB, png/jpeg/webp). */
  uploadAvatar: (file: Blob) => Promise<User>
  dismissError: () => void
  currentRoomData: () => RoomData
  loadProviders: () => Promise<void>
  /** `roomId` 缺省 = 管理台无作用域全量视图（仅 isAdmin）；带上 = 按该房团队作用域过滤（见 api.ts listModels）。 */
  loadModels: (roomId?: string) => Promise<void>
  createProvider: (input: NewProviderInput) => Promise<Provider>
  updateProvider: (id: string, patch: ProviderPatchInput) => Promise<Provider>
  deleteProvider: (id: string) => Promise<void>
  testProvider: (id: string) => Promise<ProviderTestResult>
  updateRoomModel: (roomId: string, providerId: string | null, model: string | null) => Promise<Room>
  /** PATCH /api/rooms/:id（体验补全 F1）。服务端按 room.kind 分流权限/system 消息，见 api.ts renameRoom。 */
  renameRoom: (roomId: string, name: string) => Promise<Room>
  /** isAdmin 全部团队；否则只有调用者自己所属的（只读）。见 protocol.ts「Teams — 团队空间」。 */
  loadTeams: () => Promise<void>
  /** Admin only. adminUserId 由服务端填成调用者本人。 */
  createTeam: (name: string) => Promise<Team>
  renameTeam: (id: string, name: string) => Promise<Team>
  /** Admin only，级联删除该团队作用域下的 provider，归属房间的 teamId 清空。 */
  deleteTeam: (id: string) => Promise<void>
  addTeamMember: (teamId: string, userId: string) => Promise<Team>
  removeTeamMember: (teamId: string, userId: string) => Promise<Team>
  /** Admin only。teamId: null = 清空归属。 */
  updateRoomTeam: (roomId: string, teamId: string | null) => Promise<Room>
  loadFolders: () => Promise<void>
  createFolder: (name: string) => Promise<RoomFolder>
  renameFolder: (id: string, name: string) => Promise<RoomFolder>
  deleteFolder: (id: string) => Promise<void>
  /** `folderId: null` moves the room back to ungrouped. */
  assignRoomFolder: (roomId: string, folderId: string | null) => Promise<void>
  /** 会话层置顶（Wave A3/A4）。乐观更新，失败回滚（见 setRoomMuted 同款）。 */
  setRoomPinned: (roomId: string, pinned: boolean) => Promise<void>
  /** 会话层免打扰（Wave A3/A4）：不响 @ 提示音、不弹通知、未读徽章降级为灰点。 */
  setRoomMuted: (roomId: string, muted: boolean) => Promise<void>
  /** ServerDownScreen's "重试" button — also what the 5s auto-poll calls internally. */
  retryConnection: () => void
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
  /**
   * Wave B 消息编辑的乐观回滚记录：messageId -> 编辑前的 text/editedAt。
   * `editMessage` 写入，`message_edited` 帧确认后删除，`error` 帧到达时
   * （见 socket.onFrame 'error' 分支）逐条回滚并清空。用 Map 而不是单个
   * ref 是为了在"编辑 A 还没确认又去编辑 B"这种边界情况下不互相覆盖。
   */
  const pendingEditsRef = useRef<Map<string, { roomId: string; previousText: string; previousEditedAt?: number }>>(
    new Map(),
  )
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
    const muted = cur.roomPrefs[params.roomId]?.muted ?? false
    if (!notifications.shouldNotify({ pageHidden, eventRoomId: params.roomId, currentRoomId: cur.currentRoomId, muted })) return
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

      if (event.type === 'capability_prompt') {
        if (event.askedOfId !== cur.user.id) return
        notifyIfNeeded({
          roomId,
          title: `${BUTLER_DISPLAY_NAME}想为本群启用一个能力`,
          body: `「${event.capabilityName}」${event.reason}`,
          tag: `capability-${event.promptId}`,
        })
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
          dispatch({
            type: 'ROOM_HISTORY',
            roomId: frame.roomId,
            messages: frame.messages,
            events: frame.events,
            lastReadMessageId: frame.lastReadMessageId,
          })
          break
        case 'message': {
          // 未读计数 / 摘要的本地推导在 ADD_MESSAGE reducer 里（active 房间不增）
          dispatch({ type: 'ADD_MESSAGE', message: frame.message })
          const cur = stateRef.current
          if (cur.user && frame.message.senderId !== cur.user.id && frame.message.kind !== 'system') {
            const mentioned = notifications.messageMentionsUser(frame.message, cur.user.id, cur.user.name)
            if (mentioned) {
              // @我提示音：任何房间（含当前房间），除非这个房间被设为免打扰
              // （Wave A3/A4）。开关与 ≥2s 节流在 mentionSound 里；这里只挡
              // 静音房间。
              const muted = cur.roomPrefs[frame.message.roomId]?.muted ?? false
              if (notifications.shouldPlayMentionChime({ muted })) playMentionChime()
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
        case 'message_recalled':
          dispatch({
            type: 'MESSAGE_RECALLED',
            roomId: frame.roomId,
            messageId: frame.messageId,
            senderId: frame.senderId,
            senderName: frame.senderName,
            recalledAt: frame.recalledAt,
          })
          break
        case 'message_edited':
          // 服务端确认：这条编辑成功落库了，撤销这条消息挂着的乐观回滚记录
          // （不管是不是这个连接自己发起的编辑——多端同账号登录时，另一台
          // 设备编辑了同一条消息，这里同样要原位覆盖）。
          pendingEditsRef.current.delete(frame.messageId)
          dispatch({
            type: 'MESSAGE_TEXT_SET',
            roomId: frame.roomId,
            messageId: frame.messageId,
            text: frame.text,
            editedAt: frame.editedAt,
          })
          break
        case 'message_reactions':
          dispatch({
            type: 'MESSAGE_REACTIONS_SET',
            roomId: frame.roomId,
            messageId: frame.messageId,
            reactions: frame.reactions,
          })
          break
        case 'room_preview': {
          const cur = stateRef.current
          const prevMeta = cur.roomMeta[frame.roomId]
          // unreadMention 从假变真且最新一条是别人发的 → @我提示音
          // （覆盖"没收到该房间 message 帧"的场景；与 message 路径的双触发由节流合并）
          if (
            cur.user &&
            frame.meta.unreadMention &&
            !prevMeta?.unreadMention &&
            frame.meta.lastMessage &&
            frame.meta.lastMessage.senderId !== cur.user.id
          ) {
            playMentionChime()
          }
          dispatch({ type: 'ROOM_PREVIEW', roomId: frame.roomId, meta: frame.meta })
          break
        }
        case 'agent_event':
          dispatch({ type: 'ADD_EVENT', event: frame.event })
          maybeNotifyForEvent(frame.event)
          break
        case 'item_delta':
          dispatch({ type: 'ITEM_DELTA', itemId: frame.itemId, delta: frame.delta })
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
        case 'announcement':
          // 站点公告实时到达。展示、按 id 关闭、只显示最新一条全在
          // AnnouncementBanner 里 —— store 只管存进列表。
          dispatch({ type: 'ANNOUNCEMENT_ADD', announcement: frame.announcement })
          break
        case 'error':
          if (!authConfirmedRef.current && stateRef.current.authStatus === 'restoring') {
            // The cached token was rejected by the server — bounce back to the join page.
            clearAuth()
            dispatch({ type: 'LOGOUT' })
            socket.close()
          } else {
            dispatch({ type: 'SET_ERROR', error: frame.error })
            /*
             * 编辑的乐观回滚：`error` 帧是协议里唯一的失败通道，且不带
             * messageId——没法只精确回滚"这一次"失败的那条编辑。折中：
             * 但凡还有编辑没等到 `message_edited` 确认，这里全部回滚。
             * 编辑本来就是单人单条消息在编的低频操作，多条同时在途的概率
             * 极低；错杀一条没确认的编辑（本来会成功）好过错放一条真失败
             * 的编辑（本地文字停留在没保存成功的状态，用户却以为发出去了）。
             */
            if (pendingEditsRef.current.size > 0) {
              for (const [messageId, rec] of pendingEditsRef.current) {
                dispatch({
                  type: 'MESSAGE_TEXT_SET',
                  roomId: rec.roomId,
                  messageId,
                  text: rec.previousText,
                  editedAt: rec.previousEditedAt,
                })
              }
              pendingEditsRef.current.clear()
            }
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
  //
  // A REJECTION (401, or any other status the server bothered to answer with)
  // means the session itself is the problem — bounce to the login page as
  // before. A request that never got a response at all (server unreachable,
  // or timed out — see api.isNetworkFailure) means nothing is wrong with the
  // session; the cached token/user are left untouched and `serverDown` flips
  // on so App.tsx shows ServerDownScreen instead of guessing. `bootRetryTick`
  // is in the deps purely so retryConnection()/the auto-poll below can force
  // this effect to run again without authStatus or token having changed.
  useEffect(() => {
    if (state.authStatus !== 'restoring' || !state.token) return
    const token = state.token
    let cancelled = false
    api
      .getMe(token, BOOT_TIMEOUT_MS)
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
      .catch((err) => {
        if (cancelled) return
        if (api.isNetworkFailure(err)) {
          dispatch({ type: 'SET_SERVER_DOWN', down: true })
          return
        }
        // A real rejection (401 etc): the stored token is unusable for this
        // run; bounce to the login page rather than render a shell whose
        // every request will fail.
        forceSignOut()
      })
    return () => {
      cancelled = true
    }
  }, [state.authStatus, state.token, state.bootRetryTick, forceSignOut])

  // Fresh (never-logged-in) clients have no cached token, so they never enter
  // the effect above — but GET /api/auth/bootstrap-status is still their
  // FIRST request, and it deserves the same "server unreachable" handling.
  // Owning the fetch here (rather than in JoinPage) means both boot paths
  // funnel into the same serverDown flag; JoinPage just reads
  // state.bootstrapStatus.
  useEffect(() => {
    if (state.authStatus !== 'unauthenticated') return
    let cancelled = false
    api
      .getBootstrapStatus(BOOT_TIMEOUT_MS)
      .then((status) => {
        if (!cancelled) dispatch({ type: 'SET_BOOTSTRAP_STATUS', status })
      })
      .catch((err) => {
        if (cancelled) return
        if (api.isNetworkFailure(err)) {
          dispatch({ type: 'SET_SERVER_DOWN', down: true })
        }
        // A real (non-network) rejection here is unexpected for this
        // endpoint; leave bootstrapStatus null and let JoinPage fall back to
        // its default flow (login tab, invite code shown) same as before.
      })
    return () => {
      cancelled = true
    }
  }, [state.authStatus, state.bootRetryTick])

  // Auto-recovery: while the boot phase is stuck on an unreachable server,
  // retry every 5s with no user action needed — bumping bootRetryTick just
  // re-triggers whichever of the two effects above is currently relevant
  // (only one can be, since serverDown only ever gets set from 'restoring'
  // or 'unauthenticated', never 'authenticated' — see the AppState comment
  // on `serverDown`). A success flips serverDown back off via SET_AUTH /
  // SET_BOOTSTRAP_STATUS, which unmounts this effect along with
  // ServerDownScreen.
  useEffect(() => {
    if (!state.serverDown) return
    const id = window.setInterval(() => dispatch({ type: 'BOOT_RETRY' }), SERVER_DOWN_POLL_MS)
    return () => window.clearInterval(id)
  }, [state.serverDown])

  // Load the room list once authenticated.
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listRooms(state.token)
      .then(({ rooms }) => dispatch({ type: 'SET_ROOMS', rooms }))
      .catch(reportError)
  }, [state.authStatus, state.token, reportError])

  // 侧栏文件夹分组：REST only，登录后拉一次。失败不打断主流程——没有分组
  // 只是退化成"全部未分组"，不该让整个侧栏因此报错。
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listFolders(state.token)
      .then(({ folders, assignments }) => dispatch({ type: 'SET_FOLDERS', folders, assignments }))
      .catch(() => {})
  }, [state.authStatus, state.token])

  // 会话层置顶/免打扰（Wave A3/A4）：同上，REST only，登录后拉一次。失败
  // 不打断主流程——没有偏好只是退化成"全部未置顶/未免打扰"。
  useEffect(() => {
    if (state.authStatus !== 'authenticated' || !state.token) return
    api
      .listRoomPrefs(state.token)
      .then(({ prefs }) => dispatch({ type: 'SET_ROOM_PREFS', prefs }))
      .catch(() => {})
  }, [state.authStatus, state.token])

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

  // 未读数不再从旧的 /api/unread 拉：协议定稿后 GET /api/rooms 的
  // RoomWithMeta + room_preview 帧是唯一权威。（实测旧接口还在但已经
  // 与 rooms meta 脱节 —— 返回全 0 且没有摘要，拿它兜底反而把真数据洗掉。）

  // 浏览器标签页：总未读 → 标题 (N) Crewmind + favicon 红点。
  // 当前正看着的房间不计入（随看随读）。
  // 免打扰房间不计入标签页角标（协议：muted 房间「不弹通知」的一部分）——
  // 房间行自己的灰点仍然显示未读，只是不再拉高这个全局总数。
  useEffect(() => {
    let total = 0
    for (const [roomId, meta] of Object.entries(state.roomMeta)) {
      if (roomId === state.currentRoomId) continue
      if (state.roomPrefs[roomId]?.muted) continue
      total += meta.unreadCount || 0
    }
    applyTabUnread(total)
  }, [state.roomMeta, state.currentRoomId, state.roomPrefs])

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
      dispatch({ type: 'CLEAR_ROOM_UNREAD', roomId })
      socketRef.current?.joinRoom(roomId)
      const token = stateRef.current.token
      if (!token) return
      try {
        const { messages, events, hasMore } = await api.listMessages(token, roomId)
        dispatch({ type: 'PRELOAD_ROOM', roomId, messages, events, hasMore })
      } catch (err) {
        reportError(err)
      }
      // 已读上报统一走 ws 的 mark_read 帧（哨兵进视口触发）；
      // 旧的时间戳版 POST /api/rooms/:id/read 已随 /api/unread 一起下线。
    },
    [reportError],
  )

  const createRoom = useCallback(async (name: string, opts?: { kind?: 'workbench' }) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const trimmed = name.trim()
    if (!trimmed) throw new Error(opts?.kind === 'workbench' ? '请输入会话名称' : '请输入群名称')
    const { room } = await api.createRoom(token, trimmed, opts)
    dispatch({ type: 'ADD_ROOM', room })
    return room
  }, [])

  /**
   * 成员私聊（W2）—— POST /api/dm 幂等：同一对成员重复调用返回既有 dm 房，
   * 所以调用方（UserAvatar 资料卡的「发起私聊」按钮、群头像点开）不需要
   * 自己先判断"是不是已经聊过"。ADD_ROOM 本身也是去重的（见 reducer），
   * 两层幂等叠在一起，重复点这个按钮永远落进同一间房，不会长出第二间。
   */
  const startDm = useCallback(async (userId: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { room } = await api.createDm(token, userId)
    dispatch({ type: 'ADD_ROOM', room })
    return room
  }, [])

  /**
   * 手动重拉整份房间列表——手机端列表页的下拉刷新用这个（RoomList.tsx）。
   * 跟登录时那次自动拉取走的是同一个 SET_ROOMS，语义上就是"当作刚登录
   * 那次重新跑一遍"，不需要额外的 reducer 分支。
   */
  const reloadRooms = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { rooms } = await api.listRooms(token)
    dispatch({ type: 'SET_ROOMS', rooms })
  }, [])

  /**
   * Wave B1 上翻加载一页更早的历史（Timeline 顶部哨兵触发，或 A6 定位超窗
   * 时逐页回溯）。防抖与终止条件全在这里、用 `stateRef`（永远最新，不依赖
   * 调用方传对不对状态）判定，调用方只管"我想翻一页"，不用自己先查
   * loadingOlder/hasMoreHistory/historyLoaded：
   *   · 首屏历史还没落地（historyLoaded 为 false）→ 直接返回——联调实测
   *     踩过的坑：顶部哨兵可能在首屏内容还很短时就已经"在视口里"了，这时
   *     真去翻页会撞上随后 WS room_history 帧把 messages 整体换成完整
   *     历史那一下（那不是前插，是首屏数据整体到位），细节见
   *     Timeline.tsx `triggerLoadOlder` 旁那条更长的注释。
   *   · 已经在翻这一页 → 直接返回（同一页请求进行中不重发）。
   *   · 已确认没有更早的了 → 直接返回。
   *   · 本端一条服务端消息都还没有（房间没进过/全是本地占位）→ 没有
   *     `before` 游标可用，直接返回——首屏历史自会把这填上。
   * `before` 取本端当前最老的一条**服务端**消息 id——本地乐观占位
   * （`local-` 前缀，如乐观上传提示行）不是服务端认得的游标，会被拒
   * 400，必须跳过。
   */
  const loadOlderMessages = useCallback(
    async (roomId: string) => {
      const token = stateRef.current.token
      if (!token) return
      const room = stateRef.current.roomData[roomId]
      if (!room || !room.historyLoaded || room.loadingOlder || !room.hasMoreHistory) return
      const oldest = room.messages.find((m) => !m.id.startsWith('local-'))
      if (!oldest) return
      dispatch({ type: 'LOAD_OLDER_START', roomId })
      try {
        const { messages, events, hasMore } = await api.listMessages(token, roomId, {
          before: oldest.id,
          limit: HISTORY_PAGE_SIZE,
        })
        dispatch({ type: 'LOAD_OLDER_DONE', roomId, messages, events, hasMore })
      } catch (err) {
        dispatch({ type: 'LOAD_OLDER_FAILED', roomId })
        reportError(err)
      }
    },
    [reportError],
  )

  /* ------------------------------------------------------------------
   * 发送状态（协议 clientMsgId 语义）
   * ------------------------------------------------------------------
   * 发消息 = 本地乐观插入 pending 气泡 + 发帧。收到带同一 clientMsgId 的
   * message 帧即回执（ADD_MESSAGE reducer 里出列）；10 秒无回执或断线
   * → 失败态（气泡旁红色感叹，点击用同一 id 重试）；重连成功后整个
   * pending 队列自动重发 —— 服务端若已收到过，同 id 幂等去重是它的事，
   * 客户端这边收到回执时按 clientMsgId 出列，永远不会显示两条。
   */
  const pendingTimersRef = useRef<Map<string, number>>(new Map())

  const armPendingTimer = useCallback((clientMsgId: string, roomId: string) => {
    const timers = pendingTimersRef.current
    const old = timers.get(clientMsgId)
    if (old !== undefined) window.clearTimeout(old)
    timers.set(
      clientMsgId,
      window.setTimeout(() => {
        timers.delete(clientMsgId)
        const queue = stateRef.current.pendingMessages[roomId]
        if (queue?.some((p) => p.clientMsgId === clientMsgId && p.status === 'sending')) {
          dispatch({ type: 'PENDING_STATUS', roomId, clientMsgId, status: 'failed' })
        }
      }, SEND_TIMEOUT_MS),
    )
  }, [])

  const sendPendingFrame = useCallback((p: PendingMessage) => {
    sendClientFrame(socketRef.current, {
      type: 'send_message',
      roomId: p.roomId,
      text: p.text,
      ...(p.threadId ? { threadId: p.threadId } : {}),
      ...(p.replyTo ? { replyToMessageId: p.replyTo.messageId } : {}),
      ...(p.mentions ? { mentions: p.mentions } : {}),
      clientMsgId: p.clientMsgId,
    })
  }, [])

  const sendMessage = useCallback(
    (
      text: string,
      threadId?: string,
      replyTo?: { messageId: string; senderName: string; digest: string },
      mentions?: { userIds?: string[]; all?: boolean },
    ) => {
      const roomId = stateRef.current.currentRoomId
      if (!roomId) return
      const trimmed = text.trim()
      if (!trimmed) return
      const pending: PendingMessage = {
        clientMsgId: newClientMsgId(),
        roomId,
        text: trimmed,
        threadId,
        createdAt: Date.now(),
        status: 'sending',
        replyTo,
        mentions,
      }
      dispatch({ type: 'PENDING_ADD', message: pending })
      sendPendingFrame(pending)
      armPendingTimer(pending.clientMsgId, roomId)
    },
    [armPendingTimer, sendPendingFrame],
  )

  /** 表情回应（Wave A2）：一人一条消息最多一个，服务端负责"再点=取消/点别的=替换"的语义。 */
  const reactMessage = useCallback((roomId: string, messageId: string, emoji: ReactionEmoji) => {
    sendClientFrame(socketRef.current, { type: 'react_message', roomId, messageId, emoji })
  }, [])

  const retryPending = useCallback(
    (clientMsgId: string) => {
      const cur = stateRef.current
      for (const [roomId, queue] of Object.entries(cur.pendingMessages)) {
        const p = queue.find((x) => x.clientMsgId === clientMsgId)
        if (!p) continue
        dispatch({ type: 'PENDING_STATUS', roomId, clientMsgId, status: 'sending' })
        sendPendingFrame(p)
        armPendingTimer(clientMsgId, roomId)
        return
      }
    },
    [armPendingTimer, sendPendingFrame],
  )

  // 断线 → 发送中的全部转失败；重连成功 → pending 队列自动重发（同一批 id）。
  useEffect(() => {
    const cur = stateRef.current
    if (state.wsStatus === 'open') {
      for (const [roomId, queue] of Object.entries(cur.pendingMessages)) {
        for (const p of queue) {
          if (p.status === 'failed') {
            dispatch({ type: 'PENDING_STATUS', roomId, clientMsgId: p.clientMsgId, status: 'sending' })
          }
          sendPendingFrame(p)
          armPendingTimer(p.clientMsgId, roomId)
        }
      }
    } else if (state.wsStatus === 'reconnecting' || state.wsStatus === 'closed') {
      for (const [roomId, queue] of Object.entries(cur.pendingMessages)) {
        for (const p of queue) {
          if (p.status === 'sending') {
            dispatch({ type: 'PENDING_STATUS', roomId, clientMsgId: p.clientMsgId, status: 'failed' })
          }
          const timer = pendingTimersRef.current.get(p.clientMsgId)
          if (timer !== undefined) {
            window.clearTimeout(timer)
            pendingTimersRef.current.delete(p.clientMsgId)
          }
        }
      }
    }
  }, [state.wsStatus, armPendingTimer, sendPendingFrame])

  const recallMessage = useCallback((roomId: string, messageId: string) => {
    // 服务端校验身份 / 窗口 / 是否已撤回，失败走 error 帧 → 错误横幅；
    // 成功以 message_recalled 广播回来（含发起者自己），本地不做乐观改写。
    sendClientFrame(socketRef.current, { type: 'recall_message', roomId, messageId })
  }, [])

  /**
   * Wave B 消息编辑：跟 recall 不同，这里**做乐观改写**——Composer 关掉
   * 编辑态是即时的，气泡也该跟着即时变，不用等一整趟往返才看见自己刚改的
   * 文字。回滚记录进 pendingEditsRef（按 messageId 存编辑前的 text/
   * editedAt），`message_edited` 帧到达时确认删除，失败则由 socket.onFrame
   * 的 'error' 分支统一回滚（协议的 error 帧不带 messageId，没法精确对应
   * 某一次编辑，见那里的详细注释）。
   */
  const editMessage = useCallback((roomId: string, messageId: string, text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const existing = stateRef.current.roomData[roomId]?.messages.find((m) => m.id === messageId)
    if (!existing) return
    pendingEditsRef.current.set(messageId, { roomId, previousText: existing.text, previousEditedAt: existing.editedAt })
    dispatch({ type: 'MESSAGE_TEXT_SET', roomId, messageId, text: trimmed, editedAt: Date.now() })
    sendClientFrame(socketRef.current, { type: 'edit_message', roomId, messageId, text: trimmed })
  }, [])

  const markRead = useCallback((roomId: string, messageId: string) => {
    sendClientFrame(socketRef.current, { type: 'mark_read', roomId, messageId })
    // 本地把该房间的未读清零（上报的语义就是"最新一条我看到了"）。
    // 「以下是新消息」分隔线不受影响 —— 它认的是进群那一刻的快照。
    dispatch({ type: 'CLEAR_ROOM_UNREAD', roomId })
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
   * 管家询问式能力加载的回答帧。走 sendClientFrame 而不是给 ws.ts 加方法
   * （文件所有权见 utils/clientFrames.ts 顶注）；乐观关卡，服务端的
   * capability_resolved 回声兜底一致性 —— 与 resolveConflict 同一套路。
   */
  const resolveCapability = useCallback((promptId: string, accept: boolean) => {
    sendClientFrame(socketRef.current, { type: 'resolve_capability', promptId, accept })
    dispatch({ type: 'CAPABILITY_PROMPT_REMOVE', promptId })
  }, [])

  const dismissCapabilityPrompt = useCallback((promptId: string) => {
    dispatch({ type: 'CAPABILITY_PROMPT_REMOVE', promptId })
  }, [])

  const clearResolvedCapabilityInfo = useCallback((promptId: string) => {
    dispatch({ type: 'CLEAR_RESOLVED_CAPABILITY_INFO', promptId })
  }, [])

  /**
   * 路线 1 · 工作台：应答一条 approval_prompt。走 sendClientFrame（同
   * resolveCapability 的理由，见 utils/clientFrames.ts 顶注）——不乐观改本地
   * 状态，approval_resolved 回声一到就已经在 roomData.events 里了
   * （ADD_EVENT 对所有 AgentEvent 一视同仁地追加），ApprovalCard 直接从那
   * 读，不需要这里维护一份影子状态。
   */
  const resolveApproval = useCallback((approvalId: string, decision: ApprovalDecision) => {
    sendClientFrame(socketRef.current, { type: 'resolve_approval', approvalId, decision })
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

  const loadModels = useCallback(async (roomId?: string) => {
    const token = stateRef.current.token
    if (!token) return
    const { models } = await api.listModels(token, roomId)
    dispatch({ type: 'SET_MODELS', models, roomId })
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

  const renameRoomAction = useCallback(async (roomId: string, name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { room } = await api.renameRoom(token, roomId, name)
    dispatch({ type: 'UPDATE_ROOM', room })
    return room
  }, [])

  const loadTeams = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { teams } = await api.listTeams(token)
    dispatch({ type: 'SET_TEAMS', teams })
  }, [])

  const createTeamAction = useCallback(async (name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { team } = await api.createTeam(token, name)
    dispatch({ type: 'UPSERT_TEAM', team })
    return team
  }, [])

  const renameTeamAction = useCallback(async (id: string, name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { team } = await api.renameTeam(token, id, name)
    dispatch({ type: 'UPSERT_TEAM', team })
    return team
  }, [])

  const deleteTeamAction = useCallback(async (id: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    await api.deleteTeam(token, id)
    dispatch({ type: 'REMOVE_TEAM', id })
  }, [])

  const addTeamMemberAction = useCallback(async (teamId: string, userId: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { team } = await api.addTeamMember(token, teamId, userId)
    dispatch({ type: 'UPSERT_TEAM', team })
    return team
  }, [])

  const removeTeamMemberAction = useCallback(async (teamId: string, userId: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { team } = await api.removeTeamMember(token, teamId, userId)
    dispatch({ type: 'UPSERT_TEAM', team })
    return team
  }, [])

  const updateRoomTeamAction = useCallback(async (roomId: string, teamId: string | null) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { room } = await api.updateRoomTeam(token, roomId, teamId)
    dispatch({ type: 'UPDATE_ROOM', room })
    return room
  }, [])

  const loadFolders = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { folders, assignments } = await api.listFolders(token)
    dispatch({ type: 'SET_FOLDERS', folders, assignments })
  }, [])

  const createFolderAction = useCallback(async (name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { folder } = await api.createFolder(token, name)
    dispatch({ type: 'UPSERT_FOLDER', folder })
    return folder
  }, [])

  const renameFolderAction = useCallback(async (id: string, name: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    const { folder } = await api.renameFolder(token, id, name)
    dispatch({ type: 'UPSERT_FOLDER', folder })
    return folder
  }, [])

  const deleteFolderAction = useCallback(async (id: string) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    await api.deleteFolder(token, id)
    dispatch({ type: 'REMOVE_FOLDER', id })
  }, [])

  const assignRoomFolderAction = useCallback(async (roomId: string, folderId: string | null) => {
    const token = stateRef.current.token
    if (!token) throw new Error('未登录')
    // 乐观更新：分组是纯本地展示状态，等服务端确认再回滚体验更差。
    dispatch({ type: 'SET_ROOM_FOLDER', roomId, folderId })
    try {
      await api.assignRoomFolder(token, roomId, folderId)
    } catch (err) {
      // 失败就把这一条分配拉回来 —— 重新拉一次全量最简单也最不会漂。
      void loadFolders()
      throw err
    }
  }, [loadFolders])

  const loadRoomPrefs = useCallback(async () => {
    const token = stateRef.current.token
    if (!token) return
    const { prefs } = await api.listRoomPrefs(token)
    dispatch({ type: 'SET_ROOM_PREFS', prefs })
  }, [])

  /**
   * Shared by setRoomPinned/setRoomMuted below: optimistic update against
   * whichever field wasn't touched (so pinning a room doesn't clobber an
   * existing mute, and vice versa — same partial-merge contract as the PUT
   * endpoint itself). Rolls back by re-pulling the full list on failure,
   * same "simplest thing that can't drift" choice as assignRoomFolderAction.
   */
  const putRoomPrefAction = useCallback(
    async (roomId: string, patch: { pinned?: boolean; muted?: boolean }) => {
      const token = stateRef.current.token
      if (!token) throw new Error('未登录')
      const existing = stateRef.current.roomPrefs[roomId] ?? { pinned: false, muted: false }
      const next = { pinned: patch.pinned ?? existing.pinned, muted: patch.muted ?? existing.muted }
      dispatch({ type: 'SET_ROOM_PREF', roomId, pinned: next.pinned, muted: next.muted })
      try {
        await api.putRoomPref(token, roomId, patch)
      } catch (err) {
        void loadRoomPrefs()
        throw err
      }
    },
    [loadRoomPrefs],
  )

  const setRoomPinned = useCallback(
    (roomId: string, pinned: boolean) => putRoomPrefAction(roomId, { pinned }),
    [putRoomPrefAction],
  )
  const setRoomMuted = useCallback(
    (roomId: string, muted: boolean) => putRoomPrefAction(roomId, { muted }),
    [putRoomPrefAction],
  )

  const retryConnection = useCallback(() => {
    dispatch({ type: 'BOOT_RETRY' })
  }, [])

  const actions = useMemo<AppActions>(
    () => ({
      login,
      register,
      logout,
      selectRoom,
      createRoom,
      startDm,
      reloadRooms,
      loadOlderMessages,
      sendMessage,
      retryPending,
      recallMessage,
      editMessage,
      reactMessage,
      markRead,
      cancelTask,
      retryTask,
      resolveConflict,
      dismissConflict,
      clearResolvedConflictInfo,
      resolveCapability,
      dismissCapabilityPrompt,
      clearResolvedCapabilityInfo,
      resolveApproval,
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
      renameRoom: renameRoomAction,
      loadTeams,
      createTeam: createTeamAction,
      renameTeam: renameTeamAction,
      deleteTeam: deleteTeamAction,
      addTeamMember: addTeamMemberAction,
      removeTeamMember: removeTeamMemberAction,
      updateRoomTeam: updateRoomTeamAction,
      loadFolders,
      createFolder: createFolderAction,
      renameFolder: renameFolderAction,
      deleteFolder: deleteFolderAction,
      assignRoomFolder: assignRoomFolderAction,
      setRoomPinned,
      setRoomMuted,
      retryConnection,
    }),
    [
      login,
      register,
      logout,
      selectRoom,
      createRoom,
      startDm,
      reloadRooms,
      loadOlderMessages,
      sendMessage,
      retryPending,
      recallMessage,
      editMessage,
      reactMessage,
      markRead,
      cancelTask,
      retryTask,
      resolveConflict,
      dismissConflict,
      clearResolvedConflictInfo,
      resolveCapability,
      dismissCapabilityPrompt,
      clearResolvedCapabilityInfo,
      resolveApproval,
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
      renameRoomAction,
      loadTeams,
      createTeamAction,
      renameTeamAction,
      deleteTeamAction,
      addTeamMemberAction,
      removeTeamMemberAction,
      updateRoomTeamAction,
      loadFolders,
      createFolderAction,
      renameFolderAction,
      deleteFolderAction,
      assignRoomFolderAction,
      setRoomPinned,
      setRoomMuted,
      retryConnection,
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
