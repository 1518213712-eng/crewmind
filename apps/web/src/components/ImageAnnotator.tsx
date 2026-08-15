/*
 * 截图标注编辑器 —— 粘贴 / 截屏之后、发出去之前的那一步。
 *
 * ---------------------------------------------------------------------------
 * 为什么值得做
 * ---------------------------------------------------------------------------
 * 群里发截图，十次有八次是"你看这里"。没有标注，接收方要自己在一张 1600px
 * 宽的图里找那个"这里"；有一个红框，一句话都不用说。这就是微信/飞书都把
 * 标注做进发送流程、而不是丢给系统截图工具的原因。
 *
 * ---------------------------------------------------------------------------
 * 实现要点
 * ---------------------------------------------------------------------------
 * · **图形存的是图片坐标，不是屏幕坐标。** 画布按窗口大小缩放显示，导出时
 *   在**原始分辨率**上重画一遍 —— 否则标注会跟着预览尺寸一起被压糊，
 *   而截图最怕的就是糊。
 * · **一次 redraw 画全部。** 没有分层、没有 undo 栈的快照，撤销就是把
 *   shapes 弹掉最后一个再重画。图形数量是个位数，重画比维护增量便宜得多。
 * · **文字是可拖的对象，不是画上去的像素。** 落字的位置十有八九要挪一次，
 *   而画上去就再也挪不动了。
 * · 导出 PNG：截图里有大片纯色和细线，JPEG 会在文字边缘糊出彩边。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconArrowTool, IconClose, IconRect, IconTextTool, IconTrash, IconUndo } from './Icons'
import '../styles/imageAnnotator.css'

type ToolKey = 'rect' | 'arrow' | 'text'

/**
 * 两支笔。红是"看这里"的通用语（全世界的批注都是红的），Clay 是产品自己的
 * 强调色，用在浅色截图上更不刺眼。**这是 Clay 纪律的一处正当例外**：
 * 画在用户自己的图片内容上的墨水，不是界面元素。
 */
const INKS = [
  { key: 'red', label: '红', value: '#e5484d' },
  { key: 'clay', label: '陶土', value: '#d97757' },
] as const

type InkKey = (typeof INKS)[number]['key']

interface RectShape {
  kind: 'rect'
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
}
interface ArrowShape {
  kind: 'arrow'
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
}
interface TextShape {
  kind: 'text'
  x: number
  y: number
  text: string
  color: string
}
type Shape = RectShape | ArrowShape | TextShape

/** 预览画布的最大显示边长（CSS px）。再大就顶到浏览器窗口了。 */
const MAX_VIEW_W = 900
const MAX_VIEW_H = 560

function strokeWidthFor(naturalWidth: number): number {
  return Math.max(2, Math.round(naturalWidth / 320))
}
function fontSizeFor(naturalWidth: number): number {
  return Math.max(15, Math.round(naturalWidth / 42))
}

function drawShapes(
  ctx: CanvasRenderingContext2D,
  shapes: Shape[],
  naturalWidth: number,
): void {
  const lw = strokeWidthFor(naturalWidth)
  const fs = fontSizeFor(naturalWidth)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  for (const shape of shapes) {
    ctx.strokeStyle = shape.color
    ctx.fillStyle = shape.color
    ctx.lineWidth = lw

    if (shape.kind === 'rect') {
      const x = Math.min(shape.x1, shape.x2)
      const y = Math.min(shape.y1, shape.y2)
      ctx.strokeRect(x, y, Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1))
      continue
    }

    if (shape.kind === 'arrow') {
      const dx = shape.x2 - shape.x1
      const dy = shape.y2 - shape.y1
      const len = Math.hypot(dx, dy)
      if (len < 1) continue
      const head = Math.max(lw * 4, Math.min(len * 0.32, lw * 9))
      const angle = Math.atan2(dy, dx)
      ctx.beginPath()
      ctx.moveTo(shape.x1, shape.y1)
      ctx.lineTo(shape.x2, shape.y2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(shape.x2, shape.y2)
      ctx.lineTo(shape.x2 - head * Math.cos(angle - Math.PI / 7), shape.y2 - head * Math.sin(angle - Math.PI / 7))
      ctx.lineTo(shape.x2 - head * Math.cos(angle + Math.PI / 7), shape.y2 - head * Math.sin(angle + Math.PI / 7))
      ctx.closePath()
      ctx.fill()
      continue
    }

    // 文字：先描一圈深色轮廓再填色 —— 截图底色什么都可能是，
    // 没有轮廓的话红字压在红色 UI 上就消失了。
    ctx.font = `600 ${fs}px system-ui, -apple-system, "PingFang SC", sans-serif`
    ctx.textBaseline = 'top'
    ctx.lineWidth = Math.max(2, fs / 7)
    ctx.strokeStyle = 'rgba(10,10,12,.55)'
    ctx.strokeText(shape.text, shape.x, shape.y)
    ctx.fillStyle = shape.color
    ctx.fillText(shape.text, shape.x, shape.y)
  }
}

