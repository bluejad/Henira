# 子智能体设计（`plugin-subagent`）

> 依据原则 **P1（事件溯源）**、**P2（append-only + 发送投影）**、**P4（带外通道）**、**P6（loop 状态机）**、**P8（一切皆插件）**、**P9（红线）**。
> 定位：`plugin-subagent` 是**官方外圈插件**（M5 二批；服务件 + 工具件，D-049）。不新增内核事件模式；kernel 包零改动；session / protocol / loop 有加法，approval 插件加「永不问」装配选项——**逐项清单见 §4.1**。
> 状态：**工作稿 v1.4**（2026-12-02 起草；同日四家源码逐条亲读复核 → v1.1，修订见 §3.5；两路独立盲审后 → v1.2，修订见 §3.7；所有者追问后补读本仓承重代码 → v1.3，修订见 §3.8；同日所有者拍板「子智能体审批 / 提问一律不问、直接拒」→ v1.4，见 §3.9）。本文不是圣旨——边落码边修订；实施中查出的缺口回写本页。**已批准（2026-12-03 所有者拍板）。**
> 事实来源：[dsh]、[opencode]、[ZCode] 公开源码（file:line 可公开对证，见附录 A）+ Claude Code（闭源，仅行为层，不引源码路径）+ 本仓现状。版本：dsh `0.2.3-alpha.3`、opencode V2 `2.4.3`（提交 2026-11-29）、ZCode `4.0.0`（提交 2026-11-23）。

主代理在对话里通过工具把一整段任务派给一个**独立子智能体**：子智能体有自己的会话账本、自己的上下文窗口、自己的循环与工具面；父代理的上下文里只留一条委托记录和一份最终报告。子智能体不是父会话的克隆，也不是线程——它是**同一内核上的另一个会话实例**。

---

## 1. 定位与边界

**是什么**

- 一个官方插件族：`plugin-subagent`（服务件：派发/并发/深度/结算）+ `plugin-subagent-tools`（工具件：模型看到的五个工具；`wait_agent` 缺省不给，设置 `waitTool` 才注册，§5.5）。
- 一个**运行时对象**：每次派发 = 新建一本子会话账本 + 一个子 Agent 实例；子智能体用同一套 kernel / loop / tools / llm / approval / compaction 服务。
- 一个**内容读者**：`agents/<名>.md` 工种定义（prompt + 工具白名单 + 模型 + 权限档），由服务件读取。

**不是什么**

- 不是主会话的克隆：默认不给父历史，价值就在上下文隔离；`fork` 是单独的工具，不是默认。
- 不是线程/协程：不共享上下文，不共享消息历史。
- 不是新内核机制：kernel 包零改动；协议面是工具 + 服务 + 事件变体 + 行类型 + 若干服务选项（§4.1）。
- 不是 sidechat：sidechat 是**用户**发起的嵌套小会话；subagent 是**模型**发起的执行委派。
- 不是 todo：todo 管“一条主线”的待办状态（D-099 合一后的清单件）；subagent 管“这段活派给谁干”。

**边界**

- 子智能体默认共享父会话的 cwd / workspace；不做 worktree 隔离（CC 独有，非四家共识；留 provider 缝）。
- 子智能体不能再派子智能体（深度 1，结构性锁死）。
- 子智能体**不能** `ask_user`、审批**永不问**：快照内放行、快照外一律拒（v1.4 拍板，dsh / CC 同派；§8 / §3.9）；缺事实把问题写进报告。
- 调用级 `model` 参数**提供**（可选；只接受可用 chat 模型，解析失败直接报错）；宿主可用设置整体关闭（§5.1）。
- v1 不做外部后端（Codex / Claude Code / ACP）；provider 缝留好，作为独立包后加。

---

## 2. 对象模型（先把“是啥”说清）

| 对象                      | 归属                        | 生命周期                            |
| ------------------------- | --------------------------- | ----------------------------------- |
| 插件 `plugin-subagent`    | 进程（装配一次）            | 进程启动 → 卸载                     |
| 服务 `SubagentService`    | 父会话 harness              | 父会话挂载 → 销毁                   |
| 父会话 `SessionService`   | 父会话目录                  | 建会话 → 删会话                     |
| 子会话 `SessionService`   | 父会话目录下的 `subagents/` | 派发 → 结算（可 `send_message` 续） |
| 子 Agent 实例             | 子会话 harness              | 一次 activation（可多次续聊）       |
| 工种定义 `agents/<名>.md` | 内容（用户/项目/插件）      | 文件在盘上 → 新会话可见             |

**一句话：代码属于进程，状态属于子会话，父会话只留委托记录和报告。**

```
父 session（sessions/<parent>/session.v1.jsonl）
  tool/call  subagent
  subagent/start ──────────────▶ 子 session（sessions/<parent>/subagents/<runId>/session.v1.jsonl）
                                    turn/start … 工具调用 / 审批（快照外自动拒）/ 压缩 …
  subagent/settled ─────────────── 结算（状态 / usage / 谁停的 / settleId）
  user/message source=subagent-settled（经 loop 队列投递：忙时插话 / 闲时开回合）
```

子会话和父会话是**同一物种**：同一套事件信封、同一套 JSONL 格式、同一套 derive/投影代码、**自己的会话目录**（`SessionStore` 按目录取单写者锁、账本路径写死 `<dir>/session.v1.jsonl`，一目录一会话是硬约束）。区别只在：子会话没有输入框（用户不直接往里输；审批永不问——快照外自动拒，§8；`send_message` 走子会话 loop 自己的插话队列）、工具面被工种定义裁剪、header 多一个父指针与 `subagent` 块。

---

## 3. 四家对照与取舍

### 3.1 对照表

| 触碰面    | [dsh]                                                                                                                                              | [opencode] V2                                                                                                                       | [ZCode]                                                                                                               | Claude Code（行为层）                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 工具      | `subagent` + `subagent_fork`（每 provider 一个实例）+ 控制工具 `send_message` / `list_agents` / `wait_agent` / `interrupt_agent`（默认全注册）     | 单工具 `subagent`（`agent` 必填）；续聊 = 带 `sessionID` 再调一次；无 send / list / wait / interrupt                                | `Agent`（`Task` 隐形别名）+ `SendMessage` + `TaskStop` + `TaskOutput`（已标 deprecated）+ 子侧 `RespondToCoordinator` | `Agent`（`Task` 别名）+ `SendMessage`（后台续聊按 agentId / name 路由）                                       |
| 入参      | `description` / `prompt` / `name?` / `agent_preset?`；`provider` / `model` / `reasoning_effort`（宿主开关门控）                                    | `agent` / `description` / `prompt` / `model?` / `sessionID?`                                                                        | `description` / `prompt` / `subagent_type?`；无调用级 `model`                                                         | `description` / `prompt` / `subagent_type?` / `model?` / `name?` / `run_in_background?` / `isolation?`        |
| 工种定义  | YAML **Agent Preset** = 插件组合（部署方配置；`allowedAgentPresets` 白名单，缺省继承父）                                                           | `.opencode/agent/**/*.md`（递归）+ 命令 `subagent: true`；`mode: primary/subagent/all`；每工种带完整 `permissions` 规则集与 `steps` | `~/.zcode/agents` + 项目 `.zcode/agents` + 插件；frontmatter 齐全                                                     | `.claude/agents/*.md` + 插件/user/project/managed；frontmatter 最全                                           |
| 上下文    | spawn 全新；fork 带父已完成轮前缀                                                                                                                  | 全新；首条加 `You are a subagent spawned by another session.`                                                                       | 全新；只拿 prompt + profile prompt + 可选 AGENTS.md 快照                                                              | 命名 agent 全新；Fork 继承父完整对话 + system prompt                                                          |
| 结果      | 工具回 `{kind:'activation', name}`；完成 = user-role notice（父不在线则丢弃）                                                                      | 工具回 `{sessionID, status:"running"}`；完成 = `<background-result>` 合成 user 消息（子每次空闲都发一次；尾部列仍在跑的后台项）     | 后台 = `<task-notification>`（含 `<result>` / `<usage>`，上限 120K 字符）                                             | 同步 = 工具结果；后台 = `<task-notification>`                                                                 |
| 审批      | 固定 `never`（子智能体只在派发时定死的沙箱范围里干活，问即拒）                                                                                     | ask 挂在子会话上，父 UI 聚合整棵树来答；无 UI 时**挂着等**（`Unattended` 规则只管 schedule 类活）                                   | broker 改写 sessionId 到父会话，后台照样弹父 UI；子智能体 `AskUserQuestion` 同样路由父 UI；无客户端才拒               | 后台默认自动拒（理由原文 "can't show UI"）；`permissionMode: bubble` 是显式例外（冒泡到父终端）               |
| 并发/深度 | 8 per tree（可配），满了**直接报错不排队**；深度 = 可配递归预算 `maxDepth` 缺省 1（运行时 `DEPTH_EXCEEDED` + 提示词劝退；子工具面不剔 `subagent`） | 未见数量上限；`experimental.subagent_depth` 缺省 1（运行时拒绝）                                                                    | 未见子智能体并发上限；从子工具面**剔除** `Agent`/`Task`，结构锁死 1 层                                                | 未见子智能体并发上限；`Agent` 在全体子智能体禁用表里，结构锁死 1 层                                           |
| 取消      | caller signal 只管 publication 之前；之后显式 `interrupt_agent` / dispose；interrupt 不级联孙代                                                    | 父 interrupt 不传导；显式 cancel 才停；server 关机后子会话下次启动**自动续跑**                                                      | 前台子 controller 监听父 signal；转后台即 detach；显式 `TaskStop`                                                     | 同步 = 子 controller 随父；后台**不挂**父 controller（"should survive when the user presses ESC"），显式 kill |
| UI        | 父卡片 + 子会话导航 + Subagents 区块                                                                                                               | 父卡片 + 子会话导航 + SubagentBar；父压缩时把子智能体清单写进压缩检查点                                                             | 父卡片 + 子工具事件**镜像进父事件流**（带 source / origin）+ 子智能体面板（running / ended 读模型）+ 右侧只读子会话   | 父卡片 + 分组进度 + 后台任务面板                                                                              |

### 3.2 强共识（亲证后整理）

1. 独立子会话 + 全新上下文是默认；fork 是少数家的高级变体。
2. 父模型只拿最终文本；子智能体的工具输出、reasoning 不回流父模型上下文。
3. 异步完成以 **user-role 合成消息**回注（dsh notice / opencode `<background-result>` / ZCode、CC `<task-notification>`），不是 tool result。
4. 父时间线**不把子智能体的工具调用当父自己的行**——opencode / dsh / CC 父账本不含子工具事件；ZCode 把子工具事件镜像进父事件流（带 `source:"subagent"`），只供卡片内折叠显示。
5. 嵌套深度默认 1：两家可配缺省 1（dsh / opencode），两家结构锁死（ZCode / CC 从子工具面剔除派发工具）。
6. 工种必须有 `name + description`（三家 markdown 定义都是必填；dsh preset 的 description 只做 UI，但 delegation 的 `description` 仍必填）。
7. **给模型的指引一致**：“别 sleep、别轮询；只剩等结果就结束回合，结果到了会开新回合”（dsh / opencode / ZCode 三家原文）。
8. **子智能体工具面统一剔除 plan 工具与任务控制工具**（ZCode：`EnterPlanMode` / `ExitPlanMode`；CC：全体子智能体禁用表含 plan 工具、`TaskOutput`、`TaskStop`）。

### 3.3 五个原分歧与我们的选择（亲证后修订）

| 分歧         | 四家                                                                                                                         | 我们的选择                                                                           | 理由                                                                                                                                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同步还是后台 | 3/4 默认后台（dsh / opencode 一律；ZCode 开关缺省开，关时才前台 + 可选自动转后台）；CC 同步缺省，120s 自动后台**门控默认关** | **一律后台 job**，工具立即返回 activation                                            | 一套执行模型；要“等”就 `wait_agent`（让出回合），不学 CC 的双通道 + 自动转后台                                                                                                                       |
| 结果通道     | 后台一律 user-role 通知；“按任务阻塞等结果”只有 ZCode 的 `TaskOutput(block=true)`——**已标 deprecated**                       | **单一轨道：notice**；`wait_agent` = 让出回合直到有输入                              | v1 的“`wait_agent` 回报告 + 压掉通知”是双轨，且是 ZCode 试过又废弃的形态；改 dsh 形态后 `delivery` 标记 / 压通知逻辑整段消失                                                                         |
| 后台审批     | CC 自动拒（拿不到 UI；`bubble` 例外）；ZCode / opencode 路由父 UI；dsh 全拒（沙箱内无事可问）                                | **一律不问**（v1.4 拍板）：快照内放行、快照外自动拒，前台后台同口径（dsh / CC 同派） | 子智能体是提示注入高危上下文，「不可信上下文不得向用户发起交互」是比「有交互面就问」更干净的不变量；转发派曾按「按交互面」设计（v1.2–v1.3），v1.4 改判见 §3.9；沙箱挂账落地后与 dsh `never` 完全对齐 |
| 父取消       | 后台普遍不传导（四家一致）；CC 同步例外                                                                                      | **不传导**；显式 `interrupt_agent` / UI 停止                                         | 子智能体一旦 accepted 就是独立 job；CC 原文 "should survive when the user presses ESC"                                                                                                               |
| 类型定义     | 三家 markdown；dsh preset                                                                                                    | **markdown 工种 + provider 缝**                                                      | 3:1；preset 的组合能力留给 provider（未来可接 dsh 式 preset）                                                                                                                                        |

### 3.4 亲证后新增的四个分歧（v1 写错或漏掉的）

