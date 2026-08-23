// Crewmind shared protocol — the single source of truth for server<->client contracts.
// Both apps import these types; do not duplicate them locally.

export interface User {
  id: string
  name: string
  /**
   * Profile picture. Either `preset:<id>` (client maps to a built-in art
   * asset) or a server URL (`/api/users/:id/avatar?v=<n>`) for an uploaded
   * image. Absent = render the initial-letter tile.
   */
  avatar?: string
}

export interface Room {
  id: string
  name: string
  createdAt: number
  /** Provider the room's agent runs on. Unset = server default. */
  providerId?: string
  /** Model within that provider. Unset = provider default. */
  model?: string
  /**
   * 团队空间归属 (2026-08-22)。房间所属团队决定它能用哪些模型来源：
   * resolveTaskTarget/模型选择器只允许「该团队的 provider + 全局 provider」。
   * unset = 不属于任何团队（只能用全局 provider）。建群时若创建者恰好属于
   * 一个团队则自动归入该团队，否则留空；管理员可 PATCH /api/rooms/:id/team
   * 改归属。团队不改变房间可见性（仍由 memberIds 决定），只圈定模型来源。
   */
  teamId?: string
  /** Members who can see this room. A room is only ever returned to its members. */
  memberIds: string[]
  /**
   * A personal workspace auto-created for one user on first login. It behaves
   * like any other room but starts with a single member and its own name.
   */
  isPersonal?: boolean
  /**
   * 路线 1 · 模式切换 (2026-08-21)。'workbench' = 个人工作台会话：一个人 ×
   * 一位同事，深度干活，item 流全量渲染（见 Work items 一节）。缺省 = 'chat'
   * （普通群聊，包括 isPersonal 的老个人工作台——那是一个"只有自己的群"，
   * 不是 workbench）。workbench 会话在侧栏「工作台」分区列出，权重高于群聊。
   * 人类消息免 @ 直达绑定同事（不是群聊，不需要艾特才响应；S4 2026-08-21）。
   *
   * 'dm' = 成员私聊 (2026-08-21 用户定版，三端支持)：恰好两个人类成员的
   * 纯 IM 会话——没有 agent、没有小柯、没有任务，@ 不解析、不弹管家欢迎。
   * 语义规则：
   *   - 创建走 POST /api/dm { userId }，幂等——同一对成员只存在一个 dm 房，
   *     重复创建返回既有的那间。只能对同群可见的成员发起（可见性隔离沿用）。
   *   - 不可加人（成员端点对 dm 一律 400）、不可雇 agent、不可派任务。
   *     注意：裸 `@agent`/`@butler` 在普通群会触发"自动雇人"，dm 房由服务端
   *     在 ws 入口层显式拦截（不只是"解析不到"，是主动 no-op）。
   *   - 消息/文件/撤回/已读/转发/搜索等既有房间机制全部照常工作。
   *   - `name` 存两人名字的组合作兜底；客户端 SHOULD 显示"对方"的名字和
   *     头像（对每个观看者各自不同），列表归入群聊模式下的「私聊」分组。
   */
  kind?: 'chat' | 'workbench' | 'dm'
  /** workbench only: 本会话绑定的那位同事。整个会话只有这一个 agent。 */
  boundAgentMemberId?: string
}

export type MessageKind = 'user' | 'agent' | 'system'

export interface ChatMessage {
  id: string
  roomId: string
  kind: MessageKind
  senderId: string // user id, or 'agent' for agent messages
  senderName: string
  /**
   * Which hired colleague actually said this (agent messages only). Added
   * 2026-08-21: `senderId` stays the historical 'agent' placeholder for
   * compatibility, but clients need the real member for avatars/profiles —
   * M2 排查发现 web 只能靠翻 butler_plan 事件反查，属自愈不属正解。服务端
   * 在 agent 任务回复落库时写入；管家（小柯）的消息不带此字段。
   */
  agentMemberId?: string
  text: string
  createdAt: number
  /**
   * 结构化提及（Wave B, 2026-08-22——取代脆弱的显示名子串匹配）。
   * Composer 的 @ 选择器在选中那一刻解析出确定的 id 集合随消息提交；
   * 服务端只信这里的 id，不再对文本做子串猜测（unreadMention/提示音/
   * 角标一律以此为准）。`all`=@所有人（仅人类成员语义，agent 不在内）。
   * 老消息无此字段——历史的子串推断结果不迁移、不回溯。
   */
  mentions?: { userIds?: string[]; all?: boolean }
  /**
   * 消息编辑（Wave B, 2026-08-22）。仅本人、仅纯文本消息（file/forward/
   * 已撤回不可编辑）、EDIT_WINDOW_MS 内。编辑后 text 即新文本，气泡角落
   * 渲染「已编辑」标记；不保留历史版本（协议层面——DB 想留审计是存储
   * 策略）。搜索索引与会话摘要同步更新。
   */
  editedAt?: number
  /**
   * 引用回复 (Wave A1, 2026-08-21)。发送时带 `send_message.replyToMessageId`，
   * 服务端校验同房存在后**快照** senderName 与摘要（文本截 80 字；文件=
   * «[文件] 名称»；转发=标题）——快照语义：原消息之后被撤回，引用条不回溯、
   * 保持发送时刻的样子（微信同款）。点击引用条=定位到原消息（A6 locate）。
   */
  replyTo?: { messageId: string; senderName: string; digest: string }
  taskId?: string // present on agent messages produced by a task
  /**
   * Task threads are the unit of collaboration: a message with `threadId` set
   * is addressed to that task's agent instead of starting a new task. The main
   * chat flow (no threadId) is where new tasks begin.
   */
  threadId?: string
  /**
   * Present when this message is a forwarded chat-record bundle (微信式合并转发).
   * The bundle renders as a collapsed card; readers open it to see the records.
   */
  forward?: ForwardBundle
  /**
   * Present when this message IS a file (IM file-message semantics: "sending
   * a file" is a message like any other). Uploads create one of these; it is
   * what makes a human-sent file selectable, quotable and forwardable. The
   * legacy `file_uploaded` EVENT remains for history replay, but new uploads
   * are message-first.
   */
  file?: MessageFile
  /**
   * Echo of the sender's `clientMsgId` from `send_message`. This is the send
   * receipt: the sender's optimistic pending bubble matches on it and flips
   * to "sent". Present on the broadcast for everyone (harmless — it is just
   * an opaque id), but only the sender will recognize it.
   */
  clientMsgId?: string
  /**
   * Set when the sender recalled (撤回) this message. The row STAYS in the
   * timeline at its original position, rendered as a centered system line
   * («X 撤回了一条消息» — clients compare senderId with their own user id to
   * say «你撤回了一条消息»). When set, `text` is serialized as '' and `file` /
   * `forward` are omitted — the original content never reaches clients again.
   * The server keeps the original in the DB for audit, but that is storage
   * policy, not protocol: no endpoint returns it.
   *
   * Recall is allowed only for one's OWN messages within RECALL_WINDOW_MS of
   * `createdAt` (server-authoritative clock). Recalling a file message does
   * NOT delete the file from the shared folder — the folder is the source of
   * truth for files; the recall only removes the announcement.
   */
  recalledAt?: number
  /**
   * 该消息当前的表情回应聚合（Wave A2）。room_history 与消息序列化出口内联；
   * 实时变更走 `message_reactions` 帧覆盖。空数组与缺省等价（省略）。
   */
  reactions?: MessageReactionGroup[]
}

/** How long after sending a message its author may recall it. */
export const RECALL_WINDOW_MS = 2 * 60 * 1000

/** 发出后多久内可编辑自己的纯文本消息（对齐 WhatsApp 的 15 分钟量级）。 */
export const EDIT_WINDOW_MS = 15 * 60 * 1000

// ---------------------------------------------------------------------------
// 表情回应 reactions（Wave A2, 2026-08-21）
// ---------------------------------------------------------------------------
//
// 固定表情集（DESIGN §11 禁的是 emoji 当图标；消息内容层不受限，但集合收敛）。
// 语义：一条消息一人**最多一个**回应——再点同一个=取消，点别的=替换。
// 存储 message_reactions(message_id, user_id, emoji, created_at)。
// 广播：任何变更向全房发 `message_reactions` 帧（该消息的**全量**聚合，不发增量
// ——聚合体积小，全量幂等，免去客户端合并逻辑）。历史消息的回应随 room_history
// 附带（messages 里内联 reactions 字段，序列化出口统一）。

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '👀'] as const
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number]

/** 一条消息上一种表情的聚合。userNames 供「谁点的」浮层，顺序=点的先后。 */
export interface MessageReactionGroup {
  emoji: ReactionEmoji
  userIds: string[]
  userNames: string[]
}

// ---------------------------------------------------------------------------
// Room list previews & read state (微信式群列表)
// ---------------------------------------------------------------------------
//
// The sidebar shows, per room, a one-line digest of the latest message plus an
// unread count. Both are PER-USER views (your unread count is yours alone), so
// they ride on per-connection frames, never on room broadcasts.
//
// Read state is server-side: the client reports "I have seen up to message X"
// (`mark_read`), the server stores (userId, roomId) -> lastReadMessageId.
// Everything else — unread counts, the «以下是新消息» divider position, the
// browser-tab badge — derives from that one fact.

