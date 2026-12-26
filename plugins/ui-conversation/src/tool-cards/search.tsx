// 搜索卡（R178/R228）：静态行——类别词「已搜索/正在搜索」+ 一句「查找 <pattern>」。
// R228：grep/glob 结果可展开（dsh SearchBlock 形）——按文件分组 + 行号 + 命中行，
// 聊天流 8 行封顶、超出给「… 其余 N 行结果」；头行计数与截断说明、整卡复制。
// 数据源 = 工具结果 __meta（plugins/fs-search 产 matches/files/counts/totalSeen），
// 字段窄化不过一律退回静态行（dsh「宁缺毋滥」纪律）。

import {
  asMeta,
  type CardProps,
  CaretGlyph,
  CopyButton as CopyButtonDefault,
  failureTitle,
  num,
  parseInput,
  slotPart,
  str,
  strArray,
  ToolRow as ToolRowChrome,
  toolFailure,
  useAwaitingApproval,
} from "@henira/ui-foundation";
import { useState } from "react";
import { toolGlyph } from "../tool-icons.js";

/** 聊天流里结果卡的行上限（dsh CHAT_SEARCH_MAX_LINES 同值）。 */
const MAX_VISIBLE_ROWS = 8;

interface GrepMatch {
  file: string;
  line: number;
  text: string;
  /** false = 上下文行（-A/-B/-C），渲染弱色 */
  isMatch: boolean;
}

type SearchData =
  | { kind: "grep-content"; matches: GrepMatch[]; headLimit: number }
  | { kind: "grep-files"; files: string[]; totalFiles: number }
  | { kind: "grep-count"; counts: { file: string; count: number }[]; totalFiles: number }
  | { kind: "glob"; files: string[]; total: number };

/** grep __meta 窄化：三种 output_mode 各自校验，任一字段不过 = 整体 null。 */
function grepData(row: CardProps["row"]): SearchData | null {
  const meta = asMeta(row, "grep");
  if (meta === null) return null;
  const mode = str(meta.mode);
  if (mode === "content") {
    const raw = meta.matches;
    if (!Array.isArray(raw)) return null;
    const matches: GrepMatch[] = [];
    for (const item of raw) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
      const record = item as Record<string, unknown>;
      const file = str(record.file);
      const line = num(record.line);
      const text = str(record.text);
      if (file === null || line === null || text === null) return null;
      matches.push({ file, line, text, isMatch: record.match !== false });
    }
    return { kind: "grep-content", matches, headLimit: num(meta.headLimit) ?? 250 };
  }
  if (mode === "files_with_matches") {
    const files = strArray(meta.files);
    if (files === null) return null;
    return { kind: "grep-files", files, totalFiles: num(meta.totalFiles) ?? files.length };
  }
  if (mode === "count") {
    const raw = meta.counts;
    if (!Array.isArray(raw)) return null;
    const counts: { file: string; count: number }[] = [];
    for (const item of raw) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
      const record = item as Record<string, unknown>;
      const file = str(record.file);
      const count = num(record.count);
      if (file === null || count === null) return null;
      counts.push({ file, count });
    }
    return { kind: "grep-count", counts, totalFiles: num(meta.totalFiles) ?? counts.length };
  }
  return null;
}

/** glob __meta 窄化：files 全为字符串、total 为数字。 */
function globData(row: CardProps["row"]): SearchData | null {
  const meta = asMeta(row, "glob");
  if (meta === null) return null;
  const files = strArray(meta.files);
  const total = num(meta.total);
  if (files === null || total === null) return null;
  return { kind: "glob", files, total };
}

/** 展示行：文件头/命中行/路径/计数行（封顶按它计数，文件头也算一行）。 */
type DisplayRow =
  | { type: "file"; index: number; path: string; count: number }
  | { type: "match"; index: number; line: number; text: string; isMatch: boolean }
  | { type: "path"; path: string }
  | { type: "count"; path: string; count: number };

