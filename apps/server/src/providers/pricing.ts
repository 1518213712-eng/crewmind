// Local price table for cost ESTIMATION.
//
// ⚠️  These numbers are hand-maintained public list prices in USD per million
// tokens, captured at authoring time. They WILL go stale, they ignore volume
// discounts / batch / off-peak tiers / regional pricing, and several vendors
// price by context-length bracket which this flat table cannot express.
// Anything derived from this table is reported with `estimated: true` so the
// UI can label it as an approximation. When a provider returns a real cost in
// its response, that value wins and is reported with `estimated: false`.

import type { ProviderKind, TokenUsage } from '../../../../packages/shared/src/protocol'

export interface ModelPrice {
  inputPerMTok: number
  outputPerMTok: number
  /**
   * Price for cache-read input tokens. When absent, cached tokens are billed
   * at 10% of `inputPerMTok` — the Anthropic cache-read ratio, and a
   * reasonable middle ground for the rest.
   */
  cachedInputPerMTok?: number
}

/**
 * Keys are matched case-insensitively, after stripping any vendor namespace
 * ("anthropic/claude-sonnet-4.5" -> "claude-sonnet-4.5") and any trailing
 * date/version stamp ("claude-sonnet-4-5-20250929" -> "claude-sonnet-4-5").
 * A longest-prefix match is the final fallback, so "gpt-5.1-2025-11-13"
 * still resolves via the "gpt-5.1" entry.
 */
export const MODEL_PRICING: Record<string, ModelPrice> = {
  // --- Anthropic ---
  'claude-opus-4-5': { inputPerMTok: 5, outputPerMTok: 25, cachedInputPerMTok: 0.5 },
  'claude-opus-4-1': { inputPerMTok: 15, outputPerMTok: 75, cachedInputPerMTok: 1.5 },
  'claude-opus-4': { inputPerMTok: 15, outputPerMTok: 75, cachedInputPerMTok: 1.5 },
  'claude-sonnet-4-5': { inputPerMTok: 3, outputPerMTok: 15, cachedInputPerMTok: 0.3 },
  'claude-sonnet-4': { inputPerMTok: 3, outputPerMTok: 15, cachedInputPerMTok: 0.3 },
  'claude-haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5, cachedInputPerMTok: 0.1 },
  'claude-3-7-sonnet': { inputPerMTok: 3, outputPerMTok: 15, cachedInputPerMTok: 0.3 },
  'claude-3-5-haiku': { inputPerMTok: 0.8, outputPerMTok: 4, cachedInputPerMTok: 0.08 },
  // Convenience aliases the Claude harness accepts as model names.
  opus: { inputPerMTok: 5, outputPerMTok: 25, cachedInputPerMTok: 0.5 },
  sonnet: { inputPerMTok: 3, outputPerMTok: 15, cachedInputPerMTok: 0.3 },
  haiku: { inputPerMTok: 1, outputPerMTok: 5, cachedInputPerMTok: 0.1 },

  // --- OpenAI ---
  'gpt-5.1': { inputPerMTok: 1.25, outputPerMTok: 10, cachedInputPerMTok: 0.125 },
  'gpt-5.1-mini': { inputPerMTok: 0.25, outputPerMTok: 2, cachedInputPerMTok: 0.025 },
  'gpt-5': { inputPerMTok: 1.25, outputPerMTok: 10, cachedInputPerMTok: 0.125 },
  'gpt-5-mini': { inputPerMTok: 0.25, outputPerMTok: 2, cachedInputPerMTok: 0.025 },
  'gpt-5-nano': { inputPerMTok: 0.05, outputPerMTok: 0.4, cachedInputPerMTok: 0.005 },
  'gpt-4.1': { inputPerMTok: 2, outputPerMTok: 8, cachedInputPerMTok: 0.5 },
  'gpt-4.1-mini': { inputPerMTok: 0.4, outputPerMTok: 1.6, cachedInputPerMTok: 0.1 },
  'gpt-4.1-nano': { inputPerMTok: 0.1, outputPerMTok: 0.4, cachedInputPerMTok: 0.025 },
  'gpt-4o': { inputPerMTok: 2.5, outputPerMTok: 10, cachedInputPerMTok: 1.25 },
  'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6, cachedInputPerMTok: 0.075 },
  o3: { inputPerMTok: 2, outputPerMTok: 8, cachedInputPerMTok: 0.5 },
  'o4-mini': { inputPerMTok: 1.1, outputPerMTok: 4.4, cachedInputPerMTok: 0.275 },

  // --- DeepSeek ---
  // v4 prices are the official list (api-docs.deepseek.com, 2026-08) at peak
  // rate; the off-peak half-price tier effective 2026-08-16 is ignored, which
  // this flat table cannot express — estimates skew conservative (high).
  'deepseek-v4-flash': { inputPerMTok: 0.14, outputPerMTok: 0.28, cachedInputPerMTok: 0.0028 },
  'deepseek-v4-pro': { inputPerMTok: 0.435, outputPerMTok: 0.87, cachedInputPerMTok: 0.003625 },
  'deepseek-chat': { inputPerMTok: 0.28, outputPerMTok: 0.42, cachedInputPerMTok: 0.028 },
  'deepseek-reasoner': { inputPerMTok: 0.28, outputPerMTok: 0.42, cachedInputPerMTok: 0.028 },

  // --- Zhipu GLM (CNY list price converted at ~7.2 CNY/USD) ---
  'glm-4.6': { inputPerMTok: 0.6, outputPerMTok: 2.2 },
  'glm-4.5': { inputPerMTok: 0.6, outputPerMTok: 2.2 },
  'glm-4.5-air': { inputPerMTok: 0.2, outputPerMTok: 1.1 },

  // --- Moonshot / Kimi ---
  'kimi-k2': { inputPerMTok: 0.6, outputPerMTok: 2.5, cachedInputPerMTok: 0.15 },
  'kimi-k2-turbo': { inputPerMTok: 1.15, outputPerMTok: 8 },
  'moonshot-v1-128k': { inputPerMTok: 8.4, outputPerMTok: 8.4 },

  // --- Alibaba Qwen ---
  'qwen3-max': { inputPerMTok: 1.2, outputPerMTok: 6 },
  'qwen3-coder-plus': { inputPerMTok: 1, outputPerMTok: 5 },
  'qwen-plus': { inputPerMTok: 0.4, outputPerMTok: 1.2 },
  'qwen-turbo': { inputPerMTok: 0.05, outputPerMTok: 0.2 },

  // --- MiniMax ---
  'minimax-m2': { inputPerMTok: 0.3, outputPerMTok: 1.2 },
  'minimax-text-01': { inputPerMTok: 0.2, outputPerMTok: 1.1 },

  // --- Google (reachable via OpenRouter / compatible gateways) ---
  'gemini-2.5-pro': { inputPerMTok: 1.25, outputPerMTok: 10 },
  'gemini-2.5-flash': { inputPerMTok: 0.3, outputPerMTok: 2.5 },

  // --- Open weights via gateways ---
  'llama-3.3-70b-instruct': { inputPerMTok: 0.12, outputPerMTok: 0.3 },
}

