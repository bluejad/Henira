// 网页抓取卡（D-096）：静态一行——类别词「正在/已抓取」+ URL + HTTP 状态与字符数徽章。
// 不展开正文（页面正文进最终回答；行只表达抓取动作与落点）。
import { ToolRow } from "../row-chrome.js";
import { toolGlyph } from "../tool-icons.js";
import {
  asMeta,
  type CardProps,
  failureTitle,
  num,
  parseInput,
  str,
  toolFailure,
} from "./shell.js";

function WebFetchCard({ row, ctx }: CardProps): React.ReactNode {
  const running = row.status === "running";
  const meta = row.output === undefined ? null : asMeta(row, "web_fetch");
  const input = parseInput(row);
  const url =
    (meta === null ? null : str(meta.url)) ?? (input === null ? null : str(input.url)) ?? "";
  const statusCode = meta === null ? null : num(meta.statusCode);
  const chars = meta === null ? null : num(meta.chars);
  const truncated = meta !== null && meta.truncated === true;
  const primary = url !== "" ? url : ctx.t("tool.web.fetchOf");
  const status = statusCode === null ? undefined : `${ctx.t("tool.web.httpStatus")} ${statusCode}`;
  const badge =
    chars === null
      ? undefined
      : `${chars.toLocaleString("en-US")} ${ctx.t("tool.web.chars")}${truncated ? ` · ${ctx.t("tool.web.truncated")}` : ""}`;
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(running ? "tool.kind.webFetching" : "tool.kind.webFetched")}
      kindDetail={status}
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

export { WebFetchCard };
