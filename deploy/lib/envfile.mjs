// Minimal .env reader/writer. Deliberately dumb (line-based regex, like
// scripts/tunnel.sh's python upsert) rather than pulling in a parser
// dependency — this whole tool is zero-third-party-deps by design.
import fs from 'node:fs'
import path from 'node:path'

/** Parses KEY=VALUE lines into a plain object. Ignores comments/blank lines. */
export function parseEnv(text) {
  const out = {}
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    // Strip a single layer of matching quotes, same as shells/dotenv do.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

export function readEnvFile(envPath) {
  try {
    return fs.readFileSync(envPath, 'utf8')
  } catch {
    return null
  }
}

export function envExists(envPath) {
  return fs.existsSync(envPath)
}

/** Copies .env.example -> .env. No-op (returns false) if .env already exists. */
export function ensureEnvFromExample(envPath, examplePath) {
  if (fs.existsSync(envPath)) return false
  const example = fs.readFileSync(examplePath, 'utf8')
  fs.writeFileSync(envPath, example, 'utf8')
  return true
}

/**
 * Upserts KEY=VALUE pairs into the .env file: replaces the line for keys
 * that already exist, appends the rest. Never touches keys not passed in
 * `updates`, so existing values are never silently overwritten.
 */
export function upsertEnv(envPath, updates) {
  let text = ''
  try {
    text = fs.readFileSync(envPath, 'utf8')
  } catch {
    text = ''
  }
  const appended = []
  for (const [key, value] of Object.entries(updates)) {
    const re = new RegExp(`^${key}=.*$`, 'm')
    const line = `${key}=${value}`
    if (re.test(text)) {
      text = text.replace(re, line)
    } else {
      appended.push(line)
    }
  }
  if (appended.length > 0) {
    if (text.length > 0 && !text.endsWith('\n')) text += '\n'
    text += appended.join('\n') + '\n'
  }
  fs.mkdirSync(path.dirname(envPath), { recursive: true })
  fs.writeFileSync(envPath, text, 'utf8')
}

/** Reads current values for a list of keys straight from disk (fresh each time). */
export function readEnvKeys(envPath, keys) {
  const text = readEnvFile(envPath)
  const parsed = text === null ? {} : parseEnv(text)
  const out = {}
  for (const key of keys) out[key] = parsed[key] ?? ''
  return out
}
