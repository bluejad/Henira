# 任务清单设计（`plugin-todo`）

> 依据原则 **P1（事件溯源）**、**P2（append-only + 发送投影）**、**P8（一切皆插件）**、**P9（红线）**。
> 定位：`plugin-todo` 是**官方外圈插件**（进出厂清单；可停用；停用后带 `todo/*` 事件的账本照常打开——事件由 session 包注册为基础事件，`ignorable: true`，I-11 同款）。
> 状态：**已批准 · 工作稿**（2026-12-13 起草，同日项目所有者授权助手代批——自审通过零修改：四态枚举/收口语义/计数/pre-step 共存逐项核对一致）。名单与形状边界由 **D-099**（含同日修订注：四家源码取证）定死——本文不重议裁决策，只把形状落细；边做边改，实施中查出的缺口回写本页。
>
> 事实来源：三份公开参照仓的源码（file:line 可公开对证，§1）+ 闭源产品行为层对照 + 2026-12-13 本仓多轮讨论结论（D-099 及修订注）。

---

模型把要干的活拆成一张可勾选的执行清单，**自己维护**（做完一步更新一步），用户在界面上看得见进度；清单状态是会话账本的事件投影——无独立文件、无独立服务态、重启重放重建、fork 随账本前缀复制自带。

## 1. 对照表（本批触碰面 × 各家做法 + 证据）

| 触碰面                  | dsh                                                                                                                                  | OpenCode                                                                                                                                   | ZCode                                                                                                              | Claude Code（行为层）             | Cyrene（行为层）                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------- | ------------------------------------------- |
| **工具**                | `todo_write` [dsh] `todo/tool-todo/src/reminder.ts:14`                                                                               | `todowrite`（实验开关默认关）[opencode] `packages/core/src/tool/plugin/todo.ts:47,51`                                                      | `TodoRead` / `TodoWrite` [zcode] `apps/zcode-cli/packages/core/src/tool/handlers/todo.ts:74,131`                   | TodoWrite                         | `update_todo`                               |
| **重写方式**            | 全量重写、last-write-wins [dsh] `todo/tool-todo/src/index.ts:177-194`                                                                | 全量重写（提示词原文 "Send the full list on every call; it replaces the previous one"）[opencode] `packages/core/src/tool/todowrite.txt:5` | 全量替换（事务先删后插）[zcode] `.../repositories/todos.ts:30-47`                                                  | 全量重写                          | 全量                                        |
| **条目形状**            | `{content, status}`，**无 id**、故意极简 [dsh] `todo/tool-todo/src/types.ts:23-28`                                                   | `{content, status}`，无 id [opencode] `todo.ts:12-17`                                                                                      | `{content, status, priority}`，position 为键 [zcode] `contracts/src/tools/todo.ts:26-30`                           | content + status                  | `TodoItem{id, content, status}`             |
| **状态枚举**            | pending / in_progress / completed                                                                                                    | pending / in_progress / completed / **cancelled** [opencode] `todo.ts:12-17`                                                               | pending / in_progress / completed                                                                                  | pending / in_progress / completed | pending / in_progress / completed / skipped |
| **≤1 in_progress 校验** | 有（非并行模式硬校验）[dsh] `index.ts:120-140`                                                                                       | —                                                                                                                                          | 曾有、已注释移除 [zcode] `contracts/src/tools/todo.ts:60-70`                                                       | 有                                | —                                           |
| **存储**                | **会话事件日志投影**：append `todo/write` 事件 [dsh] `index.ts:237`，投影 fold 取最新 [dsh] `:161-172`                               | **服务端零状态**——输出随消息入库，客户端 `findLast` 派生 [opencode] `app/src/session/composer/todos.ts:12-20`                              | **SQLite `todo` 表**（session_id + position 主键）[zcode] `adapters/src/storage/session-store/migrations.ts:73-82` | 会话旁挂存储（行为层）            | AgentState 字段 + checkpoint                |
| **跨回合语义**          | **`turn/start` 清空**（回合内清单）[dsh] `index.ts:161-172`                                                                          | 跟消息历史走（跨回合）                                                                                                                     | **持久 + resume 重注入** "authoritative" [zcode] `core/src/runtime/methods/resume.ts:454-463`                      | 持久                              | 持久                                        |
| **防忘催更**            | `agent/pre-step` 注入 `<system-reminder>`，默认 64 步 [dsh] `reminder.ts:16-18,147-177`                                              | —（提示词纪律句）                                                                                                                          | 10 个 assistant 轮未用即提醒 [zcode] `core/tests/runtime-reminders.test.ts:474`                                    | —                                 | —                                           |
| **重启恢复**            | 投影从日志 replay（checkpoint + 尾部）[dsh] `session/session-projection/src/index.ts:688-733`                                        | 消息历史重放 [opencode] `todos.ts:14-20`                                                                                                   | resume 读表回注 [zcode] `resume.ts:454-463`                                                                        | 会话文件                          | checkpoint                                  |
| **UI 通道**             | projection wire 视图 [dsh] `client.ts:10`                                                                                            | 各端自行派生（TUI / Web pill）[opencode] `region.tsx:499-511`                                                                              | 工具卡 + 产品侧仅投影展示（不作权威）[zcode] `zcode-task-service-adapter.ts:4797-4841`                             | 清单卡                            | AG-UI 事件                                  |
| **plan / goal 关联**    | 无数据关联，独立投影 key；plan 是独立服务（`plan/mode` 事件 + `exit_plan_mode` 审批工具）[dsh] `plan/plan-mode/src/index.ts:140-169` | plan = 权限模式 agent（只读 + `~/.opencode/plan/` 白名单）[opencode] `plugin/plan.ts:11-47`；无 goal                                       | 产品侧 task-facts / task-groups 是另一套（会话账本，非模型清单）[zcode] `task-facts/CONTRACT.md`                   | Task = 子代理                     | —                                           |

