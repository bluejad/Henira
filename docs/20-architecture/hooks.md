# plugin-hooks 设计文档（钩子读者件）

> **状态：v1.2 已落码（2026-12-17 起草；A/B 双路独立盲审收口——A 路 P1×3/P2×8/P3×9 + B 路 P1×6/P2×7/P3×7，现状打假三处以码为准修正；所有者拍板单主 dsh + 全流程授权落码；门禁全绿。真浏览器活体 + mock 包跨读者冒烟已跑：hooks.e2e.ts 覆盖七事件详情明示 + SessionStart 注入 + 首回合 UPS 注入/拦截 + PreToolUse 拦截 + PostToolUse 改写 + Stop 续跑（50-open ⑪ 已销）；其后首回合活体复查抓出 UserPromptSubmit 进站步判据缺陷并修正——见 D-103、§4.3 `step === 1`。** 结构来源**单主 [dsh]**（项目所有者拍板：「其他好多都是主要参考DSH的，这个要不要也主要参考DSH的……」）——协议语义逐条对齐 `dsh-hook-protocol` + `hooks-claude-code` 桥；[zcode] 仅行为层补盲；Claude Code 仅行为层对照——**不设来源标签、不引源码路径与内部 issue 号（D-047 硬红线）**。
> 关联决策：D-018（官方插件 +4 读者）、D-019（生态兼容：聚合 hooks.json 写法兼认）、D-027（缝名统一：`tools/pre-execute` / `tools/post-execute` / `approval/request` / `loop/pre-step` / `loop/turn-stopping`）、D-030（插件安全基线：hooks 要明示）、D-047（生态变量认读）、D-066（先看后做）。
> 取证底账：dsh `hook-protocol` src 九文件全部逐行亲读（本文档引用其中七个语义件：types / runner / codec / matcher / merge / events / detached；另有 errors / index 两件）+ 两桥接 + zcode 全系统独立精读；承重结论经 A/B 两路盲审 60+ 处 file:line 交叉抽验。

**引用缩写表**（仓 → 包 → 文件；本机路径不进文档，D-047）：

| 缩写                               | 所指                                                                                                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [dsh] HP-*                         | dsh 仓 `packages/experimental/hook-protocol/src/` 下对应文件（types / runner / codec / matcher / merge / events / detached）                                                 |
| [dsh] CC-i / CC-c / CX-c / CX-test | dsh 仓 `packages/experimental/hooks-claude-code/src/{index,config}.ts`、`hooks-codex/src/config.ts`、`hooks-codex/tests/coverage-cases.ts`（**dsh 桥的方言名，非闭源产品**） |
| [zcode]                            | zcode 仓 `apps/zcode-cli/packages/` 下对应文件（随文注明全相对路径）                                                                                                         |
| 本仓                               | `packages/protocol                                                                                                                                                           | kernel`与`plugins/tools | loop | breaker | shell | subagent | web-ui` 等随文注明 |
| CC                                 | Claude Code——仅行为层陈述，无 file:line                                                                                                                                      |

## §0 参照系对照表（本批触碰面 × 各家做法 + 证据出处，D-066）

