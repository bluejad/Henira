// plugin-web：web 服务件（interfaces.md §web 契约小节 / D-096）。
// 搜索 / 抓取能力 + provider 注册表（D-049 服务件形状；与 fs / shell 族同构）：
// 选择 = 配置指定 id，缺省唯一可用者，歧义报错；截断归服务层（maxResults 封顶 +
// truncated 标记），provider 自身恒 false。内置 http 抓取 provider 作缺省（零凭据），
// 第三方可注册另源顶替。enablement 与 availability 解耦：provider 缺席 ≠ 工具缺席，
// 工具恒注册，执行期报可行动错误。不注册任何工具（工具件在 web-tools）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type WebFetchProvider,
  type WebFetchResult,
  type WebSearchProvider,
  type WebSearchRequest,
  type WebSearchResult,
  type WebService,
} from "@henira/protocol";
import { createHttpFetchProvider, isPrivateNetworkUrl } from "./http-fetch.js";

export { createHttpFetchProvider } from "./http-fetch.js";

/** 服务选项（settings.plugins."plugin-web".options 可配；工厂显式 opts 为嵌入方兜底） */
export interface WebOptions {
  /** 指定搜索 provider id；缺省 = 唯一可用者，歧义报错 */
  searchProvider?: string;
  /** 指定抓取 provider id；缺省 = 唯一可用者（官方默认即内置 http） */
  fetchProvider?: string;
  /** 搜索摘要补齐（R221，缺省开）：provider 不带摘要时用抓取 provider 的页面 meta 描述补
   * snippet（deepseek 原生搜索只有 url+title）。自动抓取只碰公网字面量地址（R224）；
   * 关 = 搜索结果原样返回（测试/离线场景）。 */
  enrichSnippets?: boolean;
}

async function resolveProvider<T extends { id: string; available(): boolean | Promise<boolean> }>(
  kind: string,
  registry: Map<string, T>,
  configured: string | undefined,
): Promise<T> {
  const entries = [...registry.values()];
  // 可用性现读（available 可为 async——R218 凭据保存/移除后跟手，不缓存装配期快照）
  const checks = await Promise.all(
    entries.map(async (p) => ({ id: p.id, ok: await p.available() })),
  );
  const available = checks.filter((c) => c.ok).map((c) => c.id);
  if (configured !== undefined) {
    const picked = registry.get(configured);
    if (picked === undefined) {
      const ids = entries.map((p) => p.id).join(", ") || "(none registered)";
      throw new Error(
        `web: configured ${kind} provider "${configured}" is not registered. Available: ${ids}. ` +
          `Set settings.plugins."plugin-web".options.${kind === "search" ? "searchProvider" : "fetchProvider"} to a valid id.`,
      );
    }
    if (!(await picked.available())) {
      throw new Error(
        `web: configured ${kind} provider "${configured}" is not available (missing API key or disabled). ` +
          `Fix its credential in credentials.json or pick another id.`,
      );
    }
    return picked;
  }
  if (available.length === 1) return registry.get(available[0]) as T;
  if (available.length === 0) {
    const all = entries.map((p) => p.id).join(", ") || "(none registered)";
    throw new Error(
      `web: no available ${kind} provider (${all}). ` +
        `${kind === "search" ? "Add the provider's API key to credentials.json, or install a search provider plugin." : "Install a fetch provider plugin."}`,
    );
  }
  throw new Error(
    `web: multiple ${kind} providers available (${available.join(", ")}) — ` +
      `pick one via settings.plugins."plugin-web".options.${kind === "search" ? "searchProvider" : "fetchProvider"}.`,
  );
}

/** 服务层截断：命中数 > maxResults 时截断并标 truncated（dsh capSources 同语义） */
function capSources(result: WebSearchResult, maxResults: number | undefined): WebSearchResult {
  const cap = maxResults ?? 8;
  if (result.sources.length <= cap) return { ...result, truncated: false };
  return { ...result, sources: result.sources.slice(0, cap), truncated: true };
}

/** 摘要补齐（R221）：provider 不带摘要时（deepseek 原生搜索只有 url+title），用抓取 provider
 *  的页面 meta 描述补 snippet——[dsh] 搜索卡「标题下摘要」的同形内容源。有界：最多
 *  ENRICH_MAX 条、ENRICH_CONCURRENCY 并发、单条 ENRICH_TIMEOUT_MS 超时、失败跳过
 *  （补齐是增强不是契约——搜索不因补摘要失败而失败）。provider 自带摘要（tavily）不动。 */
