// 网页抓取卡（D-096 / R219）：一行摘要（类别词「正在/已抓取」+ URL + HTTP 状态与字符数
// 徽章）+ 可展开检索详情——点行展开：完整 URL 安全外链（等宽）+ HTTP 状态 + 内容截断标。
// 正文不进卡片（正文进最终回答；[dsh] web_fetch 卡同口径——只给检索元信息，不给页面正文）。
// R221：展开体挂线缩进（.henira-row-detail，样式基准 ZCode）；链接文字 = 完整 URL
//（此前只有域名，[dsh] 同内容）。

import {
  asMeta,
  type CardProps,
  failureTitle,
  num,
  parseInput,
  safeHttpUrl,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
  toolFailure,
  useAwaitingApproval,
} from "@henira/ui-foundation";
import { toolGlyph } from "../tool-icons.js";

function WebFetchCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const running = row.status === "running";
  const meta = row.output === undefined ? null : asMeta(row, "web_fetch");
  const input = parseInput(row);
  const url =
    (meta === null ? null : str(meta.url)) ?? (input === null ? null : str(input.url)) ?? "";
  const statusCode = meta === null ? null : num(meta.statusCode);
  const chars = meta === null ? null : num(meta.chars);
  // R224：有效截断 = provider 封顶或引擎出口限量（默认 50KB/2000 行）任一——只看
  // meta.truncated 会在引擎砍掉时漏标，卡片字符数就与模型实际看到的内容不一致
  const truncated =
    (meta !== null && meta.truncated === true) || row.output?.truncated !== undefined;
  const primary = url !== "" ? url : ctx.t("tool.web.fetchOf");
  const status = statusCode === null ? undefined : `${ctx.t("tool.web.httpStatus")} ${statusCode}`;
  const badge =
    chars === null
      ? undefined
      : `${chars.toLocaleString("en-US")} ${ctx.t("tool.web.chars")}${truncated ? ` · ${ctx.t("tool.web.truncated")}` : ""}`;
  const href = meta === null ? undefined : safeHttpUrl(url);
  const body =
    meta === null ? undefined : (
      <div className="henira-row-detail">
        <div className="henira-web-fetch-body">
          {url === "" ? null : href !== undefined ? (
            <a className="henira-web-fetch-url" href={href} target="_blank" rel="noreferrer">
              {url}
            </a>
          ) : (
            // 非 http(s)（javascript:/data:/file:）降级纯文本——与搜索卡的 SafeLink 纪律一致
            <span className="henira-web-fetch-url is-plain">{url}</span>
          )}
          <div className="henira-web-result-date">
            {status ?? ""}
            {truncated
              ? `${status === undefined ? "" : " · "}${ctx.t("tool.web.contentTruncated")}`
              : ""}
          </div>
        </div>
      </div>
    );
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(
        awaiting
          ? "tool.kind.awaitingApproval"
          : running
            ? "tool.kind.webFetching"
            : "tool.kind.webFetched",
      )}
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
