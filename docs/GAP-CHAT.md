# GAP-CHAT · 群聊对标 IM 差距清单

> 用户原话：「群聊要像 WeChat、Telegram、WhatsApp 一样，有即时通讯软件的所有用户体验」。
> 这份文件是**可直接派工的差距清单**，不是设计稿。每条 = 一句话规格 + 涉及模块 + 量级 + 对标出处。
>
> 量级：**S** ≤ 半天 · **M** 1–2 天 · **L** 3 天以上。
> 对标出处：WX = WeChat，TG = Telegram，WA = WhatsApp。
>
> 调研方法：读码（`protocol.ts` / `Timeline.tsx` / `ChatMessageBubble.tsx` / `Composer.tsx` /
> `RoomList.tsx` / `db.ts` / `wsHub.ts`）+ 浏览器实测（验收员小验账号，dm 房 + 删除恢复测试群，
> 只看不发 @）。注意 :5173 上跑的是 `vite preview`（静态 dist），实测行为可能略滞后于源码——
> **以源码结论为准**，实测只做交叉验证。
>
> **不重复列**：F1 线在做的「群重命名 / 工作台会话管理 / 横向滑动修复」。

---

## 1. 现状核实（逐条查过，不是照抄）

| 能力 | 真伪 | 落点 |
|---|---|---|
| 文本消息 / 乐观发送 / 发送中·失败重试 | ✅ 真 | `ChatMessage.clientMsgId`；`ChatMessageBubble` 的 `pending` 属性，失败红标可点重试 |
| 文件消息 | ✅ 真 | `ChatMessage.file: MessageFile`，`FileMessage.tsx` |
| 图片内联 + 灯箱 | ✅ 真 | `ImageBubble.tsx`（灯箱挂 body，Esc 关） |
| 撤回（2 分钟） | ✅ 真 | `RECALL_WINDOW_MS`，`recall_message` 帧，服务端 SQL 层保证幂等 |
| 已读 + 未读徽章 + 「以下是新消息」 | ✅ 真 | `read_state` 表 + `mark_read` 帧 + `room_preview` 帧；底部哨兵 IntersectionObserver 节流上报 |
| @提及高亮 + 提示音 | ⚠️ 真但脆 | 判定是**显示名的大小写不敏感子串匹配**（`textMentionsUser` / db.ts 的 `needle`）。没有结构化提及实体：改名即失效、名字是别人名字子串会误命中、无「@所有人」 |
| 合并转发 | ✅ 真 | `ForwardBundle` + `ForwardCard.tsx`，记录与文件都在转发时**复制**进目标群 |
| 搜索 | ⚠️ 只有全局 | `⌘K` 全局搜索（`/api/search`，支持 `roomId` 参数但界面没用）。**没有群内搜索入口；命中后只 `selectRoom`，不定位到那条消息** |
| 右键菜单 / 长按菜单 | ✅ 真 | 实测菜单项只有：复制 / 多选 / 转发 /（自己 2 分钟内）撤回 /（任务消息）查看过程 |
| 私聊 dm | ✅ 真 | `Room.kind='dm'`，无 agent、无 @、幂等创建 |
| 群文件夹 | ✅ 真 | per-user，REST-only（`/api/me/folders`），拖拽 + 手机长按 |
| 归档 / 恢复 | ✅ 真 | 侧栏「已归档」分区 |
| 截图粘贴 + 标注 | ✅ 真 | `Composer.handlePaste` → `ImageAnnotator.tsx` |
| 「正在输入…」 | ⚠️ 只有 agent | `RoomView` 从 `running` 任务推导，是「同事在干活」的尾巴。**人类打字不广播** |
| 通知 | ⚠️ 部分 | 网页 `Notification` + Tauri 壳原生通知 + tab 标题计数 + favicon 红点。**无离线推送、无通知粒度设置** |
| 历史加载 | ❌ 缺 | `room_history` 固定给**最近 200 条**（`wsHub.ts:396`），无 `before` 游标、无上滑加载更多。老群直接看不到早期消息 |
| 草稿 | ❌ 缺 | `Composer` 的 `text` 是组件本地 `useState`，实测切房间即丢；localStorage 无 draft 键 |
| 置顶会话 / 免打扰 | ❌ 缺 | 全仓库无 `pinned` / `muted` 的会话概念（habits 的 pinned 是另一回事） |
| 会话行菜单 | ⚠️ 三项 | 群设置·私聊详情 / 移动到… / 删除群聊·退出私聊 |

