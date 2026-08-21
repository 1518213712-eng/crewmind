// Configuration and availability for the Codex harness bridge.
//
// The harness runtime is OFF unless a human turns it on. Two independent
// switches, both required:
//
//   CREWMIND_HARNESS=1                 — routing switch (see providers/resolve.ts)
//   CREWMIND_CODEX_APPSERVER_BIN=<abs> — where the compiled codex-app-server is
//
// Neither has a default that could make a fresh deployment start spawning a
// 255 MB Rust binary it never asked for. When the switch is on but the binary
// is missing, the runtime reports "not configured" as a normal task failure —
// it never throws at import time and never takes the server down.
//
// Three more, all optional, all Anthropic-only and all default-OFF (see
// anthropic.ts for what each one costs and why none of them is on by default):
//
//   CREWMIND_HARNESS_ANTHROPIC_THINKING=1   — ask for extended thinking
//   CREWMIND_HARNESS_ANTHROPIC_CACHE=1      — cache_control on the system prompt
//   CREWMIND_HARNESS_ANTHROPIC_MAX_TOKENS=N — override the invented max_tokens
//
// See experiments/codex-bridge/FINDINGS.md for what this bridges to and why.

import fs from 'node:fs'
import path from 'node:path'
import { config } from '../config'

/** Env var naming the compiled `codex-app-server` binary. */
export const APPSERVER_BIN_ENV = 'CREWMIND_CODEX_APPSERVER_BIN'
/** Env var that switches harness routing on at all. */
export const HARNESS_ENABLED_ENV = 'CREWMIND_HARNESS'

/**
 * Isolated CODEX_HOME for the app-server: sessions, rollouts and config the
 * harness writes go HERE, never into the operator's own `~/.codex/`. That
 * separation is deliberate and load-bearing — a self-hosted Crewmind must not
 * be able to read, write or authenticate with a human's personal Codex login.
 */
export function harnessHomeDir(): string {
  return path.join(path.dirname(config.dbPath), 'harness-home')
}