/** One-line digest of a room's most recent message, for the room list. */
export interface RoomLastMessage {
  senderId: string
  senderName: string
  kind: MessageKind
  /**
   * Digest text, already prepared server-side: file messages arrive as
   * «[文件] 名称», forward bundles as their title, recalled messages as
   * «撤回了一条消息» (client prefixes the sender name). Plain messages are
   * the raw text — the client truncates to one line.
   */
  text: string
  createdAt: number
  /**
   * Set when the digested message was recalled. Clients MUST branch on this,
   * not on the digest text — someone typing the literal words «撤回了一条消息»
   * must not be rendered as a recall.
   */
  recalled?: true
}

/** Per-user room-list metadata. Every field derives from server read state. */
export interface RoomListMeta {
  lastMessage?: RoomLastMessage
  /**
   * Messages after this user's last-read marker. Capped server-side at 99;
   * clients render the cap value itself as «99+» (a count that reaches the
   * cap is indistinguishable from one that exceeded it).
   */
  unreadCount: number
  /** True when any UNREAD message @-mentions this user (drives the Clay badge). */
  unreadMention: boolean
}

/** What GET /api/rooms and `room_upsert` actually carry: room + this user's meta. */
export interface RoomWithMeta extends Room, RoomListMeta {}

// ---------------------------------------------------------------------------
// Room folders — PER-USER sidebar organization (决策 2026-08-16)
// ---------------------------------------------------------------------------
//
// Folders are personal: how one member groups the room list never affects
// anyone else (Slack-sections semantics, not Discord categories). They are
// pure presentation — membership, unread state and previews are untouched.
// A room not assigned to any folder sits in the implicit ungrouped section.
// Server stores (userId, folderId, name, order) + (userId, roomId -> folderId).
// No WS frames: REST only, loaded with the room list; a collapsed folder
// shows the sum of its rooms' unread counts client-side.

export interface RoomFolder {
  id: string
  name: string
  /** Sort position among the user's folders, ascending. */
  order: number
}

// GET    /api/me/folders                 -> { folders: RoomFolder[], assignments: Record<string /*roomId*/, string /*folderId*/> }
//        Assignments referencing rooms the user has since left are pruned
//        server-side; folders may be empty.
// POST   /api/me/folders  { name }       -> { folder }   (name 1–24 chars, unique per user, 409 on dup)
// PATCH  /api/me/folders/:id { name?, order? } -> { folder }
// DELETE /api/me/folders/:id             -> { ok: true } (its rooms fall back to ungrouped)
// PUT    /api/me/folders/assign { roomId, folderId } -> { ok: true }
//        `folderId: null` moves the room back to ungrouped. Caller must be a
//        member of the room; folder must be the caller's own.

// ---------------------------------------------------------------------------
// Forwarded chat records — cross-room sharing without breaking room isolation
// ---------------------------------------------------------------------------
//
// Records are COPIED into the bundle at forward time (denormalized snapshot):
// the target room must never need read access to the source room's history.
// Files referenced by forwarded records are likewise COPIED into the target
// room's workspace — a member who can see the bundle can always open its
// files, and later changes/deletion in the source room don't reach into it.

/** A file payload carried by a chat message — the IM "file message". */
export interface MessageFile {
  name: string
  relPath: string
  size: number
}

export interface ForwardedRecordItem {
  senderName: string
  kind: MessageKind
  text: string
  /** Original send time of the record, not the forward time. */
  sentAt: number
  /** A file the record carried; relPath points at the COPY in the target room. */
  file?: MessageFile
}

export interface ForwardBundle {
  /** e.g. 「产品调研项目」的聊天记录. */
  title: string
  sourceRoomName: string
  /** Chronological. Capped server-side at 100 records per bundle. */
  records: ForwardedRecordItem[]
}

/**
 * The room's shared folder is partitioned by ORIGIN, not by topic, so nobody
 * has to file things by hand and agents know where to look and where to put
 * what they make.
 */
export type FilePartition =
  /** Material members uploaded. */
  | 'uploads'
  /** What agents produced. */
  | 'outputs'
  /** Finished work a human deliberately filed. */
  | 'archive'

/** Held while a human has the file open in the in-browser editor. */
export interface FileLock {
  userId: string
  userName: string
  since: number
  /** Locks expire if the editor stops sending heartbeats. */
  expiresAt: number
}

export interface WorkspaceFile {
  name: string
  relPath: string // path relative to the room workspace root
  size: number
  mtime: number
  downloadUrl: string // e.g. /api/rooms/:id/files/download?path=<relPath>
  partition: FilePartition
  /** Whether this room's editor can open it for real editing. */
  editable?: boolean
  /** Present while someone is editing; agents wait rather than overwrite. */
  lock?: FileLock
}

/** Everything the client needs to mount the embedded document editor. */
export interface EditorSession {
  /** Document server script URL, e.g. http://localhost:8080/web-apps/apps/api/documents/api.js */
  apiUrl: string
  /** Editor config, already signed by the server when JWT is enabled. */
  config: Record<string, unknown>
}

// ===========================================================================
// Tasks — the unit of work AND the unit of collaboration
// ===========================================================================
//
// A room runs several agent instances at once (up to a configured cap), one
// per task. Independent work therefore never queues behind unrelated work:
// two people asking for different things get two agents in parallel.
// Collaboration means several people speaking into the SAME task thread, and
// that is the only place instruction conflicts can arise.

export type TaskStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled'

/** Live state of one task thread (one agent instance working on one task). */
export interface TaskSummary {
  taskId: string
  roomId: string
  status: TaskStatus
  prompt: string
  requestedBy: string
  requestedById: string
  model: string
  providerId?: string
  createdAt: number
  /** Which hired agent is doing this. One agent works one task at a time. */
  agentMemberId?: string
  agentName?: string
  /** 1-based position while `status` is 'queued'; absent otherwise. */
  queuePosition?: number
}

// ---------------------------------------------------------------------------
// Why there is no agent-to-agent relay
// ---------------------------------------------------------------------------
//
// Agents never message each other, and work is never handed between them
// automatically. This is a product decision, not a missing feature.
//
// One agent finishes most office work on its own. When a job really is too big
// for one, the handoff goes THROUGH THE SHARED FOLDER: the research agent
// writes its findings to `outputs/`, and a human then asks the writing agent to
// build on that file. The artifact is the interface.
//
// That is strictly better than message passing here: the intermediate result is
// inspectable before anyone builds on it, it survives restarts, and every step
// is attributable through the version history. It also removes an entire class
// of failure — no reply loops, no chains burning budget unobserved, no "who
// asked for this?" — without any of the counters, hop budgets and circuit
// breakers that autonomous relay would have required.

/** What to do when a new instruction lands in a task that is already running. */
export type ConflictChoice =
  /** Run it after the current instruction finishes. */
  | 'queue'
  /** Feed it to the running agent as an additional requirement. */
  | 'merge'
  /** Cancel what's running and do this instead. */
  | 'replace'

/**
 * Events carrying a `taskId` belong to one task's card. The agent-lifecycle
 * events at the end of the union are ROOM-level (hiring, retiring, context
 * warnings) and deliberately have no task — use this guard before grouping.
 */
export function isTaskEvent(event: AgentEvent): event is Extract<AgentEvent, { taskId: string }> {
  return 'taskId' in event
}