| 分歧                | 四家                                                                                                                                                           | 我们的选择                                                                                            | 理由                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 调用级 `model`      | 3/4 有：dsh（宿主开关门控）、opencode（"NEVER set unless the user explicitly asks"）、CC；ZCode 无                                                             | **提供 `model?`**（可选、校验、宿主可整体关）                                                         | ZCode 的理由是“模型由 Settings / profile 统一决定，暴露调用级后历史 tool call 会持续生成旧 override”——那是它的配置模型；我们事件溯源、解析结果记进子会话 header，重放不重执行 |
| 子智能体 `ask_user` | 2:2——CC、dsh 禁；ZCode、opencode 允许且路由父 UI                                                                                                               | **禁**（v1.4 拍板）：从子工具面剔除（CC / dsh 同派）；缺事实写进报告                                  | 与审批同一原则（子智能体不得向用户发起交互）；v1.2–v1.3 曾取「允许转发」，v1.4 改判见 §3.9；禁掉的代价是缺一个事实就得整段作废回报，v1.4 接受                                 |
| 工种信任层级        | ZCode 三层（用户级可放宽 / 项目级 `permissionMode` 整个忽略 / 插件只能收紧）；CC 插件忽略 `permissionMode`；opencode 每工种完整 `permissions` 规则集（可放宽） | **一律 restrict-only**（`approval` 字段 v1.4 随「永不问」移除；`tools` / `disallowedTools` 只能收紧） | 最严的一档，P9；ZCode 自己的注释就是教训——内置 Explore 曾固定 yolo，提示注入后可经 Bash 逃逸                                                                                  |
| 工种列表放哪        | CC / ZCode 走 `agent_listing_delta` attachment（CC 门控；保 tools-block 缓存）；opencode 拼进工具描述；dsh 用 schema enum                                      | **`system/message`**（账本内，追加写）                                                                | 与 attachment 同效：工具描述静态、列表变化只追加不改前缀                                                                                                                      |

另有两处是我们的加法（四家没有），如实标注、不改：**FIFO 队列**（四家要么报错要么无上限；队列只是把 dsh 文案里的 "wait for an existing child to finish" 自动化——但 dsh 同时用指引劝退“满了别硬派”，我们照抄这段劝退，§5.7）与**重启后不自动续跑**（opencode 会自动续；我们记 `interrupted`，要续用 `send_message`，UI 明示可续）。

### 3.5 亲证复核修订记录（2026-12-02，v1 → v1.1）

作者逐条亲读四家源码后的修订。**事实错 → 改；事实对但口径偏 → 补；设计选择变 → 列明可否决。**（独立盲审 B 对本表与 §3.1 做了 30+ 条再核，仅第 3 条的“钳在”应为“拒绝”，已在 v1.2 改正。）

| #   | v1 写法                                             | v1.1 修订                                                                                                                                                                  | 证据                                                                                                |
| --- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | dsh “深度 1 绝对”                                   | 可配递归预算 `maxDepth` 缺省 1；运行时拒绝 + 提示词劝退，子工具面不剔                                                                                                      | [dsh] `subagent/src/index.ts:199-202`、`child-agent.ts:31-57`、`tool-subagent/src/index.ts:390-391` |
| 2   | “不学 dsh 默认关闭 `interrupt_agent`”               | dsh **默认注册**；我们同                                                                                                                                                   | [dsh] `tool-subagent-control/src/index.ts:26-32`                                                    |
| 3   | `wait_agent({name})` 回报告、压掉 notice            | dsh 形态：无 `name`，等任意待进场输入，不消费，只回 `{timedOut}`；越界报错                                                                                                 | [dsh] `wait-agent.ts:91-117`；[ZCode] `task-output.ts:12`（按任务等已废弃）                         |
| 4   | “不做调用级 `model`（ZCode 理由成立）”              | 提供 `model?`；四家 3:1 有                                                                                                                                                 | [dsh] `tool-subagent/src/index.ts:253-268`；[opencode] `subagent.ts:142`；[ZCode] `agent.ts:27-28`  |
| 5   | “子智能体禁用 `ask_user`”                           | 允许，转发父 UI；四家 2:2                                                                                                                                                  | [ZCode] `subagent-interaction-broker.ts:26,38-39`；[opencode] `requests/model.ts:65-67`             |
| 6   | opencode “无人值守才 deny”                          | `Unattended` 只管 schedule 类活；子智能体无 UI 是**挂着等**                                                                                                                | [opencode] `permission.ts:60-66,221-236`                                                            |
| 7   | “父 UI 不显示子工具调用”列为共识                    | 改口径：不当父自己的行；ZCode 镜像进父事件流                                                                                                                               | [ZCode] `tool-event-mirror.ts:17,38-80`                                                             |
| 8   | “ZCode 单工具”                                      | `Agent` + `SendMessage` + `TaskStop` + `TaskOutput`（deprecated）                                                                                                          | [ZCode] `contracts/src/tools/{send-message,task-stop,task-output}.ts`                               |
| 9   | “工种列表不进工具描述”写成共识                      | 四家三种做法；我们取 attachment 同效的 `system/message`                                                                                                                    | [opencode] `subagent.ts:226-229`；[ZCode] `listing.ts:14-51`                                        |
| 10  | CC “同步 + 120s 自动后台”                           | 120s 自动后台门控默认关                                                                                                                                                    | 行为层：env / gate 双门控，缺省 0（关）                                                             |
| 11  | CC “后台自动拒”                                     | 补理由原文 "can't show UI" + `bubble` 例外                                                                                                                                 | 行为层                                                                                              |
| 12  | `subagent/settled` 带 `delivery: wait \| notice`    | 去掉 `delivery`；加 `stoppedBy: user \| model \| system`                                                                                                                   | [ZCode] `completion-notification.ts:24,83-91`（谁停的进通知）                                       |
| 13  | 无进展提醒“只提醒不杀”                              | 补：提醒**也发给父模型**（走 notice 通道），文案含“这是状态不是失败”                                                                                                       | [ZCode] `background-stall.ts:23-24,292,420-422`、`subagent-stall-reminder.ts:9-11`                  |
| 14  | `list_agents` 只回代理列表                          | 加 `running / limit` 容量                                                                                                                                                  | [dsh] `list-agents.ts:49,65-66`                                                                     |
| 15  | 名字缺省 `agent-1、agent-2…`                        | 第一个**空闲**的 `agent-N`                                                                                                                                                 | [dsh] `subagent/src/types.ts:42-47`                                                                 |
| 16  | 空报告 `Subagent completed without output.`         | 对齐 opencode：`Subagent completed without a text response.`                                                                                                               | [opencode] `subagent-completion.ts:10`                                                              |
| 17  | 截断单位待定                                        | 按 Unicode 码点截，不切代理对                                                                                                                                              | [opencode] `subagent-completion.ts:40-43`                                                           |
| 18  | 附录 ZCode 路径多一层 `apps/zcode-cli/`             | 更正为仓根 `packages/shared/src/subagent-profile-parser.ts`                                                                                                                | 亲读文件存在性                                                                                      |
| 19  | 并发“工具批次 10”（ZCode / CC）                     | 未亲证，删；改“未见子智能体并发上限”                                                                                                                                       | 未找到上限代码                                                                                      |
| 20  | `send_message` 到已结算子智能体                     | 补：续聊 = 新 activation，**占槽**；满了工具报错                                                                                                                           | [dsh] `subagent/src/index.ts:480`                                                                   |
| 21  | `wait_agent` 只认插话条目（普通排队不算，防刷循环） | 普通排队消息在等待期间**升格插话并叫醒**（dsh “including user steering” 同义）；升格即原防解法。派发工具描述补 dsh 守夜纪律句（2026-12-03 活体：用户等待中被锁死无法提问） | [dsh] `wait-agent.ts:61,92`、`tool-subagent/src/index.ts:224`                                       |

### 3.6 对既有文档口径的修订

`50-open.md` 的旧条目有几处与四家现状不符，本文取代：

| 旧口径                                     | 修订                                                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| “暴露为一个工具”                           | 缺省五个工具：`subagent` / `subagent_fork` / `send_message` / `list_agents` / `interrupt_agent`；`wait_agent` 缺省不注册（`waitTool: true` 才给，窗口上限 60s，§5.5 二修） |
| “报告即工具结果（限长可配）”               | 报告只走 user-role 通知（限长 + 子账本指针）；工具结果只有启动回执；`wait_agent` 不回报告                                                                                  |
| “取消经 signal 传导（`ToolContext` 已有）” | 父回合取消不杀已 accepted 子智能体；`interrupt_agent` / UI 停止才杀                                                                                                        |
| “并发上限 8 / 嵌套深度 1（dsh）”           | 8 是 dsh 的缺省（可配、满即报错）；我们取 8 + FIFO 排队；深度 1 四家缺省一致，保留                                                                                         |
| D-039 §3.2 “前台会问 / 后台永不问”         | 改为**按交互面**：有 answerer 就问（审批与 `ask_user` 同口径，标注 origin），无 answerer 才 fail-closed 拒。落码时修订 D-039 / tools-approval §3.2                         |

### 3.7 盲审修订记录（2026-12-02，v1.1 → v1.2）

两路独立盲审（A：架构一致性 / 竞态 / 崩溃安全，对照本仓 session / loop / tools-approval / interfaces / decisions 与代码；B：证据再核 / 成熟度差距，对照四家源码）。审查者的每条 P1 / P2 断言都已由作者到本仓代码或四家源码**再次核实**后才采纳。

| #   | 级别 | 问题                                                                                                       | v1.2 修订                                                                                                                | 来源 |
| --- | ---- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | P1   | 子会话平铺 `subagents/<runId>.jsonl` 与 `SessionStore` 不相容（按目录取单写者锁、账本路径写死）            | 改一目录一会话 `subagents/<runId>/session.v1.jsonl`；data-directory.md:86 的平铺规划落码时同步改                         | A    |
| 2   | P1   | 合成通知走 `loop.send()` 闲路径会 `clearPause()`，击穿用户的中断冻结                                       | 合成投递**不解冻**：冻结态只入队不启链                                                                                   | A    |
| 3   | P1   | 委托时的权限语义未定（活绑定 vs 快照）                                                                     | 每次 activation 起点同步快照（PromptOptions + 父会话级允许规则）落子账本，activation 内恒定                              | B    |
| 4   | P1   | 通知无转义、无幂等 id；对账补发会双投递                                                                    | 全字段 XML 转义；`settleId` 贯穿 settled / 队列条目 / `user/message.queueId`；对账按 settleId 查重（账本 + 队列）        | B+A  |
| 5   | P1   | 并发指引缺两段现成文案（上限数值 + 并行写冲突警告）                                                        | `user/message source=subagent-guidance` 动态段（§5.7）                                                                    | B    |
| 6   | P2   | 子智能体审批 / 提问卡在父 UI **没有数据源**（卡由父会话行驱动，子账本事件父投影器看不到）                  | 交互事件带 `origin` 转发进父会话 `InteractionService` 并落父账本 → 父投影器出带角标的卡；答案按 `requestId` 回路由（§8） | A    |
| 7   | P2   | “继承父会话规则”无机制（会话级允许折叠自本 harness 账本）                                                  | 同 3：父会话级允许规则快照注入子审批状态                                                                                 | A    |
| 8   | P2   | `approval: ask` 在父为 full 时不可表达                                                                     | 权威经 `PromptOptions.permissionMode` 按次携带（D-080），子智能体每次 run 取 min(父, 工种)                               | A    |
| 9   | P2   | settle 幂等未规定（interrupt 与自然结算竞态 → 双 settled / 双 notice）                                     | first-settle-wins，状态机单次转移                                                                                        | A    |
| 10  | P2   | 通知条目污染排队卡（按纯文本渲染 XML、可删、可 promote）                                                   | `QUEUED_KINDS` 加 `notice`：不可删 / 不可 promote，排队卡只画一行状态                                                    | A    |
| 11  | P2   | 通知开的回合没有 PromptOptions 权威（会兜底回 ask、模型回落默认）                                          | 通知条目携带父会话当前记忆（模型 / 思考档 / 权限档）                                                                     | A    |
| 12  | P2   | 名字“空闲”集合未定义                                                                                       | 父会话**全史唯一、永不复用**（已结算子智能体仍可按名寻址）                                                               | A    |
| 13  | P2   | 父压缩后模型对在跑子智能体失忆                                                                             | 只在父压缩后写一条 `user/message source=subagent-state` 快照；平时靠 `list_agents` + 结算通知 `stillRunning`（§7.5）        | B    |
| 14  | P2   | 完成通知缺“仍在跑”清单                                                                                     | 尾部附 `still-running` 段（opencode 同款，§11）                                                                          | B    |
| 15  | P2   | `wait_agent` 防自旋：队列里的 compact 意图 / 普通排队项会让它立即返回刷循环                                | 只认**下一 step 边界会进场**的条目；越界报错不钳（§5.5）                                                                 | B    |
| 16  | P2   | `list_agents.activity` 无上限                                                                              | 在途工具 ≤5 条、summary / description ≤200 字符（ZCode 同款）                                                            | B    |
| 17  | P2   | 父 Esc 后 FIFO 中 queued 项去留未定义                                                                      | 存活（accepted 即 job）；要撤用 `interrupt_agent`                                                                        | A    |
| 18  | P3   | `origin` 两形状不一致                                                                                      | 统一为 session.md 既有的 `origin {kind:'subagent', id}` 扩 `name / agent / description` 可选字段                         | A    |
| 19  | P3   | `subagent/*` 不标 `ignorable` → 停用插件后旧会话**拒读**                                                   | 由 session 包登记为基础变体（`compaction/*` 同路）、不标 ignorable；修订 session.md §2.3 / §2.5                          | A    |
| 20  | P3   | “ask_user 先例”不准（其 tool/call 仍是 ToolRow）                                                           | `SubagentRow` 由 `subagent/start` 生成；tool/call 照常 ToolRow                                                           | A    |
| 21  | P3   | fork 整目录复制：现过滤按 basename 跳过所有 `session.v1.jsonl`，嵌套子账本会被漏掉；切点后的子智能体成孤儿 | 只复制切点前的子智能体 + 子账本要真被复制 + header 改写 + 队列里的 notice 条目按被复制的子智能体过滤                     | A    |
| 22  | P3   | “本仓均无 restrict 概念”过强                                                                               | `ToolsService.project(filter)` 已有声明式过滤；缺执行侧强制与装配级接入                                                  | A    |
| 23  | P3   | 删除父会话的路径未配合（子智能体在跑时父不 busy，整树删除会让子 harness 写句柄悬空）                       | DELETE 先 `disposeTree`（interrupt + 等收尾）再删目录（§13.3）                                                           | A    |
| 24  | P3   | 工具件 `inject` 缺 `loop`，`wait_agent` 无入口                                                             | `wait_agent` 经服务件 `subagents.waitInput()`，工具件不直接 inject loop                                                  | A    |
| 25  | P3   | interrupted 子智能体在 UI 上是死端                                                                         | 卡片明示“已中断，可续聊”（§13.2）                                                                                        | B    |

### 3.8 补读亲证记录（2026-12-02，v1.2 → v1.3）

