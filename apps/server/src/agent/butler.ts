// The butler: the ONLY way work gets assigned in a room.
//
// It reads a request, classifies it, and turns it into a `TaskPlan` — model,
// reasoning effort, skills, MCP servers — then hands that to a colleague. Users
// never address a specialist because there are no specialists: `@agent` and
// `@butler` are the same path, and `@<name>` is the only way to bypass it.
//
// Design constraints (see the butler design notes / ARCHITECTURE.md):
//   - Hub-and-spoke: the butler is the only thing that reads a whole prompt
//     before dispatch. It never engages in back-and-forth with the worker.
//   - Policy routing, not learned routing: classification is a cheap
//     heuristic by default; an LLM call is opt-in and only used to settle
//     ambiguous cases, never to "learn" a route from history. What IS
//     remembered is the finished decision (../habits/), which a human can read
//     and overrule — that is memory, not a learned router.
//   - Every decision must be explainable: `reason` is meant to be read by a
//     human in the chat, not logged and forgotten.
//
// What this file no longer does: score personas. Roles were removed (see
// ../roles/principles.ts), so there is exactly one scoring axis left — task
// type/difficulty against a model's inferred features.

import type { ModelChoice, Room, TaskPlan } from '../../../../packages/shared/src/protocol'
import { selectCapabilities } from '../agents/capabilities'
import type { Db } from '../db'
import { describeSignature, taskSignature } from '../habits'
import { detectSubscriptionRuntime } from '../providers/detect'
import { lookupModelPrice } from '../providers/pricing'
import {
  DEFAULT_TASK_POLICIES,
  effortForDifficulty,
  featureMatchScore,
  getTaskPolicy,
  inferModelFeatures,
  type Difficulty,
  type ModelFeature,
  type TaskPolicy,
  type TaskType,
} from '../providers/policy'
import {
  providerVisibleToRoom,
  sessionKeyPrefix,
  shouldUseHarness,
  type RuntimeName,
  type TaskTarget,
} from '../providers/resolve'
import type { StoredProvider } from '../providers/types'
import type { ResolvedProvider } from './runtimes/types'

// ===========================================================================
// Classification
// ===========================================================================

export interface Classification {
  type: TaskType
  difficulty: Difficulty
  rationale: string
  source: 'heuristic' | 'llm'
  /**
   * Which of the classifier's OWN keywords the prompt matched. This is what the
   * habit signature is fingerprinted from (../habits/signature.ts) — never the
   * raw prompt text, which would make every habit a one-hit wonder.
   */
  keywords: string[]
}

const CODE_KEYWORDS = [
  '代码', 'bug', '报错', '函数', '脚本', '重构', 'debug', '单元测试', '接口', '编译',
  'compile', 'function', 'class ', 'import ', '写代码', 'code review', 'pull request',
  ' pr ', 'git ', '部署', 'deploy', '编写程序', '写个程序', 'api ',
]
const CODE_EXT = /\.(tsx?|jsx?|py|go|rs|java|kt|cpp|cc|c|cs|rb|php|sql|sh|ya?ml|json|css|s?html|vue|swift)\b/i

const DOCUMENT_KEYWORDS = [
  '文档', 'word', 'docx', 'ppt', 'pptx', 'excel', 'xlsx', '报告', '合同', '润色',
  '改写', '排版', '幻灯片', '演示文稿', '写一份', '起草', '公文', '简历', '文案',
]
const DOCUMENT_EXT = /\.(docx?|pptx?|xlsx?|pdf|md|rtf)\b/i

const RESEARCH_KEYWORDS = [
  '调研', '搜集', '查一下', '查找资料', 'research', '搜索一下', '了解一下', '汇总信息',
  '竞品', '行业', '趋势报告', '背景资料', '资料整理', '查查看', '收集信息', '找一下',
]