---

## 2. Wave A —— 纯前端或小协议，日常最高频

> 判据：不引入新基础设施，最多在 `protocol.ts` 加字段 / 加一张 per-user 小表。
> 这一波做完，群聊「像 IM」的主观感受提升最大。

| # | 规格（一句话） | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| **A1** | **引用回复**：`ChatMessage` 加 `replyTo?: { messageId, senderName, digest }`（发送时服务端快照摘要，原消息被撤回也不回溯）；气泡顶部一条可点的引用条，点击定位原消息 | `protocol.ts`(ChatMessage 节) · `db.ts`(messages 加列) · `wsHub.ts`(send_message 加字段) · `ChatMessageBubble.tsx` · `Composer.tsx`(引用态) · `message.css` | M | WX/TG/WA 全有，IM 第一刚需 |
| **A2** | **表情回应 reactions**：长按/右键 → 一排常用表情，一条消息一人一个（再点取消）；气泡下方聚合成「😀3」小胶囊，点开看谁点的 | `protocol.ts`(新 `MessageReaction` + `react_message` / `message_reactions` 两帧) · `db.ts`(新表 `message_reactions`) · `wsHub.ts` · 新建 `MessageReactions.tsx` · `ChatMessageBubble.tsx` | L | TG/WA 原生；WX 有「拍一拍」弱版。⚠️ DESIGN.md §11 禁的是「emoji 当图标」，**正文内容里的 emoji 不在禁令内**，但表情集要收敛成固定 6–8 个 |
| **A3** | **置顶会话**：会话行菜单加「置顶/取消置顶」，置顶的排在最上并有细分隔；per-user，跨设备同步 | 新 `/api/me/room-prefs`（照抄 folders 的 per-user REST 形状） · `protocol.ts`(RoomListMeta 节) · `RoomList.tsx` · `sidebar.css` | S | WX/TG/WA |
| **A4** | **免打扰**：同一张 room-prefs 表加 `muted`；静音会话不弹通知、不响提示音、未读徽章降级为灰点 | 同 A3 · `AppContext.tsx`(通知判定) · `notifications.ts` | S | WX「消息免打扰」/ TG mute |
| **A5** | **草稿持久化**：切房间/刷新后输入框内容还在；会话行显示「[草稿] …」前缀 | `Composer.tsx` · 新 `drafts.ts`（localStorage，按 roomId） · `RoomList.tsx`(digest 优先级) | S | WX/TG/WA 全有 |
| **A6** | **定位跳转**：给 Timeline 开一个 `locate(messageId)` 口子——滚到该条 + 高亮 1.2s；供引用条、搜索结果、@提醒复用（先只在已加载的 200 条窗口内生效，超窗提示「更早的消息暂不支持定位」，B1 做完自动打通） | `Timeline.tsx` · `SearchPanel.tsx` · `message.css` | M | TG 定位最完整 |
| **A7** | **群内搜索**：群头部加放大镜 → 复用 `/api/search?roomId=`，命中走 A6 定位 | `RoomView.tsx` · `SearchPanel.tsx`（加 roomId 入参） | S | WX「查找聊天记录」 |
| **A8** | **回到底部悬浮按钮**：滚离底部一屏后出现，带「N 条新消息」计数，点击滚到底并 mark_read | `Timeline.tsx` · `message.css` | S | WX/TG/WA |
| **A9** | **拖拽文件到聊天区上传**：整个时间线接 drag/drop，落区高亮；`FilesPanel.tsx` 已有同款实现可抄 | `RoomView.tsx` 或 `Composer.tsx` · `composer.css` | S | TG/WA 桌面端 |
| **A10** | **表情面板**：composer 加一个笑脸按钮，弹常用 emoji 网格，插到光标处（纯文本，不涉及贴纸） | `Composer.tsx` · `composer.css` | S | 全部三家 |
| **A11** | **多选态补操作**：现在多选只能转发，补「合并复制」；「多选删除」等 B4 落地后再挂上去 | `RoomView.tsx`(操作条) · `Timeline.tsx` | S | WX 多选 = 转发/删除/收藏 |
| **A12** | **双击/点击图片放大已具备，补长按图片菜单**：保存 / 转发 / 复制图片 | `ImageBubble.tsx` | S | WX/WA |

