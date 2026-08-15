// Thin wrapper around the system `tar`/`zip` binaries. Node has no built-in
// archiver, and pulling in an npm tar implementation isn't worth it for a
// framework-stage feature when every target platform (macOS, Linux) ships
// `tar` by default. Every external process is spawned with an argv array
// (never a shell string), so archive/backup names can never be interpreted
// as shell syntax.

import fs from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import type { BackupFormat } from './manifest'

function commandAvailable(cmd: string, versionFlag: string): boolean {
  try {
    const res = spawnSync(cmd, [versionFlag], { stdio: 'ignore' })
    return res.error === undefined && res.status === 0
  } catch {
    return false
  }
}

let tarAvailableCache: boolean | null = null
export function tarAvailable(): boolean {
  if (tarAvailableCache === null) tarAvailableCache = commandAvailable('tar', '--version')
  return tarAvailableCache
}

let zipAvailableCache: boolean | null = null
export function zipAvailable(): boolean {
  if (zipAvailableCache === null) {
    zipAvailableCache = commandAvailable('zip', '-v') && commandAvailable('unzip', '-v')
  }
  return zipAvailableCache
}

/** Which archive format `createArchive` will actually produce right now. */
export function bestAvailableFormat(): BackupFormat {
  if (tarAvailable()) return 'tar.gz'
  if (zipAvailable()) return 'zip'
  return 'dir'
}

function run(cmd: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, cwd ? { cwd } : undefined)
    let stderr = ''
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}: ${stderr.slice(0, 2000)}`))
    })
  })
}

/**
 * Packs every file under `srcDir` into `destFile`, in the given format. For
 * 'dir' format (no archiver available on this machine at all) `destFile` is
 * created as a plain recursive directory copy instead.
 */
export async function createArchive(format: BackupFormat, srcDir: string, destFile: string): Promise<void> {
  if (format === 'tar.gz') {
    await run('tar', ['-czf', destFile, '-C', srcDir, '.'])
    return
  }
  if (format === 'zip') {
    await run('zip', ['-r', '-q', destFile, '.'], srcDir)
    return
  }
  fs.cpSync(srcDir, destFile, { recursive: true })
}

/**
 * Inverse of createArchive. `archivePath` may be a tar.gz file, a zip file,
 * or (fallback format) a plain directory — detected by stat/extension.
 */
export async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true })
  const stat = fs.statSync(archivePath)
  if (stat.isDirectory()) {
    fs.cpSync(archivePath, destDir, { recursive: true })
    return
  }
  if (archivePath.endsWith('.tar.gz')) {
    await run('tar', ['-xzf', archivePath, '-C', destDir])
    return
  }
  if (archivePath.endsWith('.zip')) {
    await run('unzip', ['-o', '-q', archivePath, '-d', destDir])
    return
  }
  throw new Error(`不支持的备份格式: ${archivePath}`)
}
