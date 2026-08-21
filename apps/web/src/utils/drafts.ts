/*
 * 草稿持久化（Wave A5，2026-08-21）—— localStorage 按 roomId 存一份，切房间/
 * 刷新后输入框内容还在，会话行显示「[草稿] …」前缀（微信语义）。
 *
 * 引用态一并存：草稿如果是"正在回复某条消息"时写的，刷新回来后引用条也该
 * 还在——不然用户以为自己在回一条消息，结果发出去变成了普通消息。
 *
 * 只存本地、不过协议：草稿从来不是"消息"，服务端不需要知道它的存在。
 * 空文本视为没有草稿（写入时直接删键，不留一条 text: '' 的死记录）。
 */

const PREFIX = 'crewmind_draft_'

export interface Draft {
  text: string
  replyTo?: { messageId: string; senderName: string; digest: string }
}

/** RoomList 需要在草稿变化时（哪怕不是自己发起的这次渲染）跟着刷新摘要前缀。 */
export const DRAFT_CHANGED_EVENT = 'crewmind:draft-changed'

function key(roomId: string): string {
  return `${PREFIX}${roomId}`
}

export function loadDraft(roomId: string): Draft | null {
  try {
    const raw = localStorage.getItem(key(roomId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Draft>
    if (typeof parsed.text !== 'string' || !parsed.text) return null
    return {
      text: parsed.text,
      replyTo:
        parsed.replyTo &&
        typeof parsed.replyTo.messageId === 'string' &&
        typeof parsed.replyTo.senderName === 'string' &&
        typeof parsed.replyTo.digest === 'string'
          ? parsed.replyTo
          : undefined,
    }
  } catch {
    // 隐私模式 / 存储被清 / 脏 JSON —— 一律当没有草稿，不让 Composer 崩掉
    return null
  }
}

/** 空文本 = 清空草稿（不留死记录）。每次改动顺手广播一次，供 RoomList 跟随。 */
export function saveDraft(roomId: string, draft: Draft): void {
  try {
    if (!draft.text) {
      localStorage.removeItem(key(roomId))
    } else {
      localStorage.setItem(key(roomId), JSON.stringify(draft))
    }
  } catch {
    // 存不下就只在这次会话内存在于组件 state 里，不是致命的
  }
  try {
    window.dispatchEvent(new CustomEvent(DRAFT_CHANGED_EVENT, { detail: { roomId } }))
  } catch {
    // ignore
  }
}

export function clearDraft(roomId: string): void {
  try {
    localStorage.removeItem(key(roomId))
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent(DRAFT_CHANGED_EVENT, { detail: { roomId } }))
  } catch {
    // ignore
  }
}