const ENRICH_MAX = 8;
const ENRICH_CONCURRENCY = 6;
const ENRICH_TIMEOUT_MS = 3000;
const ENRICH_SNIPPET_CHARS = 200;

function normalizeSnippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > ENRICH_SNIPPET_CHARS ? `${flat.slice(0, ENRICH_SNIPPET_CHARS)}…` : flat;
}

async function enrichSnippets(
  sources: WebSearchResult["sources"],
  fetchProvider: WebFetchProvider,
  signal: AbortSignal | undefined,
): Promise<WebSearchResult["sources"]> {
  const missing = sources.filter((s) => s.snippet === undefined || s.snippet === "");
  const queue = [...new Set(missing.slice(0, ENRICH_MAX).map((s) => s.url))];
  if (queue.length === 0) return sources;
  const filled = new Map<string, string>();
  const worker = async (): Promise<void> => {
    for (;;) {
      if (signal?.aborted === true) return;
      const url = queue.shift();
      if (url === undefined) return;
      // 自动抓取面只碰公网字面量地址：搜索结果不可信，不能让一次搜索把服务器
      // 带去 localhost/内网/云 metadata（R224；DNS 重绑定仍按 D-096 挂账）
      if (isPrivateNetworkUrl(url)) continue;
      const timeout = AbortSignal.timeout(ENRICH_TIMEOUT_MS);
      const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const page = await fetchProvider.fetch({ url, allowPrivateNetwork: false }, composed);
        const snippet = page.description === undefined ? "" : normalizeSnippet(page.description);
        if (snippet !== "") filled.set(url, snippet);
      } catch {
        // 抓不到（403/超时/超限）就留空——补齐不失败搜索
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(ENRICH_CONCURRENCY, queue.length) }, () => worker()),
  );
  if (filled.size === 0) return sources;
  return sources.map((source) => {
    if (source.snippet !== undefined && source.snippet !== "") return source;
    const snippet = filled.get(source.url);
    return snippet === undefined ? source : { ...source, snippet };
  });
}

/** 官方 plugin-web 工厂（占 'web' 槽；inject config 读服务选项——D-049 服务件形状） */
export function webPlugin(options?: WebOptions): ServiceDefinition<WebService> {
  return {
    name: "web",
    inject: ["config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const settings = (await cx.get("config").get<WebOptions>("plugin-web")) ?? {};
      const opts: WebOptions = { ...(options ?? {}), ...settings };

      const searchProviders = new Map<string, WebSearchProvider>();
      const fetchProviders = new Map<string, WebFetchProvider>();
      fetchProviders.set("http", createHttpFetchProvider());

      const service: WebService = {
        registerSearchProvider(provider) {
          if (searchProviders.has(provider.id)) {
            throw new Error(`web: duplicate search provider id "${provider.id}"`);
          }
          searchProviders.set(provider.id, provider);
        },
        registerFetchProvider(provider) {
          if (fetchProviders.has(provider.id)) {
            throw new Error(`web: duplicate fetch provider id "${provider.id}"`);
          }
          fetchProviders.set(provider.id, provider);
        },
        searchProviderIds: () => [...searchProviders.keys()],
        fetchProviderIds: () => [...fetchProviders.keys()],
        async describeProviders() {
          const describe = async (
            registry: Map<string, { id: string; available(): boolean | Promise<boolean> }>,
          ): Promise<{ id: string; available: boolean }[]> =>
            Promise.all(
              [...registry.values()].map(async (p) => ({
                id: p.id,
                available: await p.available(),
              })),
            );
          return {
            search: await describe(searchProviders),
            fetch: await describe(fetchProviders),
          };
        },
        async search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
          const provider = await resolveProvider("search", searchProviders, opts.searchProvider);
          const raw = await provider.search(req, signal);
          const capped = capSources(raw, req.maxResults);
          if (opts.enrichSnippets === false) return capped;
          let fetchProvider: WebFetchProvider | undefined;
          try {
            fetchProvider = await resolveProvider("fetch", fetchProviders, opts.fetchProvider);
          } catch {
            fetchProvider = undefined; // 抓取侧缺席/配置坏：不补摘要，搜索照常返回
          }
          if (fetchProvider === undefined) return capped;
          return {
            ...capped,
            sources: await enrichSnippets(capped.sources, fetchProvider, signal),
          };
        },
        async fetch(req, signal): Promise<WebFetchResult> {
          const provider = await resolveProvider("fetch", fetchProviders, opts.fetchProvider);
          return provider.fetch(req, signal);
        },
      };
      return service;
    },
  };
}