**结构来源判定**：本件**主参照 = dsh**（事件投影 / 全量重写 / 校验 / 催更 cadence 四件机制全对齐）；**唯一显式偏离 = 不做 `turn/start` 清空、清单跨回合持久**（多数派：OpenCode / ZCode / Claude Code；且持久是原 tasks 半边合并进 todo 的原语义——D-099）；**ZCode 补一处**：新回合重注入权威态（持久路线防"模型失明"的配套件）。**参照系无此物（自研，如实记录）**：「一条主线」规则、回合打断不自动收口（新回合见面自行收口）、账本事件（非旁挂文件）的存储裁决策。

## 2. 定位与边界

- **是**：模型自维护的执行清单——干活前拆条目、做完一步勾一步；用户看得见的进度面。
- **不是**：①不是 plan（计划审批功能由 `ask_user` + fs 写 md + permissionMode 覆盖，D-099 决定 1）；②不是产品级任务系统（ZCode task-facts / task-groups 那种跨端任务账本，本仓无此需求）；③不是 goal（goal 管长时目标的自动续跑与终局，与 todo 零数据关联——dsh 同构实证）；④不是 subagent（todo 管"活怎么拆"，subagent 管"活派给谁"——subagent.md §既有对照行）。
- **与 compaction 的关系**：无直接耦合。压缩**不改账本**（只 append `compaction/*`），变的是 `deriveMessages()` 的派生表面——压缩替换区间可能让历史 `todo/write` 事件不在模型上下文里，但账本仍在、重放仍取最后一条；压缩插件的"父压缩子代理快照"模式（`system/message key=todo/state`，同名最新者胜）可作为模型上下文面的压缩安全网（见 §12 挂账）。**顺序依赖**：compaction 在 `loop/pre-step` 里用 `session.deriveMessages()` **整体替换** messages，todo 的重注入必须排在它**之后**（出厂清单 compaction 在 todo 之前 → 成立）；自定义清单须保持该顺序，否则注入被抹。

## 3. 存储模型

**事件形状**（protocol 注册表新增，session 包注册为基础事件校验器、`ignorable: true`）：

```jsonc
{"type":"todo/write","seq":N,"time":T,"ignorable":true,
 "data":{"turn":"t-…","step":2,
         "todos":[{"content":"写 search-index 生成逻辑","status":"completed"},
                  {"content":"改 app.js 加搜索框","status":"in_progress"}]}}

// 注入记账（§5，P1）：模型可见的注入原文逐字落账；ignorable → 不进派生表面
{"type":"todo/inject","seq":N,"time":T,"ignorable":true,
 "data":{"turn":"t-…","step":3,"reason":"turn-reinject|reminder|both","text":"…"}}
```

