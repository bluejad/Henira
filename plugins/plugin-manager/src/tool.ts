// plugin_manager 工具面（M7 / D-105 决定 2+3）：插件管理动作的会话内入口。能力住宿主
// （pluginAdmin 缝），本件只做形状与输出（D-049 工具件形状，fs-tools 同款纯适配器）。
// 权限类：非只读——每个动作逐次审批（dsh 同形：无 Full access 时含 list 在内每动作弹卡，
// 「只在结果决定下一步时才调用」）；输出有界；回执 = application + nextStep 静态码表
// （protocol PLUGIN_NEXT_STEP，查表拼装不是生成句）。
// 铁律随工具走（dsh plugin-development 同精神）：模型只写自己 workspace，安装由本工具
// 搬运——直接手写 Henira 家目录的每一次落盘都要单独审批，别那么干。

import type {
  PluginAdminService,
  PluginChangeReceipt,
  ToolContext,
  ToolDefinition,
  ToolResult,
} from "@henira/protocol";

/** 行数 / 告警 / 描述截断上限（有界输出：摘要 + 截断注记，不倾全量） */
const MAX_ROWS = 100;
const MAX_WARNINGS = 10;
const MAX_DESCRIPTION = 96;

/** 单行渲染：`id@version [来源] 状态（原因）— 描述首句`；禁用态加 [disabled] 标记。
 *  M8 / D-106：补丁行渲染盖谁与状态（`overrides: tool:x [applied]`）、官方行渲染被覆盖
 *  （`overridden by <packId>: tool:x`）——模型装补丁包读回执即可对表 */
function renderRow(row: {
  id: string;
  version: string;
  source: string;
  state: string;
  reason?: string;
  description?: string;
  enabled: boolean;
  patches?: Array<{ kind: string; name: string; status: string }>;
  overridden?: Array<{ byId: string; kind: string; name: string }>;
}): string {
  const head = `${row.id}@${row.version} [${row.source}] ${row.state}`;
  const reason = row.reason !== undefined ? `（${row.reason}）` : "";
  const disabled = row.enabled ? "" : " [disabled]";
  const description =
    row.description !== undefined && row.description.trim() !== ""
      ? ` — ${[...row.description.trim()].slice(0, MAX_DESCRIPTION).join("")}`
      : "";
  const patches =
    row.patches !== undefined && row.patches.length > 0
      ? ` overrides: ${row.patches.map((p) => `${p.kind}:${p.name} [${p.status}]`).join(", ")}`
      : "";
  const overridden =
    row.overridden !== undefined && row.overridden.length > 0
      ? ` overridden by ${[...new Set(row.overridden.map((o) => o.byId))].join(", ")}: ${row.overridden.map((o) => `${o.kind}:${o.name}`).join(", ")}`
      : "";
  return `- ${head}${reason}${disabled}${description}${patches}${overridden}`;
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
    /** M8 / D-106 行级覆盖（PluginAdminRow 镜像）：补丁行盖谁 + 官方行被覆盖 */
    patches?: Array<{ kind: string; name: string; status: string }>;
    overridden?: Array<{ byId: string; kind: string; name: string }>;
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

/** 变更回执 → 模型可见文本（application 权威 + nextStep 一句；失败 reason 带类因码；
 *  M8 / D-106：overrides = 盖谁清单随回执透出） */
export function renderReceipt(action: string, receipt: PluginChangeReceipt): string {
  const target =
    receipt.id !== undefined
      ? `${receipt.id}${receipt.version !== undefined ? `@${receipt.version}` : ""}`
      : "";
  const head = `${action}${target !== "" ? ` ${target}` : ""} → ${receipt.application}`;
  if (receipt.application === "failed") {
    return `${head}\nreason: ${receipt.reason ?? "unknown"}`;
  }
  const overrides =
    receipt.overrides !== undefined && receipt.overrides.length > 0
      ? `\noverrides: ${receipt.overrides.join(", ")}`
      : "";
  return receipt.nextStep !== undefined
    ? `${head}${overrides}\nnext: ${receipt.nextStep}`
    : `${head}${overrides}`;
}

type Args = Record<string, unknown>;

const asId = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** plugin_manager 工具（动作面：list / install / enable / disable / remove / set_version）。
 *  内容槽刷新职责住宿主 pluginAdmin 缝（装成功宿主刷全部在订会话并等完才回执——
 *  2026-12-22 审查批双刷收口：工具面不再自刷，避免同一条目录扫两遍 + 两路漂移） */
export function pluginManagerTool(admin: PluginAdminService): ToolDefinition {
  return {
    name: "plugin_manager",
    description:
      "Manage installed Henira plugins: list them (id, version, source, lifecycle state, " +
      "assembly warnings), install a pack from a local directory, enable or disable one, " +
      "remove one, or pin its version. Author packs only inside your workspace and install " +
      "them with the install action — never write into the Henira home directory yourself. " +
      "Every call needs user approval; call it only when the result decides your next step.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "install", "enable", "disable", "remove", "set_version"],
          description: "Management action to perform.",
        },
        source: {
          type: "string",
          description:
            "Absolute path of the pack directory to install (install only). The pack root is " +
            "the directory holding package.json; the tool copies it into the Henira home.",
        },
        id: { type: "string", description: "Plugin id (enable / disable / remove / set_version)." },
        version: {
          type: "string",
          description: "Version to pin (set_version only); it must already be installed on disk.",
        },
      },
      required: ["action"],
    },
    execute: async (args: Args, _ctx: ToolContext): Promise<ToolResult> => {
      const action = args.action;
      switch (action) {
        case "list": {
          const snapshot = await admin.snapshot();
          return { content: renderSnapshot(snapshot) };
        }
        case "install": {
          const source = asId(args.source);
          if (source === undefined) {
            return {
              content: '[error] install requires "source" (absolute pack directory)',
              isError: true,
            };
          }
          const receipt = await admin.installFromDirectory(source);
          // 内容槽刷新在宿主缝内已完成并等完（协议缝契约）——工具面只透传回执
          return { content: renderReceipt("install", receipt) };
        }
        case "enable":
        case "disable": {
          const id = asId(args.id);
          if (id === undefined) {
            return { content: `[error] ${action} requires "id"`, isError: true };
          }
          return {
            content: renderReceipt(action, await admin.setEnabled(id, action === "enable")),
          };
        }
        case "remove": {
          const id = asId(args.id);
          if (id === undefined) {
            return { content: '[error] remove requires "id"', isError: true };
          }
          return { content: renderReceipt("remove", await admin.removePlugin(id)) };
        }
        case "set_version": {
          const id = asId(args.id);
          const version = asId(args.version);
          if (id === undefined || version === undefined) {
            return { content: '[error] set_version requires "id" and "version"', isError: true };
          }
          return {
            content: renderReceipt("set_version", await admin.setVersion(id, version)),
          };
        }
        default:
          return { content: `[error] unknown action "${String(action)}"`, isError: true };
      }
    },
  };
}
