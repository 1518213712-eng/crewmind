// Account lifecycle: registration (including claiming a legacy account),
// login, logout, and invite issuance.
//
// The HTTP shell lives in routes.ts; everything that decides *whether* an
// account may be created lives here, so the rules are readable in one place
// and testable without a server.

import { nanoid } from 'nanoid'
import type { ChatMessage } from '../../../../packages/shared/src/protocol'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME } from '../../../../packages/shared/src/protocol'
import { ensureRoomWorkspace } from '../files'
import type { Db } from '../db'
import { createAutoAdminSpace } from './autoSpace'
import {
  deleteAccountRow,
  personalRoomIdsForUser,
  removeAllRoomMemberships,
  revokeOtherSessions,
} from './adminQueries'
import { generateInviteCode, normalizeInviteCode } from './codes'
import { dummyVerify, generateTemporaryPassword, hashPassword, validatePassword, verifyPassword } from './passwords'
import {
  INVITE_TTL_MS,
  LOGIN_FAILED_MESSAGE,
  validateName,
  type AccountRecord,
  type AuthUser,
  type InviteCode,
  type InviteRole,
} from './types'

/** Thrown-and-caught-locally sentinel for a "should never happen" DB read
 *  failure inside a transaction, where `return fail(...)` isn't reachable
 *  (returning from the transaction closure doesn't return from the outer
 *  function). Never crosses a public function boundary. */
class ClaimRefreshFailedError extends Error {}

export interface AccountsDeps {
  db: Db
  /** Root under which per-room workspaces live; a new account gets a personal one. */
  workspacesDir: string
}

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

export interface AuthSuccess {
  token: string
  user: AuthUser
  /** True when this registration claimed a pre-existing passwordless account. */
  claimed?: boolean
}

function fail(status: number, error: string): { ok: false; status: number; error: string } {
  return { ok: false, status, error }
}

function toAuthUser(account: AccountRecord): AuthUser {
  return {
    id: account.id,
    name: account.name,
    isAdmin: account.isAdmin,
    ...(account.avatar ? { avatar: account.avatar } : {}),
  }
}

export interface BootstrapStatus {
  /**
   * No account has a password yet, so the next registration skips the invite
   * code and becomes the administrator. This is the standard cold start for a
   * self-hosted server: whoever reaches it first owns it, which is why the
   * window closes the moment one account exists.
   */
  needsBootstrap: boolean
  /** True when CREWMIND_BOOTSTRAP_CODE is set and the first account must supply it. */
  bootstrapCodeRequired: boolean
  /** Legacy passwordless users whose names can still be claimed. */
  claimableAccounts: number
}

export function getBootstrapStatus(db: Db): BootstrapStatus {
  return {
    needsBootstrap: db.countAccountsWithPassword() === 0,
    bootstrapCodeRequired: Boolean(process.env.CREWMIND_BOOTSTRAP_CODE?.trim()),
    claimableAccounts: db.countClaimableAccounts(),
  }
}

/**
 * Fixed butler-voice copy for a brand new room's first message — never model
 * generated, so creating a room never costs a token. `postWelcomeMessage`
 * below is what actually inserts it.
 */
const PERSONAL_WORKSPACE_WELCOME =
  '这是你的个人工作台。有需要就 @agent 说一声，我会安排同事去做；文件传到共享文件夹，做完的东西会出现在「产出」分区。想找固定的某位同事，直接 @ 对方的名字就行。'

/**
 * Inserts the room's opening message as if the butler said it. `kind: 'agent'`
 * + `senderId: AGENT_SENDER_ID` is what the client renders with the butler's
 * avatar and the "管家" role badge (see ChatMessageBubble.tsx) — `kind:
 * 'system'` would show as anonymous grey text with no sender at all, which
 * defeats the point of a personal welcome.
 *
 * No task, no model call: this is a hardcoded string inserted directly into
 * the message table, never routed through the agent manager.
 */
