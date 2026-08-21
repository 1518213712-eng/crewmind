/*
 * 工作台会话的显示名规则（体验补全 F1，2026-08-21）——WorkbenchList.tsx
 * （侧栏行）和 WorkbenchView.tsx（会话头部）各自都要判断"这个房间名是不是
 * 用户自己起的"，抽成一份共享常量/函数，避免两处各写一份容易踩偏的字符串
 * 字面量比较。
 *
 * 新会话创建时（AppContext.createRoom）房间名永远是这个占位字符串——
 * 只要它还没被 PATCH /api/rooms/:id 改过，房间名对工作台模式没有产品意义，
 * 显示上退回同事的名字；一旦用户重命名过（房间名不再等于这个占位串），
 * 就优先显示用户起的名字。
 */

export const WORKBENCH_DEFAULT_NAME = '工作台会话'

/** `roomName` 是否已经被用户自己重命名过（而不是仍停留在创建时的占位名）。 */
export function isCustomWorkbenchName(roomName: string | undefined): boolean {
  return !!roomName && roomName !== WORKBENCH_DEFAULT_NAME
}

/** 会话的显示名：用户改过名就显示那个名字，否则退回同事名字（或占位文案）。 */
export function workbenchDisplayName(roomName: string | undefined, agentName: string): string {
  return isCustomWorkbenchName(roomName) ? (roomName as string) : agentName
}
