// Internal (server-side only) shapes for the capability registry, plus the
// sanitizers that turn them into the client-facing `SkillPack` / `McpServer`
// from the shared protocol.
//
// SECURITY — this is the same discipline as providers/types.ts's `apiKey`:
// `StoredMcpServer.env` holds RAW SECRET VALUES (tokens, keys) — this shape is
// the DECRYPTED, in-memory view. At rest each VALUE in the `mcp_servers.env`
// JSON map is `enc:v1:…` AES-256-GCM ciphertext (crypto/secrets.ts); store.ts
// encrypts on the way in and decrypts on the way out. Names stay in the clear
// so `envKeys` can be listed without a master key.
//
// The plaintext values must NEVER leave the process. Every response that carries an MCP
// server goes through `toPublicMcpServer()`, which drops the values and exposes
// only `envKeys`. Raw `StoredMcpServer` values must never be returned from a
// route, put in an AgentEvent, or logged.

import type { CapabilityOrigin, McpServer, SkillPack } from '../../../../packages/shared/src/protocol'

export interface StoredSkillPack {
  id: string
  name: string
  description: string
  /** Absolute path to the installed skill directory (the one holding SKILL.md). */
  path: string
  enabled: boolean
  isBuiltin: boolean
  /** Provenance. Always set (defaults to 'builtin'/'team' from isBuiltin when not given explicitly). */
  origin: CapabilityOrigin
  /** Display name of who uploaded it. Only meaningful for origin 'team'. */
  uploadedBy?: string
  createdAt: number
}

export interface StoredMcpServer {
  id: string
  name: string
  description: string
  transport: 'stdio' | 'http'
  /** transport 'stdio' */
  command?: string
  args?: string[]
  /** transport 'http' */
  url?: string
  /** RAW SECRETS — never serialize this. Write-only from the client's point of view. */
  env?: Record<string, string>
  enabled: boolean
  /**
   * Provenance. Tracked for the owner library / import endpoints even though
   * the protocol's public `McpServer` type has no `origin` field (unlike
   * `SkillPack`) — this stays server-side bookkeeping only. Always set.
   */
  origin: CapabilityOrigin
  /** Display name of who imported it. Only meaningful for origin 'team'. */
  uploadedBy?: string
  createdAt: number
}

/**
 * An MCP server handed to a runtime, env values included. Exists only inside
 * the process, on the path registry -> butler -> manager -> runtime. It is
 * deliberately a distinct type from the protocol's `McpServer` so that anything
 * holding secrets is visible in the type signature.
 */
export interface ResolvedMcpServer {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  /** Decrypted/raw env values. Never serialize. */
  env?: Record<string, string>
}

/** A skill handed to a runtime. `path` is the directory containing SKILL.md. */
export interface AttachedSkill {
  id: string
  name: string
  path: string
}

/** The ONLY sanctioned way to hand a skill pack to a client. */
export function toPublicSkill(s: StoredSkillPack): SkillPack {
  const out: SkillPack = {
    id: s.id,
    name: s.name,
    description: s.description,
    path: s.path,
    enabled: s.enabled,
    isBuiltin: s.isBuiltin,
    origin: s.origin,
    createdAt: s.createdAt,
  }
  if (s.uploadedBy) out.uploadedBy = s.uploadedBy
  return out
}

/**
 * The ONLY sanctioned way to hand an MCP server to a client. Drops every env
 * VALUE and exposes the key names alone, exactly as the protocol specifies
 * (`envKeys` — "Names only; values are stored server-side and never
 * serialized").
 */
export function toPublicMcpServer(s: StoredMcpServer): McpServer {
  const out: McpServer = {
    id: s.id,
    name: s.name,
    description: s.description,
    transport: s.transport,
    enabled: s.enabled,
    createdAt: s.createdAt,
  }
  if (s.transport === 'stdio') {
    out.command = s.command
    out.args = s.args
  } else {
    out.url = s.url
  }
  const keys = Object.keys(s.env ?? {})
  if (keys.length > 0) out.envKeys = keys
  return out
}

/** Strips secrets down to what a runtime needs. Still in-process only. */
export function toResolvedMcpServer(s: StoredMcpServer): ResolvedMcpServer {
  const out: ResolvedMcpServer = { id: s.id, name: s.name, transport: s.transport }
  if (s.transport === 'stdio') {
    out.command = s.command
    out.args = s.args
  } else {
    out.url = s.url
  }
  if (s.env && Object.keys(s.env).length > 0) out.env = s.env
  return out
}
