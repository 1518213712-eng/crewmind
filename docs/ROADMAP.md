# Crewmind 路线图

> 2026-08-16 整理。信息来源：git 提交史、`apps/web/src/styles/DESIGN.md`、
> `apps/web/public/art/MANIFEST.md`、`packages/shared/src/protocol.ts` 注释与交接记录。
> 优先级：P0 = 部署前必做；P1 = 已定案、排队中；P2 = 已立项、依赖前序。

## 已立项待做

| 优先级 | 事项 | 一句话背景 | 涉及模块 |
|---|---|---|---|
| P0 | **HttpOnly 双模鉴权** | 现在 token 存 localStorage + `Authorization: Bearer`，对外部署前必须改成 web 走 HttpOnly cookie、原生端保留 Bearer 通道的双模并存（是并存，不是取代——三平台愿景里 iOS/macOS 壳依赖 token 通道）。 | `apps/server/src/auth.ts`、`routes.ts`、`wsHub.ts`；`apps/web/src/store/AppContext.tsx` |
| P1 | **总控面板升级** | `deploy/` 控制台从"装机工具"升级为服务器拥有者的运营台：用户库查看、重置密码、邀请码管理、三端版本选择性更新、备份集成（现有备份/恢复端点接进控制台 UI）。 | `deploy/console.mjs`、`deploy/lib/`；`apps/server/src/backup/`、`accounts/`、`routes/backup.ts` |
| P1 | **Mac mini 迁移三步** | 把服务迁去常驻的 Mac mini：备份 → 控制台一键部署 → 恢复；也是对备份/部署/恢复整链的一次真实演练（zip 降级格式至今未测，macOS 恒 tar.gz）。 | `deploy/`、`apps/server/src/backup/`、`scripts/tunnel.sh` |
| P2 | **移动端响应式 + PWA** | 现在只保证 ≤900px 不破版 + 触控基础（DESIGN.md §9），真正的移动布局（侧栏抽屉化、composer 适配）与 PWA（manifest / service worker / 安装横幅）未做；是三端愿景里"网页端在手机上先能用"的一步。 | `apps/web/src/styles/`（全站断点）、`apps/web/index.html`、Vite 构建配置 |
| P2 | **macOS / iOS 壳** | 三平台愿景的原生两端：数据与业务逻辑全在服务端，壳只需登录 + 视图层，同账号天然同步；依赖 HttpOnly 双模鉴权先落地（原生端用 token 通道）。 | 新客户端目录/仓；服务端无需大改（Bearer 通道已预留） |

## 技术债

| 事项 | 一句话背景 | 涉及模块 |
|---|---|---|
| **群记忆只增不减** | 每个完成的任务往群记忆追加一行摘要（刻意零模型调用的拼装文本），没有淘汰/压缩机制，长寿群的记忆注入会越吃越多上下文。 | `apps/server/src/agents/memory.ts`、`tasks/context.ts`（`CREWMIND_ROOM_MEMORY_ENTRIES` 只是条数上限，不是治本） |
| **面板重复声明 `--shadow-overlay`** | 十余个面板 CSS 各自写了同值的 `box-shadow: var(--shadow-overlay)` 声明（同值非 bug），违背"材质集中在 glass.css 一处"的纪律，换阴影档位时要改一片。 | `apps/web/src/styles/` 下 accountPanel / composer / conflictDialog / dropdown / memberPanel / schedulePanel / roomArchive / searchPanel / usage / messageSelect / modelPicker 等 |
| **后台概览横幅 reduced-motion 回落图裁切** | 概览页氛围视频横幅在 `prefers-reduced-motion` 下回落成 `emptyRoom` 空画框插画，被 928×120 的窄条 `object-fit: cover` 裁得只剩两条竖线；修法是把已留档的 `workspace-ambient-*-poster.jpg` 正式收进 `ART_TABLE` 并改 `MOTION_TABLE.workspaceAmbient.poster` 指向（MANIFEST.md 第六轮已写明）。 | `apps/web/src/components/admin/AdminSystemPage.tsx`、`AmbientMedia.tsx`、`avatars.ts`、`styles/adminPages.css` |
| **Claude Code 订阅额度探测未真实验证** | `GET api.anthropic.com/api/oauth/usage` 探测是从 Claude Code CLI 逆向实现的，本机一直没有 Claude 登录凭证，从未真机跑通；首要验证 `utilization` 单位到底是 0–100 还是 0–1（代码按 0–100 假设），undocumented 端点有漂移风险。 | `apps/server/src/providers/quota.ts`（`claude login` 后即可验） |

## 已完成但值得知道的近期里程碑（倒序）

- 氛围视频回归工作台（主空态卡 + 后台概览横幅）＋ v5 收尾两轮（8a372c6…7e4e6d0）
- UI v5「黑+紫」全站落地：设计系统、聊天区/侧栏/后台换装、62 张素材族、部署控制台配色对齐（4fad26a…db7409d）
- 群文件夹（每用户）＋ 归档群彻底删除 purge 全栈（ec5b552、075efe0、7c51852）
- 一键部署图形控制台 deploy/（4d193cd）
- 管理员删除成员全栈（e5e4743、0ee488e）
- 撤回 / 已读 / 群预览 / 发送回执 / 编辑器主题五项契约与落地（52e76a1、0b8df9e、aab6b23、6279c0e）
- 头像语言统一为几何徽章族（a5f6d54）
