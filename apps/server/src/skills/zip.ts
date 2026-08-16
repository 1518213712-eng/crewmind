// Validates and unpacks an uploaded Agent Skill zip.
//
// Uses the system `unzip` binary (spawned with an argv array, never a shell
// string) rather than an npm zip library — same call as backup/archive.ts
// makes for tar/zip, and for the same reason: every target platform (macOS,
// Linux) ships it, so a framework-stage feature doesn't need a dependency for
// it.
//
// ZIP-SLIP DEFENSE, in two independent layers:
//   1. Every entry name is listed via `unzip -Z1` (names only, nothing
//      extracted yet) and checked for absolute paths, drive letters and `..`
//      segments BEFORE any bytes touch disk. A single bad entry rejects the
//      whole archive.
//   2. After extraction, every entry's resolved path is re-verified to sit
//      inside the staging directory. Belt and braces against anything layer 1
//      didn't anticipate (e.g. a symlink entry `unzip` may have followed).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** Thrown for a zip the caller can fix; routes map this onto a 400. */
export class SkillZipError extends Error {}

const MAX_ZIP_BYTES = 20 * 1024 * 1024

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args)
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString()
    })
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout)
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}: ${stderr.slice(0, 1000)}`))
    })
  })
}

/** True if `name` cannot escape the extraction root: no absolute path, no drive letter, no `..` segment. */
function isSafeZipEntryName(name: string): boolean {
  if (!name || name.includes('\0')) return false
  if (name.startsWith('/') || name.startsWith('\\')) return false
  if (/^[A-Za-z]:[\\/]/.test(name)) return false // Windows-style absolute/drive path
  const posix = name.replace(/\\/g, '/')
  const normalized = path.posix.normalize(posix)
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return false
  return true
}

export interface ExtractedSkillZip {
  /** Absolute path to the directory holding SKILL.md, inside a private temp dir. */
  skillDir: string
  /** Removes the whole staging temp dir (zip + extracted files). Always call once done with skillDir. */
  cleanup: () => void
}

/**
 * Validates and unpacks an uploaded skill zip into a fresh temp directory,
 * returning the path to the subdirectory that actually holds SKILL.md —
 * either the zip root or its single top-level directory (both layouts are
 * common: "zip up the skill folder's contents" vs "zip up the skill folder").
 *
 * Caller is responsible for validating SKILL.md frontmatter (name/description)
 * and for calling `cleanup()` once the directory has been copied wherever it
 * needs to live permanently — this function's temp dir is not that place.
 *
 * @throws SkillZipError with a message safe to return as a 400.
 */
export async function extractSkillZip(buf: Buffer): Promise<ExtractedSkillZip> {
  if (buf.length === 0) throw new SkillZipError('文件为空')
  if (buf.length > MAX_ZIP_BYTES) throw new SkillZipError('zip 文件不能超过 20MB')

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-skill-upload-'))
  const zipPath = path.join(workDir, 'upload.zip')
  const stageDir = path.join(workDir, 'stage')
  const cleanup = () => fs.rmSync(workDir, { recursive: true, force: true })

  try {
    fs.writeFileSync(zipPath, buf)
    fs.mkdirSync(stageDir)

    let listing: string
    try {
      listing = await run('unzip', ['-Z1', zipPath])
    } catch {
      throw new SkillZipError('无法解析 zip 文件（可能已损坏或不是有效的 zip）')
    }
    const entries = listing
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (entries.length === 0) throw new SkillZipError('zip 文件为空')

    for (const entry of entries) {
      if (!isSafeZipEntryName(entry)) {
        throw new SkillZipError(`zip 内包含不安全的路径，已拒绝：${entry}`)
      }
    }

    await run('unzip', ['-o', '-q', zipPath, '-d', stageDir])

    // Layer 2: re-verify every entry actually landed inside stageDir.
    const resolvedStage = path.resolve(stageDir)
    for (const entry of entries) {
      const resolved = path.resolve(stageDir, entry)
      if (resolved !== resolvedStage && !resolved.startsWith(resolvedStage + path.sep)) {
        throw new SkillZipError(`zip 内包含不安全的路径，已拒绝：${entry}`)
      }
    }

    const skillDir = locateSkillRoot(stageDir)
    if (!skillDir) {
      throw new SkillZipError('zip 中未找到 SKILL.md（应位于压缩包根目录，或唯一的顶层目录中）')
    }
    return { skillDir, cleanup }
  } catch (err) {
    cleanup()
    throw err
  }
}

/** SKILL.md at the stage root, or inside the single top-level directory. Null if neither. */
function locateSkillRoot(stageDir: string): string | null {
  if (fs.existsSync(path.join(stageDir, 'SKILL.md'))) return stageDir
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(stageDir, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return null
  }
  if (entries.length === 1) {
    const candidate = path.join(stageDir, entries[0]!.name)
    if (fs.existsSync(path.join(candidate, 'SKILL.md'))) return candidate
  }
  return null
}
