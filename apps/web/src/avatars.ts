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
  emptyRoom: '/art/empty-room.jpg',
  emptyFolder: '/art/empty-folder.jpg',
  emptySearch: '/art/empty-search.jpg',
  emptyNewRoom: '/art/empty-newroom.jpg',
  /** 空态：还没接入 MCP 服务器（黄铜接头与线缆图版） */
  emptyConnectors: '/art/empty-connectors.jpg',
  /** 空态：同事栏里还没有 agent（空着的栖木与未刻字的铭牌）。 */
  emptyColleagues: '/art/empty-colleagues.jpg',
  loadingOrrery: '/art/loading-orrery.jpg',
  loadingHourglass: '/art/loading-hourglass.jpg',
  loadingCompass: '/art/loading-compass.jpg',
} as const