const ANALYSIS_KEYWORDS = [
  '分析', '数据', '统计', 'csv', '表格', '趋势', '指标', '同比', '环比', '占比',
  '数据集', 'sql查询', '透视表', '可视化', '图表',
]

const CHAT_KEYWORDS = ['你好', 'hi', 'hello', '嗨', '谢谢', '在吗', '早上好', '晚安', '你是谁', '怎么样']

const HARD_KEYWORDS = [
  '复杂', '深入', '全面', '系统性', '从头到尾', '完整的', '详细的', '综合', '端到端',
  '架构', '重构整个', '彻底', '大规模', '多个模块', '全流程',
]
const EASY_KEYWORDS = ['简单', '快速', 'helloworld', '是什么', '翻译一下', '改个字', '小改动', '一句话']

function countMatches(haystack: string, keywords: string[]): number {
  return keywords.reduce((n, kw) => (haystack.includes(kw) ? n + 1 : n), 0)
}

/** The keywords that actually fired, kept so a habit can be fingerprinted on them. */
function matchedKeywords(haystack: string, keywords: string[]): string[] {
  return keywords.filter((kw) => haystack.includes(kw))
}

export function difficultyLabel(d: Difficulty): string {
  return d === 'high' ? '高' : d === 'low' ? '低' : '中'
}

function classifyDifficulty(prompt: string): Difficulty {
  const text = prompt.toLowerCase()
  const len = prompt.trim().length
  const numberedList = /(^|\n)\s*\d+[.、)]/m.test(prompt)

  const hard = countMatches(text, HARD_KEYWORDS) + (len > 300 ? 1 : 0) + (numberedList ? 1 : 0)
  const easy = countMatches(text, EASY_KEYWORDS) + (len < 30 ? 1 : 0)

  if (hard - easy >= 2) return 'high'
  if (easy - hard >= 1) return 'low'
  return 'medium'
}

interface HeuristicOutcome {
  type: TaskType
  difficulty: Difficulty
  rationale: string
  /** Low confidence signals it may be worth spending an LLM call to double-check. */
  confident: boolean
  /** Matched keywords for the WINNING type, plus any file-extension marker. */
  keywords: string[]
}

/** Keyword list per task type, so the winner's matches can be recovered. */
const KEYWORDS_BY_TYPE: Record<TaskType, string[]> = {
  code: CODE_KEYWORDS,
  document: DOCUMENT_KEYWORDS,
  research: RESEARCH_KEYWORDS,
  analysis: ANALYSIS_KEYWORDS,
  chat: CHAT_KEYWORDS,
  other: [],
}

/**
 * Zero-cost, zero-latency classifier: keyword + file-extension + length
 * signals only. This is the path taken for essentially every `@butler`
 * message — the LLM fallback below is opt-in and reserved for ambiguous cases.
 */
function classifyHeuristic(prompt: string): HeuristicOutcome {
  const text = prompt.toLowerCase()

  const scores: Record<TaskType, number> = {
    code: countMatches(text, CODE_KEYWORDS) + (CODE_EXT.test(prompt) ? 2 : 0),
    document: countMatches(text, DOCUMENT_KEYWORDS) + (DOCUMENT_EXT.test(prompt) ? 2 : 0),
    research: countMatches(text, RESEARCH_KEYWORDS),
    analysis: countMatches(text, ANALYSIS_KEYWORDS),
    chat: countMatches(text, CHAT_KEYWORDS) + (prompt.trim().length <= 12 ? 1 : 0),
    other: 0,
  }

  let bestType: TaskType = 'other'
  let bestScore = 0
  for (const t of Object.keys(scores) as TaskType[]) {
    const s = scores[t]
    if (s > bestScore) {
      bestScore = s
      bestType = t
    }
  }

  // Nothing matched: short prompts read as casual chat, everything else
  // falls into "other" rather than guessing a specific category.
  if (bestScore === 0) {
    bestType = prompt.trim().length <= 20 ? 'chat' : 'other'
  }

  const difficulty = classifyDifficulty(prompt)
  const matchedLabel = getTaskPolicy(bestType).label
  const confident = bestScore >= 1

  // The habit fingerprint is built from these. File-extension hits are folded in
  // as synthetic markers so 「改一下 方案.docx」and 「改一下 报告.docx」share a
  // signature while 「改一下 data.csv」does not.
  const keywords = matchedKeywords(text, KEYWORDS_BY_TYPE[bestType])
  if (bestType === 'code' && CODE_EXT.test(prompt)) keywords.push('#ext:code')
  if (bestType === 'document' && DOCUMENT_EXT.test(prompt)) keywords.push('#ext:doc')

  const rationale = confident
    ? `启发式判断：命中「${matchedLabel}」相关关键词（匹配度 ${bestScore}），提示词长度 ${prompt.length} 字，难度判定为「${difficultyLabel(difficulty)}」。`
    : `启发式未命中明显关键词，按提示词长度（${prompt.length} 字）归类为「${matchedLabel}」，难度判定为「${difficultyLabel(difficulty)}」。`

  return { type: bestType, difficulty, rationale, confident, keywords }
}

