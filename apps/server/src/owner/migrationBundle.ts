// POST /api/owner/migration-bundle — one self-contained tar.gz for moving
// this whole deployment to a new machine. See protocol.ts's owner-API
// comment block ("migration bundle") for the contract.
//
// Contents, all staged under one temp directory then tar'd together:
//   source/    — the repo's tracked source tree (git archive HEAD when this
//                checkout is a git repo with `git` available; otherwise a
//                plain `tar` of repoRoot with the same directories excluded
//                that .gitignore would normally cover, since a non-git
//                checkout has no .gitignore to consult).
//   backup/    — a FRESH full backup (db + workspaces + file-version blobs),
//                produced by the exact same backup/create.ts createBackup()
//                every other backup path uses.
//   MIGRATE.md — the three-step "what to do on the new machine" doc.
//
// STREAMING: the finished archive is served via fs.createReadStream, never
// read into a Buffer — the whole point of "don't hold the bundle in memory"
// (db + workspaces can be gigabytes). Staging happens on disk under
// os.tmpdir(), cleaned up once the response stream closes.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { FastifyReply } from 'fastify'
import { createArchive, tarAvailable } from '../backup/archive'
import { createBackup } from '../backup/create'
import type { Db } from '../db'

// apps/server/src/owner/migrationBundle.ts -> repo root is four levels up.
// Same depth/convention as backup/paths.ts.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..')

/**
 * Directories excluded from the git-less fallback source snapshot (see file
 * header).
 *
 * `.env` IS THE SECURITY-CRITICAL ENTRY. It holds CREWMIND_SECRET_KEY, the
 * master key that decrypts every provider API key and MCP credential in the
 * `backup/` directory sitting right next to it in this same archive. Shipping
 * both together would make the encryption ornamental: whoever gets the bundle
 * gets the keys. The bundle therefore carries ciphertext only, and MIGRATE.md
 * tells the operator to move the master key across by a separate, secure route.
 *
 * The `git archive HEAD` path (preferred, used whenever this is a git checkout)
 * excludes `.env` for free — it is gitignored and untracked — so this list is
 * the belt to that path's braces, covering the deployment that was itself
 * unpacked from a previous bundle and never re-initialized as a repo.
 */
const ENV_FILE_NAMES = ['.env', '.env.local', '.env.production']

const SOURCE_EXCLUDES = [
  'node_modules',
  '.git',
  'workspaces',
  'backups',
  'deploy/run',
  'dist',
  'target',
  ...ENV_FILE_NAMES,
]

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args)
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

function gitAvailable(): boolean {
  try {
    const res = spawnSync('git', ['--version'], { stdio: 'ignore' })
    return res.error === undefined && res.status === 0
  } catch {
    return false
  }
}

function isGitRepo(): boolean {
  try {
    const res = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--is-inside-work-tree'], {
      stdio: 'ignore',
      cwd: repoRoot,
    })
    return res.error === undefined && res.status === 0
  } catch {
    return false
  }
}

/**
 * Snapshots the source tree into `destTar` (uncompressed — the OUTER bundle
 * is gzipped already, so compressing twice buys nothing). Prefers `git
 * archive HEAD`, which naturally excludes everything untracked/gitignored
 * (node_modules, dist, workspaces/, backups/, deploy/run/ are never
 * committed here) with no exclude list to keep in sync. Falls back to a
 * plain `tar` with an explicit exclude list when git isn't usable — e.g. a
 * deployment that was itself unpacked from a previous migration bundle and
 * never re-initialized as a git repo.
 */
async function snapshotSource(destTar: string): Promise<{ method: 'git-archive' | 'tar' }> {
  if (gitAvailable() && isGitRepo()) {
    await run('git', ['-C', repoRoot, 'archive', '--format=tar', '-o', destTar, 'HEAD'])
    return { method: 'git-archive' }
  }
  const excludeArgs = SOURCE_EXCLUDES.map((p) => `--exclude=${p}`)
  await run('tar', ['-cf', destTar, ...excludeArgs, '-C', repoRoot, '.'])
  return { method: 'tar' }
}

