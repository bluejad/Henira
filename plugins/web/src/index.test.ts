// @vitest-environment node
// plugin-web 服务件单测：注册表 / 选择语义 / 截断归服务层 / 重复 id fail-loud。
// http fetch provider 的网络行为另在 http-fetch.test.ts（本地 server 布景）。

import { createHarness } from "@henira/kernel";
import type { WebFetchProvider, WebSearchProvider, WebService } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { type WebOptions, webPlugin } from "./index.js";

function searchProvider(id: string, available = true, n = 2): WebSearchProvider {
  return {
    id,
    available: () => available,
    search: async () => ({
      provider: id,
      sources: Array.from({ length: n }, (_, i) => ({ url: `https://example.com/${i}` })),
      truncated: false,
    }),
  };
}

function fetchProvider(id: string, available = true): WebFetchProvider {
  return {
    id,
    available: () => available,
    fetch: async () => ({
      url: "https://example.com/",
      statusCode: 200,
      body: "body",
      truncated: false,
    }),
  };
}

/** 装配布景：选项经工厂 opts 直喂（settings 读取走 config 槽，fake 空实现）；
 *  provider 注册发生在 web 槽 start 之后（provider 插件 inject web，同机制）。
 *  缺省关掉摘要补齐（R221）——stub 搜索源没有摘要，开着会真去抓 example.com；
 *  补齐行为由本文件「摘要补齐」组显式开 true 覆盖。 */
async function startWeb(
  opts?: WebOptions,
  register?: (web: WebService) => void,
): Promise<WebService> {
  const harness = createHarness()
    .use({ name: "config", start: () => ({ cwd: "/ws", get: async () => undefined }) })
    .use(webPlugin({ enrichSnippets: false, ...opts }));
  await harness.start();
  const web = harness.context.get("web") as WebService;
  register?.(web);
  return web;
}

describe("plugin-web 选择语义（D-096）", () => {
  it("缺省 = 唯一可用者", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", false));
      w.registerSearchProvider(searchProvider("b", true));
    });
    const r = await web.search({ query: "q" });
    expect(r.provider).toBe("b");
  });

  it("配置指定 id 直取", async () => {
    const web = await startWeb({ searchProvider: "a" }, (w) => {
      w.registerSearchProvider(searchProvider("a", true));
      w.registerSearchProvider(searchProvider("b", true));
    });
    const r = await web.search({ query: "q" });
    expect(r.provider).toBe("a");
  });

  it("配置 id 但不可用 = 报错带行动指引", async () => {
    const web = await startWeb({ searchProvider: "a" }, (w) => {
      w.registerSearchProvider(searchProvider("a", false));
      w.registerSearchProvider(searchProvider("b", true));
    });
    await expect(web.search({ query: "q" })).rejects.toThrow(/"a" is not available/);
  });

  it("多可用无配置 = 歧义报错，列出可选项", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a"));
      w.registerSearchProvider(searchProvider("b"));
    });
    await expect(web.search({ query: "q" })).rejects.toThrow(
      /multiple search providers available \(a, b\)/,
    );
  });

  it("零可用 = 结构化错误带行动指引", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", false));
    });
    await expect(web.search({ query: "q" })).rejects.toThrow(/no available search provider/);
  });

  it("配置了未注册 id = 报错列出已注册集合", async () => {
    const web = await startWeb({ searchProvider: "nope" }, (w) => {
      w.registerSearchProvider(searchProvider("a"));
    });
    await expect(web.search({ query: "q" })).rejects.toThrow(
      /"nope" is not registered.*Available: a/s,
    );
  });

  it("重复 id 注册 fail-loud", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a"));
    });
    expect(() => web.registerSearchProvider(searchProvider("a"))).toThrow(
      /duplicate search provider id "a"/,
    );
  });

  it("fetch 侧同名语义独立成立", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerFetchProvider(fetchProvider("alt1", true));
      w.registerFetchProvider(fetchProvider("alt2", true));
    });
    await expect(web.fetch({ url: "https://example.com/" })).rejects.toThrow(
      /multiple fetch providers available \(http, alt1, alt2\)/,
    );
    expect(web.fetchProviderIds()).toEqual(["http", "alt1", "alt2"]);
  });
});

describe("plugin-web 截断归服务层", () => {
  it("命中数 > maxResults 截断并标 truncated；provider 自身恒 false", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", true, 12));
    });
    const r = await web.search({ query: "q", maxResults: 3 });
    expect(r.sources).toHaveLength(3);
    expect(r.truncated).toBe(true);
    expect(r.provider).toBe("a");
  });

  it("命中数 ≤ maxResults 不标截断", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", true, 2));
    });
    const r = await web.search({ query: "q" });
    expect(r.truncated).toBe(false);
  });

  it("缺省 maxResults = 8", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", true, 10));
    });
    const r = await web.search({ query: "q" });
    expect(r.sources).toHaveLength(8);
    expect(r.truncated).toBe(true);
  });
});

