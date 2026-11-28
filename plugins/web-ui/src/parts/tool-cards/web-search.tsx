// 网络搜索卡（D-096）：静态一行——类别词「正在/已搜索网络」+ 查询词摘要 + provider 与
// 条数徽章。不展开源列表（结果由最终回答承载；行只表达搜索动作，grep 卡同哲学）。
import { ToolRow } from "../row-chrome.js";
import { toolGlyph } from "../tool-icons.js";
import { asMeta, type CardProps, failureTitle, parseInput, str, toolFailure } from "./shell.js";

function WebSearchCard({ row, ctx }: CardProps): React.ReactNode {
  const running = row.status === "running";
  const meta = row.output === undefined ? null : asMeta(row, "web_search");
  const input = parseInput(row);
  const query =
    (meta === null ? null : str(meta.query)) ?? (input === null ? null : str(input.query)) ?? "";
  const provider = meta === null ? null : str(meta.provider);
  const results = meta === null ? null : Array.isArray(meta.results) ? meta.results.length : null;
  const truncated = meta !== null && meta.truncated === true;
  const primary =
    query !== "" ? `${ctx.t("tool.web.searchVia")} ${query}` : ctx.t("tool.web.searchVia");
  const badge =
    results === null
      ? undefined
      : `${results}${truncated ? "+" : ""} ${ctx.t("tool.web.results")}${truncated ? ` · ${ctx.t("tool.web.truncated")}` : ""}`;
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(running ? "tool.kind.webSearching" : "tool.kind.webSearched")}
      kindDetail={provider === null ? undefined : `${ctx.t("tool.web.via")} ${provider}`}
      primary={primary}
      busy={running}
      canToggle={false}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
      secondary={badge}
    />
  );
}

export { WebSearchCard };
