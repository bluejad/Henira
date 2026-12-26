// 官方件：子智能体胶囊 + 上拉面板（composer.dock 第四官方条目，2026-12-14 用户拍板）。
// 第一版点击开右栏子智能体面板 tab；用户指认要「自己的上拉面板」——与 todo/goal/排队
// 同款：胶囊只读（机器人图标 + 「子智能体 N」/「子智能体 N 运行中」+ 展开箭头），点击
// 向上弹面板（disclosure：role=group、外点/Esc 收起），列当前会话的子智能体（状态圆盘 +
// 描述 + 状态词）。**行可点**（2026-12-14 二修）：点击经 host.openSubagentTab 在右栏打开/
// 激活该子智能体的子会话 tab（与时间线卡眼睛钮同一路径），并收起上拉面板；行是原生
// button，所以 hover 出手型。上拉面板类名 .henira-subagent-popup*——**不得**复用右栏列表
// 的 .henira-subagent-panel（撞过一次：absolute 把右栏整块挪出视口 → 空白）。
// 右栏子智能体面板不动（它自己的入口/内容保持原样）。
// 数据 = 行投影里的 subagent 行（SubagentRow 按 callId upsert，一个子智能体一行）——
// 零新 API；没有子智能体不渲染。外形同 todo/goal 胶囊（30px / 9999px 圆角 / 浮起影 /
// 窄窗跟中间栏收缩 + 省略号）。

import type { Row } from "@henira/protocol";
import type { WebPart, WebPartContext } from "@henira/ui-foundation";
import {
  CaretDownGlyph,
  openSubagentTab,
  RobotGlyph,
  StatusGlyph,
  slotPart,
  useDismiss,
} from "@henira/ui-foundation";
import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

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
  // D-109 零件槽：状态盘走槽上解析（第三方 replaceSlot("ui.status-glyph") 顶替、卸载回落官方件）
  const StatusGlyphPart = slotPart(ctx, "ui.status-glyph", StatusGlyph);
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
        // biome-ignore lint/a11y/useSemanticElements: 面板是 disclosure 展开体——fieldset 会引入表单语义与默认边框（appearance.tsx 分段控件同款豁免）
        <div
          className="henira-subagent-popup"
          id={panelId}
          role="group"
          aria-label={ctx.t("subagent.panel")}
        >
          <div className="henira-subagent-popup-title">
            <span className="henira-subagent-popup-title-icon" aria-hidden={true}>
              <RobotGlyph size={16} />
            </span>
            <span>{ctx.t("subagent.panel")}</span>
          </div>
          <ul className="henira-subagent-popup-list">
            {subs.map((row) => {
              // 行可点条件与时间线卡眼睛钮同值：宿主能读子会话快照 + 有 childSessionId
              const openable =
                ctx.sessionId !== null &&
                ctx.client.readSubagentSnapshot !== undefined &&
                row.childSessionId !== "";
              const text = row.description || row.name;
              const body = (
                <>
                  <StatusGlyphPart status={row.status} ctx={ctx} />
                  <span className="henira-subagent-popup-item-text">{text}</span>
                  <span className="henira-subagent-popup-item-state">
                    {ctx.t(`subagent.status.${row.status}`)}
                  </span>
                </>
              );
              return (
                <li key={row.rowId} className="henira-subagent-popup-row" data-status={row.status}>
                  {openable ? (
                    <button
                      type="button"
                      className="henira-subagent-popup-item"
                      title={`${ctx.t("subagent.open")} · ${row.name} · ${row.agent}`}
                      aria-label={`${ctx.t("subagent.open")}：${text}`}
                      onClick={() => {
                        openSubagentTab(ctx, row.childSessionId, row.name, row.description);
                        setOpen(false);
                      }}
                    >
                      {body}
                    </button>
                  ) : (
                    <div
                      className="henira-subagent-popup-item henira-subagent-popup-item--static"
                      title={`${row.name} · ${row.agent}`}
                    >
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
};
