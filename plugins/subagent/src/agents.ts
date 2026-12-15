// 工种发现（subagent.md §6）：五级来源（项目独立 > 项目插件 > 用户独立 > 用户插件 > 内置）、
// frontmatter 解析、提权闸的原料。同名覆盖按级联顺序「后者覆盖前者」由调用方折叠——
// 本模块只产「带来源与优先级的原始清单」。
// 缺 description 跳过 + 诊断（opencode / CC 同款）；未知字段忽略 + 诊断（不拖垮整份定义）。

import { promises as fs } from "node:fs";
import path from "node:path";
import type { AgentKind, AgentKindSources } from "@henira/protocol";
import { parse as parseYaml } from "yaml";

/** 内置工种（subagent.md §6.3）：general-purpose 全工具面（宿主注册白名单已剔控制工具，
 *  `*` 补不回来）；explore 只读搜索——连 shell 都不给（ZCode 内置 Explore 固定 yolo 的
 *  教训），系统提示要求只报告发现 */
export const BUILTIN_KINDS: AgentKind[] = [
  {
    name: "general-purpose",
    description:
      "General-purpose worker for multi-step tasks: reads and writes files, runs commands, researches. Use for anything that needs the full tool face.",
    tools: ["*"],
    model: "inherit",
    prompt: "",
    source: "builtin",
  },
  {
    name: "explore",
    description:
      "Read-only search scout: greps, globs, reads files and web pages, reports findings. Cannot write files or run commands.",
    tools: ["read", "grep", "glob", "web_fetch", "web_search"],
    model: "inherit",
    prompt:
      "You are a read-only research subagent. Search and read aggressively, then report findings as your final message. Do not attempt to modify anything: you have no write or shell tools. Cite file paths (with line numbers where useful) for every claim.",
    source: "builtin",
  },
];

/** 探查结果：清单 + 诊断（跳过的文件、未知字段） */
export interface DiscoveryResult {
  kinds: AgentKind[];
  diagnostics: string[];
}

interface RawFrontmatter {
  name?: unknown;
  description?: unknown;
  tools?: unknown;
  disallowedTools?: unknown;
  skills?: unknown;
  model?: unknown;
  maxTurns?: unknown;
}

/** 顶层 .md 扫描（不递归，CC 同款）；目录缺失 = 无来源（静默） */
async function scanDir(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md"))
      .map((e) => path.join(dir, e.name))
      .sort();
  } catch {
    return [];
  }
}

/** tools / disallowedTools 双形态：数组或逗号/空格分隔字符串（subagent.md §6.2） */
function parseToolList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  }
  if (typeof value === "string") {
    return value
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter((item) => item !== "");
  }
  return undefined;
}

