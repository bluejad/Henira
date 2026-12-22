// 官方件：任务进度条（list 槽 composer.dock 第二条目，order −10 排 QueueDock 上方；
// todo.md §9 / D-099 方案 A，2026-12-13 用户拍板；同日视觉返工 v3——胶囊 + 向上弹面板 +
// 图标进自家圆盘族 + 语义色不挪用）。
//
// v3 决定（用户指认后重做）：
// - 收拢形态 = 胶囊（pill）：内容自适应宽度、9999px 圆角、贴输入卡上沿；
//   面板**向上弹**（absolute bottom:100%）——输入框在页面底部，向上弹不遮输入区；
// - 图标 = Phosphor 圆盘族（icons.tsx「状态实心圆盘族」2026-12-04 家族）：完成=实心盘+勾
//   / 进行中=半圆盘 / 待办=虚线盘 / 取消=禁止盘；文本符号（×/→/□/−）退场——符号不是图标；
// - 颜色守住自家语义分工：完成 = ok-text；进行中 = 主文字 strong（**不挪用 warn 琥珀**
//   ——自家 warn 的语义是告警，压缩余量/权限警示在用）；待办/取消 = 次级灰 + 删除线；
//   告警色只留给「已中断」角标。
//
// 数据 = 行投影 findLast 最新 todo_write 的 meta（与 tool.call.view.todo_write 卡同源同形状，
// 零新 API——P9 不破）；最新行 meta 形状坏 = 不渲染（宁缺毋滥，不回退旧行）。
// 中断角标判据：最新写入后且最后一条 user 行后存在 interrupted 行；新 user 行到来且其后
// 无新中断即消退（todo.md §6 不自动收口在 UI 面的表达：只提示，不改清单）。

import type { Row, ToolRow } from "@henira/protocol";
import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { WebPart, WebPartContext } from "../types.js";
import { useDismiss } from "./dropdown.js";
import { CaretDownGlyph, ListChecksGlyph } from "./icons.js";
import { parseTodoMeta, type TodoList } from "./todo-meta.js";
import { TodoStatusGlyph, todoStatusLabel } from "./todo-status.js";
import { asMeta } from "./tool-cards/shell.js";

interface TodoProjection {
  list: TodoList;
  rowSeq: number;
}

const EMPTY_ROWS: readonly Row[] = [];

/** 最新清单 = 最后一条 todo_write 工具行的 meta（last-write-wins 与模型侧同语义；
 *  该行 meta 缺失/形状坏 → null，不回退更早的行）。 */
function latestTodos(rows: readonly Row[]): TodoProjection | null {
  let last: ToolRow | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.kind === "tool" && row.name === "todo_write") {
      last = row;
      break;
    }
  }
  if (last === undefined || last.output === undefined) return null;
  const list = parseTodoMeta(asMeta(last, "todo"));
  return list === null ? null : { list, rowSeq: last.rowSeq };
}

/** 中断角标判据：取「最新 todo_write」与「最后一条 user 行」中较晚者之后的 interrupted
 *  行——同回合写入后被掐停（user 在写入前）与后续回合被掐停且未更新（user 在写入后）
 *  两种遗留都亮角标；新回合正常收尾（其后无 interrupted）即消退。 */
function interruptedAfter(rows: readonly Row[], fromSeq: number): boolean {
  let lastUserSeq = -1;
  for (const row of rows) {
    if (row.kind === "user" && row.rowSeq > lastUserSeq) lastUserSeq = row.rowSeq;
  }
  const start = Math.max(fromSeq, lastUserSeq);
  return rows.some(
    (row) =>
      row.rowSeq > start &&
      row.kind === "assistant" &&
      (row as { interrupted?: boolean }).interrupted === true,
  );
}

