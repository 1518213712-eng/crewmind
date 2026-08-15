// Barrel for the agent-member feature (agents as room colleagues).
//
// NOTE the plural: `agents/` owns WHO the agents are — hiring, memory,
// retirement — while the singular `agent/` owns HOW a turn runs — runtimes,
// the butler, the dispatch manager. Import from here rather than reaching into
// the individual modules.

export {
  listCapabilities,
  namesForCapabilities,
  selectCapabilities,
  setCapabilityDatabase,
  setCapabilityRegistry,
  type AvailableCapabilities,
  type CapabilityRegistry,
  type CapabilitySelection,
} from './capabilities'
export { DEFAULT_CONTEXT_WINDOW, contextUsageFor, contextWindowFor } from './contextLimits'
export {
  buildCompactSummary,
  buildFarewell,
  buildModelSwitchSummary,
  buildPackedSummary,
  buildTaskDigest,
  digestHeadline,
  firstParagraph,
  renderRoomMemory,
  type TaskDigestInput,
} from './memory'
export {
  createAgentMemberService,
  type AgentMemberService,
  type AgentMemberServiceDeps,
  type ArchiveResult,
  type HireInput,
  type HireResult,
} from './service'
export {
  createAgentMemberStore,
  normalizeAgentName,
  type AgentMemberPatch,
  type AgentMemberRow,
  type AgentMemberStore,
  type NewAgentMemberInput,
  type StatusFilter,
} from './store'
