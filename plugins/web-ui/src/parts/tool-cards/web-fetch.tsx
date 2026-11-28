// 网页抓取卡（D-096 / R219）：一行摘要（类别词「正在/已抓取」+ URL + HTTP 状态与字符数
// 徽章）+ 可展开检索详情——点行展开：URL 安全外链 + HTTP 状态 + 截断标。正文不进卡片
//（正文进最终回答；[dsh] web_fetch 卡同口径——只给检索元信息，不给页面正文）。
import { ToolRow } from "../row-chrome.js";
import { toolGlyph } from "../tool-icons.js";
import {
  asMeta,
  type CardProps,
  failureTitle,
  linkLabelOf,
  num,
  parseInput,
  safeHttpUrl,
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
  const href = meta === null ? undefined : safeHttpUrl(url);
  const body =
    meta === null ? undefined : (
      <div className="henira-web-fetch-body">
        {href !== undefined ? (
          <a className="henira-web-result-link" href={href} target="_blank" rel="noreferrer">
            {linkLabelOf(url, null)}
          </a>
        ) : null}
        <div className="henira-web-result-date">
          {status ?? ""}
          {truncated ? `${status === undefined ? "" : " · "}${ctx.t("tool.web.truncated")}` : ""}
        </div>
      </div>
    );
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(running ? "tool.kind.webFetching" : "tool.kind.webFetched")}
      kindDetail={status}
      primary={primary}
      busy={running}
      persistKey={`${ctx.sessionId ?? ""}:${row.callId}`}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
      secondary={badge}
    >
      {body}
    </ToolRow>
  );
}

export { WebFetchCard };