/** True when `CREWMIND_HARNESS` is set to a truthy value. */
export function harnessRoutingEnabled(): boolean {
  const raw = (process.env[HARNESS_ENABLED_ENV] ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

/** Absolute path to the app-server binary, or undefined when unset. */
export function appServerBin(): string | undefined {
  const raw = (process.env[APPSERVER_BIN_ENV] ?? '').trim()
  return raw ? raw : undefined
}

export interface HarnessAvailability {
  available: boolean
  /** Human-readable Chinese explanation, present exactly when unavailable. */
  reason?: string
}

/**
 * Whether the harness can actually run right now. Called per task (cheap: one
 * `statSync`) so that fixing the env and restarting nothing is enough — and so
 * that a broken path degrades to a readable task error instead of a crash.
 */
export function harnessAvailability(): HarnessAvailability {
  const bin = appServerBin()
  if (!bin) {
    return {
      available: false,
      reason: `harness 运行时未配置：请把 ${APPSERVER_BIN_ENV} 指向编译好的 codex-app-server 可执行文件。`,
    }
  }
  if (!path.isAbsolute(bin)) {
    return { available: false, reason: `${APPSERVER_BIN_ENV} 必须是绝对路径，当前是「${bin}」。` }
  }
  let stat: fs.Stats
  try {
    stat = fs.statSync(bin)
  } catch {
    return { available: false, reason: `${APPSERVER_BIN_ENV} 指向的文件不存在：${bin}` }
  }
  if (!stat.isFile()) {
    return { available: false, reason: `${APPSERVER_BIN_ENV} 指向的不是一个文件：${bin}` }
  }
  try {
    fs.accessSync(bin, fs.constants.X_OK)
  } catch {
    return { available: false, reason: `${APPSERVER_BIN_ENV} 指向的文件没有执行权限：${bin}` }
  }
  return { available: true }
}

/** Env switch for extended thinking on the Anthropic line. Default OFF. */
export const ANTHROPIC_THINKING_ENV = 'CREWMIND_HARNESS_ANTHROPIC_THINKING'
/** Env switch for a `cache_control` breakpoint on the system prompt. Default OFF. */
export const ANTHROPIC_CACHE_ENV = 'CREWMIND_HARNESS_ANTHROPIC_CACHE'
/** Env override for the invented `max_tokens` (Anthropic requires one). */
export const ANTHROPIC_MAX_TOKENS_ENV = 'CREWMIND_HARNESS_ANTHROPIC_MAX_TOKENS'

function envFlag(name: string): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

/** Whether to ask Anthropic for extended thinking. See anthropic.ts's header. */
export function anthropicThinkingEnabled(): boolean {
  return envFlag(ANTHROPIC_THINKING_ENV)
}

/** Whether to place a prompt-cache breakpoint on the system prompt. */
export function anthropicCacheEnabled(): boolean {
  return envFlag(ANTHROPIC_CACHE_ENV)
}

/** Operator override for `max_tokens`, or undefined to use the model table. */
export function anthropicMaxTokensOverride(): number | undefined {
  const raw = Number(process.env[ANTHROPIC_MAX_TOKENS_ENV])
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined
}

/**
 * Which upstream dialect a base URL speaks. `undefined` means "not a vendor the
 * bridge has an adapter for", which is also the answer that keeps a provider on
 * its existing runtime.
 *
 * Matched on the ENDPOINT rather than the provider's display name, because the
 * name is free text a user can rename to anything.
 */
export type HarnessVendor = 'deepseek' | 'anthropic' | 'moonshot' | 'zhipu' | 'openrouter'

/** Which translation module handles a vendor. */
export type HarnessDialect = 'chat' | 'anthropic'

function hostOf(baseUrl: string | undefined): string | null {
  if (!baseUrl) return null
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return null
  }
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

/**
 * A DeepSeek endpoint? Routing to the harness started deliberately narrow: the
 * translation layer had only ever been run against DeepSeek's chat/completions
 * dialect (FINDINGS §5). Kept as its own predicate because it is the one
 * vendor with an end-to-end real-model verification behind it.
 */
export function isDeepSeekEndpoint(baseUrl: string | undefined): boolean {
  const host = hostOf(baseUrl)
  return host !== null && hostMatches(host, 'deepseek.com')
}

/**
 * An Anthropic endpoint?
 *
 * An EMPTY base URL counts. That is not sloppiness: for `wire: 'anthropic'`
 * providers the empty string is the documented way to say "the vendor's own
 * endpoint" (providers/presets.ts), and api.anthropic.com is what the bridge
 * then dials.
 *
 * An Anthropic-COMPATIBLE relay on someone else's domain (z.ai and friends)
 * deliberately does NOT match. It speaks a dialect of the Messages API that
 * nobody has tested here, and the cost of guessing wrong is a broken room
 * rather than a broken request.
 */
export function isAnthropicEndpoint(baseUrl: string | undefined): boolean {
  const trimmed = (baseUrl ?? '').trim()
  if (!trimmed) return true
  const host = hostOf(trimmed)
  return host !== null && hostMatches(host, 'anthropic.com')
}

/**
 * Vendor for an OpenAI-compatible (`wire: 'openai'`) endpoint.
 *
 * Moonshot / GLM / OpenRouter are recognised but NOT routed to the harness —
 * see `harnessDialect` and providers/resolve.ts. They are here so the wiring
 * exists and the difference between "we do not know this vendor" and "we know
 * it and have chosen not to route it" is written down rather than implied.
 */
export function chatVendorOf(baseUrl: string | undefined): HarnessVendor | undefined {
  const host = hostOf(baseUrl)
  if (!host) return undefined
  if (hostMatches(host, 'deepseek.com')) return 'deepseek'
  if (hostMatches(host, 'moonshot.cn') || hostMatches(host, 'moonshot.ai')) return 'moonshot'
  if (hostMatches(host, 'bigmodel.cn')) return 'zhipu'
  if (hostMatches(host, 'openrouter.ai')) return 'openrouter'
  return undefined
}

/**
 * The dialect for a provider, or undefined when the bridge has no adapter.
 * `wire` decides which family; the endpoint decides which vendor inside it.
 */
export function harnessDialect(
  wire: string | undefined,
  baseUrl: string | undefined,
): HarnessDialect | undefined {
  if (wire === 'anthropic') return isAnthropicEndpoint(baseUrl) ? 'anthropic' : undefined
  if (wire !== 'openai') return undefined
  // Only DeepSeek is switched on. The other three are one line away (drop them
  // into this check) but none has been run against a real endpoint, and
  // FINDINGS §5 budgets 0.5–1 day each for exactly that verification.
  return chatVendorOf(baseUrl) === 'deepseek' ? 'chat' : undefined
}
