// Room memory: how a finished task becomes one line every colleague can read,
// and how a pile of those lines becomes a handover.
//
// ---------------------------------------------------------------------------
// WHY NONE OF THIS CALLS A MODEL
// ---------------------------------------------------------------------------
// Every function here ASSEMBLES text from material the task already produced —
// the instruction, the first paragraph of the reply, the list of files touched.
// Nothing here spends a token.
//
// That is a deliberate cheap-first choice, not an oversight. A model-written
// summary would be better prose, but it would add one extra model call per
// finished task (and per archive, and per compact) to a product whose whole
// cost story is "one task, one call". The assembled version keeps the three
// facts that actually matter downstream — what was asked, what came of it,
// which files moved — and those are exactly the facts a colleague needs in
// order not to redo the work.
//
// Swapping in a model summariser later is a local change: keep the signatures,
// replace the bodies, and gate it behind a config flag. The storage format is
// plain text precisely so that substitution needs no migration.

import { BUTLER_DISPLAY_NAME } from '../../../../packages/shared/src/protocol'
import type { RoomMemoryEntry } from '../../../../packages/shared/src/protocol'

/** Field separator inside a stored digest. Chosen to be absent from normal prose. */
const FIELD_SEP = ' ｜ '
const DID_PREFIX = '做了：'
const RESULT_PREFIX = '结论：'
const FILES_PREFIX = '文件：'

