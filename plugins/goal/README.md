# plugin-goal

长时目标件：自动续跑 / 终局判定 / 预算熔断——人类（或模型在人类回合）立一个目标，回合空闲后引擎自动开下一轮推进，直到模型宣示完成、连续无进展判 blocked、或轮次预算耗尽；**任何重启 / 异常都不自动复活续跑，点火权归人类**。结构进口 dsh goal 包（唯一参照家）。D-099 / [goal.md](../../docs/20-architecture/goal.md)。

## 职责

- 提供 `goal` 服务槽（`GoalService`：get / broken / reset / create / edit / pause / resume / complete / block / clear，全 CAS）——server 四端点（`POST /api/sessions/:id/goal/{edit,pause,resume,clear}`）是唯一跨包消费者；`broken()` 暴露 fold 停驻原因、`reset(by)` 追加 `goal/reset` 清空 fold 解除停驻（M-9，仅损坏态允许；REST clear 在损坏态走它）；
- 注册三工具：`get_goal` / `create_goal` / `update_goal{action}`（dsh 同形；edit / pause / resume 仅人类回合，complete / blocked 允许 goal-round 回合，模型 resume paused 拒）；
- 续跑驱动器：`loop/idle` 边沿（链死 + 队空 + 未冻结）投下一轮（`loop.send` + `source:"goal-round"`，档位快照随行）；预算耗尽自动 `blocked{round-limit}`；过期队列条目自查清理（相位 / CAS revision / 轮序；`queue/changed` 与 `goal/changed` 双触发）；
- 持久态 = 账本 `goal/change` 单事件全量快照重放（`ignorable: true`；迁移合法性 fold 严格校验，dsh fold 同构）；armed（易失点火位）是进程内字段不落账——「重启不复活」的机制本体；重启挂载清掉队列残留的 goal-round 条目；
- `armed × turn/end.reason`：completed 保持、其余（max-tokens / aborted / error / blocked）disarm——人类意志与异常压过自动续跑；
- 向账本补一条常驻系统块 `system/message{key:"goal/policy"}`（create 判据 / 重启后 resume 重新点火 / blocked 纪律 / complete 判据）；
- 每次持久变更与 armed 翻转广播总线 `goal/changed`（宿主桥进 `SessionState.goal` → 横幅；compactionBreaker 同款活态通道）。

- 宿主暂停即止轮（v2.1）：`GoalService.pause(ref, "user")` 落账后先清过期 goal-round，再 `await loop.cancelCurrentTurn()` 中止在跑回合；模型自己在回合内 `update_goal action=pause` 不中止。队列 pending park（保留、不自动冲刷、不置 `queuePaused`），下一次唤醒（新用户 send 先跑保留条目 / `resume()` / `run()` / `promote()`）继续；UI 的 goal resume（user）若队列有 pending（含 park/冻结待办）会调 `loop.resume()` 一并唤醒。

明确不做：多目标并行（单会话一个 active goal）、产出差异式无进展精判（blocked 判定 = 工具闸轮数下限 + 提示词纪律，dsh 机制层）、clear 模型工具（撤目标是人类意志）、/goal 命令件、终局 wrapup 注入、queue-failed/prompt-rejected 引擎 block（均挂账 goal.md §11）。

## 契约

