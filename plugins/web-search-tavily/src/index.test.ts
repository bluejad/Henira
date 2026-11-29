// @vitest-environment node
// tavily 搜索 provider 单测：请求体形状（search_depth/chunks_per_source/max_results）+
// 响应映射（content → snippet）+ 请求接线（fetch stub）+ 缺凭据降级。

import { createHarness } from "@henira/kernel";
import type { WebService } from "@henira/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTavilyBody, mapTavilyResponse, tavilySearchPlugin } from "./index.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fakeWeb(): { service: WebService; providers: unknown[] } {
  const providers: unknown[] = [];
  const service: WebService = {
    registerSearchProvider: (p) => providers.push(p),
    registerFetchProvider: () => {},
    searchProviderIds: () => providers.map((p) => (p as { id: string }).id),
    fetchProviderIds: () => [],
    describeProviders: async () => ({
      search: await Promise.all(
        providers.map(async (p) => ({
          id: (p as { id: string }).id,
          available: await (p as { available: () => boolean | Promise<boolean> }).available(),
        })),
      ),
      fetch: [],
    }),
    search: async () => {
      throw new Error("unused");
    },
    fetch: async () => {
      throw new Error("unused");
    },
  };
  return { service, providers };
}

async function startWith(config: {
  credential: () => Promise<string>;
  get: () => Promise<undefined>;
}): Promise<{ providers: unknown[] }> {
  const { service, providers } = fakeWeb();
  const harness = createHarness()
    .use({
      name: "config",
      start: () => ({ cwd: "/ws", get: config.get, credential: config.credential }),
    })
    .use({ name: "web", start: () => service })
    .use(tavilySearchPlugin());
  await harness.start();
  return { providers };
}

describe("buildTavilyBody（请求形状）", () => {
  it("basic depth / chunks_per_source 3 / max_results 透传", () => {
    expect(buildTavilyBody("hello", 8)).toEqual({
      query: "hello",
      search_depth: "basic",
      chunks_per_source: 3,
      max_results: 8,
    });
  });
});

describe("mapTavilyResponse（响应映射）", () => {
  it("results → sources（content → snippet；published_date → publishedAt）", () => {
    const r = mapTavilyResponse({
      results: [
        { title: "A", url: "https://a", content: "snippet A", published_date: "2026-01-01" },
        { url: "https://b" },
      ],
    });
    expect(r.provider).toBe("tavily");
    expect(r.truncated).toBe(false);
    expect(r.sources).toEqual([
      { url: "https://a", title: "A", snippet: "snippet A", publishedAt: "2026-01-01" },
      { url: "https://b" },
    ]);
  });

  it("空 results / 非数组 → 空源（不报错，NO RESULTS 归工具件渲染）", () => {
    expect(mapTavilyResponse({}).sources).toEqual([]);
    expect(mapTavilyResponse({ results: { nope: true } }).sources).toEqual([]);
  });

  it("外部 JSON 防御（R224）：null 可选字段不收录、坏条目跳过、URL 去重", () => {
    const r = mapTavilyResponse({
      results: [
        {
          title: null,
          url: "https://a",
          content: null,
          published_date: null,
        },
        { url: "https://a", title: "dup" },
        { url: "", title: "empty" },
        null,
        "junk",
        { url: "https://b", title: "", content: "", published_date: "" },
      ],
    });
    expect(r.sources).toEqual([{ url: "https://a" }, { url: "https://b" }]);
  });
});

describe("search 请求接线（fetch stub）", () => {
  it("POST api.tavily.com/search 带 Bearer 凭据头；HTTP 非 2xx 报状态", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response("denied", { status: 403 });
      }),
    );
    const { providers } = await startWith({
      credential: async () => "tvly-test",
      get: async () => undefined,
    });
    const provider = providers[0] as {
      id: string;
      available: () => Promise<boolean>;
      search: (req: { query: string; maxResults?: number }) => Promise<unknown>;
    };
    expect(provider.id).toBe("tavily");
    expect(await provider.available()).toBe(true);
    await expect(provider.search({ query: "q", maxResults: 5 })).rejects.toThrow(/HTTP 403/);
    const call = calls[0];
    expect(call?.url).toBe("https://api.tavily.com/search");
    const headers = (call?.init.headers ?? {}) as Record<string, string>;
    expect(headers.authorization).toBe("Bearer tvly-test");
    expect(JSON.parse(String(call?.init.body ?? "{}"))).toEqual({
      query: "q",
      search_depth: "basic",
      chunks_per_source: 3,
      max_results: 5,
    });
  });

  it("缺凭据 = available false 且执行期报可行动错误", async () => {
    const { providers } = await startWith({
      credential: async () => {
        throw new Error("missing");
      },
      get: async () => undefined,
    });
    const provider = providers[0] as {
      available: () => Promise<boolean>;
      search: (req: { query: string }) => Promise<unknown>;
    };
    expect(await provider.available()).toBe(false);
    await expect(provider.search({ query: "q" })).rejects.toThrow(
      /has no API key.*credentials\.json/s,
    );
  });

  it("凭据后补跟手（R218）：available 现读不缓存——装配时缺 key，补 key 后即真", async () => {
    let key: string | undefined;
    const { providers } = await startWith({
      credential: async () => {
        if (key === undefined) throw new Error("missing");
        return key;
      },
      get: async () => undefined,
    });
    const provider = providers[0] as {
      available: () => Promise<boolean>;
      search: (req: { query: string }) => Promise<unknown>;
    };
    expect(await provider.available()).toBe(false);
    key = "tvly-late";
    expect(await provider.available()).toBe(true);
    await expect(provider.search({ query: "q" })).rejects.toThrow(/HTTP|failed|request/); // 有 key 了：走请求面（fetch 未 stub 报网络错，不再是「无 key」）
  });
});
