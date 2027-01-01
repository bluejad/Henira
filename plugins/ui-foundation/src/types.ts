// 插件 UI 宿主门面的类型真源（interfaces.md 插件 UI 门面段——D-028：不属于 SlotMap、不是
// 引擎协议；只存在于 web 系宿主）。web 宿主实现之；UI 模块（本包 module）消费之。
// M3 实装子集 + M4 占位语义逐条标注见 interfaces.md。

import type { Disposable } from "@henira/kernel";
import type {
  AdmittedAttachment,
  ApprovalRow,
  CommandInfo,
  Decision,
  DirBrowse,
  GoalActionResult,
  GoalEditPatch,
  PermissionMode,
  PermissionProjectsView,
  PermissionProjectView,
  PermissionRule,
  PermissionRulesView,
  PermissionSnapshot,
  PreviewKind,
  PreviewOpenMode,
  PreviewOpenSettings,
  PromptReceipt,
  QuestionAnswer,
  QuestionRow,
  ReasoningCapability,
  ReasoningEffort,
  ReasoningOption,
  RegisteredDir,
  Row,
  RowsPage,
  ServerFrame,
  SessionAttachment,
  SessionSnapshot,
  SessionState,
  SessionSummary,
  SessionUiState,
  SkillSummary,
  SubagentInfo,
  TokenUsage,
  ToolRow,
  WorkspaceFileContent,
} from "@henira/protocol";
import type { ReactNode } from "react";
import type { ConfirmDialogPart } from "./confirm-dialog.js";
import type { CopyButtonPart } from "./copy-button.js";
import type { DiffRowsViewPart } from "./diff.js";
import type { SelectPart } from "./dropdown.js";
import type { ReplyFencePart } from "./reply-fence.js";
import type { DisclosureRowPart, ToolRowPart } from "./row-chrome.js";
import type { StatusGlyphPart } from "./subagent-shared.js";

/** 插件数据区占用（管理面；GET /api/plugins/:id/data）——旧宿主无此能力 */
export interface PluginDataUsage {
  exists: boolean;
  files: number;
  bytes: number;
  /** 条目超过扫描上限（数字是下界） */
  truncated?: boolean;
}

