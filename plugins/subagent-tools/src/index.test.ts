// 工具件注册闸测试（2026-12-03 B+A，subagent.md §5.5 二修）：wait_agent 缺省**不注册**
// （没这个工具，模型只能派完收工、等报告通知开新回合）；设置 waitTool=true 才给，
// 且窗口上限硬钳 60s——活体里 GLM 连传 timeoutMs=300000 守夜 2–5 分钟，纪律句劝不住。

import { createHarness, type ServiceDefinition } from "@henira/kernel";
import type { ToolDefinition } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { subagentToolsPlugin } from "./index.js";

interface Mounted {
  registered: ToolDefinition[];
  timeouts: number[];
  start: () => Promise<void>;
}

function mount(settings: Record<string, unknown> | undefined): Mounted {
  const registered: ToolDefinition[] = [];
  const timeouts: number[] = [];
  const subagentsStub: ServiceDefinition = {
    name: "subagents",
    start: () => ({
      waitInput: async (timeoutMs: number) => {
        timeouts.push(timeoutMs);
        return false;
      },
    }),
  } as never;
  const configStub: ServiceDefinition = {
    name: "config",
    start: () => ({
      get: async (id: string) => (id === "plugin-subagent" ? settings : undefined),
    }),
  } as never;
  const toolsStub: ServiceDefinition = {
    name: "tools",
    start: () => ({
      register: (tool: ToolDefinition) => {
        registered.push(tool);
      },
    }),
  } as never;
  const harness = createHarness()
    .use(subagentsStub)
    .use(configStub)
    .use(toolsStub)
    .use(subagentToolsPlugin());
  return { registered, timeouts, start: () => harness.start() };
}

describe("工具面注册（B+A：wait_agent 缺省关）", () => {
  it("缺省五工具，不含 wait_agent；waitTool=true 才注册第六个", async () => {
    const off = mount(undefined);
    await off.start();
    const names = off.registered.map((tool) => tool.name).sort();
    expect(names).toEqual([
      "interrupt_agent",
      "list_agents",
      "send_message",
      "subagent",
      "subagent_fork",
    ]);

    const on = mount({ waitTool: true });
    await on.start();
    expect(on.registered.map((tool) => tool.name)).toContain("wait_agent");
  });

  it("开了也钳死：timeoutMs 300000 越界报错，60000 放行", async () => {
    const m = mount({ waitTool: true });
    await m.start();
    const wait = m.registered.find((tool) => tool.name === "wait_agent");
    expect(wait).toBeDefined();
    if (wait === undefined) return;
    const ctx = { signal: undefined } as never;
    const over = await wait.execute({ timeoutMs: 300_000 }, ctx);
    expect(over.isError).toBe(true);
    expect(over.content).toContain("must be between 10000 and 60000");
    const ok = await wait.execute({ timeoutMs: 60_000 }, ctx);
    expect(ok.isError).not.toBe(true);
    expect(m.timeouts).toEqual([60_000]);
  });
});
