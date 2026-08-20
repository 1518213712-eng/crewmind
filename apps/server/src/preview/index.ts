import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FilePreview } from '../../../../packages/shared/src/protocol'
import { resolveSafeWorkspacePath } from '../files'
import { getConverter } from './converter'

const MAX_TEXT_BYTES = 200 * 1024 // 200KB

// Extensions LibreOffice/Gotenberg can turn into a PDF for preview.
const OFFICE_EXTS = new Set([
  '.docx',
  '.doc',
  '.odt',
  '.rtf',
  '.xlsx',
  '.xls',
  '.ods',
  '.pptx',
  '.ppt',
  '.odp',
])

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

// Text/code extensions rendered inline rather than offered as a download.
const TEXT_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.jsonc',
  '.log',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.env',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.php',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
  '.graphql',
  '.proto',
  '.swift',
  '.vue',
  '.diff',
  '.patch',
])

interface InternalPreview extends FilePreview {
  /** kind 'pdf' | 'image' only: the actual bytes to serve for the asset endpoint. */
  assetAbsPath?: string
  assetContentType?: string
  /**
   * True when `error` reflects the CONVERSION INFRASTRUCTURE being unreachable
   * (Gotenberg/soffice down — typically because docker/colima was never
   * started) rather than something wrong with the file itself. Routes use this
   * to answer 503 with a structured `{ error, code: 'doc_service_down' }`
   * instead of the normal 200 `{ preview }` — see routes/preview.ts.
   */
  serviceDown?: boolean
}

/**
 * True when `err` looks like "could not reach the document-conversion
 * service" rather than "this particular file failed to convert": connection
 * refused / DNS failure / timeout talking to Gotenberg, or the local soffice
 * binary not being installed at all. Root cause in production is almost
 * always docker (colima/Docker Desktop) never having been started — see the
 * 总控台「文档服务」card, which is the fix path this message points at.
 *
 * Deliberately narrow (pattern-matches known failure signatures) rather than
 * "any error from the converter is service-down" — a genuinely corrupt/
 * unsupported input file should still surface as a per-file error, not send
 * the user off to restart infrastructure that was never the problem.
 */
function isDocServiceUnavailableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const cause = (err as { cause?: unknown }).cause
  const causeCode =
    cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code?: unknown }).code) : ''
  const ownCode = typeof (err as { code?: unknown }).code === 'string' ? String((err as { code?: unknown }).code) : ''
  const haystack = `${err.message} ${causeCode} ${ownCode}`
  return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ENOENT/i.test(haystack)
}

/** `<workspacesDir>/../.preview-cache/<roomId>/` — outside any room's workspace so converted
 * PDFs never get mistaken for agent-produced files by the task output scanner.
 * Exported so routes/purge.ts can find the exact same directory to delete on purge —
 * duplicating this path formula there would risk it silently drifting out of sync. */
export function previewCacheRootFor(workspaceDir: string, roomId: string): string {
  const workspacesDir = path.dirname(workspaceDir)
  return path.join(workspacesDir, '..', '.preview-cache', roomId)
}

function cacheFileNameFor(relPath: string, stat: fs.Stats): string {
  // The cache key folds in mtime+size so an edited source file invalidates
  // the cached render automatically; the hash keeps filenames short and
  // filesystem-safe regardless of relPath's own characters/depth.
  const hash = crypto.createHash('sha1').update(relPath).digest('hex').slice(0, 20)
  return `${hash}-${Math.round(stat.mtimeMs)}-${stat.size}.pdf`
}

async function convertToPdfCached(roomId: string, workspaceDir: string, relPath: string, sourceAbs: string, stat: fs.Stats): Promise<string> {
  const cacheRoot = previewCacheRootFor(workspaceDir, roomId)
  fs.mkdirSync(cacheRoot, { recursive: true })
  const cachePath = path.join(cacheRoot, cacheFileNameFor(relPath, stat))
  if (fs.existsSync(cachePath)) return cachePath

  const converter = getConverter()
  const tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-preview-'))
  try {
    const produced = await converter.toPdf(sourceAbs, tmpOutDir)
    fs.copyFileSync(produced, cachePath)
    return cachePath
  } finally {
    fs.rmSync(tmpOutDir, { recursive: true, force: true })
  }
}