- 事件词表：`goal/change`（`ignorable: true`，session 包注册基础事件——停用本件后旧账本照常打开，I-11）；`goal/reset`（M-9 重建点：`{ at, by? }`，`ignorable: true`，重放到它时丢弃此前 goal 域累积并解除停驻）；`user/message` 扩可选 `goalId` / `round`（source="goal-round" 时必带——轮次折算的唯一凭据）。形状见 [interfaces.md](../../docs/20-architecture/interfaces.md) goal 段。
- 服务槽：`goal`（protocol SlotMap 在册）。inject：`session`（落账 + 轮折算实时性）/ `tools`（注册工具）/ `config`（参数）/ `loop`（投递与忙闲判定）——无 loop 提供者 → 装配层预检不装载（D-049）。
- 三工具标 `isConcurrencySafe`：只追加自有事件、会话 append 串行化（todo 同款理由，D-039 默认放行层——ask 模式下不弹审批卡）。
- 子 harness 不装本件（宿主拦截名单，与 subagent 族同款——自动续跑只属顶层会话）。
- 依赖缝：`session/appended`（session 批同批新增——goal-round 的 user/message 由 loop 落账，本件实时感知推进内存 fold，否则驱动器会重投同一轮）；`loop/idle`（loop 批同批新增——链死 + 队空 + 未冻结的边沿广播）；`LoopService.cancelCurrentTurn()`（v2.1——宿主暂停即止轮，dsh `agent.cancel({keepInbox:true})` 的 park 对应物）。

## 文件 ↔ 设计映射（goal.md）

| 文件 | 设计出处 |
| --- | --- |
| `src/index.ts`（装配出口） | goal.md §12 |
| `src/service.ts`（GoalService / armed / goal/changed 广播 / 纪律块） | goal.md §3 / §6 / §8 |
| `src/fold.ts`（纯重放 fold + 迁移合法性校验） | goal.md §6（dsh fold 同构） |
| `src/driver.ts`（idle 点火 / 预算熔断 / 过期条目自查） | goal.md §4 / §5 |
| `src/tools.ts`（三工具 + 鉴权矩阵） | goal.md §7 |
| `src/authority.ts`（人类回合 / goal-round 回合判定） | goal.md §7（dsh authority 同构） |
| `src/prompt.ts`（goal-round 提示 / goal/policy 文本） | goal.md §4 / §7 |

## 判据 ↔ 测试映射