// --- Agent task lifecycle events. The client renders these as cards in the timeline. ---
export type AgentEvent =
  | { type: 'task_started'; taskId: string; roomId: string; prompt: string; requestedBy: string; model: string; createdAt: number; providerId?: string }
  | { type: 'tool_use'; taskId: string; roomId: string; tool: string; summary: string; createdAt: number }
  | { type: 'file_output'; taskId: string; roomId: string; file: WorkspaceFile; createdAt: number }
  /** `costEstimated` distinguishes a vendor-reported cost from a local price-table guess. */
  | { type: 'task_done'; taskId: string; roomId: string; ok: boolean; resultText: string; costUsd: number | null; durationMs: number; createdAt: number; usage?: TokenUsage; providerId?: string; model?: string; costEstimated?: boolean }
  | { type: 'task_error'; taskId: string; roomId: string; error: string; createdAt: number }
  /** The butler's routing decision, rendered as an assignment card above the task. */
  /**
   * The butler's decision, shown before the work starts: which colleague got
   * it, on what model, with which skills and MCP servers switched on, and why.
   * `fromHabit` marks a decision reused from routing memory rather than
   * re-derived — that is the room's own accumulated practice being applied.
   */
  | { type: 'butler_plan'; taskId: string; roomId: string; analysis: string; choice: ModelChoice; reason: string; createdAt: number; agentMemberId?: string; agentName?: string; hiredNewAgent?: boolean; skillNames?: string[]; mcpServerNames?: string[]; fromHabit?: boolean }
  /** A new immutable version of a workspace file produced by a task. */
  | { type: 'file_version'; taskId: string; roomId: string; version: FileVersion; createdAt: number }
  /**
   * A human saved an edit from the in-browser editor. Separate from
   * `file_version` because it has no task behind it — it belongs in the main
   * flow ("小王 编辑了 方案.docx"), not inside a task card.
   */
  | { type: 'file_edited'; roomId: string; relPath: string; version: FileVersion; editedBy: string; createdAt: number }
  /**
   * A member uploaded a file to the shared folder. Surfaced in the main flow
   * ("小王 上传了 方案.docx") so the room sees new material arrive and can act
   * on it — without this, uploads are invisible outside the files panel.
   */
  | { type: 'file_uploaded'; roomId: string; file: WorkspaceFile; uploadedBy: string; createdAt: number }
  /** The room hit its parallel-agent cap; this task waits its turn. */
  | { type: 'task_queued'; taskId: string; roomId: string; prompt: string; requestedBy: string; queuePosition: number; createdAt: number }
  /** Someone stopped a running task. Always attributed — cancelling is visible to the room. */
  | { type: 'task_cancelled'; taskId: string; roomId: string; cancelledBy: string; createdAt: number }
  /**
   * A second instruction arrived for a task that is still running. The sender
   * is asked how to proceed; if nobody answers by `expiresAt`, the server
   * falls back to 'queue' so the room never stalls.
   */
  | { type: 'conflict_prompt'; promptId: string; taskId: string; roomId: string; askedOfId: string; runningPrompt: string; newPrompt: string; expiresAt: number; createdAt: number }
  /** Resolution of a `conflict_prompt`, whether chosen by a human or defaulted. */
  | { type: 'conflict_resolved'; promptId: string; taskId: string; roomId: string; choice: ConflictChoice; resolvedBy: string | null; createdAt: number }
  /** Two running tasks touched the same file — a heads-up, not a block. */
  | { type: 'file_contention'; taskId: string; roomId: string; relPath: string; otherTaskId: string; createdAt: number }
  /**
   * A human has the file open in the editor, so the agent is waiting. People
   * win over agents here: an agent's work can be re-run, unsaved keystrokes
   * cannot.
   */
  | { type: 'file_lock_wait'; taskId: string; roomId: string; relPath: string; heldBy: string; createdAt: number }
  /** The wait ended — either the lock cleared or the agent gave up. */
  | { type: 'file_lock_resolved'; taskId: string; roomId: string; relPath: string; proceeded: boolean; createdAt: number }
  /** A new agent joined the room. */
  | { type: 'agent_joined'; roomId: string; agent: AgentMember; invitedBy: string; createdAt: number }
  /**
   * An agent retired. It leaves a farewell and, when a successor was named,
   * hands its packed summary over so the work continues rather than restarting.
   */
  | { type: 'agent_archived'; roomId: string; agentMemberId: string; agentName: string; farewell: string; successorId?: string; successorName?: string; archivedBy: string; createdAt: number }
  /** An agent's context is filling up; offer compaction or retirement. */
  | { type: 'agent_context_warning'; roomId: string; agentMemberId: string; agentName: string; contextUsage: number; createdAt: number }
  /**
   * Something the agent noticed while working that it judged worth raising on
   * its own — a contradiction, a rule conflict, a stale figure. Rendered
   * distinctly from a normal reply so it does not get lost in the text.
   */
  | { type: 'agent_alert'; roomId: string; taskId: string; agentMemberId?: string; agentName: string; severity: 'info' | 'warning'; message: string; createdAt: number }
  /**
   * 管家询问式能力加载 (2026-08-16): while planning a task the butler found an
   * INSTALLED but not-yet-room-enabled skill/MCP pack matching the task. It
   * asks the requester once; accepting enables the pack FOR THIS ROOM (all
   * agents, all future tasks) and attaches it to the current task. If nobody
   * answers by `expiresAt` the server resolves as declined — a capability is
   * opt-in, never silently switched on.
   */
  | { type: 'capability_prompt'; promptId: string; taskId: string; roomId: string; askedOfId: string; kind: 'skill' | 'mcp'; capabilityId: string; capabilityName: string; reason: string; expiresAt: number; createdAt: number }
  /** Resolution of a `capability_prompt`, human-chosen or expired. */
  | { type: 'capability_resolved'; promptId: string; taskId: string; roomId: string; accepted: boolean; resolvedBy: string | null; createdAt: number }
  // --- Harness process stream (codex app-server 对齐, 2026-08-21) — see the
  // --- "Work items & approvals" section below for the vocabulary. ---
  /** An item began. Persisted; history replays rebuild the process view from these. */
  | { type: 'item_started'; taskId: string; roomId: string; item: WorkItem; createdAt: number }
  /** The item finished (ok or not). Carries the item's final state — same itemId. */
  | { type: 'item_completed'; taskId: string; roomId: string; item: WorkItem; createdAt: number }
  /**
   * The agent wants to do something gated by policy (run a command, write a
   * patch, touch the network) and is asking a human first. No expiry and no
   * auto-accept: the task shows "等待批准" until someone resolves it or the
   * task is cancelled. In a workbench session the asked user is the session
   * owner; in a group room it is the task requester.
   */
  | { type: 'approval_prompt'; approvalId: string; taskId: string; roomId: string; askedOfId: string; action: 'command' | 'patch' | 'network'; summary: string; detail?: string; createdAt: number }
  /** Resolution of an `approval_prompt`. Always attributed — approving is visible. */
  | { type: 'approval_resolved'; approvalId: string; taskId: string; roomId: string; decision: ApprovalDecision; resolvedBy: string | null; createdAt: number }

// ===========================================================================
// Work items & approvals — codex app-server 对齐 (2026-08-21)
// ===========================================================================
//
// 定版原则（用户 2026-08-21）：群聊与个人工作台的 agent 工作方式一致，都遵循
// codex harness 的 thread / turn / item / approval 语义。本节命名逐一对齐
// app-server（协议文档: codex-rs/app-server/README.md），不再自造词汇：
//   - 我们的 task 对应 harness 的 thread（一个任务 = 一条 thread）
//   - cancel_task 对应 turn/interrupt
//   - 冲突仲裁选 'merge' 的实现就是 turn/steer（往进行中的 turn 追加指令）；
//     workbench 房间里不存在多人冲突，send_message 带运行中任务的 threadId
//     即直接 steer，不弹 conflict_prompt
//   - agent 干活的过程 = item 流；危险动作 = approval 门控
//
// 两种模式吃同一条 item 流，只是渲染密度不同：
//   - 群聊：折叠进任务卡的「过程」章（现有形态不变，tool_use 事件继续兼容）
//   - 工作台：全量实时渲染（chip / 终端块 / diff 卡），approval 置顶常驻
//
// item_delta 是高频帧：只走 WebSocket、不落库。历史回放由 item_started /
// item_completed 重建——丢 delta 只丢“打字机效果”，不丢正确性。
// 顺序契约（experiments/codex-bridge/FINDINGS.md 的头号教训）：delta 必须在
// started 之后、completed 之前；服务端保序，客户端遇到乱序 delta 丢弃不报错。

export type WorkItemKind =
  /** 模型的思考摘要（harness: reasoning）。工作台默认折叠，点开看。 */
  | 'reasoning'
  /** 终端命令执行（harness: commandExecution）。 */
  | 'command'
  /** 文件修改补丁（harness: fileChange）。 */
  | 'patch'
  /** MCP / 内建工具调用（harness: mcpToolCall 等）。 */
  | 'tool'
  /** agent 对人说的话（harness: agentMessage）。同时落一条 ChatMessage，此
   *  item 只为过程视图的时间线完整性存在，渲染以消息为准。 */
  | 'message'

export type ApprovalDecision = 'accept' | 'reject'

export interface WorkItem {
  itemId: string
  taskId: string
  roomId: string
  kind: WorkItemKind
  /** 一句话人话摘要。群聊折叠态和工作台 chip 都渲染它。 */
  summary: string
  createdAt: number
  completedAt?: number
  /** absent while running; set on completion. */
  ok?: boolean
  // --- kind: 'command' ---
  command?: string
  exitCode?: number
  /** stdout+stderr 合流的**尾部**，服务端截断（完整输出进任务档案，不进协议）。 */
  outputTail?: string
  // --- kind: 'patch' ---
  relPath?: string
  diffStat?: { added: number; removed: number }
  /** unified diff。超过服务端上限则省略，只留 diffStat——UI 按需再取。 */
  diff?: string
  // --- kind: 'tool' ---
  toolName?: string
}

