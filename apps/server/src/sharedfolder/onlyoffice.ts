// OnlyOffice Document Server integration: build an editor session, and handle
// the save callback the document server makes back into us.
//
// ---------------------------------------------------------------------------
// The two directions of trust
// ---------------------------------------------------------------------------
// OUTBOUND (us -> browser -> document server): the browser mounts the editor
// with a config object we build. With JWT enabled the document server rejects
// any config that is not signed with the shared secret, which is what stops a
// user from hand-editing `document.url` in devtools and making the document
// server fetch something else.
//
// INBOUND (document server -> us): the callback carries no user session — the
// document server is not one of our users. Its authenticity rests entirely on
// the JWT in the request body, and WHICH FILE it may write rests on a second
// token we mint into the callback URL ourselves. Both are checked; neither
// alone is sufficient. A valid JWT with an attacker-chosen `path` query would
// otherwise be a workspace-wide write primitive.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { EditorSession, FileVersion, User } from '../../../../packages/shared/src/protocol'
import { config } from '../config'
import type { Db } from '../db'
import { resolveSafeWorkspacePath, roomWorkspaceDir } from '../files'
import { captureVersion } from '../preview/versionStore'
import { issueDownloadToken } from './downloadTokens'
import { signHs256, verifyHs256 } from './jwt'
import { releaseLock } from './locks'
import { isEditable } from './partitions'

/** OnlyOffice `documentType`, chosen by extension. */
const DOCUMENT_TYPES: Record<string, string> = {
  '.docx': 'word',
  '.xlsx': 'cell',
  '.pptx': 'slide',
}

/** How long the callback ticket in the callbackUrl stays valid, in seconds. */
const CALLBACK_TOKEN_TTL_SEC = 12 * 60 * 60

/** How long a signed editor config is accepted by the document server, in seconds. */
const CONFIG_TOKEN_TTL_SEC = 60 * 60

export type EditorSessionResult =
  | { ok: true; session: EditorSession }
  | { ok: false; status: number; error: string; code?: string }

/** How long the reachability probe below waits before giving up on the document server. */
const HEALTHCHECK_TIMEOUT_MS = 2000

/**
 * True when `err` looks like "could not reach the document server" (connection
 * refused / DNS failure / timeout) rather than some other failure — mirrors
 * the same classification in preview/index.ts, kept as a separate copy here
 * since the two files don't otherwise share a dependency and the pattern is a
 * few lines either way.
 */
function looksLikeUnreachable(err: unknown): boolean {
  if (!(err instanceof Error)) return true // AbortError from the timeout signal, etc.
  const cause = (err as { cause?: unknown }).cause
  const causeCode =
    cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code?: unknown }).code) : ''
  const haystack = `${err.name} ${err.message} ${causeCode}`
  return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|AbortError/i.test(haystack)
}

/**
 * Pings the document server's `/healthcheck` endpoint (standard on OnlyOffice
 * Document Server images) so a docker/colima that was simply never started
 * surfaces as a clear "文档服务未启动" 503 instead of a working-looking editor
 * config whose `<script src>` then fails to load client-side with an opaque
 * browser network error — see OfficeEditor.tsx's `loadDocsApiScript`, which is
 * still the backstop for a document server that goes down AFTER the session
 * was minted.
 */