function postWelcomeMessage(db: Db, roomId: string, text: string): void {
  const message: ChatMessage = {
    id: nanoid(),
    roomId,
    kind: 'agent',
    senderId: AGENT_SENDER_ID,
    senderName: AGENT_SENDER_NAME,
    text,
    createdAt: Date.now(),
  }
  try {
    db.insertMessage(message)
  } catch (err) {
    // Best-effort: a missing welcome message is a cosmetic gap, not a reason
    // to fail account registration.
    console.error(`[accounts] failed to persist welcome message in room ${roomId}:`, err)
  }
}

/**
 * Gives `userId` a personal workspace if it does not have one.
 *
 * New accounts always need it. A claimed legacy account normally already has
 * one from the old join endpoint, but a database that predates personal rooms
 * would otherwise leave the user staring at an empty sidebar.
 */
function ensurePersonalRoom(deps: AccountsDeps, userId: string, name: string): void {
  const { db, workspacesDir } = deps
  if (db.hasPersonalRoom(userId)) return
  const room = db.createRoom(`${name} 的工作台`, userId, true)
  ensureRoomWorkspace(workspacesDir, room.id)
  postWelcomeMessage(db, room.id, PERSONAL_WORKSPACE_WELCOME)
}

export interface RegisterInput {
  name: unknown
  password: unknown
  inviteCode?: unknown
}

/**
 * Registers a new account, or claims a legacy passwordless one with the same
 * name.
 *
 * Three paths, in the order they are checked:
 *
 *  1. **Bootstrap** — nobody has a password yet. No invite needed; this account
 *     becomes the administrator.
 *  2. **Claim** — a passwordless legacy row already owns this name. Setting a
 *     password on it (rather than minting a new id) is what keeps that user's
 *     rooms, memberships, messages and unread cursors attached. Outside
 *     bootstrap a claim still costs an invite code, because otherwise anyone
 *     who can read the member list could take over a colleague's history just
 *     by typing their name.
 *  3. **Invited** — a fresh account, gated on a valid one-shot code.
 */
export function registerAccount(deps: AccountsDeps, input: RegisterInput): ServiceResult<AuthSuccess> {
  const { db } = deps

  const nameError = validateName(input.name)
  if (nameError) return fail(400, nameError)
  const name = (input.name as string).trim()

  const passwordError = validatePassword(input.password)
  if (passwordError) return fail(400, passwordError)
  const password = input.password as string

  const rawCode = typeof input.inviteCode === 'string' ? input.inviteCode.trim() : ''
  const needsBootstrap = db.countAccountsWithPassword() === 0

  const existing = db.findAccountsByName(name)
  const taken = existing.find((a) => !a.claimable)
  if (taken) {
    // The name is a login identity now, so a collision with a real account is
    // a hard stop — no disambiguation, no suffixing.
    return fail(400, '该昵称已被占用，请换一个（如果这是你的账号，请直接登录）')
  }
  // Oldest first, so a duplicated legacy name resolves to the original row —
  // the one most likely to hold the history the person is coming back for.
  const claimTarget = existing[0] ?? null

  // Consume the invite BEFORE creating anything, so a failed registration
  // never leaves a burned code behind, and a burned code always corresponds to
  // an account that exists.
  // Optional lock on the bootstrap window. Without it, a server that is
  // deployed before its owner registers hands the admin account to whoever
  // reaches it first — a real race on a public address.
  if (needsBootstrap) {
    const expected = process.env.CREWMIND_BOOTSTRAP_CODE?.trim()
    if (expected && rawCode.trim() !== expected) {
      return fail(400, '这台服务器要求引导口令才能创建第一个管理员账号')
    }
  }

  let consumedCode: string | null = null
  // 'member' whenever there is no invite code to read a role off of
  // (bootstrap, or — impossible by construction, but kept as the safe
  // default — a code somehow missing its role). See accounts/types.ts's
  // InviteRole and protocol.ts's "邀请码分型".
  let inviteRole: InviteRole = 'member'
  if (!needsBootstrap) {
    if (!rawCode) return fail(400, '需要邀请码才能注册，请向管理员索取')
    const code = normalizeInviteCode(rawCode)
    // Placeholder id: the code is bound to the real user id below, once we know
    // it. Consuming first is what makes the one-shot guarantee race-proof.
    if (!db.consumeInviteCode(code, 'pending')) {
      return fail(400, '邀请码无效或已被使用')
    }
    consumedCode = code
    // The row still exists post-consume (only used_by changed), so this read
    // is safe and always finds a row.
    inviteRole = db.getInviteCode(code)?.role ?? 'member'
  }
  // Bootstrap already makes this account isAdmin unconditionally (see
  // below); an admin-role invite code does the same for the ordinary,
  // post-bootstrap path — AND auto-creates the redeemer's team space, same
  // rule as owner-direct admin creation (createAccountDirect below). See
  // protocol.ts's "自动建空间规则": bootstrap itself is deliberately
  // excluded, since it has no invite code / role to read.
  const grantsAdminViaInvite = !needsBootstrap && inviteRole === 'admin'

  let account!: AccountRecord
  let claimed = false
  const { hash, salt } = hashPassword(password)

  try {
    const tx = db.sqlite.transaction(() => {
      if (claimTarget) {
        db.setPassword(claimTarget.id, hash, salt)
        if (needsBootstrap || grantsAdminViaInvite) db.setAdmin(claimTarget.id, true)
        const refreshed = db.getAccountById(claimTarget.id)
        if (!refreshed) throw new ClaimRefreshFailedError()
        account = refreshed
        claimed = true
      } else {
        account = db.createAccount({
          name,
          passwordHash: hash,
          salt,
          isAdmin: needsBootstrap || grantsAdminViaInvite,
        })
      }

      // Rebind the invite to the account it actually created.
      if (consumedCode) db.attributeInviteCode(consumedCode, account.id)

      // Same transaction as the account write above, so an admin never ends
      // up without a space (or a space without an admin) if either half fails.
      if (grantsAdminViaInvite) createAutoAdminSpace(db, account.id, account.name)
    })
    tx()
  } catch (err) {
    if (err instanceof ClaimRefreshFailedError) return fail(500, '账号认领失败，请重试')
    throw err
  }

  ensurePersonalRoom(deps, account.id, account.name)

  const { token } = db.createSession(account.id)
  return { ok: true, value: { token, user: toAuthUser(account), claimed } }
}

