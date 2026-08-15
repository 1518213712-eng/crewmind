import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

// apps/server/src/config.ts -> repo root is three levels up.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..')

// Load the root .env (if present). Never throws when the file is missing.
dotenv.config({ path: path.join(repoRoot, '.env') })

export const config = {
  port: Number(process.env.PORT) || 8787,
  dbPath: path.resolve(process.cwd(), process.env.CREWMIND_DB_PATH || './crewmind.db'),
  workspacesDir: path.resolve(process.cwd(), process.env.CREWMIND_WORKSPACES_DIR || '../../workspaces'),
  model: process.env.CREWMIND_MODEL || undefined,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL,
  // Which agent runtime to run room tasks with. 'claude' = Claude Agent SDK
  // (API key / gateway); 'codex' = local Codex CLI using the machine's
  // ChatGPT subscription login (no API key needed).
  runtime: (process.env.CREWMIND_RUNTIME as 'claude' | 'codex') || 'claude',
  codexBin: process.env.CREWMIND_CODEX_BIN || '/Applications/Codex.app/Contents/Resources/codex',
  // Model for the codex runtime. Kept separate from CREWMIND_MODEL because the
  // two runtimes take different model names; leave unset for the CLI default.
  codexModel: process.env.CREWMIND_CODEX_MODEL || undefined,
  repoRoot,
}