| 判据（goal.md §10） | 测试 |
| --- | --- |
| 生命周期迁移矩阵 + 非法迁移拒绝 | `fold.test.ts`（pause 仅 active / resume 预算闸 / edit 不改定义 / clear tombstone / 轮序严格） |
| 预算：耗尽自动 blocked{round-limit}；resume 闸拦；上调后可续 | `index.test.ts` 预算熔断用例（fake）；`packages/server/src/server.test.ts` v2.1 评审 P1 真账本：blocked → `/goal/edit {maxRounds}` → `/goal/resume` 全链（校验器/append/重放） |
| blocked 工具闸（轮数下限 / reason 必填） | `index.test.ts` 鉴权矩阵用例 |
| 鉴权矩阵（人类回合 / goal-round / resume paused 拒 / stale CAS 拒） | `index.test.ts` 鉴权矩阵 + 过期 CAS 用例 |
| 重启不复活（相位复原 / armed 恒失 / 队列清残留 / 损坏账本 fail-closed） | `index.test.ts` 重启不复活两用例 |
| 投递纪律（回合内不提前投轮 / 忙时不投 / goal-round 同一条 FIFO / 冻结只入队） | `index.test.ts` 生命周期用例（busy 时不投）；`plugins/loop/src/loop-goal.test.ts`「投递纪律（§10 判据 6）」：goal-round + 普通 prompt 同一 FIFO、冻结只入队不解冻、resume 按队头顺序进场 |
| 过期条目（revision 过期 / 目标换代 / 轮序错位 → remove；相位非 active → pause 清条） | `index.test.ts` 过期条目用例（revision/换代/轮序）；v2.1 宿主 pause 用例（phase=paused 的队头被清、普通待办保留） |
| 活态广播（goal/changed banner 含 activation） | `index.test.ts` 生命周期用例 |
| 档位快照随轮（promptOptions 注入） | `index.test.ts` 投轮档位用例 |
| `goal/change` 校验器（op ↔ 字段交叉一致性） | `plugins/session/src/goal-validators.test.ts` 直测（goal/change 交叉 + user/message goal-round 键配套；评审批 I-6①） |
| 并发纪律（双变更一成一败 / fold 不损坏） | `index.test.ts` 并发纪律 describe（C-1 / 重入闸 / 在飞守卫 / armed 态 resume 拒） |
| server 端点分型（404 / 400 / 409 / 四动作全链） | `packages/server/src/server.test.ts` goal UI 端点 describe（评审批 I-6③） |
| GoalDock 行为（goalId 重置编辑态 / pendingRef 去重） | `plugins/web-ui/src/parts.test.tsx` GoalDock describe（评审批 M-10） |
| loop 侧守卫与 source 透传（remove 例外口 / promote 拒 / v3 契约） | `plugins/loop/src/loop-goal.test.ts` I-1（remove false、promote false、by:plugin-goal 例外口）/ I-2 source 透传 + `queue.test.ts` source 持久化用例（评审批 I-1/I-2） |
| goal 槽缺席冲刷守卫（M-8） | `plugins/loop/src/loop-goal.test.ts` M-8 用例（goal 槽缺席 → goal-round 丢弃不开回合；桩 goal 槽在册 → 照常进场） |
| fold 损坏可见化与重建（M-9） | `index.test.ts` 损坏占位/重建 describe；`plugins/session/src/goal-validators.test.ts` goal/reset 校验器；`packages/server/src/server.test.ts` 损坏态 snapshot + goal/clear 重建；`plugins/web-ui/src/parts.test.tsx` GoalDock 损坏占位 |
| goal UI 缺口（v2.0：预算上调入口 + 动作失败内联错误） | `packages/server/src/server.test.ts` `/goal/edit {text?, maxRounds?}` 全链；`plugins/web-ui/src/parts.test.tsx` GoalDock 轮次预算输入 + `GoalActionResult` 失败内联；`packages/sdk/src/goal-action.test.ts` HTTP client 形态回执（嵌入 SDK runtime 形态待补，见审查 P2） |
| 暂停即止轮（v2.1） | `plugins/goal/src/index.test.ts` 宿主 pause 调 `cancelCurrentTurn` / 模型 pause 不调 / user resume 唤醒 / goal/changed 双触发清过期条目 / **评审 P1：cancel 等待时 serialize 已释放（并发旧 ref 立即 stale、resume 可完成）**；`plugins/loop/src/loop-interrupt.test.ts` `cancelCurrentTurn` park（`parked()` true、`paused()` false）+ 新 send 按 FIFO 唤醒 + resume 唤醒 + 删空解除；`packages/server/src/server.test.ts` 真 server 链：暂停中止挂起回合、队列 `queueParked` 投影、下一次发送唤醒；`plugins/web-ui/src/parts.test.tsx` QueuePanel：park 时闲态胶囊可见「待唤醒」+ 继续发送钮 |
| 评审 P1（v2.1 文档回写）：`blockedReason` 与 phase 配套；blocked 中 edit 保留 | `plugins/session/src/goal-validators.test.ts`（blocked edit 合法 / 缺 blockedReason 拒 / 非 blocked 带 blockedReason 拒）；`plugins/goal/src/fold.test.ts`「blocked 中 edit 保留同一 blockedReason；改 blockedReason 拒」；`packages/server/src/server.test.ts` 评审 P1 真账本全链 blocked → edit → resume |

## 配置

```jsonc
// settings.json
{ "plugins": { "plugin-goal": { "options": { "maxRounds": 256, "blockedThreshold": 3 } } } }
```

`maxRounds`：单目标轮次预算缺省（dsh 同值起步）；`blockedThreshold`：blocked 工具闸轮数下限（dsh 同值）。两者标注**活体定标后回写 goal.md §5**。构造参数 `goalPlugin({ maxRounds, blockedThreshold })` 显式传入时优先于 settings（todo 同款纪律）；非法值（<1 / 非整）回落缺省。
