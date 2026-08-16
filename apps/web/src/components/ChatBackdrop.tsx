/*
 * 聊天画布背景板（v5.1 桌面玻璃化 · preview-v5.1-glass.html 变体 A）。
 *
 * 层序（DESIGN.md §15.7）：动态壁纸视频（最底）→ 涂鸦底纹 → 聊天内容。
 * 全断点生效（手机也要底纹），铺在聊天时间线背后；消息气泡/卡片本身
 * 仍是不透明的纸，底纹只在它们之间的空白处露出来。
 *
 * 挂载纪律（为什么它不在 RoomView 里）：RoomView 以 roomId 为 key、
 * 切房必然重挂，而壁纸视频重挂 = 黑一帧 + 重新解码。所以这一层由
 * MainLayout 挂在 RoomView **外面**（桌面 .app-main / 手机 .mstack-page-room
 * 的第一个孩子），切房时 React 只重建 RoomView，背景板纹丝不动——
 * 这正是「切房不 remount」的要求。管理后台（#/admin）与登录页不挂它。
 *
 * 壁纸视频的四条老规矩（AmbientMedia.tsx 文件头）之上再加三条：
 *   1. **容缺**：素材（/art/motion/chat-wallpaper-{light,dark}.mp4）可能
 *      还没生成——onError 一次就整层收起，只铺纯色 + 底纹，不重试、
 *      不往 console 刷屏；
 *   2. visibilitychange 隐藏页签即暂停（循环氛围不值得后台解码）；
 *   3. 手机页面栈把聊天页推出屏幕时由 paused prop 暂停（列表页看不到它）。
 * reduced-motion 下和 AmbientVideo 同一条纪律：**根本不渲染 <video>**。
 * 每屏最多一段视频的预算也由挂载点保证：空态（workspaceAmbient）与
 * 聊天页（这里）互斥，不同屏。
 *
 * 底纹的形状（舵轮/气泡/齿轮/文件四枚简笔）抄自 preview 页的 SVG
 * pattern（tile 200px）；颜色与透明度**不在这里**——走 tokens.css §B.5/§C.5
 * 的 --doodle-* 令牌（见 room.css .chat-backdrop-doodle），零颜色字面量。
 */

import React, { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from './AmbientMedia'
import { motionUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/room.css'

interface ChatBackdropProps {
  /** 手机页面栈专属：聊天页被推出屏幕时暂停壁纸解码。桌面不传（false）。 */
  paused?: boolean
}

/**
 * 壁纸视频层。独立成小组件是为了让「容缺」状态跟 src 一起生灭——
 * 父级用 key={src} 挂它，换主题（src 变）时 failed 状态自动清零重试一次。
 */
function WallpaperVideo({ src, paused }: { src: string; paused: boolean }): React.ReactElement | null {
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

  // 容缺：文件不存在（404）或解码失败——整层收起，画布 + 底纹就是全部
  if (failed) return null

  return (
    <video
      ref={ref}
      className="chat-backdrop-video"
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

export default function ChatBackdrop({ paused = false }: ChatBackdropProps): React.ReactElement {
  const theme = useResolvedTheme()
  const reduced = usePrefersReducedMotion()
  const src = motionUrl('chatWallpaper', theme)

  return (
    <div className="chat-backdrop" aria-hidden>
      {!reduced && src !== null && <WallpaperVideo key={src} src={src} paused={paused} />}
      {/*
        涂鸦底纹：一份 200px tile 的 pattern 铺满。四组简笔的坐标原样抄自
        design/preview-v5.1-glass.html（gpDoodleDesktopA），手机不换 170px
        小 tile——同一份 pattern 全断点通用，密度差交给 --doodle-opacity。
      */}
      <svg className="chat-backdrop-doodle" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
        <defs>
          <pattern id="cmChatDoodle" width="200" height="200" patternUnits="userSpaceOnUse">
            {/* 舵轮 */}
            <g transform="translate(40,42) rotate(-10)">
              <circle r="15" />
              <circle r="3.4" />
              <path d="M0,-15 L0,-22 M0,15 L0,22 M13,-7.5 L19,-11 M-13,7.5 L-19,11 M13,7.5 L19,11 M-13,-7.5 L-19,-11" />
            </g>
            {/* 对话气泡 */}
            <g transform="translate(152,54) rotate(6)">
              <path d="M-17,-11 h34 a6,6 0 0 1 6,6 v9 a6,6 0 0 1 -6,6 h-19 l-8,7 v-7 h-7 a6,6 0 0 1 -6,-6 v-9 a6,6 0 0 1 6,-6 z" />
            </g>
            {/* 齿轮 */}
            <g transform="translate(46,152) rotate(15)">
              <circle r="8.5" />
              <circle r="2.6" />
              <path d="M0,-8.5 L0,-14.5 M0,8.5 L0,14.5 M8.5,0 L14.5,0 M-8.5,0 L-14.5,0 M6,-6 L10,-10 M6,6 L10,10 M-6,6 L-10,10 M-6,-6 L-10,-10" />
            </g>
            {/* 文件 */}
            <g transform="translate(152,156) rotate(-8)">
              <path d="M-10,-14 h13 l7,7 v21 h-20 z" />
              <path d="M3,-14 v7 h7" />
              <path d="M-6,4 h12 M-6,9 h8" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cmChatDoodle)" />
      </svg>
    </div>
  )
}
