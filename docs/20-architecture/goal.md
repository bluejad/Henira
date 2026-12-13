# 长时目标设计（`plugin-goal`）

> 依据原则 **P1（事件溯源）**、**P6（loop 状态机）**、**P8（一切皆插件）**、**P9（红线）**。
> 定位：`plugin-goal` 是**官方外圈插件**（进出厂清单；可停用；停用后带 `goal/*` 事件的账本照常打开——事件由 session 包注册为基础事件，`ignorable: true`，I-11 同款；停用即无自动续跑，目标停留在当前态）。
> 状态：**已批准 · 工作稿**（2026-12-13 起草，同日项目所有者授权助手代批——自审通过零修改：迁移矩阵/armed 语义/工具权限表/判据覆盖逐项核对一致；参数 256 / 3 / 24 标注活体定标）。名单与形状边界由 **D-099** 定死（goal 新增、结构参照 dsh goal 包、参数自研活体定标）；本文把生命周期与机制落细，实施缺口回写本页。
>
> 事实来源：**dsh goal 包源码（唯一结构参照，file:line 见 §1）** + Claude Code headless goal 行为层 + 本仓 D-099 讨论结论。**OpenCode / ZCode 无此物**（如实记录，D-066）。

---

用户给模型立一个**长时目标**：目标未达成时，引擎在回合空闲后自动开下一轮继续推进（用户不必盯着催），直到模型宣示完成、连续无进展判 blocked、或轮次预算耗尽；**任何重启/异常都不自动复活续跑——点火权始终在人类手里**。

## 1. 对照表（触碰面 × 各家做法 + 证据）

| 触碰面 | dsh（唯一结构参照） | Claude Code（行为层） | OpenCode / ZCode |
| --- | --- | --- | --- |
| **创建** | 模型在**人类回合**调 `create_goal`（需 direct-human 鉴权）[dsh] `goal/tool-goal/src/authority.ts:99-102`、`index.ts:225` | headless 场景以 prompt 目标驱动（行为层） | **无此物** |
| **持久状态机** | active / paused / blocked / complete（durable）[dsh] `goal/goal/src/types.ts:45-50`；迁移合法性 fold 校验 [dsh] `fold.ts:223-245` | — | 无此物 |
| **续跑激活** | **armed 易失位（进程内、不持久）**：agent idle + armed + active → driver 注入 `<goal_round>` 提示自续一轮 [dsh] `goal/goal-round-driver/src/index.ts:146-221` | — | 无此物 |
| **轮次记账** | 轮次由带 goal source 的 user/message 折算 [dsh] `goal/goal/src/fold.ts:323-333`；默认预算 256 轮 [dsh] `goal/goal/src/index.ts:241,252` | — | 无此物 |
| **blocked 判定** | ≥3 连续轮 blocked 才成立（模型单轮自判不算）[dsh] `tool-goal/src/index.ts:39,287-294` | — | 无此物 |
| **预算耗尽** | 自动 block `round-limit` [dsh] `goal-round-driver/src/index.ts:182-188` | — | 无此物 |
| **重启语义** | durable 态由日志 fold 重建；**activation 一律回 disarmed**，须人类 resume 重新点火；模型不得 resume paused [dsh] `goal/goal/src/index.ts:259-261`、`driver index.ts:456-459`、`tool-goal index.ts:270-276` | — | 无此物 |
| **每轮保险** | 轮前强制会话落盘检查点 [dsh] `driver index.ts:150-162`；max-tokens 结束即 disarm [dsh] `:349-351` | — | 无此物 |
| **与 todo 关联** | **零数据关联**，独立投影 key [dsh]（todo/goal 各自独立） | — | 无此物 |

**结构来源判定**：全部结构进口自 dsh goal 包（唯一实现家）；**参数（预算轮数 / blocked 阈值 / 提醒文本）自研活体定标**；**参照系差异（自研，如实记录）**：续跑注入通道不走 dsh 的进程内 followup，走本仓 `loop.send` 队列（source 标 goal）；"每轮前强制检查点"在本仓**不需要独立机制**——账本 append 即 fsync（P1 写入半边），天然满足 dsh 检查点想要的安全性。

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

- 本仓映射：dsh 的"人类回合"判定 = 当前回合发起 source 为 `send`（用户输入，非 notice / goal-round / steer——loop 既有 source 词表可判）；`create_goal` / `pause` / `resume` / `clear` 只在人类回合可调；`complete` / blocked 上报允许在 goal-round 回合内。

## 4. 续跑驱动

- 条件三缺一不可：`armed` + 持久态 `active` + **回合空闲**（无运行回合、队列无待冲条目——含压缩队列，照 D-092 一条 FIFO 纪律）；
- 动作 = `loop.send(goalRoundPrompt, { source: "goal-round", goalId, round: n+1, ...快照 })`——走既有忙时投递队列（notice 通道同款：忙时入队、空闲开新回合、冻结只入队不解冻），**不新造投递语义**（D-045 唯一投递纪律沿用）；
- `goalRoundPrompt` = 目标全文 + 当前轮次 + 预算余量 + 纪律句（"这是自动续跑轮；若目标已达成宣示 complete，若确认无法推进说明原因（将计入 blocked 判定），否则继续推进"）；
- 模型选择 = 现有输入框模型/思考/权限记忆快照（subagent 通知投递同款，`promptOptions()`）；
- 空闲侦测 = 回合收尾 + 队列空的边沿触发（不轮询——loop 忙等轮询是已知债务，新件不做同款）。

## 5. 预算与熔断

