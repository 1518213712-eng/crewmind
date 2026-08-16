/*
 * 协作层新增的 Phosphor Duotone 图标。
 *
 * 为什么不直接加进 Icons.tsx：那个文件是全站共用的，二期几个面板在并行施工，
 * 往同一个文件里追加函数容易互相踩。这里只放"同事栏 / 任务中心 / 文件事件 /
 * 归档恢复"这几处需要的图标，画法与 Icons.tsx 完全一致 —— 256 视窗，两层
 * <path>（底形 20% + 主形 currentColor），路径取自 @phosphor-icons/core@2.1.1
 * （MIT），没有手画，没有引入运行时依赖。
 *
 * 纪律同 Icons.tsx：图标永远是墨色，绝不允许用 Clay 强调色。主题接管方式见
 * Icons.tsx 头部注释（var(--icon-duo-tint, currentColor) 回退链）。
 */

import React from 'react'

interface IconProps {
  /** 像素边长，默认 16。 */
  size?: number
  className?: string
}

function duoSvgProps(size: number, className?: string) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 256 256',
    'aria-hidden': true,
    focusable: false,
    className,
  }
}

/** 群聊：Phosphor「chats」，两片叠起来的话框，跟旧手画的双泡泡结构一致。搜索结果里的「群聊」分区用。 */
export function IconRooms({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,96V224l-39.58-32H88a8,8,0,0,1-8-8V144h88a8,8,0,0,0,8-8V88h40A8,8,0,0,1,224,96Z" />
      <path fill="currentColor" d="M216,80H184V48a16,16,0,0,0-16-16H40A16,16,0,0,0,24,48V176a8,8,0,0,0,13,6.22L72,154V184a16,16,0,0,0,16,16h93.59L219,230.22a8,8,0,0,0,5,1.78,8,8,0,0,0,8-8V96A16,16,0,0,0,216,80ZM66.55,137.78,40,159.25V48H168v88H71.58A8,8,0,0,0,66.55,137.78ZM216,207.25l-26.55-21.47a8,8,0,0,0-5-1.78H88V152h80a16,16,0,0,0,16-16V96h32Z" />
    </svg>
  )
}

/** 上传：Phosphor「upload-simple」，托盘上方一支箭。file_uploaded 卡用。 */
export function IconUpload({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,48V208H40V48A16,16,0,0,1,56,32H200A16,16,0,0,1,216,48Z" />
      <path fill="currentColor" d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z" />
    </svg>
  )
}

/** 编辑：Phosphor「pencil-simple」，一支笔划过纸面。file_edited 卡用。 */
export function IconPencil({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M221.66,90.34,192,120,136,64l29.66-29.66a8,8,0,0,1,11.31,0L221.66,79A8,8,0,0,1,221.66,90.34Z" />
      <path fill="currentColor" d="M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L36.69,152A15.86,15.86,0,0,0,32,163.31V208a16,16,0,0,0,16,16H92.69A15.86,15.86,0,0,0,104,219.31L227.31,96a16,16,0,0,0,0-22.63ZM92.69,208H48V163.31l88-88L180.69,120ZM192,108.68,147.31,64l24-24L216,84.68Z" />
    </svg>
  )
}

/** 归档：Phosphor「archive」，一只盖着盖子的箱子。侧栏「已归档」区用。 */
export function IconArchiveBox({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,96v96a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V96Z" />
      <path fill="currentColor" d="M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48ZM208,192H48V104H208ZM224,88H32V64H224V88ZM96,136a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,136Z" />
    </svg>
  )
}

/** 恢复：Phosphor「arrow-counter-clockwise」，一支绕回来的箭。归档群「恢复」按钮用。 */
export function IconRestore({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,128a88,88,0,1,1-88-88A88,88,0,0,1,216,128Z" />
      <path fill="currentColor" d="M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z" />
    </svg>
  )
}

/**
 * 同事栏收起 / 展开：Phosphor「sidebar」水平镜像（画的是左侧高亮，用 <g> 翻转成
 * 右侧高亮，贴合同事栏在屏幕右侧的实际位置）。path 数据本身取自 npm 包原样，
 * 只加了标准 SVG 变换，没有手改任何坐标。
 */
export function IconPanelRight({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <g transform="scale(-1,1) translate(-256,0)">
        <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M88,48V208H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8Z" />
        <path fill="currentColor" d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,56H80V200H40ZM216,200H96V56H216V200Z" />
      </g>
    </svg>
  )
}

/** 压缩记忆：Phosphor「arrows-in-line-vertical」，向中线对压的横线 + 两个夹角箭头，跟旧画法结构一致。 */
export function IconCompress({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,32V224a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V32A16,16,0,0,1,56,16H200A16,16,0,0,1,216,32Z" />
      <path fill="currentColor" d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM122.34,101.66a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32L136,76.69V16a8,8,0,0,0-16,0V76.69L101.66,58.34A8,8,0,0,0,90.34,69.66Zm11.32,52.68a8,8,0,0,0-11.32,0l-32,32a8,8,0,0,0,11.32,11.32L120,179.31V240a8,8,0,0,0,16,0V179.31l18.34,18.35a8,8,0,0,0,11.32-11.32Z" />
    </svg>
  )
}
