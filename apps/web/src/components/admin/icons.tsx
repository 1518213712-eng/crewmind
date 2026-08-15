/*
 * Icons used only by the admin console.
 *
 * They live here rather than in ../Icons.tsx for two reasons: the console is
 * meant to lift out as one self-contained block (a future macOS/iOS client
 * takes this directory whole), and ../Icons.tsx is shared with workstreams
 * editing in parallel. Same discipline as the shared file — 24 viewBox, 1.5
 * hairline stroke (finalized 2026-08-16, up from 1.4), round caps,
 * `currentColor`, never Clay.
 */

import React from 'react'

interface IconProps {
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
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
    className,
  }
}

/** 概览 / 系统状态：脉搏线。 */
export function IconPulse({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M3 12h3.5l2.2-6 3.4 12 2.4-7 1.6 3H21" />
    </svg>
  )
}

/** 技能与 MCP：插头。 */
export function IconPlug({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M9 3v5M15 3v5" />
      <path d="M6.5 8h11v3a5.5 5.5 0 0 1-11 0z" />
      <path d="M12 16.5V21" />
    </svg>
  )
}

/** 工作习惯：循环箭头。 */
export function IconRepeat({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 10.5A5.5 5.5 0 0 1 9.5 5H19" />
      <path d="M16 2.5L19.5 5 16 7.5" />
      <path d="M20 13.5A5.5 5.5 0 0 1 14.5 19H5" />
      <path d="M8 16.5L4.5 19 8 21.5" />
    </svg>
  )
}

/** 备份与恢复：档案盒。 */
export function IconArchive({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3" y="4" width="18" height="4.5" rx="1.2" />
      <path d="M4.8 8.5v10.3A1.2 1.2 0 0 0 6 20h12a1.2 1.2 0 0 0 1.2-1.2V8.5" />
      <path d="M10 12h4" />
    </svg>
  )
}

/** 账号设置 / 邀请码：钥匙。 */
export function IconKey({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="8" cy="12" r="3.8" />
      <path d="M11.8 12H21M18 12v3M15 12v2.2" />
    </svg>
  )
}

/** 无权限页：盾牌。 */
export function IconShield({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 3.2l7 2.6v5.5c0 4.3-2.9 7.7-7 9.5-4.1-1.8-7-5.2-7-9.5V5.8z" />
      <path d="M9.4 12.2l1.9 1.9 3.5-3.9" />
    </svg>
  )
}

/** 管理后台入口：滑杆 + 齿。 */
export function IconAdmin({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3.2" y="4.2" width="17.6" height="15.6" rx="2" />
      <path d="M9.2 4.2v15.6M12.4 9h5.2M12.4 13h3.4" />
    </svg>
  )
}
