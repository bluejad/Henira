// 官方件：会话目标条（list 槽 composer.dock 第三条目，goal 批 2026-12-14；
// v1.5 用户拍板——收拢形态改**胶囊**（TodoDock 同构），v1.3 的 36px 独立卡作废：
// 胶囊平时只读（靶心 + 相位标签 + 目标文本截断 + 展开箭头），编辑/放弃/暂停恢复
// 收进向上弹面板（disclosure：role=group 不接管焦点、外点/Esc 收起——输入区在页面
// 底部，向上弹不遮输入区）。形状是对 dsh GoalBar 条形的有意偏离（goal.md §9 差异 13，
// composer.dock 三件形态统一），行为层不变：相位标签矩阵（active+disarmed=「待点火」
// ——重启不复活的 UI 面）、complete 不渲染、pendingRef 防连点、goalId 变化重置面板态
// （编辑草稿与展开态一并作废——防旧草稿 Enter 写到新目标上）、放弃 confirm 守卫。
// 数据 = SessionState.goal（活态投影——plugin-goal 广播 goal/changed，宿主桥进
// state.updated；armed=「进行中」、disarmed=「待点火」）。

import type { GoalActionResult, GoalBanner as GoalBannerState, GoalState } from "@henira/protocol";
import type { WebPart, WebPartContext } from "@henira/ui-foundation";
import {
  CaretDownGlyph,
  CheckGlyph,
  ConfirmDialog,
  PauseGlyph,
  PencilGlyph,
  PlayGlyph,
  slotPart,
  TargetGlyph,
  TrashGlyph,
  useDismiss,
  XGlyph,
} from "@henira/ui-foundation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

function phaseLabel(goal: GoalBannerState, t: WebPartContext["t"]): string {
  if (goal.phase === "active") {
    return goal.activation === "disarmed"
      ? t("goal.phase.active.disarmed")
      : t("goal.phase.active");
  }
  if (goal.phase === "paused") return t("goal.phase.paused");
  return t("goal.phase.blocked");
}

