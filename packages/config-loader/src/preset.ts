// 官方默认预设（出厂清单，D-016）：无 config 文件时的装配来源。
// M2 = 引擎 5 条 id-only（definition 由宿主 / examples 在装配时注入运行参数——会话目录
// 每会话不同，静态清单无法携带）；M3 起清单条目可带 definition（interfaces.md config-loader
// 段定稿形状）——宿主 / cli 经 loadConfig 读出后喂 createHarness（D-016① 加法）。
// 想基于默认改 = import 后 spread（D-022：TS 表达式即补丁）。

import type { ServiceDefinition } from "@henira/kernel";

export interface PluginEntry {
  id: string;
  /** 引擎插件装配物；纯内容包条目省略（不占槽位，由读者扫目录） */
  definition?: ServiceDefinition<unknown>;
  options?: Record<string, unknown>;
}

export const defaultPreset: PluginEntry[] = [
  { id: "plugin-session" },
  { id: "plugin-llm" },
  { id: "plugin-tools" },
  { id: "plugin-approval" },
  { id: "plugin-loop" },
  // fs / shell 能力族（D-065，批 B）：服务件 + 工具件——可停用（停 fs 服务 → 工具件全体
  // 缺席 + 告警，D-049 装配层预检）；官方 npm 包无盘上目录，不可卸载天然成立
  { id: "plugin-fs" },
  { id: "plugin-fs-tools" },
  { id: "plugin-fs-search" },
  { id: "plugin-shell" },
  { id: "plugin-shell-tools" },
  // web 能力族（D-096）：搜索 / 抓取——服务件（内置 http 抓取 provider 作缺省）+
  // 工具件 + 两搜索 provider；工具只读免问（D-039 默认放行层），全部可停用
  { id: "plugin-web" },
  { id: "plugin-web-tools" },
  { id: "plugin-web-search-deepseek" },
  { id: "plugin-web-search-tavily" },
  // 熔断件（D-058 / D-065）：无名行为件——死循环兜底，v0.1.0 默认装配
  { id: "plugin-breaker" },
  // 提问件（R184）：ask_user 工具——模型执行中向用户要信息；可停用（settings.plugins），
  // 官方 npm 包无盘上目录不可卸载
  { id: "plugin-ask-user" },
  // 压缩件（compaction.md）：压力触发 + 摘要替换；外圈可停用（计量与封顶住 loop，
  // 停用后余量/封顶照常成立）
  { id: "plugin-compaction" },
  // MCP 读者（D-064，C5）：外圈官方件——可停用（settings.plugins["plugin-mcp"].enabled:false），
  // 不可卸载（官方 npm 包无盘上目录，卸载端点天然 404）；无 mcp 槽位时零开销
  { id: "plugin-mcp" },
  // 子代理族（M5 批 1，subagent.md §14）：服务件（subagents 槽：工种/派发/结算/恢复）+
  // 工具件（父 harness 四工具）。子 harness 不装本族（深度 1 结构锁）；agentHost 槽由
  // 宿主提供（server / SDK runtime）。两者可停用（外圈官方件同规）
  { id: "plugin-subagent" },
  { id: "plugin-subagent-tools" },
  // 任务清单（D-099 / todo.md）：模型自维护执行清单——todo_write 全量重写落账本
  // todo/* 事件；外圈可停用（停用后带 todo/* 事件的账本照常打开，I-11）
  { id: "plugin-todo" },
  // 长时目标（D-099 / goal.md v1.1）：自动续跑 / 终局判定 / 预算熔断——goal/change 全量
  // 快照落账本；外圈可停用（停用后带 goal/change 事件的账本照常打开，I-11；armed 易失
  // 点火位不落账——重启不复活，点火权归人类）。inject loop：无 loop 提供者不装载（D-049）
  { id: "plugin-goal" },
  // 技能读者件（M6 / skills.md v1.1）：五级来源发现 + 目录注入 + skill 工具按需加载；
  // 外圈可停用（停用后带 skills/catalog 块的账本照常打开；工具缺席目录不发，注入判据同关）
  { id: "plugin-skills" },
  // 命令读者件（M6 / commands.md v1.1 / D-102）：commands/ 槽发现 + expand + builtin
  // /plugin；外圈可停用（停用后输入框命令菜单回「无匹配」，/compact 特判不受影响）
  { id: "plugin-commands" },
  // 钩子读者件（M6 / hooks.md v1.2）：hooks/ 槽发现 + 七缝接线（生态事件 → 本仓缝）；
  // 外圈可停用（停用后带 hook/* 事件的账本照常打开，I-11 同款——session 包注册为基础事件）
  { id: "plugin-hooks" },
  // 插件管理件（M7 / D-105 决定 2）：会话内受控管理工具面——能力住宿主 pluginAdmin 缝，
  // 本件只做工具面；子 harness 不装配（#baseDefinitions child 排除，子代理不管理插件）。
  // 内圈保护（不可停用/卸载/换版，先例=内圈五件）；目录件同 id 拒装由 OFFICIAL_PRESET_IDS
  // 保留字自动覆盖（discovery 派生自本清单）
  { id: "plugin-manager" },
  // 会话附件（D-108 / attachment.md）：attachments 槽——`attachments/` 唯一写者
  // （admit / confirm / discard / resolve），引用寄宿 user/message（session.md §2.2）；
  // 外圈可停用（停用后上传端点 404，带附件引用的历史账本照常打开——句柄文本注入
  // 不依赖本件）；子 harness 不装配（子会话附件 §5 范围外，v1 主会话先行）
  { id: "plugin-attachments" },
];

