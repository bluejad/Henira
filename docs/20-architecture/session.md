# 事件溯源会话设计

> 依据原则 **P1（事件溯源 = 唯一事实源）**、**P2（append-only + 发送投影）**。
> 状态：**已定稿**（2026-11-12）——信封、事件词表 v0、派生规则、存储写入语义、fork 语义均已定。
> 工具 schema（D-044）与 `PermissionRequest` 载荷（D-046）已于 2026-11-14 定稿（见 [tools-approval.md](./tools-approval.md)）；无未定项。

---

## 1. 基本模型（已定）

- 会话 = **追加式 `SessionEvent` 日志**，持久化为 JSONL 文件；
- 模型历史**从不单独存储**：`deriveMessages(events)` 从日志派生出"发给模型的 messages"；
- 不变量（测试锁定）：**模型可见 ⟺ 已落日志**——任何请求都可从日志重建。

### 1.1 三处归属（已定 · 2026-11-12）

- **压缩 = 替换记录，不是删消息**：压缩插件只在日志尾部追加一条替换记录，声明"某段 `seq` 区间在派发时用摘要代替"；原事件永久保留，文件只增不减。派生规则见 §4。
- **审批问答对在回合内，不进模型历史**：`approval/asked` + `approval/decided` 夹在本回合事件流中间（`tool/call` 与 `tool/result` 之间），`deriveMessages` 跳过它们。两条硬规则：**没有打开的回合不接受审批记录**（`approval/revoked` 除外——撤销是设置动作，见下）；**先落 `decided` 再执行工具**（write-ahead）。
- **权限分两层**：会话内的"记住允许"是**事件**（追加进日志、随会话消亡、撤销 = 再追加一条；命令类工具落精确命令规则，write/edit 落精确路径规则，其余工具级）；跨会话的规则是**可手改的文件**（全局 `config/permissions.json` + 项目数据目录 `projects/<key>/permissions.json`，经 `ConfigService` 读）。判断标准一句话：**日志记"发生了什么"，规则记"以后怎么办"**。详见 [tools-approval.md](./tools-approval.md) §3.1。

## 2. 信封与事件词表 v0（已定 · 2026-11-12）

### 2.1 信封

```ts
interface SessionEvent<T extends string = string> {
  type: T; // 'tool/call'；首段是语义域（见 2.3）
  seq: number; // 会话内单调递增，从 1 开始
  time: number; // epoch ms
  data: unknown; // 由注册表按 type 校验
  ignorable?: boolean; // 缺省 false：未知类型即拒读
}

// 文件第 1 行，不是事件、没有 seq，永不修改
interface SessionHeader {
  version: 1; // 格式版本；必须在被版本化的结构之外
  id: string;
  createdAt: number;
  cwd: string;
  parentSession?: string;
  user?: string; // 云端归属（D-036）：部署时写入的用户标识，本地缺省；写入后不改，fork / 侧问随 header 复制
}
```

- **`version` 为什么在 header 而不在事件里**：读文件的人必须先知道版本才能解析事件；把版本做成第一条事件就是循环依赖；
- `type` 排第一：读一行就知道是什么事件，不必先解析载荷；
- `turn` / `step` 放在 `data` 里、**每条事件都带**：一行即一个自足的事实，派生不必维护游标；`error` 可以不带（会话级错误）。
- `user`：云端部署写入的归属字段（D-036），本地会话缺省；属会话级身份，放 header 不放事件（归属不变，事件不必每条背）。

### 2.2 事件表（23 个）

