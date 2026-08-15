import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)

/** Converts an office document (docx/xlsx/pptx/odt/...) to PDF. */
export interface DocConverter {
  /** Converts `inputPath` to a PDF written somewhere under `outDir`; resolves with the produced PDF's absolute path. */
  toPdf(inputPath: string, outDir: string): Promise<string>
}

// ===========================================================================
// soffice (local LibreOffice) converter
// ===========================================================================

function defaultSofficeBin(): string {
  if (process.env.CREWMIND_SOFFICE_BIN) return process.env.CREWMIND_SOFFICE_BIN
  if (process.platform === 'darwin') return '/Applications/LibreOffice.app/Contents/MacOS/soffice'
  // On Linux (and elsewhere) rely on `soffice` being on PATH.
  return 'soffice'
}

// soffice refuses to run two instances against the same profile ("user
// installation") concurrently — a second invocation just hangs waiting for
// the lock. Two safeguards:
//  1. A dedicated profile dir under the OS tmp dir, separate from any
//     LibreOffice.app the developer might have open on their own profile.
//  2. A strict serial queue: only one soffice conversion runs at a time,
//     server-wide, regardless of how many rooms/requests trigger one.
const sofficeProfileDir = path.join(os.tmpdir(), 'crewmind-soffice-profile')

let sofficeQueue: Promise<unknown> = Promise.resolve()

/** Runs `fn` after all previously queued soffice conversions have settled (success or failure). */
function runSerially<T>(fn: () => Promise<T>): Promise<T> {
  const run = sofficeQueue.then(fn, fn)
  // Swallow rejections here so one failed conversion doesn't wedge the queue
  // for later callers; each caller still observes its own `run` promise's
  // rejection via the returned value.
  sofficeQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function userInstallationArg(profileDir: string): string {
  // soffice wants a file:// URL; percent-encode each path segment so spaces
  // etc. in the OS tmp dir don't break argument parsing. `profileDir` is an
  // absolute POSIX-style path (leading '/'), so splitting on '/' yields a
  // leading empty segment — rejoining it gives back that leading '/', and
  // prepending 'file://' then produces the required triple-slash form
  // (file:///abs/path), matching what soffice expects.
  const encoded = profileDir
    .split(path.sep)
    .map((seg) => (seg === '' ? seg : encodeURIComponent(seg)))
    .join('/')
  return `-env:UserInstallation=file://${encoded}`
}

async function convertWithSoffice(inputPath: string, outDir: string): Promise<string> {
  return runSerially(async () => {
    fs.mkdirSync(outDir, { recursive: true })
    fs.mkdirSync(sofficeProfileDir, { recursive: true })
    const bin = defaultSofficeBin()
    const args = [
      '--headless',
      '--norestore',
      '--convert-to',
      'pdf',
      '--outdir',
      outDir,
      inputPath,
      userInstallationArg(sofficeProfileDir),
    ]
    try {
      await execFileP(bin, args, { timeout: 120_000 })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(`soffice conversion failed: ${message}`)
    }

    const base = path.basename(inputPath, path.extname(inputPath))
    const produced = path.join(outDir, `${base}.pdf`)
    if (!fs.existsSync(produced)) {
      throw new Error(`soffice reported success but no output pdf found at ${produced}`)
    }
    return produced
  })
}

export const sofficeConverter: DocConverter = {
  toPdf: convertWithSoffice,
}

// ===========================================================================
// Gotenberg (HTTP microservice) converter
// ===========================================================================
//
// NOT exercised against a real Gotenberg instance in this environment (no
// Docker available on this machine) — implemented directly against the
// documented API contract (https://gotenberg.dev/docs/routes#libreoffice):
//   POST {GOTENBERG_URL}/forms/libreoffice/convert
//   multipart/form-data, one or more "files" parts, response body = PDF bytes.
// Verify end-to-end once Gotenberg is available (e.g. via docker-compose.yml
// at the repo root) before depending on this path in production.

async function convertWithGotenberg(inputPath: string, outDir: string, gotenbergUrl: string): Promise<string> {
  const fileBuffer = await fs.promises.readFile(inputPath)
  const form = new FormData()
  form.append('files', new Blob([fileBuffer]), path.basename(inputPath))

  const endpoint = `${gotenbergUrl.replace(/\/+$/, '')}/forms/libreoffice/convert`
  const res = await fetch(endpoint, { method: 'POST', body: form })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`gotenberg conversion failed: ${res.status} ${res.statusText} ${text}`.trim())
  }

  fs.mkdirSync(outDir, { recursive: true })
  const base = path.basename(inputPath, path.extname(inputPath))
  const outPath = path.join(outDir, `${base}.pdf`)
  const arrayBuffer = await res.arrayBuffer()
  await fs.promises.writeFile(outPath, Buffer.from(arrayBuffer))
  return outPath
}

export function createGotenbergConverter(gotenbergUrl: string): DocConverter {
  return {
    toPdf: (inputPath, outDir) => convertWithGotenberg(inputPath, outDir, gotenbergUrl),
  }
}

// ===========================================================================
// Selection
// ===========================================================================

let cachedConverter: DocConverter | null = null

/** Picks the converter implementation based on env config, memoized for the process lifetime. */
export function getConverter(): DocConverter {
  if (cachedConverter) return cachedConverter
  const gotenbergUrl = process.env.CREWMIND_GOTENBERG_URL
  cachedConverter = gotenbergUrl ? createGotenbergConverter(gotenbergUrl) : sofficeConverter
  return cachedConverter
}
