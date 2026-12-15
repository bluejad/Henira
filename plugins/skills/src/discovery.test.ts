// plugin-skills 单测（skills.md §9 判据 1–3 / 6 / 9）：五级发现、同名消解（跨级整名顶替 +
// 同级包 id 字典序 + 大小写折叠）、plugins.md §4 校验矩阵、两态发现（目录包 / 扁平，扁平
// 仅包 / 随包根）、metadata 透传、容错（坏 YAML / 坏根不拖垮）、.agents 根只读三不。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoots, scanSkills, type SkillRootSpec } from "./discovery.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-skills-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** 写一个目录包（<名>/SKILL.md） */
async function bundle(
  base: string,
  name: string,
  frontmatter: Record<string, unknown>,
  body = "Do the thing.",
): Promise<string> {
  const dir = path.join(base, name);
  await fs.mkdir(dir, { recursive: true });
  const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${String(value)}`);
  await fs.writeFile(path.join(dir, "SKILL.md"), `---\n${lines.join("\n")}\n---\n\n${body}\n`);
  return dir;
}

/** 写一个扁平技能（<名字>.md） */
async function flat(base: string, name: string, body = "Flat instructions."): Promise<string> {
  await fs.mkdir(base, { recursive: true });
  const file = path.join(base, `${name}.md`);
  await fs.writeFile(file, `---\nname: ${name}\ndescription: flat ${name}\n---\n\n${body}\n`);
  return file;
}

const projectRoot = (): string => path.join(root, "proj");

async function projectRoots(): Promise<SkillRootSpec[]> {
  return resolveRoots({
    cwd: projectRoot(),
    agentsHome: path.join(root, "home-agents"),
    heniraHome: path.join(root, "home-henira"),
  });
}

describe("五级来源与同名消解（skills.md §2）", () => {
  it("跨级同名：高优先级整名顶替 + 告警可见（判据 1）", async () => {
    await bundle(path.join(root, "home-agents", "skills"), "deploy", {
      name: "deploy",
      description: "user-level version",
    });
    await fs.mkdir(projectRoot(), { recursive: true });
    await bundle(path.join(projectRoot(), ".agents", "skills"), "deploy", {
      name: "deploy",
      description: "project-level version",
    });
    const result = await scanSkills(await projectRoots());
    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]?.description).toBe("project-level version");
    expect(result.winners[0]?.source).toBe("project-agents");
    expect(result.warnings.join("\n")).toContain("higher-priority skill already exists");
  });

  it("同级多包（级 4）：包 id 字典序靠前者赢 + 告警（判据 1，plugins.md §7.1）", async () => {
    const packs = path.join(root, "home-henira", "plugins");
    await bundle(path.join(packs, "zz-pack", "1.0.0", "skills"), "review", {
      name: "review",
      description: "from zz-pack (lexically last → loses)",
    });
    await bundle(path.join(packs, "aa-pack", "1.0.0", "skills"), "review", {
      name: "review",
      description: "from aa-pack",
    });
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]?.description).toContain("aa-pack");
    expect(result.winners[0]?.source).toBe("user-plugin");
    expect(result.warnings.join("\n")).toContain("higher-priority skill already exists");
  });

  it("名字语法大小写敏感：大写变体即非法被拒（kebab 校验先于消解；折叠仅合并层防御）", async () => {
    const packs = path.join(root, "home-henira", "plugins");
    await bundle(path.join(packs, "aa-pack", "1.0.0", "skills"), "Deploy", {
      name: "Deploy",
      description: "capitalised variant is invalid",
    });
    await fs.writeFile(
      path.join(packs, "aa-pack", "1.0.0", "skills", "deploy.md"),
      "---\nname: deploy\ndescription: valid lowercase flat sibling\n---\n\nbody\n",
    );
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners.map((skill) => skill.name)).toEqual(["deploy"]);
    expect(result.warnings.join("\n")).toContain("Deploy");
  });

  it("级 4 每包取最高版本目录（数值段比较）", async () => {
    const packs = path.join(root, "home-henira", "plugins");
    await bundle(path.join(packs, "one-pack", "1.0.0", "skills"), "old", {
      name: "old",
      description: "v1.0.0",
    });
    await bundle(path.join(packs, "one-pack", "1.10.0", "skills"), "newer", {
      name: "newer",
      description: "v1.10.0",
    });
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners.map((skill) => skill.name)).toEqual(["newer"]);
  });
});

describe("格式校验矩阵（skills.md §9 判据 2，plugins.md §4 定稿逐条）", () => {
  it("description 缺失 / 空白 / 超 1024 → 跳过 + 告警，其余照常", async () => {
    // 扁平形态仅插件包根生效（.agents 根限目录包）——坏样本用扁平写进包根
    const skills = path.join(root, "home-henira", "plugins", "val-pack", "1.0.0", "skills");
    await fs.mkdir(skills, { recursive: true });
    await fs.writeFile(
      path.join(skills, "no-desc.md"),
      "---\nname: no-desc\n---\n\nbody\n",
    );
    await fs.writeFile(
      path.join(skills, "blank-desc.md"),
      "---\nname: blank-desc\ndescription: \"   \"\n---\n\nbody\n",
    );
    await fs.writeFile(
      path.join(skills, "long-desc.md"),
      `---\nname: long-desc\ndescription: ${"甲".repeat(1025)}\n---\n\nbody\n`,
    );
    await bundle(skills, "healthy", { name: "healthy", description: "fine" });
    const result = await scanSkills(await projectRoots());
    expect(result.winners.map((skill) => skill.name)).toEqual(["healthy"]);
    const joined = result.warnings.join("\n");
    expect(joined).toContain("no-desc");
    expect(joined).toContain("blank-desc");
    expect(joined).toContain("long-desc");
  });

  it("name 缺失 / 非 kebab / 与目录名不一致 / 正文空白 → 跳过 + 告警（判据 2）", async () => {
    const skills = path.join(root, "home-henira", "plugins", "val-pack", "1.0.0", "skills");
    await fs.mkdir(skills, { recursive: true });
    await fs.writeFile(path.join(skills, "no-name.md"), "---\ndescription: d\n---\n\nbody\n");
    await fs.writeFile(
      path.join(skills, "bad-name.md"),
      "---\nname: Bad_Name\ndescription: d\n---\n\nbody\n",
    );
    await fs.mkdir(path.join(skills, "mismatch-dir"), { recursive: true });
    await fs.writeFile(
      path.join(skills, "mismatch-dir", "SKILL.md"),
      "---\nname: other-name\ndescription: d\n---\n\nbody\n",
    );
    await fs.mkdir(path.join(skills, "empty-body"), { recursive: true });
    await fs.writeFile(
      path.join(skills, "empty-body", "SKILL.md"),
      "---\nname: empty-body\ndescription: d\n---\n\n   \n",
    );
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners).toEqual([]);
    expect(result.warnings).toHaveLength(4);
  });

  it("whenToUse 透传目录、其余 frontmatter keys 进 metadata 不解释（判据 3 兼容半边）", async () => {
    const skills = path.join(root, "home-agents", "skills");
    await fs.mkdir(path.join(skills, "rich"), { recursive: true });
    await fs.writeFile(
      path.join(skills, "rich", "SKILL.md"),
      "---\nname: rich\ndescription: d\nwhenToUse: when reviewing\n" +
        "allowed-tools: read, grep\nlicense: MIT\n---\n\nbody\n",
    );
    const result = await scanSkills(await projectRoots());
    const skill = result.winners[0];
    expect(skill?.whenToUse).toBe("when reviewing");
    expect(skill?.metadata).toMatchObject({ "allowed-tools": "read, grep", license: "MIT" });
  });
});

describe("两态发现与适用范围（skills.md §9 判据 3）", () => {
  it("插件包根：目录包 + 扁平并存、同名目录包优先；.agents 根不收扁平（判据 3）", async () => {
    const packs = path.join(root, "home-henira", "plugins");
    await bundle(path.join(packs, "tool-pack", "1.0.0", "skills"), "both", {
      name: "both",
      description: "bundle wins",
    });
    await flat(path.join(packs, "tool-pack", "1.0.0", "skills"), "both");
    await flat(path.join(packs, "tool-pack", "1.0.0", "skills"), "only-flat");
    const userAgents = path.join(root, "home-agents", "skills");
    await fs.mkdir(userAgents, { recursive: true });
    await fs.writeFile(
      path.join(userAgents, "agents-flat.md"),
      "---\nname: agents-flat\ndescription: must be ignored in .agents root\n---\n\nbody\n",
    );
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners.map((skill) => skill.name).sort()).toEqual(["both", "only-flat"]);
    expect(result.winners.find((skill) => skill.name === "both")?.description).toBe(
      "bundle wins",
    );
  });
});

describe("容错与只读（skills.md §9 判据 6 / 9）", () => {
  it("坏 YAML 单文件跳过 + 告警，不拖垮其余；list 语义单测在 plugin.test（判据 6）", async () => {
    const skills = path.join(root, "home-henira", "plugins", "val-pack", "1.0.0", "skills");
    await fs.mkdir(skills, { recursive: true });
    await fs.writeFile(path.join(skills, "broken.md"), "---\nname: [unclosed\n---\n\nbody\n");
    await bundle(skills, "fine", { name: "fine", description: "survives" });
    const result = await scanSkills(
      await resolveRoots({
        cwd: projectRoot(),
        agentsHome: path.join(root, "home-agents"),
        heniraHome: path.join(root, "home-henira"),
      }),
    );
    expect(result.winners.map((skill) => skill.name)).toEqual(["fine"]);
    expect(result.warnings.join("\n")).toContain("broken.md");
  });

  it(".agents 根只读三不：扫描前后目录树零变化、零新增文件（判据 9）", async () => {
    const agentsRoot = path.join(root, "home-agents", "skills");
    await bundle(agentsRoot, "watched", { name: "watched", description: "d" });
    const before = await fs.readdir(agentsRoot, { recursive: true });
    await scanSkills(await projectRoots());
    const after = await fs.readdir(agentsRoot, { recursive: true });
    expect(after).toEqual(before);
  });

  it("根不存在 = 空来源不告警（plugins.md 槽位口径）", async () => {
    const result = await scanSkills(await projectRoots());
    expect(result.winners).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