| 事件                   | `data` 载荷                                                                                                                                                                                         | 进派生       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `turn/start`           | `turn`, `permissionMode?`（D-080：ask/full，缺省 ask——旧账本无字段同义）                                                                                                                            | —            |
| `turn/end`             | `turn`, `reason`, `usage?`, `error?`                                                                                                                                                                | —            |
| `step/start`           | `turn`, `step`                                                                                                                                                                                      | —            |
| `step/end`             | `turn`, `step`, `usage`, `interrupted?`                                                                                                                                                             | —            |
| `request/header`       | `turn`, `step`, `model`, `params`, `toolNames[]`, `systemPromptHash`                                                                                                                                | 跳过         |
| `user/message`         | `turn`, `step`, `content`, `attachments?`, `source`, `surfaceOp?`, `queueId?`（D-086：队列冲刷产生的回合带排队条目 id，直接发送/插话不带）                                                          | ✅           |
| `system/message`       | `turn`, `step`, `content`, `key?`, `surfaceOp?`                                                                                                                                                     | ✅           |
| `assistant/message`    | `turn`, `step`, `content`, `reasoning?`, `model`, `finishReason`, `surfaceOp?`                                                                                                                      | ✅           |
| `assistant/attempt`    | `turn`, `step`, `content?`, `error`                                                                                                                                                                 | 跳过         |
| `tool/call`            | `turn`, `step`, `callId`, `name`, `arguments`, `origin?`                                                                                                                                            | ✅（配对后） |
| `tool/result`          | `turn`, `step`, `callId`, `isError`, `content`, `error?`, `durationMs`, `meta?`                                                                                                                     | ✅（配对后） |
| `approval/asked`       | `turn`, `step`, `requestId`, `callId`, `tool`, `argsDigest`                                                                                                                                         | 跳过         |
| `approval/decided`     | `turn`, `step`, `requestId`, `decision`, `scope?`, `mode?`（"full" = 完全访问自动放行，D-080）, `rule?`（R198 命令级 / D-087 路径级允许）, `feedback?`（D-087 用户拒绝说明）                        | 跳过         |
| `approval/revoked`     | `turn?`, `step?`, `scope`, `tool?`, `rule?`（R198 设置动作：可发生在回合之外）                                                                                                                      | 跳过         |
| `approval/invalidated` | `turn`, `step`, `requestId`（R175 修理专用：重启收口补写，loop/客户端不发）                                                                                                                         | 跳过         |
| `question/asked`       | `turn`, `step`, `requestId`, `callId`, `questions[]`（id / question / header? / options?[{label,description?}] / multiSelect?；R184）                                                               | 跳过         |
| `question/settled`     | `turn`, `step`, `requestId`, `outcome`（answered / cancelled / invalidated）, `answers?[]`（id / selected[] / custom?）                                                                             | 跳过         |
| `error`                | `turn?`, `step?`, `code`, `message`, `fatal?`, `status?`, `limit?`, `actual?`（后三项：溢出报错自报的读数）                                                                                         | 跳过         |
| `compaction/start`     | `id`, `trigger`（auto/manual）, `turn`, `step`, `before`, `plan{startSeq,endSeq,units,maskedTokens}`, `omittedTurns?`, `digestUnits?`, `cause?`（溢出路径的原始错误；compaction.md §4.7）           | 跳过         |
| `compaction/summary`   | `id`, `turn`, `step`, `model`, `usage`, `summary`, `maskedTokens`                                                                                                                                   | 跳过         |
| `compaction/end`       | `id`, `turn`, `step`, `state`（completed/failed/interrupted）, `after?`, `omittedTurns?`, `error?`                                                                                                  | 跳过         |
| `hook/invoked`         | `turn`, `point`, `handlerId`, `matcher?`（hooks 批 2026-12-17；写入方带 ignorable——log-only 对，对话流零痕迹，hooks.md §5）                                                                         | 跳过         |
| `hook/result`          | `turn`, `point`, `handlerId`, `decision`（解析原值七值：approve/allow/block/deny/ask/stop/pass——折叠 deny 在缝决策层，落账不改名）, `exitCode?`, `stderrSummary?`（≤500 字符+省略号）, `durationMs` | 跳过         |

