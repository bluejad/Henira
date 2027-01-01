// 形态一：进程内 runtime（③零服务——hosts.md §1：无 server、无端口、一次性任务 / 嵌入）。
// 装配三步 ①③（引擎五件编程聚合 + settings.plugins enabled 过滤——与 examples / server 同一
// 语义）；InteractionService 缺省 = fail-closed 自动拒（没人应答一律拒，packages.md 槽位归属），
// 嵌入方可整只替换。不写 server.json、不开端口——宿主职责到此为止。

import { createHash, randomBytes } from "node:crypto";
import { existsSync, promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_PRESET_IDS,
  CORE_RESERVED_IDS,
  compareVersions,
  createConfigService,
  Dictionary,
  defaultPreset,
  detectInstalled,
  expandMcpServers,
  globalPermissionsPath,
  HOST_COUPLED_OUTER_IDS,
  INNER_PRESET_IDS,
  installPlugin,
  invalidateShipModule,
  loadShipModule,
  npmLatestVersion,
  OUTER_PRESET_IDS,
  PATCH_PROTECTED_PLUGIN_IDS,
  type PluginEntry,
  type PluginSettingsEntry,
  type PluginSource,
  type PluginState,
  type PreparePatches,
  type PrepareResult,
  parseResourceAddress,
  preparePlugins,
  projectPermissionsPath,
  readPermissionRules,
  pluginDataUsage as readPluginDataUsage,
  removePermissionRule,
  SNAPSHOT,
  scanUiAssets,
  scrubSpawnEnv,
  removePluginData as wipePluginData,
  withToolOwner,
  workspacePackageVersion,
} from "@henira/config-loader";
import type { ServiceDefinition } from "@henira/kernel";
import { createHarness } from "@henira/kernel";
import { approvalPlugin, sessionAllowance } from "@henira/plugin-approval";
import { llmPlugin } from "@henira/plugin-llm";
import { loopPlugin } from "@henira/plugin-loop";
import { pluginManagerPlugin } from "@henira/plugin-manager";
import {
  atomicWriteFile,
  browseDirectories,
  DirRegistry,
  forkSession,
  isProjectKey,
  projectKey,
  SESSION_LOG_FILE,
  type SessionHandle,
  sameCwd,
  seedForkLedger,
  sessionPlugin,
} from "@henira/plugin-session";
import { toolsPlugin } from "@henira/plugin-tools";
import {
  type AgentHostService,
  asHeniraContext,
  type CommandInfo,
  type CommandService,
  type CompactionResponse,
  type CompactionService,
  type Delta,
  decodeUtf8Prefix,
  deriveSessionTitle,
  type GlobalUiState,
  type GoalActionResult,
  type GoalEditPatch,
  GoalError,
  type GoalService,
  type HookFeed,
  type InteractionAnswer,
  type InteractionRequest,
  type InteractionService,
  type LlmService,
  type LoopEvent,
  looksBinary,
  type PermissionProjectSummary,
  type PermissionProjectView,
  type PermissionRule,
  type PermissionRulesView,
  type PermissionSnapshot,
  PLUGIN_ACTION_FAILURE,
  PLUGIN_NEXT_STEP,
  type PluginAdminService,
  type PluginChangeReceipt,
  type PluginUpdateReport,
  Projection,
  type QueuedPrompt,
  type ReleasePreview,
  type ResourceReply,
  reasoningCapability,
  rebuildProjection,
  type ServerFrame,
  type SessionEvent,
  type SessionState,
  type SessionSummary,
  type SessionUiState,
  type SkillSummary,
  type SubagentActivity,
  type SubagentService,
  type SubagentSnapshot,
  sliceRowsPage,
  WORKSPACE_FILE_MAX_BYTES,
  type WorkspaceFileContent,
} from "@henira/protocol";
import {
  type CustomProviderInput,
  frameQueue,
  type HeniraFacade,
  type ModelCatalog,
  type ProviderModelEntry,
} from "./facade.js";
import {
  isPluginEnabled,
  listCredentialProviders,
  type ModelsFile,
  readCredentialValues,
  readModelsFile,
  readSettings,
  removeCredential,
  setPluginSetting,
  writeCredential,
  writeModelsFile,
  writeSettings,
} from "./settings.js";

/** projects.json 条目是手可改文件：与 server 的 usableDir 同口径窄化（坏条目不进视图） */
function usableProjectDir(dir: {
  id: string;
  key: string;
  cwd: string;
  displayName: string;
}): boolean {
  return (
    typeof dir.id === "string" &&
    dir.id !== "" &&
    isProjectKey(dir.key) &&
    typeof dir.cwd === "string" &&
    dir.cwd !== "" &&
    typeof dir.displayName === "string"
  );
}

export interface RuntimeOptions {
  /** 运行数据目录（默认 ~/.henira；测试 / 多实例隔离用 HENIRA_HOME 语义） */
  dataDir?: string;
  /** 全局配置目录（默认 ~/.henira/config） */
  globalDir?: string;
  /** InteractionService 整只替换（嵌入方接自己的交互面；缺省 fail-closed 自动拒） */
  interaction?: ServiceDefinition<InteractionService>;
  /** llm 槽位替换（测试 / demo；默认官方 llmPlugin） */
  llm?: ServiceDefinition<LlmService>;
  /** 工具注册（嵌入方组合面——每个新建会话注册；缺省空） */
  tools?: readonly import("@henira/protocol").ToolDefinition[];
  /** 基础插件清单（henira.config.ts 的 plugins；非空 = 听它的，空/缺省 = 出厂清单。
   *  条目 definition 在场 = 替换该官方件的实现；目录件由 preparePlugins 发现追加） */
  plugins?: readonly PluginEntry[];
  /** settings.json 未写 model 时的缺省模型（--mock demo 用 "mock/mock"） */
  defaultModel?: string;
}

/** 壳核心六件（D-112 审查批 P2 单源化）：原手写 6 件字面集——server 侧批 1 起单源
 *  INNER_PRESET_IDS，sdk 三组判定源（locked）/停用/卸载守卫骑在这份集合上，字面集会在
 *  内圈名单演化时静默漂移。config-loader 是既有依赖，直接 import 同一份。
 *  待遇：不给关/不可卸载（换版本 = 卸载重装一盘一份，版本钉已退役；plugin-manager
 *  自保护 = 不可被自己停用/卸载）。 */
const OFFICIAL_PLUGIN_IDS: ReadonlySet<string> = INNER_PRESET_IDS;

const CORE_SLOT_NAMES = new Set([
  "session",
  "tools",
  "llm",
  "approval",
  "loop",
  "interaction",
  "config",
  "mcp",
  "fs",
  "shell",
  "subagents",
  "agentHost",
  "pluginAdmin",
]);

// 出厂清单 id（保留字）改从 config-loader 导入（M8：工具盖 officialIds 判据同源单源化）——
// 原本地派生定义删除，defaultPreset 加件两边自动生效的语义不变

/** 外圈件工厂取用（D-112 批 2，server #outerFactory 同构模块级版）：entry.definition
 *  显式替换（D-022 TS 补丁）优先；缺件降级告警。dataDir = 运行数据根（盘上包根上级，
 *  缺省 ~/.henira——SDK 嵌入形态无显式 dataDir 时与官方缺省同源）。 */
async function outerFactory(
  entry: PluginEntry,
  factory: string,
  dataDir: string | undefined,
  ...args: unknown[]
): Promise<ServiceDefinition<unknown> | undefined> {
  if (entry.definition !== undefined) return entry.definition;
  const pluginRoot = path.join(dataDir ?? path.join(os.homedir(), ".henira"), "plugins");
  const mod = await importOuterModule(entry.id, pluginRoot);
  if (mod === undefined) {
    console.warn(
      `[sdk] 插件：${entry.id} 缺件——npm 第二来源未拉到（恢复默认可装回；dev 态应有 workspace 链接）——跳过`,
    );
    return undefined;
  }
  const fn = mod[factory] as ((...a: unknown[]) => unknown) | undefined;
  if (typeof fn !== "function") {
    console.warn(`[sdk] 插件：${entry.id} 包缺工厂 ${factory}——包异常，跳过`);
    return undefined;
  }
  return fn(...args) as ServiceDefinition<unknown>;
}

