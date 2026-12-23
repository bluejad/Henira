import { describe, expect, it, vi } from "vitest";
import {
  DuplicateToolError,
  defineTool,
  InvalidToolSchemaError,
  ToolRegistry,
} from "./registry.js";

const readTool = defineTool({
  name: "read",
  description: "read a file",
  inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  isConcurrencySafe: true,
  execute: async () => ({ content: "ok" }),
});

describe("ToolRegistry", () => {
  it("注册 + 投影：project 产出 wire 形状", () => {
    const reg = new ToolRegistry();
    reg.register(readTool);
    const wires = reg.project();
    expect(wires).toEqual([
      { name: "read", description: "read a file", inputSchema: readTool.inputSchema },
    ]);
  });

  it("重名注册即抛（DuplicateToolError）", () => {
    const reg = new ToolRegistry();
    reg.register(readTool);
    expect(() => reg.register(readTool)).toThrow(DuplicateToolError);
  });

  it("非法 schema 装载期即抛（InvalidToolSchemaError，D-044：装配层捕获 → 插件跳过 + 告警）", () => {
    const reg = new ToolRegistry();
    expect(() =>
      reg.register({
        ...readTool,
        name: "broken",
        inputSchema: { type: "not-a-json-schema-type" },
      }),
    ).toThrow(InvalidToolSchemaError);
  });

  it("project 过滤：include / exclude（声明式可见性双层之一）", () => {
    const reg = new ToolRegistry();
    reg.register(readTool);
    reg.register({ ...readTool, name: "write", isConcurrencySafe: false });
    expect(reg.project({ include: ["read"] }).map((t) => t.name)).toEqual(["read"]);
    expect(reg.project({ exclude: ["read"] }).map((t) => t.name)).toEqual(["write"]);
  });

  it("Disposable：撤销后 resolve 不到、project 不含", () => {
    const reg = new ToolRegistry();
    const dispose = reg.register(readTool);
    dispose();
    expect(reg.resolve("read")).toBeUndefined();
    expect(reg.project()).toEqual([]);
  });

  it("defineTool 是恒等类型辅助（M2：无转换糖，D-044）", () => {
    expect(defineTool(readTool)).toBe(readTool);
    expect(vi.fn()).toBeDefined(); // vitest 冒烟（本文件工具函数齐备）
  });
});

// ── 工具盖双挂起（M8 / D-106 决定 4，plugins.md §7.3 验证矩阵）─────────────────────────

const patchPlan = {
  plan: [{ tool: "read", patcherId: "my-pack" }],
  officialIds: new Set(["plugin-fs-tools"]),
  protectedOwners: new Set(["plugin-manager"]),
};

const stubTool = (name: string, content: string) =>
  defineTool({
    name,
    description: `${name} stub`,
    inputSchema: { type: "object", properties: {} },
    isConcurrencySafe: true,
    execute: async () => ({ content }),
  });

