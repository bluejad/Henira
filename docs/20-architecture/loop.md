# Agent Loop 设计

> 依据原则 **P6（loop 状态机 + 中断纪律）**、**P8（一切皆插件）**、**P9（红线）**。
> 定位：`plugin-loop` 是**官方 loop 插件**（官方预设默认装载；D-112 起为**壳核心内圈件**——不可停用/卸载/整包替换，其槽可被槽级补丁覆盖（心脏强化卡，D-109/D-112），原「可被整包替换」语义退役）。
> 状态：**已定稿**（2026-11-14 收口：忙时投递与插话、步数上限，D-045；2026-11-16 收口：三缝载荷类型；**2026-12-14 goal 批补记：queue v3 + `loop/idle` 边沿缝**，见 §1 末与 §4 表；**2026-12-14 晚 UI 改形：排队可见面由贴输入卡的通栏列表改为胶囊 + 向上弹面板**——纯呈现层，队列语义/接口不变；**2026-12-15 v2.1 补记：`cancelCurrentTurn` 宿主取消保留队列（park）**，见 §1）。loop 是全框架语义最重的插件，实施顺序放在其余语义插件之后。

---

## 1. 状态机（已定的两级结构）

```
turn（用户回合）
 └── step（一次模型请求周期）
      ├── request → 流式响应 → 纯文本：累加 → 结算 assistant/message → turn 可能结束
      └── request → 流式响应 → tool_calls：执行工具 → 结果回灌 → 下一个 step
```

