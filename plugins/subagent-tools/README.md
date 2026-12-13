# @henira/plugin-subagent-tools

子智能体控制工具件（M5 批 1）：`subagent` / `list_agents` / `interrupt_agent` + 批 2 的 `subagent_fork` / `send_message` 五工具；`wait_agent` **缺省不注册**（2026-12-03 B+A：ZCode 弃阻塞等的同路——派完收工、报告通知开新回合；设置 `waitTool: true` 才给，窗口上限硬钳 60s）。**父 harness 专用**——子 harness 不装本件，工具面里没有 `subagent`，深度 1 由此结构性锁死（subagent.md §10）。

- 设计文档：[subagent.md](../../docs/20-architecture/subagent.md) §5（工具契约）/ §5.7（静态描述 + 指引走 system/message）/ §3.10（参考基线：**主参考 [dsh]**，例外取 [ZCode] 并注明）
- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) subagent 段
- 派发不过审批（`isConcurrencySafe`，权限检查下沉到子智能体的工具）；描述是静态文本——工种列表与派发指引由服务件追加模型专用注记（`user/message` + `source="subagent-agents"` / `"subagent-guidance"`，投影不产行、前缀只增不改；2026-12-13 缓存铁律，原 `system/message` 同名覆盖口径作废）；指引含守夜纪律（「别 sleep 别轮询，结束回合等 notice」——配套 bash sleep ≥25s 硬闸，见 plugin-shell-tools README）
- `wait_agent`（`waitTool: true` 才注册）= 让出回合直到有输入（插话 / notice 才算；普通排队在等待期间升格为插话并叫醒；compact 意图不算），不消费输入、不回报告——报告永远走 notice；窗口 10–60s，不允许「守着等」几分钟
- `settings.plugins["plugin-subagent"].options.waitTool: true` = 打开 `wait_agent`（缺省不注册）；窗口上限 60s 由常量钳死
- UI 停止按 runId 直达（2026-12-03 二修）：服务件 `interruptByRunId` 是停止按钮的唯一正道，失败当场露错不吞
## 用法

由宿主 defaultPreset 装配，不自用：

```ts
import { subagentToolsPlugin } from "@henira/plugin-subagent-tools";

createHarness().use(subagentToolsPlugin()); // inject: ["subagents", "config", "tools"]
```

`settings.plugins["plugin-subagent"].options.modelSelection: false` = dsh 式整体关闭调用级 `model`（参数从 schema 消失）；缺省开。

## 文件 ↔ 设计

| 文件     | 职责                                                                               |
| -------- | ---------------------------------------------------------------------------------- |
| index.ts | 工具 schema + 运行时（dispatch 回指 callId / wait 语义（缺省关）/ interrupt 词表） |

## 测试 ↔ 判据

服务件与投影侧的判据测试住 `@henira/plugin-subagent` 与 `@henira/server`（工具件薄壳，行为断言在 `subagents` 槽的集成测试：packages/server/src/subagent.test.ts 四景）。
