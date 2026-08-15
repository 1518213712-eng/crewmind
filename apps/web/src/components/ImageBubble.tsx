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

import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../store/AppContext'
import { useAuthImage } from '../authImage'
import { downloadFile } from '../api'
import { IconClose, IconDownload } from './Icons'
import '../styles/imageMessage.css'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])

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

  useEffect(() => {
    if (!lightbox) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setLightbox(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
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
          <div className="img-lightbox" onClick={() => setLightbox(false)} role="dialog" aria-modal="true">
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
            <img className="img-lightbox-img" src={src} alt={name} onClick={(e) => e.stopPropagation()} />
          </div>,
          document.body,
        )}
    </>
  )
}
