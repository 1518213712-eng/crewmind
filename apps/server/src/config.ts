import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

// apps/server/src/config.ts -> repo root is three levels up.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..')

// Load the root .env (if present). Never throws when the file is missing.
dotenv.config({ path: path.join(repoRoot, '.env') })

/** Parses a non-negative integer env var, falling back on anything unparseable. */
function intEnv(name: string, fallback: number, min: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
    console.warn(`[config] ${name}="${raw}" is not a valid integer >= ${min}; using ${fallback}`)
    return fallback
  }
  return parsed
}

/** Parses a fractional env var constrained to [min, max]. */
function ratioEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    console.warn(`[config] ${name}="${raw}" is not a number in [${min}, ${max}]; using ${fallback}`)
    return fallback
  }
  return parsed
}

/** Parses a boolean env var. Accepts 1/0, true/false, yes/no, on/off (any case). */
function boolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = raw.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  console.warn(`[config] ${name}="${raw}" is not a valid boolean; using ${fallback}`)
  return fallback
}

/**
 * Reads a URL env var and strips trailing slashes, so callers can always build
 * `${base}/path` without producing a double slash (which some proxies and the
 * OnlyOffice document server treat as a different route).
 */
function trimmedUrlEnv(name: string): string | undefined {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  return raw.trim().replace(/\/+$/, '')
}