/** Strips a vendor namespace and any trailing date/snapshot stamp. */
function normalizeModelId(model: string): string {
  let id = model.trim().toLowerCase()
  const slash = id.lastIndexOf('/')
  if (slash !== -1) id = id.slice(slash + 1)
  // Drop OpenRouter-style variant suffixes (":free", ":nitro", …).
  const colon = id.indexOf(':')
  if (colon !== -1) id = id.slice(0, colon)
  // Drop a trailing YYYYMMDD / YYYY-MM-DD / -latest / -preview stamp.
  id = id.replace(/[-_](\d{8}|\d{4}-\d{2}-\d{2}|latest|preview)$/g, '')
  return id
}

export function lookupModelPrice(model: string | undefined | null): ModelPrice | null {
  if (!model) return null
  const id = normalizeModelId(model)

  const exact = MODEL_PRICING[id]
  if (exact) return exact

  // Longest-prefix match, so more specific entries win over their families
  // ("gpt-5-mini-2025-08-07" must not resolve to "gpt-5").
  let best: { key: string; price: ModelPrice } | null = null
  for (const [key, price] of Object.entries(MODEL_PRICING)) {
    if (!id.startsWith(key)) continue
    if (!best || key.length > best.key.length) best = { key, price }
  }
  return best ? best.price : null
}

export interface CostEstimate {
  /** null when no price is known (or the runtime is a flat-rate subscription). */
  costUsd: number | null
  /** true when the number came from the local table rather than the provider. */
  estimated: boolean
}

export interface EstimateOptions {
  /**
   * A real cost reported by the provider/runtime. When present (and finite)
   * it is returned verbatim with `estimated: false`.
   */
  knownCostUsd?: number | null
  /**
   * 'subscription' short-circuits to null: a seat-based plan has no
   * meaningful per-task dollar amount to report.
   */
  kind?: ProviderKind
}

/**
 * Estimates the USD cost of one task.
 *
 * `usage.inputTokens` is expected to EXCLUDE `usage.cachedInputTokens` — the
 * runtimes normalize to that convention (the OpenAI wire reports a combined
 * `prompt_tokens`, so openai.ts subtracts the cached portion before filling
 * TokenUsage).
 */
export function estimateCostUsd(
  model: string | undefined | null,
  usage: TokenUsage | undefined | null,
  options: EstimateOptions = {},
): CostEstimate {
  if (options.kind === 'subscription') {
    return { costUsd: null, estimated: false }
  }
  if (typeof options.knownCostUsd === 'number' && Number.isFinite(options.knownCostUsd)) {
    return { costUsd: options.knownCostUsd, estimated: false }
  }
  if (!usage) return { costUsd: null, estimated: false }

  const price = lookupModelPrice(model)
  if (!price) return { costUsd: null, estimated: false }

  const cachedPrice = price.cachedInputPerMTok ?? price.inputPerMTok * 0.1
  const costUsd =
    (usage.inputTokens / 1_000_000) * price.inputPerMTok +
    (usage.outputTokens / 1_000_000) * price.outputPerMTok +
    (usage.cachedInputTokens / 1_000_000) * cachedPrice

  // Round to a tenth of a cent's worth of precision that still survives
  // summing thousands of tasks.
  return { costUsd: Math.round(costUsd * 1e6) / 1e6, estimated: true }
}
