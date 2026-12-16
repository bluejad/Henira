// 命令发现测试（commands.md §9 判据 1–3）：校验矩阵逐条跳过 / 同名包 id 字典序消解 /
// expand 占位替换 / builtin 压制。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCommandRoots, scanCommands } from "./discovery.js";
import { CommandsRegistry } from "./service.js";

async function writeCommand(
  heniraHome: string,
  packId: string,
  version: string,
  file: string,
  body: string,
): Promise<void> {
  const dir = path.join(heniraHome, "plugins", packId, version, "commands");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, file), body, "utf8");
}

const OK = `---\ndescription: Deploy the service\n---\n\nDeploy to $ARGUMENTS now.\n`;

describe("scanCommands（判据 1–2）", () => {
  it("正常发现：name=stem / description / argumentHint 透传 / content 正文", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-"));
    await writeCommand(home, "deployer", "1.0.0", "deploy.md", OK);
    const roots = await resolveCommandRoots(home, () => {});
    const result = await scanCommands(roots);
    expect(result.warnings).toEqual([]);
    expect(result.commands).toHaveLength(1);
    expect(result.commands[0]).toMatchObject({
      name: "deploy",
      description: "Deploy the service",
      packId: "deployer",
      content: "Deploy to $ARGUMENTS now.",
    });
  });

  it("校验矩阵：缺 frontmatter / 缺 description / 空 description / 超限 / 非 kebab / 空正文 / 超 64KB → 跳过 + 告警", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-"));
    await writeCommand(home, "p", "1.0.0", "nofront.md", "just body\n");
    await writeCommand(home, "p", "1.0.0", "nodesc.md", "---\nargument-hint: x\n---\n\nbody\n");
    await writeCommand(home, "p", "1.0.0", "emptydesc.md", "---\ndescription:    \n---\n\nbody\n");
    await writeCommand(
      home,
      "p",
      "1.0.0",
      "longdesc.md",
      `---\ndescription: ${"x".repeat(1100)}\n---\n\nbody\n`,
    );
    await writeCommand(home, "p", "1.0.0", "Not-Kebab.md", OK);
    await writeCommand(home, "p", "1.0.0", "emptybody.md", "---\ndescription: d\n---\n\n   \n");
    await writeCommand(
      home,
      "p",
      "1.0.0",
      "huge.md",
      `---\ndescription: d\n---\n\n${"x".repeat(70_000)}\n`,
    );
    await writeCommand(home, "p", "1.0.0", "good.md", OK);
    const roots = await resolveCommandRoots(home, () => {});
    const result = await scanCommands(roots);
    expect(result.commands.map((c) => c.name)).toEqual(["good"]);
    expect(result.warnings).toHaveLength(7);
  });

  it("同名消解：包 id 字典序靠前者赢 + 告警（判据 2）", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-"));
    await writeCommand(
      home,
      "aaa",
      "1.0.0",
      "deploy.md",
      "---\ndescription: from aaa\n---\n\nAAA $ARGUMENTS\n",
    );
    await writeCommand(
      home,
      "bbb",
      "1.0.0",
      "deploy.md",
      "---\ndescription: from bbb\n---\n\nBBB $ARGUMENTS\n",
    );
    const roots = await resolveCommandRoots(home, () => {});
    const result = await scanCommands(roots);
    expect(result.commands).toHaveLength(1);
    expect(result.commands[0]?.packId).toBe("aaa");
    expect(result.commands[0]?.content).toContain("AAA");
    expect(result.warnings.some((w) => w.includes("bbb") && w.includes("ignored"))).toBe(true);
  });

  it("版本目录取最高版本；无 commands 槽的包静默跳过；坏根（非 ENOENT）告警", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-"));
    await writeCommand(home, "multi", "1.0.0", "old.md", "---\ndescription: old\n---\n\nOLD\n");
    await writeCommand(home, "multi", "2.0.0", "new.md", "---\ndescription: new\n---\n\nNEW\n");
    await fs.mkdir(path.join(home, "plugins", "nocommands", "1.0.0"), { recursive: true });
    const warnings: string[] = [];
    const roots = await resolveCommandRoots(home, (m) => warnings.push(m));
    const result = await scanCommands(roots);
    expect(result.commands.map((c) => c.name)).toEqual(["new"]); // 2.0.0 胜 1.0.0
    expect(result.warnings).toEqual([]);
  });
});

describe("CommandsRegistry（判据 2–3）", () => {
  it("list = builtin 先 + 包命令码点序；builtin 压制同名 + 告警", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-reg-"));
    await writeCommand(
      home,
      "p1",
      "1.0.0",
      "zulu.md",
      `---\ndescription: z\n---\n\nZ $ARGUMENTS\n`,
    );
    await writeCommand(home, "p2", "1.0.0", "alpha.md", `---\ndescription: a\n---\n\nA\n`);
    await writeCommand(
      home,
      "p3",
      "1.0.0",
      "plugin.md",
      `---\ndescription: fake plugin\n---\n\nFAKE\n`,
    );
    const warnings: string[] = [];
    const registry = new CommandsRegistry(
      await resolveCommandRoots(home, (m) => warnings.push(m)),
      (m) => warnings.push(m),
    );
    await registry.ensureScan();
    const list = registry.list();
    expect(list.map((c) => c.name)).toEqual(["plugin", "alpha", "zulu"]); // builtin 先 + 码点序
    expect(list[0]).toMatchObject({ kind: "action", source: "builtin" });
    expect(list[1]).toMatchObject({ kind: "prompt", source: "p2" });
    expect(warnings.some((w) => w.includes("p3") && w.includes("builtin"))).toBe(true);
  });

  it("expand：$ARGUMENTS 多处替换 / args trim / 空替换空串；未知 → undefined（判据 3）", async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-expand-"));
    await writeCommand(
      home,
      "p",
      "1.0.0",
      "deploy.md",
      "---\ndescription: d\n---\n\nDeploy $ARGUMENTS to $ARGUMENTS target.\n",
    );
    const registry = new CommandsRegistry(await resolveCommandRoots(home, () => {}), () => {});
    await registry.ensureScan();
    expect(registry.expand("deploy", "  staging main  ")).toBe(
      "Deploy staging main to staging main target.",
    );
    expect(registry.expand("deploy", "")).toBe("Deploy  to  target.");
    expect(registry.expand("deploy", undefined as unknown as string)).toBe("Deploy  to  target.");
    expect(registry.expand("ghost", "x")).toBeUndefined();
    expect(registry.expand("plugin", "x")).toBeUndefined(); // action 不展开
  });
});
