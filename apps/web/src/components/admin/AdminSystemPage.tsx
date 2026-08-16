/*
 * 概览 —— runtime parameters + live system health.
 *
 * Inherited from the old DeveloperConsole modal's "运行参数 / 系统状态 / 诊断信息"
 * sections. Everything here is read-only on purpose: these values come from the
 * server's environment and only change on restart, so the console reports them
 * instead of pretending to edit them.
 */

import React, { useEffect, useState } from 'react'
import type { Provider, UsageBucket } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import * as api from '../../api'
import { ApiError } from '../../api'
import type { ServerConfig } from '../../api'
import { adminHref } from './adminRoute'
import { artUrl, motionPosterKey, motionUrl } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import AmbientVideo from '../AmbientMedia'
import {
  AdminCard,
  AdminPageHeader,
  Badge,
  CostValue,
  KeyValueRow,
  Note,
  SkeletonRows,
  StatusDot,
  formatTokens,
  type StatusTone,
} from '../panelKit'

const WS_STATUS_LABELS: Record<string, string> = {
  open: '已连接',
  connecting: '连接中…',
  reconnecting: '重连中…',
  closed: '未连接',
}

const WS_STATUS_TONES: Record<string, StatusTone> = {
  open: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  closed: 'bad',
}

interface ProviderHealth {
  tone: StatusTone
  text: string
}

function providerHealth(p: Provider): ProviderHealth {
  if (p.kind === 'api') {
    return p.hasApiKey ? { tone: 'ok', text: '已配置 API Key' } : { tone: 'bad', text: '缺少 API Key' }
  }
  if (p.available === false) return { tone: 'bad', text: p.unavailableReason || '运行时不可用' }
  return { tone: 'ok', text: '本机登录态可用' }
}

