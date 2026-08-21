/*
 * 素材接线层（v4「双主题」）—— 头像池 + 插画 + 视频，全部按主题取用。
 *
 * ---------------------------------------------------------------------------
 * 双族目录约定（与 public/art/MANIFEST.md 第二轮一致）
 * ---------------------------------------------------------------------------
 *   静态插画   `/art/<base>-light.jpg` 与 `/art/<base>-dark.jpg`
 *   头像       `/art/avatars/<name>.jpg` 与 `/art/avatars-dark/<name>.jpg`
 *              —— **文件名完全一致**，只换目录前缀，哈希→动物的映射不动
 *   视频       `/art/motion/<base>-light.mp4` 与 `-dark.mp4`
 *
 * 所以取素材永远只是一次字符串拼接，不需要为每个文件写一条分支。
 * 深色缺图的分区（后台 8 个里有 4 个没做深色）走**回落**：用浅色图 +
 * `.cm-art-dim` 压暗滤镜，见 `artProps()` 与 global.css。
 *
 * 协议里的 `AgentMember.avatar` 是 emoji / 短文本，这里**不改协议**：
 * 头像文件是按 agent id 做确定性哈希从池子里选的，零协议改动、零服务端改动。
 */

import type { ResolvedTheme } from './theme'

/** 池子里每张头像的文件名（不含扩展名）。 */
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

/**
 * 头像图片的 URL。
 *
 * **主题只换目录，不换文件名** —— 两族是同一套动物、同样的构图，
 * 深色版只是换成深炭黑底 + 发光陶土线稿。哈希映射因此完全稳定：
 * 换主题时同一个 agent 还是同一只动物，只是"在灯下"变成了"在暗处"。
 */
export function avatarUrlForId(id: string, theme: ResolvedTheme = 'light'): string {
  const dir = theme === 'dark' ? '/art/avatars-dark' : '/art/avatars'
  return `${dir}/${avatarKeyForId(id)}.jpg`
}

/**
 * 人类成员没有动物标记 —— 他们用姓名首字的字母牌，
 * 和 agent 的几何动物形成"人 / 非人"的一眼区分。
 */
export function humanInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}

/**
 * 小柯（管家）不是某一位 agent，而是入口本身，所以它固定用一张图，不参与随机分配。
 *
 * v4.1 起它有了**专属的双族品牌记号**（抽象舵轮 + 「柯」意象的方核）：
 * 同事是几何动物标记，小柯是一枚器物标记 —— 一眼分得出"这不是同事之一，
 * 这是这台设备本身"。两族同名不同目录的约定在这里不适用（它只有一张，
 * 不进池子），所以直接按 `-light` / `-dark` 后缀拼。
 */
export function butlerAvatarUrl(theme: ResolvedTheme = 'light'): string {
  return `/art/butler-${theme}.jpg`
}

/**
 * 兼容旧调用点用的常量（浅色一族）。**新代码一律用 `butlerAvatarUrl(theme)`**
 * —— 深色下这张浅底图会亮得刺眼。
 */
export const BUTLER_AVATAR_URL = butlerAvatarUrl('light')

/* ==========================================================================
 * 人类的预置头像库（`User.avatar === 'preset:<id>'`）
 * ==========================================================================
 *
 * 12 枚**抽象几何个人标记**：同心弧、人字、晶格、轨道…… 刻意不用动物 ——
 * 动物标记是 agent 的身份语言（§8.2），人和非人必须一眼分得开。
 *
 * 与插画不同，预置头像**只有一族**：它们在 36px 上就是一枚记号，做双族
 * 等于把同一枚记号画两遍还要维护两份。所以生成时就要求中性中调底
 * （既不是纯白也不是纯黑），两个主题下都不违和。
 */
export const PRESET_AVATARS = [
  'arc',
  'chevron',
  'hex',
  'orbit',
  'wave',
  'prism',
  'grid',
  'spiral',
  'facet',
  'beam',
  'loop',
  'nodes',
] as const

export type PresetAvatarId = (typeof PRESET_AVATARS)[number]

const PRESET_PREFIX = 'preset:'

/**
 * `User.avatar` 里的 `preset:<id>` → 本地素材 URL。
 *
 * 认不出的 id 返回 null（而不是拼一个 404 的路径）：服务端只校验
 * `preset:` + 小写字母数字连字符的**形状**，不校验这个 id 我们真有图，
 * 所以"未来某个客户端存了个我们没有的 preset"是必须兜住的情况 ——
 * 调用点会退回首字牌，而不是显示一个碎图标。
 */
export function presetAvatarUrl(avatar: string | undefined | null): string | null {
  if (!avatar || !avatar.startsWith(PRESET_PREFIX)) return null
  const id = avatar.slice(PRESET_PREFIX.length)
  return (PRESET_AVATARS as readonly string[]).includes(id) ? `/art/presets/${id}.jpg` : null
}