/** 件消费的 client 最小结构面（@henira/sdk 门面的结构子集——插件不依赖宿主包，结构化声明） */
export interface HeniraClientLike {
  createSession(opts?: { cwd?: string }): Promise<SessionSummary>;
  listSessions(): Promise<SessionSummary[]>;
  /** opts = 模型/思考/权限按次覆盖（每次提问绑定；缺省回落全局默认）+ steer=true 忙时插话入队
   *  + modelText（commands 三次修订）：text = 展示原文（账本 user 行渲染），modelText = 模型面
   *  合成文本（derive 组装优先；缺席 = text 同用于两面） */
  prompt(
    sessionId: string,
    text: string,
    opts?: {
      steer?: boolean;
      modelText?: string;
      modelId?: string;
      reasoningEffort?: ReasoningEffort;
      permissionMode?: PermissionMode;
      /** 附件引用（D-108：confirm 后的列表——uploadAttachment 产物原样回传） */
      attachments?: { path: string; name?: string; mime?: string }[];
    },
  ): Promise<PromptReceipt>;
  /** 附件上传（D-108，可选——宿主缺方法 = 上传入口禁用）；folder 模式 part name = 相对路径；
   *  onProgress = 上传进度回调（0–1） */
  uploadAttachment?(
    sessionId: string,
    input:
      | { kind: "file"; file: File }
      | { kind: "folder"; name: string; entries: { relPath: string; file: File }[] },
    onProgress?: (fraction: number) => void,
  ): Promise<AdmittedAttachment>;
  /** 草稿附件删除（可选；已发送 409 → reject 带 code=ATTACHMENT_SENT） */
  deleteAttachment?(sessionId: string, id: string): Promise<boolean>;
  /** 附件内容直链（可选；<img> 缩略图 src 用——token 走查询串，服务端 ?token= 位回环三件套既有） */
  attachmentContentUrl?(sessionId: string, id: string): string;
  steer(sessionId: string, entryId: string): Promise<boolean>;
  /** 立即发送（抢占式：停止当前回合并以该条开新回合；可选——旧嵌入方缺省时面板立即发送钮禁用） */
  promoteQueueEntry?(sessionId: string, entryId: string): Promise<boolean>;
  /** 删除排队条目（排队卡行级操作；可选——旧嵌入方缺省时面板删除钮禁用） */
  removeQueueEntry?(sessionId: string, entryId: string): Promise<boolean>;
  /** 恢复中断冻结的队列冲刷（可选——旧嵌入方缺省时「继续发送」钮禁用） */
  resumeQueue?(sessionId: string): Promise<boolean>;
  interrupt(sessionId: string): Promise<void>;
  /** 手动压缩（可选，compaction.md §4.10）：说明可空（≤2000 码点）；四态回执 */
  compact?(
    sessionId: string,
    instructions?: string,
  ): Promise<{ state: "accepted" | "queued" | "skipped" | "rejected"; reason?: string }>;
  /** 命令 + 技能两区（可选，commands.md §4 / D-102）：composer 菜单数据源。旧宿主缺席 =
   *  菜单不渲染、`/xxx` 照常当消息发（两区独立降级不存在——一次拉取两区一体） */
  commands?(
    sessionId: string,
    opts?: { parentHint?: string },
  ): Promise<{
    commands: CommandInfo[];
    skills: SkillSummary[];
    /** 直读兜底残表（commands.md §4 七次修订）：技能区待会话装配后补齐——客户端不得当
     *  完整快照缓存死（command-face 下次 ensure 重拉） */
    partial?: boolean;
  }>;
  /** 命令展开（可选，commands.md §4 展开通路）：未知 / action → 404（调用方按未命中当消息发）；
   *  旧宿主缺席 = prompt 命令提交按消息发 */
  expandCommand?(sessionId: string, name: string, args?: string): Promise<{ text: string }>;
  /** 长时目标 UI 操作（可选，goal 批；v2.0 回执 GoalActionResult）：edit（改文本 / maxRounds
   *  patch）/ pause / resume / clear——撤目标是人类意志（模型无 clear 工具）；失败带 code +
   *  error，GoalDock 面板内联展示；宿主缺方法 = 条上动作钮禁用 */
  goalEdit?(sessionId: string, patch: GoalEditPatch): Promise<GoalActionResult>;
  goalPause?(sessionId: string): Promise<GoalActionResult>;
  goalResume?(sessionId: string): Promise<GoalActionResult>;
  goalClear?(sessionId: string): Promise<GoalActionResult>;
  /** 轮尾分叉（可选，E4）：按账本 seq 前缀复制出新会话，返回子会话 id；宿主缺方法 = 轮尾 fork 钮不渲染 */
  fork?(sessionId: string, atSeq?: number): Promise<string>;
  /** scope:'session'/'project' = 允许范围（E6/R198：decided{scope,rule} 落账 → 同命令免 ask）；
   *  feedback（D-087）= 拒绝说明，仅 decision:"rejected" 时有效 */
  settleApproval(
    sessionId: string,
    requestId: string,
    decision: Decision,
    scope?: "session" | "project",
    feedback?: string,
  ): Promise<boolean>;
  /** 权限规则快照（可选，R198——旧宿主缺省时权限菜单不显示允许区） */
  sessionPermissions?(sessionId: string): Promise<PermissionSnapshot>;
  /** 撤销本会话允许（可选，R198/R199；回合之外也可；opts 缺省 = 清空） */
  revokeSessionApprovals?(
    sessionId: string,
    opts?: { tool?: string; rule?: PermissionRule },
  ): Promise<void>;
  /** 项目清单（可选，R199——旧宿主缺省时设置页隐藏规则管理区） */
  permissionProjects?(sessionId?: string): Promise<PermissionProjectsView>;
  /** 单项目规则文件视图（可选，R199） */
  projectPermissions?(id: string): Promise<PermissionProjectView>;
  /** 删除项目规则（可选，R199；返回删除条数） */
  removeProjectPermissionRule?(id: string, rule: PermissionRule): Promise<number>;
  /** 全局规则文件视图（可选，R199） */
  globalPermissions?(): Promise<PermissionRulesView>;
  /** 删除全局规则（可选，R199；返回删除条数） */
  removeGlobalPermissionRule?(rule: PermissionRule): Promise<number>;
  /** 提问收答（可选，R184）：answers 逐题或 {cancelled:true}；宿主缺方法 = 提问卡提交禁用
   *  （旧嵌入方） */
  settleQuestion?(
    sessionId: string,
    requestId: string,
    answer: readonly QuestionAnswer[] | { cancelled: true },
  ): Promise<boolean>;
  events(): AsyncIterable<ServerFrame>;
  /** 界面资产清单（D-059：已装语言包/主题包） */
  listUiAssets(): Promise<UiAssets>;
  /** 设置读（可选——结构同形 sdk SettingsData；凭据永不出现，D-030） */
  getSettings?(): Promise<{
    version: 1;
    model?: string;
    /** 新会话默认权限模式（D-080） */
    permissionMode?: PermissionMode;
    ui?: { theme?: string; locale?: string; preview?: PreviewOpenSettings };
  }>;
  /** 设置写（可选——输入卡模型选择器/外观页/权限页消费；程序写面） */
  putSettings?(patch: {
    model?: string;
    permissionMode?: PermissionMode;
    ui?: { theme?: string; locale?: string; preview?: PreviewOpenSettings };
  }): Promise<{ version: 1 }>;
  /** 模型目录（可选——key+baseUrl 齐备的厂商才出现；条目带显示名/徽章位，模型目录收敛批） */
  listModels?(): Promise<{ providers: ModelCatalog }>;
  /** 服务商密钥写（可选——设置弹窗·模型管理页消费；D-030：只进 credentials.json，永不回读） */
  putCredential?(provider: string, key: string): Promise<void>;
  /** 模型管理分组（可选——连接态/显隐开关/上下文窗；宿主缺方法 = 管理分组不渲染，留默认模型页） */
  listProviders?(): Promise<{
    providers: Array<{
      id: string;
      name?: string;
      baseUrl?: string;
      reasoning?: ReasoningCapability;
      connected: boolean;
      models: Array<{ id: string; name?: string; contextWindow?: number; enabled: boolean }>;
    }>;
  }>;
  /** 厂商选择页预设全表（可选——快照+缓存字典视图；无密钥） */
  listModelPresets?(): Promise<{
    presets: Record<
      string,
      { name?: string; models: Record<string, { name?: string; contextWindow?: number }> }
    >;
  }>;
  /** 在线刷新模型目录（可选——失败保留快照/缓存现状） */
  refreshModelPresets?(): Promise<{ ok: boolean }>;
  /** 连接已知厂商（可选——key 必填；D-030 只进 credentials.json） */
  connectProvider?(providerId: string, key: string): Promise<void>;
  /** 断开厂商（可选——摘凭据 + models.json 目录条目；幂等） */
  disconnectProvider?(providerId: string): Promise<void>;
  /** 模型显隐开关（可选——开 = 移出 hidden 清单，关 = 加入） */
  setModelEnabled?(providerId: string, model: string, enabled: boolean): Promise<void>;
  /** 自定义 OpenAI 兼容厂商（可选——显式 models 清单 + baseUrl；返回生成 id） */
  putCustomProvider?(input: {
    label?: string;
    baseUrl: string;
    key?: string;
    models: Array<{ model: string; label?: string }>;
  }): Promise<{ id: string }>;
  /** 登记工作目录列表（可选——侧栏目录区消费，data-directory §4；宿主缺方法 = 目录登记交互不渲染） */
  listDirs?(): Promise<RegisteredDir[]>;
  /** 登记工作目录（可选——校验：绝对路径+存在+是目录；非法抛错） */
  addDir?(cwd: string): Promise<RegisteredDir>;
  /** 删登记目录（可选——该 cwd 全部会话+登记条目；盘上工作目录不动；busy 抛错） */
  deleteDir?(id: string): Promise<void>;
  /** 全局目录浏览一层（可选——新增目录弹窗数据源；path 缺省 homedir，__drives__ = 盘符根） */
  browseDirs?(path?: string): Promise<DirBrowse>;
  /** 删单个会话（可选——账本目录整棵；busy 抛错） */
  deleteSession?(id: string): Promise<void>;
  /** 行翻页（可选——长会话历史前插；宿主缺方法 = 不渲染「加载更早」，静态窗口） */
  sessionRows?(sessionId: string, opts?: { before?: number; limit?: number }): Promise<RowsPage>;
  /** 子代理列表 + 容量（可选，M5 批 1；宿主缺方法 = 卡片不显示停止钮 / 子会话视图降级只读拉取） */
  listSubagents?(sessionId: string): Promise<{
    running: number;
    limit: number;
    queued: number;
    queueLimit: number;
    /** 父会话树 usage 累计（M5 批 2） */
    usage?: TokenUsage;
    agents: SubagentInfo[];
  }>;
  /** 子会话快照（可选，M5 批 1：子会话视图初始装载；历史会话走账本重建） */
  readSubagentSnapshot?(sessionId: string, runId: string): Promise<SessionSnapshot>;
  /** 子会话行翻页（可选，M5 批 1） */
  subagentRows?(
    sessionId: string,
    runId: string,
    opts?: { before?: number; limit?: number },
  ): Promise<RowsPage>;
  /** 停止子代理（可选，M5 批 1：= interrupt_agent，stoppedBy=user） */
  interruptSubagent?(sessionId: string, runId: string): Promise<{ ok: boolean }>;
  /** 子代理续聊（可选，M5 批 2：运行中插话 / 已结算恢复新一轮；缺方法 = 子会话不渲染输入框）。
   *  opts.modelText（commands §3 提交 2″ 同款，复用批）：text = 展示原文（子账本 user 行渲染），
   *  modelText = 斜杠命令合成文本（derive 组装优先；缺席 = text 同用于两面） */
  sendSubagentMessage?(
    sessionId: string,
    runId: string,
    text: string,
    opts?: { modelText?: string },
  ): Promise<{ ok: boolean }>;
  /** 会话级改选子会话模型+思考档（可选，§3 条 9 续聊 chrome 批；缺方法 = 子会话座位置灰） */
  selectSubagentModel?(
    sessionId: string,
    runId: string,
    modelId: string,
    effort?: ReasoningEffort,
  ): Promise<{ ok: boolean }>;
  /** 会话级改选子会话权限模式（可选；下一 activation 放行快照宽严，审批永不问不变） */
  selectSubagentPermission?(
    sessionId: string,
    runId: string,
    mode: PermissionMode,
  ): Promise<{ ok: boolean }>;
  /** 手动压缩子会话上下文（可选；四态响应与主会话 compact 同形） */
  compactSubagent?(
    sessionId: string,
    runId: string,
    instructions?: string,
  ): Promise<{ state: "queued" | "accepted" | "skipped" | "rejected"; reason?: string }>;
  /** 插件清单（可选——设置弹窗插件页数据源；批 C：状态 enabled≠loaded + 指纹；C5 起 mcp 槽信息） */
  listPlugins?(): Promise<{
    plugins: Array<{
      id: string;
      version: string;
      /** 已装合法版本（降序；旧服务器缺省 = 不可切版本，只显示当前） */
      versions?: string[];
      name: string;
      /** 来源（R188 起；旧服务器缺省 = 按内核五件 id 表回落判定） */
      source?: "official" | "managed";
      /** 壳核心锁（D-112 批 4 三组分组）：true = 内圈/界面件，不可停用/卸载——分组判定
       *  源随行走（客户端不持 id 集）；旧服务器缺省 = 按 id 回落（见 settings 页 CORE 回落集） */
      locked?: boolean;
      /** 安装来源章（D-112 批 4 来源小标；缺省 = 手工放目录，读面显示「本地」） */
      origin?: "npm" | "ai";
      /** 包根目录（一盘一份 D-112 批 C；更新钮可见性判据——盘上件才可 npm 换装更新，
       *  dev 内置可达行没有盘上目录；旧服务器缺省 = 无更新钮） */
      versionDir?: string;
      description?: string;
      forms: Array<"engine" | "ui" | "content">;
      enabled: boolean;
      state: "loaded" | "disabled" | "failed" | "awaiting-confirm";
      reason?: string;
      mcp?: Array<{
        name: string;
        target: string;
        confirmed: boolean;
        /** 结构字段（2026-12-23 详情页 MCP 区亮 JSON 原文；旧服务器缺省 = 单字段回落） */
        kind?: "stdio" | "remote";
        command?: string;
        args?: string[];
        url?: string;
        /** 包作者一句话描述（2026-12-23 行语法第二行；旧服务器/未写 = 行单行） */
        description?: string;
      }>;
      /** hooks 槽摘要（D-030 明示：event+命令可见；2026-12-22 审查批确认态——未确认不执行） */
      hooks?: Array<{
        event: string;
        matcher?: string;
        type: "shell" | "process";
        command: string;
        statusMessage?: string;
        confirmed: boolean;
      }>;
      /** 行级覆盖声明与状态（M8 / D-106 + D-109 扩 event/core；旧服务器缺省 = 无补丁区） */
      patches?: Array<{
        kind: "tool" | "service" | "event";
        name: string;
        /** event 種类专用：缝类型名（如 "loop/pre-step"） */
        type?: string;
        /** 心脏标记（D-109 决定 5）：目标 ∈ CORE_SLOTS */
        core?: boolean;
        status: "pending" | "applied" | "inert" | "refused" | "failed";
        reason?: string;
      }>;
      /** 本件被覆盖的贡献点（M8 / D-106 官方件侧；旧服务器缺省 = 未被覆盖）。
       *  旧 replaces/replacesCore 字段与 "package" kind（D-109 整包替换）已随 D-112
       *  批 3 退役——镜像形状与协议同步缩 */
      overridden?: Array<{
        byId: string;
        kind: "tool" | "service" | "event";
        name: string;
      }>;
      /** 内容槽清单（2026-12-22 详情页；旧服务器缺省 = 无技能 / 命令段） */
      skills?: Array<{ name: string; description: string }>;
      commands?: Array<{ name: string; description: string }>;
      /** 现场工具清单 + 服务槽（2026-12-22 详情页引擎段；旧服务器缺省 = 小节缺省）。
       *  tools = name+description（2026-12-23 行语法：工具行两行；旧服务器 string[] 兼容） */
      tools?: Array<{ name: string; description?: string }>;
      services?: string[];
      /** UI 段声明（PluginState.ui 直传；旧服务器缺省 = 无界面段）。
       *  slots 元素 = 槽位键 + 可选描述（2026-12-23 行语法；旧服务器 string[] 形状兼容） */
      ui?: {
        entry: string;
        title?: string;
        slots?: Array<{ name: string; description?: string }>;
      };
      /** 界面资产清单（2026-12-23 详情页分段；旧服务器缺省 = 无主题 / 语言段） */
      themes?: Array<{ name: string; description?: string }>;
      locales?: string[];
      /** 词表外目录声明段（2026-12-23；`henira.sections` 直传；旧服务器缺省 = 无自定义段；
       *  标题+描述即全部，目录内容零投影） */
      sections?: Array<{ dir: string; title: string; description?: string }>;
      warnings: string[];
    }>;
    fingerprint: string;
    /** 装配告警（2026-12-21：坏包跳过/撞官方/装载失败上屏；旧服务器缺省 = 无告警区） */
    warnings?: string[];
  }>;
  /** 插件放行退役说明（D-111）：确认入口 = 对话放行卡（plugin_manager install/confirm），
   *  管理面只读展示状态——client 不再携带 confirmPlugin* 三方法 */
  /** 插件启停（可选——官方件拒绝；新会话生效） */
  setPluginEnabled?(id: string, enabled: boolean): Promise<void>;
  /** 卸载插件（可选——删 plugins/<id>；plugins-data 保留；官方件拒绝） */
  removePlugin?(id: string): Promise<void>;
  /** 安装 npm 包（可选——D-112 批 2：设置页「添加插件」表单收 npm 包名（@henira/* 或
   *  第三方名）；GitHub 拉取批 name 扩收 git 地址（github: 简写 / GitHub 网页链接）。
   *  原本地目录表单退役（§2.1 三路之一收紧）。回执权威 application +
   *  nextStep 静态码表，失败也是回执不抛） */
  installPluginFromNpm?(
    name: string,
    version?: string,
  ): Promise<{
    application: "applied" | "awaiting-confirm" | "already-installed" | "failed";
    id?: string;
    version?: string;
    reason?: string;
    /** failed 类因静态码（D-112 批 4；与 reason 的 `[code]` 前缀同文；旧服务器缺省 = 无） */
    failureCode?: string;
    nextStep?: string;
    /** 盖谁清单（M8 / D-106：形如 "tool:web_fetch"；旧服务器缺省 = 无） */
    overrides?: string[];
  }>;
  /** 恢复默认（可选——D-112 决定 4：外圈 21 件 npm 装缺件，在盘不动；旧宿主无此能力） */
  restoreDefaultPlugins?(): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }>;
  /** 更新检查（可选——D-112 批 4 更新徽章数据源：盘上外圈官方件 vs registry latest；
   *  TTL 缓存内回缓存，refresh 穿透；旧宿主无此能力 = 徽章与更新钮缺席） */
  listPluginUpdates?(opts?: { refresh?: boolean }): Promise<{
    updates: Array<{ id: string; version: string; latest: string; updateAvailable: boolean }>;
    failures: Array<{ id: string; reason: string }>;
    checkedAt: string;
  }>;
  /** engines.henira 豁免开关（可选——D-112 批 4 UI 入口：安装失败路「忽略版本检查仍要
   *  安装」写这里；旧宿主无此能力 = 豁免入口缺席） */
  setEngineWaiver?(id: string, waived: boolean): Promise<void>;
  /** 插件数据区占用（可选——D-029：plugins-data/<id>/ 文件数/字节数；旧服务器无此能力） */
  getPluginData?(id: string): Promise<PluginDataUsage>;
  /** 显式删除插件数据区（可选——卸载默认保留，只有这个动作才清；D-029） */
  deletePluginData?(id: string): Promise<void>;
  /** 插件 options 写入（可选——D-096：整对象替换；新会话生效） */
  setPluginOptions?(id: string, options: Record<string, unknown>): Promise<void>;
  /** web 源清单（可选——D-096：搜索源 / 抓取源下拉数据源 + resolved 解析显示值；旧宿主无此能力） */
  getWebSources?(): Promise<{
    configured: { searchProvider: string | null; fetchProvider: string | null };
    resolved: { searchProvider: string | null; fetchProvider: string | null };
    search: { id: string; available: boolean }[];
    fetch: { id: string; available: boolean }[];
  }>;
}

