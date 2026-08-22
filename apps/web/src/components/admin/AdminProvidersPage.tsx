/*
 * 模型供给 —— provider CRUD, connectivity tests, and the baseUrl trap.
 *
 * The one thing this page exists to prevent: the protocol note that the two
 * wire formats disagree about whether `baseUrl` includes the version segment.
 *   openai    -> base INCLUDES it     (https://api.deepseek.com/v1) + /chat/completions
 *   anthropic -> base OMITS it        (https://api.z.ai/api/anthropic) + /v1/messages
 * Pasting one form into the other fails with a 404 that looks like a bad key,
 * so the editor spells out both and previews the URL that will actually be
 * called with whatever is currently typed.
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { Provider, ProviderKind, SubscriptionRuntime, WireProtocol } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import Dropdown from '../Dropdown'
import { providerIconFor } from '../ProviderIcons'
import type { NewProviderInput, ProviderPatchInput, ProviderPreset } from '../../api'
import { formatDuration } from '../../utils/format'
import {
  AdminCard,
  AdminPageHeader,
  Badge,
  EmptyState,
  Field,
  Note,
  SkeletonRows,
  Toggle,
} from '../panelKit'

const WIRE_LABELS: Record<WireProtocol, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
}

const RUNTIME_LABELS: Record<SubscriptionRuntime, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
}

/** What the runtime appends to `baseUrl` for each wire. */
const WIRE_SUFFIX: Record<WireProtocol, string> = {
  openai: '/chat/completions',
  anthropic: '/v1/messages',
}

const WIRE_RULES: Record<WireProtocol, { rule: string; example: string }> = {
  openai: {
    rule: 'Base URL 要带上版本段',
    example: 'https://api.deepseek.com/v1',
  },
  anthropic: {
    rule: 'Base URL 不要带版本段',
    example: 'https://api.z.ai/api/anthropic',
  },
}

interface FormState {
  mode: 'create' | 'edit'
  editingId: string | null
  editingHasApiKey: boolean
  presetKey: string | null
  name: string
  kind: ProviderKind
  wire: WireProtocol
  baseUrl: string
  apiKey: string
  runtime: SubscriptionRuntime
  models: string[]
  modelDraft: string
}

function emptyForm(): FormState {
  return {
    mode: 'create',
    editingId: null,
    editingHasApiKey: false,
    presetKey: null,
    name: '',
    kind: 'api',
    wire: 'anthropic',
    baseUrl: '',
    apiKey: '',
    runtime: 'claude-code',
    models: [],
    modelDraft: '',
  }
}

function formFromProvider(p: Provider): FormState {
  return {
    mode: 'edit',
    editingId: p.id,
    editingHasApiKey: !!p.hasApiKey,
    presetKey: null,
    name: p.name,
    kind: p.kind,
    wire: p.wire ?? 'anthropic',
    baseUrl: p.baseUrl ?? '',
    apiKey: '',
    runtime: p.runtime ?? 'claude-code',
    models: [...p.models],
    modelDraft: '',
  }
}

type TestState = { status: 'loading' } | { status: 'ok'; ms: number } | { status: 'error'; message: string }

/**
 * Shows the URL the runtime will actually call. Concrete beats prose: an
 * operator who pasted `https://api.z.ai/api/anthropic/v1` sees
 * `…/v1/v1/messages` here and fixes it without reading anything.
 */
function BaseUrlPreview({ wire, baseUrl }: { wire: WireProtocol; baseUrl: string }): React.ReactElement {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) {
    return <span className="ac-url-preview ac-url-preview-muted">留空 = 使用厂商官方地址</span>
  }
  const suffix = WIRE_SUFFIX[wire]
  const doubled = wire === 'anthropic' && /\/v\d+$/.test(trimmed)
  return (
    <span className={`ac-url-preview${doubled ? ' ac-url-preview-warn' : ''}`}>
      实际请求 <span className="ac-mono">{trimmed}</span>
      <span className="ac-mono ac-url-suffix">{suffix}</span>
      {doubled && <em className="ac-url-warn-text">— 看起来多了一段版本号，Anthropic 协议的 base 不要带 /v1</em>}
    </span>
  )
}