- **全量重写语义**：每次调用携带完整清单，最新一条 `todo/write` 即当前状态（last-write-wins，重放按事件序取最后一条；无增量 op、无 id 字段——四家零例外，D-099 修订注）；
- **状态枚举四态**：`pending / in_progress / completed / cancelled`（采纳 OpenCode 四态——`cancelled` 服务于回合打断后模型收口遗留条目的显式表达，见 §6）；
- **无 scope、跨回合持久**：清单属会话级，回合结束不清空（与 dsh 的唯一显式偏离，理由见 §1 判定与 D-099 决定 2）；
- **恢复 / fork / 回滚**：全部白捡账本能力——重启重放重建、fork 前缀复制天然带清单（切点时刻的状态）、回滚到任意 seq 即该时刻清单；无独立文件可损坏、无双向同步（原 D-063 文件方案的"日志照记 + 文件是现状"两难随文件取消而消失）。

## 4. 工具面

**`todo_write`**（唯一工具）。**2026-12-13 更名（原 `write_todo`）**：对齐行业命名谱系——dsh `todo_write`、ZCode `TodoWrite`、OpenCode `todowrite`、Claude Code `TodoWrite`，**四家全把 Todo 放前面**；模型对这批名字有强先验（训练轨迹里成吨的 Claude Code 会话），生造词 `write_todo` 是"该用不用"的疑似主因。活体实测：更名前同一 prompt（两文件逐字段核对）13 次工具调用**零次**调用该工具；第二轮（扫全部包、24 次调用）同样**零次**——描述措辞加"3 次以上工具调用就先写清单"也没救回来。更名后复测见 §11。事件类型 `todo/write` 不变（工具名与事件名分属两套词表）。

```jsonc
{
  "name": "todo_write",
  "description": "Write the full task list for the current mainline. Before starting a task that will need 3 or more tool calls (or touches several files), write the list first — one item per step, and keep it updated as you go so the user can see progress. Skip it for single-step or one-shot tasks. Send the complete list on every call — it replaces the previous one. Keep exactly one item in_progress while working; mark items completed immediately when done. Starting a new task = rewrite the list (stale unrelated items → cancelled).",
  "inputSchema": {
    "type": "object",
    "properties": {
      "todos": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "content": { "type": "string" },
            "status": {
              "type": "string",
              "enum": ["pending", "in_progress", "completed", "cancelled"]
            }
          },
          "required": ["content", "status"]
        }
      }
    },
    "required": ["todos"]
  }
}
```

**校验**（execute 前，仿 dsh `index.ts:120-140`）：

1. 数组非空（清空清单 = 全 `cancelled` 表达，不允许空数组——保留"清桌面"的审计痕迹）；
2. 去重（同 content 重复条目拒）；
3. **恰好 ≤1 个 `in_progress`**（采纳 dsh 硬校验；本仓无并行执行模式，多个 in_progress 没有意义——ZCode 移除此校验的并行场景我们不存在）；
4. 校验失败 = 结构化错误结果回模型重发（五段管线既有语义，不抛穿）。

## 5. 模型可见机制

**① 重注入权威态**（跨回合持久的配套件，借 ZCode `resume.ts:454-463`）：每个 `turn/start` 后的第一个步边界，若当前清单非空，向模型上下文注入一条不落账本的提醒：

```
Current todo state (authoritative; rewrite via todo_write when the mainline changes):
1. [completed] 写 search-index 生成逻辑
2. [in_progress] 改 app.js 加搜索框
```

——回合打断、重启恢复、换模型后，模型第一眼必然看见旧清单与遗留 in_progress，自行决定收口（无关条目标 `cancelled`）或继续。注入通道 = `loop/pre-step` 缝（compaction 同缝先例），实现为对步进值的附加。

