// 官方件：会话目标条（list 槽 composer.dock 第三条目，goal 批 2026-12-14——dsh ui-goal
// GoalBar 行为层同形：输入框上方常驻条 + ✎ 编辑 / 🗑 放弃 / ⏯ 暂停恢复三图标钮）。
// 数据 = SessionState.goal（活态投影——plugin-goal 广播 goal/changed，宿主桥进 state.updated；
// activation 在投影里，armed =「进行中」、disarmed =「待点火」——重启不复活的 UI 面）。
// dsh 同款纪律：complete 不渲染条（完成即消失，账本留档不变）；条上不显示轮数（模型回执
// 才有）；创建不在这里（模型工具 create_goal，UI 命令挂账 goal.md §11）；pendingRef 防连点；
// goalId 变化重置本地编辑态（防旧草稿 Enter 写到新目标上）。

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GoalBanner as GoalBannerState } from "@henira/protocol";
import type { WebPart, WebPartContext } from "../types.js";
import {
  CheckGlyph,
  PencilGlyph,
  PauseGlyph,
  PlayGlyph,
  TargetGlyph,
  TrashGlyph,
  XGlyph,
} from "./icons.js";

function phaseLabel(goal: GoalBannerState, t: WebPartContext["t"]): string {
  if (goal.phase === "active") {
    return goal.activation === "disarmed" ? t("goal.phase.active.disarmed") : t("goal.phase.active");
  }
  if (goal.phase === "paused") return t("goal.phase.paused");
  return t("goal.phase.blocked");
}

export const GoalDock: WebPart = (ctx: WebPartContext) => {
  const goal = useSyncExternalStore(
    ctx.store.subscribe,
    (): GoalBannerState | undefined => ctx.store.getSession(ctx.sessionId).state.goal,
    () => undefined,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const goalId = goal?.goalId;
  // 新目标身份（clear / complete / 换目标）重置本地编辑态（dsh GoalBar:53-58 同款）
  useEffect(() => {
    setEditing(false);
  }, [goalId]);
  if (goal === undefined || ctx.sessionId === null) return null;
  if (goal.phase === "complete") return null;

  const sessionId = ctx.sessionId as string;
  const run = (fn: () => Promise<boolean>): void => {
    // React 态在下一渲染才禁钮；ref 关掉同渲染窗口——快速连点不会重复提交同一 CAS
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    void fn().finally(() => {
      pendingRef.current = false;
      setPending(false);
    });
  };
  const canEdit = ctx.client.goalEdit !== undefined;
  const canClear = ctx.client.goalClear !== undefined;
  const resume = goal.phase !== "active" || goal.activation === "disarmed";
  const canToggle = resume ? ctx.client.goalResume !== undefined : ctx.client.goalPause !== undefined;

  const saveEdit = (): void => {
    const text = draft.trim();
    if (text === "" || ctx.client.goalEdit === undefined) return;
    run(async () => {
      const ok = await ctx.client.goalEdit!(sessionId, text);
      if (ok) setEditing(false);
      return ok;
    });
  };

  if (editing) {
    return (
      <div className="henira-goal-dock" data-goal-bar data-editing={true}>
        <span className="henira-goal-glyph" aria-hidden={true}>
          <TargetGlyph size={14} />
        </span>
        <input
          className="henira-goal-edit"
          value={draft}
          autoFocus={true}
          aria-label={ctx.t("goal.action.edit")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveEdit();
            if (e.key === "Escape") setEditing(false);
          }}
        />
        <div className="henira-goal-actions">
          <button
            type="button"
            className="henira-goal-iconbtn"
            disabled={pending || draft.trim() === ""}
            aria-label={ctx.t("goal.action.save")}
            title={ctx.t("goal.action.save")}
            onClick={saveEdit}
          >
            <CheckGlyph size={14} />
          </button>
          <button
            type="button"
            className="henira-goal-iconbtn"
            disabled={pending}
            aria-label={ctx.t("goal.action.cancel")}
            title={ctx.t("goal.action.cancel")}
            onClick={() => setEditing(false)}
          >
            <XGlyph size={14} />
          </button>
        </div>
      </div>
    );
  }

  const blockedReason = goal.phase === "blocked" ? goal.blockedReason?.message : undefined;
  const toggleLabel = resume ? ctx.t("goal.action.resume") : ctx.t("goal.action.pause");
  return (
    <div className="henira-goal-dock" data-goal-bar data-phase={goal.phase}>
      <span className="henira-goal-glyph" aria-hidden={true}>
        <TargetGlyph size={14} />
      </span>
      <span className="henira-goal-phase">{phaseLabel(goal, ctx.t)}</span>
      <span
        className="henira-goal-objective"
        title={blockedReason !== undefined ? `${ctx.t("goal.phase.blocked")}：${blockedReason}` : goal.text}
      >
        {blockedReason !== undefined
          ? `${goal.text} · ${blockedReason}`
          : goal.text}
      </span>
      <div className="henira-goal-actions">
        <button
          type="button"
          className="henira-goal-iconbtn"
          disabled={pending || !canEdit}
          aria-label={ctx.t("goal.action.edit")}
          title={ctx.t("goal.action.edit")}
          onClick={() => {
            setDraft(goal.text);
            setEditing(true);
          }}
        >
          <PencilGlyph size={14} />
        </button>
        <button
          type="button"
          className="henira-goal-iconbtn"
          disabled={pending || !canClear}
          aria-label={ctx.t("goal.action.clear")}
          title={`${ctx.t("goal.action.clear")}（${ctx.t("goal.clear.confirm")}）`}
          onClick={() => {
            if (window.confirm(ctx.t("goal.clear.confirm"))) {
              run(async () => ctx.client.goalClear!(sessionId));
            }
          }}
        >
          <TrashGlyph size={14} />
        </button>
        <button
          type="button"
          className="henira-goal-iconbtn"
          disabled={pending || !canToggle}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => {
            run(async () =>
              resume ? ctx.client.goalResume!(sessionId) : ctx.client.goalPause!(sessionId),
            );
          }}
        >
          {resume ? <PlayGlyph size={14} /> : <PauseGlyph size={14} />}
        </button>
      </div>
    </div>
  );
};