describe("ToolRegistry 双挂起（工具盖验证矩阵）", () => {
  it("官方注册 + 补丁包注册（两向注册序）→ applied：注册表 = 补丁实现", () => {
    // 序 A：官方先、补丁后
    const a = new ToolRegistry(undefined, patchPlan);
    a.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    a.register(stubTool("read", "patched"), { owner: "my-pack" });
    const oa = a.verifyPatches();
    expect(oa).toEqual([
      { tool: "read", patcherId: "my-pack", status: "applied", officialOwner: "plugin-fs-tools" },
    ]);
    expect(a.resolve("read")?.def.execute).toBeDefined();
    // 序 B：补丁先、官方后——归属判据与先后无关
    const b = new ToolRegistry(undefined, patchPlan);
    b.register(stubTool("read", "patched"), { owner: "my-pack" });
    b.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    const ob = b.verifyPatches();
    expect(ob[0]?.status).toBe("applied");
  });

  it("applied 落表的是补丁实现：execute 产出补丁内容", async () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    reg.register(stubTool("read", "patched"), { owner: "my-pack" });
    reg.verifyPatches();
    const tool = reg.resolve("read");
    if (tool === undefined) throw new Error("read 未落表");
    const result = await (tool.def.execute as () => Promise<{ content: string }>)();
    expect(result.content).toBe("patched");
  });

  it("官方注册 + 补丁包没注册 → failed + 回放官方（防「盖空」）", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    const outcomes = reg.verifyPatches();
    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.reason).toContain("声明未兑现");
    expect(reg.resolve("read")?.def).toBeDefined(); // 官方回放——工具不消失
  });

  it("官方没注册 + 补丁包注册 → inert + patch≠add（补丁注册一并丢弃）", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "patched"), { owner: "my-pack" });
    const outcomes = reg.verifyPatches();
    expect(outcomes[0]?.status).toBe("inert");
    expect(reg.resolve("read")).toBeUndefined(); // 与装补丁前世界一致——零行为变化
  });

  it("内圈件工具拒盖 → refused + 官方工具照常在表（D-106 决定 2）", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "manager-tool"), { owner: "plugin-manager" });
    reg.register(stubTool("read", "patched"), { owner: "my-pack" });
    const outcomes = reg.verifyPatches();
    expect(outcomes[0]?.status).toBe("refused");
    const tool = reg.resolve("read");
    expect(tool).toBeDefined();
  });

  it("第三方包撞被盖名 → 立即 DuplicateToolError（§7.1 同名语义保形）", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    expect(() => reg.register(stubTool("read", "stray"), { owner: "some-user-pack" })).toThrow(
      DuplicateToolError,
    );
  });

  it("裁决后转常驻策略：applied 下官方重注册静默吞掉（mcp 重连场景），补丁包可重落表", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    reg.register(stubTool("read", "patched"), { owner: "my-pack" });
    reg.verifyPatches();
    expect(() =>
      reg.register(stubTool("read", "official-again"), { owner: "plugin-fs-tools" }),
    ).not.toThrow();
    // 官方重注册被吞：表内仍是补丁实现
    expect(() => reg.register(stubTool("read", "patched-v2"), { owner: "my-pack" })).not.toThrow();
  });

  it("无补丁计划 = 零开销直通（重名照旧抛）", () => {
    const reg = new ToolRegistry();
    reg.register(readTool);
    expect(() => reg.register(readTool)).toThrow(DuplicateToolError);
  });

  // 2026-12-22 落码审查 P1：挂起注册绕过 D-044 装载期 schema 校验，坏 def 只能在裁决期
  // 暴露——逐条兜错转 failed 回放官方，不得一条坏补丁连坐整个矩阵（更不得静默吞掉丢工具）
  it("补丁实现 schema 非法 → failed + 回放官方：工具不消失（裁决期兜错）", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    // 挂起路径不编译——坏 schema 在 register 时不炸，裁决期才暴露
    reg.register(
      {
        ...stubTool("read", "patched"),
        inputSchema: { type: "not-a-json-schema-type" },
      },
      { owner: "my-pack" },
    );
    const outcomes = reg.verifyPatches();
    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.reason).toContain("装载失败");
    const tool = reg.resolve("read");
    if (tool === undefined) throw new Error("read 未落表");
    expect(tool.def.description).toBe("read stub"); // 官方实现回放——不是补丁版
  });

  it("坏补丁不连坐矩阵：plan 两目标、补丁包一坏一好 → read failed 回放 + write applied", async () => {
    const plan = {
      plan: [
        { tool: "read", patcherId: "my-pack" },
        { tool: "write", patcherId: "my-pack" },
      ],
      officialIds: new Set(["plugin-fs-tools"]),
      protectedOwners: new Set(["plugin-manager"]),
    };
    const reg = new ToolRegistry(undefined, plan);
    reg.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    reg.register(stubTool("write", "official"), { owner: "plugin-fs-tools" });
    reg.register(
      { ...stubTool("read", "patched"), inputSchema: { type: "not-a-json-schema-type" } },
      { owner: "my-pack" },
    );
    reg.register(stubTool("write", "patched"), { owner: "my-pack" });
    const outcomes = reg.verifyPatches();
    const byTool = new Map(outcomes.map((o) => [o.tool, o]));
    expect(byTool.get("read")?.status).toBe("failed");
    expect(byTool.get("write")?.status).toBe("applied");
    // write 落表的是补丁实现（execute 内容判别），read 是官方回放
    const write = reg.resolve("write");
    if (write === undefined) throw new Error("write 未落表");
    const writeResult = await (write.def.execute as () => Promise<{ content: string }>)();
    expect(writeResult.content).toBe("patched");
    const read = reg.resolve("read");
    if (read === undefined) throw new Error("read 未落表");
    const readResult = await (read.def.execute as () => Promise<{ content: string }>)();
    expect(readResult.content).toBe("official");
  });

  it("官方回放也炸（防御路）→ 合并 reason 如实告警，该名空缺不假成功", () => {
    const reg = new ToolRegistry(undefined, patchPlan);
    reg.register(
      { ...stubTool("read", "official-broken"), inputSchema: { type: "not-a-json-schema-type" } },
      { owner: "plugin-fs-tools" },
    );
    reg.register(
      { ...stubTool("read", "patched"), inputSchema: { type: "not-a-json-schema-type" } },
      { owner: "my-pack" },
    );
    const outcomes = reg.verifyPatches();
    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.reason).toContain("官方回放亦失败");
    expect(reg.resolve("read")).toBeUndefined(); // 两件都坏 = 如实空缺，不落任何一半成品
  });
});

describe("inventory（管理面读面，2026-12-22 插件详情页引擎段）", () => {
  it("普通注册带归属 → owner 在表；无归属 → owner 缺省；描述随定义在表；按名字码点序", () => {
    const reg = new ToolRegistry();
    reg.register(stubTool("zeta", "z"), { owner: "pack-b" });
    reg.register(stubTool("alpha", "a"));
    reg.register(stubTool("mid", "m"), { owner: "pack-a" });
    expect(reg.inventory()).toEqual([
      { name: "alpha", description: "alpha stub" },
      { name: "mid", owner: "pack-a", description: "mid stub" },
      { name: "zeta", owner: "pack-b", description: "zeta stub" },
    ]);
  });

  it("描述为空串 → 缺省不落键（行语法：无描述行单行，2026-12-23）", () => {
    const reg = new ToolRegistry();
    reg.register({
      name: "mute",
      description: "",
      inputSchema: { type: "object", properties: {} },
      execute: async () => ({ content: "" }),
    });
    expect(reg.inventory()).toEqual([{ name: "mute" }]);
  });

  it("applied 补丁落表 owner = 补丁包；failed 回放官方 owner = 官方件", () => {
    const applied = new ToolRegistry(undefined, patchPlan);
    applied.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    applied.register(stubTool("read", "patched"), { owner: "my-pack" });
    applied.verifyPatches();
    expect(applied.inventory()).toEqual([
      { name: "read", owner: "my-pack", description: "read stub" },
    ]);

    const replayed = new ToolRegistry(undefined, patchPlan);
    replayed.register(stubTool("read", "official"), { owner: "plugin-fs-tools" });
    replayed.verifyPatches(); // 补丁包没兑现 → failed + 回放官方
    expect(replayed.inventory()).toEqual([
      { name: "read", owner: "plugin-fs-tools", description: "read stub" },
    ]);
  });
});
