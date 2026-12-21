# 长时目标设计（`plugin-goal`）

> 依据原则 **P1（事件溯源）**、**P6（loop 状态机）**、**P8（一切皆插件）**、**P9（红线）**。
> 定位：`plugin-goal` 是**官方外圈插件**（进出厂清单；可停用；停用后带 `goal/*` 事件的账本照常打开——事件由 session 包注册为基础事件，`ignorable: true`，I-11 同款；停用即无自动续跑，目标停留在当前态）。
> 状态：**已批准 · 工作稿 v1.4**（2026-12-13 起草，同日项目所有者授权助手代批——自审通过零修改；参数 256 / 3 / 24 标注活体定标）。**v2.2（2026-12-21，§5 活体定标收官）**：双参数真 goal 定标完成、缺省保留——① `maxRounds` 预算熔断：2 轮心跳目标（目标按设计永不结束、模型依规不报阻）烧满 2/2 后引擎自动 `blocked{round-limit}`，dock 目标详情原文「Goal reached its configured limit of 2 rounds.」；② `blockedThreshold=3`：100 行目标 3 轮预算，诚实模型恰在第 3 轮（roundsStarted 3/3）被放行报阻、dock「已阻塞」+ 自述原因。轮次计数两场逐轮精确（3/3、2/2，无跳轮无重复轮）。**v1.1（2026-12-14，落码前取证修订）**：dsh goal 包四件源码逐行核读——§1 对照表补全、§5 blocked 判定改 dsh 同款、§6 六增量事件改 `goal/change` 单事件全量快照、§7 五工具改三工具。**v1.4（2026-12-14，独立评审修订）**：goal-reviewer 全量评审（C-1 竞态 + I×6 + M×10）后回写——§3/§7 steer 计入人类回合（代码行为正确、文档矩阵失真）、§4 在飞守卫 + 驱动重入闸已落码、§7 对账键口径改 goalId/round、§9 补差异 12、§10 补评审新增测试判据、§11 补挂账两条。名单与形状边界由 **D-099** 定死；本文把生命周期与机制落细，实施缺口回写本页。**v1.9（2026-12-14，评审批挂账批 M-8/M-9/M-10）**：M-8 loop 冲刷时 goal 槽缺席丢弃残留 goal-round；M-9 损坏态经 `SessionState.goal` 占位可见 + `goal/reset` 清除重建恢复缝；M-10 GoalDock 行为锁核对（既有用例）。**v2.0（2026-12-15，用户拍板 goal UI 缺口批）**：GoalDock 编辑态加「轮次预算」输入（maxRounds 上调入口）；UI 目标动作回执改 `GoalActionResult`（失败带 `code` + `error`，面板内联展示）。**v2.1（2026-12-15，用户拍板暂停即止轮）**：宿主 `pause` 当场中止在跑回合（dsh `agent.cancel({kind:"user"},{keepInbox:true})` 对齐）；模型自己在回合内 pause 不中止；队列条目 park 等下一次唤醒（不置 `queuePaused` 冻结）。**v2.1 评审修复（2026-12-15，收尾独立评审）**：`blockedReason` 改按 phase 配套（blocked 中 edit 合法且 fold 强制保留同一原因——此前真账本上预算耗尽后无法 edit/resume）；`pause` 的 sweep/cancel 移出 serialize 链（否则与在跑 update_goal 工具循环等待），并发 resume 有栅栏与补唤醒。
>
> 事实来源：**dsh goal 包源码（唯一结构参照，file:line 见 §1）** + Claude Code headless goal 行为层 + 本仓 D-099 讨论结论。**OpenCode / ZCode 无此物**（如实记录，D-066）。

---

用户给模型立一个**长时目标**：目标未达成时，引擎在回合空闲后自动开下一轮继续推进（用户不必盯着催），直到模型宣示完成、连续无进展判 blocked、或轮次预算耗尽；**任何重启/异常都不自动复活续跑——点火权始终在人类手里**。

## 1. 对照表（触碰面 × 各家做法 + 证据）

| 触碰面             | dsh（唯一结构参照）                                                                                                                                                                                                                                         | Claude Code（行为层）                     | OpenCode / ZCode |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------- |
| **创建**           | 模型在**人类回合**调 `create_goal`（需 direct-human 鉴权）[dsh] `goal/tool-goal/src/authority.ts:99-102`、`index.ts:225`                                                                                                                                    | headless 场景以 prompt 目标驱动（行为层） | **无此物**       |
| **持久状态机**     | active / paused / blocked / complete（durable）[dsh] `goal/goal/src/types.ts:45-50`；迁移合法性 fold 校验 [dsh] `fold.ts:223-245`                                                                                                                           | —                                         | 无此物           |
| **续跑激活**       | **armed 易失位（进程内、不持久）**：agent idle + armed + active → driver 注入 `<goal_round>` 提示自续一轮 [dsh] `goal/goal-round-driver/src/index.ts:146-221`                                                                                               | —                                         | 无此物           |
| **轮次记账**       | 轮次由带 goal source 的 user/message 折算 [dsh] `goal/goal/src/fold.ts:323-333`；默认预算 256 轮 [dsh] `goal/goal/src/index.ts:241,252`                                                                                                                     | —                                         | 无此物           |
| **blocked 判定**   | ≥3 连续轮 blocked 才成立（模型单轮自判不算）[dsh] `tool-goal/src/index.ts:39,287-294`                                                                                                                                                                       | —                                         | 无此物           |
| **预算耗尽**       | 自动 block `round-limit` [dsh] `goal-round-driver/src/index.ts:182-188`                                                                                                                                                                                     | —                                         | 无此物           |
| **重启语义**       | durable 态由日志 fold 重建；**activation 一律回 disarmed**，须人类 resume 重新点火；模型不得 resume paused [dsh] `goal/goal/src/index.ts:259-261`、`driver index.ts:456-459`、`tool-goal index.ts:270-276`                                                  | —                                         | 无此物           |
| **每轮保险**       | 轮前强制会话落盘检查点 [dsh] `driver index.ts:150-162`；max-tokens 结束即 disarm [dsh] `:349-351`                                                                                                                                                           | —                                         | 无此物           |
| **与 todo 关联**   | **零数据关联**，独立投影 key [dsh]（todo/goal 各自独立）                                                                                                                                                                                                    | —                                         | 无此物           |
| **工具形态**       | **三工具**：`get_goal` / `create_goal` / `update_goal`（单工具 + `action` 枚举 edit / pause / resume / complete / blocked）[dsh] `tool-goal/src/index.ts:196-324`；**clear 无模型工具**（纯远程 / UI 面）[dsh] `goal/src/index.ts:435-450 @Remote('clear')` | —                                         | 无此物           |
| **变更持久化形状** | 单事件 `goal/change` 全量快照（op 区分 + 快照 + 计数 + 时间戳；clear 带 tombstone），fold 严格校验（revision 严格 +1、edit/pause/resume/complete/block 不得改 objective 与 maxGoalRounds、计数与时间戳单调）[dsh] `goal/src/fold.ts:188-308`                | —                                         | 无此物           |
| **CAS 并发**       | 每次变更带 `{id, revision}` 比对，过期 revision 拒（`GOAL_STALE_REVISION`）[dsh] `goal/src/index.ts:459-469`                                                                                                                                                | —                                         | 无此物           |

