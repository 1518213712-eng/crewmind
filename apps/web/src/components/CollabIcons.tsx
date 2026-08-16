/*
 * 协作层新增的细笔画图标。
 *
 * 为什么不直接加进 Icons.tsx：那个文件是全站共用的，二期几个面板在并行施工，
 * 往同一个文件里追加函数容易互相踩。这里只放"同事栏 / 任务中心 / 文件事件 /
 * 归档恢复"这几处需要的图标，画法与 Icons.tsx 完全一致 ——
 * 24 视窗、1.5 描边（2026-08-16 定版）、圆头圆角、一律 currentColor。
 *
 * 纪律同 Icons.tsx：图标永远是墨色，绝不允许用 Clay 强调色。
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

/** 群聊：两片叠起来的话框。搜索结果里的「群聊」分区用。 */
export function IconRooms({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M16.5 13.5a5.8 5.8 0 0 1-7.9 5.4L4.5 20l1-3.8a5.8 5.8 0 1 1 11-2.7z" />
      <path d="M9.2 7.2A5.8 5.8 0 0 1 19.8 9.6l-.4 1.5" />
    </svg>
  )
}

/** 上传：托盘上方一支箭。file_uploaded 卡用。 */
export function IconUpload({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 15V4.5M8 8l4-3.5L16 8" />
      <path d="M4.5 15v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />
    </svg>
  )
}

/** 编辑：一支笔划过纸面。file_edited 卡用。 */
export function IconPencil({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M16.4 4.6a1.9 1.9 0 0 1 2.7 2.7L8.8 17.6 4.5 19l1.4-4.3z" />
      <path d="M14.6 6.4l2.7 2.7" />
    </svg>
  )
}

/** 归档：一只盖着盖子的箱子。侧栏「已归档」区用。 */
export function IconArchiveBox({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3.5" y="4.5" width="17" height="4" rx="1.2" />
      <path d="M5 8.5v10a1.2 1.2 0 0 0 1.2 1.2h11.6a1.2 1.2 0 0 0 1.2-1.2v-10" />
      <path d="M10 12.5h4" />
    </svg>
  )
}

/** 恢复：一支绕回来的箭。归档群「恢复」按钮用。 */
export function IconRestore({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4.5 10.5V5.5M4.5 10.5h5" />
      <path d="M4.9 10.2a7.5 7.5 0 1 1 .6 5.6" />
    </svg>
  )
}

/** 同事栏收起 / 展开：一条竖线加一支箭。 */
export function IconPanelRight({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M15 4.5v15" />
    </svg>
  )
}

/** 压缩记忆：向中间对压的两条边。 */
export function IconCompress({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4.5 12h15" />
      <path d="M9 7.5L12 4.5l3 3M9 16.5l3 3 3-3" />
    </svg>
  )
}
