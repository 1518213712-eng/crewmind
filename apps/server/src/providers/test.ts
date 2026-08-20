// Connectivity check for POST /api/providers/:id/test.
//
// Deliberately cheap: for the OpenAI wire it prefers a free `GET /models`
// listing and only falls back to a 1-token completion when the endpoint has no
// catalog route; for the Anthropic wire it sends the smallest possible
// `messages` request (max_tokens: 1). Every request is bounded by a 10s
// timeout so a black-holed endpoint can't hang the route.

import { redact, redactError } from '../crypto/redact'
import { detectSubscriptionRuntime } from './detect'
import { PROVIDER_KEY_UNREADABLE_MESSAGE, type StoredProvider } from './types'

const TEST_TIMEOUT_MS = 10_000

export interface ProviderTestResult {
  ok: boolean
  error?: string
  /** Model IDs discovered on the endpoint, when it exposes a catalog. */
  models?: string[]
}

function trimBase(baseUrl: string | undefined, fallback: string): string {
  return (baseUrl || fallback).replace(/\/+$/, '')
}

function describeError(err: unknown, apiKey?: string): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return `Request timed out after ${TEST_TIMEOUT_MS / 1000}s.`
    }
    // fetch wraps DNS/TLS/connection failures in a generic "fetch failed".
    const cause = (err as { cause?: { message?: string; code?: string } }).cause
    if (cause?.code || cause?.message) return redact(`${err.message} (${cause.code ?? cause.message})`, apiKey)
    return redactError(err, apiKey)
  }
  return redact(String(err), apiKey)
}

/**
 * Reads a failed response body for display — REDACTED.
 *
 * This is the single most likely way a key escapes this server: vendors quote
 * the credential they just rejected straight back at you ("Incorrect API key
 * provided: sk-…"), and this string is returned to the browser AND written to
 * the Fastify access log. Redacting here covers both wires at once, because
 * every non-2xx path below goes through this function.
 */
async function readErrorBody(response: Response, apiKey?: string): Promise<string> {
  try {
    const text = await response.text()
    return redact(text.slice(0, 300), apiKey)
  } catch {
    return ''
  }
}

async function testOpenAiWire(p: StoredProvider): Promise<ProviderTestResult> {
  const base = trimBase(p.baseUrl, 'https://api.openai.com/v1')
  const headers = { Authorization: `Bearer ${p.apiKey ?? ''}`, 'Content-Type': 'application/json' }

  // Preferred probe: the catalog listing. Free, and it tells us what models
  // the endpoint actually serves.
  try {
    const response = await fetch(`${base}/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    })
    if (response.ok) {
      const data = (await response.json()) as { data?: Array<{ id?: unknown }> }
      const models = Array.isArray(data.data)
        ? data.data.map((m) => m.id).filter((id): id is string => typeof id === 'string')
        : []
      return { ok: true, models }
    }
    // 401/403 is a definitive credential answer — no point retrying with chat.
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: `HTTP ${response.status} from ${base}/models: ${await readErrorBody(response, p.apiKey)}` }
    }
  } catch (err) {
    // Network-level failure: fall through and give the chat route a chance,
    // in case only /models is blocked.
    void err
  }

  // Fallback: the smallest possible completion. Costs a handful of tokens.
  const model = p.models[0]
  if (!model) {
    return { ok: false, error: `${base}/models is unavailable and no model is configured to test a completion with.` }
  }
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      return {
        ok: false,
        error: `HTTP ${response.status} from ${base}/chat/completions: ${await readErrorBody(response, p.apiKey)}`,
      }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: describeError(err, p.apiKey) }
  }
}

async function testAnthropicWire(p: StoredProvider): Promise<ProviderTestResult> {
  // Anthropic-wire base URLs omit "/v1" by convention (see providers/types.ts).
  const base = trimBase(p.baseUrl, 'https://api.anthropic.com')
  const model = p.models[0]
  if (!model) return { ok: false, error: 'No model configured to test with.' }

  try {
    const response = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        // Official Anthropic reads x-api-key; most third-party
        // Anthropic-compatible endpoints read the bearer header instead.
        // Sending both keeps the probe portable across them.
        'x-api-key': p.apiKey ?? '',
        Authorization: `Bearer ${p.apiKey ?? ''}`,
      },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from ${base}/v1/messages: ${await readErrorBody(response, p.apiKey)}` }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: describeError(err, p.apiKey) }
  }
}

export async function testProvider(p: StoredProvider): Promise<ProviderTestResult> {
  if (p.kind === 'subscription') {
    // Nothing to call: report the read-only local probe.
    const availability = await detectSubscriptionRuntime(p.runtime ?? 'claude-code')
    return availability.available ? { ok: true } : { ok: false, error: availability.reason }
  }

  // A key IS stored but the master key can no longer read it. Say so plainly
  // instead of "no API key configured" — the fix (retype the key) is the same,
  // but only this wording explains why a provider that worked yesterday stopped.
  if (p.apiKeyUnreadable) return { ok: false, error: PROVIDER_KEY_UNREADABLE_MESSAGE }

  if (!p.apiKey) return { ok: false, error: 'No API key configured for this provider.' }

  return p.wire === 'openai' ? await testOpenAiWire(p) : await testAnthropicWire(p)
}