所有者追问「代码你都看清了吗」后，作者把 §8 / §12 还欠亲读的本仓承重代码补读了一遍（锁实现、interaction 服务与卡片数据源、账本校验、derive 的 key 去重、工具注册表执行侧、loop 冲刷链）。六条确认、两条修订：

| #   | 级别 | 事项                             | 结论                                                                                                                                                                                                                                                                              |
| --- | ---- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 确认 | 锁实现 `session/src/lock.ts`     | 命名管道 `\\.\pipe\henira-lock-<sha1(resolve(dir)) 前 24 hex>`（win32 先折小写）；`session.lock` 只是诊断文件、不参与判决；内核仲裁、无 pid 探活——「按目录取单写者锁」成立，子目录是天然独立锁域                                                                                  |
| 2   | 确认 | 卡片数据源 `composer-dock.tsx`   | pending 卡从账本行（`ApprovalRow` / `QuestionRow`）算（:159-187）；`ServerInteraction.listPending()` 无呈现消费者——镜像事件进父账本即出卡，UI 零改动                                                                                                                              |
| 3   | 确认 | 账本校验 `validators.ts:141/192` | 只要求 `turn` 非空、`step ≥ 0`，不校验回合存在；两类行的 rowId 按 `requestId`（`projection.ts:279/359`）——父空闲时可用合成锚                                                                                                                                                      |
| 4   | 确认 | 派生去重 `derive.ts:31-45`       | 追加式 `user/message source=subagent-state` 快照成立：`source` 在投影白名单外 → 不产行、只进模型历史；append-only 让指令前缀只增不改（2026-12-13 缓存铁律，旧同名-key 覆盖口径作废；写入时机收敛为"只在压缩后"，平时不推）                                                                                                                          |
| 5   | 确认 | 执行侧 `registry.ts:51-64`       | `resolve(name)` 按名直取、不经过滤——§4.1 #8「补执行侧强制」确有必要（现只有声明式 `project(filter)`）                                                                                                                                                                             |
| 6   | 确认 | 冲刷链先例 `loop/service.ts:328` | `enqueueCompact` 即 notice 的现成形状：入队后仅在 `!drainChainAlive && !queuePaused` 才开链——§12.3「冻结只入队」有既有实现可循                                                                                                                                                    |
| 7   | 修订 | §8 父侧镜像的**写入者**          | 原文「父的 approval / ask-user 插件经带 `origin` 的请求落父账本」机制不成立：插件跑在子 harness、只写子账本。改为「转发 broker 经父 `SessionService` 写镜像事件」；补父空闲合成锚 `turn="subagent:<runId>"` / `step=0`（校验见 #3）；补子中断 / 父销毁时镜像行按 `cancelled` 收口 |
| 8   | 补记 | `send()` 直开路径不带 `queueId`  | 现 `send()` 闲时直开走 `startChain(prompt, opts)`，`executeTurn` 的 `queueId` 参数为空。notice 直开必须显式透传 `queueId = notice:<settleId>`（§12.3 已要求「无论冲刷还是插话进场都带」，非新决策，落码别漏）                                                                     |

### 3.9 所有者拍板修订（2026-12-02，v1.3 → v1.4）

所有者提议「和 dsh 一样禁止：子智能体审批 / 提问一律不问、直接拒」，作者复核后同意，v1.4 据此改判。三条理由：①子智能体是提示注入高危上下文（读不可信文件与网页），「不可信上下文不得向用户发起交互」是比「有交互面就问」更干净的不变量——origin 角标只是缓解，ask_user 的问题文本本身就由子上下文构造；②拒派是多数派，且两家最认真的实现（dsh 沙箱免问、CC 后台自动拒）都不让子智能体问；③转发基建（broker / 父账本镜像 / 合成锚 / 取消收口）是批 1 最大新增件，移除后批 1 显著变小变稳。接受的两条代价：ask 模式下实现类子智能体受快照限制（full 模式不受影响；父会话攒的会话级允许照常经快照播种）；`ask_user` 禁后缺事实只能写进报告（作废回报，dsh 同款）。

| #   | 事项                             | v1.4 处置                                                                                                                                                                                                                  |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 改判范围                         | §3.3「按交互面」、§3.4 ask_user「允许转发」两行已改写为现行选择                                                                                                                                                            |
| 2   | 随之失效的旧判（历史记录不改写） | §3.5 #5（允许转发）、§3.6 D-039 行、§3.7 #6（父卡数据源）/ #8（`approval: ask`）/ #18（origin 形状）、§3.8 #7（镜像写入者）自 v1.4 起失效；§3.8 #2 / #3 是本仓代码事实（卡片行驱动、校验允许合成锚），照旧成立但暂无消费者 |
| 3   | §8 重写                          | 快照 + 永不问 + `ask_user` 剔除；转发 broker / 镜像 / 合成锚 / 取消收口全章移除                                                                                                                                            |
| 4   | 工种 frontmatter `approval` 字段 | 移除（「问」不存在后无收窄可谈）；旧文件按未知字段忽略 + 诊断的既有规则兜底                                                                                                                                                |
| 5   | §4.1                             | #2 去掉 origin 载荷加法；#3 改为 approval 插件「永不问」装配选项；#5 去掉 `ApprovalRow` / `QuestionRow` 的 `origin?`；#9 的 D-039 修订方向改写                                                                             |
| 6   | §5.4 `waitingForPermission`      | 删除（永不问 → 恒 false，字段失去意义）                                                                                                                                                                                    |
| 7   | §16 批 1                         | 去「交互转发（origin）」与 UI 角标；其余不动                                                                                                                                                                               |
| 8   | §17                              | 新增挂账「审批 / 提问转发父 UI」，写明回头条件                                                                                                                                                                             |

**回头条件**（两条任一）：①内核沙箱落地后，「拒了重派」摩擦仍真实存在且用户要求；②ask 模式实现类委派的作废回报在真实使用中成为明显痛点。账本只加事件不改旧事件，转发将来加回是**纯增量**（旧子账本的 denied 审计对不受影响）。

### 3.10 活体修订（2026-12-03，真浏览器点击 + 真模型会话炸出六枪）与参考基线拍板

用户真实会话暴露六枪：①连点「打开子会话」永远只剩一个 tab（行 memo 比较器不比 uiState，部件拿冻结旧快照互相顶掉）；②UI 停止按钮双双失灵（并发派发同名覆盖名册 → 幽灵子智能体；停止路由「runId→查名字」404 + 前端 `.catch(() => {})` 吞错）；③主模型派完跑 `sleep 45/60` bash 守夜（wait_agent 收走后换通道守夜，纪律句再次劝不住）；④排队面板出现「子智能体结果待进场」通用占位卡（无四家先例）；⑤并发派发同批三个全领 `agent-1`（查册与登记之间隔着 await）；⑥全访问父会话的孩子 bash 被拒（promptOptions 只读会话级 uiState，「完全访问」没动过开关就不落盘 → 孩子拿 undefined 按 neverAsk 拒）。

| #   | 枪               | 修法（参考出处）                                                                                                                                                                                                                                                                                                                           |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | tab 互顶         | tab 合并挪到宿主门面（`openSubagentTab`）：宿主读**当前** uiState 合并，部件旧快照不参与；tab 键 = childSessionId。**四家同形**：[dsh] 每孩子一个侧栏 tab、[ZCode] 桌面端 app-shell 侧栏页签（`SubagentSessionSidePane`，paneId/tab 键 = childSessionId）、[opencode] 每孩子一条路由、[CC] 单视图按 task id 换内容——按孩子 id 开门无一例外 |
| 2   | 停止失灵         | 双管：服务件加 `interruptByRunId`（停止的钥匙 = 孩子 id，**四家同形**——ZCode `stopTask` 按任务 id 取 AbortController、dsh `interruptByUser(childSessionId)`、opencode 行上停止 `session.interrupt`、CC `kill(taskId)`）；UI 不再吞错，失败当场露在卡/面板上                                                                                |
| 3   | 起名竞态         | 名字分配 + 预留**同步原子**（`reserving` 集：查册 = 名册 ∪ 预留，`book.set` 后 finally 释放）；失败走既有名册回滚                                                                                                                                                                                                                          |
| 4   | sleep 守夜       | **例外取 [ZCode]**（dsh/opencode 只劝、我们模型不听劝）：bash 工具在审批之前拒独立/打头 `sleep N`（N ≥ 25s，[ZCode] validateInput 同形同阈值）；纪律句进 `subagent/guidance` system message（比工具描述硬）                                                                                                                                |
| 5   | 「待进场」占位卡 | **删除**（无四家先例）：[ZCode]/[CC] 排队期通知对用户隐藏（model-only），[dsh]/[opencode] 进场后给带名字的通知行——我们的行卡结算即翻状态、进场后走通知行，告知职责已有人担；notice 不再进排队面板                                                                                                                                          |
| 6   | 孩子权限         | `promptOptions` 口径改为与 composer 同源（会话记忆 ?? 全局默认）：父「完全访问」下放子 activation（审批链本来先判 full 再判 neverAsk）；ask 口径不变（子智能体仍永不问）——dsh 语义（孩子共享父的执行环境）                                                                                                                                 |

**参考基线拍板（2026-12-03）**：子智能体域**主参考 [dsh]**（槽机制/工具契约/结算通知/子会话 tab 本就同源），dsh 没有答案处取有答案的一家并注明——现行例外：sleep 硬闸取 [ZCode]。事实勘误：[ZCode] 桌面端源码在开源仓 `packages/ui`（app-shell 侧栏页签 + `SubagentSessionSidePane`），此前「桌面端不可取证」的说法作废。

---

## 4. 总体形态

**一律后台 job。** 工具调用只负责“启动”，不等待完成：

1. 模型调 `subagent({description, prompt, agent?, name?, model?})`。
2. 服务校验工种、解析模型、分配名字、检查深度/并发；有空槽 → 状态 `running`；满则入 FIFO 队列（状态 `queued`）。两条路都**派发即写 `subagent/start`**（排队卡立即出现）。
3. 启动（直启 = 派发当时；排队项 = 拿到槽位时）→ 宿主 `agentHost.create()` 建子会话目录 + 子 harness → 启动子 loop。**建立推迟到 activation 时刻**（2026-12-05 审查批）：允许快照 / 子账本抬头 / PromptOptions 全落真启动点，「快照点 = activation 起点」名实相符；排队项不再持子目录锁，派发撞车窗（建立期间兄弟结算捡起无句柄排队项）整体消失。fork 的切点在派发时刻冻结进条目。
4. 工具立即返回 `{name, childSessionId, agent, status}`。
5. 子智能体自己跑：模型请求、工具调用、审批（快照外自动拒，永不问）、压缩（自己的窗口）。
6. 结算：写 `subagent/settled`（审计事实，含 `settleId`）；包装报告经 **loop 既有队列**投递（`kind:"notice"` 条目）——父忙 = 插话（下一个 step 边界进场，不打断当前工具），父闲且未冻结 = 开新回合，父冻结 = 只入队；进场时落 `user/message source=subagent-settled`（带 `queueId`）。**只有这一条投递轨道。**
7. UI：父时间线子智能体卡片 + notice 行；点开看子会话完整账本。

`wait_agent` 不参与投递：它只是让当前工具调用挂起，直到 loop 队列里出现**下一 step 边界会进场**的输入或超时；输入照常进场。

**状态机**

```
queued → running → settling → completed        （terminal 转移只发生一次：first-settle-wins）
                          ├→ error
                          ├→ cancelled         （stoppedBy: user | model）
                          └→ interrupted       （stoppedBy: system，重启收口）
completed / error / cancelled / interrupted →（send_message）→ running
```

### 4.1 改动面清单（协议 / 服务加法）

本批对既有协议与服务的全部加法，逐项列出（落码前在 interfaces.md 定稿）：

| #   | 层                 | 加法                                                                                                                                                                                                                                                    |
| --- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | SlotMap            | `subagents`（服务槽，`plugin-subagent` 提供）、`agentHost`（宿主槽，server / SDK runtime 提供）                                                                                                                                                         |
| 2   | 会话事件           | `subagent/start` / `subagent/message` / `subagent/settled` 三变体由 session 包登记为基础变体（非保留域，`compaction/*` 同路）、**不标 `ignorable`**（委托与结算是事实）                                                                                 |
| 3   | approval 插件      | 「永不问」装配选项（子 harness 用）：规则链 + 会话允许快照 + 元数据自动放行走完后**不进 `interaction.ask`**，直接落 `approval/decided{decision:'rejected', reason:'subagent-no-ask'}`（§8；只落 `decided` 一笔，无 `asked` 配对——永不问没有「等人」段） |
| 4   | `LoopService.send` | 选项加 `source?` / `settleId?`；`QUEUED_KINDS` 加 `"notice"`（条目带 `source` / `settleId`）；合成投递不解冻；notice 条目不可 `remove` / `promote`；notice 进场一律落 `queueId`（用户插话不带，D-086 不变）                                             |
| 5   | 行                 | `SubagentRow`、`NoticeRow`                                                                                                                                                                                                                              |
| 6   | 子会话 header      | 复用既有 `parentSession`（fork 已在用），加 `parentToolCallId` 与 `subagent{name, agent, model, depth}` 块                                                                                                                                              |
| 7   | REST / SDK         | §13.3 五端点 + 门面四方法（双形态）；server 删除会话路径先 `disposeTree`                                                                                                                                                                                |
| 8   | 子 harness 工具面  | `ToolsService.project(filter)` 已有声明式过滤；补**执行侧强制**（被剔工具即使被调用也拒）与 agentHost 装配级接入                                                                                                                                        |
| 9   | 既有文档修订       | session.md §2.3 / §2.5（`subagent/*` 路径与 ignorable 例外）、tools-approval.md §3.2 与 D-039（子智能体一律不问：快照外自动拒）、data-directory.md:86（子会话目录形状）                                                                                 |

kernel 包（装配 / 槽位机制）零改动；上表全部是词表与选项的加法，不改既有事件语义。

---

## 5. 工具契约

工具名与 schema 用裸 JSON Schema（D-044）；模型可见描述英文（D-050 第 2 款引擎消息英文），文档用中文说明。

### 5.1 `subagent`

```ts
{
  description: string;   // 必填，3-5 词，UI 标签 + 子会话标题
  prompt: string;        // 必填，任务正文；子智能体看不到本对话，必须自包含
  agent?: string;        // 工种名；缺省 general-purpose
  name?: string;         // 子智能体名；[a-z0-9][a-z0-9-]{0,31}；缺省取父会话全史第一个未用过的 agent-N
  model?: string;        // provider/model；只接受可用 chat 模型；设置 subagent.modelSelection=false 时不出现在 schema
}
```