**注入形态：尾部 user 消息 + `<system-reminder>` 包裹（2026-12-13 缓存修正，重注入与催更共用）**——不是 `system` 角色。llm 适配器把全部 system 块并进 `instructions`（请求第 0 个 token 位置，`plugins/llm/src/messages.ts:14-19`），**系统提示一变，其后整个对话按全价重算**。实测底账（真 key，40 份账本，会话内配对）：7 次注入里 6 次缓存归零（`in=28957 cr=0` / `in=10834 cr=0`，同会话基线 59–89%），单次白烧 6.7k–29k token；改尾部 user 后损失只等于注入本段（其后内容本来就要重算）。参照系同姿态：dsh 尾部 `createUserMessage`（`packages/todo/tool-todo/src/reminder.ts:163-175`）、ZCode `<system-reminder>` 包成 user 且中段 system 一律降级（`runtime/helpers/provider-mid-conversation-system.ts:163-175`）。规则入 `session.md` §4「写入门槛」。

**注入记账（P1 硬约束，2026-12-13 审查修正）**：注入文本模型可见，按 P1「模型可见 ⟺ 已落日志」必须可重建——故每次注入同时落一条 **`todo/inject`** 事件（`{turn, step, reason: turn-reinject|reminder|both, text}`，`ignorable: true`），文本**逐字**记账。`ignorable` 使其不进派生表面（不回灌模型、不产生行），只作审计与重放底账；渲染措辞日后调整也不影响旧账本已记下的真相。**早前"不落账本（同 queue.json）"的类比不成立**（queue.json 是 UI 态、不是模型可见内容），已废止。记账失败只告警不阻断回合（注入已生效，缺口由警告暴露）。

**② 催更 cadence**（防忘更新，dsh / ZCode 双实证）：模型连续 N 步既未调 `todo_write` 且存在非 completed 清单时，经同一 pre-step 通道注入催更提醒（同为尾部 user 消息 + `<system-reminder>` 包裹）。间隔缺省 **24 步**（介于 ZCode 10 与 dsh 64 之间——10 在长工具输出轮次下过频，64 对千步会话太疏；待活体定标，settings 可配 `plugins."plugin-todo".options.reminderStepInterval`；构造参数显式传入时优先于 settings，非法值回落缺省）。**计步跨重启从账本恢复**（最后一条 `todo/write` 之后的 `step/start` 计数）——注入节奏不因重启而重置，P1 可重建性才成立。

**③ 常驻系统块 `todo/policy`**（2026-12-13 三测后补，本仓自有、dsh / ZCode 均无同款）：插件在会话首个 `turn/start` 时向账本补一条 `system/message`（`key="todo/policy"`，同名只投影最新一条，全账本只补一次），内容是**规划纪律**——多步任务（3 次以上工具调用 / 跨多文件）开工前先用 `todo_write` 记计划、过程中随时更新、一步完成立即勾销、主线变了整表重写；单步任务跳过。**它必须在会话首个 LLM 请求之前写定，之后永不刷新**：常驻块只在写那一刻影响前缀，此后每步都命中；运行期改它等于把这个会话的缓存废掉（见上条形态说明与 `session.md` §4 写入门槛）。**补写时机 = `loop/user-prompt-gate` waterfall 内 await**（2026-12-18 复审批修订：此前挂 `turn/start` emit、fire-and-forget 与首请求竞速——块可能落在 request/header 之后，第 1 发吃不到、第 2 发前缀重定价；gate 缝先于一切落账且被 await，goal/policy 同批同修）。

**④ 首次使用兜底提示（已废止，2026-12-13 决策 A）**：曾按"本回合已发生 ≥3（再 6）次 `tool/call` 且至今无清单"注入提示。删因两条：①**判据是自研的**——按调用次数推测"该不该建清单"没有参照系支持，四家分别是纯语义判据（[dsh] "skip it for trivial single-step tasks" `todo/tool-todo/src/index.ts:86-87`）、"3 or more distinct steps"（[opencode] `core/src/tool/todowrite.txt`）、连判据都不写（[zcode] `core/src/tool/handlers/todo.ts:137-141`），闭源 CC 按行为层同为语义判据；②**实测不稳**——5 次触发只有 2 次促成，且两次全在 deepseek-flash、三次空炮全在 glm-5.3，等于依赖模型先验而非机制。**现行机制只剩三件**：系统块纪律（③，开工前判据）+ 回合重注入（①）+ 催更（②）。系统块措辞保留可判定条件（多个文件/目录、多次搜索或命令、多于一步才能描述的工作），并明确"若整件事只是一次读取/一次查表/一条命令则跳过"。

