// 斜杠 token 纯函数测试（commands.md §3 三次修订）：形状（词边界 / URL 豁免 / 任意位置）、
// token 扫描定位、提交编排（内联替换 / 链式参数 / action 剔除 / 技能提示句 / 同名去重 /
// 未识别原样）。判定 = 形状 + 查表两步；形状规则直译 [dsh] detect.ts boundaryOk。

import { describe, expect, it, vi } from "vitest";
import {
  activeSlashSegment,
  composeExpandedMessage,
  parseSlashTokens,
  tokenSpans,
} from "./slash-tokens.js";

describe("activeSlashSegment（触发形状，§3.1）", () => {
  it("开头与空白后触发；挨着词字符不触发", () => {
    expect(activeSlashSegment("/", 1)).toMatchObject({ start: 0, query: "" });
    expect(activeSlashSegment("/deploy", 7)).toMatchObject({ start: 0, query: "deploy" });
    expect(activeSlashSegment("帮我 /dep", 7)).toMatchObject({ start: 3, query: "dep" });
    expect(activeSlashSegment("帮我/dep", 7)).toBeUndefined(); // 挨着「我」
  });

  it("光标在词段中间 = 词段到光标；空白前后不触发", () => {
    expect(activeSlashSegment("/deploy staging", 7)).toMatchObject({
      start: 0,
      end: 7,
      query: "deploy",
    });
    expect(activeSlashSegment("/deploy staging", 15)).toBeUndefined(); // 光标在 staging 尾
    expect(activeSlashSegment("", 0)).toBeUndefined();
    expect(activeSlashSegment("plain", 5)).toBeUndefined();
  });

  it("URL 豁免（[dsh] boundaryOk）：// 与 :/ 不触发；换行后 = 空白边界", () => {
    expect(activeSlashSegment("看 https://abc.com", 13)).toBeUndefined(); // :/
    expect(activeSlashSegment("看 https://abc.com", 14)).toBeUndefined(); // //
    expect(activeSlashSegment("多行\n/dep", 7)).toMatchObject({ start: 3, query: "dep" });
  });
});

describe("parseSlashTokens（token 定位，§3 提交 0）", () => {
  it("独立 token 定位 + 大小写折叠 + args 段到下一 token", () => {
    const tokens = parseSlashTokens("/deploy staging /review x");
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toMatchObject({ start: 0, nameEnd: 7, name: "deploy", argsEnd: 16 });
    expect(tokens[1]).toMatchObject({ start: 16, name: "review", argsEnd: 25 });
  });

  it("词字符后的 / 不是 token（/etc/hosts 只产一个）", () => {
    expect(parseSlashTokens("看 /etc/hosts").map((t) => t.name)).toEqual(["etc"]);
    expect(parseSlashTokens("plain text")).toEqual([]);
  });
});

