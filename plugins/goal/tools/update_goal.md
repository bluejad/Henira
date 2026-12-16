# update_goal

变更当前长时目标：编辑文本/预算（edit）、暂停（pause）、恢复续跑（resume）、宣示完成（complete）、报告阻塞（blocked）。全部变更带 CAS 校验——`goal_id` + `revision` 必须与 `get_goal` 返回一致，过期即拒。

## 什么时候用

- **edit**：人类要求改目标文本或上调轮次预算（上调是 resume 被预算闸拦后的唯一通道）；
- **pause / resume**：人类要求暂停 / 恢复自动续跑（**resume 不能 undo 人类的 pause**——暂停过的目标只有人类能重新点火，UI 或人类话语触发）；
- **complete**：目标**实打实达成**时宣示（先收集证据、读 `get_goal` 对照全文；带一句 summary）；也可在自动续跑轮内宣示；
- **blocked**：**同一阻塞条件已连续多个自动轮无法推进**时报告（`blocked_reason` 必填具体条件）。机制层有轮数下闸：自动续跑内折算轮数未达阈值（缺省 3）直接拒。**难度、不确定性、还有活没干完都不算 blocked**——只有「再试下去也不会有不同结果」的硬阻塞才算，且必须说明那个具体条件。

## 参数

| 参数              | 类型    | 必填 | 说明                                                   |
| ----------------- | ------- | ---- | ------------------------------------------------------ |
| `goal_id`         | string  | 是   | 精确 id（来自 `get_goal`）                             |
| `revision`        | integer | 是   | 精确正整数 revision（来自 `get_goal`；CAS 凭据）       |
| `action`          | enum    | 是   | `edit` · `pause` · `resume` · `complete` · `blocked`   |
| `objective`       | string  | 否   | 替换文本；仅 action=edit                               |
| `max_goal_rounds` | integer | 否   | 替换预算（上调预算的唯一通道）；仅 action=edit         |
| `blocked_reason`  | string  | 否   | 仅 action=blocked 且必填：跨轮持续、阻断推进的具体条件 |

## 输出样例

成功（每次返回变更后的完整状态）：

```json
{
  "goal": {
    "id": "g-1700000000-ab12cd",
    "revision": 4,
    "objective": "把 X 迁移完并全量过测",
    "phase": "complete",
    "roundsStarted": 5,
    "maxGoalRounds": 256
  },
  "activation": "disarmed"
}
```

错误（结构化，改参数后重发）：

```
[error] stale goal ref "g-…" revision 1; current is "g-…" revision 2 (GOAL_STALE_REVISION)
[error] the model cannot resume a paused goal; the user must resume it (GOAL_INVALID_TRANSITION)
[error] blocked requires at least 3 consecutive goal rounds; current round is 1 (GOAL_INVALID_TRANSITION)
[error] blocked_reason is required with action blocked: state the concrete condition (GOAL_INVALID_INPUT)
[error] goal "g-…" exhausted 256 rounds; raise maxRounds via edit before resuming (GOAL_INVALID_TRANSITION)
```

## 截断行为

无截断（单条 JSON 回执）。

## 权限类

**并发安全 + 默认放行**（`isConcurrencySafe: true`，D-039）：只追加本会话账本的 `goal/change` 事件。

**鉴权矩阵**（goal.md §7）：edit / pause / resume 仅人类回合（当前回合内出现过人类输入）；complete / blocked 人类回合或**当前目标的自动续跑回合**皆可；人类回合内报 blocked 不受轮数下闸（人类意志优先）。

## 错误情形

- CAS 过期（先 `get_goal` 拿新 revision）→ `[error] GOAL_STALE_REVISION`；
- 相位非法（如 pause 非 active 目标）→ `[error] GOAL_INVALID_TRANSITION`；
- 非授权回合 / resume paused / 轮数下闸 → `[error] GOAL_INVALID_TRANSITION`（消息带具体原因）；
- 参数形状（ref / reason 缺失）→ `[error] GOAL_INVALID_INPUT`；
- 账本写入失败 → `[error] GOAL_APPEND_FAILED`（重发即可重试）。

## 参考实现出处

- 单工具 + action 枚举形状：[dsh] `goal/tool-goal/src/index.ts:235-324`
- 模型 resume paused 拒：[dsh] `goal/tool-goal/src/index.ts:270-276`
- blocked 轮数下闸：[dsh] `goal/tool-goal/src/index.ts:287-294`
- goal-round 鉴权（匹配当前目标折算轮）：[dsh] `goal/tool-goal/src/authority.ts:86-92`
- 参考实现：`plugins/goal/src/tools.ts`
