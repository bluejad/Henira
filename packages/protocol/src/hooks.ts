// hooks 槽位契约（interfaces.md §hooks，hooks 批 2026-12-17）：配置条目 + 白名单 +
// 馈送形状。plugin-hooks 是挂缝读者件（不占槽位、不注册工具）——config-loader 扫
// hooks/ 槽（mcp readMcpSlots 同款）产出 HookFeed 馈送工厂；语义单主 [dsh]
// hook-protocol + hooks-claude-code 桥（hooks.md §0 对照表），设计文档 docs/20-architecture/hooks.md。

/** 生态事件白名单（dsh CC 桥 CC-c:11-19 同构七名）：白名单外条目跳过 + 告警 */
export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SubagentStart",
  "SubagentStop",
] as const;
export type HookEventName = (typeof HOOK_EVENTS)[number];

/** 单条命令钩子（plugins.md §4 hooks/<名>.json 定稿形状；聚合 hooks.json 归一后的同形） */
export interface HookConfig {
  event: HookEventName;
  /** 三态 matcher（dsh HP-matcher.ts:13-65 同构）：缺省/''/'*' 全匹配；
   *  纯 [A-Za-z0-9_|]+ 字面竖线枚举精确；其余非锚定正则（大小写敏感） */
  matcher?: string;
  type: "shell" | "process";
  /** shell 型 = 命令行（经 shell 服务）；process 型 = 可执行文件（argv 直启，args 随行） */
  command: string;
  args?: readonly string[];
  /** 秒；缺省 600（dsh HP-runner.ts:20） */
  timeout?: number;
  statusMessage?: string;
}

/** 宿主 → plugin-hooks 馈送（D-064 mcpServers 同款）：config-loader 扫描产出，
 *  command 原文未做模板替换——${HENIRA_PLUGIN_ROOT} 等由读者件装配期展开（D-047 认读清单） */
export interface HookFeed {
  pluginId: string;
  /** 版本目录（${HENIRA_PLUGIN_ROOT} 替换源） */
  pluginRoot: string;
  hooks: readonly HookConfig[];
}