/** 预置库里这一枚的 URL（头像选择器用）。 */
export function presetAssetUrl(id: PresetAvatarId): string {
  return `/art/presets/${id}.jpg`
}

/** 这个 `User.avatar` 是需要鉴权拉取的服务端地址吗？（上传的头像走这条路） */
export function isUploadedAvatar(avatar: string | undefined | null): boolean {
  return !!avatar && !avatar.startsWith(PRESET_PREFIX)
}

/* ==========================================================================
 * 插画：base 名 + 每族的可用性
 * ========================================================================== */

/**
 * `light` / `dark` 分别标记该 base 是否有对应主题的素材。
 * 缺的那一族由 `artProps()` 回落到另一族并加压暗滤镜，
 * **调用点因此不需要知道哪些图缺**。
 */
interface ArtEntry {
  base: string
  light: boolean
  dark: boolean
}

const ART_TABLE = {
  /* --- 登录页主视觉（16:9 横幅，双族齐全） --- */
  heroLogin: { base: 'hero-login', light: true, dark: true },

  /* --- 空状态。名字是**场景**，不是画的内容 —— 换素材时不用改调用点。 --- */
  /** 还没选群聊：空画框 + 中心微光点 */
  emptyRoom: { base: 'empty-noroom', light: true, dark: true },
  /** 群里还没有人说话：极简对话气泡轮廓 */
  emptyNewRoom: { base: 'empty-nomessages', light: true, dark: true },
  /** 文件夹为空 */
  emptyFolder: { base: 'empty-folder', light: true, dark: true },
  /** 搜索无结果 */
  emptySearch: { base: 'empty-search', light: true, dark: true },
  /** 没有任务 */
  emptyTasks: { base: 'empty-tasks', light: true, dark: true },
  /** 额度 / 预算无数据 */
  emptyBudget: { base: 'empty-quota', light: true, dark: true },
  /*
   * 下面三个场景第二轮没有专属素材（见 MANIFEST 缺口）。
   * 不新造名字、也不留空 —— 复用语义最近的一张，双族都在，视觉不掉队。
   */
  /** 没有已归档的群 */
  emptyArchived: { base: 'empty-folder', light: true, dark: true },
  /** 同事栏里还没有 agent */
  emptyColleagues: { base: 'empty-noroom', light: true, dark: true },
  /** 还没接入 MCP 服务器 */
  emptyConnectors: { base: 'empty-folder', light: true, dark: true },

  /*
   * 管理后台 8 分区的题图曾经计划过（admin-overview.jpg 等，MANIFEST 第二轮），
   * 但 v5 明确取消了这个设计（DESIGN.md §0.5「背景动效」一行：两个主题都没有
   * 背景动效/题图，画布是纯色）——没有任何调用点引用过这组 key，素材本身也还是
   * 未更新的陶土橙内容（MANIFEST 第五轮说明）。整段删掉，不留死引用。
   */
} as const satisfies Record<string, ArtEntry>

export type ArtKey = keyof typeof ART_TABLE

/** 这张图在这个主题下的 URL（缺图时回落到另一族）。 */
export function artUrl(key: ArtKey, theme: ResolvedTheme): string {
  const entry: ArtEntry = ART_TABLE[key]
  const variant = entry[theme] ? theme : theme === 'dark' ? 'light' : 'dark'
  return `/art/${entry.base}-${variant}.jpg`
}

/** 这张图在这个主题下是**回落**来的吗？是的话调用点要压暗。 */
export function artIsFallback(key: ArtKey, theme: ResolvedTheme): boolean {
  return !ART_TABLE[key][theme]
}

/**
 * `<img>` 的一整套 props。调用点写成：
 *
 *   <img {...artProps('emptyRoom', theme, 'timeline-empty-plate')} alt="" />
 *
 * 这样"深色缺图要压暗"这件事只活在这一个函数里，二十个调用点谁也不用知道。
 */
export function artProps(
  key: ArtKey,
  theme: ResolvedTheme,
  className?: string,
): { src: string; className: string } {
  const dim = artIsFallback(key, theme)
  return {
    src: artUrl(key, theme),
    className: [className, dim ? 'cm-art-dim' : null].filter(Boolean).join(' '),
  }
}

/* ==========================================================================
 * 文件类型徽章 —— v3 起是内联几何 SVG，不再是素材
 * ==========================================================================
 * `<FileBadge>` 画的是 5 枚内联字形，颜色走 currentColor，
 * **所以它是全站唯一一处天生双主题、一行都不用改的素材**。
 * 这里只保留扩展名 → 字形的映射。
 */

