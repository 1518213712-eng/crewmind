/*
 * 带鉴权的图片加载 —— 全站唯一一处「把 Bearer 头变成 <img src>」的地方。
 *
 * ---------------------------------------------------------------------------
 * 为什么需要这一层
 * ---------------------------------------------------------------------------
 * 后端每一个字节都要 `Authorization: Bearer <token>`（见 api.ts 的注释），
 * 而 `<img src="/api/...">` 是浏览器自己发的请求，**带不上任何自定义头**。
 * FilePreviewPane 早就为预览资产写过这一招：fetch 取字节 → `URL.createObjectURL`
 * → 把 blob URL 交给 <img>。这里把那一招抽出来，并补上它缺的那一半 —— 缓存。
 *
 * ---------------------------------------------------------------------------
 * 缓存策略（三条）
 * ---------------------------------------------------------------------------
 * 1. **按 URL 缓存 Promise，不是缓存结果。** 同一张图在一屏里可能被十几个组件
 *    同时要（头像出现在消息行、成员弹窗、在线列表…），缓存 Promise 才能让
 *    并发的十几次调用合并成一次网络请求；缓存结果只能让第二次之后的省下来。
 * 2. **LRU，命中即刷新位置。** Map 天然保序，命中时 delete + set 就是一次
 *    "移到队尾"。超过 `MAX_ENTRIES` 时淘汰队首并 `revokeObjectURL` ——
 *    blob 是真占内存的（一张截图几百 KB），不回收等于内存泄漏。
 *    上限取 96：一屏最多几十张头像 + 十几张内联图，留足余量，
 *    正在显示的东西不会被自己挤掉。
 * 3. **换 token 就整层作废。** blob URL 本身不带凭证，但缓存键里没有 token；
 *    退出登录后残留的 blob 属于上一个账号，必须清干净。
 */

import { useEffect, useState } from 'react'

const MAX_ENTRIES = 96

interface Entry {
  promise: Promise<string>
  /** 已经拿到的 objectURL；用于淘汰时回收（Promise 还没落地就没得收）。 */
  url?: string
}

const cache = new Map<string, Entry>()
let cachedToken: string | null = null

function evictIfNeeded(): void {
  while (cache.size > MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value as string | undefined
    if (oldestKey === undefined) return
    const entry = cache.get(oldestKey)
    cache.delete(oldestKey)
    if (entry?.url) URL.revokeObjectURL(entry.url)
  }
}

/** 退出登录 / 换账号时调用：上一个账号的 blob 一个都不留。 */
export function clearAuthImageCache(): void {
  for (const entry of cache.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url)
  }
  cache.clear()
  cachedToken = null
}

/**
 * 取一张需要鉴权的图片，得到一个可以直接喂给 `<img src>` 的 blob URL。
 *
 * 返回的 URL 归缓存所有，**调用点不要 revoke** —— 它随时可能还被别的组件
 * 用着（这正是缓存存在的理由）。真正的回收发生在 LRU 淘汰与登出时。
 */
export function loadAuthImage(url: string, token: string): Promise<string> {
  if (cachedToken !== token) {
    clearAuthImageCache()
    cachedToken = token
  }

  const hit = cache.get(url)
  if (hit) {
    // LRU：命中就挪到队尾
    cache.delete(url)
    cache.set(url, hit)
    return hit.promise
  }

  const entry: Entry = { promise: Promise.resolve('') }
  entry.promise = (async () => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) throw new Error(`加载图片失败（${res.status}）`)
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    entry.url = objectUrl
    return objectUrl
  })()
  // 失败的条目不留在缓存里，否则一次网络抖动会把这张图钉死成"永远加载不出来"。
  entry.promise.catch(() => {
    if (cache.get(url) === entry) cache.delete(url)
  })

  cache.set(url, entry)
  evictIfNeeded()
  return entry.promise
}

export interface AuthImageState {
  /** 可以喂给 <img> 的 blob URL；还没好或失败时为 null。 */
  src: string | null
  loading: boolean
  error: string | null
}

const IDLE: AuthImageState = { src: null, loading: false, error: null }

/**
 * `useAuthImage(url, token)` —— 组件里取鉴权图片的唯一入口。
 *
 * 缓存命中时**同步**给出 src（不经过一帧 loading），所以换主题、重渲染、
 * 滚动回来都不会闪一下骨架屏。
 */
export function useAuthImage(url: string | null | undefined, token: string | null): AuthImageState {
  const [state, setState] = useState<AuthImageState>(IDLE)

  useEffect(() => {
    if (!url || !token) {
      setState(IDLE)
      return
    }
    let cancelled = false
    setState((prev) => (prev.loading ? prev : { src: prev.src, loading: true, error: null }))
    loadAuthImage(url, token)
      .then((src) => {
        if (!cancelled) setState({ src, loading: false, error: null })
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ src: null, loading: false, error: err instanceof Error ? err.message : String(err) })
      })
    return () => {
      cancelled = true
    }
  }, [url, token])

  return state
}
