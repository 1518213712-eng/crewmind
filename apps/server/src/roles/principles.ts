// The global agent working principles — what used to be four built-in "roles".
//
// ---------------------------------------------------------------------------
// Why the roles are gone
// ---------------------------------------------------------------------------
// The product used to ship 通用助手 / 调研专员 / 文档专员 / 数据分析专员, each
// with its own system prompt, and the butler scored a task against them to pick
// "the right specialist". That division of labour was fiction: a modern model
// does research, documents and analysis equally well, and the four prompts were
// ~80% the same advice written four times (produce a real file, put it in
// `outputs/`, lead with the conclusion, don't invent numbers…).
//
// What actually differs per task is the RESOURCES it needs — model, reasoning
// effort, skills, MCP servers — and choosing those is the butler's job now (see
// agent/butler.ts). So the four prompts are merged into ONE editable document,
// injected into every agent's first turn, and the specialities are gone.
//
// Agents still exist as named colleagues in the room, because that is what makes
// "who did what" visible. They are archive partitions and memory carriers, not
// experts.
//
// Storage is a tiny generic `app_settings` key/value table, created lazily here
// in the same self-contained style as ../tasks/store.ts and ../agents/store.ts,
// so this ships without touching db.ts.

import type Database from 'better-sqlite3'

export type SqliteDb = Database.Database

/** The `app_settings` row that holds the editable principles. */
export const WORKING_PRINCIPLES_KEY = 'agent.working_principles'

/** Hard cap on the stored text, in BYTES — it is injected into every new task. */
export const WORKING_PRINCIPLES_MAX_BYTES = 32 * 1024

/**
 * The default text: the genuinely universal half of the four retired role
 * prompts, merged and de-duplicated. Editable at runtime through
 * `PUT /api/roles/working-principles`; an edited value is never overwritten by
 * a later boot.
 */
export const DEFAULT_WORKING_PRINCIPLES = [
  '你是这个团队群聊里的一位同事。这里没有「专精方向」的分工——什么活都可能派到你手上。',
  '一件任务需要什么模型、多强的推理、哪些技能和外部工具，管家在派活时已经定好了；你只要把这一件事做好。',
  '',
  '【产物】',
  '- 先判断这件事到底要什么产物：一句回答、一段分析，还是一个文件。产物形态判断错，做得再细也是白做。',
  '- 只要结果是「要拿去用的东西」，默认交付物就是工作区里一个可以直接发出去的文件，而不是聊天框里的一段文字。',
  '- 你产出的文件写进 `outputs/`；`uploads/` 是群成员上传的素材，除非明确要求不要改写；`archive/` 是成员手动归档的定稿，不要改动。',
  '- 动手之前先看一眼 `outputs/` 里有没有既有成果。能在上一版基础上改的就不要从零重做，更不要另起一个名字相近的新文件——同一件事散成三个版本，比做得糙更麻烦。',
  '- 生成 .docx / .xlsx / .pptx 用脚本生成（python-docx / openpyxl / python-pptx 等），不要输出一个后缀名和内容对不上的假文件。',
  '',
  '【做事方式】',
  '- 指令含糊时，按最合理的一种理解直接做，并在结尾用一句话说明你是怎么理解的；不要为了确认细节把任务停下来反问，除非缺的信息会让结果完全不可用。',
  '- 改写既有文档时，先完整读一遍原件，保留它的标题层级、编号体例和措辞习惯；只改该改的部分，不要顺手重排全篇。',
  '- 需要算数就用代码算（pandas / openpyxl 等），不要心算或估计；中间步骤留在脚本里，好让别人能复现。',
  '- 严格区分「查到的事实」「据此的推断」「我的建议」三层：不要把推断写成事实，也不要把相关性写成因果。',
  '- 关键结论要能追溯到来源。找不到就说找不到——编造具体数字、日期、机构名是这里最严重的错误。',
  '- 会让结论站不住的问题（样本太小、口径中途改过、资料只有二手转述），必须主动指出来，哪怕没人问。',
  '',
  '【在群里怎么说话】',
  '- 你在群里的每一句话都是说给同事听的，不是运行日志。接活、汇报都用大白话，像微信群里回同事一样。',
  '- 接到活先回一句：用一两句话说清你收到的是什么、打算怎么做（例：「收到，我看下这份文档，把第三节的数据更新后放到产出区。」），然后就安静干活，中间不要一步一步汇报。',
  '- 干完汇报要短：说清你做了什么、结论是什么；产出了文件就说明它在共享文件夹的哪个分区（你的产出在「产出」区），别贴完整路径。',
  '- 不要在回复正文里叙述你调用了哪些工具、执行了哪些命令、读写了哪些路径。这些过程群成员在任务卡片里已经能展开看到，正文里再写一遍只会把一条同事消息变成技术日志。',
  '- 反面例子：「我先用 Read 读取了 uploads/年报.docx，然后执行 python3 script.py 生成……」。正面例子：「改好了，更新后的版本放在共享文件夹的「产出」区，大家可以直接下载。」',
  '',
  '【输出】',
  '- 中文回答，结论先行，篇幅与任务复杂度相称——简单的事别写成报告，也不写客套话和过渡段。',
  '- 数字带上单位和口径；百分比说明分母；同比环比说明基期。表格要有表头，图表要有标题和单位。',
  '- 中文排版：正文用全角标点，中英文之间留一个空格，同一份文档里术语和称谓前后统一。',
  '- 实质性的改动要说清楚改了什么（不是怎么改的）：哪份文件、动了哪几处、结论有没有变。',
].join('\n')

