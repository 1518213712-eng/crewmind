/*
 * dm 房展示语义的唯一落点 —— protocol.ts Room.kind 'dm' 注释规定：
 * "`name` 存两人名字的组合作兜底；客户端 SHOULD 显示"对方"的名字和头像
 * （对每个观看者各自不同）"。dm 房恰好两个人类成员（memberIds），"对方"
 * 就是除当前用户之外的那一个。
 *
 * 单独抽出来是因为这份解析要在四处各自独立用到：侧栏行、房间页眉、
 * 转发目标选择器、私聊详情——四处都不该各写一份"找出不是我的那个 id"。
 */
import type { Room, User } from '@shared/protocol'

/** dm 房里"对方"的 userId；不是 dm 房或找不到当前用户时返回 null。 */
export function dmCounterpartId(room: Room, currentUserId: string | null | undefined): string | null {
  if (room.kind !== 'dm' || !currentUserId) return null
  return room.memberIds.find((id) => id !== currentUserId) ?? null
}

export interface DmDisplay {
  counterpartId: string | null
  /** 对方的当前名字；`usersById` 里还查不到时退回 room.name 这个兜底组合名。 */
  name: string
  avatar?: string
}

/** `usersById` 传 AppContext 的 `state.users` 目录（登录即拉取，覆盖全部账号）。 */
export function dmDisplay(
  room: Room,
  currentUserId: string | null | undefined,
  usersById: Record<string, User>,
): DmDisplay {
  const counterpartId = dmCounterpartId(room, currentUserId)
  const counterpart = counterpartId ? usersById[counterpartId] : undefined
  return { counterpartId, name: counterpart?.name ?? room.name, avatar: counterpart?.avatar }
}