返回：

```ts
{
  name: string;
  childSessionId: string;
  agent: string;
  status: "queued" | "running";
}
```

模型看到的文本：`started subagent <name>`（queued 时 `queued subagent <name>`）。**不返回最终答案**。名字非法或与父会话里**任何**已有子智能体（含已结算）冲突 → 工具错误；工种不存在 / 深度超限 / 模型不可用 → 工具错误，不建子会话。

`model` 的护栏（取 opencode / dsh 两家）：描述里写明 “NEVER set unless the user explicitly asks for a particular model”；解析顺序 **调用级 > 工种 `model` > 继承父**（opencode 同款）；解析结果记进子会话 header，续聊沿用，**不**从历史 tool call 重新推导。宿主设置 `subagent.modelSelection`（缺省 `true`）置 `false` = dsh 式整体关闭，参数从 schema 消失。

### 5.2 `subagent_fork`

同 schema。区别：子会话带父会话**最后一个 `turn/end` 之前**的已完成轮前缀 + 父的 system prompt 字节；当前 in-flight turn 不带；一个 `turn/end` 都没有就从空开始。前缀只在创建时捕获一次，之后父账本变化不同步。用于“从这段对话继续、但换个角度/工具面”的委派。

### 5.3 `send_message`

```ts
{
  name: string;
  message: string;
}
```

- 运行中：消息以插话身份进子会话 loop 队列，在它下一个 step 边界进场（不打断当前工具）——dsh 工具的默认语义。
- 已结算：从子账本恢复子 Agent，开新一轮（`completed` / `error` / `cancelled` / `interrupted` 都可续；子账本是唯一事实源）。**续聊是一次新 activation，占并发槽**；槽满 → 工具错误（dsh 同款 `delivery-unavailable`）。续聊起点重新做权限快照（§8）。
- 返回 `{ ok: true }`；名字不存在 → 工具错误。

### 5.4 `list_agents`

无参数。**工具输出行裁成 dsh 形**（2026-12-05 审查批；行 = `{name, status, description, activity?}`），排序兑现描述承诺「运行中在前、最新在前」；容量两项照旧：

```ts
{
  running: number;   // 运行中 + 排队
  limit: number;     // 并发上限
  agents: {
    name: string;
    status: string;
    description: string;
    activity?: {                              // 仅运行中；与无进展提醒同一份事实（ZCode TaskOutput(block=false) 同款）
      lastProgressAt: number;                 // 最近一次“新模型请求或工具调用结束”
      runningTools: { tool: string; since: number }[];   // ≤5 条
    };
  }[];
}
```

`report` / `usage` / `childSessionId` 等不出工具输出（dsh 同形：报告已在结算通知里给过，控制工具全按名字寻址）。服务件 `list()`（面板 `GET /subagents` 同源）≤200 条（`SUBAGENT_LIST_MAX` 保险闸，创建时间倒序 = 面板排序用户拍板 2026-12-04），`report` / `truncated` 同样不出列表——报告只在结算通知里，界面零消费，面板 2s 轮询的载荷因此从最胖 200×32KB 瘦到几十 KB。容量两项取自 dsh（“do not spawn more agents when capacity is limited”）；我们有队列，超了不会报错，但模型仍应知道何时该收手。`activity` 取自 ZCode：模型非阻塞地看一眼“它在干什么”，比轮询子账本便宜。上限同 ZCode（在途工具 5 条），并行很多时列表与提醒不会无限变长。

### 5.5 `wait_agent`

```ts
{ timeoutMs?: number }   // 默认 30_000；合法区间 10_000–60_000，越界报错（不钳）
```

- **缺省不注册（2026-12-03 B+A 拍板）**：工具面默认只有五个控制/派发工具，`wait_agent` 由设置 `waitTool: true` 显式开启。理由 = 活体事实：派发描述里的守夜纪律句（下一条）是软指引，GLM-5.3-Flash 连传 `timeoutMs: 300000` 守着等 2–5 分钟（2026-12-03 用户会话账本，三次 wait 全 300000）。ZCode 的先例是直接把阻塞等（`TaskOutput(block=true)`）标废弃、只留「派完收工、结果通知开新回合」——没有这个工具，模型就只能走那条路。开了也**硬钳 60s 上限**（原来是 1h）：劝不住就机械拦。
- 语义 = **让出回合直到有输入**：loop 队列里出现任何**下一 step 边界会进场**的条目（用户插话、`kind:"notice"` 的子智能体通知、其他插话身份的输入）即返回 `{ timedOut: false }`；到时仍无 → `{ timedOut: true }`。
- **普通排队消息在等待期间升格为插话**（2026-12-03 修，对齐 dsh `wait_agent` 描述的 “including user steering”）：用户中途发话（Enter 排队）必须能叫醒等待，升格后下一个 step 边界真进场；不升格它只躺到回合末，等待被同一条目反复叫醒 = 刷循环——升格就是原防的解法（dsh 的 ReportedInput 守卫是另一条路）。`kind:"compact"` 意图仍不算。
- **不消费输入、不回报告、不压通知**：输入照常在 step 边界进场，报告永远走 notice。进场发生在下一次模型请求之前，所以下一次 `wait_agent` 不会再看到同一条输入（dsh 的 ReportedInput 守卫在我们的 step 边界模型下天然成立）。
- 工具描述照 dsh 口径：“只剩等结果时请直接结束回合，下一个结果会开新回合；本工具给必须留在本轮内的场合用”。派发工具的收尾指引同款（“派完继续干不依赖结果的活或直接结束回合，别 sleep/轮询”——dsh `tool-subagent/src/index.ts:224` 原句形状；2026-12-03 补，原文只有并行派发一句，模型在活体里连排 wait 守 3–5 分钟）。

### 5.6 `interrupt_agent`

```ts
{
  name: string;
}
```

- 运行中：中止子 loop，写 `subagent/settled status=cancelled stoppedBy=model`，释放槽位；与自然结算竞态时 first-settle-wins。
- 排队中：从队列移除，写 `status=cancelled`，不占槽。
- 已结算：no-op（返回 `{ ok: true }`）。
- 立即返回，不等子智能体真的停下（dsh 同款）。
- **UI 停止按 runId 直达（2026-12-03 二修）**：服务件 `interruptByRunId(runId)` 是停止按钮的唯一正道——「runId→查名字名册→按名字停」的绕路在名册同名覆盖下 404 且曾被前端静默吞掉（§3.10 #2）。停止失败在卡/面板当场露错，不再吞。

### 5.7 工具描述、指引与工种列表

- 六个工具的 `description` 是**静态文本**；工种列表作为模型专用注记写进父会话账本：**追加式 `user/message`（`source="subagent-agents"`，投影不产行）**：`- name: description (tools: …)`。四家三种做法——CC / ZCode 走 attachment（CC 注释原文：保 tools-block 缓存不被每次 agent 加载打爆）、opencode 拼进工具描述、dsh 用 schema enum；我们取与 attachment 同效的账本内注记。**2026-12-13 缓存修正**：原实现是 `system/message key=subagent/agents`，旧文写的"列表变化只追加不改前缀"是错的——`system` 块被适配器并进 `instructions`（请求第 0 位），追加一条也等于在指令串里插内容，其后全部重算；改成 append-only user 消息后前缀只增不改。
- **派发指引**是另一条同类注记（`source="subagent-guidance"`，含运行时数值所以不能进静态描述），内容变化时追加一条新的（声明取代旧条）。五段照 dsh / ZCode 原文改写：①"相互独立的任务放在**同一条消息**里一起派发，它们并发运行"；②"派完后**别 sleep 别轮询**（前台 `sleep` ≥ 25s 已被硬闸拒绝）——继续干不依赖结果的活或直接结束回合，每份最终报告以 notice 到场并自动开新回合"（2026-12-03 补：纪律只放工具描述劝不住，活体两连败后挪进模型视野并配 bash 硬闸，§3.10 #4）；③"**收齐子智能体结果再给用户最终答复**"（dsh `tool-subagent/src/index.ts:224` 原句；2026-12-05 审查批补缺）；④"并发上限 N；接近上限时别再派，等现有子智能体结束"；⑤"子智能体**共享父的工作目录、没有冲突检测**——并行的 shell / 格式化器 / 脚本会互相覆盖改动，要显式协调；集成者必须自己 review 最终 diff 并跑相关测试"。
- `description` 参数的描述补 dsh 原句 “Use the language of the user's current request.”（2026-12-05 审查批补缺）；子智能体前导补自动送达句（§7.3）。
- 工种列表在会话挂载时发现一次（指纹变化 = 重装配 = 重发现）；被父规则拒绝派发的工种不进列表（opencode 同款，依赖工具级参数规则，挂账 §17）。
- 工具元数据：六个工具都 `isConcurrencySafe: true`（同一 assistant 消息可并行调用；派发本身不弹审批——CC 默认同；opencode / ZCode 可按工种 deny rule，挂账 §17）。`readOnly` / `destructive` / `needsApproval` 字段未落（权限检查下沉到子智能体的工具，派发过 `isConcurrencySafe` 自动放行）。

---

## 6. 工种定义（`agents/<名>.md`）

### 6.1 位置与优先级

| 来源         | 位置                           | 名字                          |
| ------------ | ------------------------------ | ----------------------------- |
| 项目独立定义 | `<cwd>/.henira/agents/<名>.md` | 裸名                          |
| 项目插件     | `<plugin>/agents/<名>.md`      | `pluginId:name`               |
| 用户独立定义 | `~/.henira/agents/<名>.md`     | 裸名                          |
| 用户插件     | `<plugin>/agents/<名>.md`      | `pluginId:name`               |
| 官方内置     | 编译进 `plugin-subagent`       | `general-purpose` / `explore` |

优先级按上表从高到低；同名裸名后者覆盖前者，用户/项目定义可同名覆盖内置（与 plugins.md §7.1、ZCode 同口径）。插件工种一律 `pluginId:name`，不做裸名别名——避免插件覆盖用户/项目工种。只扫目录根层 `.md`，不递归（CC 同；opencode 递归）。

### 6.2 frontmatter

```yaml
---
name: reviewer # 必填；裸名或 pluginId:name
description: Reviews code changes for bugs # 必填；模型选择的唯一依据
tools: [read, grep, glob] # 可选；缺省 * = 全部；[] = 无工具
disallowedTools: [write, edit] # 可选；先 allow 后 deny，deny 胜
model: inherit # 可选；inherit（缺省）或 provider/model
maxTurns: 20 # 可选；缺省不设上限（D-045）
skills: [] # 可选；工种级技能白名单（skills.md §7 定稿，D-101）——缺省不裁剪；声明（含 []）= 子会话技能面 = 清单（裁剪版目录注入 + skill 工具清单外拒绝；过滤后空清单不注入，强制位仍在）
mcpServers: [] # 可选；当前按未知字段忽略 + 诊断（子智能体 MCP 工具面方案落定后转正）
---
正文 = 工种系统提示词。
```

- `name` 缺省用文件名去 `.md`；`description` 缺失 → **跳过该文件 + 诊断**，不产代理（opencode / CC 同）。
- `tools` / `disallowedTools` 接受数组或逗号/空格分隔字符串；`*` 只在 `tools` 里表示全部；`disallowedTools` 始终生效。
- `model: inherit` 用父会话当前模型；`provider/model` 只接受可用 chat 模型，解析失败直接报错（不静默回退父模型）。
- ~~`approval`~~：v1.4 移除——子智能体永不问（§8 / §3.9）后「问不问」无从收窄；旧文件里出现该字段按未知字段忽略 + 诊断。
- `maxTurns` 为正整数；达到后子智能体被要求以文本收尾，不再调工具。
- `skills`：**已转正**（2026-12-15 定稿，skills.md §7）——数组或逗号/空格分隔字符串（tools 同款双形态）；缺省 = 不裁剪（子会话不新增注入目录、skill 工具不裁）；声明 = 子会话技能面 = 清单（裁剪版目录注入 + 工具执行校验，强制位不依赖注入在场）；非法类型（非数组非字符串）诊断忽略。数组内非字符串项剔除不诊断（tools 同款），剔至空 = 空白名单（全拒）。批 1 曾只做「字段识别」（2026-12-05 审查核码更正：`agents.ts` 只认 `name / description / tools / disallowedTools / model / maxTurns`——此前写「解析保存、不激活」与码不符）。
- `mcpServers` 当前**按未知字段忽略 + 诊断**；子智能体 MCP 工具面方案落定后转正。
- `memory` / `hooks` / `color` / `isolation` / `background` 不进 v1；留 frontmatter 扩展位，未知字段忽略并诊断（不拖垮整份定义）。

### 6.3 内置工种

- `general-purpose`：`tools: ["*"]`（仍剔除子智能体控制工具与 plan 工具），`model: inherit`，无 maxTurns。
- `explore`：只读搜索工种——`read / grep / glob / web_fetch / web_search`，不写文件、不跑 shell；`model: inherit`；系统提示要求“只报告发现，不改东西”（ZCode 的教训：内置 Explore 曾固定 yolo，提示注入后可经 Bash 逃逸——我们的 explore 连 shell 都不给，v1.4 起子智能体一律不问）。

### 6.4 提权闸：一律只能收紧

对**所有来源**的工种（用户 / 项目 / 插件一视同仁）：

- `tools` 只能是父工具面的子集；声明父没有的工具 → 剔除 + 告警。
- `disallowedTools` 照常生效。
- `approval` 字段已随 v1.4 移除（子智能体永不问，§8）；旧文件出现按未知字段处理。
- `model` 只能 `inherit` 或可用模型；不能绕过凭据/审批链。
- ~~`mcpServers` 只能引用父会话已声明的 server 名~~（字段当前按未知忽略，§6.2；转正时此闸随方案一起落）。

（四家比我们松：ZCode 用户级可放宽、项目级 `permissionMode` 整个忽略、插件 restrict-only；CC 插件忽略 `permissionMode/hooks/mcpServers`，用户级可设；opencode 每工种完整 `permissions` 规则集。我们取最严一档，P9。）

---

## 7. 运行时

### 7.1 宿主能力缝 `agentHost`（本批新增）

子智能体插件不直接装配 harness（装配权属宿主，D-016）。宿主（server / SDK runtime）提供 `agentHost` 服务：

