/*
 * 通过既有的 CrewmindSocket 发送**新增协议帧**（recall_message / mark_read /
 * 带 clientMsgId 的 send_message）的小逃生口。
 *
 * 为什么不直接给 ws.ts 加方法：本轮施工的文件所有权表里 ws.ts 归另一条
 * 施工线，为避免撞车，这里借用它私有的 send() —— 私有只是 TS 编译期的
 * 可见性，运行时方法就在实例上。send() 自带 readyState === OPEN 检查，
 * 连接没开就静默丢弃；"没发出去"的兜底由调用方负责（发送走 pending 队列的
 * 超时 + 重连重发，mark_read / recall 本来就是尽力而为的幂等上报）。
 */

import type { ClientFrame } from '@shared/protocol'
import type { CrewmindSocket } from '../ws'

export function sendClientFrame(socket: CrewmindSocket | null | undefined, frame: ClientFrame): void {
  if (!socket) return
  ;(socket as unknown as { send: (f: ClientFrame) => void }).send(frame)
}

/** 乐观消息的 clientMsgId。uuid 优先，老环境退化到时间戳 + 随机串。 */
export function newClientMsgId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // ignore — fall through to the manual id
  }
  return `cm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
