// 子代理控制工具卡（interfaces #19）：wait_agent / list_agents / send_message /
// interrupt_agent 四控制工具的词表化显示——此前落通用卡画「原始参数 + 原始 JSON 结果」，
// 用户看不懂（2026-12-03 活体反馈）。运行/完成按工具给人类短语；wire 名与 callId 保留在
// rowTitle 悬停（五家 call id 0/5 显示纪律不破坏）。wait_agent 四家无先例（ZCode 阻塞等
// 已废弃、三家指引劝退），措辞按本仓词表纪律自拟。
import type { ToolRow } from "@henira/protocol";
import {
  type CardProps,
  failureTitle,
  num,
  parseInput,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
  toolFailure,
} from "@henira/ui-foundation";
import { formatWorkDuration } from "../conversation/format.js";
import { toolGlyph } from "../tool-icons.js";

/** 工具结果 content 里的 JSON 对象（wait_agent {timedOut} / list_agents {running,agents} /
 *  send_message、interrupt_agent {ok}）；非对象形状一律 null 降级短语 */
function outputJson(row: ToolRow): Record<string, unknown> | null {
  const raw = row.output?.content;
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function SubagentControlCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRowChromePart = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const running = row.status === "running";
  const input = parseInput(row);
  const out = outputJson(row);
  let kindKey: string;
  let primary: string;
  let secondary: string | undefined;
  switch (row.name) {
    case "wait_agent": {
      const cap = num(input?.timeoutMs);
      const capLabel = cap !== null ? formatWorkDuration(cap, ctx.t) : null;
      const timedOut = typeof out?.timedOut === "boolean" ? out.timedOut : null;
      kindKey = running ? "tool.subagent.waiting" : "tool.subagent.waited";
      primary = running
        ? capLabel !== null
          ? `${ctx.t("tool.subagent.waitCap")} ${capLabel}`
          : ctx.t("tool.subagent.waitCapNone")
        : timedOut === true
          ? ctx.t("tool.subagent.waitTimeout")
          : ctx.t("tool.subagent.waitResult");
      break;
    }
    case "list_agents": {
      const agents = Array.isArray(out?.agents) ? out.agents.length : null;
      kindKey = running ? "tool.subagent.listing" : "tool.subagent.listed";
      primary = ctx.t("tool.subagent.listPrimary");
      secondary = agents !== null ? `${agents} ${ctx.t("tool.subagent.listCount")}` : undefined;
      break;
    }
    case "send_message": {
      const name = str(input?.name) ?? "";
      kindKey = running ? "tool.subagent.sending" : "tool.subagent.sent";
      primary =
        name !== "" ? `${ctx.t("tool.subagent.sendTo")} ${name}` : ctx.t("tool.subagent.sent");
      break;
    }
    case "interrupt_agent": {
      const name = str(input?.name) ?? "";
      kindKey = running ? "tool.subagent.stopping" : "tool.subagent.stopped";
      primary =
        name !== ""
          ? `${ctx.t("tool.subagent.stopTarget")} ${name}`
          : ctx.t("tool.subagent.stopped");
      break;
    }
    default: {
      kindKey = running ? "tool.kind.running" : "tool.kind.ran";
      primary = row.name;
    }
  }
  return (
    <ToolRowChromePart
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(kindKey)}
      primary={primary}
      busy={running}
      persistKey={`${ctx.sessionId ?? ""}:${row.callId}`}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
      secondary={secondary}
    />
  );
}

export { SubagentControlCard };
