// plugin-manager 工具面测试（M7 判据「安装口 / 装配回执」的工具侧）：
// ① list 快照形状（真实 harness + 真 tools 件 + pluginAdmin 桩）+ 有界输出；
// ② 变更动作回执渲染（application + nextStep 静态句 / failed reason 带类因码）；
// ③ 注册面非只读（逐次审批）+ 未知动作双拦 + 缺参结构化错误。

import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { toolsPlugin } from "@henira/plugin-tools";
import {
  asHeniraContext,
  type PluginAdminRow,
  type PluginAdminService,
  type PluginChangeReceipt,
} from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { pluginManagerPlugin } from "./index.js";
import { pluginManagerTool, renderSnapshot } from "./tool.js";

/** pluginAdmin 桩：宿主缝实现形状 = 快照投影 + 安装/启停/卸载/钉版转发（registry/runtime
 *  侧同源；动作面行为归 config-loader install.test 与 server REST 测试锁，这里锁渲染） */
function adminStub(
  plugins: PluginAdminRow[],
  warnings: string[] = [],
  overrides: Partial<PluginAdminService> = {},
): ServiceDefinition {
  return {
    name: "pluginAdmin",
    async start() {
      const service: PluginAdminService = {
        snapshot: async () => ({ plugins, warnings }),
        installFromDirectory: async () => ({
          application: "failed",
          reason: "[stub] install is covered by config-loader install.test + server REST test",
        }),
        setEnabled: async () => ({ application: "failed", reason: "[stub]" }),
        removePlugin: async () => ({ application: "failed", reason: "[stub]" }),
        setVersion: async () => ({ application: "failed", reason: "[stub]" }),
        ...overrides,
      };
      return service;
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

async function mount(
  plugins: PluginAdminRow[],
  warnings: string[] = [],
  overrides: Partial<PluginAdminService> = {},
) {
  const harness = createHarness()
    .use(toolsPlugin())
    .use(adminStub(plugins, warnings, overrides))
    .use(pluginManagerPlugin());
  await harness.start();
  return asHeniraContext(harness.context);
}

async function callTool(
  ctx: ReturnType<typeof asHeniraContext>,
  argsText: string,
): Promise<{ isError?: boolean; content: string }> {
  const outcome = await ctx
    .get("tools")
    .execute({ callId: "c1", name: "plugin_manager", argsText }, pipelineCtx());
  return outcome.result;
}

describe("pluginManagerPlugin（M7 工具面）", () => {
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
          reason: "package.json 缺失或损坏——跳过该版本",
        }),
      ],
      ["bad-pack: package.json 缺失或损坏——跳过该版本"],
    );
    const result = await callTool(ctx, '{"action":"list"}');
    expect(result.isError).toBeUndefined();
    const lines = result.content.split("\n");
    expect(lines[0]).toBe("3 plugin(s):");
    expect(lines[1]).toContain("plugin-session@");
    expect(lines[1]).toContain("[official]");
    expect(lines[2]).toContain("commit-helper@1.0.0 [managed] loaded — Draft commit messages");
    expect(lines[3]).toContain(
      "bad-pack@1.0.0 [managed] failed（package.json 缺失或损坏——跳过该版本）",
    );
    expect(lines[3]).toContain("[disabled]");
    expect(result.content).toContain("warnings (1):");
    expect(result.content).toContain("- bad-pack: package.json 缺失或损坏——跳过该版本");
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

  it("变更动作回执渲染：applied 带 nextStep 静态句；failed reason 带类因码（工具只渲染不造句）", async () => {
    const receipts: Record<string, PluginChangeReceipt> = {};
    const ctx = await mount([], [], {
      installFromDirectory: async (_source) => {
        receipts.install = {
          id: "greeter",
          version: "1.0.0",
          application: "applied",
          nextStep: "Pack installed. Its skills/commands are usable in this session right away.",
        };
        return receipts.install;
      },
      setEnabled: async (id) => {
        receipts[id] =
          id === "plugin-loop"
            ? {
                id,
                application: "failed",
                reason: "[protected] Official core plugins cannot be disabled, pinned, or removed.",
              }
            : { id, application: "applied", nextStep: "Change applied." };
        return receipts[id];
      },
      removePlugin: async (id) => ({
        id,
        application: "applied",
        nextStep: "Pack removed.",
      }),
    });
    // install → applied + nextStep
    const installed = await callTool(ctx, '{"action":"install","source":"/tmp/ws/greeter"}');
    expect(installed.content).toBe(
      "install greeter@1.0.0 → applied\nnext: Pack installed. Its skills/commands are usable in this session right away.",
    );
    // enable 内圈官方件 → failed + [protected]
    const protectedRow = await callTool(ctx, '{"action":"enable","id":"plugin-loop"}');
    expect(protectedRow.content).toContain("enable plugin-loop → failed");
    expect(protectedRow.content).toContain("[protected]");
    // disable 普通件 → applied
    const disabled = await callTool(ctx, '{"action":"disable","id":"commit-helper"}');
    expect(disabled.content).toContain("disable commit-helper → applied");
    // remove → applied
    const removed = await callTool(ctx, '{"action":"remove","id":"old-pack"}');
    expect(removed.content).toContain("remove old-pack → applied");
  });

  it("缺参 = 结构化错误（install 缺 source / enable 缺 id）；未知动作双拦（schema enum 先拦 + 直调守卫兜底）", async () => {
    const ctx = await mount([]);
    const noSource = await callTool(ctx, '{"action":"install"}');
    expect(noSource.isError).toBe(true);
    expect(noSource.content).toContain("requires");
    const noId = await callTool(ctx, '{"action":"enable"}');
    expect(noId.isError).toBe(true);
    expect(noId.content).toContain('requires "id"');
    // schema enum 拦在 parseArgs（install 是合法枚举，缺参错误走 execute）
    const schema = await ctx
      .get("tools")
      .execute(
        { callId: "c2", name: "plugin_manager", argsText: '{"action":"uninstall"}' },
        pipelineCtx(),
      );
    expect(schema.result.isError).toBe(true);
    expect(schema.result.content).toContain("inputSchema validation");
    const tool = pluginManagerTool(await adminServiceStub());
    const direct = await tool.execute({ action: "uninstall" }, pipelineCtx());
    expect(direct.isError).toBe(true);
    expect(direct.content).toContain("unknown action");
  });

  it("装成功即刷内容槽（⑦ 轻档）：refresh 钩经读者件缝触发；读者件缺席不挡回执", async () => {
    let refreshed = 0;
    const skillsStub: ServiceDefinition = {
      name: "skills",
      async start() {
        return {
          list: async () => [],
          get: async () => undefined,
          loadedHash: () => undefined,
          invalidateLoaded: () => undefined,
          refresh: async () => {
            refreshed += 1;
          },
        };
      },
    };
    // 带读者件：装成功（applied）→ refresh 恰一次
    const harness = createHarness()
      .use(toolsPlugin())
      .use(skillsStub)
      .use(
        adminStub([], [], {
          installFromDirectory: async () => ({
            id: "p",
            version: "1.0.0",
            application: "applied",
            nextStep: "ok",
          }),
        }),
      )
      .use(pluginManagerPlugin());
    await harness.start();
    const ctx = asHeniraContext(harness.context);
    const result = await callTool(ctx, '{"action":"install","source":"/tmp/ws/p"}');
    expect(result.content).toContain("install p@1.0.0 → applied");
    expect(refreshed).toBe(1);
    // 读者件缺席（无 skills 槽的 mount）：装成功照常回执，不抛
    const bare = await mount([], [], {
      installFromDirectory: async () => ({ application: "applied" }),
    });
    const bareResult = await callTool(bare, '{"action":"install","source":"/tmp/ws/q"}');
    expect(bareResult.content).toContain("install → applied");
  });

  it("set_version 缺 version = 结构化错误；齐参走缝", async () => {
    const ctx = await mount([], [], {
      setVersion: async (id, version) => ({
        id,
        version,
        application: "applied",
        nextStep: "Change applied.",
      }),
    });
    const missing = await callTool(ctx, '{"action":"set_version","id":"pack-a"}');
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain('"version"');
    const ok = await callTool(ctx, '{"action":"set_version","id":"pack-a","version":"1.0.0"}');
    expect(ok.content).toContain("set_version pack-a@1.0.0 → applied");
  });
});

/** 直调用最小服务桩（execute 守卫测试不吃装配桩） */
async function adminServiceStub(): Promise<PluginAdminService> {
  return {
    snapshot: async () => ({ plugins: [], warnings: [] }),
    installFromDirectory: async () => ({ application: "failed", reason: "stub" }),
    setEnabled: async () => ({ application: "failed", reason: "stub" }),
    removePlugin: async () => ({ application: "failed", reason: "stub" }),
    setVersion: async () => ({ application: "failed", reason: "stub" }),
  };
}
