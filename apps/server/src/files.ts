import fs from 'node:fs'
import path from 'node:path'
import type { FileLock, FilePartition, WorkspaceFile } from '../../../packages/shared/src/protocol'
import { PARTITION_DIRS, isEditable, isKnowledgeRootFile, partitionOf } from './sharedfolder/partitions'

const EXCLUDED_DIR_NAMES = new Set(['node_modules', '.claude'])

export function roomWorkspaceDir(workspacesDir: string, roomId: string): string {
  return path.join(workspacesDir, roomId)
}

export function roomUploadsDir(workspacesDir: string, roomId: string): string {
  return roomPartitionDir(workspacesDir, roomId, 'uploads')
}

/** Absolute path of one partition directory inside a room's workspace. */
export function roomPartitionDir(
  workspacesDir: string,
  roomId: string,
  partition: FilePartition,
): string {
  return path.join(roomWorkspaceDir(workspacesDir, roomId), PARTITION_DIRS[partition])
}

/**
 * Creates the workspace and all three partition directories.
 *
 * `uploads/` keeps its historical name and location, so every workspace that
 * already exists needs zero migration. `outputs/` and `archive/` are created
 * empty: an agent can only be told to write into `outputs/` if the directory is
 * actually there, and `archive/` has to exist before the first move lands.
 */
export function ensureRoomWorkspace(workspacesDir: string, roomId: string) {
  fs.mkdirSync(roomPartitionDir(workspacesDir, roomId, 'uploads'), { recursive: true })
  fs.mkdirSync(roomPartitionDir(workspacesDir, roomId, 'outputs'), { recursive: true })
  fs.mkdirSync(roomPartitionDir(workspacesDir, roomId, 'archive'), { recursive: true })
}

/**
 * Resolves a client-supplied relative path against the room workspace root,
 * rejecting any path that would escape the workspace (path traversal guard).
 * Returns the absolute path, or null if the path is unsafe or doesn't exist.
 */
export function resolveSafeWorkspacePath(workspaceDir: string, relPath: string): string | null {
  const root = path.resolve(workspaceDir)
  const target = path.resolve(root, relPath)
  if (target !== root && !target.startsWith(root + path.sep)) {
    return null
  }
  return target
}

/** Absolute path -> the `/`-separated workspace-relative path used everywhere else. */
export function toRelPath(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join('/')
}

export function downloadUrlFor(roomId: string, relPath: string): string {
  return `/api/rooms/${roomId}/files/download?path=${encodeURIComponent(relPath)}`
}

// ---------------------------------------------------------------------------
// Upload filenames — Unicode-preserving sanitization
// ---------------------------------------------------------------------------
//
// The original sanitizer stripped anything outside `\w.\-`, which nukes every
// CJK character (and any other non-ASCII script) along with it: "方案.docx"
// became "__.docx". The only things that actually need stripping are
// structural hazards — path separators, control characters, and the small set
// Windows forbids in a filename — everything else, including Chinese, emoji,
// accents, etc., is safe to keep as-is.

