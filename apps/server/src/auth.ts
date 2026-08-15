import type { User } from '../../../packages/shared/src/protocol'
import type { Db } from './db'

export function userFromAuthHeader(db: Db, authHeader: string | undefined): User | null {
  if (!authHeader) return null
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
  if (!match) return null
  const token = match[1]
  if (!token) return null
  return db.getUserByToken(token)
}
