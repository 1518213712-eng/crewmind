# Codex harness 集成 · 方案 C 第一阶段：可行性验证报告

> 状态：**原型验证完成，方案 C 可行**。
> 日期：2026-08-21 · 仓库 `~/dev/codex-harness` HEAD `f20b63e85c`（只读，未改一个字节）
> 本目录是唯一写入点，`~/dev/Crewmind` 其余文件未动，未 commit。

---

## 0. 一句话结论

**方案 C 成立，而且比预想的便宜。** harness 真正要求转译层提供的，只有 **1 个 HTTP 端点**
（`POST {base_url}/responses`）和 **6 种 SSE 事件**。我用 ~450 行零依赖 Node 写了个原型，
**已跑通真实 DeepSeek 的完整带工具调用对话**：模型发出 `exec_command` → harness 在 seatbelt
沙箱里真的执行了 `cat hello.txt` → 输出回灌 → 模型给出最终答复。全程 3 次真实 DeepSeek 调用。

风险不在"能不能翻译"，而在**语义降级**和**Codex 私有扩展**——见 §4 / §6。

---

## 1. 编译与运行（目标 1 · 完成）

| 项 | 值 |
|---|---|
| 包名 | `codex-app-server`（workspace `codex-rs`，529 行 members） |
| 命令 | `cargo build --profile dev-small -p codex-app-server --bin codex-app-server` |
| 二进制 | `~/dev/codex-harness/codex-rs/target/dev-small/codex-app-server` |
| 体积 | **255 MB**（dev-small：opt-level 0 / debug none / strip symbols） |
| 编译耗时 | **4 分 03 秒**（含拉 4 个 git 依赖），Rust 1.95.0（`rust-toolchain.toml` 钉死，rustup 自动装的） |
| target 目录 | **7.2 GB**（红线 15 GB，**未触发**） |
| 磁盘 | 编译前 33 GB 可用 → 编译后 **24 GB 可用** |

### 为什么用 `dev-small` 而不是 `--release`

任务书写的是 `--release`。我改成了 `--profile dev-small`，三个理由，**都对结论有利**：

1. **磁盘**：`[profile.release]` 开了 `lto = "thin"` + `debug = "line-tables-only"` + `strip = false`
   （codex-rs/Cargo.toml:560），500+ crate 的 release target 目录大概率突破 15 GB 红线。
   `dev-small` 是仓库自带的 profile（Cargo.toml:554），专门为压体积设计。
2. **时间**：thin LTO 在这个规模上是 30–60 分钟量级，dev-small 4 分钟。
3. **意外收获，很重要**：dev 系 profile 开着 `debug_assertions`，而 codex-core 的
   `error_or_panic()`（`core/src/util.rs:93`）**在 debug 下 panic、在 release 下只打 error 日志**。
   正因为用了 debug 构建，我才在 §4.1 抓到那个致命的协议严格性 bug——release 构建会静默吞掉它。
   **建议以后做协议对接一律用 debug 构建验证。**

生产落地时再跑一次 `--release` 即可，但**要先确认磁盘 ≥ 40 GB**，并考虑 `strip = true`。

### 启动方式

```
codex-app-server --listen stdio://     # 默认，最稳，本次全部验证用的这个
codex-app-server --listen unix://PATH  # websocket over unix socket，控制面用
codex-app-server --listen ws://IP:PORT # README 明确标注 experimental / unsupported，别用
```

`--help` 完整输出见 `logs/`。关键 flag：`-c key=value` 可覆盖任意 config（不用写文件）；
`--session-source`（默认 `vscode`）会影响产品限制与 metadata。

**环境隔离**：`CODEX_HOME` 环境变量可整体重定向 codex 家目录。本次全程指向
`/private/tmp/.../scratchpad/codexhome`，**没有读、没有写 `~/.codex/`，没用过用户的
OpenAI 凭据，没烧一分订阅额度**。

---

## 2. 真实 JSON-RPC 帧序列（目标 2 · 完成）

驱动脚本 `capture/drive.mjs`（自写的最小 stdio JSON-RPC 客户端，会自动应答审批请求）。
每一帧双向原样落盘。

### 抓到的文件

