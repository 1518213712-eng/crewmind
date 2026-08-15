// Making arbitrary installed skill directories visible to the Claude Agent SDK.
//
// ---------------------------------------------------------------------------
// Why a synthesized plugin directory, rather than just passing paths
// ---------------------------------------------------------------------------
// The SDK has no "load the skill at this path" option. Confirmed against
// node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts (v0.3.232):
//
//   skills?: string[] | 'all'
//     "Skills to enable for the main session. This is the single place to turn
//      skills on... 'all': enable every discovered skill. string[]: enable only
//      the listed skills."
//     — a FILTER over already-DISCOVERED skills, not a loader.
//
//   plugins?: SdkPluginConfig[]
//     "Load plugins for this session. Plugins provide custom commands, agents,
//      skills, and hooks."
//   SdkPluginConfig = { type: 'local'; path: string; skipMcpDiscovery?: boolean }
//
// Discovery otherwise comes from `settingSources` (user/project/local settings
// dirs), and claude.ts deliberately runs with `settingSources: []` so a room's
// task never inherits the host machine's Claude configuration. That leaves
// `plugins` as the one supported route, so this module builds a throwaway
// plugin whose `skills/` directory symlinks to the selected skill dirs.
//
// The `.claude-plugin/` + component-subdirectory layout is the documented
// plugin shape; the component directory names are confirmed in the SDK bundle
// ("commands", "agents", "output-styles", "skills", "workflows", …), and the
// plugin root is described there as "the directory containing .claude-plugin/".
//
// ---------------------------------------------------------------------------
// VERIFIED against the real CLI (SDK 0.3.232 / harness 2.1.232), and the
// finding is NOT what sdk.d.ts's wording suggests. Read this before touching
// `skillDirName` below.
//
// sdk.d.ts says a `skills` filter entry matches "the exact canonical name (e.g.
// "my-plugin:my-skill") or a ':name' suffix of it", and describes the name as
// "the SKILL.md `name` / directory name". Probed with `Query.getContextUsage()`
// (which reports `skills.includedSkills` and the frontmatter actually loaded
// into the system prompt) the behaviour is:
//
//   staged dir | SKILL.md name    | filter entry            | included?
//   -----------+------------------+-------------------------+-----------
//   canary     | canary           | "canary"                | YES
//   canary     | canary           | "<plugin>:canary"       | YES
//   alpha      | canary-protocol  | "alpha"                 | YES  <-- dir wins
//   alpha      | canary-protocol  | "canary-protocol"       | NO
//   暗号协议    | canary-protocol  | "暗号协议"               | NO
//   暗号协议    | canary-protocol  | "----"                  | YES  <-- sanitized
//
// So: the filter key is the STAGED DIRECTORY NAME after the CLI's own
// sanitization, which replaces every non-ASCII character with '-'. The
// SKILL.md `name` only decides the DISPLAY name in the skill listing; it never
// matches the filter. A directory name that survives that sanitization
// unchanged is therefore the whole ballgame — which is why `skillDirName`
// below emits a strict `[a-z0-9-]` slug and never passes through CJK.
//
// This was a live bug: `safeDirName` used to preserve CJK on purpose, so a
// skill registered with a Chinese display name (the norm in this product) got
// staged as `暗号协议/`, filtered on `"暗号协议"`, sanitized by the CLI to
// `----`, and SILENTLY never entered the model's context — no error, no
// warning, `includedSkills: 0`.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { nanoid } from 'nanoid'
import { readSkillFrontmatter } from './store'
import type { AttachedSkill } from './types'

/** Plugin name for the synthesized bundle. Also the canonical-name prefix. */
const PLUGIN_NAME = 'crewmind-task-skills'

export interface SkillPluginBundle {
  /** Absolute path to pass as `plugins: [{ type: 'local', path }]`. */
  pluginPath: string
  /**
   * Skill names to pass as the SDK's `skills` filter. These are exactly the
   * directory names staged under `skills/`, which is what the filter keys off
   * — never the display name and never the SKILL.md `name`.
   */
  skillNames: string[]
  /** Removes the temporary directory. Safe to call more than once. */
  cleanup(): void
}

/**
 * Slugifies to the character set the CLI's own sanitizer leaves untouched, so
 * that the staged directory name and the `skills` filter entry are the same
 * string on both sides. Anything outside `[a-z0-9-]` — CJK above all — is
 * dropped rather than transliterated, because a name the CLI would rewrite is
 * a name the filter can never match (see the table at the top of this file).
 *
 * Returns '' when nothing usable survives; the caller falls back.
 */
