// 内置 http 抓取 provider（零凭据，D-096）：GET → (html → markdown) 文本。
// 安全姿态（参照物词法档）：scheme 白名单 http/https、禁 URL 内嵌凭证、
// 重定向手动逐跳 ≤5 且每跳重校验、响应字节 5MB 闸、输出 200k 字符封顶、
// 30s 超时、显式产品 UA。turndown 转 markdown 带 512 层嵌套深度防护——
// 病态深嵌套不再走转换器，剥标签保文本（防同步转换卡死事件循环）。

import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from "@henira/protocol";
import { gfm } from "@joplin/turndown-plugin-gfm";
import TurndownService from "turndown";

export const WEB_FETCH_USER_AGENT = "Henira/0.1 (+https://github.com/bluejad/Henira)";
const MAX_REDIRECTS = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 200_000;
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

/** URL 校验（每跳都过）：scheme 白名单 + 禁内嵌凭证 */
function validateUrl(raw: string): URL {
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
  if (reader === undefined) return undefined;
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

      let url = validateUrl(req.url);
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
          url = validateUrl(new URL(location, url).href); // 逐跳重校验
          continue;
        }
        response = res;
        break;
      }

      const contentType = response.headers.get("content-type");
      const bytes = await readBounded(response);
      if (bytes === undefined) {
        throw new Error(
          `web: response from ${url.href} exceeds the ${MAX_BYTES / 1024 / 1024}MB size limit`,
        );
      }
      const text = decodeBody(bytes, contentType);
      const isHtml = /\btext\/html\b/i.test(contentType ?? "");
      let body = isHtml ? toMarkdown(text) : text.trim();
      let truncated = false;
      if (body.length > MAX_OUTPUT_CHARS) {
        body = body.slice(0, MAX_OUTPUT_CHARS);
        truncated = true;
      }
      const description = isHtml ? extractDescription(text) : undefined;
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