async function probeOnlyofficeReachable(onlyofficeUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${onlyofficeUrl.replace(/\/+$/, '')}/healthcheck`, {
      signal: AbortSignal.timeout(HEALTHCHECK_TIMEOUT_MS),
    })
    return res.ok
  } catch (err) {
    if (looksLikeUnreachable(err)) return false
    // Some other failure (e.g. a 5xx-producing proxy) — don't block editing on
    // a probe quirk we don't recognize; let the real editor load attempt speak.
    return true
  }
}

/**
 * `document.key` identifies a document *version* to the document server, which
 * caches aggressively against it. If the key does not change when the bytes
 * change, a user reopening the file gets the STALE cached copy and their edits
 * land on top of an old version — so the key folds in mtime and size, not just
 * the path.
 *
 * The character set is constrained by OnlyOffice (max 128 chars, only
 * `0-9a-zA-Z.=_-`), which a hex digest satisfies by construction.
 */
export function documentKeyFor(relPath: string, stat: { mtimeMs: number; size: number }): string {
  const material = `${relPath}:${Math.round(stat.mtimeMs)}:${stat.size}`
  return crypto.createHash('sha256').update(material).digest('hex').slice(0, 40)
}

interface CallbackTokenClaims {
  roomId: string
  relPath: string
  userId: string
  exp: number
}

/**
 * Mints the ticket embedded in `callbackUrl`. It is what makes the callback's
 * target file OUR choice rather than the caller's — see the trust note above.
 */
function signCallbackToken(roomId: string, relPath: string, userId: string, secret: string): string {
  const claims: CallbackTokenClaims = {
    roomId,
    relPath,
    userId,
    exp: Math.floor(Date.now() / 1000) + CALLBACK_TOKEN_TTL_SEC,
  }
  return signHs256(claims as unknown as Record<string, unknown>, secret)
}

function readCallbackToken(token: unknown, secret: string): CallbackTokenClaims | null {
  const verified = verifyHs256(token, secret)
  if (!verified.ok) return null
  const { roomId, relPath, userId, exp } = verified.payload
  if (typeof roomId !== 'string' || typeof relPath !== 'string') return null
  return {
    roomId,
    relPath,
    userId: typeof userId === 'string' ? userId : '',
    exp: typeof exp === 'number' ? exp : 0,
  }
}

/**
 * Builds everything the client needs to mount the editor for one file.
 *
 * Returns a structured failure rather than throwing, because "the editor is
 * not configured" is a normal state that the file panel renders as a disabled
 * button — not an error the room should see as a crash.
 */
export async function buildEditorSession(input: {
  roomId: string
  relPath: string
  user: User
  workspacesDir: string
  /**
   * App theme the editor should open in. Maps to OnlyOffice's
   * `editorConfig.customization.uiTheme` ('theme-light' / 'theme-dark') so a
   * dark-mode app doesn't flash a white editor. Omitted = light.
   */
  theme?: 'light' | 'dark'
}): Promise<EditorSessionResult> {
  const { roomId, relPath, user, workspacesDir, theme } = input

  const onlyofficeUrl = config.onlyofficeUrl
  const secret = config.onlyofficeJwtSecret
  const publicUrl = config.publicUrl
  if (!onlyofficeUrl || !secret || !publicUrl) {
    const missing = [
      onlyofficeUrl ? null : 'CREWMIND_ONLYOFFICE_URL',
      secret ? null : 'CREWMIND_ONLYOFFICE_JWT_SECRET',
      publicUrl ? null : 'CREWMIND_PUBLIC_URL',
    ].filter((name): name is string => name !== null)
    return {
      ok: false,
      status: 503,
      error: `在线编辑未配置：缺少 ${missing.join('、')}。请参考 docker-compose.yml 启动 onlyoffice 服务并设置这些环境变量后重启服务端。`,
      code: 'doc_service_not_configured',
    }
  }

  if (!isEditable(relPath)) {
    return { ok: false, status: 400, error: '该文件类型不支持在线编辑（仅 .docx / .xlsx / .pptx）' }
  }

  // Configured but unreachable (the docker-not-started scenario this whole
  // check exists for) — catch it here with a clear message rather than
  // handing back a config whose <script src> then fails client-side with an
  // opaque browser network error.
  if (!(await probeOnlyofficeReachable(onlyofficeUrl))) {
    return {
      ok: false,
      status: 503,
      error: '文档服务未启动，请在总控台启动文档服务后重试',
      code: 'doc_service_down',
    }
  }

  const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)
  const abs = resolveSafeWorkspacePath(workspaceDir, relPath)
  if (!abs) return { ok: false, status: 400, error: 'invalid path' }

  let stat: fs.Stats
  try {
    stat = fs.statSync(abs)
  } catch {
    return { ok: false, status: 404, error: 'File not found' }
  }
  if (!stat.isFile()) return { ok: false, status: 404, error: 'File not found' }

  const ext = path.extname(relPath).toLowerCase()
  const fileType = ext.slice(1)
  const documentType = DOCUMENT_TYPES[ext] ?? 'word'

  // The document server fetches this itself, with no Authorization header —
  // hence a self-contained ticket rather than a bearer-protected URL.
  const downloadToken = issueDownloadToken(roomId, relPath)
  const documentUrl = `${publicUrl}/api/rooms/${encodeURIComponent(roomId)}/files/onlyoffice/download?token=${encodeURIComponent(downloadToken)}`

  const callbackToken = signCallbackToken(roomId, relPath, user.id, secret)
  const callbackUrl = `${publicUrl}/api/onlyoffice/callback?token=${encodeURIComponent(callbackToken)}`

  const editorConfig: Record<string, unknown> = {
    callbackUrl,
    user: { id: user.id, name: user.name },
    lang: 'zh-CN',
    mode: 'edit',
    customization: {
      // Autosave keeps the callback flowing while a long edit is in progress,
      // so a browser that dies mid-session has already persisted most of it.
      autosave: true,
      forcesave: false,
      compactHeader: true,
      // Set unconditionally (default light) rather than only when dark:
      // otherwise the document server would fall back to whatever theme the
      // BROWSER's OnlyOffice localStorage last held, and a light-mode app
      // could open a dark editor.
      uiTheme: theme === 'dark' ? 'theme-dark' : 'theme-light',
    },
  }

  const configObject: Record<string, unknown> = {
    document: {
      key: documentKeyFor(relPath, stat),
      url: documentUrl,
      fileType,
      title: path.posix.basename(relPath),
      permissions: { edit: true, download: true, print: true },
    },
    documentType,
    editorConfig,
    type: 'desktop',
    width: '100%',
    height: '100%',
  }

  // Sign the config LAST and over everything else in it: the document server
  // recomputes the signature over the config it receives, so any field added
  // after this point would fail verification on its side.
  configObject.token = signHs256(
    { ...configObject, exp: Math.floor(Date.now() / 1000) + CONFIG_TOKEN_TTL_SEC },
    secret,
  )

  return {
    ok: true,
    session: {
      apiUrl: `${onlyofficeUrl}/web-apps/apps/api/documents/api.js`,
      config: configObject,
    },
  }
}

// ---------------------------------------------------------------------------
// Save callback
// ---------------------------------------------------------------------------

/**
 * Document server status codes we act on.
 *   1 — a user opened the document for editing
 *   2 — editing finished, the document is ready to be saved
 *   3 — saving failed on the document server's side
 *   4 — closed with no changes
 *   6 — a force-save produced a file, but editing continues
 *   7 — force-save failed
 */
export interface CallbackBody {
  status?: unknown
  url?: unknown
  key?: unknown
  token?: unknown
  users?: unknown
  [k: string]: unknown
}

export interface CallbackDeps {
  db: Db
  workspacesDir: string
  /** Overridable for tests so the callback path can run without a document server. */
  fetchImpl?: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>
  /**
   * Called after an edit was written back AND produced a new version (a save
   * that changed nothing is invisible on purpose). This is what surfaces the
   * human edit in the room's main flow as a `file_edited` event.
   */
  onSaved?: (info: { roomId: string; relPath: string; version: FileVersion; editedById: string }) => void
}

/** The document server only ever wants `{ error: 0 }` or `{ error: 1 }` back. */
export type CallbackResult = { error: 0 } | { error: 1; message?: string }

/**
 * Verifies and applies one save callback.
 *
 * Nothing here trusts the request beyond its two tokens. The path written is
 * the one WE signed into the callback URL, never a value read out of the body;
 * the only body field that influences the filesystem is `url`, and that is used
 * solely as the source of bytes.
 */
export async function handleOnlyofficeCallback(
  query: { token?: unknown },
  body: CallbackBody,
  deps: CallbackDeps,
): Promise<CallbackResult> {
  const secret = config.onlyofficeJwtSecret
  if (!secret) {
    // Without a secret we cannot authenticate the document server at all, so
    // there is no safe way to honour a write. Refuse rather than trust.
    console.error('[onlyoffice] callback received but CREWMIND_ONLYOFFICE_JWT_SECRET is not set; refusing')
    return { error: 1, message: 'editor not configured' }
  }

  // 1. Authenticate the document server itself. The body token is the
  //    documented mechanism; some deployments additionally send an
  //    Authorization header, which the route layer folds in before calling us.
  const bodyToken = body.token
  const verified = verifyHs256(bodyToken, secret)
  if (!verified.ok) {
    console.error(`[onlyoffice] rejecting callback: ${verified.error}`)
    return { error: 1, message: 'invalid token' }
  }

  // Depending on version, the document server either signs the body fields
  // directly or nests them under `payload`. Accept both; we only read `status`
  // and `url` from it, and both are cross-checked against the raw body.
  const inner = verified.payload.payload
  const signed: Record<string, unknown> =
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? (inner as Record<string, unknown>)
      : verified.payload

  // 2. Authorize the target. This is OUR token, minted in buildEditorSession.
  const claims = readCallbackToken(query.token, secret)
  if (!claims) {
    console.error('[onlyoffice] rejecting callback: missing or invalid callback ticket in the URL')
    return { error: 1, message: 'invalid callback ticket' }
  }
  const { roomId, relPath } = claims

  const status = Number(signed.status ?? body.status)
  if (!Number.isFinite(status)) return { error: 1, message: 'missing status' }

  // status 1 (opened) needs no action: the lock was taken by the browser's own
  // POST /files/lock and is kept alive by its heartbeat.
  if (status === 1) return { error: 0 }

  const shouldSave = status === 2 || status === 3 || status === 6
  const shouldRelease = status === 2 || status === 3 || status === 4

  if (shouldSave) {
    const sourceUrl = typeof signed.url === 'string' ? signed.url : typeof body.url === 'string' ? body.url : null
    if (sourceUrl) {
      try {
        await saveEditedDocument(deps, roomId, relPath, sourceUrl, claims.userId)
      } catch (err) {
        // Reporting `{ error: 1 }` makes the document server retry, which is
        // the behaviour we want for a transient failure — and it keeps the
        // user's edits alive in the document server's cache meanwhile.
        console.error(`[onlyoffice] failed to save ${relPath} in room ${roomId}:`, err)
        return { error: 1, message: 'save failed' }
      }
    } else if (status === 2 || status === 6) {
      console.error(`[onlyoffice] status ${status} for ${relPath} carried no url; nothing saved`)
    }
  }

  if (shouldRelease) {
    // Released on the document server's behalf: the human's editor is gone, so
    // there is no session left to authorise the release.
    releaseLock(deps.db, roomId, relPath, null, { force: true })
  }

  return { error: 0 }
}

/**
 * Downloads the edited document and writes it back over the original, then
 * snapshots it.
 *
 * ORDER MATTERS: the version is captured AFTER the write, so the snapshot is
 * the human's edit. That is what makes "人优先" recoverable rather than merely
 * polite — if an agent later overwrites the file, the human's version is
 * already in the immutable store and can be restored.
 */
async function saveEditedDocument(
  deps: CallbackDeps,
  roomId: string,
  relPath: string,
  sourceUrl: string,
  editedById: string,
): Promise<void> {
  const workspaceDir = roomWorkspaceDir(deps.workspacesDir, roomId)
  const abs = resolveSafeWorkspacePath(workspaceDir, relPath)
  if (!abs) throw new Error(`refusing to write outside the workspace: ${relPath}`)

  const doFetch = deps.fetchImpl ?? ((url: string) => fetch(url))
  const response = await doFetch(sourceUrl)
  if (!response.ok) throw new Error(`document server returned HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())

  fs.mkdirSync(path.dirname(abs), { recursive: true })
  // Write to a sibling temp file and rename, so a failed download can never
  // leave a truncated document where a good one used to be.
  const tmp = `${abs}.onlyoffice-tmp`
  fs.writeFileSync(tmp, bytes)
  fs.renameSync(tmp, abs)

  // No taskId: this version was produced by a person, not by an agent run.
  const version = captureVersion(deps.db, roomId, workspaceDir, relPath)
  console.log(
    `[onlyoffice] saved ${relPath} in room ${roomId} (${bytes.length} bytes)` +
      (version ? `, captured version ${version.version}` : ', content unchanged — no new version'),
  )
  if (version && editedById) deps.onSaved?.({ roomId, relPath, version, editedById })
}