function readTextPreview(sourceAbs: string, stat: fs.Stats): string {
  if (stat.size <= MAX_TEXT_BYTES) {
    return fs.readFileSync(sourceAbs, 'utf8')
  }
  const fd = fs.openSync(sourceAbs, 'r')
  try {
    const buf = Buffer.alloc(MAX_TEXT_BYTES)
    fs.readSync(fd, buf, 0, MAX_TEXT_BYTES, 0)
    const extraBytes = stat.size - MAX_TEXT_BYTES
    return `${buf.toString('utf8')}\n\n[... truncated, ${formatBytesShort(extraBytes)} more not shown ...]`
  } finally {
    fs.closeSync(fd)
  }
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

async function buildPreview(roomId: string, workspaceDir: string, relPath: string): Promise<InternalPreview> {
  const sourceAbs = resolveSafeWorkspacePath(workspaceDir, relPath)
  if (!sourceAbs) {
    return { relPath, kind: 'none', error: 'Invalid path' }
  }

  let stat: fs.Stats
  try {
    stat = fs.statSync(sourceAbs)
  } catch {
    return { relPath, kind: 'none', error: 'File not found' }
  }
  if (!stat.isFile()) {
    return { relPath, kind: 'none', error: 'Not a file' }
  }

  const ext = path.extname(relPath).toLowerCase()
  const assetUrl = `/api/rooms/${roomId}/files/preview/asset?path=${encodeURIComponent(relPath)}`

  if (ext === '.pdf') {
    return { relPath, kind: 'pdf', url: assetUrl, assetAbsPath: sourceAbs, assetContentType: 'application/pdf' }
  }

  if (OFFICE_EXTS.has(ext)) {
    try {
      const pdfPath = await convertToPdfCached(roomId, workspaceDir, relPath, sourceAbs, stat)
      return { relPath, kind: 'pdf', url: assetUrl, assetAbsPath: pdfPath, assetContentType: 'application/pdf' }
    } catch (err) {
      if (isDocServiceUnavailableError(err)) {
        return {
          relPath,
          kind: 'none',
          error: '文档服务未启动，请在总控台启动文档服务后重试',
          serviceDown: true,
        }
      }
      const message = err instanceof Error ? err.message : String(err)
      return { relPath, kind: 'none', error: `Preview conversion failed: ${message}` }
    }
  }

  const imageContentType = IMAGE_CONTENT_TYPES[ext]
  if (imageContentType) {
    return { relPath, kind: 'image', url: assetUrl, assetAbsPath: sourceAbs, assetContentType: imageContentType }
  }

  if (TEXT_EXTS.has(ext)) {
    try {
      const text = readTextPreview(sourceAbs, stat)
      return { relPath, kind: 'text', text }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { relPath, kind: 'none', error: `Could not read file: ${message}` }
    }
  }

  return { relPath, kind: 'none' }
}

/**
 * Builds the JSON preview payload for a workspace file (see protocol.ts
 * `FilePreview`). Never throws.
 *
 * `serviceDown` is surfaced ALONGSIDE the protocol-shaped `preview` (rather
 * than folded into it) so routes/preview.ts can decide to answer HTTP 503
 * with a structured `{ error, code }` instead of the normal 200 `{ preview }`
 * — see `InternalPreview.serviceDown` for why this is split out from a
 * per-file conversion failure.
 */
export async function getPreview(
  roomId: string,
  workspaceDir: string,
  relPath: string,
): Promise<{ preview: FilePreview; serviceDown: boolean }> {
  const {
    assetAbsPath: _assetAbsPath,
    assetContentType: _assetContentType,
    serviceDown,
    ...preview
  } = await buildPreview(roomId, workspaceDir, relPath)
  return { preview, serviceDown: !!serviceDown }
}

/** Resolves the actual bytes to serve for the preview/asset endpoint (converted PDF, or the original pdf/image). */
export async function getPreviewAsset(
  roomId: string,
  workspaceDir: string,
  relPath: string,
): Promise<{ ok: true; absPath: string; contentType: string } | { ok: false; serviceDown: boolean; error?: string }> {
  const preview = await buildPreview(roomId, workspaceDir, relPath)
  if (preview.assetAbsPath && preview.assetContentType) {
    return { ok: true, absPath: preview.assetAbsPath, contentType: preview.assetContentType }
  }
  return { ok: false, serviceDown: !!preview.serviceDown, error: preview.error }
}