| 参数 | 缺省 | 出处 |
| --- | --- | --- |
| `maxRounds`（单目标轮次预算） | 256（dsh 同值起步，活体定标后回写） | [dsh] `goal/src/index.ts:241` |
| `blockedThreshold`（连续无进展轮数） | 3（dsh 同值） | [dsh] `tool-goal/index.ts:39` |
| 预算耗尽 | 自动 `blocked{reason:"round-limit"}`，须人类 resume 且预算重置/上调后才续 | [dsh] `driver:182-188` |
| settings 覆盖 | `plugins."plugin-goal".options.{maxRounds, blockedThreshold}` | 本仓 settings 惯例 |

"无进展"的判定首版从简：模型在 goal-round 内显式说明无法推进（结构化回答或结尾语义）计一次 blocked 倾向，连续达阈值判 blocked；工具在跑 / 有产出差异的精细判定挂账（§12）。

## 6. 存储模型

**事件形状**（protocol 注册表新增，session 包注册基础事件校验器、`ignorable: true`）：

```jsonc
{"type":"goal/created","data":{"turn":"t-…","goalId":"g-…","text":"…","maxRounds":256}}
{"type":"goal/paused","data":{"goalId":"g-…","by":"user"}}
{"type":"goal/resumed","data":{"goalId":"g-…","by":"user"}}
{"type":"goal/blocked","data":{"goalId":"g-…","reason":"no-progress|round-limit","detail":"…"}}
{"type":"goal/completed","data":{"goalId":"g-…","summary":"…"}}
{"type":"goal/cleared","data":{"goalId":"g-…","by":"user"}}
```

- **轮次不设独立事件**：每个续跑轮 = 一条 `user/message{source:"goal-round"}`（带 `goalId` / 轮次），折算即计数——与 dsh fold 同构（`fold.ts:323-333`），且天然进会话账本叙事（用户看得到每一轮的输入）；
- **持久态 = 事件重放**（fold 迁移合法性校验同 dsh：pause 仅 active→paused、resume 限 active/paused/blocked 且预算未耗尽）；**armed 不落账**（进程内字段，重启即失——这是"重启不复活"的机制本体）；
- 无独立文件（D-099 同裁决策）。

## 7. 工具面

| 工具 | 可调回合 | 作用 |
| --- | --- | --- |
| `create_goal` | 仅人类回合（source=send） | 立目标（text + 可选 maxRounds）→ active + armed |
| `pause_goal` | 仅人类回合 | active → paused（自动续跑停） |
| `resume_goal` | 仅人类回合 | paused/blocked → active + armed（预算未耗尽；耗尽须先上调 maxRounds） |
| `clear_goal` | 仅人类回合 | 撤目标（终局，账本留档） |
| `complete_goal` | goal-round 或人类回合 | 模型宣示完成 → complete（带 summary） |

工具描述纪律句：blocked 判定说明（"连续 3 轮无法推进将自动 blocked；单轮说明即计一次倾向"）、预算提示（"剩余 N 轮"随 goal_round 注入）。

## 8. UI 呈现

- goal_round 的 user/message 行照常渲染（来源徽章"自动续跑"）；
- 状态横幅（复用 compaction 熔断横幅件）：active 时"目标推进中 · 第 N/M 轮"、blocked 时原因 + 「继续」钮（= 人类 resume，预算重置确认）、complete 时摘要收展；
- 无独立面板（v1）。

## 9. 与 dsh 的差异登记

| # | 差异 | 理由 |
| --- | --- | --- |
| 1 | 续跑注入走 `loop.send` 队列，非进程内 followup | D-045 唯一投递纪律；忙时入队语义免费获得（D-092 一条 FIFO） |
| 2 | 不做独立"每轮前强制检查点"机制 | 账本 append 即 fsync，dsh 检查点的安全性本仓天然满足 |
| 3 | "无进展"首版 = 模型显式说明 + 连续计数，不做产出差异检测 | dsh 判定细节未见全文，先从简活体定标；精细判定挂账 |
| 4 | 参数缺省照抄 dsh（256 / 3）但标注活体定标 | 结构进口、数值本地化（D-066 分界） |
| 5 | complete/blocked 上报允许 goal-round 回合内（dsh 同），create/pause/resume/clear 仅人类回合 | dsh authority 同构（authority.ts:110-116） |

## 10. 测试判据（映射 roadmap M5）

- [ ] 生命周期迁移矩阵：create → 续跑 N 轮 → complete / blocked / pause / resume / clear 各景，事件序列逐字比对；
- [ ] 预算：maxRounds 耗尽自动 blocked{round-limit}；resume 被预算闸拦；上调后可续；
- [ ] blocked 阈值：连续 3 轮才成立、中断计数归零、单轮自判不生效；
- [ ] 重启不复活：重启后 durable 态复原、armed 恒 disarmed、模型调 resume_goal 拒、人类 resume 可续；
- [ ] 投递纪律：忙时续跑轮入队不插队（D-045/D-092 一条 FIFO）、冻结只入队；
- [ ] 停用插件：带 `goal/*` 事件旧账本照开（I-11）。

## 11. 非目标 / 挂账

- 多目标并行（单会话同一时刻一个 active goal——首版硬限，多目标待真实需求）；
- 产出差异式"无进展"精判（模型显式说明 + 计数先行）；
- goal 与 todo 的联动（"goal 驱动主线重写"——等两者都有活体后观察是否需要）；
- 进度百分比 / ETA 类呈现（无可靠依据，不做）；
- 参数终值（256 / 3 / 24 步催更同批活体定标回写）。

---

**参照系底账**：dsh goal 包（唯一结构来源，全集 file:line 见 §1）/ Claude Code（headless 目标行为层）/ OpenCode·ZCode（**参照系无此物**，已如实记录）。