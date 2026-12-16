// 子代理三视图（M5 批 1，subagent.md §13.1/§13.2）：
//   SubagentCardView — 父时间线卡片（SubagentRow；派发的 ToolRow 已被轮布局滤除，本卡替代）
//   NoticeView      — 结算通知行（NoticeRow；系统提示样式，非用户气泡；展开看报告）
//   SubagentSessionView — 右栏子会话视图（readSubagentSnapshot 装载 + 增量帧续播 + 行翻页）
// 右栏「子代理」面板行（SubagentsPanelView）自十四修起改渲染派发卡本卡
// （SubagentPanelCard，见 subagent-dispatch.tsx）——与时间线同一份代码同一批样式。
// 状态盘/打开子会话/行数据形状住 subagent-shared.tsx（断 import 环：面板 → 派发卡 → 共享件）。
// 状态词表 = SubagentStatus；数据全部来自行（store 契约），卡片不自行拉取。

import type {
  NoticeRow,
  PermissionMode,
  ReasoningEffort,
  SubagentInfo,
  SubagentRow,
  SubagentStatus,
  TokenUsage,
} from "@henira/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { COMPACTION_INSTRUCTIONS_MAX } from "@henira/protocol";
import type { ComposerInputFace, ModelCatalog, WebPartContext } from "../../types.js";
import { actionCommandFace, useCommandFace } from "../command-face.js";
import { CommandMenu } from "../command-menu.js";
import { ComposerInput } from "../composer-input.js";
import { ContextUsageButton, formatTokens } from "../context-usage.js";
import { useDismiss } from "../dropdown.js";
import { CaretDownGlyph, EyeGlyph, SendGlyph, StopGlyph } from "../icons.js";
import { ModelSeatView } from "../model-seat.js";
import { PermissionChipView } from "../permission-menu.js";
import { formatWorkDuration } from "./format.js";
import { SubagentPanelCard } from "./subagent-dispatch.js";
import {
  openSubagentTab,
  STATUS_TONE,
  StatusGlyph,
  type SubagentCardData,
} from "./subagent-shared.js";
import { TurnBlock } from "./turn.js";
import { buildTurnUnits } from "./turn-units.js";

/** 状态 pill（复用 henira-user-source pill 视觉；i18n key 随状态） */
function StatusPill({ status, ctx }: { status: SubagentStatus; ctx: WebPartContext }) {
  const tone = STATUS_TONE[status];
  return (
    <span className={`henira-subagent-status henira-subagent-status--${tone}`}>
      {ctx.t(`subagent.status.${status}`)}
    </span>
  );
}

/** 子代理行（2026-12-04 重做 + 五修，主参考 [dsh]（2026-12-03 基线拍板）对话流 Agent 行 = 标准工具行语言。
 *  行序 = 用户 ASCII 逐字拍板：[16px 图标] [探索内容] [代号] [工种] [用量 · 耗时] ‖ [状态词 ⏹ 👁 贴右一组]。
 *  上一版固定列栅格被用户判「太丑」：固定列给空值预留位置 → 运行中行中间一个洞、描述被挤成
 *  三个字；这版不预留格子、没内容就不出现。**改样式不动内容**（用户指认「又丢信息了」）。
 *  动作全图标（用户拍板 B）：停止=⏹（StopGlyph 圆底，hover 危险色）；打开子会话=👁（EyeGlyph，
 *  可续行 tooltip 换「继续会话」；外链/播放/气泡/箭头/尖括号五轮皆被否）。
 *  两处共用同一渲染器（时间线与面板同形同图标）。
 *  报告不在这里展开——完整过程和报告去右侧子会话看。 */