```ts
interface AgentHostService {
  create(input: {
    parentSessionId: string;
    parentToolCallId: string;
    name: string;
    agent: string;
    description: string;
    cwd: string;
    systemPrompt: string;
    model?: { provider: string; id: string }; // 缺省继承父
    tools?: { allow?: string[]; deny?: string[] };
    maxTurns?: number;
    forkAtSeq?: number; // fork provider
  }): Promise<ChildAgentHandle>;
}

interface ChildAgentHandle {
  readonly sessionId: string;
  readonly directory: string;
  run(prompt: string, options?: PromptOptions, signal?: AbortSignal): Promise<ChildSettlement>;
  send(message: string): Promise<void>;
  interrupt(reason: "user" | "model" | "system"): Promise<void>;
  dispose(): Promise<void>;
}

interface ChildSettlement {
  status: "completed" | "error" | "cancelled" | "interrupted";
  stoppedBy?: "user" | "model" | "system";
  report: string; // 最后一条非空 assistant 文本
  usage: TokenUsage;
  toolUseCount: number;
  durationMs: number;
  error?: string;
  truncated?: boolean;
}
```

- `agentHost` 由宿主提供，进 `SlotMap`；第三方宿主同权可实现（P8，无特权路径）。
- 宿主负责：建子会话目录（`subagents/<runId>/`）/账本、装配同一官方 preset（settings.plugins 过滤，**不装** `plugin-subagent-tools`——子 harness 里没有注册面就是深度 1 的结构锁）、裁剪工具面、按「永不问」装配子 harness 的 approval（§8；`interaction` 槽不接父）、注入系统提示、跑子 loop、写子账本。
- **工具面裁剪已落码**（2026-12-05 审查核码更正）：装配级 = `agentHost.create` 的 `tools.allow` 白名单（宿主装配细节，不动 kernel）；执行侧 = 注册白名单外工具被强行调用按 unknown tool 拒（`plugins/tools/src/registry.ts`）。
- 插件负责：工种解析、名字分配、并发/深度、队列、结算通知、`subagent/*` 事件、父 UI 投影数据。

### 7.2 子会话 header

```ts
interface SubagentSessionHeader extends SessionHeader {
  // parentSession 复用既有字段（fork 会话已在用）
  parentToolCallId: string; // 派发它的 tool/call
  subagent: {
    name: string;
    agent: string;
    model: string; // 解析后的 provider/model；续聊沿用
    depth: 1;
    skills?: string[]; // 工种技能白名单（skills.md §7）：在场 = 裁剪版目录注入 + skill 工具校验；续聊沿用
  };
}
```

子会话账本与父账本同一 `session.v1.jsonl` 事件格式；`seq` 从 1 开始，独立编号。header 未知字段穿透（reader 只校验 `version`），扩展字段不需要迁移。

### 7.3 新上下文 vs fork

- **spawn**：子会话从空历史开始，只落：
  - `system/message key=subagent/preamble`：你是被派发的子智能体、不能派子智能体、完成后交报告、cwd 规则、审批被拒（快照外一律拒）不要重试、缺事实把问题写进报告；**最终答复自动送达父会话、父看不到你的完整过程**（dsh withResultDeliveryGuidance 原句口径，2026-12-05 审查批补）。
  - `system/message key=subagent/role`：工种正文（为空则用内置默认 prompt）。
  - `user/message source=subagent-task`：`You are a subagent spawned by another session.` + 本次 `prompt`（opencode 同款首句）。
  - 再按常规 loop 装配环境/项目说明。
- **fork**：子账本种子 = 父账本最后一个 `turn/end` 之前的已完成轮前缀（无 `turn/end` 则从空开始）+ 子智能体 preamble + 工种正文 + 本次任务消息。**前缀剥父域三 key**（`subagent/guidance` / `subagent/agents` / `subagents/state`——父会话的派发记忆，子会话挂载会自己写新的；带着旧的进场子智能体会「看到」父域上下文，2026-12-05 审查批修，活体实锚）。切点在派发时刻冻结（建立推迟后不能再取启动时账本）；前缀只捕获一次（dsh 同款）。
- **不复制父的 agent-local 工具限制 / prompt section**；子智能体只从工种定义 + preset 获得工具面（dsh spawn 同款；dsh 的 fork 子继承父 preset 组合，我们 fork 也走工种定义）。

### 7.4 cwd / 工具面 / 模型 / 上限

- cwd：派发时父会话的 workingDirectory；子会话之后有自己的目录值，父后续变化不影响。
- 工具面：父官方工具全集 − `subagent` / `subagent_fork` / `send_message` / `list_agents` / `wait_agent` / `interrupt_agent` / plan 工具 / **`ask_user`**（v1.4 剔除，CC 全体子智能体禁用表同款；缺事实写进报告，§8）；再按工种 `tools` / `disallowedTools` 裁剪。深度 1 由“工具面里没有 subagent”结构性保证（ZCode / CC 同款）。
- 模型：调用级 `model` > 工种 `model` > 继承父。
- maxTurns：工种可选；达到后子 loop 以文本收尾，不再调工具。
- 压缩：子会话有自己的上下文窗口与 `plugin-compaction`；父会话不受影响。
- usage：全部记在子会话 `step/end`；父会话不吸收；结算回传一份汇总。

### 7.5 父压缩时的子智能体快照

长会话里父会话压缩后，派生历史被摘要替换，模型会对在跑的子智能体失忆。处理（2026-12-13 收敛，对齐 [dsh]「完成时推、平时可查」）：**只在每次父压缩完成后写一条** `user/message source="subagent-state"`（append-only；投影白名单外 → 不产行、只进模型历史），内容 = 运行中优先 + 最近已结算 ≤20 条，每条 `name / agent / description（≤120 字符）/ childSessionId / status`，首行声明"取代此前的子智能体快照"。

**平时（派发 / 结算）不再推运行态**——模型靠 `list_agents` 查（[dsh] `tool-subagent-control/src/list-agents.ts:44-56` 同形，我们多给 `activity`），靠结算通知里的 `stillRunning` 知道还剩谁。**写入钩子是 `compaction/applied`（serial）**，不是 `compaction/active{active:false}`——后者在「历史不足被跳过」时也发（2026-12-14 活体实锚：27K 会话压缩被跳过，快照照写了一条），跳过/失败时不需要补快照。**为什么只在压缩后写**：替换区间已改写历史，缓存本来就要重算，这一次写入免费；而每次派发/结算都写会让历史累积快照，且是下面两个坑的来源。

**当天踩过的两个坑（留档）**：①原实现用 `system/message` 同名 key 覆盖，每次派发/结算都让指令前缀在中间变化，实测单次 `349,248 → 0`、40 份账本累计 117 万 token 重算；②改成 append-only `user/message` 后，派发/结算发生在 `subagent` 工具执行期间，当场追加会夹在 `tool/call` 与 `tool/result` 之间，派生历史破坏工具配对、provider 400「Tool result is missing for tool call」——故注记先排队，等下一个 `loop/pre-step`（步边界）再落账（`session.md` §4「落账时机」）。

**与 dsh 的唯一差异**：dsh 压缩后不补快照（纯拉取），我们补一条——因为本仓缓存规则允许这次免费写入，dsh 没有等价机制。判据随之改：不再要求"任何时候都知道谁在跑"，只要求"压缩后自愈 + 平时可查"。

---

## 8. 审批与提问

**原则：子智能体永不问（v1.4 所有者拍板，dsh / CC 同派，改判记录见 §3.9）。**

子智能体是提示注入高危上下文（读不可信文件与网页），不允许它向用户发起任何交互：审批不弹卡、`ask_user` 不进工具面。四家 2:2 里取「禁」派——dsh 固定 `never`（沙箱内无事可问）、CC 后台自动拒（理由原文 "can't show UI"）；ZCode / opencode 的转发父 UI 形态曾按「按交互面」设计（v1.2–v1.3），v1.4 改判：我们的 Web UI 虽常在，但「不可信上下文不得向用户发起交互」是比「有交互面就问」更干净的不变量，且省掉整套转发基建（v1.3 §8 的 broker / 父账本镜像 / 合成锚 / 取消收口全部移除）。转发父 UI 挪挂账（§17），回头条件见彼处。

**权限语义：每次 activation 起点做一次快照，activation 内恒定；快照之内放行，快照之外一律拒、永不问**（dsh "capture synchronously before the child start's first await" 与委托策略快照同款；快照就是我们没有沙箱之前的「规则沙箱」，沙箱落地后与 dsh `never` 完全对齐）。快照内容：

1. **PromptOptions**：`permissionMode` = 父会话当前记忆（`ask` / `full`；工种不再有 `approval` 字段——「问」已不存在，收窄无从谈起）、`modelId` / `reasoningEffort`（解析后的模型 + 父的思考档）。随子智能体每次 `run()` 携带，`turn/start` 落子账本（D-080 的按次权威，不改审批链）。父 `full` → 子走 full 的自动放行链（**实现类子智能体照常干活**）；父 `ask` → 自动放行链照常（readOnly / concurrencySafe / 规则命中 / 凭据策略），**边界上不问、直接拒**。
2. **父会话级允许规则**：父账本里仍生效的 `approval/decided{scope:'session', rule}`（扣除 `approval/revoked`）在子审批状态里**种入一份副本**，并以 `source:'delegation'` 的 `approval/decided` 事件落子账本——子账本单看即可重建“它被授予过什么”。项目 / 全局规则文件与凭据硬拒是策略源，照常活读；父后来再点“本会话允许”**不影响**在跑的子智能体，只影响下一次 activation（`send_message` 续聊时重新快照、追加新事件，新策略胜旧快照）。

**子 harness 装配（取代 v1.3 的转发 broker）**：

- approval 插件照常跑在子侧，但以「永不问」装配（§4.1 #3）：规则链 + 会话允许快照 + 元数据自动放行走完之后，**不进 `interaction.ask`，直接落 `approval/decided{decision:'rejected', reason:'subagent-no-ask'}`**——子账本只有 `decided` 一笔，**无 `asked` 配对**（永不问没有「等人」段；2026-12-05 审查核码更正）。
- `ask_user` 从子工具面**结构性剔除**（CC 全体子智能体禁用表同款，比留着运行时报错干净）；缺事实 → 子智能体把问题写进报告，用户看了再决定重派（dsh 同款「作废回报」成本，v1.4 接受）。
- 子 harness 不接父 `InteractionService`：无跨会话交互、无父账本镜像事件；父 UI **不出**子智能体的审批卡 / 提问卡。

**被拒的行为**：子智能体系统提示明确「审批被拒（快照外）不要重试，把限制写进报告」；父看到的是子智能体报告里的说明，不是原始审批卡（§11 被拒）。

**D-039 修订**：tools-approval.md §3.2 现文“前台会问 / 后台永不问”改为“交互面按会话算；子智能体一律不问，快照外自动拒”；“两种都继承父会话规则”补上快照机制；落码时同步改 D-039 条目（留修订痕）。

---

## 9. 取消与停止

| 动作               | 行为                                                                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 父回合 Esc / abort | **不杀**已 accepted 的子智能体（运行中与排队中都算 accepted）；只中止父 loop 当前 await。`wait_agent` 被取消只是“不等了”                                                                                 |
| `interrupt_agent`  | 中止子 loop；写 `subagent/settled status=cancelled stoppedBy=model`；释放槽位；父收到 notice                                                                                                             |
| UI 停止按钮        | 同 `interrupt_agent`，`stoppedBy=user`；逐卡独立停止（停止入口三处：卡片动作排 / 面板卡 / 子会话视图）。「还有 N 个在跑、是否级联一并停」提示**挂账不落**（interfaces.md #8 用户销案：级联提示挂后续批） |
| 删除父会话         | server 删除路径先 `subagents.disposeTree(sessionId)`（interrupt 运行中的、等子 harness 收尾）再删整棵目录（§13.3）                                                                                       |
| 宿主 shutdown      | 运行中的子智能体写 `interrupted`（`stoppedBy=system`），不自动续跑；重启后可 `send_message` 续，UI 明示可续                                                                                              |
| 子智能体卡死       | 不做墙钟超时；后台无进展提醒 15min 起翻倍（30/60/…，上限 4h），**提醒发给父模型 + UI**，只提醒不杀（ZCode 同款，含文案口径）                                                                             |

**取消不杀**是四家的共同选择：子智能体一旦 accepted 就是独立 job；要停就显式停。

**Esc 之后的结算后果（必须让用户知道）**：父回合被 Esc 时子智能体照跑；它结算后的 notice 按 loop 既有规则投递——

- Esc 时队列非空（notice 或用户消息已在队里）→ 队列进入「中断冻结」（D-045 / 2026-11-20 中断冻结语义），UI 出暂停横幅，用户点恢复才开回合；**之后到的 notice 只入队、不解冻**（合成投递不走 `send()` 的“用户主动发新消息 = 重新上路”语义，否则会把用户排队的真消息一并自动开跑）。
- Esc 时队列空、notice 之后才到 → 父闲且未冻结，直接开新回合——父代理会在用户按下 Esc 之后**自发**汇报子智能体结果。这与 dsh / opencode / ZCode 一致（“下一个结果开新回合”），也是“取消不杀”的直接推论；想连子智能体一起停，用 UI 停止 / `interrupt_agent`。

无进展提醒（第二批）的模型可见文案照 ZCode：说明“这是状态报告不是失败；测试/构建/轮询本就跑这么久；合预期就什么都不做并结束回合；只有确有卡死理由（如在等永远不来的输入）才用 `interrupt_agent` 停它”。“无进展”定义 = 没有新的模型请求、也没有工具调用结束。

---

## 10. 并发、深度、超时

- **并发上限 8**（per 父会话树；root 不占槽；运行中 + 排队中计入）。
- **FIFO 队列**：满 8 时新派发进队（状态 `queued`），有空槽按序启动；队列上限 32，超了工具报错（明确文案）。四家无队列（dsh 满即报错、opencode 无上限）；队列是我们把 dsh 文案里的“等现有子智能体结束”自动化，属加法（§3.4 末）；指引里保留 dsh 的“接近上限别再派”劝退，免得队列反而鼓励超发。
- **排队项存活**：父回合取消后 queued 项照常等待启动（accepted 即 job）；要撤用 `interrupt_agent` / UI 停止。
- **深度 1**：子智能体工具面没有 `subagent`/`subagent_fork`；即使工种 `tools: ["*"]` 也补不回来。
- **无墙钟超时**：不设总超时；`wait_agent` 有 30s 默认等待窗；后台无进展提醒只提醒。
- **重启**：运行中 → `interrupted`；排队中 → 丢弃并通知父（不自动重排）。

