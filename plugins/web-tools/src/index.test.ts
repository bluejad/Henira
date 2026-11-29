// @vitest-environment node
// plugin-web-tools 单测：schema 形状 / execute 链（服务 → 格式化 → 不可信声明前置）/
// __meta 形状 / isConcurrencySafe（D-039 默认放行层判据）。fake web 服务隔离网络。

import { createHarness } from "@henira/kernel";
import type {
  ToolContext,
  ToolDefinition,
  ToolsService,
  WebSearchRequest,
  WebService,
} from "@henira/protocol";
import { describe, expect, it } from "vitest";
import {
  EXTERNAL_WEB_CONTENT_NOTICE,
  formatFetchResult,
  formatSearchResult,
  webToolsPlugin,
} from "./index.js";

function fakeWeb(onSearch?: (req: WebSearchRequest) => void): WebService {
  return {
    registerSearchProvider: () => {},
    registerFetchProvider: () => {},
    searchProviderIds: () => ["deepseek"],
    fetchProviderIds: () => ["http"],
    describeProviders: async () => ({
      search: [{ id: "deepseek", available: true }],
      fetch: [{ id: "http", available: true }],
    }),
    search: async (req) => {
      onSearch?.(req);
      return {
        provider: "deepseek",
        sources: [
          {
            url: "https://example.com/a",
            title: "Alpha",
            snippet: "first",
            publishedAt: "2026-11-27",
          },
          { url: "https://example.com/b", title: "Beta" },
        ],
        truncated: false,
      };
    },
    fetch: async () => ({
      url: "https://example.com/",
      statusCode: 200,
      body: "# Page\ncontent",
      truncated: false,
    }),
  };
}

async function tools(
  onSearch?: (req: WebSearchRequest) => void,
): Promise<Map<string, ToolDefinition>> {
  const registered = new Map<string, ToolDefinition>();
  const tools: ToolsService = {
    register: (tool) => {
      registered.set(tool.name, tool);
      return () => {};
    },
    project: () => [],
    isConcurrencySafe: () => undefined,
    execute: async () => {
      throw new Error("fake registry");
    },
    run: async () => [],
  };
  const harness = createHarness()
    .use({ name: "tools", start: () => tools })
    .use({ name: "web", start: () => fakeWeb(onSearch) })
    .use(webToolsPlugin());
  await harness.start();
  return registered;
}

const toolCtx: ToolContext = {
  signal: new AbortController().signal,
  requestPermission: async () => ({ decision: "allowed-once" as const }),
  cwd: "/ws",
  config: { cwd: "/ws" } as never,
};

describe("web-tools 注册与只读标记", () => {
  it("注册 web_search / web_fetch 两工具，均 isConcurrencySafe（D-039 免问通道）", async () => {
    const t = await tools();
    expect(t.get("web_search")?.isConcurrencySafe).toBe(true);
    expect(t.get("web_fetch")?.isConcurrencySafe).toBe(true);
  });

  it("schema：search 必填 query、fetch 必填 url（裸 JSON Schema）", async () => {
    const t = await tools();
    expect(t.get("web_search")?.inputSchema).toMatchObject({
      type: "object",
      required: ["query"],
    });
    expect(t.get("web_fetch")?.inputSchema).toMatchObject({
      type: "object",
      required: ["url"],
    });
  });
});

describe("web_search execute", () => {
  it("不可信声明前置 + 源列表 + meta", async () => {
    const search = (await tools()).get("web_search");
    if (search === undefined) throw new Error("not registered");
    const r = await search.execute({ query: "test" }, toolCtx);
    expect(r.content.startsWith(EXTERNAL_WEB_CONTENT_NOTICE)).toBe(true);
    expect(r.content).toContain('Web search for "test" via deepseek');
    expect(r.content).toContain("https://example.com/a");
    expect(r.content).toContain("Alpha");
    expect(r.content).toContain("first");
    expect(r.content).toContain("Published: 2026-11-27");
    expect(r.__meta).toMatchObject({
      kind: "web_search",
      provider: "deepseek",
      query: "test",
      truncated: false,
      results: [
        {
          url: "https://example.com/a",
          title: "Alpha",
          snippet: "first",
          publishedAt: "2026-11-27",
        },
        { url: "https://example.com/b", title: "Beta" },
      ],
    });
  });

  it("max_results 钳制 1-10（断言真正传给 web 服务的值）", async () => {
    let seen: WebSearchRequest | undefined;
    const search = (await tools((req) => (seen = req))).get("web_search");
    if (search === undefined) throw new Error("not registered");
    await search.execute({ query: "q", max_results: 99 }, toolCtx);
    expect(seen).toEqual({ query: "q", maxResults: 10 });
  });

  it("max_results 越界回落默认（R225）：0 不传 maxResults，由服务层缺省 8 兜底", async () => {
    let seen: WebSearchRequest | undefined;
    const search = (await tools((req) => (seen = req))).get("web_search");
    if (search === undefined) throw new Error("not registered");
    await search.execute({ query: "q", max_results: 0 }, toolCtx);
    expect(seen?.query).toBe("q");
    expect(seen?.maxResults).toBeUndefined();
  });

  it("空/空白 query 拒（R225）：不把空串透给 provider；非空 trim 后发出", async () => {
    let seen: WebSearchRequest | undefined;
    const search = (await tools((req) => (seen = req))).get("web_search");
    if (search === undefined) throw new Error("not registered");
    await expect(search.execute({ query: "" }, toolCtx)).rejects.toThrow(
      /web_search: query must not be empty/,
    );
    await expect(search.execute({ query: "   " }, toolCtx)).rejects.toThrow(
      /web_search: query must not be empty/,
    );
    expect(seen).toBeUndefined(); // 两次都在 provider 之前被拒
    await search.execute({ query: "  spaced  " }, toolCtx);
    expect(seen?.query).toBe("spaced");
  });
});

describe("web_fetch execute", () => {
  it("不可信声明前置 + 状态行 + meta", async () => {
    const fetch = (await tools()).get("web_fetch");
    if (fetch === undefined) throw new Error("not registered");
    const r = await fetch.execute({ url: "https://example.com/" }, toolCtx);
    expect(r.content.startsWith(EXTERNAL_WEB_CONTENT_NOTICE)).toBe(true);
    expect(r.content).toContain("HTTP 200");
    expect(r.content).toContain("# Page");
    expect(r.__meta).toMatchObject({
      kind: "web_fetch",
      url: "https://example.com/",
      statusCode: 200,
      truncated: false,
    });
  });
});

describe("格式化函数", () => {
  it("搜索截断注记与空结果", () => {
    expect(formatSearchResult({ provider: "p", sources: [], truncated: false }, "q")).toBe(
      'Web search for "q" via p — 0 results',
    );
    const truncated = formatSearchResult(
      {
        provider: "p",
        sources: [{ url: "https://a" }, { url: "https://b" }],
        truncated: true,
      },
      "q",
    );
    expect(truncated).toContain("truncated");
    expect(truncated).toContain("Refine the query");
  });

  it("抓取截断注记", () => {
    const out = formatFetchResult({
      url: "https://a",
      statusCode: 200,
      body: "x".repeat(10),
      truncated: true,
    });
    expect(out).toContain("Truncated at 200,000 characters");
  });
});
