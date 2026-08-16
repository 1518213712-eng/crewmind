// Environment checks shown as a checklist in the console. Each check
// returns {id, label, status: 'ok'|'warn'|'fail', detail, fix?}.
import { execFile } from 'node:child_process'
import {
  isMac,
  commandExists,
  dockerRunning,
  dockerVersion,
  dockerComposeAvailable,
  dockerInstallHint,
  dockerStartHint,
  nodeInstallHint,
  sofficeInstallHint,
  findSofficeBin,
} from './platform.mjs'
import { httpGetJson } from './proc.mjs'

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000 }, (err, stdout) => {
      resolve({ ok: !err, stdout: String(stdout || '').trim() })
    })
  })
}

async function checkNode() {
  const major = Number(process.versions.node.split('.')[0])
  if (major >= 20) {
    return { id: 'node', label: 'Node.js', status: 'ok', detail: `v${process.versions.node}` }
  }
  return {
    id: 'node',
    label: 'Node.js',
    status: 'fail',
    detail: `v${process.versions.node}（需要 >= 20）`,
    fix: nodeInstallHint(),
  }
}

async function checkNpm() {
  const r = await run('npm', ['--version'])
  if (r.ok) return { id: 'npm', label: 'npm', status: 'ok', detail: `v${r.stdout}` }
  return { id: 'npm', label: 'npm', status: 'fail', detail: '未找到 npm', fix: nodeInstallHint() }
}

async function checkDocker() {
  const has = await commandExists('docker')
  if (!has) {
    return { id: 'docker', label: 'Docker', status: 'warn', detail: '未安装（文档在线编辑/沙箱转换将不可用，可跳过）', fix: dockerInstallHint() }
  }
  const running = await dockerRunning()
  const version = await dockerVersion()
  if (!running) {
    return {
      id: 'docker',
      label: 'Docker',
      status: 'warn',
      detail: `已安装 (${version ?? '未知版本'})，但守护进程未运行`,
      fix: isMac
        ? dockerStartHint() + '（若从未安装过 Colima：brew install colima docker docker-compose）'
        : dockerStartHint(),
    }
  }
  const composeOk = await dockerComposeAvailable()
  if (!composeOk) {
    return {
      id: 'docker',
      label: 'Docker',
      status: 'warn',
      detail: `${version} 运行中，但 docker compose 插件不可用`,
      fix: isMac ? 'brew install docker-compose' : 'sudo apt install -y docker-compose-plugin',
    }
  }
  return { id: 'docker', label: 'Docker', status: 'ok', detail: `${version}，daemon 运行中，compose 可用` }
}

async function checkDocPreview() {
  // Prefer Gotenberg (container) if it's already reachable; otherwise fall
  // back to a local soffice binary; otherwise this degrades gracefully at
  // runtime (converter.ts handles both being absent).
  const gotenberg = await httpGetJson('http://127.0.0.1:3000/health', { timeoutMs: 1500 })
  if (gotenberg.ok) {
    return { id: 'docpreview', label: '文档预览 (Gotenberg/soffice)', status: 'ok', detail: 'Gotenberg 容器已就绪 (http://localhost:3000)' }
  }
  const soffice = findSofficeBin() || (await commandExists('soffice') ? 'soffice' : null)
  if (soffice) {
    return { id: 'docpreview', label: '文档预览 (Gotenberg/soffice)', status: 'ok', detail: `本机 LibreOffice 可用 (${soffice})` }
  }
  return {
    id: 'docpreview',
    label: '文档预览 (Gotenberg/soffice)',
    status: 'warn',
    detail: '未找到 Gotenberg 容器，也未找到本机 LibreOffice —— 文档预览/转换将不可用',
    fix: `一键部署会尝试 docker compose up -d gotenberg；也可以 ${sofficeInstallHint()}`,
  }
}

export const ALL_CHECKS = [checkNode, checkNpm, checkDocker, checkDocPreview]

export async function runAllChecks(onResult) {
  const results = []
  for (const check of ALL_CHECKS) {
    const result = await check()
    results.push(result)
    onResult?.(result)
  }
  return results
}
