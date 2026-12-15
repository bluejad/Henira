// 工种发现测试（subagent.md §6）：frontmatter 必填闸 / 插件前缀 / 双形态工具表 /
// 同名折叠优先级 / 未知字段诊断。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN_KINDS, collapseKinds, discoverKinds } from "./agents.js";

async function writeAgent(dir: string, name: string, body: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), body, "utf8");
}

describe("discoverKinds", () => {
  it("内置工种在场：general-purpose 全工具面 / explore 只读", () => {
    expect(BUILTIN_KINDS.map((k) => k.name)).toEqual(["general-purpose", "explore"]);
    expect(BUILTIN_KINDS[0]?.tools).toEqual(["*"]);
    expect(BUILTIN_KINDS[1]?.tools).toEqual(["read", "grep", "glob", "web_fetch", "web_search"]);
  });

  it("缺 description 跳过 + 诊断（不产代理）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-agents-"));
    try {
      const dir = path.join(root, "agents");
      await writeAgent(dir, "no-desc.md", "---\nname: nodesc\n---\nbody here\n");
      const result = await discoverKinds({ projectDir: dir });
      expect(result.kinds.filter((k) => k.name === "nodesc")).toHaveLength(0);
      expect(result.diagnostics.some((d) => d.includes("no-desc.md"))).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("插件工种强制 pluginId:name 前缀（frontmatter name 不带前缀也加上）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-agents-"));
    try {
      const dir = path.join(root, "p1", "0.1.0", "agents");
      await writeAgent(
        dir,
        "helper.md",
        "---\ndescription: Helps with things\nmodel: inherit\n---\nDo helper things.\n",
      );
      const result = await discoverKinds({ plugins: [{ pluginId: "p1", dir }] });
      const kind = result.kinds.find((k) => k.name.endsWith("helper"));
      expect(kind?.name).toBe("p1:helper");
      expect(kind?.source).toBe("plugin");
      expect(kind?.prompt).toBe("Do helper things.");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("工具表双形态（数组 / 逗号空格字符串）+ maxTurns 正整数", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-agents-"));
    try {
      const dir = path.join(root, "agents");
      await writeAgent(
        dir,
        "a.md",
        "---\ndescription: A\ntools: [read, grep]\nmaxTurns: 20\n---\nx\n",
      );
      await writeAgent(
        dir,
        "b.md",
        '---\ndescription: B\ntools: "read, glob grep"\ndisallowedTools: [write]\n---\ny\n',
      );
      await writeAgent(dir, "c.md", "---\ndescription: C\nmaxTurns: 0\n---\nz\n");
      const result = await discoverKinds({ projectDir: dir });
      const a = result.kinds.find((k) => k.name === "a");
      const b = result.kinds.find((k) => k.name === "b");
      const c = result.kinds.find((k) => k.name === "c");
      expect(a?.tools).toEqual(["read", "grep"]);
      expect(a?.maxTurns).toBe(20);
      expect(b?.tools).toEqual(["read", "glob", "grep"]);
      expect(b?.disallowedTools).toEqual(["write"]);
      expect(c?.maxTurns).toBeUndefined(); // 0 非法 → 忽略 + 诊断
      expect(result.diagnostics.some((d) => d.includes("maxTurns"))).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("skills 白名单解析：数组 / 逗号空格字符串双形态；非法类型诊断忽略（skills.md §7）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-agents-skills-"));
    try {
      const dir = path.join(root, "agents");
      await writeAgent(dir, "arr.md", "---\ndescription: A\nskills: [alpha, beta]\n---\nbody\n");
      await writeAgent(dir, "str.md", "---\ndescription: B\nskills: gamma, delta\n---\nbody\n");
      await writeAgent(dir, "bad.md", "---\ndescription: C\nskills: 42\n---\nbody\n");
      const result = await discoverKinds({ projectDir: dir });
      expect(result.kinds.find((k) => k.name === "arr")?.skills).toEqual(["alpha", "beta"]);
      expect(result.kinds.find((k) => k.name === "str")?.skills).toEqual(["gamma", "delta"]);
      expect(result.kinds.find((k) => k.name === "bad")?.skills).toBeUndefined();
      expect(result.diagnostics.some((d) => d.includes("bad.md") && d.includes("skills"))).toBe(
        true,
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("同名折叠：项目 > 用户 > 插件 > 内置（后者覆盖前者，发现序低→高）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-agents-"));
    try {
      const pluginDir = path.join(root, "p", "0.1.0", "agents");
      const userDir = path.join(root, "user-agents");
      const projectDir = path.join(root, "proj-agents");
      await writeAgent(pluginDir, "scout.md", "---\ndescription: plugin scout\n---\nplugin\n");
      await writeAgent(userDir, "scout.md", "---\ndescription: user scout\n---\nuser\n");
      await writeAgent(projectDir, "scout.md", "---\ndescription: project scout\n---\nproject\n");
      const result = await discoverKinds({
        plugins: [{ pluginId: "p", dir: pluginDir }],
        userDir,
        projectDir,
      });
      const scout = collapseKinds(result.kinds).find((k) => k.name === "scout");
      // 插件工种带前缀永不撞裸名；裸名同名 = 用户覆盖内置、项目覆盖用户
      expect(scout?.description).toBe("project scout");
      expect(scout?.source).toBe("project");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
