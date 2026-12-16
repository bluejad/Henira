// plugin-goal（D-099 / goal.md v1.1）：长时目标件——自动续跑 / 终局判定 / 预算熔断。
// 结构进口 dsh goal 包（唯一参照家，file:line 见 goal.md §1）；续跑注入走本仓 loop.send
// 队列（D-045 唯一投递），不进口 dsh followup inbox。持久态 = 账本 `goal/change` 单事件
// 全量快照重放（dsh fold 同构）；armed（易失点火位）是进程内字段，重启恒 disarmed——
// 「重启不复活」的机制本体，点火权归人类。
// 装配：service.ts（goal 服务槽 + 状态与广播）/ driver.ts（续跑驱动）/ tools.ts（三工具）/
// authority.ts（回合鉴权）/ fold.ts（纯重放）/ prompt.ts（提示与纪律块文本）。

export { isCurrentGoalRound, isHumanTurn } from "./authority.js";
export { applyGoalChange, applyGoalRound, emptyGoalFoldState, type GoalFoldState } from "./fold.js";
export { GOAL_POLICY, GOAL_POLICY_KEY, renderGoalRoundPrompt } from "./prompt.js";
export { bannerOf, type GoalPluginOptions, type GoalRuntimeDeps, goalPlugin } from "./service.js";
