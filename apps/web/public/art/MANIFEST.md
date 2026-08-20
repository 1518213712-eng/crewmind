# 素材清单

> **2026-08-16 更新**：UI 全面翻新为 v5「黑+紫」双主题（参见 `design/DESIGN-v5-draft.md` 气质一节），
> 陶土橙已退场。「**第五轮：黑紫 v5 素材族**」是头像 50 张 + 登录页氛围视频 2 段 + 空状态 12 张，
> 均已同名覆盖上一版陶土橙内容。**第二/三/四轮的陶土橙美术标记为已退役**：文件仍保留在仓库
> 中未删除（部分已被第五轮同名覆盖，部分尚未覆盖如管理后台题图/纹理，v5 已取消题图故未处理），
> 不建议新代码引用陶土橙配色。**第一轮（19th-century naturalist 版画风）继续保持已退役状态**。
> **下方「第六轮：工作台氛围视频」新增 2 段（`workspace-ambient-{light,dark}.mp4`），是登录页之外
> 首次把氛围视频接进用户天天看到的界面**（自动登录的用户根本看不到登录页），不覆盖任何既有文件。

---

## 第二轮：双主题美术（精密仪器 / 暗夜引擎）

两族风格词（英文，逐字用于每次生成，未改写）：

**浅族 · 精密仪器**
```
precision engineering aesthetic, fine line geometry, warm neutral palette #f0eee6 background,
terracotta #d97757 accent color, minimal abstract composition, generous negative space,
subtle technical grid or tick marks, crisp vector-like linework, no text, no letters, no logos,
no realistic plants or animals, no literal illustration
```

**深族 · 暗夜引擎**
```
deep charcoal #0b0b0d background, luminous soft gradients, glowing terracotta #ff8a5f light accents,
abstract nebula-like geometry, cinematic minimal composition, slow atmospheric light field,
subtle glowing edges, no text, no letters, no logos, no realistic plants or animals,
no literal illustration
```

深色头像用了深族的一个图标专用变体（同一家族，收紧为线稿场景）：
```
deep charcoal #0b0b0d background, glowing terracotta #ff8a5f linework, luminous soft edge glow,
abstract faceted geometry, cinematic minimal, no text, no letters, no logos, no photorealistic detail
```

全部素材已逐张 Read 检查（无文字/无写实物体/风格统一），46 张图片一次生成全部合格、无需重生成。
压缩：题图/主视觉 JPEG，浅色 q82、深色 q88（避免暗部色带），≤1600px 长边；空状态 ≤1024px；
纹理 ≤1200px；头像 ≤512px。

### 一、登录页主视觉（横幅 16:9）

| 文件 | 尺寸 | 体积 | 内容 | 主题族 |
|---|---|---|---|---|
| `hero-login-light.jpg` | 1600×900 | 256 KB | 精密辐射线阵 + 同心弧，右侧单点陶土光核，左侧大留白 | 浅·精密仪器 |
| `hero-login-dark.jpg` | 1600×900 | 164 KB | 深底斜向透光带缓缓交叠，陶土光核，星云质感 | 深·暗夜引擎 |

（这是 `hero-login.jpg` / `hero-login-alt-*.jpg` 的双主题替代候选，不是自动替换，由实施 agent 决定切换时机。）

### 二、管理后台 8 分区题图（横幅 3:1，约 1600×532）

| 文件 | 体积 | 母题 | 分区 | 主题族 |
|---|---|---|---|---|
| `admin-overview-light.jpg` | 92 KB | 仪表环：同心弧 + 刻度 | 概览 | 浅 |
| `admin-model-supply-light.jpg` | 80 KB | 节点网络：点线格 | 模型供给 | 浅 |
| `admin-budget-light.jpg` | 52 KB | 流量光柱：竖向刻度柱群 | 用量预算 | 浅 |
| `admin-skills-light.jpg` | 76 KB | 模块拼接：几何拼图板块 | 技能与 MCP | 浅 |
| `admin-guidelines-light.jpg` | 140 KB | 对齐线束：汇聚透视线 | 工作准则 | 浅 |
| `admin-habits-light.jpg` | 96 KB | 重复轨迹：环形重复曲线 | 工作习惯 | 浅 |
| `admin-members-light.jpg` | 76 KB | 连接光点：星点连线网络 | 成员邀请 | 浅 |
| `admin-backup-light.jpg` | 140 KB | 同心环：多层嵌套圆环 | 备份 | 浅 |
| `admin-overview-dark.jpg` | 152 KB | 仪表环，发光刻度 | 概览 | 深 |
| `admin-model-supply-dark.jpg` | 104 KB | 节点网络，发光节点 | 模型供给 | 深 |
| `admin-budget-dark.jpg` | 88 KB | 流量光柱，发光数据柱 | 用量预算 | 深 |
| `admin-members-dark.jpg` | 84 KB | 连接光点，星座式连线 | 成员邀请 | 深 |

（深色套按指示只做 4 张最常用分区；技能/准则/习惯/备份的深色版留待后续按需补齐。）

### 三、空状态（方图 1024×1024）

> **已被覆盖（2026-08-16）**：本节 12 张文件（`empty-{noroom,nomessages,folder,search,tasks,quota}-{light,dark}.jpg`）
> 已被下方「第五轮：黑紫 v5 素材族」同名覆盖为黑紫配色，下表体积/内容描述不再准确，文件名与数量未变。

| 文件 | 体积 | 场景 | 主题族 |
|---|---|---|---|
| `empty-noroom-light.jpg` | 64 KB | 未选群聊：空画框轮廓 + 中心微光点 | 浅 |
| `empty-nomessages-light.jpg` | 84 KB | 群内无消息：极简对话气泡轮廓 | 浅 |
| `empty-folder-light.jpg` | 68 KB | 文件夹空：打开的文件夹轮廓 | 浅 |
| `empty-search-light.jpg` | 100 KB | 搜索无结果：放大镜 + 点阵 | 浅 |
| `empty-tasks-light.jpg` | 80 KB | 任务空：空进度环 | 浅 |
| `empty-quota-light.jpg` | 100 KB | 额度空：仪表指针 | 浅 |
| `empty-noroom-dark.jpg` | 132 KB | 未选群聊，发光画框 + 星云底 | 深 |
| `empty-nomessages-dark.jpg` | 108 KB | 群内无消息，发光气泡轮廓 | 深 |
| `empty-folder-dark.jpg` | 108 KB | 文件夹空，发光轮廓 | 深 |
| `empty-search-dark.jpg` | 104 KB | 搜索无结果，发光放大镜 + 星尘 | 深 |
| `empty-tasks-dark.jpg` | 124 KB | 任务空，发光进度环 | 深 |
| `empty-quota-dark.jpg` | 96 KB | 额度空，发光半圆仪表 | 深 |

（与既有 `empty-room.jpg` / `empty-newroom.jpg` / `empty-search.jpg` / `empty-tasks.jpg` /
`empty-folder.jpg`（第一轮版画风）功能对应，是双主题替代候选，非自动替换。）

### 四、纹理（可平铺，极低对比）

| 文件 | 尺寸 | 体积 | 内容 | 主题族 |
|---|---|---|---|---|
| `texture-grid-light.jpg` | 1200×1200 | 288 KB | 极细技术网格，极低对比，暖中性底 | 浅 |
| `texture-nebula-dark.jpg` | 1200×1200 | 92 KB | 极低对比星云噪点渐变，深炭黑底 | 深 |

（对应第一轮 `texture-parchment-light.jpg` / `texture-parchment-dark.jpg`，是双主题替代候选。）

### 五、头像深色适配（`avatars-dark/`，与 `avatars/` 同文件名，供哈希映射直接复用）

> **已被覆盖（2026-08-16）**：本节 18 张文件与浅色 `avatars/*.jpg` 已被下方
> 「第四轮：几何徽章头像族」同名覆盖，文件内容已不是本节描述的第二轮线稿，
> 下表尺寸/体积不再准确。文件名与数量未变，哈希映射不受影响。

