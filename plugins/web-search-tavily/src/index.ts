// plugin-web-search-tavily：Tavily 搜索 provider（D-096）。
// POST api.tavily.com/search（[opencode] websearch/tavily 同形状）：REST 查询，
// 与 deepseek provider（一次完整模型调用）相对。key = credentials.json
// providers["tavily"]（需用户注册免费档手动添加）；缺 key = available() false。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type WebSearchProvider,
  type WebSearchRequest,
  type WebSearchResult,
  type WebSearchSource,
} from "@henira/protocol";

const DEFAULT_BASE_URL = "https://api.tavily.com/search";
const SEARCH_TIMEOUT_MS = 25_000;

export interface TavilySearchOptions {
  baseURL?: string;
}

interface TavilyItem {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  published_date?: unknown;
}

interface TavilyResponse {
  results?: unknown;
}

/** 请求体（导出供单测锁形状） */
export function buildTavilyBody(query: string, maxResults: number): Record<string, unknown> {
  return {
    query,
    search_depth: "basic",
    chunks_per_source: 3,
    max_results: maxResults,
  };
}

/** 响应映射（content → snippet；导出供单测）。外部 JSON 一律运行时收窄：
 *  数组/对象守卫、URL 去重、可选字段非字符串（含 null）不收录——R222 的
 *  `Published: null` 不能在 Tavily 这条线上重现（R224）。 */
export function mapTavilyResponse(response: TavilyResponse): WebSearchResult {
  const raw = Array.isArray(response.results) ? response.results : [];
  const seen = new Set<string>();
  const sources: WebSearchSource[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const result = item as TavilyItem;
    if (typeof result.url !== "string" || result.url === "") continue;
    if (seen.has(result.url)) continue;
    seen.add(result.url);
    const source: WebSearchSource = { url: result.url };
    if (typeof result.title === "string" && result.title !== "") source.title = result.title;
    if (typeof result.content === "string" && result.content !== "") {
      source.snippet = result.content;
    }
    if (typeof result.published_date === "string" && result.published_date !== "") {
      source.publishedAt = result.published_date;
    }
    sources.push(source);
  }
  return { provider: "tavily", sources, truncated: false };
}

/** Tavily 搜索 provider（注入 web 槽注册自己；inject config 取凭据与选项） */
export function tavilySearchPlugin(options?: TavilySearchOptions): ServiceDefinition {
  return {
    inject: ["web", "config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const config = cx.get("config");
      const settings = (await config.get<TavilySearchOptions>("plugin-web-search-tavily")) ?? {};
      const baseURL = options?.baseURL ?? settings.baseURL ?? DEFAULT_BASE_URL;
      // key 每次现读（不缓存装配期快照，R218）：凭据在设置页保存/移除后 available() 与
      // 执行都跟手——缓存会让老会话在补 key 后仍报「无 key」（活体抓到的真缺陷）
      const readApiKey = async (): Promise<string | undefined> => {
        try {
          return await config.credential("tavily");
        } catch {
          return undefined;
        }
      };

      const provider: WebSearchProvider = {
        id: "tavily",
        available: async () => (await readApiKey()) !== undefined,
        async search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
          const apiKey = await readApiKey();
          if (apiKey === undefined) {
            throw new Error(
              'web: search provider "tavily" has no API key. Add providers.tavily to credentials.json (free tier signup at tavily.com).',
            );
          }
          const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
          const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout;
          const response = await fetch(baseURL, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              authorization: `Bearer ${apiKey}`,
              "user-agent": "Henira/0.1 (+https://github.com/bluejad/Henira)",
            },
            body: JSON.stringify(buildTavilyBody(req.query, req.maxResults ?? 8)),
            signal: composed,
          }).catch((error: unknown) => {
            if (signal?.aborted === true) throw error;
            throw new Error(`web: Tavily search request failed: ${String(error)}`);
          });
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(
              `web: Tavily search endpoint returned HTTP ${response.status}${detail !== "" ? `: ${detail.slice(0, 300)}` : ""}`,
            );
          }
          const body = (await response.json()) as TavilyResponse;
          return mapTavilyResponse(body);
        },
      };
      cx.get("web").registerSearchProvider(provider);
    },
  };
}