---

## 11. 结果、usage、错误

- **报告**：子智能体本次 activation 的最后一条非空 assistant 文本；最后一步只有 tool_use 时向前找最近一条有文本的 assistant；**全空 → 空串**（2026-12-15 修复批，清单 #1——旧口径「空报告落固定文案 `Subagent completed without a text response.`」作废：合成句混进 `subagent/settled` 的 `report` 字段后账实不符，下游无法区分「真没说」与「说了这句」，且硬编码英文句绕过 locale 闸。「没有报告」由 `status` / `stoppedBy` 表达，通知路的 `It left no closing message.` 句形不变；12/5 活体实锚：被停无文本子代理的 settled 里 `status:"cancelled"` 配 `report:"Subagent completed without a text response."`）。
- **限长**：默认 32K 字符（可配）；超出按 **Unicode 码点**截断（不切代理对）+ `truncated: true` + 指向子账本完整记录。父账本只存截断后的文本；完整文本在子账本。
- **usage**：子会话 `step/end` 汇总 `{inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens}`；结算带 `toolUseCount` / `durationMs`。父 UI 可汇总 family usage；父 token 预算不吸收。
- **错误**：子 loop 失败 → `status:error` + `error` 文本 + 已产生的部分报告；启动失败（工种不存在、深度超限、模型不可用）→ 工具错误，不建子会话。
- **被拒**：审批拒绝记录在子账本（只有 `decided` 一笔、无 `asked` 配对，永不问自动拒，§8）；子智能体报告里说明限制；父看到的是子智能体的说明，不是原始审批卡。
- **通知载荷**：`user/message source=subagent-settled`，正文为 **dsh 句形**（2026-12-05 审查批改；主参考拍板，dsh `continuation-messages.ts:106-176` 原句口径）：

  ```text
  Background subagent agent-1 finished and will do no further work unless you send it more.
  Its closing message:
  <报告原文>

  Still running in this session: agent-2 (描述), agent-3 (描述). Their reports will arrive as separate notices.
  ```

  - 总结句按状态：completed → `finished and will do no further work unless you send it more.`；error → `failed before it finished.`；cancelled / interrupted → `was stopped before it finished.`；未知态 → `ended abnormally (<status>).`。
  - 空报告（空串或固定空文案）→ `It left no closing message.`。
  - **`<subagent-result>` XML 壳退役**（那是 ZCode/opencode 形，与主参考不一致又未登记例外）：XML 转义、`stopped-by`、`tool-use-id` 属性随之弃——名字即关联键（派发工具回执给的就是它，dsh 同），谁停的在登记簿与界面明说，不进模型正文。
  - `still-running` 尾块保留但改纯文本句式——等纪律有真值（模型知道还有谁在跑就不空等）；dsh 无此块，登记为差异（§差异登记）。
  - 模型明确知道这是子智能体结果，不是用户发言；`source` 让投影器出 `NoticeRow` 而不是用户气泡（父时间线把 settled 通知并进派发卡，不再单独画行；队列条目仍保留）。

---

## 12. 落账、目录与恢复

### 12.1 父账本事件

| 事件                                   | 载荷                                                                                                                 | 用途                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `subagent/start`                       | `{ name, childSessionId, agent, model, description, callId, depth, fork }`                                           | 卡片创建 / 审计                            |
| `subagent/message`                     | `{ name, text }`                                                                                                     | `send_message` 审计（父→子）               |
| `subagent/stall`                       | `{ settleId, name, childSessionId, idleMs, text }`                                                                   | 无进展提醒（批 2；只提醒不杀）             |
| `subagent/settled`                     | `{ settleId, name, childSessionId, runId, status, stoppedBy?, usage, toolUseCount, durationMs, truncated?, error? }` | 结算 / 卡片收口 / 对账键                   |
| `user/message source=subagent-settled` | 包装后的报告（进场时落，带 `queueId` = 通知条目 id）                                                                 | 模型可见通知（UI 侧 settled 通知并进卡片） |

- `settleId` = `<runId>#<activation 序号>`，确定性、全局唯一；通知条目 id = `notice:<settleId>`。无进展提醒的 settleId = `<runId>#stall#<n>`（同样派生 NoticeRow 行号，不产生 `subagent/settled`）。
- `subagent/*` 四变体由 session 包登记为基础变体（`compaction/*` 同路：非保留域前缀、session 包注册），**不标 `ignorable`**——委托、结算与提醒是事实；这样停用插件后旧会话照常可读、投影器（在 protocol）照常画卡片。落码时修订 session.md §2.3（`subagent/*` 归属）与 §2.5（“`compaction/*` 唯一例外”改为两例）。
- `user/message` 是正常投递（`source` 开放词表）；队列状态不进事件账本（P9-1，与用户排队消息同口径）。

### 12.2 目录

```
sessions/<parentSessionId>/
├─ session.v1.jsonl
├─ queue.json / ui-state.json / artifacts/ …     # 父会话自己的
└─ subagents/
   └─ <runId>/                                   # 一目录一子会话（SessionStore 按目录取单写者锁）
      ├─ session.v1.jsonl                        # 子账本，与父同一事件格式；header 带 parentSession / parentToolCallId / subagent
      ├─ meta.json                               # 状态 / 工种 / 模型 / usage / 起止时间 / settleId（原子重写）
      └─ queue.json …                            # 子会话 loop 自己的队列（send_message 插话用）
```

- `runId` = 子会话 id（`s-<slug>-<hex>` 或 UUID）；一个子会话一个目录；`send_message` 续聊复用同一子账本，追加新 turn，meta 记最新状态。
- 顶层会话扫描只看 `sessions/<id>` 一层，`subagents/<runId>/` 在两层之下，不会被当成独立会话扫出来；子智能体**不**进顶层会话列表，只从父会话卡片/子智能体面板进入。
- 路径一律相对父会话目录；删父会话 = 删整棵（先 `disposeTree`，§9）。
- **fork 父会话**（既有 `forkSession` 整目录复制 + 账本按前缀重写）要补三条：①只复制 `subagent/start` 落在切点**之前**的子智能体（切点之后的在新父账本里没有委托记录，会成孤儿）；②现有复制过滤按文件名跳过所有 `session.v1.jsonl`，嵌套的子账本要**显式放行**，否则只复制了 meta 没复制账本；③复制出来的子账本 header 的 `parentSession` 改写为新父 id（否则新父的子智能体面板按 `parentSession` 查不到；`parentToolCallId` 对切点前的子智能体在新父账本里同样有效）。`queue.json` 里的 notice 条目按被复制的子智能体过滤。复制出来的子智能体都是已结算副本，`send_message` 可在新父下续。

### 12.3 恢复

- **懒恢复**：会话挂载（#attach）时按父账本 `subagent/start` + `subagent/settled` 重建名册（P1 对偶，meta.json 只是随写快照），不做启动全扫。未收口条目调 `reconcile()`：读子账本取真终态（有终局 `turn/end` → completed/error；死在回合中途 → `interrupted stoppedBy=system`）；endedAt 取**子账本最后一次活动时刻**（恢复时刻是宿主的话不是孩子的话——面板时长才不会把「死亡→重启」空洞算进去，2026-12-05 审查批）。另有 **callId 级孤儿审计**（同名合并的历史债兜底：有 start 无 settled 的 callId 逐个补真终态结算，差集幂等）。不自动续跑。
- **first-settle-wins**：状态机到 terminal 只转移一次；`interrupt_agent` / UI 停止 / 自然结算 / 重启收口并发时，后到者 no-op，不会出现双 `subagent/settled` 或双 NoticeRow。
- `send_message` 到已结算子智能体：读子账本 + meta，恢复子 Agent，追加新 turn；这是跨重启续聊的唯一路径。
- **通知不丢且不重**：`subagent/settled` 落父账本 → 包装报告经 `loop.send(text, { steer: true, source: "subagent-settled", settleId, …PromptOptions })` 投递（忙时入 `queue.json`、闲时未冻结直接开回合、冻结时只入队）→ 进场时落 `user/message`（带 `queueId = notice:<settleId>`，**无论冲刷还是插话进场都带**——这是对账键）。崩溃窗口（已写 settled、未入队 / 已入队、未进场）由挂载时对账闭合：对每个已结算的 `settleId`，若父账本没有对应 `queueId` 的 `user/message` **且** `queue.json` 里没有同 id 条目，才补入队。通知条目带 PromptOptions（父会话当前的模型 / 思考档 / 权限档记忆，与输入框提交同源），开的回合不会兜底回 ask 或回落默认模型。父离线时通知仍在队列/账本/投影里，下次打开可见；重连不靠内存队列。
- `wait_agent` 的等待是进程内态；重启后等待丢失，但结算通知仍在。

---

## 13. 投影与界面

### 13.1 新增行类型（协议加法）

```ts
interface SubagentRow {
  kind: "subagent";
  rowId: RowId; // s:{turn}:{callId}
  rowSeq: number;
  turn: string;
  step: number;
  callId: string;
  name: string;
  agent: string;
  description: string;
  childSessionId: string;
  status: "queued" | "running" | "completed" | "error" | "cancelled" | "interrupted";
  stoppedBy?: "user" | "model" | "system";
  usage?: TokenUsage;
  durationMs?: number;
  report?: string; // 截断后的报告（notice 与卡片共用）
  truncated?: boolean;
}

interface NoticeRow {
  kind: "notice";
  rowId: RowId; // n:{settleId}
  rowSeq: number;
  source: "subagent-settled" | "subagent-stall";
  name: string;
  childSessionId: string;
  status: SubagentRow["status"];
  text: string; // 包装后的报告（settled）/ 提醒文本（stall）
  usage?: TokenUsage;
}
```

- `SubagentRow` 由 `subagent/start` 生成、`subagent/settled` 收口（与 `QuestionRow` 由 `question/asked` 生成同构）；`subagent` / `subagent_fork` 的 `tool/call` **照常生成 `ToolRow`**（投影器没有按工具名换行型的分支，不新增这种分支），UI 把这条工具行折叠进子智能体卡片（落码时定呈现）。`tool/result`（启动回执）照常成 tool-result 块——每个 tool_use 都有配对的 tool_result。
- `subagent/settled` → `NoticeRow`（每次结算一行，first-settle-wins 保证不重复）；`SubagentRow` 同步收口。
- 投影器对 `user/message source=subagent-settled` **不**生成 `UserRow`（`projection.ts` 对 `source === "compaction"` 的跳过是现成先例）；`NoticeRow` 只由 `subagent/settled` 生成一次，user/message 只进 `deriveMessages`——一条通知只出现一行。
- `deriveMessages` 读的是账本事件不是行：`user/message source=subagent-settled` 进模型历史成一条 user-role synthetic 消息；`NoticeRow` 只供 UI；`SubagentRow` 不进模型历史。
- 子智能体的审批拒绝对只落**子账本**（§8 永不问）；父账本没有子智能体的交互事件，父投影器不出子智能体的 `ApprovalRow` / `QuestionRow`。
- `Row` 联合扩两项；`interfaces.md` 行词表随落码更新；服务端投影器与 web-ui store 同批。

### 13.2 UI（2026-12-05 按现行形状重写；十三/十四修拍板见 interfaces.md #29/#31）

- **派发卡**：时间线里的子智能体卡 = 派发工具行的展开体（`ToolRowChrome` 折面 + 收据**一行一词**：状态 → 子会话 → 任务名称 → 耗时 → 代号 → 工种 → 用量 → 失败信息；状态行只记最新一笔，优先级 停止者词 > 出错 > 终态词 > 运行中已启动）+ 动作排（⏹ 停止 / 👁 打开子会话）+ 任务内容展开体。卡随回合「已工作 X 秒」折叠体收放；`interrupted` 明示“已中断 · 在侧边栏打开可续”（不是死端）。收据形状与行序均为用户逐字拍板（interfaces #29）。
- **子智能体面板**：右栏常驻 tab；行 = **派发卡本卡**（十四修拍板「直接复用，一套代码一套样式」：抽卡核 `SubagentDispatchCardBody`，时间线/面板各配薄适配器；`persistKey` 挂 `:panel:` 命名空间防折叠记忆互串；面板数据不带 prompt → 任务内容节自动缺席）。2s 轮询 `GET /subagents`（瘦身后几十 KB，登记差异：dsh 是投影推送），每页 20 条 + 「加载更多」，容量头「并发 N/8 · 排队 N」+「已加载 N/M」，空态「本会话还没有子智能体。」。
  - **入口胶囊（2026-12-14 用户拍板）**：`composer.dock` 第四官方条目 `SubagentDock`（order 10）——只在当前会话有子智能体时出现（行投影 `kind:"subagent"` 行，零新 API）；文案「子智能体 N」（有 running/queued 则「子智能体 N 运行中」）+ 展开箭头；**点击出自己的上拉面板**（同 todo/goal/排队面板家族：`role=group`、外点/Esc 收起）——标题「子智能体面板」+ 子智能体行（状态圆盘 + 描述 + 状态词）；**行可点**（有 childSessionId 且子会话快照可读时，hover 出手型）——点击经既有 `host.openSubagentTab` 在右栏打开/激活该子智能体的子会话 tab（与时间线卡/右栏卡片的「在侧边栏打开」同一路径），并收起上拉面板；上拉面板用自己的样式类（`.henira-subagent-popup*`），不复用右栏列表的 `.henira-subagent-panel`（曾因类名相撞把右栏列表的 `position` 盖成 absolute → 右栏空白）。**右栏子智能体面板不动**（它自己的入口/内容保持原样）。与 TodoDock / GoalDock / 排队胶囊同族外形（30px / 9999px 圆角 / 浮起影 / 窄窗跟中间栏收缩）。
