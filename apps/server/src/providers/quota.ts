// "用了多少，还剩多少" — live remaining-allowance probes behind GET /api/usage/quota.
//
// SCOPE / RED LINE: every probe in this file is a FREE, READ-ONLY metadata
// request. Nothing here may ever perform model inference — not a 1-token
// completion, not a "ping" chat call. A vendor without a free balance or
// limit endpoint gets an honest `unavailableReason`, never a guessed number.
//
// Three sources, by provider kind:
//   1. subscription 'codex'       -> ChatGPT backend usage endpoint, with the
//                                    local session rollout files as fallback.
//   2. subscription 'claude-code' -> Anthropic OAuth usage endpoint.
//   3. api                        -> per-vendor balance endpoint, dispatched by
//                                    the host in the provider's base URL.
//
// Results are memoised for 60s (see CACHE_TTL_MS) because members poll this
// panel; failures are cached too, so a black-holed vendor is probed at most
// once a minute rather than on every open.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ProviderQuota, QuotaWindow } from '../../../../packages/shared/src/protocol'
import { redact, redactError } from '../crypto/redact'
import type { Db } from '../db'
import { summarize } from '../usage/store'
import type { StoredProvider } from './types'

/** Every outbound probe (HTTP or subprocess) is bounded by this. */
const PROBE_TIMEOUT_MS = 5_000
/** How long one provider's probe result (success OR failure) is reused. */
const CACHE_TTL_MS = 60_000
/** Window over which `usedTokens` is aggregated. */
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------
// Live-probe result — the part of ProviderQuota a probe can fill in.
// ---------------------------------------------------------------------------

interface LiveQuota {
  windows?: QuotaWindow[]
  balance?: { amount: number; currency: string }
  fetchedAt?: number
  unavailableReason?: string
}

const cache = new Map<string, { at: number; value: LiveQuota }>()

/** Test hook / config-change hook: forget every memoised probe. */
export function clearQuotaCache(): void {
  cache.clear()
}

/**
 * Renders a probe failure for the usage panel — REDACTED.
 *
 * `unavailableReason` is shown to every member and logged, so anything a fetch
 * error might have picked up (a URL with an embedded token, an SDK that quotes
 * the request headers) must be blanked on the way out. Pass the provider's key
 * when it is in scope so the blanking is exact-match, not pattern-only.
 */
function describeError(err: unknown, apiKey?: string): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return `探测超时（${PROBE_TIMEOUT_MS / 1000}s）`
    }
    const cause = (err as { cause?: { message?: string; code?: string } }).cause
    if (cause?.code || cause?.message) return redact(`${err.message}（${cause.code ?? cause.message}）`, apiKey)
    return redactError(err, apiKey)
  }
  return redact(String(err), apiKey)
}

/** Human label for a rolling window, given its length in minutes. */
function windowLabel(minutes: number): string {
  if (minutes <= 0) return '滚动窗口'
  if (minutes === 300) return '5 小时窗口'
  if (minutes === 10080) return '本周（7 天）'
  if (minutes % 1440 === 0) return `${minutes / 1440} 天窗口`
  if (minutes % 60 === 0) return `${minutes / 60} 小时窗口`
  return `${minutes} 分钟窗口`
}