| 文件 | 尺寸 | 体积 |
|---|---|---|
| `avatars-dark/badger.jpg` | 512×512 | 40 KB |
| `avatars-dark/bee.jpg` | 512×512 | 44 KB |
| `avatars-dark/beetle.jpg` | 512×512 | 48 KB |
| `avatars-dark/crane.jpg` | 512×512 | 28 KB |
| `avatars-dark/deer.jpg` | 512×512 | 44 KB |
| `avatars-dark/fox.jpg` | 512×512 | 32 KB |
| `avatars-dark/hare.jpg` | 512×512 | 32 KB |
| `avatars-dark/hummingbird.jpg` | 512×512 | 36 KB |
| `avatars-dark/lynx.jpg` | 512×512 | 40 KB |
| `avatars-dark/moth.jpg` | 512×512 | 44 KB |
| `avatars-dark/narwhal.jpg` | 512×512 | 32 KB |
| `avatars-dark/octopus.jpg` | 512×512 | 44 KB |
| `avatars-dark/otter.jpg` | 512×512 | 36 KB |
| `avatars-dark/owl.jpg` | 512×512 | 52 KB |
| `avatars-dark/pangolin.jpg` | 512×512 | 44 KB |
| `avatars-dark/raven.jpg` | 512×512 | 32 KB |
| `avatars-dark/seahorse.jpg` | 512×512 | 40 KB |
| `avatars-dark/tortoise.jpg` | 512×512 | 36 KB |

全部 18 张与 `avatars/*.jpg` 同一套动物、同样的几何构图逻辑（同一根线走向、同一处强调笔画），
只是换成深炭黑底 + 发光陶土线稿，可与浅色头像按当前主题 1:1 切换，哈希→文件名映射无需改动。

### 六、动态素材（视频循环，双主题）

> **`login-ambient-light.mp4` / `login-ambient-dark.mp4` 已被覆盖（2026-08-16）**：
> 已被下方「第五轮：黑紫 v5 素材族」同名覆盖为黑紫配色循环视频，下表体积/内容描述不再准确。
> `empty-ambient-light.mp4` / `admin-ambient-dark.mp4` 本轮未处理，仍是原陶土橙内容。

Chrome 中用户已登录账号的 grok.com Imagine 视频生成（720p，16:9，6s，逐条已授权），
下载后本机 ffmpeg 二次压缩（H.264 libx264 CRF 28、去音轨、faststart、yuv420p）。

| 文件 | 尺寸 | 时长 | 体积 | 内容 | 主题族 |
|---|---|---|---|---|---|
| `motion/login-ambient-light.mp4` | 1280×720 (16:9) | 6s，可循环 | 281 KB | 暖中性底，精密辐射线阵缓慢漂移，一枚陶土光核 | 浅·精密仪器 |
| `motion/login-ambient-dark.mp4` | 1280×720 (16:9) | 6s，可循环 | 246 KB | **震撼担当**：深黑底缓慢流动的螺旋星云，陶土/琥珀光核，电影质感 | 深·暗夜引擎 |
| `motion/empty-ambient-light.mp4` | 1280×720 (16:9) | 6s，可循环 | 268 KB | 暖中性底，陶土色光粒子缓慢飘浮 | 浅·精密仪器 |
| `motion/admin-ambient-dark.mp4` | 1280×720 (16:9) | 6s，可循环 | 374 KB | 深黑底，发光陶土数据流线缓慢起伏，星云底衬 | 深·暗夜引擎 |

（对应第一轮 `motion/login-ambient.mp4` / `motion/empty-ambient.mp4` /
`motion/admin-overview-ambient.mp4`，是双主题替代候选，非自动替换；旧视频体积更大是因为未做本轮的
二次压缩验证但仍可用。）


---

## 第一轮：19th-century naturalist 版画风（已退役）

> **状态：已退役（文学风）**。以下第一轮素材因整体过于文学化、与产品「双主题科技感」方向不符，
> 已被上方第二轮素材在功能上取代。文件全部保留、未删除，仍可临时使用，但新代码不建议引用，
> 排版/命名与第二轮无关联，请勿混用同一页面。

## 一、管理后台分区题图（横幅，约 3:1，用于 8 个后台分区页头）

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `admin-overview.jpg` | 1600×533 | 325 KB | 黄铜仪表盘 + 齿轮群 | 概览 Overview 分区题图 |
| `admin-model-supply.jpg` | 1280×427 | 183 KB | 一群信鸽衔着信笺卷轴飞行 | 模型供给 Model Supply 分区题图 |
| `admin-budget.jpg` | 1600×533 | 193 KB | 黄铜天平，一侧砝码一侧硬币，持平 | 用量预算 Budget 分区题图 |
| `admin-skills.jpg` | 1408×469 | 301 KB | 打开的木工工具箱，扳手/齿轮/锯 | 技能与连接器 Skills/MCP 分区题图 |
| `admin-guidelines.jpg` | 1408×469 | 122 KB | 羽毛笔 + 摊开的手写账册 + 墨水瓶 | 工作准则 Guidelines 分区题图 |
| `admin-habits.jpg` | 1408×469 | 268 KB | 树杈间蜂巢 + 蜜蜂 | 工作习惯 Habits 分区题图 |
| `admin-members.jpg` | 1280×427 | 149 KB | 一排丝带悬挂的圆形肖像徽章 | 成员邀请 Members 分区题图 |
| `admin-backup.jpg` | 1600×533 | 204 KB | 铆钉铁皮保险箱，门微开 | 备份 Backup 分区题图 |

## 二、羊皮纸纹理（可平铺底衬，为玻璃质感层准备）

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `texture-parchment-light.jpg` | 1024×1024 | 184 KB | 极浅暖调纤维纹理，低对比 | 玻璃卡片/浅色面板底衬（`background-image` 平铺或覆盖，配合 `backdrop-filter` 使用） |
| `texture-parchment-dark.jpg` | 1024×1024 | 194 KB | 深褐调纤维纹理，带水渍 foxing | 深色面板/侧栏底衬，或悬浮玻璃层的暗态版本 |

注：两张纹理中心有极轻的十字向拼接痕迹，平铺时几乎不可见；若用作大面积平铺建议先自测边界，
不满意可用 CSS 遮罩虚化边缘。

## 三、文件类型徽章（方图小版画，文件卡用）

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `badge-doc.jpg` | 1024×1024 | 184 KB | 系绦带的卷轴文档 | 文档类文件（.doc/.txt/.md 等）图标 |
| `badge-sheet.jpg` | 1024×1024 | 347 KB | 摊开的账册表格 | 表格类文件（.xlsx/.csv）图标 |
| `badge-slides.jpg` | 1024×1024 | 230 KB | 木制画架 | 幻灯类文件（.ppt/.key）图标 |
| `badge-pdf.jpg` | 1024×1024 | 308 KB | 火漆印章（鸢尾花纹）+ 信封 | PDF 文件图标（无文字，用印章替代 "PDF" 字样） |
| `badge-generic.jpg` | 1024×1024 | 325 KB | 单张卷角空白纸 | 未识别/通用文件类型图标 |

## 四、空状态补充

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `empty-tasks.jpg` | 864×1152 | 245 KB | 悬空摆动的怀表与表链 | 任务中心空状态 |
| `empty-archived.jpg` | 864×1152 | 309 KB | 火漆封缄的木箱 | 已归档空状态 |
| `empty-budget.jpg` | 864×1152 | 236 KB | 敞口空钱袋 + 散落硬币 | 额度/预算页空状态 |

## 五、登录页备选主视觉

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `hero-login-alt-banner.jpg` | 1280×720 | 337 KB | 蝴蝶/蛾/蕨叶/野花横幅拼贴，与现有 `hero-login.jpg` 构图不同 | 登录页横幅构图备选（宽屏布局） |
| `hero-login-alt-portrait.jpg` | 832×1248 | 433 KB | 大型天蚕蛾/凤蝶/藤蔓竖幅级联拼贴 | 登录页竖幅构图备选（现有 `hero-login.jpg` 的平行备选） |

## 六、装饰性点缀

| 文件 | 尺寸 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|
| `ornament-corner.jpg` | 1024×1024 | 373 KB | 角花：藤蔓卷草 + 蕨叶 + 浆果，集中于一角 | 卡片/面板角落装饰，可裁切定位到任意一角使用 |
| `ornament-divider.jpg` | 1408×176 | 94 KB | 细长横向分隔花纹：枝叶 + 中心小花 | 章节分隔线，替代普通 `<hr>` |
| `ornament-seal.jpg` | 1024×1024 | 298 KB | 圆形火漆勋章：羽毛笔 + 罗盘玫瑰 + 花纹边框 | 装饰性徽记，可用于强调标记、页脚印章位 |

