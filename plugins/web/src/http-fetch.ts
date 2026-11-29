// 内置 http 抓取 provider（零凭据，D-096）：GET → (html → markdown) 文本。
// 安全姿态（参照物词法档）：scheme 白名单 http/https、禁 URL 内嵌凭证、
// 重定向手动逐跳 ≤5 且每跳重校验、响应字节 5MB 闸、输出 200k 字符封顶、
// 30s 超时、显式产品 UA。turndown 转 markdown 带三道防护：512 层嵌套深度、
// 转换前 200k 字符截源、表格忽略 colspan/rowspan（防数值属性放大内存——R224）；
// content-type 白名单，二进制/缺头上报（R224）。

import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from "@henira/protocol";
import { gfm } from "@joplin/turndown-plugin-gfm";
import TurndownService from "turndown";

export const WEB_FETCH_USER_AGENT = "Henira/0.1 (+https://github.com/bluejad/Henira)";
const MAX_REDIRECTS = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 200_000;
const MAX_CONVERSION_INPUT_CHARS = 200_000;
const TIMEOUT_MS = 30_000;
const MAX_DOM_DEPTH = 512;
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});
turndown.use(gfm);
turndown.remove(["script", "style", "noscript", "iframe"]);

/** turndown 表格规则的最小节点形状（不引 DOM lib；只取规则用到的字段） */
interface TableCellNode {
  nodeName: string;
  parentNode: { childNodes: ArrayLike<TableCellNode> } | null;
}
interface TableRowNode {
  cells: ArrayLike<{ nodeName: string }>;
  parentElement: {
    nodeName: string;
    parentElement: { nodeName: string; rows?: ArrayLike<unknown> } | null;
  } | null;
}

/** 单元格 markdown：不按 colspan/rowspan 补空列（R224 防数值属性放大内存） */
function tableCellMarkdown(content: string, index: number): string {
  const text = content.trim().replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|");
  return `${index === 0 ? "| " : " "}${text} |`;
}

/** 表头后补 GFM 分隔行（列数按实际单元格，不按 span 数值） */
function tableBorder(cells: readonly unknown[]): string {
  return `\n| ${cells.map(() => "---").join(" | ")} |`;
}

// gfm 的 cell 规则会按 colspan 数值追加空列：<td colspan="100000"> 可把 200 字节
// HTML 放大成 1.8MB markdown（实测），5MB 输入足以打爆堆。自写规则忽略 span，
// 转换量与源成比例；表头识别与无表头补空行仍由 gfm 的 table 规则负责。
turndown.addRule("tableCellNoSpan", {
  filter: ["th", "td"],
  replacement(content, node) {
    const cell = node as unknown as TableCellNode;
    const row = cell.parentNode;
    const index = row === null ? 0 : Array.prototype.indexOf.call(row.childNodes, cell);
    return tableCellMarkdown(content, index);
  },
});
turndown.addRule("tableRowNoSpan", {
  filter: "tr",
  replacement(content, node) {
    const row = node as unknown as TableRowNode;
    const cells = Array.from(row.cells);
    const section = row.parentElement;
    const table = section?.parentElement ?? null;
    const firstRow =
      table?.rows !== undefined && table.rows.length > 0 && Object.is(table.rows[0], row);
    const allHeader = cells.length > 0 && cells.every((cell) => cell.nodeName === "TH");
    const heading = (section?.nodeName === "THEAD" || firstRow) && allHeader;
    return `\n${content}${heading ? tableBorder(cells) : ""}`;
  },
});

/** 字面量 IPv4 私网/保留段（不做 DNS 解析；DNS 重绑定仍在 D-096 挂账） */
function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = nums as [number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return a >= 224; // multicast / reserved
}

