import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// deploy/lib/paths.mjs -> repo root is two levels up.
export const REPO_ROOT = path.resolve(__dirname, '..', '..')
export const DEPLOY_DIR = path.resolve(__dirname, '..')
export const RUN_DIR = path.join(DEPLOY_DIR, 'run')

export const ENV_PATH = path.join(REPO_ROOT, '.env')
export const ENV_EXAMPLE_PATH = path.join(REPO_ROOT, '.env.example')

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