function clampPercent(value: unknown): number | null {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

/**
 * Both subscription vendors report resets as epoch SECONDS; Anthropic's usage
 * endpoint reports an ISO-8601 string instead. Normalises either to epoch ms,
 * and rejects anything that isn't a plausible timestamp.
 */
function toEpochMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Seconds vs milliseconds: anything below year ~2286 in ms is a seconds value.
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

// ===========================================================================
// 1. Codex (ChatGPT subscription)
// ===========================================================================

interface CodexAuthFile {
  tokens?: { access_token?: string; account_id?: string }
}

/**
 * Reads ~/.codex/auth.json. The file holds the ChatGPT OAuth tokens the Codex
 * CLI writes at `codex login`; we only ever read it, never refresh or rewrite
 * it (a refresh would race the CLI's own rotation).
 *
 * Verified against codex-cli 0.144.0-alpha.4 (2026-08).
 */
function readCodexAuth(): { accessToken: string; accountId?: string } | { error: string } {
  const authPath = path.join(os.homedir(), '.codex', 'auth.json')
  let raw: string
  try {
    raw = fs.readFileSync(authPath, 'utf8')
  } catch {
    return { error: 'Codex 未登录（~/.codex/auth.json 不存在），无法查询订阅额度。' }
  }
  let parsed: CodexAuthFile
  try {
    parsed = JSON.parse(raw) as CodexAuthFile
  } catch {
    return { error: '~/.codex/auth.json 无法解析，可能已损坏；重新执行 `codex login`。' }
  }
  const accessToken = parsed.tokens?.access_token
  if (!accessToken) {
    return { error: '~/.codex/auth.json 中没有 access_token（可能使用 API key 模式登录）。' }
  }
  if (jwtExpired(accessToken)) {
    return { error: 'Codex 登录令牌已过期，在终端运行一次 codex 让 CLI 自动刷新。' }
  }
  return { accessToken, accountId: parsed.tokens?.account_id }
}

/** Decodes a JWT's `exp` without verifying it — we only want to skip dead tokens. */
function jwtExpired(token: string): boolean {
  const parts = token.split('.')
  const payload = parts[1]
  if (parts.length !== 3 || !payload) return false // not a JWT; let the server judge
  try {
    const json = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const exp = (JSON.parse(json) as { exp?: number }).exp
    if (typeof exp !== 'number') return false
    return exp * 1000 <= Date.now()
  } catch {
    return false
  }
}

/**
 * Shape of GET https://chatgpt.com/backend-api/wham/usage.
 *
 * SOURCE: the endpoint path and the `originator: codex_cli_rs` header were
 * recovered from the Codex CLI binary's string table
 * (/Applications/Codex.app/Contents/Resources/codex, codex-cli 0.144.0-alpha.4);
 * the field names below are from a live 200 response on 2026-08-15:
 *
 *   { "plan_type": "plus",
 *     "rate_limit": {
 *       "allowed": true, "limit_reached": false,
 *       "primary_window":   { "used_percent": 13, "limit_window_seconds": 604800,
 *                             "reset_after_seconds": 414810, "reset_at": 1787197895 },
 *       "secondary_window": null },
 *     "credits": { "has_credits": false, "unlimited": false, "balance": "0" }, ... }
 *
 * `used_percent` is 0–100, `reset_at` is epoch SECONDS, `limit_window_seconds`
 * is the window length (300*60 = 5h, 604800 = 7d). Which of primary/secondary
 * carries which window varies by plan and by CLI/server version — never assume
 * primary is the 5-hour one; always label from `limit_window_seconds`.
 *
 * DRIFT RISK: this is an undocumented internal endpoint. It is read-only and
 * free, but the path and field names can change without notice; every failure
 * path below falls through to the local rollout files instead of throwing.
 */
interface WhamUsageResponse {
  rate_limit?: {
    primary_window?: WhamWindow | null
    secondary_window?: WhamWindow | null
  } | null
}

interface WhamWindow {
  used_percent?: number
  limit_window_seconds?: number
  reset_at?: number
}

function whamWindowToQuota(w: WhamWindow | null | undefined): QuotaWindow | null {
  if (!w) return null
  const usedPercent = clampPercent(w.used_percent)
  if (usedPercent === null) return null
  const minutes = typeof w.limit_window_seconds === 'number' ? Math.round(w.limit_window_seconds / 60) : 0
  const out: QuotaWindow = { label: windowLabel(minutes), usedPercent }
  const resetsAt = toEpochMs(w.reset_at)
  if (resetsAt !== undefined) out.resetsAt = resetsAt
  return out
}

async function probeCodexLive(auth: { accessToken: string; accountId?: string }): Promise<QuotaWindow[]> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    // The CLI identifies itself with this header; the endpoint 403s some
    // callers without it, so we send the same value the CLI does.
    originator: 'codex_cli_rs',
    Accept: 'application/json',
  }
  if (auth.accountId) headers['chatgpt-account-id'] = auth.accountId

  const response = await fetch('https://chatgpt.com/backend-api/wham/usage', {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`ChatGPT 用量接口返回 HTTP ${response.status}`)
  const data = (await response.json()) as WhamUsageResponse
  const windows: QuotaWindow[] = []
  for (const w of [data.rate_limit?.primary_window, data.rate_limit?.secondary_window]) {
    const quota = whamWindowToQuota(w)
    if (quota) windows.push(quota)
  }
  return windows
}