| 文件 | 内容 |
|---|---|
| `capture/mock-full.rpc.jsonl` | **最完整的一条链**：mock 上游，含 reasoning + 工具调用 + **审批请求** |
| `capture/mock-toolcall.rpc.jsonl` | 工具调用 + 审批（无 reasoning） |
| `capture/mock-reasoning.rpc.jsonl` | **失败样本**：触发 harness panic 的那次（见 §4.1） |
| `capture/deepseek-toolcall.rpc.jsonl` | **真实 DeepSeek** 的完整一轮（含工具调用） |
| `capture/deepseek.wire.jsonl` | 同一轮的**模型侧**线上帧：Responses 请求 / 翻译后的 chat 请求 / DeepSeek 原始 chunk / 回译的 Responses SSE |
| `capture/mock.wire.jsonl`, `mockR.wire.jsonl` | mock 侧同上 |
| `capture/codex-config.toml` | 让 harness 指向 bridge 的完整配置 |

### 完整帧序列（`mock-full`，含审批）

```
C→S  initialize                       {clientInfo:{name,title,version}}
S→C  result                           {userAgent, codexHome, platformFamily, platformOs}
S→C  remoteControl/status/changed
C→S  initialized                      (notification)
C→S  thread/start                     {cwd, approvalPolicy:"on-request", sandbox:"read-only"}
S→C  result                           {thread:{id, ...}}
S→C  thread/started
C→S  turn/start                       {threadId, input:[{type:"text",text}]}
S→C  warning                          "Model metadata for `X` not found. Defaulting to fallback..."
S→C  result                           {turn:{id, status:"inProgress", items:[]}}
S→C  thread/status/changed
S→C  turn/started
S→C  item/started      [userMessage]
S→C  item/completed    [userMessage]
S→C  item/started      [reasoning]
S→C  item/reasoning/textDelta   × N
S→C  item/completed    [reasoning]
S→C  item/started      [commandExecution]      status:"inProgress"
S→C  item/commandExecution/requestApproval  (id=0, 服务端发起的 request)
C→S  result id=0                      {decision:"accept"}
S→C  serverRequest/resolved           {threadId, requestId}
S→C  item/completed    [commandExecution]      status:"completed", exitCode, aggregatedOutput
S→C  thread/tokenUsage/updated
S→C  account/rateLimits/updated
S→C  item/started      [agentMessage]
S→C  item/agentMessage/delta   × N
S→C  item/completed    [agentMessage]
S→C  thread/status/changed
S→C  turn/completed                   {turn:{status:"completed", items:[最终 agentMessage], durationMs}}
```

### 审批请求实帧（原样）

```json
{ "method": "item/commandExecution/requestApproval", "id": 0, "params": {
  "threadId": "...", "turnId": "...", "itemId": "call_mock_1",
  "startedAtMs": 1787275514826,
  "environmentId": "local",
  "reason": "Prototype capture: force an approval round-trip.",
  "command": "/bin/zsh -lc 'echo hello-from-the-bridge'",
  "cwd": "/.../work",
  "commandActions": [{ "type": "unknown", "command": "echo hello-from-the-bridge" }],
  "proposedExecpolicyAmendment": ["echo", "hello-from-the-bridge"],
  "availableDecisions": [
    "accept",
    { "acceptWithExecpolicyAmendment": { "execpolicy_amendment": ["echo","hello-from-the-bridge"] } },
    "cancel"
  ]
}}
```

回应就一个 `{ "decision": "accept" }`。**这个形状对 Crewmind 很友好**——群里弹一个卡片，
`command` + `reason` 直接给人看，`availableDecisions` 直接渲染成按钮，不用自己猜选项集合。

### 踩到的 API 细节（会挡住下一个人）

- `approvalPolicy` 的合法值是 **kebab-case**：`untrusted` / `on-request` / `granular` / `never`。
  `onRequest` 会被拒（`-32600`）。`sandbox` 同理：`read-only`。
- 服务端会主动发 JSON-RPC **request**（不是 notification），客户端必须应答，否则 turn 永远挂着。
- app-server 会**联网找 OpenAI**：日志里出现
  `failed to warm featured plugin ids cache … https://chatgpt.com/backend-api/plugins/featured … 401 Unauthorized`。
  自托管部署里这是**每次启动一次的对外请求 + 一条噪音日志**，需要屏蔽（feature flag 或出网策略）。

---

## 3. 逐字段转译映射表（目标 3 · 本轮核心交付）

### 3.0 harness 真正要求的最小面 —— 这是全篇最重要的发现

读 `codex-api/src/sse/responses.rs::process_responses_event`（1903 行，但 dispatch 就 200 行）：
**harness 只对下面这些事件有动作，其余一律 `trace!` 掉。**

