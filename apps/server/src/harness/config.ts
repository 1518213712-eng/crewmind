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

/**
 * A DeepSeek endpoint? Routing to the harness is deliberately narrow for now:
 * the translation layer has only ever been run against DeepSeek's
 * chat/completions dialect (FINDINGS §5), so every other vendor keeps its
 * existing runtime until somebody has actually tested it here.
 *
 * Matched on the ENDPOINT rather than the provider's display name, because the
 * name is free text a user can rename to anything.
 */
export function isDeepSeekEndpoint(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return host === 'deepseek.com' || host.endsWith('.deepseek.com')
  } catch {
    return false
  }
}
