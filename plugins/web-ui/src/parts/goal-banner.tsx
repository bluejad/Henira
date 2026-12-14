// 长时目标横幅（goal 批，goal.md §8）：composer 之上常驻（CompactionBanner 同位置同件形，
// role=status）。数据 = SessionState.goal（活态投影——plugin-goal 广播 goal/changed，宿主桥
// 进 state.updated；banner 不落账本，durable 相位以账本为准）。activation 在场是「推进中 /
// 待点火」判据——重启后 armed 恒失，横幅给「继续」钮 = 人类点火（点火权纪律的 UI 面）。
// complete 后本地 dismiss（按 goalId:revision 记忆，不清状态——账本留档不变）。

import { useSyncExternalStore, useState, type ReactNode } from "react";
import type { GoalBanner as GoalBannerState } from "@henira/protocol";
import type { WebPartContext } from "../types.js";

export function GoalBanner({ ctx }: { ctx: WebPartContext }): ReactNode {
  const goal = useSyncExternalStore(
    ctx.store.subscribe,
    (): GoalBannerState | undefined => ctx.store.getSession(ctx.sessionId).state.goal,
    () => undefined,
  );
  // complete 的本地关闭（换目标 / 新 revision 重新显示）
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (goal === undefined || ctx.sessionId === null) return null;
  if (goal.phase === "complete" && dismissed === `${goal.goalId}:${goal.revision}`) return null;

  const canAct = ctx.client.goalPause !== undefined && ctx.client.goalResume !== undefined;
  const act = (method: "goalPause" | "goalResume" | "goalClear"): void => {
    const fn = ctx.client[method];
    if (fn === undefined) return;
    void fn(ctx.sessionId as string).catch(() => {});
  };

  const rounds = `${goal.roundsStarted}/${goal.maxRounds}`;
  let text: string;
  const actions: ReactNode[] = [];
  if (goal.phase === "active" && goal.activation === "armed") {
    text = `${ctx.t("goal.banner.activeArmed")} · ${rounds}`;
    actions.push(
      <button key="pause" type="button" disabled={!canAct} onClick={() => act("goalPause")}>
        {ctx.t("goal.banner.pause")}
      </button>,
    );
  } else if (goal.phase === "active" && goal.activation === "disarmed") {
    text = ctx.t("goal.banner.activeDisarmed");
    actions.push(
      <button key="resume" type="button" disabled={!canAct} onClick={() => act("goalResume")}>
        {ctx.t("goal.banner.resume")}
      </button>,
    );
  } else if (goal.phase === "paused") {
    text = `${ctx.t("goal.banner.paused")} · ${rounds}`;
    actions.push(
      <button key="resume" type="button" disabled={!canAct} onClick={() => act("goalResume")}>
        {ctx.t("goal.banner.resume")}
      </button>,
    );
  } else if (goal.phase === "blocked") {
    text =
      goal.blockedReason?.code === "round-limit"
        ? `${ctx.t("goal.banner.blockedRoundLimit")} · ${rounds}`
        : `${ctx.t("goal.banner.blockedModel")}${goal.blockedReason?.message ?? ""}`;
    // blocked{model-reported} 预算未耗尽 → 「继续」= 人类 resume；round-limit 只给放弃
    if (goal.blockedReason?.code !== "round-limit") {
      actions.push(
        <button key="resume" type="button" disabled={!canAct} onClick={() => act("goalResume")}>
          {ctx.t("goal.banner.resume")}
        </button>,
      );
    }
  } else {
    text = ctx.t("goal.banner.complete");
    actions.push(
      <button key="dismiss" type="button" onClick={() => setDismissed(`${goal.goalId}:${goal.revision}`)}>
        {ctx.t("goal.banner.dismiss")}
      </button>,
    );
  }
  // complete / active(armed) 不给放弃；终局前的人类意志动作常驻
  if (goal.phase !== "complete") {
    actions.push(
      <button
        key="clear"
        type="button"
        disabled={!canAct}
        title={ctx.t("goal.banner.clearConfirm")}
        onClick={() => {
          if (window.confirm(ctx.t("goal.banner.clearConfirm"))) act("goalClear");
        }}
      >
        {ctx.t("goal.banner.clear")}
      </button>,
    );
  }
  return (
    <div className="henira-goal-banner" role="status" data-phase={goal.phase}>
      <span className="henira-goal-banner-text" title={goal.text}>
        {text}
      </span>
      <span className="henira-goal-banner-actions">{actions}</span>
    </div>
  );
}