export const config = {
  port: Number(process.env.PORT) || 8787,
  dbPath: path.resolve(process.cwd(), process.env.CREWMIND_DB_PATH || './crewmind.db'),
  workspacesDir: path.resolve(process.cwd(), process.env.CREWMIND_WORKSPACES_DIR || '../../workspaces'),
  model: process.env.CREWMIND_MODEL || undefined,
  // NOTE: deliberately NOT mirrored here — the master key for credential
  // encryption (CREWMIND_SECRET_KEY) is read only by crypto/secrets.ts, which
  // also generates and persists it on first boot. Keeping it out of this
  // exported object means it cannot be swept into a config dump, a health
  // response or a log line by accident.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL,
  // Which agent runtime to run room tasks with. 'claude' = Claude Agent SDK
  // (API key / gateway); 'codex' = local Codex CLI using the machine's
  // ChatGPT subscription login (no API key needed).
  runtime: (process.env.CREWMIND_RUNTIME as 'claude' | 'codex') || 'claude',
  // Provider used by rooms that haven't picked one. Unset (the default) falls
  // back to the legacy CREWMIND_RUNTIME behavior above, so an existing .env
  // keeps working untouched.
  defaultProviderId: process.env.CREWMIND_DEFAULT_PROVIDER_ID || undefined,
  codexBin: process.env.CREWMIND_CODEX_BIN || '/Applications/Codex.app/Contents/Resources/codex',
  // Model for the codex runtime. Kept separate from CREWMIND_MODEL because the
  // two runtimes take different model names; leave unset for the CLI default.
  codexModel: process.env.CREWMIND_CODEX_MODEL || undefined,

  // --- parallel tasks -------------------------------------------------------
  // SERVER-WIDE ceiling on concurrently running agent turns.
  //
  // This used to be a per-room cap, and it changed meaning when agents became
  // hired colleagues: how much work a room can do in parallel is now decided by
  // how many agents it hired, not by a number in this file. Each agent runs one
  // task at a time (like a person), so the room's real parallelism is its
  // headcount. What remains here is a machine-protection valve — ten agents
  // across three rooms must not be able to fork ten model processes at once —
  // and it applies across every room together. Tasks over the ceiling queue and
  // are admitted, oldest first, as slots free.
  maxParallelTasks: intEnv('CREWMIND_MAX_PARALLEL_TASKS', 3, 1),
  // How many entries of the room's shared memory are injected into each new
  // task. This is the "what have my colleagues been doing" digest, not a
  // transcript — see agents/memory.ts. 0 disables the injection.
  roomMemoryEntries: intEnv('CREWMIND_ROOM_MEMORY_ENTRIES', 15, 0),
  // Share of an agent's estimated context window that triggers
  // `agent_context_warning` (the "compact or retire me" hint). The estimate is
  // deliberately rough (agents/contextLimits.ts), so this sits well below 1.
  contextWarnRatio: ratioEnv('CREWMIND_CONTEXT_WARN_RATIO', 0.8, 0, 1),
  // How many recent main-flow chat messages are injected as background context
  // when an `@agent` mention opens a new task. 0 disables the injection.
  chatContextMessages: intEnv('CREWMIND_CHAT_CONTEXT_MESSAGES', 20, 0),
  // How long a `conflict_prompt` waits for a human answer before defaulting to
  // 'queue'. Configurable mainly so tests don't have to wait 15 real seconds.
  conflictTimeoutMs: intEnv('CREWMIND_CONFLICT_TIMEOUT_MS', 15_000, 0),
  // How long a `capability_prompt` (管家询问式能力加载) waits for the asked
  // user before resolving as declined. Longer than the conflict prompt's 15s on
  // purpose: enabling a pack is a room-wide setting change, worth a moment's
  // thought, and the task is NOT blocked on the answer — it already runs
  // without the pack. 0 = never expires (answer or nothing).
  capabilityPromptTimeoutMs: intEnv('CREWMIND_CAPABILITY_PROMPT_TIMEOUT_MS', 30_000, 0),

  // --- the butler's routing habits -----------------------------------------
  // How long a remembered routing decision stays applicable, in DAYS. After
  // this the habit stops matching and the next task of that shape re-derives a
  // plan (and refreshes the row). The row is never deleted — it stays readable
  // in the habits panel. 0 = habits never go stale.
  //
  // Habits a HUMAN pinned ignore this entirely: a pinned row is a standing
  // instruction, not a cached observation, and silently expiring one would make
  // the setting untrustworthy.
  habitTtlMs: intEnv('CREWMIND_HABIT_TTL_DAYS', 30, 0) * 24 * 60 * 60 * 1000,
  // How full a colleague's context may be (0–1) and still be handed new work
  // instead of the butler hiring somebody. Sits just under
  // CREWMIND_CONTEXT_WARN_RATIO on purpose: by the time an agent is warning
  // about its context, new work should be going to a fresh colleague rather
  // than making the problem worse.
  agentReuseMaxContext: ratioEnv('CREWMIND_AGENT_REUSE_MAX_CONTEXT', 0.75, 0, 1),

  // --- scheduled work -------------------------------------------------------
  // How often the scheduler scans for due standing instructions. 30s is a
  // deliberate compromise: cron's own resolution is one minute, so anything
  // faster buys nothing, and anything slower would let a minute-granular
  // schedule drift past its slot. The scan is one indexed SELECT.
  scheduleTickMs: intEnv('CREWMIND_SCHEDULE_TICK_MS', 30_000, 1_000),
  // Time zone assumed when a schedule is created without one. Defaults to the
  // SERVER's zone, which is the right guess for a self-hosted team box; a
  // distributed team should send `timezone` explicitly per schedule.
  defaultTimezone:
    process.env.CREWMIND_TIMEZONE ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'UTC',

  // --- team knowledge -------------------------------------------------------
  // Whether the room's CREWMIND.md is prepended to every NEW task's prompt.
  // COST NOTE: this is re-sent (uncached) on every new task in the room, so a
  // 64KB document costs roughly 16-20k input tokens PER TASK. Teams that keep
  // a large document and run many small tasks may want this off; the knowledge
  // file stays readable by the agent either way, since it lives in the
  // workspace the agent already has access to.
  injectKnowledge: boolEnv('CREWMIND_INJECT_KNOWLEDGE', true),

  // --- shared folder: in-browser editing (OnlyOffice) -----------------------
  // All three must be set for editing to work; any one missing degrades the
  // feature gracefully (files still list as `editable`, but POST /files/editor
  // answers 503 with the reason, and the client shows "编辑器未配置").
  //
  // Where the document server lives, as reachable from THIS process and from
  // the user's browser (the browser loads its api.js from here).
  onlyofficeUrl: trimmedUrlEnv('CREWMIND_ONLYOFFICE_URL'),
  // Shared secret. The document server signs its callbacks with it and refuses
  // editor configs that aren't signed with it. Must equal JWT_SECRET in the
  // onlyoffice service (see docker-compose.yml).
  onlyofficeJwtSecret: process.env.CREWMIND_ONLYOFFICE_JWT_SECRET || undefined,
  // Where the document server can reach US. NOT localhost when the document
  // server runs in a container — on Docker Desktop this is normally
  // http://host.docker.internal:8787.
  publicUrl: trimmedUrlEnv('CREWMIND_PUBLIC_URL'),

  // --- shared folder: edit locks -------------------------------------------
  // How long one `POST /files/lock` heartbeat keeps a file locked. Short by
  // design: it is the window in which a crashed browser can still block an
  // agent, so it is a timeout, not a lease anybody should rely on.
  fileLockTtlMs: intEnv('CREWMIND_FILE_LOCK_TTL_MS', 60_000, 1_000),
  // How long a task waits for a human to finish editing a file its instruction
  // names before running anyway. 0 disables waiting entirely.
  fileLockWaitMs: intEnv('CREWMIND_FILE_LOCK_WAIT_MS', 5 * 60_000, 0),

  repoRoot,
}

/** True when every piece of OnlyOffice configuration is present. */
export function onlyofficeConfigured(): boolean {
  return Boolean(config.onlyofficeUrl && config.onlyofficeJwtSecret && config.publicUrl)
}

/** Names the missing OnlyOffice settings, for the 503 body and the boot log. */
export function missingOnlyofficeSettings(): string[] {
  const missing: string[] = []
  if (!config.onlyofficeUrl) missing.push('CREWMIND_ONLYOFFICE_URL')
  if (!config.onlyofficeJwtSecret) missing.push('CREWMIND_ONLYOFFICE_JWT_SECRET')
  if (!config.publicUrl) missing.push('CREWMIND_PUBLIC_URL')
  return missing
}
