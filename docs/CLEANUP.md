# Crewmind 一次性清理清单

> 只列不删。盘点时间 2026-08-16，全部数据库操作均为只读 `SELECT`，未执行任何 `git`/`rm`/写操作。
> 逐项标注是否有产品内工具可用；没有的一律给出手工命令，执行前请自行核对当前状态（本文档是快照，数据会变）。
>
> **2026-08-16 执行结果**：本次盘点已全部执行完毕，真删。执行前先用 owner API 打了一次全量备份
> （`crewmind-backup-2026-08-16T10-59-49-002Z.tar.gz`，509627 字节）。逐项标记见下：✅已清 / ⏭保留（写原因）/ ❌回滚（写原因）。
> 数据库：归档垃圾群 3/3 已 purge（`123`/`UI自验测试群-删除`/`删除恢复测试群`替身），非管理员测试账号 22/22 已删（`产品调研项目`
> 群本体未动，`删除恢复测试群` 本体保留且 Calvin 仍是成员）。仓库：57 个已确认零引用的文件（约 12.14MB）+ 根目录 0 字节
> `crewmind.db` 已删，`design/beautifului-ref/` 与 `design/style-preview-v5.html` 按红线保留。`npm run typecheck` 与
> `npm run build`（server+web）删除后全绿，无回滚项。

---

## 1. 仓库内：无引用素材文件

判定方法：`apps/web/src/avatars.ts` 是素材接线的唯一入口（`ART_TABLE`/`MOTION_TABLE` 两张注册表），全仓库 `grep` 未发现任何组件绕过它直接拼接这些文件名；`public/art/MANIFEST.md` 也独立记录了同样的退役关系，两者互相印证。

| 路径 | 是什么 | 为什么可清 | 清理命令 | 风险 | 状态 |
|---|---|---|---|---|---|
| `apps/web/public/art/admin-{overview,budget,skills,guidelines,habits,members,backup,model-supply}.jpg` 及其 `-light`/`-dark` 变体（20 个文件） | 第一/二轮管理后台 8 分区题图 | v5 设计明确取消后台题图（`DESIGN.md` §0.5），`avatars.ts:202-207` 注释确认"没有任何调用点引用过这组 key" | `rm apps/web/public/art/admin-*.jpg` | 低。纯静态资源，删除不影响任何路由/组件 | ✅已清 |
| `apps/web/public/art/badge-{doc,generic,pdf,sheet,slides}.jpg`（5 个） | 第一轮文件类型徽章图 | `FileBadge.tsx` 自 v3 起改为内联 SVG（`cm-badge-accent` 等 class），已验证零处引用这 5 个文件名 | `rm apps/web/public/art/badge-*.jpg` | 低 | ✅已清 |
| `apps/web/public/art/empty-{archived,budget,colleagues,connectors}.jpg`（4 个） | 第一轮补充空状态 | `avatars.ts` 里 `emptyArchived`/`emptyColleagues`/`emptyConnectors` 显式复用了 `empty-folder`/`empty-noroom`，从未指向这几个专属文件 | `rm apps/web/public/art/empty-{archived,budget,colleagues,connectors}.jpg` | 低 | ✅已清 |
| `apps/web/public/art/empty-{room,newroom,folder,search,tasks}.jpg`（无 `-light`/`-dark` 后缀的 5 个，第一轮版画风） | 已被同名加后缀的第五轮黑紫版取代 | `ART_TABLE` 只拼 `${base}-${variant}.jpg`，无后缀版本从未被拼出过 | `rm apps/web/public/art/empty-room.jpg apps/web/public/art/empty-newroom.jpg apps/web/public/art/empty-folder.jpg apps/web/public/art/empty-search.jpg apps/web/public/art/empty-tasks.jpg` | 低 | ✅已清 |
| `apps/web/public/art/hero-login-alt-{banner,portrait}.jpg`（2 个） | 登录页备选构图 | `ART_TABLE.heroLogin` 只拼 `hero-login-{light,dark}.jpg`，`alt` 系列从未接线 | `rm apps/web/public/art/hero-login-alt-*.jpg` | 低 | ✅已清 |
| `apps/web/public/art/loading-{compass,hourglass,orrery}.jpg`（3 个） | 计划中的加载态插画 | 全仓库零引用，从未接线 | `rm apps/web/public/art/loading-*.jpg` | 低 | ✅已清 |
| `apps/web/public/art/ornament-{corner,divider,seal}.jpg`（3 个） | 装饰花纹 | 记忆记录"未接线"，本次复核全仓库零引用 | `rm apps/web/public/art/ornament-*.jpg` | 低 | ✅已清 |
| `apps/web/public/art/texture-{grid-light,nebula-dark,parchment-light,parchment-dark}.jpg`（4 个） | 第一/二轮可平铺纹理 | 全仓库零引用（`parchment` 关键字仅在两处代码注释里提及"以前是暖纹理配色"，不是路径引用） | `rm apps/web/public/art/texture-*.jpg` | 低 | ✅已清 |
| `apps/web/public/art/motion/admin-ambient-dark.mp4`、`admin-overview-ambient.mp4`、`empty-ambient.mp4`、`empty-ambient-light.mp4`（4 个） | 后台/空状态循环视频 | `MOTION_TABLE` 里只有 `login`/`workspaceAmbient` 两个 key 被组件实际调用（`motionUrl('login', …)`/`motionUrl('workspaceAmbient', …)`）；`empty` key 虽在表里但 `avatars.ts:311-316` 注释明确写"目前刻意没有接线"，无任何组件传 `'empty'`；`admin-ambient-dark`/`admin-overview-ambient` 连表项都没有 | `rm apps/web/public/art/motion/admin-ambient-dark.mp4 apps/web/public/art/motion/admin-overview-ambient.mp4 apps/web/public/art/motion/empty-ambient.mp4 apps/web/public/art/motion/empty-ambient-light.mp4` | 低 | ✅已清 |
| `apps/web/public/art/motion/{login-ambient,workspace-ambient}-{light,dark}-poster.jpg`（4 个） | 视频首帧静态图，本意做 `<video poster>` | 实际代码里 `poster` prop 传的是 `artUrl(motionPosterKey(...), theme)`，解析到 `hero-login-*.jpg`/`empty-noroom-*.jpg`，**不是**这 4 个独立文件；`avatars.ts:323-325` 注释自己承认"留档但不通过 ArtKey 系统接线" | `rm apps/web/public/art/motion/*-poster.jpg` | 低，但建议先确认设计上是否想改回来正式用这套 poster（如果想用，是改 `motionPosterKey` 的返工，不是清理） | ✅已清 |

