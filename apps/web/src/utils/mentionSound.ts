/*
 * @我提示音（默认关）。
 *
 * 偏好只存 localStorage（纯本机 UI 偏好，同主题一个道理，不进 store / 协议）。
 * 声音由 Web Audio 现场合成 —— 一声短促、很轻的双音，没有外部音频文件。
 *
 * 自动播放策略：AudioContext 需要用户先有一次交互才允许出声。正常使用
 * （用户点开开关本身就是交互）必然满足；这里把 resume()/play 的一切失败
 * 都静默吞掉，绝不因为一声提示音抛错。页面不可见时照常尝试播放 ——
 * 只要上下文之前被解锁过，后台响铃正是这个功能的价值所在。
 */

import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'crewmind:mention-sound'
/** 同一时刻多条 @ 只响一声：两次响铃至少间隔 2 秒。 */
const THROTTLE_MS = 2000

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

let enabled = readStored()
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

export function isMentionSoundEnabled(): boolean {
  return enabled
}

export function setMentionSoundEnabled(next: boolean): void {
  if (next === enabled) return
  enabled = next
  try {
    localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
  } catch {
    // 隐私模式写不进去：本次会话内照样生效
  }
  // 开关本身就是一次用户交互 —— 趁机解锁音频上下文
  if (next) ensureContext()
  emit()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** AccountPanel 的开关用这个读偏好。 */
export function useMentionSoundPref(): boolean {
  return useSyncExternalStore(subscribe, isMentionSoundEnabled, () => false)
}

/* ------------------------------------------------------------------------ */

type AudioContextCtor = typeof AudioContext

let ctx: AudioContext | null = null

function ensureContext(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor: AudioContextCtor | undefined =
        typeof AudioContext !== 'undefined'
          ? AudioContext
          : (window as Window & { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
    }
    if (ctx.state === 'suspended') {
      // resume 在没有用户手势时会 reject —— 吞掉，下次交互再试
      void ctx.resume().catch(() => {})
    }
    return ctx
  } catch {
    return null
  }
}

let lastPlayedAt = 0

/**
 * 播一声极轻的提示音。内部自带 ≥2s 节流，可以放心在
 * message 帧与 room_preview 帧两处同时触发 —— 只会响一次。
 */
export function playMentionChime(): void {
  if (!enabled) return
  const now = Date.now()
  if (now - lastPlayedAt < THROTTLE_MS) return
  lastPlayedAt = now

  try {
    const c = ensureContext()
    if (!c || c.state !== 'running') return
    const t0 = c.currentTime + 0.02

    const master = c.createGain()
    master.gain.value = 0.001
    master.connect(c.destination)

    // 两个错开 90ms 的柔和正弦音（E6 → A6），总音量压得很低
    const notes: Array<{ freq: number; at: number }> = [
      { freq: 1318.5, at: 0 },
      { freq: 1760, at: 0.09 },
    ]
    for (const { freq, at } of notes) {
      const osc = c.createOscillator()
      const gain = c.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t0 + at)
      gain.gain.exponentialRampToValueAtTime(0.035, t0 + at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.32)
      osc.connect(gain)
      gain.connect(master)
      osc.start(t0 + at)
      osc.stop(t0 + at + 0.36)
    }
    master.gain.setValueAtTime(1, t0)
  } catch {
    // 提示音失败无声地过去 —— 它是锦上添花，不是功能
  }
}

// 保险：偏好开着时，任何一次点击顺手把（可能被挂起的）上下文解锁
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    () => {
      if (enabled && (!ctx || ctx.state !== 'running')) ensureContext()
    },
    { passive: true },
  )
}
