# create_goal

创建一个**长时目标**：目标未达成时，引擎会在回合空闲后自动开下一轮继续推进（用户不必盯着催），直到你宣示完成、连续无进展判 blocked、或轮次预算耗尽。目标状态持久化在会话账本；**任何重启后自动续跑都不会自己复活**——人类说「继续」时用 `update_goal action=resume` 重新点火。

## 什么时候用

直接人类请求是**长时目标**时用——即使用户没说 "goal" 这个词（任何语言的「把 X 一直推到完成」「不停推进直到 Y」都算）。**单回合能干完的活不用**（建了就是空转）。要推断目标意图、用一句话说清「做成什么样算完成」。

## 参数

| 参数              | 类型    | 必填 | 说明                                                                     |
| ----------------- | ------- | ---- | ------------------------------------------------------------------------ |
| `objective`       | string  | 是   | 从直接人类请求推断的具体完成目标（非空；一句话说清「做成什么样算完成」） |
| `max_goal_rounds` | integer | 否   | 自动续跑轮数上限（正整数）；缺省 = 会话配置（256）                       |

## 输出样例

成功（模型可见回执；`goal_id` + `revision` 是后续 `update_goal` 的 CAS 凭据）：

```json
{
  "goal": {
    "id": "g-1700000000-ab12cd",
    "revision": 1,
    "objective": "把 X 迁移完并全量过测",
    "phase": "active",
    "roundsStarted": 0,
    "maxGoalRounds": 256
  },
  "activation": "armed"
}
```

错误（结构化，改参数后重发）：

```
[error] goal "g-…" already exists with phase "active" — clear or complete it first (GOAL_ALREADY_EXISTS)
[error] create_goal requires a direct human turn on a top-level session (GOAL_INVALID_TRANSITION)
```

## 截断行为

无截断（单条 JSON 回执）。

## 权限类

**并发安全 + 默认放行**（`isConcurrencySafe: true`，D-039）：只追加本会话账本的 `goal/change` 事件，不碰文件 / 网络 / 进程。

**仅人类回合可调**（goal.md §7）：当前回合内出现过人类输入（`source:"send"` 或插话）才放行；自动续跑轮（goal-round）与子代理回合内调用直接拒——立目标是人类意志，引擎不得自授。

## 错误情形

- 已有非 complete 目标 → `[error] GOAL_ALREADY_EXISTS`（先 `update_goal` 完成，或由人类在 UI 放弃）；
- 非人类回合 → `[error] GOAL_INVALID_TRANSITION`；
- objective 空 / max_goal_rounds 非正整数 → `[error] GOAL_INVALID_INPUT`；
- 账本写入失败 → `[error] GOAL_APPEND_FAILED`（重发即可重试）。

## 参考实现出处

- 工具形状（objective + max_goal_rounds）：[dsh] `goal/tool-goal/src/index.ts:208-233`
- 人类回合鉴权（回合内出现过人类输入）：[dsh] `goal/tool-goal/src/authority.ts:79-102`
- create 允许替换 complete 目标：[dsh] `goal/goal/src/index.ts:306-322`
- 参考实现：`plugins/goal/src/tools.ts` / `plugins/goal/src/service.ts`