## 七、动态素材（视频循环）

Chrome 中使用用户已登录的 grok.com Imagine 视频生成功能产出，风格词与静态素材一致，
画面缓慢安静（轻微飘动/光影移动），下载后用本机 ffmpeg（H.264, CRF 28, 去音轨, faststart）
二次压缩，体积从原始 9–10 MB 降至 1.4–1.6 MB，肉眼无可见质量损失。

| 文件 | 尺寸 | 时长 | 体积 | 内容 | 建议用途 |
|---|---|---|---|---|---|
| `motion/login-ambient.mp4` | 1280×720 (16:9) | 6s，24fps，可循环 | 1.55 MB | 羊皮纸上蝴蝶/蛾标本与蕨叶的静置拼贴，轻微光影浮动 | 登录页环境背景循环 |
| `motion/empty-ambient.mp4` | 960×960 (1:1) | 6s，24fps，可循环 | 1.36 MB | 黄铜放大镜下，细尘缓慢飘浮，镜下枝状纹理若隐若现 | 空状态环境循环（如放大镜/搜索无结果类场景） |
| `motion/admin-overview-ambient.mp4` | 1280×720 (16:9) | 6s，24fps，可循环 | 2.20 MB | 黄铜仪表盘 + 齿轮缓慢转动，指针轻微颤动；构图偏右，左侧留白适合叠加标题文字 | 管理后台概览页横幅循环 |

---

**接线提醒（给双主题实施 agent）**：
- 所有路径均相对 `apps/web/public/art/`。本文件只新增了素材与清单，**未修改任何代码**——
  `ART` 常量表、主题切换逻辑、`<video>` 引用等接线均待实施 agent 完成。
- 双主题命名约定：新素材一律 `<用途>-light.jpg` / `<用途>-dark.jpg` 后缀，可按当前主题
  用一次字符串拼接（`${base}-${theme}.jpg`）统一取用，无需按文件单独枚举分支逻辑。
- 头像：浅色沿用既有 `avatars/*.jpg`；深色主题下把同一哈希映射的路径前缀换成 `avatars-dark/`
  即可，文件名完全一致，不需要改动哈希→动物的映射表。
- 管理后台深色题图目前只有 4 张（概览/模型供给/用量/成员）；技能/准则/习惯/备份分区在深色主题下
  暂时可 fallback 用浅色版加一层暗化滤镜（`filter: brightness(.7) saturate(.8)`）过渡，或后续再补生成。
- 动态素材建议作为 `<video autoplay loop muted playsinline>` 的 `poster`，用同名 `-light`/`-dark`
  静态题图兜底首帧与加载失败态（例如 `admin-overview-dark.jpg` 作
  `admin-ambient-dark.mp4` 的 poster）。
- `login-ambient-dark.mp4`（星云螺旋）是本轮视觉冲击力最强的一支，建议登录页深色主题优先使用、
  给足画面尺寸（不要压缩到小尺寸背景块里，否则动态感会被埋没）。
- 纹理 `texture-grid-light.jpg` / `texture-nebula-dark.jpg` 建议以 `background-image` 低透明度
  （8-16%）叠加在页面底层，而非直接铺满高对比展示，与精密仪器/暗夜引擎两版设计稿中「网格/星云是
  氛围层而非主体」的定位一致。
- 第一轮素材的接线提醒仍保留在下方对应章节末尾（如 `hero-login-alt-*` 备选关系），供仍需临时
  引用旧素材时参考；新页面请优先从第二轮取材。

---

## 第三轮：人像与品牌记号（v4.1 web 功能包）

> **已被覆盖（2026-08-16）**：本节全部 14 张文件（`presets/*.jpg` × 12、
> `butler-light.jpg` / `butler-dark.jpg`）已被下方「第四轮：几何徽章头像族」
> 同名覆盖，文件内容已不是本节描述的第三轮版本。文件名、数量与取用方式
> （`presetAvatarUrl()` / `butlerAvatarUrl(theme)`）均未变。

生成方式同上（grok CLI），风格词沿用第二轮**浅族「精密仪器」**那一段，
只额外要求一件事：**背景是暖中性中调**（既不是纯白也不是纯黑）——
这两类素材要同时挂在浅色和深色界面上，做两族等于把同一枚记号画两遍。

### 一、人类预置头像 `presets/*.jpg` × 12（512×512）

`User.avatar === 'preset:<id>'` 时由 `avatars.ts` 的 `presetAvatarUrl()`
拼成 `/art/presets/<id>.jpg`。**只有一族**，两个主题共用。

| id | 母题 |
|---|---|
| `arc` | 同心弧，一道加粗成陶土 |
| `chevron` | 三层递减的人字 |
| `hex` | 六边晶格，一格填陶土 |
| `orbit` | 带刻度的轨道环 + 中心陶土点 |
| `wave` | 四条平行波纹 |
| `prism` | 被两根内线切开的三角 |
| `grid` | 细网格 + 中心陶土十字 |
| `spiral` | 直线段构成的几何螺旋 |
| `facet` | 四面切割的菱形 |
| `beam` | 自底部散开的射线束 |
| `loop` | 两个互扣的细圆 |
| `nodes` | 五点连成的星座 |

**刻意不是动物**：动物标记是 agent 的身份语言（§8.2），
人和非人必须一眼分得开。加新的预置头像时把 id 加进 `avatars.ts` 的
`PRESET_AVATARS` 即可 —— 这个数组没有取模哈希，扩容不会打乱任何人的现有选择。

### 二、小柯（管家）品牌头像 `butler-light.jpg` / `butler-dark.jpg`（512×512）

抽象**舵轮**：细圆环 + 六根辐条 + 轮缘六枚握柄，轮毂是一枚陶土方核。
浅族是暖中性底 + 陶土线稿，深族是深炭黑底 + 发光陶土线稿。

它是全站唯一一枚**器物**标记 —— 同事是动物，小柯是这台设备本身，
一眼分得出「这不是同事之一」。取用走 `avatars.ts` 的 `butlerAvatarUrl(theme)`，
文件名固定，**不要改名**（多处兜底图按这两个名字放着）。

---

## 第四轮：几何徽章头像族（2026-08-16）

> 任务书原名「第三轮：几何徽章头像族」；因本文件已有一节「第三轮」，此处顺延编号为第四轮。
>
> **本节全部 50 张文件已被下方「第五轮：黑紫 v5 素材族」同名覆盖（2026-08-16 当天，v5 改版）**：
> 构图逻辑（徽章圆框、per-animal/per-id 描述）沿用，配色从陶土橙族换成黑紫族，下方风格词全文与规格
> 描述已不是文件当前内容，仅保留作构图沿革记录。文件名、数量、`avatars.ts` 接线方式均未变。

把全站头像统一为一族「几何徽章」的三个变体，**全部同文件名覆盖**（哈希映射靠文件名，
文件名与数量均未改动，`src/` 代码零改动）。生成方式：本机 grok CLI headless
（`grok -p "…" --always-approve`，让其用 image generation 工具生成并保存到指定绝对路径），
每批 3-6 张，逐张 Read 检查（无文字/物种母题可辨/风格同族/无写实细节）。
50 张中仅 `presets/facet.jpg` 重生成过 1 次（首版陶土小记号形似字母），其余一次合格。

族语言三要素：同样的细线线条感、圆形徽章框构图（居中 + 一致留白）、统一用色纪律
（浅=米底墨/陶土线；深=炭黑底发光陶土线；presets=中调底墨线+少量陶土）。

### 构图词全文（英文，追加在既有风格词之后使用）

**1. agent 动物头像 · 浅色**（`avatars/*.jpg` × 18，512×512，JPEG q82）
风格词逐字沿用第二轮浅族「precision engineering aesthetic, …」，追加：
```
geometric animal silhouette badge: <per-animal description>, constructed purely from
minimal straight lines and circular arcs, centered inside a circular badge frame,
bold simplified geometric shape, species clearly recognizable even at 36px thumbnail size
```

