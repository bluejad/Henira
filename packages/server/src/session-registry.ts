// 会话注册表（hosts.md §3：①宿主 = 进程级壳 + 每会话一个 harness 实例，装配每会话执行）。
// 装配三步 M3 实现 ①③（D-016：引擎五件编程装配——与 examples 同一条路径；③ = settings.json
// plugins.<id>.enabled === false 不装载）；②已装插件目录扫描装载随 M4（M3 判据无一条需要）。
// 会话内 session 槽由本宿主装饰组合占据：SessionHandle.append 接进投影器（装配权属宿主
// D-016；引擎与协议零改动）。会话目录按 data-directory §4 命名（projects/<key>/sessions/<id>），
// 登记工作目录注册表（projects.json）与 key 命名住 plugin-session（账本域共享知识，
// 规则 3 禁宿主互依——不在 server/sdk 各自复制）。

import { createHash, randomBytes } from "node:crypto";
import { existsSync, promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_PRESET_IDS,
  CORE_RESERVED_IDS,
  CORE_SLOTS,
  compareVersions,
  createConfigService,
  defaultPreset,
  detectInstalled,
  expandMcpServers,
  HOST_COUPLED_OUTER_IDS,
  INNER_PRESET_IDS,
  INTERFACE_PRESET_IDS,
  installPlugin,
  invalidateShipModule,
  loadShipModule,
  npmLatestVersion,
  OUTER_PRESET_IDS,
  PATCH_PROTECTED_PLUGIN_IDS,
  type PluginDataUsage,
  type PluginEntry,
  type PluginOverrideInfo,
  type PluginPatchStatus,
  type PluginSettingsEntry,
  type PluginSource,
  type PluginState,
  type PreparePatches,
  type PrepareResult,
  parseResourceAddress,
  preparePlugins,
  pluginDataUsage as readPluginDataUsage,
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
  forkSession,
  projectKey,
  readSessionHeader,
  repairSessionLedger,
  SESSION_LOG_FILE,
  type SessionHandle,
  seedForkLedger,
  sessionPlugin,
} from "@henira/plugin-session";
import { toolsPlugin } from "@henira/plugin-tools";
import type {
  AgentHostService,
  HookFeed,
  LlmService,
  McpServerSpec,
  McpService,
  PluginAdminService,
  PluginChangeReceipt,
  PluginUpdateReport,
  QueuedPrompt,
  ToolPatchOutcome,
  ToolsService,
} from "@henira/protocol";
import {
  asHeniraContext,
  deriveSessionTitle,
  formatSessionTitle,
  type LoopEvent,
  type PermissionRule,
  PLUGIN_ACTION_FAILURE,
  PLUGIN_NEXT_STEP,
  Projection,
  type ReleasePreview,
  type Row,
  rebuildProjection,
  type SessionEvent,
  type SessionPendingInteraction,
  type SessionState,
  type SessionSummary,
  type SubagentSnapshot,
  SYNTHETIC_USER_SOURCES,
  sliceRowsPage,
} from "@henira/protocol";
import type { Fanout } from "./fanout.js";
import { ServerInteraction } from "./interaction-service.js";
import {
  isPluginEnabled,
  readCredentialValues,
  readSettings,
  setPluginSetting,
  writeSettings,
} from "./settings-store.js";
import { readSessionUiState } from "./ui-state-store.js";

export { projectKey }; // @henira/server 公共面保持（既有出口，实现下沉 plugin-session）

export interface SessionEntry {
  id: string;
  cwd: string;
  directory: string;
  harness: ReturnType<typeof createHarness>;
  ctx: ReturnType<typeof asHeniraContext>;
  /** 子代理子会话没有交互面（§8：子 harness 不接父 InteractionService）——可选项自此而来 */
  interaction?: ServerInteraction;
  projection: Projection;
  createdAt: number;
  /** 子代理子会话标记（M5 批 1）：父会话 id + 深度恒 1 的身份块 */
  childOf?: { parentSessionId: string };
  /** M7 ⑦ 装了就生效（D-105 决定 7）：回合边界重挂机内部态——账本路由闭包（#mount 定义，
   *  跨重挂复用同一条投影/扇出路由）+ 重挂挂起/进行中标记 + 回合运行标记（重挂只在回合
   *  边界 = 无在飞回合时启动，悬空引用异议以此接掉） */
  onAppend?: (event: SessionEvent) => void;
  pendingRemount?: boolean;
  remounting?: boolean;
  turnRunning?: boolean;
}

export interface RegistryOptions {
  /** 运行数据目录（默认 ~/.henira） */
  dataDir: string;
  /** 全局配置目录（默认 ~/.henira/config） */
  globalDir: string;
  /** llm 槽位替换（测试 / demo 注入；默认官方 llmPlugin） */
  llm?: ServiceDefinition<LlmService>;
  /** 基础插件清单（henira.config.ts 的 plugins；非空 = 听它的，空/缺省 = 出厂清单
   *  defaultPreset——§5 装配三步①。条目 definition 在场 = 替换该官方件的实现） */
  plugins?: readonly PluginEntry[];
  /** settings.json 未写 model 时的缺省模型（--mock demo 用 "mock/mock"） */
  defaultModel?: string;
  fanout: Fanout;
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

/** 引擎件别名（§4 硬规矩的 Node 侧 import map 等价物）：插件对内核/协议的 import
 *  一律落到宿主唯一实例，禁自带副本。D-112 批 2 起扩官方外圈件的三方依赖（sharp/yaml/
 *  turndown 系/@modelcontextprotocol/client——宿主 dependencies 代扛）：盘上包纯拷贝
 *  无 node_modules，库走宿主唯一实例（版本升级随宿主线，engines.henira 门约束配套；
 *  dsh shipped 件共享宿主 cordis 环境同构）。第三方件 import 同名库同样受益（版本钉
 *  在宿主，plugins.md §4 依赖四源的宿主面延伸）。 */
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
    // 子路径键（批 2 审查 P1）：jiti alias 对「键/子路径」是值+子路径纯字符串拼接
    // （alias 值为入口文件路径时拼出 <file>/stdio 必炸）——官方件用到的每个子路径
    // 必须显式入键（import.meta.resolve 走包 exports 解析子路径，正确落 dist/stdio）
    "@modelcontextprotocol/client/stdio": resolvePackageEntry(
      "@modelcontextprotocol/client/stdio",
      "../../node_modules/@modelcontextprotocol/client",
    ),
  };
}

/** 外圈件模块（D-112 批 2 宿主双态）：工厂与宿主消费导出的松形状视图——调用点窄化。 */
type OuterModule = Record<string, unknown>;

/** 外圈件模块解析（装配分派用，D-112 批 2）：**盘上 npm 包优先**（`<pluginRoot>/<id>/
 *  dist/index.js`——生产唯一来源；dev 态 npm 拉过的也走这里 = 盘上优先）→ workspace
 *  devDependencies 动态 import 兜底（dev checkout 链接在 = 开发态 workspace 加载保留；
 *  生产安装树 devDeps 不装 = 天然缺）→ undefined = 缺件降级。结果按 id 缓存（包不可变）。 */
async function importOuterModule(
  id: string,
  pluginRoot: string,
  cache: Map<string, Promise<OuterModule | undefined>>,
): Promise<OuterModule | undefined> {
  let pending = cache.get(id);
  if (pending !== undefined) return pending;
  pending = (async (): Promise<OuterModule | undefined> => {
    const diskEntry = path.join(pluginRoot, id, "dist", "index.js");
    if (existsSync(diskEntry)) {
      try {
        return (await loadShipModule(diskEntry, engineAlias())) as OuterModule;
      } catch (err) {
        console.warn(
          `[server] 插件：${id} 盘上包装载失败（${err instanceof Error ? err.message : String(err)}）——尝试 workspace 内置`,
        );
      }
    }
    if (process.env.HENIRA_SIMULATE_PROD === "1") {
      return undefined; // 生产模拟（活体/测试后门）：workspace 兜底一并关闭——如实降级
    }
    try {
      return (await import(`@henira/${id}`)) as OuterModule;
    } catch {
      return undefined; // 缺件（生产未拉 / dev 无链接）——降级由调用方告警
    }
  })();
  cache.set(id, pending);
  return pending;
}

/** 内圈槽位名：目录件不得占用（§7.1 撞官方 = 跳过 + 告警；同 id 替换随 D-048 挂账） */
/** 内圈六件 id（D-112 壳核心；D-112 批 1 起单源住 config-loader INNER_PRESET_IDS——
 *  不给关、不可卸载；plugin-manager 管理件自保护=不可被自己停用/卸载/替换） */
const OFFICIAL_PLUGIN_IDS = INNER_PRESET_IDS;

/** 界面件 9 静态行的人话描述（D-112 批 4 壳核心组首秀）：生产安装树无界面包清单可读
 *  （服务器 deps 不含 ui-*——它们烘焙进 web bundle），静态行是管理面唯一真源；
 *  一句一个「这是什么」，不堆术语 */
const INTERFACE_ROW_DESCRIPTIONS: Record<string, string> = {
  "web-ui": "界面装配壳——官方默认界面套件",
  "ui-foundation": "界面基础件——词表、零件与样式基座",
  "ui-shell": "布局框架与右栏",
  "ui-sidebar": "会话列表（左栏）",
  "ui-conversation": "对话流与工具行",
  "ui-composer": "输入区",
  "ui-approval": "审批卡",
  "ui-settings": "设置页",
  "ui-attachment": "附件上传与预览",
};

/** 更新检查结果的缓存寿命（D-112 批 4）：设置页轮询 / 多窗口共享一次 npm view 批查——
 *  徽章数据允许十分钟陈旧，「检查更新」按钮可强制重查 */
const UPDATE_CHECK_TTL_MS = 10 * 60 * 1000;

// 出厂清单 id（保留字）改从 config-loader 导入（M8：工具盖 officialIds 判据同源单源化）——
// 原本地派生定义删除，defaultPreset 加件两边自动生效的语义不变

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

/** useResource 数据泵单跳的截断上限（plugins.md §4：200 × 1024 字符） */
const RESOURCE_MAX_CHARS = 200 * 1024;

/** 目录件引擎 start 抛错的归因包装（D-048 失败回落，P1-B 复审 2026-12-18）：内核对
 *  start 异常只透传不归属——挂载点在 use() 时把目录件的 start 包一层带插件 id 的错，
 *  harness.start() 失败后据此定位 culprit 件、剔除回落，不再让一个坏包砖化整实例。 */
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

