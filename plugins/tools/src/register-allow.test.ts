// 注册面白名单测试（M5 批 1，subagent.md §4.1 #8 / §19#5）：白名单外工具不进注册表——
// project 不显示、execute/run 报 unknown tool（执行侧强制 = 结构性不可达）。

import { describe, expect, it } from "vitest";
import { defineTool } from "./registry.js";
import { toolsPlugin } from "./service.js";

const make = (name: string) =>
  defineTool({
    name,
    description: `${name} tool`,
    inputSchema: { type: "object", properties: {} },
    execute: async () => ({ content: `${name} ok` }),
  });

describe("toolsPlugin registerAllow（子 harness 工具面裁剪）", () => {
  it("白名单外的注册静默丢弃；白名单内照常", async () => {
    const plugin = toolsPlugin({ registerAllow: ["read", "grep"] });
    // 最小 ctx 形状：start 只取 ctx.events（管线 waterfall 缝）；identity waterfall = 无监听
    const service = plugin.start({
      events: { on: () => () => {}, emit: () => {}, waterfall: async (value: unknown) => value },
    } as never) as import("@henira/protocol").ToolsService;
    service.register(make("read"));
    service.register(make("write")); // 白名单外
    service.register(make("bash")); // 白名单外
    const names = service.project().map((tool) => tool.name);
    expect(names).toEqual(["read"]);
    const outcome = await service.execute({ callId: "c1", name: "write", argsText: "{}" }, {
      cwd: ".",
      signal: new AbortController().signal,
      requestPermission: async () => ({ decision: "allowed-once" }),
    } as never);
    expect(outcome.result.isError).toBe(true);
    expect(outcome.result.content).toContain('unknown tool "write"');
  });

  it("未给白名单 = 全部注册（父 harness 语义不变）", () => {
    const service = toolsPlugin({}).start({
      events: { on: () => () => {}, emit: () => {}, waterfall: async (value: unknown) => value },
    } as never) as import("@henira/protocol").ToolsService;
    service.register(make("read"));
    service.register(make("write"));
    expect(service.project()).toHaveLength(2);
  });
});