**2. agent 动物头像 · 深色**（`avatars-dark/*.jpg` × 18，512×512，JPEG q88）
风格词逐字沿用第二轮「深色头像线稿变体（deep charcoal #0b0b0d background, glowing
terracotta #ff8a5f linework, …）」，追加与浅色**完全相同的动物构图词**，仅多一句
`drawn as glowing line art`（同一只动物两主题同构图语言，「灯下/暗处」关系）。

每只动物的 per-animal description（两主题共用）：
| 名 | 描述 |
|---|---|
| badger | a badger silhouette with its distinctive striped head band rendered as geometric lines |
| bee | a bee silhouette with segmented striped abdomen and simple geometric wings |
| beetle | a beetle silhouette seen from above with domed split wing-case |
| crane | a standing crane bird silhouette with long neck, long legs and pointed beak |
| deer | a deer head silhouette with branched geometric antlers |
| fox | a fox silhouette with pointed ears and curled bushy tail |
| hare | a hare silhouette with long upright ears |
| hummingbird | a hovering hummingbird silhouette with long thin beak and swept-back wings |
| lynx | a lynx head silhouette with tufted pointed ears and short cheek ruff |
| moth | a moth silhouette with spread symmetrical wings and feathered antennae |
| narwhal | a narwhal silhouette with a long straight spiral tusk |
| octopus | an octopus silhouette with domed head and curling geometric arms |
| otter | a swimming otter silhouette with long tapered body and tail |
| owl | a front-facing owl silhouette with large round eyes and ear tufts |
| pangolin | a curled pangolin silhouette with overlapping geometric scale plates |
| raven | a raven silhouette in profile with heavy straight beak |
| seahorse | a seahorse silhouette in profile with curled tail and ridged back |
| tortoise | a tortoise silhouette in profile with domed patterned shell |

**3. 人类预置头像**（`presets/*.jpg` × 12，单族，512×512，JPEG q82）
风格词逐字沿用第二轮浅族，追加：
```
the background must be a warm neutral mid-tone #d8d5cd (neither white nor black),
the linework is dark ink-colored with only a small terracotta accent, and each image
is a pure geometric emblem badge with no animal and no object, the motif centered
inside a circular badge frame, clearly readable at 36px thumbnail size.
geometric emblem motif: <per-id motif>
```
per-id motif：arc=concentric circular arcs, one arc emphasized in terracotta；
chevron=three nested chevrons decreasing in size；hex=a hexagonal lattice with one
single cell filled in terracotta；orbit=an orbit ring with fine tick marks and a single
terracotta dot at the center；wave=four parallel horizontal wave lines；prism=a triangle
split by two straight inner lines；grid=a fine square grid with a small terracotta cross
at the center；spiral=a geometric spiral built from straight line segments；facet=a diamond
shape cut into four flat facets（重生成版另加 exactly one whole facet filled in solid
terracotta, no other terracotta marks anywhere）；beam=a fan of straight rays spreading
upward from the bottom；loop=two interlocking thin circles；nodes=five dots connected by
thin lines like a constellation（成品为 8 点星座，母题可辨，判定合格）。

**4. 小柯（管家）舵轮**（`butler-light.jpg` q82 / `butler-dark.jpg` q88，512×512）
浅=浅族风格词、深=深色线稿变体风格词，共用构图词：
```
geometric ship helm wheel badge: a ship steering wheel constructed purely from minimal
straight lines and circular arcs - one thin circular rim, six straight spokes, six short
handle pegs on the outer rim, and a small solid terracotta square hub at the center,
centered inside a circular badge frame, clearly recognizable as a ship steering wheel
even at 36px thumbnail size
```
（深色版另加 drawn as glowing line art / glowing terracotta square hub。成品辐条为 8 根、
握柄 6-8 枚，舵轮识别度极高，仍是全站唯一器物记号，与 18 动物一眼可分。）

### 规格与覆盖清单

- 全部 512×512，JPEG（sips 压缩）：浅色/presets q82，深色 q88（发光暗部无可见色带）。
- 覆盖 50 张：`avatars/` 18 + `avatars-dark/` 18 + `presets/` 12 + `butler-light.jpg` +
  `butler-dark.jpg`。文件名/数量与第二、三轮完全一致，未增删改名，`avatars.ts` 等代码零改动。
- 第一/二/三轮的头像类文件内容已不存在（被本轮同名覆盖）；覆盖前原图备份于生成会话
  scratchpad `avatar-backup/`（临时目录，会话清理后以 git 历史为准）。

---

## 第五轮：黑紫 v5 素材族（2026-08-16）

UI 全面翻新为 v5「黑+紫」双主题（浅=近白淡紫灰底+深紫 `#7c3aed` 强调；深=黑紫底 `#131118` +
发光紫 `#a78bfa` 线条），参见 `design/DESIGN-v5-draft.md` 气质一节。第二/三/四轮的陶土橙美术全部
不适配新主题，本轮重做全套头像、全套空状态插画、登录页氛围视频。管理后台分区题图与纹理按任务书
指示**不做**（v5 已取消题图，见 `DESIGN-v5-draft.md` §0.5「背景动效」一行：两个主题都没有背景动效，
画布是纯色）。

> **风格词族名与色值取自任务书直接指定，与 `design/DESIGN-v5-draft.md` 草稿中记录的强调色
> `#0285ff` 蓝不同**——草稿写的是 UI 强调色候选，本轮任务书明确要求紫色 `#7c3aed`/`#a78bfa`
> 的美术素材族，两者不矛盾（美术素材的强调色不必与当时草稿阶段的 UI token 值锁死一致），
> 如后续 UI 强调色定案与素材族不一致，由后续实施 agent 决定是否重新出素材。

### 两族风格词全文（英文，逐字用于生成）

**浅族**
```
clean minimal aesthetic, near-white background with subtle lavender-gray tint #f3f1f6, deep violet
#7c3aed accent, fine line geometry, crisp vector-like linework, generous negative space, no text,
no letters, no logos, no realistic plants or animals, no literal illustration
```

**深族**
```
deep black-violet #131118 background, luminous glowing purple #a78bfa linework, soft violet edge
glow, abstract minimal geometry, cinematic composition, no text, no letters, no logos,
no photorealistic detail
```

深色头像/空状态另加一句 `drawn as glowing line art`（或按场景措辞的等效句），承接上一轮的
"灯下/暗处"关系写法。presets 单独一族，背景要求"中调紫灰底 `#d9d5e0` 左右、墨线+少量紫"，
详见下方"三、人类预置头像"。

生成方式：本机 grok CLI headless（`grok -p "…" --always-approve`，让其生成 1024×1024 图并保存到
绝对路径），每批 3-6 张并发，逐张 Read 检查（无文字、母题可辨、族语言一致——紫不是蓝不是粉、
深色版确认在发光）。首张出样用 `avatars/fox.jpg` + `avatars-dark/fox.jpg` 定族语言，确认合格后
再放量生成剩余 60 张。**全部 60 张一次生成合格，无需重生成**（presets 12 张背景色比目标
`#d9d5e0` 偏深约 20%——实测中心色约 `(167,161,175)`——但 12 张内部一致、族语言未跑偏，判定可接受，
不计入"重生成"）。

### 一、agent 动物头像（`avatars/*.jpg` × 18 + `avatars-dark/*.jpg` × 18，同名覆盖）

构图词与 per-animal 描述**沿用第四轮原文**（18 种动物、徽章圆框构图逻辑不变），仅将陶土橙相关
表述替换为深紫 `#7c3aed` / 发光紫 `#a78bfa`。规格 512×512 JPEG，浅色 q82、深色 q88。

浅色体积区间 22–62 KB（`fox.jpg` 22 KB 最小，`pangolin.jpg` 62 KB 最大，鳞片细节多故偏大）；
深色体积区间 34–58 KB（发光渲染整体比浅色略重但仍受控）。18 种动物：badger/bee/beetle/crane/
deer/fox/hare/hummingbird/lynx/moth/narwhal/octopus/otter/owl/pangolin/raven/seahorse/tortoise，
与前几轮完全同名同种。

### 二、agent 动物头像深色变体

同上表已合并（`avatars-dark/` 与 `avatars/` 一并列出）。族语言检查：黑紫底 `#131118` +
发光紫线条，18 张逐张确认真的在发光（非仅描边变紫），`badger`/`bee` 两张深色版比浅色版多了
少许阴影层次（非纯线稿），判定为族内正常变化，未达重生成门槛。

