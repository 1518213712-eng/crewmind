/*
 * Hash routing for the admin console.
 *
 * The console is a SEPARATE top-level surface, not a modal stack over the chat:
 * it has its own URL (`#/admin/...`), so it is bookmarkable, survives a reload,
 * and — the reason it matters beyond the web app — can be lifted out wholesale
 * into a future macOS / iOS client as one screen with one nav, instead of being
 * reassembled from a dozen dialogs.
 *
 * Hash rather than history routing: the app is served as a static bundle behind
 * an arbitrary self-hosted path, and hash routes need no server rewrite rules.
 */

import { useEffect, useState } from 'react'

export const ADMIN_SECTIONS = [
  'overview',
  'providers',
  'usage',
  'capabilities',
  'principles',
  'habits',
  'members',
  'teams',
  'backups',
] as const

export type AdminSection = (typeof ADMIN_SECTIONS)[number]

export const ADMIN_ROUTE_PREFIX = '#/admin'

function normalizeHash(hash: string): string {
  return hash.replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '')
}

/** True when the current hash addresses the admin console. */
export function isAdminHash(hash: string): boolean {
  const path = normalizeHash(hash)
  return path === 'admin' || path.startsWith('admin/')
}

/** The section the current hash addresses; falls back to the first one. */
export function sectionFromHash(hash: string): AdminSection {
  const path = normalizeHash(hash)
  const rest = path.slice('admin'.length).replace(/^\/+/, '')
  return (ADMIN_SECTIONS as readonly string[]).includes(rest) ? (rest as AdminSection) : 'overview'
}

export function adminHref(section: AdminSection): string {
  return `${ADMIN_ROUTE_PREFIX}/${section}`
}

/** Leaves the console and returns to the chat surface. */
export function goToChat(): void {
  window.location.hash = ''
}

export function goToAdmin(section: AdminSection = 'overview'): void {
  window.location.hash = adminHref(section)
}

/**
 * The current hash, kept in sync with `hashchange`. Returning the raw hash
 * (rather than a parsed route) keeps this hook usable by both App.tsx, which
 * only asks "is this the console?", and the console, which asks "which page?".
 */
export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    function onHashChange(): void {
      setHash(window.location.hash)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  return hash
}
