/*
 * 全站图标：Phosphor Duotone（256 视窗，双层 fill）。
 *
 * 2026-08-16 从「细笔画内联 SVG」切换为 Phosphor Duotone —— 路径数据直接取自
 * @phosphor-icons/core@2.1.1（MIT）的 assets/duotone/*.svg，没有手画，没有引入
 * 运行时依赖（取完 path 编译进组件，package.json 不留痕迹）。
 *
 * 画法：每个图标两层 <path>——
 *   1. 底形层：fill="var(--icon-duo-tint, currentColor)" opacity=".2"
 *   2. 主形层：fill="currentColor"
 * 主题接管方式：tokens.css 本次不动。底形层的 var(--icon-duo-tint, currentColor)
 * 在 token 未定义时回退到 currentColor（=浅色/深色两套 --ink-primary 自动生效，
 * 只是弱化到 20% 透明度），双主题下已经是正确的墨色双层观感；未来如果要换成
 * Clay 紫底，只需在 tokens.css 里补一行 --icon-duo-tint: var(--action-primary)，
 * 不用碰任何一个图标文件。
 *
 * 纪律不变：图标永远是墨色（继承 currentColor），不主动引入 Clay 强调色。
 *
 * 例外（未套用 duotone，理由见各自注释）：
 *   - IconMore：三个纯记号点，不是「图形」，维持实心圆点。
 *   - IconLightCheck：任务完成的签名动效，描边动画换成面会破坏 dashoffset 划入效果。
 *   - WorkingDots：CSS 驱动的脉动点，不是 svg 图标。
 *
 * 2026-08-16 记号形 vs 物件形复核：plus / at / arrow-up / chevron-down / chevron-right /
 * list（menu）/ x（close）/ list-checks（task）/ download / sign-out（logout）/
 * arrows-left-right（handoff）/ arrow-up-right（arrow-tool）/ text-t（text-tool）/
 * arrow-u-up-left（undo）这一批，底形层要么是跟外框无关的通用方块，要么在 16-20px
 * 白底圆钮里读成一坨脏底影，不是物件内部结构，一律退回单层 currentColor
 * （见各自函数，不再有底形 <path>）。folder / file-text / trash / users /
 * chat-circle / archive / gauge / bell 类 / shield / key / gear / terminal-window /
 * book-open / sun / moon 等物件形图标底形层对应真实子结构（内腔、把手、镜片、指针），
 * 继续保留 duotone。CollabIcons.tsx 的 upload / restore / compress、
 * admin/icons.tsx 的 repeat 同一批复核，判据不变。
 */

import React from 'react'

interface IconProps {
  /** 像素边长，默认 16。 */
  size?: number
  className?: string
}

/** Duotone 图标的 svg 外层属性：256 视窗，双 path 各自带 fill，不用 stroke。 */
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