// --- WebSocket frames ---
export type ClientFrame =
  | { type: 'auth'; token: string }
  | { type: 'join_room'; roomId: string }
  | { type: 'leave_room'; roomId: string }
  /**
   * `threadId` addresses an existing task's agent; omit it to start a new task
   * (which runs in parallel with whatever else the room is doing).
   */
  /**
   * `threadId` continues an existing task. `agentMemberId` opens a new task on
   * a specific hired agent (the UI sets it; typing `@<agent name>` resolves to
   * the same thing server-side).
   */
  /**
   * `clientMsgId` is an opaque client-generated id (uuid). The created message
   * echoes it back (`ChatMessage.clientMsgId`), which is the send receipt the
   * optimistic pending bubble matches on. Optional for compatibility, but the
   * web client always sends one.
   */
  | { type: 'send_message'; roomId: string; text: string; threadId?: string; agentMemberId?: string; clientMsgId?: string; replyToMessageId?: string; mentions?: { userIds?: string[]; all?: boolean } }
  | { type: 'cancel_task'; roomId: string; taskId: string }
  | { type: 'resolve_conflict'; promptId: string; choice: ConflictChoice }
  /** Answer a `capability_prompt`. Only the asked user may resolve it. */
  | { type: 'resolve_capability'; promptId: string; accept: boolean }
  /**
   * Recall (撤回) one's own message within RECALL_WINDOW_MS of sending.
   * Server validates sender identity, window, and that the message is not
   * already recalled; failures come back as an `error` frame.
   */
  | { type: 'recall_message'; roomId: string; messageId: string }
  /**
   * "I have seen up to and including this message." Sent when the newest
   * message becomes visible in the active room (throttled client-side).
   * Server ignores ids older than the stored marker — read state never
   * moves backwards.
   */
  | { type: 'mark_read'; roomId: string; messageId: string }
  /**
   * 编辑自己的纯文本消息（Wave B）。校验：本人、窗口内、非 file/forward/
   * 已撤回；text 去空白后非空且 ≤ 原上限。失败回 error 帧。
   */
  | { type: 'edit_message'; roomId: string; messageId: string; text: string }
  /**
   * 表情回应（Wave A2）。emoji 必须在 REACTION_EMOJIS 内；同一 emoji 再发=取消，
   * 不同 emoji=替换（一人一条消息最多一个）。非法 emoji / 非本房消息回 error 帧。
   */
  | { type: 'react_message'; roomId: string; messageId: string; emoji: ReactionEmoji }
  /**
   * Answer an `approval_prompt`. Only `askedOfId` may resolve it; anyone in
   * the room may cancel the task instead (existing rule). Idempotent: a second
   * resolve of the same approvalId is ignored with an `error` frame.
   */
  | { type: 'resolve_approval'; approvalId: string; decision: ApprovalDecision }

export type ServerFrame =
  | { type: 'authed'; user: User }
  /**
   * `lastReadMessageId` is where THIS user had read up to before joining
   * (null = never read this room). The first message after it is where the
   * client places the «以下是新消息» divider and scrolls to on entry.
   */
  | { type: 'room_history'; roomId: string; messages: ChatMessage[]; events: AgentEvent[]; lastReadMessageId?: string | null }
  | { type: 'message'; message: ChatMessage }
  | { type: 'agent_event'; event: AgentEvent }
  | { type: 'presence'; roomId: string; users: User[] }
  /** Full task list for a room, sent on join and whenever a task changes state. */
  | { type: 'room_tasks'; roomId: string; tasks: TaskSummary[] }
  | { type: 'task_update'; task: TaskSummary }
  /**
   * A room the user was just added to (or whose membership changed). Carries
   * this user's meta so the sidebar row is complete on arrival.
   */
  | { type: 'room_upsert'; room: RoomWithMeta }
  /**
   * A message was recalled. Clients replace the message in place: set
   * `recalledAt`, blank the content, re-render as the system line. Sent to
   * the whole room, including the recaller.
   */
  /** 消息被编辑——客户端原位替换 text 并标记 editedAt（Wave B）。 */
  | { type: 'message_edited'; roomId: string; messageId: string; text: string; editedAt: number }
  /** 某消息的回应聚合发生变化——全量覆盖该消息的 reactions（Wave A2）。 */
  | { type: 'message_reactions'; roomId: string; messageId: string; reactions: MessageReactionGroup[] }
  | { type: 'message_recalled'; roomId: string; messageId: string; senderId: string; senderName: string; recalledAt: number }
  /**
   * Per-user sidebar update, sent to EACH member's connections whenever a
   * room's digest or that member's unread state changes (new message, recall,
   * own mark_read). This is the live feed behind the room list, the tab-title
   * count and the favicon dot; @-mention sound triggers ride on it too
   * (client checks `lastMessage` + `unreadMention` transition).
   */
  | { type: 'room_preview'; roomId: string; meta: RoomListMeta }
  /** A new site-wide announcement went live (owner-posted). */
  | { type: 'announcement'; announcement: Announcement }
  /**
   * High-frequency streaming append to a running item's text (reasoning
   * summary, command output tail, agent message). WS-only, never persisted;
   * ordering contract in the Work-items section header. Clients that joined
   * mid-item render from the next item_completed instead.
   */
  | { type: 'item_delta'; roomId: string; taskId: string; itemId: string; delta: string }
  | { type: 'error'; error: string }

// --- REST endpoints (JSON unless noted). Auth: `Authorization: Bearer <token>` from /api/join. ---
// POST /api/join                       { name }               -> { token, user }
// GET  /api/rooms                                             -> { rooms: Room[] }
// POST /api/rooms                      { name }               -> { room: Room }
// GET  /api/rooms/:id/messages?limit=200&before=<messageId>   -> { messages: ChatMessage[], events: AgentEvent[], hasMore: boolean }
//      历史分页（Wave B1, 2026-08-21——解决「历史固定最近 200 条」）。
//      `before` 缺省=最新一页（等价旧行为）；带 before=向更早翻一页（不含
//      该条本身），按 createdAt/rowid 倒序取 limit 条后正序返回。events 随
//      页返回：时间窗=本页最老到最新消息之间（含边界）的任务事件，客户端
//      与既有 room_history 的 events 合并去重（按事件唯一序）。hasMore=
//      更早还有。首帧 room_history 语义不变（仍是最近一页），上翻由客户端
//      用本端最老 messageId 调本端点前插；A6 定位超窗时可循此逐页回溯。
// GET  /api/rooms/:id/files                                   -> { files: WorkspaceFile[] }
// POST /api/rooms/:id/files            (multipart "file")     -> { file: WorkspaceFile }  // stored in <workspace>/uploads/
// GET  /api/rooms/:id/files/download?path=<relPath>           -> file bytes (Content-Disposition: attachment)

// ===========================================================================
// Providers & models
// ===========================================================================

/** How a model source is authenticated and billed. */
export type ProviderKind = 'api' | 'subscription'

/** Wire format an API provider speaks. Most vendors offer one or both. */
export type WireProtocol = 'anthropic' | 'openai'

/** A local agent CLI backed by a personal subscription login (no API key). */
export type SubscriptionRuntime = 'claude-code' | 'codex'

/**
 * A configured model source. API keys are stored server-side and NEVER
 * serialized to clients — only `hasApiKey` is exposed.
 */
export interface Provider {
  id: string
  name: string
  kind: ProviderKind
  enabled: boolean
  /** Models this provider offers, in display order. */
  models: string[]
  createdAt: number
  /**
   * 团队作用域 (2026-08-22)。set = 只有 teamId 相同的房间可选/可解析此来源；
   * unset = 全局共享（所有房间可用，既有数据向后兼容即此形态）。
   * kind 'subscription' 行同理：给某团队建一条 subscription provider =
   * 把服务器主机上的那份 CLI 登录态授权给该团队使用。
   */
  teamId?: string

  // --- kind: 'api' ---
  wire?: WireProtocol
  /** Custom endpoint. Empty/undefined = the vendor's official base URL. */
  baseUrl?: string
  hasApiKey?: boolean

  // --- kind: 'subscription' ---
  runtime?: SubscriptionRuntime
  /** Whether the CLI binary and its credentials were detected on the server. */
  available?: boolean
  /** Why the runtime is unavailable, when `available` is false. */
  unavailableReason?: string
}

/** One selectable (provider, model) pair for a room's model picker. */
export interface ModelChoice {
  providerId: string
  providerName: string
  kind: ProviderKind
  model: string
}

// ===========================================================================
// Teams — 团队空间 (2026-08-22)
// ===========================================================================

/**
 * 一个管理员创建的空间，拉入若干成员，即「团队」（用户定版 2026-08-22）。
 * 动机：模型订阅/API 配置按团队分区——总控台新「订阅」页签按团队分区管理
 * 每个团队的订阅态与 API 来源，并以 团队→成员 树呈现归属。一台服务器可
 * 承载多个团队；一个用户可同时属于多个团队。团队不改变任何房间可见性，
 * 只圈定模型来源的作用域（见 Provider.teamId / Room.teamId）。
 */
export interface Team {
  id: string
  name: string
  /** 创建并负责该空间的管理员（isAdmin 用户）。 */
  adminUserId: string
  createdAt: number
  /** 空间成员（含 adminUserId 本人）。 */
  memberIds: string[]
}

