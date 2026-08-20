import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { AppProvider } from './store/AppContext'
/*
 * 主题（v4「双主题」）。import 本身就是初始化：
 * 模块加载时与 index.html 的内联脚本对齐一次，并挂上 prefers-color-scheme
 * 的监听器。放在样式表之前，因为它只碰 <html data-theme>，不碰任何 CSS。
 */
import './theme'
import './styles/tokens.css'
import './styles/global.css'
/*
 * 全站玻璃层放在最后一个 import —— ES 模块按声明顺序求值，组件 CSS 是通过
 * 上面的 `./App` 这条链先被注入的，所以这一句保证玻璃材质稳定地压过它们。
 * 顺序有意义，别调换。
 */
import './styles/glass.css'

/*
 * 按压光斑的落点（v3「点击质感」）。
 *
 * CSS 画得出光斑，却不知道你点在了控件的哪个位置 —— 这个监听器就干这一件事：
 * 把点击点换算成控件内部的百分比，写进 --press-x / --press-y，
 * 剩下的（径向渐变、130ms 晕开、scale(0.97)）全部由 global.css 的
 * `.cm-pressable` 完成。
 *
 * 全站**只有这一个监听器**，挂在 document 上做事件委托：
 *   · 不用给几百个按钮各挂一个；
 *   · capture 阶段跑，早于 React 的合成事件，光斑和按下是同一帧；
 *   · passive，不阻塞滚动；
 *   · 命中不了可点元素就立刻返回，非交互区域的点击几乎零成本。
 *
 * 为什么匹配的是 `button` 而不只是 `.cm-pressable`：
 * 按压光斑是通过 **glass.css 的选择器组**铺到全站按钮上的（和三档玻璃同一个
 * 做法），那些按钮身上并没有 `.cm-pressable` 这个类。只认类名的话，
 * 落点变量永远写不进去，光斑就只会从控件正中间冒出来 —— 效果还在，
 * "从你点的地方晕开"这件事却没了。
 * 给一个没用到这两个变量的按钮写两个自定义属性是无害的，成本也可以忽略，
 * 所以这里宁可放宽匹配，也不要漏掉。
 */
document.addEventListener(
  'pointerdown',
  (event) => {
    const target = (event.target as Element | null)?.closest?.(
      'button, .cm-pressable, [role="button"]',
    )
    if (!(target instanceof HTMLElement)) return
    const rect = target.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    target.style.setProperty('--press-x', `${((event.clientX - rect.left) / rect.width) * 100}%`)
    target.style.setProperty('--press-y', `${((event.clientY - rect.top) / rect.height) * 100}%`)
  },
  { capture: true, passive: true },
)

/*
 * PWA：Service Worker 注册（2026-08-16）。
 *
 * 只在生产 build 注册 —— dev 下 SW 会把模块响应缓存住，和 Vite 的热更打架，
 * 排查起来极其折磨（改了代码页面却在跑旧的）。缓存策略全部在 public/sw.js：
 * app shell 预缓存、静态资源 stale-while-revalidate、/api 与 /ws 一律不拦截。
 * 注册失败静默：SW 是渐进增强，不该拦住应用本体。
 *
 * scope 是 '/app/'（2026-08-20 起应用整体搬到 /app/，站点根路径是产品落地页）：
 * 脚本仍放在 /sw.js（根目录），但把作用域收窄到应用自己的路径，落地页因此
 * **完全不经过 SW**——它是一份静态页，不该被 app-shell 的导航缓存策略接管。
 * 收窄是允许的（只有放宽到脚本目录之外才需要 Service-Worker-Allowed 头）。
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/app/' }).catch(() => {})
  })
}

/*
 * PWA：安装到主屏后的标题栏 / 状态栏颜色跟随主题。
 *
 * index.html 里那两条 media theme-color meta 只认系统的 prefers-color-scheme；
 * 用户在应用内手动选了相反主题（data-theme 由 theme.ts 改写）时，这里把
 * 两条 meta 一起改写成解析后主题的画布色，让 PWA 窗口 chrome 不跟界面打架。
 * 取值与 tokens.css 的 --surface-canvas 对齐（v5 黑紫）。
 */
function syncThemeColorMeta(): void {
  const dark = document.documentElement.dataset.theme === 'dark'
  const color = dark ? '#131118' : '#fbfafc'
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', color))
}
new MutationObserver(syncThemeColorMeta).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
})
syncThemeColorMeta()

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>,
)