export interface LoginInput {
  name: unknown
  password: unknown
}

/**
 * Verifies a credential and mints a session.
 *
 * Every failure — unknown name, legacy account with no password, wrong
 * password — returns the identical message and status. Anything else turns the
 * endpoint into an account-enumeration oracle.
 */
export function loginAccount(db: Db, input: LoginInput): ServiceResult<AuthSuccess> {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const password = typeof input.password === 'string' ? input.password : ''
  if (!name || !password) return fail(401, LOGIN_FAILED_MESSAGE)

  const candidates = db.findAccountsByName(name)
  // Only rows with a credential can authenticate; a legacy row is not a login.
  const account = candidates.find((a) => !a.claimable)
  if (!account) {
    // Spend comparable CPU so response time doesn't reveal that the name is
    // unknown — the timing channel would undo the shared error message.
    dummyVerify(password)
    return fail(401, LOGIN_FAILED_MESSAGE)
  }

  if (!verifyPassword(password, account.passwordHash, account.salt)) {
    return fail(401, LOGIN_FAILED_MESSAGE)
  }

  const { token } = db.createSession(account.id)
  return { ok: true, value: { token, user: toAuthUser(account) } }
}

/**
 * Issues a one-shot invite code on behalf of an admin.
 *
 * `role` (default 'member') is what the redeemer becomes on registration —
 * see accounts/types.ts's InviteRole. Both doors that mint codes (the
 * in-app admin endpoint `POST /api/invites` and the owner console's
 * `POST /api/owner/invites`) call this exact function with the exact same
 * field, so they can never disagree about what a role means.
 */
export function issueInvite(
  db: Db,
  adminId: string,
  role: InviteRole = 'member',
  ttlMs: number = INVITE_TTL_MS,
): InviteCode {
  return db.createInviteCode(generateInviteCode(), adminId, ttlMs, role)
}

