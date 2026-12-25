// 轮块（R229 修订）：完成轮把工作行（思考/工具）**和中间回答**收进「已工作 X」折叠行，
// 只有最终回答留在明面（dsh foldedReplies:'final' / ZCode visibleAssistantTextRow 同效；
// 此前按 'all' 档留全部回答，多步轮折叠后剩一串悬空旁白）；运行中不显示轮头、过程直接
// 展开（组内仍按自己的开合）；中断/错误轮默认展开；用户手动开合优先。
import type { SessionState } from "@henira/protocol";
import type { WebPartContext } from "@henira/ui-foundation";
import { CaretGlyph } from "@henira/ui-foundation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { TurnTailActions } from "./actions.js";
import { formatWorkDuration } from "./format.js";
import { ReasoningView } from "./reasoning.js";
import { RowView } from "./rows.js";
import { ToolGroupItem } from "./tool-group.js";
import { buildTurnLayout, type TurnItem, type TurnSegment } from "./turn-items.js";
import type { TurnUnit } from "./turn-units.js";

function renderItems(items: TurnItem[], ctx: WebPartContext, running: boolean): React.ReactNode {
  const lastIndex = items.length - 1;
  return items.map((item, index) =>
    item.kind === "group" ? (
      <ToolGroupItem
        key={item.rows[0]?.rowId ?? "group"}
        rows={item.rows}
        stats={item.stats}
        ctx={ctx}
        running={running && index === lastIndex}
      />
    ) : (
      <RowView key={item.row.rowId} row={item.row} ctx={ctx} partner={item.subagent} />
    ),
  );
}

/** 工作段：工具/思考按组渲染（平铺进流，不再包壳——间距查表见 40-turn.css）。 */

function segmentKey(segment: TurnSegment, index: number): string {
  if (segment.kind === "text") return `text:${segment.row.rowId}`;
  if (segment.kind === "raw") return `raw:${segment.row.rowId}`;
  const first = segment.items[0];
  const id =
    first === undefined ? index : first.kind === "group" ? first.rows[0]?.rowId : first.row.rowId;
  return `work:${id}`;
}

function TurnBlock({
  unit,
  ctx,
  turnTimings,
  latestSettled,
  running,
  showFork = true,
}: {
  unit: TurnUnit;
  ctx: WebPartContext;
  turnTimings?: SessionState["turnTimings"];
  latestSettled?: boolean;
  running?: boolean;
  /** 子会话视图（右栏）传 false：回合尾只留时间/复制 */
  showFork?: boolean;
}): React.ReactNode {
  const timing = unit.turn !== undefined ? turnTimings?.[unit.turn] : undefined;
  const layout = useMemo(() => buildTurnLayout(unit.rows), [unit.rows]);
  const [override, setOverride] = useState<boolean | undefined>(undefined);
  // 轮切换/运行态变化 → 清手动开合，回到自动裁决
  // biome-ignore lint/correctness/useExhaustiveDependencies: unit.key/running 是重置信号
  useEffect(() => {
    setOverride(undefined);
  }, [unit.key, running]);
  const interrupted = unit.rows.some((row) => row.kind === "assistant" && row.interrupted === true);
  const durationLabel = formatWorkDuration(timing?.durationMs, ctx.t);
  const headerLabel = interrupted
    ? ctx.t("turn.stopped")
    : durationLabel !== null
      ? `${ctx.t("turn.worked")} ${durationLabel}`
      : ctx.t("turn.processed");
  const canFold = layout.foldable && running !== true;
  const open = canFold ? (override ?? layout.abnormal) : false;
  const showStaticHeader = running !== true && (timing !== undefined || interrupted);
  const lastWorkIndex = layout.segments.reduce(
    (last, segment, index) => (segment.kind === "work" ? index : last),
    -1,
  );
  const lastTextIndex = layout.segments.reduce(
    (last, segment, index) => (segment.kind === "text" ? index : last),
    -1,
  );
  const renderSegment = (segment: TurnSegment, index: number): React.ReactNode => {
    if (segment.kind === "text") {
      // R229：折叠轮只留**最终回答**在明面，中间回答收进折叠体（展开时按原序现身）。
      // 思考与正文拆成两个兄弟块（2026-12-24 用户实拍指认：黏块内思考→正文只有块内 4px，
      // 与相邻文字块 20px 边界同屏对比读作间距不齐；[ZCode] 思考恒独立行、思考→文字恒
      // 文字边界 20px——ConversationTurnGroup.tsx:746 文字块 mt-5）：各自吃 is-text 档，
      // 收起时随折叠隐藏。is-text = 文字边界档（上下 20px，40-turn.css 查表）。
      const answerKey = segmentKey(segment, index);
      const answer = (
        <div className="henira-answer-block is-text">
          <RowView row={segment.row} ctx={ctx} skipReasoning />
        </div>
      );
      const reasoningBlock =
        open && segment.reasoning !== undefined ? (
          <div className="is-text" key={`reasoning:${segment.row.rowId}`}>
            <ReasoningView reasoning={segment.reasoning.text} streaming={false} ctx={ctx} />
          </div>
        ) : null;
      if (!canFold) {
        return (
          <Fragment key={answerKey}>
            {reasoningBlock}
            {answer}
          </Fragment>
        );
      }
      if (index !== lastTextIndex && !open) return null;
      return (
        <Fragment key={answerKey}>
          {reasoningBlock}
          {answer}
        </Fragment>
      );
    }
    if (segment.kind === "raw") {
      // 散行（致命错误等）按文字边界档给呼吸
      return (
        <div className="is-text" key={segmentKey(segment, index)}>
          <RowView row={segment.row} ctx={ctx} />
        </div>
      );
    }
    if (canFold && !open) return null;
    // 工作段平铺：行直接进流吃默认 4px 行距（不再套 .henira-process 壳）
    return (
      <Fragment key={segmentKey(segment, index)}>
        {renderItems(segment.items, ctx, running === true && index === lastWorkIndex)}
      </Fragment>
    );
  };
  // 无用户行垫头的轮（子代理结算通知自动开轮）：头顶没有用户气泡隔开上一轮的尾行，
  // 虚拟条目又零间距堆叠——加 --leadless 让间距查表给顶距（40-turn.css）
  const leadless = layout.leading.length === 0;
  return (
    <div
      className={leadless ? "henira-turn-group henira-turn-group--leadless" : "henira-turn-group"}
    >
      {layout.leading.map((row) => (
        <RowView key={row.rowId} row={row} ctx={ctx} />
      ))}
      {canFold ? (
        <div className="henira-turn-history">
          <button
            type="button"
            className="henira-turn-history-trigger"
            aria-expanded={open}
            onClick={() => setOverride(!open)}
          >
            <span>{headerLabel}</span>
            <span className={`henira-turn-history-caret${open ? " is-open" : ""}`}>
              <CaretGlyph size={16} />
            </span>
          </button>
        </div>
      ) : showStaticHeader ? (
        <div className="henira-turn-history">
          <div className="henira-turn-history-trigger is-static">
            <span>{headerLabel}</span>
          </div>
        </div>
      ) : null}
      <div className="henira-turn-flow">{layout.segments.map(renderSegment)}</div>
      {timing !== undefined ? (
        <TurnTailActions
          unit={unit}
          ctx={ctx}
          timing={timing}
          alwaysVisible={latestSettled === true}
          showFork={showFork}
        />
      ) : null}
    </div>
  );
}

export { TurnBlock };
