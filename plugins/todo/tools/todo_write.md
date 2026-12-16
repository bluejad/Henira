# todo_write

写入（全量重写）当前主线的任务清单。清单状态落会话账本 `todo/write` 事件，跨回合持久；回合被打断不会自动清掉未竟条目——新回合开始时清单会重新出现在你的上下文里（标注 authoritative），无关条目请标 `cancelled`。

## 什么时候用

**开干之前先判**：预计要 3 次以上工具调用、或要动好几个文件/几处地方 → 先写清单再动手（一步一条，边做边更新，让用户随时看得见"现在干到哪"）。**单步/一次性任务不用**（建了又立刻删，纯噪音）。

判断权在模型：框架不替你拆任务、不自动建清单，也不因为 prompt 看起来复杂就强制建。反过来，只要清单存在，它就会：①每个新回合首步以 authoritative 形式回到你上下文；②有未竟条目且连续若干步没更新时收到催更提醒。

## 参数

| 参数              | 类型   | 必填 | 说明                                                  |
| ----------------- | ------ | ---- | ----------------------------------------------------- |
| `todos`           | array  | 是   | **完整清单**（每次调用整体替换上一次）；至少 1 条     |
| `todos[].content` | string | 是   | 非空；同一次调用内不可重复                            |
| `todos[].status`  | enum   | 是   | `pending` · `in_progress` · `completed` · `cancelled` |

## 输出样例

成功（模型可见回执，含各状态计数）：

```
Todo list updated (3 item(s): 1 completed, 1 in progress, 1 pending, 0 cancelled):
- [completed] 写 search-index 生成逻辑
- [in_progress] 改 app.js 加搜索框
- [pending] 跑构建验证
```

错误（结构化，改参数后重发）：

```
[input] 2 items are in_progress — keep exactly one (work on one thing at a time)
[input] duplicate item "改 app.js" — each content appears once
[input] todos must be a non-empty array; mark stale items cancelled instead
```

## 截断行为

无截断（清单由出口限量统一约束；条目数过大时模型应自行拆分主线）。

## 权限类

**并发安全 + 默认放行**（`isConcurrencySafe: true`，D-039）：只追加本会话账本的 `todo/write`
事件，不碰文件 / 网络 / 进程；会话 append 自身串行化，批内两次调用 last-write-wins、不会
交错损坏。因此 ask 权限模式下**不弹审批卡**——清单更新是模型的高频动作，每次都问会卡死回合。

## 错误情形

- 空数组 / 缺 `todos` → `[input]` 提示（清桌面用全 `cancelled` 清单表达，不用空数组）；
- 重复 content / 非法 status / 空 content → `[input]` 提示；
- > 1 个 `in_progress` → `[input]` 提示（一次只推进一件事）；
- 账本写入失败 → `[error]` 提示（含原因；重发即可重试）。

## 参考实现出处

- 全量重写 + last-write-wins：[dsh] `todo/tool-todo/src/index.ts:177-194`（本仓 execute 同语义）
- 状态枚举四态（含 cancelled）：[opencode] `packages/core/src/tool/plugin/todo.ts:12-17`
- ≤1 in_progress 校验：[dsh] `todo/tool-todo/src/index.ts:120-140`
- 参考实现：`plugins/todo/src/index.ts`（`makeWriteTodo`）