const VALID_TYPES: TaskType[] = DEFAULT_TASK_POLICIES.map((p) => p.type)
const VALID_DIFFICULTIES: Difficulty[] = ['low', 'medium', 'high']
const CLASSIFY_TIMEOUT_MS = 15_000

const CLASSIFY_SYSTEM_PROMPT = [
  'You are a task classifier for an internal routing system.',
  `Classify the user's request into exactly one type from: ${VALID_TYPES.join(', ')}.`,
  `Estimate its difficulty from: ${VALID_DIFFICULTIES.join(', ')}.`,
  'Respond with ONLY compact JSON, no markdown fences, no commentary, in exactly this shape:',
  '{"type":"<type>","difficulty":"<difficulty>","rationale":"<one short sentence, in Chinese>"}',
].join('\n')

/**
 * Cheapest enabled+keyed API provider/model pair, by local price-table
 * average — restricted to providers visible to `room` (global providers plus
 * any scoped to the room's own team, per `providerVisibleToRoom`). This is a
 * classification-only LLM call, not the task's own provider, so it must
 * never reach for another team's private key just because it happens to be
 * cheap (see providers/resolve.ts's `providerVisibleToRoom` doc comment).
 */
function pickCheapestApiProvider(
  db: Db,
  room: { teamId?: string } | null | undefined,
): { provider: StoredProvider; model: string } | null {
  let best: { provider: StoredProvider; model: string; avgPrice: number } | null = null
  for (const p of db.listProviders()) {
    if (!p.enabled || p.kind !== 'api' || !p.apiKey) continue
    if (!providerVisibleToRoom(p, room)) continue
    // No trustworthy default endpoint to guess for an openai-wire provider
    // with an empty base URL (e.g. an unfinished "custom" preset row).
    if (p.wire === 'openai' && !p.baseUrl) continue
    for (const model of p.models) {
      const price = lookupModelPrice(model)
      const avgPrice = price ? (price.inputPerMTok + price.outputPerMTok) / 2 : Number.POSITIVE_INFINITY
      if (!best || avgPrice < best.avgPrice) best = { provider: p, model, avgPrice }
    }
  }
  return best ? { provider: best.provider, model: best.model } : null
}

function extractJsonObject(text: string): unknown | null {
  const match = text.match(/\{[\s\S]*\}/)
  const raw = match?.[0]
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function callOpenAiClassify(
  provider: StoredProvider,
  model: string,
  prompt: string,
  signal: AbortSignal,
): Promise<string | null> {
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: CLASSIFY_SYSTEM_PROMPT },
        { role: 'user', content: prompt.slice(0, 4000) },
      ],
      temperature: 0,
      max_tokens: 200,
    }),
    signal,
  })
  if (!res.ok) return null
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> }
  return json.choices?.[0]?.message?.content ?? null
}

