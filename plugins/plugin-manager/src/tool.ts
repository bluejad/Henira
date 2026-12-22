// plugin_manager 工具定义（M7 / D-105）：插件管理动作的会话内入口。能力住宿主
// （pluginAdmin 缝），本件只做形状与输出（D-049 工具件形状，fs-tools 同款纯适配器）。
// 权限类：非只读——每个动作逐次审批（dsh 同形：无 Full access 时含 list 在内每动作弹卡，
// 「只在结果决定下一步时才调用」）；输出有界（行数与告警封顶 + 截断注记）。

import type { PluginAdminService, ToolContext, ToolDefinition, ToolResult } from "@henira/protocol";

/** 行数 / 告警 / 描述截断上限（有界输出：摘要 + 截断注记，不倾全量） */
const MAX_ROWS = 100;
const MAX_WARNINGS = 10;
const MAX_DESCRIPTION = 96;

/** 单行渲染：`id@version [来源] 状态（原因）— 描述首句`；禁用态加 [disabled] 标记 */
function renderRow(row: {
  id: string;
  version: string;
  source: string;
  state: string;
  reason?: string;
  description?: string;
  enabled: boolean;
}): string {
  const head = `${row.id}@${row.version} [${row.source}] ${row.state}`;
  const reason = row.reason !== undefined ? `（${row.reason}）` : "";
  const disabled = row.enabled ? "" : " [disabled]";
  const description =
    row.description !== undefined && row.description.trim() !== ""
      ? ` — ${[...row.description.trim()].slice(0, MAX_DESCRIPTION).join("")}`
      : "";
  return `- ${head}${reason}${disabled}${description}`;
}

/** 快照 → 模型可见文本（有界：超限截断 + 注记） */
export function renderSnapshot(snapshot: {
  plugins: Array<{
    id: string;
    version: string;
    source: string;
    state: string;
    reason?: string;
    description?: string;
    enabled: boolean;
  }>;
  warnings: string[];
}): string {
  const plugins = snapshot.plugins;
  const shown = plugins.slice(0, MAX_ROWS);
  const lines = shown.map(renderRow);
  if (plugins.length > shown.length) {
    lines.push(`(+${plugins.length - shown.length} more plugins not shown)`);
  }
  const out: string[] = [`${plugins.length} plugin(s):`, ...lines];
  if (snapshot.warnings.length > 0) {
    const shownWarnings = snapshot.warnings.slice(0, MAX_WARNINGS);
    out.push(
      `warnings (${snapshot.warnings.length}):`,
      ...shownWarnings.map((w) => `- ${w}`),
      ...(snapshot.warnings.length > shownWarnings.length
        ? [`(+${snapshot.warnings.length - shownWarnings.length} more warnings not shown)`]
        : []),
    );
  }
  return out.join("\n");
}

/** plugin_manager 工具（v1 动作面 = list 读快照；安装/启停/卸载/换版随 ③④ 扩入枚举） */
export function pluginManagerTool(admin: PluginAdminService): ToolDefinition {
  return {
    name: "plugin_manager",
    description:
      "Inspect installed Henira plugins: id, version, source (official or installed pack), " +
      "lifecycle state, and assembly warnings. Read-only inspection; every call needs user approval.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list"],
          description: "Management action to perform.",
        },
      },
      required: ["action"],
    },
    execute: async (args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> => {
      const action = args.action;
      if (action !== "list") {
        return { content: `[error] unknown action "${String(action)}"`, isError: true };
      }
      const snapshot = await admin.snapshot();
      return { content: renderSnapshot(snapshot) };
    },
  };
}
