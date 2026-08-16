/*
 * 技能与 MCP —— the capability registry the butler draws on.
 *
 * Agents have no specialities of their own (see the protocol's note): what
 * differs per task is the RESOURCES it needs, and the butler picks those. This
 * page is where an operator decides what is on the shelf. Attaching is per
 * task and automatic; nothing here is switched on globally, so "enabled" means
 * "the butler may choose this", not "every task pays for it".
 *
 * Secrets discipline mirrors the provider editor: MCP `env` values are
 * write-only. The server returns key NAMES only, so the editor shows the keys
 * it knows about and lets you replace the whole map — it can never show you a
 * stored value, and neither can anything else.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { CapabilityOrigin, McpServer, SkillPack } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import Dropdown from '../Dropdown'
import * as adminApi from '../../adminApi'
import { AdminCard, AdminPageHeader, Badge, EmptyState, Field, Note, SkeletonRows, Toggle } from '../panelKit'

/**
 * origin 徽标（2026-08-16 能力包体系）：内置 / 官方（owner library 分发，
 * 标「推荐」紫 tint）/ 团队上传（带上传者名）。旧服务端没有 origin 字段时
 * 回落到 isBuiltin —— 没有就什么都不标，静默降级。
 *
 * McpServer 的协议 shape 还没长出 origin/uploadedBy（SkillPack 已有），
 * 服务端若随行返回也照样展示 —— 这里统一按可选字段读。
 */
export function OriginBadge({
  origin,
  isBuiltin,
  uploadedBy,
}: {
  origin?: CapabilityOrigin
  isBuiltin?: boolean
  uploadedBy?: string
}): React.ReactElement | null {
  if (origin === 'official') {
    return (
      <Badge tone="accent" title="服务器拥有者从总控分发的官方包，是否启用仍由团队自己决定">
        推荐
      </Badge>
    )
  }
  if (origin === 'team') {
    return <Badge tone="neutral" title={uploadedBy ? `由 ${uploadedBy} 上传` : '本服务器团队上传'}>{uploadedBy ? `${uploadedBy} 上传` : '团队上传'}</Badge>
  }
  if (origin === 'builtin' || isBuiltin) return <Badge tone="feature">内置</Badge>
  return null
}

/** McpServer 尚未在协议里长出 origin —— 服务端提前返回时按可选字段读。 */
type McpServerWithOrigin = McpServer & { origin?: CapabilityOrigin; uploadedBy?: string }

// ===========================================================================
// Skills
// ===========================================================================

interface SkillFormState {
  mode: 'create' | 'edit'
  id: string | null
  path: string
  name: string
  description: string
}

function emptySkillForm(): SkillFormState {
  return { mode: 'create', id: null, path: '', name: '', description: '' }
}

