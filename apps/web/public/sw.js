/*
 * Crewmind Service Worker（PWA 基础，2026-08-16）。
 *
 * 缓存策略（三条，别加第四条）：
 *   1. App shell（'/'、manifest、图标）安装时预缓存；导航请求 network-first，
 *      断网时回落到缓存的 shell —— 保证「已安装的 PWA 离线能开出界面」。
 *   2. 静态资源（/assets/ 下带 hash 的 js/css、字体、图片）stale-while-revalidate：
 *      先回缓存马上渲染，后台再取新版本刷新缓存。资源名带内容 hash，
 *      旧缓存永远不会被误当成新代码。
 *   3. /api 与 /ws **一律不拦截**（network only）：聊天数据、未读数、任务状态
 *      全是强一致性数据，缓存任何一个响应都会造出「回到过去」的界面。
 *      不 respondWith 就是最彻底的不缓存 —— 浏览器按没有 SW 的方式直连。
 *
 * 版本号 '__APP_VERSION__' 由 vite build 的 stampServiceWorker 插件在
 * closeBundle 时替换成根 package.json 的 version（见 vite.config.ts）——
 * public/ 目录是原样拷贝的，vite 的 define 管不到这里。每次发版这个文件的
 * 字节因此必然变化，浏览器才会走「新 SW 进入 waiting → 页面提示刷新 →
 * SKIP_WAITING → 接管」的更新流程（见 components/UpdatePrompt.tsx）。
 *
 * 仅生产注册（src/main.tsx 里判 import.meta.env.PROD）：dev 下 SW 会把
 * 模块缓存住，干扰 Vite 热更。
 */

const APP_VERSION = '__APP_VERSION__'
const CACHE_NAME = `crewmind-static-${APP_VERSION}`

// App shell 是 '/app/'（2026-08-20 起聊天应用搬到 /app/，'/' 是产品落地页）。
// SW 的 scope 也已收窄到 '/app/'（见 src/main.tsx），所以落地页既不预缓存
// 也不被导航策略接管。
const PRECACHE = [
  '/app/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
]

self.addEventListener('install', (event) => {
  // 不在这里 skipWaiting：版本门禁的「刷新获取新版本」按钮才是 skipWaiting
  // 的触发点（下面的 message 监听），静默抢班会让正在写消息的人白屏一跳。
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((n) => n.startsWith('crewmind-static-') && n !== CACHE_NAME)
          .map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // 红线：/api 与 /ws 绝不拦截、绝不缓存。return（而不是 respondWith(fetch)）
  // 让浏览器完全按无 SW 的路径处理，连「SW 转发一手」的开销都没有。
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return
  if (url.pathname === '/ws' || url.pathname.startsWith('/ws/')) return

  // 氛围视频/音频不进缓存：体积大、走 Range 请求（206 响应 cache.put 会抛），
  // 而且它们缺席时页面本来就有静态兜底（见 AmbientMedia.tsx）。
  if (req.destination === 'video' || req.destination === 'audio') return

  if (req.mode === 'navigate') {
    event.respondWith(handleNavigate(req))
    return
  }

  event.respondWith(staleWhileRevalidate(event, req))
})

/** 导航 network-first：正常时永远是新 shell，断网时回落预缓存的 '/app/'。 */
async function handleNavigate(req) {
  try {
    const res = await fetch(req)
    // 顺手把最新的 shell 存一份，离线兜底永远是最近一次成功加载的版本。
    if (res.ok) {
      const cache = await caches.open(CACHE_NAME)
      cache.put('/app/', res.clone())
    }
    return res
  } catch {
    const cached = await caches.match('/app/')
    if (cached) return cached
    throw new Error('offline and no cached shell')
  }
}

/** 静态资源 stale-while-revalidate：缓存命中立即返回，后台刷新。 */
async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(req)
  const network = fetch(req)
    .then((res) => {
      // 只收完整的同源 200：206（Range）、opaque、错误响应都不进缓存。
      if (res.ok && res.status === 200 && res.type === 'basic') {
        cache.put(req, res.clone())
      }
      return res
    })
    .catch(() => undefined)

  if (cached) {
    // 命中就立即返回，刷新在后台继续（waitUntil 保住 SW 生命周期）。
    event.waitUntil(network)
    return cached
  }
  const res = await network
  if (res) return res
  throw new Error('offline and not cached: ' + req.url)
}