/**
 * Fallback: the last `token_count` event of the most recent Codex session
 * rollout. Every turn the CLI persists the server's rate-limit snapshot to
 * ~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl, one JSON object per line:
 *
 *   { "timestamp": "2026-08-15T07:54:16.139Z", "type": "event_msg",
 *     "payload": { "type": "token_count",
 *       "info": { ... },
 *       "rate_limits": { "limit_id": "codex", "plan_type": "plus",
 *         "primary":   { "used_percent": 13.0, "window_minutes": 10080,
 *                        "resets_at": 1787197895 },
 *         "secondary": null,
 *         "credits": { "has_credits": false, "balance": "0" } } } }
 *
 * `used_percent` is 0–100, `window_minutes` is the window length, `resets_at`
 * is epoch SECONDS. Verified on codex-cli 0.144.0-alpha.4 (2026-08-15).
 *
 * This snapshot is as old as the last Codex turn on this machine, so it is only
 * used when the live endpoint is unreachable — and the age is surfaced to the
 * caller through `fetchedAt` (the event's own timestamp, not "now").
 *
 * DRIFT RISK: the rollout format is an internal CLI artefact. Older CLIs put
 * the 5h window in `primary` and the weekly one in `secondary`; this build
 * reports a single weekly `primary`. Both are handled by reading the label off
 * `window_minutes` rather than off the slot name.
 */
interface RolloutRateLimits {
  primary?: RolloutWindow | null
  secondary?: RolloutWindow | null
}

interface RolloutWindow {
  used_percent?: number
  window_minutes?: number
  resets_at?: number
}

function rolloutWindowToQuota(w: RolloutWindow | null | undefined): QuotaWindow | null {
  if (!w) return null
  const usedPercent = clampPercent(w.used_percent)
  if (usedPercent === null) return null
  const out: QuotaWindow = {
    label: windowLabel(typeof w.window_minutes === 'number' ? Math.round(w.window_minutes) : 0),
    usedPercent,
  }
  const resetsAt = toEpochMs(w.resets_at)
  if (resetsAt !== undefined) out.resetsAt = resetsAt
  return out
}

/** Newest N rollout files, newest first. Walks yyyy/mm/dd without recursing blindly. */
async function recentRolloutFiles(limit: number): Promise<string[]> {
  const root = path.join(os.homedir(), '.codex', 'sessions')
  const descend = async (dir: string, depth: number): Promise<string[]> => {
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    if (depth === 0) {
      return entries
        .filter((e) => e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl'))
        .map((e) => path.join(dir, e.name))
        .sort()
        .reverse()
    }
    const dirs = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .reverse()
    const out: string[] = []
    for (const name of dirs) {
      out.push(...(await descend(path.join(dir, name), depth - 1)))
      if (out.length >= limit) break
    }
    return out
  }
  // sessions/<year>/<month>/<day>/rollout-*.jsonl -> three levels of directories.
  return (await descend(root, 3)).slice(0, limit)
}

async function probeCodexRollout(): Promise<{ windows: QuotaWindow[]; at: number } | null> {
  const files = await recentRolloutFiles(12)
  for (const file of files) {
    let text: string
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    // Scan backwards: the newest snapshot is the last one written.
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      if (!line || !line.includes('"rate_limits"')) continue
      let parsed: { timestamp?: string; payload?: { rate_limits?: RolloutRateLimits | null } }
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      const rl = parsed.payload?.rate_limits
      if (!rl) continue
      const windows: QuotaWindow[] = []
      for (const w of [rl.primary, rl.secondary]) {
        const quota = rolloutWindowToQuota(w)
        if (quota) windows.push(quota)
      }
      if (windows.length === 0) continue
      const at = toEpochMs(parsed.timestamp) ?? Date.now()
      return { windows, at }
    }
  }
  return null
}

