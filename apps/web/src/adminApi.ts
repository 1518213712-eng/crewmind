/*
 * REST client for the management surfaces — the admin console, plus the two
 * read-only views (usage + provider quota) that every member can open.
 *
 * Why a third API module: `api.ts` belongs to the chat workstream and
 * `agentApi.ts` to the agent-residency one — both are being edited in parallel,
 * so the management surface keeps its own file. Everything the console needs
 * that already exists in `api.ts` (providers, usage, budgets, invites, admin
 * users, runtime config) is imported from there; every endpoint that had no
 * client yet lands here:
 *
 *   GET/POST/PATCH/DELETE /api/skills
 *   GET/POST/PATCH/DELETE /api/mcp-servers
 *   GET/PUT               /api/roles/working-principles
 *   GET/PATCH/DELETE      /api/rooms/:id/habits
 *
 * Request/error shape mirrors api.ts exactly so the three modules feel like one
 * surface; `ApiError` is reused rather than redeclared, so `err instanceof
 * ApiError` keeps working across module boundaries.
 */

import type {
  DailyUsageRow,
  McpServer,
  ModelChoice,
  ProviderKind,
  ProviderQuota,
  RoutingHabit,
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
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** True for a 404 — read as "endpoint not implemented yet", not as a real failure. */
export function isNotImplemented(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

/**
 * True for a 403. The server tightened several management endpoints (all of
 * `/api/backups/*`, invites, admin users) to admins only; the console is
 * already behind an `isAdmin` gate, but a stale token or a demoted account can
 * still hit one, and "无权限" reads better than a bare "Forbidden".
 */
export function isForbidden(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403
}

/** Human-readable message for any error surfaced by this module. */
export function errorText(err: unknown, forbiddenHint = '当前账号没有管理员权限，无法执行该操作。'): string {
  if (isForbidden(err)) return forbiddenHint
  return err instanceof Error ? err.message : String(err)
}

// ===========================================================================
// Skills (Agent Skills packages the butler can attach to a task)
// ===========================================================================

export function listSkills(token: string): Promise<{ skills: SkillPack[] }> {
  return request('/api/skills', {}, token)
}

export interface NewSkillInput {
  /** Required. The server validates it holds a SKILL.md. */
  path: string
  /** Optional — the server fills these from SKILL.md frontmatter when blank. */
  name?: string
  description?: string
  enabled?: boolean
}

export function createSkill(token: string, input: NewSkillInput): Promise<{ skill: SkillPack }> {
  return request('/api/skills', { method: 'POST', body: JSON.stringify(input) }, token)
}

export interface SkillPatchInput {
  name?: string
  description?: string
  path?: string
  enabled?: boolean
}

export function updateSkill(token: string, id: string, patch: SkillPatchInput): Promise<{ skill: SkillPack }> {
  return request(`/api/skills/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }, token)
}

/** Built-in packs answer 400 — they are disabled, never deleted. */
export function deleteSkill(token: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }, token)
}

/**
 * 上传技能包（2026-08-16 能力包体系）：zip（根目录或唯一顶层目录里有
 * SKILL.md）。服务端解包进自己的 skills 目录、从 frontmatter 读名称/描述，
 * 记 origin 'team' + uploadedBy。>20MB、路径穿越、缺 SKILL.md 都会被拒。
 */
export function uploadSkillPack(token: string, file: File): Promise<{ skill: SkillPack }> {
  const form = new FormData()
  form.append('file', file)
  return request('/api/skills/upload', { method: 'POST', body: form }, token)
}

// ===========================================================================
// MCP servers
// ===========================================================================

export function listMcpServers(token: string): Promise<{ servers: McpServer[] }> {
  return request('/api/mcp-servers', {}, token)
}

export interface NewMcpInput {
  name: string
  description?: string
  transport: 'stdio' | 'http'
  /** transport 'stdio' */
  command?: string
  args?: string[]
  /** transport 'http' */
  url?: string
  /** Write-only: values are stored server-side and never returned. */
  env?: Record<string, string>
  enabled?: boolean
}

export function createMcpServer(token: string, input: NewMcpInput): Promise<{ server: McpServer }> {
  return request('/api/mcp-servers', { method: 'POST', body: JSON.stringify(input) }, token)
}

/**
 * `transport` is deliberately absent: the server rejects changing it, because
 * the row would keep fields belonging to the other transport. Delete and
 * recreate instead. `env` replaces the whole map — `{}` forgets every stored
 * secret, which is the only way to clear one given values are never readable.
 */
export interface McpPatchInput {
  name?: string
  description?: string
  command?: string
  args?: string[]
  url?: string
  env?: Record<string, string>
  enabled?: boolean
}

export function updateMcpServer(token: string, id: string, patch: McpPatchInput): Promise<{ server: McpServer }> {
  return request(`/api/mcp-servers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }, token)
}

export function deleteMcpServer(token: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/mcp-servers/${encodeURIComponent(id)}`, { method: 'DELETE' }, token)
}

/**
 * MCP「包」= 一份配置 manifest（name/description/transport/command/args/url/
 * envKeys），不是二进制。env 的值这里绝不接受 —— 导入后由管理员像普通
 * MCP 服务器一样补填。
 */
export interface McpManifest {
  name: string
  description?: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  /** Names only; values are filled in afterwards through the normal editor. */
  envKeys?: string[]
}

export function importMcpServer(token: string, manifest: McpManifest): Promise<{ server: McpServer }> {
  return request('/api/mcp-servers/import', { method: 'POST', body: JSON.stringify({ manifest }) }, token)
}

// ===========================================================================
// Room-level capability enablement (群设置「能力」页签 + 管家询问卡)
// ===========================================================================
//
// GET/PUT /api/rooms/:id/capabilities — which installed packs THIS room's
// agents may use on every task. Written either directly (群设置) or by an
// accepted capability_prompt; installed-but-not-enabled is what triggers the
// butler's ask.

export interface RoomCapabilities {
  skillIds: string[]
  mcpServerIds: string[]
}

export function getRoomCapabilities(token: string, roomId: string): Promise<RoomCapabilities> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/capabilities`, {}, token)
}