const MAX_DID_CHARS = 90
const MAX_RESULT_CHARS = 220
const MAX_FILES = 6

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clip(text: string, max: number): string {
  const flat = collapse(text)
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/**
 * The first substantive paragraph of an agent's reply.
 *
 * Agents open with the conclusion by house style (see roles/principles.ts), so the
 * first paragraph is the highest-signal slice available without paying a model
 * to read the rest. Leading markdown headings are skipped — "## 结论" is a label,
 * not the conclusion.
 */
export function firstParagraph(text: string): string {
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
  for (const block of blocks) {
    const stripped = block.replace(/^#{1,6}\s*/, '').replace(/^[-*]\s*/, '').trim()
    // A bare heading line carries no content; keep looking.
    if (!stripped) continue
    if (/^#{1,6}\s/.test(block) && stripped.length < 12) continue
    return stripped
  }
  return collapse(text)
}

export interface TaskDigestInput {
  prompt: string
  resultText: string
  /** Workspace-relative paths the task wrote. */
  files: string[]
}

/**
 * One task -> one memory line. Format is `做了：… ｜ 结论：… ｜ 文件：…`, with
 * empty fields omitted, so the line stays readable when a task produced no
 * files or no reply text.
 */
export function buildTaskDigest(input: TaskDigestInput): string {
  const parts: string[] = [`${DID_PREFIX}${clip(input.prompt, MAX_DID_CHARS) || '（无指令文本）'}`]

  // House style tells agents to lead with the conclusion (roles/principles.ts), so
  // replies often literally open with "结论：". Left alone that produces
  // "结论：结论：…" in every digest.
  const lead = firstParagraph(input.resultText).replace(/^\s*结论\s*[:：]\s*/, '')
  const conclusion = clip(lead, MAX_RESULT_CHARS)
  if (conclusion) parts.push(`${RESULT_PREFIX}${conclusion}`)

  const files = input.files.filter(Boolean)
  if (files.length > 0) {
    const shown = files.slice(0, MAX_FILES).join('、')
    const more = files.length > MAX_FILES ? ` 等 ${files.length} 个` : ''
    parts.push(`${FILES_PREFIX}${shown}${more}`)
  }

  return parts.join(FIELD_SEP)
}

/** The `做了：` fragment of a digest, for farewells and short lists. */
export function digestHeadline(summary: string, max = 24): string {
  const first = summary.split(FIELD_SEP)[0] ?? summary
  const stripped = first.startsWith(DID_PREFIX) ? first.slice(DID_PREFIX.length) : first
  return clip(stripped, max)
}

function stamp(createdAt: number): string {
  const d = new Date(createdAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * The 【群公共记忆】 prompt section.
 *
 * The framing sentence matters as much as the content: without it an agent
 * reads a list of completed work as a to-do list and cheerfully does it all
 * again. Same failure mode the 群聊背景 block guards against, same fix.
 */
export function renderRoomMemory(entries: RoomMemoryEntry[]): string {
  if (entries.length === 0) return ''
  return [
    '【群公共记忆】这个群里的同事（可能也包括你自己）最近完成的工作摘要，按时间从早到晚：',
    '这些是已经做完的事，不是要你重做的任务。用它来了解进度、复用已有结论、避免重复劳动；',
    '如果你要做的事和其中某条冲突或推翻了它，请在回复里指出来。',
    '',
    ...entries.map((e) => `- [${stamp(e.createdAt)}] ${e.authorName}：${e.summary}`),
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Handovers: compaction and retirement
// ---------------------------------------------------------------------------

const MAX_PACKED_ENTRIES = 30

function numbered(entries: RoomMemoryEntry[]): string[] {
  return entries.map((e, i) => `${i + 1}. [${stamp(e.createdAt)}] ${e.summary}`)
}

/**
 * What a compacted agent is re-primed with: its OWN history, condensed into the
 * one-line-per-task form, injected as the first turn of its fresh session.
 *
 * This is the equivalence trick that makes `POST /agents/:id/compact` work at
 * all. None of the three runtimes exposes a "compact this conversation" call —
 * the Claude Agent SDK, the Codex CLI and the plain OpenAI wire all treat a
 * session as append-only from our side. So compaction is implemented as:
 * summarise -> drop the session id -> inject the summary into the next first
 * turn. The agent keeps its id, its name and its accumulated digests; what it
 * loses is the verbatim transcript, which is exactly what was costing the
 * context.
 */
export function buildCompactSummary(
  agentName: string,
  entries: RoomMemoryEntry[],
): string {
  const recent = entries.slice(-MAX_PACKED_ENTRIES)
  const head = [
    `【记忆整理】你是「${agentName}」。为了给上下文腾出空间，你之前的完整对话记录已被归档，`,
    '下面是你自己做过的工作摘要。请把它当作你的记忆继续工作，不要因为看不到原始对话就重新开始。',
  ].join('')

  if (recent.length === 0) {
    return `${head}\n\n（你此前还没有完成过任务，从这里开始即可。）`
  }
  return [head, '', `你此前完成的工作（共 ${entries.length} 项，列出最近 ${recent.length} 项）：`, ...numbered(recent)].join('\n')
}

/**
 * What a colleague is handed when the butler moves it to ANOTHER VENDOR.
 *
 * The mechanics this exists for: a stored session id is namespaced
 * `<runtime>:<providerId>:` (providers/resolve.ts), so changing an agent's MODEL
 * inside one provider keeps its whole transcript — the runtime resumes the same
 * conversation and merely runs a different model against it — while changing its
 * PROVIDER cannot: the new vendor never issued that id and there is no honest
 * way to replay one vendor's conversation into another's.
 *
 * So a cross-provider switch is the same situation compaction is in, and gets
 * the same remedy: the agent's own digests, injected once into the first turn of
 * the new session. It is not the transcript — tool output, intermediate
 * reasoning and the exact wording of past replies are genuinely gone — but the
 * agent keeps knowing who it is and what it has already done, which is the part
 * a colleague is judged on. Framed as its OWN history (unlike
 * {@link buildPackedSummary}), because it IS the same colleague.
 */
export function buildModelSwitchSummary(
  agentName: string,
  entries: RoomMemoryEntry[],
  change: { fromLabel: string; toLabel: string },
): string {
  const recent = entries.slice(-MAX_PACKED_ENTRIES)
  const head = [
    `【换了模型】你还是「${agentName}」，还是这个群里的同一位同事。`,
    `${BUTLER_DISPLAY_NAME}把你这次的任务从 ${change.fromLabel} 切到了 ${change.toLabel}——两家厂商的会话记录无法互通，`,
    '所以你看不到之前逐字的对话，但你做过的事都在下面。请把它当作你自己的记忆继续工作，不要重新开始，',
    '也不要说自己是新来的；需要原始内容就去工作区里找对应文件。',
  ].join('')

  if (recent.length === 0) {
    return `${head}\n\n（你此前还没有完成过任务，从这里开始即可。）`
  }
  return [
    head,
    '',
    `你此前完成的工作（共 ${entries.length} 项，列出最近 ${recent.length} 项）：`,
    ...numbered(recent),
  ].join('\n')
}

/**
 * What a successor is handed: the retiring agent's packed history, framed as an
 * inheritance rather than as the successor's own memory. The distinction is not
 * cosmetic — an agent that believes it personally did the work will answer
 * questions about it with false confidence.
 */
export function buildPackedSummary(
  predecessorName: string,
  entries: RoomMemoryEntry[],
): string {
  const recent = entries.slice(-MAX_PACKED_ENTRIES)
  const head = [
    `【工作交接】你的前任「${predecessorName}」已经从这个群退休，由你接手 TA 的工作。`,
    '下面是 TA 做过的事情的摘要——这是 TA 的经历，不是你的：涉及细节时说明「这是前任做的」，',
    '需要原始内容就去工作区里找对应文件。请在这个基础上继续，不要从零重来。',
  ].join('')

  if (recent.length === 0) {
    return `${head}\n\n（TA 还没有完成过任务，没有需要接手的在办事项。）`
  }
  return [head, '', `TA 完成过的工作（共 ${entries.length} 项，列出最近 ${recent.length} 项）：`, ...numbered(recent)].join('\n')
}

/**
 * The parting line posted into the room. Assembled, like everything else here:
 * it names the agent's two or three most recent pieces of work and, when there
 * is one, hands the room over to the successor by name.
 */
export function buildFarewell(
  agentName: string,
  entries: RoomMemoryEntry[],
  successorName?: string,
): string {
  const headlines = entries
    .slice(-3)
    .reverse()
    .map((e) => digestHeadline(e.summary))
    .filter(Boolean)

  const did =
    headlines.length > 0
      ? `我在这个群里主要做过：${headlines.join('；')}（共 ${entries.length} 项）。`
      : '我在这个群里还没来得及完成什么正式的活。'

  const handover = successorName
    ? `接下来这些事都交给「${successorName}」，我已经把做过的来龙去脉整理给 TA 了，有需要直接找 TA。`
    : '我先退下了，做过的事都留在群公共记忆里，之后谁接手都能翻到。'

  return `我是${agentName}。${did}${handover}`
}
