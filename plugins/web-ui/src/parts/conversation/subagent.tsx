// 子代理三视图（M5 批 1，subagent.md §13.1/§13.2）：
//   SubagentCardView — 父时间线卡片（SubagentRow；派发的 ToolRow 已被轮布局滤除，本卡替代）
//   NoticeView      — 结算通知行（NoticeRow；系统提示样式，非用户气泡；展开看报告）
//   SubagentSessionView — 右栏子会话视图（readSubagentSnapshot 装载 + 增量帧续播 + 行翻页）
// 状态词表 = SubagentStatus；数据全部来自行（store 契约），卡片不自行拉取。

import type { NoticeRow, Row, SubagentRow, SubagentStatus } from "@henira/protocol";
import { useEffect } from "react";
import type { WebPartContext } from "../../types.js";
import { formatTokens } from "../context-usage.js";
import { CaretDownGlyph, StopGlyph } from "../icons.js";
import { RowView } from "./rows.js";

const STATUS_TONE: Record<SubagentStatus, "ok" | "run" | "err" | "off"> = {
  queued: "run",
  running: "run",
  completed: "ok",
  error: "err",
  cancelled: "off",
  interrupted: "off",
};

/** 状态 pill（复用 henira-user-source pill 视觉；i18n key 随状态） */
function StatusPill({ status, ctx }: { status: SubagentStatus; ctx: WebPartContext }) {
  const tone = STATUS_TONE[status];
  return (
    <span className={`henira-subagent-status henira-subagent-status--${tone}`}>
      {ctx.t(`subagent.status.${status}`)}
    </span>
  );
}

/** 父时间线卡片（SubagentRow）：运行中可停止（interruptSubagent，stoppedBy=user）；已结算
 *  可展开报告 + 打开子会话（右栏 tab kind:"subagent"，ui-state 持久引用，D-062/D-063） */
export function SubagentCardView({ row, ctx }: { row: SubagentRow; ctx: WebPartContext }) {
  const active = row.status === "running" || row.status === "queued";
  const stoppable = active && ctx.client.interruptSubagent !== undefined && ctx.sessionId !== null;
  const openable =
    ctx.client.readSubagentSnapshot !== undefined &&
    ctx.sessionId !== null &&
    row.childSessionId !== "";

  const openChild = (): void => {
    if (ctx.sessionId === null) return;
    const rp = ctx.uiState?.rightPanel;
    const tabs = Array.isArray(rp?.tabs) ? (rp?.tabs as unknown[]) : [];
    const id = `sub-${row.childSessionId}`;
    const existing = tabs.find(
      (tab) => typeof tab === "object" && tab !== null && (tab as { id?: string }).id === id,
    );
    if (existing === undefined) {
      tabs.push({ id, kind: "subagent", title: row.name, childSessionId: row.childSessionId });
    }
    ctx.updateUiState?.({
      rightPanel: { open: true, active: id, tabs: tabs as never },
    });
  };

  const usage =
    row.usage !== undefined
      ? `${formatTokens(row.usage.inputTokens ?? 0)}→${formatTokens(row.usage.outputTokens ?? 0)}`
      : undefined;

  return (
    <div className="henira-subagent-card" data-status={row.status}>
      <div className="henira-subagent-head">
        <span className="henira-subagent-name" title={row.name}>
          {row.name}
        </span>
        <span className="henira-subagent-kind">{row.agent}</span>
        <StatusPill status={row.status} ctx={ctx} />
        {row.stoppedBy !== undefined ? (
          <span className="henira-subagent-stoppedby">
            {ctx.t(`subagent.stoppedBy.${row.stoppedBy}`)}
          </span>
        ) : null}
        <span className="henira-subagent-desc" title={row.description}>
          {row.description}
        </span>
      </div>
      <div className="henira-subagent-meta">
        {usage !== undefined ? (
          <span className="henira-subagent-usage">
            {ctx.t("subagent.usage")} {usage}
          </span>
        ) : null}
        {row.durationMs !== undefined ? (
          <span className="henira-subagent-duration">
            {ctx.t("subagent.duration")} {(row.durationMs / 1000).toFixed(1)}s
          </span>
        ) : null}
        {row.truncated === true ? (
          <span className="henira-subagent-truncated">{ctx.t("subagent.truncated")}</span>
        ) : null}
      </div>
      {row.error !== undefined ? <div className="henira-subagent-error">{row.error}</div> : null}
      <div className="henira-subagent-actions">
        {stoppable ? (
          <button
            type="button"
            className="henira-subagent-stop"
            aria-label={ctx.t("subagent.stop")}
            title={ctx.t("subagent.stop")}
            onClick={() => {
              void ctx.client
                .interruptSubagent?.(ctx.sessionId as string, row.childSessionId)
                .catch(() => {});
            }}
          >
            <StopGlyph size={12} />
            {ctx.t("subagent.stop")}
          </button>
        ) : null}
        {openable ? (
          <button type="button" className="henira-subagent-open" onClick={openChild}>
            {row.status === "interrupted"
              ? ctx.t("subagent.openResumable")
              : ctx.t("subagent.open")}
          </button>
        ) : null}
      </div>
      {row.report !== undefined && row.report !== "" ? (
        <details className="henira-subagent-report">
          <summary>{ctx.t("subagent.report")}</summary>
          <div className="henira-subagent-report-body">{ctx.host.renderMarkdown(row.report)}</div>
        </details>
      ) : null}
    </div>
  );
}