**结构来源判定**：全部结构进口自 dsh goal 包（唯一实现家，四件 = goal 服务件 / goal-round-driver 驱动件 / tool-goal 工具件 / command-goal 命令件——本仓归并为单件 `plugin-goal`，todo 同款单件先例）；**参数（预算轮数 / blocked 阈值）自研活体定标**；**参照系差异（自研，如实记录）**：①续跑注入通道不走 dsh 的进程内 followup，走本仓 `loop.send` 队列（source 标 `goal-round`）；②"每轮前强制检查点"在本仓**不需要独立机制**——账本 append 即 fsync（P1 写入半边），天然满足 dsh 检查点想要的安全性；③dsh 另有 command-goal（/goal 命令）与 edit 之外的远程编辑面，本仓 v1 不设命令件。

## 2. 定位与边界

- **是**：长时目标的**续跑引擎**——"持续把某个目标往达成了推"的自动化，含轮次预算、熔断、终局判定。
- **不是**：①不是 todo（todo 管步骤清单，模型手维护；goal 管目标与续跑，引擎驱动——dsh 零关联实证）；②不是 schedule（定时触发是时间驱动的另一件事，维持 backlog）；③不是 jobs（无非模型后台负载）；④不是 plan（D-099）。

## 3. 生命周期与状态机

**持久层（落账本，重启可重建）**：

```
active ──pause──▶ paused ──resume──▶ active
   │                                    │
   ├──≥3 连续 blocked──────────▶ blocked ──resume（预算未耗尽）──▶ active
   ├──预算耗尽──────────────▶ blocked{reason:"round-limit"}
   ├──模型宣示完成────────────▶ complete
   └──clear（人类撤目标）────▶ （终局，可再 create 新目标）
```

**易失层（进程内，重启即失）**：`armed`（已点火，驱动器会续跑）/ `disarmed`（默认）。规则照抄 dsh：创建即 armed；**任何回合异常终止（含 max-tokens 收尾）、任何重启、终局达成都回 disarmed**；resume 仅人类可操作且仅持久态允许时合法（模型永远不能自己 resume paused）。

armed × 本仓 `turn/end.reason` 七值映射（dsh 只有三值 reason，此表为本仓落实）：

| reason                   | armed  | 依据                                                                                                            |
| ------------------------ | ------ | --------------------------------------------------------------------------------------------------------------- |
| `completed`              | 保持   | 正常收尾——驱动器接续下一轮（dsh 主路径）                                                                        |
| `max-tokens`             | disarm | dsh 同款 [dsh] `driver index.ts:349-351`                                                                        |
| `aborted`（用户停止）    | disarm | 人类意志压过自动续跑；目标停驻当前相位，横幅「继续」钮 = 人类重新点火                                           |
| `error` / `blocked`      | disarm | dsh `agent/error → disarm` 同款从宽 [dsh] `driver index.ts:262-265`                                             |
| `interrupted` / `forked` | 不适用 | 只由 session 补写产生，loop 不发（protocol/loop.ts:14）；fork 子会话 armed 天然不继承（进程内字段不随账本复制） |

- 本仓映射（v1.4 修正——代码一直如此实现且与 dsh 同构，本表原写「仅 send」是失真）：dsh 的"人类回合"判定 = 当前回合内出现过人类输入（`hasDirectHumanInput` [dsh] `authority.ts:79-83`；dsh 的 followup/steer 缺省解析为 user，源码注释 76-77 行）。本仓同构 = 回合内出现过 `source:"send"` **或 `source:"steer"`** 的 user/message（用户插话后模型在该回合获得 create/edit/pause/resume 授权——插话即人类意志）；notice / goal-round 不算。`create_goal` / `pause` / `resume` / `clear` 只在人类回合可调；`complete` / blocked 上报允许在 goal-round 回合内。

## 4. 续跑驱动

- 条件三缺一不可：`armed` + 持久态 `active` + **回合空闲**（无运行回合、队列无待冲条目——含压缩队列，照 D-092 一条 FIFO 纪律）；
- 动作 = `loop.send(goalRoundPrompt, { source: "goal-round", goalId, round: n+1, ...快照 })`——走既有忙时投递队列（notice 通道同款：忙时入队、空闲开新回合、冻结只入队不解冻），**不新造投递语义**（D-045 唯一投递纪律沿用）；
- `goalRoundPrompt` = 目标全文 + 当前轮次 + 预算余量 + 纪律句（"这是自动续跑轮；若目标已达成宣示 complete，若确认无法推进说明原因（将计入 blocked 判定），否则继续推进"）；
- 模型选择 = 现有输入框模型/思考/权限记忆快照（subagent 通知投递同款，`promptOptions()`）；
- 空闲侦测 = 回合收尾 + 队列空的边沿触发（不轮询——loop 忙等轮询是已知债务，新件不做同款）。

**投递细节（本仓落实，dsh followup inbox 的对应物）**：

