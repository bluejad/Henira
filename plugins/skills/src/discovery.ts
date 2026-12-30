// 五级来源发现 + 同名消解（skills.md §1–§2）。
// rank 低者胜（D-032 顺序落位）；跨级同名整名顶替 + warn（dsh 句形）；
// 同级多包按包 id 字典序、靠前者赢并告警（plugins.md §7.1 定稿）；同名比较大小写折叠。
// 校验从 plugins.md §4 定稿：name 必填 kebab 且与目录名（目录包）/ 文件名 stem（扁平）一致、
// description 非空 ≤1024、正文非空——违反 → 该技能跳过 + 告警，其余照常。
// 外部 .agents 根只读（D-020 三不）：本模块对根只 readdir / stat / readfile，零写操作。

import { promises as fs } from "node:fs";
import path from "node:path";
import type { SkillSource, SkillSummary } from "@henira/protocol";
import { splitSkillFile } from "./frontmatter.js";

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** frontmatter description 校验上限（ZCode 同值）；目录渲染另有 500 截断（两道闸，skills.md §1） */
export const MAX_DESCRIPTION_LENGTH = 1024;
/** 目录渲染截断（dsh 同值，catalog 侧使用） */
export const CATALOG_DESCRIPTION_MAX_LENGTH = 500;

/** 来源级 rank（低者胜；skills.md §2 表） */
export const RANK = {
  projectAgents: 100,
  projectPlugin: 200,
  userAgents: 300,
  userPlugin: 400,
  bundled: 500,
} as const;

/** 一个待扫描来源根 */
export interface SkillRootSpec {
  source: SkillSource;
  dir: string;
  rank: number;
  /** 级 4（多包）携带包 id——同级消解按 id 字典序（plugins.md §7.1）；单根来源缺省 */
  packId?: string;
  /** 扁平 <名字>.md 形态是否启用（仅插件包 skills/ 槽与官方随包；.agents 根限目录包） */
  allowFlat: boolean;
}

export interface RootInputs {
  cwd: string;
  agentsHome: string;
  heniraHome: string;
  /** 官方随包根（npm 包内 skills/）；缺省 = 不挂随包根 */
  bundledDir?: string;
}

/** 五级来源根落位（skills.md §2 表；级 2 项目插件包随项目级插件装配后置，v1 不挂）。
 *  级 4 每包取最高版本目录（数值段比较；多版本共存不告警——版本级不可变即多版本常态；
 *  钉版跟随挂账，skills.md §2）。 */
export async function resolveRoots(inputs: RootInputs): Promise<SkillRootSpec[]> {
  const roots: SkillRootSpec[] = [
    {
      source: "project-agents",
      dir: path.join(inputs.cwd, ".agents", "skills"),
      rank: RANK.projectAgents,
      allowFlat: false,
    },
    {
      source: "user-agents",
      dir: path.join(inputs.agentsHome, "skills"),
      rank: RANK.userAgents,
      allowFlat: false,
    },
  ];
  // 级 4：用户插件包——~/.henira/plugins/<id>/<version>/skills/
  const packsDir = path.join(inputs.heniraHome, "plugins");
  let packIds: string[] = [];
  try {
    packIds = (await fs.readdir(packsDir, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name)
      .sort((a, b) => (a < b ? -1 : 1));
  } catch (err) {
    // 目录不存在 = 没有插件包，不告警；其他错误（权限等）≠ 没有——静默等于撒谎（盲审 P3-2）
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(
        `[skills] plugins root "${packsDir}" unreadable, treated as empty: ${String(err)}`,
      );
    }
    packIds = [];
  }
  for (const packId of packIds) {
    const packDir = path.join(packsDir, packId);
    // flat 优先（D-112 一盘一份）：包根直下 skills/ 在 = 平铺形状；否则旧形状版本层取最高
    const flatSlot = path.join(packDir, "skills");
    const flatIsDir = await fs
      .stat(flatSlot)
      .then((s) => s.isDirectory())
      .catch(() => false);
    if (flatIsDir) {
      roots.push({
        source: "user-plugin",
        dir: flatSlot,
        rank: RANK.userPlugin,
        packId,
        allowFlat: true,
      });
      continue;
    }
    const version = await pickLatestVersion(packDir);
    if (version === undefined) continue;
    roots.push({
      source: "user-plugin",
      dir: path.join(packDir, version, "skills"),
      rank: RANK.userPlugin,
      packId,
      allowFlat: true,
    });
  }
  if (inputs.bundledDir !== undefined) {
    roots.push({
      source: "bundled",
      dir: inputs.bundledDir,
      rank: RANK.bundled,
      allowFlat: true,
    });
  }
  return roots;
}