async function probeCodex(): Promise<LiveQuota> {
  const auth = readCodexAuth()
  let liveError: string | null = null
  if ('error' in auth) {
    liveError = auth.error
  } else {
    try {
      const windows = await probeCodexLive(auth)
      if (windows.length > 0) return { windows, fetchedAt: Date.now() }
      liveError = 'ChatGPT 用量接口未返回任何限额窗口。'
    } catch (err) {
      liveError = describeError(err)
    }
  }

  const cached = await probeCodexRollout().catch(() => null)
  if (cached) {
    return {
      windows: cached.windows,
      fetchedAt: cached.at,
      unavailableReason: `实时查询失败（${liveError}），下面是本机最近一次 Codex 会话记录的快照。`,
    }
  }
  return { unavailableReason: `无法获取 Codex 订阅额度：${liveError}` }
}

// ===========================================================================
// 2. Claude Code (Claude subscription)
// ===========================================================================

/**
 * Shape of GET https://api.anthropic.com/api/oauth/usage.
 *
 * SOURCE: recovered from the Claude Code CLI bundle
 * (~/Library/Application Support/Claude/claude-code-vm/2.1.202/claude,
 * @anthropic-ai/claude-code 2.1.211, inspected 2026-08-15). The CLI's
 * `fetchUtilization` does `GET /api/oauth/usage` with `Content-Type:
 * application/json` and an OAuth bearer, and validates the body by checking it
 * contains at least one of these top-level keys:
 *
 *   ["five_hour","seven_day","seven_day_oauth_apps","seven_day_opus",
 *    "seven_day_sonnet","cinder_cove","extra_usage","limits"]
 *
 * Each window object is `{ utilization, resets_at }`. Units are pinned by the
 * CLI's own fallback path (`seedUtilization`), which converts its header-derived
 * snapshot INTO this shape with `utilization * 100` and
 * `new Date(resets_at * 1000).toISOString()` — i.e. in the API response
 * `utilization` is already a 0–100 percentage and `resets_at` is an ISO-8601
 * string. `toEpochMs` accepts both spellings anyway, since that conversion is
 * the single most likely thing to drift.
 *
 * Window display names are the CLI's own: five_hour -> "session limit",
 * seven_day -> "weekly limit", seven_day_opus/sonnet -> per-model weekly caps.
 *
 * DRIFT RISK: undocumented endpoint, and the key set has grown at least twice
 * (per-model weekly caps, overage). Unknown keys are therefore rendered
 * generically rather than dropped, and a body with no recognised window yields
 * an honest `unavailableReason`.
 */
const CLAUDE_WINDOW_LABELS: Record<string, string> = {
  five_hour: '5 小时窗口',
  seven_day: '本周（7 天）',
  seven_day_opus: '本周 · Opus',
  seven_day_sonnet: '本周 · Sonnet',
  seven_day_oauth_apps: '本周 · 第三方应用',
  seven_day_overage_included: '本周 · 含超额',
}

interface ClaudeWindow {
  utilization?: number
  resets_at?: number | string
}

/**
 * Reads the Claude Code OAuth access token.
 *
 * Order mirrors how the CLI itself resolves credentials (see providers/detect.ts):
 * the plaintext ~/.claude/.credentials.json first, then the macOS keychain item
 * "Claude Code-credentials". Unlike detect.ts — which deliberately avoids `-w`
 * because it only needs existence — we do need the secret here, so `-w` is
 * used. It is read into memory, sent to api.anthropic.com and never logged,
 * stored, or returned.
 *
 * ANTHROPIC_API_KEY is intentionally NOT used as a fallback: /api/oauth/usage
 * describes a subscription's rolling windows and rejects API keys.
 */
async function readClaudeToken(): Promise<{ token: string } | { error: string }> {
  const credsPath = path.join(os.homedir(), '.claude', '.credentials.json')
  try {
    const parsed = JSON.parse(await fsp.readFile(credsPath, 'utf8')) as ClaudeCredentials
    const fromFile = pickClaudeToken(parsed)
    if ('token' in fromFile) return fromFile
  } catch {
    // fall through to the keychain
  }

  if (process.platform !== 'darwin') {
    return { error: '未找到 Claude Code 登录凭证（~/.claude/.credentials.json 不存在）。运行 `claude login`。' }
  }
  const raw = await readKeychainSecret('Claude Code-credentials')
  if (!raw) {
    return { error: '未找到 Claude Code 登录凭证（钥匙串中没有 "Claude Code-credentials"）。运行 `claude login`。' }
  }
  try {
    return pickClaudeToken(JSON.parse(raw) as ClaudeCredentials)
  } catch {
    return { error: 'Claude Code 钥匙串凭证无法解析。运行 `claude login` 重新登录。' }
  }
}