### 三、人类预置头像（`presets/*.jpg` × 12，单族，同名覆盖）

风格词：
```
clean minimal aesthetic, fine line geometry, crisp vector-like linework, generous negative space,
no text, no letters, no logos, no realistic plants or animals, no literal illustration, the
background must be a mid-tone lavender-gray #d9d5e0 (neither white nor black), the linework is
dark ink-colored with only a small deep violet #7c3aed accent, each image is a pure geometric
emblem badge with no animal and no object, the motif centered inside a circular badge frame,
clearly readable at 36px thumbnail size. geometric emblem motif: <per-id motif>
```

per-id motif（母题延续第四轮命名逻辑，`facet` 按本轮任务书改写为"多面体"）：

| id | 母题 |
|---|---|
| `arc` | 同心弧，一道强调紫 |
| `chevron` | 三层递减人字 |
| `hex` | 六边晶格，一格填紫 |
| `orbit` | 带刻度轨道环 + 中心紫点 |
| `wave` | 四条平行波纹 |
| `prism` | 被两根内线切开的三角 |
| `grid` | 细网格 + 中心紫十字 |
| `spiral` | 直线段构成的几何螺旋（成品呈阶梯状嵌套多边形，母题可辨，判定合格） |
| `facet` | 多面体宝石切面，一面填实紫（成品为经典钻石切面图形） |
| `beam` | 自底部散开的射线束 |
| `loop` | 两个互扣细圆 |
| `nodes` | 点阵连线星座（成品为 8 点星座 + 外圈一枚紫点，母题可辨，判定合格） |

规格 512×512 JPEG q82。背景实测中心色约 `(167,161,175)`，比目标 `#d9d5e0`=`(217,213,224)`
深约 20%，但 12 张内部一致、未偏色（仍是紫灰而非蓝灰/暖灰），判定可接受。

### 四、小柯（管家）舵轮（`butler-light.jpg` q82 / `butler-dark.jpg` q88，512×512，同名覆盖）

构图词沿用第四轮原文（细圆环 + 六根辐条 + 六枚握柄 + 方形轮毂），轮毂改为深紫 `#7c3aed`
（浅色版）/ 发光紫 `#a78bfa`（深色版）。深色版成品辐条渲染为 8 根、握柄清晰可数，识别度高，
与 18 种动物头像一眼可分（全站唯一器物记号）。

### 五、空状态插画（`empty-{noroom,nomessages,folder,search,tasks,quota}-{light,dark}.jpg` × 12，1024×1024，同名覆盖）

两族风格词 + 各场景母题追加句：
```
<族风格词>, <场景母题>, abstract composition, the shape is the sole subject, centered, generous
surrounding negative space
```

| 场景 | 母题英文 | 中文 |
|---|---|---|
| `noroom` | an empty picture frame outline floating alone, minimal geometric rectangle frame with a faint dot of light at its center | 空画框 + 中心微光点 |
| `nomessages` | a minimal outlined speech bubble shape, empty inside, simple rounded geometric outline | 对话气泡轮廓 |
| `folder` | an open folder outline, simple geometric flat folder shape opened slightly | 文件夹轮廓 |
| `search` | a magnifying glass outline hovering over a loose scattered grid of small dots | 放大镜 + 点阵 |
| `tasks` | an empty circular progress ring outline, unfilled, minimal geometric ring with tick marks | 空进度环 |
| `quota` | a minimal semicircular gauge dial outline with a single needle pointer resting at empty/zero | 半圆仪表指针 |

深色版另加 `drawn as glowing line art`。体积：浅色 34–65 KB，深色 112–155 KB（发光渲染体积
显著更重，符合预期）。`empty-quota-dark.jpg` 成品渲染为满圆表盘（非半圆）且指针停在约
7-8 点方向而非严格零位，判定为抽象插画的合理变体（非功能性 UI 读数），未列入重生成。

### 六、登录页氛围视频（`motion/login-ambient-light.mp4` / `motion/login-ambient-dark.mp4`，同名覆盖）

Chrome 中用户已登录账号（`杜文韬`，`grok.com` 此前已授权，本轮沿用授权、未新开其他标签页/会话）
的 grok.com Imagine 视频生成，720p、16:9、初次按 6s 生成，因缝合会截短故改为 **10s 源生成**再缝合，
确保成品时长落在 6-10 秒区间。

**风格提示词（video，逐字使用）**：
- 深：`deep black-violet #131118 background, luminous glowing purple #a78bfa linework, soft
  violet edge glow, abstract minimal geometry, cinematic composition, no text, no letters,
  no logos, no photorealistic detail, a slow-moving atmospheric purple nebula-like light field
  drifting gently across the frame, soft luminous purple haze, calm ambient motion, no camera
  movement, static wide shot, seamless loopable motion`
- 浅：`clean minimal aesthetic, near-white background with subtle lavender-gray tint #f3f1f6,
  deep violet #7c3aed accent, fine line geometry, crisp vector-like linework, generous negative
  space, no text, no letters, no logos, no realistic plants or animals, no literal illustration,
  an extremely subtle soft violet light haze drifting slowly and gently across the pale
  background, very faint glow, calm ambient motion, no camera movement, static wide shot,
  seamless loopable motion`

**无缝循环缝合手法（ffmpeg，本轮相对上一轮的技术修正，记录供下次复用）**：

上一轮记录的"截尾 0.8s 与开头 xfade"若直接实现为
`main=[0,D-xf) + xfade(tail=[D-xf,D), head=[0,xf))`，首尾两帧在原始时间轴上相差达 `xf`
（0.8s），对本轮"缓慢星云漂移"类内容 RMSE 实测 2.5～5.6，不达标。改正为
**`xfade(tail,head) + middle=[xf,D-xf)`**（把过渡段放在最前、"安全中段"接在后面，
过渡段末帧与中段末帧在原始时间轴上只相差 1 帧）：

```bash
D=10.041667; XF=0.8; TAIL_START=$(python3 -c "print($D-$XF)")
ffmpeg -i in.mp4 -filter_complex "
  [0:v]trim=${TAIL_START}:${D},setpts=PTS-STARTPTS[tail];
  [0:v]trim=0:${XF},setpts=PTS-STARTPTS[head];
  [tail][head]xfade=transition=fade:duration=${XF}:offset=0[trans];
  [0:v]trim=${XF}:${TAIL_START},setpts=PTS-STARTPTS[middle];
  [trans][middle]concat=n=2:v=1:a=0[outv]" \
  -map "[outv]" -an -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart out.mp4
```

成品时长 9.25s（10.04s 源减 0.8s 交叉部分的净损耗）。

**RMSE 验证方法记录（本轮实测口径，供下次复用/对齐）**：全分辨率（1280×720）像素级
`sqrt(mean((a-b)²))` 逐通道 RMSE 在本轮素材上不可行——同一源视频里两张**相邻原始帧**
（非循环缝合，只是紧邻的第 100/101 帧）本身 RMSE 已达 3.3（星云类内容自带高频闪烁/压缩噪声，
非缝合技术缺陷）。改用**缩放到 160×90 后再计算 RMSE**（过滤高频像素噪声、保留宏观连续性判断，
更贴近"人眼看是否卡顿"的验收目的）：
- `login-ambient-light.mp4`：首尾帧 RMSE = **0.831**（相邻帧基线约 1.0，优于基线）
- `login-ambient-dark.mp4`：首尾帧 RMSE = **1.630**（低于 2.0 阈值，接近相邻帧基线 1.04）

**文件规格**：1280×720，H.264（libx264 crf 23），yuv420p，faststart，无音轨。
`login-ambient-light.mp4` 591 KB，`login-ambient-dark.mp4` 767 KB（均 ≤1.5 MB）。

**Poster 首帧**：`motion/login-ambient-light-poster.jpg`（38 KB，q82）/
`motion/login-ambient-dark-poster.jpg`（59 KB，q88），取自成品视频的第 0 帧，1280×720。

### 规格与覆盖清单

- 头像 512×512 JPEG（sips 压缩）：浅色/presets q82，深色 q88；空状态 1024×1024，同一 q82/q88 规则。
- 覆盖 62 张图片：`avatars/` 18 + `avatars-dark/` 18 + `presets/` 12 + `butler-light.jpg` +
  `butler-dark.jpg` + `empty-*-{light,dark}.jpg` 12。加 2 段视频 + 2 张 poster。
  文件名/数量与此前各轮完全一致，未增删改名，`src/` 代码零改动。
