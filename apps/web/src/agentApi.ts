// REST client for Crewmind's agent-member endpoints — roles, hires, edits,
// memory compaction and archival/handoff. Mirrors the request() helper in
// api.ts (same shape, same error type) but lives in its own module: the web
// frontend's agent-residency work owns this file exclusively, while api.ts
// belongs to the rest of the app and must not be touched here.
//
// These endpoints are being implemented in parallel on the server. Every
// caller in this file surfaces a 404 distinctly (via ApiError.status) so the
// UI can degrade to a placeholder instead of treating "not built yet" as a
// hard error.

import type {
  AgentMember,
  McpServer,
  ModelChoice,
  ProviderKind,
  RoomMemoryEntry,
  RoutingHabit,
  Schedule,
  SkillPack,
  TaskPlan,
} from '@shared/protocol'
import { ApiError } from './api'

async function request<T>(path: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(path, { ...options, headers })
  if (!res.ok) {
    let message = res.statusText
    try {
      const data = (await res.json()) as { error?: string }
      if (data?.error) message = data.error
    } catch {
      // ignore body parse errors, fall back to statusText
    }
    throw new ApiError(res.status, message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** True for a 404 — read as "endpoint not implemented yet", not as a real failure. */
export function isNotImplemented(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

// --- Working principles (global, replaces the old per-role system prompts) ---
//
// Roles are gone as a product concept: agents have no specialities of their
// own, and every agent works off ONE shared "working principles" document
// instead of a per-role system prompt. `GET /api/roles` and friends now answer
// 410 Gone — see apps/server/src/routes/roles.ts — so this file no longer
// exposes `listRoles`.

export interface WorkingPrinciples {
  content: string
  updatedAt: number
  isDefault: boolean
}

export interface WorkingPrinciplesDoc extends WorkingPrinciples {
  /** The shipped default text, so an editor can offer "恢复默认" without hard-coding a copy. */
  default: string
  maxBytes: number
}

export function getWorkingPrinciples(token: string): Promise<WorkingPrinciplesDoc> {
  return request('/api/roles/working-principles', {}, token)
}

export function updateWorkingPrinciples(token: string, content: string): Promise<WorkingPrinciplesDoc> {
  return request(
    '/api/roles/working-principles',
    { method: 'PUT', body: JSON.stringify({ content }) },
    token,
  )
}

// --- Routing habits (the room's accumulated "how we usually do this") ---

export function listHabits(token: string, roomId: string): Promise<{ habits: RoutingHabit[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/habits`, {}, token)
}

export interface HabitPatchInput {
  plan?: TaskPlan
  pattern?: string
  pinned?: boolean
}

export function updateHabit(
  token: string,
  roomId: string,
  habitId: string,
  patch: HabitPatchInput,
): Promise<{ habit: RoutingHabit }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/habits/${encodeURIComponent(habitId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    token,
  )
}

export function deleteHabit(token: string, roomId: string, habitId: string): Promise<{ ok: true }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/habits/${encodeURIComponent(habitId)}`,
    { method: 'DELETE' },
    token,
  )
}

// --- Capabilities the butler draws on (read-only here — just enough to label a habit's plan) ---

export function listSkills(token: string): Promise<{ skills: SkillPack[] }> {
  return request('/api/skills', {}, token)
}

export function listMcpServers(token: string): Promise<{ servers: McpServer[] }> {
  return request('/api/mcp-servers', {}, token)
}

// --- Room memory (used by the roster to show "what an agent recently did") ---

export function listRoomMemory(token: string, roomId: string, limit = 100): Promise<{ entries: RoomMemoryEntry[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/memory?limit=${limit}`, {}, token)
}

// --- Room agent members (hired, named, persistent) ---

export type AgentStatusFilter = 'active' | 'archived' | 'all'

export function listRoomAgents(
  token: string,
  roomId: string,
  status: AgentStatusFilter = 'all',
): Promise<{ agents: AgentMember[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/agents?status=${status}`, {}, token)
}

/**
 * Agents no longer have specialities to pick — there is no role step. `roleId`
 * is filled in internally as the fixed placeholder `'general'`, which the
 * server accepts and ignores (roles are a retired concept, kept only as a
 * compatibility field on the wire — see AgentMember.roleId in the protocol).
 */
export interface HireAgentInput {
  name: string
  avatar?: string
  providerId?: string
  model?: string
}

const PLACEHOLDER_ROLE_ID = 'general'

export function hireAgent(token: string, roomId: string, input: HireAgentInput): Promise<{ agent: AgentMember }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/agents`,
    { method: 'POST', body: JSON.stringify({ roleId: PLACEHOLDER_ROLE_ID, ...input }) },
    token,
  )
}

export interface AgentPatchInput {
  name?: string
  avatar?: string
  /** `null` resets the agent back to its role's default model (see protocol.ts). */
  providerId?: string | null
  model?: string
}

export function updateAgent(
  token: string,
  roomId: string,
  agentId: string,
  patch: AgentPatchInput,
): Promise<{ agent: AgentMember }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/agents/${encodeURIComponent(agentId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    token,
  )
}

export function compactAgent(token: string, roomId: string, agentId: string): Promise<{ agent: AgentMember }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/agents/${encodeURIComponent(agentId)}/compact`,
    { method: 'POST' },
    token,
  )
}

/**
 * `successorId` hands off to an already-hired agent in the room; `hireSuccessor:
 * true` hires a fresh one in the same call — the server names it itself (no
 * role, no name prompt: there is nothing left to configure). Omit both to
 * retire with no successor.
 */
export interface ArchiveAgentInput {
  successorId?: string
  hireSuccessor?: boolean
}

export function archiveAgent(
  token: string,
  roomId: string,
  agentId: string,
  input: ArchiveAgentInput,
): Promise<{ agent: AgentMember; successor?: AgentMember }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/agents/${encodeURIComponent(agentId)}/archive`,
    { method: 'POST', body: JSON.stringify(input) },
    token,
  )
}

// --- Scheduled work (standing instructions delivered to the butler on a timer) ---

export function listSchedules(token: string, roomId: string): Promise<{ schedules: Schedule[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/schedules`, {}, token)
}

