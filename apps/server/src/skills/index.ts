// Barrel for the capability registry (Agent Skills + MCP servers).
//
// The butler's entry points are `createCapabilityStore` (what exists) and
// `matchCapabilities` (what this task needs). Everything a runtime needs to
// actually load them is in ./prompt and ./claudePlugin.

export {
  CapabilityInputError,
  checkSkillPath,
  createCapabilityStore,
  parseSkillFrontmatter,
  readSkillFrontmatter,
  readSkillMarkdown,
  seedBuiltinSkillsIfEmpty,
  type CapabilityStore,
  type McpPatch,
  type NewMcpInput,
  type NewSkillInput,
  type SkillPatch,
  type SkillPathCheck,
  type SqliteDb,
} from './store'

export {
  MAX_MCP_SERVERS,
  MAX_SKILLS,
  MIN_SCORE,
  matchCapabilities,
  tokenize,
  type AvailableCapabilities,
  type CapabilityMatch,
} from './match'

export { MAX_SKILL_PROMPT_BYTES, buildSkillPromptSection } from './prompt'

export {
  toPublicMcpServer,
  toPublicSkill,
  toResolvedMcpServer,
  type AttachedSkill,
  type ResolvedMcpServer,
  type StoredMcpServer,
  type StoredSkillPack,
} from './types'
