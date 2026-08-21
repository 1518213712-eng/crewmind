/*
 * 工作台本地 slash 命令注册表（A15，GAP-WORKBENCH.md 线 3）。
 *
 * 纯前端、纯数据，不进协议——跟 Claude Code 90+ 命令那条对标线的最小子集：
 * 常用的几个操作在这个会话里已经各有一个按钮/入口了（中断、重试、文件、
 * 模型…将来），slash 只是给它们加一条键盘可达的路，不新造能力。
 *
 * 执行逻辑（WorkbenchComposer.tsx runSlashCommand）负责把 id 映射到真正
 * 调用哪个 action；这份文件只管"有哪些命令、叫什么、什么时候可用"。
 */

export interface SlashCommandContext {
  canCancelTask: boolean
  canRetryTask: boolean
  hasAgent: boolean
}

export interface SlashCommand {
  id: 'new-session' | 'cancel' | 'retry' | 'model' | 'files' | 'clear'
  /** 完整触发词，含前导 '/'——就是要输进去的那几个字。 */
  trigger: string
  hint: string
  disabled?: (ctx: SlashCommandContext) => boolean
}

export const WORKBENCH_SLASH_COMMANDS: SlashCommand[] = [
  { id: 'new-session', trigger: '/新会话', hint: '开一个新的工作台会话' },
  { id: 'cancel', trigger: '/中断', hint: '中断正在跑的任务', disabled: (ctx) => !ctx.canCancelTask },
  { id: 'retry', trigger: '/重试', hint: '重试上一个失败/中断的任务', disabled: (ctx) => !ctx.canRetryTask },
  { id: 'model', trigger: '/模型', hint: '换这位同事用的模型', disabled: (ctx) => !ctx.hasAgent },
  { id: 'files', trigger: '/文件', hint: '打开本次会话的文件' },
  { id: 'clear', trigger: '/清空输入', hint: '清空输入框' },
]

/** 输入框整体内容（含前导 '/'）才算在打 slash——一旦出现空格或非命令字符就不算，
 *  跟 mention 那种"任意位置触发"的用法有意区分开，模仿 Slack/Discord 的"行首斜杠"惯例。 */
export function isSlashQuery(text: string): boolean {
  return /^\/[^\s]*$/.test(text)
}

export function matchSlashCommands(text: string): SlashCommand[] {
  const q = text.trim()
  if (!q || q === '/') return WORKBENCH_SLASH_COMMANDS
  return WORKBENCH_SLASH_COMMANDS.filter((c) => c.trigger.startsWith(q) || c.trigger.includes(q.slice(1)))
}