/** 展示行稳定 key（同文件内行号唯一；路径列表按路径）。 */
function displayKey(row: DisplayRow): string {
  if (row.type === "match") return `m:${row.index}:${row.line}`;
  if (row.type === "path") return `p:${row.path}`;
  if (row.type === "count") return `c:${row.path}`;
  return `f:${row.index}`;
}

/** content 模式按文件分组（首现序）；files/glob 是路径列表；count 是「N 路径」列表。 */
function groupMatches(matches: GrepMatch[]): { path: string; matches: GrepMatch[] }[] {
  const groups: { path: string; matches: GrepMatch[] }[] = [];
  const index = new Map<string, number>();
  for (const match of matches) {
    const existing = index.get(match.file);
    if (existing === undefined) {
      index.set(match.file, groups.length);
      groups.push({ path: match.file, matches: [match] });
    } else {
      groups[existing]?.matches.push(match);
    }
  }
  return groups;
}

/** 可见行（文件组可单独收起；收起组的命中行不参与封顶计数）。 */
function displayRows(data: SearchData, collapsed: ReadonlySet<number>): DisplayRow[] {
  if (data.kind === "grep-content") {
    const rows: DisplayRow[] = [];
    groupMatches(data.matches).forEach((group, index) => {
      rows.push({ type: "file", index, path: group.path, count: group.matches.length });
      if (collapsed.has(index)) return;
      for (const match of group.matches) {
        rows.push({
          type: "match",
          index,
          line: match.line,
          text: match.text,
          isMatch: match.isMatch,
        });
      }
    });
    return rows;
  }
  if (data.kind === "grep-count") {
    return data.counts.map((item) => ({ type: "count", path: item.file, count: item.count }));
  }
  return data.files.map((path) => ({ type: "path", path }));
}

/** 复制内容 = 完整结果（不受折叠/封顶影响）。 */
function copyText(data: SearchData): string {
  if (data.kind === "grep-content") {
    return groupMatches(data.matches)
      .map((group) =>
        [group.path, ...group.matches.map((match) => `${match.line}: ${match.text}`)].join("\n"),
      )
      .join("\n\n");
  }
  if (data.kind === "grep-count") {
    return data.counts.map((item) => `${item.count}  ${item.file}`).join("\n");
  }
  return data.files.join("\n");
}

/** 头行计数：files/glob 有真实总数（截断时写「显示 X / 共 N」）；content 只有上限信号。 */
function summaryText(data: SearchData, t: CardProps["ctx"]["t"]): string {
  if (data.kind === "grep-content") {
    const matched = data.matches.filter((match) => match.isMatch).length;
    const files = groupMatches(data.matches).length;
    return `${matched} ${t("tool.search.matches")} · ${files} ${t("tool.search.files")}`;
  }
  if (data.kind === "grep-files") {
    const truncated = data.files.length < data.totalFiles;
    return truncated
      ? `${t("tool.search.showing")} ${data.files.length} / ${data.totalFiles} ${t("tool.search.files")}`
      : `${data.files.length} ${t("tool.search.files")}`;
  }
  if (data.kind === "grep-count") {
    const truncated = data.counts.length < data.totalFiles;
    return truncated
      ? `${t("tool.search.showing")} ${data.counts.length} / ${data.totalFiles} ${t("tool.search.files")}`
      : `${data.counts.length} ${t("tool.search.files")}`;
  }
  const truncated = data.files.length < data.total;
  return truncated
    ? `${t("tool.search.showing")} ${data.files.length} / ${data.total} ${t("tool.search.paths")}`
    : `${data.files.length} ${t("tool.search.paths")}`;
}