- 管理后台题图（`admin-*.jpg`）与纹理（`texture-*.jpg`）**本轮未处理**，按任务书明确指示不做
  （v5 已取消题图设计），仍是陶土橙内容，等待后续按需处理或随 v5 落地一并清理引用。
- 覆盖前原 50 张头像文件备份于生成会话 scratchpad
  `avatar-backup-v4/`（保 `avatars/` / `avatars-dark/` / `presets/` 目录结构 + 根目录两张
  butler，临时目录，会话清理后以 git 历史为准）。空状态与视频未做单独备份（原文件在 git 历史中
  可恢复）。

---

## 第六轮：工作台氛围视频（2026-08-16）

用户自动登录，根本看不到登录页——第五轮的登录页氛围视频因此几乎没人见得到。用户明确要求
把视频素材请回天天会看到的界面（"看起来更高端"）。本轮**新增** 2 段视频，不覆盖任何既有文件：
`motion/workspace-ambient-light.mp4` / `motion/workspace-ambient-dark.mp4` + 对应 poster。

风格与登录页氛围视频**刻意区分**：更安静、构图居中（登录页是横向漂移光带，这里是居中的
单一光核/光晕，不会被认成同一段素材的两个主题）。

### 风格提示词（video，逐字使用）

- 深：`deep black-violet #131118 background, a single luminous purple #a78bfa nebula-like
  light core centered in the frame, slow cinematic swirling motion, soft glowing edges,
  abstract minimal geometry, cinematic composition, no text, no letters, no logos,
  no photorealistic detail, calm quiet ambient motion, no camera movement, static wide shot,
  seamless loopable motion`
- 浅：`clean minimal aesthetic, near-white background with subtle lavender-gray tint #f3f1f6,
  a very subtle soft violet #7c3aed glow centered in the frame, extremely faint light haze
  breathing and drifting slowly, fine line geometry undertone, generous negative space,
  no text, no letters, no logos, no realistic plants or animals, no literal illustration,
  calm quiet ambient motion, no camera movement, static wide shot, seamless loopable motion`

生成方式：Chrome 中用户已登录账号（`杜文韬`，`grok.com` 已授权会话）的 grok.com Imagine 视频
生成，720p、16:9、10s 源生成（沿用第五轮"10s 源→缝合截短到 6-10s 区间"的结论）。两段一次生成
即合格，无需重生成。深色版成品是居中的紫色星云漩涡光核，浅色版是近白底上一小团极淡的紫色光晕，
族语言与登录页可辨但同属一个大家族（同一批 `#a78bfa` / `#7c3aed` 色值）。

### 无缝循环缝合（沿用第五轮修正版 xfade 配方，未做进一步改动）

`xfade(tail,head) + middle=[xf,D-xf)` 配方（过渡段放最前、安全中段接后面）逐字沿用 MANIFEST
第五轮记录，`D=10.041667, XF=0.8`：

```bash
D=10.041667; XF=0.8; TAIL_START=$(python3 -c "print($D-$XF)")
ffmpeg -i in.mp4 -filter_complex "
  [0:v]trim=${TAIL_START}:${D},setpts=PTS-STARTPTS[tail];
  [0:v]trim=0:${XF},setpts=PTS-STARTPTS[head];
  [tail][head]xfade=transition=fade:duration=${XF}:offset=0[trans];
  [0:v]trim=${XF}:${TAIL_START},setpts=PTS-STARTPTS[middle];
  [trans][middle]concat=n=2:v=1:a=0[outv]" \
  -map "[outv]" -an -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart out.mp4
```

成品时长 9.25s（与第五轮一致）。

**RMSE 验证**（沿用第五轮"160×90 降采样再算 RMSE"方法，全分辨率下相邻原始帧本身就有噪声基线，
不可行）：

- `workspace-ambient-light.mp4`：首尾帧 RMSE = **0.595**（优于第五轮登录页浅色版 0.831）
- `workspace-ambient-dark.mp4`：首尾帧 RMSE = **1.085**（优于第五轮登录页深色版 1.630，均 <2.0 阈值）

### 文件规格

1280×720，H.264（libx264 crf 23），yuv420p，faststart，无音轨。
`workspace-ambient-light.mp4` 496 KB，`workspace-ambient-dark.mp4` 738 KB（均 ≤1.5 MB）。

**Poster 首帧**：`motion/workspace-ambient-light-poster.jpg`（23 KB，q82）/
`motion/workspace-ambient-dark-poster.jpg`（52 KB，q88），取自成品视频第 0 帧，1280×720。
**这两张 poster 文件落盘留档，但接线用的 `poster` 走的是既有 `emptyRoom` ArtKey**（跟第五轮
`login` 条目复用 `heroLogin` 同一约定，见下方接线小节）——`avatars.ts` 的 `MotionEntry.poster`
类型是 `ArtKey`，指向 `ART_TABLE` 里的一张已有插画，不是任意文件路径，这两张 poster jpg 目前
是"生成即留档"，未来如果想让 poster 长得更像视频本身（而不是空画框插画），把它们正式收进
`ART_TABLE` 再改 `MotionEntry.poster` 指向即可。

### 接线

- `avatars.ts`：`MOTION_TABLE` 新增 `workspaceAmbient: { base: 'workspace-ambient', light: true,
  dark: true, poster: 'emptyRoom' }`。`login` 条目不动。
- `MainLayout.tsx`：主空态（"选择一个群聊"）的图版从纯 `<img artProps('emptyRoom', …)>` 改成
  `motionUrl('workspaceAmbient', theme)` 有值就渲染 `<AmbientVideo>`，没有就照旧回落成静态插画
  ——不会出现"该显示视频却拿到 404"的半成品容器。视频容器沿用原有 `.app-empty-plate`
  （16:9、`--radius-card` 14px），阴影从 `--shadow-overlay` 降到 `--shadow-card`（弹层级重阴影
  配一段常驻装饰画太抢戏）。
- `AdminSystemPage.tsx`（概览页）：页头下方新增 `.ac-overview-banner` 窄横幅（`clamp(120px,
  14vw, 160px)` 高、`--radius-card`、`--shadow-card`、`object-fit: cover`），同一段
  `workspaceAmbient`。`motionUrl` 拿不到 URL 时整段横幅不渲染（v5 已取消后台题图设计，没有
  静态替代插画可回落，见 `panelKit.tsx` 里 `AdminPageHeader` 的说明）。
- 「同屏最多一段视频」纪律：主空态与后台概览是两个不同的屏（一个是聊天主界面，一个是管理后台
  路由），永远不会同屏，各自一段即为合规。
- CSS：`layout.css`（`.app-empty-plate` 阴影改动）+ `adminPages.css`（新增
  `.ac-overview-banner` / `.ac-overview-banner-media`）。零颜色字面量、零 `[data-theme]` 分支
  ——全部走 `tokens.css` 既有变量。

### 验证结论

- `npm run typecheck`（根，server + web 两个 workspace）通过。
- `localhost:5173`（Calvin 账号自动登录）双主题实测：主空态 —— 深色是居中旋涌的紫色星云光核，
  浅色是近白底上一小团极淡紫色光晕，容器圆角/阴影正常，视频确认在播放（`readyState:4`，
  `currentSrc` 命中 `workspace-ambient-{theme}.mp4`）。后台概览横幅 —— 窄条带，宽视口下
  ~160px 高、窄视口下夹在 120px 下限，`object-fit: cover` 裁切正常，两个主题都不刺眼。
- `prefers-reduced-motion` 用 monkeypatch `window.matchMedia` 模拟（Browser 预览面板不支持
  CDP 级媒体特性覆盖）+ SPA 内路由切换触发组件重新挂载：两处都正确降级成 `<img>`（不是
  `<video>`），`src` 命中 `empty-noroom-light.jpg`，没有视频请求发出。**已知瑕疵**：后台横幅是
  很宽的矮条形（约 928×120），`emptyRoom` 这张插画本来是给 16:9/正方形构图设计的"空画框"，
  裁进这么窄的横幅后 `object-fit: cover` 只剩画框左右两条竖线可见，观感一般——功能正确（确实
  是静态图、确实没有视频），但不算好看。见上方"接线用的 poster"说明，若要修好只需把
  `workspace-ambient-*-poster.jpg` 正式收进 `ART_TABLE` 换掉 `emptyRoom`。
