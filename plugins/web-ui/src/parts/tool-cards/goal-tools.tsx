// goal 三工具卡（熔断定标批 2026-12-21）：create/get/update_goal 的 keyed 卡——一行摘要卡
// （类别词 + 动作/预算）。此前零登记落通用兜底卡，裸名「Get Goal / Update Goal」出行
// （用户实拍指认）；目标详情本体住 GoalDock/横幅，卡不重复铺 JSON。
import { ToolRow } from "../row-chrome.js";
import { TargetGlyph } from "../icons.js";
import { type CardProps, failureTitle, toolFailure } from "./shell.js";

function parseInput(row: { input: string }): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(row.input);
    return v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** update_goal 动作 → 摘要词；未知动作不出摘要（宁缺毋滥）。 */
function updateActionWord(input: Record<string, unknown> | null, ctx: CardProps["ctx"]) {
  const action = input?.action;
  if (typeof action !== "string") return undefined;
  const known = new Set(["complete", "blocked", "pause", "resume", "edit"]);
  return known.has(action) ? ctx.t(`tool.goal.action.${action}`) : undefined;
}

function GoalToolCard({ row, ctx }: CardProps): React.ReactNode {
  const running = row.status === "running";
  const input = parseInput(row);
  let kindLabel: string;
  let primary: string | undefined;
  if (row.name === "create_goal") {
    kindLabel = ctx.t(running ? "tool.kind.goalCreating" : "tool.kind.goalCreated");
    const rounds = input?.max_goal_rounds;
    if (typeof rounds === "number") {
      primary = ctx.t("tool.goal.budget").replace("{n}", String(rounds));
    }
  } else if (row.name === "update_goal") {
    kindLabel = ctx.t(running ? "tool.kind.goalUpdating" : "tool.kind.goalUpdated");
    primary = updateActionWord(input, ctx);
  } else {
    kindLabel = ctx.t(running ? "tool.kind.goalViewing" : "tool.kind.goalViewed");
  }
  return (
    <ToolRow
      icon={<TargetGlyph size={16} />}
      kindLabel={kindLabel}
      primary={primary}
      busy={running}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
    />
  );
}

export { GoalToolCard };
