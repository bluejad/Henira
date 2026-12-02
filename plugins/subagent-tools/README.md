# @henira/plugin-subagent-tools

子代理控制工具件（M5 批 1）：`subagent` / `list_agents` / `wait_agent` / `interrupt_agent` 四工具（`subagent_fork` / `send_message` 随批 2）。**父 harness 专用**——子 harness 不装本件，工具面里没有 `subagent`，深度 1 由此结构性锁死（subagent.md §10）。

- 设计文档：[subagent.md](../../docs/20-architecture/subagent.md) §5（工具契约）/ §5.7（静态描述 + 指引走 system/message）
- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) subagent 段
- 派发不过审批（`isConcurrencySafe`，权限检查下沉到子代理的工具）；描述是静态文本——工种列表与派发指引由服务件写 `system/message`（key `subagent/agents` / `subagent/guidance`，同名最新者胜）
- `wait_agent` = 让出回合直到有输入（插话 / notice 才算；普通排队与 compact 意图不算），不消费输入、不回报告——报告永远走 notice

## 用法

由宿主 defaultPreset 装配，不自用：

```ts
import { subagentToolsPlugin } from "@henira/plugin-subagent-tools";

createHarness().use(subagentToolsPlugin()); // inject: ["subagents", "config", "tools"]
```

`settings.plugins["plugin-subagent"].options.modelSelection: false` = dsh 式整体关闭调用级 `model`（参数从 schema 消失）；缺省开。

## 文件 ↔ 设计

| 文件     | 职责                                                                        |
| -------- | --------------------------------------------------------------------------- |
| index.ts | 四工具 schema + 运行时（dispatch 回指 callId / wait 语义 / interrupt 词表） |

## 测试 ↔ 判据

服务件与投影侧的判据测试住 `@henira/plugin-subagent` 与 `@henira/server`（工具件薄壳，行为断言在 `subagents` 槽的集成测试：packages/server/src/subagent.test.ts 四景）。
