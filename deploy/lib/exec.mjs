// Runs a command, streaming each stdout/stderr line to a callback as it
// happens (so the console page can show live log output over SSE).
import { spawn } from 'node:child_process'

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{cwd?: string, env?: object}} opts
 * @param {(line: string, stream: 'stdout'|'stderr') => void} onLine
 * @returns {Promise<{code: number|null, signal: string|null}>}
 */
export function spawnStream(command, args, opts, onLine) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, { cwd: opts.cwd, env: opts.env ?? process.env })
    } catch (err) {
      onLine(`[exec] 无法启动 ${command}: ${err.message}`, 'stderr')
      resolve({ code: 1, signal: null })
      return
    }
    const wire = (stream, name) => {
      let buf = ''
      stream.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        let idx
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).replace(/\r$/, '')
          buf = buf.slice(idx + 1)
          if (line.length > 0) onLine(line, name)
        }
      })
      stream.on('end', () => {
        if (buf.trim().length > 0) onLine(buf.replace(/\r$/, ''), name)
      })
    }
    wire(child.stdout, 'stdout')
    wire(child.stderr, 'stderr')
    child.on('error', (err) => {
      onLine(`[exec] ${command} 启动失败: ${err.message}`, 'stderr')
    })
    child.on('close', (code, signal) => resolve({ code, signal }))
  })
}
