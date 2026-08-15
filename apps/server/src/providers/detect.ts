// Read-only availability probes for the subscription runtimes.
//
// STRICTLY READ-ONLY: these functions stat files and read keychain metadata.
// They never spawn a login flow, never open a browser, never refresh a token,
// and never print or return credential material — only a boolean plus a
// human-readable reason. If a probe cannot prove availability it reports the
// runtime as unavailable rather than guessing.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SubscriptionRuntime } from '../../../../packages/shared/src/protocol'
import { config } from '../config'
import type { RuntimeAvailability } from './types'

/** Probes are cached briefly so a provider list doesn't re-stat on every row. */
const CACHE_TTL_MS = 30_000
const cache = new Map<SubscriptionRuntime, { at: number; value: RuntimeAvailability }>()

function fileExists(p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/**
 * Looks for a macOS keychain entry without revealing it: `security
 * find-generic-password` WITHOUT `-w` prints only the item's metadata, never
 * the secret. Exit code 0 means the item exists.
 */
function keychainItemExists(service: string): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const done = (v: boolean) => {
      if (settled) return
      settled = true
      resolve(v)
    }
    try {
      const child = spawn('/usr/bin/security', ['find-generic-password', '-s', service], {
        stdio: ['ignore', 'ignore', 'ignore'],
      })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        done(false)
      }, 3000)
      child.on('error', () => {
        clearTimeout(timer)
        done(false)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        done(code === 0)
      })
    } catch {
      done(false)
    }
  })
}

async function probeCodex(): Promise<RuntimeAvailability> {
  const bin = config.codexBin
  if (!fileExists(bin)) {
    return {
      available: false,
      reason: `Codex CLI not found at ${bin}. Install Codex or set CREWMIND_CODEX_BIN to its path.`,
    }
  }
  const authPath = path.join(os.homedir(), '.codex', 'auth.json')
  if (!fileExists(authPath)) {
    return {
      available: false,
      reason: 'Codex CLI is installed but not signed in (~/.codex/auth.json missing). Run `codex login` in a terminal.',
    }
  }
  return { available: true }
}

async function probeClaudeCode(): Promise<RuntimeAvailability> {
  // The Claude Agent SDK ships its own CLI binary, so the only real question
  // is whether credentials exist. Checked in the order the CLI resolves them.
  if (process.env.ANTHROPIC_API_KEY) {
    return { available: true }
  }
  const credsPath = path.join(os.homedir(), '.claude', '.credentials.json')
  if (fileExists(credsPath)) {
    return { available: true }
  }
  if (await keychainItemExists('Claude Code-credentials')) {
    return { available: true }
  }
  return {
    available: false,
    reason:
      'No Claude Code credentials found (no ANTHROPIC_API_KEY, no ~/.claude/.credentials.json, no macOS keychain entry). Run `claude login` in a terminal, or configure an API provider instead.',
  }
}

/** Probes one subscription runtime. Results are cached for 30s. */
export async function detectSubscriptionRuntime(runtime: SubscriptionRuntime): Promise<RuntimeAvailability> {
  const hit = cache.get(runtime)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  const value = runtime === 'codex' ? await probeCodex() : await probeClaudeCode()
  cache.set(runtime, { at: Date.now(), value })
  return value
}

/** Probes both runtimes at once (used by GET /api/providers). */
export async function detectAllRuntimes(): Promise<Record<SubscriptionRuntime, RuntimeAvailability>> {
  const [claudeCode, codex] = await Promise.all([
    detectSubscriptionRuntime('claude-code'),
    detectSubscriptionRuntime('codex'),
  ])
  return { 'claude-code': claudeCode, codex }
}

/** Test hook: drop cached probe results (also used after config changes). */
export function clearDetectCache(): void {
  cache.clear()
}
