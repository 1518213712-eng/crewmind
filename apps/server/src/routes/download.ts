// 客户端安装包下载（落地页 Get Crewmind 那一节的按钮打到这里）。
//
// GET /api/download/macos -> dist-app/Crewmind.dmg 的字节流
//
// **公开端点，不鉴权**：装机包本来就是给还没有账号的人下的，落地页是匿名可见
// 的页面。这里只送出仓库根 dist-app/ 下那一个固定文件名，不接受任何来自请求
// 的路径片段，所以没有目录穿越的面。
//
// 安装包由 `npm run build:desktop` 产出（见 docs/PUBLISH.md）；没构建过就是
// 404，不要在这里现场打包——那是分钟级的 Rust 编译，不能挂在 HTTP 请求上。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'

// apps/server/src/routes/download.ts -> 仓库根是四层之上。
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..')
const MACOS_DMG = path.join(repoRoot, 'dist-app', 'Crewmind.dmg')

export function registerDownloadRoutes(app: FastifyInstance): void {
  app.get('/api/download/macos', async (_request, reply) => {
    let stat: fs.Stats
    try {
      stat = fs.statSync(MACOS_DMG)
      if (!stat.isFile()) throw new Error('not a file')
    } catch {
      reply.code(404)
      return reply.send({ error: '安装包尚未构建' })
    }

    reply.header('Content-Type', 'application/x-apple-diskimage')
    reply.header('Content-Disposition', 'attachment; filename="Crewmind.dmg"')
    reply.header('Content-Length', String(stat.size))
    // 装机包会随发版被覆盖，别让浏览器缓存住旧字节。
    reply.header('Cache-Control', 'no-store')

    // 流式响应必须把 reply 一路 return 回处理器：Fastify 只有在处理器的返回值
    // 是这个 FastifyReply 时才会等 body 真正 drain 完；少了 return，请求在
    // send() 调用的那一刻就被当作已处理，客户端拿到 0 字节。
    // 详见 owner/migrationBundle.ts 里 streamMigrationBundle 的同款注释。
    return reply.send(fs.createReadStream(MACOS_DMG))
  })
}
