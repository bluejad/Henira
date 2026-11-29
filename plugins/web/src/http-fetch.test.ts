// @vitest-environment node
// 内置 http 抓取 provider 单测：全部走本地 node:http server（零真实网络）。
// 覆盖安全姿态（scheme/内嵌凭证/逐跳重定向/字节与字符闸）+ 转换（html→markdown、
// gfm、深度防护降级、charset 解码）+ 状态透传。

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHttpFetchProvider } from "./http-fetch.js";

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1`);
    const route = url.pathname;
    if (route === "/plain") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("just text");
      return;
    }
    if (route === "/html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><body><h1>Hello</h1><p>World</p></body></html>");
      return;
    }
    if (route === "/gfm") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        "<html><body><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>" +
          "<del>gone</del><pre><code>x = 1</code></pre></body></html>",
      );
      return;
    }
    if (route === "/gbk") {
      const body = Buffer.from("<html><body><p>中文内容</p></body></html>", "utf8");
      const gbk = Buffer.from(body.toString("utf8"), "utf8"); // Node 无 gbk 编码器时退 utf-8
      res.writeHead(200, { "content-type": "text/html; charset=gbk" });
      res.end(gbk);
      return;
    }
    if (route === "/redirect") {
      res.writeHead(302, { location: `${base}/plain` });
      res.end();
      return;
    }
    if (route === "/redirect-loop") {
      res.writeHead(302, { location: `${base}/redirect-loop` });
      res.end();
      return;
    }
    if (route === "/redirect-bad-scheme") {
      res.writeHead(302, { location: "ftp://example.com/x" });
      res.end();
      return;
    }
    if (route === "/redirect-credentials") {
      res.writeHead(302, { location: "https://user:pass@example.com/x" });
      res.end();
      return;
    }
    if (route === "/big") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("x".repeat(6 * 1024 * 1024));
      res.end();
      return;
    }
    if (route === "/long") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("y".repeat(300_000));
      return;
    }
    if (route === "/meta") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        '<html><head><meta name="description" content="兜底 &amp; 描述">' +
          '<meta property="og:description" content="OG 摘要 &quot;引号&quot; &nbsp;x">' +
          "</head><body><p>x</p></body></html>",
      );
      return;
    }
    if (route === "/meta-name") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        '<html><head><meta content="属性顺序无关" name="description"></head><body><p>x</p></body></html>',
      );
      return;
    }
    if (route === "/meta-none") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><head><title>无描述</title></head><body><p>x</p></body></html>");
      return;
    }
    if (route === "/deep") {
      const inner = "<p>bottom</p>";
      const html = `<html><body>${"<div>".repeat(2000)}${inner}${"</div>".repeat(2000)}</body></html>`;
      res.writeHead(200, { "content-type": "text/html" });
      res.end(html);
      return;
    }
    if (route === "/notfound") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("nope");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  base = `http://127.0.0.1:${addr && typeof addr === "object" ? addr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const provider = createHttpFetchProvider();

describe("http fetch provider 安全闸", () => {
  it("scheme 白名单：非 http/https 拒", async () => {
    await expect(provider.fetch({ url: "ftp://example.com/x" })).rejects.toThrow(
      /only http\/https URLs are allowed/,
    );
    await expect(provider.fetch({ url: "file:///etc/passwd" })).rejects.toThrow(
      /only http\/https URLs are allowed/,
    );
  });

  it("URL 内嵌凭证拒", async () => {
    await expect(provider.fetch({ url: "https://user:pass@example.com/x" })).rejects.toThrow(
      /embedded credentials are not allowed/,
    );
  });

  it("重定向跟随（≤5 跳）到落点", async () => {
    const r = await provider.fetch({ url: `${base}/redirect` });
    expect(r.statusCode).toBe(200);
    expect(r.url).toBe(`${base}/plain`);
    expect(r.body).toBe("just text");
  });

  it("重定向超限报错", async () => {
    await expect(provider.fetch({ url: `${base}/redirect-loop` })).rejects.toThrow(
      /more than 5 redirects/,
    );
  });

  it("重定向目标逐跳重校验：坏 scheme / 内嵌凭证拒", async () => {
    await expect(provider.fetch({ url: `${base}/redirect-bad-scheme` })).rejects.toThrow(
      /only http\/https URLs are allowed/,
    );
    await expect(provider.fetch({ url: `${base}/redirect-credentials` })).rejects.toThrow(
      /embedded credentials are not allowed/,
    );
  });

  it("字节 5MB 闸拒", async () => {
    await expect(provider.fetch({ url: `${base}/big` })).rejects.toThrow(/size limit/);
  });

  it("输出 200k 字符封顶并标 truncated", async () => {
    const r = await provider.fetch({ url: `${base}/long` });
    expect(r.body).toHaveLength(200_000);
    expect(r.truncated).toBe(true);
  });

  it("非 2xx 是结果不是错误（状态透传）", async () => {
    const r = await provider.fetch({ url: `${base}/notfound` });
    expect(r.statusCode).toBe(404);
    expect(r.body).toBe("nope");
  });
});

describe("http fetch provider 转换", () => {
  it("html → markdown（标题/段落）", async () => {
    const r = await provider.fetch({ url: `${base}/html` });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("# Hello");
    expect(r.body).toContain("World");
    expect(r.truncated).toBe(false);
  });

  it("gfm：表格 / 删除线 / 围栏代码", async () => {
    const r = await provider.fetch({ url: `${base}/gfm` });
    expect(r.body).toContain("| a");
    expect(r.body).toContain("~~gone~~");
    expect(r.body).toContain("```");
    expect(r.body).toContain("x = 1");
  });

  it("text/plain 原样透传（不转换）", async () => {
    const r = await provider.fetch({ url: `${base}/plain` });
    expect(r.body).toBe("just text");
  });

  it("病态深嵌套降级剥标签（不卡转换器、不挂）", async () => {
    const r = await provider.fetch({ url: `${base}/deep` });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("bottom");
  });

  it("charset 声明解码（未知 label 回落 utf-8）", async () => {
    const r = await provider.fetch({ url: `${base}/gbk` });
    expect(r.statusCode).toBe(200);
    expect(r.body.length).toBeGreaterThan(0);
  });
});

describe("http fetch provider meta 描述（R221 摘要补齐数据源）", () => {
  it("og:description 优先，实体解码（&amp;/&quot;/&nbsp;）", async () => {
    const r = await provider.fetch({ url: `${base}/meta` });
    expect(r.description).toBe('OG 摘要 "引号" x');
  });

  it("name=description 兜底，属性顺序无关", async () => {
    const r = await provider.fetch({ url: `${base}/meta-name` });
    expect(r.description).toBe("属性顺序无关");
  });

  it("无 meta 描述 → undefined；text/plain 不抽", async () => {
    const r = await provider.fetch({ url: `${base}/meta-none` });
    expect(r.description).toBeUndefined();
    const p = await provider.fetch({ url: `${base}/plain` });
    expect(p.description).toBeUndefined();
  });
});
