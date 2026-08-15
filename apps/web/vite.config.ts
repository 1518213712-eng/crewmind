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
})
