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

  return truncate(JSON.stringify(input))
}
