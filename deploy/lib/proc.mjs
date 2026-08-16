// pid-file based process management for the production server and the
// production web preview. No process manager dependency — just a pid file
// and a log file per process, same pattern a systemd unit or launchd plist
// would eventually wrap.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'

export function isAlive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function readPid(pidFile) {
  try {
    const raw = fs.readFileSync(pidFile, 'utf8').trim()
    const pid = Number(raw)
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function writePid(pidFile, pid) {
  fs.mkdirSync(path.dirname(pidFile), { recursive: true })
  fs.writeFileSync(pidFile, String(pid), 'utf8')
}

function clearPid(pidFile) {
  try {
    fs.unlinkSync(pidFile)
  } catch {
    // already gone
  }
}

/**
 * Spawns a long-running child, detached, with stdout/stderr appended to
 * `logFile`. Returns the pid and writes it to `pidFile`. If a process
 * matching the existing pid file is already alive, does nothing and
 * reports `alreadyRunning: true`.
 */
export function startDaemon({ pidFile, logFile, command, args, cwd, env }) {
  const existing = readPid(pidFile)
  if (isAlive(existing)) {
    return { alreadyRunning: true, pid: existing }
  }
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  const logFd = fs.openSync(logFile, 'a')
  const startedAt = new Date().toISOString()
  fs.writeSync(logFd, `\n----- start ${startedAt} -----\n`)
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    stdio: ['ignore', logFd, logFd],
  })
  child.unref()
  fs.closeSync(logFd)
  writePid(pidFile, child.pid)
  return { alreadyRunning: false, pid: child.pid }
}

/** SIGTERM, then SIGKILL after a grace period if it's still alive. */
export async function stopDaemon({ pidFile }, { graceMs = 5000 } = {}) {
  const pid = readPid(pidFile)
  if (!isAlive(pid)) {
    clearPid(pidFile)
    return { wasRunning: false }
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    // race: it died between the check and here
  }
  const deadline = Date.now() + graceMs
  while (Date.now() < deadline) {
    if (!isAlive(pid)) break
    await new Promise((r) => setTimeout(r, 200))
  }
  if (isAlive(pid)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }
  clearPid(pidFile)
  return { wasRunning: true, pid }
}

/** Simple HTTP GET with a timeout, used for health checks. Never throws. */
export function httpGetJson(url, { timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => {
        let json = null
        try {
          json = JSON.parse(data)
        } catch {
          // non-JSON response is still a "reachable" signal
        }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json, raw: data })
      })
    })
    req.on('timeout', () => {
      req.destroy()
      resolve({ ok: false, status: null, json: null, error: 'timeout' })
    })
    req.on('error', (err) => resolve({ ok: false, status: null, json: null, error: err.message }))
  })
}
