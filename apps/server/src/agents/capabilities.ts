// Skills & MCP servers the butler can attach to ONE task.
//
// ---------------------------------------------------------------------------
// THIS FILE DOES NOT IMPLEMENT THE REGISTRY. IT ADAPTS TO IT.
// ---------------------------------------------------------------------------
// The registry itself is `apps/server/src/skills/**`, owned by another
// workstream. Two shapes of it are supported, because the interface that was
// agreed up front and the one that actually shipped differ:
//
//   agreed:   listAvailableSkills() / listAvailableMcpServers()
//   shipped:  createCapabilityStore(sqlite).listEnabledSkills() / .listEnabledMcpServers()
//
// Both are probed below, in that order, plus `matchCapabilities(taskText,
// available)` which is the same in both. The import is DYNAMIC and deliberately
// not statically typed: this file must keep compiling whether the other
// workstream's module is mid-rewrite, renamed, or absent entirely. When nothing
// resolves, every lookup returns EMPTY — a task with no skills and no MCP
// servers attached is exactly what shipped before this feature, so the
// degradation is a no-op rather than a failure.
//
// The result shape is normalised defensively (`{skillIds}` or `{skills:[{id}]}`
// are both accepted). Anything unrecognised is treated as "nothing matched"
// rather than crashing the butler mid-dispatch.
//
// SECURITY: the registry's stored MCP rows carry RAW ENV SECRETS (see
// skills/types.ts). Everything that leaves this module is reduced to id + name
// + description + enabled, so a secret can never reach an event or a log
// through this path.

import type { McpServer, SkillPack } from '../../../../packages/shared/src/protocol'

/** Where the registry is expected to live. Resolved at runtime, once. */
const REGISTRY_SPECIFIER = '../skills/index.js'

export interface AvailableCapabilities {
  skills: SkillPack[]
  mcpServers: McpServer[]
}

export interface CapabilitySelection {
  skillIds: string[]
  skillNames: string[]
  mcpServerIds: string[]
  mcpServerNames: string[]
}

export const NO_CAPABILITIES: CapabilitySelection = {
  skillIds: [],
  skillNames: [],
  mcpServerIds: [],
  mcpServerNames: [],
}

/** Minimal row shape this module needs. Both registry shapes provide it. */
interface CapabilityRow {
  id: string
  name: string
  description?: string
  enabled?: boolean
}

interface CapabilityStoreLike {
  listEnabledSkills?: () => CapabilityRow[]
  listEnabledMcpServers?: () => CapabilityRow[]
  /**
   * Turns the ids a plan carries into the objects a runtime can actually use —
   * a skill's on-disk path, an MCP server's command and env. The result holds
   * raw secrets, so it stays in-process and never reaches an event or a log.
   */
  resolveForTask?: (
    skillIds: string[],
    mcpServerIds: string[],
  ) => { skills: unknown[]; mcpServers: unknown[] }
}

/** The subset of the registry this module calls. All members optional on purpose. */
export interface CapabilityRegistry {
  listAvailableSkills?: () => SkillPack[] | Promise<SkillPack[]>
  listAvailableMcpServers?: () => McpServer[] | Promise<McpServer[]>
  /** The shape that actually shipped: a store constructed over the SQLite handle. */
  createCapabilityStore?: (sqlite: unknown) => CapabilityStoreLike
  matchCapabilities?: (
    taskText: string,
    available: AvailableCapabilities,
  ) => unknown | Promise<unknown>
}

/**
 * The SQLite handle the store-based registry needs. Set once by the manager;
 * without it only the `listAvailable*` shape can be used.
 */
let sqliteHandle: unknown = null

export function setCapabilityDatabase(sqlite: unknown): void {
  sqliteHandle = sqlite
}

let injected: CapabilityRegistry | null = null
let loaded: CapabilityRegistry | null | undefined

/**
 * TESTS ONLY. Replaces the registry (pass null to go back to auto-discovery).
 * Production never calls this — the registry is discovered by import.
 */
export function setCapabilityRegistry(registry: CapabilityRegistry | null): void {
  injected = registry
  loaded = undefined
}

async function resolveRegistry(): Promise<CapabilityRegistry | null> {
  if (injected) return injected
  if (loaded !== undefined) return loaded
  try {
    // The specifier is held in a variable so TypeScript does not try to resolve
    // a module that has not been written yet. Remove the indirection once
    // skills/ lands and this becomes a normal static import.
    const specifier = REGISTRY_SPECIFIER
    loaded = (await import(specifier)) as CapabilityRegistry
  } catch {
    // Not built yet (the common case today), or it failed to load. Either way
    // the butler carries on with no capabilities attached.
    loaded = null
  }
  return loaded
}

function idsOf(value: unknown): { ids: string[]; names: string[] } {
  const ids: string[] = []
  const names: string[] = []
  if (!Array.isArray(value)) return { ids, names }
  for (const item of value) {
    if (typeof item === 'string') {
      ids.push(item)
      continue
    }
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      if (typeof record.id === 'string') ids.push(record.id)
      if (typeof record.name === 'string') names.push(record.name)
    }
  }
  return { ids, names }
}

