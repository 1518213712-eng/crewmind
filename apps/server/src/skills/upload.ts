// Shared logic behind the two ways a capability pack enters this server
// without a human typing a path/config by hand:
//
//   - a skill ZIP (routes/skills.ts POST /api/skills/upload, origin 'team';
//     routes/owner.ts POST /api/owner/library/skills, origin 'official')
//   - an MCP manifest (routes/skills.ts POST /api/mcp-servers/import, origin
//     'team'; routes/owner.ts POST /api/owner/library/mcp, origin 'official')
//
// Kept here (not duplicated per route file) so the two entry points for each
// kind can never disagree about what counts as valid input — same reasoning
// as routes/owner.ts's backup section reusing backup/create.ts.

import fs from 'node:fs'
import { nanoid } from 'nanoid'
import type { CapabilityOrigin } from '../../../../packages/shared/src/protocol'
import { extractSkillZip, SkillZipError } from './zip'
import { skillsDir } from './paths'
import { readSkillFrontmatter } from './store'
import type { CapabilityStore, NewMcpInput } from './store'
import { CapabilityInputError } from './store'
import type { StoredSkillPack } from './types'

export { SkillZipError }

export interface UploadSkillZipInput {
  store: CapabilityStore
  workspacesDir: string
  buf: Buffer
  origin: CapabilityOrigin
  /** Display name of the uploader. Omit for origin 'official' (the owner console has no per-user identity). */
  uploadedBy?: string
}

/**
 * Validates an uploaded skill zip, requires a parsable SKILL.md frontmatter
 * with both `name` and `description`, copies it into this server's permanent
 * skills directory, and registers it.
 *
 * @throws SkillZipError for a bad zip (size/path-traversal/missing SKILL.md) —
 *         maps to 400.
 * @throws CapabilityInputError if the destination path somehow collides with
 *         an existing registration — maps to 400. Vanishingly unlikely (the
 *         destination is a fresh nanoid directory) but createSkill enforces
 *         path-uniqueness unconditionally, so this stays possible in principle.
 */
export async function uploadSkillZip(input: UploadSkillZipInput): Promise<StoredSkillPack> {
  const { store, workspacesDir, buf, origin, uploadedBy } = input
  const extracted = await extractSkillZip(buf)
  try {
    const fm = readSkillFrontmatter(extracted.skillDir)
    if (!fm.name?.trim() || !fm.description?.trim()) {
      throw new SkillZipError('SKILL.md 的 frontmatter 必须包含 name 和 description')
    }

    const destRoot = skillsDir(workspacesDir)
    fs.mkdirSync(destRoot, { recursive: true })
    const dest = `${destRoot}/${nanoid()}`
    fs.cpSync(extracted.skillDir, dest, { recursive: true })

    return store.createSkill({
      path: dest,
      enabled: true,
      isBuiltin: false,
      origin,
      ...(uploadedBy ? { uploadedBy } : {}),
    })
  } finally {
    extracted.cleanup()
  }
}

export interface McpManifest {
  name?: unknown
  description?: unknown
  transport?: unknown
  command?: unknown
  args?: unknown
  url?: unknown
  /** Names only — an MCP "pack" ships config, never secret values. See protocol.ts. */
  envKeys?: unknown
  enabled?: unknown
}

/**
 * Validates an MCP import manifest and turns it into the store's NewMcpInput,
 * with `envKeys` expanded into placeholder empty-string values (so
 * toPublicMcpServer's `envKeys` output is populated immediately — the admin
 * fills in real values afterwards via the existing PATCH /api/mcp-servers/:id,
 * which is the only path that ever accepts a VALUE).
 *
 * @throws CapabilityInputError with a message safe to return as a 400.
 */
export function buildMcpImportInput(
  manifest: unknown,
  origin: CapabilityOrigin,
  uploadedBy?: string,
): NewMcpInput {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    throw new CapabilityInputError('manifest must be an object')
  }
  const m = manifest as McpManifest

  const name = typeof m.name === 'string' ? m.name.trim() : ''
  if (!name) throw new CapabilityInputError('manifest.name is required')

  if (m.transport !== 'stdio' && m.transport !== 'http') {
    throw new CapabilityInputError("manifest.transport must be 'stdio' or 'http'")
  }

  const input: NewMcpInput = { name, transport: m.transport, origin, ...(uploadedBy ? { uploadedBy } : {}) }

  if (m.description !== undefined) {
    if (typeof m.description !== 'string') throw new CapabilityInputError('manifest.description must be a string')
    input.description = m.description
  }

  if (m.transport === 'stdio') {
    if (typeof m.command !== 'string' || !m.command.trim()) {
      throw new CapabilityInputError("manifest.transport 'stdio' requires manifest.command")
    }
    input.command = m.command
    if (m.args !== undefined) {
      if (!Array.isArray(m.args) || m.args.some((a) => typeof a !== 'string')) {
        throw new CapabilityInputError('manifest.args must be an array of strings')
      }
      input.args = m.args as string[]
    }
  } else {
    if (typeof m.url !== 'string' || !m.url.trim()) {
      throw new CapabilityInputError("manifest.transport 'http' requires manifest.url")
    }
    input.url = m.url
  }

  if (m.envKeys !== undefined) {
    if (!Array.isArray(m.envKeys) || m.envKeys.some((k) => typeof k !== 'string' || !k.trim())) {
      throw new CapabilityInputError('manifest.envKeys must be an array of non-empty strings')
    }
    const keys = m.envKeys as string[]
    if (keys.length > 0) {
      // Placeholder values only — see doc comment. Never a real secret.
      input.env = Object.fromEntries(keys.map((k) => [k.trim(), '']))
    }
  }

  return input
}