// -- teams: in-app（管理后台「团队空间」）--
// GET    /api/teams                        -> { teams: Team[] }
//        isAdmin 返回全部团队；普通成员返回自己所属的团队（只读，供建群
//        归属提示等 UI 用）。
// POST   /api/teams     { name }           -> { team }   (isAdmin；adminUserId=本人)
// PATCH  /api/teams/:id { name? }          -> { team }   (isAdmin)
// DELETE /api/teams/:id                    -> { ok: true }
//        级联语义：该团队作用域的 provider 行一并删除（绝不升格为全局——
//        那等于把团队私有 key 泄给全服务器）；归属房间 teamId 置空；指向
//        被删 provider 的房间/agent 回落默认（复用 deleteProvider 既有事务
//        模式）。
// POST   /api/teams/:id/members  { userId }     -> { team }   (isAdmin)
// DELETE /api/teams/:id/members/:userId         -> { team }   (isAdmin)
// PATCH  /api/rooms/:id/team  { teamId: string | null } -> { room }  (isAdmin)
//        改归属后，若房间/其 agent 钉的 providerId 不再在新作用域内，清回
//        默认并使受影响 agent 会话按既有换 provider 语义处理。
//
// -- teams: owner API（总控台「订阅」页签 + 团队树，X-Owner-Key，仅回环）--
// GET    /api/owner/teams                  -> { teams: Team[], unassignedUserIds: string[] }
//        团队→成员 树的数据源；unassigned = 不属于任何团队的用户。
// POST   /api/owner/teams   { name, adminUserId }     -> { team }
// PATCH  /api/owner/teams/:id { name?, adminUserId? } -> { team }
// DELETE /api/owner/teams/:id              -> { ok: true }   (级联同上)
// POST   /api/owner/teams/:id/members { userId }        -> { team }
// DELETE /api/owner/teams/:id/members/:userId           -> { team }
// GET    /api/owner/providers?teamId=<id>|global        -> { providers: Provider[] }
//        缺省=全量。任何 owner 端点永远只含 hasApiKey，明文 key 不出现
//        （沿用 toPublicProvider 唯一出口）。
// POST   /api/owner/providers  { teamId?, ...同 POST /api/providers } -> { provider }
// PATCH  /api/owner/providers/:id   (可改 teamId 迁移作用域)          -> { provider }
// DELETE /api/owner/providers/:id                                     -> { ok: true }
// GET    /api/owner/subscriptions          -> { runtimes: Provider[] }
//        服务器主机订阅登录态探测（detectAllRuntimes 的 owner 视图），供
//        「订阅」页签展示哪些登录态可授权给团队（授权动作=建 subscription
//        provider 行并挂 teamId）。
// GET    /api/owner/usage/teams?since=<ms>&until=<ms>
//        -> { teams: [{ teamId: string|null, name, daily: [{ date: 'YYYY-MM-DD',
//             tokens: number, costUsd: number|null }] }] }
//        按团队×天聚合 token 用量（总控台「订阅」页签的每团队热力图数据源）。
//        归属规则：用量记录 → 房间 → rooms.team_id 的**当前**归属（不是历史
//        时点归属——房间改队后其全部历史用量随之改列，这是刻意取舍，避免
//        存储历史归属快照）；房间已删/无归属的记录归入 teamId null（「未
//        归属」行，含全局共享消耗）。costUsd 对订阅型记录为 null。
//
// 作用域解析规则（服务端唯一裁决点：resolveTaskTarget / targetForAgent /
// GET /api/models?roomId=）：候选 provider 必须满足
//   provider.teamId == null || provider.teamId === room.teamId
// 违者视同不存在（选择器不出现、resolve 跳过、钉选 PATCH 返回 400）。
// GET /api/models 增加可选 ?roomId=：带上=按该房作用域过滤（房间成员可调）；
// 不带=仅 isAdmin 可调，返回全量（管理台用）。
//
// ⚠️ 同批安全修复（2026-08-22 勘察发现）：/api/providers 全部 CRUD 端点此前
// 只查登录态不查 isAdmin，任何成员都能读写全服务器供应商配置。自本版起
// providers 增删改查一律 requireAdmin；GET /api/models 保持全员可用（按上文
// roomId 规则过滤）。
//
// 自动建空间规则 (2026-08-23)：通过 role 'admin' 邀请码注册成功、或 owner
// 直建 isAdmin 账号时，服务端**自动创建**团队空间「<用户名> 的空间」
// （adminUserId=该用户，成员=本人）。升级既有成员为管理员不触发。名字
// 冲突时追加序号。这保证"签发管理员→注册"后订阅/空间页自然长出新分区。

// ===========================================================================
// Agent roles — configurable specialties
// ===========================================================================

/**
 * A reusable agent persona. Built-in roles ship with the product and may be
 * edited but not deleted; teams can add their own.
 */
export interface AgentRole {
  id: string
  name: string
  description: string
  systemPrompt: string
  /** Routing hints the butler scores against, e.g. 'reasoning-heavy'. */
  preferredFeatures: string[]
  /** Pins the role to a provider/model; unset lets the butler choose. */
  defaultProviderId?: string
  defaultModel?: string
  /**
   * Tool allow-list. Enforced only by the Claude runtime today — treat it as
   * declared intent, not a security boundary.
   */
  allowedTools?: string[]
  enabled: boolean
  isBuiltin: boolean
  createdAt: number
}

// ===========================================================================
// Capabilities the butler can attach to a task: skills and MCP servers
// ===========================================================================
//
// Agents have no specialities of their own — a modern model handles any of this
// work. What differs per task is the RESOURCES it needs, and choosing those is
// the butler's whole job: model, reasoning effort, skills, MCP servers.
//
// Attachment is PER TASK, not per agent. Tool definitions cost input tokens on
// every call, so loading everything always would tax every task for capability
// most of them never use. The butler attaches what this task needs and nothing
// else.

/** Where a capability pack came from (2026-08-16 能力包体系). */
export type CapabilityOrigin =
  /** Ships with Crewmind. */
  | 'builtin'
  /** Uploaded by the server owner through 总控 — surfaced to teams as 推荐. */
  | 'official'
  /** Uploaded by a team member/admin on this server. */
  | 'team'

/** An Agent Skills package (SKILL.md format) available to attach. */
export interface SkillPack {
  id: string
  name: string
  /** What it is for. The butler matches tasks against this text. */
  description: string
  /** Where it is installed on the server. */
  path: string
  enabled: boolean
  /** Set when the pack ships with Crewmind rather than being added by a team. */
  isBuiltin: boolean
  /** Provenance; `isBuiltin` stays for compatibility (origin 'builtin' ⇔ true). */
  origin?: CapabilityOrigin
  /** Display name of who uploaded it (origin 'team'). */
  uploadedBy?: string
  createdAt: number
}

/** An MCP server the butler can switch on for a task. */
export interface McpServer {
  id: string
  name: string
  /** What it gives the agent access to. The butler matches against this. */
  description: string
  /** stdio: a local command. http: a remote endpoint. */
  transport: 'stdio' | 'http'
  /** transport 'stdio' — the executable and its arguments. */
  command?: string
  args?: string[]
  /** transport 'http' — the endpoint. */
  url?: string
  /** Names only; values are stored server-side and never serialized. */
  envKeys?: string[]
  enabled: boolean
  /** Provenance, same semantics as SkillPack.origin (2026-08-16 补齐对称性). */
  origin?: CapabilityOrigin
  uploadedBy?: string
  createdAt: number
}

/**
 * What the butler decided a task needs. Cached in the room's routing memory so
 * a later task of the same shape reuses the decision instead of re-deriving it.
 */
export interface TaskPlan {
  model: string
  providerId?: string
  /** Reasoning effort, when the provider exposes it. */
  effort?: 'low' | 'medium' | 'high'
  skillIds: string[]
  mcpServerIds: string[]
}

/**
 * A remembered routing decision — the team's accumulated "how we usually do
 * this". The butler consults it before thinking, so repeat work is instant,
 * consistent, and free. Humans can read and edit these, which is what keeps
 * the butler from being a black box.
 */
export interface RoutingHabit {
  id: string
  roomId: string
  /** Human-readable description of the kind of task this covers. */
  pattern: string
  /** Normalized signature the butler matches against. */
  signature: string
  plan: TaskPlan
  /** How many times this habit has been applied. */
  useCount: number
  /** True when a human wrote or edited it, which protects it from being overwritten. */
  pinned: boolean
  createdAt: number
  updatedAt: number
}

// ===========================================================================
// Scheduled work
// ===========================================================================
//
// A schedule is not an agent and not a special role — it is a standing
// instruction delivered to the butler on a timer. Everything downstream then
// behaves exactly as if a person had typed it: the butler picks the model,
// attaches skills, reuses or hires a colleague, and the room sees the result.

export interface Schedule {
  id: string
  roomId: string
  /** What to send to the butler when it fires. */
  prompt: string
  /** Human-readable summary, e.g. 每周五 17:00. */
  label: string
  /** Standard 5-field cron expression, evaluated in `timezone`. */
  cron: string
  timezone: string
  enabled: boolean
  createdBy: string
  createdByName: string
  createdAt: number
  lastRunAt?: number
  /** Task id of the most recent run, so the UI can link to it. */
  lastTaskId?: string
  nextRunAt?: number
}

