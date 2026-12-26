// goal 三工具卡（熔断定标批 2026-12-21）：create/get/update_goal 的 keyed 卡——一行摘要卡
// （类别词 + 动作/预算）+ 可展开参数/结果体（首版丢了展开体被用户打回：失败行看不到
// 模型发了什么、错在哪）。目标详情本体住 GoalDock/横幅，卡不重复铺 JSON。

import {
  type CardProps,
  failureTitle,
  parseInput,
  slotPart,
  TargetGlyph,
  ToolRow as ToolRowChrome,
  toolFailure,
  tryFormatJson,
} from "@henira/ui-foundation";

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return JSON.stringify(value, null, 2) ?? "";
}

function isFlatObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((item) => item === null || typeof item !== "object");
}

/** update_goal 动作 → 摘要词；未知动作不出摘要（宁缺毋滥，展开体兜底全量参数）。 */
function updateActionWord(input: Record<string, unknown> | null, ctx: CardProps["ctx"]) {
  const action = input?.action;
  if (typeof action !== "string") return undefined;
  const known = new Set(["complete", "blocked", "pause", "resume", "edit"]);
  return known.has(action) ? ctx.t(`tool.goal.action.${action}`) : undefined;
}

function GoalToolCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const running = row.status === "running";
  const input = parseInput(row);
  const failed = row.status === "error" || row.output?.isError === true;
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
      canToggle={input !== null || row.output !== undefined}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
    >
      <div className="henira-tool-card">
        {input !== null ? (
          <section className="henira-tool-section">
            <h4 className="henira-tool-label">{ctx.t("tool.params")}</h4>
            {input !== null && isFlatObject(input) ? (
              Object.keys(input).length > 0 ? (
                <dl className="henira-param-list">
                  {Object.entries(input).map(([key, value]) => (
                    <div key={key} className="henira-param-row">
                      <dt>{key}</dt>
                      <dd>{displayValue(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="henira-tool-empty">{ctx.t("tool.noParams")}</p>
              )
            ) : (
              <pre className="henira-tool-pre is-args">{JSON.stringify(input, null, 2)}</pre>
            )}
          </section>
        ) : null}
        <section className="henira-tool-section">
          <h4 className="henira-tool-label">
            {failed ? ctx.t("tool.error") : ctx.t("tool.result")}
          </h4>
          {row.output !== undefined && row.output.content !== "" ? (
            <pre className={`henira-tool-pre${failed ? " is-error" : ""}`}>
              {tryFormatJson(row.output.content) ?? row.output.content}
            </pre>
          ) : (
            <p className="henira-tool-empty">
              {running ? ctx.t("tool.waiting") : ctx.t("tool.noResult")}
            </p>
          )}
        </section>
      </div>
    </ToolRow>
  );
}

export { GoalToolCard };
