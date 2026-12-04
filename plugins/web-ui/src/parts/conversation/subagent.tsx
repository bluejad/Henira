// 子代理三视图（M5 批 1，subagent.md §13.1/§13.2）：
//   SubagentCardView — 父时间线卡片（SubagentRow；派发的 ToolRow 已被轮布局滤除，本卡替代）
//   NoticeView      — 结算通知行（NoticeRow；系统提示样式，非用户气泡；展开看报告）
//   SubagentSessionView — 右栏子会话视图（readSubagentSnapshot 装载 + 增量帧续播 + 行翻页）
// 状态词表 = SubagentStatus；数据全部来自行（store 契约），卡片不自行拉取。

import type {
  NoticeRow,
  SubagentInfo,
  SubagentRow,
  SubagentStatus,
  TokenUsage,
} from "@henira/protocol";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { WebPartContext } from "../../types.js";
import { formatTokens } from "../context-usage.js";
import {
  CaretDownGlyph,
  CheckGlyph,
  SendGlyph,
  SpinnerGlyph,
  StopGlyph,
  XGlyph,
} from "../icons.js";
import { formatWorkDuration } from "./format.js";
import { TurnBlock } from "./turn.js";
import { buildTurnUnits } from "./turn-units.js";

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

/** 单行卡片行首状态（ZCode 同款：完成的勾/运行的转圈/失败的叉/停止的方块；不再占一个药丸） */
function StatusGlyph({ status, ctx }: { status: SubagentStatus; ctx: WebPartContext }) {
  const tone = STATUS_TONE[status];
  const Glyph =
    status === "completed"
      ? CheckGlyph
      : status === "error"
        ? XGlyph
        : status === "running" || status === "queued"
          ? SpinnerGlyph
          : StopGlyph;
  return (
    <span
      role="img"
      className={`henira-subagent-state henira-subagent-state--${tone}`}
      aria-label={ctx.t(`subagent.status.${status}`)}
      title={ctx.t(`subagent.status.${status}`)}
    >
      <Glyph size={13} />
    </span>
  );
}

/** 打开子会话 tab（卡片 / 面板共用）：ui-state 持久引用，同 runId 只开一个。
 *  优先宿主门面（宿主读当前 uiState 合并；行 memo 冻结的旧 ctx.uiState 不参与——
 *  2026-12-03 活体：部件侧各拿旧 tabs 互相顶掉，永远只剩最后点的一个）；
 *  旧宿主无门面 = 自管路径兜底。 */
