# @henira/plugin-subagent

子智能体编排服务件（M5 批 1，占 `subagents` 槽）：把一整段任务派给**独立子会话**——自己的账本、自己的上下文窗口、自己的循环与工具面。一律后台 job；报告只走 notice（经 loop 队列 `kind:"notice"` 条目，不解冻中断冻结）；**审批永不问**（快照内放行、快照外自动拒——`reason:"subagent-no-ask"`；`ask_user` 从子工具面结构性剔除）。

- 设计文档：[subagent.md](../../docs/20-architecture/subagent.md)（v1.4，四家亲证复核 + 所有者拍板 §3.9）
- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) subagent 段（`SubagentService` / `AgentHostService` / §19 拍板记录）
- 深度 1 是结构锁：子 harness 由宿主（`agentHost` 缝）装配且不装本族插件——子智能体的工具面里没有 `subagent`
- 并发 8 + FIFO 队列 32（per 父会话树）；重启恢复 = 父账本重建 + 懒挂载对账（`reconcile()`，宿主挂载后调用一次）

## 用法

由宿主装配（server / SDK runtime 的 defaultPreset），不自用；第三方宿主同权——提供 `agentHost` 槽 + 本工厂：

```ts
import { subagentPlugin } from "@henira/plugin-subagent";

createHarness().use(
  subagentPlugin({
    sources: { projectDir, userDir, plugins }, // 工种来源（宿主喂，P8：插件不 import config-loader）
    parentTools: () => parentTools(), // 提权闸基准（只能收紧）
    promptOptions: async () => parentMemory(), // 父会话当前记忆（权限快照 §8）
  }),
); // inject: ["agentHost", "config", "session", "loop"]
```

工种 = `agents/<名>.md`（frontmatter：name / description 必填，tools / disallowedTools / model / maxTurns 可选；正文 = 系统提示词）。来源五级：项目独立 > 项目插件（`pluginId:name`）> 用户独立 > 用户插件 > 内置（`general-purpose` / `explore`）。缺 description 跳过 + 诊断；同名裸名项目覆盖用户覆盖内置。

## 文件 ↔ 设计

| 文件      | 职责                                                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| index.ts  | 服务件：派发 / 名字分配 / 并发队列 / 结算（first-settle-wins）/ 通知 / 恢复对账；`finalizeEntry` 手工收口统一尾段（终态 → settleId → meta → settled 落账，八处收编一版） |
| agents.ts | 工种发现五级 + frontmatter 解析 + 内置工种                                                                                                                               |
| report.ts | 报告提取（码点截断；全空 → 空串，合成句退役）/ 通知包装（dsh 句形）/ 结算提取（宿主复用出口）                                                                            |

## 测试 ↔ 判据

| 测试                          | 锁什么                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| agents.test.ts                | 缺 description 跳过 + 诊断 · 插件前缀强制 · 工具表双形态 · 同名折叠优先级                                                        |
| report.test.ts                | 码点截断不劈代理对 · 通知句形与破界防护 · 结算映射（cancelled/interrupted）· 全空 → 空串（2026-12-15 修复批 #1：合成句不入账本） |
| service.test.ts（容量一致锁） | maxActive=1 并发 5 派发恒只 1 running（2026-12-15 修复批 #6：快照竞态回归锁）                                                    |
