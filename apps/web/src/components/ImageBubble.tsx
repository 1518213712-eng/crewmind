/*
 * 图片消息（微信 / 飞书式）—— 文件消息的一种**显示形态**，不是第五种主流形态。
 *
 * DESIGN.md §6.0 的白名单只允许四种行。图片没有另开一档：它仍然是「文件消息」
 * （头像 + 名字 + 一件东西），只是那件东西是图本身而不是一张文件卡 ——
 * 就像真的群聊里，发张截图不会先显示一个 `screenshot.png` 的方块让你点开。
 *
 * 三件事值得单独说：
 *
 * 1. **必须走鉴权 blob。** 下载端点要 Bearer 头，`<img src="/api/…">` 带不上，
 *    所以复用 FilePreviewPane 早就用的那一招，抽在 `authImage.ts` 里并加了
 *    LRU 缓存 —— 一屏几十张图 + 滚上滚下，没有缓存就是反复下载。
 * 2. **先占位再淡入。** 缩略图的盒子在字节到达前就按 `--img-msg-max-*` 撑好，
 *    骨架屏铺在里面，图到了再 `cm-media-in` 淡入。否则每张图落地都会把
 *    下面的消息顶一次，长列表读起来像在地震。
 * 3. **灯箱挂在 body 上。** 时间线是个 `overflow` 滚动容器，浮层留在里面
 *    会被裁；用 portal 出去才是真正的全屏。
 */

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../store/AppContext'
import { useAuthImage } from '../authImage'
import { downloadFile } from '../api'
import { IconClose, IconDownload } from './Icons'
import '../styles/imageMessage.css'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])

/*
 * P1 修复：灯箱完全没有缩放。index.html 的 viewport `user-scalable=no`
 * 是刻意的全局门禁（不许改），灯箱自己又是裸 <img>，没有任何自制缩放——
 * 手机上放大图看细节这件事在这个应用里是彻底做不到的。
 *
 * 下面这套是纯 JS 变换缩放，不依赖浏览器原生手势：
 *   · 双击 / 300ms 双 tap 判定：1x ↔ 2.5x，以点击点为锚点缩放
 *   · 双指捏合：1x–4x 连续缩放，锚点跟着两指中点走（同时支持"边捏边移"）
 *   · 放大态单指拖动平移，边界钳制（图不会被拖出画布留出穿帮的空白）
 *   · 桌面滚轮缩放（锚点跟光标），放大态也能用同一套单指/单指针拖动平移
 *     ——Pointer Events 统一了鼠标和触摸，拖动平移这一条鼠标和触屏共用
 *     同一份实现，不必分两套。
 *
 * 全程只操作 imgRef 的内联 transform（不经过 React state），手势期间不
 * 触发任何重渲染——这些手势事件密度高，走 state 会在中端手机上明显卡顿。
 * `zoomRef` 是这份"当下真实缩放态"的唯一权威来源。
 */
const ZOOM_MIN = 1
const ZOOM_MAX = 4
const DOUBLE_TAP_ZOOM = 2.5
/** 两次点击/tap 之间的时间上限——超过这个不算双击，是两次独立单击。 */
const DOUBLE_TAP_MS = 300
/** 两次点击/tap 之间允许的位置漂移（像素）——手指不可能两次点在同一像素上。 */
const DOUBLE_TAP_SLOP = 40
/** 单次按下-抬起之间移动超过这个视为拖动，不算一次 tap。 */
const TAP_MAX_MOVEMENT = 10
/** 按下到抬起超过这个时长不算 tap（长按不该被当成点击）。 */
const TAP_MAX_DURATION_MS = 300

interface ZoomState {
  scale: number
  tx: number
  ty: number
}

