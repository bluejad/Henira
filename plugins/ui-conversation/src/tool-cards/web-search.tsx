// 网络搜索卡（D-096 / R219）：一行摘要（类别词「正在/已搜索网络」+ 查询词 + provider 与
// 条数徽章）+ 可展开源列表——点行展开：序号 + 标题/域名安全外链 + snippet 纯文本 + 时间；
// 外部内容不可信纪律照旧（链接只放行 http(s)、snippet 不解析 markdown）。数据全在
// __meta.results（数据在手、只差渲染；[dsh] web 卡 WebBlock 同形状）。
// R221：展开体挂线缩进（.henira-row-detail，ZCode 同形——样式基准是 ZCode；此前裸列表从
// 行首起排「顶头」）。摘要来自 __meta.results[].snippet：provider 自带（tavily）或服务层
// 用抓取 provider 的页面 meta 描述补齐（deepseek 原生搜索只有 url+title，见 plugin-web）。

import {
  asMeta,
  type CardProps,
  failureTitle,
  linkLabelOf,
  parseInput,
  safeHttpUrl,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
  toolFailure,
  useAwaitingApproval,
} from "@henira/ui-foundation";
import { toolGlyph } from "../tool-icons.js";

/** 一条来源：标题/域名外链 + snippet 纯文本 + 发布时间（字段缺失即省略） */
function WebSourceItem(props: { item: Record<string, unknown> }): React.ReactNode {
  const url = str(props.item.url) ?? "";
  const title = str(props.item.title);
  const snippet = str(props.item.snippet);
  const publishedAt = str(props.item.publishedAt);
  const href = safeHttpUrl(url);
  const label = linkLabelOf(url, title);
  return (
    <li className="henira-web-result">
      {href !== undefined ? (
        <a className="henira-web-result-link" href={href} target="_blank" rel="noreferrer">
          {label}
        </a>
      ) : (
        <span className="henira-web-result-link is-plain">{label}</span>
      )}
      {snippet !== null && snippet !== "" ? (
        <div className="henira-web-result-snippet">{snippet}</div>
      ) : null}
      {publishedAt !== null && publishedAt !== "" ? (
        <div className="henira-web-result-date">{publishedAt}</div>
      ) : null}
    </li>
  );
}

function WebSearchCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const running = row.status === "running";
  const meta = row.output === undefined ? null : asMeta(row, "web_search");
  const input = parseInput(row);
  const query =
    (meta === null ? null : str(meta.query)) ?? (input === null ? null : str(input.query)) ?? "";
  const provider = meta === null ? null : str(meta.provider);
  const rawResults = meta === null ? null : Array.isArray(meta.results) ? meta.results : null;
  const results = rawResults === null ? null : rawResults.length;
  // R224：provider 封顶或引擎出口限量任一都算截断（与 web_fetch 同一有效截断口径）
  const truncated =
    (meta !== null && meta.truncated === true) || row.output?.truncated !== undefined;
  const primary =
    query !== "" ? `${ctx.t("tool.web.searchVia")} ${query}` : ctx.t("tool.web.searchVia");
  const badge =
    results === null
      ? undefined
      : `${results}${truncated ? "+" : ""} ${ctx.t("tool.web.results")}${truncated ? ` · ${ctx.t("tool.web.truncated")}` : ""}`;
  const body =
    rawResults === null ? undefined : (
      <div className="henira-row-detail">
        <div className="henira-web-results">
          {rawResults.length === 0 ? (
            <div className="henira-web-results-note">{ctx.t("tool.web.noResults")}</div>
          ) : (
            <ol className="henira-web-result-list">
              {rawResults.map((item, index) => {
                const record =
                  typeof item === "object" && item !== null
                    ? (item as Record<string, unknown>)
                    : {};
                // biome-ignore lint/suspicious/noArrayIndexKey: 来源列表无状态纯呈现（provider 序即渲染序）
                return <WebSourceItem key={index} item={record} />;
              })}
            </ol>
          )}
          {truncated ? (
            <div className="henira-web-results-note">{ctx.t("tool.web.truncated")}</div>
          ) : null}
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
            ? "tool.kind.webSearching"
            : "tool.kind.webSearched",
      )}
      kindDetail={provider === null ? undefined : `${ctx.t("tool.web.via")} ${provider}`}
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

export { WebSearchCard };
