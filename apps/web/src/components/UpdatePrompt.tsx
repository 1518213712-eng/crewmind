import React, { useEffect, useState } from 'react'
import type { ClientVersionPolicy } from '@shared/protocol'
import * as api from '../api'
import { useApp } from '../store/AppContext'
import { IconClose } from './Icons'
import '../styles/announcement.css'

/*
 * 版本门禁（protocol.ts「Announcements & client version policy」）。
 *
 * 本客户端的版本 __APP_VERSION__ 在构建时注入（vite define，取根
 * package.json 的 version），登录后拉 GET /api/version-policy 自比：
 *
 *   · 低于 minVersions.web —— 全屏轻提示「请刷新获取新版本」，不可关闭。
 *     web/PWA 的「更新」就是刷新：先给 waiting 状态的新 SW 发 SKIP_WAITING
 *     （否则刷新回来接管页面的还是旧 SW、拿到的还是旧 shell），再 reload。
 *   · 低于 latestVersions.web 但 ≥ min —— 横幅级弱提示，可关闭；关闭按
 *     latest 版本号记 localStorage，下次真出了更新的版本还会再提示。
 *   · 端点 404（服务端未上线）或任何失败 —— 静默，什么都不渲染。
 *
 * semver 比较按协议注释：逐段数字比较（"1.10.0" > "1.9.0"）。
 */

const DISMISSED_KEY = 'crewmind:update-prompt:dismissed'

/** 逐段数字比较；段缺省按 0，非数字段跳过（协议只承诺数字 semver）。设置页「检查更新」复用。 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((s) => Number.parseInt(s, 10))
  const pb = b.split('.').map((s) => Number.parseInt(s, 10))
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const x = Number.isFinite(pa[i]) ? pa[i]! : 0
    const y = Number.isFinite(pb[i]) ? pb[i]! : 0
    if (x !== y) return x - y
  }
  return 0
}

/**
 * 刷新即更新：叫醒 waiting 的新 SW（skipWaiting → 接管），等它真的接管
 * 页面（`controllerchange`）之后再整页 reload，不是固定等一个猜出来的
 * 时长——「要刷两次」就是原来那个 150ms 定时器猜早了：SKIP_WAITING 是
 * 异步的，新 SW 真正 activate + claim 页面所需时间不固定，猜短了第一次
 * reload 时新 SW 还没接管，页面拿到的还是旧 shell，得再刷一次才见到新版本。
 *
 * 没有 waiting worker（没有更新 / 没有 SW，比如首次访问、dev 环境）时，
 * 没什么可等的，直接 reload。有 waiting worker 时才挂 `controllerchange`
 * 监听等它接管；同时挂一个 3s 兜底超时，防 SW 注册在某些环境（比如自动化
 * 浏览器）不可用、事件永远不触发时卡死在这里。两条路径谁先到用 `done`
 * 标记只 reload 一次。
 *
 * 设置页「关于与更新」的「立即更新」也走这一个函数 —— web 的更新机制只有一份。
 */
export async function refreshToUpdate(): Promise<void> {
  let reg: ServiceWorkerRegistration | undefined
  try {
    reg = await navigator.serviceWorker?.getRegistration()
  } catch {
    // 拿不到注册就当没有 SW，走下面的直接刷新
  }

  const waiting = reg?.waiting
  if (!waiting || !navigator.serviceWorker) {
    window.location.reload()
    return
  }

  let done = false
  const finishOnce = (): void => {
    if (done) return
    done = true
    window.location.reload()
  }

  navigator.serviceWorker.addEventListener('controllerchange', finishOnce, { once: true })
  waiting.postMessage({ type: 'SKIP_WAITING' })
  setTimeout(finishOnce, 3000)
}

export default function UpdatePrompt(): React.ReactElement | null {
  const { state } = useApp()
  const [policy, setPolicy] = useState<ClientVersionPolicy | null>(null)
  const [dismissedLatest, setDismissedLatest] = useState<string | null>(() => {
    try {
      return localStorage.getItem(DISMISSED_KEY)
    } catch {
      return null
    }
  })

  const token = state.token
  const authed = state.authStatus === 'authenticated'

  useEffect(() => {
    if (!authed || !token) return
    let cancelled = false
    api
      .getVersionPolicy(token)
      .then(({ policy }) => {
        if (!cancelled && policy) setPolicy(policy)
      })
      .catch(() => {
        // 404 = 服务端还没上这个端点：没有门禁，静默。其他失败同理。
      })
    return () => {
      cancelled = true
    }
  }, [authed, token])

  if (!policy) return null

  const min = policy.minVersions?.web
  const latest = policy.latestVersions?.web

  // 硬门禁：低于最低版本，全屏挡住（轻提示，不是报错页）。
  if (min && compareVersions(__APP_VERSION__, min) < 0) {
    return (
      <div className="update-gate" role="alertdialog" aria-modal="true" aria-labelledby="update-gate-title">
        <div className="update-gate-card">
          <h2 id="update-gate-title" className="update-gate-title">
            请刷新获取新版本
          </h2>
          <p className="update-gate-text">
            当前页面版本（{__APP_VERSION__}）已低于服务端要求的最低版本（{min}），继续使用可能出现数据不一致。
          </p>
          {policy.notes && <p className="update-gate-notes">{policy.notes}</p>}
          <button className="update-gate-btn" onClick={() => void refreshToUpdate()}>
            立即刷新
          </button>
        </div>
      </div>
    )
  }

  // 软提示：有更新但没到强制线，横幅级、可关闭（按 latest 版本号记忆）。
  if (latest && compareVersions(__APP_VERSION__, latest) < 0 && dismissedLatest !== latest) {
    return (
      <div className="announcement-banner announcement-banner-info update-banner" role="status">
        <span className="announcement-banner-dot" aria-hidden="true" />
        <span className="announcement-banner-text">
          新版本 {latest} 已发布{policy.notes ? `：${policy.notes}` : ''}，刷新即可更新。
        </span>
        <button className="update-banner-refresh" onClick={() => void refreshToUpdate()}>
          刷新
        </button>
        <button
          className="announcement-banner-close"
          onClick={() => {
            setDismissedLatest(latest)
            try {
              localStorage.setItem(DISMISSED_KEY, latest)
            } catch {
              // 存储被禁用：本次会话内保持关闭
            }
          }}
          aria-label="暂不更新"
          title="暂不更新"
        >
          <IconClose size={14} />
        </button>
      </div>
    )
  }

  return null
}