interface ClaudeCredentials {
  claudeAiOauth?: { accessToken?: string; expiresAt?: number }
}

function pickClaudeToken(creds: ClaudeCredentials): { token: string } | { error: string } {
  const oauth = creds.claudeAiOauth
  const token = oauth?.accessToken
  if (!token) {
    return { error: 'Claude Code 凭证里没有 access token（可能已登出或使用 API key 模式）。运行 `claude login`。' }
  }
  // expiresAt is epoch MILLISECONDS in this file; 0 means "never populated".
  if (typeof oauth?.expiresAt === 'number' && oauth.expiresAt > 0 && oauth.expiresAt <= Date.now()) {
    return { error: 'Claude Code 登录令牌已过期。在终端运行一次 `claude` 让它刷新，或重新 `claude login`。' }
  }
  return { token }
}

/**
 * `security find-generic-password -s <service> -w` prints the secret to stdout.
 * Bounded by PROBE_TIMEOUT_MS so a keychain ACL prompt (which blocks until a
 * human clicks) can never wedge the request.
 */
function readKeychainSecret(service: string): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const done = (v: string | null) => {
      if (settled) return
      settled = true
      resolve(v)
    }
    try {
      const child = spawn('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      let out = ''
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8')
      })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        done(null)
      }, PROBE_TIMEOUT_MS)
      child.on('error', () => {
        clearTimeout(timer)
        done(null)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        done(code === 0 && out.trim() ? out.trim() : null)
      })
    } catch {
      done(null)
    }
  })
}

