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
import { type PluginManagerIo, pluginManagerTool, renderSnapshot } from "./tool.js";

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
        installFromNpm: async () => ({
          application: "failed",
          reason: "[stub] npm install is covered by config-loader install.test + server REST test",
        }),
        restoreDefaults: async () => ({ installed: [], skipped: [], failed: [] }),
        setEnabled: async () => ({ application: "failed", reason: "[stub]" }),
        removePlugin: async () => ({ application: "failed", reason: "[stub]" }),
        releasePreview: async () => undefined,
        release: async () => ({ application: "failed", reason: "[stub]" }),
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

/** 交互桩（D-111 放行卡挂起面）：ask 可编程答案，落账收进 events 数组断言用 */
function interactionStub(
  answer: { decision: string } = { decision: "allowed-once" },
): ServiceDefinition {
  return {
    name: "interaction",
    start() {
      const asked: unknown[] = [];
      return {
        asked,
        async ask(req: { requestId: string }, signal?: AbortSignal) {
          void signal;
          asked.push(req);
          return { kind: "approval", requestId: req.requestId, decision: answer.decision };
        },
        settle: () => false,
        listPending: () => [],
      };
    },
  };
}

/** 会话账本桩：append 收行供断言（放行卡 asked/decided 落账） */
function sessionStub(): ServiceDefinition {
  return {
    name: "session",
    start() {
      const events: Array<{ type: string; data: Record<string, unknown> }> = [];
      return {
        events,
        append(event: { type: string; data: Record<string, unknown> }) {
          events.push(event);
          return Promise.resolve(event);
        },
      };
    },
  };
}