---

## 3. Wave B —— 要协议 + 服务端

| # | 规格 | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| **B1** | **历史分页**★：`room_history` 加 `before` 游标，客户端上滑到顶自动拉上一页；**A6 的完整形态、TaskProcessPanel 的「不在历史窗口里」提示都依赖它**，是这一波的地基 | `protocol.ts` · `db.ts`(listRecentMessages 加 before) · `wsHub.ts` · `routes.ts` · `Timeline.tsx`(反向滚动锚定) | M | 三家全有，我们**完全没有** |
| **B2** | **结构化 @ 提及**：消息带 `mentions: string[]`（userId），发送时由 composer 解析成实体；顺带解决改名失效 / 子串误命中，并解锁「@所有人」 | `protocol.ts` · `db.ts`(mentions 列 + unreadMention 改判定) · `wsHub.ts` · `Composer.tsx` · `Timeline.tsx` | M | WX/TG/WA |
| **B3** | **编辑已发消息**：`editedAt` + `edit_message` 帧，气泡尾部「已编辑」；窗口比撤回长（建议 15 分钟），编辑历史不留档 | `protocol.ts` · `db.ts` · `wsHub.ts` · `ChatMessageBubble.tsx` | M | TG/WA 有；WX 无（可作差异化） |
| **B4** | **删除消息**：两档——「仅删除对我」（per-user 隐藏表）与「删除所有人」（超出撤回窗口后由群主/管理员执行，留系统线） | `protocol.ts` · `db.ts`(新表) · `wsHub.ts` · `Timeline.tsx` | M | WX 有本地删除；TG/WA 有 delete for everyone |
| **B5** | **置顶消息（群公告位）**：一条消息可被置顶，聊天顶部常驻一条可点的横幅，点击定位；取消置顶留系统线 | `protocol.ts`(Room 加 pinnedMessageId) · `db.ts` · `RoomView.tsx` | M | TG/WA 的 pinned message，WX 的「群公告」 |
| **B6** | **收藏 / 星标消息**：右键「收藏」，账号面板里一个「我的收藏」列表，点条目跳回原位 | 新 `/api/me/favorites` · `AccountPanel.tsx` · `Timeline.tsx` | M | WX 收藏 / TG Saved Messages / WA starred |
| **B7** | **人类「正在输入」**：新增 ephemeral 帧 `typing`（不落库、3s TTL），复用现成的 `timeline-typing-bubble` 渲染，与 agent 的那条合并显示 | `protocol.ts` · `wsHub.ts` · `RoomView.tsx` | S | 三家全有 |
| **B8** | **私聊已读回执**：dm 房把对方的 `read_state` 游标广播给另一方，自己最后一条已读的气泡下标「已读」 | `protocol.ts`(新 `read_receipt` 帧) · `wsHub.ts` · `ChatMessageBubble.tsx` | M | WA 双蓝勾 / TG 已读；WX 无（建议只在 dm 房做） |
| **B9** | **进群/退群/改名系统线**：成员变动、群改名当场在时间线落一条居中系统消息（`message.css` 的居中小灰字样式已就位，缺的是服务端不落这些消息） | `wsHub.ts` · `routes.ts`(members/rename) | S | 三家全有 |
| **B10** | **链接预览卡**：消息里的 URL，服务端抓 og: 元数据缓存后随消息下发，渲染成标题+摘要+缩略图卡片 | 新 `apps/server/src/linkPreview/` · `protocol.ts` · `ChatMessageBubble.tsx` | L | TG/WA；WX 只对自家链接。⚠️ 自托管环境要考虑内网 SSRF 防护与「不抓取」开关 |
| **B11** | **群相册**：群设置里一个「图片与视频」页签，把本群所有图片消息按时间铺成网格，点开进灯箱左右翻 | `MemberPanel.tsx`(新页签) · 复用 `/api/rooms/:id/files` · `ImageBubble.tsx`(灯箱支持相邻切换) | M | WX/TG/WA |
| **B12** | **通知粒度**：账号面板加三档——全部消息 / 仅 @我 / 静音；与 A4 的会话级 muted 是「全局默认 × 会话覆盖」的关系 | `AccountPanel.tsx` · room-prefs · `AppContext.tsx` | S | 三家全有 |

---

## 4. Wave C —— 依赖原生壳 / 基础设施

