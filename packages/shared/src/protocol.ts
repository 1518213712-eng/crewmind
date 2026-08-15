// Crewmind shared protocol — the single source of truth for server<->client contracts.
// Both apps import these types; do not duplicate them locally.

export interface User {
  id: string
  name: string
}

export interface Room {
  id: string
  name: string
  createdAt: number
  /** Provider the room's agent runs on. Unset = server default. */
  providerId?: string
  /** Model within that provider. Unset = provider default. */
  model?: string
}

export type MessageKind = 'user' | 'agent' | 'system'

export interface ChatMessage {
  id: string
  roomId: string
  kind: MessageKind
  senderId: string // user id, or 'agent' for agent messages
  senderName: string
  text: string
  createdAt: number
  taskId?: string // present on agent messages produced by a task
}

export interface WorkspaceFile {
  name: string
  relPath: string // path relative to the room workspace root
  size: number
  mtime: number
  downloadUrl: string // e.g. /api/rooms/:id/files/download?path=<relPath>
}

// --- Agent task lifecycle events. The client renders these as cards in the timeline. ---
export type AgentEvent =
  | { type: 'task_started'; taskId: string; roomId: string; prompt: string; requestedBy: string; model: string; createdAt: number }
  | { type: 'tool_use'; taskId: string; roomId: string; tool: string; summary: string; createdAt: number }
  | { type: 'file_output'; taskId: string; roomId: string; file: WorkspaceFile; createdAt: number }
  | { type: 'task_done'; taskId: string; roomId: string; ok: boolean; resultText: string; costUsd: number | null; durationMs: number; createdAt: number; usage?: TokenUsage; providerId?: string; model?: string }
  | { type: 'task_error'; taskId: string; roomId: string; error: string; createdAt: number }
  /** The butler's routing decision, rendered as an assignment card above the task. */
  | { type: 'butler_plan'; taskId: string; roomId: string; analysis: string; choice: ModelChoice; reason: string; createdAt: number }
  /** A new immutable version of a workspace file produced by a task. */
  | { type: 'file_version'; taskId: string; roomId: string; version: FileVersion; createdAt: number }

// --- WebSocket frames ---
export type ClientFrame =
  | { type: 'auth'; token: string }
  | { type: 'join_room'; roomId: string }
  | { type: 'leave_room'; roomId: string }
  | { type: 'send_message'; roomId: string; text: string }

export type ServerFrame =
  | { type: 'authed'; user: User }
  | { type: 'room_history'; roomId: string; messages: ChatMessage[]; events: AgentEvent[] }
  | { type: 'message'; message: ChatMessage }
  | { type: 'agent_event'; event: AgentEvent }
  | { type: 'presence'; roomId: string; users: User[] }
  | { type: 'error'; error: string }

// --- REST endpoints (JSON unless noted). Auth: `Authorization: Bearer <token>` from /api/join. ---
// POST /api/join                       { name }               -> { token, user }
// GET  /api/rooms                                             -> { rooms: Room[] }
// POST /api/rooms                      { name }               -> { room: Room }
// GET  /api/rooms/:id/messages?limit=200                      -> { messages: ChatMessage[], events: AgentEvent[] }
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
// GET  /api/rooms                                             -> { rooms: Room[] }
// POST /api/rooms                      { name }               -> { room: Room }
// GET  /api/rooms/:id/messages?limit=200                      -> { messages, events }
// GET  /api/rooms/:id/files                                   -> { files: WorkspaceFile[] }
// POST /api/rooms/:id/files            (multipart "file")     -> { file: WorkspaceFile }
// GET  /api/rooms/:id/files/download?path=<relPath>           -> bytes (attachment)
//
// -- providers & models --
// GET    /api/providers                                       -> { providers: Provider[] }
// POST   /api/providers   { name, kind, wire?, baseUrl?, apiKey?, runtime?, models? } -> { provider }
// PATCH  /api/providers/:id  { name?, baseUrl?, apiKey?, models?, enabled? }          -> { provider }
// DELETE /api/providers/:id                                   -> { ok: true }
// POST   /api/providers/:id/test                              -> { ok, error?, models? }
// GET    /api/models                                          -> { models: ModelChoice[] }
// PATCH  /api/rooms/:id/model          { providerId, model }  -> { room: Room }
//
// -- usage & budgets --
// GET /api/usage?since=&until=                                -> { summary: UsageSummary }
// GET /api/usage/records?limit=100                            -> { records: UsageRecord[] }
// GET /api/budgets                                            -> { budgets: Budget[] }
// PUT /api/budgets  { scope, scopeId, limitUsd, periodDays }  -> { budget: Budget }
//
// -- preview & versions --
// GET /api/rooms/:id/files/preview?path=<relPath>             -> { preview: FilePreview }
// GET /api/rooms/:id/files/preview/asset?path=<relPath>       -> bytes (rendered pdf/png)
// GET /api/rooms/:id/files/versions?path=<relPath>            -> { versions: FileVersion[] }
// GET /api/rooms/:id/files/versions/:versionId/download       -> bytes (attachment)

// A chat message that starts with this mention (case-insensitive) is dispatched
// to the room's agent; the remainder of the message is the prompt.
export const AGENT_MENTION = '@agent'

/** Calling the butler instead routes the request through task analysis + model selection. */
export const BUTLER_MENTION = '@butler'

export const AGENT_SENDER_ID = 'agent'
export const AGENT_SENDER_NAME = 'Agent'
