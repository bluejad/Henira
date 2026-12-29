// 安装口（M7 ③ / D-105 决定 2）：inspect 拒装矩阵（坏清单/无版本/非法 id/官方保留字）/
// 拷贝语义（内容包 applied / 引擎件 awaiting-confirm / .git 不进包 / 失败不落半包）/
// 同版本判同异（一致 already-installed / 异内容 version-conflict）/ 来源缝（非本地拒）。

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { installPlugin, type PluginSource } from "./install.js";

async function makeDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(tmpdir(), prefix));
}

/** 造一个源包目录：package.json + 任意附加文件 */
async function makePack(
  root: string,
  manifest: Record<string, unknown>,
  files: Record<string, string> = {},
): Promise<string> {
  const dir = path.join(root, `src-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(manifest), "utf8");
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
  return dir;
}

const OFFICIAL = new Set(["plugin-goal", "plugin-session"]);

async function install(source: PluginSource, pluginRoot: string) {
  return installPlugin({ source, pluginRoot, officialIds: OFFICIAL });
}

describe("installPlugin（安装口）", () => {
  it("内容包 → applied 拷贝进版本目录（skills/ 等槽随包走；nextStep 静态句）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(
      work,
      { name: "greeter", version: "1.0.0", description: "greet" },
      { "skills/greet/SKILL.md": "---\nname: greet\ndescription: Greet\n---\n\nHi\n" },
    );
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("applied");
    expect(receipt).toMatchObject({ id: "greeter", version: "1.0.0" });
    expect(receipt.nextStep).toContain("usable in this session");
    const copied = await fs.readFile(
      path.join(pluginRoot, "greeter", "1.0.0", "skills", "greet", "SKILL.md"),
      "utf8",
    );
    expect(copied).toContain("Hi");
    // 已装件与源目录解耦（拷贝语义——改源不碰已装件）
    await fs.writeFile(path.join(src, "skills", "greet", "SKILL.md"), "changed\n", "utf8");
    expect(
      await fs.readFile(
        path.join(pluginRoot, "greeter", "1.0.0", "skills", "greet", "SKILL.md"),
        "utf8",
      ),
    ).toContain("Hi");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("引擎件 → awaiting-confirm（henira.engine 在场即确认卡语义）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(work, {
      name: "prober",
      version: "2.0.0",
      henira: { engine: {} },
    });
    const receipt = await install(
      { kind: "local-directory", path: src },
      path.join(work, "plugins"),
    );
    expect(receipt.application).toBe("awaiting-confirm");
    expect(receipt.nextStep).toContain("release card"); // D-111：放行走对话卡，不再指设置页
    await fs.rm(work, { recursive: true, force: true });
  });

  it("inspect 拒装矩阵：无清单 / 坏 JSON / 缺 name / 缺 version / 非法 id", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const noManifest = path.join(work, "empty");
    await fs.mkdir(noManifest, { recursive: true });
    expect(
      (await install({ kind: "local-directory", path: noManifest }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const badJson = path.join(work, "bad");
    await fs.mkdir(badJson, { recursive: true });
    await fs.writeFile(path.join(badJson, "package.json"), "{", "utf8");
    expect(
      (await install({ kind: "local-directory", path: badJson }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const noName = await makePack(work, { version: "1.0.0" });
    expect((await install({ kind: "local-directory", path: noName }, pluginRoot)).reason).toContain(
      "[invalid-manifest]",
    );
    const noVersion = await makePack(work, { name: "nov" });
    expect(
      (await install({ kind: "local-directory", path: noVersion }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const badId = await makePack(work, { name: "../escape", version: "1.0.0" });
    expect((await install({ kind: "local-directory", path: badId }, pluginRoot)).reason).toContain(
      "[invalid-manifest]",
    );
    await fs.rm(work, { recursive: true, force: true });
  });

  it("官方保留字拒装（official-collision）+ 非本地来源拒（unsupported-source）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const shadow = await makePack(work, { name: "plugin-goal", version: "1.0.0" });
    const receipt = await install({ kind: "local-directory", path: shadow }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[official-collision]");
    const future = await install(
      { kind: "registry", specifier: "@scope/pack" } as unknown as PluginSource,
      pluginRoot,
    );
    expect(future.reason).toContain("[unsupported-source]");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("同版本在盘：内容一致 already-installed；异内容 version-conflict（版本目录不可变）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const src = await makePack(work, { name: "twin", version: "1.0.0" }, { "skills/a.md": "same" });
    expect((await install({ kind: "local-directory", path: src }, pluginRoot)).application).toBe(
      "applied",
    );
    const again = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(again.application).toBe("already-installed");
    expect(again.nextStep).toContain("nothing was changed");
    await fs.writeFile(path.join(src, "skills", "a.md"), "different", "utf8");
    const conflict = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(conflict.application).toBe("failed");
    expect(conflict.reason).toContain("[version-conflict]");
    // 已装内容未被冲突安装污染
    expect(
      await fs.readFile(path.join(pluginRoot, "twin", "1.0.0", "skills", "a.md"), "utf8"),
    ).toBe("same");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("符号链接拒装（unsafe-symlink fail-closed）——链接外指不 deref、暂存不残留", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(
      work,
      { name: "linked", version: "1.0.0" },
      { "skills/a.md": "real file" },
    );
    // 本机无 symlink 权限（Windows EPERM）= 跳过断言；CI Linux 实跑（2026-12-22 整体审查 P1）
    let linked = false;
    try {
      await fs.writeFile(path.join(work, "outside.txt"), "secret", "utf8");
      await fs.symlink(path.join(work, "outside.txt"), path.join(src, "leak.txt"), "file");
      linked = true;
    } catch {
      // 权限缺席：用例不可构造，提前收尾（fail-closed 行为由 CI 实锚）
    }
    if (!linked) {
      await fs.rm(work, { recursive: true, force: true });
      return;
    }
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[unsafe-symlink]");
    expect(receipt.reason).toContain("leak.txt");
    // 拒装不落半包：版本目录与暂存都不残留
    await expect(fs.access(path.join(pluginRoot, "linked"))).rejects.toThrow();
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("新版本目录共存（换版本重装 = applied）+ .git 不进包 + 失败不落半包", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const v1 = await makePack(work, { name: "iter", version: "1.0.0" }, { "skills/a.md": "v1" });
    expect((await install({ kind: "local-directory", path: v1 }, pluginRoot)).application).toBe(
      "applied",
    );
    const v2 = await makePack(work, { name: "iter", version: "2.0.0" }, { "skills/a.md": "v2" });
    expect((await install({ kind: "local-directory", path: v2 }, pluginRoot)).application).toBe(
      "applied",
    );
    expect(await fs.readdir(path.join(pluginRoot, "iter")).then((xs) => xs.sort())).toEqual([
      "1.0.0",
      "2.0.0",
    ]);
    // .git 不进包
    const withGit = await makePack(work, { name: "gitpack", version: "1.0.0" });
    await fs.mkdir(path.join(withGit, ".git"), { recursive: true });
    await fs.writeFile(path.join(withGit, ".git", "HEAD"), "ref", "utf8");
    await install({ kind: "local-directory", path: withGit }, pluginRoot);
    await expect(fs.access(path.join(pluginRoot, "gitpack", "1.0.0", ".git"))).rejects.toThrow();
    // 源不存在 = inspect 拒（invalid-manifest）；安装暂存不残留
    const ghost = path.join(work, "ghost-src");
    const receipt = await install({ kind: "local-directory", path: ghost }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[invalid-manifest]");
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  // 2026-12-22 落码审查 P3：回执盖谁清单与 readManifest 归一同口径（SAFE_SEG + 双声明拒）——
  // 确认卡承诺的条目必须与装配解析认得的一致，坏名不得「卡上照列、装后蒸发」
  it("回执盖谁清单：好条照列；坏名 / 双声明条目不进清单（口径同 readManifest）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(work, {
      name: "patcher",
      version: "1.0.0",
      henira: {
        engine: {},
        patches: [
          { tool: "read" }, // 好
          { service: "web" }, // 好
          { tool: "../evil" }, // 名字非法（SAFE_SEG 不过）
          { tool: "x", service: "y" }, // 双声明拒
          { tool: 42 }, // 非字符串
          "nope", // 非对象
        ],
      },
    });
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("awaiting-confirm"); // 引擎件走确认门
    expect(receipt.overrides).toEqual(["tool:read", "service:web"]);
    await fs.rm(work, { recursive: true, force: true });
  });
});