/** 行 store 最小结构面（哑渲染器的数据源：快照整体替换 + 增量；断档不猜纪律在 client） */
export interface RowStoreLike {
  /** 当前会话的行与状态；引用稳定（未变化时返回同一对象——useSyncExternalStore 语义）；
   *  hasOlder/totalRows = 快照窗口字段（长会话翻页依据，老宿主缺省 false） */
  getSession(sessionId: string | null): {
    rows: readonly Row[];
    state: SessionState;
    /** 会话标题（服务端快照派生，缺省 = 尚无用户消息） */
    title?: string;
    hasOlder?: boolean;
    totalRows?: number;
  };
  subscribe(cb: () => void): Disposable;
  /** 会话是否已有已投影数据（宿主可选；缺省按 rows 非空推断——空态首帧不闪） */
  has?(sessionId: string): boolean;
  /** 历史前插（loadOlder）：页行按 rowSeq 过滤+去重后前插；无新行返回 false（可选——宿主缺 = 不翻页） */
  mergeOlderRows?(sessionId: string, page: readonly Row[]): boolean;
  /**
   * 外部会话快照装载（可选，M5 批 1）：子会话视图把 readSubagentSnapshot 的结果灌进 store
   * ——子会话不在顶层列表（无连接快照帧），初始历史经此入口进 store，此后该 runId 的增量
   * 帧照常续播（seq 连续性由快照 seq 保证）。帧形状与连接快照帧同构
   */
  applySnapshot?(frame: { kind: "snapshot"; sessionId: string; snapshot: SessionSnapshot }): void;
}