async function probeClaudeCode(): Promise<LiveQuota> {
  const auth = await readClaudeToken()
  if ('error' in auth) return { unavailableReason: auth.error }

  let response: Response
  try {
    response = await fetch('https://api.anthropic.com/api/oauth/usage', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'Content-Type': 'application/json',
        // Beta gate the CLI sends on every OAuth-authenticated call.
        'anthropic-beta': 'oauth-2025-04-20',
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
  } catch (err) {
    return { unavailableReason: `Claude 用量接口请求失败：${describeError(err)}` }
  }
  if (response.status === 401 || response.status === 403) {
    return { unavailableReason: 'Claude Code 登录令牌已失效（HTTP 401/403）。在终端运行一次 `claude` 或重新登录。' }
  }
  if (!response.ok) {
    return { unavailableReason: `Claude 用量接口返回 HTTP ${response.status}。` }
  }

  let body: Record<string, unknown>
  try {
    body = (await response.json()) as Record<string, unknown>
  } catch (err) {
    return { unavailableReason: `Claude 用量接口返回的内容无法解析：${describeError(err)}` }
  }

  const windows: QuotaWindow[] = []
  for (const [key, value] of Object.entries(body)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const w = value as ClaudeWindow
    const usedPercent = clampPercent(w.utilization)
    if (usedPercent === null) continue
    const quota: QuotaWindow = { label: CLAUDE_WINDOW_LABELS[key] ?? key, usedPercent }
    const resetsAt = toEpochMs(w.resets_at)
    if (resetsAt !== undefined) quota.resetsAt = resetsAt
    windows.push(quota)
  }
  if (windows.length === 0) {
    return { unavailableReason: 'Claude 用量接口没有返回订阅限额窗口（该账号可能没有订阅额度）。' }
  }
  return { windows, fetchedAt: Date.now() }
}

// ===========================================================================
// 3. API vendors — free balance endpoints
// ===========================================================================

interface BalanceProbe {
  /** Matches when the provider's effective base URL host ends with this. */
  host: string
  label: string
  /** Builds the absolute balance URL from the provider's base URL. */
  url: (base: URL) => string
  parse: (body: unknown) => { amount: number; currency: string } | null
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/**
 * Only vendors with a documented, FREE, read-only balance endpoint appear here.
 * Anthropic, OpenAI, 智谱 GLM, DashScope and MiniMax publish no such endpoint
 * (checked 2026-08) and fall through to `unavailableReason` — an inference call
 * is never an acceptable substitute.
 */
const BALANCE_PROBES: BalanceProbe[] = [
  {
    // Officially documented: https://api-docs.deepseek.com/api/get-user-balance
    // VERIFIED LIVE 2026-08-15 with this deployment's key:
    //   {"is_available":true,"balance_infos":[{"currency":"CNY",
    //     "total_balance":"9.77","granted_balance":"0.00","topped_up_balance":"9.77"}]}
    // Amounts are decimal STRINGS. Note the path hangs off the API root, not
    // off the "/v1" base the chat endpoint uses.
    host: 'api.deepseek.com',
    label: 'DeepSeek',
    url: (base) => `${base.origin}/user/balance`,
    parse: (body) => {
      const infos = (body as { balance_infos?: unknown }).balance_infos
      if (!Array.isArray(infos) || infos.length === 0) return null
      // Prefer the CNY entry when the account holds several currencies; the
      // vendor lists CNY first for mainland accounts and USD first otherwise.
      const first = infos[0] as { currency?: unknown; total_balance?: unknown }
      const amount = num(first.total_balance)
      if (amount === null) return null
      return { amount, currency: typeof first.currency === 'string' ? first.currency : 'CNY' }
    },
  },
  {
    // Documented: GET https://openrouter.ai/api/v1/credits ->
    //   { "data": { "total_credits": <number>, "total_usage": <number> } }
    // Both are USD; the remaining balance is the difference. NOT verified live
    // here (no OpenRouter key in this deployment) — a shape change degrades to
    // unavailableReason rather than to a wrong number.
    host: 'openrouter.ai',
    label: 'OpenRouter',
    url: (base) => `${base.origin}/api/v1/credits`,
    parse: (body) => {
      const data = (body as { data?: { total_credits?: unknown; total_usage?: unknown } }).data
      const credits = num(data?.total_credits)
      const used = num(data?.total_usage)
      if (credits === null || used === null) return null
      return { amount: credits - used, currency: 'USD' }
    },
  },
  {
    // Documented: GET <base>/users/me/balance ->
    //   { "code": 0, "data": { "available_balance": 49.58, "voucher_balance": …,
    //     "cash_balance": … }, "status": true }
    // api.moonshot.cn bills in CNY, api.moonshot.ai in USD. NOT verified live
    // here (no Moonshot key in this deployment).
    host: 'api.moonshot.cn',
    label: 'Moonshot (Kimi)',
    url: (base) => `${base.origin}/v1/users/me/balance`,
    parse: (body) => parseMoonshotBalance(body, 'CNY'),
  },
  {
    host: 'api.moonshot.ai',
    label: 'Moonshot (Kimi)',
    url: (base) => `${base.origin}/v1/users/me/balance`,
    parse: (body) => parseMoonshotBalance(body, 'USD'),
  },
]

function parseMoonshotBalance(body: unknown, currency: string): { amount: number; currency: string } | null {
  const data = (body as { data?: { available_balance?: unknown } }).data
  const amount = num(data?.available_balance)
  if (amount === null) return null
  return { amount, currency }
}

/** Default base URL per wire, mirroring providers/test.ts. */
function effectiveBase(p: StoredProvider): URL | null {
  const fallback = p.wire === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'
  try {
    return new URL((p.baseUrl || fallback).replace(/\/+$/, ''))
  } catch {
    return null
  }
}

async function probeApiBalance(p: StoredProvider): Promise<LiveQuota> {
  if (!p.apiKey) {
    return { unavailableReason: '未配置 API key，无法查询余额。' }
  }
  const base = effectiveBase(p)
  if (!base) {
    return { unavailableReason: `无法解析该 provider 的 base URL（${p.baseUrl ?? ''}）。` }
  }
  const probe = BALANCE_PROBES.find((c) => base.hostname === c.host || base.hostname.endsWith(`.${c.host}`))
  if (!probe) {
    return { unavailableReason: `${base.hostname} 没有公开的免费余额查询接口，只能显示已用量。` }
  }

  try {
    const response = await fetch(probe.url(base), {
      method: 'GET',
      headers: { Authorization: `Bearer ${p.apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (!response.ok) {
      return { unavailableReason: `${probe.label} 余额接口返回 HTTP ${response.status}。` }
    }
    const balance = probe.parse(await response.json())
    if (!balance) {
      return { unavailableReason: `${probe.label} 余额接口返回了预期外的结构（厂商可能已改接口）。` }
    }
    return { balance, fetchedAt: Date.now() }
  } catch (err) {
    return { unavailableReason: `${probe.label} 余额查询失败：${describeError(err, p.apiKey)}` }
  }
}

// ===========================================================================
// Orchestration
// ===========================================================================

/**
 * Cache key. Includes the material a probe depends on, so editing a provider's
 * key or endpoint invalidates its cached answer immediately instead of serving
 * a stale one for up to a minute.
 */
function cacheKey(p: StoredProvider): string {
  if (p.kind === 'subscription') return `sub:${p.runtime ?? ''}`
  // A HASH of the key, not a slice of it. The cache key lives in a
  // process-wide Map, which is exactly the kind of structure that ends up in a
  // heap snapshot or a debug dump — no fragment of a real credential belongs
  // there. The hash changes when the key changes, which is all this needs.
  const keyTag = p.apiKey ? createHash('sha256').update(p.apiKey).digest('hex').slice(0, 12) : ''
  return `api:${p.id}:${p.baseUrl ?? ''}:${keyTag}`
}

async function probeProvider(p: StoredProvider): Promise<LiveQuota> {
  const key = cacheKey(p)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  let value: LiveQuota
  if (p.kind === 'subscription') {
    value = p.runtime === 'codex' ? await probeCodex() : await probeClaudeCode()
  } else {
    value = await probeApiBalance(p)
  }
  // Failures are cached too: a black-holed vendor must not be re-probed on
  // every poll, and the 5s timeout would otherwise be paid on each request.
  cache.set(key, { at: Date.now(), value })
  return value
}

/**
 * Builds the GET /api/usage/quota payload.
 *
 * `usedTokens` is the 30-day (by default) aggregate from usage_records, and is
 * always present. The live half is best-effort: probes run concurrently, each
 * bounded by {@link PROBE_TIMEOUT_MS}, and one provider throwing cannot take
 * the response down — a rejected probe becomes that provider's
 * `unavailableReason` and nothing more.
 *
 * Note the two halves answer different questions and need not reconcile:
 * `usedTokens` counts what THIS server spent, while `windows`/`balance` reflect
 * the whole account (a subscription window also counts a human's own terminal
 * sessions on the same login).
 *
 * `opts.visibleTeamIds`, when passed, scopes the returned rows to the same
 * rule as `providers/resolve.ts`'s `providerVisibleToRoom`: a provider with no
 * `teamId` is global and always included; a team-scoped provider is included
 * only when its `teamId` is in the set. Omit (or pass `undefined`) for the
 * unfiltered, isAdmin view — every existing caller keeps that behaviour.
 */
export async function getProviderQuotas(
  db: Db,
  since?: number,
  until?: number,
  opts?: { visibleTeamIds?: Set<string> },
): Promise<ProviderQuota[]> {
  const end = until ?? Date.now()
  const start = since ?? end - THIRTY_DAYS_MS

  const allProviders = db.listProviders()
  const providers = opts?.visibleTeamIds
    ? allProviders.filter((p) => !p.teamId || opts.visibleTeamIds!.has(p.teamId))
    : allProviders
  const usedByProvider = new Map<string, number>()
  for (const bucket of summarize(db, start, end).byProvider) {
    const { inputTokens, outputTokens, cachedInputTokens } = bucket.usage
    // inputTokens EXCLUDES cachedInputTokens (see providers/pricing.ts), so the
    // three add up rather than double-count.
    usedByProvider.set(bucket.key, inputTokens + outputTokens + cachedInputTokens)
  }

  const settled = await Promise.allSettled(providers.map((p) => probeProvider(p)))

  return providers.map((p, i) => {
    const quota: ProviderQuota = {
      providerId: p.id,
      providerName: p.name,
      kind: p.kind,
      usedTokens: usedByProvider.get(p.id) ?? 0,
    }
    const result = settled[i]
    const live: LiveQuota =
      result?.status === 'fulfilled'
        ? result.value
        : { unavailableReason: `额度探测异常：${describeError(result?.status === 'rejected' ? result.reason : null)}` }

    if (live.windows && live.windows.length > 0) quota.windows = live.windows
    if (live.balance) quota.balance = live.balance
    if (live.fetchedAt !== undefined) quota.fetchedAt = live.fetchedAt
    if (live.unavailableReason) quota.unavailableReason = live.unavailableReason
    return quota
  })
}
