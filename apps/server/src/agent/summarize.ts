const MAX_LEN = 120

function truncate(text: string, max: number = MAX_LEN): string {
  return text.length > max ? text.slice(0, max) : text
}

/**
 * Builds the human-readable one-liner shown on a tool_use event card.
 */
export function summarizeToolUse(name: string, input: unknown): string {
  const obj = (input && typeof input === 'object' ? (input as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >

  if (name === 'Bash') {
    const command = typeof obj.command === 'string' ? obj.command : ''
    return truncate(command)
  }

  if (name === 'Edit' || name === 'Write' || name === 'Read') {
    const filePath = typeof obj.file_path === 'string' ? obj.file_path : ''
    return truncate(filePath)
  }

  if (name === 'Skill') {
    // Input is `{"skill":"crewmind-task-skills:<dir>"}`; the raw JSON reads
    // like debug output on the task card, so show just the skill's own name.
    const skill = typeof obj.skill === 'string' ? obj.skill : ''
    const bare = skill.includes(':') ? skill.slice(skill.indexOf(':') + 1) : skill
    return truncate(bare ? `使用技能 ${bare}` : '使用技能')
  }

  return truncate(JSON.stringify(input))
}

/** Tools whose use means the agent WROTE a file. Read is deliberately absent:
 *  two tasks reading one file is not contention, only two writers are. */
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/**
 * The workspace path a tool call wrote to, or undefined when the call did not
 * write a file. Feeds file-contention detection between parallel tasks.
 */
export function writtenFilePath(name: string, input: unknown): string | undefined {
  if (!WRITE_TOOLS.has(name)) return undefined
  if (!input || typeof input !== 'object') return undefined
  const filePath = (input as Record<string, unknown>).file_path
  return typeof filePath === 'string' && filePath ? filePath : undefined
}