/** 包目录下的版本目录取最高版本（数值段逐段比较；无版本目录 / 全非法 → undefined） */
async function pickLatestVersion(packDir: string): Promise<string | undefined> {
  let names: string[];
  try {
    names = (await fs.readdir(packDir, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name);
  } catch {
    return undefined;
  }
  const numeric = names
    .map((name) => ({ name, segments: name.split(".").map((part) => Number(part)) }))
    .filter(
      ({ segments }) => segments.length > 0 && segments.every((n) => Number.isInteger(n) && n >= 0),
    );
  if (numeric.length === 0) return undefined;
  numeric.sort((a, b) => {
    const len = Math.max(a.segments.length, b.segments.length);
    for (let i = 0; i < len; i += 1) {
      const av = a.segments[i] ?? 0;
      const bv = b.segments[i] ?? 0;
      if (av !== bv) return av - bv;
    }
    return 0;
  });
  return numeric[numeric.length - 1]?.name;
}

/** 目录包 / 扁平共用的一个已装载技能（含正文——扫描即读，清单按需从 winners 投影） */
export interface LoadedSkill extends SkillSummary {
  content: string;
}

export interface ScanResult {
  /** 消解后的赢家（名字码点序） */
  winners: LoadedSkill[];
  /** 逐条告警（被顶替 / 校验跳过 / 单根失败——调用方负责打印，账实要真话） */
  warnings: string[];
}

/** 扫描全部来源根 → 校验 → 消解。永不 reject（单根 / 单文件失败降级告警，skills.md §4 契约）。 */
export async function scanSkills(roots: readonly SkillRootSpec[]): Promise<ScanResult> {
  const warnings: string[] = [];
  const loaded: { skill: LoadedSkill; spec: SkillRootSpec; order: number }[] = [];
  let order = 0;
  for (const spec of roots) {
    try {
      for (const skill of await scanRoot(spec, warnings)) {
        loaded.push({ skill, spec, order });
        order += 1;
      }
    } catch (err) {
      warnings.push(
        `skill source "${spec.source}${spec.packId !== undefined ? `/${spec.packId}` : ""}" (${spec.dir}) skipped: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  // 消解：比较键 = 名字大小写折叠（plugins.md §7.1 定稿）；序 = rank → 包 id 字典序 → 发现序
  const sorted = [...loaded].sort((a, b) => {
    if (a.spec.rank !== b.spec.rank) return a.spec.rank - b.spec.rank;
    const ai = a.spec.packId ?? "";
    const bi = b.spec.packId ?? "";
    if (ai !== bi) return ai < bi ? -1 : 1;
    return a.order - b.order;
  });
  const byKey = new Map<string, { skill: LoadedSkill; spec: SkillRootSpec }>();
  for (const entry of sorted) {
    const key = entry.skill.name.toLowerCase();
    const existing = byKey.get(key);
    if (existing !== undefined) {
      warnings.push(
        `skill "${entry.skill.name}" from ${entry.spec.source}${entry.spec.packId !== undefined ? `/${entry.spec.packId}` : ""} ignored ` +
          `because a higher-priority skill already exists`,
      );
      continue;
    }
    byKey.set(key, entry);
  }
  const winners = [...byKey.values()]
    .map((entry) => entry.skill)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { winners, warnings };
}

/** 扫一个根：目录包 `<名>/SKILL.md`（全根可用）+ 扁平 `<名>.md`（allowFlat 时，包 / 随包根） */
async function scanRoot(spec: SkillRootSpec, warnings: string[]): Promise<LoadedSkill[]> {
  const dirents = await fs
    .readdir(spec.dir, { withFileTypes: true })
    .catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return []; // 目录不存在 = 没有该来源，不告警（plugins.md 槽位口径）
      throw err;
    });
  const out: LoadedSkill[] = [];
  for (const dirent of dirents) {
    if (dirent.isDirectory()) {
      const dirName = dirent.name;
      const file = path.join(spec.dir, dirName, "SKILL.md");
      const skill = await loadSkillFile(file, dirName, spec, warnings);
      if (skill !== undefined) out.push(skill);
      continue;
    }
    if (spec.allowFlat && dirent.isFile() && dirent.name.toLowerCase().endsWith(".md")) {
      const stem = dirent.name.slice(0, -3); // 去 ".md"
      const file = path.join(spec.dir, dirent.name);
      const skill = await loadSkillFile(file, stem, spec, warnings);
      if (skill !== undefined) out.push(skill);
    }
  }
  return out;
}

/** 装载并校验单个技能文件；任一条校验不过 → 告警 + undefined（「写错丢该项」，plugins.md §4） */
async function loadSkillFile(
  file: string,
  expectedName: string,
  spec: SkillRootSpec,
  warnings: string[],
): Promise<LoadedSkill | undefined> {
  const skip = (reason: string): undefined => {
    warnings.push(`skill "${expectedName}" (${file}) skipped: ${reason}`);
    return undefined;
  };
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    return skip(err instanceof Error ? err.message : String(err));
  }
  let split: ReturnType<typeof splitSkillFile>;
  try {
    split = splitSkillFile(raw);
  } catch (err) {
    return skip(err instanceof Error ? err.message : String(err));
  }
  if (split.data === undefined) return skip("missing frontmatter block (--- … ---)");
  const name = split.data.name;
  if (typeof name !== "string" || !SKILL_NAME.test(name)) {
    return skip(
      typeof name !== "string"
        ? "frontmatter name is required"
        : `invalid skill name "${name}" (lowercase letters, digits, hyphens)`,
    );
  }
  // name 与目录名（目录包）/ 文件名 stem（扁平）一致——大小写折叠比较（Windows 同口径）
  if (name.toLowerCase() !== expectedName.toLowerCase()) {
    return skip(`frontmatter name "${name}" does not match directory entry "${expectedName}"`);
  }
  const description = split.data.description;
  if (typeof description !== "string" || description.trim() === "") {
    return skip("frontmatter description is required");
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return skip(`frontmatter description exceeds ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  if (split.body === "") return skip("skill body is empty");
  const whenToUse = split.data.whenToUse;
  if (whenToUse !== undefined && typeof whenToUse !== "string") {
    return skip("frontmatter whenToUse must be a string");
  }
  const metadataKeys = new Set(["name", "description", "whenToUse"]);
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(split.data)) {
    if (!metadataKeys.has(key)) metadata[key] = value;
  }
  return {
    name,
    description,
    ...(typeof whenToUse === "string" && whenToUse !== "" ? { whenToUse } : {}),
    source: spec.source,
    path: file,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    content: split.body,
  };
}
