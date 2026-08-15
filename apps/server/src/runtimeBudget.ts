// Single-task cost guardrail, shared by every agent runtime.
//
// Budget overrun today is a *post-hoc* warning (whatever dashboard/alerting
// exists notices after the fact). A single task has no hard ceiling — an
// agent stuck in a tool-call loop can burn real money before the 10-minute
// task timeout ever trips. This module is that ceiling: cheap insurance, not
// a billing system.
//
// Deliberately reads `process.env` directly instead of importing
// `../config` (config.ts is owned by a different concurrent change and must
// not be touched here). Style mirrors config.ts's own env parsing. dotenv is
// loaded as a side effect of importing config.ts, which every runtime module
// already does (and does so before importing this module), so by the time
// any runtime actually calls into this file at request time, process.env is
// fully populated. The one case this doesn't cover is a standalone script
// that imports runtimeBudget.ts without ever loading config.ts first — fine
// for this file's purpose, not fine to rely on in a test that cares about a
// custom CREWMIND_TASK_BUDGET_USD (load dotenv yourself in that case).

/**
 * Reads CREWMIND_TASK_BUDGET_USD. Default 2.0 USD per task. Setting it to 0
 * or a negative number disables the guardrail entirely (`null`).
 */
function readTaskBudgetUsd(): number | null {
  const raw = process.env.CREWMIND_TASK_BUDGET_USD
  if (raw === undefined || raw.trim() === '') return 2.0

  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    console.warn(`[runtimeBudget] CREWMIND_TASK_BUDGET_USD="${raw}" is not a valid number; using default 2.0`)
    return 2.0
  }

  return parsed > 0 ? parsed : null
}

/**
 * The default per-task USD budget, resolved once at module load.
 * `null` means "no limit". A runtime should prefer `params.budgetUsd` when
 * the caller supplied one (including an explicit `null` to opt out), and
 * fall back to this value otherwise.
 */
export const taskBudgetUsd: number | null = readTaskBudgetUsd()

/**
 * User-facing (Chinese) message for a task stopped by the cost guardrail.
 * `spentUsd` is the best estimate of what the task had spent (or was about
 * to spend) when it was cut off; `limitUsd` is the budget it crossed.
 */
export function budgetExceededMessage(spentUsd: number, limitUsd: number): string {
  return (
    `任务已因达到单次成本上限而停止（预计花费 $${spentUsd.toFixed(2)}，` +
    `上限 $${limitUsd.toFixed(2)}）。如需调整，请在 .env 中设置 ` +
    `CREWMIND_TASK_BUDGET_USD（设为 0 可关闭该限制）。`
  )
}