describe("composeExpandedMessage（提交编排，§3 提交 0–2′）", () => {
  /** 每用例独立 spies（共享 spy 的调用计数会跨用例污染）。 */
  function makeDeps(
    overrides?: Partial<Parameters<typeof composeExpandedMessage>[1]>,
  ): Parameters<typeof composeExpandedMessage>[1] {
    return {
      commands: [
        { name: "deploy", kind: "prompt" as const },
        { name: "review-changes", kind: "prompt" as const },
        { name: "plugin", kind: "action" as const },
      ],
      skills: [{ name: "design-taste-frontend" }],
      expand: vi.fn(async (name: string, args: string) => `展开(${name};${args})`),
      runAction: vi.fn(),
      skillSentence: vi.fn((name: string, args: string) => `技能句(${name};${args})`),
      ...overrides,
    };
  }

  it("中间命令 token：内联替换；token 后余文整段归参数（[cc] 首词 args 口径）", async () => {
    const expand = vi.fn(async () => "部署计划全文");
    const r = await composeExpandedMessage("帮我 /deploy staging 好的", makeDeps({ expand }));
    expect(expand).toHaveBeenCalledWith("deploy", "staging 好的");
    expect(r?.text).toBe("帮我 部署计划全文");
  });

  it("首词命令无前缀：与旧语义一致（展开文本即整条）", async () => {
    const expand = vi.fn(async () => "展开(deploy;staging)");
    const r = await composeExpandedMessage("/deploy staging", makeDeps({ expand }));
    expect(expand).toHaveBeenCalledWith("deploy", "staging");
    expect(r?.text).toBe("展开(deploy;staging)");
  });

  it("链式参数归属：各吃各的到下一命中 token（实现从后往前替换，调用序倒序）", async () => {
    const expand = vi.fn(async (name: string) => `展开(${name})`);
    const r = await composeExpandedMessage("/deploy a /review-changes b", makeDeps({ expand }));
    expect(expand).toHaveBeenNthCalledWith(1, "review-changes", "b");
    expect(expand).toHaveBeenNthCalledWith(2, "deploy", "a");
    expect(r?.text).toBe("展开(deploy) 展开(review-changes)");
  });

  it("技能 token → 提示句；带参拼 args", async () => {
    const skillSentence = vi.fn((name: string, args: string) => `技能句(${name};${args})`);
    const r1 = await composeExpandedMessage(
      "先 /design-taste-frontend 看看",
      makeDeps({ skillSentence }),
    );
    expect(r1?.text).toBe("先 技能句(design-taste-frontend;看看)");
    const r2 = await composeExpandedMessage("/design-taste-frontend", makeDeps({ skillSentence }));
    expect(r2?.text).toBe("技能句(design-taste-frontend;)");
  });

  it("action token：执行并剔除；剔除后全空 → null 不发送", async () => {
    const runAction = vi.fn(() => true); // 门面在场
    const r = await composeExpandedMessage("/plugin 帮我开设置", makeDeps({ runAction }));
    expect(runAction).toHaveBeenCalledWith("plugin");
    expect(r?.text).toBe("帮我开设置");
    const r2 = await composeExpandedMessage("/plugin", makeDeps({ runAction }));
    expect(r2).toBeNull();
  });

  it("未识别名原样保留（/etc/hosts 不误伤）；expand undefined 同样原样", async () => {
    const r = await composeExpandedMessage("看 /etc/hosts 配置", makeDeps());
    expect(r?.text).toBe("看 /etc/hosts 配置");
    const expand = vi.fn(async () => undefined);
    const r2 = await composeExpandedMessage("/ghost x", makeDeps({ expand }));
    expect(r2?.text).toBe("/ghost x");
  });

  it("同一命令名两次只展开第一个", async () => {
    const expand = vi.fn(async () => "X");
    const r = await composeExpandedMessage("/deploy a /deploy b", makeDeps({ expand }));
    expect(expand).toHaveBeenCalledTimes(1);
    expect(r?.text).toBe("X /deploy b");
  });
});

describe("词段边界 dsh 对齐（boundaryOk，2026-12-16 对齐批）", () => {
  it("标点后触发：「你好，/dep」开——/ 前是标点（非词字符）即活段", () => {
    const seg = activeSlashSegment("你好，/dep", 7);
    expect(seg).toMatchObject({ start: 3, query: "dep" });
  });
  it("词字符前不开：挨着中文字符仍是死的（你/好 后直接 / 不开）", () => {
    expect(activeSlashSegment("你好/dep", 7)).toBeUndefined();
  });
  it("URL 两刀进提交 token 扫描：https://x 与 //x 不产 token；标点内（/deploy）产 token", () => {
    expect(tokenSpans("https://x")).toEqual([]);
    expect(tokenSpans("//x")).toEqual([]);
    const spans = tokenSpans("（/deploy）");
    expect(spans).toHaveLength(1);
    const tokens = parseSlashTokens("（/deploy）");
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ name: "deploy", start: 1 });
  });
});