> **为什么必须走到系统块这一层**（实测底账，2026-12-13）：①工具描述写"多步就用……"→ 13 次工具调用的核对任务**零次**调用；②描述改成"要做 3 次以上工具调用就先写清单"→ 另一轮 24 次调用**零次**；③工具名从生造的 `write_todo` 改成行业谱系 `todo_write`（dsh / ZCode / OpenCode / CC 四家全是 Todo 在前）→ 19 次调用**零次**。三轮都是"该建清单却一次没建"的典型形态。结论：**描述与命名都不足以驱动通用模型**，只有常驻系统块（每回合可见、不依赖模型读工具清单时的心情）有效。这也是我们与 dsh / ZCode 的真实差异——它们的模型对大写 `TodoWrite` 有先验，我们的 Provider 是通用模型。

## 6. 收口语义

- **回合打断（用户停止 / 中断 / 崩溃）不自动收口**：未竟条目原样保留——"用户停了"≠"任务作废"，自动改状态 = 编造事实（账实要真话，与 session 包 repairTime 同原则）；
- **新回合模型见面自行收口**：重注入（§5①）保证模型第一眼看见遗留条目；工具描述纪律句 + 重注入文本尾注明确"stale unrelated items → cancelled"；
- **正常收尾不强制全 completed**：模型可以把未尽事项标 `cancelled`（做不了）或保留 `pending`（明确留给下回合）——清单是模型的，框架不替它圆场。

## 7. 一条主线

同一时刻只有一条活动主线。在**单清单 + 全量重写**模型下此规则自然成立：清单本身即主线，重写即换主线——无需独立"激活主线"状态机（D-041 原"tasks/plan 双激活"问题随 plan 退场与合一消失）。工具描述纪律句保留"rewrite the list when starting a new task"即本规则的模型侧表达。

## 8. 服务形状与改动面清单

