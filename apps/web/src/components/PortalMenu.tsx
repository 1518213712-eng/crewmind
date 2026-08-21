/*
 * 通用右键 / ⋯ 弹出菜单 —— 从 Timeline.tsx 的消息右键菜单抽出来复用（2026-08-16）。
 *
 * 材质与定位算法原样照抄：钉在视口坐标（position: fixed），贴边翻转不出屏，
 * 键盘可达（↑↓ 移动、Home/End 跳首尾、Esc 关闭），点击外部 / 滚动关闭。
 * 侧栏的群行右键菜单、已归档行右键菜单都复用这一份，不再各写一套。
 *
 * `PortalPanel` 是更底层的原语：只负责"钉在锚点、贴边翻转、点外部关闭"这一层
 * 材质与行为，不关心里面装的是菜单项还是一个小表单（比如「新建文件夹」的
 * 内联输入框）。`PortalMenu` 是它之上的一层，装的是标准菜单项列表。
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../utils/useIsMobile'
import '../styles/actionSheet.css'

export interface MenuItem {
  key: string
  label: string
  icon: React.ReactElement
  onSelect: () => void
  /** 危险操作（删除这类）—— 菜单项染成 `--state-error`。 */
  danger?: boolean
  /**
   * 选中后不关闭菜单——用于"这一项要把菜单换到下一层"的场景（比如
   * 「移动到…」要把当前菜单内容换成文件夹列表）。默认选中即关闭。
   */
  keepOpen?: boolean
}

/** 菜单在视口里的落点——右键时指针所在的位置，或 ⋯ 按钮的锚点。 */
export interface MenuAnchor {
  x: number
  y: number
}

export const MENU_MARGIN = 8

/** ⋯ 按钮的落点：贴着按钮右下角，而不是指针位置。 */
export function anchorFromRect(rect: DOMRect): MenuAnchor {
  return { x: rect.right, y: rect.bottom + 4 }
}

export function anchorFromClick(e: React.MouseEvent): MenuAnchor {
  return { x: e.clientX, y: e.clientY }
}

/**
 * 定位 + 生命周期原语：挂到 body 上，测完自己的实际尺寸再摆放（不许先在
 * 别处闪一帧再跳过来），贴边就翻到锚点的另一侧。点击外部 / 滚动 / Esc 关闭。
 */
