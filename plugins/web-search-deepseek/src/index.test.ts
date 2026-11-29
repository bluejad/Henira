// @vitest-environment node
// deepseek 搜索 provider 单测：请求体形状（web_search_20250305 / max_uses）+
// 响应映射（web_search_tool_result 块 + text 块 citations 按 url 拼 snippet、url 去重、
// 无结果块报结构化错误）+ 请求接线（fetch stub 隔离真实网络）+ 缺凭据降级。

import { createHarness } from "@henira/kernel";
import type { WebService } from "@henira/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSearchBody, deepseekSearchPlugin, mapSearchResponse } from "./index.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 最小 web 槽桩：只承接 registerSearchProvider */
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
    .use(deepseekSearchPlugin());
  await harness.start();
  return { providers };
}

describe("buildSearchBody（请求形状）", () => {
  it("Anthropic 兼容形状：model/max_tokens + 原生 web_search tool + max_uses", () => {
    const body = buildSearchBody("hello", "deepseek-v4-flash", 1024, 3);
    expect(body).toMatchObject({
      model: "deepseek-v4-flash",
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "Perform a web search for the query: hello" }],
        },
      ],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
    });
  });
});

describe("mapSearchResponse（响应映射）", () => {
  it("web_search_tool_result 块出条目；text 块 citations 按 url 拼 snippet；url 去重", () => {
    const r = mapSearchResponse({
      content: [
        {
          type: "web_search_tool_result",
          content: [
            { type: "web_search_result", url: "https://a", title: "A", page_age: "2 days ago" },
            { type: "web_search_result", url: "https://b", title: "B", page_age: null },
            { type: "web_search_result", url: "https://a", title: "A again" },
          ],
        },
        {
          type: "text",
          text: "answer",
          citations: [
            { url: "https://a", cited_text: "cited A" },
            { url: "https://b", cited_text: "cited B" },
            { url: "https://missing", cited_text: "orphan" },
          ],
        },
      ],
    });
    expect(r.provider).toBe("deepseek");
    expect(r.truncated).toBe(false);
    expect(r.sources).toHaveLength(2);
    expect(r.sources[0]).toEqual({
      url: "https://a",
      title: "A",
      snippet: "cited A",
      publishedAt: "2 days ago",
    });
    // page_age 为 null：不收录 publishedAt（否则模型看到「Published: null」）
    expect(r.sources[1]?.snippet).toBe("cited B");
    expect(r.sources[1]?.publishedAt).toBeUndefined();
  });

  it("无 web_search_tool_result 块 = 结构化错误（未触发原生搜索）", () => {
    expect(() => mapSearchResponse({ content: [{ type: "text", text: "no search" }] })).toThrow(
      /no web_search_tool_result blocks/,
    );
  });

  it("有结果块但零条 = 正常空结果（R225，不是「未触发搜索」错误）", () => {
    const r = mapSearchResponse({
      content: [{ type: "web_search_tool_result", content: [] }],
    });
    expect(r).toEqual({ provider: "deepseek", sources: [], truncated: false });
  });

  it("空 content 同样报错", () => {
    expect(() => mapSearchResponse({})).toThrow(/no web_search_tool_result blocks/);
  });
});

describe("search 请求接线（fetch stub）", () => {
  it("POST /messages 带 anthropic-version + 双凭据头；HTTP 非 2xx 报状态", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response("nope", { status: 401 });
      }),
    );
    const { providers } = await startWith({
      credential: async () => "sk-test",
      get: async () => undefined,
    });
    const provider = providers[0] as {
      id: string;
      available: () => Promise<boolean>;
      search: (req: { query: string }) => Promise<unknown>;
    };
    expect(provider.id).toBe("deepseek");
    expect(await provider.available()).toBe(true);
    await expect(provider.search({ query: "q" })).rejects.toThrow(/HTTP 401/);
    const call = calls[0];
    expect(call?.url).toBe("https://api.deepseek.com/anthropic/v1/messages");
    const headers = (call?.init.headers ?? {}) as Record<string, string>;
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(headers["x-api-key"]).toBe("sk-test");
    expect(headers.authorization).toBe("Bearer sk-test");
    // 缺省参数对齐 [dsh]（max_tokens 太小会拿不到带 citations 的答案块）
    const body = JSON.parse(String(call?.init.body ?? "{}")) as {
      max_tokens?: number;
      tools?: { max_uses?: number }[];
    };
    expect(body.max_tokens).toBe(4096);
    expect(body.tools?.[0]?.max_uses).toBe(5);
  });

  it("缺凭据 = available false 且装配不炸；执行期报可行动错误", async () => {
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
    key = "sk-late";
    expect(await provider.available()).toBe(true);
    await expect(provider.search({ query: "q" })).rejects.toThrow(/HTTP|failed|request/); // 有 key 了：走请求面（fetch 未 stub 报网络错，不再是「无 key」）
  });
});
