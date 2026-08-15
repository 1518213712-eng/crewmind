// Prompt-level skill injection, for the two runtimes that have no native
// Agent Skills support (openai.ts and codex.ts).
//
// ---------------------------------------------------------------------------
// What this IS and what it is NOT
// ---------------------------------------------------------------------------
// A skill is, mechanically, a SKILL.md instruction document plus (often) a
// bundle of scripts and reference files next to it. A runtime with native
// support loads it LAZILY: the model sees only the name and description, and
// pulls the body in when it decides the skill applies.
//
// This helper does the crude version: it splices the SKILL.md body straight
// into the system prompt, eagerly, for every turn of the task. That is a real,
// working degradation — the model does get the instructions — but it is NOT
// equivalent to native skill loading, and the differences are worth stating
// because they are what the caller is trading away:
//
//   - EAGER, so the tokens are paid on every turn whether or not the skill
//     turns out to be relevant. This is exactly why match.ts caps attachment
//     at three skills.
//   - The body is TRUNCATED at 8KB (see below); a long skill arrives partial.
//   - Bundled scripts/references are NOT inlined. The skill's directory is
//     named in the prompt so the model can read them with its own file tools,
//     which works when the runtime has file access and simply does not when it
//     does not.
//   - No `Skill` tool, so nothing is invocable by name.

import path from 'node:path'
import { readSkillMarkdown } from './store'
import type { AttachedSkill } from './types'

/** Per-skill ceiling on inlined SKILL.md content, in BYTES (not characters). */
export const MAX_SKILL_PROMPT_BYTES = 8 * 1024

/**
 * Truncates to a byte budget without splitting a multi-byte character. Node's
 * Buffer slice is byte-oriented, so a naive cut can leave a lone continuation
 * byte and produce U+FFFD; `TextDecoder` in non-fatal mode plus a trailing
 * scrub keeps the tail clean.
 */
function truncateBytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8')
  if (buf.byteLength <= maxBytes) return { text, truncated: false }
  let end = maxBytes
  // Walk back off any UTF-8 continuation bytes (0b10xxxxxx).
  while (end > 0 && (buf[end] ?? 0) >= 0x80 && (buf[end] ?? 0) < 0xc0) end--
  return { text: buf.subarray(0, end).toString('utf8'), truncated: true }
}

/** Drops a leading YAML frontmatter block; its name/description are restated by the caller. */
function stripFrontmatter(source: string): string {
  const text = source.replace(/^﻿/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return text
  const end = text.indexOf('\n---', 3)
  if (end === -1) return text
  const after = text.slice(end + 4)
  return after.startsWith('\n') ? after.slice(1) : after
}

/**
 * Renders the attached skills as one system-prompt section, or null when
 * nothing readable was attached.
 *
 * Skills whose SKILL.md cannot be read (deleted, unreadable, oversized) are
 * skipped with a warning rather than failing the task — the pointer may have
 * gone stale since it was registered.
 */
export function buildSkillPromptSection(skills: AttachedSkill[]): string | null {
  if (!skills || skills.length === 0) return null

  const blocks: string[] = []

  for (const skill of skills) {
    const raw = readSkillMarkdown(skill.path)
    if (raw === null) {
      console.warn(`[skills] SKILL.md unreadable for "${skill.name}" at ${skill.path}; skipping injection`)
      continue
    }

    const body = stripFrontmatter(raw).trim()
    const { text, truncated } = truncateBytes(body, MAX_SKILL_PROMPT_BYTES)

    const lines = [`## 技能：${skill.name}`, `技能目录：${path.resolve(skill.path)}`, '', text]
    if (truncated) {
      lines.push(
        '',
        `[注意：该技能文档超过 ${MAX_SKILL_PROMPT_BYTES / 1024}KB，以上内容已被截断。` +
          `完整内容见上述技能目录下的 SKILL.md，可用文件工具自行读取。]`,
      )
    }
    blocks.push(lines.join('\n'))
  }

  if (blocks.length === 0) return null

  return [
    '# 本次任务启用的技能',
    '',
    '以下技能文档由管家为这件任务选定，请在相关步骤中遵循它们的做法。',
    '技能目录里可能还有脚本和参考资料，需要时用文件工具读取。',
    '',
    blocks.join('\n\n---\n\n'),
  ].join('\n')
}