/** 内圈六件（D-112 壳核心第一层）：不可停用 / 卸载 / 整包替换——它们是承载「换」的
 *  机器本身（session / tools / llm / approval / loop / plugin-manager 管理件自保护）。
 *  单一真源住本文件：server / SDK 两宿主与恢复默认外圈派生同读此清单，禁各表漂移。 */
export const INNER_PRESET_IDS: ReadonlySet<string> = new Set([
  "plugin-session",
  "plugin-tools",
  "plugin-llm",
  "plugin-approval",
  "plugin-loop",
  "plugin-manager",
]);

/** 外圈 21 件（defaultPreset 减内圈，D-112 第二来源主体）：npm 可卸可装回（恢复默认 =
 *  对本集合逐件 npm 装缺件；npm 包名 = `@henira/<id>`，剥 scope 即 id） */
export const OUTER_PRESET_IDS: ReadonlySet<string> = new Set(
  defaultPreset.map((entry) => entry.id).filter((id) => !INNER_PRESET_IDS.has(id)),
);

/** 界面件 9 件（D-112 壳核心第三层）：web-ui/ui-* 界面包——不进管理页、显示锁定、
 *  npm 名与盘上 id 一样是保留字（安装口拒装；dsh HIDDEN_BUNDLES 同构）。宿主随包
 *  出厂（packages/web + plugins/ui-*），住址不走 plugins/——装同 id 影子包只添乱。 */
export const INTERFACE_PRESET_IDS: ReadonlySet<string> = new Set([
  "web-ui",
  "ui-foundation",
  "ui-settings",
  "ui-shell",
  "ui-sidebar",
  "ui-composer",
  "ui-conversation",
  "ui-approval",
  "ui-attachment",
]);

/** 壳核心保留字全集（D-112 批 2 缩壳后的安装口 officialIds）：内圈 6 + 界面件 9。
 *  外圈官方 id **不再保留**——npm 装 @henira/<外圈 id> = 换装（一盘一份），装卸自由。
 *  宿主安装口（server / sdk）统一传本集合；工具盖等仍需官方全集的消费者用
 *  ALL_PRESET_IDS（批 3 复审定案：保留全集——外圈 npm 化后官方工具仍是工具盖可盖
 *  目标，M8 槽级补丁不受替换机器退役影响）。 */
export const CORE_RESERVED_IDS: ReadonlySet<string> = new Set([
  ...INNER_PRESET_IDS,
  ...INTERFACE_PRESET_IDS,
]);

/** defaultPreset 全集 id（27，装配条目原样派生）——工具盖 officialIds 等仍认官方
 *  全集的消费者用；保留字判据见 CORE_RESERVED_IDS（缩壳后语义） */
export const ALL_PRESET_IDS: ReadonlySet<string> = new Set(defaultPreset.map((entry) => entry.id));

/** 宿主耦合外圈件（D-112 批 2）：外圈 21 中工厂需要会话装配参的 4 件——mcp（servers/
 *  spawnEnv）/hooks（feeds/spawnEnv）/subagent（sources/parentTools/promptOptions）/
 *  goal（promptOptions）。它们的 npm 包**不带** henira.engine 段（无参直构会失参）——
 *  盘上形状是 content 件，引擎实现由宿主分派层 import 盘上包工厂带参构建。两宿主对
 *  这 4 件补确认门（D-111 同构：confirmedVersion !== version = awaiting-confirm——
 *  npm 来源不写免卡特例，D-112 决定⑨）与读面 forms 的 engine 标记。 */
export const HOST_COUPLED_OUTER_IDS: ReadonlySet<string> = new Set([
  "plugin-mcp",
  "plugin-hooks",
  "plugin-subagent",
  "plugin-goal",
]);

/** 官方随包技能目录清单（D-026）：随包根由 plugin-skills 包内自解析（包相对 skills/），
 *  本清单留给宿主侧消费者（UI 列表等）；技能发现不读它 */
export const bundledSkillDirs: string[] = [];
