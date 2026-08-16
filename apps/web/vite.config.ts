import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

import fs from 'node:fs'

// Hostnames the dev server will answer to besides localhost. Needed when the
// app is reached through a tunnel: Vite rejects unknown Host headers by
// default, which surfaces as a bare 403 rather than an obvious error.
//
// Read straight from the repo-root .env: Vite only exposes VITE_-prefixed vars
// to the app, and never loads .env into process.env for this config file, so
// `process.env.CREWMIND_ALLOWED_HOSTS` would always be empty here.
function allowedHostsFromEnvFile(): string[] {
  const fromProcess = process.env.CREWMIND_ALLOWED_HOSTS
  if (fromProcess) return fromProcess.split(',').map((h) => h.trim()).filter(Boolean)
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8')
    const line = raw.split('\n').find((l) => l.startsWith('CREWMIND_ALLOWED_HOSTS='))
    if (!line) return []
    return line.slice('CREWMIND_ALLOWED_HOSTS='.length).split(',').map((h) => h.trim()).filter(Boolean)
  } catch {
    return []
  }
}

const allowedHosts = allowedHostsFromEnvFile()

// Same idea as allowedHostsFromEnvFile() above: the API port is configurable
// via PORT in the root .env, and this config file doesn't get dotenv-loaded
// process.env, so read it straight off disk. Used by `vite preview` (the
// production server, see deploy/console.mjs) — dev keeps the hardcoded 8787
// above unchanged.
function apiPortFromEnvFile(): number {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8')
    const line = raw.split('\n').find((l) => l.startsWith('PORT='))
    const port = line ? Number(line.slice('PORT='.length).trim()) : NaN
    return Number.isInteger(port) && port > 0 ? port : 8787
  } catch {
    return 8787
  }
}

const apiTarget = `http://localhost:${apiPortFromEnvFile()}`

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@shared': path.resolve(__dirname, '../../packages/shared/src') } },
  server: {
    // Listen on all interfaces so a tunnel (or a phone on the same LAN) can
    // reach it. The tunnel is the thing that should be locked down, not this.
    host: true,
    proxy: { '/api': 'http://localhost:8787', '/ws': { target: 'ws://localhost:8787', ws: true } },
    fs: { allow: [path.resolve(__dirname, '../..')] },
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  },
  // `vite preview` serves the production build (apps/web/dist) — this is
  // what deploy/console.mjs runs in production instead of the dev server
  // above, so it needs its own proxy to the (production) API port.
  preview: {
    host: true,
    proxy: { '/api': apiTarget, '/ws': { target: apiTarget.replace('http', 'ws'), ws: true } },
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  },
})