- **`request/header`** 是**每次模型请求**的快照：`model`（实际能力字段取值）、`params`（温度 / maxTokens 等）、`toolNames`（这次投影给模型的工具名）、`systemPromptHash`（系统消息内容的哈希）。它让 P1 的"任何请求都可重建"成为字面事实；**不含任何凭据**；
- `assistant/attempt` 记**每次失败 / 中断的流残余**（`content` 是已收到的部分），重试各留一条；永不进模型历史；
- `tool/*` 的 `origin` 区分主代理与子智能体（`{kind:'subagent', id}`）；`meta` 是带外通道（检查点、引用、图片），不进模型上下文（P4）；
- `system/message.key`（可选，用拥有者前缀，如 `subagent/agents`）：**同名只投影最新一条**——**只给"全账本写一次"的一次性块用**（基底身份 / 工种表 / 派发指引 / 规划纪律）。**写入后不得再写同名 key**：同名刷新 = 指令前缀从中间变化 = 其后整个对话按全价重算（2026-12-13 实测，§4 写入门槛）。运行期会变的状态改走**追加式 `user/message` + `source` 标记**（投影白名单外 → 不产行、只进模型历史），不再用 key 覆盖；
- `user/message.attachments[].path` **必须相对会话目录**（如 `attachments/<seq>/<文件名>`），禁止绝对路径、禁止嵌 `sessionId`——fork 零改写的前提；
- 附件在**宿主入口统一校验**（定稿 · 2026-11-13）：单文件 20MB、图片 5MB、单条消息总量 50MB、个数 ≤100（经验值，经配置可调）；超限整条拒收并提示。**D-108 处置（✓ 已落码 2026-12-24，[attachment.md](./attachment.md) §1.6）**：单文件 20MB 沿用（图片同帽——存原图方案下图片就是文件）、个数 ≤100 沿用（文件夹按展开后文件计）、单条总量 50MB 保留兜底；**旧图片 5MB 入口帽作废**（成因是 base64 内联字节帽，存原图 + 读图降尺寸方案下无意义且会拒掉合法大图）；读图侧另有 fs 服务的降尺寸帽（输入 20MB / base64 硬帽 5MB / 目标 3.75MB / 最大边 2000px，zcode / CC 同值）。
- `usage` 只记在 `step/end`（一次请求周期一份），不在 `assistant/message` 重复；`finishReason` 只在 `assistant/message`；
- **审批问答对留在回合内**（`tool/call` 与 `tool/result` 之间）且 `deriveMessages` 跳过；**没有打开的回合不接受审批记录**（`approval/revoked` 例外：撤销是设置动作，UI 可在回合之间收回允许）；**先落 `decided` 再执行工具**（write-ahead）。待审批队列的真源就是日志本身：`asked` 有、`decided` 无 = 仍在等，`InteractionService.listPending()` 折日志恢复，不依赖进程内状态。

### 2.3 命名规则与命名空间

- 第一段是**语义域**，不是包名。保留域：`turn` · `step` · `request` · `user` · `system` · `assistant` · `tool` · `approval` · `error` · `session`；
- 插件自有事件**必须用自己的包名做前缀**（`compaction/*`、`subagent/*`），注册时声明 owner，不得占用保留域；
- 保留域新增事件 = 改 protocol（涉及原则时立 ADR）；插件自有事件只受 `ignorable` 规则约束。

### 2.4 `turn/end.reason`（7 值）

| reason        | 含义                                                      |
| ------------- | --------------------------------------------------------- |
| `completed`   | 模型自然结束，没有更多工具调用                            |
| `aborted`     | 被中止；必带 `cause`                                      |
| `blocked`     | 回合开始前被策略拦下（未产生模型请求）                    |
| `error`       | 引擎级错误终止了回合                                      |
| `max-tokens`  | 达到 token / step 上限                                    |
| `interrupted` | 崩溃后的补记：开档时发现回合有 `start` 无 `end`，补写收尾 |
| `forked`      | fork 切在半回合处，为复制出的前缀补写收尾                 |

`aborted.cause`：`user`（用户 Esc）· `parent`（父代理取消子智能体）· `hook`（熔断插件否决）· `disposed`（宿主关闭）。