describe("plugin-web 内置 http 抓取 provider", () => {
  it("缺省即在场（零凭据能力）", async () => {
    const web = await startWeb();
    expect(web.fetchProviderIds()).toContain("http");
    const r = await web.fetch({ url: "https://example.com/" }).catch(() => null);
    // 不做真实网络断言（CI 离线）；http provider 行为在 http-fetch.test.ts 本地布景
    void r;
  });

  it("describeProviders：清单 + 可用性（设置页下拉数据源，D-096；async 现读——R218）", async () => {
    const web = await startWeb(undefined, (w) => {
      w.registerSearchProvider(searchProvider("a", false));
    });
    expect(await web.describeProviders()).toEqual({
      search: [{ id: "a", available: false }],
      fetch: [{ id: "http", available: true }],
    });
  });
});

describe("plugin-web 摘要补齐（R221）", () => {
  /** 无摘要搜索源（deepseek 原生搜索形：只有 url+title） */
  function bareSearch(id = "bare", n = 3): WebSearchProvider {
    return {
      id,
      available: () => true,
      search: async () => ({
        provider: id,
        sources: Array.from({ length: n }, (_, i) => ({
          url: `https://example.com/${i}`,
          title: `t${i}`,
        })),
        truncated: false,
      }),
    };
  }

  function enrichFetch(
    desc: (url: string) => string | undefined,
    calls: string[],
  ): WebFetchProvider {
    return {
      id: "enricher",
      available: () => true,
      fetch: async (req) => {
        calls.push(req.url);
        const description = desc(req.url);
        return {
          url: req.url,
          statusCode: 200,
          body: "",
          truncated: false,
          ...(description !== undefined ? { description } : {}),
        };
      },
    };
  }

  it("无摘要 → 用抓取 provider 的页面描述补 snippet（≥200 字符截断）", async () => {
    const calls: string[] = [];
    const web = await startWeb({ enrichSnippets: true, fetchProvider: "enricher" }, (w) => {
      w.registerSearchProvider(bareSearch());
      w.registerFetchProvider(
        enrichFetch((url) => (url.endsWith("/1") ? "长".repeat(300) : `描述 ${url}`), calls),
      );
    });
    const r = await web.search({ query: "q" });
    expect(r.sources[0]?.snippet).toBe("描述 https://example.com/0");
    expect(r.sources[1]?.snippet?.endsWith("…")).toBe(true);
    expect(r.sources[1]?.snippet?.length).toBe(201);
    expect(calls).toHaveLength(3);
  });

  it("自动抓取只碰公网字面量：私网/本机跳过，请求带 allowPrivateNetwork:false（R224）", async () => {
    const calls: { url: string; allowPrivateNetwork: boolean | undefined }[] = [];
    const web = await startWeb({ enrichSnippets: true, fetchProvider: "enricher" }, (w) => {
      w.registerSearchProvider({
        id: "mixed",
        available: () => true,
        search: async () => ({
          provider: "mixed",
          sources: [
            { url: "http://127.0.0.1:1/secret" },
            { url: "http://169.254.169.254/latest/meta-data" },
            { url: "https://example.com/public" },
          ],
          truncated: false,
        }),
      });
      w.registerFetchProvider({
        id: "enricher",
        available: () => true,
        fetch: async (req) => {
          calls.push({ url: req.url, allowPrivateNetwork: req.allowPrivateNetwork });
          return {
            url: req.url,
            statusCode: 200,
            body: "",
            truncated: false,
            description: `desc ${req.url}`,
          };
        },
      });
    });
    const r = await web.search({ query: "q" });
    expect(calls).toEqual([{ url: "https://example.com/public", allowPrivateNetwork: false }]);
    expect(r.sources[0]?.snippet).toBeUndefined();
    expect(r.sources[1]?.snippet).toBeUndefined();
    expect(r.sources[2]?.snippet).toBe("desc https://example.com/public");
  });

  it("provider 自带摘要（tavily 形）不动；抓取失败留空不失败搜索", async () => {
    const calls: string[] = [];
    const web = await startWeb({ enrichSnippets: true, fetchProvider: "enricher" }, (w) => {
      w.registerSearchProvider({
        id: "withsnip",
        available: () => true,
        search: async () => ({
          provider: "withsnip",
          sources: [
            { url: "https://example.com/a", snippet: "已有摘要" },
            { url: "https://example.com/b" },
          ],
          truncated: false,
        }),
      });
      w.registerFetchProvider(
        enrichFetch(() => {
          throw new Error("boom");
        }, calls),
      );
    });
    const r = await web.search({ query: "q" });
    expect(r.sources[0]?.snippet).toBe("已有摘要");
    expect(r.sources[1]?.snippet).toBeUndefined();
    // 已有摘要的那条不再抓；缺的那条抓了但失败留空
    expect(calls).toEqual(["https://example.com/b"]);
  });

  it("enrichSnippets:false 原样返回（离线/测试场景）", async () => {
    const calls: string[] = [];
    const web = await startWeb({ enrichSnippets: false }, (w) => {
      w.registerSearchProvider(bareSearch());
      w.registerFetchProvider(enrichFetch(() => "desc", calls));
    });
    const r = await web.search({ query: "q" });
    expect(r.sources.every((s) => s.snippet === undefined)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