// Built via the RegExp constructor from escaped hex sequences (rather than
// a literal control-char class) so no raw control byte appears in this
// source file.
const CONTROL_CHARS = new RegExp('[\\x00-\\x1f\\x7f]', 'g')
const WINDOWS_ILLEGAL_VISIBLE = /[<>:"/\\|?*]/g

/**
 * Cleans a client-supplied filename for safe on-disk storage while preserving
 * non-ASCII characters. Strips path separators (both conventions, in case a
 * Windows client sent backslashes), control characters, and the characters
 * Windows forbids in a filename; trims leading/trailing dots and whitespace
 * (a trailing dot/space is also Windows-illegal, and a leading dot would
 * silently hide the file on Unix). Falls back to 'upload' only if nothing is
 * left afterwards.
 */
export function sanitizeUploadFilename(raw: string | undefined | null): string {
  const original = (raw ?? '').trim()
  // Strip any directory components regardless of which separator convention
  // the client's filename field used.
  const base = path.win32.basename(path.posix.basename(original || 'upload'))
  const cleaned = base
    .replace(CONTROL_CHARS, '')
    .replace(WINDOWS_ILLEGAL_VISIBLE, '_')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
  return cleaned || 'upload'
}

/**
 * Picks a free name inside `dir` for `basename`, appending `-2`, `-3`, … on
 * collision (inserted before the extension). Used wherever a file lands in a
 * directory by name rather than by id — uploads and shared-folder moves both
 * need the same "never silently clobber" guarantee.
 */
export function uniqueNameIn(dir: string, basename: string): string {
  const ext = path.extname(basename)
  const stem = basename.slice(0, basename.length - ext.length)
  let candidate = basename
  let n = 2
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${stem}-${n}${ext}`
    n++
    if (n > 1000) throw new Error(`could not find a free name for ${basename}`)
  }
  return candidate
}

/**
 * Builds a `Content-Disposition` header value that survives non-ASCII names.
 * `filename=` carries an ASCII-safe fallback for clients that don't understand
 * the extended parameter (otherwise they'd get a mangled or truncated name);
 * `filename*=UTF-8''…` (RFC 5987 / RFC 6266) carries the exact name for
 * everything else, which is what every modern browser actually uses.
 */
export function contentDispositionHeader(filename: string, disposition: 'attachment' | 'inline' = 'attachment'): string {
  // eslint-disable-next-line no-control-regex
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'").trim() || 'download'
  const encoded = encodeURIComponent(filename).replace(/\*/g, '%2A')
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

/**
 * Builds the wire representation of one file. Single source of truth for the
 * partition/editable/lock fields, so a file described by the upload endpoint,
 * the move endpoint and the listing endpoint always looks identical.
 */
export function describeWorkspaceFile(
  roomId: string,
  relPath: string,
  stat: { size: number; mtimeMs: number },
  locks?: ReadonlyMap<string, FileLock>,
): WorkspaceFile {
  const file: WorkspaceFile = {
    name: path.posix.basename(relPath),
    relPath,
    size: stat.size,
    mtime: stat.mtimeMs,
    downloadUrl: downloadUrlFor(roomId, relPath),
    partition: partitionOf(relPath),
    editable: isEditable(relPath),
  }
  const lock = locks?.get(relPath)
  if (lock) file.lock = lock
  return file
}

/**
 * Copies a file already on disk (typically resolved via
 * {@link resolveSafeWorkspacePath} against some OTHER room's workspace) into
 * `targetRoomId`'s uploads/ partition, deduping the name exactly like a fresh
 * browser upload would (see the `POST /files` handler in routes.ts, which
 * this mirrors). Used by the forward endpoint to bring a selected message's
 * file along into the target room without the two rooms ever sharing a path.
 *
 * Returns null if the source can't be read as a regular file (deleted,
 * became a directory, permissions, …) — the caller degrades to a fileless
 * forwarded record rather than failing the whole request over one file.
 */
export function copyIntoUploads(
  workspacesDir: string,
  targetRoomId: string,
  sourceAbsPath: string,
  desiredName: string,
): WorkspaceFile | null {
  let stat: fs.Stats
  try {
    stat = fs.statSync(sourceAbsPath)
  } catch {
    return null
  }
  if (!stat.isFile()) return null

  const uploadsDir = roomUploadsDir(workspacesDir, targetRoomId)
  fs.mkdirSync(uploadsDir, { recursive: true })
  const safeName = sanitizeUploadFilename(desiredName)
  const storedName = uniqueNameIn(uploadsDir, safeName)
  const destPath = path.join(uploadsDir, storedName)

  try {
    fs.copyFileSync(sourceAbsPath, destPath)
  } catch {
    return null
  }

  const destStat = fs.statSync(destPath)
  const relPath = ['uploads', storedName].join('/')
  return describeWorkspaceFile(targetRoomId, relPath, destStat)
}

// ---------------------------------------------------------------------------
// User avatars — NOT a room workspace concern (avatars belong to accounts,
// not rooms), but stored here alongside the other upload plumbing since the
// sanitize/dedupe/sniff needs are the same shape. Lives at
// `<workspacesDir>/../avatars/<userId>.<ext>`, a sibling of `workspaces/`
// exactly like `backups/`, `.file-versions/` and `.preview-cache/` (see
// backup/paths.ts) — one file per user, overwritten on re-upload.
// ---------------------------------------------------------------------------

/** Root directory for stored avatar images, created on first use. */
export function avatarsDir(workspacesDir: string): string {
  return path.resolve(workspacesDir, '..', 'avatars')
}

/** Image formats accepted for an uploaded avatar. */
export type AvatarFormat = { ext: 'png' | 'jpg' | 'webp'; mime: string }

const AVATAR_FORMAT_PNG: AvatarFormat = { ext: 'png', mime: 'image/png' }
const AVATAR_FORMAT_JPG: AvatarFormat = { ext: 'jpg', mime: 'image/jpeg' }
const AVATAR_FORMAT_WEBP: AvatarFormat = { ext: 'webp', mime: 'image/webp' }
const AVATAR_FORMATS: AvatarFormat[] = [AVATAR_FORMAT_PNG, AVATAR_FORMAT_JPG, AVATAR_FORMAT_WEBP]

/**
 * Sniffs a buffer's actual image format from its magic bytes — never trusts
 * the client-supplied filename/extension or `mimetype` field, both of which
 * are free-form multipart metadata a client can set to anything. Returns null
 * for anything that isn't PNG, JPEG or WebP.
 */
export function detectAvatarFormat(buf: Buffer): AvatarFormat | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return AVATAR_FORMAT_PNG
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return AVATAR_FORMAT_JPG
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return AVATAR_FORMAT_WEBP
  }
  return null
}

/**
 * Writes `buf` as `<userId>.<ext>` inside the avatars dir, removing any
 * stale file for this user stored under a DIFFERENT extension (a user who
 * re-uploads in a different format must not end up with two files and an
 * ambiguous "which one is current" — see the GET handler in routes.ts, which
 * probes extensions in a fixed order and would otherwise serve the wrong
 * one). Returns the absolute path written.
 */
export function writeAvatarFile(workspacesDir: string, userId: string, buf: Buffer, format: AvatarFormat): string {
  const dir = avatarsDir(workspacesDir)
  fs.mkdirSync(dir, { recursive: true })
  for (const other of AVATAR_FORMATS) {
    if (other.ext === format.ext) continue
    const stale = path.join(dir, `${userId}.${other.ext}`)
    if (fs.existsSync(stale)) {
      try {
        fs.rmSync(stale)
      } catch {
        // Best-effort cleanup; the fresh file below is what actually matters.
      }
    }
  }
  const dest = path.join(dir, `${userId}.${format.ext}`)
  fs.writeFileSync(dest, buf)
  return dest
}

/** Finds the on-disk avatar for `userId`, whichever format it was stored in. */
export function findAvatarFile(workspacesDir: string, userId: string): { path: string; mime: string } | null {
  const dir = avatarsDir(workspacesDir)
  for (const format of AVATAR_FORMATS) {
    const candidate = path.join(dir, `${userId}.${format.ext}`)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { path: candidate, mime: format.mime }
    }
  }
  return null
}

export interface ListWorkspaceFilesOptions {
  /** Legacy flag used by the task output scanner; equivalent to omitting the uploads partition. */
  excludeUploads?: boolean
  /** Return only this partition. Omit for everything. */
  partition?: FilePartition
  /** Live editor locks for the room, so the listing can carry `lock`. */
  locks?: ReadonlyMap<string, FileLock>
  /**
   * Include the room's CREWMIND.md. Off by default: the knowledge document is
   * not a shared-folder file — it belongs to no partition and has its own
   * editor and endpoints (/api/rooms/:id/knowledge).
   */
  includeKnowledge?: boolean
}

/** Reverse of PARTITION_DIRS, for pruning whole partitions during the walk. */
const PARTITION_DIR_TO_PARTITION: Record<string, FilePartition | undefined> = {
  [PARTITION_DIRS.uploads]: 'uploads',
  [PARTITION_DIRS.outputs]: 'outputs',
  [PARTITION_DIRS.archive]: 'archive',
}

function walk(
  root: string,
  dir: string,
  opts: ListWorkspaceFilesOptions,
  out: WorkspaceFile[],
  roomId: string,
) {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (EXCLUDED_DIR_NAMES.has(entry.name)) continue
    const abs = path.join(dir, entry.name)
    const relPath = toRelPath(root, abs)

    if (entry.isDirectory()) {
      // Prune whole partitions we were not asked for, instead of walking them
      // and filtering afterwards.
      if (opts.excludeUploads && relPath === PARTITION_DIRS.uploads) continue
      if (opts.partition && relPath in PARTITION_DIR_TO_PARTITION) {
        const dirPartition = PARTITION_DIR_TO_PARTITION[relPath]
        if (dirPartition && dirPartition !== opts.partition) continue
      }
      walk(root, abs, opts, out, roomId)
      continue
    }
    if (!entry.isFile()) continue

    if (!opts.includeKnowledge && isKnowledgeRootFile(relPath)) continue
    const partition = partitionOf(relPath)
    if (opts.excludeUploads && partition === 'uploads') continue
    if (opts.partition && partition !== opts.partition) continue

    let stat: fs.Stats
    try {
      stat = fs.statSync(abs)
    } catch {
      continue
    }
    out.push(describeWorkspaceFile(roomId, relPath, stat, opts.locks))
  }
}

export function listWorkspaceFiles(
  workspaceDir: string,
  roomId: string,
  opts: ListWorkspaceFilesOptions = {},
): WorkspaceFile[] {
  const root = path.resolve(workspaceDir)
  const out: WorkspaceFile[] = []
  walk(root, root, opts, out, roomId)
  return out
}
