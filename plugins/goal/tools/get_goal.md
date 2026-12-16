# get_goal

读取当前会话的长时目标：id、revision（`update_goal` 的 CAS 凭据）、相位、已推进轮数、预算与点火状态（armed = 引擎会自动续跑；disarmed = 停驻，须人类点火）。

## 什么时候用

- 调 `update_goal` 之前（拿精确的 `goal_id` / `revision`）；
- 宣示完成之前收集证据（对照目标全文，确认整件事真的做完了）；
- 任何需要确认目标当前状态的场合（引擎会在每轮自动续跑提示里附带轮次与预算余量）。

## 参数

无参数。

## 输出样例

有目标：

```json
{
  "goal": {
    "id": "g-1700000000-ab12cd",
    "revision": 3,
    "objective": "把 X 迁移完并全量过测",
    "phase": "active",
    "roundsStarted": 5,
    "maxGoalRounds": 256
  },
  "activation": "armed"
}
```

blocked 时带原因；无目标：

```json
{ "goal": null }
```

## 截断行为

无截断（单条 JSON 回执）。

## 权限类

**并发安全 + 默认放行**（`isConcurrencySafe: true`）：只读内存投影，无副作用，任何回合可调（含自动续跑轮）。

## 错误情形

无特有错误（无目标返回 `{goal:null}`，不报错）。

## 参考实现出处

- 工具形状与输出：[dsh] `goal/tool-goal/src/index.ts:196-206`
- 参考实现：`plugins/goal/src/tools.ts`
