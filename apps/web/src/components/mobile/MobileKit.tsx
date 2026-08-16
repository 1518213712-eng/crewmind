/*
 * 手机页面栈共用件——iOS 设置风格的分组列表行 / 页头 / 右滑返回手势。
 *
 * 群详情页（RoomDetailPage）、精简管理（AdminLiteShell）都是"一屏一份
 * 分组列表，点一行 push 进一个已有面板的全屏形态"，形态上是同一件事，
 * 所以抽成这一份共用件而不是各写一份。样式在 styles/mobileShell.css。
 *
 * `useSwipeBack`：聊天页「右滑返回列表」用的手势原语——触摸跟手（实时
 * 用 dragX 画 translateX），松手时位移超过屏宽 1/3 或抬手速度够快就
 * 判定为"返回"，否则弹回原位。只认多数分量在水平方向的滑动，一旦
 * 判断成竖直意图（用户其实在滚动时间线）就立刻放弃，不劫持滚动。
 */

import React, { useRef, useState } from 'react'
import { IconChevronRight, IconClose } from '../Icons'

/** 「返回」箭头：借 IconChevronRight 转 180°，全站已有这个约定（RoomList.tsx 的 BackIcon）。 */
export function MobileBackIcon({ size = 18 }: { size?: number }): React.ReactElement {
  return (
    <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}>
      <IconChevronRight size={size} />
    </span>
  )
}

/** 一屏的页头：左返回 + 居中标题 + 可选右侧动作。安全区顶部内边距由外层容器给。 */
export function MobilePageHeader({
  title,
  onBack,
  right,
}: {
  title: string
  onBack: () => void
  right?: React.ReactNode
}): React.ReactElement {
  return (
    <header className="mk-page-header">
      <button type="button" className="mk-page-back" onClick={onBack} aria-label="返回">
        <MobileBackIcon />
      </button>
      <h1 className="mk-page-title">{title}</h1>
      <div className="mk-page-header-right">{right}</div>
    </header>
  )
}

/** 一整屏 push 进来的页面外壳：fixed 铺满、安全区、cm-pop-in 进场（跟同事栏/文件面板同一套材质）。 */
export function MobilePage({
  title,
  onBack,
  right,
  children,
  className,
}: {
  title: string
  onBack: () => void
  right?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.ReactElement {
  return (
    <div className={`mk-page${className ? ` ${className}` : ''}`} role="dialog" aria-label={title}>
      <MobilePageHeader title={title} onBack={onBack} right={right} />
      <div className="mk-page-body">{children}</div>
    </div>
  )
}

export function MobileGroupedSection({
  label,
  footer,
  children,
}: {
  label?: string
  footer?: React.ReactNode
  children: React.ReactNode
}): React.ReactElement {
  return (
    <section className="mk-group">
      {label && <div className="mk-group-label">{label}</div>}
      <div className="mk-group-card">{children}</div>
      {footer && <p className="mk-group-footer">{footer}</p>}
    </section>
  )
}

export function MobileGroupedRow({
  icon,
  label,
  value,
  danger,
  disabled,
  onClick,
  chevron = true,
}: {
  icon?: React.ReactNode
  label: string
  value?: React.ReactNode
  danger?: boolean
  disabled?: boolean
  onClick: () => void
  chevron?: boolean
}): React.ReactElement {
  return (
    <button
      type="button"
      className={`mk-row${danger ? ' mk-row-danger' : ''}${disabled ? ' mk-row-disabled' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <span className="mk-row-icon">{icon}</span>}
      <span className="mk-row-label">{label}</span>
      {value !== undefined && <span className="mk-row-value">{value}</span>}
      {chevron && (
        <span className="mk-row-chevron">
          <IconChevronRight size={15} />
        </span>
      )}
    </button>
  )
}

/** 一次性轻提示，跟 PortalMenu.tsx 的 PortalToast 同一套材质，独立一份避免手机专属件反过来依赖桌面菜单文件。 */
export function MobileToast({ text, onDone }: { text: string; onDone?: () => void }): React.ReactElement {
  React.useEffect(() => {
    const t = window.setTimeout(() => onDone?.(), 2200)
    return () => window.clearTimeout(t)
  }, [onDone])
  return <div className="mk-toast cm-enter">{text}</div>
}

export function MobileCloseButton({ onClick }: { onClick: () => void }): React.ReactElement {
  return (
    <button type="button" className="mk-close-btn" onClick={onClick} aria-label="关闭">
      <IconClose size={16} />
    </button>
  )
}

/*
 * ---- 右滑返回手势 ----
 *
 * 只在 `active` 时装配监听——不活跃的页面（比如已经在列表页时）不用
 * 白算一遍触摸轨迹。`ignoreTarget` 让调用方排除"这块子区域自己会横滑"
 * 的场景（这里暂时用不上，聊天时间线是纵向滚动，不会跟横滑手势打架）。
 */
export function useSwipeBack(active: boolean, onBack: () => void): {
  dragX: number
  dragging: boolean
  handlers: {
    onTouchStart: (e: React.TouchEvent) => void
    onTouchMove: (e: React.TouchEvent) => void
    onTouchEnd: () => void
  }
} {
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const startX = useRef(0)
  const startY = useRef(0)
  const startT = useRef(0)
  const decided = useRef<'horizontal' | 'vertical' | null>(null)
  const width = useRef(typeof window !== 'undefined' ? window.innerWidth : 375)

  function onTouchStart(e: React.TouchEvent): void {
    if (!active) return
    const t = e.touches[0]
    if (!t) return
    startX.current = t.clientX
    startY.current = t.clientY
    startT.current = Date.now()
    decided.current = null
    width.current = window.innerWidth
  }

  function onTouchMove(e: React.TouchEvent): void {
    if (!active) return
    const t = e.touches[0]
    if (!t) return
    const dx = t.clientX - startX.current
    const dy = t.clientY - startY.current

    if (decided.current === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      decided.current = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
      if (decided.current === 'horizontal') setDragging(true)
    }
    if (decided.current !== 'horizontal') return
    // 只认向右（返回是"从左边缘往右带出上一页"的方向），左滑不跟手。
    setDragX(Math.max(0, dx))
  }

  function onTouchEnd(): void {
    if (!dragging) {
      decided.current = null
      return
    }
    const dt = Math.max(1, Date.now() - startT.current)
    const velocity = dragX / dt // px/ms
    const shouldBack = dragX > width.current / 3 || velocity > 0.5
    setDragging(false)
    setDragX(0)
    decided.current = null
    if (shouldBack) onBack()
  }

  return { dragX, dragging, handlers: { onTouchStart, onTouchMove, onTouchEnd } }
}
