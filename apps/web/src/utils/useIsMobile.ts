/*
 * ≤640px 断点探测——手机页面栈壳（MainLayout / RoomView / PortalMenu /
 * AccountPanel / AdminConsole 等）用它来在同一份组件里分叉渲染，而不是
 * 复制一份"手机版组件"。断点数值跟 CSS 里的 `@media (max-width: 640px)`
 * 完全对齐（layout.css §手机断点），改一处记得两处一起改。
 */

import { useEffect, useState } from 'react'

export const MOBILE_QUERY = '(max-width: 640px)'

function readMobile(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(MOBILE_QUERY).matches
}

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(readMobile)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mql = window.matchMedia(MOBILE_QUERY)
    function onChange(): void {
      setMobile(mql.matches)
    }
    // Safari < 14 兼容：addListener 是旧 API 但仍然被部分 iOS 版本需要，
    // addEventListener 在现代浏览器里已经足够——这里只用现代 API，
    // 跟 RoomView.tsx 里已有的 matchMedia 用法保持一致。
    mql.addEventListener('change', onChange)
    // 兜底：某些自动化/嵌入式 WebView 环境下改视口尺寸不会可靠触发
    // matchMedia 的 change 事件（真机浏览器手动拖拽缩放窗口不受影响），
    // 这里再挂一个 window resize 兜底重新读一次，两条监听指向同一个
    // onChange，谁先触发都行，off 的时候一起摘。
    window.addEventListener('resize', onChange)
    return () => {
      mql.removeEventListener('change', onChange)
      window.removeEventListener('resize', onChange)
    }
  }, [])

  return mobile
}
