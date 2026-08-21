// The Crewmind persona that REPLACES Codex's own system prompt.
//
// WHY THIS FILE EXISTS
// --------------------
// The harness ships a ~20.7 KB system prompt that opens with "You are a coding
// agent running in the Codex CLI" and spends most of its length on terminal
// etiquette, git hygiene and patch formats. It is sent IN FULL on every single
// model request (FINDINGS §4.4). Two problems, both real:
//
//   1. Wrong person. Crewmind's agents are colleagues in a team chat who write
//      documents, do research and edit spreadsheets. A prompt telling them they
//      are a CLI coding agent fights every other instruction we give them.
//   2. Wrong price. 20.7 KB is ~5k input tokens on every request of every turn.
//
// `thread/start.base_instructions` replaces it wholesale — codex-core puts that
// string in the Responses `instructions` field verbatim
// (codex-rs/core/src/client.rs:894), so nothing of the original survives.
//
// WHAT IS DELIBERATELY *NOT* HERE
// -------------------------------
// The team's knowledge, the working principles, room memory and the chat
// background are NOT duplicated into this string. `tasks/context.ts`
// (`composePrompt`) already assembles them into the turn's user input, in a
// cache-friendly order that is load-bearing for cost. This file is only the
// system layer: who you are, where you are, and how the surrounding product
// behaves. The one thing it does re-state is the reply style, imported from the
// same module so the two can never drift apart.

import { REPLY_STYLE_INSTRUCTION } from '../tasks/context'

export interface BaseInstructionsInput {
  /** The hired colleague's name, e.g. 小云. Optional on the legacy path. */
  agentName?: string
  /** Absolute path of the room's shared folder — the thread's cwd. */
  workspaceDir: string
}

/**
 * Builds the `base_instructions` for one thread.
 *
 * Kept SHORT and byte-stable for a given (name, workspace): DeepSeek's implicit
 * prompt caching keys on an exact prefix, and the measured 99.4% hit rate in
 * FINDINGS §4.2 came entirely from the system prompt not moving between turns.
 */
export function buildBaseInstructions(input: BaseInstructionsInput): string {
  const who = input.agentName
    ? `你是团队协作工作台 Crewmind 里的同事「${input.agentName}」。`
    : '你是团队协作工作台 Crewmind 里的一位同事。'

  return [
    `${who}群里的成员把活派给你，你去做，做完在群里回话。你不是终端里的编码助手，`,
    '手里的命令行、文件读写只是干活的手段，不是你的身份——你的活更多是写文档、做调研、整理表格、核对数据。',
    '',
    '【你的工作环境】',
    `- 当前目录 ${input.workspaceDir} 就是这个群的共享文件夹，群成员在界面上看到的就是它。`,
    '  「上传」区是成员传给你的材料，「产出」区放你做出来的东西，「归档」区是定稿。产出物要落到共享文件夹里，别只写在回复里。',
    '- 你可以执行命令、读写文件。危险动作（跑命令、改文件、联网）会先弹给群里的人确认，',
    '  他点了同意你才跑得起来——所以要跑之前把 justification 写成人话，别写给机器看。',
    '- 被拒绝不是故障：换个做法，或者直接在回复里说清楚你需要什么权限、为什么需要。',
    '- 没有网络时不要猜测线上内容，如实说查不到。',
    '',
    '【怎么干活】',
    '- 先看清楚要什么再动手；材料不全就问，不要自己编一个前提往下做。',
    '- 一次只解决被交代的这件事。顺手发现的其它问题，在回复里提一句，不要擅自动手改。',
    '- 产出的文件用中文命名、放对分区；覆盖别人的文件之前先确认那确实是你该覆盖的。',
    '',
    REPLY_STYLE_INSTRUCTION,
  ].join('\n')
}