- **子会话视图**：右侧 tab（同一 `runId` 只开一个，已开则聚焦；宿主门面读当前 uiState 合并，部件旧快照不参与——§3.10 #1），**复用主会话的回合壳**（`TurnBlock` + 回合头计时 + 过程折叠 + 回合尾）；底部续聊 composer 用主输入框同款白卡，已结算可续聊（`send_message`）。**输入面复用修订（2026-12-16，所有者拍板 B「直接使用同一套，不要重写」）**：续聊输入框由批 2 时的独立 textarea 改为主输入栏同款 `ComposerInput` 件（commands.md §3 条 9）——token 染色 / 换行投影 / IME / 框选 / Shift+Enter 一套行为；**草稿仍留子会话视图本地**（不进主会话 uiState），**提交链保持 `send_message`**（本节语义不动）。**命令面同链（2026-12-16 七次修订，所有者拍板「子智能体就是一个主问的」——推翻本条原文「斜杠菜单不接」的「空表真话」前提：那句话描述的是当时自查策略制造的空表，不是机制事实；机制上命令面是会话级的，子 harness 共享装配天然在册）**：续聊输入面接与主输入框**同一套命令面**（commands.md §3 七次修订：词段触发 / 菜单 / 提交 token 扫描 / 展示-模型面分离，单实现双消费），查表与展开键 = 子会话 id；合成文本经 `send_message` 的 `modelText` 透传进**子账本**（子 tab 时间线显示用户原文，与主问同口径）；`/compact` 特判终点 = 子会话压缩。
- **续聊 chrome 四件（2026-12-16 续聊 chrome 批，所有者拍板「四件全做，主会话做过的直接复用，不新搞一套」+ [dsh] 对照：continuable 子会话与主会话同一 InputBar 全部 seat）**：续聊卡工具排加**模型+思考档 / 权限模式 / 手动压缩**三座 + 子会话上下文余量（沿子会话投影 state，与主会话同机制）。语义口径：**会话级改选**——写子目录 `meta.json` + 名册条目（父账本无此域，meta = 选择唯一持久处；`hydrateSelection` 回灌），**下一 activation 生效**（运行中改选不打断在跑回合）；`SubagentSnapshot` 三字段（modelId / reasoningEffort / permissionMode）本就在协议里，launch 组装时按条目字段并入。权限选择改的是**放行快照宽严**（审批永不问语义不变——所有者拍板纳入）。余量/压缩的机制底座 = 子 harness 是共享装配（session-registry 共享 mount 路，只裁子代理族/interaction 注入件）——compaction 件与计量天然在场；压缩经注册表 `childEntry(runId)` 直取子 harness compaction 件（子会话不是独立挂载条目）。**权限允许区读子自己的账本（2026-12-16 拍板）**：permissions GET/revoke 键解析扩 childEntry 在订子会话——允许区显示 delegation 种子 + 子会话自己的 decided，撤销落子账本；未挂载已结算子会话缺席（装配态口径，客户端优雅降级）。**控制件逐件原样（2026-12-16 七次修订，所有者实测「复用了个寂寞」批后收口）**：权限 = 主输入栏同款 `PermissionChip`（盾形 chip + 档位说明行 + 允许区 + 升格确认卡——组件参数化接子会话 id 与改选回调，不是裸下拉）；模型+思考 = 同款 `ModelSeat` 单席；压缩**没有独立按钮**——主问的压缩入口在余量圆环弹层面板（D-092），子会话同口径（面板压缩钮走子会话压缩通路），bar 里不放文字钮；bar 内件序与主问完全一致（权限 → 模型席 → spacer → 圆环 → 发送）。**圆环的数据根（同批修）**：子会话快照的账本兜底路（snapshot 路由 ledger 分支）此前不并余量——已结算子会话快照 state 无 `context`，圆环判空缺席（活体实锚：截图无圆环）；修复 = 与顶层快照路同款并入 `diskContext(events)`（compaction.md §4.11 同一口径），在订子会话活态沿共享装配的 `context/changed` 帧照常。
- **通知**：`subagent/settled` 的 settled 通知**并进派发卡**（状态/报告都在 SubagentRow 上，时间线不再单独画行）；`subagent-stall` 提醒仍进时间线（过程行随回合折叠）。排队面板**不显示** notice 条目（「待进场」占位卡已删，§3.10 #5；模型侧进场照常）。
- 轮分堆全场归堆（2026-12-03 修订）：结算通知带**派发轮号**、却在更新的轮开始后才落到流尾——UI 轮分堆按 turn **全场归堆**（Map：晚到行并回原块尾部、块停在首见位置；ZCode `groupDraftUnits` 同一条规矩），不能「相邻才归堆」——后者把同一轮切成多块同 key，虚拟滚动按 key 记身高/DOM，key 撞车 = 叠影/空白/闪烁（interfaces #18；`turn-units.ts` 单测锁行为）。`subagent-stall` 行不带 turn，本就留在到达处自成一块可见。
- 父时间线**不把子智能体的工具调用当父自己的行**；ZCode 把子工具事件镜像进父事件流供卡片内折叠显示，我们不镜像（opencode / dsh / CC 同），卡片内的活动态由 `list_agents.activity` 与子会话行订阅喂。

### 13.3 REST / SDK

```text
GET  /api/sessions/:id/subagents                       → SubagentInfo[]
GET  /api/sessions/:id/subagents/:runId/snapshot        → 子会话快照（行窗口）
GET  /api/sessions/:id/subagents/:runId/rows?before=    → 子会话行翻页
POST /api/sessions/:id/subagents/:runId/messages        { text, modelText? } → 续聊（modelText = 斜杠合成文本，§13.2 七次修订：子账本 user 行存原文展示、合成入模）
POST /api/sessions/:id/subagents/:runId/interrupt       → 停止
```

**子会话自愈（2026-12-03 修补，interfaces #19）**：客户端断档回拉走通用 `GET /api/sessions/:id/snapshot`——该端点顶层未中先查 `childEntry`，`ledgerEvents` 兜底扫描 `sessions/<父id>/subagents/<runId>/` 嵌套账本（重启后未装配子会话的历史也认得）；宿主另有数据保险丝：busy 会话 15s 无任何帧 → 重拉快照对账（`store.resync` 服务端领先/busy 翻转才应用）。此前两处 404 使事件泵断档后子会话永久失步（子 tab 卡「工作中」、不再实时输出，刷新才好）。

既有 `DELETE /api/sessions/:id` 的 busy 判定只看父冲刷链——子智能体在跑时父不 busy，直接整树删除会让子 harness 的写句柄悬空。删除路径先调 `subagents.disposeTree(sessionId)`（interrupt 运行中的、丢弃排队项、等子 harness 收尾），再走原删除。SDK 门面同形：`listSubagents` / `readSubagent` / `sendSubagentMessage` / `interruptSubagent`；双形态（client / runtime）行为一致。子会话行订阅：复用会话行 SSE 的 `?subagent=<runId>` 通道，或新增 `subagent/row` 事件；落码时在 interfaces.md 定稿（两者都只影响传输，不改行模型）。

---

## 14. 包与装配

```
plugins/subagent/        @henira/plugin-subagent
  src/index.ts           服务件：SubagentService / 并发队列 / 派发与启动（建立推迟） /
                         结算通知 / 恢复对账（含 callId 级孤儿审计）
  src/agents.ts          工种发现、frontmatter 解析、内置工种
  src/report.ts          报告提取 / 码点截断 / 结算通知包装（dsh 句形）/ 子账本结局提取
plugins/subagent-tools/  @henira/plugin-subagent-tools
  src/index.ts           工具面：subagent / subagent_fork / send_message /
                         list_agents / interrupt_agent（wait_agent 缺省不注册）
```

（2026-12-05 审查核码更正：此前列的 `src/spawn.ts` / `src/fork.ts` 不存在——spawn/fork 都走服务件 `dispatch` 的同一入口、经 agentHost 装配；`report.ts` 此前漏列。）

- 服务件 `inject = ['agentHost', 'config', 'session', 'loop']`（落码时按需收紧；v1.4 起无交互转发，不再挂 `interaction`）；`waitInput(timeoutMs, signal)` 由服务件实现（包 `loop.pending()` 与 `queue/changed`）。
- 工具件 `inject = ['subagents', 'session']`；`wait_agent` 调 `subagents.waitInput()`，工具件不直接 inject `loop`；工具调用把 `parentSessionId` / `parentToolCallId` 传给服务。
- 子 harness **不装** `plugin-subagent-tools`（深度 1 的结构锁）；`plugin-subagent` 服务件只在父 harness 装一次。
- 两者进 defaultPreset；spawn/fork 同包（第二种实现出现再拆 provider 包）；外部后端未来独立包（`plugin-subagent-codex` 等），不改内核。
- `agentHost` 由宿主提供（server / SDK runtime），不是官方插件；第三方宿主同权实现。新增 SlotMap 项随本批进 protocol（D-049 授权）。
- P8：`plugin-subagent` 只 import `@henira/protocol` 与 `@henira/kernel`（type-only）；不 import server/config-loader/其他插件。

---

## 15. 验收与测试

**判据（对应 roadmap M5；2026-12-05 全部勾销——批 1/2 已落码并经隔离实例活体 + 真浏览器验收，见 interfaces.md #32）**

- [x] 并发上限 / 嵌套深度：8 并发 + FIFO 队列；第 9 个 queued，槽位释放后启动；子智能体工具面没有 `subagent`，即使 `tools: ["*"]`；被剔工具强行调用被拒。
- [x] 取消传导：父回合 abort 不杀已 accepted 子智能体（运行中与排队中）；`interrupt_agent` / UI 停止会杀（`stoppedBy` 分别 model / user）；`wait_agent` 取消只是不等。
- [x] 后台完成注入：父忙 → step 边界 notice；父闲 → 新回合（带父的 PromptOptions）；父冻结 → 只入队不解冻，用户排队的消息不自动跑；父离线 → 队列/账本保留，重连可见；重启 running → interrupted。
- [x] 通知幂等：settle 与 interrupt 竞态只出一条 settled / 一条 NoticeRow；崩溃在各窗口（settled 后 / 入队后 / 进场前）重启后恰好投递一次。
- [x] 审批永不问：父 `full` 下子智能体自动放行链照常；父 `ask` 下 readOnly / 规则命中照常放行、快照外操作自动拒（子账本只有 decided 一笔，`reason=subagent-no-ask`，无 asked 配对）、报告说明、不重试；`ask_user` 不在子工具面、强行调用被拒；权限快照：父中途改模式 / 加会话允许不影响在跑子智能体、影响下一次 activation。
- [x] 工种：name/description 必填；缺 description 跳过 + 诊断；所有来源只能收紧；模型解析顺序（调用级 > 工种 > 继承）与 `modelSelection=false` 关闭；maxTurns 收尾。
- [x] 结果：最后非空 assistant 文本；空结果文案；32K 按码点截断 + 子账本指针；usage 回传；通知正文 dsh 句形（2026-12-05 起，XML 壳退役）；`still-running` 尾块在（纯文本句）。
- [x] `wait_agent`：有待进场插话条目立即返回；队列里只有普通排队 / compact 项时**不**返回；到时 `{timedOut:true}`；越界报错；不消费输入；报告仍走 notice。
- [x] 续聊：`send_message` 到运行中/已结算/重启后子智能体；子账本追加新 turn；槽满报错；名字全史唯一。
- [x] fork（子智能体）：只带最后一个 `turn/end` 之前的轮；当前 in-flight turn 不带；无完成轮从空开始；前缀只捕获一次；父域三 key 被剥（2026-12-05 审查批）。
- [x] fork（父会话）：切点前的子智能体连账本一起被复制、header `parentSession` 改写；切点后的不复制；队列 notice 条目被过滤。
- [x] 删除父会话：运行中子智能体先被 interrupt、句柄收尾，再删目录。
- [x] 父压缩：压缩后写一条 `subagents/state` 快照（此时缓存本来就要重算，写入免费），运行中子智能体不丢；平时不推、`list_agents` 可查（2026-12-13 收敛后口径）。
- [x] 无进展提醒（第二批）：15min 首次、翻倍、上限 4h；提醒进 notice 通道；不杀。
- [x] 停用兼容：停用 `plugin-subagent` 后，含 `subagent/*` 的旧会话照常打开、卡片照常投影。
- [x] UI：派发卡（收据一行一词 + “已中断，可续聊”）/ 子会话视图 / 子智能体面板（派发卡本卡）；父时间线不出现子智能体工具行、不出子智能体审批卡。
- [x] P8：两个插件只经公共注册路径；`check:deps` 同规则。

**测试层**

- 单测：工种解析/优先级/缺字段、名字分配、队列/深度、状态机（first-settle-wins）、报告提取/截断/通知句形、notice 投影、`settleId` 对账。
- 集成：mock LLM 的子会话跑工具 + 审批自动拒链路 + 压缩 + 结算；`agentHost` 桩；父忙/父闲/父冻结三态投递；`wait_agent` 语义；权限快照。
- server/SDK：REST + facade 双形态；子会话快照/翻页/续聊/停止；删除路径 `disposeTree`；fork 复制规则；重启恢复与对账。
- 浏览器 e2e：spawn → 卡片 → 打开子会话 → 快照外操作自动拒（无弹卡）→ 结算 notice → 续聊 → 停止；中断冻结下 notice 不解冻；明暗双主题截图。
- 真 key：至少一家跑通 spawn + 工具 + 审批（含快照外自动拒）+ 结算（不挡 CI；按验证纪律留档）。

---

## 16. 落地分批（交付顺序，不是功能阉割）

| 批         | 内容                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 核心** | `agentHost` 缝 + 子会话目录 + 服务件 + `subagent` 工具（含 `model?`）+ `subagent/start`/`settled` + notice（`kind:"notice"` 队列条目、转义、`settleId` 幂等与对账、不解冻）+ `wait_agent` / `list_agents` / `interrupt_agent` + 审批永不问（快照 + 自动拒）+ 权限快照 + 派发指引 + 8/队列 + 深度 1 + UI 卡片/子会话 + 删除路径 + 重启恢复 |
| **2 完整** | `send_message` 续聊 + `subagent_fork` + 父会话 fork 复制规则 + 子智能体面板 + 无进展提醒 + 父压缩子智能体快照 + usage 汇总 + 子会话续聊 composer                                                                                                                                                                                          |
| **3 扩展** | 外部后端 provider（Codex / Claude Code / ACP）、worktree isolation、agent memory（各自独立包/选项，不动内核）                                                                                                                                                                                                                             |

设计按三批全量写；第 1 批不是“玩具版”——它已包含后台执行、通知（幂等/转义/冻结语义）、控制、审批永不问（快照 + 自动拒）、权限快照、恢复、UI，缺的是续聊/fork/面板这些第二批件。

