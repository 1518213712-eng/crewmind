// Capability matching: given a task's text, decide which registered skills and
// MCP servers are worth switching on for it.
//
// ---------------------------------------------------------------------------
// Why this is pure heuristics, and why it is deliberately stingy
// ---------------------------------------------------------------------------
// ZERO MODEL CALLS. This runs on every task, before the task itself runs;
// paying for a model round-trip just to decide what to load would tax cheap
// tasks with a fixed overhead they can never earn back. Keyword/word-shape
// overlap against each capability's own `description` is enough for a decision
// whose downside is bounded (see below), and it is instant and free.
//
// It is also tuned to UNDER-select on purpose. Every attached skill and MCP
// server pushes tool definitions and skill listings into the system prompt of
// EVERY turn of that task. Attaching one capability too many is a permanent tax
// on that task; missing one costs a retry the user can trigger by naming the
// tool. So: a real threshold, hard caps (3 skills / 2 MCP servers), and no
// "when in doubt, include it" branch anywhere.
//
// `reasons` exists so the decision is never a black box — the butler writes
// these into the `butler_plan` event the room can read.

import type { McpServer, SkillPack } from '../../../../packages/shared/src/protocol'

/** Hard ceilings. Raising these raises the per-turn token cost of every task. */
export const MAX_SKILLS = 3
export const MAX_MCP_SERVERS = 2

/** Minimum score to be attached at all. See the weights below for the scale. */
export const MIN_SCORE = 6

const WEIGHT_NAME_TOKEN = 3
const WEIGHT_DESC_TOKEN = 2
/** The capability's full name appearing verbatim in the task — the strongest signal. */
const WEIGHT_NAME_LITERAL = 6

/** Long prompts would otherwise match everything by sheer surface area. */
const MAX_TASK_CHARS = 4000

/**
 * Latin words that carry no routing signal. Kept short on purpose: the
 * document-frequency filter below removes corpus-specific noise automatically,
 * so this only has to cover generic English/CLI filler.
 */
const LATIN_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'you', 'your', 'use', 'used',
  'using', 'when', 'what', 'which', 'any', 'all', 'can', 'will', 'has', 'have', 'are', 'was',
  'not', 'but', 'its', 'their', 'them', 'they', 'get', 'set', 'new', 'old', 'via', 'per',
  'out', 'off', 'own', 'also', 'than', 'then', 'more', 'most', 'some', 'such', 'only', 'other',
  'about', 'over', 'under', 'each', 'both', 'how', 'why', 'who', 'where', 'skill', 'skills',
  'tool', 'tools', 'server', 'file', 'files', 'help', 'helps', 'work', 'works', 'make', 'makes',
])

/**
 * Chinese bigrams that appear in almost any sentence. Bigram matching is how
 * this handles Chinese without shipping a segmenter, and its main failure mode
 * is exactly these connective fragments.
 */
const CJK_STOP_BIGRAMS = new Set([
  '的一', '一个', '一下', '这个', '那个', '可以', '我们', '你们', '他们', '什么', '怎么',
  '这些', '那些', '需要', '进行', '以及', '或者', '并且', '如果', '因为', '所以', '就是',
  '不是', '还有', '一些', '一种', '一样', '时候', '之后', '之前', '现在', '帮我', '请你',
  '用于', '用来', '支持', '提供', '包括', '相关', '各种', '任何', '所有', '一个个',
])

const CJK_RE = /[㐀-䶿一-鿿぀-ヿ가-힯]/

/**
 * Splits text into comparable tokens:
 *   - latin/digit runs become whole words (`pdf`, `pandas`, `xlsx`, `c++`)
 *   - CJK runs become character BIGRAMS, which approximates word segmentation
 *     well enough for overlap scoring without a dictionary
 */