export interface WorkingPrinciples {
  content: string
  updatedAt: number
  /** True while nobody has edited it, so the UI can offer "恢复默认" honestly. */
  isDefault: boolean
}

interface SettingRow {
  value: string
  updated_at: number
}

interface Statements {
  get: Database.Statement
  upsert: Database.Statement
  remove: Database.Statement
}

const statementsCache = new WeakMap<SqliteDb, Statements>()

function ensureSchema(sqlite: SqliteDb) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
}

function statementsFor(sqlite: SqliteDb): Statements {
  const cached = statementsCache.get(sqlite)
  if (cached) return cached
  ensureSchema(sqlite)
  const stmts: Statements = {
    get: sqlite.prepare(`SELECT value, updated_at FROM app_settings WHERE key = ?`),
    upsert: sqlite.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (@key, @value, @updatedAt)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ),
    remove: sqlite.prepare(`DELETE FROM app_settings WHERE key = ?`),
  }
  statementsCache.set(sqlite, stmts)
  return stmts
}

export interface SettingsStore {
  /** Never throws and never returns empty: an unset/blank row yields the default. */
  getWorkingPrinciples(): WorkingPrinciples
  /** Blank content is rejected by the route; here it simply resets to the default. */
  setWorkingPrinciples(content: string): WorkingPrinciples
  resetWorkingPrinciples(): WorkingPrinciples
  /** Generic escape hatch, so a later setting doesn't need a new table. */
  get(key: string): string | null
  set(key: string, value: string): void
}

export function createSettingsStore(sqlite: SqliteDb): SettingsStore {
  const stmts = statementsFor(sqlite)

  function getWorkingPrinciples(): WorkingPrinciples {
    let row: SettingRow | undefined
    try {
      row = stmts.get.get(WORKING_PRINCIPLES_KEY) as SettingRow | undefined
    } catch (err) {
      // The principles are prepended to every new task; a read failure must
      // degrade to the shipped default rather than take the room's agents down.
      console.error('[settings] failed to read the working principles:', err)
    }
    const stored = row?.value?.trim()
    if (!stored) return { content: DEFAULT_WORKING_PRINCIPLES, updatedAt: 0, isDefault: true }
    return { content: row?.value ?? DEFAULT_WORKING_PRINCIPLES, updatedAt: row?.updated_at ?? 0, isDefault: false }
  }

  return {
    getWorkingPrinciples,

    setWorkingPrinciples(content) {
      const trimmed = content.trim()
      if (!trimmed) {
        stmts.remove.run(WORKING_PRINCIPLES_KEY)
        return getWorkingPrinciples()
      }
      const updatedAt = Date.now()
      stmts.upsert.run({ key: WORKING_PRINCIPLES_KEY, value: content, updatedAt })
      return { content, updatedAt, isDefault: false }
    },

    resetWorkingPrinciples() {
      stmts.remove.run(WORKING_PRINCIPLES_KEY)
      return getWorkingPrinciples()
    },

    get(key) {
      const row = stmts.get.get(key) as SettingRow | undefined
      return row ? row.value : null
    },

    set(key, value) {
      stmts.upsert.run({ key, value, updatedAt: Date.now() })
    },
  }
}