const MIGRATE_MD = `# Crewmind 迁移包

这个压缩包是从旧机器上生成的一次性搬家包，包含：

- \`source/\` —— 服务器源码树（\`git archive HEAD\` 快照，或不含 node_modules /
  .git / workspaces / backups / deploy/run / dist / target / .env 的等价 tar 快照）
- \`backup/\` —— 生成本压缩包那一刻的全量数据备份（数据库 + 工作区 + 文件版本）
- 本文件

## ⚠️ 主密钥不在这个包里（这是故意的）

数据库里存的供应商 API key 与 MCP 凭据都是 **AES-256-GCM 密文**（\`enc:v1:…\`），
解密它们要用旧机器 \`.env\` 里的 \`CREWMIND_SECRET_KEY\`。

**这个压缩包刻意不包含 \`.env\`。** 否则密文和钥匙装在同一个盒子里，加密就等于
没做——包一旦泄露（网盘、聊天转发、U 盘丢了），所有密钥跟着一起泄露。

所以：

- 想在新机器上继续用原来的供应商密钥 —— 请你**另行、安全地**把旧机器 \`.env\`
  里那一行 \`CREWMIND_SECRET_KEY=…\` 传过去（密码管理器共享、当面拷贝均可；
  不要和这个包走同一条渠道），恢复备份后把它写进新机器的 \`.env\` 再启动。
- 不想传，或者已经传丢了 —— 也没关系：其他数据（群聊、文件、成员、日程、
  历史版本）都完好，只是「模型供给」里每个供应商的密钥要重新填一次。
- 旧机器 \`.env\` 里的其他配置（\`CREWMIND_OWNER_KEY\`、OnlyOffice 密钥、隧道
  域名等）同理，都需要你自己在新机器上重新填写。

## 新机器上的三步

1. **解压**这个压缩包到任意目录。
2. **双击** \`deploy/Crewmind 控制台.command\`（或在终端里运行
   \`deploy/crewmind-console.sh\`）。
3. 控制台会自动检测到内含的 \`backup/\` 目录并引导完成部署——**部署完成后**，
   按控制台提示一键恢复该备份即可，数据库、工作区文件和历史版本会原样回来。

如果控制台不可用，也可以手动来：解压 \`source/\` 到部署目录，参照仓库根目录的
README 完成依赖安装与启动，再用 \`POST /api/owner/backups/:id/restore\`
（或直接把 \`backup/\` 里的压缩包放进服务器的备份目录）手动恢复数据。
`

export interface MigrationBundleDeps {
  db: Db
  dbPath: string
  workspacesDir: string
}

/**
 * Builds the migration bundle and streams it as the HTTP response, cleaning
 * up every temp file once the stream finishes (success or client abort).
 * Never buffers the finished archive in memory.
 */
// Returns whatever `reply.send()` returns so the caller can (and must)
// `return` it in turn — Fastify only waits for a streamed body to actually
// drain when the FastifyReply return value propagates all the way back up
// the async call chain to the route handler. An intermediate `await` that
// discards it (as this function used to) lets Fastify consider the response
// "handled" the moment `send()` is called, before the stream has produced any
// bytes — verified against a minimal repro: the exact same handler shape sends
// a 0-byte body via `app.inject()` without the `return`, and the real payload
// with it.
export async function streamMigrationBundle(reply: FastifyReply, deps: MigrationBundleDeps): Promise<unknown> {
  if (!tarAvailable()) {
    reply.code(501)
    return reply.send({ error: '服务器缺少 tar 命令，无法生成迁移包' })
  }

  const { db, dbPath, workspacesDir } = deps
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-migration-'))
  const outFile = path.join(os.tmpdir(), `crewmind-migration-${Date.now()}.tar.gz`)
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    fs.rmSync(staging, { recursive: true, force: true })
    fs.rmSync(outFile, { force: true })
  }

  try {
    // 1. Source tree.
    const sourceDir = path.join(staging, 'source')
    fs.mkdirSync(sourceDir, { recursive: true })
    const sourceTar = path.join(staging, '_source.tar')
    await snapshotSource(sourceTar)
    await run('tar', ['-xf', sourceTar, '-C', sourceDir])
    fs.rmSync(sourceTar, { force: true })
    // Belt-and-braces: neither snapshot path is supposed to produce a `.env`
    // (see SOURCE_EXCLUDES), but a deployment that force-added it to git would
    // slip one through `git archive`, and that single file would hand over the
    // master key for every credential in the backup below. Check the staged
    // tree itself rather than trusting the producer.
    for (const name of ENV_FILE_NAMES) {
      const leaked = path.join(sourceDir, name)
      if (fs.existsSync(leaked)) {
        fs.rmSync(leaked, { force: true })
        console.warn(`[migration] removed ${name} from the bundle's source tree (it carries CREWMIND_SECRET_KEY)`)
      }
    }

    // 2. Fresh full backup, staged in its own subdir (not the server's
    // persistent backups/ list — this copy only needs to survive long enough
    // to be tar'd into the bundle below).
    const backupStageDir = path.join(staging, 'backup')
    fs.mkdirSync(backupStageDir, { recursive: true })
    await createBackup({ db, dbPath, workspacesDir, backupDir: backupStageDir })

    // 3. MIGRATE.md.
    fs.writeFileSync(path.join(staging, 'MIGRATE.md'), MIGRATE_MD)

    // 4. Assemble + stream. createArchive spawns `tar -czf` writing straight
    // to outFile — the Node process never holds the bytes.
    await createArchive('tar.gz', staging, outFile)

    const stat = fs.statSync(outFile)
    const filename = `crewmind-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.tar.gz`
    reply.header('Content-Type', 'application/gzip')
    reply.header('Content-Disposition', `attachment; filename="${filename}"`)
    reply.header('Content-Length', String(stat.size))

    const stream = fs.createReadStream(outFile)
    stream.on('close', cleanup)
    stream.on('error', cleanup)
    return reply.send(stream)
  } catch (err) {
    cleanup()
    throw err
  }
}