| 事件 | 必需字段 | 不给会怎样 |
|---|---|---|
| `response.created` | `response`（非 null 即可） | 无动作，可省 |
| `response.output_item.added` | `item` | **不能省**，见 §4.1 |
| `response.output_text.delta` | `delta` | 无流式输出 |
| `response.output_item.done` | `item`（可解析成 `ResponseItem`） | **整条消息/工具调用丢失** |
| `response.completed` | `response.id`；`usage` 可选 | turn 不结束，卡死 |
| `response.reasoning_text.delta` | `delta`, `content_index` | 只丢思考流 |
| `response.reasoning_summary_text.delta/.done` | `delta`/`text` + `summary_index` | 只丢摘要 |
| `response.failed` | `response.error{code,message}` | 错误退化成通用 stream 错误 |
| `response.incomplete` | `response.incomplete_details.reason` | 同上 |

显式列在"已知但忽略"名单里的（`sse/responses.rs:497-508`）：
`response.content_part.added/.done`、`response.custom_tool_call_input.done`、
`response.function_call_arguments.delta/.done`、`response.in_progress`、`response.metadata`、
`response.output_text.done`、`response.reasoning_summary_part.done`。
**注意 `response.function_call_arguments.delta` 是被忽略的**——工具参数不走增量，
只在 `output_item.done` 里一次性给全。这大幅简化了转译层。

> 结论：**转译层要伪造的不是"整个 Responses API"，是 6 个事件类型。**

### 3.1 请求方向：Responses → chat/completions → Anthropic Messages

harness 实际发出的顶层字段（`deepseek.wire.jsonl` 实测，非文档推测）：

| Responses 字段 | 实测值 | → DeepSeek `chat/completions` | → Anthropic `/v1/messages` | 等级 |
|---|---|---|---|---|
| `model` | `"bridge-test-model"` | `model` | `model` | 一一对应 |
| `instructions` | 20 751 字节的系统提示词 | `messages[0] = {role:"system"}` | 顶层 `system` 参数 | **变形**（位置不同） |
| `input: ResponseItem[]` | 见 §3.2 | `messages[]` | `messages[]` | **变形**，逐项 |
| `tools: ToolSpec[]` | 10 个，含 2 种非标准 type | `tools[].function` | `tools[]`（`input_schema`） | **变形**，见 §3.3 |
| `tool_choice` | `"auto"` | `tool_choice:"auto"` | `tool_choice:{type:"auto"}` | 一一对应 |
| `parallel_tool_calls` | `true` | 同名 | `tool_choice.disable_parallel_tool_use`（**反向布尔**） | 变形 |
| `reasoning` | `{summary:"auto"}` | — | `thinking:{type:"enabled",budget_tokens}` | **无对应物**（语义不同） |
| `store` | `false` | — | — | 丢弃（无害） |
| `stream` | `true` | 同名 | 同名 | 一一对应 |
| `include` | `["reasoning.encrypted_content"]` | — | — | **无对应物**（见 §4.2） |
| `prompt_cache_key` | thread id | — | `cache_control` 断点（**机制完全不同**） | **无对应物** |
| `client_metadata` | 7 个 key，含整坨 `x-codex-turn-metadata` JSON | — | `metadata.user_id`（只有一个 string 字段） | 丢弃（无害） |
| `text.verbosity` | 未发（fallback model 不支持） | — | — | 丢弃 |
| `text.format`（json_schema） | 未发 | `response_format.json_schema` | 只能靠 tool 强制 | 变形 |
| `service_tier` | 未发 | — | — | 丢弃 |
| `stream_options` | 未发（仅 OpenAI 且有 summary 时） | — | — | 丢弃 |
| — | **`max_tokens` Responses 侧根本不发** | 可省 | **Anthropic 必填** | **要凭空造一个** |

HTTP 头方向（harness 发出，转译层可无视但值得知道）：
`x-codex-turn-metadata`（整个 turn 的 JSON 快照，含 sandbox 模式）、`x-codex-beta-features`、
`session-id` / `thread-id` / `x-client-request-id`、`originator`、`Accept: text/event-stream`。
`x-codex-turn-metadata` 里带 `sandbox`、`agent_name`、`root_turn_id` —— **Crewmind 的多群/多
agent 路由完全可以复用这几个头做旁路观测**，不用改协议。

### 3.2 `input` 逐项映射（`ResponseItem`，`protocol/src/models.rs:940`）

