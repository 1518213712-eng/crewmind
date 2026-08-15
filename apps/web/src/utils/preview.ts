/*
 * 群列表最近消息预览（微信式）的纯函数：摘要文案与时间标签。
 *
 * 服务端在 RoomLastMessage.text 里已经把特殊形态备好（文件 → «[文件] 名称»、
 * 合并转发 → 标题、撤回 → «撤回了一条消息»），客户端只负责拼发送者前缀；
 * 服务端帧没到位时（并行施工期），本地也能从一条 ChatMessage 推导出同样的
 * 摘要 —— 两条路产出同一种文案，room_preview 到了就以服务端为准覆盖。
 */

import type { ChatMessage, RoomLastMessage } from '@shared/protocol'

/** 服务端约定的撤回摘要文案（客户端在前面拼发送者名）。 */
export const RECALL_DIGEST_TEXT = '撤回了一条消息'

/** 本地从一条实时消息推导 RoomLastMessage.text（与服务端约定同构）。 */
export function messageDigestText(message: ChatMessage): string {
  if (message.recalledAt) return RECALL_DIGEST_TEXT
  if (message.file) return `[文件] ${message.file.name}`
  if (message.forward) return message.forward.title
  return message.text
}

/**
 * 群列表那一行摘要：`发送者: 内容`。
 * 自己发的显示「你: 」，系统消息不带发送者，撤回显示「XX 撤回了一条消息」。
 */
export function roomDigestLabel(lastMessage: RoomLastMessage, myUserId: string | null): string {
  const own = myUserId !== null && lastMessage.senderId === myUserId
  // 按协议的显式标志判断，不比对文案 —— 有人手打出「撤回了一条消息」
  // 这七个字不该被当成撤回。
  if (lastMessage.recalled) {
    return own ? '你撤回了一条消息' : `${lastMessage.senderName} 撤回了一条消息`
  }
  if (lastMessage.kind === 'system') return lastMessage.text
  return `${own ? '你' : lastMessage.senderName}: ${lastMessage.text}`
}

/** 时间线里撤回消息原位那行系统字。 */
export function recallSysLine(senderId: string, senderName: string, myUserId: string | null): string {
  return myUserId !== null && senderId === myUserId ? '你撤回了一条消息' : `${senderName} 撤回了一条消息`
}

/** 群列表右上角的时间：今天 HH:mm，昨天「昨天」，更早 M月D日。 */
export function formatListTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const startOf = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayDiff = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (dayDiff <= 0) {
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `${hh}:${mm}`
  }
  if (dayDiff === 1) return '昨天'
  return `${d.getMonth() + 1}月${d.getDate()}日`
}
