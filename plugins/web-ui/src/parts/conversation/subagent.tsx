// 子代理三视图（M5 批 1，subagent.md §13.1/§13.2）：
//   SubagentCardView — 父时间线卡片（SubagentRow；派发的 ToolRow 已被轮布局滤除，本卡替代）
//   NoticeView      — 结算通知行（NoticeRow；系统提示样式，非用户气泡；展开看报告）
//   SubagentSessionView — 右栏子会话视图（readSubagentSnapshot 装载 + 增量帧续播 + 行翻页）
// 状态词表 = SubagentStatus；数据全部来自行（store 契约），卡片不自行拉取。

import type {
  NoticeRow,
  Row,
  SubagentInfo,
  SubagentRow,
  SubagentStatus,
  TokenUsage,
} from "@henira/protocol";
import { useEffect, useState } from "react";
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

/** 打开子会话 tab（卡片 / 面板共用）：ui-state 持久引用，同 runId 只开一个 */
function openSubagentTab(ctx: WebPartContext, runId: string, name: string): void {
  const rp = ctx.uiState?.rightPanel;
  const tabs = Array.isArray(rp?.tabs) ? (rp?.tabs as unknown[]) : [];
  const id = `sub-${runId}`;
  const existing = tabs.find(
    (tab) => typeof tab === "object" && tab !== null && (tab as { id?: string }).id === id,
  );
  if (existing === undefined) {
    tabs.push({ id, kind: "subagent", title: name, childSessionId: runId });
  }
  ctx.updateUiState?.({
    rightPanel: { open: true, active: id, tabs: tabs as never },
  });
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
    openSubagentTab(ctx, row.childSessionId, row.name);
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
  const stall = row.source === "subagent-stall";
  return (
    <details className="henira-notice-row" data-status={row.status} data-source={row.source}>
      <summary>
        <span className="henira-notice-label">
          {stall ? ctx.t("subagent.stallNotice") : ctx.t("subagent.notice")}
        </span>
        <span className="henira-notice-name">{row.name}</span>
        {stall ? null : <StatusPill status={row.status} ctx={ctx} />}
        <CaretDownGlyph size={10} />
      </summary>
      <div className="henira-notice-body">{ctx.host.renderMarkdown(row.text)}</div>
    </details>
  );
}

/** 右栏子会话视图：快照装载（store.applyExternal 通道）→ 增量帧自然续播（同一 store 按
 *  runId 分册）→ 翻页走 subagentRows。子代理件缺席（旧宿主）= 空态提示，不炸面板。
 *  批 2：底部续聊 composer（运行中插话 / 已结算从子账本恢复新一轮）。 */
