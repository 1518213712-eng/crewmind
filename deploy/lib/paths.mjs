import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// deploy/lib/paths.mjs -> repo root is two levels up.
export const REPO_ROOT = path.resolve(__dirname, '..', '..')
export const DEPLOY_DIR = path.resolve(__dirname, '..')
export const RUN_DIR = path.join(DEPLOY_DIR, 'run')

export const ENV_PATH = path.join(REPO_ROOT, '.env')
export const ENV_EXAMPLE_PATH = path.join(REPO_ROOT, '.env.example')

export const ROOT_PKG_JSON = path.join(REPO_ROOT, 'package.json')
export const AGENT_BRIEF_PATH = path.join(REPO_ROOT, 'docs', 'AGENT_BRIEF.md')

export const SERVER_DIR = path.join(REPO_ROOT, 'apps', 'server')
export const WEB_DIR = path.join(REPO_ROOT, 'apps', 'web')
export const WEB_DIST = path.join(WEB_DIR, 'dist')

export const NODE_MODULES_BIN = path.join(REPO_ROOT, 'node_modules', '.bin')
export const TSX_BIN = path.join(NODE_MODULES_BIN, process.platform === 'win32' ? 'tsx.cmd' : 'tsx')
export const VITE_BIN = path.join(NODE_MODULES_BIN, process.platform === 'win32' ? 'vite.cmd' : 'vite')

export const SERVER_PID = path.join(RUN_DIR, 'server.pid')
export const SERVER_LOG = path.join(RUN_DIR, 'server.log')
export const WEB_PID = path.join(RUN_DIR, 'web.pid')
export const WEB_LOG = path.join(RUN_DIR, 'web.log')
export const DEPLOY_LOG = path.join(RUN_DIR, 'deploy.log')

export const TUNNEL_SCRIPT = path.join(REPO_ROOT, 'scripts', 'tunnel.sh')
export const TUNNEL_PID = path.join(RUN_DIR, 'tunnel.pid')
export const TUNNEL_LOG = path.join(RUN_DIR, 'tunnel.log')

// --- 正式域名（Cloudflare named tunnel）---------------------------------------
// 不像上面的 quick tunnel，这条隧道不是总控台专属起的：多半是用户自己在终端
// 里 `cloudflared tunnel run <name>` 起的（见 docs/PUBLISH.md「日常运维」）。
// pid 文件只记录"总控台自己按按钮启动的那一次"，游离进程靠 pgrep 找，
// 详见 runtime.mjs 的 namedTunnelProcessSummary()。
export const NAMED_TUNNEL_PID = path.join(RUN_DIR, 'named-tunnel.pid')
export const NAMED_TUNNEL_LOG = path.join(RUN_DIR, 'named-tunnel.log')

// --- 更新与发布 -------------------------------------------------------------
//
// The test-build preview is a SECOND vite preview process that has to coexist
// with the production one (WEB_PID/WEB_LOG above) without either one stepping
// on the other: different port, different pid file, different log file. Never
// reuse WEB_PID here — stopping the test build must not kill production.
export const PREVIEW_PID = path.join(RUN_DIR, 'preview-web.pid')
export const PREVIEW_LOG = path.join(RUN_DIR, 'preview-web.log')
export const PREVIEW_DEFAULT_PORT = 4180

/** Where the 开场白 (AGENT_BRIEF + 需求) files handed to agent CLIs are written. */
export const AGENT_BRIEF_RUN_DIR = RUN_DIR

// Release bookkeeping: candidate builds + what has actually been published.
// Local operational state, not source — gitignored (see root .gitignore).
export const RELEASES_DIR = path.join(DEPLOY_DIR, 'releases')
export const CANDIDATES_JSON = path.join(RELEASES_DIR, 'candidates.json')
export const RELEASE_PREFS_JSON = path.join(RELEASES_DIR, 'prefs.json')
