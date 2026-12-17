# @henira/plugin-hooks

钩子读者件：扫描插件包 `hooks/` 槽（config-loader 装载、`PrepareResult.hooks` 馈送），
把生态事件（SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop /
SubagentStart / SubagentStop 七名）映射到本仓缝上执行**外部命令钩子**。设计文档
[docs/20-architecture/hooks.md](../../docs/20-architecture/hooks.md)；语义单主 [dsh]
hook-protocol + hooks-claude-code 桥（hooks.md §0 对照表）。

## 职责（一句话）

在七条缝上串行执行匹配的外部命令钩子、按退出码 + stdout JSON 解析决策、最严者胜折叠、
并落 `hook/invoked` + `hook/result` 审计对——拦截决策经缝语义生效，其余动作照走（fail-open）。

## 契约出处

- 槽位与缝：interfaces.md `## hooks` 小节（定稿 2026-12-17）
- UserPromptSubmit 触发 = 回合进站步（`PreStepValue.step === 1`），prompt 回溯最后一条 user 行（D-103，2026-12-17 首回合活体修正）
- 事件词表：session.md §2.2（`hook/invoked` / `hook/result`，session 包校验器）
- 装载：config-loader `readHooksSlots`（校验矩阵 + 聚合归一，hooks.md §2）

## 文件 ↔ 设计映射

| 文件              | 职责                                                                     | 设计出处                                |
| ----------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| `src/index.ts`    | 工厂 + 七缝接线（缝型 × 注册 API 对位）+ 决策映射 + 落账                 | hooks.md §1/§4/§5                       |
| `src/config.ts`   | 馈送装配：PLUGIN_ROOT 替换、无 subject 事件 matcher 丢弃、handlerId 分配 | hooks.md §2/§4.0                        |
| `src/matcher.ts`  | matcher 三态（哨兵 / 字面枚举 / 非锚定正则）                             | hooks.md §4.0（dsh HP-matcher.ts 同构） |
| `src/codec.ts`    | 退出码三分法 + 双通道决策 + hookEventName 守卫                           | hooks.md §3.3（dsh HP-codec.ts 同构）   |
| `src/merge.ts`    | 多钩子折叠 deny > ask > allow / stop sticky                              | hooks.md §4.1（dsh HP-merge.ts 同构）   |
| `src/runner.ts`   | 经 shell 服务执行（stdin/envMode/argv 三通道）+ 模板替换 + env 注入      | hooks.md §3（dsh HP-runner.ts 同构）    |
| `src/detached.ts` | emit 点脱离运行收尾（abort + 逐波排空）                                  | hooks.md §6（dsh HP-detached.ts 同构）  |

## 判据 ↔ 测试映射

| 覆盖点（hooks.md §11）                                                                 | 测试                                            |
| -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| matcher 三态逐条 / 坏正则兜底                                                          | `matcher.test.ts`                               |
| codec：退出码三分法 / 双通道 / 守卫 / 坏 JSON 宽松 / exit2×JSON 单一语义               | `codec.test.ts`                                 |
| 折叠：最严者胜 / reason 取胜方 / stop sticky / 累积                                    | `merge.test.ts`                                 |
| 装配：PLUGIN_ROOT 替换 / matcher 丢弃告警 / handlerId                                  | `config.test.ts`                                |
| 缝映射逐缝（deny/ask/reject/Veto）+ payload 快照 + 落账对 + detached 注入 + env 清洗面 | `hooks.test.ts`（真实 spawn）                   |
| 装载校验矩阵 / 聚合归一                                                                | config-loader `discovery.test.ts`（hooks 槽段） |
