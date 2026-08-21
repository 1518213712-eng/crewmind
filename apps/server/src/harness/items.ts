// app-server `ThreadItem` -> Crewmind `WorkItem`.
//
// This is where the harness earns its keep. The three existing runtimes can
// only ever report "a tool ran" after the fact, so manager.ts fabricates a
// zero-width `kind: 'tool'` item for each (see the note at its `onToolUse`).
// The app-server reports the real thing: a command with its exit code and
// output, a patch with its diff, a reasoning block with its text — each with a
// genuine started/completed gap in between, which is what the workbench's
// process timeline was designed to render.
//
// Item ids come from the harness and are stable across started/completed, so a
// completed item lands on the same row the started item opened.
//
// See protocol.ts "Work items & approvals" for the target vocabulary.

import path from 'node:path'
import type { WorkItem } from '../../../../packages/shared/src/protocol'

/** A WorkItem before the manager stamps the ids it owns. */
export type RuntimeWorkItem = Omit<WorkItem, 'taskId' | 'roomId'>

/** Output tail kept in the protocol frame. The full output stays in the log. */
export const OUTPUT_TAIL_LIMIT = 4_000
/** A diff larger than this ships as diffStat only; the UI can fetch the rest. */
export const DIFF_LIMIT = 24_000
const SUMMARY_LIMIT = 160

type Json = Record<string, unknown>

function oneLine(text: string, limit = SUMMARY_LIMIT): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

function tail(text: string, limit = OUTPUT_TAIL_LIMIT): string {
  if (text.length <= limit) return text
  return `…（前 ${text.length - limit} 字已省略）\n${text.slice(-limit)}`
}

/** `+`/`-` line counts of a unified diff, ignoring the `+++`/`---` headers. */
export function diffStatOf(diff: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
  }
  return { added, removed }
}

function relative(workspaceDir: string, filePath: string): string {
  if (!filePath) return filePath
  if (!path.isAbsolute(filePath)) return filePath
  const rel = path.relative(workspaceDir, filePath)
  // Outside the workspace: keep the absolute path rather than a "../../.." that
  // reads like a workspace path but isn't one.
  return rel && !rel.startsWith('..') ? rel : filePath
}

export interface MapItemInput {
  item: Json
  /** Thread cwd, used to relativize patch paths. */
  workspaceDir: string
  /** started or completed — decides whether `ok`/`completedAt` are filled. */
  phase: 'started' | 'completed'
  at: number
}

/**
 * Translates one app-server item into zero or more WorkItems.
 *
 * Zero for items Crewmind has no use for (`userMessage` — the room already has
 * the human's message; review-mode markers; context compaction).
 *
 * More than one only for `fileChange`, which carries a LIST of file changes
 * while `WorkItem` describes a single file. Each change becomes its own item
 * with `<itemId>#<n>` so the workbench shows one card per file, which is what a
 * reviewer actually wants to look at. (Protocol note for the next person: this
 * is the one place the harness's shape and ours genuinely differ.)
 */
