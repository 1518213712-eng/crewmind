// Invite code generation.
//
// Codes get typed by hand (and read aloud over chat), so the alphabet drops
// the characters people confuse: 0/O, 1/I/L. 10 random characters out of a
// 32-symbol alphabet is ~50 bits of entropy, far beyond guessing range for a
// one-shot code that also expires.

import { randomInt } from 'node:crypto'

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const GROUP_LENGTH = 5
const GROUPS = 2

/** Returns a code shaped like `CREW-A7K2M-QX93F`. */
export function generateInviteCode(): string {
  const groups: string[] = []
  for (let g = 0; g < GROUPS; g++) {
    let group = ''
    for (let i = 0; i < GROUP_LENGTH; i++) {
      // randomInt is CSPRNG-backed and rejection-samples, so no modulo bias.
      group += ALPHABET[randomInt(ALPHABET.length)]
    }
    groups.push(group)
  }
  return `CREW-${groups.join('-')}`
}

/**
 * Normalizes user input before lookup: people paste codes with stray spaces,
 * in lower case, or without the dashes. Storage is always the canonical form
 * produced by `generateInviteCode`.
 */
export function normalizeInviteCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!cleaned.startsWith('CREW')) return raw.trim().toUpperCase()
  const body = cleaned.slice(4)
  if (body.length !== GROUP_LENGTH * GROUPS) return raw.trim().toUpperCase()
  return `CREW-${body.slice(0, GROUP_LENGTH)}-${body.slice(GROUP_LENGTH)}`
}