async function parseKindFile(
  filePath: string,
  source: AgentKind["source"],
  pluginId: string | undefined,
): Promise<{ kind?: AgentKind; diagnostic?: string }> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (err) {
    return {
      diagnostic: `${filePath}: unreadable (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (match === null) {
    return { diagnostic: `${filePath}: missing frontmatter block (--- … ---)` };
  }
  let data: RawFrontmatter;
  try {
    data = parseYaml(match[1]) as RawFrontmatter;
  } catch (err) {
    return {
      diagnostic: `${filePath}: frontmatter is not valid YAML (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  if (data === null || typeof data !== "object") {
    return { diagnostic: `${filePath}: frontmatter is empty` };
  }
  const stem = path.basename(filePath).replace(/\.md$/i, "");
  // description 必填（模型选择的唯一依据）：缺失跳过 + 诊断，不产代理
  if (typeof data.description !== "string" || data.description.trim() === "") {
    return { diagnostic: `${filePath}: missing required "description" — skipped` };
  }
  // 插件工种一律 pluginId:name（不做裸名别名——防插件覆盖用户/项目工种，subagent.md §6.1）
  const baseName =
    typeof data.name === "string" && data.name.trim() !== "" ? data.name.trim() : stem;
  const name = pluginId === undefined ? baseName : `${pluginId}:${baseName}`;
  // skills = 工种级技能白名单（skills.md §7 定稿）：数组 / 逗号空格字符串双形态（tools 同款
  // parseToolList）；非法类型诊断忽略。缺省 = 不裁剪；声明 = 子会话技能面 = 清单
  const known = new Set([
    "name",
    "description",
    "tools",
    "disallowedTools",
    "model",
    "maxTurns",
    "skills",
  ]);
  const unknownFields = Object.keys(data).filter((key) => !known.has(key));
  const diagnostics: string[] = [];
  if (unknownFields.length > 0) {
    diagnostics.push(
      `${filePath}: unknown frontmatter fields ignored (${unknownFields.join(", ")})`,
    );
  }
  const maxTurns =
    typeof data.maxTurns === "number" && Number.isInteger(data.maxTurns) && data.maxTurns > 0
      ? data.maxTurns
      : undefined;
  if (data.maxTurns !== undefined && maxTurns === undefined) {
    diagnostics.push(`${filePath}: "maxTurns" must be a positive integer — ignored`);
  }
  const skills = parseToolList(data.skills);
  if (data.skills !== undefined && skills === undefined) {
    diagnostics.push(
      `${filePath}: "skills" must be an array or a comma/space separated string — ignored`,
    );
  }
  const model =
    data.model === undefined || data.model === "inherit"
      ? "inherit"
      : typeof data.model === "string" && data.model.trim() !== ""
        ? data.model.trim()
        : "inherit";
  return {
    kind: {
      name,
      description: data.description.trim(),
      tools: parseToolList(data.tools),
      disallowedTools: parseToolList(data.disallowedTools),
      ...(skills !== undefined ? { skills } : {}),
      model,
      maxTurns,
      prompt: raw.slice(match[0].length).trim(),
      source,
    },
    ...(diagnostics.length > 0 ? { diagnostic: diagnostics.join("; ") } : {}),
  };
}

/** 五级发现（subagent.md §6.1）：返回按「优先级从低到高」排序的清单——同名折叠时后者
 *  覆盖前者（调用方 reduce 即得最终表）。内置最先（最低），插件 / 用户 / 项目依次入列。 */
export async function discoverKinds(sources: AgentKindSources): Promise<DiscoveryResult> {
  const kinds: AgentKind[] = [...BUILTIN_KINDS];
  const diagnostics: string[] = [];
  // 用户插件 agents/（<pluginRoot>/<id>/<version>/agents）
  for (const plugin of sources.plugins ?? []) {
    for (const filePath of await scanDir(plugin.dir)) {
      const parsed = await parseKindFile(filePath, "plugin", plugin.pluginId);
      if (parsed.kind !== undefined) kinds.push(parsed.kind);
      if (parsed.diagnostic !== undefined) diagnostics.push(parsed.diagnostic);
    }
  }
  // 用户独立（~/.henira/agents；裸名）
  if (sources.userDir !== undefined) {
    for (const filePath of await scanDir(sources.userDir)) {
      const parsed = await parseKindFile(filePath, "user", undefined);
      if (parsed.kind !== undefined) kinds.push(parsed.kind);
      if (parsed.diagnostic !== undefined) diagnostics.push(parsed.diagnostic);
    }
  }
  // 项目独立（<cwd>/.henira/agents；裸名）——最高优先级
  if (sources.projectDir !== undefined) {
    for (const filePath of await scanDir(sources.projectDir)) {
      const parsed = await parseKindFile(filePath, "project", undefined);
      if (parsed.kind !== undefined) kinds.push(parsed.kind);
      if (parsed.diagnostic !== undefined) diagnostics.push(parsed.diagnostic);
    }
  }
  return { kinds, diagnostics };
}

/** 同名折叠（后者覆盖前者——发现顺序即优先级从低到高） */
export function collapseKinds(kinds: AgentKind[]): AgentKind[] {
  const byName = new Map<string, AgentKind>();
  for (const kind of kinds) byName.set(kind.name, kind);
  return [...byName.values()];
}
