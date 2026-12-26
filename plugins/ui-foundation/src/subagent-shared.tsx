// 子代理共享件（2026-12-05 十四修拆出；拆包批 3 从 web-ui conversation/ 下沉 foundation
// ——时间线卡/面板行/派发卡（conversation 域）与入口胶囊（ui-composer）共用，住底座
// 否则 composer→conversation 成环）：状态盘 + 打开子会话 + 行数据形状。

import type { SubagentStatus, TokenUsage } from "@henira/protocol";
import type { ReactNode } from "react";
import { CheckDiscGlyph, ProhibitGlyph, SpinnerDiscGlyph, XCircleGlyph } from "./icons.js";
import type { WebPartContext } from "./types.js";

export const STATUS_TONE: Record<SubagentStatus, "ok" | "run" | "err" | "off"> = {
  queued: "run",
  running: "run",
  completed: "ok",
  error: "err",
  cancelled: "off",
  interrupted: "off",
};

/** 行数据（时间线卡、面板行、派发卡收据共用；幂等归一三个来源——
 *  协议 SubagentRow 结构兼容本形，面板从 SubagentInfo 映射） */
export type SubagentCardData = {
  childSessionId: string;
  name: string;
  agent: string;
  description: string;
  status: SubagentStatus;
  usage?: TokenUsage;
  durationMs?: number;
  stoppedBy?: "user" | "model" | "system";
  truncated?: boolean;
  error?: string;
};

/** 行首状态图标（2026-12-04 用户实拍指认「○ / ✓」丑）：统一圆盘族——
 *  完成=实心盘+勾、失败=叉盘、停止=斜杠盘、运行=实心盘缺角（fill）转圈。
 *  形状/字重同族，粗细一致，15px 下看得清（不再细描边糊成小点；运行态此前漏在
 *  族外用细圈 CircleNotch，用户一眼认出「还是原来的图标」）。 */
/** 替换契约（D-109 `ui.status-glyph` 零件槽）：替换件纯呈现吃同一组 props（dsh Labels 同形状） */
export interface StatusGlyphProps {
  status: SubagentStatus;
  ctx: WebPartContext;
}

/** `ui.status-glyph` 槽件形状（D-109 名册）：官方默认件 = StatusGlyph */
export type StatusGlyphPart = (props: StatusGlyphProps) => ReactNode;

export function StatusGlyph({ status, ctx }: StatusGlyphProps) {
  const tone = STATUS_TONE[status];
  const Glyph =
    status === "completed"
      ? CheckDiscGlyph
      : status === "error"
        ? XCircleGlyph
        : status === "running" || status === "queued"
          ? SpinnerDiscGlyph
          : ProhibitGlyph;
  return (
    <span
      role="img"
      className={`henira-subagent-state henira-subagent-state--${tone}`}
      aria-label={ctx.t(`subagent.status.${status}`)}
      title={ctx.t(`subagent.status.${status}`)}
    >
      <Glyph size={15} />
    </span>
  );
}

/** 打开子会话 tab（卡片 / 面板共用）：ui-state 持久引用，同 runId 只开一个。
 *  优先宿主门面（宿主读当前 uiState 合并；行 memo 冻结的旧 ctx.uiState 不参与——
 *  2026-12-03 活体：部件侧各拿旧 tabs 互相顶掉，永远只剩最后点的一个）；
 *  旧宿主无门面 = 自管路径兜底。tab 标题 = 人读的描述（2026-12-04 用户拍板，
 *  「探索图片网站子项目」不显示代号 explore-site；代号仍在面板行第二位可对号）。 */
export function openSubagentTab(
  ctx: WebPartContext,
  runId: string,
  name: string,
  title: string,
): void {
  if (ctx.host.openSubagentTab !== undefined) {
    ctx.host.openSubagentTab(runId, name, title);
    return;
  }
  const rp = ctx.uiState?.rightPanel;
  const tabs = Array.isArray(rp?.tabs) ? (rp?.tabs as unknown[]) : [];
  const id = `sub-${runId}`;
  const existing = tabs.find(
    (tab) => typeof tab === "object" && tab !== null && (tab as { id?: string }).id === id,
  );
  if (existing === undefined) {
    tabs.push({ id, kind: "subagent", title, childSessionId: runId });
  } else if (typeof existing === "object" && existing !== null) {
    (existing as { title?: string }).title = title;
  }
  ctx.updateUiState?.({
    rightPanel: { open: true, active: id, tabs: tabs as never },
  });
}
