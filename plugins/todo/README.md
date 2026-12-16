# plugin-todo

任务清单件：模型自维护执行清单——`todo_write` 全量重写，变更落会话账本 `todo/*` 事件（无独立存储）。D-099 / [todo.md](../../docs/20-architecture/todo.md)。

## 职责

- 注册 `todo_write` 工具（全量重写语义：每次调用携带完整清单，最后一次即真相）；
- 向账本补一条常驻系统块 `system/message{key:"todo/policy"}`（规划纪律：多步任务开工前先记计划）——活体三测证明工具描述与命名都不足以让通用模型自发建清单，只有系统块有效（todo.md §5③）；
- 清单的模型可见机制：新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本）；
- 回合打断不自动收口（未竟条目原样保留，新回合模型见面自行收口）。

明确不做：plan（D-099 决定 1）、scope 双轨、自动收口、独立存储文件、`TodoRead` 只读工具与 priority 字段（todo.md §12 挂账）。

## 契约

- 事件词表：`todo/write`（清单全量重写，`ignorable: true`；session 包注册为基础事件——停用本件后旧账本照常打开，I-11）+ `todo/inject`（注入记账：模型可见的注入原文逐字落账，P1；`ignorable: true` 不进派生表面）。形状见 [interfaces.md](../../docs/20-architecture/interfaces.md) 事件注册表（todo.md §3 / §5）。
- 不占服务槽（无跨包消费者；breaker 无名件先例）。inject：`session`（落账）/ `tools`（注册工具）/ `config`（催更间隔）。
- `todo_write` 标 `isConcurrencySafe`：只追加自有事件、不碰文件 / 网络 / 进程，会话 append 串行化——走默认放行层（D-039），ask 模式下不弹审批卡（否则每次进度更新都要人点）。

## 文件 ↔ 设计映射（todo.md）

| 文件                                                                      | 设计出处      |
| ------------------------------------------------------------------------- | ------------- |
| `src/index.ts`（todoPlugin / makeWriteTodo / renderAuthoritative / 催更） | todo.md §4-§7 |
| `src/index.test.ts`（校验矩阵 / 往返 / 催更 / 重注入 / 不自动收口）       | todo.md §11   |

## 判据 ↔ 测试映射

| 判据（roadmap M5）             | 测试                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| "一条主线"：全量重写覆盖旧清单 | `index.test.ts` 重写覆盖用例                                                                                        |
| 状态对不上时按日志重建         | `index.test.ts` 开档重放（清单 / 回合游标 / 催更计步三项从账本恢复）+ session 包 `todo-events.test.ts` 重放逐字复原 |
| 变更落账本事件（无独立文件）   | `index.test.ts` 落账用例 + session 包 `todo-events.test.ts`                                                         |
| 回合打断不自动收口             | `index.test.ts` 不收口用例（重注入保持 in_progress、零自动改写落账）                                                |
| 注入可重建（P1）+ 不毒缓存     | `index.test.ts`「注入以尾部 user 消息进请求（非 system 角色）+ 原文逐字落 `todo/inject`」                           |
| 催更节奏跨重启                 | `index.test.ts`「催更计步跨重启恢复」                                                                               |

## 配置

```jsonc
// settings.json
{ "plugins": { "plugin-todo": { "options": { "reminderStepInterval": 24 } } } }
```

`reminderStepInterval`：模型连续 N 步未更新清单（且有未竟条目）时注入催更提醒；缺省 24（dsh 64 / ZCode 10 折中，活体定标后回写 todo.md §5）。

构造参数 `todoPlugin({ reminderStepInterval })` 显式传入时**优先于 settings**（编程装配 = 明确意图）；非法值（≤0 / 非数）回落缺省。