/** Pulls ids out of whichever key the registry used, then back-fills names. */
function normalize(result: unknown, available: AvailableCapabilities): CapabilitySelection {
  if (!result || typeof result !== 'object') return NO_CAPABILITIES
  const record = result as Record<string, unknown>

  const skill = idsOf(record.skillIds ?? record.skills)
  const mcp = idsOf(record.mcpServerIds ?? record.mcpServers ?? record.servers)

  const skillNameById = new Map(available.skills.map((s) => [s.id, s.name]))
  const mcpNameById = new Map(available.mcpServers.map((s) => [s.id, s.name]))

  const skillNames = skill.ids.length > 0 ? skill.ids.map((id) => skillNameById.get(id) ?? id) : skill.names
  const mcpNames = mcp.ids.length > 0 ? mcp.ids.map((id) => mcpNameById.get(id) ?? id) : mcp.names

  return {
    skillIds: skill.ids,
    skillNames,
    mcpServerIds: mcp.ids,
    mcpServerNames: mcpNames,
  }
}

/** Strips every field this module does not need — including any raw env values. */
function sanitize(rows: unknown): CapabilityRow[] {
  if (!Array.isArray(rows)) return []
  const out: CapabilityRow[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    if (typeof record.id !== 'string' || typeof record.name !== 'string') continue
    out.push({
      id: record.id,
      name: record.name,
      description: typeof record.description === 'string' ? record.description : '',
      enabled: record.enabled !== false,
    })
  }
  return out
}

/** Everything the registry currently offers. Empty when it is not wired yet. */
export async function listCapabilities(): Promise<AvailableCapabilities> {
  const registry = await resolveRegistry()
  if (!registry) return { skills: [], mcpServers: [] }
  try {
    let skills: unknown = await registry.listAvailableSkills?.()
    let mcpServers: unknown = await registry.listAvailableMcpServers?.()

    // Fall back to the store-based shape when the flat helpers are absent.
    if ((skills === undefined || mcpServers === undefined) && registry.createCapabilityStore && sqliteHandle) {
      const store = registry.createCapabilityStore(sqliteHandle)
      if (skills === undefined) skills = store.listEnabledSkills?.()
      if (mcpServers === undefined) mcpServers = store.listEnabledMcpServers?.()
    }

    // `sanitize` returns the narrow row shape; the protocol types carry more
    // fields, but nothing downstream of here reads them.
    return {
      skills: sanitize(skills) as unknown as SkillPack[],
      mcpServers: sanitize(mcpServers) as unknown as McpServer[],
    }
  } catch (err) {
    console.error('[capabilities] registry lookup failed; attaching nothing:', err)
    return { skills: [], mcpServers: [] }
  }
}

/**
 * What this task needs. Never throws: capability attachment is an enhancement,
 * and a task that runs without a skill is far better than a task that does not
 * run at all.
 */
export async function selectCapabilities(taskText: string): Promise<CapabilitySelection> {
  const registry = await resolveRegistry()
  if (!registry?.matchCapabilities) return NO_CAPABILITIES
  try {
    const available = await listCapabilities()
    if (available.skills.length === 0 && available.mcpServers.length === 0) return NO_CAPABILITIES
    return normalize(await registry.matchCapabilities(taskText, available), available)
  } catch (err) {
    console.error('[capabilities] matchCapabilities failed; attaching nothing:', err)
    return NO_CAPABILITIES
  }
}

/** Resolves stored ids (e.g. from a remembered habit) back to display names. */
/**
 * Turns a plan's capability ids into the objects a runtime consumes.
 *
 * The two halves of this feature were built in parallel: the butler records
 * ids on the plan, while the runtimes take resolved objects (a skill's path,
 * an MCP server's command and env). This is the seam between them.
 *
 * The result carries raw MCP secrets, so it is handed straight to the runtime
 * and never put on an event, a log line, or an API response.
 */
export async function resolveCapabilities(
  skillIds: readonly string[],
  mcpServerIds: readonly string[],
): Promise<{ skills: unknown[]; mcpServers: unknown[] }> {
  if (skillIds.length === 0 && mcpServerIds.length === 0) {
    return { skills: [], mcpServers: [] }
  }
  const registry = await resolveRegistry()
  if (!registry?.createCapabilityStore || !sqliteHandle) return { skills: [], mcpServers: [] }
  try {
    const store = registry.createCapabilityStore(sqliteHandle)
    const resolved = store.resolveForTask?.([...skillIds], [...mcpServerIds])
    return {
      skills: Array.isArray(resolved?.skills) ? resolved.skills : [],
      mcpServers: Array.isArray(resolved?.mcpServers) ? resolved.mcpServers : [],
    }
  } catch (err) {
    // Attaching nothing is the safe failure: the task still runs, just without
    // the extra capability, rather than dying over a registry hiccup.
    console.error('[capabilities] resolveForTask failed; attaching nothing:', err)
    return { skills: [], mcpServers: [] }
  }
}

export async function namesForCapabilities(
  skillIds: readonly string[],
  mcpServerIds: readonly string[],
): Promise<{ skillNames: string[]; mcpServerNames: string[] }> {
  if (skillIds.length === 0 && mcpServerIds.length === 0) {
    return { skillNames: [], mcpServerNames: [] }
  }
  const available = await listCapabilities()
  const skillNameById = new Map(available.skills.map((s) => [s.id, s.name]))
  const mcpNameById = new Map(available.mcpServers.map((s) => [s.id, s.name]))
  return {
    skillNames: skillIds.map((id) => skillNameById.get(id) ?? id),
    mcpServerNames: mcpServerIds.map((id) => mcpNameById.get(id) ?? id),
  }
}