/**
 * Deletes an invite code — but only one nobody has redeemed yet.
 *
 * A USED code is registration history (who invited whom, and when — see
 * db.ts's invite_codes table), so deleting it would be erasing an audit trail
 * for no operational benefit; the one-shot guarantee already means it can
 * never be redeemed again regardless. Only an unused code — one that is still
 * a live credential someone could type in — is actually deletable, which is
 * the "revoke a code I handed out by mistake / no longer want valid" use
 * case this exists for.
 *
 * Single write path for BOTH `DELETE /api/invites/:code` (routes.ts, admin)
 * and `DELETE /api/owner/invites/:code` (routes/owner.ts) — same semantics,
 * same function, so the two doors can never disagree about what "deletable"
 * means.
 */
export function deleteInvite(db: Db, rawCode: string): ServiceResult<{ ok: true }> {
  const code = normalizeInviteCode(rawCode)
  const row = db.sqlite.prepare(`SELECT used_by FROM invite_codes WHERE code = ?`).get(code) as
    | { used_by: string | null }
    | undefined
  if (!row) return fail(404, '邀请码不存在')
  if (row.used_by !== null) return fail(400, '该邀请码已被使用，不能删除（已使用的邀请码是注册记录）')

  db.sqlite.prepare(`DELETE FROM invite_codes WHERE code = ? AND used_by IS NULL`).run(code)
  return { ok: true, value: { ok: true } }
}

export interface VerifyPasswordInput {
  password: unknown
}

/**
 * Re-verifies the CALLER's own password (see protocol.ts, "admin sudo gate").
 *
 * This is the read-path half of the one-write-path principle: the actual
 * credential comparison is the exact same {@link verifyPassword} scrypt
 * check {@link changePassword} and {@link loginAccount} already use, just
 * with no write on success — no new session, no password change, no session
 * revocation. It exists only so the web client can gate switching into admin
 * mode behind a fresh password prompt (sudo mode); the real authorization
 * boundary remains `isAdmin` on every actual admin endpoint, unchanged by
 * this ever being called.
 */
export function verifyOwnPassword(db: Db, userId: string, input: VerifyPasswordInput): ServiceResult<{ ok: true }> {
  const account = db.getAccountById(userId)
  if (!account) return fail(404, '账号不存在')

  const password = typeof input.password === 'string' ? input.password : ''
  if (!verifyPassword(password, account.passwordHash, account.salt)) {
    return fail(401, '密码不正确')
  }
  return { ok: true, value: { ok: true } }
}

export interface ChangePasswordInput {
  currentPassword: unknown
  newPassword: unknown
}

/**
 * Self-service password change.
 *
 * Requires the caller's own current password (not just a valid session) so a
 * stolen/borrowed session token can't itself be used to lock the real owner
 * out. On success, every OTHER session for this user is revoked — changing
 * your password is usually a response to "I think someone else has it too",
 * so this is the one place that assumption is baked in. `currentToken` (the
 * session making this very request) is deliberately spared: the caller just
 * proved who they are, and forcing them to re-login on the device they're
 * sitting at would be a needless annoyance.
 */
export function changePassword(
  db: Db,
  userId: string,
  currentToken: string,
  input: ChangePasswordInput,
): ServiceResult<{ revokedSessions: number }> {
  const account = db.getAccountById(userId)
  if (!account) return fail(404, '账号不存在')

  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : ''
  if (!verifyPassword(currentPassword, account.passwordHash, account.salt)) {
    return fail(401, '当前密码不正确')
  }

  const passwordError = validatePassword(input.newPassword)
  if (passwordError) return fail(400, passwordError)
  const newPassword = input.newPassword as string

  const { hash, salt } = hashPassword(newPassword)
  db.setPassword(userId, hash, salt)

  const revokedSessions = revokeOtherSessions(db, userId, currentToken)
  return { ok: true, value: { revokedSessions } }
}

export interface ResetPasswordInput {
  /** Explicit new password, or omitted to have the server mint a temporary one. */
  newPassword?: unknown
}

export interface ResetPasswordResult {
  /** Present only when the caller didn't supply a password — the admin must relay this. */
  temporaryPassword?: string
}