/** 官方清单条目 → 内置工厂（与 server #builtinDefinition 同构；llm 替换经入参传递） */
async function builtinDefinition(
  entry: PluginEntry,
  ctx: {
    id: string;
    cwd: string;
    directory: string;
    /** 运行数据目录（plugin-commands heniraHome 用——整体审查 P1-1：runtime 缺 case 致命令面恒空） */
    dataDir?: string;
    onAppend: (event: SessionEvent) => void;
    mcpServers: import("@henira/protocol").McpServerSpec[];
    /** hooks 馈送（plugin-hooks 工厂入参；command 原文——读者件装配期做模板替换） */
    hookFeeds: HookFeed[];
    /** 工具盖双挂起计划（M8 / D-106 决定 4，baseDefinitions 透传 plugin-tools 工厂） */
    patches?: PreparePatches;
    /** 子 harness 形态（M5 批 1，subagent.md §7.1） */
    child?: {
      registerAllow: readonly string[];
      maxTurns?: number;
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
    parentSession?: string;
    parentToolCallId?: string;
    subagentHeader?: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
    promptOptions?: () => Promise<SubagentSnapshot>;
    parentTools?: () => string[];
    agentPluginDirs?: { pluginId: string; dir: string }[];
  },
  llmOverride?: ServiceDefinition<LlmService>,
): Promise<ServiceDefinition<unknown> | undefined> {
  switch (entry.id) {
    case "plugin-session":
      if (entry.definition !== undefined) {
        console.warn(
          "[sdk] 插件：v1 不支持替换 session 槽（宿主投影链要求官方包装，D-048 挂账）——按官方实现装载",
        );
      }
      return observedSession(
        sessionPlugin({
          directory: ctx.directory,
          cwd: ctx.cwd,
          id: ctx.id,
          ...(ctx.parentSession !== undefined ? { parentSession: ctx.parentSession } : {}),
          ...(ctx.parentToolCallId !== undefined ? { parentToolCallId: ctx.parentToolCallId } : {}),
          ...(ctx.subagentHeader !== undefined ? { subagent: ctx.subagentHeader } : {}),
          ...(ctx.child?.delegation !== undefined ? { delegation: ctx.child.delegation } : {}),
        }),
        ctx.onAppend,
      );
    case "plugin-tools":
      return (
        entry.definition ??
        toolsPlugin(
          ctx.child !== undefined
            ? { registerAllow: ctx.child.registerAllow }
            : // 工具盖双挂起计划（M8 / D-106 决定 4）：无补丁声明包在订 = 零开销直通
              ctx.patches !== undefined && ctx.patches.toolPatches.length > 0
              ? {
                  toolPatch: {
                    plan: ctx.patches.toolPatches,
                    // 工具盖 owner 全集（≠ 安装保留字）：官方件挂起不落表的判据——缩内圈
                    // 会让外圈工具走第三方撞名抛错。批 3 复审结论：外圈 npm 化后本集合
                    // 仍须全集（外圈官方工具仍是可盖目标——M8 槽级补丁不受替换机器
                    // 退役影响）；保留字判据另住 CORE_RESERVED_IDS（server 同注释）
                    officialIds: ALL_PRESET_IDS,
                    protectedOwners: PATCH_PROTECTED_PLUGIN_IDS,
                  },
                }
              : {},
        )
      );
    case "plugin-llm":
      return entry.definition ?? llmOverride ?? llmPlugin();
    case "plugin-approval":
      return entry.definition ?? approvalPlugin(ctx.child !== undefined ? { neverAsk: true } : {});
    case "plugin-loop":
      return (
        entry.definition ??
        loopPlugin(ctx.child?.maxTurns !== undefined ? { maxStepsPerTurn: ctx.child.maxTurns } : {})
      );
    case "plugin-fs":
      return outerFactory(entry, "fsPlugin", ctx.dataDir);
    case "plugin-fs-tools":
      return outerFactory(entry, "fsToolsPlugin", ctx.dataDir);
    case "plugin-fs-search":
      return outerFactory(entry, "fsSearchPlugin", ctx.dataDir);
    case "plugin-shell":
      return outerFactory(entry, "shellPlugin", ctx.dataDir);
    case "plugin-shell-tools":
      return outerFactory(entry, "shellToolsPlugin", ctx.dataDir);
    case "plugin-breaker":
      return outerFactory(entry, "breakerPlugin", ctx.dataDir);
    case "plugin-ask-user":
      return outerFactory(entry, "askUserPlugin", ctx.dataDir);
    case "plugin-compaction":
      return outerFactory(entry, "compactionPlugin", ctx.dataDir);
    case "plugin-mcp":
      // 外圈读者（D-064）：与 server 同构——servers 空也装配（McpService 恒在场）
      return outerFactory(entry, "mcpPlugin", ctx.dataDir, {
        servers: ctx.mcpServers,
        spawnEnv: scrubSpawnEnv(),
        warn: (message: string) => console.warn(`[sdk] MCP：${message}`),
      });
    case "plugin-hooks":
      // 钩子读者件（hooks.md v1.2）：与 server 同构——spawnEnv = mcp 同款父环境清洗面
      return outerFactory(entry, "hooksPlugin", ctx.dataDir, {
        hooks: ctx.hookFeeds,
        spawnEnv: scrubSpawnEnv(),
        warn: (message: string) => console.warn(`[sdk] 钩子：${message}`),
      });
    case "plugin-subagent": {
      // 子代理服务件（M5 批 1）：与 server 同构——工种来源 + 父工具面（宿主闭包供给）+
      // 父会话记忆（ui-state 与输入框提交同源）
      return outerFactory(entry, "subagentPlugin", ctx.dataDir, {
        sources: {
          projectDir: path.join(ctx.cwd, ".henira", "agents"),
          userDir: path.join(os.homedir(), ".henira", "agents"),
          plugins: ctx.agentPluginDirs ?? [],
        },
        parentTools: ctx.parentTools ?? (() => []),
        promptOptions:
          ctx.promptOptions ??
          (async () => {
            const ui = await readSessionUiState(ctx.directory);
            return {
              ...(ui.model !== undefined ? { modelId: ui.model } : {}),
              ...(ui.reasoningEffort !== undefined ? { reasoningEffort: ui.reasoningEffort } : {}),
              ...(ui.permissionMode !== undefined ? { permissionMode: ui.permissionMode } : {}),
            };
          }),
      });
    }
    case "plugin-subagent-tools":
      return outerFactory(entry, "subagentToolsPlugin", ctx.dataDir);
    case "plugin-todo":
      // 任务清单（D-099 / todo.md）：外圈官方件——defaultPreset 在册，工厂在此注册；
      // 缺 case 会走 default 静默跳过（工具不注册但 /api/plugins 照数清单，假绿）
      return outerFactory(entry, "todoPlugin", ctx.dataDir);
    case "plugin-attachments":
      // 会话附件（D-108 / attachment.md）：attachments 服务槽（attachments/ 唯一写者）。
      // inject session——装配侧零入参；与 server 同构。子 harness 不装配（child 排除）
      return outerFactory(entry, "attachmentsPlugin", ctx.dataDir);
    case "plugin-goal":
      // 长时目标（D-099 / goal.md v1.1）：与 server 同构——goal 服务槽 + 三工具 + 驱动器；
      // 投轮档位快照每次投轮时重取（ui-state 与输入框提交同源）
      return outerFactory(entry, "goalPlugin", ctx.dataDir, {
        promptOptions: async () => {
          const ui = await readSessionUiState(ctx.directory);
          return {
            ...(ui.model !== undefined ? { modelId: ui.model } : {}),
            ...(ui.reasoningEffort !== undefined ? { reasoningEffort: ui.reasoningEffort } : {}),
            ...(ui.permissionMode !== undefined ? { permissionMode: ui.permissionMode } : {}),
          };
        },
        warn: (message: string) => console.warn(`[sdk] goal：${message}`),
      });
    case "plugin-skills":
      // 技能读者件（M6 / skills.md §4）：与 server 同构——skills 服务槽 + 目录注入 + skill 工具
      return outerFactory(entry, "skillsPlugin", ctx.dataDir);
    case "plugin-commands":
      // 命令读者件（M6 / commands.md §4）：与 server 同构——commands 服务槽（缺 case 曾静默跳过：
      // runtime 形态命令面恒空，整体审查 P1-1）
      return outerFactory(
        entry,
        "commandsPlugin",
        ctx.dataDir,
        ctx.dataDir !== undefined ? { heniraHome: ctx.dataDir } : {},
      );
    case "plugin-manager":
      // 插件管理件（M7 / D-105 决定 2）：plugin_manager 工具面（能力住宿主 pluginAdmin
      // 缝，server #pluginAdminDefinition 同构）。子 harness 不装配（child 排除）——装配侧无差别
      return entry.definition ?? pluginManagerPlugin();
    default:
      if (entry.definition !== undefined) return entry.definition;
      console.warn(`[sdk] 插件：清单条目 "${entry.id}" 无 definition——跳过`);
      return undefined;
  }
}

/** 长时目标 UI 操作（goal 批）：服务内部取 current ref（UI 单线程人手点）；goal 缺席
 *  v2.0 回执 GoalActionResult：成功 {ok:true}；失败带 code + error（GoalDock 内联展示）。
 *  goal 缺席 / 无目标 / 损坏态 clear（reset）分别有独立 code。 */
function goalFailure(err: unknown): GoalActionResult {
  if (err instanceof GoalError) return { ok: false, code: err.code, error: err.message };
  return {
    ok: false,
    code: "GOAL_ACTION_FAILED",
    error: err instanceof Error ? err.message : String(err),
  };
}

async function goalAction(
  session: { ctx: { get(slot: "goal"): GoalService } },
  action: "edit" | "pause" | "resume" | "clear",
  patch?: GoalEditPatch,
): Promise<GoalActionResult> {
  let goal: GoalService;
  try {
    goal = session.ctx.get("goal");
  } catch {
    return { ok: false, code: "GOAL_UNAVAILABLE", error: "goal unavailable" };
  }
  const current = goal.get();
  if (current === undefined) {
    // M-9 损坏态：只有 clear 可走重置重建（broken() 与无目标区分）
    if (action === "clear" && goal.broken() !== null) {
      try {
        await goal.reset("user");
        return { ok: true };
      } catch (err) {
        return goalFailure(err);
      }
    }
    return { ok: false, code: "GOAL_NOT_FOUND", error: "no current goal" };
  }
  const ref = { goalId: current.goalId, revision: current.revision };
  try {
    if (action === "pause") await goal.pause(ref, "user");
    else if (action === "resume") await goal.resume(ref, "user");
    else if (action === "edit") await goal.edit(ref, patch ?? {}, "user");
    else await goal.clear(ref, "user");
    return { ok: true };
  } catch (err) {
    return goalFailure(err);
  }
}

/** useResource 数据泵单跳的截断上限（plugins.md §4：200 × 1024 字符；与 server 同值） */
const RESOURCE_MAX_CHARS = 200 * 1024;

/** 投影态并入队列与余量活态（排队卡 / 余量入口数据源；与 server session-registry
 *  #stateWithQueue 同构）：state.updated 键级整体替换语义要求发布/快照载荷都带全量队列，
 *  否则 busy 翻转抹掉客户端 queue 键。loop 不在册（自定义清单无 loop——get 缺槽抛
 *  MissingSlotError）→ queue / context 键缺省 */
function stateWithQueue(state: SessionState, ctx: unknown): SessionState {
  let pending: QueuedPrompt[] | undefined;
  let paused: boolean | undefined;
  let parked: boolean | undefined;
  let context: SessionState["context"];
  try {
    const loop = (
      ctx as
        | {
            get(slot: "loop"): {
              pending(): QueuedPrompt[];
              paused(): boolean;
              parked(): boolean;
              contextUsage(): SessionState["context"];
            };
          }
        | undefined
    )?.get("loop");
    pending = loop?.pending();
    paused = loop?.paused();
    parked = loop?.parked();
    context = loop?.contextUsage();
  } catch {
    pending = undefined; // 清单没列 loop = 听清单的（无队列面）
  }
  const merged: SessionState = context !== undefined ? { ...state, context } : { ...state };
  if (pending === undefined) return merged;
  return {
    ...merged,
    queue: pending.map(({ id, kind, text, steer, modelId, reasoningEffort, instructions }) => ({
      id,
      kind,
      text,
      steer,
      modelId,
      reasoningEffort,
      ...(instructions !== undefined ? { instructions } : {}),
    })),
    queuePaused: paused === true ? true : undefined,
    queueParked: parked === true ? true : undefined,
  };
}

/** MCP 声明 → 工厂入参（config-loader 共享展开；凭据值表进程内读——D-030 值只进内存） */
async function prepareMcpSpecs(
  prepared: PrepareResult,
  cwd: string,
  globalDir: string,
): Promise<import("@henira/protocol").McpServerSpec[]> {
  if (prepared.mcpServers.length === 0) return [];
  const credentials = await readCredentialValues(globalDir);
  return expandMcpServers({
    decls: prepared.mcpServers,
    cwd,
    credentials,
    warn: (message) => console.warn(`[sdk] MCP：${message}`),
  });
}

/** 包入口解析（import 条件——@henira/* 的 exports 只声明 import）：优先 import.meta.resolve，
 *  兜底按 monorepo 相对布局（src 与 dist 两种运行位置的层级一致） */
function resolvePackageEntry(name: string, fallbackRel: string): string {
  try {
    const resolved = (import.meta as { resolve?: (specifier: string) => string }).resolve?.(name);
    if (typeof resolved === "string" && resolved.startsWith("file:")) {
      return fileURLToPath(resolved);
    }
  } catch {
    // 环境不支持 / 解析失败 → 走布局兜底
  }
  return fileURLToPath(new URL(fallbackRel, import.meta.url));
}

/** 引擎件别名（§4 硬规矩 Node 侧）：@henira/kernel / @henira/protocol → 宿主唯一实例。
 *  D-112 批 2 扩官方外圈件三方依赖（宿主 devDeps→dependencies 代扛同款——server 注释同源） */
function engineAlias(): Record<string, string> {
  return {
    "@henira/kernel": resolvePackageEntry("@henira/kernel", "../../kernel/dist/index.js"),
    "@henira/protocol": resolvePackageEntry("@henira/protocol", "../../protocol/dist/index.js"),
    sharp: resolvePackageEntry("sharp", "../../node_modules/sharp"),
    yaml: resolvePackageEntry("yaml", "../../node_modules/yaml"),
    turndown: resolvePackageEntry("turndown", "../../node_modules/turndown"),
    "@joplin/turndown-plugin-gfm": resolvePackageEntry(
      "@joplin/turndown-plugin-gfm",
      "../../node_modules/@joplin/turndown-plugin-gfm",
    ),
    "@modelcontextprotocol/client": resolvePackageEntry(
      "@modelcontextprotocol/client",
      "../../node_modules/@modelcontextprotocol/client",
    ),
    // 子路径键（批 2 审查 P1，server 同构）：jiti alias 对「键/子路径」是值+子路径
    // 纯字符串拼接——官方件用到的每个子路径必须显式入键
    "@modelcontextprotocol/client/stdio": resolvePackageEntry(
      "@modelcontextprotocol/client/stdio",
      "../../node_modules/@modelcontextprotocol/client",
    ),
  };
}

/** 外圈件模块（D-112 批 2 宿主双态，server 同构）：工厂与宿主消费导出的松形状视图。 */
type OuterModule = Record<string, unknown>;

/** 外圈件模块解析（SDK 内嵌运行时同构）：盘上 npm 包优先 → workspace devDependencies
 *  动态 import 兜底 → undefined = 缺件降级。模块级缓存（包不可变）。 */
const outerModuleCache = new Map<string, Promise<OuterModule | undefined>>();

async function importOuterModule(id: string, pluginRoot: string): Promise<OuterModule | undefined> {
  const cacheKey = `${pluginRoot}::${id}`; // root 入 key：同 id 不同盘上根互不污染
  let pending = outerModuleCache.get(cacheKey);
  if (pending !== undefined) return pending;
  pending = (async (): Promise<OuterModule | undefined> => {
    const diskEntry = path.join(pluginRoot, id, "dist", "index.js");
    if (existsSync(diskEntry)) {
      try {
        return (await loadShipModule(diskEntry, engineAlias())) as OuterModule;
      } catch (err) {
        console.warn(
          `[sdk] 插件：${id} 盘上包装载失败（${err instanceof Error ? err.message : String(err)}）——尝试 workspace 内置`,
        );
      }
    }
    if (process.env.HENIRA_SIMULATE_PROD === "1") {
      return undefined; // 生产模拟（活体/测试后门）：workspace 兜底一并关闭——如实降级
    }
    try {
      return (await import(`@henira/${id}`)) as OuterModule;
    } catch {
      return undefined;
    }
  })();
  outerModuleCache.set(cacheKey, pending);
  return pending;
}

/** 引擎兼容门的主机版本（sdk 发布版本；读不到 = 0.0.0） */
function sdkVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(readFileSync(path.join(here, "../package.json"), "utf8")) as {
      version?: string;
    };
    return manifest.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** 装配前置（与 server 同语义，双形态测试锁）：扫描 → settings 过滤 → 确认门 → 装载 → 预检 */
async function prepareRuntimePlugins(dataDir: string, globalDir: string): Promise<PrepareResult> {
  const settings = await readSettings(globalDir);
  const result = await preparePlugins({
    pluginRoot: path.join(dataDir, "plugins"),
    settings: settings as { plugins?: Record<string, PluginSettingsEntry> } | undefined,
    engineAlias: engineAlias(),
    hostVersion: sdkVersion(),
    officialSlots: await officialSlotNames(),
  });
  // 宿主耦合 4 件确认门 + 读面 forms（D-112 批 2；server #prepare 同构）：盘上形状是
  // content 件（npm 包不带 henira.engine），confirmedVersion 未放行 = awaiting-confirm
  // （决定⑨不写 npm 免卡特例）
  for (const state of result.states) {
    if (HOST_COUPLED_OUTER_IDS.has(state.id)) {
      state.forms = ["engine", ...state.forms.filter((f) => f !== "content")];
      if (
        state.state === "loaded" &&
        (settings as { plugins?: Record<string, PluginSettingsEntry> } | undefined)?.plugins?.[
          state.id
        ]?.confirmedVersion !== state.version
      ) {
        state.state = "awaiting-confirm";
        state.reason = "待确认卡放行（引擎代码首次生效 / 版本升级）";
      }
    }
  }
  return result;
}

/** 官方件具名服务槽全集（M8 / D-106；与 server #officialSlots 同构）：builtin 工厂产物的
 *  def.name——服务盖 inert 判据。工厂调用是纯对象字面量（start 才消费 ctx），stub 构建
 *  无副作用；构建缓存随装卸动作清表重建（installFromSource / removePluginDir——批 2 审查 P2） */
const officialSlotByEntry = new Map<string, string | undefined>();
async function officialSlotNames(): Promise<ReadonlySet<string>> {
  if (officialSlotByEntry.size === 0) {
    const stub = {
      id: "",
      cwd: "",
      directory: "",
      onAppend: () => {},
      mcpServers: [] as import("@henira/protocol").McpServerSpec[],
      hookFeeds: [] as HookFeed[],
    };
    for (const entry of defaultPreset) {
      const built = await builtinDefinition(entry, stub);
      officialSlotByEntry.set(entry.id, built?.name);
    }
  }
  return new Set([...officialSlotByEntry.values()].filter((n): n is string => n !== undefined));
}

/** 目录件引擎 start 抛错的归因包装（D-048 失败回落，P1-B 复审 2026-12-18；与 server
 *  session-registry 同构）：挂载点据此定位 culprit 件、剔除回落，坏包不再砖化整实例。 */
class EngineStartError extends Error {
  constructor(
    readonly pluginId: string,
    readonly causeError: unknown,
  ) {
    super(
      `plugin engine "${pluginId}" start failed: ${
        causeError instanceof Error ? causeError.message : String(causeError)
      }`,
    );
    this.name = "EngineStartError";
  }
  /** 原始错误消息（memo 落账与告警用，不带包装前缀） */
  get causeMessage(): string {
    return this.causeError instanceof Error ? this.causeError.message : String(this.causeError);
  }
}

/** 目录件 use() 前的 start 包装：原 start 抛错 → 包成 EngineStartError 上抛（官方件不包） */
function tagEngineStart(item: { id: string; definition: unknown }): ServiceDefinition<unknown> {
  const def = item.definition as ServiceDefinition<unknown>;
  const raw = def.start as NonNullable<ServiceDefinition<unknown>["start"]>;
  return {
    ...def,
    start: async (ctx) => {
      try {
        return await raw(ctx);
      } catch (err) {
        throw new EngineStartError(item.id, err);
      }
    },
  };
}

/** 回落落账（P1-B；与 server #applyEngineFallback 同构）：件级 fail-closed——状态 failed
 *  + 该件的定义/hooks/mcp 全剔（disabled 件同规）。M8 / D-106 决定 4：换位表同时撤销
 *  （该件补丁计划条目全剔、补丁状态转 inert——官方定义复位重挂） */
function applyEngineFallback(prepared: PrepareResult, pluginId: string, reason: string): void {
  const state = prepared.states.find((s) => s.id === pluginId);
  const message = `引擎启动失败，已回落官方实现：${reason}`;
  if (state !== undefined) {
    state.state = "failed";
    state.reason = message;
  }
  prepared.warnings.push(`${pluginId}: ${message}`);
  prepared.definitions = prepared.definitions.filter((d) => d.id !== pluginId);
  prepared.hooks = prepared.hooks.filter((h) => h.pluginId !== pluginId);
  prepared.mcpServers = prepared.mcpServers.filter((m) => m.pluginId !== pluginId);
  if (prepared.patches !== undefined) {
    prepared.patches.serviceSubstitutions = prepared.patches.serviceSubstitutions.filter(
      (s) => s.patcherId !== pluginId,
    );
    prepared.patches.toolPatches = prepared.patches.toolPatches.filter(
      (p) => p.patcherId !== pluginId,
    );
    prepared.patches.eventPatches = prepared.patches.eventPatches.filter(
      (p) => p.patcherId !== pluginId,
    );
    for (const info of state?.patches ?? []) {
      info.status = "inert";
      info.reason = "引擎启动失败回落——补丁不生效（官方照供）";
    }
  }
}

/** 装配前置 + 引擎回落 memo 落账（P1-B）：start 失败过的件按 failed 露出并全剔；版本
 *  变化即失配删除——升级后自动重试接管（与 server #prepare 同构） */
async function prepareRuntimeWithFallbacks(
  dataDir: string,
  globalDir: string,
  fallbacks: Map<string, { version: string; reason: string }>,
): Promise<PrepareResult> {
  const result = await prepareRuntimePlugins(dataDir, globalDir);
  for (const state of result.states) {
    const memo = fallbacks.get(state.id);
    if (memo === undefined) continue;
    if (state.version !== memo.version) {
      fallbacks.delete(state.id);
      continue;
    }
    applyEngineFallback(result, state.id, memo.reason);
  }
  return result;
}

interface RuntimeSession {
  id: string;
  cwd: string;
  summary: SessionSummary;
  harness: ReturnType<typeof createHarness>;
  ctx: ReturnType<typeof asHeniraContext>;
  projection: Projection;
  /** 子代理子会话标记（M5 批 1）：父会话 id */
  childOf?: { parentSessionId: string };
  /** ⑦ 回合边界重挂三态（D-105 决定 7 port；2027-01 SDK 缝批补齐，server SessionEntry
   *  同名同语义）：pendingRemount = 管理动作挂起待兑现旗；remounting = 重入闸；
   *  turnRunning = 回合活标（turn/start 置位、turn/end 复位）。onAppend = 投影/扇出
   *  路由（重挂复用——账本是事实源，投影是派生缓存，重建只换装配不换路由，server 同形）。 */
  pendingRemount?: boolean;
  remounting?: boolean;
  turnRunning?: boolean;
  onAppend?: (event: SessionEvent) => void;
}

/** 缺省 fail-closed InteractionService：ask 即拒（嵌入方没人应答时引擎不能挂死） */
export function autoRejectInteraction(): ServiceDefinition<InteractionService> {
  return {
    name: "interaction",
    start(): InteractionService {
      return {
        ask: (req: InteractionRequest) =>
          Promise.resolve(
            (req.kind === "approval"
              ? { kind: "approval", requestId: req.requestId, decision: "rejected" }
              : {
                  kind: "question",
                  requestId: req.requestId,
                  cancelled: true,
                }) satisfies InteractionAnswer,
          ),
        settle: () => false,
        listPending: (): readonly InteractionRequest[] => [],
      };
    },
  };
}

// ── 模型管理数据层（与 server app.ts 同构；规则 3 禁宿主互依——各自实现）──

/** 单厂商模型条目（含开关态）：快照全表 ∪ 显式 models，hidden = 关 */
function runtimeModelEntries(id: string, modelsFile: ModelsFile): ProviderModelEntry[] {
  const override = modelsFile.providers?.[id];
  const dict = SNAPSHOT[id];
  const explicit = Object.keys(override?.models ?? {});
  const all =
    dict === undefined ? explicit : [...new Set([...explicit, ...Object.keys(dict.models)])];
  const hidden = new Set(override?.hidden ?? []);
  return all.map((model) => {
    const sm = dict?.models[model];
    return {
      id: model,
      name: override?.models?.[model]?.label ?? sm?.name,
      contextWindow: sm?.contextWindow,
      ...(sm?.vision === true ? { vision: true } : {}),
      ...(sm?.reasoning === true ? { reasoning: true } : {}),
      ...(sm?.reasoningOptions !== undefined ? { reasoningOptions: sm.reasoningOptions } : {}),
      enabled: !hidden.has(model),
    };
  });
}

/** web 源解析（getWebSources 的 resolved 显示面）：已配置 → 配置值；没配 → 唯一可用者；
 *  歧义 / 零可用 → null。与 plugin-web 执行期缺省选择同一条 sole-available 规则——此处
 *  只管显示，不替代执行语义；server 形态有同构副本（跨形态不复用实现，同 connectProvider 先例）。 */
function resolveWebSource(
  configured: string | null,
  providers: { id: string; available: boolean }[],
): string | null {
  if (configured !== null) return configured;
  const available = providers.filter((p) => p.available);
  return available.length === 1 ? available[0].id : null;
}

/** 厂商全集（credentials.json 在册 ∪ models.json 在册） */
async function runtimeProviderUnion(
  globalDir: string,
): Promise<{ credIds: string[]; ids: string[]; modelsFile: ModelsFile }> {
  const [credIds, modelsFile] = await Promise.all([
    listCredentialProviders(globalDir),
    readModelsFile(globalDir),
  ]);
  return {
    credIds,
    ids: [...new Set([...credIds, ...Object.keys(modelsFile.providers ?? {})])],
    modelsFile,
  };
}

export async function createRuntime(opts: RuntimeOptions = {}): Promise<HeniraFacade> {
  const dataDir = opts.dataDir ?? process.env.HENIRA_HOME ?? path.join(os.homedir(), ".henira");
  const globalDir = opts.globalDir ?? process.env.HENIRA_CONFIG_DIR ?? path.join(dataDir, "config");
  // 首启拉件屏障（D-112 批 2，server 同构）：后台开跑，首个装配前 await——有网满血
  // 就绪，无网快速失败降级（逐件告警点名）
  const outerBootstrap = (async () => {
    // HENIRA_SIMULATE_PROD=1 = 生产模拟后门（活体/测试专用，server 同构）：跳过
    // workspace 兜底，强制走「首启 npm 拉件」的生产路径
    if (process.env.HENIRA_SIMULATE_PROD !== "1") {
      const probe = await import("@henira/plugin-fs").then(() => true).catch(() => false);
      if (probe) return; // 开发态：workspace 加载，不走 npm
    }
    const pluginRoot = path.join(dataDir, "plugins");
    const installed: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    let registryDown = false;
    for (const id of OUTER_PRESET_IDS) {
      const onDisk = await detectInstalled(pluginRoot, id);
      if (onDisk !== undefined) continue;
      if (registryDown) {
        failed.push({
          id,
          reason: "[registry-failed] registry unreachable — skipped after first network failure",
        });
        continue;
      }
      const waived = new Set<string>();
      const settingsNow = await readSettings(globalDir);
      for (const [wid, wentry] of Object.entries(settingsNow?.plugins ?? {})) {
        if (wentry?.engineWaiver === true) waived.add(wid);
      }
      const receipt = await installPlugin({
        source: { kind: "npm-package", name: `@henira/${id}` },
        pluginRoot,
        officialIds: CORE_RESERVED_IDS,
        hostVersion: sdkVersion(),
        engineWaivedIds: waived,
      });
      if (receipt.application === "failed") {
        failed.push({ id, reason: receipt.reason ?? "install failed" });
        if (receipt.reason !== undefined && !receipt.reason.includes("[not-found]")) {
          registryDown = true;
        }
      } else {
        installed.push(id);
      }
    }
    if (failed.length > 0) {
      console.warn(
        `[sdk] 外圈件首启拉件：${installed.length} 装到位，${failed.length} 件失败——${failed.map((f) => f.id).join(", ")}（恢复默认可重试）`,
      );
    }
  })().catch(() => undefined);
  const settings = await readSettings(globalDir);
  const disabled = ["session", "tools", "llm", "approval", "loop", "interaction", "config"].filter(
    (id) => !isPluginEnabled(settings, id),
  );
  if (disabled.length > 0) {
    console.warn(`[sdk] 内圈槽位不可关，settings.plugins 显式停用被忽略：${disabled.join(", ")}`);
  }

  const sessions = new Map<string, RuntimeSession>();
  /** 子代理子会话（M5 批 1）：runId → 在订子会话（与 server #children 同构——子代理不进
   *  顶层会话列表；子投影增量按 runId 编发，SSE 帧自带 sessionId） */
  const children = new Map<string, { session: RuntimeSession; parentSessionId: string }>();
  /** 基础清单解析（§5 三步①）：官方 id → 内置工厂（definition 在场 = 替换实现；
   *  session 槽 v1 只允许官方包装——宿主投影链要求，D-048 挂账） */
  const baseDefinitions = async (ctx: {
    id: string;
    cwd: string;
    directory: string;
    onAppend: (event: SessionEvent) => void;
    /** 已确认且凭据已展开的 MCP server 声明（plugin-mcp 工厂入参；D-064） */
    mcpServers: import("@henira/protocol").McpServerSpec[];
    /** hooks 馈送（plugin-hooks 工厂入参；command 原文——读者件装配期做模板替换） */
    hookFeeds: HookFeed[];
    /** 行级覆盖计划（M8 / D-106）：服务盖 = 被盖官方件整件退位（跳过装载）；工具盖 =
     *  双挂起计划喂 toolsPlugin */
    patches?: PreparePatches;
    /** 官方 preset 条目是否启用（settings.plugins.<id>.enabled；内圈五件受保护不受影响） */
    isPresetEntryEnabled: (id: string) => boolean;
    /** 盘上已装载件 id 集（D-112 批 2 盘上优先）：内置分派对这些 id 让位（防 dev 双达撞名） */
    diskLoadedIds?: ReadonlySet<string>;
    /** 外圈官方件待放行 id 集（D-111 同构：prepared.states 的**全部** awaiting 行——宿主
     *  耦合 4 件 + henira.engine 段直构件，决定⑨不写 npm 免卡特例）——分派跳过
     *  （放行卡批准 → confirmedVersion 写回 → 重挂放行） */
    awaitingPluginIds?: ReadonlySet<string>;
    /** 子 harness 形态（M5 批 1，subagent.md §7.1）：永不问 + 注册白名单 + 无 interaction；
     *  delegation = 父会话级允许快照种子（§8） */
    child?: {
      registerAllow: readonly string[];
      maxTurns?: number;
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
    parentSession?: string;
    parentToolCallId?: string;
    subagentHeader?: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
    promptOptions?: () => Promise<SubagentSnapshot>;
    parentTools?: () => string[];
    agentPluginDirs?: { pluginId: string; dir: string }[];
  }): Promise<ServiceDefinition<unknown>[]> => {
    const configured = opts.plugins;
    const entries = configured !== undefined && configured.length > 0 ? configured : defaultPreset;
    const usingPreset = entries === defaultPreset;
    const out: { id: string; def: ServiceDefinition<unknown> }[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      // 子 harness 不装子代理族（深度 1 的结构锁——服务件与工具件都不在，§14）
      // 也不装长时目标与插件管理件（goal 批 / M7 D-105：子代理不管理插件）
      // 与会话附件（D-108：子会话附件 §5 范围外，v1 主会话先行）
      if (
        ctx.child !== undefined &&
        (entry.id === "plugin-subagent" ||
          entry.id === "plugin-subagent-tools" ||
          entry.id === "plugin-goal" ||
          entry.id === "plugin-manager" ||
          entry.id === "plugin-attachments")
      ) {
        continue;
      }
      // 外圈官方件停用真生效（D-064：plugin-mcp 可停用）；内圈五件照旧保护——关也装
      if (
        usingPreset &&
        !OFFICIAL_PLUGIN_IDS.has(entry.id) &&
        !ctx.isPresetEntryEnabled(entry.id)
      ) {
        continue;
      }
      // 盘上优先（D-112 批 2 宿主双态，server 同构）：外圈件在盘已被装配层出定义
      // ——内置分派让位，杜绝 dev 双达撞名
      if (!OFFICIAL_PLUGIN_IDS.has(entry.id) && ctx.diskLoadedIds?.has(entry.id) === true) {
        continue;
      }
      // 外圈官方件确认门（D-112 批 2；批 2 审查求真改名）：盘上行未放行 = 分派跳过——
      // 集合实为**全部** awaiting 官方行（宿主耦合 4 件 + henira.engine 段 17 直构件，
      // 决定⑨不写 npm 免卡特例）；dev 内置行不在盘（无 awaiting 行）——workspace 代码
      // 不设卡，与原世界一致
      if (ctx.awaitingPluginIds?.has(entry.id) === true) {
        continue;
      }
      const built = await builtinDefinition(entry, { ...ctx, dataDir }, opts.llm);
      if (built === undefined) continue;
      // 服务盖整件退位（M8 / D-106 决定 4）：被盖官方件整个退场——名下工具/监听随定义
      // 退位（不是「只换服务保留工具」）；补丁包定义（prepared.definitions）自带全部能力补位
      if (ctx.patches?.serviceSubstitutions.some((s) => s.slot === built.name) === true) {
        continue;
      }
      // 工具注册归属（M8 / D-106 决定 2）：经 ctx 取 tools 槽的 register 自带 owner=件 id
      out.push({
        id: entry.id,
        def: withToolOwner(entry.id, built) as ServiceDefinition<unknown>,
      });
    }
    // D-049 装配层预检（官方 preset 条目同规，目录件已在 preparePlugins 做过）：
    // 声明注入的槽位无提供者 → 该件不装载 + 告警，不挡其他件（kernel start() 是最后防线）
    const provided = new Set<string>(
      ctx.child !== undefined ? ["config"] : ["interaction", "config", "agentHost", "pluginAdmin"],
    ); // createSession 随后挂载的宿主槽
    // 服务盖换位槽计入提供者（官方退位后由补丁包供货，注入方不得被误杀）
    for (const sub of ctx.patches?.serviceSubstitutions ?? []) provided.add(sub.slot);
    for (const item of out) {
      if (item.def.name !== undefined) provided.add(item.def.name);
    }
    const defs: ServiceDefinition<unknown>[] = [];
    for (const item of out) {
      const missing = (item.def.inject ?? []).filter((slot) => !provided.has(slot));
      if (missing.length > 0) {
        if (ctx.child !== undefined && missing.includes("interaction")) {
          // 子 harness 无跨会话交互（§8）：注入 interaction 的件整体跳过（ask-user 等）
          continue;
        }
        console.warn(`[sdk] 插件：${item.id} 注入的槽位无提供者（${missing.join(", ")}）——不装载`);
        continue;
      }
      defs.push(item.def);
    }
    return defs;
  };
  const dirs = new DirRegistry({ dataDir });
  const queues = new Map<object, ReturnType<typeof frameQueue>>();
  /** 引擎回落 memo（P1-B，与 server 同构）：start 失败过的目录件不再重复装载，版本变化重试 */
  const engineFallbacks = new Map<string, { version: string; reason: string }>();
  const seq = new Map<string, number>();
  const currentSeq = (sessionId: string): number => seq.get(sessionId) ?? 0;
  const deliver = (frame: ServerFrame): void => {
    for (const queue of queues.values()) queue.push(frame);
  };
  const publish = (sessionId: string, deltas: readonly Delta[]): void => {
    for (const delta of deltas) {
      const next = currentSeq(sessionId) + 1;
      seq.set(sessionId, next);
      deliver({ kind: "delta", sessionId, seq: next, delta });
    }
  };

  /** 会话目录定位（ui-state 等会话文件读写用）：在册取推导路径，历史会话扫盘（删除同款语义） */
  const resolveSessionDir = async (id: string): Promise<string | undefined> => {
    const session = sessions.get(id);
    if (session !== undefined) {
      return path.join(dataDir, "projects", projectKey(session.cwd), "sessions", id);
    }
    return findSessionDir(dataDir, id);
  };

  /** 单轮装配 + start（D-048 失败回落，P1-B，与 server #startHarness 同构）：官方件照装；
   *  目录件跳过 excluded、start 包 id 归因后 use。start 抛 EngineStartError = culprit 已知，
   *  由调用方记 memo 后剔除重建重试；其余错误原样上抛。mcp/hooks 每轮从 prepared 现取——
   *  回落剔除后新轮即刻 fail-closed（陈旧馈送不进重试轮）。 */
  const startRuntimeHarness = async (args: {
    id: string;
    cwd: string;
    directory: string;
    onAppend: (event: SessionEvent) => void;
    child:
      | {
          parentSession: string;
          parentToolCallId: string;
          subagent: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
          registerAllow: readonly string[];
          maxTurns?: number;
          delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
        }
      | undefined;
    prepared: PrepareResult;
    engines: Array<{ id: string; definition: unknown; inject: string[] }>;
    excluded: Set<string>;
  }): Promise<ReturnType<typeof createHarness>> => {
    const { id, cwd, directory, onAppend, child, prepared, excluded } = args;
    const mcpServers = await prepareMcpSpecs(prepared, cwd, globalDir);
    const settingsNow = await readSettings(globalDir);
    // 事件盖计划喂 kernel（D-109 决定 2；与 server 同构）：claims owner = 运行时槽名
    const eventPlan =
      prepared.patches !== undefined && prepared.patches.eventPatches.length > 0
        ? {
            claims: prepared.patches.eventPatches.map((p) => ({
              type: p.type,
              name: p.name,
              owner: p.owner,
            })),
            officialIds: await officialSlotNames(),
          }
        : undefined;
    const harness = createHarness(eventPlan !== undefined ? { listeners: eventPlan } : undefined);
    // 子代理工种目录来源（已装载目录件的 agents/；与 server 同推导）
    const agentPluginDirs = (prepared.states ?? [])
      .filter(
        (state) =>
          state.source === "managed" && state.state === "loaded" && state.forms.includes("engine"),
      )
      .map((state) => ({
        pluginId: state.id,
        // 一盘一份（D-112）：包根即版本目录——旧两层 <id>/<version>/agents 已随批 C 砍除
        // （server pluginAgentDirs 同构：versionDir ?? 包根）
        dir: path.join(state.versionDir ?? path.join(dataDir, "plugins", state.id), "agents"),
      }));
    for (const definition of await baseDefinitions({
      id,
      cwd,
      directory,
      onAppend,
      mcpServers,
      hookFeeds: prepared.hooks,
      ...(prepared.patches !== undefined ? { patches: prepared.patches } : {}),
      isPresetEntryEnabled: (entryId) => isPluginEnabled(settingsNow, entryId),
      // 外圈官方件确认门（D-112 批 2）：preparedNow 的全部 awaiting 行（prepare 层已标）
      awaitingPluginIds: new Set(
        prepared.states.filter((s) => s.state === "awaiting-confirm").map((s) => s.id),
      ),
      ...(child !== undefined
        ? {
            parentSession: child.parentSession,
            parentToolCallId: child.parentToolCallId,
            subagentHeader: child.subagent,
            child: {
              registerAllow: child.registerAllow,
              ...(child.maxTurns !== undefined ? { maxTurns: child.maxTurns } : {}),
              ...(child.delegation !== undefined ? { delegation: child.delegation } : {}),
            },
          }
        : {
            parentTools: () => {
              const parent = sessions.get(id);
              if (parent === undefined) return [];
              try {
                return parent.ctx
                  .get("tools")
                  .project()
                  .map((tool) => tool.name);
              } catch {
                return [];
              }
            },
            promptOptions: async () => {
              const ui = await readSessionUiState(directory);
              return {
                ...(ui.model !== undefined ? { modelId: ui.model } : {}),
                ...(ui.reasoningEffort !== undefined
                  ? { reasoningEffort: ui.reasoningEffort }
                  : {}),
                ...(ui.permissionMode !== undefined ? { permissionMode: ui.permissionMode } : {}),
              };
            },
            agentPluginDirs,
          }),
    })) {
      harness.use(definition);
    }
    if (child === undefined) {
      harness.use(opts.interaction ?? autoRejectInteraction());
      // 宿主能力缝 agentHost（M5 批 1）：父会话才有（子 harness 不装子代理族——深度 1）
      harness.use(agentHostDefinition({ id, directory }));
      // 宿主管理缝 pluginAdmin（M7 / D-105）：父会话才有——子代理不管理插件
      harness.use(pluginAdminDefinition());
    }
    harness.use({
      name: "config",
      start: () =>
        createConfigService({
          cwd,
          globalDir,
          // R198：项目级权限规则住项目数据目录（与 server 同路径规则）
          projectDir: path.join(dataDir, "projects", projectKey(cwd)),
          ...(opts.defaultModel !== undefined ? { defaultModel: opts.defaultModel } : {}),
        }),
    });
    for (const item of args.engines) {
      if (excluded.has(item.id)) continue;
      harness.use(tagEngineStart(item));
    }
    await harness.start();
    verifyToolPatches(harness, prepared);
    verifyEventClaims(harness, prepared);
    return harness;
  };

  /** 事件盖核验（D-109 决定 2；与 server #verifyEventClaims 同构——SDK 无管理面，
   *  非 applied 裁决进控制台告警） */
  const verifyEventClaims = (
    harness: ReturnType<typeof createHarness>,
    prepared: PrepareResult,
  ): void => {
    if (prepared.patches === undefined || prepared.patches.eventPatches.length === 0) return;
    for (const outcome of harness.verifyEventClaims?.() ?? []) {
      if (outcome.status !== "applied") {
        console.warn(
          `[sdk] 补丁：${outcome.owner} 盖事件 "${outcome.type}/${outcome.name}" → ${outcome.status}${
            outcome.reason !== undefined ? `（${outcome.reason}）` : ""
          }`,
        );
      }
    }
  };

  /** 工具盖双挂起核验（M8 / D-106 决定 4；与 server #verifyToolPatches 同构——SDK 无管理面，
   *  非 applied 裁决进控制台告警） */
  const verifyToolPatches = (
    harness: ReturnType<typeof createHarness>,
    prepared: PrepareResult,
  ): void => {
    if (prepared.patches === undefined || prepared.patches.toolPatches.length === 0) return;
    let tools: import("@henira/protocol").ToolsService;
    try {
      tools = harness.context.get("tools") as import("@henira/protocol").ToolsService;
    } catch {
      return; // tools 槽缺席（异常装配）——不挡挂载
    }
    // verifyPatches 自身不抛（registry 逐条兜错）——整段吞异常会让挂起注册的官方工具
    // 静默消失且无告警（2026-12-22 审查 P1，server 同修）
    for (const outcome of tools.verifyPatches?.() ?? []) {
      if (outcome.status !== "applied") {
        console.warn(
          `[sdk] 补丁：${outcome.patcherId} 盖工具 "${outcome.tool}" → ${outcome.status}${
            outcome.reason !== undefined ? `（${outcome.reason}）` : ""
          }`,
        );
      }
    }
  };
  /** 挂载入参（mountRuntimeSession 与重挂共用——重挂按原入参重建装配，source 归 resume） */
  type RuntimeSessionMountInput = {
    id: string;
    cwd: string;
    directory: string;
    /** session/created 源（hooks 批 2026-12-17）：create=startup / fork（含子代理）=fork */
    source: "startup" | "resume" | "fork";
    child?: {
      parentSession: string;
      parentToolCallId: string;
      subagent: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
      registerAllow: readonly string[];
      maxTurns?: number;
      /** 父会话级允许快照种子（§8；resnapshot = 续聊/fork 重快照） */
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
  };

  /** ⑦ 装配与接线（M7 ⑦ SDK 补齐，2027-01 SDK 缝批；初挂与回合边界重挂共用一份构建——
   *  与 server #buildHarness 同构归一，禁两份实现漂移）：装配三步 → 目录件形状预检 →
   *  引擎构建（含 D-048 回落循环）→ harness/ctx 接线 → tools 注册 → 事件接线（新 harness
   *  新总线每次重挂——旧总线随 dispose 消亡，不重复）→ goal 初值 → 余量恢复。
   *  onAppend 路由由调用方传入（初挂 = mount 完整路由含回合生命周期；重挂 = session.onAppend
   *  原路由复用——投影/扇出跨重挂不换，server 同形）。remount=false（初挂）另做：投影重放
   *  补账（挂载前账本重放——此时投影为空）、子代理恢复对账、session/created 发射（SessionStart
   *  生态钩子每会话生命周期一次，软重启不重跑——server emitCreated=false 同语义）。
   *  remount=true 三项全跳（投影对象跨重挂已是全量、重放即重复行；子会话树独立不动；
   *  created 不重发）。 */
  const buildRuntimeHarness = async (
    session: RuntimeSession,
    input: RuntimeSessionMountInput,
    onAppend: (event: SessionEvent) => void,
    flags: { remount: boolean },
  ): Promise<void> => {
    const { id, cwd, directory } = input;
    const child = input.child;
    // 装配三步（§5：①基础清单 ②目录件 ③enabled 由 prepare 过滤）+ 宿主两件
    // + 引擎回落 memo 落账（P1-B：start 失败过的件 upfront 剔除，版本变化重试）
    await outerBootstrap; // 拉件屏障（D-112 批 2）：首装配前外圈件已就位（或降级点名）
    const preparedNow = await prepareRuntimeWithFallbacks(dataDir, globalDir, engineFallbacks);
    // 目录件形状预检（一次性；重试轮只重建 harness 不重复告警）。
    // 心脏过闸豁免（D-109 决定 5；server 同构）：服务盖换位表在案 = 确认卡放行的合法
    // 接管——预检不再拒（官方件由换位表退位；预检照拒会两头落空砖化注入方）。
    // D-112 批 3：旧整包替换豁免随 replaces 通道退役而移除——槽级接管只剩服务盖一条
    // 声明路（盖槽不换包），预检判据与之一对一
    const engines = preparedNow.definitions.filter((item) => {
      const definition = item.definition as { name?: string; start?: unknown };
      if (typeof definition.start !== "function") {
        console.warn(`[sdk] 插件：${item.id} 的 definition 形状非法——跳过`);
        return false;
      }
      if (
        definition.name !== undefined &&
        CORE_SLOT_NAMES.has(definition.name) &&
        preparedNow.patches?.serviceSubstitutions.some(
          (s) => s.patcherId === item.id && s.slot === definition.name,
        ) !== true
      ) {
        console.warn(
          `[sdk] 插件：${item.id} 占用内圈槽位 "${definition.name}"——跳过（§7.1 撞内圈不装载）`,
        );
        return false;
      }
      return true;
    });
    let harness: ReturnType<typeof createHarness> | undefined;
    const excluded = new Set<string>();
    while (harness === undefined) {
      try {
        harness = await startRuntimeHarness({
          id,
          cwd,
          directory,
          onAppend,
          child,
          prepared: preparedNow,
          ...(child === undefined
            ? { diskLoadedIds: new Set(preparedNow.definitions.map((d) => d.id)) }
            : {}),
          engines,
          excluded,
        });
      } catch (err) {
        if (!(err instanceof EngineStartError) || excluded.size >= engines.length) throw err;
        const state = preparedNow.states.find((s) => s.id === err.pluginId);
        engineFallbacks.set(err.pluginId, {
          version: state?.version ?? "unknown",
          reason: err.causeMessage,
        });
        applyEngineFallback(preparedNow, err.pluginId, err.causeMessage);
        console.warn(
          `[sdk] 插件：${err.pluginId} 引擎启动失败，回落官方实现（新会话起不再装载）：${err.causeMessage}`,
        );
        excluded.add(err.pluginId);
      }
    }
    session.harness = harness;
    session.ctx = asHeniraContext(harness.context);
    for (const tool of opts.tools ?? []) {
      session.ctx.get("tools").register(tool);
    }
    if (!flags.remount) {
      // 投影补账（server #attach 同款；初挂专属——重挂路投影跨重建已全量，重放即重复行）：
      // 装配后的装载不走 onAppend——从账本重放补历史行（fork 子会话带前缀；新建空账本 =
      // 零事件 no-op）
      for (const event of session.ctx.get("session").events()) session.projection.ingest(event);
      session.projection.finalizeHangingCompactions();
    }
    // 流式碎片（刻意不落账）经总线进投影：text / reasoning delta 挂当前游标行
    session.ctx.events.on("loop/event", (payload: unknown) => {
      const event = payload as LoopEvent;
      if (event.type !== "text-delta" && event.type !== "reasoning-delta") return;
      publish(
        id,
        session.projection.applyStreamDelta({
          field: event.type === "text-delta" ? "text" : "reasoning",
          text: event.text,
        }),
      );
    });
    // 队列变更（入队/升格/删除/claim/冲刷）→ state.updated 推排队卡数据（非账本通道）
    session.ctx.events.on("queue/changed", () => {
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // 余量读数（每步重算）→ state.updated 推余量入口（与 server 同形）
    session.ctx.events.on("context/changed", () => {
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // 压缩活态（与 server 同形）：进行中入口置灰；不落账本
    session.ctx.events.on("compaction/active", (payload) => {
      const active = (payload as { active?: unknown }).active === true;
      session.projection.state.compacting = active || undefined;
      if (active) session.projection.state.compactionNotice = undefined; // 与 server 同形
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // 手动压缩被跳过的即时回执（与 server 同形，D-092）：消费时才知道的结果走活态
    session.ctx.events.on("compaction/skipped", (payload) => {
      const notice = payload as { id?: unknown };
      session.projection.state.compactionNotice =
        typeof notice.id === "string"
          ? { id: notice.id, reason: "history-insufficient" }
          : undefined;
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // 自动压缩熔断（F-7/F-8）→ 横幅数据源
    session.ctx.events.on("compaction/breaker", (payload) => {
      const reason = (payload as { reason?: unknown }).reason;
      session.projection.state.compactionBreaker =
        reason === "failures" || reason === "refill" ? reason : undefined;
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // 长时目标活态（goal 批，与 server 同形）：goal/changed → SessionState.goal；
    // 插件 start 的广播早于本监听——挂载后问一次初值（goal 缺席静默跳过）
    session.ctx.events.on("goal/changed", (payload) => {
      const goal = (payload as { goal?: unknown }).goal;
      session.projection.state.goal = (goal ?? undefined) as SessionState["goal"];
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    });
    // bannerOf 动态取（D-112 批 2 外圈盘上化）——goal 服务在册但包解析是异步面，
    // 挂载流程本就在 async 上下文（mountRuntimeSession），直接 await 的一角
    try {
      const goalService = session.ctx.get("goal");
      const view = goalService.get();
      const broken = goalService.broken();
      // M-9：损坏占位（get() undefined 且 broken() 非空）与「无目标」区分
      session.projection.state.goal = broken !== null ? { broken } : undefined;
      if (view !== undefined) {
        const goalMod = await importOuterModule("plugin-goal", path.join(dataDir, "plugins"));
        session.projection.state.goal =
          goalMod !== undefined
            ? (goalMod.bannerOf as (v: unknown) => typeof session.projection.state.goal)(view)
            : undefined;
      }
      publish(id, [
        {
          op: "state.updated",
          state: stateWithQueue(session.projection.state, session.ctx),
        },
      ]);
    } catch {
      // goal 槽不在册（停用 / 子 harness / 自定义清单）——横幅不显示，不猜
    }
    // 余量恢复（与 server 同形，compaction.md §4.11）：监听已挂，读数随快照送达
    try {
      await session.ctx.get("loop").restoreContext?.();
    } catch {
      // 恢复是增强：缺 loop / 查不到模型时装载照常（余量入口保持空）
    }
    if (!flags.remount) {
      // 子代理恢复对账（subagent.md §12.3）：与 server 同构；缺席静默跳过（初挂专属）
      try {
        await session.ctx.get("subagents").reconcile();
      } catch {
        // 缺席 / 失败不影响挂载
      }
      // session/created（hooks 批 2026-12-17，interfaces hooks 段）：会话开启 emit 缝——
      // 无扩展点等待（detached 语义归读者件）；SessionStart 生态钩子在此触发，不落 hook/* 账
      session.ctx.events.emit("session/created", { sessionId: id, source: input.source });
    }
  };

  /** ⑦ 重挂挂起（D-105 决定 7 port，2027-01 SDK 缝批）：确认卡放行 / 启停 / 卸载 /
   *  带 hooks·MCP 槽的安装之后调用——所有在订顶层会话在下一回合边界重建插件装配
   *  （软重启）；子会话不标记（下轮 activation 本就新装配，server 同口径）。 */
  const markRemountPending = (): void => {
    for (const mounted of sessions.values()) {
      if (mounted.childOf === undefined) mounted.pendingRemount = true;
    }
  };

  /** ⑦ 回合边界重挂（软重启，D-105 决定 7 port，server #remountEntry 同构）：**拆后建**——
   *  session.lock 是排他写锁（一目录一活写者），先建后建两活 harness 必撞锁；dispose
   *  释放锁后重建（构建内含 D-048 回落循环：目录件 start 抛错件级剔除重试）。环境性失败
   *  （锁/盘）= 本会话断装、日志如实（下一挂起边界随 markRemountPending 再试）。
   *  启动前置三闸 = 无在飞回合（onAppend turn/end 只在收口触发 + 本函数再核 turnRunning）
   *  + 队列空（冲完再挂）+ 不重入（remounting）。账本/投影/身份零接触。 */
  const remountRuntimeSession = async (
    session: RuntimeSession,
    input: RuntimeSessionMountInput,
  ): Promise<void> => {
    session.remounting = true;
    try {
      // 两条早退（回合又开起来了 / 队列非空冲完再挂）**不清挂起旗**——重挂仍未兑现，
      // 下一 turn/end 边界必须再来（server 同规：早退清旗 = 排队场景旗子丢失、永不重挂）
      if (session.turnRunning) return;
      try {
        if (session.ctx.get("loop").pending().length > 0) return; // 队列非空——冲完再挂
      } catch {
        // 无 loop 槽（自定义清单）= 无队列概念，照挂
      }
      await session.harness.dispose(); // 释放 session.lock（重挂构建要在同目录开档）
      const route = session.onAppend;
      if (route === undefined) throw new Error("session has no append route to rebuild with");
      await buildRuntimeHarness(session, { ...input, source: "resume" }, route, { remount: true });
      session.pendingRemount = false; // 兑现成功才清旗（早退/失败路径旗子的存废见上与下）
      console.warn(`[sdk] 插件：会话 ${session.id} 插件装配已回合边界重建（装了就生效，D-105）`);
    } catch (err) {
      // 环境性失败（锁/盘）= 本会话断装、日志如实；旗子清掉——下一管理动作
      // markRemountPending 再给一次机会（避免每边界无限重试；server 既有语义保留）
      session.pendingRemount = false;
      console.warn(
        `[sdk] 插件：会话 ${session.id} 重挂失败（下一挂起边界随管理动作再试）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      session.remounting = false;
    }
  };

  const mountRuntimeSession = async (input: RuntimeSessionMountInput): Promise<RuntimeSession> => {
    const { id, cwd } = input; // directory 只进 buildRuntimeHarness（装配段内开档用）
    const child = input.child;
    const projection = new Projection();
    const session: RuntimeSession = {
      id,
      cwd,
      summary: { id, cwd, updatedAt: Date.now(), busy: false },
      harness: undefined as never,
      ctx: undefined as never,
      projection,
      ...(child !== undefined ? { childOf: { parentSessionId: child.parentSession } } : {}),
    };
    const onAppend = (event: SessionEvent): void => {
      // 活动时间真源 = 账本追加（列表排序用；旧实现停在建会话时刻——R188 审查 P2）
      session.summary.updatedAt = Date.now();
      const deltas = projection
        .ingest(event)
        .map((d): typeof d =>
          d.op === "state.updated"
            ? { op: "state.updated", state: stateWithQueue(d.state, session.ctx) }
            : d,
        );
      publish(id, deltas);
      // ⑦ 回合生命周期标记 + 回合边界重挂触发（D-105 决定 7 port，server onAppend 同构）：
      // turn/end = 回合收口（无在飞工具调用），挂起重挂在此刻兑现（软重启，账本/投影/身份零接触）
      if (event.type === "turn/start") session.turnRunning = true;
      if (event.type === "turn/end") {
        session.turnRunning = false;
        if (session.pendingRemount && !session.remounting) {
          void remountRuntimeSession(session, input);
        }
      }
    };
    session.onAppend = onAppend; // 路由存会话（重挂复用——投影/扇出跨重建不换）
    // ⑦ 装配与接线（初挂路）：与回合边界重挂共用同一份构建（buildRuntimeHarness——
    // server #buildHarness 同构归一，禁两份实现漂移）；created 发射语义在其内
    //（remount:false = 初挂专属段照跑）；onAppend 路由含回合生命周期（下方定义）
    await buildRuntimeHarness(session, { ...input }, onAppend, { remount: false });
    sessions.set(id, session);
    await dirs.upsert(cwd, id); // 带目录建会话 = 自动登记（与 server 同一语义）
    const title = deriveSessionTitle(projection.rows); // R202/D-085：快照帧与 snapshot() 同源派生
    deliver({
      kind: "snapshot",
      sessionId: id,
      snapshot: {
        ...projection.snapshot(id, currentSeq(id)),
        ...(title !== undefined ? { title } : {}),
        state: stateWithQueue(projection.state, session.ctx),
      },
    });
    deliver({ kind: "sessions.changed" }); // 列表事实变（R176；与 server 同形）
    return session;
  };

  /** 子代理系统提示（§7.3 spawn preamble）：与 server SessionRegistry.CHILD_PREAMBLE 同文
   *  （自动送达句 2026-12-05 审查批补，dsh withResultDeliveryGuidance 口径） */
  const CHILD_PREAMBLE = [
    "You are a subagent spawned by another session (the parent).",
    "- You cannot spawn further subagents; the subagent tools are not available to you.",
    "- You cannot interact with the user: approval requests outside your granted snapshot are auto-denied (do not retry them), and there is no question tool. Write missing facts and limitations into your final report instead.",
    "- Your final answer is delivered automatically to the parent; the parent does not receive your full transcript, tool output, or reasoning — include the result and relevant evidence in that answer.",
    "- Work inside your working directory; use paths relative to it.",
    "- Finish with a clear final report as your last assistant message.",
  ].join("\n");

  /** 插件装配快照（listPlugins 与 pluginAdmin 缝共用——一操作两调用者，user-actions 方法
   *  论）：现场发现 + 官方清单映射 + 引擎回落 memo 落账（P1-B：start 失败过的件按 failed
   *  露出）+ 装配告警（此前 runtime 侧丢弃，server 同源上屏——M7 补齐） */
  const pluginSnapshot = async (): Promise<{
    plugins: PluginState[];
    fingerprint: string;
    warnings: string[];
  }> => {
    const current = await prepareRuntimeWithFallbacks(dataDir, globalDir, engineFallbacks);
    const settings = await readSettings(globalDir);
    // 内圈壳核心行 + 外圈三来源（D-112 批 2，server 同构）：①盘上件行（prepared.states）
    // ②dev 内置可达行 ③缺件降级行（failed + 告警点名）。
    // 界面件 9 静态行**有意不发**（D-112 批 4，server 快照注释同款决定）：SDK 宿主没有
    // web bundle，界面件不在本进程跑——报了就是假话；嵌入者自建的 UI 不在壳核心清单里。
    // server 侧才发（它的 web bundle 真带界面件），两形态快照行数因此有意不同构。
    const official: PluginState[] = [];
    for (const entry of defaultPreset) {
      const enabled = isPluginEnabled(settings, entry.id);
      const row: PluginState = {
        id: entry.id,
        version: sdkVersion(),
        versions: [],
        name: entry.id,
        source: "official",
        forms: ["engine"],
        enabled,
        state: enabled ? "loaded" : "disabled",
        inject: [],
        warnings: [],
      };
      if (OFFICIAL_PLUGIN_IDS.has(entry.id)) {
        row.locked = true; // 壳核心锁（D-112 批 4）：三组分组的判定源，客户端不持 id 集
        official.push(row);
        continue;
      }
      if (current.states.some((s) => s.id === entry.id)) continue; // 盘上件行已在
      const mod = await importOuterModule(entry.id, path.join(dataDir, "plugins"));
      if (mod === undefined) {
        row.state = enabled ? "failed" : "disabled";
        row.reason = "缺件——npm 第二来源未拉到（恢复默认装回）";
      } else {
        // dev 内置可达行报自己包的版本（D-112 批 5，server 同构——批 2 审查 P3②）：
        // 生产安装树外圈不随宿主装（devDeps），此分支只有 workspace 链接在的 dev 态
        // 可达；解析失败回落宿主号。内圈行不走这里——壳核心宿主号就是真身
        row.version =
          workspacePackageVersion(`@henira/${entry.id}`, import.meta.url) ?? row.version;
      }
      official.push(row);
    }
    for (const state of current.states) {
      if (OUTER_PRESET_IDS.has(state.id)) state.source = "official";
    }
    const plugins = [...official, ...current.states];
    const fingerprint = createHash("sha1")
      .update(JSON.stringify(plugins.map((p) => [p.id, p.version, p.state, p.enabled])))
      .digest("hex")
      .slice(0, 12);
    return { plugins, fingerprint, warnings: [...current.warnings] };
  };

  /** 安装口（M7 ③，与 server registry.#install 同构；D-112 批 1 两路归一）：本地目录 /
   *  npm 包名拷贝进 plugins/<id>/（config-loader 同一实现）；失败回执不抛（REST/工具读
   *  application 分支）；非失败即广播内容槽刷新并**等完才回执**（两条安装口同权，与
   *  server 同语义）。nextStep 回到 appliedContent 无后缀键（2027-01 SDK 缝批：回合边界
   *  重挂机补齐——带 hooks/MCP 槽的包装完即挂重挂，回合边界句为真；*Restart 三键随
   *  SDK 重挂机补齐退役留协议） */
  const installFromSource = async (source: PluginSource): Promise<PluginChangeReceipt> => {
    const settings = await readSettings(globalDir);
    const waived = new Set<string>();
    for (const [id, entry] of Object.entries(settings?.plugins ?? {})) {
      if (entry?.engineWaiver === true) waived.add(id);
    }
    const receipt = await installPlugin({
      source,
      pluginRoot: path.join(dataDir, "plugins"),
      // D-112 批 2 缩壳：保留字 = 内圈 6 + 界面件 9（外圈官方 id 放行——装 @henira/<外圈
      // id> = 换装一盘一份；npm 拉 @henira/ui-settings 这类界面包仍拒——壳核心不收影子）
      officialIds: CORE_RESERVED_IDS,
      hostVersion: sdkVersion(),
      engineWaivedIds: waived,
    });
    if (receipt.application !== "failed") {
      if (receipt.id !== undefined) {
        // 安装来源章（D-112 批 4 来源小标，server #install 同构）：npm 通道 = "npm"，
        // 目录安装 = "ai"（当前唯一消费者是会话内 AI 工具）。章住 settings 不进包
        // manifest——盖 manifest 会让「同版本同内容」树比较在重装时误判异内容
        await setPluginSetting(globalDir, receipt.id, {
          origin: source.kind === "npm-package" ? "npm" : "ai",
        });
        outerModuleCache.delete(`${path.join(dataDir, "plugins")}::${receipt.id}`);
        invalidateShipModule(path.join(dataDir, "plugins", receipt.id, "dist", "index.js"));
        // 官方槽名表随装卸失效（批 2 审查 P2，server 同构）：缺件期冻结的 undefined 不残留
        officialSlotByEntry.clear();
        // ⑦ 带 hooks/mcp 槽的包装完即挂回合边界重挂（2027-01 SDK 缝批，server #install
        // 同构判据）：hooks 馈送 / MCP 声明只随装配重建入会话；纯内容包不重挂（零浪费，
        // 内容槽已即时刷新）；引擎件 awaiting-confirm 由放行卡批准路重挂（releasePluginRecords）
        const installed = path.join(dataDir, "plugins", receipt.id);
        if (
          receipt.application === "applied" &&
          receipt.version !== undefined &&
          (existsSync(path.join(installed, "hooks")) || existsSync(path.join(installed, "mcp")))
        ) {
          markRemountPending();
        }
      }
      // 回执键：install.ts 本就回 appliedContent 无后缀键——2027-01 重挂机在场后该句
      // 对 SDK 为真（旧代码在此换 appliedContentRestart 变体，随重挂机补齐整段退役；
      // *Restart 三键留协议零消费，形状零破坏）。直通 receipt 不再换键。
      await refreshContentReaders();
      deliver({ kind: "plugins.changed" }); // 图事实变（与 server 同形：全部落盘后发，消费者自拉）
      return receipt;
    }
    return receipt;
  };

  const installFromDirectory = async (sourceDir: string): Promise<PluginChangeReceipt> =>
    installFromSource({ kind: "local-directory", path: sourceDir });

  /** npm 第二来源安装（D-112 批 1）：`@henira/<id>` 剥 scope 落位；version 缺省 latest */
  const installFromNpm = async (name: string, version?: string): Promise<PluginChangeReceipt> =>
    installFromSource({
      kind: "npm-package",
      name,
      ...(version !== undefined ? { version } : {}),
    });

  /** 恢复默认（D-112 决定 4 缺件恢复路；与 server restoreDefaultPlugins 同构）：
   *  外圈 21 件逐件 npm 装缺件——缺件才装，在盘不动。缺件判据 = detectInstalled
   *  （与安装口同尺：空壳目录不算在盘，恢复默认换装顶掉；2026-12-30 批 1 审查 P2 归一） */
  const restoreDefaultPlugins = async (): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }> => {
    const installed: string[] = [];
    const skipped: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    for (const id of OUTER_PRESET_IDS) {
      const onDisk = await detectInstalled(path.join(dataDir, "plugins"), id);
      if (onDisk !== undefined) {
        skipped.push(id);
        continue;
      }
      const receipt = await installFromNpm(`@henira/${id}`);
      if (receipt.application === "failed") {
        failed.push({ id, reason: receipt.reason ?? "install failed" });
      } else {
        installed.push(id);
      }
    }
    return { installed, skipped, failed };
  };

  /** 更新检查 TTL 缓存（D-112 批 4；server #updateReport 同构——嵌入方 UI 轮询共享批查） */
  let updateReportCache: { at: number; report: PluginUpdateReport } | undefined;
  const UPDATE_CHECK_TTL_MS = 10 * 60 * 1000;

  /** 更新检查（D-112 批 4 更新徽章数据源；server pluginUpdates 同构）：盘上外圈官方件
   *  逐件 npm view latest 对比。只查盘上件（versionDir 在场——dev 内置可达行的更新是
   *  git/pnpm 的事）；第三方包不查（manifest name ≠ npm 名）。fetchLatest 注入口 =
   *  测试假 latest（不真出网）。 */
  const pluginUpdates = async (opts?: {
    refresh?: boolean;
    fetchLatest?: (name: string) => Promise<string>;
  }): Promise<PluginUpdateReport> => {
    const cached = updateReportCache;
    if (
      opts?.refresh !== true &&
      cached !== undefined &&
      Date.now() - cached.at < UPDATE_CHECK_TTL_MS
    ) {
      return cached.report;
    }
    const snapshot = await pluginSnapshot();
    const rows = snapshot.plugins.filter(
      (p) => p.source === "official" && p.locked !== true && p.versionDir !== undefined,
    );
    const fetchLatest = opts?.fetchLatest ?? ((name: string) => npmLatestVersion(name));
    const updates: PluginUpdateReport["updates"] = [];
    const failures: PluginUpdateReport["failures"] = [];
    const POOL = 5; // 并发池：与 server 同参（21 件 × ~1s 串行太慢；5 路不撞限流）
    for (let i = 0; i < rows.length; i += POOL) {
      await Promise.all(
        rows.slice(i, i + POOL).map(async (row) => {
          try {
            const latest = await fetchLatest(`@henira/${row.id}`);
            updates.push({
              id: row.id,
              version: row.version,
              latest,
              updateAvailable: compareVersions(latest, row.version) > 0,
            });
          } catch (err) {
            failures.push({
              id: row.id,
              reason: err instanceof Error ? err.message : String(err),
            });
          }
        }),
      );
    }
    const report: PluginUpdateReport = {
      updates,
      failures,
      checkedAt: new Date().toISOString(),
    };
    updateReportCache = { at: Date.now(), report };
    return report;
  };

  /** engines.henira 豁免开关写缝（D-112 批 4 UI 入口；server setEngineWaiver 同构）：
   *  安装失败路「忽略版本检查仍要安装」——用户主动豁免，门不退；写 false = 撤销豁免。 */
  const setEngineWaiver = async (id: string, waived: boolean): Promise<void> => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      throw new Error("invalid plugin id");
    }
    await setPluginSetting(globalDir, id, { engineWaiver: waived });
  };

  /** ⑦ 内容槽即时刷（D-105 决定 7 轻档）：遍历在订顶层会话刷 skills / commands 读者件
   *  并等完（可选服务尽力而为——槽缺席 / 刷新失败静默，#restoreContext 软机制同款）；
   *  子会话跳过（下轮 activation 本就新装配，与 server #markRemountPending 同口径）。 */
  const refreshContentReaders = async (): Promise<void> => {
    const refreshing: Promise<void>[] = [];
    for (const session of sessions.values()) {
      if (session.childOf !== undefined) continue;
      for (const slot of ["skills", "commands"] as const) {
        try {
          const refreshed = session.ctx?.get(slot).refresh?.();
          if (refreshed instanceof Promise) {
            refreshing.push(refreshed.catch(() => {})); // 刷新失败不外逃
          }
        } catch {
          // 无该槽（自定义清单没挂读者件）= 静默跳过
        }
      }
    }
    await Promise.all(refreshing);
  };

  /** 启停 / 卸载 / 版本钉（M7 ④ 抽出：facade 方法与 pluginAdmin 缝共用实现——一操作
   *  两调用者；内圈官方件抛错由本缝转 [protected] 回执，facade 侧保持既有抛错形状）。
   *  成功路发 plugins.changed 全局信号帧（server registry 同形：失败路 / 抛错路不发） */
  const changePluginEnabled = async (id: string, enabled: boolean): Promise<void> => {
    if (OFFICIAL_PLUGIN_IDS.has(id)) throw new Error("official plugin is not toggleable");
    if (defaultPreset.some((entry) => entry.id === id)) {
      // 外圈官方件可停用（D-064 plugin-mcp / D-065 fs 族 / shell 族 / breaker，与 server 同语义）
      await setPluginSetting(globalDir, id, { enabled });
      deliver({ kind: "plugins.changed" });
      markRemountPending(); // ⑦ 装了就生效（D-105）：外圈官方件启停回合边界生效（2027-01 补齐）
      return;
    }
    if (!existsSync(path.join(dataDir, "plugins", id))) throw new Error("plugin not found");
    await setPluginSetting(globalDir, id, { enabled });
    deliver({ kind: "plugins.changed" });
    markRemountPending(); // ⑦ 装了就生效（D-105）：目录件启停回合边界生效
  };
  const removePluginDir = async (id: string): Promise<void> => {
    if (OFFICIAL_PLUGIN_IDS.has(id)) throw new Error("official plugin is not removable");
    const dir = path.join(dataDir, "plugins", id);
    if (!existsSync(dir)) throw new Error("plugin not found");
    await fs.rm(dir, { recursive: true, force: true });
    outerModuleCache.delete(`${path.join(dataDir, "plugins")}::${id}`);
    invalidateShipModule(path.join(dataDir, "plugins", id, "dist", "index.js"));
    officialSlotByEntry.clear(); // 槽名表随卸载失效（同 installFromSource）
    const settings = await readSettings(globalDir);
    if (settings?.plugins?.[id] !== undefined) {
      const plugins = { ...settings.plugins };
      delete plugins[id];
      await writeSettings(globalDir, { plugins });
    }
    deliver({ kind: "plugins.changed" });
    markRemountPending(); // ⑦ 装了就生效（D-105）：卸载回合边界重建（外圈件卸后回落官方）
  };
  // 版本钉退役（D-112 批 1：换版本 = 卸载重装一 id 一份）——pinPluginVersion 删除

  /** 放行预览（D-111 §5.1；SDK 与 server releasePreview 同构，状态源=现场重扫）：
   *  无可放行面（纯内容包 / 已全放行 / 未知 id / 官方件）= undefined */
  const releasePreviewFor = async (id: string): Promise<ReleasePreview | undefined> => {
    const current = await prepareRuntimeWithFallbacks(dataDir, globalDir, engineFallbacks);
    const target = current.states.find((p) => p.id === id);
    if (target === undefined || target.source !== "managed") return undefined;
    const enginePending = target.forms.includes("engine") && target.state === "awaiting-confirm";
    const hooksPending = (target.hooks ?? []).some((h) => !h.confirmed);
    const mcpPending = (target.mcp ?? []).some((m) => !m.confirmed);
    if (!enginePending && !hooksPending && !mcpPending) return undefined;
    const preview: ReleasePreview = { id, version: target.version };
    if (target.description !== undefined) preview.description = target.description;
    if (enginePending) {
      // 一盘一份（D-112 批 2）：包根即版本目录（旧形状兼容已砍）
      const versionDir = target.versionDir ?? path.join(dataDir, "plugins", id);
      let dependencies: string[] | undefined;
      try {
        const manifest = JSON.parse(
          readFileSync(path.join(versionDir, "package.json"), "utf8"),
        ) as { dependencies?: Record<string, string> };
        const keys = Object.keys(manifest.dependencies ?? {});
        if (keys.length > 0) dependencies = keys;
      } catch {
        // 清单读不到不挡预览（装载期自会校验）
      }
      preview.engine = {
        path: versionDir,
        ...(dependencies !== undefined ? { dependencies } : {}),
      };
    }
    const pendingHooks = (target.hooks ?? []).filter((h) => !h.confirmed);
    if (pendingHooks.length > 0) {
      preview.hooks = pendingHooks.map((h) => ({ event: h.event, command: h.command }));
    }
    const pendingMcp = (target.mcp ?? []).filter((m) => !m.confirmed);
    if (pendingMcp.length > 0) {
      preview.mcp = pendingMcp.map((m) => ({ name: m.name, target: m.target }));
    }
    const pendingPatches = (target.patches ?? []).filter((p) => p.status === "pending");
    if (pendingPatches.length > 0) {
      preview.patches = pendingPatches.map((p) => ({
        kind: p.kind,
        name: p.name,
        ...(p.core === true ? { core: true } : {}),
      }));
    }
    return preview;
  };

  /** 放行（D-111 §5.1；SDK 与 server releasePlugin 同构）：一次确认写三份放行记录。
   *  ⑦ 放行即挂回合边界重挂（2027-01 SDK 缝批补齐）——running 会话下一回合边界重建
   *  装配，awaiting 件随重挂放行入会话。
   *  expected = 卡上所见预览（批旧放新防线，与 server 同规）：本路每次调用本就现扫，
   *  落账前重算预览与卡上比对，不符 = stale-preview fail-closed 不写放行记录 */
  const releasePluginRecords = async (
    id: string,
    expected?: ReleasePreview,
  ): Promise<"released" | "nothing-pending" | "missing" | "stale-preview"> => {
    const current = await prepareRuntimeWithFallbacks(dataDir, globalDir, engineFallbacks);
    const target = current.states.find((p) => p.id === id);
    if (target === undefined || target.source !== "managed") return "missing";
    const enginePending = target.forms.includes("engine") && target.state === "awaiting-confirm";
    const hooksPending = (target.hooks ?? []).some((h) => !h.confirmed);
    const mcpPending = (target.mcp ?? []).some((m) => !m.confirmed);
    if (!enginePending && !hooksPending && !mcpPending) return "nothing-pending";
    if (expected !== undefined) {
      const fresh = await releasePreviewFor(id); // 同源现扫重算，与卡上比对
      if (fresh === undefined || JSON.stringify(fresh) !== JSON.stringify(expected)) {
        return "stale-preview";
      }
    }
    const patch: { confirmedVersion?: string; mcpFingerprint?: string; hooksFingerprint?: string } =
      {};
    if (enginePending) patch.confirmedVersion = target.version;
    if (mcpPending && target.mcpFingerprint !== undefined) {
      patch.mcpFingerprint = target.mcpFingerprint;
    }
    if (hooksPending && target.hooksFingerprint !== undefined) {
      patch.hooksFingerprint = target.hooksFingerprint;
    }
    await setPluginSetting(globalDir, id, patch);
    deliver({ kind: "plugins.changed" });
    // ⑦ 放行卡批准 → confirmedVersion 写回 → 重挂放行（2027-01 SDK 缝批，server :917
    // 同语义——awaiting 件重挂后守卫自然放行）
    markRemountPending();
    return "released";
  };

  /** 宿主管理缝 pluginAdmin（M7 / D-105，与 server #pluginAdminDefinition 同构）：插件
   *  管理件（plugin-manager）的唯一能力通道——操作逻辑一份住 runtime（pluginSnapshot /
   *  installFromDirectory + 既存启停/卸载/换版方法的回执化包装），facade.listPlugins 与
   *  本缝两调用方共用同一实现。自保护由 OFFICIAL_PLUGIN_IDS 承担（回执 [protected]）；
   *  回执码表住 protocol（PLUGIN_NEXT_STEP 静态映射）。 */
  const pluginAdminDefinition = (): ServiceDefinition<PluginAdminService> => {
    return {
      name: "pluginAdmin",
      async start() {
        const service: PluginAdminService = {
          async snapshot() {
            const snap = await pluginSnapshot();
            return { plugins: snap.plugins, warnings: snap.warnings };
          },
          async installFromDirectory(sourceDir) {
            return installFromDirectory(sourceDir);
          },
          async installFromNpm(name, version) {
            return installFromNpm(name, version);
          },
          async restoreDefaults() {
            return restoreDefaultPlugins();
          },
          async setEnabled(id, enabled) {
            if (OFFICIAL_PLUGIN_IDS.has(id)) {
              return {
                id,
                application: "failed",
                reason: `[protected] ${PLUGIN_ACTION_FAILURE.protected}`,
              };
            }
            try {
              await changePluginEnabled(id, enabled);
            } catch {
              return {
                id,
                application: "failed",
                reason: `[not-found] ${PLUGIN_ACTION_FAILURE.notFound}`,
              };
            }
            // ⑦ 回执键无后缀（2027-01 SDK 缝批：重挂机在场——「回合边界重建」句为真）
            return { id, application: "applied", nextStep: PLUGIN_NEXT_STEP.appliedChange };
          },
          async removePlugin(id) {
            if (OFFICIAL_PLUGIN_IDS.has(id)) {
              return {
                id,
                application: "failed",
                reason: `[protected] ${PLUGIN_ACTION_FAILURE.protected}`,
              };
            }
            try {
              await removePluginDir(id);
            } catch {
              return {
                id,
                application: "failed",
                reason: `[not-found] ${PLUGIN_ACTION_FAILURE.notFound}`,
              };
            }
            return { id, application: "applied", nextStep: PLUGIN_NEXT_STEP.removed };
          },
          async releasePreview(id) {
            return releasePreviewFor(id);
          },
          async release(id, expected) {
            const outcome = await releasePluginRecords(id, expected);
            if (outcome === "missing") {
              return {
                id,
                application: "failed",
                reason: "[not-found] No such plugin is installed on disk.",
              };
            }
            if (outcome === "nothing-pending") {
              return {
                id,
                application: "already-installed",
                nextStep: PLUGIN_NEXT_STEP.alreadyInstalled,
              };
            }
            if (outcome === "stale-preview") {
              // 卡上所见 ≠ 现场（挂起期间包变了）：fail-closed 不放行，回执说真话
              //（awaitingConfirm 文案自带「再叫一声重弹卡」指路）
              return {
                id,
                application: "awaiting-confirm",
                nextStep: PLUGIN_NEXT_STEP.awaitingConfirm,
              };
            }
            return { id, application: "applied", nextStep: PLUGIN_NEXT_STEP.appliedChange };
          },
        };
        return service;
      },
    };
  };

  /** 宿主能力缝 agentHost（与 server #agentHostDefinition 同构）：装配子 harness、写
   *  spawn 前导、跑子 loop、维护活动快照；结算提取两形态共用 plugin-subagent 出口 */
  const agentHostDefinition = (parent: {
    id: string;
    directory: string;
  }): ServiceDefinition<AgentHostService> => {
    return {
      name: "agentHost",
      async start() {
        const service: AgentHostService = {
          async create(input) {
            const parentSession = sessions.get(parent.id);
            if (parentSession === undefined) throw new Error("parent session is not mounted");
            // 父会话级允许快照（§8）：scope:"session" 仍生效的允许在此刻种入子账本
            //（source:"delegation"）；与 server 同构
            const allowance = sessionAllowance(parentSession.ctx.get("session").events());
            const directory = path.join(parent.directory, "subagents", input.runId);
            const subagent = {
              name: input.name,
              agent: input.agent,
              model: `${input.model?.provider ?? ""}/${input.model?.id ?? ""}`,
              depth: 1 as const,
              ...(input.skills !== undefined ? { skills: [...input.skills] } : {}),
            };
            // fork 子代理（§5.2/§7.3）：父账本最后一个 turn/end 之前的前缀写成子账本；
            // 子账本已存在 = 恢复（send_message 跨重启续聊），不重复 spawn 前导
            const isFork = input.forkAtSeq !== undefined;
            if (isFork) {
              await seedForkLedger({
                targetDir: directory,
                header: {
                  version: 1,
                  id: input.runId,
                  createdAt: Date.now(),
                  cwd: input.cwd,
                  parentSession: parent.id,
                  parentToolCallId: input.parentToolCallId,
                  subagent,
                },
                sourceEvents: parentSession.ctx.get("session").events(),
                atSeq: input.forkAtSeq,
              });
            }
            const hasLedger =
              isFork ||
              (await fs
                .stat(path.join(directory, SESSION_LOG_FILE))
                .then((stat) => stat.size > 0)
                .catch(() => false));
            // 续聊 / fork = activation 重快照（§8）：清旧会话允许再种当前（父无允许也落 revoked）
            const delegation =
              allowance.rules.length > 0 || allowance.tools.size > 0 || hasLedger
                ? {
                    rules: allowance.rules,
                    tools: [...allowance.tools],
                    ...(hasLedger ? { resnapshot: true } : {}),
                  }
                : undefined;
            const session = await mountRuntimeSession({
              id: input.runId,
              cwd: input.cwd,
              directory,
              source: "fork",
              child: {
                parentSession: parent.id,
                parentToolCallId: input.parentToolCallId,
                subagent,
                registerAllow: input.tools.allow,
                ...(input.maxTurns !== undefined ? { maxTurns: input.maxTurns } : {}),
                ...(delegation !== undefined ? { delegation } : {}),
              },
            });
            children.set(input.runId, { session, parentSessionId: parent.id });
            const childSession = session.ctx.get("session");
            if (hasLedger) {
              for (const event of childSession.events()) session.projection.ingest(event);
              session.projection.finalizeHangingCompactions();
              try {
                await session.ctx.get("loop").restoreContext?.();
              } catch {
                // 恢复失败不影响会话装载（同 server #restoreContext）
              }
            }
            if (isFork || !hasLedger) {
              await childSession.append({
                type: "system/message",
                data: {
                  turn: "spawn",
                  step: 0,
                  content: CHILD_PREAMBLE,
                  key: "subagent/preamble",
                },
              });
              if (input.systemPrompt.trim() !== "") {
                await childSession.append({
                  type: "system/message",
                  data: {
                    turn: "spawn",
                    step: 0,
                    content: input.systemPrompt,
                    key: "subagent/role",
                  },
                });
              }
            }
            const activity = {
              lastProgressAt: Date.now(),
              runningTools: new Map<string, { since: number }>(),
            };
            const markProgress = (): void => {
              activity.lastProgressAt = Date.now();
            };
            session.ctx.events.on("step/start", markProgress);
            session.ctx.events.on("step/end", markProgress);
            session.ctx.events.on("loop/event", (payload: unknown) => {
              const event = payload as LoopEvent;
              if (event.type === "tool-started") {
                activity.runningTools.set(event.callId, { since: Date.now() });
                markProgress();
              } else if (event.type === "tool-finished") {
                activity.runningTools.delete(event.callId);
                markProgress();
              }
            });
            let controller: AbortController | undefined;
            let interruptReason: "user" | "model" | "system" | undefined;
            const handle: import("@henira/protocol").ChildAgentHandle = {
              sessionId: input.runId,
              directory,
              async run(prompt, options, signal) {
                if (controller !== undefined) {
                  throw new Error("child agent already has an activation in flight");
                }
                const baseline = childSession.events().length;
                const activation = new AbortController();
                controller = activation;
                interruptReason = undefined;
                signal?.addEventListener("abort", () => activation.abort(signal.reason), {
                  once: true,
                });
                try {
                  const stream = session.ctx.get("loop").run(prompt, activation.signal, {
                    source: "subagent-task",
                    ...(options?.modelText !== undefined ? { modelText: options.modelText } : {}),
                    ...(options?.modelId !== undefined ? { modelId: options.modelId } : {}),
                    ...(options?.reasoningEffort !== undefined
                      ? { reasoningEffort: options.reasoningEffort }
                      : {}),
                    ...(options?.permissionMode !== undefined
                      ? { permissionMode: options.permissionMode }
                      : {}),
                  });
                  for await (const event of stream) {
                    void event;
                  }
                } finally {
                  controller = undefined;
                }
                // childSettlementFromEvents 动态取（D-112 批 2 外圈盘上化）
                const subagentMod = await importOuterModule(
                  "plugin-subagent",
                  path.join(dataDir, "plugins"),
                );
                if (subagentMod === undefined) {
                  throw new Error("plugin-subagent missing — child settlement unavailable");
                }
                const settle = subagentMod.childSettlementFromEvents as (
                  events: unknown[],
                  reason: unknown,
                ) => import("@henira/protocol").ChildSettlement;
                return settle(childSession.events().slice(baseline), interruptReason);
              },
              async send(message, opts) {
                // 与 server 同构：空闲 loop 的 send 会开账外回合（无 run() 收结算）——拒绝，
                // 让调用方重试走续聊重装配
                const loop = session.ctx.get("loop");
                if (!loop.isBusy()) {
                  throw new Error("subagent is not running an activation; retry to resume it");
                }
                await loop.send(message, {
                  steer: true,
                  ...(opts?.modelText !== undefined ? { modelText: opts.modelText } : {}),
                });
              },
              async interrupt(reason) {
                interruptReason = reason;
                controller?.abort();
              },
              activity(): SubagentActivity {
                return {
                  lastProgressAt: activity.lastProgressAt,
                  runningTools: [...activity.runningTools.entries()]
                    .slice(0, 5)
                    .map(([tool, meta]) => ({ tool, since: meta.since })),
                };
              },
              async dispose() {
                controller?.abort();
                controller = undefined;
                await session.harness.dispose().catch(() => {});
                children.delete(input.runId);
              },
            };
            return handle;
          },
        };
        return service;
      },
    };
  };

  /** 子会话账本读取（未在订兜底；与 server childLedgerEvents 同构） */
  const childLedgerEvents = async (
    parentSessionId: string,
    runId: string,
  ): Promise<SessionEvent[] | undefined> => {
    const parentDir = await resolveSessionDir(parentSessionId);
    if (parentDir === undefined) return undefined;
    try {
      const raw = await fs.readFile(
        path.join(parentDir, "subagents", runId, "session.v1.jsonl"),
        "utf8",
      );
      return raw
        .split("\n")
        .filter((line) => line.trim() !== "")
        .slice(1)
        .map((line) => JSON.parse(line) as SessionEvent);
    } catch {
      return undefined;
    }
  };

  const facade: HeniraFacade = {
    async createSession(sessionOpts) {
      const cwd = sessionOpts?.cwd ?? process.cwd();
      if (!isAbsoluteCwd(cwd)) throw new Error("cwd must be an absolute path");
      const id = `s-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
      const directory = path.join(dataDir, "projects", projectKey(cwd), "sessions", id);
      await fs.mkdir(directory, { recursive: true });
      let session: RuntimeSession;
      try {
        session = await mountRuntimeSession({ id, cwd, directory, source: "startup" });
      } catch (err) {
        // P1-B（与 server create 同构）：失败即回滚刚建的目录——不留孤儿桩；attach/fork
        // 路不回滚（真实历史账本）
        await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
        throw err;
      }
      return { ...session.summary };
    },

    async listSessions() {
      return [...sessions.values()].map((s) => {
        const title = s.summary.title ?? deriveSessionTitle(s.projection.rows);
        return {
          ...s.summary,
          ...(title !== undefined ? { title } : {}),
          busy: s.projection.state.busy,
        };
      });
    },

    async prompt(sessionId, text, opts) {
      const session = requireSession(sessions, sessionId);
      // 入队即活动：忙时排队不立即落账，onAppend 摸不到——先摸一次（列表排序真源）
      session.summary.updatedAt = Date.now();
      const receipt = await session.ctx.get("loop").send(text, {
        steer: (opts as { steer?: boolean } | undefined)?.steer,
        modelText: opts?.modelText,
        modelId: opts?.modelId,
        reasoningEffort: opts?.reasoningEffort,
        permissionMode: opts?.permissionMode,
        // 附件引用透传（D-108：进程内嵌形态无上传端点，引用由嵌入方自备——confirm 缺席，
        // 直接 send 时 loop 原样落账）
        ...(opts?.attachments !== undefined ? { attachments: opts.attachments } : {}),
      });
      return { queued: receipt.id !== "", id: receipt.id === "" ? null : receipt.id };
    },

    async commands(sessionId, _opts) {
      // 子会话键（commands.md §4 整体审查批）：runId 直查 children——runtime 形态无顶层
      // 注册表；parentHint 形参收下但进程内形态 children 即唯一父，无歧义不需 hint
      const childSession = children.get(sessionId)?.session;
      const session = childSession ?? requireSession(sessions, sessionId);
      let commands: CommandInfo[] = [];
      try {
        commands = session.ctx.get("commands").list();
      } catch {
        // plugin-commands 停用：命令区缺席（skills 区照常——两区独立降级）
      }
      let skills: SkillSummary[] = [];
      try {
        skills = await session.ctx.get("skills").list();
      } catch {
        // plugin-skills 停用：技能区缺席（对称降级）
      }
      return { commands, skills };
    },

    async expandCommand(sessionId, name, args) {
      const session = requireSession(sessions, sessionId);
      let service: CommandService;
      try {
        service = session.ctx.get("commands");
      } catch {
        throw new Error("commands unavailable");
      }
      const text = service.expand(name, args ?? "");
      if (text === undefined) throw new Error("unknown command");
      return { text };
    },

    async steer(sessionId, entryId) {
      return requireSession(sessions, sessionId).ctx.get("loop").steer(entryId);
    },

    async promoteQueueEntry(sessionId, entryId) {
      return requireSession(sessions, sessionId).ctx.get("loop").promote(entryId);
    },

    async removeQueueEntry(sessionId, entryId) {
      return requireSession(sessions, sessionId).ctx.get("loop").remove(entryId);
    },

    async resumeQueue(sessionId) {
      return requireSession(sessions, sessionId).ctx.get("loop").resume();
    },

    async interrupt(sessionId) {
      await requireSession(sessions, sessionId).ctx.get("loop").interrupt();
    },

    async compact(sessionId, instructions) {
      const session = requireSession(sessions, sessionId);
      let service: CompactionService;
      try {
        service = session.ctx.get("compaction");
      } catch {
        return { state: "rejected", reason: "compaction-unavailable" } satisfies CompactionResponse;
      }
      return service.request(instructions !== undefined ? { instructions } : undefined);
    },

    async goalEdit(sessionId, patch) {
      return goalAction(requireSession(sessions, sessionId), "edit", patch);
    },

    async goalPause(sessionId) {
      return goalAction(requireSession(sessions, sessionId), "pause");
    },

    async goalResume(sessionId) {
      return goalAction(requireSession(sessions, sessionId), "resume");
    },

    async goalClear(sessionId) {
      return goalAction(requireSession(sessions, sessionId), "clear");
    },

    async fork(sessionId, atSeq) {
      const source = requireSession(sessions, sessionId);
      const sessionService = source.ctx.get("session");
      const store = await forkSession({
        sourceDir: path.join(dataDir, "projects", projectKey(source.cwd), "sessions", sessionId),
        sourceHeader: sessionService.header(),
        sourceEvents: sessionService.events(),
        atSeq,
      });
      const childId = store.header.id;
      const childCwd = store.header.cwd;
      const childDirectory = store.directory;
      await store.close(); // 子锁释放后交共享装配（与新建同所有权——先 close 再 mount）
      await mountRuntimeSession({
        id: childId,
        cwd: childCwd,
        directory: childDirectory,
        source: "fork",
      });
      return childId;
    },

    async settleApproval(sessionId, requestId, decision, scope, feedback) {
      const session = requireSession(sessions, sessionId);
      return session.ctx.get("interaction").settle(requestId, {
        kind: "approval",
        requestId,
        decision,
        ...(scope !== undefined ? { scope } : {}),
        ...(feedback !== undefined ? { feedback } : {}),
      });
    },

    async sessionPermissions(sessionId) {
      const session = requireSession(sessions, sessionId);
      const allowance = sessionAllowance(session.ctx.get("session").events());
      const config = session.ctx.get("config");
      const snapshot: PermissionSnapshot = {
        session: { rules: allowance.rules, tools: [...allowance.tools] },
        project: [...(await config.projectPermissionRules())],
        global: [...(await config.permissionRules())],
      };
      return snapshot;
    },

    async revokeSessionApprovals(sessionId, opts) {
      const session = requireSession(sessions, sessionId);
      await session.ctx.get("session").append({
        type: "approval/revoked",
        data: {
          scope: "session",
          ...(opts?.tool !== undefined ? { tool: opts.tool } : {}),
          ...(opts?.rule !== undefined ? { rule: opts.rule } : {}),
        },
      });
    },

    async permissionProjects(sessionId) {
      const entries = await dirs.peek();
      const all = entries.length > 0 ? entries : await dirs.list();
      const valid = all.filter(usableProjectDir);
      const projects: PermissionProjectSummary[] = [];
      for (const dir of valid) {
        const view = await readPermissionRules(
          projectPermissionsPath(path.join(dataDir, "projects", dir.key)),
        );
        const allowCount = view.rules.filter((rule) => rule.decision === "allow").length;
        projects.push({
          id: dir.id,
          key: dir.key,
          cwd: dir.cwd,
          name: dir.displayName || path.basename(dir.cwd) || dir.cwd,
          allowCount,
          denyCount: view.rules.length - allowCount,
          status: view.status,
        });
      }
      let currentId: string | undefined;
      if (sessionId !== undefined) {
        const cwd = sessions.get(sessionId)?.cwd;
        if (cwd !== undefined) currentId = valid.find((dir) => sameCwd(dir.cwd, cwd))?.id;
      }
      if (currentId !== undefined) {
        const index = projects.findIndex((project) => project.id === currentId);
        if (index > 0) projects.unshift(...projects.splice(index, 1));
      }
      return { projects, ...(currentId !== undefined ? { currentId } : {}) };
    },

    async projectPermissions(id): Promise<PermissionProjectView> {
      const dir = await dirs.get(id);
      if (dir === undefined || !usableProjectDir(dir)) throw new Error("project not found");
      const view = await readPermissionRules(
        projectPermissionsPath(path.join(dataDir, "projects", dir.key)),
      );
      return {
        id: dir.id,
        key: dir.key,
        cwd: dir.cwd,
        name: dir.displayName || path.basename(dir.cwd) || dir.cwd,
        ...view,
      };
    },

    async removeProjectPermissionRule(id, rule: PermissionRule) {
      const dir = await dirs.get(id);
      if (dir === undefined || !usableProjectDir(dir)) throw new Error("project not found");
      const result = await removePermissionRule(
        projectPermissionsPath(path.join(dataDir, "projects", dir.key)),
        rule,
      );
      return result.removed;
    },

    async globalPermissions(): Promise<PermissionRulesView> {
      return readPermissionRules(globalPermissionsPath(globalDir));
    },

    async removeGlobalPermissionRule(rule: PermissionRule) {
      return (await removePermissionRule(globalPermissionsPath(globalDir), rule)).removed;
    },

    async settleQuestion(sessionId, requestId, answer) {
      const session = requireSession(sessions, sessionId);
      return session.ctx
        .get("interaction")
        .settle(
          requestId,
          Array.isArray(answer)
            ? { kind: "question", requestId, answers: answer }
            : { kind: "question", requestId, cancelled: true },
        );
    },

    async getSettings() {
      const s = await readSettings(globalDir);
      return { version: 1, model: s?.model, permissionMode: s?.permissionMode, ui: s?.ui };
    },

    async putSettings(patch) {
      const next = await writeSettings(globalDir, patch);
      return { version: 1, model: next.model, permissionMode: next.permissionMode, ui: next.ui };
    },

    async listModels() {
      // 闸门与条目形状与 server 同构（模型目录收敛批）：key + baseUrl 齐备才可选，
      // 条目带显示名/上下文窗/徽章位
      const { credIds, modelsFile } = await runtimeProviderUnion(globalDir);
      const providers: { providers: ModelCatalog["providers"] } = { providers: {} };
      for (const id of new Set([...credIds, ...Object.keys(modelsFile.providers ?? {})])) {
        const entry = modelsFile.providers?.[id];
        // 闸门与 server 同构：缺地址不可选；已知厂商需 key 在册；自定义厂商 key 可选
        if (entry?.baseUrl === undefined) continue;
        if (!credIds.includes(id) && SNAPSHOT[id] !== undefined) continue;
        const baseUrl = entry.baseUrl;
        providers.providers[id] = {
          name: entry.label ?? SNAPSHOT[id]?.name, // 与 server 同口径：label 优先（收敛批审查 2026-11-19）
          baseUrl,
          reasoning: reasoningCapability(id),
          models: runtimeModelEntries(id, modelsFile)
            .filter((m) => m.enabled)
            .map((m) => ({
              id: m.id,
              name: m.name,
              contextWindow: m.contextWindow,
              vision: m.vision,
              reasoning: m.reasoning,
              reasoningOptions: m.reasoningOptions,
            })),
        };
      }
      return providers;
    },

    async listProviders() {
      const { credIds, ids, modelsFile } = await runtimeProviderUnion(globalDir);
      const list = ids.map((id) => {
        const dict = SNAPSHOT[id];
        const override = modelsFile.providers?.[id];
        return {
          id,
          name: override?.label ?? dict?.name ?? id,
          baseUrl: override?.baseUrl,
          connected:
            credIds.includes(id) ||
            (dict === undefined && modelsFile.providers?.[id] !== undefined),
          models: runtimeModelEntries(id, modelsFile),
        };
      });
      list.sort(
        (a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name),
      );
      return { providers: list };
    },

    async listModelPresets() {
      const dict = new Dictionary(globalDir);
      await dict.loadCache();
      const presets: Record<
        string,
        { name?: string; models: Record<string, { name?: string; contextWindow?: number }> }
      > = {};
      for (const [id, p] of Object.entries(dict.entries())) {
        presets[id] = {
          name: p.name,
          models: Object.fromEntries(
            Object.entries(p.models).map(([mid, m]) => [
              mid,
              { name: m.name, contextWindow: m.contextWindow },
            ]),
          ),
        };
      }
      return { presets };
    },

    async refreshModelPresets() {
      return { ok: await new Dictionary(globalDir, fetch).refresh() };
    },

    async connectProvider(providerId, key) {
      await writeCredential(globalDir, providerId, key);
      // 目录种子（与 server connect 同构）：已知厂商缺 baseUrl 时从快照 endpoint 补
      const modelsFile = await readModelsFile(globalDir);
      const entry = modelsFile.providers?.[providerId] ?? {};
      const endpoint = SNAPSHOT[providerId]?.endpoint;
      if (entry.baseUrl === undefined && endpoint !== undefined) {
        await writeModelsFile(globalDir, {
          ...modelsFile,
          providers: {
            ...(modelsFile.providers ?? {}),
            [providerId]: { ...entry, baseUrl: endpoint },
          },
        });
      }
    },

    async disconnectProvider(providerId) {
      await removeCredential(globalDir, providerId);
      // 分档（与 server disconnect 同构）：已知厂商只清显隐——baseUrl/label 永不碰；
      // 自定义厂商整条删
      const modelsFile = await readModelsFile(globalDir);
      if (modelsFile.providers?.[providerId] !== undefined) {
        const providers = { ...modelsFile.providers };
        if (SNAPSHOT[providerId] === undefined) {
          delete providers[providerId];
        } else {
          const rest = { ...providers[providerId] };
          delete rest.hidden;
          if (Object.keys(rest).length === 0) delete providers[providerId];
          else providers[providerId] = rest;
        }
        await writeModelsFile(globalDir, { ...modelsFile, providers });
      }
    },

    async setModelEnabled(providerId, model, enabled) {
      const modelsFile = await readModelsFile(globalDir);
      const entry = modelsFile.providers?.[providerId] ?? {};
      const hidden = new Set(entry.hidden ?? []);
      if (enabled) hidden.delete(model);
      else hidden.add(model);
      await writeModelsFile(globalDir, {
        ...modelsFile,
        providers: {
          ...(modelsFile.providers ?? {}),
          [providerId]: { ...entry, hidden: [...hidden].sort() },
        },
      });
    },

    async putCustomProvider(input: CustomProviderInput) {
      const slug =
        (input.label ?? "provider")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "provider";
      const id = `user-${slug}-${randomBytes(2).toString("hex")}`;
      if (input.key !== undefined) await writeCredential(globalDir, id, input.key);
      const modelsFile = await readModelsFile(globalDir);
      await writeModelsFile(globalDir, {
        ...modelsFile,
        providers: {
          ...(modelsFile.providers ?? {}),
          [id]: {
            ...(input.label === undefined ? {} : { label: input.label }),
            baseUrl: input.baseUrl,
            models: Object.fromEntries(
              input.models.map((m) => [m.model, m.label === undefined ? {} : { label: m.label }]),
            ),
          },
        },
      });
      return { id };
    },

    async putCredential(providerId, key) {
      await writeCredential(globalDir, providerId, key);
    },

    async listUiAssets() {
      return scanUiAssets(path.join(dataDir, "plugins"));
    },

    async listPlugins() {
      // 每次现场发现（与 server 同语义：目录/开关变化即反映；装载走模块缓存）——
      // 快照实现住 pluginSnapshot（与 pluginAdmin 缝共用，一操作两调用者）
      return pluginSnapshot();
    },

    async installPlugin(sourceDir) {
      // 安装口（M7 ③）：与 pluginAdmin 缝共用 installFromDirectory（一操作两调用者）
      return installFromDirectory(sourceDir);
    },

    async installPluginFromNpm(name, version) {
      // npm 第二来源（D-112 批 1）：与 pluginAdmin 缝共用 installFromNpm
      return installFromNpm(name, version);
    },

    async restoreDefaultPlugins() {
      // 恢复默认（D-112 决定 4）：与 pluginAdmin 缝共用实现（一操作两调用者）
      return restoreDefaultPlugins();
    },

    async listPluginUpdates(opts) {
      // 更新检查（D-112 批 4 更新徽章数据源）：与 pluginSnapshot 同源过滤（一操作两调用者）
      return pluginUpdates(opts);
    },

    async setEngineWaiver(id, waived) {
      // engines.henira 豁免开关（D-112 批 4 UI 入口）：settings 直写，门不退
      return setEngineWaiver(id, waived);
    },

    async executeResource(sessionId, pluginId, address): Promise<ResourceReply> {
      const now = Date.now();
      const parsed = parseResourceAddress(address);
      if (parsed === undefined) {
        return { ok: false, error: "invalid resource address", updatedAt: now };
      }
      if (parsed.pluginId !== pluginId) {
        throw new Error("resource ownership violated"); // 越权 403 同语义（facade 抛错形态）
      }
      await outerBootstrap; // 拉件屏障（D-112 批 2）
      const preparedNow = await prepareRuntimePlugins(dataDir, globalDir);
      const declared = preparedNow.mcpServers.some(
        (d) => d.pluginId === parsed.pluginId && d.server === parsed.server,
      );
      if (!declared) {
        throw new Error("server not declared by this plugin");
      }
      const session = requireSession(sessions, sessionId);
      const mcp = session.ctx.get("mcp");
      const result = await mcp.call(
        { pluginId: parsed.pluginId, server: parsed.server, tool: parsed.tool },
        parsed.args,
        AbortSignal.timeout(30_000),
      );
      const text =
        result.content.length > RESOURCE_MAX_CHARS
          ? result.content.slice(0, RESOURCE_MAX_CHARS)
          : result.content;
      return { ok: true, text, updatedAt: Date.now() };
    },

    async setPluginEnabled(id, enabled) {
      // 体住 changePluginEnabled（M7 ④ 抽出——与 pluginAdmin 缝共用实现）
      await changePluginEnabled(id, enabled);
    },

    async setPluginOptions(id, options) {
      if (
        !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) &&
        !defaultPreset.some((entry) => entry.id === id)
      ) {
        throw new Error("plugin not found");
      }
      await setPluginSetting(globalDir, id, { options });
      deliver({ kind: "plugins.changed" }); // 图事实变（server setPluginOptions 同形）
    },

    async getWebSources() {
      // 任一已挂载会话的 web 槽即描述之（单 harness 形态通常恰好一个）；无挂载 =
      // 空清单 + 已配置值；web 槽停用（MissingSlot）= 同样空清单。resolved = UI 显示
      // 用的解析值（sole-available 显示规则，与 server /api/web/sources 同构副本）
      const settings = await readSettings(globalDir);
      const options = (settings?.plugins?.["plugin-web"]?.options ?? {}) as {
        searchProvider?: unknown;
        fetchProvider?: unknown;
      };
      const configured = {
        searchProvider: typeof options.searchProvider === "string" ? options.searchProvider : null,
        fetchProvider: typeof options.fetchProvider === "string" ? options.fetchProvider : null,
      };
      for (const session of sessions.values()) {
        if (session.ctx === undefined) continue;
        try {
          const web = session.ctx.get("web");
          const described = await web.describeProviders();
          return {
            configured,
            resolved: {
              searchProvider: resolveWebSource(configured.searchProvider, described.search),
              fetchProvider: resolveWebSource(configured.fetchProvider, described.fetch),
            },
            ...described,
          };
        } catch {
          break; // web 槽未装配（停用）——不再试别的会话（同装配结果）
        }
      }
      return {
        configured,
        resolved: {
          searchProvider: resolveWebSource(configured.searchProvider, []),
          fetchProvider: resolveWebSource(configured.fetchProvider, []),
        },
        search: [],
        fetch: [],
      };
    },

    async removePlugin(id) {
      // 体住 removePluginDir（M7 ④ 抽出——与 pluginAdmin 缝共用实现）
      await removePluginDir(id);
    },

    async getPluginData(id) {
      return readPluginDataUsage(dataDir, id);
    },

    async deletePluginData(id) {
      const result = await wipePluginData(dataDir, id);
      if (result === "missing") throw new Error("plugin data not found");
    },

    async listDir(sessionId, dirPath) {
      const session = requireSession(sessions, sessionId);
      const root = path.resolve(session.cwd);
      const target = path.resolve(root, dirPath ?? "");
      if (!isWithin(root, target)) {
        throw new Error("path escapes session workspace");
      }
      const dirents = await fs.readdir(target, { withFileTypes: true });
      const entries: { name: string; kind: "file" | "dir"; size?: number; mtime?: number }[] = [];
      for (const dirent of dirents) {
        if (dirent.name.startsWith(".")) continue;
        const stat = await fs.stat(path.join(target, dirent.name)).catch(() => undefined);
        entries.push({
          name: dirent.name,
          kind: dirent.isDirectory() ? "dir" : "file",
          size: dirent.isFile() ? stat?.size : undefined,
          mtime: stat?.mtimeMs,
        });
      }
      return entries;
    },

    async readWorkspaceFile(sessionId, filePath) {
      const session = requireSession(sessions, sessionId);
      const root = path.resolve(session.cwd);
      const target = path.resolve(root, filePath);
      if (!isWithin(root, target)) {
        throw new Error("path escapes session workspace");
      }
      const stat = await fs.stat(target).catch(() => undefined);
      if (stat === undefined) throw new Error("file not found");
      if (!stat.isFile()) throw new Error("not a file");
      // 符号链接复核（server 端点同语义——双形态行为一致）
      const realRoot = await fs.realpath(root).catch(() => root);
      const realTarget = await fs.realpath(target).catch(() => undefined);
      if (realTarget === undefined) throw new Error("file not found");
      if (!isWithin(realRoot, realTarget)) {
        throw new Error("path escapes session workspace");
      }
      // 读取上限只管输出、不管读入（R191 自审）：超限只读前缀，二进制直接拒绝
      if (stat.size > WORKSPACE_FILE_MAX_BYTES) {
        const head = await readHead(realTarget, 8000).catch(() => undefined);
        if (head === undefined) throw new Error("not readable");
        if (looksBinary(head)) throw new Error("file too large to preview");
        const prefix = await readHead(realTarget, WORKSPACE_FILE_MAX_BYTES).catch(() => undefined);
        if (prefix === undefined) throw new Error("not readable");
        return {
          path: realTarget,
          encoding: "utf8",
          content: decodeUtf8Prefix(prefix, WORKSPACE_FILE_MAX_BYTES),
          size: stat.size,
          truncated: true,
        } satisfies WorkspaceFileContent;
      }
      const bytes = await fs.readFile(realTarget).catch(() => undefined);
      if (bytes === undefined) throw new Error("not readable");
      const binary = looksBinary(bytes);
      if (binary && bytes.byteLength > WORKSPACE_FILE_MAX_BYTES) {
        throw new Error("file too large to preview");
      }
      const content: WorkspaceFileContent = binary
        ? {
            path: realTarget,
            encoding: "base64",
            content: bytes.toString("base64"),
            size: bytes.byteLength,
          }
        : {
            path: realTarget,
            encoding: "utf8",
            content: decodeUtf8Prefix(bytes, WORKSPACE_FILE_MAX_BYTES),
            size: bytes.byteLength,
            ...(bytes.byteLength > WORKSPACE_FILE_MAX_BYTES ? { truncated: true } : {}),
          };
      return content;
    },

    async snapshot(sessionId) {
      const session = requireSession(sessions, sessionId);
      // 尾窗 60（与 server 快照端点同档——双形态一致：长会话只回尾部窗口，历史经 sessionRows 翻页）
      const snap = session.projection.snapshot(sessionId, currentSeq(sessionId), { tailRows: 60 });
      const title = deriveSessionTitle(session.projection.rows); // R202/D-085：与 server 同源
      return {
        ...snap,
        ...(title !== undefined ? { title } : {}),
        state: stateWithQueue(snap.state, session.ctx),
      };
    },

    async sessionRows(sessionId, opts) {
      const session = requireSession(sessions, sessionId);
      return sliceRowsPage(session.projection.rows, opts?.before, opts?.limit ?? 60);
    },

    async listSubagents(sessionId) {
      const session = requireSession(sessions, sessionId);
      let subagents: SubagentService;
      try {
        subagents = session.ctx.get("subagents");
      } catch {
        throw new Error("subagents unavailable (plugin-subagent not installed)");
      }
      const capacity = subagents.capacity();
      return {
        running: capacity.running + capacity.queued,
        limit: capacity.limit,
        queued: capacity.queued,
        queueLimit: capacity.queueLimit,
        usage: subagents.familyUsage(),
        agents: subagents.list(),
      };
    },

    async readSubagentSnapshot(sessionId, runId) {
      const child = children.get(runId)?.session;
      if (child !== undefined) {
        return {
          ...child.projection.snapshot(runId, currentSeq(runId)),
          state: stateWithQueue(child.projection.state, child.ctx),
        };
      }
      const events = await childLedgerEvents(sessionId, runId);
      if (events === undefined) throw new Error(`subagent not found: ${runId}`);
      const projection = rebuildProjection(events);
      projection.finalizeHangingCompactions();
      return projection.snapshot(runId, currentSeq(runId));
    },

    async subagentRows(sessionId, runId, opts) {
      const limit = opts?.limit ?? 200;
      const child = children.get(runId)?.session;
      if (child !== undefined) return sliceRowsPage(child.projection.rows, opts?.before, limit);
      const events = await childLedgerEvents(sessionId, runId);
      if (events === undefined) throw new Error(`subagent not found: ${runId}`);
      return sliceRowsPage(rebuildProjection(events).rows, opts?.before, limit);
    },

    async interruptSubagent(sessionId, runId) {
      const session = requireSession(sessions, sessionId);
      let subagents: SubagentService;
      try {
        subagents = session.ctx.get("subagents");
      } catch {
        throw new Error("subagents unavailable (plugin-subagent not installed)");
      }
      const info = subagents
        .list()
        .find((agent: { childSessionId: string }) => agent.childSessionId === runId);
      if (info === undefined) throw new Error(`subagent not found: ${runId}`);
      return { ok: await subagents.interrupt(info.name, "user") };
    },

    async sendSubagentMessage(sessionId, runId, text, opts) {
      const session = requireSession(sessions, sessionId);
      let subagents: SubagentService;
      try {
        subagents = session.ctx.get("subagents");
      } catch {
        throw new Error("subagents unavailable (plugin-subagent not installed)");
      }
      const info = subagents
        .list()
        .find((agent: { childSessionId: string }) => agent.childSessionId === runId);
      if (info === undefined) throw new Error(`subagent not found: ${runId}`);
      return subagents.message(info.name, text, {
        ...(opts?.modelText !== undefined ? { modelText: opts.modelText } : {}),
      });
    },

    async selectSubagentModel(sessionId, runId, modelId, effort) {
      const session = requireSession(sessions, sessionId);
      let subagents: SubagentService;
      try {
        subagents = session.ctx.get("subagents");
      } catch {
        throw new Error("subagents unavailable (plugin-subagent not installed)");
      }
      if (subagents.selectModel === undefined) {
        throw new Error("selectModel unsupported (old plugin-subagent)");
      }
      const info = subagents
        .list()
        .find((agent: { childSessionId: string }) => agent.childSessionId === runId);
      if (info === undefined) throw new Error(`subagent not found: ${runId}`);
      await subagents.selectModel(info.name, modelId, effort);
      return { ok: true };
    },

    async selectSubagentPermission(sessionId, runId, mode) {
      const session = requireSession(sessions, sessionId);
      let subagents: SubagentService;
      try {
        subagents = session.ctx.get("subagents");
      } catch {
        throw new Error("subagents unavailable (plugin-subagent not installed)");
      }
      if (subagents.selectPermission === undefined) {
        throw new Error("selectPermission unsupported (old plugin-subagent)");
      }
      const info = subagents
        .list()
        .find((agent: { childSessionId: string }) => agent.childSessionId === runId);
      if (info === undefined) throw new Error(`subagent not found: ${runId}`);
      await subagents.selectPermission(info.name, mode);
      return { ok: true };
    },

    async compactSubagent(_sessionId, runId, instructions) {
      const child = children.get(runId)?.session;
      if (child === undefined) throw new Error(`subagent session not mounted: ${runId}`);
      let service: CompactionService;
      try {
        service = child.ctx.get("compaction");
      } catch {
        throw new Error("compaction unavailable");
      }
      return service.request(instructions !== undefined ? { instructions } : undefined);
    },

    async listDirs() {
      return dirs.list();
    },

    async addDir(cwd) {
      if (!isAbsoluteCwd(cwd)) throw new Error("cwd must be an absolute path");
      const resolved = path.resolve(cwd);
      const stat = await fs.stat(resolved).catch(() => undefined);
      if (stat === undefined) throw new Error("path does not exist or is not accessible");
      if (!stat.isDirectory()) throw new Error("path exists but is not a directory");
      const dir = await dirs.upsert(resolved);
      deliver({ kind: "sessions.changed" }); // 目录列表事实变（R176）
      return dir;
    },

    async deleteDir(id) {
      const dir = await dirs.get(id);
      if (dir === undefined) return; // 未知 id 幂等（与 server 同一语义）
      const blocked = [...sessions.values()]
        .filter((s) => sameCwd(s.cwd, dir.cwd) && s.projection.state.busy)
        .map((s) => s.id);
      if (blocked.length > 0) {
        throw new Error(`directory busy; abort sessions before deletion: ${blocked.join(", ")}`);
      }
      for (const session of [...sessions.values()]) {
        if (projectKey(session.cwd) !== dir.key) continue;
        await session.harness.dispose().catch(() => {});
        sessions.delete(session.id);
      }
      // key 只来自登记条目（registry 形态闸同款兜底）；账本树+检查点树（data-directory §7）
      await fs.rm(path.join(dataDir, "projects", dir.key), { recursive: true, force: true });
      await fs.rm(path.join(dataDir, "checkpoints", dir.key), { recursive: true, force: true });
      await dirs.remove(id);
      deliver({ kind: "sessions.changed" }); // 目录与辖下会话列表事实变（R176）
    },

    async browseDirs(path) {
      return browseDirectories(path);
    },

    async deleteSession(id) {
      if (!/^s-[0-9a-z]+-[0-9a-f]{6}$/.test(id)) throw new Error(`session not found: ${id}`);
      const session = sessions.get(id);
      const dir =
        session !== undefined
          ? path.join(dataDir, "projects", projectKey(session.cwd), "sessions", id)
          : await findSessionDir(dataDir, id);
      if (dir === undefined) throw new Error(`session not found: ${id}`);
      if (session?.projection.state.busy) {
        throw new Error("session is busy; abort it before deletion");
      }
      // 子代理先行（§13.3）：interrupt 运行中、等子 harness 收尾，再删整树
      if (session !== undefined) {
        try {
          await session.ctx.get("subagents").disposeTree();
        } catch {
          // 子代理件缺席 = 无树可收
        }
      }
      await fs.rm(dir, { recursive: true, force: true });
      if (session !== undefined) {
        await session.harness.dispose().catch(() => {});
        sessions.delete(id);
      }
      for (const [runId, child] of [...children.entries()]) {
        if (child.parentSessionId !== id) continue;
        await child.session.harness.dispose().catch(() => {});
        children.delete(runId);
      }
      deliver({ kind: "sessions.changed" }); // 列表事实变（R176）
    },

    async getUiState() {
      return readGlobalUiState(dataDir);
    },

    async putUiState(doc) {
      await writeGlobalUiState(dataDir, doc);
    },

    async getSessionUiState(sessionId) {
      const dir = await resolveSessionDir(sessionId);
      if (dir === undefined) throw new Error(`session not found: ${sessionId}`);
      return readSessionUiState(dir);
    },

    async putSessionUiState(sessionId, doc) {
      const dir = await resolveSessionDir(sessionId);
      if (dir === undefined) throw new Error(`session not found: ${sessionId}`);
      await writeSessionUiState(dir, doc);
    },

    async *events() {
      const queue = frameQueue();
      const key = {};
      queues.set(key, queue);
      try {
        yield { kind: "connected", server: { version: "sdk-runtime", startedAt: Date.now() } };
        for (const session of sessions.values()) {
          const title = deriveSessionTitle(session.projection.rows); // R202/D-085：快照帧同源
          yield {
            kind: "snapshot",
            sessionId: session.id,
            snapshot: {
              ...session.projection.snapshot(session.id, currentSeq(session.id)),
              ...(title !== undefined ? { title } : {}),
              state: stateWithQueue(session.projection.state, session.ctx),
            },
          };
        }
        yield* queue.stream();
      } finally {
        queues.delete(key);
      }
    },

    async stop() {
      for (const session of [...sessions.values()]) {
        await session.harness.dispose().catch(() => {});
        sessions.delete(session.id);
      }
    },
  };
  return facade;
}

function requireSession(sessions: Map<string, RuntimeSession>, id: string): RuntimeSession {
  const session = sessions.get(id);
  if (session === undefined) throw new Error(`session not found: ${id}`);
  return session;
}

/** 绝对路径判据（与 server 路由同式；win32 盘符形或 posix 根形） */
function isAbsoluteCwd(cwd: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(cwd) || cwd.startsWith("/") || cwd.startsWith("\\");
}

/** 路径围栏（与 server 端点同式）：win32 大小写不敏感；符号链接由调用方另经 realpath 复核 */
function isWithin(root: string, target: string): boolean {
  if (process.platform === "win32") {
    const r = root.toLowerCase();
    const t = target.toLowerCase();
    return t === r || t.startsWith(r + path.sep);
  }
  return target === root || target.startsWith(root + path.sep);
}

/** 只读文件前 maxBytes 字节（分片循环，短读安全；与 server app.ts 同款） */
async function readHead(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const chunk = Buffer.alloc(maxBytes);
    let total = 0;
    while (total < maxBytes) {
      const { bytesRead } = await handle.read(chunk, total, maxBytes - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return chunk.subarray(0, total);
  } finally {
    await handle.close();
  }
}

/** 磁盘会话目录定位（projects/<key>/sessions/<id> 逐 key 扫；历史会话删除用） */
async function findSessionDir(dataDir: string, id: string): Promise<string | undefined> {
  const projectsDir = path.join(dataDir, "projects");
  let keys: string[] = [];
  try {
    keys = await fs.readdir(projectsDir);
  } catch {
    return undefined;
  }
  for (const key of keys) {
    const dir = path.join(projectsDir, key, "sessions", id);
    if (existsSync(dir)) return dir;
  }
  return undefined;
}

/** ui-state 文档读写（D-063）：与 packages/server ui-state-store 同语义的进程内形态
 * （findSessionDir 双形态同款先例——第二实现出现即提取）。读缺失/损坏回落缺省；写整份
 * tmp+rename 原子重写（atomicWriteFile 复用 plugin-session 出口）；形状归 web 宿主，
 * runtime 只管落盘不解释。 */
async function readGlobalUiState(dataDir: string): Promise<GlobalUiState> {
  try {
    const parsed = JSON.parse(
      await fs.readFile(path.join(dataDir, "state", "ui.json"), "utf8"),
    ) as GlobalUiState;
    return {
      lastSessionId: typeof parsed.lastSessionId === "string" ? parsed.lastSessionId : null,
    };
  } catch {
    return { lastSessionId: null };
  }
}

async function writeGlobalUiState(dataDir: string, doc: GlobalUiState): Promise<void> {
  const file = path.join(dataDir, "state", "ui.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await atomicWriteFile(file, `${JSON.stringify(doc, null, 2)}\n`);
}

async function readSessionUiState(sessionDir: string): Promise<SessionUiState> {
  try {
    const parsed: unknown = JSON.parse(
      await fs.readFile(path.join(sessionDir, "ui-state.json"), "utf8"),
    );
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as SessionUiState;
  } catch {
    return {};
  }
}

async function writeSessionUiState(sessionDir: string, doc: SessionUiState): Promise<void> {
  await fs.mkdir(sessionDir, { recursive: true });
  await atomicWriteFile(
    path.join(sessionDir, "ui-state.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
}

/** 宿主装饰组合：append 旁路喂投影器（与 server 同一语义——引擎零改动） */
function observedSession(
  real: ServiceDefinition<SessionHandle>,
  onAppend: (event: SessionEvent) => void,
): ServiceDefinition<SessionHandle> {
  return {
    name: "session",
    async start(ctx) {
      const handle = await real.start(ctx);
      if (handle === undefined || handle === null)
        throw new Error("session plugin returned no handle");
      return {
        header: () => handle.header(),
        directory: handle.directory,
        append: async (input) => {
          const event = await handle.append(input);
          onAppend(event);
          return event;
        },
        events: () => handle.events(),
        deriveMessages: () => handle.deriveMessages(),
        deriveSurface: () => handle.deriveSurface(),
        fork: async (atSeq) => handle.fork(atSeq),
        replay: async (visitor) => handle.replay(visitor),
        close: () => handle.close(),
      };
    },
    async stop(svc) {
      await real.stop?.(svc);
    },
  };
}