/** 字面量 IPv6 私网/本机（含 IPv4-mapped / NAT64 点分形式） */
function isPrivateIpv6(host: string): boolean {
  const h =
    host
      .replace(/^\[|\]$/g, "")
      .toLowerCase()
      .split("%")[0] ?? "";
  if (h === "::" || h === "::1") return true;
  const mapped = /(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h)?.[1];
  if (mapped !== undefined && (h.startsWith("::ffff:") || h.startsWith("64:ff9b::"))) {
    return isPrivateIpv4(mapped);
  }
  if (h.startsWith("::ffff:")) {
    // URL 会把 ::ffff:127.0.0.1 规范成 ::ffff:7f00:1（十六进制末两段）
    const parts = h.split(":");
    const hi = Number.parseInt(parts.at(-2) ?? "", 16);
    const lo = Number.parseInt(parts.at(-1) ?? "", 16);
    if (Number.isInteger(hi) && Number.isInteger(lo)) {
      return isPrivateIpv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
  }
  const first = Number.parseInt(h.split(":")[0] ?? "", 16);
  if (!Number.isFinite(first)) return false;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  return (first & 0xff00) === 0xff00; // ff00::/8 multicast
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare)) return isPrivateIpv4(bare);
  return bare.includes(":") ? isPrivateIpv6(bare) : false;
}

/** 自动抓取面用：URL 是否指向字面量私网/本机（无法解析也按不可抓处理）。
 *  只拦字面量，不解析 DNS——公网域名解析到私网的场景仍在 D-096 挂账。 */
export function isPrivateNetworkUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return true;
  }
  return isPrivateHost(url.hostname);
}