/**
 * Admin-initiated password reset for a locked-out teammate.
 *
 * No knowledge of the old password is required — that's the entire point,
 * this IS the recovery path for "I forgot my password and there's no email
 * server to send a reset link through." Every session the target user had is
 * revoked, since a reset means they must come back with the new credential on
 * every device.
 *
 * Deliberately refuses to target the caller themselves: an admin who wants to
 * change their OWN password already has {@link changePassword}, and letting
 * this endpoint double as that path would make it too easy to write a route
 * that resets "the current user" by accident.
 */
export function resetPassword(
  db: Db,
  adminId: string,
  targetUserId: string,
  input: ResetPasswordInput,
): ServiceResult<ResetPasswordResult> {
  if (targetUserId === adminId) {
    return fail(400, '不能用此接口重置自己的密码，请使用「修改密码」')
  }

  const target = db.getAccountById(targetUserId)
  if (!target) return fail(404, '用户不存在')

  let temporaryPassword: string | undefined
  let newPassword: string
  if (input.newPassword !== undefined) {
    const passwordError = validatePassword(input.newPassword)
    if (passwordError) return fail(400, passwordError)
    newPassword = input.newPassword as string
  } else {
    newPassword = generateTemporaryPassword()
    temporaryPassword = newPassword
  }

  const { hash, salt } = hashPassword(newPassword)
  db.setPassword(targetUserId, hash, salt)
  db.revokeAllSessions(targetUserId)

  return { ok: true, value: temporaryPassword ? { temporaryPassword } : {} }
}

export interface DeleteAccountResult {
  /** Personal-workspace room(s) archived as a side effect. Almost always exactly one. */
  archivedPersonalRoomIds: string[]
}

/**
 * Admin-initiated member removal (see protocol.ts, "admin: member removal").
 *
 * This is an account purge, not a history purge — IM semantics, same spirit
 * as room archiving: messages, files and usage rows keep the departed
 * member's snapshot name/id forever (ChatMessage.senderName is captured at
 * send time in db.ts's insertMessage path), because history belongs to the
 * room, not the person. What actually goes away is the ability to act as
 * this account: every session is revoked, every room membership is dropped,
 * and the `users` row itself is deleted outright. Nothing else in the schema
 * holds a foreign key to it, so deleting it is what actually frees the name —
 * the next registration under that name is a brand-new account (a fresh id),
 * not a "claim" of a leftover husk the way a legacy passwordless row works.
 *
 * The one thing NOT deleted is the personal workspace room: it is archived
 * instead, via the same {@link Db.archiveRoom} every other room-lifecycle
 * path uses, so its workspace directory and history stay recoverable from a
 * SQL session if that's ever needed — deleting it would just be losing data
 * for nothing, the same reasoning `DELETE /api/rooms/:id` already documents.
 *
 * Deliberately refuses to target the caller: there is no self-service
 * "delete my own account" path, and an admin whose own request is the one
 * doing the deleting would be pulling the socket out from under the request
 * that's still running.
 *
 * Closing the removed user's live websocket connections is the HTTP layer's
 * job (it has the hub, this module deliberately doesn't), so routes/account.ts
 * does that after this returns ok.
 */
export function deleteAccount(
  db: Db,
  adminId: string,
  targetUserId: string,
): ServiceResult<DeleteAccountResult> {
  if (targetUserId === adminId) {
    return fail(400, '不能删除自己的账号')
  }

  const target = db.getAccountById(targetUserId)
  if (!target) return fail(404, '用户不存在')

  const archivedPersonalRoomIds = personalRoomIdsForUser(db, targetUserId)

  const tx = db.sqlite.transaction(() => {
    for (const roomId of archivedPersonalRoomIds) db.archiveRoom(roomId)
    removeAllRoomMemberships(db, targetUserId)
    db.revokeAllSessions(targetUserId)
    deleteAccountRow(db, targetUserId)
  })
  tx()

  return { ok: true, value: { archivedPersonalRoomIds } }
}

export interface CreateAccountDirectInput {
  name: unknown
  /** Omitted (or explicitly undefined) => the server mints a temporary one. */
  password?: unknown
  isAdmin?: unknown
}

export interface CreateAccountDirectResult {
  user: AuthUser
  /** Present only when the caller didn't supply a password — the owner console must relay this. */
  temporaryPassword?: string
}

