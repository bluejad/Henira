// 官方件：排队卡（E1 2026-11-20）。数据源 = store 快照 state.queue（SessionState 投影态，
// server/sdk 经 queue/changed → state.updated 同通道推送；快照携带 → 断线重连自洽）。
// 队列与插话待进场条目同面板呈现、徽章区分（流内 pending 气泡本地回显挂账 50-open）。
// 行操作：立即发送 = promote 抢占式升格（停止当前回合并以该条开新回合；忙/闲/冻结三态
// 都可点——闲时 preempt 变 no-op 直接发这条）；编辑 = 文本回填 composer 草稿 + 条目删除
// （跨窗口冻结锁挂账）；删除 = removeQueueEntry。操作钮 hover / focus-within 浮现
// （henira-iconbtn 基类 + bold 图标——常驻小方块网格是用户实拍最丑点，基础件批 2026-11-20）。
// 中断冻结：队列非空时中断不冲刷——queuePaused 态头部切「队列已暂停」+「继续发送」
// （resumeQueue 恢复冲刷）。渲染条件 = 队列非空且（busy 或冻结）：回合末 busy 翻 false
// 与冲刷广播之间有瞬态窗口，两侧都不满足时隐藏（防每对回合间面板闪现）。
// 空队列不渲染（不打扰）；审批接管不受影响（面板位于审批卡之下、输入卡之上）。

import type { QueuedPrompt } from "@henira/protocol";
import { useSyncExternalStore } from "react";
import type { WebPartContext } from "../types.js";
import { PencilGlyph, SendNowGlyph, XGlyph } from "./icons.js";

const EMPTY_QUEUE: QueuedPrompt[] = [];

export function QueuePanel({
  ctx,
  onEdit,
}: {
  ctx: WebPartContext;
  /** 编辑回填：条目文本交给 composer 草稿（本件只负责删条目） */
  onEdit?: (text: string) => void;
}): React.ReactNode {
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
  // D-092：压缩本身也是一条队列活动（没有回合 busy），排队卡要照常可见
  if (ctx.sessionId === null || queue.length === 0 || !(busy || paused || compacting)) return null;
  const canRemove = ctx.client.removeQueueEntry !== undefined;
  const canResume = ctx.client.resumeQueue !== undefined;
  const canPromote = ctx.client.promoteQueueEntry !== undefined;

  const remove = (entryId: string): void => {
    void ctx.client.removeQueueEntry?.(ctx.sessionId as string, entryId).catch(() => {});
  };

  return (
    <div className="henira-queue">
      {paused ? (
        <div className="henira-queue-paused">
          <span className="henira-queue-paused-text">{ctx.t("composer.queue.pausedTitle")}</span>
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
        {queue.map((entry) => (
          <li className="henira-queue-row" key={entry.id}>
            {entry.kind === "compact" ? (
              <span className="henira-queue-badge" title={ctx.t("composer.queue.badgeCompact")}>
                {ctx.t("composer.queue.badgeCompact")}
              </span>
            ) : entry.kind === "notice" ? (
              // 子代理结算通知 / 无进展提醒（M5 批 1/批 2）：一行状态、不渲染 XML 正文
              //（进场后在流里看通知行）；不可删 / 不可 promote / 不可编辑——服务端同样拒
              <span
                className="henira-queue-badge"
                title={
                  entry.source === "subagent-stall"
                    ? ctx.t("composer.queue.badgeStall")
                    : ctx.t("composer.queue.badgeNotice")
                }
              >
                {entry.source === "subagent-stall"
                  ? ctx.t("composer.queue.badgeStall")
                  : ctx.t("composer.queue.badgeNotice")}
              </span>
            ) : entry.steer ? (
              <span className="henira-queue-badge" title={ctx.t("composer.queue.badgeSteer")}>
                {ctx.t("composer.queue.badgeSteer")}
              </span>
            ) : null}
            <span className="henira-queue-text" title={entry.instructions ?? entry.text}>
              {entry.kind === "notice"
                ? entry.source === "subagent-stall"
                  ? ctx.t("composer.queue.stallText")
                  : ctx.t("composer.queue.noticeText")
                : entry.text}
            </span>
            <span className="henira-queue-actions">
              {entry.kind === "notice" ? null : (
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
              )}
              {/* D-092：压缩项不可编辑（没有可回填的正文；说明随条目原样执行）*/}
              {entry.kind === "compact" || entry.kind === "notice" ? null : (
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
              {entry.kind === "notice" ? null : (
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
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
