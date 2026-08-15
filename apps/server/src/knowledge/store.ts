// Team knowledge memory — one editable "group knowledge" document per room.
//
// STORAGE DECISION: the document is a real file at the root of the room's
// workspace (`CREWMIND.md`), not a DB row. That is deliberate:
//   - the agent can already read and write its workspace, so the knowledge is
//     reachable by the agent with no new tool and no new protocol;
//   - humans see it in the file panel and can download it like any other file;
//   - it survives a DB wipe as long as the workspace survives.
//
// The cost of that decision is that the room's output scanner would otherwise
// treat it as a freshly produced artifact after every task that touches it.
// `isKnowledgeFile()` exists for exactly that, and agent/manager.ts filters the
// scan with it — see the note there.

import fs from 'node:fs'
import path from 'node:path'
import { ensureRoomWorkspace, roomWorkspaceDir } from '../files'

/** Filename at the workspace root. Public so the output scanner can exclude it. */
export const KNOWLEDGE_FILENAME = 'CREWMIND.md'

/**
 * Hard ceiling on the stored document, in bytes of UTF-8. This is a prompt-cost
 * guard first and a storage guard second: every byte here is re-sent with every
 * NEW task in the room (see tasks/context.ts), so an unbounded document would
 * quietly multiply the room's token bill.
 */
export const MAX_KNOWLEDGE_BYTES = 64 * 1024

export interface RoomKnowledge {
  content: string
  /** File mtime in ms; 0 when the room has no knowledge document yet. */
  updatedAt: number
}

export type KnowledgeWriteResult =
  | { ok: true; knowledge: RoomKnowledge }
  | { ok: false; error: string }

/** Absolute path of a room's knowledge file. Does not create anything. */
export function knowledgeFilePath(workspacesDir: string, roomId: string): string {
  return path.join(roomWorkspaceDir(workspacesDir, roomId), KNOWLEDGE_FILENAME)
}

/**
 * True for the workspace-relative path of the knowledge document. Matched
 * case-insensitively and only at the workspace ROOT: a `docs/CREWMIND.md` an
 * agent genuinely produced is a normal output file and should still be
 * reported.
 */
export function isKnowledgeFile(relPath: string): boolean {
  return relPath.toLowerCase() === KNOWLEDGE_FILENAME.toLowerCase()
}

export function knowledgeByteLength(content: string): number {
  return Buffer.byteLength(content, 'utf8')
}

/**
 * Reads a room's knowledge document. A missing file is not an error — it is
 * the normal state of a room nobody has written knowledge for yet — and reads
 * back as empty content with `updatedAt: 0`.
 */
export function readRoomKnowledge(workspacesDir: string, roomId: string): RoomKnowledge {
  const file = knowledgeFilePath(workspacesDir, roomId)
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return { content: '', updatedAt: 0 }
    return { content: fs.readFileSync(file, 'utf8'), updatedAt: Math.round(stat.mtimeMs) }
  } catch {
    return { content: '', updatedAt: 0 }
  }
}

/** Replaces the whole document. Rejects anything over {@link MAX_KNOWLEDGE_BYTES}. */
export function writeRoomKnowledge(
  workspacesDir: string,
  roomId: string,
  content: string,
): KnowledgeWriteResult {
  const bytes = knowledgeByteLength(content)
  if (bytes > MAX_KNOWLEDGE_BYTES) {
    return {
      ok: false,
      error: `群知识超出上限：${bytes} 字节 > ${MAX_KNOWLEDGE_BYTES} 字节（64KB）`,
    }
  }

  ensureRoomWorkspace(workspacesDir, roomId)
  const file = knowledgeFilePath(workspacesDir, roomId)
  fs.writeFileSync(file, content, 'utf8')
  const stat = fs.statSync(file)
  return { ok: true, knowledge: { content, updatedAt: Math.round(stat.mtimeMs) } }
}

/**
 * Appends one entry to the document, separated by a blank line and rendered as
 * a bullet so an accumulating knowledge file stays a readable list rather than
 * a wall of concatenated paragraphs.
 *
 * This is the ONLY write path the "记进群知识" button uses. Nothing writes here
 * automatically at task completion: an agent's closing paragraph reads like a
 * normative conclusion far more often than it actually is one, and auto-writing
 * would poison the document that every later task is primed with. A human
 * presses the button; the server just stores what they picked.
 */
export function appendRoomKnowledge(
  workspacesDir: string,
  roomId: string,
  text: string,
): KnowledgeWriteResult {
  const addition = text.trim()
  if (!addition) return { ok: false, error: 'text 不能为空' }

  const existing = readRoomKnowledge(workspacesDir, roomId).content
  const entry = addition.startsWith('-') || addition.startsWith('*') ? addition : `- ${addition}`
  const next = existing.trim() ? `${existing.replace(/\s+$/, '')}\n${entry}\n` : `${entry}\n`

  const bytes = knowledgeByteLength(next)
  if (bytes > MAX_KNOWLEDGE_BYTES) {
    return {
      ok: false,
      error: `追加后群知识超出上限：${bytes} 字节 > ${MAX_KNOWLEDGE_BYTES} 字节（64KB），请先精简已有内容`,
    }
  }
  return writeRoomKnowledge(workspacesDir, roomId, next)
}
