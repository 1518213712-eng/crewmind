// The room's shared folder, partitioned BY ORIGIN.
//
// ---------------------------------------------------------------------------
// The one design decision this module encodes
// ---------------------------------------------------------------------------
// A partition is derived from the file's path, and the derivation is TOTAL:
// every file in a workspace has a partition, including files that sit in no
// partition directory at all. Concretely:
//
//   uploads/**   -> 'uploads'   (physical, written by the upload endpoint)
//   archive/**   -> 'archive'   (physical, written by POST /files/move)
//   everything else -> 'outputs'
//
// That last line is the whole trick. The agent's cwd is the workspace ROOT and
// stays that way, so an agent that writes `report.md` writes it at the root.
// Rather than physically relocating that file into `outputs/` behind the
// agent's back, the root IS the outputs partition as far as classification is
// concerned. See the note in ./migrate.ts for why moving was rejected.
//
// `outputs/` still exists as a real directory and agents are told to prefer it
// (agent/manager.ts injects the convention into every new task), so the layout
// converges on being physically true without anything being yanked out from
// under a running agent.

import path from 'node:path'
import type { FilePartition } from '../../../../packages/shared/src/protocol'

export const PARTITIONS: readonly FilePartition[] = ['uploads', 'outputs', 'archive'] as const

/** Directory name backing each partition, relative to the workspace root. */
export const PARTITION_DIRS: Record<FilePartition, string> = {
  uploads: 'uploads',
  outputs: 'outputs',
  archive: 'archive',
}

/**
 * Kept in sync with `KNOWLEDGE_FILENAME` in ../knowledge/store.ts by hand.
 * Importing it would close a cycle (knowledge/store -> files -> partitions),
 * and this module is meant to stay pure path logic with no dependencies.
 */
const KNOWLEDGE_FILENAME_LOWER = 'crewmind.md'

/**
 * True for the team knowledge document at the workspace ROOT. It belongs to no
 * partition and is not listed as an ordinary file: it has its own editor and
 * its own endpoints (/api/rooms/:id/knowledge). A `docs/CREWMIND.md` an agent
 * genuinely produced is a normal file and is NOT matched here.
 */
export function isKnowledgeRootFile(relPath: string): boolean {
  return relPath.toLowerCase() === KNOWLEDGE_FILENAME_LOWER
}

export function isPartition(value: unknown): value is FilePartition {
  return typeof value === 'string' && (PARTITIONS as readonly string[]).includes(value)
}

/**
 * Classifies a workspace-relative path. Never fails: anything that is not
 * under `uploads/` or `archive/` is agent output by definition.
 *
 * The `segments.length > 1` guard matters — a root-level FILE literally named
 * `uploads` (no trailing path) is a file, not the uploads directory.
 */
export function partitionOf(relPath: string): FilePartition {
  const segments = relPath.split('/')
  if (segments.length > 1) {
    const head = segments[0]
    if (head === PARTITION_DIRS.uploads) return 'uploads'
    if (head === PARTITION_DIRS.archive) return 'archive'
  }
  return 'outputs'
}

/**
 * Formats the embedded editor can actually round-trip. Deliberately narrow:
 * OnlyOffice will happily OPEN a .doc or .odt, but saving one converts the
 * format underneath the user, so those stay preview-only.
 */
const EDITABLE_EXTS = new Set(['.docx', '.xlsx', '.pptx'])

export function isEditable(relPath: string): boolean {
  return EDITABLE_EXTS.has(path.extname(relPath).toLowerCase())
}

/** Splits a relPath into its partition and the part below it, for display/move logic. */
export function relPathWithinPartition(relPath: string): string {
  const partition = partitionOf(relPath)
  const prefix = `${PARTITION_DIRS[partition]}/`
  return relPath.startsWith(prefix) ? relPath.slice(prefix.length) : relPath
}
