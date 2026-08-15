/*
 * 全站图标：细笔画内联 SVG，一律 currentColor。
 *
 * 为什么不用图标库：这个项目刻意不引入任何 UI 依赖（见 ARCHITECTURE.md），
 * 而且出版物气质要的是"钢笔细线"而不是产品图标的圆头粗线。统一 1.4 描边、
 * 圆头圆角、24 视窗，尺寸由 CSS 的 width/height 控制。
 *
 * 纪律：图标永远是墨色（继承 currentColor），**绝不允许用 Clay 强调色**。
 */

import React from 'react'

interface IconProps {
  /** 像素边长，默认 16。 */
  size?: number
  className?: string
}

function svgProps(size: number, className?: string) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
    className,
  }
}

export function IconPlus({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function IconAt({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M15.6 8.4v4.6a2.6 2.6 0 0 0 5.2 0V12a8.8 8.8 0 1 0-3.5 7" />
    </svg>
  )
}

export function IconArrowUp({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)} strokeWidth={1.8}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  )
}

export function IconChevronDown({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M6 9.5l6 6 6-6" />
    </svg>
  )
}

export function IconChevronRight({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  )
}

export function IconSearch({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="11" cy="11" r="6.2" />
      <path d="M15.6 15.6L20 20" />
    </svg>
  )
}

export function IconGauge({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="M12 17l4-5" />
      <circle cx="12" cy="17" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconSliders({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 8h10M18 8h2M4 16h4M12 16h8" />
      <circle cx="16" cy="8" r="2" />
      <circle cx="10" cy="16" r="2" />
    </svg>
  )
}

export function IconTerminal({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="M7.5 10l2.5 2-2.5 2M12.5 14.5h4" />
    </svg>
  )
}

export function IconPaperclip({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M20 11.5l-7.6 7.6a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-8 8a1.6 1.6 0 0 1-2.2-2.2l7.3-7.3" />
    </svg>
  )
}

export function IconUsers({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16 5.8a3.2 3.2 0 0 1 0 5.4M17.5 14.2a5.5 5.5 0 0 1 3 4.8" />
    </svg>
  )
}

export function IconMore({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconClose({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

export function IconTrash({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4.5 7h15M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="M6.5 7l.8 12a1.4 1.4 0 0 0 1.4 1.3h6.6a1.4 1.4 0 0 0 1.4-1.3l.8-12" />
    </svg>
  )
}

export function IconFolder({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h3.8l1.8 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3A1.5 1.5 0 0 1 19 19.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
    </svg>
  )
}

export function IconDocument({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M6 3.5h7l5 5v12H6z" />
      <path d="M13 3.5v5h5M9 13h6M9 16.5h4" />
    </svg>
  )
}

export function IconMessage({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M20.5 12.6a7.6 7.6 0 0 1-10.9 6.8L4 20.5l1.1-5.4A7.6 7.6 0 1 1 20.5 12.6z" />
    </svg>
  )
}

export function IconTask({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3.5" y="5" width="17" height="14.5" rx="2" />
      <path d="M3.5 9.5h17M7.5 13.5l1.6 1.6 3.2-3.2" />
    </svg>
  )
}

export function IconBook({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 5.2A1.7 1.7 0 0 1 5.7 3.5H19v14H5.7A1.7 1.7 0 0 0 4 19.2z" />
      <path d="M4 19.2a1.7 1.7 0 0 0 1.7 1.3H19" />
    </svg>
  )
}

export function IconDownload({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 4v10M8 10.5l4 4 4-4M4.5 19h15" />
    </svg>
  )
}

export function IconLogout({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M15 5.5H18a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-3" />
      <path d="M11 8.5L14.5 12 11 15.5M14.5 12h-10" />
    </svg>
  )
}

export function IconAlert({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 4.5l8.5 15h-17z" />
      <path d="M12 10v4" />
      <circle cx="12" cy="16.6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconHandoff({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 8.5h12M12.5 5l3.5 3.5-3.5 3.5" />
      <path d="M20 15.5H8M11.5 12L8 15.5l3.5 3.5" />
    </svg>
  )
}

/** 运行中的三点脉动。CSS 在 global.css 的 .cm-dots。 */
export function WorkingDots({ className }: { className?: string }): React.ReactElement {
  return (
    <span className={`cm-dots${className ? ` ${className}` : ''}`} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  )
}