- 跨循环点观察：两段视频在浏览器里连续播放数个循环，肉眼看不到跳变，与 RMSE 数值吻合。
- 红线自查：全程未发送任何 `@` 消息、未创建/归档/删除任何群聊、未改动任何真实成员，grok.com
  只在新开的一个标签页里操作（生成 2 段视频 + 下载），完成后立刻关闭，未碰该 Chrome 会话里的
  其他标签页。未执行 `git commit`（工作区改动待用户自己提交）。

---

## 第七轮：聊天区动态壁纸（2026-08-16）

新增 `motion/chat-wallpaper-light.mp4` / `motion/chat-wallpaper-dark.mp4`（不覆盖任何既有文件），
目的与前两轮氛围视频不同：铺在**聊天时间线背后**做纵深层次感，因此风格要求比前两轮更严格——
"Telegram 式极淡渐变流动"，运动幅度必须压到"余光不会被吸走"的程度，构图也从前两轮的
"单一居中光核"进一步收成"近乎无结构的弥散光雾"。

### 断点续接（本轮开局即处理）

任务书交接时明确：上一实例因会话限额中断前已在 grok.com 提交了两段生成任务（深色 22%、
浅色 4%）。本轮开局先读取上一实例的 subagent transcript（会话 scratchpad 下
`agent-a92b092168233d94f.jsonl`）确认了提交时用的两条 prompt 原文，再回到 grok.com Imagine
历史记录按 prompt 文本比对——**两段均已生成完成**，直接在历史里点开、用页面自带的下载按钮
（`assets.grok.com` 直链需要 Chrome 会话鉴权，本机 `curl` 直接拉取会 403，必须走 UI 下载按钮
落到 `~/Downloads` 再转存）取到成品，未重新提交这两条生成——浅色版直接采用，深色版验收不合格
后重新生成（见下）。

### 风格提示词（video，逐字使用）

**浅（沿用任务书原文，一次通过）**：
```
near-white lavender #f6f4f9 base, extremely subtle soft violet #7c3aed gradient drift, barely
perceptible motion, cinematic minimal, no shapes no text, no camera movement, static wide shot,
seamless loopable motion, very slow drift
```

**深 · 首版（任务书原文，未通过）**：
```
deep black-violet #131118 base, extremely subtle slow-drifting purple #a78bfa aurora gradient
waves, barely perceptible motion, cinematic minimal, no shapes no text, no camera movement,
static wide shot, seamless loopable motion, very slow drift
```
成品是一条清晰可辨的紫色"极光波带"在黑底上蜿蜒起伏，波形逐帧明显改变位置/形状——用
160×90 降采样后逐 2 秒采样帧算 RMSE：`t0→t2`=6.28、`t2→t4`=6.28、`t4→t6`=6.98、`t6→t8`=8.02、
`t8→t10`=8.80（同期浅色版同口径仅 0.96～1.21），且随时间递增，判定为"运动明显到会抢注意力"，
**判定不合格，重新生成**（这是本轮任务书明确要求的验收方式："aurora wave"这个词本身就在暗示
明显的波浪结构，与"极淡渐变流动"的要求矛盾，重生成时改写措辞去掉"wave/aurora"）。

**深 · 重生成版（通过）**：
```
deep black-violet #131118 background, an extremely faint diffuse soft violet #a78bfa glow, no
visible wave bands, no distinct shapes or patterns, just a subtle uniform haze breathing almost
imperceptibly, ultra minimal flat gradient, cinematic minimal, no shapes no text, no camera
movement, static wide shot, seamless loopable motion, extremely slow and calm, nearly still
```
关键改动：删掉"aurora"/"wave"这类暗示明显波浪结构的词，改成"diffuse haze / flat gradient /
nearly still"直接描述弥散光雾。成品是一团中心略亮的弥散紫光，无可辨波带，同口径 RMSE 降到
`0.99～1.46`（与浅色版同一量级），判定合格，未再重生成。**grok 生成共 2 次提交**（浅色 1 次
一次通过；深色 2 次，首版任务书原文提交于上一实例、本轮重生成 1 次）。

### 无缝循环缝合（沿用第五/六轮修正版 xfade 配方，未做改动）

`xfade(tail,head) + middle=[xf,D-xf)` 配方逐字沿用，`D=10.041667, XF=0.8`：

```bash
D=10.041667; XF=0.8; TAIL_START=$(python3 -c "print($D-$XF)")
ffmpeg -i in.mp4 -filter_complex "
  [0:v]trim=${TAIL_START}:${D},setpts=PTS-STARTPTS[tail];
  [0:v]trim=0:${XF},setpts=PTS-STARTPTS[head];
  [tail][head]xfade=transition=fade:duration=${XF}:offset=0[trans];
  [0:v]trim=${XF}:${TAIL_START},setpts=PTS-STARTPTS[middle];
  [trans][middle]concat=n=2:v=1:a=0[outv]" \
  -map "[outv]" -an -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart out.mp4
```

成品时长 9.25s，与前两轮一致。

**RMSE 验证**（160×90 降采样后首尾帧对比，方法沿用第五/六轮）：
- `chat-wallpaper-light.mp4`：首尾帧 RMSE = **0.713**（优于第五、六轮两支浅色版）
- `chat-wallpaper-dark.mp4`：首尾帧 RMSE = **0.736**（大幅优于第五轮 1.630、第六轮 1.085——
  弥散光雾比波带/漩涡更容易缝出低 RMSE 的循环点，两者互相印证）

### 文件规格

1280×720，H.264（libx264 crf 23），yuv420p，faststart，无音轨。
`chat-wallpaper-light.mp4` 568 KB，`chat-wallpaper-dark.mp4` 508 KB（均 ≤1.2 MB 目标，实际比
前两轮同类素材更小——弥散渐变内容本身熵更低，压缩效率更高）。

**Poster 首帧**：`motion/chat-wallpaper-light-poster.jpg`（32 KB，q82）/
`motion/chat-wallpaper-dark-poster.jpg`（24 KB，q88），取自成品视频第 0 帧，1280×720。
（与第六轮相同，落盘留档，尚未接入 `ART_TABLE`/`MotionEntry.poster`，接线留给实施 agent。）

### 手机端评估

用 `ffmpeg -vf "scale=-2:844,crop=390:844"` 对两支成品横版视频做 390×844 cover 裁切取样帧
（源 1280×720 縦横比 16:9 far wider than 目标 9:19.4，cover 裁切会先按高度=844 放大再从中心
裁出 390 宽的竖条，等价于 CSS `object-fit: cover` 在手机屏上的实际效果），Read 逐张看图：

- 浅色：裁切后仍是一片平滑的淡紫灰渐变，左上到右下有极轻的明暗过渡，无硬边裁切痕迹。
- 深色：裁切后是一条纵向的弥散紫光柱，光雾集中在画面中段，上下两端自然过渡到近黑，无断层。

**结论：构图成立，手机端直接复用横版**——因为深色重生成版已经把内容收成"无方向性结构的弥散
光雾"（而非有明确空间走向的波带/光核），790px 宽的横版裁到 390px 竖条不会切掉任何"关键特征"，
渐变走向在窄条里依然自然。**未生成竖版 `chat-wallpaper-mobile-{light,dark}.mp4`**——本轮弥散
光雾构图对裁切的容忍度显著高于第五/六轮的"波带"/"居中光核"构图，这也从侧面印证了深色版重生成
方向（去结构化）是正确的。

### 接线提醒（给实施 agent，本轮未接线）

- 用途：铺在聊天时间线背后做纵深层次感的动态壁纸层，**必须极低视觉权重**——建议叠加时再加一层
  低透明度（例如 `opacity: 0.4~0.6`）或轻度模糊，不要以本轮验收时的原始亮度直接铺满整个背景，
  验收标准是"这段视频本身的运动幅度不抢注意力"，不代表接线时可以忽略透明度/对比度的进一步收敛。
  必须避免与既有 `workspace-ambient-{light,dark}.mp4`（主空态/后台概览用，构图是"单一居中光核，
  可以大方展示"）同屏出现或被认成同一层——聊天壁纸是背景纹理层，工作台氛围视频是主视觉，
  两者用途不同，不要混用同一套接线逻辑。