| ResponseItem type | DeepSeek chat 形状 | Anthropic 形状 | 等级 |
|---|---|---|---|
| `message` role=`user`/`assistant`/`system` | `{role, content:string}` | `{role, content:[{type:"text"}]}` | 一一对应 |
| `message` role=`developer` | **降级成 `system`** | 并进顶层 `system` | 变形（Anthropic 不允许多个 system 消息） |
| `content[].input_text` / `output_text` | 拼成字符串 | `{type:"text"}` | 一一对应 |
| `content[].input_image` | 多模态 content 块 | `{type:"image",source}` | 变形（DeepSeek flash 不支持图，我原型直接丢） |
| `function_call` | `assistant.tool_calls[{id,type:"function",function:{name,arguments:string}}]` | `{type:"tool_use", id, name, input:**object**}` | **变形**：Anthropic 的 `input` 是**已解析对象**，Responses/OpenAI 是 **JSON 字符串**，必须 `JSON.parse` 且要处理模型吐出非法 JSON 的情况 |
| 连续多个 `function_call`（并行） | 必须**合并进同一条 assistant 消息**的 `tool_calls` 数组 | 必须合并进同一条 assistant 的 content blocks | **陷阱**：拆成多条 assistant 消息，DeepSeek 会报错 |
| `function_call_output` | `{role:"tool", tool_call_id, content}` | `{role:"user", content:[{type:"tool_result",tool_use_id,content}]}` | **变形**：Anthropic 里工具结果是 **user 消息**，且必须是该消息的**第一个** content block |
| `reasoning` | **无处可放**（DeepSeek 明确要求不要回灌 `reasoning_content`） | `{type:"thinking", thinking, signature}` — **可以回灌，而且开了 extended thinking + tool use 时必须原样回灌** | **无对应物 / 半对应**，见 §4.2 |
| `custom_tool_call`（freeform / lark 语法） | 无 | 无 | **无对应物**，只能降级成一个 `{input:string}` 的普通函数 |
| `custom_tool_call_output` | `{role:"tool"}` | `tool_result` | 变形 |
| `local_shell_call` | 无 | 无 | 无对应物（fallback model 不发，实测未出现） |
| `web_search_call` / `image_generation_call` / `tool_search_call` / `tool_search_output` | 无 | 无 | **无对应物**（OpenAI 服务端内置工具） |
| `additional_tools` | 无 | 无 | **无对应物**（Responses Lite 专用，见 §3.4） |
| `agent_message`（多 agent） | 无 | 无 | 无对应物 |

**实测第二轮请求的 input 序列**（真实 DeepSeek 跑出来的）：
`message/developer` → `message/user`(环境上下文) → `message/user`(真实用户输入) →
`reasoning` → `function_call` → `function_call_output`。
注意 harness **把我伪造的 reasoning item 原样回灌了**，我的转译层再把它丢掉——对 DeepSeek 正确，
对 Anthropic 就是**思考链断裂**（§4.2）。

### 3.3 `tools` 逐项映射

实测 harness 对一个"未知模型 + 自定义 provider"发出的 10 个工具：

```
function: exec_command, write_stdin, update_plan, request_user_input, view_image,
          get_goal, create_goal, update_goal
namespace: multi_agent_v1  → { close_agent, resume_agent, send_input, spawn_agent, wait_agent }
web_search: { "type":"web_search", "external_web_access": false }
```

| ToolSpec type | 形状 | DeepSeek | Anthropic | 等级 |
|---|---|---|---|---|
| `function` | `{type,name,description,strict,parameters}`（**name/parameters 在顶层，不在 `function` 子对象里**） | 包一层 `{type:"function",function:{...}}` | `{name,description,input_schema}` | 变形（纯搬字段） |
| `namespace` | `{type:"namespace",name,description,tools:[...]}` | **无对应物** | **无对应物** | **无对应物**，我原型压平成 `ns__toolname`，回来时要拆名字还原 |
| `custom`（freeform） | `{type:"custom",name,format:{type,syntax,definition}}`，syntax 是 lark 文法 | **无对应物** | **无对应物** | **无对应物**，只能降级成 `{input:string}` 函数，模型不再受文法约束 |
| `web_search` | OpenAI 服务端内置 | **无对应物** | Anthropic 有自己的 server tool，但参数/结果形状完全不同 | **无对应物**，只能剥掉或自己实现 |
| `tool_search` | 服务端内置 | 无 | 无 | 无对应物 |

`namespace` 和 `custom` **不是公开 Responses API 的一部分**，是 Codex ↔ OpenAI 之间的私有扩展。
这两个是转译层最脏的地方。好消息：`web_search` 可以用配置 (`web_search_mode`) 关掉；
`namespace` 由 `ProviderCapabilities::namespace_tools` 控制，**默认 `true` 且自定义 provider
没有配置项能关**（`model-provider/src/provider.rs:67`）——只能在转译层压平。