const BADGE_KINDS = ['doc', 'sheet', 'slides', 'pdf', 'generic'] as const
export type FileBadgeKind = (typeof BADGE_KINDS)[number]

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

/** 这个文件名该配哪一类徽章。认不出的一律落到 generic，永远有图。 */
export function fileBadgeKind(nameOrPath: string): FileBadgeKind {
  const base = nameOrPath.split(/[\\/]/).pop() ?? nameOrPath
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'generic'
  return BADGE_BY_EXT[base.slice(dot + 1).toLowerCase()] ?? 'generic'
}

/* ==========================================================================
 * 动态素材（6 秒可循环、无音轨的 H.264，每段 ≤400KB）
 * ==========================================================================
 * 用法固定，四条规矩一条都不许省（DESIGN.md §7.2）：
 *   muted + autoPlay + loop + playsInline、必须带 poster、
 *   `prefers-reduced-motion` 下**根本不渲染 <video>**、同屏最多一段。
 * 组件用 <AmbientVideo>，它已经把四条都实现好了。
 */

interface MotionEntry {
  base: string
  light: boolean
  dark: boolean
  /** 这段视频的 poster / reduced-motion 替身。 */
  poster: ArtKey
}

const MOTION_TABLE = {
  /**
   * 登录页环境背景。v5.0 一度撤掉了登录页的图版/视频主视觉，改成纯色
   * 居中卡片；v5.1 定版黑+紫时保留了这一条接线，但形态从 v4 占 46% 宽的
   * 半屏主视觉降级成**铺满视口、压得很暗的背景层**（见 `JoinPage.tsx` /
   * `styles/join.css` 的 `.join-backdrop`）——卡片完全不透明，视频只是
   * 一点点若有若无的氛围，加载与否都不影响登录表单的可读性。
   */
  login: { base: 'login-ambient', light: true, dark: true, poster: 'heroLogin' },
  /**
   * 空状态环境循环。素材已生成（浅色一族），但**目前刻意没有接线** ——
   * 空状态位于工作画布内，而 DESIGN.md §7.0「背景运动强度分级」规定
   * 工作画布在浅色下零持续运动。空态现在只铺静态图。
   * 将来若把空态判定为装饰区，接上这一条即可（调用点见 MainLayout）。
   */
  empty: { base: 'empty-ambient', light: true, dark: false, poster: 'emptyRoom' },
  /**
   * 工作台氛围环境。MANIFEST 第六轮素材，双族齐全 —— 用户明确要求把视频
   * 素材请回登录之外的界面（自动登录的用户天天看不到登录页）。接线在
   * 主空态（MainLayout）与后台概览横幅（AdminSystemPage）各一处，
   * 遵守「同屏最多一段」纪律：两处不同屏，各自合规。
   * poster 复用既有的 `emptyRoom` 插画（跟 login 条目复用 `heroLogin`
   * 同一约定）——旁边另存的 `workspace-ambient-*-poster.jpg` 是取自
   * 视频首帧的独立素材，留档但不通过 ArtKey 系统接线，见 MANIFEST。
   */
  workspaceAmbient: { base: 'workspace-ambient', light: true, dark: true, poster: 'emptyRoom' },
  /**
   * v6 全站背景视频（AppBackdrop.tsx 专用，取代 v5.1 的 chatWallpaper）——
   * 铺在整个 app 外壳最底下（侧栏 + 主区共用同一段，不再是"进了群聊才有"
   * 的per-room 壁纸）。深色是落地页 hero.mp4 本体的应用专用压缩编码
   * （1280×720 / CRF24 / 去音轨，见 P3 施工记录）；浅色是
   * design/assets-restyle/crewmind-bg-light-v1.mp4 的专属转译（同样去
   * 音轨/封面图）。**容缺**：AppBackdrop 监听 <video> 的 onError，拉不到
   * 就整层收起（纯色画布顶上），不报错、不重试刷屏。poster 复用
   * `emptyRoom`插画（跟 workspaceAmbient 同一约定）。
   */
  appBg: { base: 'app-bg', light: true, dark: true, poster: 'emptyRoom' },
} as const satisfies Record<string, MotionEntry>

export type MotionKey = keyof typeof MOTION_TABLE

/**
 * 这个主题下该放哪段视频；这一族没有视频就返回 null ——
 * 调用点据此只渲染 poster 静态图，**不要**去放另一个主题的视频
 * （深色页面上放一段浅底的循环，比没有视频难看得多）。
 */
export function motionUrl(key: MotionKey, theme: ResolvedTheme): string | null {
  const entry: MotionEntry = MOTION_TABLE[key]
  if (!entry[theme]) return null
  return `/art/motion/${entry.base}-${theme}.mp4`
}

export function motionPosterKey(key: MotionKey): ArtKey {
  return MOTION_TABLE[key].poster
}