| # | 规格 | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| **C1** | **语音消息**：按住录制 → 波形条 → 点击播放 → 可选转文字。需要 MediaRecorder + 音频存储 + 波形预计算；iOS PWA 下 `getUserMedia` 权限与后台播放要单独验 | 新 `VoiceMessage.tsx` · `protocol.ts`(MessageFile 加 duration/waveform) · 服务端音频落盘 | L | 三家全有，是「像 IM」感知最强的一项 |
| **C2** | **视频消息 / 短视频内联播放**：视频文件消息内联播放器 + 首帧缩略图（需服务端抽帧，docker 侧已有 Gotenberg，抽帧要另配 ffmpeg） | 服务端媒体处理 · `FileMessage.tsx` | L | TG 圆形视频消息 / WA 视频 |
| **C3** | **离线推送**：桌面壳已有本地通知，但**关掉页面就收不到任何东西**。要真推送需 Web Push（VAPID）+ Service Worker，iOS 还需加主屏后的 Web Push 或走 APNs | `apps/web/public/sw.js` · 新服务端推送订阅表 · `apps/desktop` | L | 三家全有。自托管场景要给「不接第三方推送」的降级路径 |
| **C4** | **贴纸 / 自定义表情包** | 新素材管线 · `MANIFEST.md` | L | WX 表情商店 / TG stickers |
| **C5** | **语音 / 视频通话** | WebRTC + 信令 | L | 三家全有；对 Crewmind 的「团队 agent 工作台」定位优先级最低，建议明确**不做** |

---

## 5. Wave A 推荐派工切分（按文件所有权，可并行）

**前置（主对话做，不派）**：先在 `packages/shared/src/protocol.ts` 一次性定稿两处契约，
再放三个工位并行——否则工位 1 和工位 3 会在同一文件撞车。
1. `ChatMessage` 加 `replyTo?`（A1）与 reactions 的两个新帧（A2）；
2. `RoomListMeta` / 新 room-prefs 的形状（A3/A4）。

| 工位 | 负责 | 独占文件 | 共享文件的约定 |
|---|---|---|---|
| **工位 1 · 会话层** | A3 置顶会话 · A4 免打扰 · A7 群内搜索入口 | `RoomList.tsx`、`styles/sidebar.css`、新 `apps/server/src/routes/roomPrefs.ts`、`SearchPanel.tsx` | `db.ts` 只准新增自己那一段 `CREATE TABLE room_prefs`（追加到文件末尾的迁移区）；`AppContext.tsx` 只碰通知判定那一处 |
| **工位 2 · 输入层** | A5 草稿 · A9 拖拽上传 · A10 表情面板 | `Composer.tsx`、`styles/composer.css`、新 `drafts.ts` | 只在 `RoomList.tsx` 的会话行 digest 处加「[草稿]」前缀——**这一行改动交给工位 1 代做**，不要自己动那个文件 |
| **工位 3 · 消息形态** | A1 引用回复 · A2 reactions · A12 图片长按菜单 | `ChatMessageBubble.tsx`、新 `MessageReactions.tsx`、新 `QuoteChip.tsx`、`ImageBubble.tsx`、`wsHub.ts` | 不碰 `Timeline.tsx`——需要的 `onLocate(messageId)` / 菜单项由工位 4 预先开好口子；`db.ts` 只新增 messages 的 `reply_to_json` 列与 `message_reactions` 表 |
| **工位 4 · 时间线导航** | A6 定位跳转 · A8 回到底部 FAB · A11 多选补操作 · 为工位 3 开菜单/定位口子 | `Timeline.tsx`、`styles/message.css`、`RoomView.tsx` 的多选操作条 | **先交付**：把 `onLocate` 与菜单项扩展点做出来合入，工位 3 再接。两者有前后依赖，不是纯并行 |

**排期建议**：工位 4 的「口子」半天内先落地 → 工位 1/2/3 并行推进 → 工位 3 与 4 在 Timeline
接口处对一次。工位 2 全程无依赖，可最先交付，用来给这一波打样验收标准。

**验收口径**：每条都要在 dm 房 + 一个真实群里各走一遍，手机断点（≤640px）单独看一遍——
本次实测发现侧栏「工作台/群聊」模式切换在选中 dm 后有回弹（点私聊后模式跳回工作台、
房间未打开，需再点一次），已归到 F1 线的「工作台会话管理」，Wave A 各工位不要顺手去改。
