/*
 * 全站图标：细笔画内联 SVG，一律 currentColor。
 *
 * 为什么不用图标库：这个项目刻意不引入任何 UI 依赖（见 ARCHITECTURE.md），
 * 而且出版物气质要的是"钢笔细线"而不是产品图标的圆头粗线。统一 1.5 描边
 * （2026-08-16 定版，由 1.4 上调）、圆头圆角、24 视窗，尺寸由 CSS 的
 * width/height 控制。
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
    strokeWidth: 1.8,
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

/**
 * 汉堡钮 —— 手机断点下唤出侧栏抽屉（DESIGN.md §9 移动适配）。
 * 三道等长横线，全站图标纪律照旧：细笔画、currentColor、24 视窗。
 */
export function IconMenu({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 7h16M4 12h16M4 17h16" />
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

/** 合并转发：一支箭头绕过一叠记录。 */
export function IconForward({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M13 6l5 4.5-5 4.5" />
      <path d="M18 10.5H9.5A4.5 4.5 0 005 15v3" />
    </svg>
  )
}

/** 复制：两张叠在一起的纸。 */
export function IconCopy({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="9" y="9" width="11" height="11" rx="1.5" />
      <path d="M15 6.5v-1A1.5 1.5 0 0013.5 4h-8A1.5 1.5 0 004 5.5v8A1.5 1.5 0 005.5 15h1" />
    </svg>
  )
}

/** 多选：一个带勾的方框。 */
export function IconCheckSquare({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M20 12v6.5A1.5 1.5 0 0118.5 20h-13A1.5 1.5 0 014 18.5v-13A1.5 1.5 0 015.5 4H15" />
      <path d="M8.5 11.5l3 3L20 6" />
    </svg>
  )
}

/** 截屏：一个取景框。 */
export function IconCapture({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 8.5V5.5A1.5 1.5 0 015.5 4h3M15.5 4h3A1.5 1.5 0 0120 5.5v3M20 15.5v3a1.5 1.5 0 01-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 014 18.5v-3" />
      <path d="M9 12h6" />
    </svg>
  )
}

/** 标注工具：矩形框。 */
export function IconRect({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="4" y="6" width="16" height="12" rx="1.5" />
    </svg>
  )
}

/** 标注工具：箭头。 */
export function IconArrowTool({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M5 19L19 5" />
      <path d="M11 5h8v8" />
    </svg>
  )
}

/** 标注工具：文字。 */
export function IconTextTool({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M5 6h14M12 6v13M9 19h6" />
    </svg>
  )
}

/** 撤销：一支回转箭头。 */
export function IconUndo({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M8 9H5V6" />
      <path d="M5.5 9.2A7 7 0 1112 19" />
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

/*
 * ★ 签名时刻其二 —— 「一道光划出的对勾」（v3）。
 *
 * 任务完成时，对勾不是"出现"的，是被一支光笔**划**出来的：
 * stroke-dashoffset 从整条长度收到 0，同时一层陶土色的光跟着笔尖走，
 * 划完光就散掉（见 global.css 的 cm-check-draw / cm-check-glow）。
 *
 * 这是全站唯一一处图标带颜色光的地方，也是 Clay 纪律的第二处明确豁免：
 * "干完了"是这个产品里最值得庆祝的一件事，值得一个别家没有的动作。
 *
 * --check-len 必须和 path 的实际长度对得上，否则起手会露出半截笔画。
 * 这条 path（M5 12.5 L10 17.5 L19 7.5）的长度约等于 7.07 + 13.45 ≈ 20.5，
 * 取 21 留一点余量。
 */
export function IconLightCheck({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)} strokeWidth={2.2}>
      <path d="M5 12.5L10 17.5L19 7.5" className="cm-light-check-path" />
    </svg>
  )
}

/*
 * 主题图标（v4「双主题」）—— 三档各一枚，形态本身就说明了它是哪一档：
 *   浅色 = 太阳（中心圆 + 八道短射线）
 *   深色 = 月牙
 *   跟随系统 = 一半太阳一半月亮的对分圆
 * 一律细笔画、currentColor，图标纪律不变（永远不用 Clay）。
 */
export function IconSun({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
    </svg>
  )
}

export function IconMoon({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M20 14.2A8.4 8.4 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z" />
    </svg>
  )
}

export function IconThemeAuto({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <circle cx="12" cy="12" r="8" />
      {/* 右半边填实：一个圆被昼夜劈成两半，就是"跟着外面走" */}
      <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" stroke="none" />
    </svg>
  )
}