function SkillsCard(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [skills, setSkills] = useState<SkillPack[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [armedId, setArmedId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<SkillFormState>(emptySkillForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // 上传技能包（zip → POST /api/skills/upload）。前端只挡两道粗筛
  // （扩展名 + 20MB），SKILL.md 校验是服务端的事。
  const uploadRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadedName, setUploadedName] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!token) return
    setLoading(true)
    setLoadError(null)
    adminApi
      .listSkills(token)
      .then(({ skills: list }) => setSkills(list))
      .catch((err: unknown) => setLoadError(adminApi.errorText(err)))
      .finally(() => setLoading(false))
  }, [token])

  useEffect(load, [load])

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !token) return
    setUploadError(null)
    setUploadedName(null)
    if (!/\.zip$/i.test(file.name)) {
      setUploadError('技能包是一个 zip 文件（根目录或唯一顶层目录里有 SKILL.md）。')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setUploadError('技能包不能超过 20MB。')
      return
    }
    setUploading(true)
    try {
      const { skill } = await adminApi.uploadSkillPack(token, file)
      setSkills((prev) => (prev.some((s) => s.id === skill.id) ? prev.map((s) => (s.id === skill.id ? skill : s)) : [...prev, skill]))
      setUploadedName(skill.name)
    } catch (err) {
      setUploadError(
        adminApi.isNotImplemented(err)
          ? '服务端还没上上传端点（施工中），先用「登记技能包」按路径登记。'
          : adminApi.errorText(err),
      )
    } finally {
      setUploading(false)
    }
  }

  async function handleToggle(skill: SkillPack): Promise<void> {
    if (!token) return
    setBusyId(skill.id)
    setRowError(null)
    try {
      const { skill: updated } = await adminApi.updateSkill(token, skill.id, { enabled: !skill.enabled })
      setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(skill: SkillPack): Promise<void> {
    if (!token) return
    if (armedId !== skill.id) {
      setArmedId(skill.id)
      return
    }
    setArmedId(null)
    setBusyId(skill.id)
    setRowError(null)
    try {
      await adminApi.deleteSkill(token, skill.id)
      setSkills((prev) => prev.filter((s) => s.id !== skill.id))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token) return
    const path = form.path.trim()
    if (!path) {
      setFormError('技能包路径不能为空')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      if (form.mode === 'create') {
        const { skill } = await adminApi.createSkill(token, {
          path,
          // Blank name/description let the server read them out of SKILL.md,
          // which is the authoritative copy — better than a hand-typed guess.
          name: form.name.trim() || undefined,
          description: form.description.trim() || undefined,
        })
        setSkills((prev) => [...prev, skill])
      } else if (form.id) {
        const { skill } = await adminApi.updateSkill(token, form.id, {
          path,
          name: form.name.trim(),
          description: form.description.trim(),
        })
        setSkills((prev) => prev.map((s) => (s.id === skill.id ? skill : s)))
      }
      setFormOpen(false)
      setForm(emptySkillForm())
    } catch (err) {
      setFormError(adminApi.errorText(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AdminCard
      title="技能包"
      hint="SKILL.md 格式的技能包，记录的是服务器上的安装路径 —— Crewmind 不复制它们的内容。"
      actions={
        !formOpen && (
          <>
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => uploadRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? '上传中…' : '上传技能包'}
            </button>
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => {
                setForm(emptySkillForm())
                setFormError(null)
                setFormOpen(true)
              }}
            >
              登记技能包
            </button>
          </>
        )
      }
    >
      <input
        ref={uploadRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="ac-file-input"
        onChange={(e) => void handleUpload(e)}
      />
      {loadError && <Note tone="error">{loadError}</Note>}
      {rowError && <Note tone="error">{rowError}</Note>}
      {uploadError && <Note tone="error">{uploadError}</Note>}
      {uploadedName && <Note tone="success">已上传技能包「{uploadedName}」。要让某个群用上它，去那个群的「群设置 → 能力」里打开。</Note>}
      {loading && <SkeletonRows rows={3} />}

      {!loading && !loadError && skills.length === 0 && (
        <EmptyState
          title="还没有登记任何技能包"
          body="把服务器上装好的技能包路径登记进来，管家就能按任务需要给 agent 挂上。"
          art='emptyFolder'
        />
      )}

      {!loading && skills.length > 0 && (
        <ul className="ac-list">
          {skills.map((skill) => (
            <li className="ac-list-row" key={skill.id}>
              <div className="ac-list-main">
                <div className="ac-list-title-line">
                  <span className="ac-list-title">{skill.name}</span>
                  <OriginBadge origin={skill.origin} isBuiltin={skill.isBuiltin} uploadedBy={skill.uploadedBy} />
                  {!skill.enabled && <Badge tone="muted">已停用</Badge>}
                </div>
                {skill.description && <p className="ac-list-desc">{skill.description}</p>}
                <div className="ac-list-meta ac-mono">{skill.path}</div>
              </div>
              <div className="ac-list-actions">
                <Toggle
                  checked={skill.enabled}
                  disabled={busyId === skill.id}
                  onChange={() => handleToggle(skill)}
                  label={skill.enabled ? '停用该技能包' : '启用该技能包'}
                />
                <button
                  type="button"
                  className="ac-btn ac-btn-outline"
                  onClick={() => {
                    setForm({
                      mode: 'edit',
                      id: skill.id,
                      path: skill.path,
                      name: skill.name,
                      description: skill.description,
                    })
                    setFormError(null)
                    setFormOpen(true)
                  }}
                >
                  编辑
                </button>
                {!skill.isBuiltin && (
                  <button
                    type="button"
                    className={`ac-btn ${armedId === skill.id ? 'ac-btn-solid' : 'ac-btn-outline ac-btn-quiet'}`}
                    onClick={() => handleDelete(skill)}
                    onBlur={() => setArmedId((id) => (id === skill.id ? null : id))}
                    disabled={busyId === skill.id}
                  >
                    {armedId === skill.id ? '确认删除' : '删除'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {formOpen && (
        <form className="ac-form ac-form-inset" onSubmit={handleSubmit}>
          <Field
            label="安装路径"
            htmlFor="ac-skill-path"
            hint="服务器上的绝对路径，目录里要有 SKILL.md。服务端会校验。"
          >
            <input
              id="ac-skill-path"
              className="ac-input ac-mono"
              value={form.path}
              onChange={(e) => setForm((f) => ({ ...f, path: e.target.value }))}
              placeholder="/opt/crewmind/skills/pdf"
              spellCheck={false}
            />
          </Field>
          <Field label="名称" htmlFor="ac-skill-name" hint="留空则从 SKILL.md 的 frontmatter 里读。">
            <input
              id="ac-skill-name"
              className="ac-input"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={80}
            />
          </Field>
          <Field
            label="用途描述"
            htmlFor="ac-skill-desc"
            hint="管家拿任务描述和这段文字做匹配，写清楚「什么时候该用它」比写它有什么功能更有用。"
          >
            <textarea
              id="ac-skill-desc"
              className="ac-textarea"
              rows={3}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>
          {formError && <Note tone="error">{formError}</Note>}
          <div className="ac-form-actions">
            <button type="button" className="ac-btn ac-btn-outline" onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button type="submit" className="ac-btn ac-btn-solid" disabled={submitting}>
              {submitting ? '保存中…' : form.mode === 'create' ? '登记' : '保存'}
            </button>
          </div>
        </form>
      )}
    </AdminCard>
  )
}

// ===========================================================================
// MCP servers
// ===========================================================================

interface McpFormState {
  mode: 'create' | 'edit'
  id: string | null
  name: string
  description: string
  transport: 'stdio' | 'http'
  command: string
  args: string
  url: string
  /** `KEY=value` per line. Write-only; existing values are never shown. */
  envDraft: string
  knownEnvKeys: string[]
}

function emptyMcpForm(): McpFormState {
  return {
    mode: 'create',
    id: null,
    name: '',
    description: '',
    transport: 'stdio',
    command: '',
    args: '',
    url: '',
    envDraft: '',
    knownEnvKeys: [],
  }
}

function parseEnv(draft: string): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const raw of draft.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const eq = line.indexOf('=')
    if (eq <= 0) return null
    const key = line.slice(0, eq).trim()
    if (!key) return null
    out[key] = line.slice(eq + 1)
  }
  return out
}

function McpCard(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [servers, setServers] = useState<McpServer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [armedId, setArmedId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<McpFormState>(emptyMcpForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // 导入 MCP 包：一份配置 manifest（JSON），不是二进制。env 值不在
  // manifest 里 —— 导入后照常在编辑表单里补填。
  const [importOpen, setImportOpen] = useState(false)
  const [importDraft, setImportDraft] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importedName, setImportedName] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!token) return
    setLoading(true)
    setLoadError(null)
    adminApi
      .listMcpServers(token)
      .then(({ servers: list }) => setServers(list))
      .catch((err: unknown) => setLoadError(adminApi.errorText(err)))
      .finally(() => setLoading(false))
  }, [token])

  useEffect(load, [load])

  async function handleImport(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token) return
    setImportedName(null)
    let manifest: adminApi.McpManifest
    try {
      const parsed: unknown = JSON.parse(importDraft)
      // 宽容一层：有人会把整份 { "manifest": {…} } 贴进来。
      const m = (parsed && typeof parsed === 'object' && 'manifest' in (parsed as Record<string, unknown>)
        ? (parsed as { manifest: unknown }).manifest
        : parsed) as adminApi.McpManifest
      if (!m || typeof m !== 'object' || typeof m.name !== 'string' || !m.name.trim()) {
        setImportError('manifest 里至少要有 name 字段。')
        return
      }
      if (m.transport !== 'stdio' && m.transport !== 'http') {
        setImportError('manifest 的 transport 必须是 stdio 或 http。')
        return
      }
      manifest = m
    } catch {
      setImportError('这段不是合法的 JSON —— 检查引号和逗号。')
      return
    }
    setImporting(true)
    setImportError(null)
    try {
      const { server } = await adminApi.importMcpServer(token, manifest)
      setServers((prev) => (prev.some((s) => s.id === server.id) ? prev.map((s) => (s.id === server.id ? server : s)) : [...prev, server]))
      setImportedName(server.name)
      setImportOpen(false)
      setImportDraft('')
    } catch (err) {
      setImportError(
        adminApi.isNotImplemented(err)
          ? '服务端还没上导入端点（施工中），先用「添加 MCP 服务器」手工登记。'
          : adminApi.errorText(err),
      )
    } finally {
      setImporting(false)
    }
  }

  async function handleToggle(server: McpServer): Promise<void> {
    if (!token) return
    setBusyId(server.id)
    setRowError(null)
    try {
      const { server: updated } = await adminApi.updateMcpServer(token, server.id, { enabled: !server.enabled })
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(server: McpServer): Promise<void> {
    if (!token) return
    if (armedId !== server.id) {
      setArmedId(server.id)
      return
    }
    setArmedId(null)
    setBusyId(server.id)
    setRowError(null)
    try {
      await adminApi.deleteMcpServer(token, server.id)
      setServers((prev) => prev.filter((s) => s.id !== server.id))
    } catch (err) {
      setRowError(adminApi.errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token) return
    const name = form.name.trim()
    if (!name) {
      setFormError('名称不能为空')
      return
    }
    if (form.transport === 'stdio' && !form.command.trim()) {
      setFormError('stdio 传输需要一条可执行命令')
      return
    }
    if (form.transport === 'http' && !form.url.trim()) {
      setFormError('http 传输需要一个 URL')
      return
    }
    const env = parseEnv(form.envDraft)
    if (env === null) {
      setFormError('环境变量每行写成 KEY=value')
      return
    }
    const args = form.args
      .split(/\s*\n\s*|\s+/)
      .map((s) => s.trim())
      .filter(Boolean)

    setSubmitting(true)
    setFormError(null)
    try {
      if (form.mode === 'create') {
        const { server } = await adminApi.createMcpServer(token, {
          name,
          description: form.description.trim(),
          transport: form.transport,
          ...(form.transport === 'stdio' ? { command: form.command.trim(), args } : { url: form.url.trim() }),
          ...(Object.keys(env).length > 0 ? { env } : {}),
        })
        setServers((prev) => [...prev, server])
      } else if (form.id) {
        const { server } = await adminApi.updateMcpServer(token, form.id, {
          name,
          description: form.description.trim(),
          ...(form.transport === 'stdio' ? { command: form.command.trim(), args } : { url: form.url.trim() }),
          // Only send env when something was typed: an empty map would wipe
          // every stored secret, and values can never be read back to restore.
          ...(form.envDraft.trim() ? { env } : {}),
        })
        setServers((prev) => prev.map((s) => (s.id === server.id ? server : s)))
      }
      setFormOpen(false)
      setForm(emptyMcpForm())
    } catch (err) {
      setFormError(adminApi.errorText(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AdminCard
      title="MCP 服务器"
      hint="管家按任务需要临时挂载。工具定义每次调用都要占输入 token，所以这里登记得越克制，日常任务越便宜。"
      actions={
        !formOpen &&
        !importOpen && (
          <>
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => {
                setImportDraft('')
                setImportError(null)
                setImportOpen(true)
              }}
            >
              导入 MCP
            </button>
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => {
                setForm(emptyMcpForm())
                setFormError(null)
                setFormOpen(true)
              }}
            >
              添加 MCP 服务器
            </button>
          </>
        )
      }
    >
      {loadError && <Note tone="error">{loadError}</Note>}
      {rowError && <Note tone="error">{rowError}</Note>}
      {importedName && <Note tone="success">已导入「{importedName}」。有环境变量要填的话，点它那行的「编辑」补上。</Note>}
      {loading && <SkeletonRows rows={2} />}

      {!loading && !loadError && servers.length === 0 && (
        <EmptyState
          title="还没有接入任何 MCP 服务器"
          body="接一个进来，agent 就能直接读写你自己的系统，而不只是聊天和写文件。"
          art='emptyConnectors'
        />
      )}

      {!loading && servers.length > 0 && (
        <ul className="ac-list">
          {servers.map((server) => (
            <li className="ac-list-row" key={server.id}>
              <div className="ac-list-main">
                <div className="ac-list-title-line">
                  <span className="ac-list-title">{server.name}</span>
                  <Badge tone="neutral">{server.transport}</Badge>
                  <OriginBadge
                    origin={(server as McpServerWithOrigin).origin}
                    uploadedBy={(server as McpServerWithOrigin).uploadedBy}
                  />
                  {!server.enabled && <Badge tone="muted">已停用</Badge>}
                </div>
                {server.description && <p className="ac-list-desc">{server.description}</p>}
                <div className="ac-list-meta ac-mono">
                  {server.transport === 'stdio'
                    ? [server.command, ...(server.args ?? [])].filter(Boolean).join(' ')
                    : server.url}
                </div>
                {server.envKeys && server.envKeys.length > 0 && (
                  <div className="ac-list-meta">
                    环境变量：{server.envKeys.join('、')}
                    <span className="ac-list-meta-quiet">（值只存在服务端，不会回传）</span>
                  </div>
                )}
              </div>
              <div className="ac-list-actions">
                <Toggle
                  checked={server.enabled}
                  disabled={busyId === server.id}
                  onChange={() => handleToggle(server)}
                  label={server.enabled ? '停用该服务器' : '启用该服务器'}
                />
                <button
                  type="button"
                  className="ac-btn ac-btn-outline"
                  onClick={() => {
                    setForm({
                      mode: 'edit',
                      id: server.id,
                      name: server.name,
                      description: server.description,
                      transport: server.transport,
                      command: server.command ?? '',
                      args: (server.args ?? []).join('\n'),
                      url: server.url ?? '',
                      envDraft: '',
                      knownEnvKeys: server.envKeys ?? [],
                    })
                    setFormError(null)
                    setFormOpen(true)
                  }}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className={`ac-btn ${armedId === server.id ? 'ac-btn-solid' : 'ac-btn-outline ac-btn-quiet'}`}
                  onClick={() => handleDelete(server)}
                  onBlur={() => setArmedId((id) => (id === server.id ? null : id))}
                  disabled={busyId === server.id}
                >
                  {armedId === server.id ? '确认删除' : '删除'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {importOpen && (
        <form className="ac-form ac-form-inset" onSubmit={(e) => void handleImport(e)}>
          <Field
            label="MCP manifest"
            htmlFor="ac-mcp-manifest"
            hint={
              <>
                一份 JSON 配置（<span className="ac-mono">name / description / transport / command / args / url / envKeys</span>）。
                环境变量的<strong>值</strong>不走导入 —— 导入完在那行的「编辑」里填，跟普通 MCP 服务器一样。
              </>
            }
          >
            <textarea
              id="ac-mcp-manifest"
              className="ac-textarea ac-mono"
              rows={6}
              value={importDraft}
              onChange={(e) => setImportDraft(e.target.value)}
              placeholder={'{\n  "name": "github",\n  "description": "读写团队的 GitHub 仓库",\n  "transport": "stdio",\n  "command": "npx",\n  "args": ["-y", "@modelcontextprotocol/server-github"],\n  "envKeys": ["GITHUB_TOKEN"]\n}'}
              spellCheck={false}
            />
          </Field>
          {importError && <Note tone="error">{importError}</Note>}
          <div className="ac-form-actions">
            <button type="button" className="ac-btn ac-btn-outline" onClick={() => setImportOpen(false)}>
              取消
            </button>
            <button type="submit" className="ac-btn ac-btn-solid" disabled={importing || !importDraft.trim()}>
              {importing ? '导入中…' : '导入'}
            </button>
          </div>
        </form>
      )}

      {formOpen && (
        <form className="ac-form ac-form-inset" onSubmit={handleSubmit}>
          <Field label="名称" htmlFor="ac-mcp-name">
            <input
              id="ac-mcp-name"
              className="ac-input"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={80}
            />
          </Field>

          <Field
            label="用途描述"
            htmlFor="ac-mcp-desc"
            hint="管家按这段文字判断哪些任务需要它。写「它能访问什么」，不要写「它有哪些工具」。"
          >
            <textarea
              id="ac-mcp-desc"
              className="ac-textarea"
              rows={2}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>

          <Field
            label="传输方式"
            htmlFor="ac-mcp-transport"
            hint={form.mode === 'edit' ? '传输方式建好之后不能改；要换的话删掉重建。' : 'stdio = 服务器上的本地进程；http = 远端地址。'}
          >
            <Dropdown
              id="ac-mcp-transport"
              value={form.transport}
              disabled={form.mode === 'edit'}
              onChange={(v) => setForm((f) => ({ ...f, transport: v as 'stdio' | 'http' }))}
              options={[
                { value: 'stdio', label: 'stdio' },
                { value: 'http', label: 'http' },
              ]}
            />
          </Field>

          {form.transport === 'stdio' ? (
            <>
              <Field label="命令" htmlFor="ac-mcp-cmd">
                <input
                  id="ac-mcp-cmd"
                  className="ac-input ac-mono"
                  value={form.command}
                  onChange={(e) => setForm((f) => ({ ...f, command: e.target.value }))}
                  placeholder="npx"
                  spellCheck={false}
                />
              </Field>
              <Field label="参数" htmlFor="ac-mcp-args" hint="一行一个，或用空格分隔。">
                <textarea
                  id="ac-mcp-args"
                  className="ac-textarea ac-mono"
                  rows={2}
                  value={form.args}
                  onChange={(e) => setForm((f) => ({ ...f, args: e.target.value }))}
                  placeholder={'-y\n@modelcontextprotocol/server-filesystem'}
                  spellCheck={false}
                />
              </Field>
            </>
          ) : (
            <Field label="URL" htmlFor="ac-mcp-url">
              <input
                id="ac-mcp-url"
                className="ac-input ac-mono"
                value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                placeholder="https://mcp.example.com/sse"
                spellCheck={false}
              />
            </Field>
          )}

          <Field
            label="环境变量"
            htmlFor="ac-mcp-env"
            hint={
              form.mode === 'edit' ? (
                <>
                  已存 {form.knownEnvKeys.length > 0 ? form.knownEnvKeys.join('、') : '（无）'}。
                  值是只写的，界面读不回来 —— 留空表示保持原样，填了就<strong>整组替换</strong>。
                </>
              ) : (
                <>每行 <span className="ac-mono">KEY=value</span>。值存在服务端，任何接口都不会把它回传。</>
              )
            }
          >
            <textarea
              id="ac-mcp-env"
              className="ac-textarea ac-mono"
              rows={2}
              value={form.envDraft}
              onChange={(e) => setForm((f) => ({ ...f, envDraft: e.target.value }))}
              placeholder="API_TOKEN=xxxxx"
              spellCheck={false}
            />
          </Field>

          {formError && <Note tone="error">{formError}</Note>}
          <div className="ac-form-actions">
            <button type="button" className="ac-btn ac-btn-outline" onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button type="submit" className="ac-btn ac-btn-solid" disabled={submitting}>
              {submitting ? '保存中…' : form.mode === 'create' ? '添加' : '保存'}
            </button>
          </div>
        </form>
      )}
    </AdminCard>
  )
}

export default function AdminCapabilitiesPage(): React.ReactElement {
  return (
    <>
      <AdminPageHeader
        title="技能与 MCP"
        lede="管家在派单时会从这两份清单里挑东西挂给 agent —— 按任务挑，不是全都挂上。停用的条目管家不会考虑。"
      />
      <SkillsCard />
      <McpCard />
    </>
  )
}
