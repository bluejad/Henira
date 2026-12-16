// skill 工具（skills.md §3 激活）：模型按需加载全文。
// 输出 = <skill_content> 壳（资源基目录提示 + instructions 正文 verbatim 信任嵌入——dsh 同款；
// 名字 / 路径转义防破壳）。未知名 → 工具错误结果不抛穿。会话级去重（plugins.md 技能披露
// 语义定稿「去重与内容缓存」）：registry.loadedHash 在场 → 简短回执，不再贴全文。

import path from "node:path";
import type { ToolDefinition, ToolResult } from "@henira/protocol";
import { escapeText } from "./catalog.js";
import type { SkillsRegistry } from "./service.js";

const escapeAttr = (value: string): string => escapeText(value).replaceAll('"', "&quot;");

/** 模型可见输出壳（dsh renderSkillContent 同形：resources 提示 + instructions） */
export function renderSkillContent(name: string, baseDir: string, content: string): string {
  return [
    `<skill_content name="${escapeAttr(name)}">`,
    "<skill_resources>",
    `Base directory for this skill: ${escapeText(baseDir)}`,
    "Resolve relative paths mentioned by this skill against the base directory before " +
      "using them. Load referenced resources only as needed.",
    "</skill_resources>",
    "",
    "<skill_instructions>",
    content,
    "</skill_instructions>",
    "</skill_content>",
  ].join("\n");
}

export function makeSkillTool(
  registry: SkillsRegistry,
  /** 工种技能白名单（skills.md §7 强制位）：header.subagent.skills 在场 → 清单外一律拒绝；
   *  不依赖目录注入在场——注入缺席不破强制 */
  allowed?: readonly string[],
): ToolDefinition {
  return {
    name: "skill",
    description:
      "Load the full instructions for a skill. Call it before acting on a task that names " +
      "or clearly matches a skill in the session skill catalog.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: {
          type: "string",
          minLength: 1,
          description: "The exact skill name from the available skills list.",
        },
      },
      required: ["name"],
    },
    // 只读（读技能文件 + 内存缓存），并发安全 + 默认放行层（D-039 只读标记同款）
    isConcurrencySafe: true,
    execute: async (args: { name?: unknown }) => {
      const name = typeof args?.name === "string" ? args.name : "";
      if (name === "") {
        return {
          content: "[input] name must be a non-empty skill name from the catalog",
          isError: true,
        };
      }
      if (allowed !== undefined && !allowed.includes(name)) {
        return {
          content:
            `Skill "${name}" is not allowed for this agent kind — ` +
            `available skills: ${allowed.length > 0 ? allowed.join(", ") : "(none)"}`,
          isError: true,
        };
      }
      if (registry.loadedHash(name) !== undefined) {
        return {
          content:
            `Skill "${name}" is already loaded in this session — its instructions ` +
            "appear earlier in this conversation; follow them from there.",
        };
      }
      const definition = await registry.get(name);
      if (definition === undefined) {
        // 目录在册但装载失败（文件被删 / 无权限）与真未知名分开说——账实要真话（盲审 P3-4）
        if (registry.loadFailed(name)) {
          return {
            content: `[error] skill "${name}" failed to load — its files may have been removed or are unreadable; a warning was logged`,
            isError: true,
          };
        }
        return {
          content: `[error] unknown skill "${name}" — use an exact name from the available skills list`,
          isError: true,
        };
      }
      const baseDir = path.dirname(definition.path);
      return { content: renderSkillContent(definition.name, baseDir, definition.content) };
    },
  } as ToolDefinition;
}

/** 工具结果的 result 形状校验辅助（类型收窄用；避免 as ToolDefinition 抹掉 schema 字面量） */
export type SkillToolResult = ToolResult;