export interface ImageAnnotatorProps {
  /** 待标注的图（粘贴板的一张图，或截屏抓到的一帧）。 */
  source: Blob
  /** 标注完成 / 直接发送时给出最终字节。 */
  onSend: (blob: Blob, filename: string) => void
  onCancel: () => void
}

export default function ImageAnnotator({ source, onSend, onCancel }: ImageAnnotatorProps): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const [natural, setNatural] = useState({ w: 0, h: 0 })

  const [tool, setTool] = useState<ToolKey>('rect')
  const [ink, setInk] = useState<InkKey>('red')
  const [shapes, setShapes] = useState<Shape[]>([])
  const [draft, setDraft] = useState<Shape | null>(null)
  /** 正在输入的文字：位置是图片坐标，输入框按 scale 换算后浮在画布上。 */
  const [typing, setTyping] = useState<{ x: number; y: number } | null>(null)
  const [typingText, setTypingText] = useState('')
  /** 正在拖动的文字在 shapes 里的下标。 */
  const dragRef = useRef<{ index: number; dx: number; dy: number } | null>(null)
  const textInputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const color = useMemo(() => INKS.find((i) => i.key === ink)?.value ?? INKS[0].value, [ink])

  // 装载图片
  useEffect(() => {
    const url = URL.createObjectURL(source)
    const img = new Image()
    img.onload = () => {
      imageRef.current = img
      setNatural({ w: img.naturalWidth, h: img.naturalHeight })
      setReady(true)
    }
    img.src = url
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [source])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        if (typing) {
          setTyping(null)
          setTypingText('')
          return
        }
        onCancel()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel, typing])

  /** 显示尺寸与"图片坐标 → 显示坐标"的比例。 */
  const view = useMemo(() => {
    if (!natural.w || !natural.h) return { w: 0, h: 0, scale: 1 }
    const scale = Math.min(MAX_VIEW_W / natural.w, MAX_VIEW_H / natural.h, 1)
    return { w: Math.round(natural.w * scale), h: Math.round(natural.h * scale), scale }
  }, [natural])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img || !view.w) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(view.w * dpr)
    canvas.height = Math.round(view.h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, 0, 0)
    ctx.clearRect(0, 0, natural.w, natural.h)
    ctx.drawImage(img, 0, 0, natural.w, natural.h)
    drawShapes(ctx, draft ? [...shapes, draft] : shapes, natural.w)
  }, [view, natural, shapes, draft])

  useEffect(() => {
    redraw()
  }, [redraw, ready])

  function toImageCoords(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) / view.scale,
      y: (e.clientY - rect.top) / view.scale,
    }
  }

  /** 命中哪一条文字？从上往下找（后画的在上面）。 */
  function hitText(x: number, y: number): number {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return -1
    const fs = fontSizeFor(natural.w)
    ctx.font = `600 ${fs}px system-ui, -apple-system, "PingFang SC", sans-serif`
    for (let i = shapes.length - 1; i >= 0; i -= 1) {
      const s = shapes[i]
      if (!s || s.kind !== 'text') continue
      const w = ctx.measureText(s.text).width
      if (x >= s.x - 4 && x <= s.x + w + 4 && y >= s.y - 4 && y <= s.y + fs + 4) return i
    }
    return -1
  }

  /*
   * 落字的输入框由这里接管焦点，**不能**只靠 `autoFocus`。
   * 原因：pointerdown 的默认动作会把焦点移到画布上，而那件事发生在 React
   * 把新渲染出来的输入框挂上去之后 —— 结果是输入框刚拿到焦点就被抢走，
   * onBlur 立刻以空内容提交，看起来就是"点了没反应"。
   * 所以：canvas 上 preventDefault（画布本来也不需要任何默认行为），
   * 再在 effect 里显式 focus。
   */
  useEffect(() => {
    if (typing) textInputRef.current?.focus()
  }, [typing])

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    e.preventDefault()
    if (typing) {
      commitTyping()
      return
    }
    const { x, y } = toImageCoords(e)

    // 拖动已有文字优先于所有工具 —— 想挪一个标签时，不该先切回文字工具。
    const hit = hitText(x, y)
    if (hit >= 0) {
      const s = shapes[hit] as TextShape
      dragRef.current = { index: hit, dx: x - s.x, dy: y - s.y }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (tool === 'text') {
      setTyping({ x, y })
      setTypingText('')
      return
    }

    e.currentTarget.setPointerCapture(e.pointerId)
    setDraft({ kind: tool, x1: x, y1: y, x2: x, y2: y, color })
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    const drag = dragRef.current
    if (drag) {
      const { x, y } = toImageCoords(e)
      setShapes((prev) =>
        prev.map((s, i) => (i === drag.index && s.kind === 'text' ? { ...s, x: x - drag.dx, y: y - drag.dy } : s)),
      )
      return
    }
    if (!draft || draft.kind === 'text') return
    const { x, y } = toImageCoords(e)
    setDraft({ ...draft, x2: x, y2: y })
  }

  function handlePointerUp(): void {
    if (dragRef.current) {
      dragRef.current = null
      return
    }
    if (!draft || draft.kind === 'text') return
    // 手抖点一下不该留下一个 0×0 的框
    const tiny = Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < strokeWidthFor(natural.w) * 3
    if (!tiny) setShapes((prev) => [...prev, draft])
    setDraft(null)
  }

  function commitTyping(): void {
    if (typing && typingText.trim()) {
      setShapes((prev) => [...prev, { kind: 'text', x: typing.x, y: typing.y, text: typingText.trim(), color }])
    }
    setTyping(null)
    setTypingText('')
  }

  /** 在**原始分辨率**上重画一遍并导出。 */
  async function exportBlob(withShapes: boolean): Promise<Blob | null> {
    const img = imageRef.current
    if (!img) return null
    const out = document.createElement('canvas')
    out.width = natural.w
    out.height = natural.h
    const ctx = out.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0)
    if (withShapes && shapes.length > 0) drawShapes(ctx, shapes, natural.w)
    return await new Promise<Blob | null>((resolve) => out.toBlob((b) => resolve(b), 'image/png'))
  }

  async function handleSend(withShapes: boolean): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      const blob = await exportBlob(withShapes)
      if (blob) {
        const stamp = new Date()
        const pad = (n: number): string => String(n).padStart(2, '0')
        const name = `截图-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(
          stamp.getHours(),
        )}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.png`
        onSend(blob, name)
      }
    } finally {
      setBusy(false)
    }
  }

  const TOOLS: { key: ToolKey; label: string; Icon: (p: { size?: number }) => React.ReactElement }[] = [
    { key: 'rect', label: '方框', Icon: IconRect },
    { key: 'arrow', label: '箭头', Icon: IconArrowTool },
    { key: 'text', label: '文字', Icon: IconTextTool },
  ]

  return createPortal(
    <div className="ann-overlay">
      <div className="ann-panel" role="dialog" aria-modal="true" aria-label="标注并发送图片">
        <header className="ann-head">
          <div className="ann-tools" role="toolbar" aria-label="标注工具">
            {TOOLS.map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                className={`ann-tool${tool === key ? ' ann-tool-on' : ''}`}
                onClick={() => setTool(key)}
                aria-pressed={tool === key}
                title={label}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}

            <span className="ann-sep" aria-hidden />

            {INKS.map((i) => (
              <button
                key={i.key}
                type="button"
                className={`ann-ink${ink === i.key ? ' ann-ink-on' : ''}`}
                style={{ ['--ann-ink' as string]: i.value }}
                onClick={() => setInk(i.key)}
                aria-pressed={ink === i.key}
                title={`${i.label}色`}
                aria-label={`${i.label}色`}
              />
            ))}

            <span className="ann-sep" aria-hidden />

            <button
              type="button"
              className="ann-tool"
              onClick={() => setShapes((prev) => prev.slice(0, -1))}
              disabled={shapes.length === 0}
              title="撤销"
            >
              <IconUndo size={15} />
              撤销
            </button>
            <button
              type="button"
              className="ann-tool"
              onClick={() => setShapes([])}
              disabled={shapes.length === 0}
              title="清空标注"
            >
              <IconTrash size={15} />
              清空
            </button>
          </div>

          <button type="button" className="ann-close" onClick={onCancel} aria-label="取消">
            <IconClose size={16} />
          </button>
        </header>

        <div className="ann-stage">
          {!ready && <span className="cm-skeleton ann-stage-skeleton" />}
          {ready && (
            <div className="ann-canvas-wrap" style={{ width: view.w, height: view.h }}>
              <canvas
                ref={canvasRef}
                className={`ann-canvas ann-canvas-${tool}`}
                style={{ width: view.w, height: view.h }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
              />
              {typing && (
                <input
                  ref={textInputRef}
                  className="ann-text-input"
                  style={{
                    left: typing.x * view.scale,
                    top: typing.y * view.scale,
                    color,
                    fontSize: Math.max(12, fontSizeFor(natural.w) * view.scale),
                  }}
                  value={typingText}
                  onChange={(e) => setTypingText(e.target.value)}
                  onBlur={commitTyping}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitTyping()
                    }
                  }}
                  placeholder="输入文字…"
                />
              )}
            </div>
          )}
        </div>

        <footer className="ann-foot">
          <span className="ann-hint">
            {tool === 'text' ? '点一下落字，落好的字可以拖动' : '在图上拖出一个标注'}
          </span>
          <div className="ann-foot-actions">
            <button type="button" className="ann-btn" onClick={() => void handleSend(false)} disabled={!ready || busy}>
              直接发送
            </button>
            <button
              type="button"
              className="ann-btn ann-btn-primary"
              onClick={() => void handleSend(true)}
              disabled={!ready || busy}
            >
              {busy ? '处理中…' : '标注后发送'}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