export default function AdminSystemPage(): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const theme = useResolvedTheme()
  const workspaceVideoSrc = motionUrl('workspaceAmbient', theme)

  const [config, setConfig] = useState<ServerConfig | null>(null)
  const [configLoading, setConfigLoading] = useState(true)
  const [configUnavailable, setConfigUnavailable] = useState(false)
  const [configError, setConfigError] = useState<string | null>(null)

  const [providers, setProviders] = useState<Provider[]>([])
  const [providersLoading, setProvidersLoading] = useState(true)
  const [providersError, setProvidersError] = useState<string | null>(null)

  const [usageTotal, setUsageTotal] = useState<UsageBucket | null>(null)
  const [usageLoading, setUsageLoading] = useState(true)
  const [usageError, setUsageError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setConfigLoading(true)
    setConfigUnavailable(false)
    setConfigError(null)
    api
      .getServerConfig(token)
      .then(({ config: c }) => {
        if (!cancelled) setConfig(c)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // 404 = the endpoint isn't built on this server build; that's a gap,
        // not a failure, and the rest of the page still works.
        if (err instanceof ApiError && err.status === 404) setConfigUnavailable(true)
        else setConfigError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setProvidersLoading(true)
    setProvidersError(null)
    api
      .listProviders(token)
      .then(({ providers: p }) => {
        if (!cancelled) setProviders(p)
      })
      .catch((err: unknown) => {
        if (!cancelled) setProvidersError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setProvidersLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setUsageLoading(true)
    setUsageError(null)
    api
      .getUsageSummary(token, 0, Date.now())
      .then(({ summary }) => {
        if (!cancelled) setUsageTotal(summary.total)
      })
      .catch((err: unknown) => {
        if (!cancelled) setUsageError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setUsageLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const wsTone = WS_STATUS_TONES[state.wsStatus] ?? 'idle'
  const totalTokens = usageTotal
    ? usageTotal.usage.inputTokens + usageTotal.usage.outputTokens + usageTotal.usage.cachedInputTokens
    : 0
  // Every configured subscription provider means some of the total spend is
  // covered by a flat plan rather than metered — which is why the cost figure
  // below is labelled rather than printed as a bare number.
  const hasSubscriptionProvider = providers.some((p) => p.kind === 'subscription' && p.enabled)

  return (
    <>
      <AdminPageHeader
        title="概览"
        lede="服务器当前跑在什么参数上、模型供给通不通、累计用掉了多少。运行参数来自服务端环境变量，改动需要在 .env 里调整后重启。"
      />

      {/*
        窄横幅氛围位：v5 取消了八分区题图（DESIGN.md §0.6），但概览是
        全站唯一常驻打开的后台页，值得一点高级感的动态点缀 —— 不是信息，
        纯氛围，跟 MainLayout 空态共用同一段 workspaceAmbient 素材
        （MOTION.workspaceAmbient，MANIFEST 第六轮），互不同屏所以
        「同屏最多一段」纪律仍然成立。缺文件时整段横幅不渲染，不留空框。
      */}
      {workspaceVideoSrc && (
        <div className="ac-overview-banner">
          <AmbientVideo
            className="ac-overview-banner-media"
            src={workspaceVideoSrc}
            poster={artUrl(motionPosterKey('workspaceAmbient'), theme)}
          />
        </div>
      )}

      <AdminCard title="运行参数" hint="只读。这些值由服务端 .env 决定，重启后生效。">
        {configLoading && <SkeletonRows rows={3} />}
        {!configLoading && configUnavailable && (
          <Note>服务端未提供该接口（<span className="ac-mono">GET /api/config</span> 尚未实现）。</Note>
        )}
        {!configLoading && configError && <Note tone="error">{configError}</Note>}
        {!configLoading && config && (
          <div className="ac-kv-list">
            <KeyValueRow label="并行任务上限">{config.maxParallelTasks}</KeyValueRow>
            <KeyValueRow label="群聊上下文条数">{config.groupContextMessages}</KeyValueRow>
            <KeyValueRow label="默认运行时">{config.defaultRuntime}</KeyValueRow>
            <KeyValueRow label="Codex 二进制路径" mono>
              {config.codexBinaryPath ?? '未检测到'}
            </KeyValueRow>
            <KeyValueRow label="工作区目录" mono>
              {config.workspaceDir}
            </KeyValueRow>
          </div>
        )}
      </AdminCard>

      <AdminCard
        title="模型供给状态"
        hint={
          <>
            每个供应商能不能真的跑起来。要新增或改密钥，去 <a href={adminHref('providers')}>模型供给</a>。
          </>
        }
      >
        {providersLoading && <SkeletonRows rows={3} />}
        {!providersLoading && providersError && <Note tone="error">{providersError}</Note>}
        {!providersLoading && !providersError && providers.length === 0 && (
          <Note>还没有配置任何供应商，agent 无处可跑。</Note>
        )}
        {!providersLoading && providers.length > 0 && (
          <ul className="ac-status-list">
            {providers.map((p) => {
              const health = providerHealth(p)
              return (
                <li className="ac-status-row" key={p.id}>
                  <StatusDot tone={p.enabled ? health.tone : 'idle'} />
                  <span className="ac-status-name">{p.name}</span>
                  <span className="ac-status-meta">{health.text}</span>
                  <span className="ac-status-tail">
                    <Badge tone={p.kind === 'api' ? 'neutral' : 'feature'}>{p.kind === 'api' ? 'API' : '订阅'}</Badge>
                    {!p.enabled && <Badge tone="muted">已停用</Badge>}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </AdminCard>

      <AdminCard title="累计用量" hint="自部署以来的全部记录。按时间范围拆分见「用量与预算」。">
        {usageLoading && <SkeletonRows rows={1} />}
        {!usageLoading && usageError && <Note tone="error">{usageError}</Note>}
        {!usageLoading && usageTotal && (
          <div className="ac-stat-grid">
            <div className="ac-stat">
              <span className="ac-stat-label">累计任务</span>
              <span className="ac-stat-value">{usageTotal.taskCount}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-label">累计 tokens</span>
              <span className="ac-stat-value">{formatTokens(totalTokens)}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-label">按量成本</span>
              <span className="ac-stat-value ac-stat-value-cost">
                <CostValue
                  costUsd={usageTotal.costUsd}
                  estimated={usageTotal.costEstimated}
                  hasUsage={usageTotal.taskCount > 0}
                />
              </span>
            </div>
          </div>
        )}
        {!usageLoading && usageTotal && hasSubscriptionProvider && (
          <Note>
            订阅供应商（Claude Code / Codex）不按 token 计费，它们的用量计入 token 数，但不会出现在成本里 ——
            成本栏写「未计价」时，指的是这一部分，而不是「没花钱」。
          </Note>
        )}
      </AdminCard>

      <AdminCard title="诊断信息" hint="报障时把这几行贴过去，通常就够定位了。">
        <div className="ac-kv-list">
          <KeyValueRow label="当前用户 ID" mono>
            {state.user?.id ?? '—'}
          </KeyValueRow>
          <KeyValueRow label="服务器地址" mono>
            {window.location.origin}（经 /api 代理转发）
          </KeyValueRow>
          <KeyValueRow label="WebSocket 状态">
            <StatusDot tone={wsTone} />
            {WS_STATUS_LABELS[state.wsStatus] ?? state.wsStatus}
          </KeyValueRow>
        </div>
      </AdminCard>
    </>
  )
}