**落码状态（2026-12-03）**：批 1、批 2 均已落码并验证（服务件/双宿主/UI/单测/集成七景/SDK 双形态/真 key 续聊景）。批 2 的落码补记——`send_message` 重装配语义、`subagent_fork` 的 `forkAtSeq` 种子、父 fork 复制规则、无进展提醒（`subagent/stall` + `source:"subagent-stall"`）、`subagents/state` 快照与 usage 汇总口径——见 [interfaces.md](./interfaces.md) subagent 段 #9–15。

**收口审查修复批（2026-12-05）**：整体收口审查（dsh 基准）后落码 11 条数据修复（建立推迟到 activation 时刻 / 回放清残留 / 崩溃恢复 endedAt 取真话 / fork 剥父域三 key / list_agents 瘦身排序 / 子账本抬头三字段 / 结算落账保险 / resolveByRunId / 结局判定按回合 id 配对 / 指引写链串行）+ 文案对齐（名词「子智能体」、通知 dsh 句形、模型三句）+ 本文全面回写——见 [interfaces.md](./interfaces.md) subagent 段 #32–34 与文末「与 dsh 的差异登记」。

---

## 17. 非目标与挂账

- **外部后端**（Codex / Claude Code / ACP）：provider 缝留好，独立包后加；不在 v1。
- **审批 / 提问转发父 UI**（挂账，v1.4 撤销 v1.2–v1.3 的「按交互面」设计，改判记录见 §3.9）：子智能体审批一律快照 + 永不问、`ask_user` 从子工具面剔除（§8）。回头条件（两条任一）：①内核沙箱落地后「拒了重派」摩擦仍真实存在且用户要求；②ask 模式实现类委派的作废回报在真实使用中成为明显痛点。账本只加事件不改旧事件，转发将来加回是纯增量。
- **worktree 隔离**：只有 CC 有；`isolation` 不进 frontmatter，留 provider 选项。
- **team / remote / depth > 1**：不做；深度 1 结构锁死。
- **子智能体向父发中途消息**：不做。四家 2:2（dsh `send_message` 双向、ZCode `RespondToCoordinator`；CC / opencode 无）；子智能体 `ask_user` 已随 v1.4 一并禁（§3.9），缺事实写进报告。
- **派发按工种 deny 规则**（挂账）：opencode / ZCode 可用规则拒某个工种的派发并把被拒工种从列表里滤掉；我们的规则引擎目前是 shell 命令级（D-081），工具级参数规则落地后接入。
- **`steps` / `effort` 上限**（挂账）：opencode 有 `steps`、dsh 有 `reasoning_effort`；我们只有 maxTurns，frontmatter 扩展位已留。
- **ZCode 式子工具事件镜像**（挂账）：父事件流带 `source:"subagent"` 供卡片内折叠显示；本文取不镜像，卡片活动态走 `list_agents.activity` + 子会话订阅。
- **agent memory / hooks / color**：不进 v1；frontmatter 未知字段忽略 + 诊断。
- **子智能体进顶层会话列表**：不做；只从父会话进入。
- **同步工具结果模式**：不做；要等就 `wait_agent` 让出回合，报告永远走 notice。
- **自动转后台定时器**：不需要（一律后台）。

---

## 18. 默认参数

| 参数               | 默认                                                                      | 可配                                                     |
| ------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| 并发上限           | 8 / 父会话树                                                              | settings `subagent.maxActive`                            |
| 子智能体审批       | 永不问：快照内放行、快照外自动拒                                          | 不开放（v1.4 拍板，§17 挂账回头条件）                    |
| 队列上限           | 32                                                                        | settings `subagent.maxQueued`                            |
| 深度               | 1                                                                         | 不开放（结构锁死）                                       |
| `wait_agent` 超时  | 30s（区间 10s–60s，越界报错）                                             | 调用参数                                                 |
| 报告上限           | 32K 码点                                                                  | settings `subagent.reportLimit`                          |
| 无进展提醒         | 15min 起翻倍，上限 4h                                                     | settings `subagent.stallNotifyMs` / `stallMaxIntervalMs` |
| 调用级 `model`     | 开                                                                        | settings `subagent.modelSelection`                       |
| 名字               | `agent-1`…（全史第一个未用）                                              | 调用参数 `name`                                          |
| `list_agents` 条数 | 服务件列表 ≤200（`SUBAGENT_LIST_MAX`）；工具行裁 dsh 形；activity 工具 ≤5 | 内部常量                                                 |
| 父压缩快照条数     | 20（运行中优先）；标题 ≤120 字符                                          | 内部常量                                                 |

---

## 19. 待落码时定稿的点

**（2026-12-03 全部随 M5 批 1 落码定稿——逐项拍板记录见 [interfaces.md](./interfaces.md) subagent 段；本节保留原始问题清单作历史。）**

1. `agentHost` 的最终槽名与签名（`agentHost` vs `agents`）。
2. 子会话行订阅是复用 `?subagent=<runId>` 还是新增 `subagent/row` 事件。
3. `SubagentRow` / `NoticeRow` 的 rowId 形态与 `Row` 联合扩项细节。
4. approval 插件「永不问」装配选项的形状：快照外自动拒在哪一层落 `decided`（链尾 vs 独立门）、`reason` 值的最终拼写（§8 契约已定，接线归落码）。
5. 工具面执行侧强制的形状：`ToolsService` 被剔工具强行调用时在哪一层拒。
6. `QueuedPrompt` 的 `notice` 形状与排队卡呈现（一行状态、不可删 / promote）。
7. 子智能体工种 `pluginId:name` 的裸名别名是否要（本文取“不要”）。
8. UI 停止按钮在“有运行中子智能体”时的提示文案与是否级联（§9）；`tool/call` 的 ToolRow 在卡片内的折叠呈现（§13.1）。——**已收口（2026-12-05）**：级联提示不落（用户销案「挂后续批」，interfaces.md #8）；折叠呈现 = 派发卡（§13.2）。

---

## 20. 与 dsh 的差异登记（2026-12-05 收口审查定稿）

> 主参考 [dsh]（2026-12-03 拍板，§3.10）。本节是整域差异的**一次性登记**：已对齐项不赘述（见各节 dsh 标注）；这里只记「保持差异」与「补齐」两类，以后新增差异先来此登记，不再整域重审。

**已补齐（本批落码）**

| 项                | 原状                                                         | 现状                                                                                                                       |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 名词              | 「子代理」（自造）                                           | 「子智能体」（dsh 同词）；「子会话」不动（dsh 里子会话 = 会话本身）                                                        |
| 结算通知正文      | `<subagent-result>` XML 壳（ZCode/opencode 形）              | dsh 句形：总结句 + `Its closing message:` / `It left no closing message.`                                                  |
| 模型可见三句      | 缺                                                           | 「收齐结果再答复」（指引）、「用用户当前请求的语言」（description 参数）、「最终答复自动送达、父看不到完整过程」（子前导） |
| fork 带走父域指引 | 三 key 原样抄进子账本                                        | 前缀剥 `subagent/guidance` / `subagent/agents` / `subagents/state` 三 key + `subagent-*` 三 source（2026-12-13 追加式迁移后补）                                                         |
| 子账本抬头        | 服务端路缺 `parentSession` / `parentToolCallId` / `subagent` | 三字段透传（SDK 路本就正确）                                                                                               |
| 建立时机          | 派发即建子 harness（撞车窗 + 快照拍早）                      | 建立推迟到 activation 时刻（dsh 名额同步预留的等价收严）                                                                   |

**保持差异（各有拍板依据，不再重审）**

| 项                                   | dsh                                       | 我们                                               | 依据                                                                                |
| ------------------------------------ | ----------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 满载行为                             | 满即抛 `ACTIVATION_LIMIT_REACHED`，无队列 | 8 跑 + FIFO 32 队列                                | §3.4 末登记的加法；指引保留 dsh 劝退句                                              |
| 通知 still-running 尾块              | 无（模型用 `list_agents` 查）             | 保留、改纯文本句                                   | 等纪律有真值；opencode 同款                                                         |
| 子会话面板数据                       | 会话投影流式推送                          | `GET /subagents` 2s 轮询                           | 瘦身后几十 KB；断线自愈；推送待投影缝另批                                           |
| 停止者显示                           | 正文不区分停止者                          | 界面显「由用户/模型停止、服务收尾」                | ZCode 同款，仅 UI 层；模型正文随 dsh                                                |
| 双终态词                             | `aborted` 一词                            | `cancelled`（user/model）/ `interrupted`（system） | 审计要分「谁停的」；通知句形两态同句                                                |
| 面板排序                             | running 在前                              | 创建时间倒序（工具输出仍 running 在前）            | 用户拍板 2026-12-04：一行终生占位不跳组                                             |
| 悬停卡 / 血缘切换器 / 面板入口小圆点 | 有                                        | 不做                                               | 行本就是全信息卡、父对话常驻中间、小圆点收益不抵右栏数据源改造（2026-12-05 用户裁） |
| 给子智能体选模型（用户侧）           | 有（`selectModelByUser`）                 | 不做                                               | 新功能，另立项                                                                      |

**已核非缺口（审查中立案又销案的）**

- 删项目收树：`removeProject` 经 `harness.dispose()` → 插件 stop → `disposeTree()`，链路通（审查初判为缺口，复核销案）。
- 子 composer 续聊：dsh 原生有（`prompt` Remote），非我们的加法——此前登记为「我们的差异」系误记，撤。

---

## 附录 A：四家证据索引

> 只引公开仓库的相对路径；Claude Code 为闭源产品，仅行为层参考，不引源码路径。
> 2026-12-02 作者逐条亲读复核（dsh `0.2.3-alpha.3` / opencode V2 `2.4.3` 提交 2026-11-29 / ZCode `4.0.0` 提交 2026-11-23），独立盲审 B 再核 30+ 条通过；Claude Code 行为层由反编译树核对，`feature()` 为编译期宏，门控分支只当设计证据。

- [dsh] 工具/provider：`packages/subagent/tool-subagent/src/index.ts`（指引与描述 `:222-236`、入参含调用级 model `:234-275`、返回 `:357`、深度提示 `:390-391`）；控制工具 `packages/subagent/tool-subagent-control/src/index.ts`（`interrupt_agent` 默认注册 `:26-32`、`send_message` `:44-85`）、`wait-agent.ts:91-117`、`list-agents.ts:46-111`（容量 `:49,65-66`）；并发与深度 `packages/subagent/subagent/src/index.ts:190-202`、`activation.ts:15-38`（满即抛 `ACTIVATION_LIMIT_REACHED`）、`depth.ts:29-35`、`child-agent.ts:31-57`；审批 `never` 与委托策略快照 `child-agent.ts:219-285`；signal / 名字 / delivery `types.ts:42-53`；父离线丢通知 `manager.ts:1323-1330`；冷恢复占槽 `index.ts:480`；fork 前缀 `packages/subagent/subagent-fork-in-process/src/index.ts:38-53,72-79`；spawn 零父上下文 `subagent-spawn-in-process/src/index.ts:1-6`；报告规则 `subagent/src/assistant-output.ts:1-11`；preset = YAML 插件组合 `packages/preset/agent-preset/README.md`。
- [opencode] 工具 `packages/core/src/tool/plugin/subagent.ts`（always-background `:19-30,53`、派发过权限链 `:102-112`、模型解析顺序 `:142`、首句 `:170`、工种列表拼进描述 `:209-238`）；完成通知 `packages/core/src/session/subagent-completion.ts`（`NO_TEXT` `:10`、码点截断 `:40-43`、`STILL_RUNNING` `:45-57`、合成消息与稳定 notificationID `:66-96`）；深度 `packages/core/src/session/subagent-depth.ts:12-21`；`Unattended` 只管无人值守的活 `packages/core/src/permission.ts:60-66,221-236`；父取消不传导 / 关机可续 `packages/core/src/session/subagent-job.ts:33-37`；父压缩子智能体快照 `packages/core/src/session/compaction-subagents.ts:12-60`；父 UI 聚合树 `packages/app/src/session/requests/model.ts:63-73`、`session-request-tree.ts`；工种 schema（`mode` / `steps` / `permissions`）`packages/schema/src/agent.ts:24-50`；markdown 加载 `packages/core/src/config/plugin/agent.ts:22-27`；命令即子智能体 `config/plugin/command.ts:75-93`。
- [ZCode] 工具 schema 与无调用级 model 的理由 `apps/zcode-cli/packages/contracts/src/tools/agent.ts:20-29`；控制工具 `contracts/src/tools/send-message.ts`（三种 delivery `:56`）、`task-stop.ts`、`task-output.ts`（deprecated `:12`；`activity` 快照 `:50-63`）、`respond-to-coordinator.ts`；交互 broker `apps/zcode-cli/packages/core/src/runtime/helpers/subagent-interaction-broker.ts:26,38-39`；alwaysBackground 开关 `core/src/subagent/runner.ts:225-229`、转后台 detach `:510`、父 signal 处理 `:943-978`；结构锁深度 `core/src/runtime/methods/subagent.ts:696`；权限模式三层 `:640-668` 与 `packages/shared/src/subagent-profile-parser.ts:62-65`（项目级忽略 permissionMode）；plan 工具剔除 `core/src/subagent/tool-policy.ts:7-13`；无进展提醒 `core/src/subagent/background-stall.ts:23-31,292,420-422` + `runtime/methods/subagent-stall-reminder.ts:9-11`；通知 `core/src/runtime-task/notification.ts:18,102-126`、`core/src/subagent/completion-notification.ts:24,83-91`；工种列表 attachment 与并发指引 `core/src/subagent/listing.ts:9-15,51`；工具事件镜像 `core/src/subagent/tool-event-mirror.ts:17,38-80`；内置工种 `core/src/subagent/profile.ts`；子→父消息 `runtime/methods/subagent-messages.ts`。
- Claude Code（行为层）：`Agent` 工具（`Task` 兼容别名）+ `SendMessage`；`agents/*.md` frontmatter（name / description 必填）；后台默认自动拒审批（理由 "can't show UI"，`permissionMode: bubble` 例外）；`<task-notification>`；同步子 controller 随父、后台不挂父 controller；worktree isolation；120s 自动后台门控默认关；工种列表走 `agent_listing_delta` attachment（门控）；全体子智能体禁用表含 `AskUserQuestion` / `TaskOutput` / `TaskStop` / plan 工具；派发默认不过审批；`isReadOnly` 理由 "delegates permission checks to its underlying tools"；插件工种忽略 `permissionMode/hooks/mcpServers`。
