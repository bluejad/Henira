// 官方件：子智能体胶囊 + 上拉面板（composer.dock 第四官方条目，2026-12-14 用户拍板）。
// 第一版点击开右栏子智能体面板 tab；用户指认要「自己的上拉面板」——与 todo/goal/排队
// 同款：胶囊只读（机器人图标 + 「子智能体 N」/「子智能体 N 运行中」+ 展开箭头），点击
// 向上弹面板（disclosure：role=group、外点/Esc 收起），列当前会话的子智能体（状态圆盘 +
// 描述 + 状态词）。右栏子智能体面板不动（它自己的入口/内容保持原样）。
// 数据 = 行投影里的 subagent 行（SubagentRow 按 callId upsert，一个子智能体一行）——
// 零新 API；没有子智能体不渲染。外形同 todo/goal 胶囊（30px / 9999px 圆角 / 浮起影 /
// 窄窗跟中间栏收缩 + 省略号）。

import type { Row } from "@henira/protocol";
import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { WebPart, WebPartContext } from "../types.js";
import { StatusGlyph } from "./conversation/subagent-shared.js";
import { useDismiss } from "./dropdown.js";
import { CaretDownGlyph, RobotGlyph } from "./icons.js";

const EMPTY_ROWS: readonly Row[] = [];

/** 子智能体计数：total = 行里全部 subagent 卡片；active = running / queued */
export function subagentCounts(rows: readonly Row[]): { total: number; active: number } {
  let total = 0;
  let active = 0;
  for (const row of rows) {
    if (row.kind !== "subagent") continue;
    total += 1;
    if (row.status === "running" || row.status === "queued") active += 1;
  }
  return { total, active };
}

export const SubagentDock: WebPart = (ctx: WebPartContext) => {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, wrapRef, () => setOpen(false));
  const rows = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).rows,
    () => EMPTY_ROWS,
  );
  const subs = useMemo(() => rows.filter((row) => row.kind === "subagent"), [rows]);
  const counts = useMemo(() => subagentCounts(rows), [rows]);
  if (ctx.sessionId === null || counts.total === 0) return null;
  const label =
    counts.active > 0
      ? ctx.t("subagent.pill.running").replace("{n}", String(counts.active))
      : ctx.t("subagent.pill.total").replace("{n}", String(counts.total));
  return (
    <div className="henira-subagent-dock" ref={wrapRef}>
      <button
        type="button"
        className="henira-subagent-pill"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${ctx.t(open ? "subagent.pill.collapse" : "subagent.pill.expand")}：${label}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="henira-subagent-pill-glyph" aria-hidden={true}>
          <RobotGlyph size={14} />
        </span>
        <span className="henira-subagent-pill-text">{label}</span>
        <span className="henira-subagent-pill-caret" aria-hidden={true}>
          <CaretDownGlyph size={11} />
        </span>
      </button>
      {open ? (
        // role=group：胶囊的展开体（disclosure）——不接管焦点、不做模态（todo/goal 同款）
        <div
          className="henira-subagent-panel"
          id={panelId}
          role="group"
          aria-label={ctx.t("subagent.panel")}
        >
          <div className="henira-subagent-panel-title">
            <span className="henira-subagent-panel-title-icon" aria-hidden={true}>
              <RobotGlyph size={16} />
            </span>
            <span>{ctx.t("subagent.panel")}</span>
          </div>
          <ul className="henira-subagent-panel-list">
            {subs.map((row) => (
              <li
                key={row.rowId}
                className="henira-subagent-panel-item"
                data-status={row.status}
                title={`${row.name} · ${row.agent}`}
              >
                <StatusGlyph status={row.status} ctx={ctx} />
                <span className="henira-subagent-panel-item-text">
                  {row.description || row.name}
                </span>
                <span className="henira-subagent-panel-item-state">
                  {ctx.t(`subagent.status.${row.status}`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};
