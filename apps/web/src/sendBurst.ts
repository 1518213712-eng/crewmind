/*
 * ★ v4 签名时刻其一的运行时 —— 发送迸发的那一小把粒子。**v5 起退役。**
 *
 * design/DESIGN-v5-draft.md §0.6：「发送迸发粒子」和 v5「没有 blur、没有
 * 背景动画、没有发光」的新气质冲突，整个签名时刻退场，只保留"完成"的
 * 对勾动效（改成无光效版本，见 global.css 的 `.cm-light-check-path`）。
 *
 * 这个文件按施工分工本该被**删除**，但 `Composer.tsx`（不在这次换装的
 * 文件所有权范围内）仍然 `import { fireSendBurst } from '../sendBurst'`
 * 并在 `handleSend()` 里调用它——真删掉这个文件会让 `Composer.tsx` 编译
 * 失败。所以这里先把它降级成一个不生成任何 DOM、不做任何事的空函数，
 * 保持导出签名不变：调用点不用改一行代码，粒子层（`.cm-burst-layer`，
 * global.css 里也已经删掉了对应的 keyframes/规则）就再也不会出现。
 *
 * 下一梯队接手 Composer.tsx 时，可以顺手删掉这次调用和这个文件——
 * 那时候两边都在同一个人手里，删得干净。
 */

export function fireSendBurst(_anchor: HTMLElement | null): void {
  // v5：故意什么都不做。见上面的说明。
}