/** 例外图标沿用的细笔画外层属性（IconMore / IconLightCheck）。 */
function lineSvgProps(size: number, className?: string) {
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

/** 记号形：纯 + 号，没有物件结构可托底，duotone 底形层在小尺寸圆钮里会读成一块脏底影，单层 currentColor。 */
export function IconPlus({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z" />
    </svg>
  )
}

/** 记号形：@ 本身就是字形，不是插画物件，单层 currentColor。 */
export function IconAt({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M128,24a104,104,0,0,0,0,208c21.51,0,44.1-6.48,60.43-17.33a8,8,0,0,0-8.86-13.33C166,210.38,146.21,216,128,216a88,88,0,1,1,88-88c0,26.45-10.88,32-20,32s-20-5.55-20-32V88a8,8,0,0,0-16,0v4.26a48,48,0,1,0,5.93,65.1c6,12,16.35,18.64,30.07,18.64,22.54,0,36-17.94,36-48A104.11,104.11,0,0,0,128,24Zm0,136a32,32,0,1,1,32-32A32,32,0,0,1,128,160Z" />
    </svg>
  )
}

/** 记号形：箭头笔画，单层 currentColor。 */
export function IconArrowUp({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M205.66,106.34l-72-72a8,8,0,0,0-11.32,0l-72,72A8,8,0,0,0,56,120h64v96a8,8,0,0,0,16,0V120h64a8,8,0,0,0,5.66-13.66ZM75.31,104,128,51.31,180.69,104Z" />
    </svg>
  )
}

/** 记号形：caret-down，单层 currentColor。 */
export function IconChevronDown({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M215.39,92.94A8,8,0,0,0,208,88H48a8,8,0,0,0-5.66,13.66l80,80a8,8,0,0,0,11.32,0l80-80A8,8,0,0,0,215.39,92.94ZM128,164.69,67.31,104H188.69Z" />
    </svg>
  )
}

/** 记号形：caret-right，单层 currentColor。 */
export function IconChevronRight({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M181.66,122.34l-80-80A8,8,0,0,0,88,48V208a8,8,0,0,0,13.66,5.66l80-80A8,8,0,0,0,181.66,122.34ZM104,188.69V67.31L164.69,128Z" />
    </svg>
  )
}

export function IconSearch({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M192,112a80,80,0,1,1-80-80A80,80,0,0,1,192,112Z" />
      <path fill="currentColor" d="M229.66,218.34,179.6,168.28a88.21,88.21,0,1,0-11.32,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z" />
    </svg>
  )
}

/**
 * 汉堡钮 —— 手机断点下唤出侧栏抽屉（DESIGN.md §9 移动适配）。
 * Phosphor「list」：三道等长横线，画法与其余图标一致。
 */
export function IconMenu({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM40,72H216a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16ZM216,184H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Z" />
    </svg>
  )
}

export function IconGauge({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M232,152v24a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V153.13C24,95.65,70.15,48.2,127.63,48A104,104,0,0,1,232,152Z" />
      <path fill="currentColor" d="M207.06,72.67A111.24,111.24,0,0,0,128,40h-.4C66.07,40.21,16,91,16,153.13V176a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V152A111.25,111.25,0,0,0,207.06,72.67ZM224,176H119.71l54.76-75.3a8,8,0,0,0-12.94-9.42L99.92,176H32V153.13c0-3.08.15-6.12.43-9.13H56a8,8,0,0,0,0-16H35.27c10.32-38.86,44-68.24,84.73-71.66V80a8,8,0,0,0,16,0V56.33A96.14,96.14,0,0,1,221,128H200a8,8,0,0,0,0,16h23.67c.21,2.65.33,5.31.33,8Z" />
    </svg>
  )
}

/** 设置滑杆：Phosphor「sliders-horizontal」，横向轨道 + 圆形滑块，与旧画法方向一致。 */
export function IconSliders({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M128,80a24,24,0,1,1-24-24A24,24,0,0,1,128,80Zm40,72a24,24,0,1,0,24,24A24,24,0,0,0,168,152Z" />
      <path fill="currentColor" d="M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z" />
    </svg>
  )
}

export function IconTerminal({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216A8,8,0,0,1,224,56Z" />
      <path fill="currentColor" d="M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z" />
    </svg>
  )
}

export function IconPaperclip({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M180.75,104.75,204,128l-82.06,81.94a48,48,0,0,1-67.88-67.88L153.37,41.37a32,32,0,0,1,45.26,45.26Z" />
      <path fill="currentColor" d="M209.66,122.34a8,8,0,0,1,0,11.32l-82.05,82a56,56,0,0,1-79.2-79.21L147.67,35.73a40,40,0,1,1,56.61,56.55L105,193A24,24,0,1,1,71,159L154.3,74.38A8,8,0,1,1,165.7,85.6L82.39,170.31a8,8,0,1,0,11.27,11.36L192.93,81A24,24,0,1,0,159,47L59.76,147.68a40,40,0,1,0,56.53,56.62l82.06-82A8,8,0,0,1,209.66,122.34Z" />
    </svg>
  )
}

export function IconUsers({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M136,108A52,52,0,1,1,84,56,52,52,0,0,1,136,108Z" />
      <path fill="currentColor" d="M117.25,157.92a60,60,0,1,0-66.5,0A95.83,95.83,0,0,0,3.53,195.63a8,8,0,1,0,13.4,8.74,80,80,0,0,1,134.14,0,8,8,0,0,0,13.4-8.74A95.83,95.83,0,0,0,117.25,157.92ZM40,108a44,44,0,1,1,44,44A44.05,44.05,0,0,1,40,108Zm210.14,98.7a8,8,0,0,1-11.07-2.33A79.83,79.83,0,0,0,172,168a8,8,0,0,1,0-16,44,44,0,1,0-16.34-84.87,8,8,0,1,1-5.94-14.85,60,60,0,0,1,55.53,105.64,95.83,95.83,0,0,1,47.22,37.71A8,8,0,0,1,250.14,206.7Z" />
    </svg>
  )
}

/** 例外：三个纯记号点（溢出菜单触发器），不是插画式图形，不套 duotone。 */
export function IconMore({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...lineSvgProps(size, className)}>
      <circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** 记号形：× 号，单层 currentColor。 */
export function IconClose({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z" />
    </svg>
  )
}

export function IconTrash({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M200,56V208a8,8,0,0,1-8,8H64a8,8,0,0,1-8-8V56Z" />
      <path fill="currentColor" d="M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z" />
    </svg>
  )
}

export function IconFolder({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M128,80H32V56a8,8,0,0,1,8-8H92.69a8,8,0,0,1,5.65,2.34Z" />
      <path fill="currentColor" d="M216,72H131.31L104,44.69A15.86,15.86,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.4,15.4,0,0,0,39.38,216H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM92.69,56l16,16H40V56ZM216,200H40V88H216Z" />
    </svg>
  )
}

/**
 * 置顶（Wave A3/A4，2026-08-21）：地图钉记号，用于会话行「置顶/取消置顶」。
 * 不是 Phosphor 现成路径——纯图元拼（外圈+内圈+三角尖），跟 IconMore 一样
 * 属于「记号形」而非精确物件描边，避免手抄贝塞尔曲线抄错方向。
 */
export function IconPin({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <circle cx="128" cy="96" r="64" fill="var(--icon-duo-tint, currentColor)" opacity=".2" />
      <circle cx="128" cy="96" r="56" fill="currentColor" />
      <circle cx="128" cy="96" r="22" fill="var(--icon-duo-tint, currentColor)" opacity=".6" />
      <polygon points="102,142 154,142 128,224" fill="currentColor" />
    </svg>
  )
}

/**
 * 免打扰（Wave A3/A4）：铃铛，纯图元拼（穹顶圆 + 梯形钟身 + 底沿 + 铃锤），
 * 理由同 IconPin 上面的注释。
 */
export function IconBell({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <circle cx="128" cy="108" r="70" fill="var(--icon-duo-tint, currentColor)" opacity=".2" />
      <circle cx="128" cy="90" r="54" fill="currentColor" />
      <polygon points="74,90 182,90 210,168 46,168" fill="currentColor" />
      <rect x="40" y="164" width="176" height="16" rx="8" fill="currentColor" />
      <circle cx="128" cy="200" r="15" fill="currentColor" />
    </svg>
  )
}

/** 铃铛 + 斜杠：会话行「取消免打扰」——同一只铃铛叠一道对角线，跟摄像头/麦克风的 off 记号是同一惯例。 */
export function IconBellOff({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <circle cx="128" cy="108" r="70" fill="var(--icon-duo-tint, currentColor)" opacity=".2" />
      <circle cx="128" cy="90" r="54" fill="currentColor" />
      <polygon points="74,90 182,90 210,168 46,168" fill="currentColor" />
      <rect x="40" y="164" width="176" height="16" rx="8" fill="currentColor" />
      <circle cx="128" cy="200" r="15" fill="currentColor" />
      <line x1="40" y1="44" x2="216" y2="220" stroke="currentColor" strokeWidth="18" strokeLinecap="round" />
    </svg>
  )
}

/** 文件：Phosphor「file-text」，比纯 file 多两道文字线，贴合原画法里的正文横线。 */
export function IconDocument({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M208,88H152V32Z" />
      <path fill="currentColor" d="M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z" />
    </svg>
  )
}

export function IconMessage({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,128A96,96,0,0,1,79.93,211.11h0L42.54,223.58a8,8,0,0,1-10.12-10.12l12.47-37.39h0A96,96,0,1,1,224,128Z" />
      <path fill="currentColor" d="M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z" />
    </svg>
  )
}

/** 任务：Phosphor「list-checks」，跟成员多选用的 check-square 区分开，避免两枚图标撞脸。 */
export function IconTask({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M224,128a8,8,0,0,1-8,8H128a8,8,0,0,1,0-16h88A8,8,0,0,1,224,128ZM128,72h88a8,8,0,0,0,0-16H128a8,8,0,0,0,0,16Zm88,112H128a8,8,0,0,0,0,16h88a8,8,0,0,0,0-16ZM82.34,42.34,56,68.69,45.66,58.34A8,8,0,0,0,34.34,69.66l16,16a8,8,0,0,0,11.32,0l32-32A8,8,0,0,0,82.34,42.34Zm0,64L56,132.69,45.66,122.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Zm0,64L56,196.69,45.66,186.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Z" />
    </svg>
  )
}

export function IconBook({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M232,56V200H160a32,32,0,0,0-32,32,32,32,0,0,0-32-32H24V56H96a32,32,0,0,1,32,32,32,32,0,0,1,32-32Z" />
      <path fill="currentColor" d="M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z" />
    </svg>
  )
}

/** 记号形：托盘无外框，底形层只是通用背景方块，非物件结构，单层 currentColor。 */
export function IconDownload({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z" />
    </svg>
  )
}

/** 记号形：sign-out 的箭头类，单层 currentColor。 */
export function IconLogout({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M120,216a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V40a8,8,0,0,1,8-8h64a8,8,0,0,1,0,16H56V208h56A8,8,0,0,1,120,216Zm109.66-93.66-40-40a8,8,0,0,0-11.32,11.32L204.69,120H112a8,8,0,0,0,0,16h92.69l-26.35,26.34a8,8,0,0,0,11.32,11.32l40-40A8,8,0,0,0,229.66,122.34Z" />
    </svg>
  )
}

export function IconAlert({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M215.46,216H40.54C27.92,216,20,202.79,26.13,192.09L113.59,40.22c6.3-11,22.52-11,28.82,0l87.46,151.87C236,202.79,228.08,216,215.46,216Z" />
      <path fill="currentColor" d="M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM222.93,203.8a8.5,8.5,0,0,1-7.48,4.2H40.55a8.5,8.5,0,0,1-7.48-4.2,7.59,7.59,0,0,1,0-7.72L120.52,44.21a8.75,8.75,0,0,1,15,0l87.45,151.87A7.59,7.59,0,0,1,222.93,203.8ZM120,144V104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm20,36a12,12,0,1,1-12-12A12,12,0,0,1,140,180Z" />
    </svg>
  )
}

/** 交接：Phosphor「arrows-left-right」，两支反向水平箭头，对应任务在人 / agent 间的换手动作。 */
export function IconHandoff({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M213.66,181.66l-32,32a8,8,0,0,1-11.32-11.32L188.69,184H48a8,8,0,0,1,0-16H188.69l-18.35-18.34a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,213.66,181.66Zm-139.32-64a8,8,0,0,0,11.32-11.32L67.31,88H208a8,8,0,0,0,0-16H67.31L85.66,53.66A8,8,0,0,0,74.34,42.34l-32,32a8,8,0,0,0,0,11.32Z" />
    </svg>
  )
}

/** 合并转发：Phosphor「share-fat」，折角箭头 + 纸样底形，比 arrow-bend 更贴近聊天应用里的转发符号。 */
export function IconForward({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M152,192V144c-61.4,0-104.61,37.19-121.07,54.72a4,4,0,0,1-6.9-3.18C31.51,130.45,99.19,80,152,80V32l80,80Z" />
      <path fill="currentColor" d="M237.66,106.35l-80-80A8,8,0,0,0,144,32V72.35c-25.94,2.22-54.59,14.92-78.16,34.91-28.38,24.08-46.05,55.11-49.76,87.37a12,12,0,0,0,20.68,9.58h0c11-11.71,50.14-48.74,107.24-52V192a8,8,0,0,0,13.66,5.65l80-80A8,8,0,0,0,237.66,106.35ZM160,172.69V144a8,8,0,0,0-8-8c-28.08,0-55.43,7.33-81.29,21.8a196.17,196.17,0,0,0-36.57,26.52c5.8-23.84,20.42-46.51,42.05-64.86C99.41,99.77,127.75,88,152,88a8,8,0,0,0,8-8V51.32L220.69,112Z" />
    </svg>
  )
}

export function IconCopy({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,40V168H168V88H88V40Z" />
      <path fill="currentColor" d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z" />
    </svg>
  )
}

/** 多选：Phosphor「check-square」，跟 IconTask（list-checks）区分开的独立勾选图形。 */
export function IconCheckSquare({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M216,48V208a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V48a8,8,0,0,1,8-8H208A8,8,0,0,1,216,48Z" />
      <path fill="currentColor" d="M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM224,48V208a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32H208A16,16,0,0,1,224,48ZM208,208V48H48V208H208Z" />
    </svg>
  )
}

/** 截屏：Phosphor「frame-corners」，取景框四角，语义比原来手画的取景框更精确。 */
export function IconCapture({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216A8,8,0,0,1,224,56Z" />
      <path fill="currentColor" d="M200,80v32a8,8,0,0,1-16,0V88H160a8,8,0,0,1,0-16h32A8,8,0,0,1,200,80ZM96,168H72V144a8,8,0,0,0-16,0v32a8,8,0,0,0,8,8H96a8,8,0,0,0,0-16ZM232,56V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z" />
    </svg>
  )
}

/** 标注工具：矩形框。Phosphor「rectangle」。 */
export function IconRect({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216A8,8,0,0,1,224,56Z" />
      <path fill="currentColor" d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,160H40V56H216V200Z" />
    </svg>
  )
}

/** 标注工具：箭头。Phosphor「arrow-up-right」，方向与旧画法一致（左下到右上）。 */
export function IconArrowTool({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M192,56H88a8,8,0,0,0-5.66,13.66L128.69,116,58.34,186.34a8,8,0,0,0,11.32,11.32L140,127.31l46.34,46.35A8,8,0,0,0,200,168V64A8,8,0,0,0,192,56Zm-8,92.69-38.34-38.34h0L107.31,72H184Z" />
    </svg>
  )
}

/** 标注工具：文字。Phosphor「text-t」。 */
export function IconTextTool({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M208,56V88a8,8,0,0,1-16,0V64H136V192h24a8,8,0,0,1,0,16H96a8,8,0,0,1,0-16h24V64H64V88a8,8,0,0,1-16,0V56a8,8,0,0,1,8-8H200A8,8,0,0,1,208,56Z" />
    </svg>
  )
}

/** 撤销：Phosphor「arrow-u-up-left」，回勾箭头，跟旧手画曲线路径最贴近。记号形，单层 currentColor。 */
export function IconUndo({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="currentColor" d="M168,80H88V40a8,8,0,0,0-13.66-5.66l-48,48a8,8,0,0,0,0,11.32l48,48A8,8,0,0,0,88,136V96h80a48,48,0,0,1,0,96H80a8,8,0,0,0,0,16h88a64,64,0,0,0,0-128ZM72,116.69,43.31,88,72,59.31Z" />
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
 * 例外：图标族切成 Phosphor Duotone 后这一枚维持描边动画不变 ——
 * duotone 是两层实心面，没有可动的 stroke-dashoffset，换了会丢失这个签名动效。
 *
 * --check-len 必须和 path 的实际长度对得上，否则起手会露出半截笔画。
 * 这条 path（M5 12.5 L10 17.5 L19 7.5）的长度约等于 7.07 + 13.45 ≈ 20.5，
 * 取 21 留一点余量。
 */
export function IconLightCheck({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg {...lineSvgProps(size, className)} strokeWidth={2.2}>
      <path d="M5 12.5L10 17.5L19 7.5" className="cm-light-check-path" />
    </svg>
  )
}

/*
 * 主题图标（v4「双主题」）—— 三档各一枚，形态本身就说明了它是哪一档：
 *   浅色 = 太阳，深色 = 月牙，跟随系统 = 半明半暗的对分圆。
 * Phosphor Duotone：sun / moon / circle-half，一律 currentColor 主形 + 20% 底形，
 * 图标纪律不变（永远不用 Clay）。
 */
export function IconSun({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M184,128a56,56,0,1,1-56-56A56,56,0,0,1,184,128Z" />
      <path fill="currentColor" d="M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-16,0a48,48,0,1,0-48,48A48.05,48.05,0,0,0,176,128ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z" />
    </svg>
  )
}

export function IconMoon({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M227.89,147.89A96,96,0,1,1,108.11,28.11,96.09,96.09,0,0,0,227.89,147.89Z" />
      <path fill="currentColor" d="M233.54,142.23a8,8,0,0,0-8-2,88.08,88.08,0,0,1-109.8-109.8,8,8,0,0,0-10-10,104.84,104.84,0,0,0-52.91,37A104,104,0,0,0,136,224a103.09,103.09,0,0,0,62.52-20.88,104.84,104.84,0,0,0,37-52.91A8,8,0,0,0,233.54,142.23ZM188.9,190.34A88,88,0,0,1,65.66,67.11a89,89,0,0,1,31.4-26A106,106,0,0,0,96,56,104.11,104.11,0,0,0,200,160a106,106,0,0,0,14.92-1.06A89,89,0,0,1,188.9,190.34Z" />
    </svg>
  )
}

export function IconThemeAuto({ size = 16, className }: IconProps): React.ReactElement {
  return (
    <svg {...duoSvgProps(size, className)}>
      <path fill="var(--icon-duo-tint, currentColor)" opacity=".2" d="M224,128a96,96,0,0,1-96,96V32A96,96,0,0,1,224,128Z" />
      <path fill="currentColor" d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24ZM40,128a88.11,88.11,0,0,1,80-87.63V215.63A88.11,88.11,0,0,1,40,128Zm96,87.63V40.37a88,88,0,0,1,0,175.26Z" />
    </svg>
  )
}