function slugForSkillDir(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Picks the directory name to stage a skill under, which IS the name the SDK
 * filter has to be given.
 *
 * Order: the SKILL.md frontmatter `name`, then the registry's display name,
 * then a positional fallback.
 *
 * Frontmatter first because that name is the skill's own declared identity and
 * is the one the CLI shows in its listing — making the filter key match it
 * keeps the `Skill` tool_use line the room sees (`crewmind-task-skills:<dir>`)
 * readable, instead of showing a lossy slug of a Chinese display name. The
 * display name is the fallback for skills whose SKILL.md omits `name`. The
 * `skill-N` last resort keeps a skill loadable when neither yields a single
 * ASCII character — opaque, but the alternative is the silent no-op this
 * replaced.
 */
function skillDirName(skill: AttachedSkill, index: number): string {
  const fromFrontmatter = slugForSkillDir(readSkillFrontmatter(skill.path).name ?? '')
  if (fromFrontmatter) return fromFrontmatter
  const fromDisplay = slugForSkillDir(skill.name)
  if (fromDisplay) return fromDisplay
  return `skill-${index + 1}`
}

/**
 * Builds a throwaway local plugin exposing `skills`, or null when there is
 * nothing to expose.
 *
 * Skills are SYMLINKED, never copied: skill bundles carry scripts and reference
 * data that can be large, and copying them per task would be wasteful and would
 * duplicate third-party content we are not licensed to redistribute. A skill
 * whose symlink cannot be created (a filesystem without symlink support, a
 * vanished path) is SKIPPED WITH A WARNING and left out of `skillNames`, so the
 * SDK filter never names a skill that was not actually staged.
 */
export function buildSkillPlugin(skills: AttachedSkill[]): SkillPluginBundle | null {
  if (!skills || skills.length === 0) return null

  const pluginPath = path.join(os.tmpdir(), `crewmind-skills-${nanoid()}`)
  const skillsDir = path.join(pluginPath, 'skills')

  const cleanup = () => {
    try {
      fs.rmSync(pluginPath, { recursive: true, force: true })
    } catch {
      // Best effort: it is under the OS temp dir either way.
    }
  }

  try {
    fs.mkdirSync(skillsDir, { recursive: true })
    fs.mkdirSync(path.join(pluginPath, '.claude-plugin'), { recursive: true })
    fs.writeFileSync(
      path.join(pluginPath, '.claude-plugin', 'plugin.json'),
      `${JSON.stringify(
        {
          name: PLUGIN_NAME,
          version: '0.0.0',
          description: 'Skills attached to a single Crewmind task. Generated per run; not persisted.',
        },
        null,
        2,
      )}\n`,
    )

    const skillNames: string[] = []
    const used = new Set<string>()

    for (const [index, skill] of skills.entries()) {
      let dirName = skillDirName(skill, index)
      // Two registered skills can share a display name; the directory cannot.
      if (used.has(dirName)) {
        let n = 2
        while (used.has(`${dirName}-${n}`)) n++
        dirName = `${dirName}-${n}`
      }

      const target = path.resolve(skill.path)
      try {
        // Verify before linking so a stale registry row is reported here rather
        // than as a confusing SDK-side discovery failure.
        if (!fs.statSync(path.join(target, 'SKILL.md')).isFile()) {
          throw new Error('SKILL.md is not a file')
        }
        fs.symlinkSync(target, path.join(skillsDir, dirName), 'dir')
      } catch (err) {
        console.warn(
          `[skills] could not stage skill "${skill.name}" from ${target}: ` +
            `${err instanceof Error ? err.message : String(err)}; it will NOT be loaded for this task`,
        )
        continue
      }

      used.add(dirName)
      // Plugin-QUALIFIED, not bare. A bare entry also matches a CLI-bundled
      // skill that happens to share the slug (the harness ships `run`, `init`,
      // `simplify`, …), which would switch on a skill nobody attached and put
      // its frontmatter in every turn's prompt. `<plugin>:<dir>` was verified
      // to match against a staged directory whose name differs from the
      // SKILL.md `name`, so it costs nothing to be exact.
      skillNames.push(`${PLUGIN_NAME}:${dirName}`)
    }

    if (skillNames.length === 0) {
      cleanup()
      return null
    }

    return { pluginPath, skillNames, cleanup }
  } catch (err) {
    console.warn(
      `[skills] failed to build the task skill plugin: ${err instanceof Error ? err.message : String(err)}; ` +
        'this task runs without skills',
    )
    cleanup()
    return null
  }
}