/** URL 校验（每跳都过）：scheme 白名单 + 禁内嵌凭证 +（可选）私网拦截 */
function validateUrl(raw: string, allowPrivateNetwork: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`web: invalid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`web: only http/https URLs are allowed, got "${url.protocol}"`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("web: URLs with embedded credentials are not allowed");
  }
  if (!allowPrivateNetwork && isPrivateHost(url.hostname)) {
    throw new Error(`web: private or local network URLs are not allowed here: ${url.href}`);
  }
  return url;
}

/** 病态深嵌套粗扫（防护不是解析器）：跳注释与 void 标签，只数开闭深度。
 *  script/style 内的尖括号可能误增计数——误报只会降级到剥标签，安全方向。 */
function measureTagDepth(html: string): number {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const tags = noComments.match(/<\/?[a-zA-Z][a-zA-Z0-9:-]*[^>]*>/g) ?? [];
  let depth = 0;
  let max = 0;
  for (const tag of tags) {
    const name = /^<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(tag)?.[1]?.toLowerCase();
    if (name === undefined) continue;
    if (tag.startsWith("</")) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (!VOID_TAGS.has(name) && !tag.endsWith("/>")) depth += 1;
    if (depth > max) max = depth;
  }
  return max;
}

/** 剥标签保文本（深度超限 / 非 html 的兜底）：script/style 整块移除，标签剥除，空白归一 */
function stripToText(html: string): string {
  const noBlocks = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|iframe)[\s\S]*?<\/\1\s*>/gi, "");
  return noBlocks
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t\r\f]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** HTML 实体最小解码（meta 描述用；不引整库） */
function decodeEntities(text: string): string {
  const codepoint = (raw: string, radix: number, fallback: string): string => {
    const n = Number.parseInt(raw, radix);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : fallback;
  };
  return text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => codepoint(hex, 16, m))
    .replace(/&#(\d+);/g, (m, dec: string) => codepoint(dec, 10, m))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

/** 页面 meta 描述（搜索摘要补齐用，R221）：og:description 优先、name=description 兜底，
 *  属性顺序无关；抽出来的是纯文本（展示层不解析 markdown）。找不到返回 undefined。 */
export function extractDescription(html: string): string | undefined {
  const tags = html.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) ?? [];
  const pick = (matches: (tag: string) => boolean): string | undefined => {
    for (const tag of tags) {
      if (!matches(tag)) continue;
      const content = /\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
      const raw = content?.[2] ?? content?.[3];
      if (raw === undefined) continue;
      const text = decodeEntities(raw).replace(/\s+/g, " ").trim();
      if (text !== "") return text.length > 500 ? `${text.slice(0, 500)}…` : text;
    }
    return undefined;
  };
  // og:description 全文档优先（新闻站导语），name=description 兜底
  return (
    pick((tag) => /\bproperty\s*=\s*("og:description"|'og:description')/i.test(tag)) ??
    pick((tag) => /\bname\s*=\s*("description"|'description')/i.test(tag))
  );
}

/** 可转换的正文类型（R224）：html = 转 markdown，text = 原样透传。 */
export type FetchableKind = "html" | "text";

/** content-type 白名单（R224）：未知/二进制/缺头一律报错，不把乱码喂模型。
 *  html = text/html + application/xhtml+xml；text = text/* 与常见结构化文本。 */
export function classifyContentType(contentType: string | null): FetchableKind | undefined {
  const mime = (contentType ?? "").replace(/;.*$/s, "").trim().toLowerCase();
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (mime.startsWith("text/")) return "text";
  if (
    mime === "application/json" ||
    mime === "application/xml" ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  ) {
    return "text";
  }
  return undefined;
}

function toMarkdown(html: string): string {
  if (measureTagDepth(html) > MAX_DOM_DEPTH) {
    // 深度超限：不走转换器（同步转换可能卡死事件循环），降级剥标签
    return stripToText(html);
  }
  try {
    return turndown.turndown(html).trim();
  } catch {
    return stripToText(html);
  }
}

/** charset 解码：Content-Type 声明优先，未知 label 回落 utf-8 */
function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (charset === undefined) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder(charset.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** 有界读取：超 5MB 立即停（不整读大文件） */
async function readBounded(response: Response): Promise<Uint8Array | undefined> {
  const reader = response.body?.getReader();
  // 无 body（204/304 等）= 空正文结果，不是超限错误（R224）
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** 官方 http 抓取 provider（id "http"；available 恒 true——零凭据能力） */
export function createHttpFetchProvider(): WebFetchProvider {
  return {
    id: "http",
    available: () => true,
    async fetch(req: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout;

      const allowPrivateNetwork = req.allowPrivateNetwork !== false;
      let url = validateUrl(req.url, allowPrivateNetwork);
      let response: Response | undefined;
      let redirects = 0;
      for (;;) {
        const res = await fetch(url, {
          method: "GET",
          redirect: "manual",
          headers: { "user-agent": WEB_FETCH_USER_AGENT, accept: "*/*" },
          signal: composed,
        }).catch((error: unknown) => {
          if (signal?.aborted === true) throw error; // 调用方中止原样上抛
          throw new Error(`web: fetch failed for ${url.href}: ${String(error)}`);
        });
        if (REDIRECT_STATUSES.has(res.status)) {
          await res.body?.cancel().catch(() => {});
          const location = res.headers.get("location");
          if (location === null) {
            throw new Error(
              `web: ${res.status} redirect from ${url.href} without a Location header`,
            );
          }
          if (redirects >= MAX_REDIRECTS) {
            throw new Error(`web: more than ${MAX_REDIRECTS} redirects fetching ${req.url}`);
          }
          redirects += 1;
          url = validateUrl(new URL(location, url).href, allowPrivateNetwork); // 逐跳重校验
          continue;
        }
        response = res;
        break;
      }

      // 204/205/304 按定义无正文：空结果，不因缺 content-type 报错（R224）
      if (response.status === 204 || response.status === 205 || response.status === 304) {
        await response.body?.cancel().catch(() => {});
        return { url: url.href, statusCode: response.status, body: "", truncated: false };
      }
      const contentType = response.headers.get("content-type");
      const kind = classifyContentType(contentType);
      if (kind === undefined) {
        // 二进制/未知类型不下载、不喂模型：直接取消 body 并报可行动错误（R224）
        await response.body?.cancel().catch(() => {});
        throw new Error(
          `web: unsupported content type${contentType === null ? " (missing)" : ` "${contentType}"`} for ${url.href}; only HTML and text pages are supported`,
        );
      }
      const bytes = await readBounded(response);
      if (bytes === undefined) {
        throw new Error(
          `web: response from ${url.href} exceeds the ${MAX_BYTES / 1024 / 1024}MB size limit`,
        );
      }
      const text = decodeBody(bytes, contentType);
      // 转换前截源：同步 turndown 只处理 200k 字符，转换后才有输出封顶（R224）
      const source = kind === "html" ? text.slice(0, MAX_CONVERSION_INPUT_CHARS) : text;
      const sourceTruncated = kind === "html" && source.length < text.length;
      let body = kind === "html" ? toMarkdown(source) : text.trim();
      let truncated = sourceTruncated;
      if (body.length > MAX_OUTPUT_CHARS) {
        body = body.slice(0, MAX_OUTPUT_CHARS);
        truncated = true;
      }
      const description = kind === "html" ? extractDescription(source) : undefined;
      return {
        url: url.href,
        statusCode: response.status,
        body,
        truncated,
        ...(description !== undefined ? { description } : {}),
      };
    },
  };
}