function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function midpointOf(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * 平移边界钳制：图的可见范围不能被拖出画布留出穿帮的空白。`imgW`/`imgH`
 * 是图在 scale=1 时的实际渲染尺寸（`offsetWidth`/`offsetHeight`，不受
 * transform 影响），`boxW`/`boxH` 是画布（灯箱容器）尺寸。放大后图比
 * 画布还小的那一维直接钳死在 0（居中，不允许平移）。
 */
function clampTranslate(
  scale: number,
  tx: number,
  ty: number,
  imgW: number,
  imgH: number,
  boxW: number,
  boxH: number,
): { tx: number; ty: number } {
  const maxX = Math.max(0, (imgW * scale - boxW) / 2)
  const maxY = Math.max(0, (imgH * scale - boxH) / 2)
  return {
    tx: Math.min(maxX, Math.max(-maxX, tx)),
    ty: Math.min(maxY, Math.max(-maxY, ty)),
  }
}

/** 这个文件名该按图片渲染吗？扩展名说了算 —— 服务端不告诉我们 MIME。 */
export function isImageFile(nameOrPath: string): boolean {
  const base = nameOrPath.split(/[\\/]/).pop() ?? nameOrPath
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return false
  return IMAGE_EXTS.has(base.slice(dot + 1).toLowerCase())
}

export interface ImageBubbleProps {
  name: string
  /** 下载 / 显示这张图的地址（要 Bearer）。 */
  downloadUrl: string
}

export default function ImageBubble({ name, downloadUrl }: ImageBubbleProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const { src, error } = useAuthImage(downloadUrl, token)
  const [lightbox, setLightbox] = useState(false)

  const lightboxContainerRef = useRef<HTMLDivElement>(null)
  const lightboxImgRef = useRef<HTMLImageElement>(null)
  const zoomRef = useRef<ZoomState>({ scale: 1, tx: 0, ty: 0 })
  // 手势中间态，全部用 ref：这些值每一帧手势都在变，不需要（也不该）触发渲染。
  const activePointers = useRef<Map<number, { x: number; y: number }>>(new Map())
  const panStartRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null)
  const pinchDistRef = useRef<number | null>(null)
  const tapStartRef = useRef<{ x: number; y: number; time: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(null)

  function applyZoomTransform(): void {
    const el = lightboxImgRef.current
    if (!el) return
    const { scale, tx, ty } = zoomRef.current
    el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`
    el.style.cursor = scale > 1.01 ? 'grab' : 'zoom-in'
  }

  function resetZoom(): void {
    zoomRef.current = { scale: 1, tx: 0, ty: 0 }
    applyZoomTransform()
  }

  /** 关闭 / 换图自动复位：每次灯箱重新挂载（打开，或 src 变了）都从 1x 开始。 */
  useEffect(() => {
    if (lightbox && src) resetZoom()
  }, [lightbox, src])

  function containerRect(): DOMRect | null {
    return lightboxContainerRef.current?.getBoundingClientRect() ?? null
  }

  function clampCurrent(scale: number, tx: number, ty: number): { tx: number; ty: number } {
    const img = lightboxImgRef.current
    const box = containerRect()
    if (!img || !box) return { tx, ty }
    return clampTranslate(scale, tx, ty, img.offsetWidth, img.offsetHeight, box.width, box.height)
  }

  /** 以屏幕坐标 (screenX, screenY) 为锚点缩放到 targetScale——那个点在屏幕上
   * 的位置缩放前后不变（双击定点缩放 / 滚轮缩放共用这个）。 */
  function zoomAtPoint(targetScale: number, screenX: number, screenY: number): void {
    const box = containerRect()
    if (!box) return
    const centerX = box.left + box.width / 2
    const centerY = box.top + box.height / 2
    const s0 = zoomRef.current.scale
    const dx = screenX - centerX
    const dy = screenY - centerY
    const s1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, targetScale))
    const rawTx = dx - (s1 * (dx - zoomRef.current.tx)) / s0
    const rawTy = dy - (s1 * (dy - zoomRef.current.ty)) / s0
    const clamped = clampCurrent(s1, rawTx, rawTy)
    zoomRef.current = { scale: s1, tx: clamped.tx, ty: clamped.ty }
    applyZoomTransform()
  }

  /** 双击 / 双 tap 落点：已经放大就退回 1x 居中，否则以这一点为锚点放大到 2.5x。 */
  function toggleZoomAtPoint(screenX: number, screenY: number): void {
    if (zoomRef.current.scale > 1.01) {
      zoomRef.current = { scale: 1, tx: 0, ty: 0 }
      applyZoomTransform()
    } else {
      zoomAtPoint(DOUBLE_TAP_ZOOM, screenX, screenY)
    }
  }

  function onLightboxImgPointerDown(e: React.PointerEvent<HTMLImageElement>): void {
    // 不冒泡到遮罩的关闭逻辑——点图（不管是不是放大态）都不该关灯箱。
    e.stopPropagation()
    const el = e.currentTarget
    // 个别浏览器/边缘情况下（指针已经失效等）setPointerCapture 会抛
    // NotFoundError——不捕获的话这一下手势后面的 tap/拖动/捏合判定全部
    // 执行不到（一个异常打断整个 handler），画面就此卡住不响应。捕获失败
    // 不影响正常路径：没有 capture 时 pointermove/pointerup 仍靠事件冒泡
    // 送达同一个元素，只是手指划出图片范围那一截会跟丢，可接受的降级。
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      // 忽略——见上面注释
    }
    activePointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (activePointers.current.size === 1) {
      tapStartRef.current = { x: e.clientX, y: e.clientY, time: Date.now() }
      panStartRef.current =
        zoomRef.current.scale > 1.01
          ? { x: e.clientX, y: e.clientY, tx: zoomRef.current.tx, ty: zoomRef.current.ty }
          : null
    } else if (activePointers.current.size === 2) {
      panStartRef.current = null // 第二根手指落下：单指拖动状态作废，转入捏合
      const [a, b] = Array.from(activePointers.current.values())
      if (a && b) pinchDistRef.current = distanceBetween(a, b)
    }
  }

  function onLightboxImgPointerMove(e: React.PointerEvent<HTMLImageElement>): void {
    if (!activePointers.current.has(e.pointerId)) return
    activePointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (activePointers.current.size === 2 && pinchDistRef.current !== null) {
      e.preventDefault()
      const [a, b] = Array.from(activePointers.current.values())
      if (!a || !b) return
      const dist = distanceBetween(a, b)
      const mid = midpointOf(a, b)
      // 增量式：这一帧相对上一帧的距离比例，累进乘到当前 scale 上——不是
      // 每帧都拿本次距离除以手势刚开始时的距离，那样捏合中途开始/结束跟
      // 手指实际间距对不上（且没法跟"边捏边移"的中点平移自然叠加）。
      const ratio = pinchDistRef.current > 0 ? dist / pinchDistRef.current : 1
      pinchDistRef.current = dist
      const targetScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomRef.current.scale * ratio))
      zoomAtPoint(targetScale, mid.x, mid.y)
      return
    }

    if (activePointers.current.size === 1 && panStartRef.current) {
      e.preventDefault()
      const p = activePointers.current.get(e.pointerId)!
      const dx = p.x - panStartRef.current.x
      const dy = p.y - panStartRef.current.y
      const clamped = clampCurrent(zoomRef.current.scale, panStartRef.current.tx + dx, panStartRef.current.ty + dy)
      zoomRef.current = { ...zoomRef.current, tx: clamped.tx, ty: clamped.ty }
      applyZoomTransform()
    }
  }

  function endPointer(e: React.PointerEvent<HTMLImageElement>, cancelled: boolean): void {
    const wasSingle = activePointers.current.size === 1
    const start = activePointers.current.get(e.pointerId)
    activePointers.current.delete(e.pointerId)

    if (activePointers.current.size === 1) {
      // 双指抬起一根：剩下那根手指重新当拖动起点，不能让画面突然跳一下。
      const remaining = Array.from(activePointers.current.entries())[0]
      panStartRef.current =
        remaining && zoomRef.current.scale > 1.01
          ? { x: remaining[1].x, y: remaining[1].y, tx: zoomRef.current.tx, ty: zoomRef.current.ty }
          : null
      pinchDistRef.current = null
      return
    }

    if (activePointers.current.size === 0) {
      pinchDistRef.current = null
      panStartRef.current = null
      const tap = tapStartRef.current
      tapStartRef.current = null
      if (cancelled || !wasSingle || !tap || !start) return

      const moved = distanceBetween({ x: tap.x, y: tap.y }, start)
      const duration = Date.now() - tap.time
      if (moved >= TAP_MAX_MOVEMENT || duration >= TAP_MAX_DURATION_MS) return // 拖动/长按，不是 tap

      const now = Date.now()
      const last = lastTapRef.current
      if (last && now - last.time < DOUBLE_TAP_MS && distanceBetween(last, tap) < DOUBLE_TAP_SLOP) {
        toggleZoomAtPoint(tap.x, tap.y)
        lastTapRef.current = null // 消费掉，连着第三下不会又触发一次
      } else {
        lastTapRef.current = { x: tap.x, y: tap.y, time: now }
      }
    }
  }

  /*
   * 桌面滚轮缩放：**不能**用 React 的 `onWheel` prop——React 18 在根节点上
   * 用 `{ passive: true }` 委托 wheel 监听器（滚动性能优化），这层监听器
   * 里调 `e.preventDefault()` 会被浏览器直接吞掉并在控制台报
   * "Unable to preventDefault inside passive event listener invocation"，
   * 实测踩过。滚轮缩放必须能拦下默认滚动，所以这里手动挂一个非 passive
   * 的原生监听器，只在灯箱开着时挂、关了就摘，避免残留监听器。
   */
  useEffect(() => {
    if (!lightbox || !src) return
    const el = lightboxImgRef.current
    if (!el) return
    function onWheel(e: WheelEvent): void {
      e.preventDefault()
      e.stopPropagation()
      const factor = Math.exp(-e.deltaY * 0.0015)
      zoomAtPoint(zoomRef.current.scale * factor, e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [lightbox, src])

  useEffect(() => {
    if (!lightbox) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setLightbox(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [lightbox])

  /* 灯箱开着时锁背景滚动（若尚未被别的浮层锁住）——同 ColleagueProfile.tsx /
   * SearchPanel.tsx 的既有套路：存一份进入前的值，关闭时原样还回去，
   * 两层浮层叠加也不会互相打架。 */
  useEffect(() => {
    if (!lightbox) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [lightbox])

  async function handleDownload(): Promise<void> {
    if (!token) return
    try {
      await downloadFile(token, downloadUrl, name)
    } catch {
      // 下载失败不额外打断 —— 图还在眼前，右键另存也走得通
    }
  }

  if (error) {
    return <div className="img-msg-failed">图片加载失败：{error}</div>
  }

  return (
    <>
      <button
        type="button"
        className="img-msg-thumb"
        onClick={() => setLightbox(true)}
        title={`查看大图：${name}`}
        aria-label={`查看大图：${name}`}
      >
        {src ? (
          <img className="img-msg-img cm-media-in" src={src} alt={name} draggable={false} />
        ) : (
          <span className="cm-skeleton img-msg-skeleton" />
        )}
      </button>

      {lightbox &&
        src &&
        createPortal(
          <div
            className="img-lightbox"
            onClick={() => setLightbox(false)}
            role="dialog"
            aria-modal="true"
            ref={lightboxContainerRef}
          >
            <div className="img-lightbox-bar" onClick={(e) => e.stopPropagation()}>
              <span className="img-lightbox-name" title={name}>
                {name}
              </span>
              <button type="button" className="img-lightbox-btn" onClick={() => void handleDownload()}>
                <IconDownload size={14} />
                下载
              </button>
              <button
                type="button"
                className="img-lightbox-btn img-lightbox-close"
                onClick={() => setLightbox(false)}
                aria-label="关闭"
              >
                <IconClose size={15} />
              </button>
            </div>
            {/*
              缩放/平移全部走 ref 直接改 transform（见组件顶部注释），这里
              只挂手势入口：onClick 的 stopPropagation 保留——放大态下点图/
              拖图不该触发遮罩关闭，1x 态也保持原有"点图不关"的行为不变。
            */}
            <img
              ref={lightboxImgRef}
              className="img-lightbox-img"
              src={src}
              alt={name}
              draggable={false}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={onLightboxImgPointerDown}
              onPointerMove={onLightboxImgPointerMove}
              onPointerUp={(e) => endPointer(e, false)}
              onPointerCancel={(e) => endPointer(e, true)}
            />
          </div>,
          document.body,
        )}
    </>
  )
}