/** 界面资产（D-059 语言包/主题包清单）——与 sdk/config-loader 的 UiAssets 结构同形（结构化声明，
 *  插件不依赖宿主层包） */
export interface UiAssetLocale {
  pluginId: string;
  version: string;
  lang: string;
  url: string;
}
export interface UiAssetTheme {
  pluginId: string;
  version: string;
  name: string;
  url: string;
}
export interface UiAssets {
  locales: UiAssetLocale[];
  themes: UiAssetTheme[];
}

/** 目录模型条目（listModels 的 providers[p].models[]；模型选择器与设置页共用，R186 去重） */
export interface CatalogModel {
  id: string;
  name?: string;
  contextWindow?: number;
  vision?: boolean;
  reasoning?: boolean;
  /** 思考档位集合真源（models.dev reasoning_options：toggle/effort 值——2026-11-19 思考档批） */
  reasoningOptions?: ReasoningOption[];
}

/** 目录厂商条目（provider 级 reasoning = 厂商能力表；选择器只消费 name/baseUrl/models） */
export interface CatalogProvider {
  name?: string;
  baseUrl?: string;
  reasoning?: ReasoningCapability;
  models?: CatalogModel[];
}

/** 模型目录快照（listModels 的 providers 面，types 与件共用命名；R183 从内联形状提出） */
export type ModelCatalog = Record<string, CatalogProvider>;

