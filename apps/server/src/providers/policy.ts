// Butler routing policy — a plain, admin-readable rule table, NOT a learned
// router. This is a deliberate design choice (see ARCHITECTURE.md / butler
// design notes): task-type -> preferred model *features*, plus a cheap
// keyword heuristic that maps a model name to those features. Cost/budget
// only arbitrates ties. No usage history feeds back into this table.
//
// Exported as data (not hidden inside functions) so it can move into an
// admin-editable config file later without changing the shape callers rely on.
//
// SCOPE NOTE: this file used to carry a SECOND scoring axis — which built-in
// ROLE a task type belonged to (`BUILTIN_ROLE_AFFINITY`, `mergePreferredFeatures`).
// Roles were removed as a product concept (see ../roles/principles.ts), so what
// is left here is only "task type / difficulty -> model features". There is no
// persona scoring anywhere in the system now, and nothing should re-add one:
// what varies per task is the RESOURCES it needs, not who does it.

/** What the butler is being asked to do. Keep this list short and mutually exclusive. */
export type TaskType = 'code' | 'document' | 'research' | 'analysis' | 'chat' | 'other'

export type Difficulty = 'low' | 'medium' | 'high'

/**
 * Coarse capability tags inferred from a model's *name* (never from a live
 * benchmark) — cheap, zero-latency, good enough for routing between "which
 * of my configured models fits this job" rather than picking the objectively
 * best model in the world.
 */
export type ModelFeature = 'reasoning-heavy' | 'fast-cheap' | 'long-context' | 'code-specialized' | 'balanced'

/** Every valid ModelFeature, for validating admin-supplied role definitions. */
export const MODEL_FEATURES: readonly ModelFeature[] = [
  'reasoning-heavy',
  'fast-cheap',
  'long-context',
  'code-specialized',
  'balanced',
]

export interface TaskPolicy {
  type: TaskType
  label: string
  /** In priority order — the first match scores highest. */
  preferredFeatures: ModelFeature[]
  description: string
}

/**
 * The default policy table. Order of `preferredFeatures` matters: earlier
 * entries are weighted higher in selectTarget's scoring. Admin-tunable in
 * spirit — this is intentionally a flat array of plain objects rather than
 * logic, so it can be dumped to / loaded from JSON later.
 */
export const DEFAULT_TASK_POLICIES: TaskPolicy[] = [
  {
    type: 'code',
    label: '代码任务',
    preferredFeatures: ['code-specialized', 'reasoning-heavy', 'balanced'],
    description: '写代码、改代码、调试、跑测试——优先选代码专精模型，其次是推理能力强的通用模型。',
  },
  {
    type: 'document',
    label: '文档任务',
    preferredFeatures: ['long-context', 'reasoning-heavy', 'balanced'],
    description: '改写/生成 office 文档——优先长上下文（整篇文档能塞进去），其次是文字表达强的模型。',
  },
  {
    type: 'research',
    label: '调研任务',
    preferredFeatures: ['reasoning-heavy', 'long-context', 'balanced'],
    description: '调研/搜集信息——需要综合大量信息并给出有条理的结论，优先推理能力强的模型。',
  },
  {
    type: 'analysis',
    label: '分析任务',
    preferredFeatures: ['reasoning-heavy', 'code-specialized', 'balanced'],
    description: '数据/表格分析——需要严谨推理，代码专精模型跑得动计算也算加分。',
  },
  {
    type: 'chat',
    label: '简单问答',
    preferredFeatures: ['fast-cheap', 'balanced'],
    description: '简单问答/闲聊——不需要重型模型，优先快且便宜的模型，省钱省时间。',
  },
  {
    type: 'other',
    label: '其他任务',
    preferredFeatures: ['balanced', 'reasoning-heavy'],
    description: '未能归类的任务——走均衡模型，不做极端选择。',
  },
]

export function getTaskPolicy(type: TaskType): TaskPolicy {
  const found = DEFAULT_TASK_POLICIES.find((p) => p.type === type)
  // DEFAULT_TASK_POLICIES always covers every TaskType; this fallback exists
  // only to satisfy the type checker (noUncheckedIndexedAccess-adjacent
  // paranoia) and guard against the table being hand-edited down to fewer
  // entries in the future.
  return found ?? { type, label: type, preferredFeatures: ['balanced'], description: '' }
}

/**
 * Reasoning effort for a difficulty bucket, for providers that expose the knob.
 * Part of the butler's `TaskPlan`: with roles gone, effort is one of the few
 * remaining dials that genuinely varies per task.
 */
export function effortForDifficulty(difficulty: Difficulty): 'low' | 'medium' | 'high' {
  return difficulty
}

/**
 * Scores how well a candidate model's feature tags match a preference list.
 * Earlier entries in `preferred` are worth more, and difficulty nudges the
 * extremes.
 */
export function featureMatchScore(
  preferred: readonly ModelFeature[],
  candidate: readonly ModelFeature[],
  difficulty?: Difficulty,
): number {
  let score = 0
  preferred.forEach((f, i) => {
    if (candidate.includes(f)) score += (preferred.length - i) * 3
  })
  if (difficulty === 'high' && candidate.includes('reasoning-heavy')) score += 4
  if (difficulty === 'low' && candidate.includes('fast-cheap')) score += 4
  return score
}

/**
 * Keyword heuristics used to infer a model's feature set from its name.
 * Order matters within each list only for readability; matching is
 * "any keyword present", case-insensitive, on the raw model id (including
 * any vendor namespace prefix like "anthropic/claude-...").
 */
const FAST_CHEAP_KEYWORDS = ['haiku', 'mini', 'flash', 'nano', 'turbo', 'lite', 'air', 'small']
const REASONING_HEAVY_KEYWORDS = [
  'opus',
  'gpt-5.1',
  'gpt-5-pro',
  'o3',
  'reasoner',
  'reasoning',
  'thinking',
  'glm-4.6',
  'qwen3-max',
  'deepseek-reasoner',
  'gemini-2.5-pro',
]
const CODE_SPECIALIZED_KEYWORDS = ['codex', 'coder', 'code']
const LONG_CONTEXT_KEYWORDS = ['128k', '200k', '1m', 'long', 'kimi', 'moonshot']

/**
 * Maps a model name to the feature tags it plausibly has. A model can carry
 * multiple tags (e.g. "gpt-5.1-mini" is both fast-cheap AND, by virtue of the
 * "-mini" suffix, explicitly NOT reasoning-heavy — mini/haiku/flash always
 * win over a same-family reasoning keyword so cheap variants aren't
 * misclassified as heavy). Falls back to ['balanced'] when nothing matches.
 */
export function inferModelFeatures(model: string | undefined | null): ModelFeature[] {
  if (!model) return ['balanced']
  const id = model.trim().toLowerCase()
  const features: ModelFeature[] = []

  const isFastCheap = FAST_CHEAP_KEYWORDS.some((k) => id.includes(k))
  if (isFastCheap) features.push('fast-cheap')

  // A "-mini"/"-flash"/haiku suffix on an otherwise-reasoning-flagged family
  // name (e.g. "gpt-5.1-mini") means the cheap variant, not the heavy one.
  if (!isFastCheap && REASONING_HEAVY_KEYWORDS.some((k) => id.includes(k))) {
    features.push('reasoning-heavy')
  }

  if (CODE_SPECIALIZED_KEYWORDS.some((k) => id.includes(k))) features.push('code-specialized')
  if (LONG_CONTEXT_KEYWORDS.some((k) => id.includes(k))) features.push('long-context')

  if (features.length === 0) features.push('balanced')
  return features
}