export interface CreateScheduleInput {
  prompt: string
  cron: string
  timezone?: string
  label?: string
}

export function createSchedule(
  token: string,
  roomId: string,
  input: CreateScheduleInput,
): Promise<{ schedule: Schedule }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/schedules`,
    { method: 'POST', body: JSON.stringify(input) },
    token,
  )
}

export interface SchedulePatchInput {
  prompt?: string
  cron?: string
  timezone?: string
  label?: string
  enabled?: boolean
}

export function updateSchedule(
  token: string,
  roomId: string,
  scheduleId: string,
  patch: SchedulePatchInput,
): Promise<{ schedule: Schedule }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    token,
  )
}

export function deleteSchedule(token: string, roomId: string, scheduleId: string): Promise<{ ok: true }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}`,
    { method: 'DELETE' },
    token,
  )
}

/** Fires the schedule immediately, outside its normal cron cadence. */
export function runScheduleNow(token: string, roomId: string, scheduleId: string): Promise<{ taskId: string }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}/run`,
    { method: 'POST' },
    token,
  )
}

/** A one-click cron preset offered instead of asking users to hand-write cron syntax. */
export interface CronPreset {
  key: string
  label: string
  cron: string
}

export const SCHEDULE_CRON_PRESETS: CronPreset[] = [
  { key: 'daily-9', label: '每天早上 9 点', cron: '0 9 * * *' },
  { key: 'weekly-mon-9', label: '每周一 9 点', cron: '0 9 * * 1' },
  { key: 'weekly-fri-17', label: '每周五 17 点', cron: '0 17 * * 5' },
  { key: 'monthly-1-9', label: '每月 1 号 9 点', cron: '0 9 1 * *' },
]

// --- Room lifecycle ---

/**
 * Archives the room's workspace server-side rather than deleting it outright
 * (see protocol.ts). Members only; the personal workspace rejects this with
 * 400 — callers should not offer the entry point there at all.
 */
export function deleteRoom(token: string, roomId: string): Promise<{ ok: true }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' }, token)
}

// --- Shared presentation constants (kept here so Hire/Roster/edit forms agree) ---

/** A dozen office/role-flavoured emoji offered as one-click avatar picks. */
export const AGENT_AVATAR_PRESETS = [
  '🤖', '📋', '📊', '📝', '🔍', '🎨', '💻', '📁', '📈', '🧭', '🛠️', '📚',
]

export function agentAvatarFallback(name: string): string {
  return (name.trim().slice(0, 1) || '🤖').toUpperCase()
}

/** (provider, model) choices grouped by provider — shared by the hire form and the roster's inline edit form. */
export interface ModelGroup {
  providerId: string
  providerName: string
  kind: ProviderKind
  items: ModelChoice[]
}

export function groupModelChoices(models: ModelChoice[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>()
  for (const m of models) {
    const g = map.get(m.providerId) ?? { providerId: m.providerId, providerName: m.providerName, kind: m.kind, items: [] }
    g.items.push(m)
    map.set(m.providerId, g)
  }
  return Array.from(map.values())
}