/** 附件草稿单元（D-108 批 3）：上传生命周期 uploading（spinner/进度）→ ready（可发送、
 *  可删除=删盘上副本）→ error（重试/移除）。data = admit 产物（发送时取 path/name/mime） */
export interface ComposerAttachment {
  /** 上传成功后的单元 id（上传中 = 本地临时 id） */
  id: string;
  name: string;
  mime?: string;
  bytes: number;
  /** 相对会话目录的引用路径（ready 后有——发送回传 + 预览寻址） */
  path?: string;
  /** 文件夹单元的展开文件数 */
  files?: number;
  state: "uploading" | "ready" | "error";
  progress?: number;
  error?: string;
}

/** 交给输入框的请求（host.prefill 的投递载体，D-092）：常驻 ctx.prefillRequest 直到被消费——
 *  输入框运行时处理完（回填，或因已有草稿而跳过）必须调 ack() 让宿主清除。只回填不发送。 */
export interface PrefillRequest {
  text: string;
  ack(): void;
}

/** 输入面读写面（§3 条 9 contenteditable 批）：composer-state 的提交/菜单回填经它读 DOM
 *  真源（文本/光标）与做选区替换；composer-input 件实现并经 ComposerApi.registerInput 登记。
 *  文本模型仍是纯字符串（草稿/排队/持久化链零改动），DOM 只在输入时是真源。 */
export interface ComposerInputFace {
  /** 焦点目标（focus() 与测试/件层锚点） */
  readonly el: HTMLElement;
  /** DOM 真源纯文本（= 草稿字符串） */
  getText(): string;
  /** 光标字符串偏移（选区不在场 → 文末） */
  getCaret(): number;
  /** 光标落位（字符串偏移换算） */
  setCaret(pos: number): void;
  /** 区间替换（菜单回填：真浏览器走选区 insertText 并入撤销栈；无选区环境手拼回落 + 派发 input） */
  replaceRange(start: number, end: number, text: string): void;
}
/** 输入座位 API（R183，dsh owner props 行为层）：ComposerDock 构造、注入 composer.* 子树。
 *  草稿/焦点/按次模型绑定/审批回调的唯一真源——座位件（model/left/right/dock）不各自私存，
 *  第三方件同一入口拿同一份语义。草稿持久化走 ctx.updateUiState（D-063 会话级）。 */
export interface ComposerApi {
  readonly sessionId: string | null;
  readonly draft: string;
  /** 写草稿：本地态 + 会话级 uiState 双写（宿主持有） */
  setDraft(text: string): void;
  /** 同步光标位置（命令菜单词段触发面依光标解析——commands.md §3.1 三次修订） */
  setCaret(pos: number): void;
  /** 焦点回输入框（bar 已挂载时；接管/座位按钮用） */
  focus(): void;
  readonly busy: boolean;
  /** 无历史（占位/空态判定；座位件可用） */
  readonly isEmpty: boolean;
  readonly sendFailed: boolean;
  /** 已本地化的失败原因（消息 / 压缩命令同口径）：缺省回落 composer.sendFailed 文案；
   *  与 sendFailed 同置同清（D-092） */
  readonly sendErrorText?: string;
  /** 已本地化的提交回执说明（非失败，草稿不回填——如手动压缩因历史不足被跳过）；下次提交清除（D-092） */
  readonly sendNotice?: string;
  readonly model: string;
  /** 按次模型绑定（会话级记忆；全局默认归设置弹窗·模型管理页） */
  setModel(next: string): void;
  readonly effort: ReasoningEffort | null;
  setEffort(next: ReasoningEffort): void;
  /** 生效的权限模式（D-080：显式会话记忆优先，缺省 = settings 新会话默认，兜底 ask）。
   *  权限 chip 显示与发送携带都用它 */
  readonly permission: PermissionMode;
  /** 切换权限模式：本地态 + 会话级 uiState 记忆（D-080；完全访问确认卡由 chip 件负责） */
  setPermission(next: PermissionMode): void;
  /** 目录快照（composer.model 席消费；设置内写操作广播后由运行时重拉） */
  readonly catalog: ModelCatalog;
  /** 宿主模型/设置方法齐备（缺 = 模型席不渲染控件） */
  readonly settingsReady: boolean;
  /** 提交：缺省用当前草稿；steer=true 忙时插话入队（E1）。失败回填草稿并置 sendFailed。
   *  首词 COMPACT_COMMAND = 手动压缩意图（其后为说明；D-092）——与消息同一个提交函数：经
   *  client.compact() 入同一条队列，被拒 / 失败同样回填草稿；steer 对压缩无效。
   *  首词命中命令表（commands.md §3 / D-102）→ prompt 展开 直发 / action 立即执行；
   *  未命中照常当消息发 */
  submit(text?: string, opts?: { steer?: boolean }): void;
  /** 附件草稿态（D-108 批 3）：上传中 spinner / 进度、失败重试；发送只带 ready 引用
   *  （submit 自动附带并清场）；有上传未完 = 提交被拦（先传后发）。宿主缺上传方法 =
   *  addFiles 不可用（+ 钮 / 粘贴 / 拖拽全禁） */
  readonly attachments: readonly ComposerAttachment[];
  readonly attachmentsUploading: boolean;
  addFiles(files: readonly File[]): void;
  addFolderFiles(files: readonly File[]): void;
  removeAttachment(id: string): void;
  retryAttachment(id: string): void;
  /** 命令菜单态（commands.md §3 / D-102；composer-state 唯一真源，bar 只渲染 + 键盘路由） */
  readonly commandMenu: {
    open: boolean;
    items: CommandMenuItem[];
    highlight: number;
    moveHighlight(delta: number): void;
    acceptHighlighted(): boolean;
    /** 鼠标点选：按传入 item 执行（与 acceptHighlighted 共享执行体） */
    acceptItem(item: CommandMenuItem): void;
    completeHighlighted(): boolean;
    closeMenu(): void;
  };
  stop(): void;
  readonly pendingApproval: ApprovalRow | undefined;
  /** 审批队列计数（接管卡「1/N」；第三方 takeover 条目同源 owner 字段） */
  readonly approvalQueueTotal: number;
  /** 提问面（R184）：未答提问队首（chain owner 同源；提问压过审批显示） */
  readonly pendingQuestion: QuestionRow | undefined;
  /** 提问队列计数（同 approvalQueueTotal 口径） */
  readonly questionQueueTotal: number;
  /** 审批乐观回调（点击即退场 / settle 失败回滚；R171 行为层） */
  onApprovalDecided(requestId: string): void;
  onApprovalFailed(requestId: string): void;
  /** 提问乐观回调（提交/取消即摘卡；settle 失败回滚） */
  onQuestionDecided(requestId: string): void;
  onQuestionFailed(requestId: string): void;
  /** 输入面读写面登记（bar 的 composer-input 件调用；focus()/提交/回填的真源口）——座位件不必直接调用 */
  registerInput(face: ComposerInputFace | null): void;
}