### 2.5 `ignorable` 与 `surfaceOp` 的边界

- `ignorable` 只回答"不认识这个事件时能不能跳过"，**不表示事件不重要**——对话事实与审计事实**永不**标 `true`；默认 false 就是 fail-closed 在事件层的形态。例外两例（均为 session 包注册的基础事件、停用所属插件后旧账本仍可打开）：`compaction/*` 标 `ignorable: true`（观测值/界面状态，不是审计事实，compaction.md I-11）；`subagent/*` **不标**（委托、结算与无进展提醒是事实，M5 批 1/批 2 落码——停用子智能体插件后含 `subagent/*` 的旧会话照常打开、卡片照常投影，[subagent.md](./subagent.md) §12.1）；
- `surfaceOp` 只出现在三个消息类事件上：缺省 `'append'`，或 `{op:'replace', startSeq, endSeq}`。它是**压缩唯一的机制入口**（§4），也是插件唯一能影响派生历史的合法方式。

## 3. 注册表与派生清单（已定）

- 开放注册表：`SessionEventRegistry = Map<type, EventValidator>`（protocol 导出；校验器 = 最小 duck 接口，D-051——protocol 零依赖、不认 schema 库牌子，官方 21 个变体由 session 包用 zod 实现并注册）；官方 session 插件注册基础 21 个变体，插件可追加；
- 消费端封闭处用 `assertNever` 收尾；
- `KNOWN_EVENT_TYPES`、schema 反查表、客户端事件清单**全部从注册表派生**，禁止手抄（P9 红线 5）；
- 未知类型只有两条路：`ignorable: true` → 跳过；否则抛 `UnknownEventTypeError` 并**拒绝重建会话**。
- **已知类型的 `data` 形状读路闸（2026-12-15 修复批，清单 #2）**：写路 append 有校验器把关（strict），读路此前只验信封不验 `data`——一行「JSON 合法、类型已注册、data 是旧 schema 或手改过」的事件能穿过 reader 静默产出坏模型历史。修复后 reader 对**在册类型且未标 `ignorable`** 的事件跑 `validatorFor(type).safeParse(data)`，失败抛 `SessionCorruptError` 拒绝重建会话（fail-closed 同款语义；[dsh] `packages/session/session-persistence/src/storage-contract.ts:94-101` 同构——存储事件装载时校验、失败按损坏拒绝）。`ignorable: true` 的事件不参与本闸（它们对所有消费者本来就是透明的，§2.5）。
- **`session/appended` 总线广播（goal 批 2026-12-14）**：session 插件在每次 `append` 结算后向总线 emit `{ event }`（载荷 = 已落账事件含 seq；不落账本，投影态纪律同 `queue/changed`）。`SessionService` 契约不变（无回调面）——广播挂在插件壳层，不进槽位接口。消费者：持有「账本派生状态」的插件（goal 的轮次折算实时性——goal-round 的 `user/message` 由 loop 落账，goal 插件必须实时感知才能推进内存 fold；否则重放值滞后、驱动器会重投同一轮）。

## 4. deriveMessages 派生规则（已定）

