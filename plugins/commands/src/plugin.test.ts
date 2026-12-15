// plugin-commands 装配测试（commands.md §9 判据 8 / 4 服务侧）：子代理恒空表 /
// 主会话 list/expand 在册 / 永不 reject（坏根降级）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { asHeniraContext, type SessionService } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { commandsPlugin } from "./index.js";

async function mount(opts: { subagent?: boolean; packCommands?: boolean }): Promise<{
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
  const fakeSession = {
    header: () => ({
      version: 1,
      id: "s-test",
      createdAt: 0,
      cwd: root,
      ...(opts.subagent === true
        ? { subagent: { name: "child", agent: "general-purpose", model: "mock/mock-1", depth: 1 } }
        : {}),
    }),
    append: async () => {
      throw new Error("not used");
    },
    events: () => [],
  } as unknown as SessionService;
  const harness = createHarness()
    .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
    .use(commandsPlugin({ heniraHome: root }));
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

  it("引号 argument-hint 原样透传（推荐写法）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-hint-"));
    const dir = path.join(root, "plugins", "hinter", "1.0.0", "commands");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "hinted.md"),
      '---\ndescription: d\nargument-hint: "[环境] [分支]"\n---\n\nBody $ARGUMENTS.\n',
      "utf8",
    );
    const harness = createHarness()
      .use({ name: "session", start: () => ({ header: () => ({ version: 1, id: "s", createdAt: 0, cwd: root }), events: () => [], append: async () => ({}) }) } as unknown as ServiceDefinition)
      .use(commandsPlugin({ heniraHome: root }));
    await harness.start();
    const list = asHeniraContext(harness.context).get("commands").list();
    expect(list[1]?.argumentHint).toBe("[环境] [分支]");
  });

  it("子代理会话（header.subagent）：list 恒空表、expand 恒 undefined（判据 8）", async () => {
    const { ctx } = await mount({ subagent: true, packCommands: true });
    const commands = ctx.get("commands");
    expect(commands.list()).toEqual([]);
    expect(commands.expand("deploy", "x")).toBeUndefined();
  });

  it("坏根（无 plugins 目录）→ list 永不 reject、仅 builtin（契约 fail-soft）", async () => {
    const { ctx } = await mount({});
    const list = ctx.get("commands").list();
    expect(list.map((c) => c.name)).toEqual(["plugin"]);
  });
});