- **不占服务槽**：todo 状态无跨包消费者（模型经工具写、UI 经行投影读），单消费者不服务化违背不成立——它是"工具件 + 事件词表"的组合，无 `TodoService` 接口（对照 breaker 无名件先例：机制件不必占槽）。inject = `["session", "tools", "config"]`（session 落事件 / tools 注册工具 / config 读催更间隔）——`loop/pre-step` 走**事件总线**（`events.onWaterfall`），不需要 loop 服务对象，故不 inject loop（装配顺序也更松）。
- **改动面**：
  1. `packages/protocol`：`todo/write` 事件词表 + `TodoItem` 类型 + settings 类型（`plugins."plugin-todo".options.reminderStepInterval`）；
  2. `plugins/session`：注册 `todo/write` 基础事件校验器（`ignorable: true`，compaction/* 同款 I-11）；
  3. `plugins/todo`（新包）：`todo_write` 工具 + pre-step 重注入 / 催更；
  4. `plugins/web-ui`：`tool.call.view.todo_write` keyed 卡（清单卡：状态分色 + 完成计数；走 E5 既有缝，**零新行词表**）+ **TodoDock 常驻进度条**（`composer.dock` 第二官方条目，2026-12-13 用户拍板方案 A；见 §9）+ zh 词条 + composer 样式分文件；
  5. `packages/config-loader`：defaultPreset 追加 plugin-todo（官方件 19 → 20，目标 25 不变）。
- **官方件计数**：目标 25 个不变（D-099 已裁），已落码 19 → 20。**后注（2026-12-31，D-112）**：现行口径官方件 27（内圈 6 + 外圈 21）+ 界面件 9（web-ui + ui-*），defaultPreset 27 条——「目标 25」是 2026-12-13 的设计快照。

## 9. UI 呈现

**流内卡**：`todo_write` 调用渲染为清单卡（`tool.call.view.todo_write` keyed 卡）——每条目状态图标分色（in_progress 高亮 / completed 勾 / cancelled 灰 / pending 空）、头行计数"已完成 X / 共 N"、行内不展开历史版本（全量重写下历史在账本，卡片只显示最新）。

**常驻进度条 TodoDock**（2026-12-13 用户拍板方案 A）：输入座位 `composer.dock` 槽第二官方条目（list 槽 order −10，排在 QueueDock 排队面板上方、排队卡仍贴输入卡）——composer 上方常驻窄条，滚动/长会话不丢"现在干到哪"：

- **数据通道零新 API**（P9 不破）：纯行投影——rows 里 `findLast` 最新 `todo_write` 工具行的 `meta`（与流内卡同源同形状）；后端一行不动；
- **形态**（2026-12-13 视觉定稿，四轮返工后）：胶囊（30px 高 / 9999px 圆角 = 两端纯半圆 / 厚 14px 字 / 浮起影；深色主题改用「面提亮 + 发丝边」——暗底投影不可见）+ 点击**向上弹面板**（`position:absolute; bottom:100%; left:0` 贴胶囊左缘，不遮输入区；面板面用 `--henira-card-surface` 主题面色，不用纯白）；外点/Esc 收起（复用 `useDismiss`）；
- **面板标题行 + 胶囊间距**（2026-12-14 用户拍板，goal 胶囊同批）：面板顶部加标题行「任务清单」（`.henira-todo-panel-title`：行盒沿用面板条目盒 padding 1px 8px / min-height 30px，字色降一档作层级，**不另造间距**）；dock 件加**右边距** 8px 作与后一个胶囊（goal）的间距——放前一个件而非后一个：后者换行时会缩进，前者只在同行留缝（两胶囊都是 `inline-flex`，同行无间隙是实拍指认的缺陷）；**v1.7（同日实拍）**：标题改 14px/600 主文字 + 左侧 ListChecksGlyph + 底部分隔线（原 12px/500 次级字太小不明显）；面板与胶囊宽度改跟中间栏（`--henira-composer-inline-size`，composer-dock ResizeObserver 写入）——窄窗不再按 70vw 撑出输入列；面板补 `box-sizing: border-box`；胶囊 `max-width: 100%` 可收缩；**v1.8（同日再指胶囊太长）**：文本上限 46ch→20ch（展开面板仍是全文；实测胶囊宽 507→312px）；
- **图标**（2026-12-13 统一）：状态 = Phosphor **圆盘族**（icons.tsx「状态实心圆盘族」2026-12-04 家族）——完成实心盘+勾 / 进行中半圆盘 / 待办虚线盘 / 取消禁止盘；流内卡与胶囊**共用** `parts/todo-status.tsx` 一份映射（曾一边文本符号一边圆盘，观感撕裂）。文本符号（×/→/□/−）不进 UI；
- **显示纪律**：
  - 有清单且存在非终态条目（pending / in_progress）→ 常驻胶囊「<当前 in_progress 条目> · X/N」，点开列全清单（cancelled 删除线）；
  - 全部终态（completed / cancelled）→ 收口一行「任务 N/N · 已完成」，可展开回看，**不自动消失**（持久清单的完成留痕——OpenCode「stale never linger」判据的反向采用：其清单跟回合走可整条消失，我们的清单跨回合持久，消失 = 抹掉留痕）；
  - 无清单 → 不渲染不占位；
  - **中断角标**：最新 todo_write 之后、且最后一条 user 行之后的行里存在 `interrupted` 行 → 窄条尾注「已中断」；新 user 行到来且其后无新中断 → 角标消退（§6 不自动收口在 UI 面的表达——只提示，不改清单）；
- **结构来源换主如实记录**：常驻定位结构主参照 = ZCode `tui-todo-display.md`（输入框邻接常驻区 + 计数标题 + 高度受限截断）；OpenCode 显示判据 `composer/region.tsx:499-513` 行为层补盲（"回合进行中才显示"不采——那是其回合内清单的配套）；折叠交互 = 通用件（OpenCode TUI sidebar `feature-plugins/sidebar/todo.tsx` 同形）；marker 表 `util/todo.ts:25-30` 对照。dsh 无流外常驻面（行为层实证，与本件流内卡同构），故换主；
- **非面板**：窄条是 `composer.dock` 既有 list 槽的条目（零新槽名，词表十七个不变）；独立侧栏 todo 面板仍是非目标（§12）；会话快照侧清单不进 SessionSummary（行投影已够）。

## 10. 与 dsh 的差异登记

| #   | 差异                                                                  | 理由                                                                                                            |
| --- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | **不随 `turn/start` 清空**，清单跨回合持久（dsh 为回合内清单）        | 持久是多数派（OpenCode / ZCode / CC）且是原 tasks 半边合并进来的原语义；大项目跨回合主线是本仓显式需求（D-099） |
| 2   | 四态枚举含 `cancelled`（dsh 三态）                                    | 收口语义（§6）需要显式"作废"表达；OpenCode 同形                                                                 |
| 3   | 催更间隔缺省 24 步（dsh 64 / ZCode 10）                               | 折中值，活体定标后回写本文                                                                                      |
| 4   | 新回合重注入权威态（dsh 无——其回合内清单不需要）                      | 持久路线的配套件，ZCode 同款                                                                                    |
| 5   | 不做 sessionProjections 式独立投影注册——投影走账本重放 + keyed 工具卡 | 本仓投影体系（derive / ServerEvent 行）与 dsh sessionProjections 是两套，照 D-066 分域归属                      |

## 11. 测试判据（映射 roadmap M5）

- [x] "一条主线"：全量重写覆盖旧清单有测试（含重写后旧条目不复活）——`plugins/todo/src/index.test.ts`「重写覆盖」；
- [x] "状态对不上时按日志重建走得通"：重启重放（`index.test.ts` 开档重放 + 催更计步跨重启）、fork 前缀复制 / 回滚随账本（`todo-events.test.ts` 账本侧逐字复原）；
- [x] todo 变更落会话账本 `todo/write` 事件（无独立文件）：事件形状 + `ignorable`（`todo-events.test.ts` 校验矩阵与往返）；
- [x] 回合打断不自动收口：interrupted 回合后清单逐字不变；新回合首步边界重注入含遗留条目（`index.test.ts` 两条 + `todo-events.test.ts`）;
- [x] 校验矩阵：空数组拒 / 去重拒 / >1 in_progress 拒 / 非法状态拒 / 无活动回合拒——各一例；
- [x] 催更：N 步未更新注入提醒、更新后计步归零、间隔可配（构造参数 + settings 两条路）；
- [x] 注入记账（P1）：注入以**尾部 user 消息**进请求（带 `<system-reminder>` 包裹；不得用 `system` 角色——那会把整段历史缓存废掉），原文逐字落 `todo/inject`（`ignorable`）；
- [x] 不做推测式提醒：无清单时本回合再多 `tool/call` 也不注入（2026-12-13 决策 A 删 3/6 次兜底，`index.test.ts`「无清单不做推测式提醒」）；
- [x] TodoDock：无清单不渲染；胶囊 + 面板（计数 + 当前条目 + 展开全清单 + 截断提示）；全终态收口不消失；中断角标出现/消退按规则；meta 形状坏不渲染（宁缺毋滥）。

## 12. 非目标 / 挂账

- 无 scope 参数（D-099）；无自动收口；无独立存储文件；无 plan；无计划版本历史；
- 独立 todo 面板 / 侧栏清单区（窄条是 dock 条目不算面板；行投影够用）；会话列表项进度 chip（参照系无此物，属发明，要做单独立文档）；
- `system/message key=todo/state` 压缩安全网（父压缩后 todo 状态重注入，compaction 快照同款）——挂：先看压缩遮蔽派生表面的实测频率，疼了再加（compaction 插件已有 `compaction/active` 缝可挂）；
- `TodoRead` 只读工具（ZCode 有）——v1 不做：清单经重注入必在上下文，模型无需拉取；实测缺失再加；
- priority 字段（ZCode 有）——v1 不做：顺序即优先级，实测需要再加；
- 催更间隔、≤1 校验的最终值：活体定标后回写本文 §5/§4。

---

**参照系底账**：dsh（主参照，结构四件全对齐）/ OpenCode（四态枚举、实验开关先例）/ ZCode（重注入、催更对照、SQLite 路线反证）/ Claude Code（单清单行为实证）/ Cyrene（状态升格先例）——file:line 全集见 §1 对照表。UI 常驻条（2026-12-13）：结构主参照 ZCode `docs/design/v2/tui-todo-display.md`，OpenCode `composer/region.tsx:499-513` + `feature-plugins/sidebar/todo.tsx` + `util/todo.ts:25-30` 行为层补盲；dsh 无流外常驻面（行为层实证）。