/**
 * Owner-console-only direct account creation (see protocol.ts,
 * `POST /api/owner/users`) — bypasses the invite-code flow entirely, unlike
 * {@link registerAccount}. There is no "claim a legacy row" path here: the
 * owner is minting a brand-new identity, so ANY existing row with this name
 * (real account or still-claimable legacy row) is a hard 409, never a claim.
 *
 * `isAdmin: true` triggers the exact same 自动建空间 rule an admin-role
 * invite-code registration does — both routed through
 * {@link createAutoAdminSpace}, in the SAME transaction as the account
 * write, so the two "a new admin just entered" paths can never diverge on
 * naming/collision behaviour and never leave an admin without a space.
 */
export function createAccountDirect(
  deps: AccountsDeps,
  input: CreateAccountDirectInput,
): ServiceResult<CreateAccountDirectResult> {
  const { db } = deps

  const nameError = validateName(input.name)
  if (nameError) return fail(400, nameError)
  const name = (input.name as string).trim()

  if (db.findAccountsByName(name).length > 0) {
    return fail(409, '该昵称已被占用，请换一个')
  }

  let temporaryPassword: string | undefined
  let password: string
  if (input.password !== undefined) {
    const passwordError = validatePassword(input.password)
    if (passwordError) return fail(400, passwordError)
    password = input.password as string
  } else {
    password = generateTemporaryPassword()
    temporaryPassword = password
  }

  const isAdmin = input.isAdmin === true
  const { hash, salt } = hashPassword(password)

  let account!: AccountRecord
  const tx = db.sqlite.transaction(() => {
    account = db.createAccount({ name, passwordHash: hash, salt, isAdmin })
    if (isAdmin) createAutoAdminSpace(db, account.id, account.name)
  })
  tx()

  ensurePersonalRoom(deps, account.id, account.name)

  return {
    ok: true,
    value: {
      user: toAuthUser(account),
      ...(temporaryPassword ? { temporaryPassword } : {}),
    },
  }
}

export interface SetUserAdminResult {
  user: AuthUser
}

/**
 * Promotes/demotes a user's admin flag (owner console only — see
 * `PATCH /api/owner/users/:id` in routes/owner.ts).
 *
 * Demoting the server's LAST admin is rejected: a server with zero admins can
 * never issue another invite, reset a locked-out teammate's password, or
 * remove a member again — every one of those doors requires `isAdmin`. The
 * count is taken BEFORE the change and only blocks the demotion that would
 * actually reach zero, not every demotion of an admin who happens to be one
 * of several.
 *
 * Takes effect immediately for the target's EXISTING sessions, with no
 * separate invalidation step needed: `isAdmin` is read fresh from the `users`
 * row on every request (auth.ts's `authUserFromAuthHeader` ->
 * `db.getAccountByToken` -> a `sessions JOIN users` query run per call, never
 * cached on the token/session row — see db.ts's `getSessionAccountStmt`), so
 * the very next request this user makes already sees the new value.
 *
 * Deliberately does NOT call {@link createAutoAdminSpace} (or any team
 * write) — see protocol.ts's "自动建空间规则". Only the two "a brand-new
 * admin just entered" paths (admin-role invite-code registration and owner
 * direct creation) do that; promoting an EXISTING member must not, or every
 * historical promotion would spawn an orphan space nobody asked for.
 */
export function setUserAdmin(db: Db, targetUserId: string, isAdmin: boolean): ServiceResult<SetUserAdminResult> {
  const target = db.getAccountById(targetUserId)
  if (!target) return fail(404, '用户不存在')

  if (!isAdmin && target.isAdmin) {
    const { n } = db.sqlite.prepare(`SELECT COUNT(*) AS n FROM users WHERE is_admin = 1`).get() as { n: number }
    if (n <= 1) return fail(400, '不能取消最后一个管理员，服务器至少需要保留一名管理员')
  }

  db.setAdmin(targetUserId, isAdmin)
  const refreshed = db.getAccountById(targetUserId)
  if (!refreshed) return fail(500, '角色更新失败，请重试')
  return { ok: true, value: { user: toAuthUser(refreshed) } }
}
