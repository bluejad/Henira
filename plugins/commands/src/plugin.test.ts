// plugin-commands 装配测试（commands.md §9 判据 8 / 4 服务侧，2026-12-16 七次修订）：
// 子会话与主问同表（服务件无 session 依赖——装配无关，原「header.subagent 自查恒空表」废止）/
// 主会话 list/expand 在册 / 永不 reject（坏根降级）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness } from "@henira/kernel";
import { asHeniraContext } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { commandsPlugin } from "./index.js";

async function mount(opts: { packCommands?: boolean }): Promise<{
  ctx: ReturnType<typeof asHeniraContext>;
  root: string;
}> {
  const root = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-plugin-"));
  if (opts.packCommands === true) {
    const dir = path.join(root, "plugins", "deployer", "1.0.0", "commands");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "deploy.md"),
      "---\ndescription: Deploy the service\nargument-hint: [env]\n---\n\nDeploy to $ARGUMENTS.\n",
      "utf8",
    );
  }
  // 无 session 服务：服务件装配无关（无 inject）——主问/子 harness 装配同形同表（判据 8 新口径）
  const harness = createHarness().use(commandsPlugin({ heniraHome: root }));
  await harness.start();
  return { ctx: asHeniraContext(harness.context), root };
}

describe("commandsPlugin（判据 8 / 4 服务侧）", () => {
  it("主会话：list = builtin /plugin + 包命令（prompt kind + argumentHint）；expand 命中", async () => {
    const { ctx } = await mount({ packCommands: true });
    const commands = ctx.get("commands");
    const list = commands.list();
    expect(list.map((c) => c.name)).toEqual(["plugin", "deploy"]);
    expect(list[0]).toMatchObject({ kind: "action", source: "builtin" });
    // YAML 未引号流式序列 `argument-hint: [env]` → 数组 → 宽容 join 回展示串（去括号）
    expect(list[1]).toMatchObject({ kind: "prompt", source: "deployer", argumentHint: "env" });
    expect(commands.expand("deploy", "staging")).toBe("Deploy to staging.");
    expect(commands.expand("ghost", "x")).toBeUndefined();
  });

  it("refresh（M7 ⑦ 装了就生效轻档）：根重解 + 重扫——挂载后新装的包命令立即可见", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-refresh-"));
    const harness = createHarness().use(commandsPlugin({ heniraHome: root }));
    await harness.start();
    const ctx = asHeniraContext(harness.context);
    expect(
      ctx
        .get("commands")
        .list()
        .some((c) => c.name === "deploy"),
    ).toBe(false);
    // 挂载后新装包（根在 start 期枚举——新包不在旧根里，refresh 必须重解根）
    const dir = path.join(root, "plugins", "deployer", "1.0.0", "commands");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "deploy.md"),
      "---\ndescription: Deploy the service\n---\n\nDeploy to $ARGUMENTS.\n",
      "utf8",
    );
    await ctx.get("commands").refresh?.();
    expect(
      ctx
        .get("commands")
        .list()
        .some((c) => c.name === "deploy"),
    ).toBe(true);
    expect(ctx.get("commands").expand("deploy", "prod")).toBe("Deploy to prod.");
    await fs.rm(root, { recursive: true, force: true });
  });

  it("引号 argument-hint 原样透传（推荐写法）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-hint-"));
    const dir = path.join(root, "plugins", "hinter", "1.0.0", "commands");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "hinted.md"),
      '---\ndescription: d\nargument-hint: "[环境] [分支]"\n---\n\nBody $ARGUMENTS.\n',
      "utf8",
    );
    const harness = createHarness().use(commandsPlugin({ heniraHome: root }));
    await harness.start();
    const list = asHeniraContext(harness.context).get("commands").list();
    expect(list[1]?.argumentHint).toBe("[环境] [分支]");
  });

  it("子会话与主问同表（判据 8，2026-12-16 七次修订）：无 session 依赖照常给表——原 header.subagent 自查恒空表废止", async () => {
    const { ctx } = await mount({ packCommands: true });
    const commands = ctx.get("commands");
    expect(commands.list().map((c) => c.name)).toEqual(["plugin", "deploy"]);
    expect(commands.expand("deploy", "x")).toBe("Deploy to x.");
  });

  it("坏根（无 plugins 目录）→ list 永不 reject、仅 builtin（契约 fail-soft）", async () => {
    const { ctx } = await mount({});
    const list = ctx.get("commands").list();
    expect(list.map((c) => c.name)).toEqual(["plugin"]);
  });
});