/** 菜单行（命令区 + 技能区两区；commands.md §3 / D-102）——定义住类型层（composer-state
 *  产出、command-menu 渲染共用，避免类型循环） */
export interface CommandMenuItem {
  kind: "command" | "skill";
  /** 命令名 / 技能名 */
  name: string;
  description: string;
  /** 仅命令区：action = 回车立即执行；prompt = 回填补参 */
  isAction?: boolean;
  argumentHint?: string;
}

/** 预览目标（R188）：文件 = 会话行引用（右栏/弹窗共用同一 resolver）；图片 = src。 */
export interface PreviewFileTarget {
  kind: "file";
  /** 绝对路径（弹窗标题/右栏 tab 标签） */
  path: string;
  /** 来源工具行（内容按行 input/output 现场解析，不把文件正文塞进 ui-state）。
   *  附件草稿点击没有行——缺席 = read() 走磁盘/附件桥（D-108 持久化批放开为可选） */
  rowId?: string;
  /** 文件夹附件单元（无单一内容可显——预览体显「暂不支持预览」，2026-12-25 用户
   *  「点了要反馈」；目录列出需服务端新端点，留附件管理批） */
  folder?: boolean;
}
export interface PreviewImageTarget {
  kind: "image";
  src: string;
  alt?: string;
}
export type PreviewTarget = PreviewFileTarget | PreviewImageTarget;

/** 右栏预览 tab / 弹窗目标的载荷形状（R188；R190 起同时是预览缝件的 target）。
 *  kind 前缀固定；文件只存引用（path+rowId+folder 标志），图片存 src+alt。 */
export interface PreviewTabPayload {
  kind: "preview-file" | "preview-image";
  path?: string;
  rowId?: string;
  /** 文件夹附件单元（见 PreviewFileTarget.folder） */
  folder?: boolean;
  src?: string;
  alt?: string;
}

/** keyed 预览体参数（sidebar.right.preview.<后缀>，D-057/R190）：件拿得到目标与行数据，
 *  正文按需读取（read() = 会话 + 路径的 workspace 文件读取，不锚定工具行）。 */
export interface PreviewViewArgs {
  ctx: WebPartContext;
  target: PreviewTabPayload;
  /** 归一化扩展名（小写、去点、取最后一段；无扩展名 = ""） */
  ext: string;
  /** store 中按 rowId 找到的事件行（行已翻页出窗 = undefined，正文走 read()） */
  row?: ToolRow;
  read(): Promise<WorkspaceFileContent>;
}

/** keyed 预览体（sidebar.right.preview.<后缀>）：官方兜底体与第三方实现同缝。 */
export type PreviewView = (args: PreviewViewArgs) => ReactNode;

/** 预览 API（宿主注入；官方件与第三方件共用）：open 按设置路由到右栏 tab 或弹窗。 */
export interface PreviewApi {
  readonly settings: Readonly<Required<PreviewOpenSettings>>;
  open(target: PreviewTarget): void;
  setMode(kind: PreviewKind, mode: PreviewOpenMode): void;
  /** 弹窗模式的当前目标（框架件渲染；null = 无弹窗） */
  readonly modal: PreviewTarget | null;
  close(): void;
}

