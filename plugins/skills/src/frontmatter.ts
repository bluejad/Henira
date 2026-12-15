// SKILL.md 解析（skills.md §1）：frontmatter 切分 + YAML 解析。
// frontmatter 形状照 subagent 工种文件同款（--- … --- 围栏，yaml 包解析——
// 生态兼容优先：市面现成技能的多行 description / 引号风格都要吃得下）。

import { parse as parseYaml } from "yaml";

export interface SplitSkillFile {
  /** frontmatter 块存在且 YAML 合法时的键值表；无块 / 解析失败为 undefined（由调用方定失败语义） */
  data: Record<string, unknown> | undefined;
  /** frontmatter 之后的正文（trim 过；调用方判非空） */
  body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** 切分 SKILL.md：无 frontmatter 块 → data undefined；YAML 非法 → 抛错（调用方兜 warn-skip） */
export function splitSkillFile(raw: string): SplitSkillFile {
  const normalized = raw.replace(/^\uFEFF/, "");
  const match = FRONTMATTER.exec(normalized);
  if (match === null) {
    return { data: undefined, body: normalized.trim() };
  }
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch (err) {
    throw new Error(
      `frontmatter is not valid YAML (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("frontmatter must be a YAML mapping");
  }
  return {
    data: data as Record<string, unknown>,
    body: normalized.slice(match[0].length).trim(),
  };
}