async function callAnthropicClassify(
  provider: StoredProvider,
  model: string,
  prompt: string,
  signal: AbortSignal,
): Promise<string | null> {
  const baseUrl = provider.baseUrl || 'https://api.anthropic.com'
  const res = await fetch(`${baseUrl}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': provider.apiKey ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 200,
      system: CLASSIFY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt.slice(0, 4000) }],
    }),
    signal,
  })
  if (!res.ok) return null
  const json = (await res.json()) as { content?: Array<{ type?: string; text?: string }> }
  return json.content?.find((b) => b.type === 'text')?.text ?? null
}

async function classifyWithCheapModel(
  db: Db,
  prompt: string,
  room: { teamId?: string } | null | undefined,
): Promise<{ type: TaskType; difficulty: Difficulty; rationale: string } | null> {
  const picked = pickCheapestApiProvider(db, room)
  if (!picked) return null
  const { provider, model } = picked

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CLASSIFY_TIMEOUT_MS)
  try {
    const raw =
      provider.wire === 'anthropic'
        ? await callAnthropicClassify(provider, model, prompt, controller.signal)
        : await callOpenAiClassify(provider, model, prompt, controller.signal)
    if (!raw) return null

    const parsed = extractJsonObject(raw) as { type?: unknown; difficulty?: unknown; rationale?: unknown } | null
    if (!parsed) return null

    const type = VALID_TYPES.includes(parsed.type as TaskType) ? (parsed.type as TaskType) : null
    const difficulty = VALID_DIFFICULTIES.includes(parsed.difficulty as Difficulty)
      ? (parsed.difficulty as Difficulty)
      : null
    if (!type || !difficulty) return null

    const llmRationale = typeof parsed.rationale === 'string' ? parsed.rationale.trim() : ''
    return {
      type,
      difficulty,
      rationale: llmRationale
        ? `LLM 分类（${provider.name}/${model}）：${llmRationale}`
        : `LLM 分类（${provider.name}/${model}）判定为「${getTaskPolicy(type).label}」，难度「${difficultyLabel(difficulty)}」。`,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Classifies a `@butler` prompt into a task type + difficulty. Always tries
 * the free heuristic first; only spends an LLM call when the heuristic is
 * unconfident AND `CREWMIND_BUTLER_LLM_CLASSIFY=1` is set AND a `db` handle
 * was given to look up a cheap provider with. Any failure (timeout, no
 * candidate provider, malformed JSON) degrades silently back to the
 * heuristic result — classification must never throw or hang the queue.
 *
 * `room` scopes the cheap-provider search to what this room may use (team
 * scope, see `providerVisibleToRoom`): a team's private API key must never
 * be spent classifying another team's — or no team's — room prompt.
 */
export async function classifyTask(
  prompt: string,
  db?: Db,
  room?: { teamId?: string } | null,
): Promise<Classification> {
  const heuristic = classifyHeuristic(prompt)
  const base: Classification = {
    type: heuristic.type,
    difficulty: heuristic.difficulty,
    rationale: heuristic.rationale,
    source: 'heuristic',
    keywords: heuristic.keywords,
  }

  const llmEnabled = process.env.CREWMIND_BUTLER_LLM_CLASSIFY === '1'
  if (heuristic.confident || !llmEnabled || !db) return base

  try {
    const llmResult = await classifyWithCheapModel(db, prompt, room)
    // The LLM may override type/difficulty, but the KEYWORDS stay the
    // heuristic's. The habit signature is looked up before this call is ever
    // made (see `signatureFor`), so a signature that depended on the LLM's
    // output could never be matched against the one used for the lookup.
    if (llmResult) return { ...llmResult, source: 'llm', keywords: heuristic.keywords }
  } catch (err) {
    console.warn('[butler] LLM classification failed, falling back to heuristic:', err)
  }
  return base
}

/**
 * The free, deterministic classification the habit lookup keys off.
 *
 * This is the "zero classification cost" half of the habit flow: it runs no
 * model, makes no network call and always produces the same answer for the same
 * prompt shape. `classifyTask` above may later refine the type with a paid
 * model, but the SIGNATURE never depends on that — otherwise a habit written on
 * an LLM-refined classification could never be found again by the cheap lookup.
 */
export function signatureFor(prompt: string): { signature: string; pattern: string } {
  const heuristic = classifyHeuristic(prompt)
  const input = {
    type: heuristic.type,
    difficulty: heuristic.difficulty,
    keywords: heuristic.keywords,
    promptLength: prompt.trim().length,
  }
  return {
    signature: taskSignature(input),
    pattern: describeSignature({ ...input, typeLabel: getTaskPolicy(heuristic.type).label }),
  }
}

// ===========================================================================
// Model selection
// ===========================================================================

export interface SelectResult {
  choice: ModelChoice
  reason: string
}

interface Candidate {
  provider: StoredProvider
  model: string
  features: ModelFeature[]
}

function featureLabel(f: ModelFeature): string {
  switch (f) {
    case 'reasoning-heavy':
      return '深度推理'
    case 'fast-cheap':
      return '响应快、成本低'
    case 'long-context':
      return '长上下文'
    case 'code-specialized':
      return '代码专精'
    case 'balanced':
      return '综合能力均衡'
  }
}

function costScore(c: Candidate): number {
  // Subscription (seat-based) providers have no per-call USD cost — treated
  // as cost-neutral with a small flat bonus rather than either extreme.
  if (c.provider.kind === 'subscription') return 1
  const price = lookupModelPrice(c.model)
  if (!price) return 0
  const avg = (price.inputPerMTok + price.outputPerMTok) / 2
  // Cheaper models get a bigger (capped) bonus; this only matters for
  // otherwise-tied candidates, not as the primary selection signal.
  return Math.max(0, 2 - avg / 10)
}

function buildReason(
  policy: TaskPolicy,
  difficulty: Difficulty,
  preferred: ModelFeature[],
  winner: Candidate,
): string {
  const matchedFeatures = preferred.filter((f) => winner.features.includes(f))
  const featureText =
    matchedFeatures.length > 0 ? `擅长${matchedFeatures.map(featureLabel).join('/')}` : '当前唯一可用的候选'
  const costText = winner.provider.kind === 'subscription' ? '订阅态无单次成本' : '单价可控'
  const head = `${policy.label}、难度${difficultyLabel(difficulty)} → ${winner.provider.name} / ${winner.model}`
  return `${head}：模型${featureText}，且该 provider ${costText}。`
}

/**
 * Builds the candidate pool (enabled + actually-usable providers/models),
 * scores each against the task policy, and returns the winner with a
 * human-readable reason. Returns null when there is nothing usable at all —
 * the caller is responsible for telling the room to configure a provider.
 *
 * ONE preference list drives the scoring: the task type's. There used to be a
 * second one merged in from the assigned role; roles are gone, so this is the
 * only routing axis left.
 */
export async function selectTarget(
  db: Db,
  room: Room | null | undefined,
  classification: Pick<Classification, 'type' | 'difficulty'>,
): Promise<SelectResult | null> {
  const policy = getTaskPolicy(classification.type)
  const preferred = [...policy.preferredFeatures]
  const candidates: Candidate[] = []

  for (const p of db.listProviders()) {
    if (!p.enabled) continue
    // Team scope (2026-08-22): the butler must never auto-route a task onto
    // another team's private provider — that would both leak the room's
    // prompt to a vendor account this room has no business using and bill
    // the wrong team. See providers/resolve.ts's providerVisibleToRoom.
    if (!providerVisibleToRoom(p, room)) continue
    if (p.kind === 'api') {
      if (!p.apiKey) continue // configured but unusable — not a real candidate
      for (const model of p.models) {
        candidates.push({ provider: p, model, features: inferModelFeatures(model) })
      }
    } else {
      const avail = await detectSubscriptionRuntime(p.runtime ?? 'claude-code')
      if (!avail.available) continue
      const models = p.models.length > 0 ? p.models : ['default']
      for (const model of models) {
        candidates.push({ provider: p, model, features: inferModelFeatures(model) })
      }
    }
  }

  if (candidates.length === 0) return null

  const ranked = [...candidates].sort((a, b) => {
    const scoreDiff =
      featureMatchScore(preferred, b.features, classification.difficulty) +
      costScore(b) -
      (featureMatchScore(preferred, a.features, classification.difficulty) + costScore(a))
    if (scoreDiff !== 0) return scoreDiff
    const costDiff = costScore(b) - costScore(a)
    if (costDiff !== 0) return costDiff
    const nameDiff = a.provider.name.localeCompare(b.provider.name)
    if (nameDiff !== 0) return nameDiff
    return a.model.localeCompare(b.model)
  })

  const winner = ranked[0]
  if (!winner) return null // unreachable given the length check above

  const choice: ModelChoice = {
    providerId: winner.provider.id,
    providerName: winner.provider.name,
    kind: winner.provider.kind,
    model: winner.model,
  }
  return { choice, reason: buildReason(policy, classification.difficulty, preferred, winner) }
}

// ===========================================================================
// The full decision: a TaskPlan
// ===========================================================================
//
// `TaskPlan` is the butler's complete answer to "what does this task need":
// model, provider, reasoning effort, skills, MCP servers. It is deliberately
// separate from "who runs it" — reuse-vs-hire is decided in agent/manager.ts,
// because that needs the room's live roster and this does not.
//
// Skills and MCP servers come from ../agents/capabilities.ts, which adapts to
// the skills registry another workstream is building. Until that lands both
// lists are empty and a plan is just model + effort, which is exactly the
// behaviour that shipped before.

export interface PlannedTask {
  plan: TaskPlan
  classification: Classification
  /** Human-readable routing explanation, folded into the `butler_plan` card. */
  reason: string
  skillNames: string[]
  mcpServerNames: string[]
}

/**
 * Derives a fresh plan. This is the EXPENSIVE path — it may spend an LLM
 * classification call and it walks every configured provider — which is exactly
 * why the caller checks the room's habits first.
 */
export async function planTask(db: Db, roomId: string, prompt: string): Promise<PlannedTask | null> {
  // An explicit room pin outranks the butler. Someone who went into the model
  // picker and chose a provider has stated a preference, and silently routing
  // around it makes that control a lie. Skills are still matched normally —
  // the pin is about which model, not about what the task may reach for.
  const room = db.getRoomById(roomId)
  const pinnedProvider = room?.providerId ? db.getProviderById(room.providerId) : null
  // Team scope (2026-08-22): a stale pin left visible to no team (its scope
  // moved out from under it — team deleted, room re-teamed) is treated like
  // any other missing pin and falls through to the butler's own candidate
  // pool below, same as `pinnedProvider` being null.
  const pinned =
    pinnedProvider?.enabled && room?.model && providerVisibleToRoom(pinnedProvider, room)
      ? { provider: pinnedProvider, model: room.model }
      : null

  let classification: Classification
  try {
    classification = await classifyTask(prompt, db, room)
  } catch (err) {
    console.error(`[butler] classification failed in room ${roomId}, falling back to defaults:`, err)
    classification = {
      type: 'other',
      difficulty: 'medium',
      rationale: '分类失败，按默认策略处理。',
      source: 'heuristic',
      keywords: [],
    }
  }

  const capabilities = await selectCapabilities(prompt)

  if (pinned) {
    const plan: TaskPlan = {
      model: pinned.model,
      providerId: pinned.provider.id,
      effort: effortForDifficulty(classification.difficulty),
      skillIds: capabilities.skillIds,
      mcpServerIds: capabilities.mcpServerIds,
    }
    return {
      plan,
      classification,
      reason: `本群已指定 ${pinned.provider.name} / ${pinned.model}，按指定执行`,
      skillNames: capabilities.skillNames,
      mcpServerNames: capabilities.mcpServerNames,
    }
  }

  const target = await selectTarget(db, room, classification)
  if (!target) return null

  const plan: TaskPlan = {
    model: target.choice.model,
    effort: effortForDifficulty(classification.difficulty),
    skillIds: capabilities.skillIds,
    mcpServerIds: capabilities.mcpServerIds,
  }
  if (target.choice.providerId) plan.providerId = target.choice.providerId

  return {
    plan,
    classification,
    reason: target.reason,
    skillNames: capabilities.skillNames,
    mcpServerNames: capabilities.mcpServerNames,
  }
}

// ===========================================================================
// Choice -> full task target
// ===========================================================================

/**
 * Resolves the butler's `ModelChoice` into a full `TaskTarget` the way
 * providers/resolve.ts's `resolveTaskTarget` would for a room's own pinned
 * selection. Duplicated in miniature here (rather than exported from
 * resolve.ts, which is off-limits for this change) because the butler picks
 * a provider per-request rather than reading it off the room row.
 */
export function targetFromChoice(db: Db, choice: ModelChoice, room?: Room | null): TaskTarget | null {
  return targetForProvider(db, choice.providerId, choice.model, room)
}

/**
 * Same resolution keyed by a raw provider id, which is the shape an
 * `agent_members` row stores. An agent pins its own (provider, model) at hire
 * time, so its tasks keep running on the vendor it was hired on even after the
 * room's default changes — otherwise its session id, which is namespaced by
 * runtime+provider, would stop resuming and the colleague would quietly lose
 * its memory.
 */
export function targetForProvider(
  db: Db,
  providerId: string,
  model?: string,
  /**
   * The room the task will run in. Required for the harness routing decision
   * (B1) — that one depends on `room.kind`, which a bare provider id cannot
   * tell you. Callers that omit it get the pre-harness behaviour, which is why
   * every call site inside manager.ts passes it: an agent pinned to DeepSeek in
   * a workbench must resolve to the SAME runtime here as it does in
   * resolveTaskTarget, or its session id (namespaced by runtime) stops
   * resuming and the colleague quietly loses its memory every turn.
   */
  room?: Room | null,
): TaskTarget | null {
  const stored = db.getProviderById(providerId)
  if (!stored || !stored.enabled) return null
  // Team scope (2026-08-22): a provider pinned to another team than `room`'s
  // is treated exactly like "missing" — every caller here already falls back
  // to the room default and warns (agent/manager.ts's targetForAgent /
  // applyPlanTarget), which is the correct behaviour for a colleague whose
  // pinned provider just left its scope (team deleted, room re-teamed, …).
  if (!providerVisibleToRoom(stored, room)) return null

  const runtimeName: RuntimeName = shouldUseHarness(room, stored)
    ? 'harness'
    : stored.kind === 'subscription' ? (stored.runtime === 'codex' ? 'codex' : 'claude') : stored.wire === 'openai' ? 'openai' : 'claude'

  const finalModel = model || stored.models[0] || (stored.kind === 'subscription' ? 'default' : '')

  const provider: ResolvedProvider = { id: stored.id, name: stored.name, kind: stored.kind, model: finalModel }
  if (stored.kind === 'api') {
    provider.wire = stored.wire
    provider.baseUrl = stored.baseUrl
    provider.apiKey = stored.apiKey
    // Same carry-through as providers/resolve.ts — see ResolvedProvider.
    if (stored.apiKeyUnreadable) provider.apiKeyUnreadable = true
  } else {
    provider.runtime = stored.runtime
  }

  return {
    runtimeName,
    provider,
    providerId: stored.id,
    model: finalModel || 'default',
    kind: stored.kind,
    sessionKeyPrefix: sessionKeyPrefix(runtimeName, stored.id),
  }
}
