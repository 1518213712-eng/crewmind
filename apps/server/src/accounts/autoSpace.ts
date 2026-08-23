// Auto-provisioned team space for a freshly-minted admin — 自动建空间规则
// (2026-08-23, see protocol.ts's "自动建空间规则" section for the full
// contract).
//
// Exactly two callers, both "a brand-new admin just entered the server":
//   - accounts/service.ts's registerAccount, when the invite code redeemed
//     has role 'admin'.
//   - accounts/service.ts's createAccountDirect, when the owner console
//     creates a user with isAdmin=true.
// Upgrading an EXISTING member to admin (routes/owner.ts's PATCH
// /api/owner/users/:id -> setUserAdmin) must never call this — see that
// function's doc comment. Routing both "new admin" paths through this one
// function is what keeps the naming/collision rule from ever diverging
// between them.

import type { Team } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'

/**
 * Creates "「<name> 的空间」" with `userId` as adminUserId and sole member.
 * A name collision (e.g. two admins who happen to share a display name, or
 * re-running this for a name that already has a space) appends a numeric
 * suffix: "「<name> 的空间 2」", "「<name> 的空间 3」", ... The check is
 * against every team on the server, not just ones `userId` belongs to,
 * since space *names* are what a human reads in the 订阅/空间 UI.
 *
 * Callers are expected to run this inside their own `db.sqlite.transaction`
 * alongside the account write that makes `userId` an admin, so a failure
 * partway through never leaves an admin with no space or a space with no
 * admin. `db.createTeam` itself opens a transaction, but better-sqlite3
 * transparently turns a transaction started while already inside one into a
 * SAVEPOINT, so nesting here is safe.
 */
export function createAutoAdminSpace(db: Db, userId: string, userName: string): Team {
  const base = `${userName} 的空间`
  const existingNames = new Set(db.listTeams().map((t) => t.name))
  let name = base
  let suffix = 2
  while (existingNames.has(name)) {
    name = `${base} ${suffix}`
    suffix += 1
  }
  return db.createTeam(name, userId)
}