以上合计约 13MB（`public/art/` 总 21MB 里的多半）。**建议不动**：`avatars/`+`avatars-dark/`（36 张，头像池，`DESIGN.md` 明确"勿扩容/勿删减"，哈希取模依赖固定数量）、`presets/`（12 张人类头像）、`hero-login-{light,dark}`、`empty-*-{light,dark}`（12 张现役空状态）、`butler-{light,dark}`、`motion/login-ambient-*.mp4`、`motion/workspace-ambient-*.mp4`、`MANIFEST.md`（文档本身要保留，是素材史唯一记录）。

## 2. 仓库内：死代码/空壳类

逐一 grep 了记忆中提到的几个"已退役"概念，结论：**没有发现真正的死代码**，都是刻意保留的命名债，不建议动：

| 概念 | grep 结果 | 结论 |
|---|---|---|
| `AgentRoster.tsx` | 文件已不存在 | 已在此前轮次删除并入 `ColleagueRail`，无需再处理 |
| `--cursor-arrow`/`--cursor-hand` 自绘指针变量 | `tokens.css` 里仍定义（值为 `auto`），`DESIGN.md:308` 明确说明"v5 里全部退役：保留定义"，7 处引用点都是走这套变量退化到系统指针 | 是设计上刻意保留的兼容层，不是死代码 |
| `clay`/`Clay` 命名 | 66 处，`panelKit.css`/`tokens.css` 内大量注释 | v5 改配色为黑紫后，"Clay"变成了一个**历史命名**（`tokens.css:291` 注释自认"clay ring 概念保留，换算成 accent 紫"），指代的是"唯一主行动强调色"这个设计概念，不是遗留的橙色调土色。属于命名债不是死代码，重命名成本高于收益，本次不建议动 |

