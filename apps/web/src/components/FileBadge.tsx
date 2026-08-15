/*
 * 文件类型徽章 —— 「文件长什么样子」这件事的答案。
 *
 * 一列灰色通用文档图标里，账册、画架、火漆印是能被**一眼认出来**的；
 * 那正是版画素材该干的活。只有五类（文档 / 表格 / 幻灯 / PDF / 通用），
 * 映射规则在 avatars.ts 的 fileBadgeUrl —— 认不出的扩展名一律落到通用那张，
 * 永远有图，不会开天窗。
 *
 * 为什么套一层 <span> 而不是直接 <img>：
 * 素材四周留了约 15% 的羊皮纸空白，直接缩到 32px 主体会小到认不出。
 * 外层负责裁切与圆角，内层放大 1.24 倍填满 —— 和 DESIGN.md §8 里头像
 * `transform: scale(1.04)` 是同一个套路，只是这批素材留白更多。
 */

import React from 'react'
import { fileBadgeUrl } from '../avatars'

export default function FileBadge({
  name,
  className,
}: {
  /** 文件名或相对路径，扩展名由它决定用哪张图。 */
  name: string
  /** 外层尺寸/圆角由调用方的类决定，这个组件不自带大小。 */
  className?: string
}): React.ReactElement {
  return (
    <span className={`cm-file-badge${className ? ` ${className}` : ''}`} aria-hidden="true">
      <img src={fileBadgeUrl(name)} alt="" draggable={false} />
    </span>
  )
}