export function PortalPanel({
  anchor,
  onClose,
  width,
  className = 'tl-row-menu',
  ariaLabel,
  role = 'menu',
  onKeyDown,
  children,
}: {
  anchor: MenuAnchor
  onClose: () => void
  /** 不给就用内容自己撑开的宽度。 */
  width?: number
  className?: string
  ariaLabel?: string
  /** 装菜单项用 'menu'（默认）；装表单这类非菜单内容改成 'dialog'。 */
  role?: 'menu' | 'dialog'
  onKeyDown?: (e: React.KeyboardEvent) => void
  children: React.ReactNode
}): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  // 初值就是锚点本身（多数情况下不用翻转，这一帧已经是对的）；
  // useLayoutEffect 在浏览器画下一帧之前跑完，贴边需要翻转时改的也是
  // "还没画出来的那一帧"，不会有闪一下再跳过去的观感 —— 所以不需要
  // visibility:hidden 这种会连带挡住 autoFocus 的过渡态。
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.x, top: anchor.y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = width ?? el.offsetWidth
    const h = el.offsetHeight
    const left = Math.min(anchor.x, window.innerWidth - w - MENU_MARGIN)
    const top = anchor.y + h > window.innerHeight - MENU_MARGIN ? Math.max(MENU_MARGIN, anchor.y - h) : anchor.y
    setPos({ left, top })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, width, children])

  useEffect(() => {
    function onDown(e: MouseEvent): void {
      if (ref.current?.contains(e.target as Node)) return
      onClose()
    }
    // 滚动时关掉：菜单钉在视口坐标上，跟不动内容。
    function onScroll(): void {
      onClose()
    }
    function onEsc(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('keydown', onEsc)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={ref}
      className={className}
      role={role}
      aria-label={ariaLabel}
      style={{ left: pos.left, top: pos.top, width }}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  )
}

/**
 * ≤640px 的呈现形态：底部滑入的 iOS action sheet，不再钉在锚点坐标上——
 * 长按/⋯ 在手机上本来就没有"鼠标指针位置"这个概念，`anchor` 参数在这个
 * 分支里就没用上。菜单项数据结构（MenuItem[]）跟桌面分支完全一样，
 * 只是危险项在这里靠 `.as-item-danger` 而不是 `.tl-row-menu-item-danger`
 * 上色——两套呈现互不影响。
 */
function ActionSheet({
  items,
  onClose,
  ariaLabel = '操作菜单',
  header,
}: {
  items: MenuItem[]
  onClose: () => void
  ariaLabel?: string
  header?: React.ReactNode
}): React.ReactElement {
  return createPortal(
    <div className="as-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="as-sheet" role="menu" aria-label={ariaLabel}>
        <div className="as-group">
          {header}
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={`as-item${item.danger ? ' as-item-danger' : ''}`}
              onClick={() => {
                if (!item.keepOpen) onClose()
                item.onSelect()
              }}
            >
              <span className="as-item-icon">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
        <button type="button" className="as-cancel" onClick={onClose}>
          取消
        </button>
      </div>
    </div>,
    document.body,
  )
}

/** 标准的一列菜单项——右键菜单、⋯ 菜单共用的形态。≤640px 自动换成底部动作板（见上面的 ActionSheet）。 */
export function PortalMenu({
  anchor,
  items,
  onClose,
  width = 148,
  ariaLabel = '操作菜单',
  className,
  header,
}: {
  anchor: MenuAnchor
  items: MenuItem[]
  onClose: () => void
  width?: number
  ariaLabel?: string
  className?: string
  /**
   * 挂在菜单项列表**之前**的自定义内容（Wave A2 表情回应：一排 emoji 快捷
   * 反应按钮）。桌面下拉与手机 ActionSheet 共用同一份，调用方不用关心
   * 呈现分叉——这正是这个口子存在的意义（不然表情回应要在两套材质里各
   * 实现一遍）。默认不传，对现有所有调用方零影响。
   */
  header?: React.ReactNode
}): React.ReactElement {
  const isMobile = useIsMobile()
  const listRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const first = listRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    first?.focus()
  }, [items])

  function focusItem(index: number): void {
    const nodes = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    if (!nodes || nodes.length === 0) return
    const next = (index + nodes.length) % nodes.length
    setActive(next)
    nodes[next]?.focus()
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      focusItem(active + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      focusItem(active - 1)
    } else if (e.key === 'Home') {
      e.preventDefault()
      focusItem(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      focusItem(items.length - 1)
    }
    // Esc 由 PortalPanel 的全局监听处理，这里不用重复
  }

  if (isMobile) {
    return <ActionSheet items={items} onClose={onClose} ariaLabel={ariaLabel} header={header} />
  }

  /*
   * v5.1 桌面玻璃化（DESIGN.md §15.7）：桌面菜单在实心材质外追加
   * `.tl-menu-glass`——玻璃只在 >640px 的 CSS 块里生效
   * （messageSelect.css 末尾），手机分支走上面的 ActionSheet，
   * 根本不经过这里。只给 PortalMenu 开：PortalPanel 的另一类用途
   * （内联小表单，如「新建文件夹」）是表单面板，不在"下拉/右键菜单"
   * 白名单里，保持实心。
   */
  return (
    <PortalPanel
      anchor={anchor}
      onClose={onClose}
      width={width}
      ariaLabel={ariaLabel}
      onKeyDown={onKeyDown}
      className={`${className ?? 'tl-row-menu'} tl-menu-glass`}
    >
      <div ref={listRef}>
        {header}
        {items.map((item, i) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            className={`tl-row-menu-item${i === active ? ' tl-row-menu-item-active' : ''}${item.danger ? ' tl-row-menu-item-danger' : ''}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => {
              if (!item.keepOpen) onClose()
              item.onSelect()
            }}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>
    </PortalPanel>
  )
}

/** 一次性轻提示（复制成功这类回执），挂在 body 上按视口坐标摆放。 */
export function PortalToast({ text }: { text: string }): React.ReactElement {
  return createPortal(<div className="tl-toast cm-enter">{text}</div>, document.body)
}