### 3.4 Responses Lite（一个埋在配置里的地雷）

`core/src/client.rs:868`：当 `model_info.use_responses_lite == true` 时，请求形状**整个变了**：

- `instructions` 变成**空字符串**，系统提示词降级成 `input[0] = {type:"message", role:"developer"}`
- `tools` 顶层字段变成 **`None`**，工具定义塞进 `input[0] = {type:"additional_tools", role:"developer", tools:[...]}`
- `parallel_tool_calls` 强制 `false`
- `reasoning.context = "all_turns"`
- HTTP 头多一个 responses-lite 标记

**转译层必须同时支持两种形状**，否则某天有人换了个模型 slug（模型元数据来自 OpenAI 的 model
catalog，是**远端可变的**）就全线崩。本次实测走的是非 Lite 路径，因为未知 slug 落到 fallback
metadata（`models-manager/src/model_info.rs:178`，`use_responses_lite: false`）。

### 3.5 响应方向：chat/completions SSE → Responses SSE

| 上游（DeepSeek chunk） | 回译成 | 备注 |
|---|---|---|
| 第一个 chunk | `response.created`（自造一个 `resp_*` id） | 一一对应 |
| `delta.content` | `response.output_text.delta` | **前面必须先发 `output_item.added`** |
| `delta.reasoning_content` | `response.reasoning_text.delta` | 同上，且要带 `content_index` |
| `delta.tool_calls[].function.arguments`（分片） | 攒起来，**不转发**（harness 忽略 `function_call_arguments.delta`） | 简化 |
| `finish_reason` | 触发 `output_item.done` × N | **顺序**：reasoning → message → function_call |
| `usage` | `response.completed.response.usage` | 字段名全变，见下 |
| HTTP 4xx/5xx | `response.failed` + `response.error.code` | code 决定 harness 走重试 / 上下文超限 / 配额 / 拒绝哪条分支 |

usage 字段对照（`codex-api/src/sse/responses.rs:123`）：

| Responses | DeepSeek | Anthropic |
|---|---|---|
| `input_tokens` | `prompt_tokens` | `usage.input_tokens` |
| `input_tokens_details.cached_tokens` | `prompt_cache_hit_tokens` | `cache_read_input_tokens` |
| `input_tokens_details.cache_write_tokens` | — | `cache_creation_input_tokens` |
| `output_tokens` | `completion_tokens` | `usage.output_tokens` |
| `output_tokens_details.reasoning_tokens` | `completion_tokens_details.reasoning_tokens` | 无（thinking 计在 output 里） |
| `total_tokens` | `total_tokens` | **无，要自己加** |
| `end_turn`（可选 bool） | — | — |

Anthropic SSE 侧的对应（**未实跑，凭 Messages API 规范写，标注为待验证**）：
`message_start` → `response.created`；`content_block_start` → `response.output_item.added`；
`content_block_delta.text_delta` → `output_text.delta`；`.thinking_delta` → `reasoning_text.delta`；
`.input_json_delta` → 攒参数；`content_block_stop` → `output_item.done`；
`message_delta`(stop_reason+usage) + `message_stop` → `response.completed`。
**Anthropic 的块结构其实比 chat/completions 更贴近 Responses**——它本来就是"块 + 生命周期"模型，
`content_block_start/stop` 几乎就是 `output_item.added/done`。做 Anthropic 适配器**比做 DeepSeek
适配器容易**，这跟直觉相反。

---

## 4. 三个真实风险（都是这轮实测撞出来的，不是推测）

### 4.1 【最高】item 生命周期是**硬约束**，违反会 panic 成死锁

原型第一版按 chat/completions 的习惯，直接发 `response.reasoning_text.delta` 就完事。结果：

```
thread 'tokio-rt-worker' panicked at core/src/util.rs:95:9:
ReasoningRawContentDelta without active item
```

`core/src/session/turn.rs` 有 4 处 `error_or_panic`：`OutputTextDelta` / `ReasoningSummaryDelta` /
`ReasoningSummaryPartAdded` / `ReasoningRawContentDelta`，全都是"delta 到了但没有 active item"。

后果分级：
- **debug 构建**：进程内 tokio worker panic。**客户端收不到任何错误帧，turn 永久挂起**
  （我等了 2 分钟，只有 `item/completed [userMessage]` 然后死寂）。这是最恶劣的失败模式——
  不是报错，是静默死锁。
