// 回合鉴权（goal.md §7）：人类回合 / goal-round 回合判定——读账本（本仓 ToolContext 无回合
// 信息，账本即真相）。dsh authority.ts:79-92 同构：
// - 人类回合 = 当前回合内出现过 `source:"send"|"steer"` 的 user/message——dsh 的
//   `hasDirectHumanInput` 判「回合内出现过人类输入」，followup 缺省 source 解析为 user，
//   非人类生产者必须显式带来源；本仓缺省 `send`、插话恒 `steer`（只有 UI 会触发 steer，
//   子代理 / 引擎不产生）、notice/goal-round/veto 显式带来源，同构成立。
// - goal-round 回合 = 出现过 `source:"goal-round"` 且 goalId/round 匹配当前目标的 user/message
//   （dsh isMatchingGoalRound 同构：round 必须等于目标当前折算轮数——即本轮是刚进场的那轮）。

import type { GoalView, SessionService } from "@henira/protocol";

/** 当前回合 id（最后一条 turn/start 的 turn；无回合 ""） */
function currentTurnId(session: SessionService): string {
  const events = session.events();
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event !== undefined && event.type === "turn/start") {
      const turn = (event.data as { turn?: unknown }).turn;
      return typeof turn === "string" ? turn : "";
    }
  }
  return "";
}

/** 人类回合判定（create/edit/pause/resume 的鉴权） */
export function isHumanTurn(session: SessionService): boolean {
  const turn = currentTurnId(session);
  if (turn === "") return false;
  for (const event of session.events()) {
    if (event.type !== "user/message") continue;
    const data = event.data as { turn?: string; source?: string };
    if (data.turn !== turn) continue;
    if (data.source === "send" || data.source === "steer") return true;
  }
  return false;
}

/** 当前 goal-round 回合判定（complete/blocked 在自动轮内的鉴权） */
export function isCurrentGoalRound(session: SessionService, goal: GoalView): boolean {
  const turn = currentTurnId(session);
  if (turn === "") return false;
  for (const event of session.events()) {
    if (event.type !== "user/message") continue;
    const data = event.data as { turn?: string; source?: string; goalId?: string; round?: number };
    if (data.turn !== turn || data.source !== "goal-round") continue;
    if (data.goalId === goal.goalId && data.round === goal.roundsStarted) return true;
  }
  return false;
}