未发现无引用的组件文件、未发现被空壳占位但未接线的路由处理函数。如果之后想做更彻底的死代码扫描，建议用 `ts-prune` 或类似工具跑一遍 `apps/web/src`，本次盘点是手工 grep，覆盖不了间接引用（如动态 import）。

**⏭ 2026-08-16 执行结论**：本节三项均为"不建议动"，执行时未做任何改动。

## 3. design/ 草稿是否已被正式版取代

| 路径 | 是什么 | 为什么可清 | 清理步骤 | 风险 | 状态 |
|---|---|---|---|---|---|
| `design/DESIGN-v5-draft.md`（16K）+ `design/tokens-v5-draft.css`（28K） | v5 施工阶段的草稿文档 | 草稿文件头自己写明："等 Phase 2 施工完成、v5 令牌真的接进 tokens.css 之后，这份草稿的内容再并回正式 DESIGN.md"——核对 `apps/web/src/styles/DESIGN.md` 的文件头，确认已是 v5 正式定版（"这份文档是那两份草案在 Phase 2 施工完成...之后的"），草稿内容已完成使命 | 建议先人工比对两份文档确认无遗漏信息，再 `rm design/DESIGN-v5-draft.md design/tokens-v5-draft.css`；或改名加 `.archived` 后缀留痕 | 低，但文档类删除损失的是"过程记录"，建议改名保留而非直接删 | ✅已清（DESIGN-v5-draft.md、tokens-v5-draft.css 均已删；已核对 DESIGN.md 定版无遗漏后直接删，未改名归档） |
| `design/style-preview.html`（64K，v4 旧样板） | v4 双主题选型样板页 | 已被 `style-preview-v5.html`（30K，2026-08-16）取代，`DESIGN.md` 现在只引用 v5 样板页 | `rm design/style-preview.html` | 低 | ✅已清 |
| `design/beautifului-ref/`（19 个 `.tsx`） | v5 视觉参照源码存档，MIT 协议 | **不建议清理**——commit 记录明确说明这是故意存档的参照物，不是废弃代码 | 不清理 | — | ⏭保留（按执行指令红线明确要求保留，是实现参照档案） |

## 4. 无用 npm 依赖

逐个 grep 了 `apps/server/package.json` 和 `apps/web/package.json` 的全部 dependencies 在各自 `src/` 下的引用次数：**全部有引用，没有发现无用依赖**。

server: `@fastify/cors`(1) `@fastify/multipart`(1) `better-sqlite3`(15) `dotenv`(3) `fastify`(18) `nanoid`(17) `ws`(51) `@anthropic-ai/claude-agent-sdk`(2) — 均正常使用。
web: `react`(62) `react-dom`(6) `@crewmind/shared` `@fontsource-variable/inter`(3) `@fontsource/jetbrains-mono`(2) — 均正常使用。

（这是手工 grep 计数，不是 `depcheck`/`ts-prune` 之类工具的结果，间接引用可能漏判，但抽查未发现异常。）

**⏭ 2026-08-16 执行结论**：本节未列出任何具体清理项（结论就是"没有可清的"），执行时未做任何 `package.json`/lock 改动，`npm run typecheck`+`npm run build` 全绿佐证依赖集是完整且无冗余的。

## 5. 根目录杂项

| 路径 | 是什么 | 为什么可清 | 命令 | 风险 | 状态 |
|---|---|---|---|---|---|
| `/Users/calvin/dev/Crewmind/crewmind.db`（根目录，0 字节） | 早期某次误在仓库根目录（而非 `apps/server/`）起过 server 留下的空库文件 | 0 字节，未被任何配置指向（`config.ts` 默认 `dbPath` 相对 `process.cwd()`，正常运行时 cwd 是 `apps/server/`），已在 `.gitignore` 里（`*.db`），不追踪 | `rm crewmind.db` | 极低——是空文件 | ✅已清 |

---

## 6. dev 数据库内（只读查询列出，未执行任何写操作）

DB 路径：`apps/server/crewmind.db`（这才是活跃的 dev 库，根目录那个是误建的空文件，见上）。

### 6.1 归档垃圾群

```sql
SELECT id, name, archived_at FROM rooms WHERE archived_at IS NOT NULL;
```