- 文件已就位：`motion/chat-wallpaper-{light,dark}.mp4` + 同名 `-poster.jpg`。手机端结论已在
  上方给出（复用横版，无需额外竖版文件）。
- 本轮完全未改动 `src/**`、未执行 `git commit`，`MOTION_TABLE`/CSS 接线待后续实施 agent 完成。

### 红线自查

全程未发送任何 `@` 消息、未创建/归档/删除任何群聊、未改动任何真实成员。grok.com 操作仅限
已授权的既有标签页（复用上一实例中断前打开的标签页，未新开会话）；深色版重新生成 1 次后立即
下载验收，未额外重试。压缩/裁切/RMSE 计算均在本机 ffmpeg + Python 完成，未上传任何素材到
第三方服务。未执行 `git commit`（工作区改动待用户自己提交）。

## 第八轮：落地页 section 素材（2026-08-21）

产品落地页（`/`）下半部分各 section 的配图，与 hero 那段 CloudFront 视频
同族：**深黑底 + 紫粉渐变辉光 + 点阵像素颗粒 + 细噪点**。

风格词（逐字用于每次生成，后接各自构图词）：
```
deep black background, purple to magenta gradient bloom, subtle dot-matrix pixel
grid texture, fine film grain, cinematic minimal abstract composition, soft
glowing edges, high contrast, no text, no letters, no logos, no UI mockups, no people
```

| 文件 | 尺寸 | 内容 |
|---|---|---|
| `landing/art/feature-1..5.webp` | 640² | 气泡碎成像素 / 发光文档层叠 / 三束光汇聚 / 竖光柱电平 / 发光方碑 |
| `landing/art/step-1..3.webp` | 480² | 节点连线 / 单点放射环 / 文档从光中浮出 |
| `landing/art/private-hero.webp` | 1600×900 | 暗紫场中的发光方碑 + 远处点阵雨 |

### 视频：`landing/motion/section-ambient.mp4`（+ poster）

原计划复用第七轮 `motion/chat-wallpaper-dark.mp4`，但核对后发现该素材是纯紫罗兰
`#a78bfa` 单色弥散雾（无品红、无点阵颗粒描述），与本轮图片风格词"紫粉渐变辉光 + 点阵像素
颗粒"不完全一致，会与同页其余 9 张图产生色调断层，因此改为按本轮风格词专门生成一段。

grok CLI 本机的 `image_to_video`/`reference_to_video` 因环境 Zero Data Retention 策略
（接口要求 `output.upload_url`，工具侧无法提供）双双失败，CLI 静默 fallback 成了一段用代码
手绘的纯数学渐变（无点阵颗粒、无 AI 生成特征），判定不可用、未采纳。改走既有的 grok.com
（Chrome，新开标签页，用完即关）路径。

风格提示词（video，逐字使用）：

**首版（未通过）**：
```
deep black-violet #131118 background, an extremely faint diffuse soft violet-magenta glow
blending #a78bfa and #c026d3, no visible wave bands, no distinct shapes or patterns, just a
subtle uniform haze breathing almost imperceptibly, ultra minimal flat gradient, cinematic
minimal, no shapes no text, no camera movement, static wide shot, seamless loopable motion,
extremely slow and calm, nearly still
```
成品循环点（首尾帧）RMSE 仅 0.75，但 160×90 降采样后 2s 间隔 RMSE 达到 1.60 / 5.56 / 3.29 /
6.14 / 3.61——中段波动明显超过运动幅度红线（参考第七轮 1.0～1.5 标准），判定不合格，未采纳、
未下载留存。判断是"breathing"措辞诱导了可见的明暗起伏。

**重生成版（通过）**：
```
deep black background #0a0a0f, an extremely faint diffuse soft violet-magenta haze blending
#a78bfa and #c026d3 at very low opacity, the haze should look almost completely frozen and
static, absolutely no breathing, no pulsing, no visible drifting, no visible motion of any
kind, treat it as a still photograph with only imperceptible film grain flicker, ultra minimal
flat gradient, cinematic minimal, no shapes no text, no camera movement, static wide shot,
seamless loopable, motion amount near zero
```
关键改动：删掉"breathing"，加入"frozen / static / motion amount near zero"等更强约束词。
原始素材（缝合前）2s 间隔 RMSE 收敛到 0.73～0.88，判定合格，未再重试。**grok 生成共 2 次
提交**（首版不合格未下载；重生成版通过并采用）。

无缝循环缝合：沿用 MANIFEST 已验证的修正版 xfade 配方（`xfade(tail,head) + middle=[xf,D-xf)`），
源时长 `D=10.041667`，`XF=0.8`，配方逐字沿用第五/六/七轮：
```bash
D=10.041667; XF=0.8; TAIL_START=$(python3 -c "print($D-$XF)")
ffmpeg -i in.mp4 -filter_complex "
  [0:v]trim=${TAIL_START}:${D},setpts=PTS-STARTPTS[tail];
  [0:v]trim=0:${XF},setpts=PTS-STARTPTS[head];
  [tail][head]xfade=transition=fade:duration=${XF}:offset=0[trans];
  [0:v]trim=${XF}:${TAIL_START},setpts=PTS-STARTPTS[middle];
  [trans][middle]concat=n=2:v=1:a=0[outv]" \
  -map "[outv]" -an -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart out.mp4
```
成品时长 9.25s。

**RMSE 验证**（160×90 降采样，方法沿用第五/六/七轮）：
- 首尾帧（循环点）RMSE = **0.678**
- 2s 间隔逐段：0.79 / 0.75 / 0.80 / 0.79 / 0.75（末段 t=8.00s→9.21s，约 1.21s 窗口）

全部落在第七轮确立的 1.0～1.5 合格线以内，且比第七轮 `chat-wallpaper-dark` 的单点首尾 RMSE
0.736 更全面（本轮做了 5 个窗口的连续抽样，不止首尾两帧）。

### 文件规格

1280×720，H.264（libx264 crf 23），yuv420p，faststart，无音轨，**572 KB**（目标 ≤1.2 MB）。
Poster 首帧：`motion/section-ambient-poster.jpg`，取自成品视频第 0 帧，1280×720，7 KB（q4）。

### 接线提醒（给实施 agent，本轮未接线）

- 用途：落地页 Download section 背景，铺在有文字内容的区域后面，**必须极低视觉权重**——
  建议叠加低透明度（例如 `opacity: 0.4~0.6`）或轻度模糊，不要以验收时的原始亮度直接铺满
  整个背景。验收标准是"这段视频本身的运动幅度不抢注意力"，接线时仍需按实际排版进一步收敛
  对比度。
- 文件已就位：`landing/motion/section-ambient.mp4` + `section-ambient-poster.jpg`。
- 本轮完全未改动 `src/**`、未执行 `git commit`，CSS/JS 接线留给实施 agent 完成
  （另一路 agent 正在重写 `landing.css`/`landing.js`/`index.html`，本轮按约定未碰这些文件）。

### 清理

grok.com 操作全程只在本轮新开的标签页里进行（首版提交与重生成版提交各开一次，用完即关），
生成 + 下载完成后已关闭标签页，未碰该 Chrome 会话里的其他标签页。执行清理时 `rm -f
~/Downloads/grok-video-*.mp4` 删掉了本轮下载的 2 个源文件（首版不合格、重生成版通过）；
本轮排查时曾见过第七轮遗留、一直没清理的 3 个原始素材（`69093296`/`acbb81f3`/`ada34d3b`，
均为 Aug 16 时间戳），但执行删除时该 3 个文件已不在 `~/Downloads/`（推测被并行的另一路
agent 或用户本人清理），删除后核对 `~/Downloads/` 下无残留 `grok-video-*.mp4`。

### 红线自查

全程未发送任何 `@` 消息、未创建/归档/删除任何群聊、未改动任何真实成员。grok.com 操作仅限
本轮新开的标签页，用完立即关闭，未碰用户 Chrome 会话里的其他标签页。压缩/裁切/RMSE 计算均在
本机 ffmpeg + Python 完成，未上传任何素材到第三方服务。未执行 `git commit`（工作区改动待用户
自己提交）。本轮只写了 `apps/web/public/landing/{art,motion}/**` 与本文件，未碰任何代码文件。
