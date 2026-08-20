import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

import fs from 'node:fs'

// 版本门禁（protocol.ts「Announcements & client version policy」）：web 客户端
// 的版本在构建时注入，运行时与 GET /api/version-policy 自比。版本号唯一的
// 权威是根 package.json 的 version —— 发版就改那一个数字。
function appVersionFromRootPkg(): string {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')
    const version = (JSON.parse(raw) as { version?: string }).version
    return typeof version === 'string' && version.length > 0 ? version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const appVersion = appVersionFromRootPkg()

// public/ 是原样拷贝，define 注入不到 public/sw.js 里 —— 构建收尾时把
// dist/sw.js 的 '__APP_VERSION__' 占位符替换掉。SW 的字节因此每次发版必变，
// 浏览器才会触发「新 SW waiting → 提示刷新」的更新流程。
function stampServiceWorker(): Plugin {
  return {
    name: 'crewmind-stamp-sw',
    apply: 'build',
    closeBundle() {
      const swPath = path.resolve(__dirname, 'dist/sw.js')
      try {
        const src = fs.readFileSync(swPath, 'utf8')
        fs.writeFileSync(swPath, src.replaceAll('__APP_VERSION__', appVersion))
      } catch {
        // dist/sw.js 不在（比如某天 sw 被移除了）就安静跳过，不拦 build。
      }
    },
  }
}

// Hostnames the dev server will answer to besides localhost. Needed when the
// app is reached through a tunnel: Vite rejects unknown Host headers by
// default, which surfaces as a bare 403 rather than an obvious error.
//
// Read straight from the repo-root .env: Vite only exposes VITE_-prefixed vars
// to the app, and never loads .env into process.env for this config file, so
// `process.env.CREWMIND_ALLOWED_HOSTS` would always be empty here.
function allowedHostsFromEnvFile(): string[] {
  const fromProcess = process.env.CREWMIND_ALLOWED_HOSTS
  if (fromProcess) return fromProcess.split(',').map((h) => h.trim()).filter(Boolean)
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8')
    const line = raw.split('\n').find((l) => l.startsWith('CREWMIND_ALLOWED_HOSTS='))
    if (!line) return []
    return line.slice('CREWMIND_ALLOWED_HOSTS='.length).split(',').map((h) => h.trim()).filter(Boolean)
  } catch {
    return []
  }
}

// 任何 trycloudflare 快速隧道域名一律放行（前缀点=Vite 的后缀通配写法）：
// 快速隧道每次重启换域名，若只认 .env 里那一个，用户起了新隧道还得再重启
// Vite 才不 403——真实踩过。正式自有域名仍走 .env 显式列出。
const allowedHosts = ['.trycloudflare.com', ...allowedHostsFromEnvFile()]

// Same idea as allowedHostsFromEnvFile() above: the API port is configurable
// via PORT in the root .env, and this config file doesn't get dotenv-loaded
// process.env, so read it straight off disk. Used by `vite preview` (the
// production server, see deploy/console.mjs) — dev keeps the hardcoded 8787
// above unchanged.
function apiPortFromEnvFile(): number {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8')
    const line = raw.split('\n').find((l) => l.startsWith('PORT='))
    const port = line ? Number(line.slice('PORT='.length).trim()) : NaN
    return Number.isInteger(port) && port > 0 ? port : 8787
  } catch {
    return 8787
  }
}

const apiTarget = `http://localhost:${apiPortFromEnvFile()}`

export default defineConfig({
  plugins: [react(), stampServiceWorker()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  resolve: { alias: { '@shared': path.resolve(__dirname, '../../packages/shared/src') } },
  // 双入口（2026-08-20）：
  //   `/`     → index.html      产品落地页（静态 HTML/CSS/JS，不含 React）
  //   `/app/` → app/index.html  聊天应用（React SPA，hash 路由 /app/#/admin）
  // dev 服务器本来就按目录结构解析这两个文件，不需要额外配置；这里的 input
  // 只对 `vite build` 生效——不列出来的话，构建产物里只会有 index.html，
  // dist/app/index.html 根本不存在，preview 下 /app/ 直接 404。
  build: {
    rollupOptions: {
      input: {
        landing: path.resolve(__dirname, 'index.html'),
        app: path.resolve(__dirname, 'app/index.html'),
      },
    },
  },
  server: {
    // Listen on all interfaces so a tunnel (or a phone on the same LAN) can
    // reach it. The tunnel is the thing that should be locked down, not this.
    host: true,
    proxy: { '/api': 'http://localhost:8787', '/ws': { target: 'ws://localhost:8787', ws: true } },
    fs: { allow: [path.resolve(__dirname, '../..')] },
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  },
  // `vite preview` serves the production build (apps/web/dist) — this is
  // what deploy/console.mjs runs in production instead of the dev server
  // above, so it needs its own proxy to the (production) API port.
  preview: {
    host: true,
    proxy: { '/api': apiTarget, '/ws': { target: apiTarget.replace('http', 'ws'), ws: true } },
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  },
})