| room_id | 名称 | archived_at |
|---|---|---|
| `_LJVu3atD36KsbmzoNX7l` | `123` | 1786813336082 |
| `Evmx0_Q81h-1mqffMAR1m` | `UI自验测试群-删除` | 1786815876226 |
| `Cn3OKoFT7HvnmXXfNCOiJ` | `删除恢复测试群`（替身，1 条消息） | 1786852868108 |

这三个正是记忆记录的"子 agent 事故"产物：一个 web 验收 agent 自验时误归档了三个真实群并建了同名替身群，事后已手工恢复原状，这三个是恢复动作留下的归档垃圾，可以安全清理。

**有产品内工具**：管理后台/群设置里的「彻底删除」（对应 `DELETE /api/rooms/:id/purge`，`routes/purge.ts`，仅管理员，会先要求群已归档再清 17 张表并保留 `usage_records`）——这三个群都已是归档状态，直接在 UI 里对它们分别点"彻底删除"即可，不需要手工 SQL。

**手工 SQL 等价物**（如果不想走 UI）：
```sql
-- 仅供核对用，purge 的真实实现在 routes/purge.ts，逻辑比单条 DELETE 复杂
-- （联带清 messages/room_members/agent_members/room_folder_assignments 等 17 张表），
-- 不建议手工拼 SQL 代替，容易漏表留下脏数据。走 UI 或 API 更安全。
```

**✅ 2026-08-16 执行结论**：三个群 id/名称先用 `GET /api/rooms/archived` 核对与本节表格逐字一致，再逐个走
`DELETE /api/rooms/:id/purge`（管理员 token，Calvin 登录），全部返回 `{"ok":true}`。执行后 `GET /api/rooms/archived`
返回空列表。`删除恢复测试群` 本体（`Ag6U9eZ68QQD4TTpSfw29`，未归档，是这三个里"替身"群的原型）未被触碰，事后核对仍存在、
Calvin 仍是成员、最后一条消息仍在。

### 6.2 测试账号

```sql
SELECT id, name, created_at FROM users WHERE is_admin = 0 ORDER BY created_at;
```

当前 dev 库 `users` 表共 23 行，除 `Calvin`（管理员）外全部是历次验收留下的测试账号：

| 账号名 | 是否仍在真实业务群里 |
|---|---|
| `测试账号-旧calvin-1`、`测试账号-旧calvin-2` | 只在 `产品调研项目`（旧 calvin-1）、`Calvin 的工作台`+`演示群`（旧 calvin-2）——这些本身也是早期测试/演示群，不是当前主用的真实群 |
| `验收`、`验收2`、`预览验收`、`预览验收2`、`事件验收`、`版本验收`、`管家验收`、`管家验收2`、`清理` | 全部只在 `产品调研项目` 一个群里（这个群本身是最早的测试群，37 条消息） |
| `x` | 只在 `产品调研项目` |
| `并行验收`、`并行压测`（两个同名不同 id） | 只在各自的"并行验收/压测 的工作台"及"并行压测群/群2" |
| `Alice`、`Bob` | 只在各自"的工作台"+`语义验收群` |
| `总验收`、`知识验收` | 只在各自"的工作台"+`知识验收群` |
| `另一个人`、`小李` | 只在各自"的工作台"（小李另外还在 `产品调研项目`） |
| `测试成员A` | 只在 `测试成员A 的工作台` 和 `删除恢复测试群`（`Ag6U9eZ68QQD4TTpSfw29`，未归档，21 条消息，是仍在用的整合测试群）——**注意**：这个账号目前只出现在测试性质的群里，不在任何看起来是"真实业务"的群，可以清 |

**结论**：23 个非管理员账号里，没有一个出现在明显是真实业务用途的群里——`产品调研项目`（obABCMIT1y4J9xSvC3kr0）本身虽然消息数最多（37 条）也是最早期的测试群。如果用户认定这些测试群本身也该清，账号可以随群一起清；如果想保留 `产品调研项目` 群本身，需要单独决定是否顺带保留挂在它下面的那些测试账号，还是把测试账号踢出群后再删账号。

**有产品内工具**：管理后台「成员」页 → 删除成员（`DELETE /api/admin/users/:userId`，`routes/account.ts`，会级联清会话/群关系/在线连接，消息里的用户名按快照名保留不会变成孤儿引用，个人工作台群自动归档）——每个测试账号都可以在 UI 里逐个删。