export function mapThreadItem(input: MapItemInput): RuntimeWorkItem[] {
  const { item, phase, at, workspaceDir } = input
  const id = String(item.id ?? '')
  if (!id) return []
  const done = phase === 'completed'
  const base = { itemId: id, createdAt: at, ...(done ? { completedAt: at } : {}) }

  switch (item.type) {
    case 'reasoning': {
      const summary = Array.isArray(item.summary) ? (item.summary as unknown[]).map(String) : []
      const content = Array.isArray(item.content) ? (item.content as unknown[]).map(String) : []
      const text = [...summary, ...content].filter(Boolean).join(' ')
      return [
        {
          ...base,
          kind: 'reasoning',
          summary: text ? oneLine(text) : '正在思考…',
          ...(done ? { ok: true } : {}),
        },
      ]
    }

    case 'commandExecution': {
      const command = String(item.command ?? '')
      const exitCode = item.exitCode === null || item.exitCode === undefined ? undefined : Number(item.exitCode)
      const output = typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : ''
      const status = String(item.status ?? '')
      return [
        {
          ...base,
          kind: 'command',
          summary: oneLine(command) || '执行命令',
          command,
          ...(exitCode === undefined ? {} : { exitCode }),
          ...(output ? { outputTail: tail(output) } : {}),
          ...(done ? { ok: status === 'completed' && (exitCode ?? 0) === 0 } : {}),
        },
      ]
    }

    case 'fileChange': {
      const changes = Array.isArray(item.changes) ? (item.changes as Json[]) : []
      const status = String(item.status ?? '')
      const ok = status === 'completed'
      if (changes.length === 0) {
        return [{ ...base, kind: 'patch', summary: '修改文件', ...(done ? { ok } : {}) }]
      }
      return changes.map((change, index) => {
        const relPath = relative(workspaceDir, String(change.path ?? ''))
        const diff = typeof change.diff === 'string' ? change.diff : ''
        const kindTag = kindLabel(change.kind)
        return {
          itemId: changes.length === 1 ? id : `${id}#${index}`,
          createdAt: at,
          ...(done ? { completedAt: at, ok } : {}),
          kind: 'patch' as const,
          summary: `${kindTag} ${relPath}`,
          relPath,
          ...(diff ? { diffStat: diffStatOf(diff) } : {}),
          ...(diff && diff.length <= DIFF_LIMIT ? { diff } : {}),
        }
      })
    }

    case 'mcpToolCall': {
      const toolName = `${String(item.server ?? '')}.${String(item.tool ?? '')}`
      return [
        {
          ...base,
          kind: 'tool',
          toolName,
          summary: oneLine(`调用 ${toolName}`),
          ...(done ? { ok: String(item.status ?? '') === 'completed' } : {}),
        },
      ]
    }

    case 'dynamicToolCall': {
      const ns = item.namespace ? `${String(item.namespace)}.` : ''
      const toolName = `${ns}${String(item.tool ?? '')}`
      return [
        {
          ...base,
          kind: 'tool',
          toolName,
          summary: oneLine(`调用 ${toolName}`),
          ...(done ? { ok: String(item.status ?? '') === 'completed' } : {}),
        },
      ]
    }

    case 'webSearch': {
      const query = String((item.query as string) ?? '')
      return [
        {
          ...base,
          kind: 'tool',
          toolName: 'web_search',
          summary: oneLine(query ? `联网检索：${query}` : '联网检索'),
          ...(done ? { ok: true } : {}),
        },
      ]
    }

    case 'plan': {
      // `update_plan` has no WorkItemKind of its own. It is a tool call in
      // everything but name, so it renders as one rather than being dropped.
      const text = String(item.text ?? '')
      return [
        {
          ...base,
          kind: 'tool',
          toolName: 'update_plan',
          summary: oneLine(text) || '更新计划',
          ...(done ? { ok: true } : {}),
        },
      ]
    }

    case 'agentMessage': {
      const text = String(item.text ?? '')
      return [
        {
          ...base,
          kind: 'message',
          summary: oneLine(text) || '（空回复）',
          ...(done ? { ok: true } : {}),
        },
      ]
    }

    // Deliberately not mapped: userMessage (the room already has it),
    // hookPrompt, imageView, sleep, imageGeneration, sub-agent activity,
    // review-mode markers, contextCompaction. None of them describe work a
    // human in the room needs to see, and inventing rows for them would make
    // the process timeline noisier without making it more informative.
    default:
      return []
  }
}

function kindLabel(kind: unknown): string {
  const type = typeof kind === 'string' ? kind : String((kind as Json | undefined)?.type ?? '')
  if (type === 'add') return '新增'
  if (type === 'delete') return '删除'
  return '修改'
}

/** True for item types whose text arrives as `item_delta` frames. */
export function streamsDeltas(itemType: unknown): boolean {
  return itemType === 'agentMessage' || itemType === 'reasoning' || itemType === 'commandExecution'
}
