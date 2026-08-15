// Model -> context-window estimates, used to turn an agent's accumulated token
// count into the 0–1 `contextUsage` the protocol exposes.
//
// These are ESTIMATES and deliberately conservative. Vendors change windows
// without changing model ids, subscription runtimes ("codex", "default") report
// no model name worth trusting, and a self-hosted relay can put any name in
// front of any model. Being wrong high is much worse than being wrong low: a
// window we overstate means the "this agent is getting full" warning never
// fires and the agent hits a hard context error mid-task instead. So anything
// unrecognised gets DEFAULT_CONTEXT_WINDOW rather than an optimistic guess.

/** What an unknown model is assumed to hold. Conservative on purpose. */
export const DEFAULT_CONTEXT_WINDOW = 200_000

/**
 * Substring patterns matched case-insensitively against the model name, LONGEST
 * PATTERN FIRST so a specific id beats a family prefix (`gpt-4.1` before
 * `gpt-4`). Kept as a flat list rather than a regex table because the only
 * operation is "does the model name contain this".
 */
const WINDOWS: ReadonlyArray<readonly [pattern: string, tokens: number]> = [
  // --- Anthropic ---
  ['claude-3-5-haiku', 200_000],
  ['claude-3-5-sonnet', 200_000],
  ['claude-3-7-sonnet', 200_000],
  ['claude-haiku-4', 200_000],
  ['claude-sonnet-4', 200_000],
  ['claude-opus-4', 200_000],
  ['claude', 200_000],
  ['sonnet', 200_000],
  ['haiku', 200_000],
  ['opus', 200_000],

  // --- OpenAI ---
  ['gpt-4.1', 1_000_000],
  ['gpt-4o', 128_000],
  ['gpt-4-turbo', 128_000],
  ['gpt-5', 400_000],
  ['gpt-4', 128_000],
  ['o4-mini', 200_000],
  ['o3-mini', 200_000],
  ['o3', 200_000],
  ['o1', 200_000],

  // --- Google ---
  ['gemini-1.5-pro', 2_000_000],
  ['gemini-2.5', 1_000_000],
  ['gemini-2.0', 1_000_000],
  ['gemini', 1_000_000],

  // --- Chinese vendors ---
  ['deepseek-reasoner', 128_000],
  ['deepseek-chat', 128_000],
  ['deepseek', 128_000],
  ['moonshot-v1-128k', 128_000],
  ['moonshot-v1-32k', 32_000],
  ['moonshot-v1-8k', 8_000],
  ['kimi-k2', 256_000],
  ['kimi', 128_000],
  ['glm-4.6', 200_000],
  ['glm-4.5', 128_000],
  ['glm-4-long', 1_000_000],
  ['glm', 128_000],
  ['qwen-long', 1_000_000],
  ['qwen-max', 32_000],
  ['qwen', 128_000],
  ['minimax', 1_000_000],
  ['ernie', 128_000],

  // --- subscription runtimes: the CLI picks the model, we never see its id ---
  ['codex', 200_000],
  ['default', DEFAULT_CONTEXT_WINDOW],
]

// Sorted once at module load so callers never depend on the literal order above.
const SORTED = [...WINDOWS].sort((a, b) => b[0].length - a[0].length)

/** Best-effort context window for a model id. Never returns 0. */
export function contextWindowFor(model: string | undefined): number {
  const name = (model ?? '').trim().toLowerCase()
  if (!name) return DEFAULT_CONTEXT_WINDOW
  for (const [pattern, tokens] of SORTED) {
    if (name.includes(pattern)) return tokens
  }
  return DEFAULT_CONTEXT_WINDOW
}

/**
 * Share of the model's window an agent is estimated to occupy, clamped to 0–1.
 *
 * The numerator is a running estimate maintained by the manager, not a figure
 * any vendor reports — see `agents/service.ts#noteTurnUsage` for how it is
 * accumulated and why it is only ever an approximation.
 */
export function contextUsageFor(tokens: number, model: string | undefined): number {
  const window = contextWindowFor(model)
  if (!Number.isFinite(tokens) || tokens <= 0) return 0
  return Math.min(1, tokens / window)
}
