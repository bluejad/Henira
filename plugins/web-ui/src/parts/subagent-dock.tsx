// 官方件：子智能体入口胶囊（composer.dock 第四官方条目，2026-12-14 用户拍板）。
// 「子智能体现在是在右侧……就是再多一个入口嘛」——胶囊只读、不是面板：点击 = 打开右栏
// 并激活现有「子智能体面板」tab（宿主门面 openSubagentsPanel 做 tabs 合并；右栏本身
// 零改动）。数据 = 行投影里的 subagent 行（SubagentRow 按 callId upsert，一个子智能体
// 一行）——零新 API；没有子智能体不渲染。文案：有运行中/排队的 → 「子智能体 N 运行中」，
// 否则「子智能体 N」。外形同 todo/goal 胶囊（30px / 9999px 圆角 / 浮起影 / 窄窗收缩）。

import type { Row } from "@henira/protocol";
import { useMemo, useSyncExternalStore } from "react";
import type { WebPart, WebPartContext } from "../types.js";
import { RobotGlyph } from "./icons.js";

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
  const rows = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).rows,
    () => EMPTY_ROWS,
  );
  const counts = useMemo(() => subagentCounts(rows), [rows]);
  if (ctx.sessionId === null || counts.total === 0) return null;
  const label =
    counts.active > 0
      ? ctx.t("subagent.pill.running").replace("{n}", String(counts.active))
      : ctx.t("subagent.pill.total").replace("{n}", String(counts.total));
  const open = (): void => {
    if (ctx.host.openSubagentsPanel !== undefined) {
      ctx.host.openSubagentsPanel();
      return;
    }
    // 旧宿主（无门面）：部件自算 tabs——ctx.uiState 可能是旧快照（宿主侧注释），仅作兜底
    const rp = ctx.uiState?.rightPanel;
    const tabs: Array<{ id: string; kind: string }> = Array.isArray(rp?.tabs)
      ? [...(rp.tabs as Array<{ id: string; kind: string }>)]
      : [];
    if (!tabs.some((tab) => tab.id === "subagents-panel")) {
      tabs.push({ id: "subagents-panel", kind: "subagents" });
    }
    ctx.updateUiState?.({ rightPanel: { open: true, active: "subagents-panel", tabs } });
  };
  return (
    <div className="henira-subagent-dock">
      <button
        type="button"
        className="henira-subagent-pill"
        title={ctx.t("subagent.pill.open")}
        onClick={open}
      >
        <span className="henira-subagent-pill-glyph" aria-hidden={true}>
          <RobotGlyph size={14} />
        </span>
        <span className="henira-subagent-pill-text">{label}</span>
      </button>
    </div>
  );
};