/** 官方件承重缝（interfaces.md web 段定稿）：件 + 会话上下文一起给 */
export interface WebPartContext {
  client: HeniraClientLike;
  sessionId: string | null; // 当前会话（null = 未选中）
  selectSession(sessionId: string | null): void; // 切会话（会话列表 → 宿主状态）
  t: (key: string) => string; // D-050 locale 取字（缺 key fail-loud；D-059 语言包覆盖优先、回落 zh）
  /** 主题 id：官方 light/dark 或已装主题包名（D-059） */
  theme: string;
  /** 当前生效语言 id（官方 zh 或已装语言包 lang，D-059）：显示值跟实际生效走，不读磁盘
   * （磁盘上装不上的旧值不漂移显示——审查 P3-b）；缺席 = 官方 zh */
  locale?: string;
  store: RowStoreLike; // 流式增量从哪来
  host: PluginUiHost;
  /** 槽位只读视图（区域槽 + 行级 keyed 槽，D-057）：官方默认件不在表内——未被顶替时生效 */
  slots: ReadonlyMap<string, readonly SlotPart[]>;
  /** chain 槽只读视图（R182，dsh SlotKind 行为层）：条目按 priority 升序，select 首个命中者当选；
   * 消费侧用 electChain 选举，fallback 保持挂载（overlay 语义由消费件实现） */
  chains: ReadonlyMap<string, readonly ChainEntry[]>;
  /** 输入座位 API（R183）：仅 composer.* 子树由 ComposerDock 注入；其它槽位 undefined。
   *  座位件（composer.model / left / right / dock）经此共享草稿/焦点/按次模型绑定/审批回调 */
  composer?: ComposerApi;
  /** 每会话界面绑定态（D-063）：宿主加载好的当前会话文档；undefined = 未加载 / 宿主未实装 */
  uiState?: SessionUiState;
  /** 界面态写（D-063）：部件只交 patch，宿主顶层合并 + 统一防抖落盘（部件不自己 PUT）；
   * 缺席 = 宿主未实装（件退化为纯内存态） */
  updateUiState?(patch: SessionUiState): void;
  /** 交给输入框的文本请求（host.prefill 的投递通道，D-092 接线）：常驻到被消费——输入框运行时
   *  处理完调 ack() 清除（草稿为空才回填并聚焦，已有草稿不覆盖）。只回填不发送——发送仍由
   *  用户在输入框点发送 */
  prefillRequest?: PrefillRequest;
  // ── 以下为宿主级关注面（框架件消费；全部可选——宿主缺省 = 对应 UI 不渲染，沿
  //    getSettings feature-detect 先例；packages/web 宿主 createWebApp 全量提供）──
  /** 整页布局选项（D-043 挑件；缺席按 full） */
  layout?: LayoutOption;
  /** 安全模式（徽标显示；双击 Alt 切换由宿主管） */
  safeMode?: boolean;
  /** 当前会话工作目录（中列 header 目录名；null/缺席 = 只显标题占位） */
  sessionCwd?: string | null;
  /** 传输层链路状态（R193；宿主从 client.onLinkState 转接）：reconnecting 持续超过阈值
   *  才显示横幅——模型慢是引擎层另一件事，不在这里表达。缺席 = 宿主未实装（不渲染） */
  linkState?: "connected" | "reconnecting";
  /** 主题切换（设置弹窗主题页；第三方主题包带 cssUrl 由宿主注入 <link>，D-059） */
  onTheme?(next: string, cssUrl?: string): void;
  /** 语言包切换（设置弹窗语言页；undefined 字典 = 回官方 zh） */
  onLocale?(dict: Record<string, string> | undefined, localeId: string): void;
  /** 设置弹窗开合：宿主持有状态——openSettings 请求开（指定分区，缺省主题页），
   * settingsSection 为当前开着的分区（null = 关闭）；两者缺席 = 宿主未实装弹窗 */
  openSettings?(section?: SettingsSection): void;
  closeSettings?(): void;
  settingsSection?: SettingsSection | null;
  /** 模型目录变更广播：设置弹窗内写操作（连接/断开/开关/自定义/目录刷新）成功后调用——
   * 宿主自增 modelCatalogVersion 并重渲，composer 据此**即时**重拉 listModels
   *（断开当场回落，不等设置关闭）。两者缺席 = 宿主无目录缓存语义 */
  notifyModelCatalogChanged?(): void;
  modelCatalogVersion?: number;
  /** 预览打开方式（R188）：缺席 = 旧宿主，官方件保留本地弹窗回退，设置页不显示预览分区 */
  preview?: PreviewApi;
}

export type WebPart = (ctx: WebPartContext) => ReactNode;

/** keyed 工具卡视图（tool.call.view.<工具名>，D-057）：件拿得到行数据（工具名/参数/输出/状态） */
export type ToolCallView = (args: { ctx: WebPartContext; row: ToolRow }) => ReactNode;

/** 消息图片画廊件参数（conversation.images，D-108）：件拿到会话上下文 + 该消息的图片附件
 * 引用（缩略图 src 由件经 attachmentContentUrl 自取——文件 / 文件夹胶囊不进本缝） */
export type ConversationImagesView = (args: {
  ctx: WebPartContext;
  attachments: SessionAttachment[];
}) => ReactNode;

/** keyed 审批卡视图（approval.view.<工具名>，E6/D-057 延伸）：件拿得到审批行（toolName/args
 * 完整原样/reason）与队列计数；官方默认件经 module.ts defaultApprovalViews 注册进缝，插件
 * replaceSlot 顶替、卸载回落通用卡 */
export type ApprovalCardView = (args: {
  ctx: WebPartContext;
  row: ApprovalRow;
  queueTotal?: number;
  /** 点击决定发起即调（乐观摘卡——点击即走不等 SSE，R171）。顶替件应接线以与官方件
   * 同行为；settle 失败时调 onDecideFailed 回滚（卡回 dock 可重试）。缺省不接 = 回落
   * 「等 SSE settled」旧行为（不破坏既有顶替件）。 */
  onDecided?: (requestId: string) => void;
  onDecideFailed?: (requestId: string) => void;
}) => ReactNode;

/** 槽位件联合：区域槽/追加位 = WebPart；keyed 工具卡 = ToolCallView；keyed 审批卡 =
 * ApprovalCardView；keyed 预览体 = PreviewView；消息图片画廊 = ConversationImagesView
 *（D-108——消费侧按槽种收窄）；`ui.*` 零件槽 = 各 Part 别名（D-109 名册，声明在
 * 各零件文件旁——消费侧按槽种收窄）；keyed 回复围栏认领件 = ReplyFencePart（D-110） */
export type SlotPart =
  | WebPart
  | ToolCallView
  | ApprovalCardView
  | PreviewView
  | ConversationImagesView
  | SelectPart
  | ConfirmDialogPart
  | DiffRowsViewPart
  | ToolRowPart
  | DisclosureRowPart
  | CopyButtonPart
  | StatusGlyphPart
  | ReplyFencePart;

/** chain 槽条目（R182，dsh SlotKind 行为层）：select 纯函数按 owner 判定是否当选
 *（null = 让给下一条）；priority 升序、同值按注册顺序；Component 以组件方式渲染（hooks 合法）。
 * 消费件负责 fallback 挂载与 overlay 隐藏——官方 composer.takeover 的第一个消费者是
 * ComposerDock（审批/提问接管输入座位）。 */
export interface ChainEntry<Owner = unknown, Matched = unknown> {
  /** 条目 id（replaceChainSlot 顶替键；同槽同 id 第三方冲突 D-022 同款） */
  id: string;
  /** 选举优先级：升序、越小越先试；缺省 0 */
  priority?: number;
  select(owner: Owner): Matched | null;
  Component: (props: { ctx: WebPartContext; matched: Matched; owner: Owner }) => ReactNode;
}

