// 插件目录发现与引擎装载（批 C）：清单校验（§3 缺省救缺失/写错丢整段）、版本选择（pin/最高）、
// 确认门（fail-closed）、inject 预检、依赖表硬规矩（@henira/* 禁入）。

import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HookFeed } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import {
  compareVersions,
  loadEngineModule,
  loadShipModule,
  matchesEngineRange,
  preparePlugins,
  scanPlugins,
  withToolOwner,
} from "./discovery.js";

async function makeRoot(): Promise<string> {
  return fs.mkdtemp(path.join(tmpdir(), "henira-plugins-"));
}

/** npm 工程形状夹具（M7 / D-105 决定 1；D-112 批 2 一盘一份 flat）：入参保持旧
 *  plugin.json 字段形状（测试体零改动），助手负责映射——engines → npm engines.henira；
 *  engine/ui/patches 段 → `"henira"` 键；name/version/description 原样透传。
 *  目录 = `<root>/<id>/` 平铺（版本只住清单——旧两层形状随兼容砍除退役）。 */
async function writePlugin(
  root: string,
  id: string,
  version: string,
  manifest: Record<string, unknown>,
  files?: Record<string, string>,
): Promise<string> {
  const dir = path.join(root, id);
  await fs.mkdir(dir, { recursive: true });
  const { engines, engine, ui, patches, replaces, ...rest } = manifest;
  const pkg: Record<string, unknown> = {
    ...rest,
    version, // flat 形状：版本只住清单（装时必填与目录名一致性校验随形状退役）
  };
  if (engines !== undefined) pkg.engines = { henira: engines };
  if (engine !== undefined || ui !== undefined || patches !== undefined || replaces !== undefined) {
    pkg.henira = {
      ...(engine !== undefined ? { engine } : {}),
      ...(ui !== undefined ? { ui } : {}),
      ...(patches !== undefined ? { patches } : {}),
      ...(replaces !== undefined ? { replaces } : {}),
    };
  }
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(pkg), "utf8");
  for (const [rel, content] of Object.entries(files ?? {})) {
    const target = path.join(dir, rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
  return dir;
}

const ENGINE_SRC = `export const inject = ["tools"];
export default { name: "probe", start() { return { ok: true }; } };
`;

describe("compareVersions（版本目录名排序）", () => {
  it("数字段比较（1.10 > 1.9）；非数字退字典序", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("alpha", "beta")).toBeLessThan(0);
  });
});

describe("matchesEngineRange（engines 兼容门）", () => {
  it("缺省/星号 = 不设门；^0.1 前缀匹配；不匹配拒绝", () => {
    expect(matchesEngineRange(undefined, "0.0.0")).toBe(true);
    expect(matchesEngineRange("*", "9.9.9")).toBe(true);
    expect(matchesEngineRange("^0.1", "0.1.3")).toBe(true);
    expect(matchesEngineRange("^0.1", "0.2.0")).toBe(false);
    expect(matchesEngineRange("0.1.x", "0.1.0")).toBe(true);
  });
});