- **队列条目扩型**：`QueuedKind` 加 `"goal-round"`（queue.json v3——kind 增 notice / goal-round、prompt 条目可带 source；读侧 version≤3 兼容）——条目带 `source / goalId / round`（折算与投递校验的对账键）。prompt 条目 source 现已全链透传（入队持久化 → 冲刷改写开场来源；评审批 I-2 补齐——`send()` 普通分支曾丢 source，落账开场恒回 `send`）；goal-round 条目**不可删、不可提升**（notice 同款守卫；remove 的唯一例外口 `by:"plugin-goal"` 供 goal 插件过期自查 / 重启清队——评审批 I-1），排队卡照常渲染（用户看得见自动轮在排队）但不给行级操作（排队卡 goal-round 行无三钮、徽章「自动续跑」）；
- **投递时校验**：条目从入队到进场之间目标可能已变（pause / block / clear / edit / 预算耗尽）。goal 插件监听自身 `goal/changed` 与总线 `queue/changed`，对在队 goal-round 条目逐条复核（相位 active、goalId/revision 未进、round = 折算值 + 1），失效即 `loop.remove(by:"plugin-goal")`——过期自动轮不进场。**双触发互斥（评审批 I-5 已落码）**：`loop/idle` 与 `goal/changed` 双触发在 `promptSnapshot` 的 await 窗口交错曾可双投同一轮——驱动器重入闸（`driving` 标志）串行化；投轮前查账本「当前目标最后一条 goal-round 的回合已收尾（有 turn/end）」（在飞守卫），未收尾不投。剩余窗口（回合已在跑时被 host pause）v2.1 已收口：宿主 pause 落账后由 `cancelCurrentTurn` 当场中止当前回合并 park 剩余队列；模型自身 pause 不中止（armed 已失、跑完即停，最多语义损失一轮，不记损坏）；不再挂账 §11；**进场分类（评审批 I-5②，2026-12-14 补齐）**：在飞轮落地时 `classifyGoalRound` 三判——`admit`（active + goalId 匹配 + 轮号接续 + 未超预算 → 折算）/ `stale`（目标已撤·换代·非 active·超预算 → **良性跳过，不折算也不停驻**）/ `corrupt`（同目标 active 但轮号不接续 = 丢轮/重复轮 → 真损坏，停驻）。live 与重放共用同一分类，账实一致。补齐前「pause 后在飞轮落地」直接置 `foldBroken`（永久停驻，把「语义损失一轮」升级成账本损坏——服务端端点全链测试在全量负载下两次偶发失败即此路径）；
- **重启清队**：重启挂载后 armed 恒 disarmed，goal 插件开档重放时清掉队列中全部 goal-round 条目——「重启不复活」的队列半边（queue.json 持久化了自动轮意图，不清会在下一次人类 resume/发消息时被冲出来）；
- **宿主暂停即止轮（v2.1，对齐 dsh）**：dsh 在 `goal/changed` 收到 pause 且该变更不是 agent 自己发起时，若 agent 正在跑就 `agent.cancel({kind:"user"},{keepInbox:true})`（[dsh] `goal-round-driver/src/index.ts:305-311`）；模型自己在回合内 pause 不打断，当前回合正常完成（[dsh] 同文件测试 `:398-425`）。本仓映射：`GoalService.pause(ref, by)` 落账 `paused` + disarm 后，`by==="user"` 时先等待过期 goal-round 条目清掉（`sweepStaleGoalRounds`；`goal/changed` 现在也触发自查），再 `await deps.loop.cancelCurrentTurn()`；`by==="model"`（update_goal 工具）不中止当前回合。dsh 的原判据是「不是 agent 自己发起」；本仓没有 currentInitiator 等价物，按调用面映射 `by`：UI/REST = `"user"`，模型工具 = `"model"`。宿主暂停不挑回合类型——正在跑普通人类回合同样被中止（dsh 同条件）。**只把 CAS 校验 + `commit` 放进 serialize 串行链；sweep / `cancelCurrentTurn` 在链外**（v2.1 评审 P1）：否则在跑模型回合的 `update_goal`（也要排 serialize）会与 pause 形成「pause 等 loop 收尾、loop 等工具、工具等 serialize」循环死锁；链外先校验仍是同一目标的 paused（并发 resume/clear 后不再压回刚点燃的目标），cancel 收尾后若目标已成为 active+armed 且有 pending/park 待办，补一次 `loop.resume()` 唤醒（并发 resume 的「dsh resume 前暂停轮未收敛」路径）。新 loop 缝只中止当前回合并等链收尾，**不广播 compaction/stop、不置 queuePaused**；剩余队列入 park（保留、不自动冲刷、不亮「已中断」横幅），下一次唤醒（新用户 `send` 入队尾后从队头 FIFO 冲刷 / `resume()` / `run()` / `promote()`）继续。`GoalService.resume(...,"user")` 若队列有 pending（含 park/冻结待办）会调 `loop.resume()` 一并唤醒（dsh 的 resume 即 wake）。`cancelCurrentTurn()` 无在跑链时 no-op；`interrupt()` 语义不变（用户停止：发 compaction/stop + 队列非空冻结）。详见 loop.md §1。
- **goal 槽缺席的冲刷守卫（M-8，2026-12-14 评审批回写）**：loop 的冲刷链在消费队头 goal-round 前查 goal 槽是否在册（`cx.get("goal")` 可解）——goal 件停用 / 子 harness / 自定义清单（槽缺席）时该条直接摘除丢弃并继续下一条（不发 `user/message`、不开回合，仿 compact worker 缺席守卫）；槽在册则照常进场。**不能靠重启清队兜底**：清队只在 goal 插件装载时跑一次，停用后残留条目会在下一次刷新/发消息时被冲出；
- **空闲边沿事件**：loop 在「冲刷链死透 + 队列空 + 未冻结」的边沿广播 `loop/idle`（总线路径事件，不落账本——投影态纪律同 `queue/changed`）——driver 的唯一投轮触发点；人类 resume 的自查（UI 点「继续」时可能全闲）是唯一例外入口。同一时刻最多一个 goal-round 在飞：投轮前查账本「当前目标最后一条 goal-round 的回合已收尾（有 turn/end）」，未收尾不投。

## 5. 预算与熔断

| 参数                                 | 缺省                                                                                                                                                              | 出处                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `maxRounds`（单目标轮次预算）        | 256（dsh 同值；✅ 活体定标 2026-12-21 确认保留——2 轮心跳目标模型不报阻，烧满 2/2 引擎自动 `blocked`「Goal reached its configured limit of 2 rounds」，dock 即位） | [dsh] `goal/src/index.ts:241,252` |
| `blockedThreshold`（连续无进展轮数） | 3（dsh 同值；✅ 活体定标 2026-12-21 确认保留——诚实模型恰在第 3 轮被放行报阻，roundsStarted 3/3 逐轮精确）                                                         | [dsh] `tool-goal/index.ts:39,127` |
| 预算耗尽                             | 自动 `blocked{reason:"round-limit"}`，须人类 resume 且预算重置/上调后才续                                                                                         | [dsh] `driver:182-188`            |
| settings 覆盖                        | `plugins."plugin-goal".options.{maxRounds, blockedThreshold}`                                                                                                     | 本仓 settings 惯例                |