| 触碰面     | [dsh]（结构主参照，含证据）                                                                                                                                                                                                                         | 行为层补盲（CC / [zcode]，只记警示不进口结构）                                                                                                                                                         | 本仓采认                                                                                                                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 协议内核   | **共享库 + 双方言桥**：`hook-protocol`（九文件）+ `hooks-claude-code`（7 事件桥）+ `hooks-codex`（5 事件桥）；桥只拥有 payload 构造 / 环境 / 替换 / 决策映射（CC-i:2-7 模块自述）                                                                   | CC：引擎单文件全量内联——无共享内核，方言差异无处安放                                                                                                                                                   | **共享内核读者件**：plugin-hooks 内部 codec / runner / matcher / merge 四模块与 dsh 逐条同构；v1 单方言（生态标准名），预留方言位                                                                                                                      |
| 退出码     | exit 2 = block、stderr trimmed 作 reason；exit 0 且 stdout 以 `{` 开头才解析 JSON、坏 JSON 宽松按纯文本；其余退出码 = 非阻断错误（HP-codec.ts:59-89）                                                                                               | CC（行为层）：合法 JSON 胜过退出码——exit 2 + 合法 JSON 走 JSON 路径；[zcode]：与 dsh 同（exit 2 不看 stdout，`core/src/hooks/configured-runner-callback.ts:118-147`）                                  | **跟 dsh / [zcode]**：exit 2 语义单一（stderr 即 reason，stdout 无视）。CC 分歧登记 §9③                                                                                                                                                                |
| 结构化输出 | 顶层 `decision` 只认 `approve/block`；`hookSpecificOutput.permissionDecision`（allow/deny/ask）**覆盖**顶层；`hookEventName` 缺失或不符 → **只丢事件域字段**（保记录）（HP-codec.ts:97-133）；`updatedInput` 解析记录 + warn 不兑现（CC-i:184-189） | CC（行为层）：hookEventName 不符 → throw → 非阻断错误；[zcode]：不符 → **硬错误**（`core/src/hooks/output.ts:53-61`）——三家三态                                                                        | **跟 dsh**（最温和：守卫丢弃不炸回合）                                                                                                                                                                                                                 |
| matcher    | 三态：absent/`''`/`'*'` = 全匹配；纯 `[A-Za-z0-9_                                                                                                                                                                                                   | ]+`= 字面竖线枚举**精确匹配**；其余 = **非锚定正则**（大小写敏感）；坏正则运行期不匹配不抛、装载期`matcherDiagnostic` 拒（HP-matcher.ts:13-65）                                                        | plugins.md:106 现文「matcher 是合法正则」少了字面量分支——随批回写（§10.2）                                                                                                                                                                             | **跟 dsh 三态**；subject 逐事件定（§4 表） |
| 折叠       | 多钩子最严者胜 `deny > ask > allow`（block≡deny、approve≡allow）；reason 只取胜方等级、`\n\n` 连接；`continue:false` 首个 sticky；additionalContext / systemMessage 按钩子序累积（HP-merge.ts:34-52,62-99）                                         | [zcode]：`updatedInput` 后者覆盖前者、permissionBehavior 同序（`core/src/hooks/output.ts:67-96,145-152`）                                                                                              | **跟 dsh**；updatedInput v1 不兑现故不涉合并                                                                                                                                                                                                           |
| 执行       | 经 shell 执行器（**凭据擦洗** + 进程组取消 + 超时机器，依赖注入——HP-runner.ts:1-7）；stdin = payload JSON + `\n`；`runHook` **永不抛**、基础设施故障 → exitCode undefined 非阻断（HP-runner.ts:67-105）                                             | CC（行为层）：Windows 用 Git Bash、pwsh 显式 argv、cwd 失效回退原 cwd；[zcode]：command 走 shell / process 走 argv 直启（`configured-runner-callback.ts:31-109`）                                      | **跟 dsh**（经本仓 shell 服务同机执行）；process 型 argv 直启经 ShellRunSpec.argv 通道（随批）；**本仓 shell 服务无凭据擦洗**（env = `process.env` 直通）——hooks 以 `envMode:"explicit"` 传 mcp 同款清洗后 env（§3.2），shell 服务本身不动（登记 §9⑱） |
| 超时       | 默认 **600_000ms**（CC / Codex 同一参考值，HP-runner.ts:20）；条目 `timeout`（单位秒，`:62`）覆盖（`:74`）；超时 = hook 出错 → fail-open                                                                                                            | [zcode] 默认 60s（runner defaultTimeoutMs ?? 60000）——唯一 60s 的家                                                                                                                                    | **跟 dsh 600s**；plugins.md:143「60 秒」随批回写（§10.1）                                                                                                                                                                                              |
| 并发       | **单点内串行**：桥内两层 `for...of` 逐个 `await runHook`，再折叠（CC-i:162-194）；[zcode] 点内同样全跑折叠（runner 循环体无 break），「短路」发生在点后管线层                                                                                       | CC（行为层）：同事件全部并行，串行性只来自消费端短路                                                                                                                                                   | **跟 dsh 串行**（读者件在一个监听器内串行跑完再折叠）；CC 并行事实登记 §9④                                                                                                                                                                             |
| 事件集     | CC 桥白名单七名：SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop / SubagentStart / SubagentStop（CC-c:11-19）；白名单外**根本不遍历、无告警**（`:86-88` for-of 只走白名单）；非 command 类型跳过 + 告警（`:97-101`）              | CC（行为层）：全集 27 名；[zcode] 七名含 PermissionRequest / PostToolUseFailure、无 SubagentStart/Stop（`packages/shared/src/hooks.ts:4-11`）                                                          | **跟 dsh 七名**；白名单外本仓**跳过 + 告警 = 对 dsh 的有意加强**（非同构，登记 §9⑬）；PermissionRequest / PostToolUseFailure v1 不接（§9⑥）                                                                                                            |
| 落账       | `hook/invoked` + `hook/result` 成对（handlerId 关联）log-only 会话事件；decision = 解析值 ?? (stop?'stop':'pass')；stderrSummary 500 封顶；**回合外不落账**（SessionStart 只投递注入上下文）（HP-types.ts:8-41、HP-events.ts:53-104）               | [zcode]：放行也留痕 `hook.run.allowed`（`core/src/hooks/runner.ts:305-334`）、client 元数据禁带未脱敏命令（contracts:58）；CC 无持久逐钩子审计                                                         | **跟 dsh**；[zcode] 两条警示落点：放行留痕 → §7（本设计天然满足）、不回显命令 → §10.5⑦                                                                                                                                                                 |
| 脱离运行   | emit 形缝（无扩展点等待）用 DetachedRuns：track 全链 → dispose 时 abort + 逐波 allSettled 排空，杀进程不等满超时（HP-detached.ts:43-61；dsh 测试以 `process.kill(pid,0)` 钉死——CC-test `bridge.spec.ts:378-381`）                                   | CC（行为层）：async 钩子后台注册表 + 轮询回执——复杂度高，v1 不进口                                                                                                                                     | **跟 dsh**；async 钩子不设（§9⑪）                                                                                                                                                                                                                      |
| 信任       | dsh 桥无信任层（装载即运行）                                                                                                                                                                                                                        | CC（行为层）：全钩子过 workspace trust 闸；[zcode]：project 钩子默认 `pending_trust` 软门禁 + 信任 store + 声明/内容双 digest + 审核流（`core/src/hooks/workspace-hook-trust-evaluation.ts:16-46` 等） | v1 = **D-030 明示口径**（详情面展示 event+命令——**详情区未落码，随本批建**，§7）；审核流 / digest 绑定登记挂账（§7、§10.5①）                                                                                                                           |

## §1 事件集与缝映射（v1 = dsh CC 桥七名）

