// Barrel for what used to be the agent-ROLE feature.
//
// Roles (调研专员 / 文档专员 / 数据分析专员 / 通用助手) have been REMOVED as a
// product concept — see ./principles.ts for why. What is left here is:
//
//   1. the single global 「工作准则」 that replaced the four role prompts, and
//   2. two compatibility constants for the protocol fields that still carry a
//      role id/name (`AgentMember.roleId` / `roleName`). The protocol is frozen,
//      so those fields are filled with a fixed placeholder rather than removed.

export {
  DEFAULT_WORKING_PRINCIPLES,
  WORKING_PRINCIPLES_KEY,
  WORKING_PRINCIPLES_MAX_BYTES,
  createSettingsStore,
  type SettingsStore,
  type SqliteDb,
  type WorkingPrinciples,
} from './principles'

/**
 * COMPATIBILITY ONLY. `AgentMember.roleId` and `AgentMember.roleName` are still
 * in the frozen protocol, and `agent_members.role_id` is still `NOT NULL` in
 * SQLite, so every agent gets this fixed pair. Nothing routes on it, nothing
 * scores it, and no second value is ever written. Treat any code that branches
 * on a role id as a bug.
 */
export const PLACEHOLDER_ROLE_ID = 'general'
export const PLACEHOLDER_ROLE_NAME = '通用'
