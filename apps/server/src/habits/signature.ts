// Task signatures — how the butler decides "I have done this kind of thing
// before".
//
// ---------------------------------------------------------------------------
// WHY NOT HASH THE PROMPT
// ---------------------------------------------------------------------------
// Hashing the raw text would make the habit table useless: 「帮我把 Q3 报告润色
// 一下」and 「帮我把 Q4 报告润色一下」are the same kind of work and would never
// share a row. So the signature is built from the STABLE FEATURES the
// classifier already extracted, not from the words:
//
//     <taskType> | <difficulty> | <fingerprint of the matched keywords>
//
// The keyword fingerprint is what stops the signature from being so coarse that
// every 文档任务 in a room collapses into one habit. It is computed from the
// classifier's OWN matched keywords (the entries of its category lists that
// appear in the prompt), deduplicated, sorted, and hashed — so word order,
// phrasing, filler and the specific nouns in the request are all irrelevant,
// while "which known signals fired" is preserved exactly.
//
// ---------------------------------------------------------------------------
// FALSE-HIT RISK (read this before widening the fingerprint)
// ---------------------------------------------------------------------------
// Two prompts collide only when they land on the same task type, the same
// difficulty bucket AND the same set of matched keywords. The realistic failure
// modes are:
//
//   1. NO KEYWORDS MATCHED. An unclassifiable prompt has an empty keyword set,
//      so every such prompt of the same difficulty shares one signature. That is
//      the widest bucket in the system, and it is deliberately mitigated below
//      by refusing to fingerprint on an empty set — those tasks get the
//      `nokw` marker plus a length bucket, and (see ../habits/store.ts) the
//      butler still writes a habit, but it is the LEAST specific one possible.
//      Consequence when it misfires: an odd request is routed on the same model
//      and skills as a previous odd request. Cost: a suboptimal model, not a
//      wrong answer — and a human can pin or delete the habit.
//   2. SAME SIGNALS, DIFFERENT INTENT. 「分析这个 csv 的趋势」and 「分析这个 csv
//      的缺失值」match the same keywords and genuinely are the same kind of work
//      (analysis, medium, needs a reasoning model). This "collision" is the
//      feature, not the bug.
//   3. DIFFICULTY DRIFT. The difficulty heuristic keys partly off prompt LENGTH,
//      so the same request written tersely and written verbosely can land in
//      different buckets and NOT share a habit. This errs toward a miss (a
//      fresh, correct decision) rather than a false hit, which is the safe
//      direction.
//
// The one thing the signature deliberately does NOT include is the room: that
// is a column, not part of the hash, because habits are stored per room and a
// signature must be comparable across rooms for debugging.

import { createHash } from 'node:crypto'

export interface SignatureInput {
  /** Task type from the classifier, e.g. 'document'. */
  type: string
  /** Difficulty bucket from the classifier. */
  difficulty: string
  /** The classifier's matched keywords. Order and duplicates are irrelevant. */
  keywords: readonly string[]
  /** Prompt length, used only to bucket keyword-less prompts. */
  promptLength?: number
}

/** Coarse length buckets for prompts that matched no keyword at all. */
function lengthBucket(length: number): string {
  if (length <= 20) return 'xs'
  if (length <= 80) return 's'
  if (length <= 300) return 'm'
  return 'l'
}

/**
 * Stable 10-hex-char digest of a keyword set. Short on purpose: this string is
 * shown to humans in the habits panel, and 40 bits is ample when the whole
 * table is scoped to one room.
 */
export function keywordFingerprint(keywords: readonly string[]): string {
  const normalized = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].sort()
  if (normalized.length === 0) return ''
  return createHash('sha256').update(normalized.join('')).digest('hex').slice(0, 10)
}

/**
 * The signature a habit is keyed by. Same kind of task -> same string; a
 * different kind of task -> a different string, unless it fires exactly the
 * same classifier signals at the same difficulty (see the note above).
 */
export function taskSignature(input: SignatureInput): string {
  const fingerprint = keywordFingerprint(input.keywords)
  const tail = fingerprint ? `kw:${fingerprint}` : `nokw:${lengthBucket(input.promptLength ?? 0)}`
  return `t:${input.type}|d:${input.difficulty}|${tail}`
}

/** A short human-readable label for the habits panel. Never used for matching. */
export function describeSignature(input: SignatureInput & { typeLabel?: string }): string {
  const kws = [...new Set(input.keywords.map((k) => k.trim()).filter(Boolean))].sort().slice(0, 5)
  const head = `${input.typeLabel ?? input.type}·难度${input.difficulty}`
  return kws.length > 0 ? `${head}（${kws.join('、')}）` : `${head}（无明显关键词）`
}