/** 宿主槽位词表·区域级（D-033 三名 + D-062 结构性两名：layout 整页框架槽 / sidebar.right 右栏；
 * 追加位与行级槽走开放 string 名，不在此联合里）；未装件的槽位收起 */
export type WebSlotName = "layout" | "sidebar" | "conversation" | "composer" | "sidebar.right";

/** 设置弹窗分区（用户裁定 2026-11-18 四页；D-080 追加权限页） */
export type SettingsSection = "theme" | "locale" | "permission" | "models" | "plugins";

/** 整页布局选项（D-043 挑件语义，宿主 createWebApp opts.layout 同形）：
 * 预置三态（full=三栏 / center=对话+输入 / composer=只输入）或显式零件表 */
export type LayoutOption =
  | "full"
  | "center"
  | "composer"
  | { parts: Partial<Record<WebSlotName, WebPart>> };

export interface UiModuleContext {
  /** 追挂（append）到该槽位；name 按宿主词表校验（D-033 区域词表 + D-057 keyed 前缀词表）。
   *  **single 槽**（R183：`composer.bar` / `composer.model`）= 认领/顶替语义——同一时刻只
   *  一位占用者，卸载回落前件；第二家第三方报冲突。list 槽保持追加（order 排序）。 */
  registerSlot(name: string, part: SlotPart, opts?: { order?: number }): Disposable;
  /** 替换该区域 / keyed 槽的官方默认件（D-043 / D-057）；同 key 已有**其他第三方件**才报错
   * 不装载 ＋ 告警（D-022 同款）——官方默认件可顶替、卸载按登记回落官方 */
  replaceSlot(name: string, part: SlotPart): Disposable;
  /** 追挂 chain 槽条目（R182，dsh SlotKind 行为层）：同槽同 id 已有**其他第三方件**才报错；
   * 官方条目可顶替、卸载按登记回落（replaceChainSlot） */
  registerChainSlot(name: string, entry: ChainEntry, opts?: { priority?: number }): Disposable;
  /** 顶替 chain 槽里指定 id 的条目（官方默认件或空位认领）；卸载按登记回落 */
  replaceChainSlot(
    name: string,
    id: string,
    entry: ChainEntry,
    opts?: { priority?: number },
  ): Disposable;
  host: PluginUiHost;
}

/** 插件清单元信息（PluginUiHost.listPlugins 成功面；批 C） */
export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description?: string;
  enabled: boolean;
}

/** useResource 数据泵快照（plugins.md §4 / D-064：2s 共享泵；失败保留上次 data） */
export interface ResourceSnapshot {
  status: "loading" | "live" | "failed";
  /** 工具返回文本的 JSON 解析结果（对象/数组；标量不进 data——原文走 text） */
  data?: unknown;
  /** 原文；JSON 解析失败时保留 */
  text?: string;
  error?: string;
  updatedAt?: number;
}

/** UI 门面事件过滤（D-042 / D-085）：types = 行 kind 白名单；turnId 只过滤行帧与 state.updated */
export interface EventFilter {
  sessionId?: string;
  types?: Row["kind"][];
  turnId?: string;
}

/** onTurnFinished 终局（D-028 映射；R202 起只投自己发起回合） */
export type TurnResult =
  | { ok: true; text: string }
  | { ok: false; reason: "interrupted" | "error" | "submit_failed" };

/** UI 模块拿到的宿主门面（M3 实装子集 → C5 起 useResource 实装） */
export interface PluginUiHost {
  sendPrompt(text: string): Promise<{ messageId: string | null; sessionId: string }>;
  /** 行词表帧流（ServerFrame，D-042 双向事件流：opt-in、有界队列背压、终局必达） */
  subscribe(filter: EventFilter, cb: (e: ServerFrame) => void): Disposable;
  onTurnFinished(cb: (result: TurnResult) => void): Disposable;
  /** 把文本回填输入框，不发送（D-092 起 web 宿主接线：经 ctx.prefillRequest 一次性投递，官方
   *  输入框草稿为空才回填并聚焦，已有草稿不覆盖）。首个消费者 = 手动压缩入口（`/compact` 交输入框） */
  prefill(input: { text: string }): void;
  renderMarkdown(text: string, opts?: { streaming?: boolean }): ReactNode;
  /** 代码整段 token 化（差异卡高亮；可选——旧宿主缺 = 纯文本）。返回每行 token */
  tokenizeCode?(
    code: string,
    lang: string,
  ): Promise<Array<Array<{ content: string; color?: string }>> | undefined>;
  getSession(): { sessionId: string; cwd: string } | null;
  openInExplorer(path: string): Promise<boolean>; // 仅桌面宿主；其他宿主恒 false
  openPlugin(id: string, view?: unknown): void;
  getInitialView(): unknown;
  listDir(
    path: string,
  ): Promise<{ name: string; kind: "file" | "dir"; size?: number; mtime?: number }[]>;
  /** 工作区文件读取（R190 预览缝；可选——旧宿主缺 = 预览只能走行快照）。
   *  path 相对当前会话 cwd 或 cwd 内绝对路径。 */
  readWorkspaceFile?(path: string): Promise<WorkspaceFileContent>;
  listSessionsByCwd(
    cwd: string,
  ): Promise<{ id: string; cwd: string; title?: string; updatedAt: number }[]>;
  /** 数据泵（D-064）：地址 henira-data://<pluginId>/<server>/<tool>?args=…；仅限本插件
   *  mcp/ 里声明过的 server（所有权闸，越权返回 failed）；React hook 语义，仅 render 期调用 */
  useResource(address: string): ResourceSnapshot;
  listPlugins(filter?: { category?: string }): Promise<PluginInfo[]>; // 批 C 实装（GET /api/plugins）
  /** 打开子会话右栏 tab（同 runId 只开一个，ZCode/桌面端与 dsh 同形：键 = childSessionId）。
   *  宿主侧合并时读**当前** uiState——部件的 ctx.uiState 可能被行 memo 冻结成旧快照，在部件侧
   *  算 tabs 会互相顶掉（2026-12-03 活体：点第二张卡把第一个 tab 整张顶没）。可选——旧宿主缺 =
   *  部件回落自管路径。title = 人读的 tab 标题（2026-12-04 用户拍板：传描述不传代号），
   *  缺省回落 name；已开 tab 的旧 title 用它刷新。 */
  openSubagentTab?(runId: string, name: string, title?: string): void;
}
