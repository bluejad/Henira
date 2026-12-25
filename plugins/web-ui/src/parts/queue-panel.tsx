// 官方件：排队胶囊 + 面板（E1 2026-11-20 排队卡；2026-12-14 用户拍板改胶囊——「点击胶囊
// 之后显示排队的这个内容」）：收拢 = 胶囊（同 todo/goal 家族：30px 高 / 9999px 圆角 /
// 浮起影；图标 + 「排队 N 条」+ 冻结角标 + 展开箭头），只读；点击向上弹面板（disclosure：
// role=group，外点/Esc 收起——useDismiss）显示原排队卡内容（条目行 + 行级操作 + 暂停横幅）。
// 数据源 = store 快照 state.queue（SessionState 投影态，server/sdk 经 queue/changed →
// state.updated 同通道推送；快照携带 → 断线重连自洽）。
// 队列与插话条目同面板呈现、徽章区分（流内 pending 气泡本地回显挂账 50-open）。
// notice（子代理结算/无进展提醒）**不显示**（2026-12-03 二修，四家对齐）：ZCode/CC 都把
// 排队期通知藏在用户视线外（model-only），dsh/opencode 进场后给带名字的通知行——没有一家
// 显示「有待进场通知」的占位卡；我们的行卡结算即翻状态、报告进场后走通知行，告知职责已有人担。
// 行操作：立即发送 = promote 抢占式升格（停止当前回合并以该条开新回合；忙/闲/冻结三态
// 都可点——闲时 preempt 变 no-op 直接发这条）；编辑 = 文本回填 composer 草稿 + 条目删除
// （跨窗口冻结锁挂账）；删除 = removeQueueEntry。操作钮 hover / focus-within 浮现
// （henira-iconbtn 基类 + bold 图标——常驻小方块网格是用户实拍最丑点，基础件批 2026-11-20）。
// 中断冻结：队列非空时中断不冲刷——queuePaused 态头部切「队列已暂停」+「继续发送」
// （resumeQueue 恢复冲刷）；胶囊上挂「已中断」角标。渲染条件 = 可见条目非空且（busy 或冻结
// 或压缩中）：回合末 busy 翻 false 与冲刷广播之间有瞬态窗口，两侧都不满足时隐藏。
// 空队列不渲染（不打扰）；审批接管不受影响（胶囊在 bar 外、接管卡上方）。

import type { QueuedPrompt } from "@henira/protocol";
import type { WebPartContext } from "@henira/ui-foundation";
import {
  CaretDownGlyph,
  PencilGlyph,
  QueueGlyph,
  SendNowGlyph,
  useDismiss,
  XGlyph,
} from "@henira/ui-foundation";
import { useId, useRef, useState, useSyncExternalStore } from "react";

const EMPTY_QUEUE: QueuedPrompt[] = [];