export function setRoomCapability(
  token: string,
  roomId: string,
  kind: 'skill' | 'mcp',
  capabilityId: string,
  enabled: boolean,
): Promise<{ ok: true }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomId)}/capabilities`,
    { method: 'PUT', body: JSON.stringify({ kind, capabilityId, enabled }) },
    token,
  )
}

// ===========================================================================
// Global working principles — one document injected into every new task
// ===========================================================================

export interface WorkingPrinciplesDoc {
  content: string
  updatedAt: number
  isDefault: boolean
  /** The shipped default text, so the editor can offer 恢复默认 without hard-coding a copy. */
  default: string
  maxBytes: number
}

export function getWorkingPrinciples(token: string): Promise<WorkingPrinciplesDoc> {
  return request('/api/roles/working-principles', {}, token)
}

export function updateWorkingPrinciples(token: string, content: string): Promise<WorkingPrinciplesDoc> {
  return request('/api/roles/working-principles', { method: 'PUT', body: JSON.stringify({ content }) }, token)
}

// ===========================================================================
// Routing habits (a room's accumulated "how we usually do this")
// ===========================================================================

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

// ===========================================================================
// Provider quota — "how much is left", straight from the vendor
// ===========================================================================
//
// Any authenticated member may call this, not just admins: knowing the weekly
// window is 90% full is what stops someone kicking off a big job at 4pm on a
// Friday. Budgets stay admin-only; this is the read side.
//
// The endpoint is being built in parallel on the server, so a 404 is expected
// for a while — and the graceful degradation it forces (show what WAS used,
// never guess a remainder) is the right long-term behaviour anyway, since
// several vendors expose no quota API at all.

export function getProviderQuotas(token: string): Promise<{ quotas: ProviderQuota[] }> {
  return request('/api/usage/quota', {}, token)
}

// ===========================================================================
// Usage heat map — built from the server's per-day aggregate
// ===========================================================================
//
// `GET /api/usage/daily` returns one row per (day, provider, model), already
// grouped server-side. That is what makes arbitrary history possible in a
// single request: the raw-records endpoint caps at 1000 rows, so a busy
// deployment used to run out of history halfway through the calendar. Days
// with no usage simply have no rows.
//
// All this function does now is pivot rows into calendars: sum by date for the
// aggregate view, and keep one calendar per (provider, model) for the tabs.

export interface HeatDay {
  /** Calendar day, `YYYY-MM-DD`, in the SERVER's timezone (see dayKey). */
  date: string
  /** Local midnight of that date, for formatting the tooltip. */
  ts: number
  tokens: number
  taskCount: number
  costUsd: number
  costEstimated: boolean
}

export interface HeatSeries {
  /** `all`, or `${providerId}::${model}`. */
  key: string
  label: string
  providerId: string | null
  model: string | null
  days: Map<string, HeatDay>
  totalTokens: number
}

export interface UsageHeatmap {
  series: HeatSeries[]
  /** Total rows returned; 0 means the server has no usage history at all. */
  rowCount: number
}

/**
 * Day key for a timestamp, formatted to match `DailyUsageRow.date`.
 *
 * The grid builds its cells from local Date objects while the rows are grouped
 * in the server's timezone. For a self-hosted deployment those are normally the
 * same zone; where they are not, a cell can land one day off. Carrying an
 * offset would need the server to publish its zone, which the contract does not
 * — and being a day out on a calendar of relative intensity is a far smaller
 * error than the alternative of not drawing it.
 */
export function dayKey(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local midnight for a `YYYY-MM-DD` string. Parsed by parts — `new Date('2026-08-15')` is UTC. */
function midnightOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime()
}

function addRow(bucket: Map<string, HeatDay>, row: DailyUsageRow): void {
  const existing =
    bucket.get(row.date) ??
    ({ date: row.date, ts: midnightOf(row.date), tokens: 0, taskCount: 0, costUsd: 0, costEstimated: false } as HeatDay)
  existing.tokens += row.usage.inputTokens + row.usage.outputTokens + row.usage.cachedInputTokens
  existing.taskCount += row.taskCount
  existing.costUsd += row.costUsd
  if (row.costEstimated) existing.costEstimated = true
  bucket.set(row.date, existing)
}

/**
 * Pivots daily rows into one calendar per (provider, model) plus an aggregate.
 * Token totals are the intensity metric: subscription runtimes have no dollar
 * figure at all, and tokens are the one number every provider reports.
 */
export function buildUsageHeatmap(rows: DailyUsageRow[]): UsageHeatmap {
  const all = new Map<string, HeatDay>()
  const perSeries = new Map<string, HeatSeries>()

  for (const row of rows) {
    addRow(all, row)
    const key = `${row.providerId}::${row.model}`
    const series =
      perSeries.get(key) ??
      ({
        key,
        label: `${row.providerName} · ${row.model}`,
        providerId: row.providerId,
        model: row.model,
        days: new Map<string, HeatDay>(),
        totalTokens: 0,
      } as HeatSeries)
    addRow(series.days, row)
    perSeries.set(key, series)
  }

  function sumTokens(days: Map<string, HeatDay>): number {
    let total = 0
    for (const day of days.values()) total += day.tokens
    return total
  }

  const aggregate: HeatSeries = {
    key: 'all',
    label: '全部',
    providerId: null,
    model: null,
    days: all,
    totalTokens: sumTokens(all),
  }
  const rest = Array.from(perSeries.values())
    .map((s) => ({ ...s, totalTokens: sumTokens(s.days) }))
    .sort((a, b) => b.totalTokens - a.totalTokens)

  return { series: [aggregate, ...rest], rowCount: rows.length }
}

/** How far back the calendar reaches. Matches the grid's widest layout. */
export const HEATMAP_WEEKS = 16

/** Fetches the daily aggregate for the calendar window and pivots it. */
export async function loadUsageHeatmap(token: string, weeks = HEATMAP_WEEKS): Promise<UsageHeatmap> {
  const until = Date.now()
  // A little slack on the near side: the grid always starts on a Monday, so the
  // oldest visible column can begin up to six days before `weeks` ago.
  const since = until - (weeks * 7 + 7) * 24 * 60 * 60 * 1000
  const { rows } = await request<{ rows: DailyUsageRow[] }>(
    `/api/usage/daily?since=${since}&until=${until}`,
    {},
    token,
  )
  return buildUsageHeatmap(rows)
}

// ===========================================================================
// Shared helpers
// ===========================================================================

export interface ModelGroup {
  providerId: string
  providerName: string
  kind: ProviderKind
  items: ModelChoice[]
}

/** (provider, model) choices grouped by provider, for `<optgroup>` selects. */
export function groupModelChoices(models: ModelChoice[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>()
  for (const m of models) {
    const g = map.get(m.providerId) ?? {
      providerId: m.providerId,
      providerName: m.providerName,
      kind: m.kind,
      items: [],
    }
    g.items.push(m)
    map.set(m.providerId, g)
  }
  return Array.from(map.values())
}