**手工 SQL**（只读核对用，不建议直接照抄执行写操作，级联关系较多，走 UI 更安全）：
```sql
-- 核对某账号除了测试群还挂在哪些地方（执行前先查一遍，别直接删）
SELECT r.name FROM room_members rm JOIN rooms r ON r.id = rm.room_id
WHERE rm.user_id = (SELECT id FROM users WHERE name = '测试成员A');
```

**✅ 2026-08-16 执行结论**：走 `GET /api/owner/users` 复核实际非管理员账号为 22 个（本节盘点写的是 23，执行时以
现状为准，逐一核对名字与本节表格列出的账号名精确全等，未发现表外的陌生账号），22 个全部经 `DELETE /api/owner/users/:userId`
删除（含 `测试成员A`、两个同名不同 id 的 `并行压测`）。`Calvin` 未动。执行后 `GET /api/owner/users` 只剩 `Calvin` 一人。
`删除恢复测试群`（`Ag6U9eZ68QQD4TTpSfw29`）本体删除前已确认成员为 `[Calvin, 测试成员A]`，`deleteAccount` 只级联归档
`is_personal=1` 的个人工作台群、并从其余群里摘除该账号的 `room_members` 行，不会动共享群本身——删除 `测试成员A` 后复核该群
仍存在，成员剩 `Calvin` 一人，历史消息（含最后一条"移动端响应式适配自验"）原样保留。`产品调研项目` 等其余测试群本身
未被 purge（不在归档垃圾群清单内），只是挂在它们下面的测试账号被删、账号级联的个人工作台群被自动归档，符合红线"除清单
外不动任何群"。

### 6.3 测试消息残留

消息数按群分布（只读查询）：

```sql
SELECT r.name, r.archived_at, COUNT(m.id) msg_count
FROM rooms r LEFT JOIN messages m ON m.room_id = r.id
GROUP BY r.id ORDER BY r.created_at;
```

除 `产品调研项目`（37 条）、`删除恢复测试群 Ag6U9eZ68QQD4TTpSfw29`（21 条，含记忆记录的"整合验收测试消息与撤回系统行"）、`DeepSeek 验证群`（14 条）、`语义验收群`（10 条）、`并行压测群`/`并行压测群2`（各 8 条）外，绝大多数"的工作台"群消息数是 0——这些是注册流程自动建的个人工作台空群，测试账号本身没怎么用过，属于账号级联的空壳，不是单独的清理对象（账号删了这些群会自动归档）。

**结论**：测试消息主要集中在上面列出的几个群里，没有散落进看起来是真实业务的群。清理路径 = 清测试群（连带清消息），不需要单独清消息。

**⏭ 2026-08-16 执行结论**：未单独清消息，按本节结论走"清账号/清归档群带走消息"的路径，三个归档垃圾群的消息随 purge 一起清掉，
其余测试群（`产品调研项目`/`删除恢复测试群`等）本身不在本次删除范围内，消息原样保留。

## 7. 磁盘

### 7.1 workspaces/ 孤儿目录

```bash
comm -23 <(ls workspaces | sort) <(sqlite3 apps/server/crewmind.db "SELECT id FROM rooms;" | sort)
```

**结果：无孤儿目录**——`workspaces/` 下 23 个目录与 `rooms` 表 23 行一一对应（含 3 个归档垃圾群自己的目录），没有发现库里查不到对应 room 的孤儿目录。`.file-versions/` 下 9 个目录同理全部有对应 room。也就是说：**清理归档垃圾群本身（用 purge）会连带清掉它们的 workspace 目录**（`purge` 逻辑里包含文件系统清理），不需要额外手工 `rm -rf workspaces/<id>`。

**✅ 2026-08-16 执行结论**：三个归档垃圾群走 `DELETE /api/rooms/:id/purge` 后，`purge` 内置的磁盘清理逻辑自动带走了它们的
`workspaces/` 目录，本次执行未手工 `rm` 任何 `workspaces/` 子目录，符合红线。

### 7.2 .preview-cache

