// plugin-manager 装配测试（M7 判据「安装口：管理件自保护」的服务侧地基）：
// ① 工具注册与 list 快照形状（真实 harness + 真 tools 件 + pluginAdmin 桩）；
// ② 输出有界（行/告警封顶 + 截断注记）；③ 未知动作结构化错误。

import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { toolsPlugin } from "@henira/plugin-tools";
import { asHeniraContext, type PluginAdminRow } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { pluginManagerPlugin } from "./index.js";
import { pluginManagerTool, renderSnapshot } from "./tool.js";

/** pluginAdmin 桩：宿主缝的实现形状 =「装配快照投影 + 安装口转发」（registry/runtime 侧同源） */
function adminStub(plugins: PluginAdminRow[], warnings: string[] = []): ServiceDefinition {
  return {
    name: "pluginAdmin",
    async start() {
      return {
        snapshot: async () => ({ plugins, warnings }),
        installFromDirectory: async () => ({
          application: "failed",
          reason: "[stub] install is covered by config-loader install.test + server REST test",
        }),
      };
    },
  };
}

const ROW = (overrides: Partial<PluginAdminRow>): PluginAdminRow => ({
  id: "sample",
  version: "1.0.0",
  name: "sample",
  source: "managed",
  forms: ["content"],
  enabled: true,
  state: "loaded",
  versions: ["1.0.0"],
  warnings: [],
  ...overrides,
});

/** 管线桩 ctx：判定链自动放行（真实审批语义是 plugin-manager 工具面之外的宿主装配事） */
function pipelineCtx(): never {
  return {
    cwd: ".",
    signal: new AbortController().signal,
    requestPermission: async () => ({ decision: "allowed-once" }),
  } as never;
}

async function mount(plugins: PluginAdminRow[], warnings: string[] = []) {
  const harness = createHarness()
    .use(toolsPlugin())
    .use(adminStub(plugins, warnings))
    .use(pluginManagerPlugin());
  await harness.start();
  return asHeniraContext(harness.context);
}

describe("pluginManagerPlugin（M7 骨架）", () => {
  it("list 动作经 pluginAdmin 缝回快照（行 = id@version [来源] 状态 + 告警段）", async () => {
    const ctx = await mount(
      [
        ROW({
          id: "plugin-session",
          source: "official",
          state: "loaded",
          description: "Session core",
        }),
        ROW({ id: "commit-helper", state: "loaded", description: "Draft commit messages" }),
        ROW({
          id: "bad-pack",
          state: "failed",
          enabled: false,
          reason: "清单缺少 name（必填）——跳过该版本",
        }),
      ],
      ["bad-pack: 清单缺少 name（必填）——跳过该版本"],
    );
    const outcome = await ctx
      .get("tools")
      .execute(
        { callId: "c1", name: "plugin_manager", argsText: '{"action":"list"}' },
        pipelineCtx(),
      );
    expect(outcome.result.isError).toBeUndefined();
    const lines = outcome.result.content.split("\n");
    expect(lines[0]).toBe("3 plugin(s):");
    expect(lines[1]).toContain("plugin-session@");
    expect(lines[1]).toContain("[official]");
    expect(lines[2]).toContain("commit-helper@1.0.0 [managed] loaded — Draft commit messages");
    expect(lines[3]).toContain(
      "bad-pack@1.0.0 [managed] failed（清单缺少 name（必填）——跳过该版本）",
    );
    expect(lines[3]).toContain("[disabled]");
    expect(outcome.result.content).toContain("warnings (1):");
    expect(outcome.result.content).toContain("- bad-pack: 清单缺少 name（必填）——跳过该版本");
  });

  it("工具注册面在册且非只读（未标 isConcurrencySafe = 判定链不自动放行，逐次审批 dsh 同形含 list）", async () => {
    const ctx = await mount([]);
    expect(ctx.get("tools").isConcurrencySafe("plugin_manager")).toBeUndefined();
    const projected = ctx.get("tools").project();
    expect(projected.some((t) => t.name === "plugin_manager")).toBe(true);
  });

  it("有界输出：行数与告警封顶 + 截断注记", () => {
    const many = Array.from({ length: 120 }, (_, i) => ROW({ id: `pack-${i}`, version: "1.0.0" }));
    const rendered = renderSnapshot({
      plugins: many,
      warnings: Array.from({ length: 15 }, (_, i) => `w${i}`),
    });
    expect(rendered).toContain("(+20 more plugins not shown)");
    expect(rendered).toContain("(+5 more warnings not shown)");
    expect(rendered.split("\n").filter((l) => l.startsWith("- pack-")).length).toBe(100);
  });

  it("未知动作 = 结构化错误结果（拒执行不抛穿；schema enum 先拦，直调守卫兜底）", async () => {
    const ctx = await mount([]);
    // 走管线的形状错误被 inputSchema enum 拦（parseArgs 段）
    const schema = await ctx
      .get("tools")
      .execute(
        { callId: "c2", name: "plugin_manager", argsText: '{"action":"install"}' },
        pipelineCtx(),
      );
    expect(schema.result.isError).toBe(true);
    expect(schema.result.content).toContain("inputSchema validation");
    // 直调工具函数（绕过 schema）时 execute 守卫兜底
    const tool = pluginManagerTool({
      snapshot: async () => ({ plugins: [], warnings: [] }),
      installFromDirectory: async () => ({ application: "failed", reason: "stub" }),
    });
    const direct = await tool.execute({ action: "install" }, pipelineCtx());
    expect(direct.isError).toBe(true);
    expect(direct.content).toContain("unknown action");
  });
});
