// Built-in vendor presets — templates used when creating a provider.
//
// IMPORTANT: everything here is a DEFAULT, not a constraint. Once a provider
// row exists the user can override its baseUrl and its model list from the UI
// at any time; nothing in the runtime path reads this file. Model IDs and
// endpoints move fast — treat them as a convenience starting point, and expect
// to correct them from the vendor's own docs rather than from this list.
//
// Base URL conventions (they differ per wire, matching what vendors document):
//   wire 'openai'    -> base INCLUDES the version segment (".../v1").
//                       The runtime posts to `<baseUrl>/chat/completions`.
//   wire 'anthropic' -> base is the API root WITHOUT "/v1".
//                       The Claude harness appends "/v1/messages" itself.

import type { ProviderKind, SubscriptionRuntime, WireProtocol } from '../../../../packages/shared/src/protocol'

export interface ProviderPreset {
  /** Stable preset key (not a provider id — a provider gets a fresh nanoid). */
  key: string
  name: string
  kind: ProviderKind
  /** kind 'api' */
  wire?: WireProtocol
  /** kind 'api'. Empty string = the vendor's official default endpoint. */
  baseUrl?: string
  /** kind 'subscription' */
  runtime?: SubscriptionRuntime
  /** Default model list; the user can replace it wholesale. */
  models: string[]
  /** Shown as a hint in the provider editor. */
  note?: string
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  // --- Subscription runtimes: NO API KEY --------------------------------
  //
  // Listed FIRST on purpose. These run the CLI already logged in on this
  // machine, so the server never stores a credential for them — which makes
  // them the only option with no key to leak, no key to rotate, and nothing
  // for a stolen backup to give away. Everything below this point means
  // trusting the server with a secret; see docs/SECURITY.md.
  {
    key: 'claude-code',
    name: 'Claude Code (subscription)',
    kind: 'subscription',
    runtime: 'claude-code',
    models: ['default', 'sonnet', 'opus', 'haiku'],
    note:
      '无需 API key：直接用这台服务器上已登录的 Claude Code。服务器不保存任何凭据，' +
      '也就没有可泄露的密钥；按订阅计费，没有单次任务的美元成本。',
  },
  {
    key: 'codex',
    name: 'Codex (ChatGPT subscription)',
    kind: 'subscription',
    runtime: 'codex',
    // ChatGPT-account logins may only use the CLI's own default model —
    // naming a specific one (e.g. gpt-5.1-codex) is rejected upstream with
    // "not supported when using Codex with a ChatGPT account".
    models: ['default'],
    note:
      '无需 API key：直接用这台服务器上已登录的 Codex CLI。服务器不保存任何凭据，' +
      '也就没有可泄露的密钥；模型由 CLI 自己决定。',
  },

  // --- Anthropic ---------------------------------------------------------
  {
    key: 'anthropic',
    name: 'Anthropic',
    kind: 'api',
    wire: 'anthropic',
    baseUrl: '',
    models: ['claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5'],
    note: 'Official API. Leave the base URL empty to use api.anthropic.com; set it to point at a relay or gateway.',
  },

  // --- OpenAI ------------------------------------------------------------
  {
    key: 'openai',
    name: 'OpenAI',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.1', 'gpt-5.1-mini', 'gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini'],
    note: 'Official Chat Completions API.',
  },

  // --- OpenRouter --------------------------------------------------------
  {
    key: 'openrouter',
    name: 'OpenRouter',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'anthropic/claude-sonnet-4.5',
      'openai/gpt-5.1',
      'google/gemini-2.5-pro',
      'deepseek/deepseek-chat',
      'qwen/qwen3-max',
      'moonshotai/kimi-k2',
    ],
    note: 'Aggregator: model IDs are namespaced "<vendor>/<model>". Browse the full catalog at openrouter.ai/models.',
  },

  // --- DeepSeek ----------------------------------------------------------
  {
    key: 'deepseek',
    name: 'DeepSeek',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    note:
      'Also exposes an Anthropic-compatible endpoint at https://api.deepseek.com/anthropic — create a second provider with wire "anthropic" and that base URL to drive it through the Claude Code harness instead.',
  },

  // --- Zhipu GLM ---------------------------------------------------------
  {
    key: 'glm',
    name: '智谱 GLM (Z.ai)',
    kind: 'api',
    wire: 'anthropic',
    baseUrl: 'https://api.z.ai/api/anthropic',
    models: ['glm-4.6', 'glm-4.5', 'glm-4.5-air'],
    note:
      'Anthropic-compatible endpoint (works with the Claude Code harness). An OpenAI-compatible endpoint also exists at https://api.z.ai/api/paas/v4 — use wire "openai" with that base URL.',
  },

  // --- Moonshot / Kimi ---------------------------------------------------
  {
    key: 'moonshot',
    name: '月之暗面 Kimi (Moonshot)',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-128k'],
    note:
      'International endpoint is https://api.moonshot.ai/v1. An Anthropic-compatible endpoint also exists at https://api.moonshot.cn/anthropic.',
  },

  // --- Alibaba Qwen / DashScope -----------------------------------------
  {
    key: 'qwen',
    name: '阿里通义 Qwen (DashScope)',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen3-max', 'qwen3-coder-plus', 'qwen-plus', 'qwen-turbo'],
    note:
      'DashScope OpenAI-compatible mode. The international endpoint is https://dashscope-intl.aliyuncs.com/compatible-mode/v1.',
  },

  // --- MiniMax -----------------------------------------------------------
  {
    key: 'minimax',
    name: 'MiniMax',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    models: ['MiniMax-M2', 'MiniMax-Text-01'],
    note:
      'International endpoint is https://api.minimaxi.chat/v1. An Anthropic-compatible endpoint also exists (…/anthropic) for the Claude Code harness.',
  },

  // --- Escape hatch ------------------------------------------------------
  {
    key: 'custom',
    name: 'Custom endpoint',
    kind: 'api',
    wire: 'openai',
    baseUrl: '',
    models: [],
    note: 'Any OpenAI- or Anthropic-compatible server: pick the wire, paste the base URL, list the models you want.',
  },
]

export function findPreset(key: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.key === key)
}