function ResultRow({
  row,
  collapsed,
  onToggle,
}: {
  row: DisplayRow;
  collapsed: ReadonlySet<number>;
  onToggle: (index: number) => void;
}): React.ReactNode {
  if (row.type === "path") {
    return <div className="henira-search-path">{row.path}</div>;
  }
  if (row.type === "count") {
    return (
      <div className="henira-search-count-row">
        <span className="henira-search-count-value">{row.count}</span>
        <span className="henira-search-path">{row.path}</span>
      </div>
    );
  }
  if (row.type === "file") {
    const open = !collapsed.has(row.index);
    return (
      <button
        type="button"
        className="henira-search-file"
        aria-expanded={open}
        onClick={() => onToggle(row.index)}
      >
        <span className={`henira-search-file-caret${open ? " is-open" : ""}`}>
          <CaretGlyph size={14} />
        </span>
        <span className="henira-search-path">{row.path}</span>
        <span className="henira-search-file-count">{row.count}</span>
      </button>
    );
  }
  return (
    <div className={`henira-search-line${row.isMatch ? "" : " is-context"}`}>
      <span className="henira-search-line-no">{row.line}</span>
      <span className="henira-search-line-text">{row.text}</span>
    </div>
  );
}

function SearchResultCard({
  data,
  ctx,
}: {
  data: SearchData;
  ctx: CardProps["ctx"];
}): React.ReactNode {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set());
  // D-109 零件槽：复制钮走槽上解析（第三方 replaceSlot("ui.copy-button") 顶替、卸载回落）
  const CopyButton = slotPart(ctx, "ui.copy-button", CopyButtonDefault);
  const toggleFile = (index: number): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };
  const rows = displayRows(data, collapsed);
  const visible = expanded ? rows : rows.slice(0, MAX_VISIBLE_ROWS);
  const hidden = rows.length - visible.length;
  const truncatedContent = data.kind === "grep-content" && data.matches.length >= data.headLimit;
  const copyable = copyText(data);
  return (
    <div className="henira-tool-card">
      <div className="henira-search-head">
        <span className="henira-search-summary">{summaryText(data, ctx.t)}</span>
        {copyable !== "" ? (
          <CopyButton text={copyable} t={ctx.t} className="henira-search-copy" />
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="henira-tool-empty">{ctx.t("tool.search.noResults")}</p>
      ) : (
        <div className="henira-search-body">
          {visible.map((row) => (
            <ResultRow
              key={displayKey(row)}
              row={row}
              collapsed={collapsed}
              onToggle={toggleFile}
            />
          ))}
          {hidden > 0 ? (
            <button type="button" className="henira-search-more" onClick={() => setExpanded(true)}>
              {`… ${ctx.t("tool.search.more")} ${hidden} ${
                data.kind === "glob"
                  ? ctx.t("tool.search.morePaths")
                  : ctx.t("tool.search.moreLines")
              }`}
            </button>
          ) : null}
        </div>
      )}
      {truncatedContent ? (
        <p className="henira-search-note">{ctx.t("tool.search.truncated")}</p>
      ) : null}
    </div>
  );
}

function searchPhrase(row: CardProps["row"], ctx: CardProps["ctx"]): string {
  const input = parseInput(row);
  const pattern = input === null ? null : (str(input.pattern) ?? str(input.query));
  if (pattern !== null && pattern.trim() !== "") {
    return `${ctx.t("tool.search.find")} ${pattern}`;
  }
  const path = input === null ? null : str(input.path);
  if (path !== null && path.trim() !== "") {
    return `${ctx.t("tool.search.list")} ${path}`;
  }
  return ctx.t("tool.search.find");
}

function SearchCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const running = row.status === "running";
  const data = row.output === undefined ? null : (grepData(row) ?? globData(row));
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(
        awaiting
          ? "tool.kind.awaitingApproval"
          : running
            ? "tool.kind.searching"
            : "tool.kind.searched",
      )}
      primary={searchPhrase(row, ctx)}
      busy={running}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
    >
      {data === null ? undefined : <SearchResultCard data={data} ctx={ctx} />}
    </ToolRow>
  );
}

/** glob 同属搜索族（文件查找）：同一句摘要、同一静态行形状；结果卡按 glob meta 渲染。 */
export function GlobCard(props: CardProps): React.ReactNode {
  return <SearchCard {...props} />;
}

/** grep：同一句摘要、同一静态行形状；结果卡按 grep meta 渲染。 */
export function GrepCard(props: CardProps): React.ReactNode {
  return <SearchCard {...props} />;
}
