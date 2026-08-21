/*
 * 全站背景板（v6「hero 视频语言」· design/app-restyle-hero.html v3.1）。
 *
 * 前身是 v5.1 的 ChatBackdrop.tsx（铺在聊天时间线背后的"壁纸视频 + 涂鸦
 * 底纹"，per-room 挂载）。v6 把它换成 hero 视频本体，涂鸦底纹退场。
 *
 * 层序（design/PALETTE.md + app-restyle-hero.html §V6.3）：
 *   视频（最底，深/浅各一段，同屏只渲染当前主题那一段）
 *   → 面纱（--app-bg-veil，把视频压到"能读字"的曝光档）
 *   → 内容（侧栏/页眉是真玻璃，能看见视频透过去；聊天区内容层仍是不透明
 *     的纸，靠自己不透明，不靠这一层的"读字保护"）。
 *
 * 挂载纪律（§12.1「同屏最多一段」硬规矩）：
 *   桌面：挂在 `.app-shell` 的第一个孩子，侧栏 + 主区共用同一份，一份
 *   实例走天下（切房/切模式都不重挂）。
 *   手机：页面栈两页（列表页/聊天页）**同时挂载**（手势跟手要求两页都在），
 *   互相用不透明表面盖住对方——这意味着两页不能共用同一份"看得见的视频"，
 *   否则聊天页的透明缝隙会露出列表页的文字（P3 施工时踩过这个坑）。
 *   所以手机是两份实例：一份挂 `.mstack`（列表页在最前时活）、一份挂
 *   `.mstack-page-room` 内部（聊天页在最前时活），用 `paused` 互斥——
 *   同一时刻只有一份在解码，跟桌面"只有一份实例"殊途同归。
 *
 * 视频规矩（原 AmbientMedia.tsx 四条 + v6 三条）：
 *   1. muted + autoPlay + loop + playsInline，永远不给播放控件；
 *   2. `prefers-reduced-motion: reduce` 时**根本不渲染** <video>，直接
 *      退纯色画布（--surface-canvas 已经是 v6 定版的暖黑/暖象牙）；
 *   3. 容缺：onerror 一次就整层收起，不重试、不刷屏；
 *   4. 同屏最多一段：见上面的挂载纪律；
 *   5. visibilitychange 隐藏页签即暂停；
 *   6. `paused` prop 为 true 时（手机页面栈把这一份推到背后）暂停解码；
 *   7. 它不带 blur，不占 §15 的玻璃预算。
 */

import React, { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from './AmbientMedia'
import { motionUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/room.css'

interface AppBgVideoProps {
  src: string
  /** 手机页面栈专属：这一份实例被推到背后时暂停解码。桌面不传（false）。 */
  paused: boolean
}

/**
 * 背景视频本体。独立成小组件是为了让「容缺」状态跟 src 一起生灭——
 * 父级用 key={src} 挂它，换主题（src 变）时 failed 状态自动清零重试一次。
 */
function AppBgVideo({ src, paused }: AppBgVideoProps): React.ReactElement | null {
  const ref = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (failed) return
    const el = ref.current
    if (!el) return
    const sync = (): void => {
      if (document.hidden || paused) {
        el.pause()
      } else {
        // 自动播放被策略拒绝就保持静止首帧——氛围层，不值得任何补救 UI
        void el.play().catch(() => {})
      }
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [paused, failed])

  // 容缺：文件不存在（404）或解码失败——整层收起，画布 + 面纱兜底就是全部
  if (failed) return null

  return (
    <video
      ref={ref}
      className="app-bg-video"
      src={src}
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      aria-hidden
      tabIndex={-1}
      onError={() => setFailed(true)}
    />
  )
}

interface AppBackdropProps {
  /** 手机页面栈专属：这一份背景板被推到背后时暂停解码。桌面不传（false）。 */
  paused?: boolean
}

export default function AppBackdrop({ paused = false }: AppBackdropProps): React.ReactElement {
  const theme = useResolvedTheme()
  const reduced = usePrefersReducedMotion()
  const src = motionUrl('appBg', theme)

  return (
    <div className={`app-bg app-bg-${theme}`} aria-hidden>
      {!reduced && src !== null && <AppBgVideo key={src} src={src} paused={paused} />}
      <div className="app-bg-veil" />
    </div>
  )
}