function openSubagentTab(ctx: WebPartContext, runId: string, name: string): void {
  if (ctx.host.openSubagentTab !== undefined) {
    ctx.host.openSubagentTab(runId, name);
    return;
  }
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

/** 父时间线卡片（SubagentRow）：一行摘要（状态字形 / 名字 / 工种 / 描述 / usage / 耗时 /
 *  打开子会话）；运行中可停止。报告不在这里展开——完整过程和报告统一去右侧子会话看
 *  （ZCode Agent 行同款：父对话只留单行摘要，完整 child timeline 从右侧 tab 打开）。 */
export function SubagentCardView({ row, ctx }: { row: SubagentRow; ctx: WebPartContext }) {
  const active = row.status === "running" || row.status === "queued";
  const [stopError, setStopError] = useState<string | null>(null);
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
      <StatusGlyph status={row.status} ctx={ctx} />
      <span className="henira-subagent-name" title={row.name}>
        {row.name}
      </span>
      <span className="henira-subagent-kind">{row.agent}</span>
      <span className="henira-subagent-desc" title={row.description}>
        {row.description}
      </span>
      {row.stoppedBy !== undefined ? (
        <span className="henira-subagent-stoppedby">
          {ctx.t(`subagent.stoppedBy.${row.stoppedBy}`)}
        </span>
      ) : null}
      <span className="henira-subagent-meta">
        {usage !== undefined ? <span className="henira-subagent-usage">{usage}</span> : null}
        {row.durationMs !== undefined ? (
          <span className="henira-subagent-duration">{(row.durationMs / 1000).toFixed(1)}s</span>
        ) : null}
        {row.truncated === true ? (
          <span className="henira-subagent-truncated">{ctx.t("subagent.truncated")}</span>
        ) : null}
      </span>
      <span className="henira-subagent-actions">
        {stoppable ? (
          <button
            type="button"
            className="henira-subagent-stop"
            aria-label={ctx.t("subagent.stop")}
            title={ctx.t("subagent.stop")}
            onClick={() => {
              setStopError(null);
              void ctx.client
                .interruptSubagent?.(ctx.sessionId as string, row.childSessionId)
                .then((res) => {
                  if (res.ok !== true) setStopError(ctx.t("subagent.stopFailed"));
                })
                .catch((err: unknown) => {
                  // 不吞错（2026-12-03 活体：404 被静默吞掉，停止按了没反应）
                  setStopError(err instanceof Error ? err.message : String(err));
                });
            }}
          >
            <StopGlyph size={12} />
          </button>
        ) : null}
        {openable ? (
          <button
            type="button"
            className="henira-subagent-open"
            title={ctx.t("subagent.open")}
            onClick={openChild}
          >
            {row.status === "interrupted"
              ? ctx.t("subagent.openResumable")
              : ctx.t("subagent.open")}
          </button>
        ) : null}
      </span>
      {row.error !== undefined || stopError !== null ? (
        <div className="henira-subagent-error">{stopError ?? row.error}</div>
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
 *  runId 分册）→ 翻页走 subagentRows。
 *  批 3 修订：不再逐行平铺——复用主会话的回合壳（TurnBlock/turnTimings），「工作中/已工作
 *  N 秒」、过程折叠、回合尾与主对话同形；底部续聊 composer 用主输入框同款白卡。
 *  子代理件缺席（旧宿主）= 空态提示，不炸面板。 */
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
  const [stopError, setStopError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true); // 贴底意图：用户在底部时新行到达自动跟随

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

  const view = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(parent === null ? null : runId),
    () => ctx.store.getSession(parent === null ? null : runId),
  );
  const units = useMemo(() => buildTurnUnits(view.rows), [view.rows]);
  const busy = view.state.busy === true;
  const runningTurn = busy ? view.state.lastTurnId : undefined;
  const turnTimings = view.state.turnTimings;
  // 最新落定轮（回合尾操作常显判据）——与主时间线同规则
  const lastSettledKey = useMemo(() => {
    for (let i = units.length - 1; i >= 0; i--) {
      const unit = units[i];
      if (unit?.turn !== undefined && turnTimings?.[unit.turn] !== undefined) return unit.key;
    }
    return undefined;
  }, [units, turnTimings]);

  // 工作中计时（与主会话同口径：服务端 busySince 权威；缺省本地起表兜底）
  const [localSince, setLocalSince] = useState<number | undefined>(undefined);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!busy) {
      setLocalSince(undefined);
      return undefined;
    }
    setLocalSince((prev) => prev ?? Date.now());
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(timer);
    };
  }, [busy]);
  const since = busy ? (view.state.busySince ?? localSince) : undefined;
  const busySeconds = since !== undefined ? Math.floor((Date.now() - since) / 1000) : 0;

  // 贴底：首载/新行时跟随；用户上滚后不抢视口
  // biome-ignore lint/correctness/useExhaustiveDependencies: view.rows 是「行变了」信号（效果体只读 DOM 高度）
  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && followRef.current) el.scrollTop = el.scrollHeight;
  }, [view.rows]);
  const onScroll = (): void => {
    const el = scrollRef.current;
    if (el === null) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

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
  const stopChild = (): void => {
    if (parent === null) return;
    setStopError(null);
    void client
      .interruptSubagent?.(parent, runId)
      .then((res) => {
        if (res.ok !== true) setStopError(ctx.t("subagent.stopFailed"));
      })
      .catch((err: unknown) => {
        // 不吞错（2026-12-03 活体：404 被静默吞掉，停止按了没反应）
        setStopError(err instanceof Error ? err.message : String(err));
      });
  };
  const autoGrow = (el: HTMLTextAreaElement): void => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  if (client.readSubagentSnapshot === undefined) {
    return <div className="henira-right-empty">{ctx.t("subagent.viewUnavailable")}</div>;
  }
  return (
    <div className="henira-subagent-session">
      <div className="henira-subagent-session-scroll" ref={scrollRef} onScroll={onScroll}>
        {view.hasOlder === true ? (
          <button type="button" className="henira-subagent-older" onClick={loadOlder}>
            {ctx.t("subagent.loadOlder")}
          </button>
        ) : null}
        {units.map((unit) => (
          <TurnBlock
            key={unit.key}
            unit={unit}
            ctx={ctx}
            turnTimings={turnTimings}
            latestSettled={unit.key === lastSettledKey}
            running={unit.turn !== undefined && unit.turn === runningTurn}
            showFork={false}
          />
        ))}
        {view.rows.length === 0 ? (
          <div className="henira-right-empty">{ctx.t("subagent.empty")}</div>
        ) : null}
        {busy ? (
          <p className="henira-loading-dots">
            <span>·</span>
            <span>·</span>
            <span>·</span> <span className="henira-sweep">{ctx.t("conversation.working")}</span>{" "}
            <span className="henira-loading-duration">
              {formatWorkDuration(busySeconds * 1000, ctx.t)}
            </span>
          </p>
        ) : null}
      </div>
      {sendable ? (
        <form
          className="henira-composer henira-subagent-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {stopError !== null ? (
            <p role="alert" className="henira-send-error">
              {ctx.t("subagent.stopFailed")}: {stopError}
            </p>
          ) : null}
          {sendError !== null ? (
            <p role="alert" className="henira-send-error">
              {ctx.t("subagent.sendFailed")}: {sendError}
            </p>
          ) : null}
          <div className="henira-composer-card">
            <textarea
              className="henira-subagent-composer-input"
              value={draft}
              rows={1}
              data-testid="subagent-composer-input"
              placeholder={ctx.t("subagent.composePlaceholder")}
              onChange={(e) => {
                setDraft(e.target.value);
                autoGrow(e.target);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="henira-composer-bar">
              <span className="henira-composer-spacer" />
              {busy && draft.trim() === "" ? (
                <button
                  type="button"
                  className="henira-icon-round henira-stop"
                  aria-label={ctx.t("composer.stop")}
                  title={ctx.t("composer.stop")}
                  onClick={stopChild}
                >
                  <StopGlyph size={16} />
                </button>
              ) : (
                <button
                  type="submit"
                  className="henira-icon-round henira-primary henira-subagent-composer-send"
                  aria-label={ctx.t("subagent.send")}
                  title={ctx.t("subagent.send")}
                  disabled={sending || draft.trim() === ""}
                >
                  <SendGlyph size={16} />
                </button>
              )}
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** 子代理面板（批 2，subagent.md §13.2）：当前父会话树的运行中 / 已结算列表。2s 轮询
 *  （面板打开期间）；数据源 = listSubagents。2026-12-03 三修：行改**主对话卡片同语言**
 *  的紧凑单行（旧竖排大方框被用户判「不好看」）；停止改**文字钮**（旧 20×20 图标钮被
 *  用户判「没有停止按钮」——小黑点不可辨识）；停止失败当场露错（旧 .catch 吞错漏网）。 */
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
  const [stopError, setStopError] = useState<string | null>(null);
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
  const stop = (agent: SubagentInfo): void => {
    if (parent === null) return;
    setStopError(null);
    void client
      .interruptSubagent?.(parent, agent.childSessionId)
      .then((res) => {
        if (res.ok !== true) setStopError(ctx.t("subagent.stopFailed"));
      })
      .catch((err: unknown) => {
        setStopError(err instanceof Error ? err.message : String(err));
      });
  };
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
      {stopError !== null ? <div className="henira-subagent-panel-error">{stopError}</div> : null}
      {(data?.agents ?? []).map((agent) => {
        const active = agent.status === "running" || agent.status === "queued";
        return (
          <div key={agent.name} className="henira-subagent-card" data-status={agent.status}>
            <StatusGlyph status={agent.status} ctx={ctx} />
            <span className="henira-subagent-name" title={agent.name}>
              {agent.name}
            </span>
            <span className="henira-subagent-kind">{agent.agent}</span>
            <span className="henira-subagent-desc" title={agent.description}>
              {agent.description}
            </span>
            <span className="henira-subagent-meta">
              {agent.usage !== undefined ? (
                <span className="henira-subagent-usage">
                  {`${formatTokens(agent.usage.inputTokens ?? 0)}→${formatTokens(agent.usage.outputTokens ?? 0)}`}
                </span>
              ) : null}
              {agent.startedAt !== undefined && agent.endedAt !== undefined ? (
                <span className="henira-subagent-duration">
                  {((agent.endedAt - agent.startedAt) / 1000).toFixed(1)}s
                </span>
              ) : null}
            </span>
            <span className="henira-subagent-actions">
              {active && client.interruptSubagent !== undefined && parent !== null ? (
                <button
                  type="button"
                  className="henira-subagent-open henira-subagent-stop-pill"
                  aria-label={ctx.t("subagent.stop")}
                  title={ctx.t("subagent.stop")}
                  onClick={() => stop(agent)}
                >
                  {ctx.t("subagent.stopPill")}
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
            </span>
          </div>
        );
      })}
      {(data?.agents ?? []).length === 0 ? (
        <div className="henira-right-empty">{ctx.t("subagent.empty")}</div>
      ) : null}
    </div>
  );
}