export function QueuePanel({
  ctx,
  onEdit,
}: {
  ctx: WebPartContext;
  /** 编辑回填：条目文本交给 composer 草稿（本件只负责删条目） */
  onEdit?: (text: string) => void;
}): React.ReactNode {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, wrapRef, () => setOpen(false));
  const busy = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.busy,
    () => false,
  );
  const paused = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.queuePaused === true,
    () => false,
  );
  const parked = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.queueParked === true,
    () => false,
  );
  const compacting = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.compacting === true,
    () => false,
  );
  const queue = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.queue ?? EMPTY_QUEUE,
    () => EMPTY_QUEUE,
  );
  // notice（子代理结算/无进展提醒）不进面板（四家对齐：ZCode/CC 藏排队通知，进场后走通知行）
  const visible = queue.filter((entry) => entry.kind !== "notice");
  // D-092：压缩本身也是一条队列活动（没有回合 busy），排队胶囊要照常可见
  if (ctx.sessionId === null || visible.length === 0 || !(busy || paused || parked || compacting)) {
    return null;
  }
  const canRemove = ctx.client.removeQueueEntry !== undefined;
  const canResume = ctx.client.resumeQueue !== undefined;
  const canPromote = ctx.client.promoteQueueEntry !== undefined;

  const remove = (entryId: string): void => {
    void ctx.client.removeQueueEntry?.(ctx.sessionId as string, entryId).catch(() => {});
  };

  const count = ctx.t("composer.queue.pill").replace("{n}", String(visible.length));

  return (
    <div className="henira-queue-dock" ref={wrapRef}>
      <button
        type="button"
        className="henira-queue-pill"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${ctx.t(open ? "composer.queue.collapse" : "composer.queue.expand")}：${count}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="henira-queue-pill-glyph" aria-hidden={true}>
          <QueueGlyph size={14} />
        </span>
        <span className="henira-queue-pill-text">{count}</span>
        {paused || parked ? (
          <span className="henira-queue-pill-paused">
            {ctx.t(parked ? "composer.queue.parkedBadge" : "composer.queue.pausedBadge")}
          </span>
        ) : null}
        <span className="henira-queue-pill-caret" aria-hidden={true}>
          <CaretDownGlyph size={11} />
        </span>
      </button>
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: 面板是 disclosure 展开体——fieldset 会引入表单语义与默认边框（appearance.tsx 分段控件同款豁免）
        <div
          className="henira-queue-panel"
          id={panelId}
          role="group"
          aria-label={ctx.t("composer.queue.title")}
        >
          <div className="henira-queue-panel-title">
            <span className="henira-queue-panel-title-icon" aria-hidden={true}>
              <QueueGlyph size={16} />
            </span>
            <span>{ctx.t("composer.queue.title")}</span>
          </div>
          {paused || parked ? (
            <div className="henira-queue-paused">
              <span className="henira-queue-paused-text">
                {ctx.t(parked ? "composer.queue.parkedTitle" : "composer.queue.pausedTitle")}
              </span>
              <button
                type="button"
                className="henira-queue-resume"
                aria-label={ctx.t("composer.queue.resume")}
                title={ctx.t("composer.queue.resume")}
                disabled={!canResume}
                onClick={() => {
                  void ctx.client.resumeQueue?.(ctx.sessionId as string).catch(() => {});
                }}
              >
                {ctx.t("composer.queue.resume")}
              </button>
            </div>
          ) : null}
          <ul className="henira-queue-rows" aria-label={ctx.t("composer.queue.title")}>
            {visible.map((entry) => (
              <li className="henira-queue-row" key={entry.id}>
                {entry.kind === "goal-round" ? (
                  <span
                    className="henira-queue-badge"
                    title={ctx.t("composer.queue.badgeGoalRound")}
                  >
                    {ctx.t("composer.queue.badgeGoalRound")}
                  </span>
                ) : entry.kind === "compact" ? (
                  <span className="henira-queue-badge" title={ctx.t("composer.queue.badgeCompact")}>
                    {ctx.t("composer.queue.badgeCompact")}
                  </span>
                ) : entry.steer ? (
                  <span className="henira-queue-badge" title={ctx.t("composer.queue.badgeSteer")}>
                    {ctx.t("composer.queue.badgeSteer")}
                  </span>
                ) : null}
                <span className="henira-queue-text" title={entry.instructions ?? entry.text}>
                  {entry.text}
                </span>
                {/* goal-round 无行级操作（goal.md §4/§8 + 评审批 I-1）：自动续跑轮不可删不可
                    提升不可编辑回填（编辑 = 删条目 + 引擎提示词进草稿，三重违约） */}
                {entry.kind === "goal-round" ? null : (
                  <span className="henira-queue-actions">
                    <button
                      type="button"
                      className="henira-iconbtn"
                      aria-label={ctx.t("composer.queue.sendNow")}
                      title={ctx.t("composer.queue.sendNow")}
                      disabled={!canPromote}
                      onClick={() => {
                        void ctx.client.promoteQueueEntry?.(ctx.sessionId as string, entry.id);
                      }}
                    >
                      <SendNowGlyph size={14} />
                    </button>
                    {/* D-092：压缩项不可编辑（没有可回填的正文；说明随条目原样执行）*/}
                    {entry.kind === "compact" ? null : (
                      <button
                        type="button"
                        className="henira-iconbtn"
                        aria-label={ctx.t("composer.queue.edit")}
                        title={ctx.t("composer.queue.edit")}
                        // 无回填目标（审批接管中 bar 隐藏）时禁用——否则条目被删、文本进看不见的草稿
                        disabled={onEdit === undefined}
                        onClick={() => {
                          if (onEdit === undefined) return;
                          remove(entry.id);
                          onEdit(entry.text);
                        }}
                      >
                        <PencilGlyph size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="henira-iconbtn"
                      aria-label={ctx.t("composer.queue.delete")}
                      title={ctx.t("composer.queue.delete")}
                      disabled={!canRemove}
                      onClick={() => {
                        remove(entry.id);
                      }}
                    >
                      <XGlyph size={14} />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