function SubagentRowView({
  ctx,
  data,
}: {
  ctx: WebPartContext;
  data: SubagentCardData;
}): React.ReactNode {
  const active = data.status === "running" || data.status === "queued";
  const [stopError, setStopError] = useState<string | null>(null);
  const stoppable = active && ctx.client.interruptSubagent !== undefined && ctx.sessionId !== null;
  const openable =
    ctx.client.readSubagentSnapshot !== undefined &&
    ctx.sessionId !== null &&
    data.childSessionId !== "";
  const usage =
    data.usage !== undefined
      ? `${formatTokens(data.usage.inputTokens ?? 0)}→${formatTokens(data.usage.outputTokens ?? 0)}`
      : "";
  // 时长与回合尾「已工作」同款（formatWorkDuration：中文单位、最多两段，如「1 分 34 秒」）
  const duration =
    data.durationMs !== undefined ? (formatWorkDuration(data.durationMs, ctx.t) ?? "") : "";
  // 状态词只在「有话可说」时出现：被谁停了 / 出错了（ZCode 同口径——运行与完成由图标表达）
  const statusWord =
    data.stoppedBy !== undefined
      ? ctx.t(`subagent.stoppedBy.${data.stoppedBy}`)
      : data.status === "error"
        ? ctx.t("subagent.status.error")
        : "";
  // 用量（输入→输出）不进行内（2026-12-04 用户令「先不显示」；回合尾「本轮 N tok」chip
  // 已讨论未做——dsh 语义、我们的皮），只留悬停兜底
  const tooltip = `${data.name} · ${data.agent}${usage !== "" ? ` · ${usage}` : ""}`;
  // 眼睛钮（2026-12-04 拍板 B）：可续行读「继续会话」，其余「打开子会话」——图标同一枚
  const openTitle =
    data.status === "interrupted" ? ctx.t("subagent.openResumable") : ctx.t("subagent.open");
  const stop = (): void => {
    setStopError(null);
    void ctx.client
      .interruptSubagent?.(ctx.sessionId as string, data.childSessionId)
      .then((res) => {
        if (res.ok !== true) setStopError(ctx.t("subagent.stopFailed"));
      })
      .catch((err: unknown) => {
        // 不吞错（2026-12-03 活体：404 被静默吞掉，停止按了没反应）
        setStopError(err instanceof Error ? err.message : String(err));
      });
  };
  return (
    <div className="henira-subagent-card" data-status={data.status}>
      <StatusGlyph status={data.status} ctx={ctx} />
      <span className="henira-subagent-main">
        <span className="henira-subagent-desc" title={data.description}>
          {data.description}
        </span>
        <span className="henira-subagent-name" title={tooltip}>
          {data.name}
        </span>
        <span className="henira-subagent-kind">{data.agent}</span>
      </span>
      <span className="henira-subagent-statusword">
        {duration !== "" ? <span className="henira-subagent-duration">{duration}</span> : null}
        {data.truncated === true ? (
          <>
            {duration !== "" ? <span className="henira-subagent-sep">·</span> : null}
            <span className="henira-subagent-truncated">{ctx.t("subagent.truncated")}</span>
          </>
        ) : null}
      </span>
      <span className="henira-subagent-spacer" />
      <span className="henira-subagent-actions">
        {statusWord !== "" ? <span className="henira-subagent-stoppedby">{statusWord}</span> : null}
        {stoppable ? (
          <button
            type="button"
            className="henira-subagent-stop"
            aria-label={ctx.t("subagent.stop")}
            title={ctx.t("subagent.stop")}
            onClick={stop}
          >
            <StopGlyph size={12} />
          </button>
        ) : null}
        {openable ? (
          <button
            type="button"
            className="henira-subagent-view"
            aria-label={openTitle}
            title={openTitle}
            onClick={() => {
              if (ctx.sessionId === null) return;
              openSubagentTab(ctx, data.childSessionId, data.name, data.description);
            }}
          >
            <EyeGlyph size={14} />
          </button>
        ) : null}
      </span>
      {data.error !== undefined || stopError !== null ? (
        <div className="henira-subagent-error">{stopError ?? data.error}</div>
      ) : null}
    </div>
  );
}

/** 父时间线卡片（SubagentRow）：单行摘要；运行中可停止。 */
export function SubagentCardView({ row, ctx }: { row: SubagentRow; ctx: WebPartContext }) {
  return (
    <SubagentRowView
      ctx={ctx}
      data={{
        childSessionId: row.childSessionId,
        name: row.name,
        agent: row.agent,
        description: row.description,
        status: row.status,
        usage: row.usage,
        durationMs: row.durationMs,
        stoppedBy: row.stoppedBy,
        truncated: row.truncated,
        error: row.error,
      }}
    />
  );
}

/** 结算通知行（NoticeRow）：系统提示样式一行 + 展开报告。进场的通知在模型侧走
 *  user/message（source=subagent-settled，不投影 UserRow）；本行在官方时间线只接
 *  stall 行（settled 已并进派发卡，subagent.notice 死词条随 2026-12-05 审查批删除）
 *  ——非 stall 行（自定义宿主直喂）退化为 名 + 状态盘，不再依赖死词条 */