describe("scanPlugins（plugin.json 发现与校验）", () => {
  it("选最高合法版本；ui.entry 缺省 ui/main.js；坏清单跳过并告警", async () => {
    const root = await makeRoot();
    await writePlugin(root, "my-pack", "1.0.0", { name: "my-pack", version: "1.0.0" });
    await writePlugin(root, "my-pack", "1.2.0", {
      name: "my-pack",
      ui: { title: "测试件" },
    });
    await writePlugin(root, "bad-name", "1.0.0", { name: "other", version: "1.0.0" });
    await writePlugin(root, "bad-json", "1.0.0", { name: "bad-json" }, { "package.json": "{" });
    const out = await scanPlugins(root);
    const pack = out.plugins.find((p) => p.id === "my-pack");
    expect(pack?.version).toBe("1.2.0");
    expect(pack?.ui?.entry).toBe("ui/main.js");
    expect(out.plugins.some((p) => p.id === "bad-name")).toBe(false);
    expect(out.warnings.some((w) => w.includes("bad-name") && w.includes("name"))).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("版本钉退役（D-112）：旧形状多版本回落最高版本，settings version 字段不再消费", async () => {
    const root = await makeRoot();
    await writePlugin(root, "pack-a", "1.0.0", { name: "pack-a" });
    await writePlugin(root, "pack-a", "2.0.0", { name: "pack-a" });
    const out = await scanPlugins(root);
    expect(out.plugins[0]?.version).toBe("2.0.0"); // 无钉 = 最高版本当选
    await fs.rm(root, { recursive: true, force: true });
  });

  it("flat 新形状（D-112 一盘一份）：<id>/package.json 平铺单版本；旧形状同仓共存照读", async () => {
    const root = await makeRoot();
    // 新形状：plugins/flat-pack/package.json（无版本目录层）
    const flatDir = path.join(root, "flat-pack");
    await fs.mkdir(flatDir, { recursive: true });
    await fs.writeFile(
      path.join(flatDir, "package.json"),
      JSON.stringify({ name: "flat-pack", version: "3.1.4" }),
      "utf8",
    );
    // scoped 清单名等价（官方 npm 第二来源形状）：name = @henira/flat-scoped，目录 = flat-scoped
    const scopedDir = path.join(root, "flat-scoped");
    await fs.mkdir(scopedDir, { recursive: true });
    await fs.writeFile(
      path.join(scopedDir, "package.json"),
      JSON.stringify({ name: "@henira/flat-scoped", version: "1.0.0" }),
      "utf8",
    );
    // 旧形状存量照常可读
    await writePlugin(root, "pack-v", "1.0.0", { name: "pack-v" });
    const out = await scanPlugins(root);
    expect(out.plugins.find((p) => p.id === "flat-pack")?.version).toBe("3.1.4");
    expect(out.plugins.find((p) => p.id === "flat-scoped")?.version).toBe("1.0.0");
    expect(out.versions["flat-pack"]).toEqual(["3.1.4"]);
    expect(out.versions["pack-v"]).toEqual(["1.0.0"]);
    // 装配读面同样认得（双形状同仓）
    const prepared = await preparePlugins({
      pluginRoot: root,
      engineAlias: {},
      hostVersion: "0.4.0",
    });
    expect(prepared.states.find((state) => state.id === "flat-pack")?.version).toBe("3.1.4");
    await fs.rm(root, { recursive: true, force: true });
  });

  it("旧形状兼容砍除（D-112 批 2）：两层 <id>/<version>/ 不再被扫描（静默失明）；flat 单版本列表", async () => {
    const root = await makeRoot();
    // 旧形状存量（多版本两层）——砍兼容后与不存在等价（用户裁定测试件舍弃、官方件
    // 批 2 首启拉件重拉回 flat）。手工造两层（writePlugin 已 flat 化）
    const legacyDir = path.join(root, "legacy-pack", "1.0.0");
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(
      path.join(legacyDir, "package.json"),
      JSON.stringify({ name: "legacy-pack", version: "1.0.0" }),
      "utf8",
    );
    // flat 正件照常
    await writePlugin(root, "flat-pack", "2.0.0", { name: "flat-pack" });
    const out = await scanPlugins(root);
    expect(out.plugins.map((p) => p.id)).toEqual(["flat-pack"]);
    expect(out.plugins[0]?.version).toBe("2.0.0");
    expect(out.versions["flat-pack"]).toEqual(["2.0.0"]); // flat 单版本
    expect(out.versions["legacy-pack"]).toBeUndefined(); // 旧形状不识别
    // 装配状态同源（快照 versions 面单版本）
    const prepared = await preparePlugins({
      pluginRoot: root,
      engineAlias: {},
      hostVersion: "0.1.0",
    });
    expect(prepared.states.find((state) => state.id === "flat-pack")?.versions).toEqual(["2.0.0"]);
    expect(prepared.states.some((state) => state.id === "legacy-pack")).toBe(false);
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("loadEngineModule（jiti 装载 + 硬规矩）", () => {
  it("装载 definition 与模块级 inject；依赖表含 @henira/* → 拒绝", async () => {
    const root = await makeRoot();
    const v = await writePlugin(
      root,
      "probe-pack",
      "1.0.0",
      { name: "probe-pack", engine: { entry: "engine/main.js" } },
      { "engine/main.js": ENGINE_SRC },
    );
    const loaded = await loadEngineModule({
      versionDir: v,
      entry: "engine/main.js",
      alias: {},
    });
    expect(loaded.error).toBeUndefined();
    expect(loaded.inject).toEqual(["tools"]);
    expect((loaded.definition as { name?: string }).name).toBe("probe");

    const bad = await writePlugin(
      root,
      "forbidden-pack",
      "1.0.0",
      { name: "forbidden-pack", engine: {} },
      {
        "engine/main.js": ENGINE_SRC,
        "engine/package.json": JSON.stringify({
          dependencies: { "@henira/kernel": "workspace:*" },
        }),
      },
    );
    const rejected = await loadEngineModule({
      versionDir: bad,
      entry: "engine/main.js",
      alias: {},
    });
    expect(rejected.error).toContain("@henira/kernel");
    await fs.rm(root, { recursive: true, force: true });
  });

  it("官方盘上形状（D-112 批 2 外圈搬家）：engine/main.js → dist 工厂 → dist 再 import @henira/*（alias 二级传递承重锁）", async () => {
    const root = await makeRoot();
    // npm pack 产物形状（官方外圈包同款）：清单带 henira.engine 段 + engine/main.js 工厂
    // 直构 + dist/ 库产物（内部 import "@henira/protocol"——npm 纯拷贝模型下盘上无
    // node_modules，依赖解析全靠宿主 engineAlias 传递到间接 import）
    const distSrc = [
      'import * as protocol from "@henira/protocol";',
      "export function makePlugin() {",
      "  return {",
      '    name: "shipped-pack",',
      "    inject: [],",
      "    protocolLoaded: Object.keys(protocol).length > 0,",
      "    start() {},",
      "  };",
      "}",
    ].join("\n");
    const mainSrc = [
      'import { makePlugin } from "../dist/index.js";',
      "export default makePlugin();",
    ].join("\n");
    const v = await writePlugin(
      root,
      "plugin-shipped-pack",
      "1.0.0",
      { name: "@henira/plugin-shipped-pack", engine: { entry: "engine/main.js" } },
      { "engine/main.js": mainSrc, "dist/index.js": distSrc },
    );
    // 宿主 alias 构造（server/sdk 提交 B 同款形状）：@henira/* → 仓内唯一实例 dist
    // （本文件住 packages/config-loader/src/ —— 上两级 = packages/）
    const alias = {
      "@henira/protocol": fileURLToPath(new URL("../../protocol/dist/index.js", import.meta.url)),
      "@henira/kernel": fileURLToPath(new URL("../../kernel/dist/index.js", import.meta.url)),
    };
    const loaded = await loadEngineModule({
      versionDir: v,
      entry: "engine/main.js",
      alias,
    });
    expect(loaded.error).toBeUndefined();
    const def = loaded.definition as { name?: string; protocolLoaded?: boolean };
    expect(def.name).toBe("shipped-pack");
    // 承重断言：engine/main.js → dist 的**间接** import 也吃到 alias——官方包盘上
    // 依赖解析的唯一通道（纯拷贝模型无 node_modules）
    expect(def.protocolLoaded).toBe(true);
    // scoped 清单名等价（pluginNameMatchesId）：@henira/<id> 包的 id = 剥 scope
    const scan = await scanPlugins(root);
    expect(scan.plugins.map((p) => p.id)).toEqual(["plugin-shipped-pack"]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("mcp 子路径 alias（批 2 审查 P1 修复锁）：官方包 dist 子路径 import 只能走显式子路径键（真包真 jiti）", async () => {
    // jiti alias 对「键/子路径」是值+子路径纯字符串拼接——裸名键值是入口文件路径时拼出
    // <file>/stdio 必炸；官方件每个子路径 import 必须显式入键。真 mcp 包 dist 拷两份进
    // tmp（npm 纯拷贝同构：tmp 上溯无 node_modules）走 loadShipModule 真通道；正反两份
    // 各用独立目录——shipModuleCache 键 = entryPath 不含 alias，共用会串缓存。
    const repoDist = fileURLToPath(new URL("../../../plugins/mcp/dist", import.meta.url));
    const req = createRequire(new URL("../../server/package.json", import.meta.url).href);
    // 反向锁基座：裸名键（值 = 入口文件路径）——生产无子路径键时的必炸形状
    const bare = {
      "@henira/kernel": fileURLToPath(new URL("../../kernel/dist/index.js", import.meta.url)),
      "@henira/protocol": fileURLToPath(new URL("../../protocol/dist/index.js", import.meta.url)),
      "@modelcontextprotocol/client": req.resolve("@modelcontextprotocol/client"),
    };
    const alias = {
      ...bare,
      "@modelcontextprotocol/client/stdio": req.resolve("@modelcontextprotocol/client/stdio"),
    };
    const roots = [
      await fs.mkdtemp(path.join(tmpdir(), "henira-mcp-subpath-")),
      await fs.mkdtemp(path.join(tmpdir(), "henira-mcp-subpath-")),
    ];
    for (const dir of roots) await fs.cp(repoDist, path.join(dir, "dist"), { recursive: true });
    let negative = "";
    try {
      await loadShipModule(path.join(roots[0]!, "dist", "index.js"), bare);
    } catch (err) {
      negative = err instanceof Error ? err.message : String(err);
    }
    expect(negative).toContain("stdio");
    // 正向：子路径键在场 = 官方 mcp 包盘上装载走通（工厂导出可取——宿主分派消费面）
    const mod = (await loadShipModule(path.join(roots[1]!, "dist", "index.js"), alias)) as {
      mcpPlugin?: unknown;
    };
    expect(typeof mod.mcpPlugin).toBe("function");
    await fs.rm(roots[0]!, { recursive: true, force: true });
    await fs.rm(roots[1]!, { recursive: true, force: true });
  });
});

describe("preparePlugins（装配前置：确认门 / 兼容门 / inject 预检 / enabled）", () => {
  it("engine 件未确认 → awaiting-confirm；确认后 loaded 且有 definition", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "probe-pack",
      "1.0.0",
      { name: "probe-pack", engine: {} },
      { "engine/main.js": ENGINE_SRC },
    );
    const pending = await preparePlugins({
      pluginRoot: root,
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    expect(pending.states[0]?.state).toBe("awaiting-confirm");
    expect(pending.states[0]?.source).toBe("managed"); // 目录件来源（R189）
    expect(pending.definitions).toHaveLength(0);

    const confirmed = await preparePlugins({
      pluginRoot: root,
      settings: { plugins: { "probe-pack": { confirmedVersion: "1.0.0" } } },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    expect(confirmed.states[0]?.state).toBe("loaded");
    expect(confirmed.definitions).toHaveLength(1);
    expect(confirmed.definitions[0]?.inject).toEqual(["tools"]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("enabled:false → disabled 不装载；engines 不匹配 → failed；inject 缺提供者 → failed", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "off-pack",
      "1.0.0",
      { name: "off-pack", engine: {} },
      { "engine/main.js": ENGINE_SRC },
    );
    await writePlugin(
      root,
      "old-pack",
      "1.0.0",
      { name: "old-pack", engines: "^9.9", engine: {} },
      { "engine/main.js": ENGINE_SRC },
    );
    await writePlugin(
      root,
      "needy-pack",
      "1.0.0",
      { name: "needy-pack", engine: {} },
      {
        "engine/main.js": `export const inject = ["ghost-service"];
export default { name: "needy", start() { return {}; } };
`,
      },
    );
    const settings = {
      plugins: {
        "off-pack": { enabled: false, confirmedVersion: "1.0.0" },
        "old-pack": { confirmedVersion: "1.0.0" },
        "needy-pack": { confirmedVersion: "1.0.0" },
      },
    };
    const out = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("off-pack")?.state).toBe("disabled");
    expect(byId.get("old-pack")?.state).toBe("failed");
    expect(byId.get("old-pack")?.reason).toContain("版本不兼容");
    expect(byId.get("needy-pack")?.state).toBe("failed");
    expect(byId.get("needy-pack")?.reason).toContain("ghost-service");
    expect(out.definitions).toHaveLength(0);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("纯内容件（无 engine/ui）→ loaded 不占引擎定义", async () => {
    const root = await makeRoot();
    await writePlugin(root, "content-pack", "1.0.0", { name: "content-pack" });
    const out = await preparePlugins({ pluginRoot: root, engineAlias: {}, hostVersion: "0.0.0" });
    expect(out.states[0]?.forms).toEqual(["content"]);
    expect(out.states[0]?.state).toBe("loaded");
    expect(out.definitions).toHaveLength(0);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("同官方 id 拒装缩壳后只对内圈（D-112 批 2）：内圈影子 failed；外圈影子照常装载（装同 id = 换装一盘一份）", async () => {
    const root = await makeRoot();
    // 内圈影子（保留字拒装语义的缩壳存续——plugin-manager 是「换」的机器本身）
    await writePlugin(
      root,
      "plugin-manager",
      "1.0.0",
      { name: "plugin-manager", engine: {} },
      {
        "engine/main.js": `export default { name: "manager", start() { return { shadow: true }; } };\n`,
      },
    );
    // 外圈影子（D-112 缩壳放行：外圈官方 id 不再保留——npm 拉 @henira/plugin-todo 落盘
    // 就是合法盘上件，第三方同 id = 普通换装冲突语义，不触发影子拒装）
    await writePlugin(
      root,
      "plugin-todo",
      "1.0.0",
      { name: "plugin-todo", engine: {} },
      {
        "engine/main.js": `export default { name: "todo", start() { return { shadow: true }; } };\n`,
      },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: {
          "plugin-manager": { confirmedVersion: "1.0.0" },
          "plugin-todo": { confirmedVersion: "1.0.0" },
        },
      },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("plugin-manager")?.state).toBe("failed");
    expect(byId.get("plugin-manager")?.reason).toContain("同 id 撞官方插件");
    expect(byId.get("plugin-todo")?.state).toBe("loaded"); // 缩壳放行锁（D-112 批 2）
    expect(out.definitions.map((d) => d.id)).toEqual(["plugin-todo"]);
    expect(out.warnings.some((w) => w.includes("plugin-manager") && w.includes("撞官方"))).toBe(
      true,
    );
    await fs.rm(root, { recursive: true, force: true });
  });
});

// ── 行级覆盖（M8 / D-106）：声明解析 + 补丁解析 + 归因包装 ─────────────────────────────

describe("henira.patches 清单解析（M8 / D-106 决定 1）", () => {
  it("tool/service 归一收集；坏项丢弃不挡整包（同时声明/缺名/非对象/非数组各一）", async () => {
    const root = await makeRoot();
    await writePlugin(root, "patch-pack", "1.0.0", {
      name: "patch-pack",
      patches: [
        { tool: "read" },
        { service: "goal" },
        { tool: "read", service: "goal" }, // 双声明 → 丢
        { tool: "" }, // 空名 → 丢
        "not-an-object", // 非对象 → 丢
      ],
    });
    await writePlugin(root, "bad-patches", "1.0.0", {
      name: "bad-patches",
      patches: "nope",
    });
    const out = await scanPlugins(root);
    const pack = out.plugins.find((p) => p.id === "patch-pack");
    expect(pack?.patches).toEqual([
      { kind: "tool", name: "read" },
      { kind: "service", name: "goal" },
    ]);
    expect(out.warnings.some((w) => w.includes("同时声明"))).toBe(true);
    expect(out.warnings.some((w) => w.includes("不是对象"))).toBe(true);
    expect(out.plugins.find((p) => p.id === "bad-patches")?.patches).toBeUndefined();
    expect(out.warnings.some((w) => w.includes("bad-patches") && w.includes("不是数组"))).toBe(
      true,
    );
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("preparePlugins 行级覆盖解析（M8 / D-106 决定 2+3）", () => {
  const OFFICIAL_SLOTS = new Set(["goal", "web", "subagents"]);

  it("工具盖 → 计划 pending；服务盖四路：applied / refused（内圈）/ inert（官方无此槽）/ failed（声明未兑现）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "patch-tool",
      "1.0.0",
      { name: "patch-tool", engine: {}, patches: [{ tool: "read" }] },
      {
        "engine/main.js": `export const inject = ["tools"];
export default { name: "patch-tool", start() { return {}; } };
`,
      },
    );
    await writePlugin(
      root,
      "patch-goal",
      "1.0.0",
      { name: "patch-goal", engine: {}, patches: [{ service: "goal" }] },
      {
        "engine/main.js": `export const inject = ["session"];
export default { name: "goal", start() { return {}; } };
`,
      },
    );
    await writePlugin(
      root,
      "patch-core",
      "1.0.0",
      { name: "patch-core", engine: {}, patches: [{ service: "tools" }] },
      {
        "engine/main.js": `export default { name: "tools", start() { return {}; } };
`,
      },
    );
    await writePlugin(
      root,
      "patch-ghost",
      "1.0.0",
      { name: "patch-ghost", engine: {}, patches: [{ service: "ghost-slot" }] },
      {
        "engine/main.js": `export default { name: "ghost-slot", start() { return {}; } };
`,
      },
    );
    await writePlugin(
      root,
      "patch-liar",
      "1.0.0",
      { name: "patch-liar", engine: {}, patches: [{ service: "web" }] },
      {
        "engine/main.js": `export default { name: "other-name", start() { return {}; } };
`,
      },
    );
    const settings = {
      plugins: Object.fromEntries(
        ["patch-tool", "patch-goal", "patch-core", "patch-ghost", "patch-liar"].map((id) => [
          id,
          { confirmedVersion: "1.0.0" },
        ]),
      ),
    };
    const out = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: {},
      hostVersion: "0.0.0",
      officialSlots: OFFICIAL_SLOTS,
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("patch-tool")?.patches).toEqual([
      { kind: "tool", name: "read", status: "pending" },
    ]);
    expect(byId.get("patch-goal")?.patches).toEqual([
      { kind: "service", name: "goal", status: "applied" },
    ]);
    // 心脏过闸（D-109 决定 5）：CORE_SLOTS 不再拒盖——applied + core 标记（确认卡点名用）
    expect(byId.get("patch-core")?.patches?.[0]?.status).toBe("applied");
    expect(byId.get("patch-core")?.patches?.[0]?.core).toBe(true);
    expect(byId.get("patch-ghost")?.patches?.[0]?.status).toBe("inert");
    expect(byId.get("patch-liar")?.patches?.[0]?.status).toBe("failed");
    expect(byId.get("patch-liar")?.patches?.[0]?.reason).toContain("声明未兑现");
    expect(out.patches?.serviceSubstitutions).toEqual([
      { slot: "tools", patcherId: "patch-core" },
      { slot: "goal", patcherId: "patch-goal" },
    ]);
    expect(out.patches?.toolPatches).toEqual([{ tool: "read", patcherId: "patch-tool" }]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("两家争盖同一点 → 第二家整包 failed 剔出装载（D-106 决定 3）", async () => {
    const root = await makeRoot();
    for (const id of ["first-pack", "second-pack"]) {
      await writePlugin(
        root,
        id,
        "1.0.0",
        { name: id, engine: {}, patches: [{ service: "goal" }] },
        {
          "engine/main.js": `export default { name: "goal", start() { return {}; } };
`,
        },
      );
    }
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: {
          "first-pack": { confirmedVersion: "1.0.0" },
          "second-pack": { confirmedVersion: "1.0.0" },
        },
      },
      engineAlias: {},
      hostVersion: "0.0.0",
      officialSlots: OFFICIAL_SLOTS,
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("first-pack")?.state).toBe("loaded");
    expect(byId.get("second-pack")?.state).toBe("failed");
    expect(byId.get("second-pack")?.reason).toContain("已被 first-pack 盖");
    // 第二家不进装配（discovery.plugins 按 id 字典序 → first-pack 先到）
    expect(out.definitions.some((d) => d.id === "second-pack")).toBe(false);
    expect(out.patches?.serviceSubstitutions).toEqual([{ slot: "goal", patcherId: "first-pack" }]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("停用件补丁整体 inert（官方照供）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "off-patch",
      "1.0.0",
      { name: "off-patch", engine: {}, patches: [{ tool: "read" }] },
      {
        "engine/main.js": `export const inject = ["tools"];
export default { name: "off-patch", start() { return {}; } };
`,
      },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: { plugins: { "off-patch": { enabled: false, confirmedVersion: "1.0.0" } } },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    expect(out.states[0]?.patches?.[0]?.status).toBe("inert");
    expect(out.patches).toBeUndefined();
    await fs.rm(root, { recursive: true, force: true });
  });

  // 2026-12-22 落码审查 P2：整包拒装必须回收本包已入表条目——悬挂换位 = 官方退位而
  // 补丁包缺席，槽位运行期空缺连坐注入方。可达形状 = 工具声明撞别家（服务第二条先死于
  // 「声明未兑现」检查，单引擎包撞不开服务争盖），回收面同时盖服务换位与工具计划
  it("一家多声明包第二条撞工具名 → 整包 failed 且早前换位条目回收（官方照供）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "first-pack",
      "1.0.0",
      { name: "first-pack", engine: {}, patches: [{ tool: "write" }] },
      {
        "engine/main.js": `export const inject = ["tools"];
export default { name: "first-pack", start() { return {}; } };
`,
      },
    );
    await writePlugin(
      root,
      "multi-pack",
      "1.0.0",
      { name: "multi-pack", engine: {}, patches: [{ service: "goal" }, { tool: "write" }] },
      { "engine/main.js": `export default { name: "goal", start() { return {}; } };\n` },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: {
          "first-pack": { confirmedVersion: "1.0.0" },
          "multi-pack": { confirmedVersion: "1.0.0" },
        },
      },
      engineAlias: {},
      hostVersion: "0.0.0",
      officialSlots: new Set(["goal"]),
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("multi-pack")?.state).toBe("failed");
    expect(byId.get("multi-pack")?.reason).toContain("已被 first-pack 盖");
    // 换位表空（multi-pack 的 goal 条目已回收）；工具计划只剩 first-pack
    expect(out.patches?.serviceSubstitutions).toEqual([]);
    expect(out.patches?.toolPatches).toEqual([{ tool: "write", patcherId: "first-pack" }]);
    // 早前 applied 的 info 同步转 failed（读面不再挂「failed 但补丁已生效」矛盾态）
    const infos = byId.get("multi-pack")?.patches ?? [];
    expect(infos.every((info) => info.status === "failed")).toBe(true);
    // multi-pack 不进装配；first-pack 照常供货
    expect(out.definitions.some((d) => d.id === "multi-pack")).toBe(false);
    expect(out.definitions.some((d) => d.id === "first-pack")).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("两家争盖同一名工具 → 第二家整包 failed 剔出装载（工具盖与服务盖同规，D-106 决定 3）", async () => {
    const root = await makeRoot();
    for (const id of ["first-pack", "second-pack"]) {
      await writePlugin(
        root,
        id,
        "1.0.0",
        { name: id, engine: {}, patches: [{ tool: "read" }] },
        {
          "engine/main.js": `export const inject = ["tools"];
export default { name: "tool-pack", start() { return {}; } };
`,
        },
      );
    }
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: {
          "first-pack": { confirmedVersion: "1.0.0" },
          "second-pack": { confirmedVersion: "1.0.0" },
        },
      },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("first-pack")?.state).toBe("loaded");
    expect(byId.get("second-pack")?.state).toBe("failed");
    expect(byId.get("second-pack")?.reason).toContain("已被 first-pack 盖");
    // 双挂起计划只剩 first-pack 的条目——second-pack 不再以「第三方撞名」坠机收场
    expect(out.patches?.toolPatches).toEqual([{ tool: "read", patcherId: "first-pack" }]);
    expect(out.definitions.some((d) => d.id === "second-pack")).toBe(false);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("withToolOwner 归因：经 ctx 取 tools 的 register 自带 owner；同件多次 get 共享同一代理", async () => {
    const captured: Array<{ def: unknown; attribution: unknown }> = [];
    const fakeTools = {
      register: (def: unknown, attribution?: unknown) => {
        captured.push({ def, attribution });
        return () => {};
      },
    };
    const makeCtx = (): unknown => ({
      get: (slot: string) => (slot === "tools" ? fakeTools : undefined),
      events: {},
      effect: () => () => {},
    });
    const def = withToolOwner("my-pack", {
      start: (ctx: { get: (slot: string) => typeof fakeTools }) => {
        const tools = ctx.get("tools");
        tools.register({ name: "read" });
        const again = ctx.get("tools");
        expect(again).toBe(tools); // 归属代理按 ctx 实例缓存（身份稳定）
        tools.register({ name: "write" });
      },
    });
    (def as { start: (ctx: unknown) => void }).start(makeCtx());
    expect(captured).toHaveLength(2);
    for (const call of captured) {
      expect(call.attribution).toEqual({ owner: "my-pack" });
    }
    // 其他槽位原样透传（不带归属）
    let ghostPassed = false;
    const ghostDef = withToolOwner("my-pack", {
      start: (ctx: { get: (slot: string) => unknown }) => {
        ghostPassed = ctx.get("ghost-slot") === "raw";
      },
    });
    (ghostDef as { start: (ctx: unknown) => void }).start({
      get: (slot: string) => (slot === "ghost-slot" ? "raw" : undefined),
      events: {},
      effect: () => () => {},
    });
    expect(ghostPassed).toBe(true);
  });
});

describe("mcp 槽扫描（D-064：校验 / 指纹确认门 / D-032 去重）", () => {
  const ALIAS = {
    "@henira/kernel": "/dev/null/kernel.js",
    "@henira/protocol": "/dev/null/protocol.js",
  };
  const SETTINGS_BASE = {
    plugins: {} as Record<
      string,
      { enabled?: boolean; confirmedVersion?: string; mcpFingerprint?: string }
    >,
  };

  it("stdio / remote 解析：target 串与 mcpServers；坏 JSON / 双缺 / sse 跳过 + 告警", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "mcp-pack",
      "1.0.0",
      { name: "mcp-pack", version: "1.0.0" },
      {
        "mcp/echo.json": JSON.stringify({
          command: "node",
          args: ["server.js"],
          env: { A: "b" },
          description: "回显",
        }),
        "mcp/remote.json": JSON.stringify({
          url: "https://mcp.example/rpc",
          headers: { Authorization: "x" },
        }),
        // 空串描述 = 无描述（行语法：缺省不落键，行单行）
        "mcp/mute.json": JSON.stringify({ command: "node", args: ["m.js"], description: "" }),
        "mcp/broken.json": "{",
        "mcp/empty.json": JSON.stringify({ env: {} }),
        "mcp/sse.json": JSON.stringify({ url: "https://old.example/sse", type: "sse" }),
      },
    );
    // 先探测指纹（未确认 = 只进读面），写入 mcpFingerprint 后声明才放出（D-030 fail-closed）
    const probe = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(probe.mcpServers).toEqual([]);
    const settings = {
      plugins: { "mcp-pack": { mcpFingerprint: probe.states[0]?.mcpFingerprint ?? "" } },
    };
    const result = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(result.mcpServers.map((s) => s.server).sort()).toEqual(["echo", "mute", "remote"]);
    const echo = result.mcpServers.find((s) => s.server === "echo");
    expect(echo?.kind).toBe("stdio");
    expect(echo?.command).toBe("node");
    expect(echo?.env).toEqual({ A: "b" });
    const remote = result.mcpServers.find((s) => s.server === "remote");
    expect(remote?.kind).toBe("remote");
    expect(remote?.url).toBe("https://mcp.example/rpc");
    const state = result.states.find((p) => p.id === "mcp-pack");
    expect(state?.mcp?.map((m) => m.name).sort()).toEqual(["echo", "mute", "remote"]);
    // description（2026-12-23 行语法第二行数据源）：写了落键、空串/未写缺省不落键
    expect(state?.mcp?.find((m) => m.name === "echo")?.description).toBe("回显");
    expect(state?.mcp?.find((m) => m.name === "mute")).not.toHaveProperty("description");
    expect(state?.mcp?.find((m) => m.name === "remote")).not.toHaveProperty("description");
    expect(result.warnings.some((w) => w.includes("broken"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("empty"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("sse"))).toBe(true);
  });

  it("指纹确认门：未确认不进 mcpServers；写入 mcpFingerprint 后放出；内容变化指纹即变", async () => {
    const root = await makeRoot();
    const versionDir = await writePlugin(
      root,
      "gate-pack",
      "1.0.0",
      { name: "gate-pack", version: "1.0.0" },
      {
        "mcp/echo.json": JSON.stringify({ command: "node", args: ["a.js"] }),
      },
    );
    const first = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(first.mcpServers).toEqual([]);
    const fingerprint = first.states[0]?.mcpFingerprint ?? "";
    expect(fingerprint).toMatch(/^[0-9a-f]{40}$/);

    const settings = structuredClone(SETTINGS_BASE);
    settings.plugins["gate-pack"] = { mcpFingerprint: fingerprint };
    const confirmed = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(confirmed.mcpServers.map((s) => s.server)).toEqual(["echo"]);
    expect(confirmed.states[0]?.mcp?.[0]?.confirmed).toBe(true);

    // 内容变化（版本级不可变纪律下是"新声明"）→ 指纹变 → 回到待确认
    await fs.writeFile(
      path.join(versionDir, "mcp", "echo.json"),
      JSON.stringify({ command: "node", args: ["b.js"] }),
      "utf8",
    );
    const changed = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(changed.mcpServers).toEqual([]);
    expect(changed.states[0]?.mcp?.[0]?.confirmed).toBe(false);
  });

  it("disabled 插件的 mcp server 不放出；enabled 且引擎语义通过才连（awaiting-confirm 连坐）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "off-pack",
      "1.0.0",
      { name: "off-pack", version: "1.0.0" },
      {
        "mcp/a.json": JSON.stringify({ command: "node" }),
      },
    );
    await writePlugin(
      root,
      "engine-mcp",
      "1.0.0",
      { name: "engine-mcp", version: "1.0.0", engine: {} },
      {
        "engine/main.js": ENGINE_SRC,
        "mcp/b.json": JSON.stringify({ command: "node" }),
      },
    );
    const settings = structuredClone(SETTINGS_BASE);
    settings.plugins["off-pack"] = { enabled: false };
    settings.plugins["engine-mcp"] = { confirmedVersion: "1.0.0" };
    // off-pack 关掉、engine-mcp 引擎已确认但 mcp 未确认
    const off = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(off.mcpServers).toEqual([]);
    // engine-mcp 补 mcp 指纹（两把确认各自独立）
    const fpOff = (
      await preparePlugins({ pluginRoot: root, engineAlias: ALIAS, hostVersion: "0.1.0" })
    ).states.find((p) => p.id === "engine-mcp")?.mcpFingerprint;
    settings.plugins["engine-mcp"].mcpFingerprint = fpOff;
    const both = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(both.mcpServers.map((s) => `${s.pluginId}/${s.server}`)).toEqual(["engine-mcp/b"]);
    // 引擎回 awaiting（撤确认）→ mcp 连坐不连
    delete settings.plugins["engine-mcp"].confirmedVersion;
    const revoked = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(revoked.mcpServers).toEqual([]);
    expect(revoked.states.find((p) => p.id === "engine-mcp")?.state).toBe("awaiting-confirm");
  });

  it("D-032 跨插件同名 server：id 字典序赢 + 告警", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "aaa-pack",
      "1.0.0",
      { name: "aaa-pack", version: "1.0.0" },
      {
        "mcp/weather.json": JSON.stringify({ command: "node", args: ["aaa.js"] }),
      },
    );
    await writePlugin(
      root,
      "bbb-pack",
      "1.0.0",
      { name: "bbb-pack", version: "1.0.0" },
      {
        "mcp/weather.json": JSON.stringify({ url: "https://bbb.example" }),
      },
    );
    const settings = structuredClone(SETTINGS_BASE);
    settings.plugins["aaa-pack"] = { mcpFingerprint: "x" };
    settings.plugins["bbb-pack"] = { mcpFingerprint: "y" };
    void settings;
    // 先拿真指纹再确认
    const probe = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    const fp = (id: string): string => probe.states.find((p) => p.id === id)?.mcpFingerprint ?? "";
    settings.plugins["aaa-pack"].mcpFingerprint = fp("aaa-pack");
    settings.plugins["bbb-pack"].mcpFingerprint = fp("bbb-pack");
    const result = await preparePlugins({
      pluginRoot: root,
      settings,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    expect(result.mcpServers.map((s) => `${s.pluginId}/${s.server}`)).toEqual(["aaa-pack/weather"]);
    expect(result.warnings.some((w) => w.includes("已被其他插件占用"))).toBe(true);
  });
});

describe("hooks 槽装载（hooks.md §2 校验矩阵，hooks 批 2026-12-17）", () => {
  const ALIAS = {
    "@henira/kernel": "/dev/null/kernel.js",
    "@henira/protocol": "/dev/null/protocol.js",
  };

  async function prepareWithHooks(
    files: Record<string, string>,
    overrides?: { hooksFingerprint?: string },
  ): Promise<{
    infos: Record<string, unknown[] | undefined>;
    feeds: HookFeed[];
    warnings: string[];
    fingerprint: string | undefined;
  }> {
    const root = await makeRoot();
    await writePlugin(root, "hook-pack", "1.0.0", { name: "hook-pack", version: "1.0.0" }, files);
    // 首扫取指纹（确认闸 2026-12-22）——缺省以确认态复扫，既有形状用例保持「已确认馈送」口径
    const first = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    const fingerprint = first.states.find((p) => p.id === "hook-pack")?.hooksFingerprint;
    const result = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
      settings: {
        plugins: {
          "hook-pack":
            overrides !== undefined
              ? { hooksFingerprint: overrides.hooksFingerprint }
              : { hooksFingerprint: fingerprint },
        },
      },
    });
    const state = result.states.find((p) => p.id === "hook-pack");
    return {
      infos: { "hook-pack": state?.hooks },
      feeds: result.hooks,
      warnings: result.warnings,
      fingerprint,
    };
  }

  it("扁平单钩子：合法条目进摘要与馈送（含 matcher/type/statusMessage）", async () => {
    const { infos, feeds } = await prepareWithHooks({
      "hooks/pre.json": JSON.stringify({
        event: "PreToolUse",
        matcher: "Bash|Write",
        type: "shell",
        command: "guard.js",
        statusMessage: "守卫",
      }),
    });
    expect(infos["hook-pack"]).toEqual([
      {
        event: "PreToolUse",
        matcher: "Bash|Write",
        type: "shell",
        command: "guard.js",
        statusMessage: "守卫",
        confirmed: true,
      },
    ]);
    expect(feeds).toEqual([
      {
        pluginId: "hook-pack",
        pluginRoot: expect.stringContaining("hook-pack"),
        hooks: [
          {
            event: "PreToolUse",
            matcher: "Bash|Write",
            type: "shell",
            command: "guard.js",
            statusMessage: "守卫",
          },
        ],
      },
    ]);
  });

  it("聚合包裹形状归一：matcher 逐条继承、多 hooks 拆条、command↔shell 同义", async () => {
    const { feeds } = await prepareWithHooks({
      "hooks/agg.json": JSON.stringify({
        hooks: {
          PostToolUse: [
            {
              matcher: "Edit",
              hooks: [
                { type: "command", command: "a.sh" },
                { type: "shell", command: "b.sh", timeout: 30 },
              ],
            },
          ],
        },
      }),
    });
    expect(feeds[0]?.hooks).toEqual([
      { event: "PostToolUse", matcher: "Edit", type: "shell", command: "a.sh" },
      { event: "PostToolUse", matcher: "Edit", type: "shell", command: "b.sh", timeout: 30 },
    ]);
  });

  it("聚合裸事件表形状收；白名单外事件跳过 + 告警", async () => {
    const { feeds, warnings } = await prepareWithHooks({
      "hooks/bare.json": JSON.stringify({
        SessionStart: [{ hooks: [{ type: "command", command: "s.sh" }] }],
        Notification: [{ hooks: [{ type: "command", command: "n.sh" }] }],
      }),
    });
    expect(feeds[0]?.hooks.map((h) => (h as { event: string }).event)).toEqual(["SessionStart"]);
    expect(warnings.some((w) => w.includes("Notification") && w.includes("白名单"))).toBe(true);
  });

  it("坏 matcher → 拒整份文件（同文件合法条目一并撤回）+ 告警；其余文件照常", async () => {
    const { feeds, warnings } = await prepareWithHooks({
      "hooks/bad-matcher.json": JSON.stringify({
        event: "PreToolUse",
        matcher: "(",
        type: "shell",
        command: "a.sh",
      }),
      "hooks/good.json": JSON.stringify({
        event: "PreToolUse",
        type: "shell",
        command: "b.sh",
      }),
    });
    expect(feeds[0]?.hooks.map((h) => (h as { command: string }).command)).toEqual(["b.sh"]);
    expect(warnings.some((w) => w.includes("非法 matcher 正则"))).toBe(true);
  });

  it("逐条校验：非 command 类型 / 空 command / 非正数 timeout / 坏 JSON → 跳过 + 告警", async () => {
    const { feeds, warnings } = await prepareWithHooks({
      "hooks/mixed.json": JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              hooks: [
                { type: "prompt", command: "p" },
                { type: "shell", command: "" },
                { type: "shell", command: "t", timeout: -5 },
                { type: "shell", command: "ok.sh", timeout: 10 },
              ],
            },
          ],
        },
      }),
      "hooks/broken.json": "{ nope",
    });
    expect(feeds[0]?.hooks.map((h) => (h as { command: string }).command)).toEqual(["ok.sh"]);
    expect(warnings.some((w) => w.includes("不支持"))).toBe(true);
    expect(warnings.some((w) => w.includes("command 缺失"))).toBe(true);
    expect(warnings.some((w) => w.includes("timeout 必须是正数"))).toBe(true);
    expect(warnings.some((w) => w.includes("JSON 损坏"))).toBe(true);
  });

  it("确认闸（2026-12-22 审查批，D-064 同形）：未确认 = 明示照列 confirmed:false、馈送空；确认后馈送；内容变更指纹失配重闸", async () => {
    const files = {
      "hooks/pre.json": JSON.stringify({
        event: "UserPromptSubmit",
        type: "shell",
        command: "bell.sh",
      }),
    };
    // 未确认（settings 无该包条目）：明示可见但不馈送
    const root = await makeRoot();
    await writePlugin(root, "hook-pack", "1.0.0", { name: "hook-pack", version: "1.0.0" }, files);
    const first = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    const state = first.states.find((p) => p.id === "hook-pack");
    expect(state?.hooks?.[0]).toMatchObject({ command: "bell.sh", confirmed: false });
    expect(state?.hooksFingerprint).toBeDefined();
    expect(first.hooks).toEqual([]); // 馈送空——钩子永不执行
    // 确认（写回指纹）→ 馈送产出
    const confirmed = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
      settings: {
        plugins: { "hook-pack": { hooksFingerprint: state?.hooksFingerprint } },
      },
    });
    expect(confirmed.hooks).toHaveLength(1);
    expect(confirmed.hooks[0]?.pluginId).toBe("hook-pack");
    expect(confirmed.states.find((p) => p.id === "hook-pack")?.hooks?.[0]?.confirmed).toBe(true);
    // 内容变更 → 指纹失配 → 重闸（旧指纹不再放行）。flat 形状：包根直下 hooks/
    await fs.writeFile(
      path.join(root, "hook-pack", "hooks", "pre.json"),
      JSON.stringify({ event: "UserPromptSubmit", type: "shell", command: "bell-v2.sh" }),
      "utf8",
    );
    const changed = await preparePlugins({
      pluginRoot: root,
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
      settings: {
        plugins: { "hook-pack": { hooksFingerprint: state?.hooksFingerprint } },
      },
    });
    expect(changed.hooks).toEqual([]);
    expect(changed.states.find((p) => p.id === "hook-pack")?.hooks?.[0]).toMatchObject({
      command: "bell-v2.sh",
      confirmed: false,
    });
  });

  it("停用插件：摘要可见、馈送不收集（fail-closed，mcp 同款）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "hook-pack",
      "1.0.0",
      { name: "hook-pack", version: "1.0.0" },
      {
        "hooks/pre.json": JSON.stringify({
          event: "PreToolUse",
          type: "shell",
          command: "a.sh",
        }),
      },
    );
    const result = await preparePlugins({
      pluginRoot: root,
      settings: { plugins: { "hook-pack": { enabled: false } } },
      engineAlias: ALIAS,
      hostVersion: "0.1.0",
    });
    const state = result.states.find((p) => p.id === "hook-pack");
    expect(state?.state).toBe("disabled");
    expect(state?.hooks).toHaveLength(1); // 读面可见
    expect(result.hooks).toEqual([]); // 馈送不收集
  });
});

describe("内容槽清单（技能/命令 display-grade 投影，2026-12-22 插件详情页）", () => {
  const SKILL_BODY = "---\nname: greet\ndescription: Greet people politely\n---\n\nHi there\n";

  it("目录包 + 扁平技能、命令都收：进 PluginState 且名字码点序", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "content-pack",
      "1.0.0",
      { name: "content-pack", description: "demo" },
      {
        "skills/greet/SKILL.md": SKILL_BODY,
        "skills/alpha.md": "---\nname: alpha\ndescription: flat form\n---\n\nBody\n",
        "commands/deploy.md": "---\ndescription: Deploy the service\n---\n\nRun deploy\n",
      },
    );
    const out = await preparePlugins({ pluginRoot: root, engineAlias: {}, hostVersion: "0.1.0" });
    const state = out.states.find((p) => p.id === "content-pack");
    expect(state?.skills).toEqual([
      { name: "alpha", description: "flat form" },
      { name: "greet", description: "Greet people politely" },
    ]);
    expect(state?.commands).toEqual([{ name: "deploy", description: "Deploy the service" }]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("不合格项不列且零新告警：坏名目录 / name 不一致 / 缺 description / 空正文 / 超大命令", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "sloppy-pack",
      "1.0.0",
      { name: "sloppy-pack" },
      {
        "skills/Bad_Name/SKILL.md": SKILL_BODY.replace("greet", "x"), // 目录名非 kebab
        "skills/mismatch/SKILL.md": SKILL_BODY, // name 与目录名不一致
        "skills/nodesc/SKILL.md": "---\nname: nodesc\n---\n\nBody\n",
        "skills/empty.md": "---\nname: empty\ndescription: d\n---\n\n   \n",
        "commands/big.md": `---\ndescription: d\n---\n\n${"字".repeat(40_000)}\n`, // >64KB UTF-8
        "commands/ok.md": "---\ndescription: fine\n---\n\nRun\n",
      },
    );
    const warningsBefore = (
      await preparePlugins({ pluginRoot: root, engineAlias: {}, hostVersion: "0.1.0" })
    ).warnings.length;
    const out = await preparePlugins({ pluginRoot: root, engineAlias: {}, hostVersion: "0.1.0" });
    const state = out.states.find((p) => p.id === "sloppy-pack");
    expect(state?.skills).toBeUndefined(); // 全军覆没 = 字段缺省
    expect(state?.commands).toEqual([{ name: "ok", description: "fine" }]);
    expect(out.warnings.length).toBe(warningsBefore); // 清单投影零告警（读者件才是告警面）
    await fs.rm(root, { recursive: true, force: true });
  });

  it("disabled 件清单照列（管理面看包里有什么不问开关）；无槽件字段缺省", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "off-pack",
      "1.0.0",
      { name: "off-pack", engine: {} },
      { "skills/greet/SKILL.md": SKILL_BODY },
    );
    await writePlugin(root, "bare-pack", "1.0.0", { name: "bare-pack" });
    const out = await preparePlugins({
      pluginRoot: root,
      settings: { plugins: { "off-pack": { enabled: false } } },
      engineAlias: {},
      hostVersion: "0.1.0",
    });
    const off = out.states.find((p) => p.id === "off-pack");
    expect(off?.state).toBe("disabled");
    expect(off?.skills).toEqual([{ name: "greet", description: "Greet people politely" }]);
    expect(out.states.find((p) => p.id === "bare-pack")?.skills).toBeUndefined();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("界面资产清单（2026-12-23 详情页分段）：主题带首注释描述、无注释单行、语言=文件名 stem", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "asset-pack",
      "1.0.0",
      {
        name: "asset-pack",
        henira: {
          ui: {
            entry: "ui/main.js",
            title: "Asset UI",
            // slots 双形：字符串旧形兼容归一、对象形带描述、非法项丢弃+一次告警
            slots: ["flat.slot", { name: "rich.slot", description: "带描述槽" }, 42],
          },
          // 词表外目录声明：正常一条 + 撞词表一条（解析期拒收）+ 目录不存在一条（投影期告警）
          sections: [
            { dir: "prompts", title: "提示词", description: "场景化模板" },
            { dir: "skills", title: "撞词表" },
            { dir: "ghost", title: "幽灵" },
          ],
        },
      },
      {
        "themes/ocean.css":
          '/* studio-kit 主题包：ocean（深海蓝绿档）。结构同官方 tokens。 */\n.henira-app[data-theme="ocean"] { --henira-bg: #0e1c24; }\n',
        "themes/bare.css": '.henira-app[data-theme="bare"] { --henira-bg: #000; }\n',
        // 带空格名 = SAFE_SEG 拒收（坏名跳过零告警）
        "themes/bad name.css": ".x {}\n",
        "locales/zh-Hant.json": JSON.stringify({ "app.title": "Henira" }),
        "locales/not-json.txt": "x",
        "locales/bad tag.json": "{}",
        "prompts/meeting.md": "# meeting opener\n",
      },
    );
    await writePlugin(root, "noasset-pack", "1.0.0", { name: "noasset-pack" });
    const out = await preparePlugins({ pluginRoot: root, engineAlias: {}, hostVersion: "0.1.0" });
    const state = out.states.find((p) => p.id === "asset-pack");
    // 首注释首句 = 描述；无注释 = 缺省不落键（行语法）；坏名（SAFE_SEG）跳过零告警
    expect(state?.themes).toEqual([
      { name: "bare" },
      { name: "ocean", description: "studio-kit 主题包：ocean（深海蓝绿档）" },
    ]);
    expect(state?.locales).toEqual(["zh-Hant"]);
    // ui.slots 归一：字符串 → {name}、对象落描述、非法项（42）丢弃 + 一次告警
    expect(state?.ui?.slots).toEqual([
      { name: "flat.slot" },
      { name: "rich.slot", description: "带描述槽" },
    ]);
    expect(out.warnings.some((w) => w.includes("henira.ui.slots 含非法项"))).toBe(true);
    // 词表外目录声明段：标题+描述即全部（目录内容零投影）；撞词表/目录不存在各自告警忽略
    expect(state?.sections).toEqual([
      {
        dir: "prompts",
        title: "提示词",
        description: "场景化模板",
      },
    ]);
    expect(out.warnings.some((w) => w.includes('dir "skills" 是槽位词表目录'))).toBe(true);
    expect(out.warnings.some((w) => w.includes("ghost: 声明目录不存在"))).toBe(true);
    expect(out.states.find((p) => p.id === "noasset-pack")?.themes).toBeUndefined();
    expect(out.states.find((p) => p.id === "noasset-pack")?.locales).toBeUndefined();
    expect(out.warnings.some((w) => w.includes("bad name"))).toBe(false);
    await fs.rm(root, { recursive: true, force: true });
  });
});

// ── 全量可替换（D-109）：事件盖 / 跨包盖 / replaces 整包替换 / 心脏过闸 ───────────────

describe("全量可替换（D-109）", () => {
  it("事件盖：具名定义 pending 计划带 owner；匿名定义 failed；争盖第二家整包拒装", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "a-evt",
      "1.0.0",
      { name: "a-evt", engine: {}, patches: [{ event: "loop/pre-step", name: "compaction" }] },
      { "engine/main.js": `export default { name: "a-evt", start() { return {}; } };\n` },
    );
    await writePlugin(
      root,
      "b-evt",
      "1.0.0",
      { name: "b-evt", engine: {}, patches: [{ event: "loop/pre-step", name: "compaction" }] },
      { "engine/main.js": `export default { name: "b-evt", start() { return {}; } };\n` },
    );
    await writePlugin(
      root,
      "z-anon",
      "1.0.0",
      { name: "z-anon", engine: {}, patches: [{ event: "loop/pre-step", name: "skills" }] },
      { "engine/main.js": `export default { start() { return {}; } };\n` },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: Object.fromEntries(
          ["a-evt", "b-evt", "z-anon"].map((id) => [id, { confirmedVersion: "1.0.0" }]),
        ),
      },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("a-evt")?.patches).toEqual([
      { kind: "event", name: "compaction", type: "loop/pre-step", status: "pending" },
    ]);
    expect(byId.get("b-evt")?.state).toBe("failed");
    expect(byId.get("b-evt")?.patches?.[0]?.reason).toContain("已被 a-evt 盖");
    expect(byId.get("z-anon")?.patches?.[0]?.status).toBe("failed");
    expect(byId.get("z-anon")?.patches?.[0]?.reason).toContain("具名");
    expect(out.patches?.eventPatches).toEqual([
      {
        type: "loop/pre-step",
        name: "compaction",
        patcherId: "a-evt",
        owner: "a-evt",
      },
    ]);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("replaces：官方 id + 声明 = 装载并记账；无声明同 id 照旧拒装；管理件目标非法", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "plugin-goal",
      "9.9.9",
      { name: "plugin-goal", engine: {}, replaces: ["plugin-goal"] },
      { "engine/main.js": `export default { name: "goal", start() { return {}; } };\n` },
    );
    await writePlugin(
      root,
      "plugin-todo",
      "9.9.9",
      { name: "plugin-todo", engine: {} },
      { "engine/main.js": `export default { name: "todo", start() { return {}; } };\n` },
    );
    await writePlugin(
      root,
      "plugin-manager",
      "9.9.9",
      { name: "plugin-manager", engine: {}, replaces: ["plugin-manager"] },
      { "engine/main.js": `export default { name: "mgr", start() { return {}; } };\n` },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: Object.fromEntries(
          ["plugin-goal", "plugin-manager", "plugin-todo"].map((id) => [
            id,
            { confirmedVersion: "9.9.9" },
          ]),
        ),
      },
      engineAlias: {},
      hostVersion: "0.0.0",
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    // 外圈 goal（D-112 批 2 缩壳）：不在官方保留字集 → replaces 机器不再消费（换装语义
    // 取代整包替换——装同 id 就是官方件本体），装载照常、声明读面不出现、计划不记账
    expect(byId.get("plugin-goal")?.state).toBe("loaded");
    expect(byId.get("plugin-goal")?.replaces).toBeUndefined();
    // 外圈 todo 无声明同 id：缩壳放行（外圈官方 id 不再保留——影子拒装只对内圈）
    expect(byId.get("plugin-todo")?.state).toBe("loaded");
    // 管理件不可被替（唯一绝对拒盖保留——replaces 机器对内圈存续到批 3 退役）
    expect(byId.get("plugin-manager")?.state).toBe("failed");
    expect(byId.get("plugin-manager")?.reason).toContain("不可被替");
    await fs.rm(root, { recursive: true, force: true });
  });

  it("replaces 心脏标记 + 官方槽并入 inject 提供者（2026-12-26 审查 P1/P2.3）", async () => {
    const root = await makeRoot();
    // 替换 plugin-llm（槽名 llm ∈ CORE_SLOTS）→ replacesCore 强化点名
    await writePlugin(
      root,
      "plugin-llm",
      "9.9.9",
      { name: "plugin-llm", engine: {}, replaces: ["plugin-llm"] },
      { "engine/main.js": `export default { name: "llm", start() { return {}; } };\n` },
    );
    // 替换 plugin-goal（槽名 goal ∉ CORE_SLOTS）→ 不标 core（同一把尺：CORE_SLOTS）
    await writePlugin(
      root,
      "plugin-goal",
      "9.9.9",
      { name: "plugin-goal", engine: {}, replaces: ["plugin-goal"] },
      { "engine/main.js": `export default { name: "goal", start() { return {}; } };\n` },
    );
    // 注入官方槽 skills（非核心、仅 officialSlots 供货）→ 预检放行（原先「无提供者」fail）
    await writePlugin(
      root,
      "injector",
      "1.0.0",
      { name: "injector", engine: {} },
      {
        "engine/main.js": `export const inject = ["skills"];\nexport default { name: "injector", start() { return {}; } };\n`,
      },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: Object.fromEntries([
          ["plugin-llm", { confirmedVersion: "9.9.9" }],
          ["plugin-goal", { confirmedVersion: "9.9.9" }],
          ["injector", { confirmedVersion: "1.0.0" }],
        ]),
      },
      engineAlias: {},
      hostVersion: "0.0.0",
      officialSlots: new Set(["llm", "goal", "skills"]),
      officialSlotsByEntry: new Map([
        ["plugin-llm", "llm"],
        ["plugin-goal", "goal"],
        ["plugin-skills", "skills"],
      ]),
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("plugin-llm")?.state).toBe("loaded");
    expect(byId.get("plugin-llm")?.replacesCore).toBe(true);
    expect(byId.get("plugin-goal")?.state).toBe("loaded");
    expect(byId.get("plugin-goal")?.replacesCore).toBeUndefined();
    // providers 并入官方槽全集：注入官方供货槽不再误杀（mount 层仍 fail-closed 兜底）
    expect(byId.get("injector")?.state).toBe("loaded");
    expect(byId.get("injector")?.reason).toBeUndefined();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("跨包盖：目标 = 已装载用户件具名槽 → applied（officialSlots 门槛退役）", async () => {
    const root = await makeRoot();
    await writePlugin(
      root,
      "patcher-pkg",
      "1.0.0",
      { name: "patcher-pkg", engine: {}, patches: [{ service: "user-slot" }] },
      { "engine/main.js": `export default { name: "user-slot", start() { return {}; } };\n` },
    );
    await writePlugin(
      root,
      "provider",
      "1.0.0",
      { name: "provider", engine: {} },
      { "engine/main.js": `export default { name: "user-slot", start() { return {}; } };\n` },
    );
    const out = await preparePlugins({
      pluginRoot: root,
      settings: {
        plugins: Object.fromEntries(
          ["patcher-pkg", "provider"].map((id) => [id, { confirmedVersion: "1.0.0" }]),
        ),
      },
      engineAlias: {},
      hostVersion: "0.0.0",
      // officialSlots 刻意不含 user-slot——D-106 v1 会 inert；D-109 跨包盖 = applied
      officialSlots: new Set(["goal"]),
    });
    const byId = new Map(out.states.map((s) => [s.id, s]));
    expect(byId.get("patcher-pkg")?.patches).toEqual([
      { kind: "service", name: "user-slot", status: "applied" },
    ]);
    expect(out.patches?.serviceSubstitutions).toEqual([
      { slot: "user-slot", patcherId: "patcher-pkg" },
    ]);
    await fs.rm(root, { recursive: true, force: true });
  });
});