/** 结算通知行（NoticeRow）：系统提示样式一行 + 展开报告。进场的通知在模型侧走
 *  user/message（source=subagent-settled，不投影 UserRow）——本行是 UI 唯一呈现 */
export function NoticeView({ row, ctx }: { row: NoticeRow; ctx: WebPartContext }) {
  return (
    <details className="henira-notice-row" data-status={row.status}>
      <summary>
        <span className="henira-notice-label">{ctx.t("subagent.notice")}</span>
        <span className="henira-notice-name">{row.name}</span>
        <StatusPill status={row.status} ctx={ctx} />
        <CaretDownGlyph size={10} />
      </summary>
      <div className="henira-notice-body">{ctx.host.renderMarkdown(row.text)}</div>
    </details>
  );
}

/** 右栏子会话视图：快照装载（store.applyExternal 通道）→ 增量帧自然续播（同一 store 按
 *  runId 分册）→ 翻页走 subagentRows。子代理件缺席（旧宿主）= 空态提示，不炸面板 */
export function SubagentSessionView({
  ctx,
  runId,
}: {
  ctx: WebPartContext;
  runId: string;
}): React.ReactNode {
  const parent = ctx.sessionId;
  const client = ctx.client;
  useEffect(() => {
    if (parent === null || client.readSubagentSnapshot === undefined) return;
    if (ctx.store.has?.(runId) === true) return; // 已装载（tab 切回不重拉）
    void client
      .readSubagentSnapshot(parent, runId)
      .then((snapshot) => {
        ctx.store.applySnapshot?.({ kind: "snapshot", sessionId: runId, snapshot });
      })
      .catch(() => {});
  }, [ctx, parent, runId, client]);

  const view = ctx.store.getSession(parent === null ? null : runId);
  const loadOlder = (): void => {
    if (parent === null || client.subagentRows === undefined) return;
    const head = view.rows[0]?.rowSeq;
    if (head === undefined) return;
    void client
      .subagentRows(parent, runId, { before: head })
      .then((page) => {
        ctx.store.mergeOlderRows?.(runId, page.rows);
      })
      .catch(() => {});
  };

  if (client.readSubagentSnapshot === undefined) {
    return <div className="henira-right-empty">{ctx.t("subagent.viewUnavailable")}</div>;
  }
  return (
    <div className="henira-subagent-session">
      {view.hasOlder === true ? (
        <button type="button" className="henira-subagent-older" onClick={loadOlder}>
          {ctx.t("subagent.loadOlder")}
        </button>
      ) : null}
      {view.rows.map((row: Row) => (
        <RowView key={row.rowId} row={row} ctx={ctx} />
      ))}
      {view.rows.length === 0 ? (
        <div className="henira-right-empty">{ctx.t("subagent.empty")}</div>
      ) : null}
    </div>
  );
}