- **Phase**：`idle | running`，per-phase AbortController；取消原因闭合计入 `turn/end.reason`（[session.md](./session.md) §2.4）；
- **空完成重试一次（D-095）**：模型返回「正文空白、无工具调用、`finishReason: "stop"`」的空完成时，原步重发一次（再落一条 `request/header` 留审计痕）；二次仍空 = `EMPTY_COMPLETION` 错误行收尾（**不落空 assistant/message**，派生历史无痕）+ 回合以 `error` 收束。不重试：`finishReason: "length"`（思考吃满输出预算，重发无益）、`"content-filter"`、正文空但有 `tool_calls`（工具轮合法形态）。此前空完成照常落一条空 assistant 行、回合 `completed`——用户零反馈，且正是 D-094（Kimi 切模型后 400）事故的源头形态；派生层的剔除（session.md §4）兜住模型历史，本条把「用户看得到什么」补齐。
- **inbox 唯一投递 = 排队（D-045）**：运行中 `send(prompt)` 进队列（闲时直接开新回合；回合结束后队列头部依次自动开新回合；**D-086：冲刷产生的回合在 `user/message` 带 `queueId` = 条目 id**——客户端把排队回执对回回合，直接发送 / 插话 / promote 不带）；队列条目可**"立即发送"（插话）**——该条在**下一个 step 边界**进场（工具结果落定后、下一次模型请求前，不打断正在执行的工具），落 `user/message` 按同轮时间线记账，**不新增账本事件类型**（队列状态不进事件账本，P9-1）；每条插话落账后广播 bus 事件 `user/steer`（观察者据此重置回合内状态——D-065 插话重置的观察口）；排队条目持久化在会话目录 `queue.json`（tmp+rename 原子重写），重启恢复。**队列可见面（E1，2026-11-20）**：`LoopService.pending()/remove(entryId)` 读删两能力 + 每次队列变更（入队/升格/删除/claim/冲刷）广播 bus 事件 `queue/changed`（载荷 = 当前条目快照）——server/sdk 经既有 `state.updated` 帧并线 `SessionState.queue` 推排队卡 UI（投影态非账本事实，P9-1 不变）；REST 面 `DELETE /api/sessions/:id/queue/:entryId` 与 prompt `steer` 参数同批落码。**中断冻结（2026-11-20）**：队列非空时中断 = 冲刷守卫接住不带走队列（否则 abort 信号传入冲刷循环，条目「生而为 abort」——user 行落账、零回复）；`LoopService.paused()/resume()` 冻结判据与显式恢复（resume 取队头开新回合，回合末照常自动续冲；冻结期间 `send()` 新消息 = 解冻开跑），UI 暂停横幅判据经 `SessionState.queuePaused` 同批并线；REST 面 `POST /api/sessions/:id/queue/resume`。**立即发送 = 抢占式升格（2026-11-20，`LoopService.promote(entryId)`）**：停止当前回合并等待收尾（abort 带 promote 标记——守卫据此不置冻结态，抢占不产生暂停横幅）+ 以该条原文开新回合（模型/思考覆盖随行）+ 此刻才从队列摘除（条目不存在直接 false，不 abort 任何在跑回合）；剩余条目原位不动、原序保留，提升回合结束后照常自动续冲；闲时可点（preempt 变 no-op）。与插话分工：`steer()` 不打断当前（step 边界进场，steer 徽章），`promote()` 打断 + 独占新回合；REST 面 `POST /api/sessions/:id/queue/:entryId/promote`。
  **queue v3 + goal-round 条目（2026-12-14，goal 批；评审批 I-1/I-2/I-3 回写；契约定稿见 [interfaces.md](./interfaces.md) goal 段）**：`QueuedKind` 加 `"goal-round"`（**写入版本 = 3**，读侧 version≤3 兼容——kind 增 notice / goal-round、prompt 条目可带 source）——自动续跑轮的投递条目，带 `source / goalId / round` 对账键。与既有 kind 的三点分派差异：①**入队保留来源（评审批 I-2 已实装）**——`send()` 普通分支忙时入队此前不存 source，冲刷时开场 `user/message` 落回 `send`（账实错位）；v3 起条目可带 source（持久化 + 冲刷透传，notice 既有行为推广到普通条目）；②**冻结语义按 kind 分派**——prompt 闲时 `send` = 解冻开跑（用户主动 = 重新上路），goal-round 冻结只入队不解冻（点火权归人类：用户中断后自动轮不得自己开跑）；③**守卫（评审批 I-1 已实装）**——不可删（`service.remove` 对 goal-round 拒；UI 排队卡 goal-round 行无行级操作）不可提升（notice 同款：自动意图不抢占），唯一例外口 `remove(id, { by: "plugin-goal" })`（goal 插件过期条目自查 / 重启清队专用）。**`loop/idle` 边沿缝**：冲刷链死透 + 队列空 + 未冻结的边沿广播总线事件 `loop/idle`（载荷空；不落账本，`queue/changed` 同类投影态）——此前链死无任何广播，闲边沿只能轮询（loop 忙等轮询是已知债务）；消费者 = goal 驱动器（唯一投轮触发点），未来 breaker / skills 可复用。**goal 槽缺席守卫（M-8，2026-12-14 评审批回写）**：冲刷链消费队头 goal-round 前查 `cx.get("goal")`：goal 件停用 / 子 harness / 自定义清单（槽缺席）时该条摘除丢弃并继续（不发 user/message、不开回合）——残留自动轮不能靠「重启清队」（那只在 goal 插件装载时跑一次）兜底；槽在册照常进场折算。
  **宿主取消保留队列（`LoopService.cancelCurrentTurn`，v2.1——goal 宿主暂停用，对应 dsh `agent.cancel({kind:"user"},{keepInbox:true})`）**：只中止当前冲刷链的当前回合并等链收尾（Promise 落定 = 链死透）；**不广播 `compaction/stop`（不是用户停止钮）、不置 `queuePaused`**。链收尾时若还有 pending 条目 → 置进程内 `queueParked`（保留、不自动起链、不亮「已中断」冻结横幅）——「等下一次唤醒」；唤醒入口 = 用户 prompt 的 `send`（新消息入队尾后从队头 FIFO 冲刷：保留条目先跑）、`resume()`、`run()`、`promote()`。park 期间 goal-round / notice / compact 入队照常只入队不解冻（不 wake）；无在跑链时 `cancelCurrentTurn()` 为 no-op。`interrupt()` 不变（用户停止 = compaction/stop + 队列非空冻结）。宿主经 `LoopService.parked()` 读该投影位并并入 `SessionState.queueParked`（非账本事实，session-events.ts）——排队 UI 据此在 busy=false 时仍显示待办（角标「待唤醒」+ 面板说明/「继续发送」= `resume()` 唤醒），旧「已中断」冻结角标仍只跟 `queuePaused`。

## 2. 中断纪律全家桶（已定，测试逐条锁定）

| #   | 纪律                                                                           | 防的事故                                        |
| --- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| 1   | 掐流后**先查 `aborted` 再诊断**错误                                            | "干净收尾"被误判 retryable → 停止变自动重发     |
| 2   | 清 **dangling tool_calls**（有 call 无 result 的从派生历史移除并合成错误结果） | 下次请求 400                                    |
| 3   | 工具执行与信号**竞速**，中断合成结果走正常结算                                 | 界面留"运行中"残影                              |
| 4   | inflight 事件**兜底补发**                                                      | 客户端缺收尾事件卡死                            |
| 5   | 错误**落盘为事件**                                                             | 报错回合无收尾 → 僵尸状态                       |
| 6   | 队列非空时中断 = **冻结不冲刷**（`resume()` 显式恢复）                         | abort 传入冲刷 → 条目生而为 abort（落账无回复） |