export function NoticeView({ row, ctx }: { row: NoticeRow; ctx: WebPartContext }) {
  const stall = row.source === "subagent-stall";
  return (
    <details className="henira-notice-row" data-status={row.status} data-source={row.source}>
      <summary>
        {stall ? (
          <span className="henira-notice-label">{ctx.t("subagent.stallNotice")}</span>
        ) : null}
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
  // 输入面 DOM 真源（composer-state inputRef 同款形状）：提交/菜单回填/完整名判定经它读写
  const inputRef = useRef<ComposerInputFace | null>(null);
  const registerInput = useCallback((face: ComposerInputFace | null): void => {
    inputRef.current = face;
  }, []);

  // ── 续聊 chrome（§3 条 9 续聊 chrome 批，B 拍板「直接使用同一套」）：模型/思考/权限三席
  //  + 手动压缩。数据源 = listSubagents 条目（model/effort/permissionMode）+ listModels 目录；
  //  改选 = 会话级（写子目录 meta，下一 activation 生效——运行中改选不打断在跑回合）。
  const [catalog, setCatalog] = useState<ModelCatalog>({});
  const [childPrefs, setChildPrefs] = useState<
    { model?: string; effort?: ReasoningEffort; permissionMode?: PermissionMode } | undefined
  >(undefined);
  useEffect(() => {
    if (parent === null) return;
    let alive = true;
    void ctx.client
      .listModels?.()
      .then((c) => {
        if (alive) setCatalog(c.providers);
      })
      .catch(() => {});
    void ctx.client
      .listSubagents?.(parent)
      .then((list) => {
        if (!alive) return;
        const me = list.agents.find((a) => a.childSessionId === runId);
        if (me !== undefined) {
          setChildPrefs({ model: me.model, effort: me.effort, permissionMode: me.permissionMode });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ctx, parent, runId]);
  const chromeSelectable =
    parent !== null &&
    ctx.client.selectSubagentModel !== undefined &&
    ctx.client.selectSubagentPermission !== undefined;
  const pickModel = useCallback(
    (next: string): void => {
      if (parent === null) return;
      setChildPrefs((prev) => ({ ...prev, model: next }));
      void ctx.client
        .selectSubagentModel?.(parent, runId, next)
        .catch((err: unknown) => setSendError(err instanceof Error ? err.message : String(err)));
    },
    [ctx, parent, runId],
  );
  const pickEffort = useCallback(
    (next: ReasoningEffort): void => {
      if (parent === null) return;
      setChildPrefs((prev) => ({ ...prev, effort: next }));
      void ctx.client
        .selectSubagentModel?.(parent, runId, childPrefs?.model ?? "", next)
        .catch((err: unknown) => setSendError(err instanceof Error ? err.message : String(err)));
    },
    [ctx, parent, runId, childPrefs],
  );
  const pickPermission = useCallback(
    (next: PermissionMode): void => {
      if (parent === null) return;
      setChildPrefs((prev) => ({ ...prev, permissionMode: next }));
      void ctx.client
        .selectSubagentPermission?.(parent, runId, next)
        .catch((err: unknown) => setSendError(err instanceof Error ? err.message : String(err)));
    },
    [ctx, parent, runId],
  );
  const compactNow = useCallback(
    (instructions?: string, submitted?: string): void => {
      if (parent === null) return;
      // 超长说明本地预检（主问同口径，整体审查 P3-3）：不发请求，本地化文案 + 回填原文
      if (instructions !== undefined && instructions.length > COMPACTION_INSTRUCTIONS_MAX) {
        if (submitted !== undefined) setDraft(submitted);
        setSendError(ctx.t("context.compactTooLong"));
        return;
      }
      if (submitted !== undefined) setDraft(""); // /compact 文本命令（D-092）：先清草稿，被拒回填
      void ctx.client
        .compactSubagent?.(parent, runId, instructions)
        .then((res) => {
          if (res.state === "rejected") {
            if (submitted !== undefined) setDraft(submitted); // 被拒回填（命令留在输入框，D-092 同款）
            setSendError(res.reason ?? ctx.t("context.compactFailed"));
          }
        })
        .catch((err: unknown) => {
          if (submitted !== undefined) setDraft(submitted);
          setSendError(err instanceof Error ? err.message : String(err));
        });
    },
    [ctx, parent, runId],
  );
  const childModel = childPrefs?.model ?? "";

  // ── 命令面（commands.md §3 / D-102 复用批）：子会话续聊接主输入栏同一 hook 同一条链——
  // 目录 = client.commands(runId)（子 harness 自己的两区表），提交展开 = expandCommand(runId,…)，
  // /compact 识别也在命令面（D-092，onCompact = 子会话压缩端点；「压缩」圆环面板入口照旧直发）。
  const actionFace = useMemo(() => actionCommandFace(ctx), [ctx]);
  const commandFace = useCommandFace({
    ctx,
    sessionId: runId,
    parentSessionId: parent, // fork 各是各：commands 请求捎父 id（commands.md §4 整体审查批）
    inputRef,
    draft,
    setDraftState: setDraft,
    actionFace,
    // 旧宿主无 compactSubagent：不给 onCompact → /compact 按未命中当文本发（主问同能力协商口径）
    ...(ctx.client.compactSubagent !== undefined ? { onCompact: compactNow } : {}),
  });
  const wrapRef = useRef<HTMLFormElement>(null); // 命令菜单外点判定的容器（含菜单 + 输入卡）
  useDismiss(commandFace.menuOpen, wrapRef, commandFace.closeMenu);
  // DOM 输入 → 草稿/光标同步（ComposerInput 的 onText，composer.tsx 同款）：本地态 + 光标进
  // 命令面（词段触发面依光标解析；selectionchange 不发的环境光标同步只走 onText）
  const onDraftText = useCallback(
    (text: string, caret: number): void => {
      setDraft(text);
      commandFace.setCaret(caret);
    },
    [commandFace],
  );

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
    if (!sendable || parent === null || sending) return;
    // 草稿读 DOM 实时值优先（inputRef）——程序化 fill→submit 同步派发下 state 闭包过期
    //（主输入栏同款口径）；正常打字两者恒等
    const submitted = (inputRef.current?.getText() ?? draft).trim();
    if (submitted === "") return;
    setSending(true);
    setSendError(null);
    const parentId = parent; // 同步头已判非 null——闭包内收窄（TS）
    const deliver = (text: string, modelText?: string): void => {
      const run = client.sendSubagentMessage;
      if (run === undefined) {
        setSending(false);
        return;
      }
      setDraft("");
      // 展示/模型面分离（commands §3 提交 2″ 同款）：text = 原文（子账本 user 行渲染），
      // modelText = 斜杠合成文本（derive 组装优先；无合成需求时不带第 4 参）
      const request =
        modelText !== undefined
          ? run(parentId, runId, text, { modelText })
          : run(parentId, runId, text);
      void request
        .catch((err: unknown) => {
          setDraft(text); // 失败回填提交原文（用户不丢输入——主输入栏同款）
          setSendError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          setSending(false);
        });
    };
    // 命令面合成（commands.md §3）：consumed = 纯 action（清草稿）/ 压缩已执行（草稿由
    // compactNow 接管——清空 / 被拒回填，调用方不再动）；send = 合成文本走 modelText；
    // plain / failed（目录缺席按未命中，P1-3 口径）= 整条当文本发。plain / 压缩支线同步
    // 应用（主输入栏同款提交语义），token 展开异步应用。
    commandFace.settleCompose(submitted, (result) => {
      if (result.kind === "consumed") {
        if (result.draftSettled !== true) setDraft("");
        setSending(false); // 纯 action / compact 不发送——发送态必须复位（整体审查 P1-1）
        return;
      }
      deliver(
        result.kind === "send" ? result.text : submitted,
        result.kind === "send" ? result.modelText : undefined,
      );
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
  // 命令菜单键盘路由（commands.md §3 / D-102，照主输入栏 composer.tsx 同款抄）：
  // 菜单开着时 ↑↓/Ctrl+N·P/Enter/Tab/Esc 菜单优先；完整命令名回车 / 无选中行 = 落出菜单提交
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (commandFace.menuOpen) {
      if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
        e.preventDefault();
        commandFace.moveHighlight(1);
        return;
      }
      if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        commandFace.moveHighlight(-1);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        commandFace.closeMenu();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        commandFace.completeHighlighted();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        if (commandFace.acceptHighlighted()) return; // 选中：回填 / action 执行 / 技能回填句
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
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
          ref={wrapRef}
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
          {/* 命令菜单（commands.md §3 / D-102，主输入栏同款挂法）：状态全在 useCommandFace */}
          {commandFace.menuOpen ? (
            <CommandMenu
              ctx={ctx}
              items={commandFace.menuItems}
              highlight={commandFace.highlight}
              onSelect={(item) => {
                commandFace.acceptItem(item);
              }}
            />
          ) : null}
          <div className="henira-composer-card">
            {/* 续聊输入面复用主输入栏同款 ComposerInput + 同一命令面（复用批）：token 染色 /
                换行投影 / IME / 框选 + 斜杠菜单同一 hook 同一条链（目录 = client.commands(runId)）；
                草稿留子会话本地（不进主会话 uiState），发送终点 = sendSubagentMessage。 */}
            <ComposerInput
              className="henira-subagent-composer-input"
              testId="subagent-composer-input"
              draft={draft}
              placeholder={ctx.t("subagent.composePlaceholder")}
              registerInput={registerInput}
              onText={onDraftText}
              onCaret={commandFace.setCaret}
              onKeyDown={onKeyDown}
            />
            <div className="henira-composer-bar">
              {/* 续聊 chrome（复用批）：主输入栏原样件——权限 chip（盾形 + 确认卡，允许区
                  作用域 = runId）+ 模型席（模型 + 思考档 + clamp），裸 select 手攒形态退场 */}
              {chromeSelectable ? (
                <>
                  <PermissionChipView
                    ctx={ctx}
                    permission={childPrefs?.permissionMode ?? "ask"}
                    onPick={pickPermission}
                    sessionId={runId}
                  />
                  <ModelSeatView
                    ctx={ctx}
                    model={childModel}
                    effort={childPrefs?.effort ?? null}
                    catalog={catalog}
                    onModel={pickModel}
                    onEffort={pickEffort}
                  />
                </>
              ) : null}
              <span className="henira-composer-spacer" />
              {parent !== null ? (
                <ContextUsageButton ctx={ctx} sessionId={runId} onRequestCompact={compactNow} />
              ) : null}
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

/** 子代理面板（批 2，subagent.md §13.2）：当前父会话树的子代理列表。2s 轮询（面板打开
 *  期间）；数据源 = listSubagents。2026-12-03 三修：行改**主对话卡片同语言**的紧凑单行
 *  （旧竖排大方框被用户判「不好看」）。
 *  2026-12-04 十修（用户拍板）：排序改创建时间倒序（服务端单键）；界面翻页——首屏 20 条
 *  「加载更多」每次 +20（shownCount 是组件状态，跨 2s 轮询保持；切会话重置）。
 *  2026-12-04 十一修（用户拍板）：头右侧「已加载 N/M」——N=已渲染行数、M=服务端返回
 *  全量（≤200 保险闸；超限会话 M 封顶 200，真总数需协议补 total 字段，现无此需求）。
 *  2026-12-05 十四修（用户拍板「直接复用」）：行弃 inline 单行皮，改渲染派发卡本卡
 *  （SubagentPanelCard）——折面/收据体/动作排与中间时间线一像素不差，一套代码一套样式；
 *  面板只留列表节奏（并发头 / 已加载 N/M / 分页）。空态不再借子会话句（旧文案
 *  「此子代理还没有可见活动。」是子会话视图的词），面板有自己的词。 */
const SUBAGENT_PANEL_PAGE = 20;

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
  const [shownCount, setShownCount] = useState(SUBAGENT_PANEL_PAGE);
  useEffect(() => {
    if (parent === null || client.listSubagents === undefined) return;
    setShownCount(SUBAGENT_PANEL_PAGE); // 切会话回第一页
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
        {/* 右端「已加载 N/M」（头是 space-between，第二支自然贴右；dsh 分档计数同位） */}
        {data !== null && data.agents.length > 0 ? (
          <span className="henira-subagent-panel-count">
            {ctx.t("subagent.loadedPrefix")} {Math.min(shownCount, data.agents.length)}/
            {data.agents.length}
          </span>
        ) : null}
      </div>
      {error !== null ? <div className="henira-subagent-panel-error">{error}</div> : null}
      {(data?.agents ?? []).slice(0, shownCount).map((agent) => (
        <SubagentPanelCard key={agent.name} ctx={ctx} agent={agent} />
      ))}
      {data !== null && data.agents.length > shownCount ? (
        <button
          type="button"
          className="henira-subagent-loadmore"
          onClick={() => setShownCount((n) => n + SUBAGENT_PANEL_PAGE)}
        >
          {ctx.t("subagent.loadMore")}
        </button>
      ) : null}
      {(data?.agents ?? []).length === 0 ? (
        <div className="henira-right-empty">{ctx.t("subagent.panelEmpty")}</div>
      ) : null}
    </div>
  );
}