export function SubagentSessionView({
  ctx,
  runId,
}: {
  ctx: WebPartContext;
  runId: string;
}): React.ReactNode {
  const parent = ctx.sessionId;
  const client = ctx.client;
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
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

  const sendable =
    parent !== null &&
    client.sendSubagentMessage !== undefined &&
    client.readSubagentSnapshot !== undefined;
  const submit = (): void => {
    if (!sendable || parent === null || draft.trim() === "" || sending) return;
    const text = draft.trim();
    setSending(true);
    setSendError(null);
    void client
      .sendSubagentMessage?.(parent, runId, text)
      .then(() => {
        setDraft("");
      })
      .catch((err: unknown) => {
        setSendError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setSending(false);
      });
  };

  if (client.readSubagentSnapshot === undefined) {
    return <div className="henira-right-empty">{ctx.t("subagent.viewUnavailable")}</div>;
  }
  return (
    <div className="henira-subagent-session">
      <div className="henira-subagent-session-rows">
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
      {sendable ? (
        <form
          className="henira-subagent-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            className="henira-subagent-composer-input"
            value={draft}
            rows={2}
            placeholder={ctx.t("subagent.composePlaceholder")}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <button
            type="submit"
            className="henira-subagent-composer-send"
            disabled={sending || draft.trim() === ""}
          >
            {ctx.t("subagent.send")}
          </button>
          {sendError !== null ? (
            <div className="henira-subagent-composer-error">
              {ctx.t("subagent.sendFailed")}: {sendError}
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

/** 子代理面板（批 2，subagent.md §13.2）：当前父会话树的运行中 / 已结算列表——状态、
 *  usage、停止、打开子会话。2s 轮询（面板打开期间）；数据源 = listSubagents。 */
export function SubagentsPanelView({ ctx }: { ctx: WebPartContext }): React.ReactNode {
  const parent = ctx.sessionId;
  const client = ctx.client;
  const [data, setData] = useState<{
    running: number;
    limit: number;
    queued: number;
    usage?: TokenUsage;
    agents: SubagentInfo[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (parent === null || client.listSubagents === undefined) return;
    let cancelled = false;
    const load = (): void => {
      void client
        .listSubagents?.(parent)
        .then((value) => {
          if (cancelled) return;
          setData(value);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : String(err));
        });
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [parent, client]);

  if (client.listSubagents === undefined) {
    return <div className="henira-right-empty">{ctx.t("subagent.viewUnavailable")}</div>;
  }
  const usage = data?.usage;
  return (
    <div className="henira-subagent-panel">
      <div className="henira-subagent-panel-head">
        <span className="henira-subagent-panel-capacity">
          {ctx.t("subagent.capacity")} {Math.max(0, (data?.running ?? 0) - (data?.queued ?? 0))}/
          {data?.limit ?? 0}
          {data !== null && data.queued > 0
            ? ` · ${ctx.t("subagent.queuedSuffix")} ${data.queued}`
            : ""}
        </span>
        {usage !== undefined ? (
          <span className="henira-subagent-panel-usage">
            {ctx.t("subagent.familyUsage")}{" "}
            {`${formatTokens(usage.inputTokens ?? 0)}→${formatTokens(usage.outputTokens ?? 0)}`}
          </span>
        ) : null}
      </div>
      {error !== null ? <div className="henira-subagent-panel-error">{error}</div> : null}
      {(data?.agents ?? []).map((agent) => {
        const active = agent.status === "running" || agent.status === "queued";
        return (
          <div key={agent.name} className="henira-subagent-panel-row" data-status={agent.status}>
            <div className="henira-subagent-panel-row-head">
              <span className="henira-subagent-name">{agent.name}</span>
              <span className="henira-subagent-kind">{agent.agent}</span>
              <StatusPill status={agent.status} ctx={ctx} />
            </div>
            <div className="henira-subagent-panel-desc" title={agent.description}>
              {agent.description}
            </div>
            <div className="henira-subagent-panel-meta">
              {agent.usage !== undefined ? (
                <span>
                  {ctx.t("subagent.usage")}{" "}
                  {`${formatTokens(agent.usage.inputTokens ?? 0)}→${formatTokens(agent.usage.outputTokens ?? 0)}`}
                </span>
              ) : null}
              {agent.startedAt !== undefined && agent.endedAt !== undefined ? (
                <span>
                  {ctx.t("subagent.duration")}{" "}
                  {((agent.endedAt - agent.startedAt) / 1000).toFixed(1)}s
                </span>
              ) : null}
            </div>
            <div className="henira-subagent-panel-actions">
              {active && client.interruptSubagent !== undefined && parent !== null ? (
                <button
                  type="button"
                  className="henira-subagent-stop"
                  onClick={() => {
                    void client.interruptSubagent?.(parent, agent.childSessionId).catch(() => {});
                  }}
                >
                  <StopGlyph size={12} />
                  {ctx.t("subagent.stop")}
                </button>
              ) : null}
              {client.readSubagentSnapshot !== undefined && agent.childSessionId !== "" ? (
                <button
                  type="button"
                  className="henira-subagent-open"
                  onClick={() => {
                    openSubagentTab(ctx, agent.childSessionId, agent.name);
                  }}
                >
                  {ctx.t("subagent.open")}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
      {(data?.agents ?? []).length === 0 ? (
        <div className="henira-right-empty">{ctx.t("subagent.empty")}</div>
      ) : null}
    </div>
  );
}
