// plugin_manager 工具面（M7 / D-105 决定 2+3；D-111 放行卡；D-112 批 1 npm 来源）：
// 插件管理动作的会话内入口。能力住宿主（pluginAdmin 缝），本件只做形状与输出（D-049
// 工具件形状，fs-tools 同款纯适配器）。权限类：非只读——enable/disable/remove 逐次
// 审批；install/confirm/restore-defaults 经缝监听器免薄审批（拷贝无执行，真门 = 工具内
// 放行卡，D-111 §5.1 决定 3/4）；输出有界；回执 = application + nextStep 静态码表
// （protocol PLUGIN_NEXT_STEP，查表拼装不是生成句）。
// 铁律随工具走（dsh plugin-development 同精神）：模型只写自己 workspace，安装由本工具
// 搬运——直接手写 Henira 家目录的每一次落盘都要单独审批，别那么干。

import { randomUUID } from "node:crypto";
import {
  PLUGIN_NEXT_STEP,
  type PluginAdminService,
  type PluginChangeReceipt,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from "@henira/protocol";

/** 放行卡挂起面（D-111 §5.1）：工具工厂只吃这三个能力（index.ts 从 cordis 服务装配，
 *  测试用桩）——账本落账 / 交互挂起 / 当前回合跟踪。结构化最小类型，不拖全量服务面。 */
export interface PluginManagerIo {
  appendEvent(event: { type: string; data: Record<string, unknown> }): Promise<void>;
  ask(
    req: { kind: "approval"; requestId: string; toolName: string; args: unknown; reason?: string },
    signal?: AbortSignal,
  ): Promise<{ kind: string; decision?: string }>;
  /** 当前回合跟踪（turn/start + step/start 事件跟踪；未在回合内 = undefined） */
  position(): { turn?: string; step?: number } | undefined;
}

/** 放行门结果（D-111 §5.1）：no-gate = 无可放行面（纯内容包 / 已放行 / 未知 id）；
 *  declined = 用户拒/取消（fail-closed，ask_user 同收口）；receipt = 批准后的放行回执 */
type GateOutcome =
  | { kind: "no-gate" }
  | { kind: "declined" }
  | { kind: "receipt"; receipt: PluginChangeReceipt };

/** 放行门（D-111 §5.1 决定 2）：预览非空才弹卡——先落 approval/asked 行，interaction.ask
 *  挂起等答案（复用审批交互全管线：徽标/键盘/断线恢复），答案落 approval/decided 行；
 *  批准 → admin.release 写三份放行记录。无交互面（io 缺席）= 跳过弹卡保持现状语义。 */
async function runReleaseGate(
  admin: PluginAdminService,
  io: PluginManagerIo | undefined,
  toolCtx: ToolContext,
  packId: string,
): Promise<GateOutcome> {
  if (io === undefined) return { kind: "no-gate" };
  const preview = await admin.releasePreview(packId);
  if (preview === undefined) return { kind: "no-gate" };
  const requestId = randomUUID();
  const args = { action: "release", pack: preview };
  const reason = "插件代码放行确认：批准后该包的引擎/钩子/MCP 全部生效；拒绝则保持待确认（不可用）";
  const pos = io.position();
  const posData = (): Record<string, unknown> =>
    pos === undefined
      ? {}
      : {
          ...(pos.turn !== undefined ? { turn: pos.turn } : {}),
          ...(pos.step !== undefined ? { step: pos.step } : {}),
        };
  await io.appendEvent({
    type: "approval/asked",
    data: {
      ...posData(),
      requestId,
      // 账本校验要求 callId（R202/D-085：卡片按此回查 tool 行）；真实调用 id 在场用真值
      callId: toolCtx.callId ?? requestId,
      tool: "plugin_manager",
      argsDigest: `release ${preview.id}@${preview.version}`,
      args,
      reason,
    },
  });
  // 裁决词表（protocol DECISIONS）：allowed-once = 批准；rejected/unavailable = 拒；
  // cancelled / 缺席 / 抛错 → 取消（fail-closed：没人能答就当用户取消，ask_user 同收口）
  let wire: "allowed-once" | "rejected" | "cancelled" = "cancelled";
  try {
    const answer = await io.ask(
      { kind: "approval", requestId, toolName: "plugin_manager", args, reason },
      toolCtx.signal,
    );
    if (answer.kind === "approval") {
      if (answer.decision === "allowed-once") wire = "allowed-once";
      else if (answer.decision === "rejected" || answer.decision === "unavailable") {
        wire = "rejected";
      }
    }
  } catch {
    // 交互面缺席 / 抛错 → 与取消同收口
  }
  // 落账顺序=先放行后 decided（批旧放新防线，2026-12-30 审查 P1）：release 内部现扫核对
  // 卡上预览，不符 fail-closed 不写放行记录——允许未兑现，decided 按 unavailable 落账
  let decision: "allowed-once" | "rejected" | "cancelled" | "unavailable" = wire;
  let receipt: PluginChangeReceipt | undefined;
  if (wire === "allowed-once") {
    try {
      receipt = await admin.release(packId, preview);
    } catch (err) {
      console.warn(
        `[plugin-manager] 放行落账失败 ${packId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (
      receipt === undefined ||
      (receipt.application !== "applied" && receipt.application !== "already-installed")
    ) {
      decision = "unavailable";
    }
  }
  await io.appendEvent({
    type: "approval/decided",
    data: {
      ...posData(),
      requestId,
      callId: toolCtx.callId ?? requestId,
      decision,
    },
  });
  if (receipt === undefined || decision !== "allowed-once") return { kind: "declined" };
  return { kind: "receipt", receipt };
}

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

/** plugin_manager 工具（动作面：list / install / confirm / enable / disable / remove /
 *  restore-defaults；D-112 批 1：install 二路来源（npm 包名 / 本地目录），set_version
 *  随版本钉退役——换版本 = 卸载重装一 id 一份）。内容槽刷新职责住宿主 pluginAdmin 缝
 *  （装成功宿主刷全部在订会话并等完才回执——2026-12-22 审查批双刷收口：工具面不再自刷，
 *  避免同一条目录扫两遍 + 两路漂移）。io 缺省 = 无放行卡面（旧调用方 / 嵌入形态）：
 *  install/confirm 语义退回「装完待确认」，回执 awaitingConfirm 说真话。 */
export function pluginManagerTool(admin: PluginAdminService, io?: PluginManagerIo): ToolDefinition {
  return {
    name: "plugin_manager",
    description:
      "Manage installed Henira plugins: list them (id, version, source, lifecycle state, " +
      "assembly warnings), install a pack (from an npm package name or a local directory), " +
      "confirm a pending pack's release, enable or disable one, remove one, or restore the " +
      "official default packs that are missing. Author packs only inside your workspace and " +
      "install them with the install action — never write into the Henira home directory " +
      "yourself. enable/disable/remove need user approval; install and confirm do not ask " +
      "first — instead the user gets a release card inside the call and must approve it " +
      "there. Installing the same pack again brings its new version in (one version per pack " +
      "on disk; there is no version pinning). Call only when the result decides your next step.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "install", "confirm", "enable", "disable", "remove", "restore-defaults"],
          description: "Management action to perform.",
        },
        name: {
          type: "string",
          description:
            "What to install (install only, npm route): an npm package name — the @henira " +
            "scope or a plain non-scoped name — or a git source: github:user/repo shorthand, " +
            "a GitHub web URL, or any npm-supported git URL. The latest published version " +
            "is installed unless version is given (npm names only; git sources install the " +
            "default branch, pin one with #ref at the end of the spec). Installing from a " +
            "git source runs that repository's prepare/build scripts at install time (npm " +
            "convention) — only install from sources you trust.",
        },
        source: {
          type: "string",
          description:
            "Absolute path of the pack directory to install (install only, local route). The " +
            "pack root is the directory holding package.json; the tool copies it into the " +
            "Henira home.",
        },
        version: {
          type: "string",
          description:
            "Exact npm version to install (install npm-name route only; default = latest). " +
            "Git sources take no version — pin with #ref inside the spec instead.",
        },
        id: {
          type: "string",
          description:
            "Plugin id (confirm / enable / disable / remove). confirm raises the release card " +
            "for a pack whose code is pending approval.",
        },
      },
      required: ["action"],
    },
    execute: async (args: Args, ctx: ToolContext): Promise<ToolResult> => {
      const action = args.action;
      switch (action) {
        case "list": {
          const snapshot = await admin.snapshot();
          return { content: renderSnapshot(snapshot) };
        }
        case "install": {
          const npmName = asId(args.name);
          const source = asId(args.source);
          if ((npmName === undefined) === (source === undefined)) {
            return {
              content:
                '[error] install requires exactly one of "name" (npm package) or "source" (absolute pack directory)',
              isError: true,
            };
          }
          const npmVersion = asId(args.version);
          const receipt =
            npmName !== undefined
              ? await admin.installFromNpm(npmName, npmVersion)
              : await admin.installFromDirectory(source as string);
          // 内容槽刷新在宿主缝内已完成并等完（协议缝契约）——工具面只透传回执
          if (receipt.application === "failed" || receipt.application === "already-installed") {
            return { content: renderReceipt("install", receipt) };
          }
          // 放行卡（D-111）：拷贝完成后当场弹；批准 → 三份放行记录写入、回执升级 applied
          const gate = await runReleaseGate(admin, io, ctx, receipt.id ?? "");
          if (gate.kind === "receipt") {
            return {
              content: renderReceipt("install", {
                ...receipt,
                application: "applied",
                nextStep: PLUGIN_NEXT_STEP.appliedChange,
              }),
            };
          }
          if (gate.kind === "declined") {
            return {
              content: renderReceipt("install", {
                ...receipt,
                application: "awaiting-confirm",
                nextStep: PLUGIN_NEXT_STEP.awaitingConfirm,
              }),
            };
          }
          return { content: renderReceipt("install", receipt) };
        }

        case "restore-defaults": {
          const result = await admin.restoreDefaults();
          const lines = [
            `restore-defaults → installed ${result.installed.length}, skipped ${result.skipped.length} (already on disk), failed ${result.failed.length}`,
            ...(result.installed.length > 0 ? [`installed: ${result.installed.join(", ")}`] : []),
            ...result.failed.map((f) => `failed ${f.id}: ${f.reason}`),
          ];
          return { content: lines.join("\n") };
        }
        case "confirm": {
          const id = asId(args.id);
          if (id === undefined) {
            return { content: '[error] confirm requires "id"', isError: true };
          }
          const gate = await runReleaseGate(admin, io, ctx, id);
          if (gate.kind === "receipt") {
            return { content: renderReceipt("confirm", gate.receipt) };
          }
          if (gate.kind === "declined") {
            return {
              content: renderReceipt("confirm", {
                id,
                application: "awaiting-confirm",
                nextStep: PLUGIN_NEXT_STEP.awaitingConfirm,
              }),
            };
          }
          // no-gate：区分未知 id 与「无可放行面（已放行/纯内容包）」——快照现查说真话
          const snapshot = await admin.snapshot();
          const known = snapshot.plugins.some((p) => p.id === id);
          return known
            ? {
                content: renderReceipt("confirm", {
                  id,
                  application: "already-installed",
                  nextStep: PLUGIN_NEXT_STEP.alreadyInstalled,
                }),
              }
            : {
                content: renderReceipt("confirm", {
                  id,
                  application: "failed",
                  reason: "[not-found] No such plugin is installed on disk.",
                }),
                isError: true,
              };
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
        default:
          return { content: `[error] unknown action "${String(action)}"`, isError: true };
      }
    },
  };
}