- `user/message` → user 消息（`content` + `attachments`）；`system/message` → system 消息；`assistant/message` → assistant 消息（含 `tool_calls`）；
- `tool/call` + 对应 `tool/result`（按 `callId` 配对）→ tool 结果消息；**孤儿 `tool/call`（无 result）在派生时合成错误结果**（中断纪律的产物，防 400）；
- `turn/*`、`step/*`、`request/header`、`approval/*`、`assistant/attempt`、`error` → **跳过**，只用于展示与审计；
- `assistant/message.reasoning` 保留给 UI；**开思考且模型声明 `interleaved`（reasoning_content）时随派生消息回传 provider**（DeepSeek V4.1+ 带 tool_calls 不回传 400——思考档批 2026-11-19；关思考 / 未声明 = 全剥不回传）；工具轮 reasoning 与纯文本轮同形落账本（回传的数据来源）；
- **无可见内容的 assistant 不进派生历史**（2026-11-27 活体，D-094）：`content.trim() === ""` 且无 `tool_calls` 的 assistant 消息在派生时剔除——空完成、孤立 reasoning、纯空白都算；工具轮正文为空但有 tool_calls 保留。Kimi/Moonshot 等端点对空 assistant 直接 400「the message at position N with role 'assistant' must not be empty」；ZCode 核心投影同样删除无可见内容的回复，前后两条 user 消息照常保留；
- **`key` 去重（先于 `surfaceOp`）**：在**原始日志**上按 `key` 取 `seq` 最大的一条作为候选，其余同名事件一律跳过；候选留在自己的位置（靠近末尾——注意力最强的位置）。候选若落在被替换区间内，则随区间一起被替换，**不会"复活"更早的同名旧消息**；
- **`surfaceOp` 应用**：按 `seq` 升序处理；遇到 `{op:'replace', startSeq, endSeq}` 时跳过该区间内的全部事件、在区间起点插入本条消息；区间外原样输出。
- **滚动摘要（compaction.md §4.5 修订）**：替换记录自身的 `seq` 落在更晚被接受的区间内时，它插入的摘要同样退出表面——否则后到的区间罩不掉先前的摘要，摘要会一份份累积；

**压缩的派生规则（已定 · 2026-11-12）**：

- 压缩插件在**本次请求的 `step/start` 之后、`request/header` 之前**（自动）或本步第一条 `request/header` 之后（溢出路径）追加**一条消息类事件并带 `surfaceOp:{op:'replace', startSeq, endSeq}`**（角色 = `user`：适配器把 system 块并进顶层指令，system 角色无法插在区间起点；`source` = `compaction` / `compaction-digest`）；
- **机制只有一处**：session 懂 `surfaceOp`，压缩策略全在插件——session 包不知道"压缩"这个概念（P8）；
- **区间只向前推进、不重叠**：新记录从上次压缩的终点之后开始。重叠视为插件 bug：**先写入的记录生效，后到的整条忽略**，并补一条非致命 `error`——派生结果因此永远可复现；不采用"后来者覆盖"，那会让同一份日志在不同版本重放出不同历史；
- 四个属性：压缩可重做（再追加一条更好的替换记录）、可审计（原事件还在）、可换插件（旧会话按当时记录重放）、**不可伪造历史**（插件只能声明替换哪一段，"怎么替换"由 session 保证）；
- **压缩后重注入**：压缩插件落下替换记录后，在总线上发 `compaction/applied`（serial；总线事件，不是会话事件）；持有持久状态的插件（如计划 / 任务）监听它，追加一条带 `key` 的 `system/message` 精确快照。摘要里的转述只是兜底——**不赌模型的记性**；
- 插件如需记录压缩前后的 token 等观测值，使用 session 包注册的 `compaction/*` 三个基础事件并标 `ignorable: true`（旧读者回滚兼容；事件形状见 §2.2）。

**系统提示的组装（定稿 · 2026-11-13）**：