## 3. 流式合并（已定）

- loop 是增量合并的**唯一**地点：16ms 窗口内同 kind（text delta / tool delta）攒批发事件；
- 首包不等待（定时器与首事件竞速）；
- 下游（server SSE、SDK）不再各自攒批。

## 4. 暴露的缝（P8 插件挂载点；waterfall / bail）

| 缝                    | 时机                                                                           | 典型插件                                        |
| --------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| `loop/pre-step`       | 每步请求前（已派发，2026-11-26）                                               | 压缩（压力检查 + 投影）、注入提醒               |
| `loop/request-failed` | 请求失败后（已派发，2026-11-26）                                               | 溢出恢复（压缩后原步重发）                      |
| `loop/request`        | 请求配置定稿前（文档位；暂无派发、无消费者）                                   | 改写温度/截断/工具清单投影                      |
| `tools/pre-execute`   | 工具执行前（归 plugin-tools，D-027）                                           | 权限闸、沙箱闸（见 tools-approval.md）          |
| `tools/post-execute`  | 工具执行后（归 plugin-tools，D-027）                                           | 结果剪枝、检查点捕获                            |
| `loop/turn-stopping`  | 回合将结束（**bail** 模式，可否决，D-012①）                                    | 熔断续跑（`plugin-breaker`，✓ D-065）、排队消费 |
| `loop/idle`           | 链死 + 队空 + 未冻结的边沿广播（总线事件，非 waterfall；✓ goal 批 2026-12-14） | goal 驱动器投轮（§1 末）                        |

**缝载荷类型（定稿 · 2026-11-16；2026-11-26 压缩批扩载，接口形状同 [interfaces.md](./interfaces.md) protocol 段）**：

```ts
// loop/pre-step（waterfall）：每步请求前——压缩预算投影与提醒注入在此改写
interface PreStepValue {
  messages: ModelMessage[]; // 本步将发送的派生历史
  tools: WireToolSchema[]; // 本步工具清单投影
  model: ModelConfig; // 即将请求的模型（阈值按它算）
  reasoningEffort?: ReasoningEffort;
  sessionId: string;
  turn: string;
  step: number;
  context: ContextReading; // 计量读数（used / size / pressure / hardLimit / outputBase / estimated / parts / suspicion）
  budget: ContextBudget; // 本次请求的预算（retain / headMin / summaryOut / outputBase…）
  signal: AbortSignal; // 回合中断信号（摘要请求随之中断）
}
// loop/request-failed（waterfall）：请求失败后——置 retry:true = 已处理，原步重发
interface RequestFailedValue {
  error: LlmError;
  turn: string;
  step: number;
  retries: number; // 本步已重试次数
  messages: ModelMessage[];
  tools: WireToolSchema[];
  model: ModelConfig;
  reasoningEffort?: ReasoningEffort;
  sessionId: string;
  context: ContextReading;
  budget: ContextBudget;
  signal: AbortSignal;
  retry?: boolean; // 监听器置 true
}
// loop/request（waterfall）：请求对象定稿前——温度 / 上限 / 投影改写
interface RequestValue {
  request: LlmRequest;
}
// loop/turn-stopping（bail）：回合将结束——返回 Veto{by, reason, resume?} 否决并续跑（D-012①）
interface TurnStoppingValue {
  turn: string;
  reason: TurnEndReason;
}
```

_已定稿：死循环熔断 → 官方插件，走 `loop/turn-stopping`（bail）缝（2026-11-11）。**✓ 生产消费者已落码**（`plugin-breaker`，D-065 批：回合内提醒 + 回合尾否决双机制；内核每回合只查一次缝 = 每回合至多一次否决干预）。_
_已定稿：bail 的 `Veto` 形状 = `{ by, reason, resume? }`（[interfaces.md](./interfaces.md) §kernel、[principles.md](./principles.md) P7，2026-11-12）。_
_已定稿：基底系统提示由官方 loop 插件在会话初始化注入（一条 `system/message`；组装规则见 [session.md](./session.md) §4，2026-11-13）。_
_已定稿：忙时投递唯一化 = 排队持久化（`queue.json`）+ 条目"立即发送"插话（step 边界进场，不打断工具）；步数上限机制可选、默认不设（主循环 / 子智能体均不设），token 硬顶不做归压缩预算（D-045，2026-11-14）。落盘串行化（D-092 决定 6，2026-11-27）：`queue.json` 的每次写排进同一条链——冲刷链摘条与并发入队的两次落盘曾各写各的（tmp+rename 交错：Windows 上 rename 撞替换窗口报错、内容还可能是旧快照）。_
