// goal-round 提示与常驻纪律块文本（goal.md §7；D-050 第 2 款：引擎/插件提示词英文）。
// 提示渲染 dsh goal-round-driver/src/prompt.ts:12-26 同形（<goal_round> XML 包装）；
// 纪律块 dsh tool-goal/src/index.ts:115-123 guidance 同形——写进常驻系统块而非工具描述
// （todo 批实证：系统块是唯一有效的杠杆位置，todo/policy 同款机制）。

import type { GoalView } from "@henira/protocol";

/** goal-round 续跑提示（逐字进账本叙事——用户看得到每一轮的输入） */
export function renderGoalRoundPrompt(goal: GoalView, round: number): string {
  return (
    "<goal_round>\n" +
    `Objective: ${JSON.stringify(goal.text)}\n` +
    `Round: ${round}/${goal.maxRounds}\n\n` +
    "This is an automatic continuation round for the session goal. Treat the current " +
    "workspace, tool results, and durable session state as authoritative; inspect them " +
    "instead of assuming earlier narration is still current. Make concrete progress and " +
    "verify the result. If the objective is actually achieved, gather evidence first, " +
    "read the current goal, and mark it complete with update_goal. If you cannot make " +
    "progress and the same blocking condition has persisted for consecutive rounds, " +
    "report it with update_goal action blocked and a concrete reason — a single " +
    "difficult step is not blocked. Otherwise keep working toward the objective.\n" +
    "</goal_round>"
  );
}

/** 常驻纪律块（system/message key="goal/policy"；缺席补写一次——D-100 一次性缓存失效
 *  已认定可接受，todo/policy 同款） */
export const GOAL_POLICY_KEY = "goal/policy";

export const GOAL_POLICY =
  "Goal discipline: create_goal is for long-running objectives the direct human asks for, " +
  "even if they did not say \"goal\" — anything that needs many rounds of work across " +
  "multiple tool calls. Not for single-turn work. After session restart or fork an active " +
  "goal is disarmed (automatic continuation never revives by itself): when a human asks to " +
  "continue or resume in any wording, rearm it with update_goal action resume. Mark complete " +
  "only when the whole objective is actually achieved — verify with evidence before claiming. " +
  "Report blocked only after the same blocking condition persisted for at least the " +
  "configured threshold of consecutive goal rounds, and state that concrete condition; " +
  "difficulty, uncertainty, or useful remaining work is not blocked.";
