// Mac/Linux differences, isolated in one place so the rest of the console
// doesn't need `process.platform` checks scattered around it.
import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'

export const isMac = process.platform === 'darwin'
export const isLinux = process.platform === 'linux'

/** Opens a URL in the user's default browser. Best-effort; never throws. */
export function openBrowser(url) {
  try {
    if (isMac) {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref()
    } else if (isLinux) {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref()
    } else {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref()
    }
  } catch {
    // Not fatal — the console prints the URL too, so the user can click/copy it.
  }
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}

export async function commandExists(cmd) {
  const probe = isMac || isLinux ? 'which' : 'where'
  const r = await run(probe, [cmd])
  return r.ok
}

/** node/npm install guidance, tailored per OS. */
export function nodeInstallHint() {
  if (isMac) return '安装 Node.js 20+：brew install node   （或去 https://nodejs.org 下载 LTS 安装包）'
  if (isLinux) return '安装 Node.js 20+：参考 https://github.com/nodesource/distributions 添加源后 sudo apt install -y nodejs   （或用 nvm：https://github.com/nvm-sh/nvm）'
  return '请从 https://nodejs.org 安装 Node.js 20+'
}

export function dockerInstallHint() {
  if (isMac) return '安装 Docker：brew install --cask docker   （Docker Desktop）或 brew install colima docker docker-compose   （更轻量，命令行）'
  if (isLinux) return '安装 Docker：curl -fsSL https://get.docker.com | sh   然后 sudo usermod -aG docker $USER 并重新登录；再装 compose 插件：sudo apt install -y docker-compose-plugin'
  return '请参考 https://docs.docker.com/get-docker/ 安装 Docker'
}

export function dockerStartHint() {
  if (isMac) return 'Docker 未运行：colima start   （若用 Colima）或打开 Docker Desktop 应用'
  if (isLinux) return 'Docker 未运行：sudo systemctl start docker'
  return '请启动 Docker 守护进程'
}

export function sofficeInstallHint() {
  if (isMac) return '安装 LibreOffice（文档预览用）：brew install --cask libreoffice'
  if (isLinux) return '安装 LibreOffice（文档预览用）：sudo apt install -y libreoffice'
  return '请安装 LibreOffice 以支持文档预览'
}

/** True when a docker daemon actually answers (not just the CLI existing). */
export async function dockerRunning() {
  const r = await run('docker', ['info'], { timeout: 4000 })
  return r.ok
}

export async function dockerVersion() {
  const r = await run('docker', ['--version'])
  return r.ok ? r.stdout.trim() : null
}

export async function dockerComposeAvailable() {
  const r = await run('docker', ['compose', 'version'])
  return r.ok
}

/** Common LibreOffice binary locations this script knows to try beyond PATH. */
export function sofficeCandidates() {
  const candidates = []
  if (isMac) candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice')
  if (isLinux) candidates.push('/usr/bin/soffice', '/usr/bin/libreoffice')
  return candidates
}

export function findSofficeBin() {
  for (const c of sofficeCandidates()) {
    if (existsSync(c)) return c
  }
  return null
}

export function homeDir() {
  return os.homedir()
}