// ===========================================================================
// Agent members — agents are colleagues in a room, not per-task spawns
// ===========================================================================
//
// A role is a TEMPLATE (prompt, skills, plugins, division of labour). An agent
// member is a NAMED, PERSISTENT hire in one room, backed by a role but holding
// its own memory and its own model. "文档专员小王" in room A and the document
// specialist in room B share a role and nothing else — different memory,
// possibly a different model. They are two colleagues, not one agent in two
// places.
//
// Work is assigned TO an agent, so one agent does one thing at a time (like a
// person). Parallelism comes from hiring more agents, not from spawning them
// per task. When an agent's context fills up, you either compact its memory or
// retire it — handing its summary to a successor.

export type AgentMemberStatus = 'active' | 'archived'

export interface AgentMember {
  id: string
  roomId: string
  /** The role template this agent was hired from. */
  roleId: string
  roleName: string
  /** Display name, e.g. "文档专员小王". Members choose it. */
  name: string
  /** Emoji or short label used as the avatar. */
  avatar?: string
  providerId?: string
  model: string
  status: AgentMemberStatus
  /**
   * Rough share of the agent's context window in use, 0–1. Drives the "this
   * one is getting full" hint that prompts compaction or retirement.
   */
  contextUsage: number
  createdAt: number
  archivedAt?: number
  /** Parting summary written when the agent was retired. */
  farewell?: string
  /** The agent that inherited this one's summary, if any. */
  successorId?: string
}

/**
 * Body of the archive endpoint. Give it an existing colleague to inherit the
 * work, or let it hire the successor in the same breath; with neither, the
 * agent simply retires and its summary stays in the room's memory.
 */
export interface ArchiveAgentRequest {
  /** An existing active agent in the same room. */
  successorId?: string
  /**
   * Hire the successor as part of retiring this one. The server names and
   * configures it — there is nothing to choose now that agents have no
   * specialities, so this is a plain yes/no.
   */
  hireSuccessor?: boolean
}

/**
 * The room's shared memory: a digest every agent in the room reads, so a new
 * hire knows what its colleagues already did. Distinct from CREWMIND.md, which
 * holds human-curated team norms rather than accumulated activity.
 */
export interface RoomMemoryEntry {
  id: string
  roomId: string
  /** Which agent produced this entry (absent for human-written notes). */
  agentMemberId?: string
  authorName: string
  summary: string
  createdAt: number
}

// ===========================================================================
// Announcements & client version policy (总控面板 → 用户端, 2026-08-16)
// ===========================================================================
//
// Both are written ONLY through the owner API (below) — the product's own
// admins cannot post announcements or change version gates; that is the
// server owner's (总控) prerogative.

/** A site-wide banner shown to every signed-in user until it expires. */
export interface Announcement {
  id: string
  text: string
  /** 'info' renders neutral; 'warning' renders in the orange semantic. */
  level: 'info' | 'warning'
  createdAt: number
  /** Epoch ms; null/absent = until deleted. */
  expiresAt?: number | null
}
// GET /api/announcements            -> { announcements: Announcement[] }  (active only, any authed user)
// Clients render the newest active one as a dismissible banner; dismissal is
// per-browser (localStorage by id), not server state.

export type ClientPlatform = 'web' | 'ios' | 'macos'

/**
 * Per-platform version gates. Versions are semver strings compared
 * numerically per segment. A client whose version < minVersions[platform]
 * must block usage behind an update prompt (web/PWA: a refresh prompt —
 * its "update" is just reloading; native shells: link to their channel).
 */
export interface ClientVersionPolicy {
  minVersions: Record<ClientPlatform, string>
  latestVersions: Record<ClientPlatform, string>
  /** Release notes shown in the update prompt, plain text. */
  notes?: string
  updatedAt: number
}
// GET /api/version-policy           -> { policy: ClientVersionPolicy }  (any authed user)
// The web client's own version is injected at build time; it self-compares.

// ===========================================================================
// Owner API — 总控面板专用（服务器拥有者，不是产品内管理员）
// ===========================================================================
//
// Auth: header `X-Owner-Key: <CREWMIND_OWNER_KEY>` where the key lives in the
// server's .env (generated at deploy time by the console). This is a machine
// credential for the locally-running console, NOT a user account: requests
// should additionally be refused unless they arrive from loopback. Owner
// endpoints WRAP existing services (password reset, invites, backups) so
// there is exactly one write-path per operation.
//
// GET    /api/owner/users                       -> { users: [{ id, name, isAdmin, hasPassword, lastSeenAt?, roomCount }] }
// POST   /api/owner/users/:id/reset-password  { newPassword? } -> { ok, temporaryPassword? }
// DELETE /api/owner/users/:id                   -> { ok: true }   (same semantics as admin member removal)
// GET    /api/owner/invites                     -> { invites: Invite[] }
// POST   /api/owner/invites   { role? }         -> { code, expiresAt, role }
//        邀请码分型 (2026-08-23)：role 'member'（缺省，注册即普通成员）|
//        'admin'（注册即管理员，并**自动创建团队空间**「<名字> 的空间」、
//        该用户任负责人——见 Teams 一节）。凡签发邀请码的端点（owner 与
//        应用内管理员）都接受同一个 role 字段；Invite 记录与列表返回带
//        role，UI 必须区分展示两种类型。存量无 role 的码按 'member' 解释。
// POST   /api/owner/users  { name, password?, isAdmin? } -> { user, temporaryPassword? }
//        直接新增账号 (2026-08-23)：总控台可绕过邀请码直建成员/管理员；
//        不传 password 则生成临时密码随响应返回一次（不落库明文）。名字
//        冲突 409。isAdmin=true 时同样触发自动建空间规则。
// DELETE /api/owner/invites/:code               -> { ok: true }   (unused codes only; used ones are history, 400)
// PATCH  /api/owner/users/:id      { isAdmin }  -> { user }
//        升/降管理员。Demoting the LAST admin is rejected with 400 — a server
//        with zero admins cannot issue invites or manage members.
//        注意：升级既有成员为管理员**不**自动建空间（只有 admin 邀请码注册
//        与 owner 直建两条"新管理员入场"路径触发；升级场景由操作者自行决定
//        是否建空间，避免历史成员升级时凭空多出空壳分区）。
// -- capability library (官方包分发 + 全站登记簿) --
// GET    /api/owner/library                     -> { skills: SkillPack[], mcpServers: McpServer[] }
//        Everything installed on this server regardless of origin — the
//        owner's registry of what teams have uploaded.
// POST   /api/owner/library/skills   (multipart zip)          -> { skill }   (origin 'official')
// POST   /api/owner/library/mcp      { manifest }             -> { server }  (origin 'official')
// DELETE /api/owner/library/:kind/:id           -> { ok: true }
//        Official packs appear in every team's capability list marked 推荐;
//        enabling them per room stays the team's own choice (capability_prompt
//        or 群设置) — the owner distributes, never force-enables.
// -- migration bundle (一键搬家) --
// POST   /api/owner/migration-bundle            -> bytes (tar.gz attachment)
//        One self-contained archive: source tree snapshot (node_modules and
//        runtime dirs excluded), a fresh full backup (db + workspaces +
//        versions), the deploy console, and MIGRATE.md. On the new machine:
//        unpack → double-click the console → deploy → the console detects the
//        bundled backup and offers one-click restore.
// GET    /api/owner/version-policy              -> { policy }
// PUT    /api/owner/version-policy   { minVersions?, latestVersions?, notes? } -> { policy }
// GET    /api/owner/announcements               -> { announcements }  (including expired)
// POST   /api/owner/announcements    { text, level?, expiresAt? } -> { announcement }
// DELETE /api/owner/announcements/:id           -> { ok: true }
// GET    /api/owner/health                      -> { server, dbSizeBytes, workspacesSizeBytes, diskFreeBytes, containers?: [{name,running}] }
// GET    /api/owner/usage?since=&until=         -> { summary: UsageSummary }   (server-wide)
// GET    /api/owner/backups                     -> { backups }
// POST   /api/owner/backups                     -> { backup }
// POST   /api/owner/backups/:id/restore         -> { ok }
// GET    /api/owner/backups/:id/download        -> bytes

// ===========================================================================
// Usage accounting & budgets
// ===========================================================================

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
}

export interface UsageRecord {
  id: string
  roomId: string
  roomName: string
  taskId: string
  userId: string
  userName: string
  providerId: string
  providerName: string
  model: string
  usage: TokenUsage
  /** null when no price is known for this model (common for subscription runtimes). */
  costUsd: number | null
  /** true when costUsd came from a local price table rather than the provider. */
  costEstimated: boolean
  createdAt: number
}

/** One row of an aggregated usage view. */
export interface UsageBucket {
  key: string
  label: string
  taskCount: number
  usage: TokenUsage
  costUsd: number
  /** true when any record in the bucket had an estimated cost. */
  costEstimated: boolean
}

export interface UsageSummary {
  since: number
  until: number
  total: UsageBucket
  byUser: UsageBucket[]
  byRoom: UsageBucket[]
  byProvider: UsageBucket[]
  byModel: UsageBucket[]
}