/** 会话 id 形态（删会话的路径安全闸）：create 的 `s-<slug>-<6hex>`，或 fork 子会话的 UUID */
const SESSION_ID_RE = /^(?:s-[0-9a-z]+-[0-9a-f]{6}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** 可能改变左列表「等待确认」徽标的账本事件（出现/收口的候选）——onAppend 前后比对
 *  投影摘要，只有挂起集真的变了才发 sessions.changed。自动 decided（规则 allow / 只读默认
 *  放行 / hook / full）没有配对 asked，不改变徽标，不能按事件类型无脑发；普通 tool/assistant
 *  行不触发列表重载（R176 列表管道与高频增量分家纪律）。 */
const LIST_INTERACTION_EVENTS = new Set([
  "approval/asked",
  "approval/decided",
  "approval/invalidated",
  "question/asked",
  "question/settled",
]);

/** 投影行 → 列表徽标摘要：最早一条挂起的 kind + 当前挂起总数 */
function pendingInteractionOf(rows: readonly Row[]): SessionPendingInteraction | undefined {
  let kind: SessionPendingInteraction["kind"] | undefined;
  let count = 0;
  for (const row of rows) {
    if ((row.kind === "approval" || row.kind === "question") && row.status === "pending") {
      kind ??= row.kind;
      count += 1;
    }
  }
  return kind === undefined ? undefined : { kind, count };
}

export class SessionRegistry {
  readonly #entries = new Map<string, SessionEntry>();
  /** attach 并发去重：同 id 的并行写请求共享同一次挂载（挂完即清） */
  readonly #attaching = new Map<string, Promise<SessionEntry | undefined>>();
  readonly #opts: RegistryOptions;
  /** 用户级插件根（data-directory §2:61；批 C 起为目录件的发现入口） */
  readonly #pluginRoot: string;
  /** 最近一次装配前置结果（管理面读面 / 指纹轮询用；每次会话装配刷新） */
  #prepared: PrepareResult | undefined;
  /** 更新检查缓存（D-112 批 4）：设置页轮询 / 多窗口共享一次 npm view 批查，TTL 见
   *  UPDATE_CHECK_TTL_MS；refresh 请求穿透 */
  #updateReport: { at: number; report: PluginUpdateReport } | undefined;
  /** 会话标题缓存（首次 user/message 即成定局；磁盘列表每条只读一次有界前缀） */
  readonly #titleCache = new Map<string, string>();
  /** 引擎回落 memo（D-048 失败回落，P1-B 复审 2026-12-18）：start 抛过错的目录件
   *  id → { version, reason }。后续会话装配直接剔除（不再每次重付一次失败启动）；
   *  版本变化即失配删除——升级后自动重试接管。 */
  readonly #engineFallbacks = new Map<string, { version: string; reason: string }>();
  /** 工具盖核验台账（M8 / D-106 决定 4）：工具名 → 最近一次装配的核验裁决——管理面
   *  官方行「被覆盖（来源+版本）」投影数据源（判据②）；快照合并时清 stale（声明已不在） */
  readonly #patchLedger = new Map<string, ToolPatchOutcome>();
  /** 事件盖核验台账（D-109）：key = "type\u0000name"；投影与 stale 清理同 #patchLedger */
  readonly #eventPatchLedger = new Map<
    string,
    {
      type: string;
      name: string;
      patcherId: string;
      status: PluginPatchStatus;
      reason?: string;
      officialOwner?: string;
    }
  >();
  /** 子代理子会话（M5 批 1）：runId → 在订子会话。不进 #entries（子代理不进顶层会话列表，
   *  subagent.md §12.2）；子投影增量经 fanout 按 runId 编发（SSE 帧自带 sessionId，客户端
   *  子会话视图按 id 过滤——§19 #2 拍板：复用既有 SSE，不加新传输事件） */
  readonly #children = new Map<string, { entry: SessionEntry; parentSessionId: string }>();

  constructor(opts: RegistryOptions) {
    this.#opts = opts;
    this.#pluginRoot = path.join(opts.dataDir, "plugins");
    // 首启拉件屏障（D-112 决定 4）：后台开跑，首个装配前 await——有网满血启动，无网
    // 快速失败降级开（逐件告警点名）
    this.#outerBootstrap = this.#bootstrapOuterPlugins().catch(() => undefined);
  }

  /** 发现 + settings 过滤 + 确认门 + 引擎装载 + inject 预检（plugins.md §5 装配三步②③）
   *  + 引擎回落 memo 落账（P1-B）：start 失败过的件按 failed 状态露出、定义/hooks/mcp
   *  fail-closed 全剔（disabled 件同规）；版本变化即失配删除、升级后重试接管 */
  async #prepare(): Promise<PrepareResult> {
    await this.#outerBootstrap; // 拉件屏障：首装配前外圈件已就位（或降级告警点名）
    const settings = await readSettings(this.#opts.globalDir);
    const result = await preparePlugins({
      pluginRoot: this.#pluginRoot,
      settings: settings as { plugins?: Record<string, PluginSettingsEntry> } | undefined,
      engineAlias: engineAlias(),
      hostVersion: serverVersion(),
      officialSlots: await this.#officialSlots(),
    });
    // 宿主耦合 4 件确认门（D-111 同构，决定⑨）+ 读面 forms（D-112 批 2）：盘上形状是
    // content 件（npm 包不带 henira.engine——无参直构会失参），引擎实现由分派层带参构建
    // ——confirmedVersion 未放行 = awaiting-confirm（放行卡批准 → confirmedVersion 写回
    // → 重挂放行）；forms 补 engine 标记（放行卡预览/读面判据一致）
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
    for (const state of result.states) {
      const memo = this.#engineFallbacks.get(state.id);
      if (memo === undefined) continue;
      if (state.version !== memo.version) {
        this.#engineFallbacks.delete(state.id); // 升级/换版：给引擎一次重新接管的机会
        continue;
      }
      this.#applyEngineFallback(result, state.id, memo.reason);
    }
    this.#prepared = result;
    for (const warning of result.warnings) console.warn(`[server] 插件：${warning}`);
    return result;
  }

  /** 官方件具名服务槽全集 + id→槽名映射（M8 / D-106）：builtin 工厂产物的 def.name——
   *  服务盖的 inert 判据（prepare.officialSlots）与官方行「被覆盖」投影共用。工厂调用是
   *  纯对象字面量（start 才消费 ctx），stub ctx 构建无副作用；构建缓存随装卸动作清表
   *  重建（#install / removePlugin clear——缺件期冻结的 undefined 不残留，批 2 审查 P2） */
  readonly #officialSlotByEntry = new Map<string, string | undefined>();
  /** 外圈件模块缓存（D-112 批 2 宿主双态）：id → 盘上/workspace 模块的 Promise——
   *  并发去重，包不可变故一次解析终身复用（见 importOuterModule） */
  readonly #outerModules = new Map<string, Promise<OuterModule | undefined>>();
  async #officialSlots(): Promise<ReadonlySet<string>> {
    if (this.#officialSlotByEntry.size === 0) {
      const stub = {
        id: "",
        cwd: "",
        directory: "",
        onAppend: () => {},
        mcpServers: [] as McpServerSpec[],
        hookFeeds: [] as HookFeed[],
      };
      for (const entry of defaultPreset) {
        // 外圈缺件（生产未拉到）= 槽名缺席——服务盖目标判据照实缺；装卸动作清表，
        // 下一轮 #prepare 按盘上真槽名重建（#install / removePlugin）
        const built = await this.#builtinDefinition(entry, stub);
        this.#officialSlotByEntry.set(entry.id, built?.name);
      }
    }
    return new Set(
      [...this.#officialSlotByEntry.values()].filter((n): n is string => n !== undefined),
    );
  }

  /** 回落落账（P1-B）：件级 fail-closed——状态 failed + 该件的定义/hooks/mcp 全剔。
   *  M8 / D-106 决定 4：换位表同时撤销——该件的补丁计划条目全剔、补丁状态转 inert
   *  （官方定义复位重挂；工具盖挂起注册随整件剔除自然消失） */
  #applyEngineFallback(prepared: PrepareResult, pluginId: string, reason: string): void {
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
      for (const [key, entry] of this.#eventPatchLedger) {
        if (entry.patcherId === pluginId) this.#eventPatchLedger.delete(key);
      }
      for (const info of state?.patches ?? []) {
        info.status = "inert";
        info.reason = "引擎启动失败回落——补丁不生效（官方照供）";
      }
    }
  }

  /** 管理面读面（GET /api/plugins）：最近一次装配前置的状态 + 指纹（前端轮询用）+
   *  装配告警（2026-12-21：坏包跳过/撞官方/装载失败此前只进 serve 日志——管理面看不见，
   *  用户只会觉得「包没生效」；现在随快照上屏） */
  async pluginSnapshot(): Promise<{
    plugins: PluginState[];
    fingerprint: string;
    warnings: string[];
  }> {
    // 每次现场发现（轮询语义：目录新增版本 / 开关变化即反映；引擎装载走模块缓存）
    const settings = await readSettings(this.#opts.globalDir);
    const prepared = await this.#prepare();
    // 行级覆盖读面合并（M8 / D-106）：台账 stale 清理（声明已不在 = 卸载/停用后残留）→
    // 补丁包行 pending 覆盖为最近核验裁决 → 官方行「被覆盖（来源+版本）」投影（判据②：
    // 服务盖 = 换位表现算；工具盖 = 台账 applied 条目按 officialOwner 归位）
    for (const [tool, outcome] of this.#patchLedger) {
      const stillDeclared = prepared.patches?.toolPatches.some(
        (p) => p.tool === tool && p.patcherId === outcome.patcherId,
      );
      if (stillDeclared !== true) this.#patchLedger.delete(tool);
    }
    for (const state of prepared.states) {
      if (state.patches === undefined) continue;
      for (const info of state.patches) {
        if (info.kind !== "tool" || info.status !== "pending") continue;
        const outcome = this.#patchLedger.get(info.name);
        if (outcome === undefined || outcome.patcherId !== state.id) continue;
        info.status = outcome.status;
        if (outcome.reason !== undefined) info.reason = outcome.reason;
      }
    }
    // 事件盖读面合并（D-109 决定 2）：台账 stale 清理（声明已不在 = 卸载/停用残留）→
    // 补丁包行 pending 覆盖为最近核验裁决 → 官方行「被覆盖」投影（kernel owner = 槽名，
    // 反查 preset 条目 id 归位）
    for (const [key, entry] of this.#eventPatchLedger) {
      const stillDeclared = prepared.patches?.eventPatches.some(
        (p) => `${p.type}\u0000${p.name}` === key && p.patcherId === entry.patcherId,
      );
      if (stillDeclared !== true) this.#eventPatchLedger.delete(key);
    }
    for (const state of prepared.states) {
      if (state.patches === undefined) continue;
      for (const info of state.patches) {
        if (info.kind !== "event" || info.status !== "pending") continue;
        const outcome = this.#eventPatchLedger.get(`${info.type ?? ""}\u0000${info.name}`);
        if (outcome === undefined || outcome.patcherId !== state.id) continue;
        info.status = outcome.status;
        if (outcome.reason !== undefined) info.reason = outcome.reason;
      }
    }
    // 行级覆盖投影合并目标（M8 / D-106；整包替换 "package" 投影已随 D-112 批 3 退役）
    const overridesByEntry = new Map<string, PluginOverrideInfo[]>();
    for (const sub of prepared.patches?.serviceSubstitutions ?? []) {
      for (const [entryId, slotName] of this.#officialSlotByEntry) {
        if (slotName !== sub.slot) continue;
        const list = overridesByEntry.get(entryId) ?? [];
        list.push({ byId: sub.patcherId, kind: "service", name: sub.slot });
        overridesByEntry.set(entryId, list);
      }
    }
    for (const outcome of this.#patchLedger.values()) {
      if (outcome.status !== "applied" || outcome.officialOwner === undefined) continue;
      const list = overridesByEntry.get(outcome.officialOwner) ?? [];
      list.push({ byId: outcome.patcherId, kind: "tool", name: outcome.tool });
      overridesByEntry.set(outcome.officialOwner, list);
    }
    for (const entry of this.#eventPatchLedger.values()) {
      if (entry.status !== "applied" || entry.officialOwner === undefined) continue;
      // kernel owner = 槽名 → 反查官方件条目 id（ownerSlotByEntry 逆映射）
      for (const [entryId, slotName] of this.#officialSlotByEntry) {
        if (slotName !== entry.officialOwner) continue;
        const list = overridesByEntry.get(entryId) ?? [];
        list.push({ byId: entry.patcherId, kind: "event", name: `${entry.type}/${entry.name}` });
        overridesByEntry.set(entryId, list);
      }
    }
    // 现场工具清单 + 服务槽（2026-12-22 插件详情页引擎段）：工具 = 装配会话注册表现场按
    // 归属归并（ToolsService.inventory，M8 withToolOwner 归因；多会话并集——同装配同表，
    // 名字冲突取先见）；服务 = 官方件供槽（#officialSlotByEntry）+ managed 换位表顶替槽。
    // prepare 不填（运行期事实）；无在订父会话 / 旧 tools 服务 = 两字段缺省（读面兼容面）
    const toolsByOwner = new Map<string, Map<string, string>>(); // owner → 名 → 描述（缺省 ""）
    for (const [, entry] of this.#entries) {
      if (entry.childOf !== undefined) continue; // 子代理子会话不并（深度 1 裁剪面不同）
      // 自定义清单可无 tools 槽（ctx 类型标必填是标准装配形状）——运行期守卫；
      // 回合边界重挂窗口（D-105 拆后建）里 ctx 槽位全空——MissingSlotError 按缺省跳过
      // （本段是展示级尽力而为，读面容忍缺省；D-111 放行后 snapshot×remount 竞窗实测）
      let tools: ToolsService | undefined;
      try {
        tools = entry.ctx.get("tools") as ToolsService | undefined;
      } catch {
        continue; // 重挂窗口 / 装配异常：该会话现场清单缺省，不炸管理面读面
      }
      for (const item of tools?.inventory?.() ?? []) {
        const owner = item.owner ?? "";
        if (owner === "") continue; // 无归属（内核直注册）不进插件行——详情页按件分组
        const map = toolsByOwner.get(owner) ?? new Map<string, string>();
        map.set(item.name, item.description ?? "");
        toolsByOwner.set(owner, map);
      }
    }
    const servicesByOwner = new Map<string, string[]>();
    for (const sub of prepared.patches?.serviceSubstitutions ?? []) {
      const list = servicesByOwner.get(sub.patcherId) ?? [];
      list.push(sub.slot);
      servicesByOwner.set(sub.patcherId, list);
    }
    // 内圈件 = 壳核心快照行（D-112 批 2 缩壳）。外圈行三来源：①盘上 npm 件（prepared.states，
    // 下方合并循环改 official）②dev 态内置可达行（workspace 链接在、盘上无——内置分派在装，
    // 读面行不能丢）③缺件降级行（生产拉件失败——failed 状态 + 告警点名，恢复默认装回）
    const official: PluginState[] = [];
    for (const entry of defaultPreset) {
      const enabled = isPluginEnabled(settings, entry.id);
      const overridden = overridesByEntry.get(entry.id);
      const tools = [...(toolsByOwner.get(entry.id)?.entries() ?? [])]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, description]) => (description === "" ? { name } : { name, description }));
      const slot = this.#officialSlotByEntry.get(entry.id);
      const services = slot !== undefined ? [slot] : [];
      const row: PluginState = {
        id: entry.id,
        version: serverVersion(),
        versions: [],
        name: entry.id,
        source: "official",
        forms: ["engine"],
        enabled,
        state: enabled ? "loaded" : "disabled",
        inject: [],
        warnings: [],
        ...(overridden !== undefined && overridden.length > 0 ? { overridden } : {}),
        ...(tools.length > 0 ? { tools } : {}),
        ...(services.length > 0 ? { services } : {}),
      };
      if (INNER_PRESET_IDS.has(entry.id)) {
        row.locked = true; // 壳核心锁（D-112 批 4）：三组分组的判定源，客户端不持 id 集
        official.push(row);
        continue;
      }
      if (prepared.states.some((s) => s.id === entry.id)) continue; // 盘上件行已在
      const mod = await importOuterModule(entry.id, this.#pluginRoot, this.#outerModules);
      if (mod === undefined) {
        row.state = enabled ? "failed" : "disabled";
        row.reason = "缺件——npm 第二来源未拉到（恢复默认装回）";
      } else {
        // dev 内置可达行报自己包的版本（D-112 批 5，独立版本制配套——批 2 审查 P3②）：
        // 生产安装树外圈不随宿主装，此分支只有 workspace 链接在的 dev 态可达；解析
        // 失败回落宿主号（嵌入者把外圈包装成依赖的边角）。内圈/界面件行不走这里——
        // 它们是壳核心，宿主号就是真身
        row.version =
          workspacePackageVersion(`@henira/${entry.id}`, import.meta.url) ?? row.version;
      }
      official.push(row);
    }
    // managed 行同接（详情页引擎段：tools = 现场归属归并；services = 换位表顶替槽）。
    // D-112 批 2：外圈官方盘上件 source 改 official（npm 第二来源件——可卸的官方功能件，
    // 批 4 三组分组的「官方功能件组」）；宿主耦合 4 件（mcp/hooks/subagent/goal）盘上
    // 形状是 content 件，读面补 engine 标记 + 补确认门（confirmedVersion 未放行 =
    // awaiting-confirm——D-111 同构，npm 来源不写免卡特例，决定⑨）
    for (const state of prepared.states) {
      if (OUTER_PRESET_IDS.has(state.id)) state.source = "official";
      const tools = [...(toolsByOwner.get(state.id)?.entries() ?? [])]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, description]) => (description === "" ? { name } : { name, description }));
      // 外圈官方盘上件补官方槽名（批 2 审查 P2 伴生面：dev 行走 #officialSlotByEntry，
      // 盘上行此前只接补丁机顶替槽——详情页「服务槽」行两来源不一致；managed 第三方
      // 件不查官方表，供槽仍只看换位表）
      const slot = OUTER_PRESET_IDS.has(state.id)
        ? this.#officialSlotByEntry.get(state.id)
        : undefined;
      const services = servicesByOwner.get(state.id) ?? (slot !== undefined ? [slot] : undefined);
      if (tools.length > 0) state.tools = tools;
      if (services !== undefined && services.length > 0) state.services = services;
    }
    // 界面件 9 静态行（D-112 批 4 三组分组：壳核心组首秀显示）——web 宿主壳核心随包
    // 出厂（烘焙进 web bundle，不走 plugins/ 发现与装配），版本 = 壳同号；locked 只读。
    // 描述一句人话住此处：生产安装树无界面包清单可读（服务器 deps 不含 ui-*），静态
    // 行是唯一真源；sdk 无界面不发行（headless 宿主无此组）
    for (const id of INTERFACE_PRESET_IDS) {
      official.push({
        id,
        version: serverVersion(),
        versions: [],
        name: id,
        source: "official",
        forms: ["ui"],
        enabled: true,
        state: "loaded",
        locked: true,
        inject: [],
        warnings: [],
        ...(INTERFACE_ROW_DESCRIPTIONS[id] !== undefined
          ? { description: INTERFACE_ROW_DESCRIPTIONS[id] }
          : {}),
      });
    }
    const plugins = [...official, ...prepared.states];
    const fingerprint = createHash("sha1")
      .update(JSON.stringify(plugins.map((p) => [p.id, p.version, p.state, p.enabled])))
      .digest("hex")
      .slice(0, 12);
    return { plugins, fingerprint, warnings: [...prepared.warnings] };
  }

  /** 放行预览（D-111 §5.1）：装配扫描可读字段的人话清单；无可放行面（纯内容包 /
   *  已全放行 / 未知 id / 官方件）= undefined——工具面据非空与否决定弹不弹放行卡 */
  async releasePreview(id: string): Promise<ReleasePreview | undefined> {
    const prepared = this.#prepared ?? (await this.#prepare());
    const target = prepared.states.find((p) => p.id === id);
    // 内圈不可放行（壳核心）；外圈官方盘上件与第三方件都可（D-112 批 2：source official
    // 的外圈行 = npm 第二来源件，引擎首生效照走放行卡）
    if (target === undefined || INNER_PRESET_IDS.has(id)) return undefined;
    const enginePending = target.forms.includes("engine") && target.state === "awaiting-confirm";
    const hooksPending = (target.hooks ?? []).some((h) => !h.confirmed);
    const mcpPending = (target.mcp ?? []).some((m) => !m.confirmed);
    if (!enginePending && !hooksPending && !mcpPending) return undefined;
    const preview: ReleasePreview = { id, version: target.version };
    if (target.description !== undefined) preview.description = target.description;
    if (enginePending) {
      const versionDir = target.versionDir ?? path.join(this.#pluginRoot, id); // 一盘一份（D-112）：包根即版本目录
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
  }

  /** 放行（D-111 §5.1）：一次确认写三份放行记录（引擎版本 / MCP 指纹 / hooks 指纹，
   *  从装配扫描现读），由对话放行卡的批准答案触发。missing = 未知 id；noop = 无待放行面；
   *  stale-preview = 卡上所见 ≠ 现场扫描（批旧放新防线：expected 预览与现扫重算不符 →
   *  fail-closed 不写放行记录，卡挂起期间的升级下一回合按新 id@version 重弹新卡） */
  async releasePlugin(
    id: string,
    expected?: ReleasePreview,
  ): Promise<"released" | "nothing-pending" | "missing" | "stale-preview"> {
    // 裁决时刻必须现扫：#prepared 是弹卡前后的缓存扫描，卡可能挂过整个升级窗口——
    // 拿缓存比对=拿卡上旧世界跟自己比（2026-12-30 审查 P1）
    this.#prepared = undefined;
    const prepared = await this.#prepare();
    const target = prepared.states.find((p) => p.id === id);
    if (target === undefined || target.source !== "managed") return "missing";
    const enginePending = target.forms.includes("engine") && target.state === "awaiting-confirm";
    const hooksPending = (target.hooks ?? []).some((h) => !h.confirmed);
    const mcpPending = (target.mcp ?? []).some((m) => !m.confirmed);
    if (!enginePending && !hooksPending && !mcpPending) return "nothing-pending";
    if (expected !== undefined) {
      const fresh = await this.releasePreview(id); // 现扫缓存刚重建，同源同序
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
    await setPluginSetting(this.#opts.globalDir, id, patch);
    this.#prepared = undefined; // 放行后状态要重算（snapshot/下一会话读到 loaded）
    this.#markRemountPending(); // ⑦ 装了就生效（D-105）：回合边界重建装配
    this.#opts.fanout.pluginsChanged(); // 图事实变（R176 同纪律：全局帧，消费者自拉）
    return "released";
  }

  /** 启停（§6.4：写 settings.plugins.<id>.enabled；缺 key = 启用）。官方件不给关（§5 :222）；
   *  外圈官方件（defaultPreset 中非内圈五件：plugin-mcp D-064 / fs 族 / shell 族 / breaker，D-065）
   *  可停用——不占内圈槽位，停用后新会话不装配 */
  async setPluginEnabled(id: string, enabled: boolean): Promise<boolean> {
    if (OFFICIAL_PLUGIN_IDS.has(id)) return false; // 官方五件不给关
    if (defaultPreset.some((entry) => entry.id === id)) {
      // 外圈官方件：开关直接写 settings（无盘上目录可查，快照侧 defaultPreset 映射已反映）
      await setPluginSetting(this.#opts.globalDir, id, { enabled });
      this.#markRemountPending(); // ⑦ 装了就生效（D-105）：外圈官方件启停回合边界生效
      this.#opts.fanout.pluginsChanged();
      return true;
    }
    const prepared = await this.#prepare();
    if (!prepared.states.some((p) => p.id === id)) return false;
    await setPluginSetting(this.#opts.globalDir, id, { enabled });
    this.#markRemountPending(); // ⑦ 装了就生效（D-105）：目录件启停回合边界生效
    this.#opts.fanout.pluginsChanged();
    return true;
  }

  /** 插件 options 写入（D-096 设置页搜索源 / 抓取源下拉）：整对象替换 options
   *  （settings-store setPluginSetting 语义）；**回合边界重挂生效**（2026-12-22 审查批——
   *  dsh 配置变更走 HMR 活体刷新，我们对齐「管理动作当场生效」家族，不再只对新会话生效）。
   *  目标 = 官方清单件或盘上已装载件；未知 id 拒 */
  async setPluginOptions(id: string, options: Record<string, unknown>): Promise<boolean> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) return false;
    if (!defaultPreset.some((entry) => entry.id === id)) {
      const prepared = await this.#prepare();
      if (!prepared.states.some((p) => p.id === id)) return false;
    }
    await setPluginSetting(this.#opts.globalDir, id, { options });
    this.#markRemountPending(); // 选项随回合边界重挂生效（与其他五个管理动作齐平）
    this.#opts.fanout.pluginsChanged();
    return true;
  }

  /** web 源清单（设置页搜索源 / 抓取源下拉数据源，D-096）：取任一会话的 web 服务
   *  describeProviders；无已挂载会话时惰性 attach **最新**一个（与打开会话同一条装配
   *  路径，首次后常驻 #entries 缓存——设置页首查稍慢、后续轮询零装配）；
   *  provider 可用性 = 凭据在场，随凭据变化 */
  async webSources(): Promise<
    | { search: { id: string; available: boolean }[]; fetch: { id: string; available: boolean }[] }
    | undefined
  > {
    for (const entry of this.#entries.values()) {
      return await entry.ctx.get("web").describeProviders();
    }
    // 无挂载：attach 最新会话兜底（设置页不该只有「自动」档——清单首次装配后即常驻）
    const latest = (await this.list()).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (latest === undefined) return undefined;
    const entry = await this.attach(latest.id).catch(() => undefined);
    return (await entry?.ctx.get("web").describeProviders()) ?? undefined;
  }

  /** 卸载（§6.4：删 plugins/<id>/ 整目录；plugins-data 默认保留；官方件拒绝） */
  async removePlugin(id: string): Promise<"ok" | "official" | "missing"> {
    if (OFFICIAL_PLUGIN_IDS.has(id)) return "official";
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) return "missing";
    const dir = path.join(this.#pluginRoot, id);
    if (!existsSync(dir)) return "missing";
    await fs.rm(dir, { recursive: true, force: true });
    // 外圈模块缓存失效（D-112 批 2）：卸载后同 id 的盘上包模块不得复用
    this.#outerModules.delete(id);
    invalidateShipModule(path.join(dir, "dist", "index.js"));
    this.#officialSlotByEntry.clear(); // 槽名表随卸载失效（同 #install——缺件期 undefined 不残留）
    // settings 里清该 id 的插件设置（开关/版本/确认记录随包一起失效）
    const settings = await readSettings(this.#opts.globalDir);
    if (settings?.plugins?.[id] !== undefined) {
      const plugins = { ...settings.plugins };
      delete plugins[id];
      await writeSettings(this.#opts.globalDir, { plugins });
    }
    this.#prepared = undefined;
    this.#markRemountPending(); // ⑦ 装了就生效（D-105）：卸载回合边界重建（外圈件卸后
    // 不再回落出厂——D-112 起出厂不带外圈代码，缺件由分派层降级告警点名，恢复默认装回）
    this.#opts.fanout.pluginsChanged();
    return "ok";
  }

  /** 首启拉件（D-112 决定 4）：外圈 21 件出厂不再随壳带代码——serve 起来后**异步**对
   *  缺件逐件 npm 拉（restore-defaults 同语义：缺件才装、在盘不动），拉不到逐件降级
   *  告警（装配告警横幅通道，能开不挡启动）。**dev 探测**：workspace 链接可达 = 开发
   *  态（devDependencies 在）——跳过拉件（开发态 workspace 加载保留，dev 不走 npm，
   *  roadmap 批 2 判据）。fire-and-forget：失败静默（告警已在逐件 receipt 里点名）。 */
  async #bootstrapOuterPlugins(): Promise<void> {
    // dev 探测：任取一件试解析——dev checkout 的 devDependencies 链接必在。
    // HENIRA_SIMULATE_PROD=1 = 生产模拟后门（活体/测试专用）：跳过 workspace 兜底，
    // 强制走「首启 npm 拉件」的生产路径（全新 HOME 首启判据的真网验收口）
    if (process.env.HENIRA_SIMULATE_PROD !== "1") {
      const probe = await import("@henira/plugin-fs").then(() => true).catch(() => false);
      if (probe) return; // 开发态：workspace 加载，不走 npm
    }
    const result = await this.restoreDefaultPluginsFast();
    if (result.failed.length > 0) {
      console.warn(
        `[server] 外圈件首启拉件：${result.installed.length} 装到位，${result.failed.length} 件失败——${result.failed.map((f) => f.id).join(", ")}（恢复默认可重试）`,
      );
    }
  }

  /** 拉件屏障（D-112 批 2）：首个装配前一次性等待首启拉件完成——有网=满血启动；
   *  无网=拉件快速失败后降级开（逐件告警已在 receipt 点名），不无限等。 */
  readonly #outerBootstrap: Promise<void>;
  /** restore-defaults 的 registry 短路（D-112 批 2）：registry 不通（not-found 之外的
   *  网络类失败）= 剩余件不再逐个 spawn（无网时 21 件分钟级串行等待——快速失败降级）。 */
  async restoreDefaultPluginsFast(): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }> {
    const installed: string[] = [];
    const skipped: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    let registryDown = false;
    for (const id of OUTER_PRESET_IDS) {
      const onDisk = await detectInstalled(this.#pluginRoot, id);
      if (onDisk !== undefined) {
        skipped.push(id);
        continue;
      }
      if (registryDown) {
        failed.push({
          id,
          reason: "[registry-failed] registry unreachable — skipped after first network failure",
        });
        continue;
      }
      const receipt = await this.installPluginFromNpm(`@henira/${id}`);
      if (receipt.application === "failed") {
        failed.push({ id, reason: receipt.reason ?? "install failed" });
        // not-found = registry 通（该包确实不存在）——不短路；其余网络类失败短路
        if (receipt.reason !== undefined && !receipt.reason.includes("[not-found]")) {
          registryDown = true;
        }
      } else {
        installed.push(id);
      }
    }
    return { installed, skipped, failed };
  }

  /** 数据区占用（D-029 管理面：plugins-data/<id>/ 的文件数/字节数；不跟 symlink） */
  async pluginDataUsage(id: string): Promise<PluginDataUsage> {
    return readPluginDataUsage(this.#opts.dataDir, id);
  }

  /** 安装口（M7 ③ / D-105 决定 2；D-112 一盘一份）：本地目录**拷贝**进 plugins/<id>/
   *  （非 link，D-024）——settings 零改动（发现层每次现场扫描，装完即进管理面读面）；
   *  失败不落半包（暂存 + 改名）；回执权威 application + nextStep 静态码表。REST 与会话
   *  内工具两消费者共用。engines.henira 装前预检（豁免 = settings engineWaiver 收集）。 */
  async installPluginFromDirectory(sourceDir: string): Promise<PluginChangeReceipt> {
    return this.#install({ kind: "local-directory", path: sourceDir });
  }

  /** 安装 npm 包（D-112 批 1 第二来源；GitHub 拉取批 name 扩收 git 形态）：npm 名
   *  `@henira/<id>` 剥 scope 落位 plugins/<id>/，或 git 地址（github: 简写 / GitHub 网页
   *  链接 / git URL，透传 npm pack，id 从清单 name 换算）；version 缺省 = registry
   *  latest（git 形态不接 version）。换装语义与本地目录同一条管线（落新删旧一盘一份）。 */
  async installPluginFromNpm(name: string, version?: string): Promise<PluginChangeReceipt> {
    return this.#install({
      kind: "npm-package",
      name,
      ...(version !== undefined ? { version } : {}),
    });
  }

  /** 恢复默认（D-112 决定 4 缺件恢复路）：外圈 21 件逐件 npm 装缺件——**缺件才装，
   *  在盘不动**（尊重用户已装版本）。缺件判据 = detectInstalled（与安装口同尺：
   *  flat 清单可用 / 旧形状有合法版本目录才算「在盘」——空壳目录不算，恢复默认换装
   *  顶掉；2026-12-30 批 1 审查 P2 归一）。npm 包名 = `@henira/<id>`（剥 scope 即 id）。 */
  async restoreDefaultPlugins(): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }> {
    const installed: string[] = [];
    const skipped: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    for (const id of OUTER_PRESET_IDS) {
      const onDisk = await detectInstalled(this.#pluginRoot, id);
      if (onDisk !== undefined) {
        skipped.push(id);
        continue;
      }
      const receipt = await this.installPluginFromNpm(`@henira/${id}`);
      if (receipt.application === "failed") {
        failed.push({ id, reason: receipt.reason ?? "install failed" });
      } else {
        installed.push(id);
      }
    }
    return { installed, skipped, failed };
  }

  /** 更新检查（D-112 批 4 更新徽章数据源）：盘上外圈官方件逐件 npm view latest 对比。
   *  只查盘上件（versionDir 在场——dev 内置可达行没有盘上目录，dev 更新是 git/pnpm 的
   *  事）；第三方包不查（manifest name ≠ npm 名，无可靠映射——判据范围是官方功能件）。
   *  TTL 缓存：设置页轮询 / 多窗口共享一次批查（并发 5，单查 20s 短帽）；refresh 穿透。
   *  fetchLatest 注入口 = 测试假 latest（不真出网）。 */
  async pluginUpdates(opts?: {
    refresh?: boolean;
    fetchLatest?: (name: string) => Promise<string>;
  }): Promise<PluginUpdateReport> {
    const cached = this.#updateReport;
    if (
      opts?.refresh !== true &&
      cached !== undefined &&
      Date.now() - cached.at < UPDATE_CHECK_TTL_MS
    ) {
      return cached.report;
    }
    const snapshot = await this.pluginSnapshot();
    const rows = snapshot.plugins.filter(
      (p) => p.source === "official" && p.locked !== true && p.versionDir !== undefined,
    );
    const fetchLatest = opts?.fetchLatest ?? ((name: string) => npmLatestVersion(name));
    const updates: PluginUpdateReport["updates"] = [];
    const failures: PluginUpdateReport["failures"] = [];
    const POOL = 5; // 并发池：21 件 × ~1s 串行太慢；5 路已把 npm 打满又不撞限流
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
    this.#updateReport = { at: Date.now(), report };
    return report;
  }

  /** engines.henira 豁免开关写缝（D-112 批 4 UI 入口）：设置页安装失败路
   *  （failureCode incompatible-version）出「忽略版本检查仍要安装」钮——用户主动豁免
   *  该 id 的引擎版本门（安装口与装载门同读 settings，门本身不退；写 false = 撤销豁免）。 */
  async setEngineWaiver(id: string, waived: boolean): Promise<void> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      throw new Error("invalid plugin id");
    }
    await setPluginSetting(this.#opts.globalDir, id, { engineWaiver: waived });
  }

  /** engines 豁免集（settings.plugins.<id>.engineWaiver === true 的 id）——安装口装前
   *  预检的放行名册（D-112 批 1：豁免是用户设置层主动决定，工具面无豁免参数）。 */
  async #engineWaivedIds(): Promise<Set<string>> {
    const waived = new Set<string>();
    const settings = await readSettings(this.#opts.globalDir);
    for (const [id, entry] of Object.entries(settings?.plugins ?? {})) {
      if (entry?.engineWaiver === true) waived.add(id);
    }
    return waived;
  }

  /** 两条安装口共用落位链（一盘一份 + 刷新 + 重挂，D-112 批 1 归一） */
  async #install(source: PluginSource): Promise<PluginChangeReceipt> {
    const receipt = await installPlugin({
      source,
      pluginRoot: this.#pluginRoot,
      // D-112 批 2 缩壳：保留字 = 内圈 6 + 界面件 9（外圈官方 id 放行——npm 拉件的前提；
      // 单源 CORE_RESERVED_IDS 住 config-loader preset.ts，SDK 同源同值）
      officialIds: CORE_RESERVED_IDS,
      hostVersion: serverVersion(),
      engineWaivedIds: await this.#engineWaivedIds(),
    });
    if (receipt.application !== "failed") {
      this.#prepared = undefined; // 快照重算（新包进管理面）
      // 外圈模块缓存失效（D-112 批 2）：换装后新版本模块重载（同 entryPath 内容已变）
      if (receipt.id !== undefined) {
        // 安装来源章（D-112 批 4 来源小标）：成功即盖印——npm 通道 = "npm"（npm 名与
        // git 地址同章：都是网络拉取的包，章枚举零扩），目录安装 = "ai"（当前唯一消费者
        // 是会话内 AI 工具，设置页表单收 npm 名或 git 地址）。already-installed 也盖
        //（provenance = 最近一次安装事件）。章住 settings 不进包 manifest——盖
        // manifest 会让「同版本同内容」树比较在重装时误判异内容（version-conflict）；
        // 卸载全键清自动带走
        await setPluginSetting(this.#opts.globalDir, receipt.id, {
          origin: source.kind === "npm-package" ? "npm" : "ai",
        });
        this.#outerModules.delete(receipt.id);
        invalidateShipModule(path.join(this.#pluginRoot, receipt.id, "dist", "index.js"));
        // 官方槽名表随装卸失效（批 2 审查 P2）：缺件期冻结的 undefined 不得残留——
        // 装回后下一轮 #prepare 重建，服务盖判据 / 被覆盖投影 / 盘上行 services 按真槽名判
        this.#officialSlotByEntry.clear();
      }
      await this.#refreshContentReaders(); // 内容槽即时可见（两条安装口同权，D-105 决定 7）
      // 非 engine 包带 hooks/ mcp/ 槽（2026-12-22 整体审查补齐）：装配态槽位 refresh() 送
      // 不到——hooks 馈送 / MCP 声明只随装配重建入会话，装完即挂回合边界重挂（hooks 并入
      // 馈送；MCP 仍受指纹确认闸，放行走对话放行卡一次写三份记录）；已装态
      // （already-installed）无变更不重挂，引擎件 awaiting-confirm 由放行卡批准路重挂
      if (
        receipt.application === "applied" &&
        receipt.id !== undefined &&
        receipt.version !== undefined
      ) {
        const installed = path.join(this.#pluginRoot, receipt.id);
        if (existsSync(path.join(installed, "hooks")) || existsSync(path.join(installed, "mcp"))) {
          this.#markRemountPending();
        }
      }
      // 图事实变信号放全部落盘之后（来源章 / 槽名表 / 内容槽都定了）：消费者收到帧即拉
      // 清单，读到的必须是终态——与重挂分开，重挂是装配层的事（只有带 hooks/mcp 的包要）
      this.#opts.fanout.pluginsChanged();
    }
    return receipt;
  }

  /** ⑦ 内容槽即时刷（D-105 决定 7 轻档；设置页 / REST 面补齐工具面既有语义——两条安装口
   *  同权）：安装成功后遍历在订顶层会话刷 skills / commands 读者件并**等完才回执**（回执
   *  说「当拍可用」即真当拍可用，工具面 refreshContent 同为 await）；可选服务尽力而为——
   *  槽缺席 / 刷新失败不挡回执（#restoreContext 软机制同款）；子会话跳过（下轮 activation
   *  本就新装配，与 #markRemountPending 同口径）。 */
  async #refreshContentReaders(): Promise<void> {
    const refreshing: Promise<void>[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.childOf !== undefined) continue;
      for (const slot of ["skills", "commands"] as const) {
        try {
          const refreshed = entry.ctx?.get(slot).refresh?.();
          if (refreshed instanceof Promise) {
            refreshing.push(refreshed.catch(() => {})); // 刷新失败不外逃
          }
        } catch {
          // 无该槽（自定义清单没挂读者件）= 静默跳过
        }
      }
    }
    await Promise.all(refreshing);
  }

  /** 显式删除数据区（卸载默认保留，只有这个动作才清；D-029） */
  async removePluginData(id: string): Promise<"ok" | "missing"> {
    return wipePluginData(this.#opts.dataDir, id);
  }

  /** 基础清单解析（§5 装配三步①）：config.plugins 非空听它的，否则出厂清单；
   *  官方 id → 内置工厂（definition 在场 = 替换实现；session 槽 v1 只允许官方包装） */
  async #baseDefinitions(ctx: {
    id: string;
    cwd: string;
    directory: string;
    onAppend: (event: SessionEvent) => void;
    /** 已确认且凭据已展开的 MCP server 声明（plugin-mcp 工厂入参；D-064） */
    mcpServers: McpServerSpec[];
    /** hooks 馈送（plugin-hooks 工厂入参；command 原文——读者件装配期做模板替换） */
    hookFeeds: HookFeed[];
    /** 官方 preset 条目是否启用（settings.plugins.<id>.enabled；内圈五件受保护不受影响） */
    isPresetEntryEnabled: (id: string) => boolean;
    /** 行级覆盖计划（M8 / D-106）：服务盖 = 被盖官方件整件退位（跳过装载）；工具盖 =
     *  双挂起计划喂 toolsPlugin */
    patches?: PreparePatches;
    /** 子会话身份三字段（ctx 顶层，sdk runtime 同形；plugin-session 开档写进账本抬头） */
    parentSession?: string;
    parentToolCallId?: string;
    subagentHeader?: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
    /** 子 harness 形态（M5 批 1，subagent.md §7.1）：审批「永不问」装配 + 工具注册面
     *  白名单 + 不挂 interaction 槽（注入 interaction 的件跳过——子代理永不向用户发起交互）；
     *  maxTurns = 工种步上限（映射 loop maxStepsPerTurn，subagent.md §7.4）；delegation =
     *  父会话级允许快照种子（§8，session 开档落审计事件） */
    child?: {
      registerAllow: readonly string[];
      maxTurns?: number;
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
  }): Promise<ServiceDefinition<unknown>[]> {
    const configured = this.#opts.plugins;
    const entries = configured !== undefined && configured.length > 0 ? configured : defaultPreset;
    const usingPreset = entries === defaultPreset;
    const out: { id: string; def: ServiceDefinition<unknown> }[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      // 子 harness 不装子代理族（深度 1 的结构锁——服务件与工具件都不在，§14）
      // 也不装长时目标（goal 批：自动续跑只属顶层会话——子 harness 由父驱动，无续跑语义）
      // 与插件管理件（M7 / D-105：子代理不管理插件）
      // 与会话附件（D-108：子会话附件 §5 范围外，v1 主会话先行——子 harness 无上传消费者）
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
      // 盘上优先（D-112 批 2 宿主双态）：外圈件在盘（npm 拉件）已被装配层出定义
      // （jiti 通用通道）——内置分派让位，杜绝同名双源（dev 态 workspace 链接在时
      // 两路都可达的撞名）。生产态内置 import 失败天然跳过，此守卫只管 dev 双达。
      if (
        !INNER_PRESET_IDS.has(entry.id) &&
        (this.#prepared?.definitions ?? []).some((d) => d.id === entry.id)
      ) {
        continue;
      }
      // 外圈官方件确认门（D-111 同构，决定⑨不写 npm 免卡特例；批 2 审查 P1 补）：盘上行
      // 未放行 = 分派跳过——宿主耦合 4 件由 #prepare 后处理标 awaiting，17 直构件
      // （henira.engine 段）由装配层引擎门标 awaiting；此前守卫只查 HOST_COUPLED，官方
      // 分派路（#outerFactory→盘上优先）会无视其余 awaiting 行——读面待确认而盘上代码
      // 已跑。放行卡批准 → confirmedVersion 写回 → 重挂，守卫自然放行；dev 内置行不在盘
      // （无 awaiting 行）——workspace 代码不设卡，与原世界一致
      if (
        !INNER_PRESET_IDS.has(entry.id) &&
        this.#prepared?.states.find((s) => s.id === entry.id)?.state === "awaiting-confirm"
      ) {
        continue;
      }
      const built = await this.#builtinDefinition(entry, ctx);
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
    // 声明注入的槽位无提供者 → 该件不装载 + 告警，不挡其他件（kernel start() 静态检查是最后防线）
    const provided = new Set<string>(
      ctx.child !== undefined ? ["config"] : ["interaction", "config", "agentHost", "pluginAdmin"],
    ); // #mount 随后挂载的宿主槽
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
          // 子 harness 无跨会话交互（§8）：注入 interaction 的件整体跳过（ask-user 等），
          // 其工具面本来就进不来（注册白名单）
          continue;
        }
        console.warn(
          `[server] 插件：${item.id} 注入的槽位无提供者（${missing.join(", ")}）——不装载`,
        );
        continue;
      }
      defs.push(item.def);
    }
    return defs;
  }

  /** 单轮装配 + start（D-048 失败回落，P1-B 复审 2026-12-18）：官方件照装；目录件跳过
   *  excluded、start 包 id 归因后 use。start 抛 EngineStartError = culprit 已知，由调用方
   *  记 memo 后剔除重试；其余错误原样上抛。mcp/hooks 每轮从 prepared 现取——回落剔除后
   *  新轮即刻 fail-closed（陈旧馈送不进重试轮）。 */
  async #startHarness(input: {
    id: string;
    cwd: string;
    directory: string;
    onAppend: (event: SessionEvent) => void;
    prepared: PrepareResult;
    settings: Awaited<ReturnType<typeof readSettings>>;
    interaction: ServerInteraction | undefined;
    child?: {
      parentSession: string;
      parentToolCallId: string;
      subagent: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
      registerAllow: readonly string[];
      maxTurns?: number;
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
    engines: Array<{ id: string; definition: unknown; inject: string[] }>;
    excluded: Set<string>;
  }): Promise<ReturnType<typeof createHarness>> {
    const { id, cwd, directory, onAppend, prepared, settings, interaction, child, excluded } =
      input;
    const mcpServers = await this.#mcpSpecs(prepared, cwd);
    // 事件盖计划喂 kernel（D-109 决定 2）：claims owner = 运行时槽名（loader 已强制补丁包
    // 定义具名）；officialIds = 官方件运行时槽名全集（内核按它判「官方侧同名静默压制」）
    const eventPlan =
      prepared.patches !== undefined && prepared.patches.eventPatches.length > 0
        ? {
            claims: prepared.patches.eventPatches.map((p) => ({
              type: p.type,
              name: p.name,
              owner: p.owner,
            })),
            officialIds: new Set<string>([
              ...CORE_SLOTS,
              ...[...this.#officialSlotByEntry.values()].filter(
                (n): n is string => n !== undefined,
              ),
            ]),
          }
        : undefined;
    const harness = createHarness(eventPlan !== undefined ? { listeners: eventPlan } : undefined);
    for (const definition of await this.#baseDefinitions({
      id,
      cwd,
      directory,
      onAppend,
      mcpServers,
      hookFeeds: prepared.hooks,
      ...(prepared.patches !== undefined ? { patches: prepared.patches } : {}),
      isPresetEntryEnabled: (entryId) => isPluginEnabled(settings, entryId),
      ...(child !== undefined
        ? {
            // 身份三字段以 ctx 顶层透传（2026-12-05 审查 ⑥，照 sdk runtime.ts 形状）——
            // 此前只透传 registerAllow/maxTurns/delegation，子账本抬头缺
            // parentSession/parentToolCallId/subagent（活体实锚：q2 子账本首行只有四字段）
            parentSession: child.parentSession,
            parentToolCallId: child.parentToolCallId,
            subagentHeader: child.subagent,
            child: {
              registerAllow: child.registerAllow,
              ...(child.maxTurns !== undefined ? { maxTurns: child.maxTurns } : {}),
              ...(child.delegation !== undefined ? { delegation: child.delegation } : {}),
            },
          }
        : {}),
    })) {
      harness.use(definition);
    }
    if (interaction !== undefined) {
      harness.use({ name: "interaction", start: () => interaction });
    }
    harness.use({
      name: "config",
      start: () =>
        createConfigService({
          cwd,
          globalDir: this.#opts.globalDir,
          // R198：项目级权限规则住项目数据目录（data-directory §2.1）
          projectDir: path.join(this.#opts.dataDir, "projects", projectKey(cwd)),
          ...(this.#opts.defaultModel !== undefined
            ? { defaultModel: this.#opts.defaultModel }
            : {}),
        }),
    });
    if (child === undefined) {
      // 宿主能力缝 agentHost（M5 批 1）：父会话才有——子 harness 不装子代理族（深度 1）
      harness.use(this.#agentHostDefinition({ id, directory }));
      // 宿主管理缝 pluginAdmin（M7 / D-105）：父会话才有——子代理不管理插件（child 排除
      // 与本行同口径）
      harness.use(this.#pluginAdminDefinition());
    }
    for (const item of input.engines) {
      if (excluded.has(item.id)) continue;
      harness.use(tagEngineStart(item));
    }
    await harness.start();
    this.#verifyToolPatches(harness, prepared);
    this.#verifyEventClaims(harness, prepared);
    return harness;
  }

  /** 事件盖核验（D-109 决定 2）：装配 start 完成后一次性裁决——kernel verifyClaims 逐条
   *  兜错不抛；裁决进 #eventPatchLedger（管理面投影数据源），非 applied 同文进 serve 日志 */
  #verifyEventClaims(harness: ReturnType<typeof createHarness>, prepared: PrepareResult): void {
    if (prepared.patches === undefined || prepared.patches.eventPatches.length === 0) return;
    for (const outcome of harness.verifyEventClaims?.() ?? []) {
      const key = `${outcome.type}\u0000${outcome.name}`;
      this.#eventPatchLedger.set(key, {
        type: outcome.type,
        name: outcome.name,
        patcherId: outcome.owner,
        status: outcome.status,
        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
        ...(outcome.officialOwner !== undefined ? { officialOwner: outcome.officialOwner } : {}),
      });
      if (outcome.status !== "applied") {
        console.warn(
          `[server] 补丁：${outcome.owner} 盖事件 "${outcome.type}/${outcome.name}" → ${outcome.status}${
            outcome.reason !== undefined ? `（${outcome.reason}）` : ""
          }`,
        );
      }
    }
  }

  /** 工具盖双挂起核验（M8 / D-106 决定 4）：装配 start 完成后一次性裁决——验证矩阵四格
   *  全文住 plugins.md §7.3；裁决进 #patchLedger（管理面「被覆盖」投影数据源），
   *  非 applied 同文进 serve 日志（装配告警面） */
  #verifyToolPatches(harness: ReturnType<typeof createHarness>, prepared: PrepareResult): void {
    if (prepared.patches === undefined || prepared.patches.toolPatches.length === 0) return;
    let tools: ToolsService;
    try {
      tools = harness.context.get("tools") as ToolsService;
    } catch {
      return; // tools 槽缺席（异常装配）——不挡挂载，无补丁读面
    }
    // verifyPatches 自身不抛（registry 逐条兜错，坏 def 转 failed 回放官方）——
    // 不再整段吞异常：吞掉会让挂起注册的官方工具静默消失且无告警（2026-12-22 审查 P1）
    for (const outcome of tools.verifyPatches?.() ?? []) {
      this.#patchLedger.set(outcome.tool, outcome);
      if (outcome.status !== "applied") {
        console.warn(
          `[server] 补丁：${outcome.patcherId} 盖工具 "${outcome.tool}" → ${outcome.status}${
            outcome.reason !== undefined ? `（${outcome.reason}）` : ""
          }`,
        );
      }
    }
  }

  /** 官方清单条目 → 内置工厂（definition 在场 = 替换实现；session 槽 v1 只允许官方包装） */
  /** 外圈件工厂取用（D-112 批 2 宿主双态）：entry.definition 显式替换（D-022 TS 补丁）
   *  优先；缺件降级告警点名（恢复默认可装回）。factory = 包导出的工厂名；args = 宿主
   *  入参（skills/commands 的 heniraHome=dataDir 测试隔离、mcp/hooks/subagent/goal 的
   *  会话装配参——盘上包工厂签名与内置同构）。 */
  async #outerFactory(
    entry: PluginEntry,
    factory: string,
    ...args: unknown[]
  ): Promise<ServiceDefinition<unknown> | undefined> {
    if (entry.definition !== undefined) return entry.definition;
    const mod = await importOuterModule(entry.id, this.#pluginRoot, this.#outerModules);
    if (mod === undefined) {
      console.warn(
        `[server] 插件：${entry.id} 缺件——npm 第二来源未拉到（设置页/恢复默认可装回；dev 态应有 workspace 链接）——跳过`,
      );
      return undefined;
    }
    const fn = mod[factory] as ((...a: unknown[]) => unknown) | undefined;
    if (typeof fn !== "function") {
      console.warn(`[server] 插件：${entry.id} 包缺工厂 ${factory}——包异常，跳过`);
      return undefined;
    }
    return fn(...args) as ServiceDefinition<unknown>;
  }

  async #builtinDefinition(
    entry: PluginEntry,
    ctx: {
      id: string;
      cwd: string;
      directory: string;
      onAppend: (event: SessionEvent) => void;
      mcpServers: McpServerSpec[];
      hookFeeds: HookFeed[];
      /** 工具盖双挂起计划（M8 / D-106 决定 4，#baseDefinitions 透传 plugin-tools 工厂） */
      patches?: PreparePatches;
      child?: {
        registerAllow: readonly string[];
        maxTurns?: number;
        /** 父会话级允许快照种子（§8）：agentHost 在子会话开档时喂入 */
        delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
      };
      parentSession?: string;
      parentToolCallId?: string;
      subagentHeader?: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
      agentSources?: unknown;
      promptOptions?: () => Promise<SubagentSnapshot>;
      parentTools?: () => string[];
    },
  ): Promise<ServiceDefinition<unknown> | undefined> {
    switch (entry.id) {
      case "plugin-session":
        if (entry.definition !== undefined) {
          console.warn(
            "[server] 插件：v1 不支持替换 session 槽（宿主投影链要求官方包装，D-048 挂账）——按官方实现装载",
          );
        }
        return observedSession(
          sessionPlugin({
            directory: ctx.directory,
            cwd: ctx.cwd,
            id: ctx.id,
            ...(ctx.parentSession !== undefined ? { parentSession: ctx.parentSession } : {}),
            ...(ctx.parentToolCallId !== undefined
              ? { parentToolCallId: ctx.parentToolCallId }
              : {}),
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
                      // 工具盖 owner 全集（≠ 安装保留字）：registry 以它判「注册者是官方件
                      // → 挂起不落表等补丁核验」——缩到内圈会让外圈工具（fs-tools read 等）
                      // 走第三方撞名抛错，工具盖全链砖化。全集语义批 3 替换机器退役时重审
                      officialIds: ALL_PRESET_IDS,
                      protectedOwners: PATCH_PROTECTED_PLUGIN_IDS,
                    },
                  }
                : {},
          )
        );
      case "plugin-llm":
        return entry.definition ?? this.#opts.llm ?? llmPlugin();
      case "plugin-approval":
        return (
          entry.definition ?? approvalPlugin(ctx.child !== undefined ? { neverAsk: true } : {})
        );
      case "plugin-loop":
        return (
          entry.definition ??
          loopPlugin(
            ctx.child?.maxTurns !== undefined ? { maxStepsPerTurn: ctx.child.maxTurns } : {},
          )
        );
      case "plugin-fs":
        return this.#outerFactory(entry, "fsPlugin");
      case "plugin-fs-tools":
        return this.#outerFactory(entry, "fsToolsPlugin");
      case "plugin-fs-search":
        return this.#outerFactory(entry, "fsSearchPlugin");
      case "plugin-shell":
        return this.#outerFactory(entry, "shellPlugin");
      case "plugin-shell-tools":
        return this.#outerFactory(entry, "shellToolsPlugin");
      case "plugin-web":
        return this.#outerFactory(entry, "webPlugin");
      case "plugin-web-tools":
        return this.#outerFactory(entry, "webToolsPlugin");
      case "plugin-web-search-deepseek":
        return this.#outerFactory(entry, "deepseekSearchPlugin");
      case "plugin-web-search-tavily":
        return this.#outerFactory(entry, "tavilySearchPlugin");
      case "plugin-breaker":
        return this.#outerFactory(entry, "breakerPlugin");
      case "plugin-ask-user":
        return this.#outerFactory(entry, "askUserPlugin");
      case "plugin-compaction":
        return this.#outerFactory(entry, "compactionPlugin");
      case "plugin-mcp":
        // 外圈读者（D-064）：servers 空时也装配（McpService 恒在场，useResource 报"未声明"
        // 而非"服务缺失"）；opts.plugins 显式替换 = 听它的。D-112 批 2：盘上包工厂（宿主
        // 耦合件——servers/spawnEnv 是会话装配参，#outerFactory 带参分派）
        return this.#outerFactory(entry, "mcpPlugin", {
          servers: ctx.mcpServers,
          spawnEnv: scrubSpawnEnv(),
          warn: (message: string) => console.warn(`[server] MCP：${message}`),
        });
      case "plugin-hooks":
        // 钩子读者件（hooks.md v1.2）：七缝接线——spawnEnv = mcp 同款父环境清洗面
        // （KEY|PASSWORD|SECRET|TOKEN 与 HENIRA_* 剔除）；hooks 馈送 command 原文。
        // D-112 批 2：盘上包工厂（宿主耦合件——feeds 是会话装配参）
        return this.#outerFactory(entry, "hooksPlugin", {
          hooks: ctx.hookFeeds,
          spawnEnv: scrubSpawnEnv(),
          warn: (message: string) => console.warn(`[server] 钩子：${message}`),
        });
      case "plugin-subagent": {
        // 子代理服务件（M5 批 1）：工种来源（项目/用户独立 + 已装载目录件 agents/）+
        // 父工具面（提权闸基准，懒供给——装配时 ctx 未就绪）+ 父会话记忆（ui-state 与
        // 输入框提交同源）。子 harness 不装本件（#baseDefinitions 已拦）
        const pluginAgentDirs = (this.#prepared?.states ?? [])
          .filter(
            (state) =>
              state.source === "managed" &&
              state.state === "loaded" &&
              state.forms.includes("engine"),
          )
          .map((state) => ({
            pluginId: state.id,
            dir: path.join(state.versionDir ?? path.join(this.#pluginRoot, state.id), "agents"),
          }));
        // D-112 批 2：盘上包工厂（宿主耦合件——sources/parentTools/promptOptions 是
        // 宿主装配参：工种目录、提权闸基准、投轮档位）
        return this.#outerFactory(entry, "subagentPlugin", {
          sources: {
            projectDir: path.join(ctx.cwd, ".henira", "agents"),
            userDir: path.join(os.homedir(), ".henira", "agents"),
            plugins: pluginAgentDirs,
          },
          parentTools: () => {
            // 派发时才调用（远晚于挂载）——从注册表取父会话，注册表此刻必然在册
            const parent = this.get(ctx.id);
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
            const ui = await readSessionUiState(ctx.directory);
            // 权限模式与 web 发送口径同源（composer：会话记忆 ?? 全局默认 ?? ask）。
            // 此前只读会话记忆——「完全访问」显示在芯片上、键却没落盘（从没动过开关）时
            // 子代理拿到 undefined → 按 neverAsk 拒 bash（活体 2026-12-03：全访问的爹
            // 生出没手的孩子，两个孩子乱摸到无文本收场）
            const settings = await readSettings(this.#opts.globalDir);
            const permissionMode = ui.permissionMode ?? settings?.permissionMode;
            return {
              ...(ui.model !== undefined ? { modelId: ui.model } : {}),
              ...(ui.reasoningEffort !== undefined ? { reasoningEffort: ui.reasoningEffort } : {}),
              ...(permissionMode !== undefined ? { permissionMode } : {}),
            };
          },
          warn: (message: string) => console.warn(`[server] 子代理：${message}`),
        });
      }
      case "plugin-subagent-tools":
        return this.#outerFactory(entry, "subagentToolsPlugin");
      case "plugin-todo":
        // 任务清单（D-099 / todo.md）：外圈官方件——与 sdk #builtinDefinition 同构；
        // 缺 case 会走 default 静默跳过（工具不注册但 /api/plugins 照数清单，假绿）
        return this.#outerFactory(entry, "todoPlugin");
      case "plugin-goal": {
        // 长时目标（D-099 / goal.md v1.1）：goal 服务槽（端点桥 pause/resume/clear）+
        // 三工具 + 续跑驱动器。投轮档位快照每次投轮时重取（ui-state 与输入框提交同源，
        // subagent 通知投递同款纪律）
        // D-112 批 2：盘上包工厂（宿主耦合件——promptOptions 投轮档位快照）
        return this.#outerFactory(entry, "goalPlugin", {
          promptOptions: async () => {
            const latest = await readSessionUiState(ctx.directory);
            const latestSettings = await readSettings(this.#opts.globalDir);
            const mode = latest.permissionMode ?? latestSettings?.permissionMode;
            return {
              ...(latest.model !== undefined ? { modelId: latest.model } : {}),
              ...(latest.reasoningEffort !== undefined
                ? { reasoningEffort: latest.reasoningEffort }
                : {}),
              ...(mode !== undefined ? { permissionMode: mode } : {}),
            };
          },
          warn: (message: string) => console.warn(`[server] goal：${message}`),
        });
      }
      case "plugin-skills":
        // 技能读者件（M6 / skills.md §4）：skills 服务槽（目录注入 + skill 工具）。
        // 子会话（header.subagent）工具照注册、目录不注入（§8④）——装配侧无差别。
        // heniraHome = 宿主数据根（生产 = ~/.henira 同路径；测试 tmp 隔离——读者件
        // 各自读 env 会让测试扫到真实家，污染源已修）
        return this.#outerFactory(entry, "skillsPlugin", { heniraHome: this.#opts.dataDir });
      case "plugin-commands":
        // 命令读者件（M6 / commands.md §4，D-102）：commands 服务槽（list/expand +
        // builtin /plugin）。子代理空表是服务件自查（header.subagent）——装配侧无差别
        return this.#outerFactory(entry, "commandsPlugin", { heniraHome: this.#opts.dataDir });
      case "plugin-manager":
        // 插件管理件（M7 / D-105 决定 2）：plugin_manager 工具面（能力住宿主 pluginAdmin
        // 缝）。子 harness 不装配（child 排除，见 #baseDefinitions）——装配侧无差别
        return entry.definition ?? pluginManagerPlugin();
      case "plugin-attachments":
        // 会话附件（D-108 / attachment.md）：attachments 服务槽（attachments/ 唯一写者）。
        // inject session——目录与会话账本都从 session 槽取，装配侧零入参；REST 三端点桥
        // 经 entry.ctx.get("attachments")（app.ts，goal 同款）。子 harness 不装配（child 排除）
        return this.#outerFactory(entry, "attachmentsPlugin");
      default:
        if (entry.definition !== undefined) return entry.definition;
        console.warn(`[server] 插件：清单条目 "${entry.id}" 无 definition——跳过`);
        return undefined;
    }
  }

  /** MCP 声明 → plugin-mcp 工厂入参（D-064）：模板变量与 `${credential:名}` 在宿主侧展开
   *  （config-loader 共享实现，sdk 同函数同语义）；凭据缺失 = 该 server 跳过 + 告警（fail-closed） */
  async #mcpSpecs(prepared: PrepareResult, cwd: string): Promise<McpServerSpec[]> {
    if (prepared.mcpServers.length === 0) return [];
    const credentials = await readCredentialValues(this.#opts.globalDir);
    return expandMcpServers({
      decls: prepared.mcpServers,
      cwd,
      credentials,
      warn: (message) => console.warn(`[server] MCP：${message}`),
    });
  }

  /** useResource 数据泵单跳（plugins.md §4 / D-064）：地址解析 → 所有权闸 → McpService.call
   *  → 200 × 1024 字符截断。执行失败走 200 + {ok:false}（泵语义：失败保旧数据由宿主负责）；越权 403。 */
  async callResource(
    sessionId: string,
    callerPluginId: string,
    address: string,
  ): Promise<{
    status: number;
    body: { ok: boolean; text?: string; error?: string; updatedAt: number };
  }> {
    const now = Date.now();
    const parsed = parseResourceAddress(address);
    if (parsed === undefined) {
      return {
        status: 400,
        body: { ok: false, error: "invalid resource address", updatedAt: now },
      };
    }
    if (parsed.pluginId !== callerPluginId) {
      return {
        status: 403,
        body: { ok: false, error: "resource ownership violated", updatedAt: now },
      };
    }
    const prepared = await this.#prepare();
    const declared = prepared.mcpServers.some(
      (d) => d.pluginId === parsed.pluginId && d.server === parsed.server,
    );
    if (!declared) {
      return {
        status: 403,
        body: { ok: false, error: "server not declared by this plugin", updatedAt: now },
      };
    }
    const entry = this.#entries.get(sessionId) ?? (await this.attach(sessionId));
    if (entry === undefined) {
      return { status: 404, body: { ok: false, error: "session not found", updatedAt: now } };
    }
    let mcp: McpService;
    try {
      mcp = entry.ctx.get("mcp");
    } catch {
      return {
        status: 503,
        body: { ok: false, error: "mcp service not assembled", updatedAt: now },
      };
    }
    try {
      const result = await mcp.call(
        { pluginId: parsed.pluginId, server: parsed.server, tool: parsed.tool },
        parsed.args,
        AbortSignal.timeout(30_000),
      );
      const text =
        result.content.length > RESOURCE_MAX_CHARS
          ? result.content.slice(0, RESOURCE_MAX_CHARS)
          : result.content;
      return { status: 200, body: { ok: true, text, updatedAt: Date.now() } };
    } catch (err) {
      const aborted =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError" || err.name === "CanceledError");
      return {
        status: 200,
        body: {
          ok: false,
          error: aborted
            ? "resource fetch timed out (30s)"
            : err instanceof Error
              ? err.message
              : String(err),
          updatedAt: Date.now(),
        },
      };
    }
  }

  /** 在订会话（本进程装配的） */
  sessions(): Iterable<SessionEntry> {
    return this.#entries.values();
  }

  get(id: string): SessionEntry | undefined {
    return this.#entries.get(id);
  }

  /** 会话标题：首条非 breaker 用户消息（有界读文件头 64KB；首条消息几乎总在头部）。
      缓存只记成功——新会话首枪后下一次列表自动补上，不缓存「暂无」。 */
  async #titleOf(id: string, dir: string): Promise<string | undefined> {
    const cached = this.#titleCache.get(id);
    if (cached !== undefined) return cached;
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      handle = await fs.open(path.join(dir, SESSION_LOG_FILE), "r");
      const buf = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      const text = buf.subarray(0, bytesRead).toString("utf8");
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        let event: { type?: unknown; data?: { content?: unknown; source?: unknown } };
        try {
          event = JSON.parse(line) as typeof event;
        } catch {
          continue; // 截断尾行/坏行跳过
        }
        if (event.type !== "user/message") continue;
        if (
          typeof event.data?.source === "string" &&
          SYNTHETIC_USER_SOURCES.has(event.data.source)
        ) {
          continue;
        }
        if (typeof event.data?.content !== "string") continue;
        const title = formatSessionTitle(event.data.content);
        if (title !== undefined) {
          this.#titleCache.set(id, title);
          return title;
        }
      }
    } catch {
      // 读不了 = 无标题（列表仍可用）
    } finally {
      await handle?.close().catch(() => {});
    }
    return undefined;
  }

  /** 列表 = 磁盘全扫（含历史会话）∪ 本进程在订（busy / 挂起交互仅后者可知——
   *  挂起审批/提问只可能存在于活进程；重启收口会把这些行投影成 invalidated） */
  async list(): Promise<SessionSummary[]> {
    const summaries = new Map<string, SessionSummary>();
    const projectsDir = path.join(this.#opts.dataDir, "projects");
    let projectKeys: string[] = [];
    try {
      projectKeys = await fs.readdir(projectsDir);
    } catch {
      // 无 projects 目录 = 尚无任何会话
    }
    for (const key of projectKeys) {
      const sessionsDir = path.join(projectsDir, key, "sessions");
      let ids: string[] = [];
      try {
        ids = await fs.readdir(sessionsDir);
      } catch {
        continue;
      }
      for (const id of ids) {
        const dir = path.join(sessionsDir, id);
        try {
          const header = JSON.parse(
            (await fs.readFile(path.join(dir, SESSION_LOG_FILE), "utf8")).split("\n")[0],
          ) as { id?: string; cwd?: string; createdAt?: number };
          if (header.id === undefined || header.cwd === undefined) continue;
          // 活动时间 = 账本文件 mtime（目录 mtime 不随文件追加变化——R188 审查 P2：
          // 旧实现让历史会话恒按创建时间排序，追加的回合从不把会话推回列表顶部）
          const stat = await fs.stat(path.join(dir, SESSION_LOG_FILE)).catch(() => undefined);
          const title = await this.#titleOf(header.id, dir);
          summaries.set(header.id, {
            id: header.id,
            cwd: header.cwd,
            ...(title !== undefined ? { title } : {}),
            updatedAt: stat?.mtimeMs ?? header.createdAt ?? 0,
            busy: false,
          });
        } catch {}
      }
    }
    for (const entry of this.#entries.values()) {
      const title = deriveSessionTitle(entry.projection.rows) ?? summaries.get(entry.id)?.title;
      const pendingInteraction = pendingInteractionOf(entry.projection.rows);
      summaries.set(entry.id, {
        id: entry.id,
        cwd: entry.cwd,
        ...(title !== undefined ? { title } : {}),
        // 在订条目也用磁盘账本 mtime（同一份活动真源）；账本尚未落盘 = 创建时间
        updatedAt: Math.max(entry.createdAt, summaries.get(entry.id)?.updatedAt ?? 0),
        busy: entry.projection.state.busy,
        ...(pendingInteraction !== undefined ? { pendingInteraction } : {}),
      });
    }
    return [...summaries.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 装配三步 ①③ + start；返回入口供 REST 路由投递 */
  async create(opts?: { cwd?: string }): Promise<SessionEntry> {
    // resolve：会话树 key 与登记条目 key 必须同源推导（未归一拼写会让两把 key 分叉——
    // 删目录时 in-订 会话漏 dispose（句柄未闭 → EBUSY）或账本树漏删（reconcile 复活条目）
    const cwd = opts?.cwd === undefined ? process.cwd() : path.resolve(opts.cwd);
    const settings = await readSettings(this.#opts.globalDir);
    // ③：显式 enabled: false 不装载（缺 key = 启用）；内圈引擎件被关 → 照装并告警（hosts.md §3 语义）
    const skip = (id: string): boolean => !isPluginEnabled(settings, id);
    const disabled = [
      "session",
      "tools",
      "llm",
      "approval",
      "loop",
      "interaction",
      "config",
    ].filter(skip);
    if (disabled.length > 0) {
      console.warn(
        `[server] 内圈槽位不可关，settings.plugins 显式停用被忽略：${disabled.join(", ")}`,
      );
    }

    const id = `s-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const directory = path.join(this.#opts.dataDir, "projects", projectKey(cwd), "sessions", id);
    await fs.mkdir(directory, { recursive: true });
    let entry: SessionEntry;
    try {
      entry = await this.#mount({ id, cwd, directory, source: "startup" });
    } catch (err) {
      // P1-B：失败即回滚刚建的目录（本调用此刻产物，无任何用户内容）——不留
      // title=undefined 的孤儿桩（活体实锚 2026-12-18：坏引擎 500 窗口留 3 个空桩）。
      // attach 路不回滚——那里是真实历史账本。
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
    this.#entries.set(id, entry);
    this.#announce(entry);
    return entry;
  }

  /** 懒挂载（重启续聊）：磁盘历史会话首次写操作（prompt/steer/interrupt/settle/files）按需重建
   *  运行体。幂等（在订即返回）+ 并发去重；读路径（snapshot/rows/ui-state）不走这里——各有磁盘
   *  兜底，浏览不付装配成本。SessionStore 本就「存在即装载」（含崩溃补写 turn/end{interrupted}），
   *  引擎零改动；锁被另一活进程持有时 SessionLockedError 冒泡（路由层 409）。 */
  async attach(id: string): Promise<SessionEntry | undefined> {
    const existing = this.#entries.get(id);
    if (existing !== undefined) return existing;
    const inflight = this.#attaching.get(id);
    if (inflight !== undefined) return inflight;
    const task = this.#attach(id).finally(() => {
      this.#attaching.delete(id);
    });
    this.#attaching.set(id, task);
    return task;
  }

  async #attach(id: string): Promise<SessionEntry | undefined> {
    const directory = await this.#findSessionDir(id);
    if (directory === undefined) return undefined;
    // 账本头核验（fail-closed）：目录名与 header.id 一致且 cwd 在场才挂——损坏目录不挂垃圾
    let header: { id?: string; cwd?: string };
    try {
      const first = (await fs.readFile(path.join(directory, SESSION_LOG_FILE), "utf8")).split(
        "\n",
      )[0];
      header = JSON.parse(first) as { id?: string; cwd?: string };
    } catch {
      return undefined;
    }
    if (header.id !== id || header.cwd === undefined) return undefined;

    const entry = await this.#mount({ id, cwd: header.cwd, directory, source: "resume" });
    // 投影补账：openExisting 的装载与崩溃补写发生在宿主包装层建立之前、不走 onAppend——
    // 挂载后从账本重放（补读在 harness.start 之后，崩溃补写行已含在内）
    const events = await this.ledgerEvents(id);
    if (events !== undefined) {
      for (const event of events) entry.projection.ingest(event);
      // 悬挂压缩收口（compaction.md §4.7）：重放后仍 running 的压缩行显示「已中断」
      entry.projection.finalizeHangingCompactions();
      // 悬挂子代理收口（subagent.md §12.3）：同理，历史同名合并/进程死亡留下的
      // running/queued 行显示「已中断」——真结算由插件 reconcile 审计落账
      entry.projection.finalizeHangingSubagents();
    }
    // 余量恢复（compaction.md §4.11）：重启后从账本重算一次——监听已挂，读数随快照送达
    await this.#restoreContext(entry);
    // 子代理恢复对账（subagent.md §12.3）：未收口条目按子账本收口 + 通知补投（只入队）。
    // 子代理件缺席 = 静默跳过（增强项约定，同 restoreContext）
    try {
      await entry.ctx.get("subagents").reconcile();
    } catch {
      // 缺席 / 失败不影响挂载
    }
    this.#entries.set(id, entry);
    this.#announce(entry);
    return entry;
  }

  /** 共享装配（create 新建 / attach 懒挂载 / agentHost 子会话同一条路）：投影 + harness +
   *  delta 订阅。子形态（M5 批 1，subagent.md §7.1）：不挂 interaction 槽、审批「永不问」
   *  装配、工具注册面白名单、session header 带子代理身份块、maxTurns 映射 loop 步上限。 */
  async #mount(input: {
    id: string;
    cwd: string;
    directory: string;
    /** session/created 源（hooks 批 2026-12-17）：create=startup / 重挂=resume / fork（含子代理）=fork */
    source: "startup" | "resume" | "fork";
    child?: {
      parentSession: string;
      parentToolCallId: string;
      subagent: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
      registerAllow: readonly string[];
      maxTurns?: number;
      /** 父会话级允许快照种子（§8）：开档时落 delegation 审计事件 */
      delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
    };
  }): Promise<SessionEntry> {
    const { id, cwd, directory } = input;
    const child = input.child;
    const interaction = child === undefined ? new ServerInteraction() : undefined;
    const projection = new Projection();
    const entry: SessionEntry = {
      id,
      cwd,
      directory,
      harness: undefined as never,
      ctx: undefined as never,
      ...(interaction !== undefined ? { interaction } : {}),
      projection,
      createdAt: Date.now(),
      ...(child !== undefined ? { childOf: { parentSessionId: child.parentSession } } : {}),
    };

    const onAppend = (event: SessionEvent): void => {
      // 只有候选事件才做前后摘要比对；普通行（含高频流式增量）不扫行表
      const mayChangePending = LIST_INTERACTION_EVENTS.has(event.type);
      const pendingBefore = mayChangePending ? pendingInteractionOf(projection.rows) : undefined;
      // state.updated 键级整体替换语义：每个载荷必须带全量队列（否则 busy 翻转会把
      // 客户端 queue 键抹掉）——发布口统一并线 loop 服务活态
      const deltas = projection
        .ingest(event)
        .map((d): typeof d =>
          d.op === "state.updated"
            ? { op: "state.updated", state: this.#stateWithQueue(entry, d.state) }
            : d,
        );
      this.#opts.fanout.publish(id, deltas);
      if (mayChangePending) {
        // 挂起集真的变了才发（左栏「等待确认」徽标）；自动 decided 不产生挂起行，若按事件
        // 类型无脑发，read/glob 每次调用都会重载列表（R206 审查：保住 R176 分家纪律）
        const pendingAfter = pendingInteractionOf(projection.rows);
        const changed =
          pendingBefore?.kind !== pendingAfter?.kind ||
          (pendingBefore?.count ?? 0) !== (pendingAfter?.count ?? 0);
        if (changed) this.#opts.fanout.sessionsChanged();
      }
      // M7 ⑦（D-105 决定 7）：回合生命周期标记 + 回合边界重挂触发——turn/end = 回合收口
      // （无在飞工具调用），挂起重挂在此刻兑现（软重启，账本/投影/身份零接触）
      if (event.type === "turn/start") entry.turnRunning = true;
      if (event.type === "turn/end") {
        entry.turnRunning = false;
        if (entry.pendingRemount && !entry.remounting) void this.#remountEntry(entry);
      }
    };
    entry.onAppend = onAppend;

    await this.#buildHarness(entry, input, onAppend, true);
    return entry;
  }

  /** 装配 + 监听接线（#mount 与 ⑦ 回合边界重挂共用）：投影/扇出路由（onAppend）跨重挂
   *  复用——账本是事实源，投影是派生缓存，重建只换插件装配不换投影。交互面复用
   *  entry.interaction（重挂不换实例——挂起审批卡住原实例）。emitCreated = session/created
   *  只在真开档发射（重挂不发——SessionStart 生态钩子每会话生命周期一次，软重启不重跑）。 */
  async #buildHarness(
    entry: SessionEntry,
    input: {
      id: string;
      cwd: string;
      directory: string;
      source: "startup" | "resume" | "fork";
      child?: {
        parentSession: string;
        parentToolCallId: string;
        subagent: { name: string; agent: string; model: string; depth: 1; skills?: string[] };
        registerAllow: readonly string[];
        maxTurns?: number;
        delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
      };
    },
    onAppend: (event: SessionEvent) => void,
    emitCreated: boolean,
  ): Promise<void> {
    const { id, cwd, directory } = input;
    const child = input.child;
    const interaction = child === undefined ? entry.interaction : undefined;
    const prepared = await this.#prepare();
    const settings = await readSettings(this.#opts.globalDir);
    // 目录件形状预检（一次性；重试轮只重建 harness 不重复告警）。
    // 心脏过闸豁免（D-109 决定 5）：服务盖换位表在案 = 确认卡放行的合法接管——预检不再拒
    // （官方件由换位表退位；预检照拒会造成官方退位+补丁缺席两头落空砖化注入方）。
    // D-112 批 3：旧整包替换豁免随 replaces 通道退役而移除——槽级接管只剩服务盖一条
    // 声明路（盖槽不换包），预检判据与之一对一
    const engines = prepared.definitions.filter((item) => {
      const definition = item.definition as { name?: string; start?: unknown };
      if (typeof definition.start !== "function") {
        console.warn(`[server] 插件：${item.id} 的 definition 形状非法——跳过`);
        return false;
      }
      if (
        definition.name !== undefined &&
        CORE_SLOT_NAMES.has(definition.name) &&
        prepared.patches?.serviceSubstitutions.some(
          (s) => s.patcherId === item.id && s.slot === definition.name,
        ) !== true
      ) {
        console.warn(
          `[server] 插件：${item.id} 占用内圈槽位 "${definition.name}"——跳过（§7.1 撞官方不装载）`,
        );
        return false;
      }
      return true;
    });
    // ── D-048 失败回落（P1-B 复审 2026-12-18）：目录件 start 抛错不再砖化整实例——
    // start 已包 id 归因（#startHarness 内 tagEngineStart），失败即记回落 memo + 件级
    // fail-closed（#applyEngineFallback）+ 剔除重建重试；官方件自身失败不归因，原样
    // 上抛（端点形状化兜底）。
    let harness: ReturnType<typeof createHarness> | undefined;
    const excluded = new Set<string>();
    while (harness === undefined) {
      try {
        harness = await this.#startHarness({
          id,
          cwd,
          directory,
          onAppend,
          prepared,
          settings,
          interaction,
          child,
          engines,
          excluded,
        });
      } catch (err) {
        if (!(err instanceof EngineStartError) || excluded.size >= engines.length) throw err;
        const state = prepared.states.find((s) => s.id === err.pluginId);
        this.#engineFallbacks.set(err.pluginId, {
          version: state?.version ?? "unknown",
          reason: err.causeMessage,
        });
        this.#applyEngineFallback(prepared, err.pluginId, err.causeMessage);
        console.warn(
          `[server] 插件：${err.pluginId} 引擎启动失败，回落官方实现（新会话起不再装载）：${err.causeMessage}`,
        );
        excluded.add(err.pluginId);
      }
    }
    entry.harness = harness;
    entry.ctx = asHeniraContext(harness.context);

    // 流式碎片（刻意不落账）经总线进投影：text / reasoning delta 挂当前游标行
    entry.ctx.events.on("loop/event", (payload: unknown) => {
      const event = payload as LoopEvent;
      if (event.type !== "text-delta" && event.type !== "reasoning-delta") return;
      const deltas = entry.projection.applyStreamDelta({
        field: event.type === "text-delta" ? "text" : "reasoning",
        text: event.text,
      });
      this.#opts.fanout.publish(id, deltas);
    });

    // 队列变更（入队/升格/删除/claim/冲刷）→ state.updated 推排队卡数据（非账本通道，
    // 同流式碎片模式；载荷取 loop.pending() 权威快照，事件只当触发信号）
    entry.ctx.events.on("queue/changed", () => {
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 余量读数（每步重算，compaction.md §4.11）→ state.updated 推余量入口
    entry.ctx.events.on("context/changed", () => {
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 压缩活态（compaction.md §4.11）：进行中可停止、入口置灰；不落账本（悬挂 start
    // 由投影收口为「已中断」），随进程存亡
    entry.ctx.events.on("compaction/active", (payload) => {
      const active = (payload as { active?: unknown }).active === true;
      entry.projection.state.compacting = active || undefined;
      if (active) entry.projection.state.compactionNotice = undefined; // 新压缩开始：上一条「已跳过」回执退场
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 手动压缩被跳过的即时回执（D-092）：消费时历史不足才知道——受理响应早已返回，走活态
    entry.ctx.events.on("compaction/skipped", (payload) => {
      const notice = payload as { id?: unknown };
      entry.projection.state.compactionNotice =
        typeof notice.id === "string"
          ? { id: notice.id, reason: "history-insufficient" }
          : undefined;
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 自动压缩熔断（F-7/F-8）→ 常驻横幅数据源；手动压缩成功由插件广播 reason:null 解除
    entry.ctx.events.on("compaction/breaker", (payload) => {
      const reason = (payload as { reason?: unknown }).reason;
      entry.projection.state.compactionBreaker =
        reason === "failures" || reason === "refill" ? reason : undefined;
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 长时目标活态（goal 批，interfaces goal 段）→ SessionState.goal（键级整体替换）：
    // plugin-goal 广播 banner 摘要（或 null = 无目标 / 损坏）；durable 相位以账本为准
    entry.ctx.events.on("goal/changed", (payload) => {
      const goal = (payload as { goal?: unknown }).goal;
      entry.projection.state.goal = (goal ?? undefined) as SessionState["goal"];
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    });

    // 挂载初值问询（goal 批）：插件 start 的广播早于本监听注册——服务在册即问一次
    // （restoreContext 同款时机）；goal 缺席（停用 / 自定义清单）静默跳过
    try {
      const goalService = entry.ctx.get("goal");
      const view = goalService.get();
      const broken = goalService.broken();
      // M-9：损坏占位（get() undefined 且 broken() 非空）与「无目标」区分。
      // bannerOf 动态取（D-112 批 2 外圈盘上化——goal 包从盘上/workspace 解析）
      if (view !== undefined) {
        const goalMod = await importOuterModule(
          "plugin-goal",
          this.#pluginRoot,
          this.#outerModules,
        );
        entry.projection.state.goal =
          goalMod !== undefined
            ? (goalMod.bannerOf as (v: unknown) => typeof entry.projection.state.goal)(view)
            : undefined;
      } else {
        entry.projection.state.goal = broken !== null ? { broken } : undefined;
      }
      this.#opts.fanout.publish(id, [
        { op: "state.updated", state: this.#stateWithQueue(entry, entry.projection.state) },
      ]);
    } catch {
      // goal 槽不在册（停用 / 子 harness / 自定义清单）——横幅不显示，不猜
    }

    // session/created（hooks 批 2026-12-17，interfaces hooks 段）：会话开启 emit 缝——
    // 无扩展点等待（detached 语义归读者件）；SessionStart 生态钩子在此触发，不落 hook/* 账。
    // ⑦ 重挂不发射（emitCreated=false）——SessionStart 每会话生命周期一次，软重启不重跑
    if (emitCreated) {
      entry.ctx.events.emit("session/created", { sessionId: id, source: input.source });
    }
  }

  /** ⑦ 重挂挂起（D-105 决定 7）：确认卡放行 / 启停 / 换版 / 卸载后调用——所有在订顶层
   *  会话在下一回合边界重建插件装配（软重启）；子会话不标记（下轮 activation 本就新装配）。 */
  #markRemountPending(): void {
    for (const entry of this.#entries.values()) {
      if (entry.childOf === undefined) entry.pendingRemount = true;
    }
  }

  /** ⑦ 回合边界重挂（软重启，D-105 决定 7）：**拆后建**——session.lock 是排他写锁
   *  （一目录一活写者），先建后建两活 harness 必撞锁；dispose 释放锁后重建（构建内含
   *  D-048 回落循环：目录件 start 抛错件级剔除重试——插件崩溃不砖化重挂）；环境性失败
   *  （锁/盘）= 本会话断装、日志如实（下一挂起边界随 markRemountPending 再试）。
   *  启动前置三闸 = 无在飞回合（onAppend turn/end 只在收口触发 + 本函数再核 turnRunning）
   *  + 队列空（冲完再挂）+ 不重入（remounting）。账本/投影/身份零接触。 */
  async #remountEntry(entry: SessionEntry): Promise<void> {
    entry.remounting = true;
    try {
      // 两条早退（回合又开起来了 / 队列非空冲完再挂）**不清挂起旗**——重挂仍未兑现，
      // 下一 turn/end 边界必须再来（M8 回归锁抓出的既有缺陷：早退 finally 清旗 = 排队
      // 场景旗子丢失、回合边界永不重挂，D-105「冲完再挂」语义反例）
      if (entry.turnRunning) return;
      try {
        if (entry.ctx.get("loop").pending().length > 0) return; // 队列非空——冲完再挂
      } catch {
        // 无 loop 槽（自定义清单）= 无队列概念，照挂
      }
      await entry.harness.dispose(); // 释放 session.lock（重挂构建要在同目录开档）
      await this.#buildHarness(
        entry,
        { id: entry.id, cwd: entry.cwd, directory: entry.directory, source: "resume" },
        entry.onAppend as (event: SessionEvent) => void,
        false,
      );
      await this.#restoreContext(entry);
      entry.pendingRemount = false; // 兑现成功才清旗（早退/失败路径旗子的存废见上与下）
      console.warn(`[server] 插件：会话 ${entry.id} 插件装配已回合边界重建（装了就生效，D-105）`);
    } catch (err) {
      // 环境性失败（锁/盘）= 本会话断装、日志如实；旗子清掉——下一管理动作
      // markRemountPending 再给一次机会（避免每边界无限重试；既有语义保留）
      entry.pendingRemount = false;
      console.warn(
        `[server] 插件：会话 ${entry.id} 重挂失败（下一挂起边界随管理动作再试）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      entry.remounting = false;
    }
  }

  /** 余量恢复（compaction.md §4.11）：增强项——缺 loop / 查不到模型时静默跳过，
   *  装载照常（余量入口保持空，不显示假数字） */
  async #restoreContext(entry: SessionEntry): Promise<void> {
    try {
      await entry.ctx?.get("loop").restoreContext?.();
    } catch {
      // 静默：恢复失败不影响会话装载
    }
  }

  /** 投影态并入队列与余量活态（排队卡 / 余量入口数据源）：loop 服务在册才并线；无 loop
   *  （自定义清单——get 缺槽抛 MissingSlotError）或未挂载（磁盘历史会话）时两键缺省 */
  #stateWithQueue(entry: SessionEntry, base: SessionState): SessionState {
    let pending: QueuedPrompt[] | undefined;
    let paused: boolean | undefined;
    let parked: boolean | undefined;
    let context: SessionState["context"];
    try {
      const loop = entry.ctx?.get("loop");
      pending = loop.pending();
      paused = loop.paused();
      parked = loop.parked();
      context = loop.contextUsage();
    } catch {
      pending = undefined; // 清单没列 loop = 听清单的（无队列面）
    }
    const merged: SessionState = context !== undefined ? { ...base, context } : { ...base };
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

  /** 快照（并线队列活态）：初始渲染 / SSE 订阅帧 / 断档重拉共用 */
  snapshotOf(entry: SessionEntry, tailRows?: number) {
    const snap = entry.projection.snapshot(
      entry.id,
      this.#opts.fanout.currentSeq(entry.id),
      tailRows === undefined ? undefined : { tailRows },
    );
    const title = deriveSessionTitle(entry.projection.rows);
    return {
      ...snap,
      ...(title !== undefined ? { title } : {}),
      state: this.#stateWithQueue(entry, snap.state),
    };
  }

  /** 磁盘会话账本读取（历史会话快照重建用）；找不到 / 读不了返回 undefined */
  async ledgerEvents(id: string): Promise<SessionEvent[] | undefined> {
    const projectsDir = path.join(this.#opts.dataDir, "projects");
    let keys: string[] = [];
    try {
      keys = await fs.readdir(projectsDir);
    } catch {
      return undefined;
    }
    for (const key of keys) {
      const events = await this.#readLedger(
        path.join(projectsDir, key, "sessions", id, SESSION_LOG_FILE),
      ).catch(() => undefined);
      if (events !== undefined) return events;
    }
    // 子代理子会话账本（M5）嵌在父会话目录下：sessions/<父id>/subagents/<runId>/——
    // 断档回拉 / 历史翻页对未装配子会话的兜底（interfaces #19）；扫描有界（每项目一次
    // readdir + 每会话目录一次 stat，只在此路径未命中时才走）
    for (const key of keys) {
      const sessionsDir = path.join(projectsDir, key, "sessions");
      let parents: string[] = [];
      try {
        parents = await fs.readdir(sessionsDir);
      } catch {
        continue;
      }
      for (const parent of parents) {
        const events = await this.#readLedger(
          path.join(sessionsDir, parent, "subagents", id, SESSION_LOG_FILE),
        ).catch(() => undefined);
        if (events !== undefined) return events;
      }
    }
    return undefined;
  }

  /** 读单份账本（首行 header 跳过，坏行抛给调用方按未命中处理） */
  async #readLedger(file: string): Promise<SessionEvent[] | undefined> {
    const lines = (await fs.readFile(file, "utf8")).split("\n").filter((l) => l.trim() !== "");
    return lines.slice(1).map((line) => JSON.parse(line) as SessionEvent);
  }

  /** 行翻页（rows 端点数据源）：在订会话从投影行切片；磁盘历史会话从账本重建后切片。
   *  beforeSeq 排他（sliceRowsPage 语义——protocol 共享实现，runtime 形态同函数同语义）；
   *  磁盘路径每页全读重建（挂账：JSONL 倒序窗口读随性能批） */
  async sessionRows(
    id: string,
    beforeSeq: number | undefined,
    limit: number,
  ): Promise<{ rows: Row[]; hasOlder: boolean } | undefined> {
    const entry = this.#entries.get(id);
    if (entry !== undefined) {
      return sliceRowsPage(entry.projection.rows, beforeSeq, limit);
    }
    const events = await this.ledgerEvents(id);
    if (events === undefined) return undefined;
    return sliceRowsPage(rebuildProjection(events).rows, beforeSeq, limit);
  }

  /** 启动账本修理（R175 重启收口）：监听前逐目录跑 seq 外科重排（写者竞态历史伤）+ 孤儿
   * 挂起收口（approval/invalidated + turn/end{interrupted}）。单会话失败只告警不挡其余、
   * 不挡 serve 上线（读不了的账本 attach 时还会经同一条修理路径再试）。 */
  async repairLedgers(): Promise<{ scanned: number; repaired: number }> {
    const projectsDir = path.join(this.#opts.dataDir, "projects");
    let keys: string[] = [];
    try {
      keys = await fs.readdir(projectsDir);
    } catch {
      return { scanned: 0, repaired: 0 };
    }
    let scanned = 0;
    let repaired = 0;
    for (const key of keys) {
      const sessionsDir = path.join(projectsDir, key, "sessions");
      let ids: string[] = [];
      try {
        ids = await fs.readdir(sessionsDir);
      } catch {
        continue;
      }
      for (const id of ids) {
        const dir = path.join(sessionsDir, id);
        try {
          const result = await repairSessionLedger(dir);
          scanned += 1;
          if (
            result.resequenced ||
            result.invalidatedApprovals > 0 ||
            result.invalidatedQuestions > 0 ||
            result.synthesizedInterrupted
          ) {
            repaired += 1;
            console.log(
              `[server] ledger repaired: ${id} (resequenced=${result.resequenced}, ` +
                `invalidatedApprovals=${result.invalidatedApprovals}, ` +
                `invalidatedQuestions=${result.invalidatedQuestions}, ` +
                `synthesizedInterrupted=${result.synthesizedInterrupted})`,
            );
          }
        } catch (err) {
          scanned += 1;
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[server] ledger repair skipped for ${id}: ${msg}`);
        }
        // 子账本下钻（busy 派生态的源头）：subagents/<runId>/ 与父账本同格式——开放
        // 回合同样补 turn/end{interrupted}，否则子会话视图的 busy 永远重放（2026-12-04
        // 用户实测：「工作中 1 天 56 分」）。跳号/审批/提问三件修理对子账本同样适用。
        const subagentsDir = path.join(dir, "subagents");
        let children: string[] = [];
        try {
          children = await fs.readdir(subagentsDir);
        } catch {
          children = [];
        }
        for (const runId of children) {
          const childDir = path.join(subagentsDir, runId);
          try {
            const child = await repairSessionLedger(childDir);
            scanned += 1;
            if (
              child.resequenced ||
              child.invalidatedApprovals > 0 ||
              child.invalidatedQuestions > 0 ||
              child.synthesizedInterrupted
            ) {
              repaired += 1;
              console.log(
                `[server] ledger repaired: ${id}/subagents/${runId} (resequenced=${child.resequenced}, ` +
                  `invalidatedApprovals=${child.invalidatedApprovals}, ` +
                  `invalidatedQuestions=${child.invalidatedQuestions}, ` +
                  `synthesizedInterrupted=${child.synthesizedInterrupted})`,
              );
            }
          } catch (err) {
            scanned += 1;
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[server] ledger repair skipped for ${id}/subagents/${runId}: ${msg}`);
          }
        }
      }
    }
    return { scanned, repaired };
  }

  /** 全部会话收尾（server stop）：父会话先行——插件 stop→disposeTree 在子 harness 还活着
   *  时把运行中子代理写成 interrupted（§9 宿主 shutdown）；随后扫残余在订子会话（收口已
   *  写、锁释放），最后父 harness dispose 早已在上一步完成 */
  async disposeAll(): Promise<void> {
    for (const entry of [...this.#entries.values()]) {
      entry.interaction?.dispose();
      await entry.harness.dispose().catch(() => {});
      this.#entries.delete(entry.id);
    }
    for (const [runId, child] of [...this.#children.entries()]) {
      child.entry.interaction?.dispose();
      await child.entry.harness.dispose().catch(() => {});
      this.#children.delete(runId);
    }
  }

  /** 删单个会话（data-directory §7 删除会话语义）：账本目录整删 + 在订收尾；不在册 = false */
  async deleteSession(id: string): Promise<boolean> {
    // id 形态闸（防路径段滥用）：create 的 `s-<slug>-<6hex>`，或 fork 子会话的 UUID
    //（plugins/session fork.ts randomUUID）。此前只认前者——fork 会话删不掉（404）
    if (!SESSION_ID_RE.test(id)) return false;
    const entry = this.#entries.get(id);
    const dir = entry?.directory ?? (await this.#findSessionDir(id));
    if (dir === undefined) return false;
    // 子代理先行（§13.3）：interrupt 运行中、丢弃排队、等子 harness 收尾（有界），再删整树——
    // 否则子 harness 的写句柄悬空（目录删了锁还在）。子代理件停用 / 不在册 = 无树可收，跳过
    if (entry !== undefined) {
      try {
        await entry.ctx.get("subagents").disposeTree();
      } catch {
        // 子代理件缺席（MissingSlotError）或收尾失败都不挡删除
      }
    }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.#titleCache.delete(id); // 缓存按会话 id 记成功；删了不摘 = 同 id 复用脏标题
    if (entry !== undefined) {
      entry.interaction?.dispose();
      await entry.harness.dispose().catch(() => {});
      this.#entries.delete(id);
    }
    // 已删父会话的在订子会话随树收尾（锁释放、投影丢弃）
    for (const [runId, child] of [...this.#children.entries()]) {
      if (child.parentSessionId !== id) continue;
      child.entry.interaction?.dispose();
      await child.entry.harness.dispose().catch(() => {});
      this.#children.delete(runId);
    }
    this.#opts.fanout.sessionsChanged(); // 列表事实变（R176）
    return true;
  }

  /** 删整个项目数据树（data-directory §7 删除项目）：projects/<key>/ + checkpoints/<key>/ +
   *  在订该 cwd 会话收尾。key 只来自登记表条目（非用户输入路径），形态闸兜底防拼接滥用 */
  async removeProject(key: string): Promise<void> {
    // 形态闸 = 路径安全闸（key 将进 path.join）：拦路径分隔符/NUL 即可，slug 段本就容 CJK
    // 目录名——原 ASCII 正则把中文目录全判非法 = 删中文目录必 500（R130 用户实测抓出的真根因）
    if (!/^--[^\0/\\]{1,120}-[0-9a-f]{8}--$/.test(key)) {
      throw new Error(`invalid project key: ${key}`);
    }
    for (const entry of [...this.#entries.values()]) {
      if (projectKey(entry.cwd) !== key) continue;
      entry.interaction?.dispose();
      await entry.harness.dispose().catch(() => {});
      this.#entries.delete(entry.id);
    }
    this.#titleCache.clear(); // 整项目删除：盘上（非在订）会话的缓存无法逐 id 定位，整体作废
    await fs.rm(path.join(this.#opts.dataDir, "projects", key), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
    await fs.rm(path.join(this.#opts.dataDir, "checkpoints", key), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
    this.#opts.fanout.sessionsChanged(); // 列表事实变（R176）
  }

  /** 磁盘会话目录定位（projects/<key>/sessions/<id> 逐 key 扫；历史会话删除用） */
  async #findSessionDir(id: string): Promise<string | undefined> {
    const projectsDir = path.join(this.#opts.dataDir, "projects");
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

  /** 会话目录定位（ui-state 等宿主侧会话文件读写用）：在册取 entry.directory，历史会话扫盘 */
  async resolveSessionDir(id: string): Promise<string | undefined> {
    return this.get(id)?.directory ?? (await this.#findSessionDir(id));
  }

  /** 会话工作目录（workspace 文件读取的围栏根，R190）：在册取 entry.cwd，历史读账本首行 header。
   *  找不到 / 账本首行读不了 / cwd 形状非法 = undefined（由调用方回 404；R191 自审：
   *  非字符串会让 path.resolve 抛 500，相对/空路径会把围栏根错设成 server 进程 cwd）。 */
  async sessionCwd(id: string): Promise<string | undefined> {
    const entry = this.#entries.get(id);
    if (entry !== undefined) return entry.cwd;
    const dir = await this.#findSessionDir(id);
    if (dir === undefined) return undefined;
    try {
      const header = await readSessionHeader(path.join(dir, SESSION_LOG_FILE));
      const cwd: unknown = header.cwd;
      if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return undefined;
      return cwd;
    } catch {
      return undefined;
    }
  }

  // ── 子代理宿主缝（M5 批 1，subagent.md §7.1）──────────────────────────

  /** 子代理系统提示（§7.3 spawn preamble，key=subagent/preamble）：被派发的身份、永不问、
   *  报告纪律、cwd 规则。role（工种正文）由宿主另行写入 key=subagent/role。
   *  自动送达句取 dsh（continuation-messages.ts:83-96 withResultDeliveryGuidance 原句口径，
   *  2026-12-05 审查补缺口；relay 分支裁去——我们没有子→父消息通道） */
  static readonly CHILD_PREAMBLE = [
    "You are a subagent spawned by another session (the parent).",
    "- You cannot spawn further subagents; the subagent tools are not available to you.",
    "- You cannot interact with the user: there is no question tool — write missing facts and limitations into your final report instead.",
    "- Approval follows the parent's permission mode: in full-access mode tools are allowed as the parent allows them; otherwise anything outside your granted snapshot is auto-denied (do not retry it) — route the blocker into your final report.",
    "- Your final answer is delivered automatically to the parent; the parent does not receive your full transcript, tool output, or reasoning — include the result and relevant evidence in that answer.",
    "- Work inside your working directory; use paths relative to it.",
    "- Finish with a clear final report as your last assistant message.",
  ].join("\n");

  /** 宿主管理缝 pluginAdmin（M7 / D-105 决定 2+3）：插件管理件（plugin-manager）的唯一
   *  能力通道——操作逻辑一份住宿主，REST（/api/plugins*）与本缝两调用方共用同一实现
   *  （user-actions 方法论：一操作两调用者，不养两份）。自保护由 OFFICIAL_PLUGIN_IDS
   *  承担（回执 [protected]）；回执码表住 protocol（PLUGIN_NEXT_STEP 静态映射）。 */
  #pluginAdminDefinition(): ServiceDefinition<PluginAdminService> {
    const registry = this;
    return {
      name: "pluginAdmin",
      async start() {
        const service: PluginAdminService = {
          async snapshot() {
            const snap = await registry.pluginSnapshot();
            return { plugins: snap.plugins, warnings: snap.warnings };
          },
          async installFromDirectory(sourceDir) {
            return registry.installPluginFromDirectory(sourceDir);
          },
          async installFromNpm(name, version) {
            return registry.installPluginFromNpm(name, version);
          },
          async restoreDefaults() {
            return registry.restoreDefaultPlugins();
          },
          async setEnabled(id, enabled) {
            if (OFFICIAL_PLUGIN_IDS.has(id)) {
              return {
                id,
                application: "failed",
                reason: `[protected] ${PLUGIN_ACTION_FAILURE.protected}`,
              };
            }
            const ok = await registry.setPluginEnabled(id, enabled);
            if (!ok) {
              return {
                id,
                application: "failed",
                reason: `[not-found] ${PLUGIN_ACTION_FAILURE.notFound}`,
              };
            }
            return { id, application: "applied", nextStep: PLUGIN_NEXT_STEP.appliedChange };
          },
          async removePlugin(id) {
            const result = await registry.removePlugin(id);
            if (result === "official") {
              return {
                id,
                application: "failed",
                reason: `[protected] ${PLUGIN_ACTION_FAILURE.protected}`,
              };
            }
            if (result === "missing") {
              return {
                id,
                application: "failed",
                reason: `[not-found] ${PLUGIN_ACTION_FAILURE.notFound}`,
              };
            }
            return { id, application: "applied", nextStep: PLUGIN_NEXT_STEP.removed };
          },
          async releasePreview(id) {
            return registry.releasePreview(id);
          },
          async release(id, expected) {
            const outcome = await registry.releasePlugin(id, expected);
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
  }

  /** 宿主能力缝 agentHost：子代理插件的唯一装配通道。建子会话目录/账本（subagents/<runId>/
   *  一目录一会话）、装配同一官方 preset（settings.plugins 过滤；不装 plugin-subagent(-tools)
   *  = 深度 1 的结构锁）、审批「永不问」+ 不挂 interaction 槽、工具注册面白名单（被剔工具
   *  强行调用报 unknown tool——执行侧强制）、跑子 loop、维护活动快照。第三方宿主同权实现。 */
  #agentHostDefinition(parent: {
    id: string;
    directory: string;
  }): ServiceDefinition<AgentHostService> {
    // 外圈模块解析上下文（D-112 批 2）：agentHost 服务与子 handle 都是嵌套字面量——
    // 方法体内的 this 即 registry，闭包捕获给两层字面量里的 run()/bannerOf 用
    const outerPluginRoot = this.#pluginRoot;
    const outerModuleCache = this.#outerModules;
    const registry = this;
    return {
      name: "agentHost",
      async start() {
        const service: AgentHostService = {
          async create(input) {
            const parentEntry = registry.get(parent.id);
            if (parentEntry === undefined) {
              throw new Error("parent session is not mounted");
            }
            // 父会话级允许快照（§8）：父账本里仍生效的 scope:"session" 允许（扣除 revoked）
            // 在此刻种入子账本——子账本单看即可重建「它被授予过什么」（source:"delegation"）。
            // 快照点 = 本 activation 起点（直接启动路径即派发时刻；排队项沿用派发时快照）
            const allowance = sessionAllowance(parentEntry.ctx.get("session").events());
            const directory = path.join(parent.directory, "subagents", input.runId);
            const subagent = {
              name: input.name,
              agent: input.agent,
              model: `${input.model?.provider ?? ""}/${input.model?.id ?? ""}`,
              depth: 1 as const,
              ...(input.skills !== undefined ? { skills: [...input.skills] } : {}),
            };
            const childHeader: import("@henira/protocol").SessionHeader = {
              version: 1,
              id: input.runId,
              createdAt: Date.now(),
              cwd: input.cwd,
              parentSession: parent.id,
              parentToolCallId: input.parentToolCallId,
              subagent,
            };
            // fork 子代理（§5.2/§7.3）：先把父账本最后一个 turn/end 之前的前缀写成子账本；
            // 重启后 send_message 续聊时子账本已存在 = 恢复（不重复前导）
            const isFork = input.forkAtSeq !== undefined;
            if (isFork) {
              await seedForkLedger({
                targetDir: directory,
                header: childHeader,
                sourceEvents: parentEntry.ctx.get("session").events(),
                atSeq: input.forkAtSeq,
              });
            }
            const hasLedger =
              isFork ||
              (await fs
                .stat(path.join(directory, SESSION_LOG_FILE))
                .then((stat) => stat.size > 0)
                .catch(() => false));
            // 续聊 / fork = activation 重快照（§8）：先清空子账本旧会话允许再种当前允许；
            // 父已无允许也要落 revoked（新策略胜旧快照）
            const delegation =
              allowance.rules.length > 0 || allowance.tools.size > 0 || hasLedger
                ? {
                    rules: allowance.rules,
                    tools: [...allowance.tools],
                    ...(hasLedger ? { resnapshot: true } : {}),
                  }
                : undefined;
            const entry = await registry.#mount({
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
            registry.#children.set(input.runId, { entry, parentSessionId: parent.id });

            const childSession = entry.ctx.get("session");
            if (hasLedger) {
              // 装载前置账本补投影（#mount 不走 onAppend——恢复 / fork 同款补账）
              for (const event of childSession.events()) entry.projection.ingest(event);
              entry.projection.finalizeHangingCompactions();
              await registry.#restoreContext(entry);
            }
            // spawn 前导（§7.3）：system/message preamble + role（工种正文非空才写）。
            // turn 锚用 "spawn"——首个 activation 的 turn 由 loop 自己开。恢复（续聊）不重写
            if (isFork || !hasLedger) {
              await childSession.append({
                type: "system/message",
                data: {
                  turn: "spawn",
                  step: 0,
                  content: SessionRegistry.CHILD_PREAMBLE,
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

            // 活动快照（list_agents.activity 数据源）：子总线 step/start·end + 工具事件维护。
            // 「新模型请求或工具调用结束」= step 边界（请求前）+ 工具起止
            const activity = {
              lastProgressAt: Date.now(),
              runningTools: new Map<string, { since: number }>(),
            };
            const markProgress = (): void => {
              activity.lastProgressAt = Date.now();
            };
            entry.ctx.events.on("step/start", markProgress);
            entry.ctx.events.on("step/end", markProgress);
            entry.ctx.events.on("loop/event", (payload: unknown) => {
              const event = payload as LoopEvent;
              if (event.type === "tool-started") {
                activity.runningTools.set(event.callId, { since: Date.now() });
                markProgress();
              } else if (event.type === "tool-finished") {
                activity.runningTools.delete(event.callId);
                markProgress();
              }
            });

            // 单 activation 执行缝：run 期间 abort controller 可被 interrupt 打断；
            // 结算从本 activation 的事件切片提取（宿主与插件共用一份提取实现）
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
                  const stream = entry.ctx.get("loop").run(prompt, activation.signal, {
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
                    void event; // 子事件已落账本 + 进子投影；宿主不消费
                  }
                } finally {
                  controller = undefined;
                }
                // childSettlementFromEvents 动态取（D-112 批 2 外圈盘上化——subagent 包
                // 从盘上/workspace 解析；宿主结算投影的非工厂导出）
                const subagentMod = await importOuterModule(
                  "plugin-subagent",
                  outerPluginRoot,
                  outerModuleCache,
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
                // 插话进子 loop（step 边界进场）；批 2 send_message 工具消费同一路径。
                // 只在 activation 真正在跑时插话——loop 空闲时 send 会直接开新回合，没有
                // run() 收结算（账外回合）；这个窗口里让调用方重试（已结算 → 续聊重装配）
                const loop = entry.ctx.get("loop");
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
              activity(): import("@henira/protocol").SubagentActivity {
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
                await entry.harness.dispose().catch(() => {});
                registry.#children.delete(input.runId);
              },
            };
            return handle;
          },
        };
        return service;
      },
    };
  }

  /** 在订子会话（REST snapshot/rows 的活态源） */
  childEntry(runId: string): SessionEntry | undefined {
    return this.#children.get(runId)?.entry;
  }

  /** 子会话账本读取（历史 / 未在订兜底）：父目录下 subagents/<runId>/，与顶层 ledgerEvents
   *  同构；找不到 / 读不了返回 undefined */
  async childLedgerEvents(
    parentSessionId: string,
    runId: string,
  ): Promise<SessionEvent[] | undefined> {
    const parentDir =
      this.get(parentSessionId)?.directory ?? (await this.#findSessionDir(parentSessionId));
    if (parentDir === undefined) return undefined;
    const file = path.join(parentDir, "subagents", runId, SESSION_LOG_FILE);
    try {
      const lines = (await fs.readFile(file, "utf8")).split("\n").filter((l) => l.trim() !== "");
      return lines.slice(1).map((line) => JSON.parse(line) as SessionEvent);
    } catch {
      return undefined;
    }
  }

  /** 子账本定位（有界扫描，与顶层 ledgerEvents 的嵌套兜底同形）——commands 键解析用
   *  （interfaces #35）：只在「顶层与 #children 都未中」时才走，正常路径零成本。返回
   *  全部持有此 runId 的父会话 id（= 账本路径里的父目录名——活体实锚：旧子账本 header 无
   *  parentSession 字段，路径是新旧账本都成立的钥匙）。**收集全部而非首个**：fork 会把
   *  同 runId 子账本复制到新父（interfaces #11）——取首个 = readdir 顺序决定结果，不确定 */
  async #findChildLedgerParents(id: string): Promise<string[]> {
    const projectsDir = path.join(this.#opts.dataDir, "projects");
    let keys: string[] = [];
    try {
      keys = await fs.readdir(projectsDir);
    } catch {
      return [];
    }
    const parents: string[] = [];
    for (const key of keys) {
      const sessionsDir = path.join(projectsDir, key, "sessions");
      let dirs: string[] = [];
      try {
        dirs = await fs.readdir(sessionsDir);
      } catch {
        continue;
      }
      for (const parent of dirs) {
        const file = path.join(sessionsDir, parent, "subagents", id, SESSION_LOG_FILE);
        try {
          const stat = await fs.stat(file);
          if (stat.size > 0 && !parents.includes(parent)) parents.push(parent);
        } catch {
          // 该父目录无此子账本——继续扫
        }
      }
    }
    return parents;
  }

  /** 命令面装配解析（commands.md §4 七次修订 + 同日整体审查补两刀 / interfaces #35）：
   *  ① 父 hint 优先——客户端把父 id 经 `?subagent=<runId>` 捎上时，先验「该父名下确有此子
   *  账本」（stat 一次）再取父装配：fork 复制同 runId 到多父时各是各，歧义从请求形状上消失；
   *  ② 通用链：顶层在册 → 子会话在订 → 子账本路径找父，同 runId 多父时**已挂载者赢、多个
   *  已挂载取最近装配**（createdAt 最新；命令表用户级同源，分歧只在技能区 cwd）。命令源 =
   *  用户级插件包目录（装配无关、表同源），键解析只为路由——**不走 attach**（子 id 误挂
   *  顶层 = 结构性污染）；无任何在册装配 → undefined（REST 直读兜底 / 空表，P1-1 口径不变） */
  async entryForCommands(
    id: string,
    opts?: { parentHint?: string },
  ): Promise<SessionEntry | undefined> {
    const direct = this.get(id) ?? this.childEntry(id);
    if (direct !== undefined) return direct;
    if (opts?.parentHint !== undefined) {
      const hinted = this.get(opts.parentHint);
      if (hinted !== undefined) {
        const file = path.join(hinted.directory, "subagents", id, SESSION_LOG_FILE);
        try {
          if ((await fs.stat(file)).size > 0) return hinted; // hint 命中：各是各，不扫盘
        } catch {
          // hint 名下无此子账本（传错 / 非子 id）→ 落通用链
        }
      }
    }
    const candidateParents = await this.#findChildLedgerParents(id);
    const mounted = candidateParents
      .map((parent) => this.get(parent))
      .filter((entry): entry is SessionEntry => entry !== undefined);
    if (mounted.length === 0) return undefined;
    return mounted.reduce((newest, entry) => (entry.createdAt > newest.createdAt ? entry : newest));
  }

  /** 新会话上线：向全部在订者推快照帧（新会话投影尚空——快照即"已出现"信号）；
   *  列表事实同步变（busy 可从 false 翻 true / 新行上屏）→ 全局 sessions.changed（R176） */
  #announce(entry: SessionEntry): void {
    this.#opts.fanout.deliverSnapshot(entry.id, this.snapshotOf(entry));
    this.#opts.fanout.sessionsChanged();
  }

  /** 轮尾分叉（E4；session.md §6 引擎语义已定稿）：按账本 seq 前缀复制出新会话。走
   *  forkSession（目录复制 + parentSession + 半回合补写 turn/end{forked}）后子锁即刻
   *  释放、交标准装配（#mount 与 create/attach 同所有权），最后 announce 上线。返回子 id。 */
  async fork(id: string, atSeq?: number): Promise<string | undefined> {
    const source = this.get(id) ?? (await this.attach(id));
    if (source === undefined) return undefined;
    const events = await this.ledgerEvents(id);
    if (events === undefined) return undefined;
    const header = source.ctx.get("session").header();
    const store = await forkSession({
      sourceDir: source.directory,
      sourceHeader: header,
      sourceEvents: events,
      atSeq,
    });
    const childId = store.header.id;
    const directory = store.directory;
    await store.close();
    const child = await this.#mount({ id: childId, cwd: header.cwd, directory, source: "fork" });
    // 投影补账（#attach 同款）：装配后的装载不走 onAppend——从账本重放补前缀行
    const childEvents = await this.ledgerEvents(childId);
    if (childEvents !== undefined) {
      for (const event of childEvents) child.projection.ingest(event);
      // 悬挂压缩收口（#attach 同款）：切点落在压缩中途时，前缀里的 running 行显示「已中断」
      child.projection.finalizeHangingCompactions();
    }
    // 余量恢复（compaction.md §4.11）：fork 走 #mount 不走 #attach——不补这次调用的话
    // 子会话的余量圆环要等下一句请求才出现（2026-11-27 活体验收缺口①）
    await this.#restoreContext(child);
    this.#entries.set(childId, child);
    this.#announce(child);
    return childId;
  }
}

/** 宿主装饰组合：session 槽位由本定义占据，append 旁路喂投影器（引擎零改动） */
function observedSession(
  real: ServiceDefinition<SessionHandle>,
  onAppend: (event: SessionEvent) => void,
): ServiceDefinition<SessionHandle> {
  return {
    name: "session",
    async start(ctx) {
      const handle = await real.start(ctx);
      if (handle === undefined || handle === null) {
        throw new Error("session plugin returned no handle");
      }
      const observed: SessionHandle = {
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
      return observed;
    },
    async stop(svc) {
      await real.stop?.(svc); // 文件锁与句柄照常释放
    },
  };
}

/** 本包版本（server.json / connected 帧）；读不到 = 0.0.0 */
export function serverVersion(): string {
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