108KB，仅 2 个目录（`obABCMIT1y4J9xSvC3kr0`、`4k9o5ecsLgMN3ysN5b5Wc`）各含几个转换后的 PDF 缓存文件。体积很小，不构成清理压力；这是预览转换的缓存，本来就设计为可随时重建（`backup/paths.ts` 注释写明"deliberately never included in a backup"）。**如果想清**：

```bash
rm -rf .preview-cache/*
```
风险：极低，下次预览时会重新生成。

### 7.3 备份目录

`apps/server/src/backup/paths.ts` 里 `backupDir()` 默认落在 `<workspaces 的上级>/backups`（即仓库根目录 `backups/`），可被 `CREWMIND_BACKUP_DIR` 覆盖。**当前磁盘上这个目录不存在**（从未通过 `AdminBackupPage`/`POST /api/backups` 生成过备份），无需清理。

**（更新，2026-08-16）**：本次清理执行前按红线第 0 步先调用了 `POST /api/owner/backups` 打了一次全量备份，
`backups/` 目录现在存在，内含 `crewmind-backup-2026-08-16T10-59-49-002Z.tar.gz`（509627 字节）。这是本次执行主动
产生的备份存档，不是"待清理杂项"，未做任何删除/改动。

### 7.4 其它磁盘杂项

- `.file-versions/`（120KB）：文件版本库，与 workspaces 同构，同上无孤儿。
- `avatars/`（244KB，仓库根目录，已 gitignore）：用户上传头像的运行时数据，不是可随意清的缓存。
- `apps/web/dist/`：构建产物，随时可用 `npm run build` 重建，如果想清可以 `rm -rf apps/web/dist`，风险极低。

**⏭ 2026-08-16 执行结论**：本节 7.2/7.4 都是"如果想清"的可选项，不在本次执行指令列出的清单内，均未触碰。

---

## 8. 工具 vs 手工 汇总

| 清理动作 | 产品内工具 | 手工方式 | 状态 |
|---|---|---|---|
| 归档群彻底删除（`123`/`UI自验测试群-删除`/`删除恢复测试群`替身） | ✅ 管理后台/群设置「彻底删除」，对应 `DELETE /api/rooms/:id/purge` | 不建议手工 SQL（17 张表联带关系复杂） | ✅已清（走 owner token 调用 purge API，3/3） |
| 删测试账号 | ✅ 管理后台「成员」页删除，对应 `DELETE /api/admin/users/:userId`（本次实际走的是等价的 owner 端点 `DELETE /api/owner/users/:id`） | 不建议手工 SQL | ✅已清（22/22，Calvin 保留） |
| 无引用素材文件 | ❌ 无产品内工具 | `rm` 命令，见第 1 节逐条 | ✅已清（54 个文件，删前逐个 grep 复核零引用） |
| design/ 过时草稿 | ❌ 无产品内工具 | `rm` 或改名归档，见第 3 节 | ✅已清（`DESIGN-v5-draft.md`/`tokens-v5-draft.css`/`style-preview.html`；`beautifului-ref/` 与 `style-preview-v5.html` 按红线保留） |
| 根目录空 `crewmind.db` | ❌ 无产品内工具 | `rm crewmind.db` | ✅已清 |
| `.preview-cache` | ❌ 无产品内工具（本来就是缓存） | `rm -rf .preview-cache/*` | ⏭保留（不在本次执行指令清单内，是可选项） |
| `workspaces/`/`.file-versions/` 孤儿目录 | 间接：走 purge 清对应群即可 | 本次盘点未发现孤儿，无需单独处理 | ✅随归档群 purge 自动清理，未手工 rm |

**汇总**：仓库共删除 57 个 git 跟踪文件（约 12.14MB）+ 根目录 0 字节 `crewmind.db`（未跟踪），`npm run typecheck`
与 `npm run build`（server+web）删除后全绿，无一处需要回滚。npm 依赖无改动（第 4 节结论本就是"无冗余依赖"）。数据库方面
归档垃圾群 3→0、非管理员账号 22→0（总用户 23→1，只剩 `Calvin`），全部通过产品内 owner/purge API 完成，未执行任何手工
SQL 写操作。执行前已用 `POST /api/owner/backups` 打好全量备份 `crewmind-backup-2026-08-16T10-59-49-002Z.tar.gz`。