// ---------------------------------------------------------------------------
// Provider quota — "用了多少，还剩多少", visible to EVERY member (not admin-only).
//
// Live remaining allowance is best-effort by nature: subscription runtimes
// (Claude Code / Codex) expose rolling usage windows through their own local
// state or account APIs, and some API vendors publish a balance endpoint
// (e.g. DeepSeek). When nothing live is obtainable the UI falls back to
// showing what WAS used — never a guessed remainder.
// ---------------------------------------------------------------------------

/** One rolling limit window reported by a subscription runtime. */
export interface QuotaWindow {
  /** Human label, e.g. '5 小时窗口' / '本周'. */
  label: string
  /** 0–100. What the vendor says is consumed of this window. */
  usedPercent: number
  /** Epoch ms when the window resets, when known. */
  resetsAt?: number
}

export interface ProviderQuota {
  providerId: string
  providerName: string
  kind: ProviderKind
  /** Tokens attributed to this provider within the queried period. */
  usedTokens: number
  /** kind 'subscription': live windows, best-effort. */
  windows?: QuotaWindow[]
  /** kind 'api': live account balance, for vendors that expose one. */
  balance?: { amount: number; currency: string }
  /** Epoch ms of the successful live probe. Absent = nothing live fetched. */
  fetchedAt?: number
  /** Why live data is missing (not configured / vendor has no endpoint / fetch failed). */
  unavailableReason?: string
}

// GET /api/usage/quota -> { quotas: ProviderQuota[] }   (any authenticated member)

/**
 * One (day, provider, model) cell of usage history. Grouped server-side so the
 * heatmap can cover arbitrary history in one request — the raw-records
 * endpoint caps at 1000 rows and cannot.
 */
export interface DailyUsageRow {
  /** Calendar day in the server's timezone, formatted YYYY-MM-DD. */
  date: string
  providerId: string
  providerName: string
  model: string
  taskCount: number
  usage: TokenUsage
  costUsd: number
  costEstimated: boolean
}

// GET /api/usage/daily?since=&until= -> { rows: DailyUsageRow[] }   (any authenticated member)
// Client-side: sum rows per date for the "全部" view; filter by (providerId,
// model) for the per-model tabs. Days with no usage simply have no rows.

/** An admin-set spend ceiling. `limitUsd: null` = unlimited. */
export interface Budget {
  scope: 'global' | 'user' | 'room'
  /** null for scope 'global'. */
  scopeId: string | null
  label: string
  limitUsd: number | null
  periodDays: number
  spentUsd: number
}

// ===========================================================================
// File preview & versions
// ===========================================================================

export type PreviewKind = 'pdf' | 'text' | 'image' | 'none'

export interface FilePreview {
  relPath: string
  kind: PreviewKind
  /** kind 'pdf' | 'image': URL of the rendered asset (bearer auth required). */
  url?: string
  /** kind 'text': extracted text/markdown content. */
  text?: string
  /** Set when the file exists but could not be rendered. */
  error?: string
}

/** An immutable snapshot of a workspace file, captured after each agent edit. */
export interface FileVersion {
  id: string
  roomId: string
  relPath: string
  /** 1-based, increasing per relPath. */
  version: number
  size: number
  /** The agent task that produced this version, if any. */
  taskId?: string
  createdAt: number
  downloadUrl: string
}