**blocked 判定（v1.1 修正——dsh 判定细节已见全文，照抄机制层）**：

- **机制层 = 工具闸轮数下限**：`update_goal action=blocked` 在 goal-round 回合内调用时，`roundsStarted < blockedThreshold` → 拒（错误明示「需要至少 N 轮；当前第 M 轮」）[dsh] `tool-goal/index.ts:287-294`；人类回合内报 blocked 不闸轮数（人类意志优先）；
- **「连续」是提示词纪律不是机制**：系统块写明「同一阻塞条件连续 ≥N 轮才许报 blocked；difficulty / uncertainty / useful remaining work 不算 blocked，须报告具体条件」[dsh] `tool-goal/index.ts:115-123`——连续性由模型自觉 + 轮数下闸兜底，引擎不做输出语义解析（原方案「显式说明计一次倾向、连续达阈值判 blocked」需要解析模型自然语言，比 dsh 机制层复杂且脆，作废）；
- 模型报的 blocked code 恒 `"model-reported"`，message = 模型给的具体条件 [dsh] `tool-goal/index.ts:297-300`；引擎自动 block 首版只有 `round-limit`（dsh 另有 `queue-failed` / `prompt-rejected`，属其 followup inbox 特有失败面，本仓队列语义不同，不进口——投递失败场景挂账 §11）；
- **熔断兜底**：模型永不报 blocked → 目标烧满 `maxRounds` → 自动 `blocked{round-limit}`。横幅轮数实时可见 + 人类随时 pause，够了。

## 6. 存储模型

**事件形状（v1.1 修正：六增量事件 → 单事件全量快照，dsh fold 同构）**（protocol 注册表新增，session 包注册基础事件校验器、`ignorable: true`，I-11 同款）：

```jsonc
{"type":"goal/change","ignorable":true,"data":{
  "turn":"t-…","step":0,
  "op":"create|edit|pause|resume|complete|block|clear",
  "goal":{"goalId":"g-…","revision":1,"phase":"active","text":"…","maxRounds":256,"blockedReason":{…}},
  "roundsStarted":0,"createdAt":…,"updatedAt":…,
  "summary":"…","by":"user|model|engine"          // summary 仅 complete；blockedReason 与 phase 配套：phase=blocked 必带（block 写入；blocked 中 edit 原样保留；离开 blocked 即无）
}}
// clear 为 tombstone：无 goal，带 cleared:{goalId,revision} + clearedAt（dsh 同构 fold.ts:141-153）
```

- **为何不用六增量事件**：dsh 的单快照 fold 每次变更自带完整状态与计数，严格校验成套进口（revision 必须 +1、edit/pause/resume/complete/block 不得改 objective 与 maxGoalRounds、roundsStarted/createdAt 不变、updatedAt 单调、pause 仅 active→paused、resume 限 active/paused/blocked 且预算未耗尽、create 要求 revision 1 + 零轮 + 无同 id 复用）[dsh] `goal/src/fold.ts:187-308`；六增量方案要逐 op 手写迁移规则且重放依赖顺序推理，fold 面大、无对应收益。与 `todo/write` 全量重写同哲学（最新快照即状态）；
- **blockedReason 与 phase 配套（v2.1 评审 P1，2026-12-15）**：`phase="blocked"` 的快照必须带 `blockedReason`，非 blocked 相位不得带；`op:"block"` 必带；`blocked` 中的 `op:"edit"`（如预算耗尽后上调 maxRounds）**原样保留** blockedReason（dsh `fold.ts:217-221` edit 不得改 phase/blockedReason），resume/complete 离开 blocked 则无。校验器此前写死「blockedReason 仅 op=block 可带」，使真账本上 blocked 后 edit 被拒（`GOAL_APPEND_FAILED`），预算上调→resume 的承诺路径走不通；fake session 单测无校验器故曾假绿（真 SessionStore 端到端用例已补）。**fold 与 validator 双防线**：fold edit 现拒绝改 blockedReason（`goal edit cannot change blockedReason`），validator 拒绝非 blocked 相位带 reason / blocked 缺 reason。
- **轮次不设独立事件**：每个续跑轮 = 一条 `user/message{source:"goal-round", goalId, round}`，折算即计数（dsh 同构 `fold.ts:315-334`：round 必须 = 折算值 + 1、goalId/revision 必须匹配当前目标，错序 = 账本损坏），且天然进会话账本叙事（用户看得到每一轮的输入）；
- **损坏与重建（M-9，2026-12-14）**：fold 重放失败或 apply/错序轮停驻后，`get()` 仍返回 undefined（fail-closed），但 `GoalService.broken()` 给出人读原因；`goal/changed` 改广播损坏占位 `{ broken: reason }`（`SessionState.goal` 的类型 = `GoalBanner | GoalBrokenState`），GoalDock 据此渲染损坏占位。人类确认后走 `GoalService.reset("user")`（REST 复用 `POST /goal/clear`）：追加 `goal/reset` 事件（append-only、`ignorable: true`）→ 重放到它时丢弃此前 goal 域累积、解除停驻，随后可再 create 新目标；旧账本不删不修，新事件类型由 session 包注册校验器；
- **持久态 = 事件重放**（迁移合法性校验随上款 fold 进口）；**armed 不落账**（进程内字段，重启即失——这是"重启不复活"的机制本体）；
- 无独立文件（D-099 同裁决策）。

## 7. 工具面

**v1.1 修正：五工具 → 三工具（dsh 同形）**。单 `update_goal` + action 枚举让模型一次调用携带 CAS ref，工具面小、描述集中；`update_goal` 形状在训练数据海量存在、模型先验最强（todo 批改名 `todo_write` 同一判据）。

