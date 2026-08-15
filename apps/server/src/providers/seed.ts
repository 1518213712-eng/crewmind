// First-run seeding: turn an existing .env into provider rows so an upgrading
// deployment has working providers without touching its configuration.
//
// Runs ONLY when the providers table is empty. Once the user has created (or
// deleted) providers themselves, this never fires again — it must not
// resurrect a provider the user removed on purpose.

import type { Db } from '../db'
import { config } from '../config'
import { detectSubscriptionRuntime } from './detect'
import { findPreset } from './presets'
import type { StoredProvider } from './types'

export async function seedProvidersIfEmpty(db: Db): Promise<StoredProvider[]> {
  if (db.countProviders() > 0) return []

  const created: StoredProvider[] = []

  // 1. An API key in .env becomes an Anthropic provider, carrying over any
  //    custom base URL (relay/gateway setups keep working unchanged).
  if (config.anthropicApiKey) {
    const preset = findPreset('anthropic')
    const models = config.model ? [config.model, ...(preset?.models ?? [])] : (preset?.models ?? [])
    created.push(
      db.createProvider({
        name: config.anthropicBaseUrl ? 'Anthropic (custom endpoint)' : 'Anthropic',
        kind: 'api',
        wire: 'anthropic',
        baseUrl: config.anthropicBaseUrl || undefined,
        apiKey: config.anthropicApiKey,
        // De-duplicate while preserving order (CREWMIND_MODEL goes first).
        models: [...new Set(models)],
      }),
    )
  }

  // 2. A locally usable Codex login becomes a subscription provider.
  const codex = await detectSubscriptionRuntime('codex')
  if (codex.available) {
    const preset = findPreset('codex')
    const models = config.codexModel
      ? [config.codexModel, ...(preset?.models ?? [])]
      : (preset?.models ?? ['default'])
    created.push(
      db.createProvider({
        name: preset?.name ?? 'Codex (ChatGPT subscription)',
        kind: 'subscription',
        runtime: 'codex',
        models: [...new Set(models)],
      }),
    )
  }

  if (created.length > 0) {
    console.log(`[providers] seeded ${created.length} provider(s) from the environment on first run`)
  }
  return created
}