- **机制不新增**：系统提示 = 流水账里的 `system/message` 消息——各插件自注自的块、账本本身就是组装结果；
- **铁律：`system/message` 是 append-only 的一次性块**（2026-12-13 缓存实测加锁，**取代旧口径"同名最新者胜"**——旧口径本身是错的，它把旧块从历史中间抽走、新块塞到末尾，等于原地改写指令前缀）。llm 适配器把**全部** `system/message` 拼成一个 `instructions` 串（`plugins/llm/src/messages.ts:14-19`，注入点 `plugins/llm/src/service.ts:48,66`），它落在请求的**第 0 个 token 位置**——**任何一条系统块增删改，前缀从第一个 token 起就对不上，其后整个对话按全价重算**。三条边界：
  - **允许**：会话首个 LLM 请求之前写定的一次性块（基底身份 / 工种表 / 派发指引 / 规划纪律 / 技能目录 `skills/catalog`——skills.md §3，随 M6 skills 批），写完即永不再写同名 key；
  - **禁止**：用同名 key 刷新运行期状态（派发/结算/进度这类会变的内容）；
  - **运行期状态的正道**：**追加式 `user/message` + `source` 标记**（投影白名单外 → 不产行、只进模型历史），或 `loop/pre-step` 尾部注入并包 `<system-reminder>`（[dsh] `packages/todo/tool-todo/src/reminder.ts:163-175`、[zcode] `runtime/helpers/provider-mid-conversation-system.ts:163-175`：提醒一律是尾部 user 消息）。追加式前缀只增不改，缓存不失效。**落账时机有硬约束**：该 user 消息**不得落在 `tool/call` 与 `tool/result` 之间**——派生会变成 assistant(tool_calls) → user → tool，破坏工具配对，provider 直接 400「Tool result is missing for tool call」（2026-12-13 活体实锚）。派发 / 结算这类发生在工具执行期间的状态更新，必须**排队到下一个 `loop/pre-step`**（步边界，必无在飞调用）再落账，并随该步请求一并可见。
  - **唯一例外**：压缩之后允许写一次——替换区间已改写历史，缓存本来就要重算（§4「压缩后重注入」）。
  - **实测底账**（真 key，40 份账本，会话内配对，已剔除压缩干扰）：系统块写入后的首个请求 16 次里 12 次缓存归零（75%），无写入的 370 次里 37 次（10%）；归因 11×`subagents/state` + 1×`subagent/agents`，累计 **1,175,168 token** 重算，最贵一次 `349,248 → 0`；
- **基底身份归官方 loop 插件**：会话初始化注入一条基底 `system/message`（"你是谁"）；换 loop 者自担基底。P9-3 的"零用户可见文案"不禁给模型看的提示词——dsh `system-prompt` 包、OpenCode `system.txt` 都在引擎侧带提示词；
- **块顺序 = `seq` 顺序**（先注在前），天然稳定——顺序稳定 = 前缀逐字节稳定 = 模型厂商缓存命中（OpenCode 按共享度排序 `context.ts:162-164`、Claude Code 缓存边界标记，多家实证）；**但"稳定"要求内容也稳定**：同名 key 刷新 = 块内容变了 = 它之后（含全部消息）全部失效，上条实测即此；
- **压缩不碰头部系统块**：替换区间不得覆盖会话头部连续的 system 块（保前缀缓存；compaction 设计文档的硬约束之一）。

## 5. JSONL 持久化（已定）

