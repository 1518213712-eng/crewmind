/*
 * 浏览器标签页的未读提示：标题计数 + favicon 红点。
 *
 * favicon 的双主题跟的是**浏览器 chrome** 的明暗（prefers-color-scheme），
 * 不是应用内的 data-theme —— 图标画在浏览器的标签条上，那里的底色只听
 * 操作系统的。matchMedia 监听变化后就地重画当前状态。
 *
 * 图标用 canvas 现画成 data-uri（两态：正常 / 带红点），不依赖任何素材文件。
 */

const SIZE = 64

let unread = false
let linkEl: HTMLLinkElement | null = null

function ensureLink(): HTMLLinkElement | null {
  if (typeof document === 'undefined') return null
  if (linkEl && linkEl.isConnected) return linkEl
  linkEl =
    document.querySelector<HTMLLinkElement>('link#crewmind-favicon') ??
    document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  if (!linkEl) {
    linkEl = document.createElement('link')
    linkEl.rel = 'icon'
    linkEl.id = 'crewmind-favicon'
    document.head.appendChild(linkEl)
  }
  return linkEl
}

function browserPrefersDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
}

function draw(dark: boolean, withDot: boolean): string | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = SIZE
    canvas.height = SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    // 主体：一个粗笔画的 C 字标（深浅两族墨色，对应 tokens 的 ink/dink）
    ctx.strokeStyle = dark ? '#f1efec' : '#17171a'
    ctx.lineWidth = 9
    ctx.lineCap = 'round'
    ctx.beginPath()
    // 开口朝右的 C：从右上 45° 逆时针画到右下 45°
    ctx.arc(32, 32, 21, -Math.PI * 0.28, Math.PI * 0.28, true)
    ctx.stroke()

    if (withDot) {
      // 先在右上角挖个透明缺口，再画红点 —— 点和 C 之间永远有一圈空隙
      ctx.globalCompositeOperation = 'destination-out'
      ctx.beginPath()
      ctx.arc(47, 17, 15, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = dark ? '#ff8a5f' : '#e5623a'
      ctx.beginPath()
      ctx.arc(47, 17, 11, 0, Math.PI * 2)
      ctx.fill()
    }

    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

function render(): void {
  const link = ensureLink()
  if (!link) return
  const url = draw(browserPrefersDark(), unread)
  if (url) {
    link.type = 'image/png'
    link.href = url
  }
}

/** 有未读 → 红点；没有 → 原样。幂等，重复调用同一状态不重画。 */
export function setFaviconUnread(next: boolean): void {
  if (next === unread && linkEl?.href) return
  unread = next
  render()
}

/** 标题 + favicon 一把梭：AppContext 的未读总数 effect 调这一个就够。 */
export function applyTabUnread(total: number): void {
  if (typeof document === 'undefined') return
  document.title = total > 0 ? `(${total}) Crewmind` : 'Crewmind'
  setFaviconUnread(total > 0)
}

// 浏览器明暗切换时就地重画当前状态
if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = (): void => render()
  if (mq.addEventListener) mq.addEventListener('change', onChange)
  else if ((mq as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener) {
    ;(mq as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(onChange)
  }
}
