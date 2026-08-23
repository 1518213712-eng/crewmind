/*
 * 主题（v4「双主题」）—— 浅色「精密仪器」/ 深色「暗夜引擎」。
 *
 * 三档偏好，不是两档：
 *   light  永远浅色
 *   dark   永远深色
 *   system 跟随操作系统的 prefers-color-scheme，**并且实时跟随它的变化**
 *
 * 落地方式全站只有一处：`<html data-theme="light|dark">`。
 * tokens.css 的 §B / §C 按这个属性重取整个语义层，组件一行都不用改。
 *
 * ---------------------------------------------------------------------------
 * 为什么没有 React Context / 没有进 store
 * ---------------------------------------------------------------------------
 * 主题是**纯 UI 偏好**：它不参与协议、不进 store 的数据结构、刷新后从
 * localStorage 复原就够了。用 `useSyncExternalStore` 订阅一个模块级的小 store，
 * 好处是任何组件（甚至非组件代码）都能读，而不用在树上挂一层 Provider。
 *
 * 首帧无闪变（FOUC）由 **index.html 的内联脚本**负责：它在 paint 之前就把
 * data-theme 写好了。这个模块启动时做的是"对齐"而不是"首次设置"——
 * 如果两边算出来的结果一样（正常情况），DOM 一个字节都不会变。
 */

export type ThemePref = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

/** localStorage 的键。index.html 的内联脚本里写着同一个字面量，改这里要同时改那里。 */
export const THEME_STORAGE_KEY = 'crewmind:theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

const THEME_LABEL: Record<ThemePref, string> = {
  light: '浅色',
  dark: '深色',
  system: '跟随系统',
}

/** 三档的显示顺序与文案。设置里的分段控件与侧栏快捷钮共用这一份。 */
export const THEME_OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'light', label: THEME_LABEL.light },
  { value: 'dark', label: THEME_LABEL.dark },
  { value: 'system', label: THEME_LABEL.system },
]

export function themeLabel(pref: ThemePref): string {
  return THEME_LABEL[pref]
}

function isPref(value: unknown): value is ThemePref {
  return value === 'light' || value === 'dark' || value === 'system'
}

function readStored(): ThemePref {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY)
    return isPref(raw) ? raw : 'system'
  } catch {
    // 隐私模式 / 存储被禁用：不是错误，跟随系统就好。
    return 'system'
  }
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(DARK_QUERY).matches
}

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref
  return systemPrefersDark() ? 'dark' : 'light'
}

/* --------------------------------------------------------------------------
 * 模块级 store
 * -------------------------------------------------------------------------- */

let pref: ThemePref = readStored()
let resolved: ResolvedTheme = resolveTheme(pref)

const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

/**
 * 把当前状态写进 DOM。
 *
 * `data-theme` 是**唯一**被 CSS 读的属性；`data-theme-pref` 只是给
 * 「跟随系统」这一档留个可读的痕迹（调试与 e2e 用），CSS 不依赖它。
 */
function paint(): void {
  const root = document.documentElement
  if (root.dataset.theme !== resolved) root.dataset.theme = resolved
  if (root.dataset.themePref !== pref) root.dataset.themePref = pref
  root.style.colorScheme = resolved
}

/**
 * 切换主题时短暂关掉所有过渡。
 *
 * 没有这一句，一次换肤会让全站几百个元素同时跑一遍 background/color 过渡 ——
 * 在长列表上就是一次几百毫秒的掉帧，而且颜色是"洇"过去的，不是"换"过去的。
 * 换肤应该像啪一下拉了个闸。
 */
let unlockTimer: number | undefined
function withoutTransitions(mutate: () => void): void {
  const root = document.documentElement
  root.classList.add('cm-theme-swapping')
  mutate()
  // 强制一次重排，让新皮肤在"没有过渡"的状态下落定
  void root.offsetWidth
  window.clearTimeout(unlockTimer)
  unlockTimer = window.setTimeout(() => root.classList.remove('cm-theme-swapping'), 60)
}

export function getThemePref(): ThemePref {
  return pref
}

export function getResolvedTheme(): ResolvedTheme {
  return resolved
}

export function setThemePref(next: ThemePref): void {
  if (next === pref) return
  pref = next
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // 存不下就只在本次会话生效，不该因此拒绝换肤。
  }
  const nextResolved = resolveTheme(next)
  if (nextResolved === resolved) {
    paint()
    emit()
    return
  }
  resolved = nextResolved
  withoutTransitions(paint)
  emit()
}

/** 侧栏深色带上那枚快捷钮：三档循环 浅色 → 深色 → 跟随系统。 */
export function cycleThemePref(): ThemePref {
  const order: ThemePref[] = ['light', 'dark', 'system']
  const next = order[(order.indexOf(pref) + 1) % order.length] as ThemePref
  setThemePref(next)
  return next
}

/* --------------------------------------------------------------------------
 * 跟随系统：监听 prefers-color-scheme 的变化
 * --------------------------------------------------------------------------
 * 只有 pref === 'system' 时才生效，但监听器**一直挂着** —— 用户可能在系统
 * 换了配色之后才把偏好切回「跟随系统」，那时候我们必须已经知道最新的系统值。
 */
if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia(DARK_QUERY)
  const onChange = (): void => {
    if (pref !== 'system') return
    const nextResolved = systemPrefersDark() ? 'dark' : 'light'
    if (nextResolved === resolved) return
    resolved = nextResolved
    withoutTransitions(paint)
    emit()
  }
  // Safari < 14 只有 addListener；两个都试一次，不为一个老浏览器写分支判断。
  if (mq.addEventListener) mq.addEventListener('change', onChange)
  else if ((mq as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener) {
    ;(mq as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(onChange)
  }
}

// 与内联脚本对齐（正常情况下这一步不改动任何 DOM）
if (typeof document !== 'undefined') paint()

/* --------------------------------------------------------------------------
 * React 绑定
 * -------------------------------------------------------------------------- */

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// React 18 的 useSyncExternalStore。放在文件底部是为了让上面的部分保持零 React 依赖。
import { useSyncExternalStore } from 'react'

/** 当前**生效**的主题。素材按主题切换时用这个，不要用偏好。 */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribe, getResolvedTheme, () => 'light' as ResolvedTheme)
}

/** 当前**偏好**（含「跟随系统」）。只有设置界面需要它。 */
export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, getThemePref, () => 'system' as ThemePref)
}