export const GoalDock: WebPart = (ctx: WebPartContext) => {
  // D-109 零件槽：重建/清目标确认弹窗走槽上解析（第三方 replaceSlot("ui.confirm-dialog")
  // 顶替、卸载回落官方默认件）
  const Confirm = slotPart(ctx, "ui.confirm-dialog", ConfirmDialog);
  const goal = useSyncExternalStore(
    ctx.store.subscribe,
    (): GoalState | undefined => ctx.store.getSession(ctx.sessionId).state.goal,
    () => undefined,
  );
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [budgetDraft, setBudgetDraft] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"clear" | "rebuild" | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);
  // 编辑态不挂 dismiss：Esc 只取消编辑（dsh 同款），不连面板一起收
  // 确认弹窗在最上层：打开期间不让面板的外点/Esc 收（否则点「确认」先把面板关了）
  useDismiss(open && !editing && confirming === null, wrapRef, () => setOpen(false));
  const goalId = goal === undefined || "broken" in goal ? undefined : goal.goalId;
  // 新目标身份（clear / complete / 换目标）重置面板态：编辑草稿 + 展开态一并作废
  // （dsh GoalBar:53-58 编辑态纪律的超集——面板是本仓自造面，一并重置才不漏旧状态）
  // biome-ignore lint/correctness/useExhaustiveDependencies: goalId 是重置信号——换/清/完成目标才重置；goal 对象每渲染新引用不得进 deps
  useEffect(() => {
    setEditing(false);
    setOpen(false);
    setActionError(null);
    setConfirming(null);
  }, [goalId]);
  // 编辑区随草稿长高（dsh InlineEditor「随多行目标生长」同向）——单行 input 装不下长目标
  // biome-ignore lint/correctness/useExhaustiveDependencies: draft/editing 是信号——变化即重算高度（高度现场读 scrollHeight）
  useEffect(() => {
    const el = editRef.current;
    if (el === null) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    // 进入编辑态即聚焦（原 autoFocus 属性迁此——a11y/noAutofocus 闸禁属性不禁程序聚焦）
    if (editing) el.focus();
  }, [draft, editing]);
  if (goal === undefined || ctx.sessionId === null) return null;
  const sessionId = ctx.sessionId as string;
  const run = (fn: () => Promise<GoalActionResult>): void => {
    // React 态在下一渲染才禁钮；ref 关掉同渲染窗口——快速连点不会重复提交同一 CAS
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setActionError(null); // 新动作先清旧错
    void fn()
      .then((result) => {
        if (!result.ok) setActionError(`${result.error}（${result.code}）`); // 失败详情内联
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        pendingRef.current = false;
        setPending(false);
      });
  };
  const toggleOpen = (): void => {
    setActionError(null);
    setOpen((v) => !v);
  };
  const errorLine =
    actionError === null ? null : (
      <p className="henira-goal-panel-error" role="alert">
        {actionError}
      </p>
    );
  const clearGoal = (): void => {
    const clear = ctx.client.goalClear;
    if (clear === undefined) return;
    run(async () => clear(sessionId));
  };
  if ("broken" in goal) {
    // M-9：损坏占位（不再是「无目标」的静默消失）——胶囊 warn 相位 + 面板只留「清除并重建」；
    // 清理由既有 goalClear 端点承接，服务端在损坏态走 reset（goal/reset 重建点）。
    const label = ctx.t("goal.phase.broken");
    const pillText = ctx.t("goal.broken.pill");
    const canRebuild = ctx.client.goalClear !== undefined;
    const pillLabel = `${ctx.t(open ? "goal.pill.collapse" : "goal.pill.expand")}：${label} ${pillText}`;
    return (
      <div className="henira-goal-dock" data-goal-bar data-phase="broken" ref={wrapRef}>
        <button
          type="button"
          className="henira-goal-pill"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={pillLabel}
          title={pillText}
          onClick={toggleOpen}
        >
          <span className="henira-goal-glyph" aria-hidden={true}>
            <TargetGlyph size={14} />
          </span>
          <span className="henira-goal-phase">{label}</span>
          <span className="henira-goal-pill-text">{pillText}</span>
          <span className="henira-goal-pill-caret" aria-hidden={true}>
            <CaretDownGlyph size={11} />
          </span>
        </button>
        {open ? (
          // biome-ignore lint/a11y/useSemanticElements: 面板是 disclosure 展开体——fieldset 会引入表单语义与默认边框（appearance.tsx 分段控件同款豁免）
          <div
            className="henira-goal-panel"
            id={panelId}
            role="group"
            aria-label={ctx.t("goal.panel")}
          >
            <div className="henira-goal-panel-title">
              <span className="henira-goal-panel-title-icon" aria-hidden={true}>
                <TargetGlyph size={16} />
              </span>
              <span>{ctx.t("goal.panel")}</span>
            </div>
            <ul className="henira-goal-panel-list">
              <li className="henira-goal-panel-item is-blocked" role="alert">
                <span className="henira-goal-panel-text">
                  {ctx.t("goal.broken.reason")}：{goal.broken}
                </span>
              </li>
            </ul>
            {errorLine}
            <div className="henira-goal-panel-foot">
              <button
                type="button"
                className="henira-goal-recover"
                disabled={pending || !canRebuild}
                aria-label={ctx.t("goal.action.rebuild")}
                title={`${ctx.t("goal.action.rebuild")}（${ctx.t("goal.rebuild.confirm")}）`}
                onClick={() => {
                  setConfirming("rebuild");
                }}
              >
                {ctx.t("goal.action.rebuild")}
              </button>
            </div>
          </div>
        ) : null}
        {confirming === "rebuild" ? (
          <Confirm
            ctx={ctx}
            title={ctx.t("goal.action.rebuild")}
            message={ctx.t("goal.rebuild.confirm")}
            confirmLabel={ctx.t("goal.action.rebuild")}
            busy={pending}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              setConfirming(null);
              clearGoal();
            }}
          />
        ) : null}
      </div>
    );
  }
  if (goal.phase === "complete") return null;

  const canEdit = ctx.client.goalEdit !== undefined;
  const canClear = ctx.client.goalClear !== undefined;
  const resume = goal.phase !== "active" || goal.activation === "disarmed";
  const canToggle = resume
    ? ctx.client.goalResume !== undefined
    : ctx.client.goalPause !== undefined;
  const blockedReason = goal.phase === "blocked" ? goal.blockedReason?.message : undefined;
  const label = phaseLabel(goal, ctx.t);
  const pillText = blockedReason !== undefined ? `${goal.text} · ${blockedReason}` : goal.text;
  // aria-label 带可见上下文（todo 同款）：只写「展开/收起」会让屏读用户丢失全部信息
  const pillLabel = `${ctx.t(open ? "goal.pill.collapse" : "goal.pill.expand")}：${label} ${goal.text}`;
  const budget = Number(budgetDraft);
  const budgetValid = budgetDraft.trim() !== "" && Number.isSafeInteger(budget) && budget >= 1;

  const saveEdit = (): void => {
    const text = draft.trim();
    if (text === "" || !budgetValid || ctx.client.goalEdit === undefined) return;
    run(async () => {
      const result = await ctx.client.goalEdit!(sessionId, { text, maxRounds: budget });
      if (result.ok) setEditing(false); // 失败留在编辑态，错误由 run 内联显示
      return result;
    });
  };
  const cancelEdit = (): void => {
    setEditing(false);
    setActionError(null);
  };

  return (
    <div className="henira-goal-dock" data-goal-bar data-phase={goal.phase} ref={wrapRef}>
      <button
        type="button"
        className="henira-goal-pill"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={pillLabel}
        title={
          blockedReason !== undefined
            ? `${ctx.t("goal.phase.blocked")}：${blockedReason}`
            : goal.text
        }
        onClick={toggleOpen}
      >
        <span className="henira-goal-glyph" aria-hidden={true}>
          <TargetGlyph size={14} />
        </span>
        <span className="henira-goal-phase">{label}</span>
        <span className="henira-goal-pill-text">{pillText}</span>
        <span className="henira-goal-pill-caret" aria-hidden={true}>
          <CaretDownGlyph size={11} />
        </span>
      </button>
      {open ? (
        // role=group 而非 dialog：胶囊的展开体（disclosure）——不接管焦点、不做模态（todo 同款）
        // biome-ignore lint/a11y/useSemanticElements: 面板是 disclosure 展开体——fieldset 会引入表单语义与默认边框（appearance.tsx 分段控件同款豁免）
        <div
          className="henira-goal-panel"
          id={panelId}
          role="group"
          aria-label={ctx.t("goal.panel")}
          data-editing={editing ? "true" : undefined}
        >
          {/* 标题行（用户拍板：todo / goal 面板都加标题；v1.7 用户实拍：加大加粗 + 图标在左） */}
          <div className="henira-goal-panel-title">
            <span className="henira-goal-panel-title-icon" aria-hidden={true}>
              <TargetGlyph size={16} />
            </span>
            <span>{ctx.t("goal.panel")}</span>
          </div>
          {editing ? (
            // 编辑 = 面板内多行编辑区 + 轮次预算（v2.0）；Enter 保存 / Shift+Enter 换行 /
            // Esc 只取消编辑不收面板
            <>
              <textarea
                className="henira-goal-edit"
                ref={editRef}
                value={draft}
                rows={3}
                aria-label={ctx.t("goal.action.edit")}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    saveEdit();
                  }
                  if (e.key === "Escape") cancelEdit();
                }}
              />
              <label className="henira-goal-budget-row">
                <span>{ctx.t("goal.edit.maxRounds")}</span>
                <input
                  className="henira-goal-edit-budget"
                  type="number"
                  min={1}
                  step={1}
                  value={budgetDraft}
                  aria-label={ctx.t("goal.edit.maxRounds")}
                  aria-invalid={budgetValid ? undefined : true}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveEdit();
                    }
                    if (e.key === "Escape") cancelEdit();
                  }}
                />
              </label>
            </>
          ) : (
            <ul className="henira-goal-panel-list">
              <li className="henira-goal-panel-item">
                <span className="henira-goal-panel-text">{goal.text}</span>
              </li>
              {blockedReason !== undefined ? (
                <li className="henira-goal-panel-item is-blocked" role="alert">
                  <span className="henira-goal-panel-text">
                    {ctx.t("goal.phase.blocked")}：{blockedReason}
                  </span>
                </li>
              ) : null}
            </ul>
          )}
          {errorLine}
          <div className="henira-goal-panel-foot">
            {editing ? (
              <>
                <button
                  type="button"
                  className="henira-iconbtn"
                  disabled={pending || draft.trim() === "" || !budgetValid}
                  aria-label={ctx.t("goal.action.save")}
                  title={ctx.t("goal.action.save")}
                  onClick={saveEdit}
                >
                  <CheckGlyph size={14} />
                </button>
                <button
                  type="button"
                  className="henira-iconbtn"
                  disabled={pending}
                  aria-label={ctx.t("goal.action.cancel")}
                  title={ctx.t("goal.action.cancel")}
                  onClick={cancelEdit}
                >
                  <XGlyph size={14} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="henira-iconbtn"
                  disabled={pending || !canEdit}
                  aria-label={ctx.t("goal.action.edit")}
                  title={ctx.t("goal.action.edit")}
                  onClick={() => {
                    setDraft(goal.text);
                    setBudgetDraft(String(goal.maxRounds));
                    setActionError(null);
                    setEditing(true);
                  }}
                >
                  <PencilGlyph size={14} />
                </button>
                <button
                  type="button"
                  className="henira-iconbtn"
                  disabled={pending || !canClear}
                  aria-label={ctx.t("goal.action.clear")}
                  title={`${ctx.t("goal.action.clear")}（${ctx.t("goal.clear.confirm")}）`}
                  onClick={() => {
                    setConfirming("clear");
                  }}
                >
                  <TrashGlyph size={14} />
                </button>
                <button
                  type="button"
                  className="henira-iconbtn"
                  disabled={pending || !canToggle}
                  aria-label={resume ? ctx.t("goal.action.resume") : ctx.t("goal.action.pause")}
                  title={resume ? ctx.t("goal.action.resume") : ctx.t("goal.action.pause")}
                  onClick={() => {
                    run(async () =>
                      resume ? ctx.client.goalResume!(sessionId) : ctx.client.goalPause!(sessionId),
                    );
                  }}
                >
                  {resume ? <PlayGlyph size={14} /> : <PauseGlyph size={14} />}
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
      {confirming === "clear" ? (
        <Confirm
          ctx={ctx}
          title={ctx.t("goal.action.clear")}
          message={ctx.t("goal.clear.confirm")}
          confirmLabel={ctx.t("goal.action.clear")}
          busy={pending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            clearGoal();
          }}
        />
      ) : null}
    </div>
  );
};
