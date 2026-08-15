/*
 * 环境动态素材的唯一入口。
 *
 * 全站只有三段 6 秒循环视频（登录页、空态、后台概览），它们都是**氛围**，
 * 不承载任何信息 —— 所以规则很硬（DESIGN.md §7「视频规则」）：
 *
 *   1. 一律 muted + autoPlay + loop + playsInline，永远不给播放控件；
 *   2. 一律带 poster（对应那张静态插画），网络慢/解码前不开天窗；
 *   3. `prefers-reduced-motion: reduce` 时**根本不渲染 <video>**，直接换成
 *      那张静态图。不是"暂停播放"——不下载、不解码，对晕动症用户和低电量
 *      设备都更诚实；
 *   4. 同屏最多一段。
 *
 * 组件不自带尺寸与圆角，由使用它的容器决定；它只负责铺满容器。
 */

import React, { useEffect, useState } from 'react'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** 用户是否要求减少动效。跟随系统设置实时变化，不只读一次。 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia(REDUCED_MOTION_QUERY).matches
  })

  useEffect(() => {
    if (!window.matchMedia) return
    const mq = window.matchMedia(REDUCED_MOTION_QUERY)
    function onChange(e: MediaQueryListEvent): void {
      setReduced(e.matches)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return reduced
}

interface AmbientVideoProps {
  /** MOTION.* 里的路径。 */
  src: string
  /** 对应的静态插画（ART.*）。既是 poster，也是 reduced-motion 下的替身。 */
  poster: string
  className?: string
}

export default function AmbientVideo({ src, poster, className }: AmbientVideoProps): React.ReactElement {
  const reduced = usePrefersReducedMotion()

  if (reduced) {
    return <img className={className} src={poster} alt="" draggable={false} />
  }

  return (
    <video
      className={className}
      src={src}
      poster={poster}
      autoPlay
      loop
      muted
      playsInline
      // 氛围视频对辅助技术是纯装饰，别让读屏器念它
      aria-hidden
      tabIndex={-1}
      preload="auto"
    />
  )
}