| 工具          | 参数                                                                                                                                                                                                                                                                                           | 可调回合                                                                            | 作用                                                                                                                                                                                                                                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_goal`    | —                                                                                                                                                                                                                                                                                              | 任意                                                                                | 读当前目标（id / revision / 相位 / 轮数 / activation）——`update_goal` 的 CAS ref 来源                                                                                                                                                                                                                                                       |
| `create_goal` | `objective`（必填）、`max_goal_rounds?`                                                                                                                                                                                                                                                        | 仅人类回合（回合内出现过 `source:"send"` 或 `"steer"` 的 user/message）             | 立目标 → active + armed；已有非 complete 目标 → 拒（先 clear 或等 complete）[dsh] `goal/src/index.ts:310-311`                                                                                                                                                                                                                               |
| `update_goal` | `goal_id` + `revision`（CAS，必填）、`action`（必填枚举）、`objective?` / `max_goal_rounds?`（仅 edit）、`blocked_reason?`（仅 blocked，必填非空）、`summary?`（仅 complete：结果一句话，P3 复审 2026-12-18 补真字段——此前只能借 blocked_reason 传、schema 没说；blocked_reason 兜底保留一版） | edit / pause / resume 仅人类回合；complete / blocked 人类回合或当前 goal-round 回合 | edit = 改文本/预算（**上调预算的唯一通道**，resume 预算耗尽报错明示先 edit [dsh] `goal/src/index.ts:378-383`）；pause = active→paused + disarm；resume = paused/blocked→active + armed（**模型 resume paused 拒** [dsh] `tool-goal/index.ts:270-276`）；complete = 宣示完成（带 summary 自动取 objective）；blocked = 报阻（轮数下闸见 §5） |

- **clear 不设模型工具**：撤目标是人类意志，走 UI 端点（§8）——dsh 同款（clear 只有 `@Remote('clear')` 远程面，模型工具面无此物 [dsh] `goal/src/index.ts:435-450`）；
- **人类回合判定（v1.4 修正）**：当前回合内出现过 `source:"send"` **或 `"steer"`** 的 user/message（dsh `hasDirectHumanInput` 同构 [dsh] `authority.ts:79-83`——followup/steer 缺省解析为 user；本仓 `authority.ts` 实现 `send || steer`，行为正确、本表原写「仅 send」失真）。工具 execute 读账本当前 `turn/start` 之后的 user/message 序列自判（本仓 ToolContext 无回合信息，账本即真相）；
- **goal-round 回合判定（v1.4 口径修正）**：回合内出现过 `source:"goal-round"` 且 **goalId/round** 匹配当前目标的 user/message（dsh `isMatchingGoalRound` 同构 [dsh] `authority.ts:86-92`；本仓对账键只有 goalId/round——dsh source 三元组带 revision 而本仓 user/message 不落 revision，无法校验也不校验；revision 对账由队列条目的 `goalRevision` 在投递前完成，§4）；CAS 防陈旧由工具自身的 goal_id+revision 参数承担；
- **complete/blocked 的收尾注入**：goal-round 内宣示终局后，dsh 追加一条 wrapup 通知进上下文 [dsh] `tool-goal/index.ts:301-312`——本仓 v1 不做（终局后目标已 disarm、无下一轮，wrapup 的「收尾指引」无处安放；若活体发现模型终局后拖泥带水再进口，挂账 §11）；
- 常驻系统块 `goal/policy`（`todo/policy` 同款机制）：create 判据（直人类请求是长时目标即用，用户没说 goal 也可用）、重启后人类说「继续」→ update_goal resume 重新点火、blocked 纪律句（§5）、complete 判据（实打实达成才 complete）。D-100 铁律：只在缺席时补写一次（一次性缓存失效，todo/policy 同款已认定可接受）。

## 8. UI 呈现

**v1.2（2026-12-14 活体对照修订——dsh ui-goal 包源码取证后重做，v1.1 的「compaction 横幅同形」设计作废：那是没看 UI 层就拍的形状，dsh 实际产品长这样）**：

**v1.5（2026-12-14 用户拍板——条形改胶囊 + 面板，v1.3 的「36px 独立卡」形状作废）**：

- **v1.8（2026-12-14 实拍再指「胶囊太长了」）**：文本上限再收——goal 28ch→16ch、todo 46ch→20ch（todo 同步，v1.7 前它一直是 46ch）；展开面板仍显示全文。实测：宽/窄两档胶囊宽 goal 237px、todo 312px（原 327/507）。

- **v1.7（2026-12-14 实拍指认三处返工——v1.6 落地后用户实拍）**：①**面板标题不明显**——标题改 14px / 600 / 主文字 strong + 左侧图标（goal 用 TargetGlyph、todo 用 ListChecksGlyph）+ 底部分隔线；②**胶囊太宽、窄窗不跟中间栏缩**——胶囊/面板宽度改跟**中间栏（输入框列、对话列）**：composer-dock 用 ResizeObserver 写 `--henira-composer-inline-size`（内容盒宽），面板 `min-width/max-width: min(340/520px, var(...))`，胶囊 `max-width: 100%` + 文本 flex-shrink 省略；③胶囊文本上限 38ch→28ch；面板补 `box-sizing: border-box`（否则窄窗宽出 18px）。**未跟视口 70vw**（v1.6 前用 70vw，窗口被侧栏挤压时撑出中间栏被裁——实拍指认）；

- **v1.6（2026-12-14 实拍指认三处返工——v1.5 首版胶囊落地后用户实拍指认）**：①**两胶囊同行紧贴无间隙**——todo / goal 两件都是 `inline-flex`，同行零间距；间距放**前一个件（todo）的右边距** 8px（放后一个件的 margin-left 会在换行时缩进，实测证伪后改）；②**面板边距自造**——v1.5 首版自造了 fulltext / 动作行边距（内容贴边、动作行多余 margin），与 todo 面板不同族；v1.6 面板结构与取值**逐值照抄 `.henira-todo-panel*`**（面板 padding 8px / 条目行盒 padding 1px 8px + min-height 30px / foot padding 8px 8px 1px + border-top），不临场发明；③**编辑框窄成一条**——单行 input 装不下长目标；v1.6 改**多行 textarea**（面板吃满 `min(520px, 70vw)` 宽、随草稿长高、Enter 保存 / Shift+Enter 换行 / Esc 只取消编辑），dsh InlineEditor「随多行目标生长、动作留末行」同向。**另加面板标题行**（用户拍板：todo / goal 面板都加）——行盒沿用面板条目盒、字色降一档，不另造间距。教训归类：**没取证**（改形状前未逐值核对 todo 面板盒模型，凭印象写边距）。

- **收拢形态 = 胶囊（pill）**，与 TodoDock 同构（用户拍板：「目标条胶囊平时只读，点开后弹面板」）：内容自适应宽度、9999px 圆角、浮起影，靶心图标 + 相位标签 + 目标文本（截断）+ 展开箭头；**胶囊只读**（无行级操作）——编辑 / 放弃 / 暂停恢复全收进面板；
- **面板向上弹**（TodoDock panel 同款 disclosure：`role="group"` 不接管焦点、外点 / Esc 收起；输入区在页面底部，向上弹不遮输入）：标题行「目标详情」+ 目标全文行（可换行）+ 阻塞原因行（blocked 时，warn 语义，`role="alert"`）+ foot 动作行（✎ 编辑 / 🗑 放弃 / ⏯ 暂停恢复）；**编辑态在面板内**（多行 textarea + 保存/取消，Enter 保存 / Shift+Enter 换行 / Esc 取消编辑——非编辑态 Esc 才收面板）；
- **相位语义色**（守自家分工，todo 同款纪律）：进行中 = 主文字 strong；待点火 / 已暂停 = 次级灰；**已阻塞 = warn 琥珀**（goal blocked 本就是告警，与 todo「已中断」角标同例）；
- **goalId 变化重置面板态**（编辑草稿与展开态一并作废——新目标身份，防旧草稿 Enter 写到新目标上，v1.2 纪律沿用）；
- **损坏占位（v1.9 / M-9）**：`SessionState.goal = { broken: reason }` 时 GoalDock 仍渲染胶囊（`data-phase="broken"`，warn 语义色）——相位「已损坏」+ 文本「目标记录损坏，点开恢复」；面板显示原因行（`role="alert"`）+ 唯一动作「清除并重建」（confirm 守卫，调 `goalClear` → 服务端损坏态下走 `reset`）；不渲染 edit / pause / resume；
- **v2.0（2026-12-15 用户拍板 goal UI 缺口批）**：①编辑态加「轮次预算」数字输入（初值当前 `maxRounds`，正整数）——保存把草稿合成为 `goalEdit(sessionId, {text, maxRounds})`，服务 `edit` 的 `maxRounds` 通道即预算上调入口；②UI 目标动作（edit / pause / resume / clear，损坏态 clear 重建同）回执改 `GoalActionResult = {ok:true} | {ok:false, code, error}`——失败在目标面板内联 `role="alert"` 行显示 `error（code）`；编辑保存失败留在编辑态、成功才退出；动作开始清旧错，成功后保持清空；
- **v2.1（2026-12-15 暂停即止轮）**：宿主暂停 → 回合被中止；剩余队列条目 park 后**不消失**——`SessionState.queueParked` 投影让排队胶囊在 `busy=false` 时仍可见，挂「待唤醒」角标（不是旧「已中断」冻结角标），面板显示「队列已保留…」并保留「继续发送」钮（=`resume()` 唤醒）；目标胶囊照常显示「已暂停」+ 恢复钮；
- **本形状是对 dsh GoalBar 的有意偏离**（§9 差异 13）：dsh 是常驻条形、行级动作条上直达；本仓收成胶囊 + 面板与 composer.dock 既有两件（QueueDock / TodoDock）同族——输入区上方三件形态统一，胶囊只读降低视觉常驻压力；行为层（相位矩阵 / CAS / confirm / pendingRef / complete 不渲染）不变。

**v1.3（2026-12-14 实拍返工——v1.2 只取了 dsh 的行为层与结构，没取形状层；用户实拍「素框灰方块」后补取证 `GoalBar.module.css` 全文重做）**：

- **形状层照 dsh 实测值**（[dsh] `ui-goal/src/client/GoalBar.module.css:19-132`）：条 = **36px 高独立卡**（`border: 0` + 浮起影 `--dsw-elevation-panel` + 菜单面底，本仓映射 `--henira-card-bg` + `--henira-shadow-composer`；v1.2 的「描边 + 暖灰面」是自造形状）、左内衬 12px / 右 5px、元素间距 10px、相位标签 **13px/24px medium 主文字**（与 Todo/Queue 卡标题同族，dsh 注释 `GoalBar.module.css:54-55`）、目标全文 **13px/20px 次要文字**单行截断、动作区间距 8px、图标钮 **28×28 纯圆**（透明底无边框，hover 才出底色且限 `@media (hover: hover)`）；图标统一 14px（v1.2 动作钮用 13px，与 dsh 不符）；
- **编辑态条身可长高**（`height: auto` + `min-height: 36px` + `align-items: flex-end`，动作钮贴末行）[dsh] `GoalBar.module.css:89-96`；
- **⚠ 按钮规则必须带 `.henira-app button.` 前缀**：全局基线 `.henira-app button`（`styles/06-controls.css:2`，特异性 0,2,1）会压掉无前缀的 (0,1,0) 规则 → 渲染成「素框灰方块」。v1.2 实拍事故根因即此（`border/background/padding/border-radius` 四属性全被基线接管）；同款坑本仓已两次写成注释（`06-controls.css:36-38`、`composer/25-todo.css:17-19`），**本条规则用 `.henira-app .henira-goal-dock button.henira-goal-iconbtn`（0,3,1）稳压基线**，不依赖样式表导入顺序。教训归类：**没取证**（本仓按钮基线与 dsh 形状层都未取证就落码）。

- **会话目标条** = `composer.dock` 第三官方条目（order 5，排队面板之下、最贴输入卡）——dsh `conversation.input.dock`（ui-goal `GoalBar.tsx:134-173`，order 10）行为层同形：goal 靶心图标 + 相位标签（进行中 / **待点火**（active+disarmed 单独文案——重启不复活的 UI 面）/ 已暂停 / 已阻塞）+ **目标全文**（截断，title 带阻塞原因）+ 三图标钮：**✎ 编辑**（条内 inline 改目标文本，Enter 保存 / Esc 取消）/ **🗑 放弃**（confirm 守卫）/ **⏯ 暂停恢复单钮**（armed→暂停、其余→恢复；activation 未到时 disabled）[dsh] `GoalBar.tsx:43-173`；
- **complete 不渲染条**（完成即消失；无目标 / 插件缺席同样不渲染）[dsh] `GoalBar.tsx:87`——v1.1 的「complete 横幅摘要收展」作废；
- **轮数不上条**（N/M 轮只随 goal-round 提示与模型回执出现）[dsh] `GoalBar.tsx:30-41`——v1.1 的「第 N/M 轮」文案作废；
- **防连点**：pendingRef 关掉同渲染窗口 + 按钮态下一渲染才禁（快速连点不重复提交同一 CAS）[dsh] `GoalBar.tsx:60-72`；**goalId 变化重置本地编辑态**（防旧草稿 Enter 写到新目标上）[dsh] `GoalBar.tsx:53-58`；
- **编辑动作 = REST `POST /api/sessions/:id/goal/edit {text?, maxRounds?}`**（v1.2 新增文本；v2.0 扩 maxRounds——至少给一个，文本非空 / maxRounds 正整数；服务内部取 current ref，`GoalActor:"user"`——模型侧 edit 走 `update_goal action=edit` 不受影响）；对齐 dsh「goal 可编辑」（截图实证：用户对条上的目标直接改）；
- **创建不进条**：模型工具 `create_goal`（人类回合）/ UI 命令挂账（dsh 用 `/goal` 命令 `GoalCommandInputView`——本仓 v1 不做命令件）[dsh] `ui-goal/src/client/index.ts:9`；
- 数据通道照旧：plugin-goal 广播总线 `goal/changed`（banner 含 activation）→ 宿主桥进 `SessionState.goal`（state.updated 推送）；重启初值宿主问询一次；banner 不落账本（durable 相位以账本为准）；
- goal_round 的 user 行照常投影 UserRow（source 徽章「自动续跑」）；标题派生把 `goal-round` 计入合成来源；
- goal-round 的 user/message 落 `user/message`（折叠后条目 id = 队列条目 id），排队卡照常渲染（用户看得见自动轮在排队）但不可删不可提升。

## 9. 与 dsh 的差异登记

| #   | 差异                                                                                                                                      | 理由                                                                                                                                                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 续跑注入走 `loop.send` 队列，非进程内 followup                                                                                            | D-045 唯一投递纪律；忙时入队语义免费获得（D-092 一条 FIFO）                                                                                                                                                                                          |
| 2   | 不做独立"每轮前强制检查点"机制                                                                                                            | 账本 append 即 fsync，dsh 检查点的安全性本仓天然满足                                                                                                                                                                                                 |
| 3   | blocked 判定照 dsh 机制层（工具闸轮数下限 + 提示词纪律），引擎不做输出语义解析                                                            | dsh 判定细节已见全文（v1.1）；「连续」靠纪律句，预算兜底熔断                                                                                                                                                                                         |
| 4   | 参数缺省照抄 dsh（256 / 3）但标注活体定标                                                                                                 | 结构进口、数值本地化（D-066 分界）                                                                                                                                                                                                                   |
| 5   | complete/blocked 上报允许 goal-round 回合内（dsh 同），create/pause/resume/clear 仅人类回合                                               | dsh authority 同构（authority.ts:110-116）                                                                                                                                                                                                           |
| 6   | clear 走 UI 端点不设模型工具；UI edit 改文本或 maxRounds（v2.0 起，编辑态一次提交 `{text, maxRounds}`；仍走人类 UI 端点，非模型工具）     | 撤目标是人类意志（dsh 同款 clear 仅远程面）；dsh GoalBar onEdit 只改 objective（slots.ts:53）；maxRounds 人类上调入口是 v2.0 缺口补齐                                                                                                                |
| 7   | goal-round 过期条目投递时丢弃（goal 插件监听 queue/changed 与 goal/changed 双触发自查 remove，v2.1 补齐），不做 dsh 式账本级 corrupt 标记 | 本仓投影无 failure 通道；队列校验拦截在前，账本层只存对账键                                                                                                                                                                                          |
| 8   | ~~pause 不中止在跑的 goal-round 回合~~ 已对齐（v2.1）：宿主（`by:"user"`）pause 中止当前回合、链收尾后 park 队列；模型自身 pause 不中止   | dsh `goal-round-driver/src/index.ts:305-311` host-pause `agent.cancel({kind:"user"},{keepInbox:true})`；本仓以 `LoopService.cancelCurrentTurn()` 落成——不置 `queuePaused`，pending 留到下一次唤醒                                                    |
| 9   | 无 wrapup 收尾注入、无 command-goal 命令件、无 queue-failed/prompt-rejected 引擎 block                                                    | 终局后无下一轮；命令与队列失败面属 dsh followup inbox 特有，本仓队列语义不同                                                                                                                                                                         |
| 10  | 驱动单件化：goal 服务 / 工具 / 驱动器归并 `plugin-goal` 单件（dsh 四件）                                                                  | D-049 按族分包判据——goal 无跨包消费者（server 端点经 goal 服务槽），单件先例 = todo                                                                                                                                                                  |
| 11  | 阻塞原因内联进目标全文 + 相位标签取告警色                                                                                                 | dsh 只把阻塞原因放 `title` 提示、条身不着色（`GoalBar.tsx:130,136`）；本仓条上直接可读（截图复盘时用户不必 hover），语义色只用相位标签一处                                                                                                           |
| 12  | resume 对 active+armed 目标拒绝（GOAL_INVALID_TRANSITION）                                                                                | dsh 同场景抛 "already active and armed"（`goal/src/index.ts:375-376`）；v1.3 实现曾放行白烧一个 revision，评审批 M-4 对齐                                                                                                                            |
| 13  | 收拢形态 = 胶囊 + 向上弹面板（v1.5 用户拍板），动作收进面板                                                                               | dsh GoalBar 是常驻条形、行级动作条上直达（`GoalBar.module.css`）；本仓 composer.dock 三件（Queue/Todo/Goal）形态统一成「胶囊 + disclosure 面板」族——输入区上方视觉减负；行为层（相位矩阵 / CAS / confirm / pendingRef / complete 不渲染）与 dsh 不变 |

## 10. 测试判据（映射 roadmap M5）

- [ ] 生命周期迁移矩阵：create → 续跑 N 轮 → complete / blocked / pause / resume / clear 各景，`goal/change` op 序列逐字比对（含 fold 非法迁移拒绝：pause 仅 active、resume 预算闸、edit 不改定义）；
- [x] 预算：maxRounds 耗尽自动 blocked{round-limit}；resume 被预算闸拦；上调后可续（v2.1 评审 P1：真 SessionStore 上 blocked → `/goal/edit {maxRounds}` → `/goal/resume` 全链通过，blockedReason 保留到 resume）；
- [ ] blocked 工具闸：goal-round 内 roundsStarted < 3 拒、人类回合不闸、blocked_reason 缺失拒；
- [ ] 鉴权矩阵：create/edit/pause/resume 人类回合外拒；模型 resume paused 拒；complete/blocked 过期 CAS ref 拒；
- [ ] 重启不复活：重启后 durable 相位复原、armed 恒 disarmed、模型调 update_goal resume(paused) 拒、人类 resume 可续、队列残留 goal-round 条目被清；
- [ ] 投递纪律：忙时续跑轮入队不插队（D-045/D-092 一条 FIFO）、冻结只入队；
- [ ] 过期条目：入队后目标 pause/block/clear/edit → 条目被 remove 不进场；round 错序条目不进场；
- [ ] 活态：goal/changed → SessionState.goal 全字段（含 activation）；重启挂载初值并入；
- [ ] 停用插件：带 `goal/*` 事件旧账本照开（I-11）。
- [ ] 并发纪律（评审批 C-1）：并发双变更一成一败（GOAL_STALE_REVISION）、账本无重复 revision、fold 不损坏；变更操作全走 service 内串行链；
- [ ] 队列守卫（评审批 I-1）：goal-round 不可删不可提升（service.remove 拒 / promote 拒）；例外口 `by:"plugin-goal"` 放行插件自查；
- [ ] 队列 v3（评审批 I-2/I-3）：prompt 条目 source 入队持久化 + 冲刷透传开场来源；queue.json version = 3；goal-round 对账键校验器（goal/change op↔字段交叉 + user/message 键配套）直测；
- [ ] 端点分型（评审批 I-6③）：无当前目标 409 GOAL_NOT_FOUND、goal 槽缺席 404 GOAL_UNAVAILABLE（未测）、会话不存在 404、edit 空 body/字段非法 400（`{text?, maxRounds?}` 至少一个）、GoalError 409 带 code；edit 改文本 revision+1；pause→pause 拒；四动作全链（server.test.ts）；
- [x] GoalDock 行为锁（评审批 M-10）：goalId 变化重置编辑态；pendingRef 双击去重。
- [x] goal 槽缺席冲刷守卫（评审批 M-8）：loop 冲刷 goal-round 时 goal 槽缺席 → 丢弃（不开回合、不落 user/message）；槽在册 → 照常进场折算。
- [x] fold 损坏可见化与重建（评审批 M-9）：`broken()` 原因、`goal/changed` 占位 → `SessionState.goal`、GoalDock 占位 + 重建钮、`goal/reset` 重放解除停驻、损坏态 `clear` 端点 → `reset`。
- [x] goal UI 缺口（v2.0，2026-12-15）：GoalDock 编辑态 maxRounds 输入 → `goalEdit(patch)`；REST `/goal/edit` 接受 `{text?, maxRounds?}`（至少一个、非法 400）；SDK 双形态四动作回执 `GoalActionResult`，失败 `code + error` 在面板内联显示。
- [x] 暂停即止轮（v2.1，2026-12-15）：宿主 pause 落账后 `cancelCurrentTurn` 中止在跑回合并等链收尾；模型侧 pause 不中止；待办 park 不丢（`paused()` 仍 false + 不亮已中断横幅），新用户 send 先跑保留条目、resume 唤醒；`cancelCurrentTurn` 无链 no-op、不发 compaction/stop；pause 时过期 goal-round 条目被清掉。
- [x] v2.1 评审修复（2026-12-15，独立评审 P1/P2）：①blocked 中 edit maxRounds 在真 SessionStore 下通过（validator 按 phase 校验 blockedReason；fold edit 保持同一原因）——真 server 全链 blocked → edit → resume；②pause 的 sweep/cancel 移出 serialize 链，与在跑 update_goal 不互锁（旧 CAS ref 立即 GOAL_STALE_REVISION、并发 resume 可完成且不被压回）；③goal-round FIFO/冻结只入队、promote 拒、过期轮序错位直测补齐。

## 11. 非目标 / 挂账

- 多目标并行（单会话同一时刻一个 active goal——首版硬限，多目标待真实需求）；
- goal 与 todo 的联动（"goal 驱动主线重写"——等两者都有活体后观察是否需要）；
- 进度百分比 / ETA 类呈现（无可靠依据，不做）；
- 参数终值（256 / 3 / 24 步催更同批活体定标回写）。
- 队列投递失败的引擎 block（queue-failed / prompt-rejected——本仓队列语义下的对应失败面待活体识别）；
- 终局 wrapup 收尾注入（§7）；/goal 命令件（dsh GoalCommandInputView 同物）。

---

> M-8 / M-9 / M-10（评审批挂账）已收口于 v1.9：见 §4 冲刷守卫、§6 损坏与重建、§8 损坏占位、§10 判据。

## 12. 落地分批（一批全量）

单批交付（比 subagent 批 1 小——无续聊 / fork / 面板类二期件）。顺序先文档后代码（本文件 v1.1 + interfaces.md goal 段定稿 → 落码）：

| 步  | 内容                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | protocol：`goal.ts`（类型 + 常量 GOAL_ROUND_SOURCE / 缺省参数）、`loop.ts`（QueuedKind v3 + 条目字段）、`server-events.ts`（SessionState.goal）、session-title 合成来源            |
| 2   | session：`goal/change` 校验器注册（ignorable）+ user/message 校验器扩 `goalId/round` 可选字段                                                                                      |
| 3   | loop：queue v3（goal-round 条目入队/守卫/冲刷带 source）+ `loop/idle` 边沿广播 + 冻结语义按 kind 分派                                                                              |
| 4   | plugin-goal 包：fold + GoalService（CAS + armed）+ 三工具 + 人类/goal-round 回合鉴权 + goal/policy 块 + 驱动器（idle 点火 / 预算 block / 过期条目自查 / 重启清队）+ prompt 渲染    |
| 5   | 接线：preset + server（工厂 case、goal/changed 桥、三端点、子 harness 拦截名单）+ sdk 同构                                                                                         |
| 6   | web-ui：GoalDock（composer.dock 条目，dsh GoalBar 同形）+ UserRow「自动续跑」徽章 + locale（zh）+ client 四方法                                                                    |
| 7   | 文档收口：README（判据↔测试映射）、tools/{get_goal,create_goal,update_goal}.md、interfaces.md goal 段回写实装注记、五文档计数（packages/plugins/principles/50-open/INDEX/roadmap） |

测试判据 = §10 全绿 + 全仓四闸（typecheck / test / check:docs / check:ui-locale / check:deps）。

**待落码时定稿的点**：①UserRow 徽章渲染位置（web-ui source 映射处，落码时对齐现有 notice / steer 徽章件形）；②GoalBanner 住 composer 的具体槽位（CompactionBanner 渲染处旁，落码时对齐）；③`SYNTHETIC_USER_SOURCES` 现有成员核对（session-title.ts:34）；④cli 装配链是否经 sdk runtime（todoPlugin 只在 server/sdk 出现，cli 零改动预期核实）。

---

**参照系底账**：dsh goal 包（唯一结构来源，全集 file:line 见 §1）/ Claude Code（headless 目标行为层）/ OpenCode·ZCode（**参照系无此物**，已如实记录）。
