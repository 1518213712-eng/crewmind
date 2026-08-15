/*
 * 文件类型徽章 —— 「这是个什么文件」这件事的答案。
 *
 * v3：从五张博物版画素材换成**内联几何 SVG**。
 *
 * 为什么换：版画徽章是"去文学化"退场名单上的一项，但更实际的理由是
 * ——徽章只有 32px。在这个尺寸上，一张有笔触、有纸底、有 15% 留白的
 * 光栅图什么也说不清；真正能被一眼认出来的是**形状**：
 * 三条横线 = 文档、网格 = 表格、播放三角 = 幻灯、折角 + 实心条 = PDF。
 *
 * 换成 SVG 顺带解决了三件事：Retina 下永远锐利、颜色跟着 currentColor
 * 走（深色模式零改动）、五张光栅素材（约 150KB）从包里消失。
 *
 * 仍然只有五类（文档 / 表格 / 幻灯 / PDF / 通用），映射规则不变，仍在
 * avatars.ts 的 fileBadgeKind —— 认不出的扩展名一律落到通用那张，
 * 永远有图，不会开天窗。
 */

import React from 'react'
import { fileBadgeKind, type FileBadgeKind } from '../avatars'

/** 五枚字形。统一 24 视窗、1.6 描边、圆角圆头，和 Icons.tsx 同一套笔法。 */
const GLYPH: Record<FileBadgeKind, React.ReactElement> = {
  doc: (
    <>
      <path d="M6 3.5h8.5L18 7v13.5H6z" />
      <path d="M14 3.5V7h4" />
      {/* 三条正文线里最短的那条用强调色 —— 每枚徽章只有一处 Clay */}
      <path d="M9 11h6M9 14h6" />
      <path d="M9 17h3" className="cm-badge-accent" />
    </>
  ),
  sheet: (
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="2" />
      <path d="M4.5 9.5h15M4.5 14.5h15M9.5 4.5v15M14.5 4.5v15" />
      <rect x="14.5" y="14.5" width="5" height="5" className="cm-badge-accent-fill" />
    </>
  ),
  slides: (
    <>
      <rect x="3.5" y="5.5" width="17" height="12" rx="2" />
      <path d="M10 9.5l4.5 2.5L10 14.5z" className="cm-badge-accent-fill" />
      <path d="M8.5 20.5h7" />
    </>
  ),
  pdf: (
    <>
      <path d="M6 3.5h8.5L18 7v13.5H6z" />
      <path d="M14 3.5V7h4" />
      <rect x="8.5" y="13" width="7" height="4" rx="1" className="cm-badge-accent-fill" />
    </>
  ),
  generic: (
    <>
      <path d="M6 3.5h8.5L18 7v13.5H6z" />
      <path d="M14 3.5V7h4" className="cm-badge-accent" />
    </>
  ),
}

export default function FileBadge({
  name,
  className,
}: {
  /** 文件名或相对路径，扩展名决定用哪枚字形。 */
  name: string
  /** 外层尺寸/圆角由调用方的类决定，这个组件不自带大小。 */
  className?: string
}): React.ReactElement {
  const kind = fileBadgeKind(name)
  return (
    <span className={`cm-file-badge${className ? ` ${className}` : ''}`} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable={false}
      >
        {GLYPH[kind]}
      </svg>
    </span>
  )
}
