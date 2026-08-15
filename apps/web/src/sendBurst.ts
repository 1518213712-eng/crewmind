/*
 * ★ 签名时刻其一的运行时 —— 发送迸发的那一小把粒子（v4）。
 *
 * 光环、冲击波、按钮的弹跳全部是纯 CSS（global.css 的 cm-send-charge /
 * cm-send-burst / cm-send-kick）。CSS 唯一做不了的是**朝随机方向飞出去的
 * 十几个点**，所以这里有这么二十行 JS。
 *
 * 三条纪律：
 *   1. **粒子只在发送的那一刻存在。** 生成 → 1 秒后整层 DOM 移除。
 *      页面上不会有一个常驻的粒子系统，也没有 rAF 循环 —— 动画由 CSS 跑，
 *      JS 只负责生和死。
 *   2. **数量克制**：12 颗。方向 04 的原型是 14 颗且绑在每次点击上；
 *      这里只绑发送这一个动作，所以宁可再少两颗。
 *   3. **prefers-reduced-motion 下一个节点都不生成**（不是"生成了再停"）——
 *      对晕动症用户和低电量设备，不做比做完再暂停更诚实。
 *
 * 层被挂在 document.body 而不是按钮里：按钮所在的 composer 是
 * `overflow: hidden` 的一块玻璃，粒子在里面会被裁成一个方块。
 */

const PARTICLE_COUNT = 12
const LIFETIME_MS = 1000

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 从 `anchor` 的中心迸出一把粒子。
 * 调用点只需要在真正发出消息的那一行调一次，不需要任何状态或定时器。
 */
export function fireSendBurst(anchor: HTMLElement | null): void {
  if (!anchor || prefersReducedMotion()) return

  const rect = anchor.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return

  const layer = document.createElement('span')
  layer.className = 'cm-burst-layer'
  layer.setAttribute('aria-hidden', 'true')
  layer.style.transform = `translate(${rect.left + rect.width / 2}px, ${rect.top + rect.height / 2}px)`

  for (let i = 0; i < PARTICLE_COUNT; i += 1) {
    const dot = document.createElement('i')
    // 角度整体偏上：消息是"发上去"的，粒子跟着那个方向散开才对得上手感
    const angle = Math.random() * Math.PI * 2
    const distance = 24 + Math.random() * 66
    dot.style.setProperty('--dx', `${(Math.cos(angle) * distance).toFixed(1)}px`)
    dot.style.setProperty('--dy', `${(Math.sin(angle) * distance - 16).toFixed(1)}px`)
    dot.style.setProperty('--pd', `${520 + Math.random() * 360}ms`)
    dot.style.setProperty('--size', `${(2.6 + Math.random() * 3).toFixed(1)}px`)
    layer.appendChild(dot)
  }

  document.body.appendChild(layer)
  window.setTimeout(() => layer.remove(), LIFETIME_MS)
}