| 生态名（钩子配置里的 `event`） | Henira 缝                                    | 缝型（注册 API）                                                              | matcher subject                                        | 现状                                                                                                                                                                                                                                                                                            |
| ------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PreToolUse`                   | `tools/pre-execute`                          | waterfall（`onWaterfall`）                                                    | 工具名                                                 | **发射点与判定链消费已落码**：`plugins/tools/src/pipeline.ts:87`（`waterfall<GateVerdict>("tools/pre-execute")`）、`:88-101`（deny = 链前拒、ask = `floor:"ask"`）；breaker 为既有消费者（`plugins/breaker/src/index.ts:133`）                                                                  |
| `PostToolUse`                  | `tools/post-execute`                         | waterfall（`onWaterfall`）                                                    | 工具名                                                 | **发射点已落码**：pipeline.ts:187-190（`waterfall<PostExecuteValue>`）                                                                                                                                                                                                                          |
| `UserPromptSubmit`             | `loop/user-prompt-gate`（v1.3 前移，落账前） | waterfall（`onWaterfall`）                                                    | **无**（配置 matcher 丢弃 + 告警——本仓加严，登记 §9⑬） | 已实现（技能目录注入在用）；deny→`blocked` 置位（§4.3）；additionalContext 经 loop 进站步注入（user+reminder，§4.3）                                                                                                                                                                            |
| `Stop`                         | `loop/turn-stopping`                         | **bail**（`onBail`——loop.md:50、plugins.md:140、principles.md:73 三处定稿同） | **无**（同上）                                         | **发射点已落码**：`plugins/loop/src/turn.ts:195-211`——仅 `completed` / `max-tokens` 触发，`ctx.events.bail("loop/turn-stopping", { turn, reason })`；breaker 为既有消费者（`onBail` 先例，`plugins/breaker/src/index.ts:165`）。`TurnStoppingValue` 类型化随批落（现派发为裸 `{turn, reason}`） |
| `SessionStart`                 | `session/created`（**新缝提案**）            | emit（`on`，detached）                                                        | `source`                                               | Henira 无会话开启缝（compaction.md:132 明说）；本批立缝，语义同构 dsh `agent/created`（CC-i:212-224）——**缝名/发射点见 §4.6，随批落**                                                                                                                                                           |
| `SubagentStart`                | `subagent/start`                             | emit（`on`，detached）                                                        | 工种                                                   | 账本事件已有（protocol projection.ts:465，**载荷已带工种**，projection.ts:469-481）；**总线发射缺失**（plugin-subagent 现仅 `session.append`，无 `events.emit`——§13.4）→ **随批在 append 处同点补总线发射**                                                                                     |
| `SubagentStop`                 | `subagent/settled`                           | emit（`on`，detached）                                                        | 同上                                                   | 同上；时序取证（§13.4）                                                                                                                                                                                                                                                                         |

- 白名单外事件名（CC 其余 20 名、[zcode] 的 `PermissionRequest` / `PostToolUseFailure`）→ 跳过 + 告警，不报错（**对 dsh 的有意加强**——dsh 白名单外根本不读、无告警；登记 §9⑬）。
- **SessionStart 立缝理由**：dsh 结构完整性（七名不缺角）+ 实证常用点（resume 注入上下文）；代价 = kernel/session 面新增一条 emit 缝，随批落。
- **kernel 注册按模式过滤**（kernel/src/events.ts:58-63 `snapshot(type, mode)`）：缝型与注册 API 必须对位——错用 `ctx.on` 在 bail 缝上注册的监听器**永不调用且无报错**（register 不校验缝型，events.ts:38）。

## §2 配置形状与装载

**槽位（plugins.md §4 定稿不翻案）**：`hooks/<名>.json` 扁平单钩子：

```json
{
  "event": "PreToolUse",
  "matcher": "Bash|Write",
  "type": "shell",
  "command": "…",
  "timeout": 30,
  "statusMessage": "…"
}
```

- `event` ∈ 七名白名单（§1）；`matcher` 可选（三态解释，§4.0）；`type` ∈ `shell`（命令行走 shell 服务）| `process`（`command` + `args` argv 直启、不经 shell 词法——[zcode] process 型行为层同构）；`timeout` 单位**秒**（dsh wire unit，HP-runner.ts:62）、**正数**（plugins.md:106「timeout 是数字」的口径差随批收紧，§10.2）；`statusMessage` 透传详情面。
- **聚合兼容（D-019）**：兼认生态聚合 `hooks.json`，两种形状都收（dsh CC-c:81-84 同构）——`{ "hooks": { "<事件>": [ { "matcher": "…", "hooks": [ … ] } ] } }` 包裹形与裸事件表形。归一细则：①每 group 的 `matcher` **逐条继承**到拆出的每条钩子；②一 group 多 hooks **拆为多条扁平条目**（保持组内序与组间序）；③type `command` ↔ `shell` 同义归一；④聚合条目 `timeout` 单位秒。
- **校验矩阵**（装载期一次性，装配期扫描无 watch——skills/commands 同口径 D-016；新装钩子下个会话生效）：
  - `event` 不在白名单 / `type` 非两值 / `command` 空缺 / `timeout` 非正数 / JSON 不可解析 → **跳过该条 + 告警**，其余照常；
  - matcher 在三态判别下为非法正则 → **整份文件拒绝 + 告警**（dsh CC-c:112-113 SyntaxError 拒整配置同构；我们是单文件粒度，更细——**与 plugins.md:106「坏了怎么办 = 跳过该钩子」的定稿冲突随批改写，登记 §9②**）；
  - `async` 字段：忽略 + 告警（dsh CC 桥无 async 分支同构；CC 真后台行为不进口，§9⑪）。
- **装载通路（config-loader 扫描——mcp 同款先例，B 路盲审 P2-4 拍板）**：config-loader 扫 `hooks/` 槽并解析校验（先例 = `readMcpSlots`，discovery.ts:404-408），结果进 `PluginState`（hooks 摘要：event/matcher/command/statusMessage/装载诊断——**详情明示区的数据源**，§7；mcp 的「连接目标明示」同需求同解法）；读者件经 **inject 馈送**拿装载结果（plugin-mcp `mcpServers` 馈送同款，具体馈送形状随 §13.12 取证定）。选 config-loader 而非读者件自扫（skills/commands 先例）的理由：D-030 明示需要**装载期**就解析出 event+命令进管理面——skills/commands 的内容物（提示词模板）无此需求，mcp 的连接目标有，hooks 的命令同 mcp。诊断进状态模型（failed{原因}），坏文件不挡启动。
- **来源**：用户级插件包 `~/.henira/plugins/<id>/hooks/`（flat 一盘一份，D-112；commands/skills 同款；官方随包 hooks 不扫 v1——官方包无内容物，重开 = 第一个官方包带 hooks/）；多来源同名同事件不去重（各跑各——[zcode] 去重为 digest 信任服务，我们无信任层不涉）。

## §3 执行协议（dsh runner / codec 逐条同构）

### 3.1 stdin 载荷（dsh CC 桥 payload 同构，CC-i:331-369 + 统一补 cwd CC-i:173）

| 事件                         | 字段（snake_case）                                                                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 公共基座                     | `session_id`、`transcript_path`（**真实会话 JSONL 账本路径**——dsh 为空串缺口（CC-i:336），本仓账本在盘，直接给真路径）、`hook_event_name`、`cwd`（会话工作目录） |
| SessionStart                 | + `source`（`startup` \| `resume` \| `fork`）                                                                                                                    |
| UserPromptSubmit             | + `prompt`（进站文本——**提取规则见 §4.3**）                                                                                                                      |
| PreToolUse                   | + `tool_name`、`tool_input`（调用参数 verbatim）、`tool_use_id`                                                                                                  |
| PostToolUse                  | + 上三项 + `tool_response`（结果文本）                                                                                                                           |
| Stop                         | + `stop_hook_active`（恒 `false`——dsh 同；续跑防护 v1 不做，§9⑩）                                                                                                |
| SubagentStart / SubagentStop | + `agent_id`、`agent_type`（工种）；SubagentStop 另带 `stop_hook_active: false`                                                                                  |

stdin = `JSON.stringify(payload) + "\n"`（**尾换行是 CC 方言位**：CC 方言 true、Codex 方言 false——HP-runner.ts:32-33；v1 单 CC 方言下成立。bash `read -r` 无尾换行 exit 1 的实测教训，CC 行为层）。

### 3.2 环境与替换

- env：**父环境清洗**（剔名称匹配 `KEY|PASSWORD|SECRET|TOKEN` 与 `HENIRA_*` 的变量——**mcp stdio 同款正则**，interfaces.md fs/shell 段）后并入 `HENIRA_PROJECT_DIR`，经 `ShellRunSpec{ envMode:"explicit", env, stdin }` 进 shell 服务（hooks 属 MCP 场景：事件上自动执行、无逐次审批——与 shell 工具的「用户身份 + 审批链」是两个场景，shell 服务本身不动）。**取证销项（§13.11）**：credentials.json 从不进 env（config.test.ts:76「不读 env，D-030」、app.ts:1447「无 env 兜底」）——继承面本就不含本仓凭据，清洗面挡的是用户自带敏感变量。dsh 同面 = 执行器擦洗后合并桥注 env（HP-runner.ts:1-7）。
- 命令文本模板替换（装载期）：`${HENIRA_PLUGIN_ROOT}`（所在插件包根）、`${HENIRA_PROJECT_DIR}`；生态旧名 `${CLAUDE_PLUGIN_ROOT}` / `${ZCODE_PLUGIN_ROOT}` / `${CLAUDE_PROJECT_DIR}` 认读（D-047 / D-019 清单）；未设置的 token 保持原样（dsh CC-c:57-62 同构）。

### 3.3 退出码与输出（codec 同构，§0 表已列）

exit 0 → stdout 以 `{` 开头才试 JSON（坏 JSON 宽松 = 纯文本 stdout，桥自行处置）；exit 2 → block + stderr trimmed 作 reason；其余 / 崩溃 / spawn 失败 → **非阻断错误，目标动作照走（fail-open）**；`runHook` 永不抛（infrastructure 故障 → exitCode undefined）。结构化字段解析、双通道决策、事件名守卫全按 §0 dsh 行。`onError:"deny"` 不引入（[zcode] 行为层，挂账 §10.5⑥）。

### 3.4 超时与取消

默认 600s；条目 `timeout`（秒）覆盖；超时 = hook 出错 → 非阻断错误 + fail-open。**取消信号**：钩子进程随缝载荷的 `signal` 取消——tools 两缝载荷由管线从 `ToolContext.signal` 填（随批增补，§13.8）、turn-stopping 由 runTurnCore 作用域填；session/created 载荷不带 signal——取消由读者件 detached signal 承担（dsh 同构，CC-i:298）。

## §4 决策折叠与缝映射细则

### 4.0 matcher 三态（dsh HP-matcher.ts:13-65 逐条同构）

absent / `''` / `'*'` = 全匹配；纯 `[A-Za-z0-9_|]+` = 竖线枚举精确匹配（大小写敏感）；其余 = 非锚定正则；坏正则装载期拒（§2）、运行期不匹配。subject 见 §1 表；`UserPromptSubmit` / `Stop` 配置了 matcher → 丢弃 + 告警（**本仓加严**——dsh 静默置 undefined 无告警，CC-c:109-111；登记 §9⑬）。

### 4.1 读者件形态（每缝一个监听器，内部串行）+ 多监听者语义

读者件在每条缝注册**一个**监听器，**注册 API 与缝型严格对位**（§1 表第三列——`onWaterfall` ×3、`onBail` ×1、`on` ×3；错位 = 永不调用且无报错）；内部 `selectHookGroups`（有命令 且 matcher 命中，保配置序）→ 两层 `for...of` 逐个 `await runHook` → `mergeHookOutputs` 同构折叠（`deny > ask > allow`、reason 只取胜方等级 `\n\n` 连接、stop sticky）→ 映射到缝决策（dsh 桥 runPoint / CC-i:146-311 同构）。钩子之间互不传递输出。

**与同缝其他监听者的交互（kernel 语义为准）**：

- **waterfall 缝（pre-execute / post-execute / pre-step）**：kernel 语义 = 「不调 `next()` 直接返回 = 否决下游，返回值成为最终结果」（kernel/src/events.ts:93 钉子④）。读者件映射：折叠 **deny / ask → 返回折叠结果、不调 `next()`**（下游监听者不见被拦调用——dsh 桥 deny/ask 不调 next 同构，CC-i:247-253）；**无表态 → `await next()` 原值透传**。后果登记 §9⑭（装配序事实修正，自审 2026-12-17）：preset 中 breaker 先于 hooks 注册（preset.ts:36 vs :65）——**pre-execute 链序 = breaker → hooks**：breaker 先观测、钩子后表态，钩子拦截的调用**已计入熔断观测**（v1.1 原句「不计入」作废）；钩子 deny 短路的是 hooks 之后的下游（当前装配无）。
- **bail 缝（turn-stopping）**：kernel 语义 = 首个 Veto 获胜即短路剩余（kernel/src/events.ts:101-108）。监听次序 = 装配序——**熔断否决时 Stop 钩子不执行**（钩子不能推翻熔断，熔断是死循环兜底）；hooks 只在无前置 Veto 时表态。登记 §9⑭。

### 4.2 PreToolUse → `tools/pre-execute`

折叠结果映射：`deny` → `GateVerdict{ verdict:"deny", by:"plugin-hooks", reason: merged.reason ?? "blocked by PreToolUse hook" }`，**返回不调 `next()`**（pipeline.ts:88-90 链前拒路径接管：不进判定链、无审批审计对）；`ask` → `verdict:"ask"`（附 reason）同样短路——pipeline 以 `floor:"ask"` 抬审批下限（pipeline.ts:92-95，即 `ask` 走既有审批卡链且默认放行层不得自动通过，protocol/approval.ts:138）。**full 权限回合内钩子 `ask` 不拦**（floor 只约束默认放行层、full 层自动放行不看 floor——approval service.ts:181,:201-202，测试已锁「full：floor:"ask" 自动放行（bypass 同界）」）——与 D-080 完全访问同界：**hook deny 照拦（链外硬拒不受 full 影响）、ask 不拦**；登记 §9⑲。无表态 → `await next()` 透传。**钩子结构性不能放行凭据 / 灾难硬拒 / deny 规则**：mergeGateVerdict 单调（deny > ask > allow）+ tools-approval §3 全序（approval service.ts:180-202：凭据/灾难/deny 规则先于一切，full 层也在水瀑之后）——钩子的 allow 无独立表态（不拦 = 不表态），硬拒与 deny 规则在判定链内先于一切放行。

### 4.3 UserPromptSubmit → `loop/user-prompt-gate`（P2-A 复审 2026-12-18 自 `loop/pre-step` 前移）

> **v1.3 修订（2026-12-18 复审批）**：本缝自 `loop/pre-step`（进站步判定 + `PreStepValue.reject` 通道）前移到新缝 `loop/user-prompt-gate`（runTurnCore **一切落账之前**派发，waterfall）。动因：旧位拒绝发生在开场 `user/message` 落账**之后**——被拒消息悬在历史里，后续回合模型照常看见并作答（活体两次；dsh `agent-loop` 是「先闸后落账」，被拒 prompt 永不进账）。新语义：
> - **每回合恰一次**、`prompt` 由 gate 载荷直给（本回合进站文本原文；旧的 `step === 1` 进站步判定与「回溯最后一条 user 行」提取规则随缝作废——D-103 的活体修正一并退役）。
> - 折叠 `deny` → 置 `blocked` **并短路下游**（不调 `next()`）；loop 收口 = **零 `user/message`** + `error{code:"PROMPT_BLOCKED"}`（通知行：用户可见、模型不可见——derive 不收 error 事件）+ `turn/end{reason:"blocked"}`（无 turn/start 的收口是本缝合法形态；goal 解除武装 / 驱动器 in-flight 守卫 / 账本重放三处下游语义不变）。
> - `additionalContext` → gate 携带，loop 在**进站步（step 1）请求尾注入**：`role:"user"` + `<system-reminder>` 包裹（协议公共件 `systemReminder`）、**只进本次请求不落账本**。不再走 `role:"system"`——适配器把全部 system 块并进 instructions 第 0 位，每回合改写请求前缀、打穿 provider 前缀缓存（P1-A 复审 2026-12-18，活体 hash 实锚：注入轮 2ad7a5df vs 无注入轮 bbc55b95；todo 件同坑同款先例）。**注入预算双帽（2027-01 SDK 缝批，§10.5③ 销账）**：单条 10K 截断（hooks merge 层 `HOOK_CONTEXT_MAX_CHARS`，超帽尾注 `…[truncated]`）+ 回合合计 24K 截断（loop 注入点 `TURN_HOOK_CONTEXT_BUDGET`，超帽尾注 `…[hook context budget exceeded]`）——坏钩子 / 恶意灌值不再能毒爆上下文（参照 CC 单条 10K / ZCode 回合 24K 同值）。

### 4.4 PostToolUse → `tools/post-execute`

折叠 `deny` → 将 `outcome` 替换为工具错误结果（反馈文本 = `reason ?? "blocked by PostToolUse hook"`，dsh CC-i:255-279 同文），**短路下游**；additionalContext → 并入结果供下游决策（载体随 §13.5 定形——追加 `outcome` 内容文本 vs 带外字段）；无 deny → `await next()` 透传。执行前失败的调用两个钩子点都不跑（[zcode] 语义；发射点覆盖范围随 §13.1 取证核实）。

### 4.5 Stop → `loop/turn-stopping`（bail）

折叠 `deny` → `onBail` 返回 `Veto{ by: "plugin-hooks", reason: merged.reason ?? "continue: blocked by Stop hook", resume: { prompt: <同 reason> } }`——**与 breaker 同机**：turn.ts:198-210 既有通路把 `veto.resume?.prompt ?? veto.reason` 落为 `user/message{source:"veto"}` 行、`step += 1`、**同回合内联续跑一步**（回合不结束、无 turn/end；不经队列——冻结/parked 态不沾边）。这与 dsh 的 stopping-boundary steer（CC-i:281-291「makes the machine observe pending input and run another step」）机制名不同、语义等价（同回合强制续跑一步）——登记 §9⑫。**不得同时 Veto + 入队**（双续跑）。`continue:false` **记录不兑现**（dsh TODO CC-i:198 同步，[dsh] CX-test:427-429 断言「recorded / NOT honored」同证）。**护栏（P3 复审 2026-12-18 落码，50-open §hooks⑤ 已销）**：①载荷 `stop_hook_active` = 本回合已有 veto 续跑时置 `true`（CC 同语义；新回合 turn/start 重置）——钩子作者可据此不再拦；②同回合连续 veto 达 **5 次**不再续跑，落 `error{code:"HOOK_STOP_CAP"}` 强制收口（通知行用户可见、模型不可见）——此前 v1 无上限是失控钩子的无界烧钱口（dsh 此处同为 TODO）。

### 4.6 SessionStart → `session/created`（新缝）

缝契约：`emit` 派发（无扩展点等待）；载荷 `{ sessionId, source: "startup" | "resume" | "fork" }`（不带 signal——取消由读者件 detached signal 承担，dsh 同构 CC-i:298）。发射点已销（§13.3）= **server session-registry `#mount` 三路径**（create→startup :891 / 重挂→resume :928 / fork→fork :1573,:1832）。折叠 additionalContext → 注入会话开场（dsh `agent.inject` CC-i:212-224 同构；注入通路对齐 skills 目录注入 keyed 块先例，interfaces.md:987）；**不落 `hook/*` 账**（回合外，dsh HP-events.ts:1-7 同构）。源消解：同事件多钩子按装载序串行（与 dsh 一致）。

### 4.7 SubagentStart / SubagentStop

emit 监听总线事件（**随批补发射**：plugin-subagent 在 `session.append` 处同点 `events.emit`——发射缺失已实锤（§13.4），append 点 = index.ts:586-604（settled）与 start 两处）；start 可向在跑子会话注入上下文（注入通路随码核对），stop 只观测；不落账（回合外）。matcher subject = 载荷 `agent` 工种（settled 载荷实带，index.ts:595）；时序：settle 回调在子代理运行终局后触发、子账本全程在盘——可读性满足（dsh subagentChildren paired-end 顾虑不成立，登记 §9⑨）。

## §5 落账（protocol 事件词表新增）

`hook/invoked` / `hook/result` 加入 session 事件词表（**log-only，非 surface 事件**——dsh HP-types.ts:8-41 同构；session 包校验器随批实现，D-051）：

- `hook/invoked { turn, point, handlerId, matcher? }`（**无 dsh 的 `dialect` 字段**——v1 单方言，词表偏离登记 §9⑮；方言位由 §0 预留，重开多方言时回填）
- `hook/result { turn, point, handlerId, decision, exitCode?, stderrSummary?, durationMs }`——decision 记**解析原值七值**（approve / allow / block / deny / ask / stop / pass；解析决策 ?? (`continue:false` ? `"stop"` : `"pass"`)——折叠 deny 在缝决策层完成，落账不改名，dsh HP-events.ts:99 同构）；stderrSummary trimmed、500 字符封顶加省略号（dsh HP-events.ts:53-68）；durationMs 墙钟。
- 配对键 `handlerId`；**回合内才落账**（session/created、subagent 两 emit 点不落）；投影缺省不渲染（与审批痕迹不同流纪律——对话流零痕迹；投影现状已忽略未知 log 事件，projection.ts:594-598，无需动投影/REST/sdk）。
- `turn` 来源：tools 两缝与 turn-stopping 的载荷现无 turn——随 interfaces 定稿给 `GateVerdict` / `PostExecuteValue` / `TurnStoppingValue` 增补可选 `turn`（与 §13.8 signal 同一增补批；dsh 经 `lastTurn(ctx, exec.agent)`，CC-i:248-249）。

## §6 生命周期与资源

- **detached 跟踪**：三条 emit 缝（session/created、subagent ×2）的钩子跑全链（运行 + 续体）注册进读者件内 DetachedRuns 同构物；dispose 时 abort signal（杀进程不等满超时）+ 逐波 `allSettled` 排空到观测为空（dsh HP-detached.ts:43-61 逐行同构）。**与 dsh 的一处内核差**：本仓 kernel unwind 同步撤销 disposer、不 await 异步收尾（harness.ts:168 `d()` 无 await；dsh 的 cordis 会 await）——drain 收尾 fire-and-forget，杀灭由 abort 同步触发、taskkill 毫秒级落地（测试以 vi.waitFor 等进程死透，hooks.test detached 用例）。
- **进程治理**：全部钩子经 shell 服务执行机器（进程组取消 / 超时——treeKill Windows taskkill /T /F，plugins/shell/src/exec.ts:48-57）；`runHook` 永不抛——坏钩子拖不垮回合（fail-open + 非阻断错误）。env 继承现状见 §3.2 / §9⑱。
- **装配期**：装载即按缝型注册监听器（`onWaterfall` ×3 / `onBail` ×1 / `on` ×3——对位表 §1）；读者件停用 = 监听器随 effect 卸载（kernel 注册撤销幂等，kernel/src/events.ts:47-55）。

## §7 安全口径

- **D-030 明示**：插件详情 hooks 区展示 `event` 与将执行的命令——**该详情区未落码（B 路盲审 P1-4 打假：web-ui 插件详情现仅渲染 mcp 区，50-open:146 的「hooks 详情 ✓ 2026-12-02 落码」记载与码不符，以码为准）**，随本批建（§12：PluginState hooks 摘要 + REST + web-ui + locale）；拦截类（exit 2）影响面说明随详情文案。D-030 第 5 项（hooks 要明示）随批兑现。
- **凭据**：只住 `config/credentials.json`（D-030），**从不进环境变量**（取证销：config.test.ts:76「不读 env」、app.ts:1447「无 env 兜底」）；钩子 env = mcp 同款父环境清洗（§3.2）——用户自带敏感变量不进钩子进程。`reason` 文本 verbatim 透传（dsh 同构）——[zcode]「模型可见文案不回显命令」的凭据警示挂账 §10.5⑦。
- **硬拒不可翻案**：凭据 / 灾难命令 / deny 规则在判定链全序上先于钩子表态（mergeGateVerdict 单调 + tools-approval §3 + approval service.ts:180-202）——钩子 allow 无放行能力；full 回合内 hook deny 照拦（§4.2）。
- **放行留痕**：[zcode] `hook.run.allowed`（runner.ts:305-334）的关切在本设计由 `hook/invoked` + `hook/result`（decision = `"pass"`）天然满足——每次运行（含放行）都留对账记录，粒度比 [zcode] 的事件级留痕更细。
- **信任闸 v1 = 明示即运行**（用户级插件包本就经确认卡装载，D-048；明示载体 = 本批新建详情区）；[zcode] 式审核流 / 信任 store / 内容级 digest 绑定为**行为层挂账**（真需求出现再立案，§10.5①）。

## §8 界面

- v1 管理面**不加钩子列表页**（skills/commands 同款：管理面管插件不管内容物）；**插件详情 hooks 明示区随本批新建**（§7：event / matcher / command / statusMessage / 装载诊断，数据源 = PluginState hooks 摘要；web-ui + locale）。
- `hook/*` 账本事件不进对话流；v1 无执行明细界面（挂账 §10.5②：详情面加「最近执行」区，消费 hook/result）。

## §9 差异登记（对照 [dsh] / [zcode] / CC，诚实账）

1. **SessionStart 缝新立**：dsh 有现成 `agent/created` 缝，我们要新立 `session/created`——语义同构（detached emit + source matcher + 注入 + 不落账），缝名/载荷按本仓词表。
2. **配置形状与失败语义**：扁平单钩子文件（plugins.md 定稿）+ 聚合兼容 vs dsh 聚合 matcher 组——坏 matcher 拒**单文件**（dsh 拒整配置零注册）；**plugins.md:106「坏了怎么办 = 跳过该钩子」随批改写为「拒整文件 + 告警」**（§10.2）。
3. **UserPromptSubmit 时机与 prompt 来源**：触发面收敛为「回合进站步」（`step === 1`；prompt = 回溯最后一条 user 行——2026-12-17 首回合活体修正）——与 dsh claim 空跳过的实语义、CC 每次提交语义两面对齐；本仓无 claimed 增量 → step 判进站（§4.3）；reject 通道 = `PreStepValue` 值域加字段（dsh 为 PreStepDecision kind 判别式）。
4. **单点串行** vs CC 全并行——CC 并行 + 最严折叠使顺序无关；我们串行使 `hook/invoked`/`result` 对在账本中相邻（dsh README 同理由）。
5. **exit 2 × JSON**：CC 让 JSON 胜；我们跟 dsh/[zcode] exit 2 一律 block。
6. **PermissionRequest / PostToolUseFailure 不接**：dsh CC 桥未接；D-027 两缝保留，生态名后续批按需接（重开条件 = 审批自动化 / 失败分支钩子真需求）。
7. **transcript_path 给真路径**（dsh 空串缺口，我们账本在盘）。
8. **turn 字段 string**（本仓词表）vs dsh number。
9. **SubagentStart/Stop 挂账本事件**（dsh 专用 subagent 缝）+ **总线发射随批补**（现仅账本 append）。
10. **Stop 续跑无上限 v1**（[zcode] 上限 3、`stop_hook_active` 翻转为行为层警示，挂账 §10.5⑤）。
11. **async / http / prompt / agent 钩子类型不设**（dsh 两桥都只跑 command；CC 后台注册表复杂度不进口）——重开条件：长时守卫真需求。
12. **Stop 续跑机制**：本仓 bail `Veto.resume` 内联续跑（breaker 同机，turn.ts:198-210）vs dsh `agent.steer`——机制名不同、同回合续跑语义等价；`updatedInput` / `systemMessage` / `continue:false` 记录不兑现（dsh 上游 TODO 同步；改写 + 权限重判整套 = [zcode] 独有，挂账 §10.5⑧）。
13. **诊断加严**：白名单外事件跳过+告警、matcher 配置丢弃+告警（dsh 两处均静默——CC-c:86-88 不遍历、:109-111 置 undefined）——装配诊断面要真话。
14. **多监听者语义**：waterfall deny/ask 短路下游（kernel 钉子④ + dsh 同构）——装配序 breaker → hooks，钩子拦截的调用已计入 breaker 观测（v1.1 误写「不计入」，自审修正）；bail 首个 Veto 获胜——熔断否决时 Stop 钩子不执行（熔断优先于钩子）。
15. **`hook/invoked` 无 `dialect` 字段**（v1 单方言；多方言时随方言批补）。
16. **装载通路**：config-loader 扫 + 读者件 inject 馈送（mcp 同款）——同族 skills/commands 是读者件自扫，差异理由 = D-030 明示需要装载期解析进管理面（§2）。
17. **`hook/invoked` matcher 缺省省略**（与 dsh 同：absent 不落字段）。
18. **hooks env = mcp 同款清洗面**（`envMode:"explicit"` 传清洗后 env——与 shell 工具的「全量继承 + 审批链」双场景并存：hooks 无逐次审批属 MCP 侧信道场景；shell 服务本身不动）。
19. **full 回合内钩子 ask 不拦**（floor 不约束 full 层，D-080 bypass 同界——hook deny 照拦）。
20. **shell 契约三通道随批增补**：`stdin`（灌事件 JSON）/ `envMode`（explicit 不并父环境）/ `argv`（process 型直启）——interfaces.md fs/shell 段已随本定稿修订。

## §10 回写与联动清单（随批执行）

1. **plugins.md:143 回写**：超时缺省 60 秒 → **600 秒**；「封顶 4000 字」→ 协议层不封顶（注入预算属行为层，挂账 §10.5③）；「支持改写参数 / 改写提问」→ **v1 记录不兑现**；「顺序执行，首个拦截短路剩余」→ **「顺序执行、全部跑完后折叠（最严者胜）」**（dsh 同构；与本设计冲突的旧句删除）；事件表补 `SubagentStart`/`SubagentStop`，`PermissionRequest`/`PostToolUseFailure` 标注 v1 不接。
2. **plugins.md:106 回写**：「matcher 是合法正则」→ 三态语义（字面枚举 / 非锚定正则 / 全匹配哨兵）；「坏了怎么办：跳过该钩子」→「坏 matcher 拒整份文件 + 告警」（其余坏条目仍跳过 + 告警）；「timeout 是数字」→「正数（秒）」。
3. **interfaces.md 定稿（AGENTS.md「接口小节定稿 → 写包」硬规矩）——✅ 已随定稿先行改（2026-12-17）**：protocol 段——`ToolContext.turn?`、`GateVerdict`/`PostExecuteValue` 增补可选 `turn`/`signal`、三缝载荷行更新（`PreStepValue.reject`、`TurnStoppingValue`）；fs/shell 段——`ShellRunSpec` 三通道（`stdin` / `envMode` / `argv`）+ env 说明修订；**新增 `## hooks` 小节**（七缝接线表 / 执行协议 / 落账词表 / detached / 明示）；PluginDetail 行更新；能力服务表 plugin-hooks 行随批。**session.md §2 词表随批加 `hook/invoked` / `hook/result` 两行**。
4. **40-roadmap.md**：M6 读者冒烟判据钩子角细化对齐 §11.11（现文已含「钩子拦截与放行正确」）。
5. **50-open.md:24（serial 复评，2026-12-17 复核更正）**：钩子读者消费的是 **waterfall / bail** 缝（内部自串行），不占 serial；**但 serial 并非零消费者**——`plugins/compaction/src/index.ts:304,350` 用 `events.serial("compaction/applied", …)` 发射，`plugins/skills/src/index.ts:76,127` 与 `plugins/subagent/src/index.ts:518` 用 `onSerial("compaction/applied", …)` 消费（await 保证补写先于下一请求）。hooks 批的「仍零消费者」复评漏查了这三处，已撤销：**serial 保留，四模式不变**。
6. **50-open 挂账更正**：:146「hooks 详情 ✓ 2026-12-02 落码」**与码不符**（web-ui 无 hooks 渲染）——随批更正为「随 hooks 批落码」。
7. **50-open 新挂账**：①钩子信任审核流 / 内容级 digest 绑定（[zcode] 行为层）；②执行明细详情区（消费 hook/result）；~~③additionalContext 注入预算（单条超长保护，CC 10K 截断 / [zcode] 24K 预算警示）~~（✅ 2027-01 SDK 缝批落码双帽：单条 10K 截断住 hooks merge 层 `HOOK_CONTEXT_MAX_CHARS` + 回合合计 24K 截断住 loop 进站注入 `TURN_HOOK_CONTEXT_BUDGET`——gate 是开放 waterfall，非 hooks 来源的灌值也在 loop 帽内；两帽截断带尾注可见）；④PermissionRequest 钩子（审批自动化真需求出现时）；⑤Stop 续跑上限 + `stop_hook_active` 翻转；⑥`onError:"deny"` fail-closed 开关（[zcode] 行为层，仅 PreToolUse）；⑦模型可见拒绝文案不回显命令（[zcode] 凭据警示——`reason` verbatim 与安全取舍）；⑧`updatedInput` 改写 + 权限重判整套（[zcode] 独有能力）；⑨env 清洗清单演进（v1 = mcp stdio 同款正则；更细粒度剥除 / allowlist 化挂账）。
8. **INDEX.md**：状态行随批准更新（工作稿 → 定稿）；**ADR 追加**：D-104（钩子读者件：事件集七名单主 dsh + session/created 新缝 + 多监听者语义 + prompt 提取规则 + 续跑机制（Veto.resume）+ 装载通路（config-loader）拍板记录）。

## §11 判据（验收清单——覆盖点，不写死例数）

1. 装载校验矩阵逐条（§2）：白名单外事件 / 坏 type / 空 command / 坏 timeout / 坏 JSON → 跳过 + 告警；坏 matcher → 整文件拒绝 + 告警；`async` 忽略 + 告警；`statusMessage` 透传详情面；聚合 hooks.json 两形状归一（包裹形 / 裸事件表形、matcher 逐条继承、多 hooks 拆条、command↔shell）（测试）。
2. matcher 三态逐条：哨兵全匹配、字面枚举精确（含竖线）、非锚定正则、大小写敏感、运行期坏正则不匹配；UserPromptSubmit/Stop 配 matcher → 丢弃 + 告警（测试）。
3. codec 逐条：exit 2 → block+stderr；exit 0 + `{` → JSON；坏 JSON 宽松；顶层 decision 只认 approve/block；permissionDecision 覆盖；hookEventName 守卫丢事件域字段；updatedInput/systemMessage warn 不兑现（测试）。
4. 折叠：deny > ask > allow、block≡deny、reason 只取胜方 `\n\n`、stop sticky、context/systemMessage 按序累积（测试）。
5. 缝映射逐缝：PreToolUse deny/ask/none 三路（deny/ask 短路下游 + 链前拒 / floor 接管）且硬拒不可翻案；**full 回合内 deny 拦 / ask 放行**；UserPromptSubmit 进站步判定 + reject → 零模型请求收口（turn/end{blocked}）+ context 注入；PostToolUse deny → outcome 替换；Stop deny → bail Veto 内联续跑一步（同 breaker 机）；熔断先否决时 Stop 钩子不执行；SessionStart/Subagent 注入且不落账（测试）。
6. payload 快照：七事件 stdin 字段逐字段断言 + 尾换行（CC 方言）+ `HENIRA_PROJECT_DIR` + 模板替换（测试）。
7. 失败语义：超时 / 非 0 / 崩溃 / spawn 失败 → fail-open + 非阻断错误；`runHook` 不抛；**缺省 600s + 条目秒→ms 换算**（测试）。
8. 落账：invoked/result 成对、decision 缺省推导、stderr 500 封顶、回合外不落、`turn` 来源（增补载荷）、matcher 缺省省略（测试）。
9. detached：dispose 杀进程 + 排空续体（测试）。
10. 读者件停用 = 七缝监听全撤，**注册模式对位**（waterfall 三缝 `onWaterfall`、turn-stopping `onBail`、emit 三缝 `on`——错位即测红）（测试）。
11. mock 包冒烟（M6 判据闭环）：mock 插件包带 hooks 槽 → 装配 → PluginState hooks 摘要 → **详情明示区可见 event+命令** → PreToolUse 拦截 / SessionStart 注入 / Stop 续跑全链（测试 + **真浏览器活体**）。✅ 2026-12-17 `test-support/browser-e2e/src/hooks.e2e.ts` 全链全绿（7 事件详情明示 + SessionStart 注入 + 首回合 UPS 注入/拦截 + PreToolUse 拦截 + PostToolUse 改写 + Stop 续跑；mock 请求 messages 与会话账本双断言）。

## §12 批次

- **批 1（本批）**：~~interfaces.md 定稿~~（✅ 已先行改定）→ protocol（`hook/invoked`/`hook/result` 词表 + 校验器 + **session.md 词表两行**；`PreStepValue.reject`；`TurnStoppingValue` 类型化；`GateVerdict`/`PostExecuteValue`/`ToolContext` 增补 `turn`/`signal`）→ shell 契约三通道落码（`stdin` / `envMode` / `argv`）→ config-loader（hooks 槽扫描解析 + 校验矩阵 + 聚合归一 + PluginState hooks 摘要——mcp `readMcpSlots` 同款）→ tools 管线（既有发射点上补载荷字段 pipeline.ts:87/:187）→ loop（turn-stopping 载荷类型化 + reject 收口）→ **`session/created` 缝落码**（session-registry `#mount` 三路径发射）→ plugin-subagent（append 处同点总线发射）→ plugin-hooks 读者件（codec / runner / matcher / merge 内核 + 七缝接线 + detached，`PrepareResult.hooks` 馈送）→ web-ui 详情明示区 + locale → plugins.md / roadmap / 50-open / INDEX.md 回写 → D-104 立。TDD，门禁全绿，mock 包真浏览器活体 + 真 key 活体。

## §13 Open questions（码前取证清单——落码前逐项销）

1. ~~tools 两缝发射点~~ **已销（盲审纠正）**：发射点与判定链消费已在码——pipeline.ts:87（pre-execute waterfall + deny 链前拒 / ask floor）、:187-190（post-execute）；breaker 既有消费者（plugins/breaker/src/index.ts:133）。遗留取证：**发射点覆盖全部调用路径**（批执行 / 并行 run() 路径是否都过 gateAndPermission）+ PostToolUse additionalContext 载体定形（§13.5）。
2. ~~turn-stopping 发射点~~ **已销（盲审纠正）**：已落码——turn.ts:195-211（bail，仅 completed/max-tokens；breaker `onBail` 先例 index.ts:165）。遗留 = `TurnStoppingValue` 类型化 + signal/turn 增补。
3. ✅ 已销：发射点 = server session-registry `#mount` 三路径（create :891→startup / 重挂 :928→resume / fork :1573,:1832→fork）；载荷不带 signal——取消走读者件 detached signal（dsh CC-i:298 同构）。
4. ✅ 已销：工种实锤（settled 载荷 index.ts:595 `agent` 字段）；发射缺失实锤（生产码无 `events.emit`）→ 随批在 append 处同点补 emit；时序销——settle 回调在子代理终局后触发、子账本全程在盘（dsh paired-end 顾虑不成立，§9⑨）。
5. ✅ 已销：reject 收口 = `turn/end{reason:"blocked"}`（protocol/loop.ts:15-24）+ P8 成对走 loop 既有收口路径；PostToolUse context 载体 = 追加 `outcome.result.content`（dsh 语义进模型上下文；带外 `__meta` 不进模型不采）。
6. ✅ 已销：SessionStart 注入对齐 skills keyed 块先例（system/message，interfaces.md:987）；UserPromptSubmit context = 进站步追加消息——两处随码按注入通路定形。
7. ✅ 已销：`ShellService.run(spec, gate)`（plugins/shell/src/index.ts:31）——无 resolve/execute 分段、无 stdin、无 argv、env 恒并父环境（index.ts:47-51）→ 三通道随批增补（`stdin`/`envMode`/`argv`，interfaces fs/shell 段已定稿）；超时钳制上限 600_000ms 与 dsh 默认正合。
8. ✅ 已销：`ToolContext` 增可选 `turn`（loop 构造 ctx 注入——callId「管线按调用逐个注入」同款先例，protocol/tools.ts:37-39）；pipeline 从 ctx 填 `GateVerdict`/`PostExecuteValue` 的 turn/signal；turn-stopping 载荷由 turn.ts 作用域填。
9. ❌ 已推翻（2026-12-17 首回合活体）：原定「末条 `role === "user"` 即进站行」（ModelMessage 四 role：system / user / assistant / tool，protocol/services.ts:24-35）——实际 turn/start 的 todo / goal system 块追加在 user 行之后，首回合末条是 system → UserPromptSubmit 漏触发；后续步的末条也可能是 user。改判：**进站步 = `PreStepValue.step === 1`，prompt 回溯最后一条 user 行**（§4.3）。
10. ✅ 已销：`session.directory` + 固定文件名 `session.v1.jsonl`（plugins/session/src/store.ts:22；SessionService.directory 契约 services.ts:48-49）。
11. ✅ 已销：credentials.json 从不进 env（config.test.ts:76「不读 env，D-030」、app.ts:1447「无 env 兜底」、mcp-expand 凭据宿主内存传递）——D-030 字面不破；用户自带 env 敏感变量由清洗面挡（§3.2）。
12. ✅ 已销：PluginState 现有形状（discovery.ts:360-379）增 `hooks?: HookSlotInfo[]` 摘要（event/matcher/type/command/statusMessage/诊断）；馈送 = `PrepareResult.hooks`（mcpServers 同款，discovery.ts:386-387）；REST `/api/plugins` 原样带出；web-ui 渲染位置 = 插件详情 mcp 区旁（随批）。