export function tokenize(text: string): Set<string> {
  const out = new Set<string>()
  const lower = text.toLowerCase()

  for (const match of lower.matchAll(/[a-z0-9][a-z0-9+#._-]*/g)) {
    const token = match[0].replace(/[._-]+$/, '')
    if (token.length < 2) continue
    if (LATIN_STOPWORDS.has(token)) continue
    out.add(token)
  }

  for (const match of lower.matchAll(/[㐀-䶿一-鿿぀-ヿ가-힯]+/g)) {
    const run = match[0]
    if (run.length === 1) {
      // A lone character is too weak a signal to score on.
      continue
    }
    for (let i = 0; i + 1 < run.length; i++) {
      const bigram = run.slice(i, i + 2)
      if (CJK_STOP_BIGRAMS.has(bigram)) continue
      out.add(bigram)
    }
  }

  return out
}

/** Anything with a name and a description can be scored. */
interface Candidate {
  id: string
  name: string
  description: string
}

interface Scored {
  id: string
  name: string
  score: number
  /** The tokens that actually drove the score, best-first, for the reason text. */
  hits: string[]
}

/**
 * Scores one candidate against the task.
 *
 * Only DISTINCT tokens count, so a description that repeats a word ten times
 * does not outrank a precise one. Name tokens outweigh description tokens
 * because a name is chosen to be discriminating and a description is prose.
 */
function score(candidate: Candidate, taskTokens: Set<string>, taskLower: string, uninformative: Set<string>): Scored {
  const nameTokens = tokenize(candidate.name)
  const descTokens = tokenize(candidate.description)

  let total = 0
  const hits: string[] = []

  const name = candidate.name.trim().toLowerCase()
  // A multi-character name quoted verbatim in the request is intent, not
  // coincidence. Single characters and empty names are excluded.
  if (name.length >= 2 && taskLower.includes(name)) {
    total += WEIGHT_NAME_LITERAL
    hits.push(candidate.name.trim())
  }

  for (const token of nameTokens) {
    if (!taskTokens.has(token)) continue
    if (uninformative.has(token)) continue
    total += WEIGHT_NAME_TOKEN
    hits.push(token)
  }

  for (const token of descTokens) {
    if (nameTokens.has(token)) continue // already counted, at the higher weight
    if (!taskTokens.has(token)) continue
    if (uninformative.has(token)) continue
    total += WEIGHT_DESC_TOKEN
    hits.push(token)
  }

  return { id: candidate.id, name: candidate.name, score: total, hits }
}

/**
 * Tokens shared by more than half the candidates. These describe the corpus
 * ("工具", "文件", "server"), not the task, so matching on them would select
 * everything at once. Self-tuning, which is why the hard-coded stopword lists
 * above can stay small.
 *
 * Only applied once there are enough candidates for "more than half" to mean
 * anything — with two registered skills, a shared token is not yet evidence.
 */
function uninformativeTokens(candidates: Candidate[]): Set<string> {
  const out = new Set<string>()
  if (candidates.length < 4) return out

  const df = new Map<string, number>()
  for (const c of candidates) {
    for (const token of tokenize(`${c.name} ${c.description}`)) {
      df.set(token, (df.get(token) ?? 0) + 1)
    }
  }
  const limit = candidates.length / 2
  for (const [token, n] of df) {
    if (n > limit) out.add(token)
  }
  return out
}

/** Deterministic ordering: strongest first, then by name, then by id. */
function rank(a: Scored, b: Scored): number {
  if (b.score !== a.score) return b.score - a.score
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  return a.id < b.id ? -1 : 1
}

function pick(candidates: Candidate[], taskTokens: Set<string>, taskLower: string, cap: number): Scored[] {
  const uninformative = uninformativeTokens(candidates)
  return candidates
    .map((c) => score(c, taskTokens, taskLower, uninformative))
    .filter((s) => s.score >= MIN_SCORE)
    .sort(rank)
    .slice(0, cap)
}

/** Keeps a reason line readable when a long description matched broadly. */
function formatHits(hits: string[]): string {
  const shown = hits.slice(0, 4).map((h) => `「${h}」`).join('')
  return hits.length > 4 ? `${shown}等` : shown
}

export interface AvailableCapabilities {
  skills: SkillPack[]
  mcpServers: McpServer[]
}

export interface CapabilityMatch {
  skillIds: string[]
  mcpServerIds: string[]
  /** Chinese, one per selected capability, for the `butler_plan` event. */
  reasons: string[]
}

/**
 * Picks the skills and MCP servers a task needs.
 *
 * Disabled capabilities are never considered. An empty result is the normal,
 * expected outcome for most tasks — the majority of office work needs no
 * capability at all, and loading none is the cheapest correct answer.
 */
export function matchCapabilities(taskText: string, available: AvailableCapabilities): CapabilityMatch {
  const text = (taskText ?? '').slice(0, MAX_TASK_CHARS)
  const taskLower = text.toLowerCase()
  const taskTokens = tokenize(text)

  const reasons: string[] = []

  if (taskTokens.size === 0) {
    return { skillIds: [], mcpServerIds: [], reasons: [] }
  }

  const skillCandidates: Candidate[] = available.skills
    .filter((s) => s.enabled)
    .map((s) => ({ id: s.id, name: s.name, description: s.description }))

  const mcpCandidates: Candidate[] = available.mcpServers
    .filter((s) => s.enabled)
    .map((s) => ({ id: s.id, name: s.name, description: s.description }))

  const skills = pick(skillCandidates, taskTokens, taskLower, MAX_SKILLS)
  const mcpServers = pick(mcpCandidates, taskTokens, taskLower, MAX_MCP_SERVERS)

  for (const s of skills) {
    reasons.push(`技能「${s.name}」：任务中出现 ${formatHits(s.hits)}（匹配度 ${s.score}）`)
  }
  for (const s of mcpServers) {
    reasons.push(`MCP 服务「${s.name}」：任务中出现 ${formatHits(s.hits)}（匹配度 ${s.score}）`)
  }

  return {
    skillIds: skills.map((s) => s.id),
    mcpServerIds: mcpServers.map((s) => s.id),
    reasons,
  }
}