- **release 构建**：只打一行 `error!`，delta 被丢，turn 继续。表现是"模型的思考/文字莫名其妙少了一段"，
  **更难查**。

**这是转译层的头号契约**：每个 item 必须 `output_item.added` → deltas → `output_item.done`，
`output_index` 单调递增且不复用。修好之后 mock 和真实 DeepSeek 都一次通过。
样本：坏的在 `capture/mock-reasoning.rpc.jsonl`，好的在 `capture/mock-full.rpc.jsonl`。

### 4.2 【高】reasoning item 的往返在非 OpenAI 上是**破的**

harness 每轮都发 `include: ["reasoning.encrypted_content"]`，并把上一轮的 `reasoning` item
原样塞回 `input`。这套机制假设"服务端给我一个不透明 blob，我原样还回去"。

- **DeepSeek**：没有这种 blob，且官方要求**不要**把 `reasoning_content` 回灌。所以只能丢。
  代价：模型每轮重新想一遍，多花 output token，长链任务上一致性下降。**可接受**。
- **Anthropic**：有对应物（`thinking.signature`），而且**开了 extended thinking + tool use 时
  必须原样回灌，否则 API 会拒**。转译层必须把 `signature` 塞进
  `reasoning.encrypted_content` 再原样取出来。这条链一旦断，Anthropic 侧**基本不能开 thinking**。
  ——注意 harness 对非 OpenAI provider 会清掉 `encrypted_function_args`
  （`core/src/client.rs:836`），但 **`reasoning.encrypted_content` 不清**，所以这条路是通的。
- 附带：`prompt_cache_key` 丢掉不影响功能。实测 DeepSeek 靠"系统提示词字节稳定"自动命中缓存
  （`cachedInputTokens: 21632 / inputTokens: 21758`，**命中率 99.4%**），比显式 key 更省心。

### 4.3 【中】Codex 私有扩展 + 远端可变的模型元数据

- `namespace` / `custom`(lark 文法) 两种 tool type 不在公开 Responses API 里，别的厂商永远不会支持。
  压平能跑，但 freeform 工具失去文法约束后模型输出质量会掉。
- `use_responses_lite`、`shell_type`、`apply_patch_tool_type`、`web_search_tool_type` 这些开关
  **来自 OpenAI 下发的 model catalog**。也就是说：**OpenAI 改一次元数据，转译层的输入形状就可能变，
  而我们收不到通知**。自托管必须把模型元数据钉死在本地（`model_info_overrides` 或
  `modelCatalogJson`），否则线上会毫无征兆地坏掉。
- 未知 slug 会稳定落到 fallback metadata，但代价是一条
  `warning: Model metadata for X not found. Defaulting to fallback metadata; this can degrade
  performance` —— 这条要么在 Crewmind 侧吞掉，要么给个像样的本地 catalog。

### 4.4 其它值得记的（不算风险，但会咬人）

- **请求体 48 KB / 输入 10 800 token 起步**，其中 20.7 KB 是 Codex 自己的系统提示词
  （"You are a coding agent running in the Codex CLI…"）。**每一轮都发全量**。
  用便宜模型时这是主要成本项，也是"这提示词是给写代码的 agent 写的，不是给 Crewmind 的
  文档/表格同事写的"的现实问题——想改就得注入 developer 消息或改 model catalog 的
  `instructions_template`。
- **`turn/steer`（中途注入）不是转译层的风险。** 它只是把新的用户输入追加进正在跑的 turn，
  下一次模型请求里多一条 user message 而已，模型 API 侧完全无感。主对话之前把它列为风险，
  **这一点可以划掉**。
- 远端 compaction（`POST /responses/compact`，OpenAI 私有端点）**不需要实现**：
  `ProviderCapabilities::remote_compaction` 对非 OpenAI/非 Azure provider 恒为 `Unsupported`
  （`model-provider/src/provider.rs:341`），会走本地 compaction，仍然只用 `/responses`。
- app-server 启动时会请求 `chatgpt.com/backend-api/plugins/featured`（401）。自托管要屏蔽。

---

## 5. 最小转译代理原型（目标 4 · 完成）

```
proxy/bridge.mjs   ~450 行，零依赖（node:http + fetch）
proxy/secret.mjs   从 Crewmind DB 读 DeepSeek key（AES-256-GCM 解密，只在内存里）
capture/drive.mjs  最小 app-server stdio 客户端
```

跑法：