export const TodoDock: WebPart = (ctx: WebPartContext) => {
  const panelId = useId();
  const rows = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).rows,
    () => EMPTY_ROWS,
  );
  const projection = useMemo(() => latestTodos(rows), [rows]);
  const interrupted = useMemo(
    () => projection !== null && interruptedAfter(rows, projection.rowSeq),
    [rows, projection],
  );
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, wrapRef, () => setOpen(false));
  if (projection === null) return null;
  const { list } = projection;
  const todos = list.entries;
  const hidden = list.total - todos.length;
  const done = todos.filter((item) => item.status === "completed").length;
  const allDone = todos.every((item) => item.status === "completed" || item.status === "cancelled");
  const current = todos.find((item) => item.status === "in_progress");
  const count = ctx
    .t("composer.todo.count")
    .replace("{done}", String(done))
    .replace("{total}", String(list.total));
  const headStatus = current?.status ?? (allDone ? "completed" : "pending");
  const visibleText = allDone
    ? ctx.t("composer.todo.done")
    : (current?.content ?? ctx.t("composer.todo.idle"));
  // aria-label 带上可见上下文（当前项 + 计数）：只写「展开/收起」会让屏读用户丢失全部信息
  const pillLabel = `${ctx.t(open ? "composer.todo.collapse" : "composer.todo.expand")}：${visibleText} ${count}`;
  return (
    <div className="henira-todo-dock" ref={wrapRef}>
      <button
        type="button"
        className="henira-todo-pill"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={pillLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          className={`henira-todo-icon is-${headStatus}`}
          data-status={headStatus}
          title={todoStatusLabel(headStatus, ctx.t)}
        >
          <TodoStatusGlyph status={headStatus} size={14} />
        </span>
        <span className="henira-todo-pill-text">{visibleText}</span>
        <span className="henira-todo-pill-count">{count}</span>
        {interrupted ? (
          <span className="henira-todo-pill-warn">{ctx.t("composer.todo.interrupted")}</span>
        ) : null}
        <span className="henira-todo-pill-caret" aria-hidden={true}>
          <CaretDownGlyph size={11} />
        </span>
      </button>
      {open ? (
        // role=group 而非 dialog：这是胶囊的展开体（disclosure）——不接管焦点、不做模态；
        // dialog 语义要求焦点进入与 Esc 归位，我们只做外点/Esc 收起，用 dialog 是谎报语义
        // biome-ignore lint/a11y/useSemanticElements: 面板是 disclosure 展开体——fieldset 会引入表单语义与默认边框（appearance.tsx 分段控件同款豁免）
        <div
          className="henira-todo-panel"
          id={panelId}
          role="group"
          aria-label={ctx.t("composer.todo.panel")}
        >
          {/* 标题行（用户拍板 2026-12-14：todo / goal 面板都加标题；v1.7：加大加粗 + 图标在左） */}
          <div className="henira-todo-panel-title">
            <span className="henira-todo-panel-title-icon" aria-hidden={true}>
              <ListChecksGlyph size={16} />
            </span>
            <span>{ctx.t("composer.todo.panel")}</span>
          </div>
          <ul className="henira-todo-panel-list">
            {todos.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 清单无 id 纯呈现（重写序即渲染序，流内卡同款）
              <li key={index} className={`henira-todo-panel-item is-${item.status}`}>
                <span
                  className={`henira-todo-icon is-${item.status}`}
                  data-status={item.status}
                  title={todoStatusLabel(item.status, ctx.t)}
                >
                  <TodoStatusGlyph status={item.status} />
                </span>
                <span className="henira-todo-panel-text">{item.content}</span>
              </li>
            ))}
          </ul>
          {hidden > 0 ? (
            <div className="henira-todo-panel-more">
              {ctx.t("todo.more").replace("{n}", String(hidden))}
            </div>
          ) : null}
          <div className="henira-todo-panel-foot">
            {ctx
              .t("composer.todo.summary")
              .replace("{done}", String(done))
              .replace("{total}", String(todos.length))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