// ===========================================================================
// REST endpoints (JSON unless noted). Auth: `Authorization: Bearer <token>`.
// ===========================================================================
// -- core (implemented) --
// POST /api/join                       { name }               -> { token, user }
//      Also auto-creates the caller's personal workspace on first join.
// GET  /api/rooms                                             -> { rooms: RoomWithMeta[] }
//      Returns ONLY rooms the caller is a member of, each with the caller's
//      own unread/preview meta (see RoomListMeta).
// POST /api/rooms                      { name }               -> { room: Room }
//      The creator becomes the first member.
// POST /api/dm                         { userId }             -> { room: Room }
//      成员私聊（Room.kind 'dm'，语义见 Room.kind 注释）。幂等：同一对成员
//      重复调用返回既有 dm 房。仅允许对"与调用者至少同处一个房间"的成员
//      发起（可见性隔离）；对自己、对 agent、对不可见成员一律 400/404。
// GET  /api/users                                             -> { users: User[] }
// GET  /api/me/room-prefs              -> { prefs: { roomId, pinned, muted }[] }
// PUT  /api/me/room-prefs/:roomId      { pinned?, muted? }    -> { pref }
//      会话偏好（Wave A3/A4, 2026-08-21）。per-user（照 folders 的形状），只对
//      成员可见的房间生效。pinned：列表置顶排序（置顶组内按最后活动时间）；
//      muted：不弹通知、不响 @ 提示音、未读徽章降级为灰点（数字仍算）。
//      纯偏好不广播——本人多端靠 REST 拉取 + 本端乐观更新。
// PATCH /api/rooms/:id                 { name }               -> { room: Room }
//      重命名（2026-08-21 体验补全）。语义按房型分流：
//      - 'chat'：任何成员可改（微信语义），落一条 system 消息「X 将群名改为
//        “Y”」进主流，向全员广播 room_upsert。
//      - 'workbench'：会话唯一成员可改（给会话起名，如「合同对照表」），
//        不发 system 消息（一个人的房间不需要通告自己）。
//      - 'dm'：400——dm 的显示名永远是"对方"，派生而非存储。
//      校验：name 去空白后 1..60 字符；越权 403。
// POST /api/rooms/:id/members          { userId }             -> { room: Room }
// DELETE /api/rooms/:id/members/:userId                       -> { room: Room }
// GET  /api/rooms/:id/tasks                                   -> { tasks: TaskSummary[] }
// GET  /api/rooms/:id/messages?limit=200                      -> { messages, events }
// GET  /api/rooms/:id/files                                   -> { files: WorkspaceFile[] }
// POST /api/rooms/:id/files            (multipart "file")     -> { file: WorkspaceFile }
// GET  /api/rooms/:id/files/download?path=<relPath>           -> bytes (attachment)
//
// -- providers & models --
// NOTE on `baseUrl` semantics, which differ by wire format:
//   wire 'openai'    -> base INCLUDES the version segment (e.g. https://api.deepseek.com/v1);
//                       the runtime appends `/chat/completions`.
//   wire 'anthropic' -> base OMITS it (e.g. https://api.z.ai/api/anthropic);
//                       the harness appends `/v1/messages`.
// The provider UI must surface this, or users will paste the wrong form.
// GET    /api/providers                    -> { providers: Provider[], presets: ProviderPreset[] }
// POST   /api/providers   { name, kind, wire?, baseUrl?, apiKey?, runtime?, models? } -> { provider }
// PATCH  /api/providers/:id  { name?, baseUrl?, apiKey?, models?, enabled? }          -> { provider }
// DELETE /api/providers/:id                                   -> { ok: true }
// POST   /api/providers/:id/test                              -> { ok, error?, models? }
// GET    /api/models                                          -> { models: ModelChoice[] }
// PATCH  /api/rooms/:id/model          { providerId, model }  -> { room: Room }
//        `providerId: null` clears the room's choice back to the server default.
//
// -- scheduled work (delivered to the butler on a timer) --
// GET    /api/rooms/:id/schedules                             -> { schedules: Schedule[] }
// POST   /api/rooms/:id/schedules  { prompt, cron, timezone?, label? } -> { schedule }
// PATCH  /api/rooms/:id/schedules/:scheduleId                 -> { schedule }
// DELETE /api/rooms/:id/schedules/:scheduleId                 -> { ok: true }
// POST   /api/rooms/:id/schedules/:scheduleId/run             -> { taskId }  (fire now)
//
// -- admin: member removal --
// DELETE /api/admin/users/:userId                             -> { ok: true }
//        Admin only; deleting yourself is rejected with 400. Removes the
//        account, its sessions and its room memberships, and frees the name
//        for re-registration. Messages, files and usage records are KEPT
//        under the snapshot name (IM semantics: history is the room's, not
//        the member's). The user's personal workspace room is archived, not
//        deleted. Online connections of the removed user are closed.
//
// -- admin sudo gate (决策 2026-08-16: 管理员模式不是独立平台，而是
//    用户端内的一次密码验证切换) --
// POST /api/auth/verify-password      { password }           -> { ok: true }
//        Re-verifies the CALLER's own password (401 on mismatch, rate-limited
//        like login). Issues no new session and mutates nothing — it exists so
//        the client can gate the switch into admin mode behind a fresh
//        password check (sudo mode). The client keeps the confirmation
//        in memory for ~15 minutes; the server stays stateless about it —
//        actual admin endpoints remain protected by isAdmin as before, this
//        gate is UX-level friction against an unlocked screen, not a new
//        security boundary.
//
// -- invites (admin) --
// DELETE /api/invites/:code            -> { ok: true }
//        Admin only; deletes an UNUSED code (used codes are audit history,
//        400). Mirrored by the owner API for 总控.
//
// -- own profile (name + avatar) --
// PATCH /api/me                 { name?, avatar? }        -> { user: User }
//       Renaming keeps the account (login name = display name, uniqueness
//       enforced, case-insensitive); existing sessions stay valid. `avatar`
//       accepts only `preset:<id>` here — uploads go through the endpoint
//       below. Old messages keep the name they were sent under (IM snapshot
//       semantics); presence/member lists pick the new name up live.
// POST  /api/me/avatar          (multipart "file")        -> { user: User }
//       Image ≤2MB (png/jpeg/webp), stored server-side, served back at
//       GET /api/users/:id/avatar (any authenticated member; cache-busted
//       via the `?v=` stamp embedded in `user.avatar`).
//
// -- forwarding chat records (微信式合并转发) --
// POST /api/rooms/:id/forward   { targetRoomId, messageIds: string[] }  -> { message: ChatMessage }
//      Caller must be a member of BOTH rooms. `:id` is the SOURCE room and
//      messageIds must belong to it (≤100; order normalized to chronological).
//      Files carried by the selected messages (their file_uploaded events /
//      workspace refs) are copied into the target room's uploads/ partition;
//      the created message carries the ForwardBundle and is broadcast to the
//      target room like any other message.
//
// -- room lifecycle --
// DELETE /api/rooms/:id                                       -> { ok: true }
//        Members only. Archives the room rather than deleting it: the workspace
//        directory, history and versions all stay on disk.
// GET    /api/rooms/archived                                  -> { rooms: Room[] }
// POST   /api/rooms/:id/restore                               -> { room: Room }
//        Without these two, archiving would be a one-way door with a SQL
//        session as its only undo — which defeats the point of not deleting.
// DELETE /api/rooms/:id/purge                                 -> { ok: true }
//        ADMIN ONLY (决策 2026-08-16: purge is the one genuinely irreversible
//        room operation, so it does not follow the everyone-may-act rule).
//        The room must already be ARCHIVED — purging a live room is a 400;
//        archive first, purge second, so the destructive path always has a
//        deliberate two-step shape. Deletes messages, events, versions, the
//        workspace directory on disk, room memory/knowledge, schedules,
//        agent members, read state and folder assignments. USAGE RECORDS ARE
//        KEPT (they are billing history, already denormalized with roomName).
//        UI must require typing the room name to confirm (GitHub-style).
//
// -- capabilities the butler draws on --
// GET    /api/skills                                          -> { skills: SkillPack[] }
// POST   /api/skills    { name, description, path }           -> { skill }
// PATCH  /api/skills/:id                                      -> { skill }
// DELETE /api/skills/:id                                      -> { ok: true }
// GET    /api/mcp-servers                                     -> { servers: McpServer[] }
// POST   /api/mcp-servers { name, description, transport, ... } -> { server }
// PATCH  /api/mcp-servers/:id                                 -> { server }
// DELETE /api/mcp-servers/:id                                 -> { ok: true }
//        Env values are write-only: they are stored but never returned.
// -- capability packs: upload / room enablement (2026-08-16) --
// POST /api/skills/upload            (multipart "file" zip)   -> { skill }
//      A packaged skill (zip containing SKILL.md at its root or in a single
//      top-level dir). Server unpacks into its skills dir, reads name/
//      description from SKILL.md frontmatter, records origin 'team' +
//      uploadedBy. Rejects >20MB, path traversal in entries, or a missing/
//      unparsable SKILL.md.
// POST /api/mcp-servers/import       { manifest }             -> { server }
//      MCP "pack" = a config manifest (name/description/transport/command/
//      args/url/envKeys), not binaries. Env VALUES are never accepted here —
//      admins fill them in afterwards like any MCP server.
// GET  /api/rooms/:id/capabilities                             -> { skillIds: string[], mcpServerIds: string[] }
// PUT  /api/rooms/:id/capabilities   { kind, capabilityId, enabled } -> { ok }
//      Room-level enablement, written either directly (群设置) or by an
//      accepted capability_prompt. The butler auto-attaches room-enabled
//      packs to every task without asking again; installed-but-not-enabled
//      packs are what trigger the ask.
//
// GET    /api/rooms/:id/habits                                -> { habits: RoutingHabit[] }
// PATCH  /api/rooms/:id/habits/:habitId  { plan?, pattern?, pinned? } -> { habit }
// DELETE /api/rooms/:id/habits/:habitId                       -> { ok: true }
//
// -- agent members (the room's hired agents) --
// GET    /api/rooms/:id/agents?status=active|archived|all -> { agents: AgentMember[] }
// POST   /api/rooms/:id/agents  { roleId, name, avatar?, providerId?, model? } -> { agent }
// PATCH  /api/rooms/:id/agents/:agentId { name?, avatar?, providerId?, model? } -> { agent }
// POST   /api/rooms/:id/agents/:agentId/compact                 -> { agent }
//        Summarizes the agent's own history in place, freeing context.
// POST   /api/rooms/:id/agents/:agentId/archive  (body: ArchiveAgentRequest)
//        -> { agent, successor? }  Retires it; with a successor, hands the
//        packed summary over. Always produces a farewell.
//        On PATCH, `providerId: null` resets the agent back to its role's
//        default model (omitting the field means "leave unchanged").
// GET    /api/rooms/:id/memory?limit=                           -> { entries: RoomMemoryEntry[] }
//
// -- team knowledge (per-room CREWMIND.md, injected into every new task) --
// GET  /api/rooms/:id/knowledge                               -> { content, updatedAt }
// PUT  /api/rooms/:id/knowledge        { content }            -> { content, updatedAt }
// POST /api/rooms/:id/knowledge/append { text }               -> { content, updatedAt }
//      Content is capped at 64KB (measured in bytes, not characters).
//
// -- agent roles --
// GET    /api/roles                                           -> { roles: AgentRole[] }
// POST   /api/roles       { name, description, systemPrompt, ... } -> { role }
// PATCH  /api/roles/:id   { ...partial }                      -> { role }
// DELETE /api/roles/:id                                       -> { ok: true }
//        Built-in roles reject deletion with 400.
//
// -- usage & budgets --
// GET /api/usage?since=&until=                                -> { summary: UsageSummary }
// GET /api/usage/records?limit=100                            -> { records: UsageRecord[] }
// GET /api/budgets                                            -> { budgets: Budget[] }
// PUT /api/budgets  { scope, scopeId, limitUsd, periodDays }  -> { budget: Budget }
//
// -- shared folder: partitions, editing, locks --
// GET    /api/rooms/:id/files?partition=uploads|outputs|archive -> { files }
// POST   /api/rooms/:id/files/move   { path, partition }        -> { file }
// DELETE /api/rooms/:id/files?path=<relPath>                    -> { ok: true }
// POST   /api/rooms/:id/files/editor { path, theme? }           -> { session: EditorSession }
//        `theme` ('light' | 'dark') maps to OnlyOffice's
//        editorConfig.customization.uiTheme ('theme-light' / 'theme-dark') so
//        the embedded editor opens matching the app theme instead of flashing
//        white in dark mode. Omitted = light. Switching the app theme while an
//        editor is open re-requests the session (the iframe reloads — an
//        accepted cost; theme switches mid-edit are rare).
// POST   /api/rooms/:id/files/lock   { path }                   -> { lock: FileLock }
//        Also acts as the heartbeat; call it periodically while editing.
// DELETE /api/rooms/:id/files/lock?path=<relPath>               -> { ok: true }
// POST   /api/onlyoffice/callback                               (document server -> us)
//        Saves edited content back into the workspace. Not called by clients.
//
// -- preview & versions --
// GET /api/rooms/:id/files/preview?path=<relPath>             -> { preview: FilePreview }
// GET /api/rooms/:id/files/preview/asset?path=<relPath>       -> bytes (rendered pdf/png)
// GET /api/rooms/:id/files/versions?path=<relPath>            -> { versions: FileVersion[] }
// GET /api/rooms/:id/files/versions/:versionId/download       -> bytes (attachment)

/**
 * Addressing rules for a room's agents:
 *   `@<agent name>`  -> that specific hired agent
 *   `@agent`         -> the room's only active agent; if none has been hired
 *                       yet the server hires a default 通用助手 and says so, so
 *                       a brand-new room is never dead on arrival; if several
 *                       are active the butler picks and explains why
 *   `@butler`        -> analyse the request, then hand it to a named agent
 * All matching is case-insensitive and ignores surrounding whitespace.
 */
export const AGENT_MENTION = '@agent'

/** Calling the butler instead routes the request through task analysis + model selection. */
export const BUTLER_MENTION = '@butler'

export const AGENT_SENDER_ID = 'agent'
/**
 * The butler's fixed, product-wide display name (brand decision 2026-08-15:
 * 「小柯」, a transliteration of "Crew"). The SAME name in every room — the
 * butler is one persona, not a per-room hire. `@小柯` addresses it exactly
 * like `@butler` / `@agent`.
 */
export const AGENT_SENDER_NAME = '小柯'
export const BUTLER_DISPLAY_NAME = AGENT_SENDER_NAME
