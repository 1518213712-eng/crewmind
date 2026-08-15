/*
 * Agent 头像池 —— 19 世纪博物学版画风格的动物肖像。
 *
 * 协议里的 `AgentMember.avatar` 是 emoji / 短文本，这里**不改协议**：
 * 头像文件是按 agent id 做确定性哈希从池子里选的，零协议改动、零服务端改动，
 * 同一个 agent 在任何设备、任何时候看到的都是同一张脸。
 *
 * 素材来源与再生成方式见 styles/DESIGN.md。
 */

const ART_BASE = '/art/avatars'

/** 池子里每张头像的文件名（不含扩展名）。新增素材直接往这里加即可。 */
export const AGENT_AVATAR_POOL = [
  'fox',
  'owl',
  'deer',
  'hummingbird',
  'octopus',
  'badger',
  'hare',
  'crane',
  'beetle',
  'moth',
  'otter',
  'lynx',
  'tortoise',
  'raven',
  'seahorse',
  'bee',
  'pangolin',
  'narwhal',
] as const

export type AgentAvatarKey = (typeof AGENT_AVATAR_POOL)[number]

/**
 * FNV-1a：短、无依赖、分布够均匀。只要 id 不变，选出的头像就不变。
 */
function hashString(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    // 乘以 FNV 质数 16777619，用移位组合避免 32 位溢出丢精度
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0
  }
  return hash >>> 0
}

/** 按 id 确定性地挑一张头像。同一个 id 永远得到同一张。 */
export function avatarKeyForId(id: string): AgentAvatarKey {
  const index = hashString(id) % AGENT_AVATAR_POOL.length
  return AGENT_AVATAR_POOL[index] as AgentAvatarKey
}

/** 头像图片的 URL。 */
export function avatarUrlForId(id: string): string {
  return `${ART_BASE}/${avatarKeyForId(id)}.jpg`
}

/**
 * 人类成员没有版画头像 —— 他们用姓名首字的字母牌（暖色底 + 墨字），
 * 和 agent 的动物肖像形成"人 / 非人"的一眼区分。
 */
export function humanInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}

/**
 * 管家不是某一位 agent，而是入口本身，所以它固定用一张图（罗盘），
 * 不参与随机分配。
 */
export const BUTLER_AVATAR_URL = '/art/loading-compass.jpg'

/** 空状态与主视觉插画。组件从这里取路径，不要在各处硬编码。 */
export const ART = {
  heroLogin: '/art/hero-login.jpg',
  /** 登录页横幅构图（16:9）—— 与 login-ambient.mp4 同画幅，做它的 poster / 静态替身。 */
  heroLoginBanner: '/art/hero-login-alt-banner.jpg',
  /** 登录页竖幅备选构图。 */
  heroLoginPortrait: '/art/hero-login-alt-portrait.jpg',
  emptyRoom: '/art/empty-room.jpg',
  emptyFolder: '/art/empty-folder.jpg',
  emptySearch: '/art/empty-search.jpg',
  emptyNewRoom: '/art/empty-newroom.jpg',
  /** 空态：还没接入 MCP 服务器（黄铜接头与线缆图版） */
  emptyConnectors: '/art/empty-connectors.jpg',
  /** 空态：同事栏里还没有 agent（空着的栖木与未刻字的铭牌）。 */
  emptyColleagues: '/art/empty-colleagues.jpg',
  /** 空态：任务中心没有任务（悬空摆动的怀表）。 */
  emptyTasks: '/art/empty-tasks.jpg',
  /** 空态：没有已归档的群（火漆封缄的木箱）。 */
  emptyArchived: '/art/empty-archived.jpg',
  /** 空态：额度 / 预算页无数据（敞口空钱袋）。 */
  emptyBudget: '/art/empty-budget.jpg',
  loadingOrrery: '/art/loading-orrery.jpg',
  loadingHourglass: '/art/loading-hourglass.jpg',
  loadingCompass: '/art/loading-compass.jpg',

  /* --- 管理后台 8 个分区的题图（横幅，约 3:1）。低调用，别当主角。 --- */
  adminOverview: '/art/admin-overview.jpg',
  adminModelSupply: '/art/admin-model-supply.jpg',
  adminBudget: '/art/admin-budget.jpg',
  adminSkills: '/art/admin-skills.jpg',
  adminGuidelines: '/art/admin-guidelines.jpg',
  adminHabits: '/art/admin-habits.jpg',
  adminMembers: '/art/admin-members.jpg',
  adminBackup: '/art/admin-backup.jpg',

  /* --- 装饰花纹。克制点缀：标题、分隔、空态，一屏最多一处。 --- */
  ornamentDivider: '/art/ornament-divider.jpg',
  ornamentCorner: '/art/ornament-corner.jpg',
  ornamentSeal: '/art/ornament-seal.jpg',
} as const

/**
 * 文件类型徽章 —— 按扩展名映射到一张方形小版画。
 *
 * 只有五张：文档 / 表格 / 幻灯 / PDF / 通用。刻意不给每种扩展名画一张 ——
 * 人在文件列表里要分辨的本来就只有这几类，多了反而认不出。
 * 认不出的扩展名一律落到 generic（卷角空白纸），永远有图，不会开天窗。
 */
const FILE_BADGE = {
  doc: '/art/badge-doc.jpg',
  sheet: '/art/badge-sheet.jpg',
  slides: '/art/badge-slides.jpg',
  pdf: '/art/badge-pdf.jpg',
  generic: '/art/badge-generic.jpg',
} as const

export type FileBadgeKind = keyof typeof FILE_BADGE

const BADGE_BY_EXT: Record<string, FileBadgeKind> = {
  doc: 'doc',
  docx: 'doc',
  odt: 'doc',
  rtf: 'doc',
  txt: 'doc',
  md: 'doc',
  markdown: 'doc',
  json: 'doc',
  yaml: 'doc',
  yml: 'doc',
  xls: 'sheet',
  xlsx: 'sheet',
  ods: 'sheet',
  csv: 'sheet',
  tsv: 'sheet',
  ppt: 'slides',
  pptx: 'slides',
  odp: 'slides',
  key: 'slides',
  pdf: 'pdf',
}

/** 这个文件名该配哪一类徽章。 */
export function fileBadgeKind(nameOrPath: string): FileBadgeKind {
  const base = nameOrPath.split(/[\\/]/).pop() ?? nameOrPath
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'generic'
  return BADGE_BY_EXT[base.slice(dot + 1).toLowerCase()] ?? 'generic'
}

/** 这个文件名该配哪张徽章图。 */
export function fileBadgeUrl(nameOrPath: string): string {
  return FILE_BADGE[fileBadgeKind(nameOrPath)]
}

/**
 * 动态素材（6 秒可循环、无音轨的 H.264）。
 *
 * 用法固定：`<video autoPlay loop muted playsInline poster={对应静态图}>`，
 * 并且**必须**在 prefers-reduced-motion 下退化成那张 poster 静态图
 * （见 DESIGN.md §7「视频规则」）。
 */
export const MOTION = {
  /** 登录页环境背景（羊皮纸上的标本拼贴，光影浮动）。poster: heroLogin */
  login: '/art/motion/login-ambient.mp4',
  /** 空状态环境循环（放大镜下浮尘）。poster: emptyRoom */
  empty: '/art/motion/empty-ambient.mp4',
  /** 后台概览页横幅（黄铜仪表盘齿轮转动，左侧留白可压标题）。poster: adminOverview */
  adminOverview: '/art/motion/admin-overview-ambient.mp4',
} as const