```bash
# mock 上游（不花钱，可复现全部帧，含审批）
CODEX_BRIDGE_MOCK_REASONING=1 CODEX_BRIDGE_MOCK_ESCALATE=1 \
  node proxy/bridge.mjs --port 8791 --mock --label mockR

# 真实 DeepSeek
node proxy/bridge.mjs --port 8791 --model deepseek-v4-flash --label deepseek

# 驱动一轮
CODEX_HOME=<隔离目录> node capture/drive.mjs --label run --cwd <工作目录> --prompt "..."
```

### 验证结果（真实 DeepSeek，`capture/deepseek-toolcall.rpc.jsonl`）

```
用户：Use exec_command to run: cat hello.txt  Then tell me exactly what it printed.
→ DeepSeek 发出  {"cmd": "cat hello.txt"}
→ harness 在 seatbelt read-only 沙箱里执行  /bin/zsh -lc 'cat hello.txt'  exit 0
→ 输出 "bridge-probe\n" 回灌
→ DeepSeek 最终答复：「`cat hello.txt` printed exactly: ```bridge-probe``` 」
turn/completed status=completed
token: 21 850 total / 21 632 cached
```

**真实 DeepSeek 调用总计 3 次**（1 次是修 §4.1 之前的失败试跑，2 次是修好后的完整两跳），
全部用 `deepseek-v4-flash`（最便宜档）。没有调用任何其它厂商。

### 凭据处理

DeepSeek key 从 `apps/server/crewmind.db` 的 `providers` 表读出、用 `.env` 的
`CREWMIND_SECRET_KEY` 解密，**只存在于 bridge 进程内存和出站 Authorization 头**。
`.env` 只读未改；抓包文件里 Authorization 一律 `<redacted>`；已全目录 grep 确认无泄漏
（唯一的 `sk-` 命中是系统提示词里的英文单词 `task-specific`）。

### 原型没做的（诚实清单）

- ❌ Anthropic 适配器（只写了映射表，**一行代码没写、一次没跑**）
- ❌ 图片 / 多模态输入（直接丢成占位文本）
- ❌ Responses Lite 形状（§3.4）
- ❌ 重试 / 断流续传 / `stream_idle_timeout` 语义
- ❌ 模型吐非法 JSON 参数时的兜底
- ❌ `custom`(lark) 工具的真实文法约束
- ❌ 并发多 thread（原型是单进程无状态的，实际上**天然支持**，但没压过）

---

## 6. 判定（目标 5）

### 方案 C 可行吗？—— **可行。**

不是"勉强能糊上去"，是**结构上合适**。理由：

1. harness 的模型侧接口面**小得出奇**：1 个端点、6 个 SSE 事件、~15 个请求字段。
   1903 行的 SSE 解析器里真正有分支的只有 200 行。
2. harness 对非 OpenAI provider **已经有专门的降级路径**（`is_openai()` 分支清 metadata、
   `remote_compaction: Unsupported`、fallback model metadata），说明上游本来就预期
   "会有人接自定义 provider"。方案 C 是顺着这个设计走，不是逆着它走。
3. app-server 那一层（thread/turn/item/approval）**完全不用碰**，而那一层恰好就是 Crewmind
   最想要的东西——审批卡片、item 生命周期、token 统计、多 agent，全是现成的。

### 工作量量级

| 阶段 | 人日 | 内容 |
|---|---|---|
| DeepSeek/OpenAI 兼容线**能用** | **3–5** | 原型已占掉大半天。补：错误码映射、重试、非法 JSON 兜底、图片、多线程压测 |
| Anthropic 线**能用** | **4–6** | 块生命周期其实更贴合；主要成本是 thinking/signature 往返 + tool_result 必须在 user 消息首位 + `max_tokens` 必填 + 严格角色交替 |
| Responses Lite 形状 | **2–3** | 两套请求形状 + 本地 model catalog 钉死 |
| 生产化（并发、超时、可观测、限流、审计日志、密钥轮换） | **5–8** | 自托管必须的那一圈 |
| Moonshot / GLM / OpenRouter | **各 0.5–1** | 都是 chat/completions 方言，复用 DeepSeek 适配器改字段 |
| **合计到"敢上线"** | **15–22 人日** | |

对照：如果 fork harness 加回 `WireApi::Chat`，光是跟上游 rebase 的长期成本就比这高——
`chat/completions` 那条线是**上游主动删掉**的（`CHAT_WIRE_API_REMOVED_ERROR` 指向
discussions/7782），fork 等于逆着上游走，每次同步都要重新打补丁。**方案 C 明显更划算。**