export default function AdminProvidersPage(): React.ReactElement {
  const { state, actions } = useApp()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [testState, setTestState] = useState<Record<string, TestState>>({})
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  // Always refresh on mount — subscription availability changes underneath us
  // whenever someone logs the CLI in or out on the server. Teams come along
  // for the ride purely to resolve a team-scoped provider's `teamId` into a
  // display name (团队空间, 2026-08-22) — this page doesn't write that field.
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all([actions.loadProviders(), actions.loadTeams()])
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function openCreateForm(): void {
    setForm(emptyForm())
    setFormError(null)
    setFormOpen(true)
  }

  function openEditForm(p: Provider): void {
    setForm(formFromProvider(p))
    setFormError(null)
    setFormOpen(true)
  }

  function closeForm(): void {
    setFormOpen(false)
    setForm(emptyForm())
    setFormError(null)
  }

  function applyPreset(preset: ProviderPreset): void {
    setForm({
      mode: 'create',
      editingId: null,
      editingHasApiKey: false,
      presetKey: preset.key,
      name: preset.name,
      kind: preset.kind,
      wire: preset.wire ?? 'anthropic',
      baseUrl: preset.baseUrl ?? '',
      apiKey: '',
      runtime: preset.runtime ?? 'claude-code',
      models: [...preset.models],
      modelDraft: '',
    })
    setFormError(null)
  }

  function addModelsFromDraft(): void {
    const parts = form.modelDraft
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length === 0) return
    setForm((f) => ({ ...f, models: Array.from(new Set([...f.models, ...parts])), modelDraft: '' }))
  }

  function removeModel(model: string): void {
    setForm((f) => ({ ...f, models: f.models.filter((m) => m !== model) }))
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    const name = form.name.trim()
    if (!name) {
      setFormError('名称不能为空')
      return
    }
    if (form.kind === 'api' && form.models.length === 0) {
      setFormError('至少添加一个模型')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      if (form.mode === 'create') {
        const input: NewProviderInput = { name, kind: form.kind, models: form.models }
        if (form.kind === 'api') {
          input.wire = form.wire
          if (form.baseUrl.trim()) input.baseUrl = form.baseUrl.trim()
          if (form.apiKey.trim()) input.apiKey = form.apiKey.trim()
        } else {
          input.runtime = form.runtime
        }
        await actions.createProvider(input)
      } else if (form.editingId) {
        const patch: ProviderPatchInput = { name, models: form.models }
        if (form.kind === 'api') {
          patch.wire = form.wire
          patch.baseUrl = form.baseUrl.trim()
          // Blank means "keep the stored key" — never send an empty string.
          if (form.apiKey.trim()) patch.apiKey = form.apiKey.trim()
        }
        await actions.updateProvider(form.editingId, patch)
      }
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleEnabled(p: Provider): Promise<void> {
    setTogglingId(p.id)
    try {
      await actions.updateProvider(p.id, { enabled: !p.enabled })
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setTogglingId(null)
    }
  }

  async function handleTest(id: string): Promise<void> {
    setTestState((s) => ({ ...s, [id]: { status: 'loading' } }))
    const start = performance.now()
    try {
      const result = await actions.testProvider(id)
      const ms = performance.now() - start
      setTestState((s) => ({
        ...s,
        [id]: result.ok ? { status: 'ok', ms } : { status: 'error', message: result.error ?? '连接失败' },
      }))
    } catch (err) {
      setTestState((s) => ({
        ...s,
        [id]: { status: 'error', message: err instanceof Error ? err.message : String(err) },
      }))
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setConfirmDeleteId(null)
    setDeletingId(id)
    try {
      await actions.deleteProvider(id)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingId(null)
    }
  }

  const providers = state.providers
  const presets = state.providerPresets
  const selectedPreset = useMemo(
    () => (form.presetKey ? presets.find((p) => p.key === form.presetKey) : undefined),
    [form.presetKey, presets],
  )
  // 团队空间 (2026-08-22)：仅用于把 Provider.teamId 解析成人话名字，展示用。
  const teamNameById = useMemo(() => new Map(state.teams.map((t) => [t.id, t.name])), [state.teams])
  const editingProvider = form.editingId ? providers.find((p) => p.id === form.editingId) : undefined

  return (
    <>
      <AdminPageHeader
        title="模型供给"
        lede="agent 能用哪些模型，由这里决定。API 供应商按 token 计费；订阅供应商用服务器本机上的 Claude Code / Codex 登录态，不需要 API key。"
        actions={
          !formOpen && (
            <button type="button" className="ac-btn ac-btn-solid" onClick={openCreateForm}>
              添加供应商
            </button>
          )
        }
      />

      {loadError && <Note tone="error">{loadError}</Note>}

      <AdminCard title="已配置的供应商">
        {loading && <SkeletonRows rows={3} />}
        {!loading && providers.length === 0 && (
          <EmptyState
            title="还没有配置任何供应商"
            body="先加一个供应商，群里的 agent 才有模型可跑。上面的「添加供应商」里有常见厂商的预设。"
            art='emptyFolder'
          />
        )}
        {!loading && providers.length > 0 && (
          <ul className="ac-list">
            {providers.map((p) => {
              const ts = testState[p.id]
              return (
                <li className="ac-list-row" key={p.id}>
                  <div className="ac-list-main">
                    <div className="ac-list-title-line">
                      <span className="ac-provider-icon" aria-hidden>
                        {providerIconFor({ id: p.id, name: p.name, baseUrl: p.baseUrl, runtime: p.runtime })}
                      </span>
                      <span className="ac-list-title">{p.name}</span>
                      <Badge tone={p.kind === 'api' ? 'neutral' : 'feature'}>
                        {p.kind === 'api' ? 'API' : '订阅'}
                      </Badge>
                      {p.kind === 'subscription' && p.available === false && (
                        <Badge tone="muted" title={p.unavailableReason ?? undefined}>
                          不可用
                        </Badge>
                      )}
                      {!p.enabled && <Badge tone="muted">已停用</Badge>}
                      {/* 作用域（团队空间, 2026-08-22）：只读展示，这道门不能改——见文件头注释。 */}
                      <Badge tone={p.teamId ? 'feature' : 'neutral'}>
                        {p.teamId ? (teamNameById.get(p.teamId) ?? '未知团队') : '全局共享'}
                      </Badge>
                    </div>
                    <div className="ac-list-meta">
                      {p.models.length} 个模型
                      {p.kind === 'api' && p.wire && ` · ${WIRE_LABELS[p.wire]} 协议`}
                      {p.kind === 'api' && ` · ${p.hasApiKey ? '密钥已保存' : '未配置密钥'}`}
                      {p.kind === 'subscription' && p.runtime && ` · ${RUNTIME_LABELS[p.runtime]}`}
                    </div>
                    {p.kind === 'api' && p.baseUrl && <div className="ac-list-meta ac-mono">{p.baseUrl}</div>}
                    {p.kind === 'subscription' && p.available === false && p.unavailableReason && (
                      <div className="ac-list-meta">{p.unavailableReason}</div>
                    )}
                    {ts?.status === 'ok' && (
                      <div className="ac-test-line ac-test-ok">连接成功 · {formatDuration(ts.ms)}</div>
                    )}
                    {ts?.status === 'error' && <div className="ac-test-line ac-test-error">{ts.message}</div>}
                  </div>

                  <div className="ac-list-actions">
                    <Toggle
                      checked={p.enabled}
                      disabled={togglingId === p.id}
                      onChange={() => handleToggleEnabled(p)}
                      label={p.enabled ? '停用该供应商' : '启用该供应商'}
                    />
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline"
                      onClick={() => handleTest(p.id)}
                      disabled={ts?.status === 'loading'}
                    >
                      {ts?.status === 'loading' ? '测试中…' : '测试连通'}
                    </button>
                    <button type="button" className="ac-btn ac-btn-outline" onClick={() => openEditForm(p)}>
                      编辑
                    </button>
                    {confirmDeleteId === p.id ? (
                      <>
                        <button
                          type="button"
                          className="ac-btn ac-btn-solid"
                          onClick={() => handleDelete(p.id)}
                          disabled={deletingId === p.id}
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          className="ac-btn ac-btn-outline"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline ac-btn-quiet"
                        onClick={() => setConfirmDeleteId(p.id)}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </AdminCard>

      {formOpen && (
        <AdminCard
          title={form.mode === 'create' ? '添加供应商' : `编辑「${form.name || '供应商'}」`}
          hint={form.mode === 'edit' ? '留空 API Key 表示沿用已保存的那把，不会被清掉。' : undefined}
        >
          <form className="ac-form" onSubmit={handleSubmit}>
            {form.mode === 'create' && (
              <Field
                label="选择预设"
                hint={
                  selectedPreset?.note ?? (
                    // 最安全的密钥是不存在的密钥：订阅态跑的是这台机器上已登录的
                    // CLI，服务器不保存任何凭据。presets.ts 把订阅项排在最前，
                    // 这句话解释为什么它们排在那儿。
                    <>
                      订阅态（列表最前两项）用服务器本机已登录的 CLI 跑，
                      <strong>不需要 API key</strong>，服务器上也就没有可泄露的密钥——能用就优先用它。
                    </>
                  )
                }
              >
                <div className="ac-preset-grid">
                  {presets.map((preset) => (
                    <button
                      type="button"
                      key={preset.key}
                      className={`ac-preset${form.presetKey === preset.key ? ' ac-preset-selected' : ''}`}
                      onClick={() => applyPreset(preset)}
                    >
                      <span className="ac-preset-title-line">
                        <span className="ac-preset-icon" aria-hidden>
                          {providerIconFor({
                            id: preset.key,
                            name: preset.name,
                            baseUrl: preset.baseUrl,
                            runtime: preset.runtime,
                          })}
                        </span>
                        <span className="ac-preset-name">{preset.name}</span>
                      </span>
                      {/* 订阅态没有密钥可存，也就没有密钥可泄露——把这件事写在
                          卡片上，而不是让人读完全部说明才发现。 */}
                      <span className="ac-preset-kind">
                        {preset.kind === 'api' ? 'API · 需密钥' : '订阅 · 无需密钥'}
                      </span>
                    </button>
                  ))}
                </div>
              </Field>
            )}

            <Field label="名称" htmlFor="ac-p-name">
              <input
                id="ac-p-name"
                className="ac-input"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="例如：DeepSeek"
                maxLength={80}
              />
            </Field>

            {/*
             * 作用域（团队空间, 2026-08-22）：只读展示，这道门写不了这个字段——
             * POST/PATCH /api/providers 从不解析 teamId，只有总控台「订阅」页签
             * 背后的 owner API 能设置或迁移它（见文件头注释、
             * apps/server/src/routes/providers.ts 的 parseNewProviderInput /
             * parseProviderPatch）。这里给下拉会是个不生效的假控件，所以只陈述
             * 现状，不提供编辑入口。
             */}
            <Field
              label="作用域"
              hint="划给某个团队、或者从团队迁回全局共享，都在总控台「订阅」页签完成——这道管理后台看得到，改不了。"
            >
              <div className="ac-static-value">
                {form.mode === 'create'
                  ? '全局共享（新建的供应商默认所有房间可见）'
                  : editingProvider?.teamId
                    ? (teamNameById.get(editingProvider.teamId) ?? '未知团队')
                    : '全局共享'}
              </div>
            </Field>

            {form.kind === 'api' ? (
              <>
                <Field label="协议（wire）" htmlFor="ac-p-wire" hint="决定 Base URL 怎么写，也决定请求体的格式。">
                  <Dropdown
                    id="ac-p-wire"
                    value={form.wire}
                    onChange={(v) => setForm((f) => ({ ...f, wire: v as WireProtocol }))}
                    options={[
                      { value: 'anthropic', label: 'Anthropic' },
                      { value: 'openai', label: 'OpenAI' },
                    ]}
                  />
                </Field>

                {/* 两种 wire 的 baseUrl 差异是最容易踩的坑，所以整块摊开讲，
                    而不是塞进一行灰字提示里 */}
                <div className="ac-wire-table">
                  {(Object.keys(WIRE_RULES) as WireProtocol[]).map((w) => (
                    <div className={`ac-wire-rule${form.wire === w ? ' ac-wire-rule-active' : ''}`} key={w}>
                      <span className="ac-wire-name">{WIRE_LABELS[w]}</span>
                      <span className="ac-wire-text">{WIRE_RULES[w].rule}</span>
                      <span className="ac-mono ac-wire-example">{WIRE_RULES[w].example}</span>
                      <span className="ac-wire-suffix">
                        运行时补上 <span className="ac-mono">{WIRE_SUFFIX[w]}</span>
                      </span>
                    </div>
                  ))}
                </div>

                <Field
                  label="Base URL"
                  htmlFor="ac-p-baseurl"
                  hint={<BaseUrlPreview wire={form.wire} baseUrl={form.baseUrl} />}
                >
                  <input
                    id="ac-p-baseurl"
                    className="ac-input ac-mono"
                    value={form.baseUrl}
                    onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
                    placeholder={WIRE_RULES[form.wire].example}
                    spellCheck={false}
                  />
                </Field>

                <Field
                  label="API Key"
                  htmlFor="ac-p-apikey"
                  hint="密钥加密后存储在服务器（AES-256-GCM，主密钥不进数据库、不进备份），任何接口都不会回传；忘记了只能覆盖，不能查看。"
                >
                  <input
                    id="ac-p-apikey"
                    className="ac-input"
                    type="password"
                    autoComplete="off"
                    value={form.apiKey}
                    onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                    placeholder={
                      form.mode === 'edit' && form.editingHasApiKey ? '已保存（留空则不修改）' : '粘贴 API key'
                    }
                  />
                </Field>
              </>
            ) : (
              <Field label="运行方式" hint="订阅供应商跑的是服务器本机已登录的 CLI，不需要也不接受 API key。">
                <div className="ac-static-value">{RUNTIME_LABELS[form.runtime]}</div>
              </Field>
            )}

            <Field label="模型" hint="输入模型 ID 后按 Enter 添加；逗号分隔可以一次加多个。">
              <div className="ac-tag-field">
                {form.models.map((m) => (
                  <span className="ac-tag" key={m}>
                    <span className="ac-mono">{m}</span>
                    <button
                      type="button"
                      className="ac-tag-remove"
                      onClick={() => removeModel(m)}
                      aria-label={`移除 ${m}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  className="ac-tag-input ac-mono"
                  value={form.modelDraft}
                  onChange={(e) => setForm((f) => ({ ...f, modelDraft: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault()
                      addModelsFromDraft()
                    }
                  }}
                  onBlur={addModelsFromDraft}
                  placeholder="model-id"
                  spellCheck={false}
                />
              </div>
            </Field>

            {formError && <Note tone="error">{formError}</Note>}

            <div className="ac-form-actions">
              <button type="button" className="ac-btn ac-btn-outline" onClick={closeForm}>
                取消
              </button>
              <button type="submit" className="ac-btn ac-btn-primary" disabled={submitting}>
                {submitting ? '保存中…' : form.mode === 'create' ? '添加' : '保存'}
              </button>
            </div>
          </form>
        </AdminCard>
      )}
    </>
  )
}