async function mount(
  plugins: PluginAdminRow[],
  warnings: string[] = [],
  overrides: Partial<PluginAdminService> = {},
  answer: { decision: string } = { decision: "allowed-once" },
) {
  const harness = createHarness()
    .use(toolsPlugin())
    .use(adminStub(plugins, warnings, overrides))
    .use(sessionStub())
    .use(interactionStub(answer))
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

  it("装成功即回执透传，内容槽刷新不再自刷（⑦ 职责住宿主缝——2026-12-22 审查批双刷收口）", async () => {
    // 无 skills 槽的 mount：装成功照常回执不抛（刷新职责住宿主缝——server.test 锁宿主路）
    const bare = await mount([], [], {
      installFromDirectory: async () => ({ application: "applied" }),
    });
    const bareResult = await callTool(bare, '{"action":"install","source":"/tmp/ws/q"}');
    expect(bareResult.content).toContain("install → applied");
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

  it("restore-defaults 汇总回执（D-112 批 1：installed/skipped/failed 三段透出）", async () => {
    const ctx = await mount([], [], {
      restoreDefaults: async () => ({
        installed: ["plugin-fs"],
        skipped: ["plugin-shell"],
        failed: [{ id: "plugin-goal", reason: "[not-found] no such package" }],
      }),
    });
    const ok = await callTool(ctx, '{"action":"restore-defaults"}');
    expect(ok.content).toContain("installed 1, skipped 1 (already on disk), failed 1");
    expect(ok.content).toContain("installed: plugin-fs");
    expect(ok.content).toContain("failed plugin-goal: [not-found] no such package");
  });

  it("install 二路：双参齐给 = 结构化错误（npm / 本地二选一）", async () => {
    const ctx = await mount([], []);
    const both = await callTool(ctx, '{"action":"install","name":"a","source":"b"}');
    expect(both.isError).toBe(true);
    expect(both.content).toContain("exactly one");
    const none = await callTool(ctx, '{"action":"install"}');
    expect(none.isError).toBe(true);
    expect(none.content).toContain("exactly one");
  });
});

/** 直调用最小服务桩（execute 守卫测试不吃装配桩） */
async function adminServiceStub(): Promise<PluginAdminService> {
  return {
    snapshot: async () => ({ plugins: [], warnings: [] }),
    installFromDirectory: async () => ({ application: "failed", reason: "stub" }),
    installFromNpm: async () => ({ application: "failed", reason: "stub" }),
    restoreDefaults: async () => ({ installed: [], skipped: [], failed: [] }),
    setEnabled: async () => ({ application: "failed", reason: "stub" }),
    removePlugin: async () => ({ application: "failed", reason: "stub" }),
    releasePreview: async () => undefined,
    release: async () => ({ application: "failed", reason: "stub" }),
  };
}

/** D-111 §5.1 放行门行为锁（直调桩：admin+io 双桩，不吃装配） */
describe("plugin_manager 放行卡（D-111）", () => {
  const PREVIEW = {
    id: "pack-x",
    version: "2.0.0",
    engine: { path: "plugins/pack-x/2.0.0", replaces: ["tool:web_fetch"] },
    hooks: [{ event: "UserPromptSubmit", command: "node guard.js" }],
  };
  const gateAdmin = (overrides: Partial<PluginAdminService> = {}): PluginAdminService => ({
    snapshot: async () => ({
      plugins: [
        {
          id: "pack-x",
          version: "2.0.0",
          name: "pack-x",
          source: "managed",
          forms: ["engine"],
          enabled: true,
          state: "loaded",
          versions: ["2.0.0"],
          warnings: [],
        },
      ],
      warnings: [],
    }),
    installFromDirectory: async () => ({
      id: "pack-x",
      version: "2.0.0",
      application: "awaiting-confirm",
    }),
    installFromNpm: async () => ({
      id: "pack-x",
      version: "2.0.0",
      application: "awaiting-confirm",
    }),
    restoreDefaults: async () => ({ installed: [], skipped: [], failed: [] }),
    setEnabled: async () => ({ application: "failed", reason: "stub" }),
    removePlugin: async () => ({ application: "failed", reason: "stub" }),
    releasePreview: async (id: string) => (id === "pack-x" ? PREVIEW : undefined),
    release: async () => ({ id: "pack-x", application: "applied" }),
    ...overrides,
  });
  const gateIo = (
    decision: string,
  ): {
    io: PluginManagerIo;
    asks: unknown[];
    rows: Array<{ type: string; data: Record<string, unknown> }>;
  } => {
    const asks: unknown[] = [];
    const rows: Array<{ type: string; data: Record<string, unknown> }> = [];
    return {
      asks,
      rows,
      io: {
        appendEvent: async (event) => {
          rows.push(event);
        },
        ask: async (req) => {
          asks.push(req);
          return { kind: "approval", decision };
        },
        position: () => ({ turn: "t1", step: 2 }),
      },
    };
  };
  const ctx = pipelineCtx();

  it("install：批准 → release 写入 + 回执升级 applied/appliedChange，asked/decided 双行落账", async () => {
    const gate = gateIo("allowed-once");
    const tool = pluginManagerTool(gateAdmin(), gate.io);
    const out = await tool.execute({ action: "install", source: "D:/x/pack-x" }, ctx);
    expect(out.content).toContain("install pack-x@2.0.0 → applied");
    expect(out.content).toContain("next:");
    expect(gate.rows.map((r) => r.type)).toEqual(["approval/asked", "approval/decided"]);
    const args = gate.rows[0].data.args as { action: string; pack: { id: string } };
    expect(args.action).toBe("release");
    expect(args.pack.id).toBe("pack-x");
  });

  it("install：拒绝 → 不写 release、回执 awaiting-confirm 说真话", async () => {
    const gate = gateIo("rejected");
    const tool = pluginManagerTool(gateAdmin(), gate.io);
    const out = await tool.execute({ action: "install", source: "D:/x/pack-x" }, ctx);
    expect(out.content).toContain("awaiting-confirm");
    expect(out.content).toContain("ask you to enable it later");
  });

  it("confirm：批准 → 放行回执；未知 id → failed not-found 说真话", async () => {
    const approved = pluginManagerTool(gateAdmin(), gateIo("allowed-once").io);
    const ok = await approved.execute({ action: "confirm", id: "pack-x" }, ctx);
    expect(ok.content).toContain("confirm pack-x → applied");
    const unknown = pluginManagerTool(gateAdmin(), gateIo("allowed-once").io);
    const miss = await unknown.execute({ action: "confirm", id: "nope" }, ctx);
    expect(miss.isError).toBe(true);
    expect(miss.content).toContain("[not-found]");
  });

  it("卡过期（批旧放新防线）：host 核对卡上预览≠现场 → decided=unavailable、回执 awaiting-confirm、无放行", async () => {
    // host 桩：一律报 awaiting-confirm（模拟现场≠卡上——比对本体在宿主，server.test 已锁；
    // 本例锁的是工具层映射：stale → decided=unavailable、不落 allowed-once）
    const admin = gateAdmin({
      release: async () => ({ id: "pack-x", application: "awaiting-confirm" }),
    });
    const gate = gateIo("allowed-once");
    const tool = pluginManagerTool(admin, gate.io);
    const out = await tool.execute({ action: "confirm", id: "pack-x" }, ctx);
    expect(out.content).toContain("awaiting-confirm");
    expect(out.content).not.toContain("→ applied");
    const decided = gate.rows.find((r) => r.type === "approval/decided");
    expect(decided?.data.decision).toBe("unavailable"); // 允许未兑现——不落 allowed-once
  });

  it("no-gate：无可放行面（预览空）→ already-installed 说真话，一张卡都不弹", async () => {
    const gate = gateIo("allowed-once");
    const tool = pluginManagerTool(gateAdmin({ releasePreview: async () => undefined }), gate.io);
    const out = await tool.execute({ action: "confirm", id: "pack-x" }, ctx);
    expect(out.content).toContain("already-installed");
    expect(gate.asks).toHaveLength(0);
  });
});