- 一会话一文件：`~/.henira/projects/--<slug60>-<hash8>--/sessions/<sessionId>/session.v1.jsonl`；**第 1 行是 `SessionHeader`（不是事件），第 2 行起每行一个事件，`seq` 从 1 开始**（目录规则见 [data-directory.md](./data-directory.md)，D-014）；
- **追加写入**：每行一个完整事件，写入后 `fsync`；`tmp + rename` **只用于** `meta.json` / `projects.json` 这类整体重写的小文件——对只追加日志用 rename 等于整文件重写，语义错误；
- **唯一例外（2026-12-15 修复批，清单 #11）**：fork 的**种子写盘**（`importPrefix` / `seedForkLedger`）是一次性整体建文件、不是追加——同样走 `tmp + rename` 原子落盘。此前逐行直写目标文件，中途崩溃会留下「合法事件前缀」的半截账本：reader 不报错、`seedForkLedger` 的「非空即跳过」还会把它当合法种子接受。原子化后半截只可能留在 tmp（不生效），目标文件要么不存在、要么完整；
- **崩溃恢复**：读取时若最后一行不完整（半行 JSON），**丢弃该行**，从最后一个完整事件继续；不因一个半行丢掉整段会话。此外开档时若发现最后一个回合有 `turn/start` 无 `turn/end`，补写 `turn/end{reason:'interrupted'}`——崩溃也要有收尾；
- 读取：全量加载入内存；**版本检查 + 拒读未来版本**（不做迁移链，过度设计）；
- **seq 重排修理的 rename 退避（2026-12-15 修复批，清单 #3）**：`repairLedgerFile` 重写账本后 rename 换名，Windows 下目标被并发读者短暂握持时报 `EPERM`——退避序列 `50/100/200/400/800/1600ms`（指数，总窗 ~3.1s）后仍失败才放弃并清 tmp。旧实现固定 5×50ms（总窗 250ms），慢盘/重 IO 负载会误报修理失败；
- 单写者：同一会话同时只有一个进程可写。**仲裁权交给内核命名对象**（2026-11-27 修订）：持有 = 一个活着的倾听句柄，进程一死内核立即回收、下一个进程立即可接管——没有 pid 探活、没有过期接管（[dsh] `lease.ts` 同语义：过期没收一个卡住的活写者，它恢复后的续写会撕日志）。[dsh] 用原生 flock / Windows 命名信号量实现；本仓用 `node:net` 内置等价物，零原生依赖：win32 = 命名管道 `\\.\pipe\henira-lock-<sha1(会话目录)>`（重名 `listen` 报 `EADDRINUSE`，进程死管道名即释放）；其他平台 = `<tmp>/henira-locks/<sha1>.sock`（哈希短路径，`sun_path` 108 字节装不下真实会话路径），绑定占名、`EEXIST` 时 connect 探测（连上 = 活持有者；`ECONNREFUSED`/`ENOENT` = 已死 → 清残留后重绑，有限重试收敛出一个赢家）。会话目录里的 `session.lock` **降级为诊断文件**（pid / 时刻 / 端点，供人看「谁挂着」），不参与判决——旧实现拿它探活，Windows pid 复用让死锁看起来活着，曾把全部会话误判 409。
  - POSIX 死残留重绑的重试间隔 5ms（2026-12-15，清单 #10：旧纯自旋五连发；win32 重名即活持有者、直接抛不重试，不受影响）。

存储根路径、项目目录命名与两层结构见 [data-directory.md](./data-directory.md)（D-014）。

## 6. fork / replay 语义（已定 · 2026-11-12）

- **fork**：从现有会话的**任意 `seq` 前缀**复制到新文件（新 id，`parentSession` 指向源会话），老会话不动——分支实验的基础；
- 切点落在回合中间时（复制出的前缀有 `turn/start` 无 `turn/end`），**在末尾补写 `turn/end{reason:'forked'}`**，让新会话从自洽状态开始；
- **切点处的悬挂工具调用一并收口（D-085 / R202）**：开回合内每个有 `tool/call` 无 `tool/result` 的调用，在 `turn/end{forked}` **之前**逐个追加合成 `tool/result`（`isError: true`、`durationMs: 0`，英文文案说明「分叉点后父会话可能已完成该调用，不要盲目重试」）；不补 `step/end`（无读者要求）。源会话不动——子账本因此自洽，任何消费者重放都不需要理解悬挂，模型历史也不依赖派生的孤儿兜底；
- **复制而非引用**：新会话不依赖源文件，源会话被删也不影响；代价是文本重复，可接受（会话远小于检查点）；
- 会话目录内的附件、子智能体记录、侧问随目录复制，相对路径原样有效；**子智能体只复制切点前已委托的**（`subagent/start` 落在切点之前的连子账本随走、子账本 header 的 `parentSession` 改写为新父；切点后委托的不复制——新父账本里没有委托记录，复制过去会成孤儿）；嵌套侧问的新 header 写入新的 `parentSession`；**任务清单随账本前缀复制天然一致**（`todo/*` 事件在账本内，无独立文件——D-099），fork 到更早位置时清单即切点时刻的状态，无需额外重建（原"plans/ 与 tasks/ 按日志重建"随 D-063 文件方案一并取消）。
- **replay**：把日志重放给消费者（UI 回放、调试、未来评测输入）——同一套 `applyEvent(visitor)` 机制。