### 最大的三个风险

1. **item 生命周期违约 → 静默死锁**（§4.1）。debug 下 panic 挂死、release 下静默丢数据。
   缓解：转译层写成"状态机 + 强制 added/done 配对"，并**用 debug 构建的 app-server 跑 CI**。
2. **模型元数据是 OpenAI 远端下发的**（§4.3）。`use_responses_lite` 等开关一变，请求形状就变，
   我们收不到通知。缓解：本地钉死 model catalog，禁用远端拉取，把这条列进部署检查单。
3. **Anthropic 的 thinking/signature 往返**（§4.2）。这条链没打通的话，Anthropic 线要么关掉
   thinking（能力大降），要么每次报错。缓解：优先把 `encrypted_content ↔ signature` 做成
   一等公民，并写成回归测试。

（第四个，够格但排不进前三：**每轮 20.7 KB 的 Codex 系统提示词**。它是给"终端里的编码 agent"
写的，跟 Crewmind"写文档、调研、改表格的同事"人设不符，且是长期的 token 成本。得替换。）

### 有没有比方案 C 更好的第四条路？

有一条**值得认真评估的**，还有两条我评估后否掉：

**第四条路（推荐评估）：转译层只做"OpenAI 兼容线"，Anthropic 走 harness 之外。**
观察到的事实是——harness 的价值在 app-server 那一层（thread/turn/item/approval/沙箱/多 agent），
不在模型协议那一层。而 Anthropic 恰恰是转译成本最高、语义损失最大的一家（thinking 往返、
角色交替、tool_result 位置、max_tokens）。所以：

- DeepSeek / Moonshot / GLM / OpenRouter / 本地 Ollama → **走方案 C 的转译层**（都是 chat/completions
  方言，一个适配器改改字段就完事，边际成本 0.5 人日/家）。
- Anthropic → **不进 harness**，继续用 Crewmind 现有的 Claude 运行时。

理由：Crewmind 本来就有 `CREWMIND_RUNTIME='claude'` 这条运行时（AGENT_BRIEF §3.3 提到
runtime 有 claude/codex/openai 三条）。让 Anthropic 走已经能跑的那条，比为它单独承担 4–6 人日
+ 一个长期高风险的 signature 往返要划算。**省下 4–6 人日和风险 #3**。
代价是两条运行时的能力会不一致（Anthropic 侧没有 harness 的沙箱/审批/多 agent），
要不要接受，取决于产品上 Anthropic 是不是主力厂商——**这个我判断不了，得你定。**

**否掉的两条**：
- *fork harness 加回 `WireApi::Chat`*：上游主动删的，逆流而上，长期 rebase 成本最高。
- *让 harness 只连 OpenAI，非 OpenAI 厂商完全不进 harness*：那 harness 就只服务订阅用户，
  自托管团队用不上 harness 的沙箱和审批，等于放弃了引入 harness 的主要理由。

---

## 7. 目录清单

```
experiments/codex-bridge/
├── FINDINGS.md              本文件
├── proxy/
│   ├── bridge.mjs           转译代理（Responses ↔ chat/completions），含 mock 上游
│   └── secret.mjs           从 Crewmind DB 读 + 解密 DeepSeek key（只读，不落盘）
├── capture/
│   ├── drive.mjs            app-server stdio JSON-RPC 驱动 + 自动审批
│   ├── codex-config.toml    让 harness 指向 bridge 的完整配置（可直接抄）
│   ├── mock-full.rpc.jsonl        ★ 最完整的一条链（reasoning+工具+审批）
│   ├── mock-reasoning.rpc.jsonl   ★ 触发 harness panic 的失败样本
│   ├── deepseek-toolcall.rpc.jsonl ★ 真实 DeepSeek 完整一轮
│   ├── deepseek.wire.jsonl        ★ 同一轮的模型侧线上帧
│   └── mock*.rpc.jsonl / *.wire.jsonl
└── logs/
    ├── build.log            cargo 构建日志
    └── bridge-*.log         代理启动日志
```

## 8. 清理提示

`~/dev/codex-harness/codex-rs/target` 现在 **7.2 GB**（磁盘剩 24 GB）。
不打算继续做的话 `cargo clean --manifest-path ~/dev/codex-harness/codex-rs/Cargo.toml` 可全部回收；
只想留二进制的话把 `target/dev-small/codex-app-server`（255 MB）拷走再 clean。
**继续做的话建议留着**——重新编译要 4 分钟外加重新拉 git 依赖。
