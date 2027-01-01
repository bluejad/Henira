// pluginAdmin 槽位契约（M7 / D-105 决定 2+3）：宿主提供（server registry / sdk runtime），
// 会话内 plugin-manager 插件只做工具面——操作逻辑一份住宿主，REST 与工具两调用方共用同一
// 实现（user-actions 方法论「一操作两调用者」，不养两份）。自保护与来源缝由宿主实现负责：
// 管理件自身不可停用/卸载/换版（先例=内圈五件），v1 只收本地目录来源（接口给远程留缝）。

/** 管理/安装动作的权威结果码（D-105 决定 3，dsh application 同形）：
 *  applied = 已生效（内容包装完即时可见，装了就生效；管理动作落盘即生效）；
 *  awaiting-confirm = 引擎件首次生效待确认卡放行（settings 页确认 → 回合边界重挂）；
 *  already-installed = 同 id 同版本已在盘上，未做任何变更；
 *  failed = 拒装/复制/校验失败，变更未发生（reason 带类因，同文进告警面）。 */
export type PluginApplication = "applied" | "awaiting-confirm" | "already-installed" | "failed";

/** 单次变更回执：application 权威 + nextStep 静态码表（dsh tools.ts 形状——查表拼装一句，
 *  不是生成句；码表随动作与结果走，模型照它走下一步）。 */
export interface PluginChangeReceipt {
  application: PluginApplication;
  /** 目标插件 id（安装/变更动作在场） */
  id?: string;
  /** 变更后该插件的选中版本（applied / awaiting-confirm / already-installed 在场） */
  version?: string;
  /** failed 类因（人类可读；同文进装配告警面） */
  reason?: string;
  /** failed 类因静态码（D-112 批 4）：与 reason 的 `[code]` 前缀同文——UI 据此分支
   *  （如 incompatible-version → 出「豁免版本门仍要安装」入口），不解析人话串 */
  failureCode?: string;
  /** 静态映射下一步（缺省 applied 内容包 = 「当前会话已可用」一句） */
  nextStep?: string;
  /** 盖谁清单（M8 / D-106 决定 5）：形如 "tool:web_fetch" / "service:goal" /
   *  "event:loop/pre-step#gate"（D-109），安装口从 patches 声明现读——模型与确认卡
   *  同源，码表不添新键 */
  overrides?: string[];
}

/** 行级覆盖读面行（M8 / D-106 + D-109 扩 event）：补丁声明与状态（补丁包侧）+
 *  被覆盖投影（官方件侧，管理面「被覆盖（来源+版本）」判据②）。协议是底层不 import
 *  config-loader，形状镜像。 */
export interface PluginPatchRow {
  kind: "tool" | "service" | "event";
  name: string;
  /** event 種类专用：缝类型名（如 "loop/pre-step"） */
  type?: string;
  /** 心脏标记（D-109 决定 5）：目标 ∈ CORE_SLOTS——确认卡强化点名警示用 */
  core?: boolean;
  status: "pending" | "applied" | "inert" | "refused" | "failed";
  reason?: string;
}

export interface PluginOverrideRow {
  /** 盖的来源（补丁包 id） */
  byId: string;
  /** 整包替换投影（"package"）已随 D-112 批 3 退役——kind 只剩槽级三类 */
  kind: "tool" | "service" | "event";
  name: string;
}

/** 工具面 list 动作的行投影：loader 侧 PluginState（config-loader，字段更全）结构兼容
 *  本形状——协议是底层不 import config-loader，工具只读这些字段（选集契约，非双源）。 */
export interface PluginAdminRow {
  id: string;
  version: string;
  name: string;
  source: "official" | "managed";
  forms: string[];
  enabled: boolean;
  state: string;
  reason?: string;
  description?: string;
  /** 已装合法版本（compareVersions 降序；官方件 = 空数组） */
  versions: string[];
  warnings: string[];
  /** 本包声明的补丁与状态（补丁包侧；缺省 = 无补丁声明） */
  patches?: PluginPatchRow[];
  /** 本件的哪些贡献点被谁盖了（官方件侧；缺省 = 未被覆盖） */
  overridden?: PluginOverrideRow[];
}

/** 放行卡预览载荷（D-111 §5.1）：装配扫描可读字段的人话清单。引擎段只列**清单可读
 *  字段**（代码路径 / 依赖）——不预列工具名：枚举注册面须先执行引擎代码，
 *  「未放行先执行」违背门义（工具名放行后管理面可见）。盖谁声明走 patches 段
 *  （旧引擎段 replaces 整包替换声明已随 D-112 批 3 退役）。 */
export interface ReleasePreview {
  id: string;
  /** 待放行版本 */
  version: string;
  /** 升级场景：此前已放行的版本（缺省 = 首次放行） */
  previousConfirmed?: string;
  description?: string;
  /** 引擎段（forms 含 engine 且待放行时在场） */
  engine?: {
    /** 版本目录（用户级插件根下） */
    path: string;
    dependencies?: string[];
  };
  /** 待放行的钩子（文件可读全文；UI 预览窄化） */
  hooks?: Array<{ event: string; command: string }>;
  /** 待放行的 MCP server（target 原始值，密钥引用不展开） */
  mcp?: Array<{ name: string; target: string }>;
  /** 行级覆盖声明（M8；补丁包侧） */
  patches?: Array<{ kind: string; name: string; core?: boolean }>;
}

/** nextStep 静态码表（D-105 决定 3，dsh tools.ts 形状——查表拼装一句，不是生成句）：
 *  协议层为唯一事实源（server / runtime / 工具面 / config-loader 安装口共读，禁漂移）。
 *  appliedContent = 内容槽当前会话即时可见（装了就生效；hooks/MCP 声明走回合边界重挂、
 *  随安装的放行卡一次确认）；appliedChange = 变更生效模型 =回合边界重建插件装配（软重启）；
 *  removed = 回落官方；awaitingConfirm = 引擎件人类唯一放行点（D-111：对话放行卡，
 *  不再指设置页）；alreadyInstalled = 无变更。
 *  *Restart 三键 = 重启生效变体（2026-12-22 整体审查 P2 引入）：曾用于 SDK 嵌入运行时
 *  无回合边界重挂机时期——管理动作 / hooks·MCP 槽随安装只在**新开会话**生效时说真话
 *  （dsh restart-required 同语义）。**2027-01 SDK 缝批退役**：SDK 回合边界重挂机补齐，
 *  两宿主同用无后缀键；三键保留不删（协议形状零破坏，旧消费者兼容），不再有生产写入方。 */
export const PLUGIN_NEXT_STEP: Readonly<
  Record<
    | "appliedContent"
    | "appliedContentRestart"
    | "appliedChange"
    | "appliedChangeRestart"
    | "removed"
    | "removedRestart"
    | "awaitingConfirm"
    | "alreadyInstalled",
    string
  >
> = {
  appliedContent:
    "Pack installed. Its skills/commands are usable in this session right away; hooks and MCP declarations go live in running sessions at the next turn boundary once the user approves the release card; new sessions pick everything up automatically.",
  appliedContentRestart:
    "Pack installed. Its skills/commands are usable in this session right away; hooks and MCP declarations go live in newly opened sessions once the user approves the release card.",
  appliedChange:
    "Change applied. Running sessions rebuild their plugin assembly at the next turn boundary; new sessions pick it up automatically.",
  appliedChangeRestart:
    "Change applied. It takes effect in newly opened sessions; sessions already running keep their current plugin assembly until reopened.",
  removed:
    "Pack removed. Running sessions fall back to the official implementation at the next turn boundary; new sessions no longer see it.",
  removedRestart:
    "Pack removed. Newly opened sessions no longer see it; sessions already running keep their current plugin assembly until reopened.",
  awaitingConfirm:
    "The user has not approved this pack's code, so it stays unloaded. Tell them they can ask you to enable it later (calling this action again raises the release card) or install the pack again.",
  alreadyInstalled: "This exact version is already installed; nothing was changed.",
};

/** 变更动作的失败原因静态句（protected = 壳核心官方件不可动；notFound = 盘上无此件）——
 *  两宿主同文，禁各自措辞 */
export const PLUGIN_ACTION_FAILURE: Readonly<Record<"protected" | "notFound", string>> = {
  protected:
    "Core shell plugins cannot be disabled or removed (the plugin manager protects itself the same way).",
  notFound: "No such plugin is installed on disk.",
};

/** 单件更新检查行（D-112 批 4 更新徽章数据源）：盘上外圈官方件 vs registry latest——
 *  version = 盘上装着的样子，latest = npm view 现查；updateAvailable = latest 更新 */
export interface PluginUpdateRow {
  id: string;
  version: string;
  latest: string;
  updateAvailable: boolean;
}

/** 更新检查报告（GET /api/plugins/updates 同源）：failures = 单件查询失败明细
 *  （registry 不可达 / 超时——徽章缺席不说假话，失败逐件点名不整体炸） */
export interface PluginUpdateReport {
  updates: PluginUpdateRow[];
  failures: Array<{ id: string; reason: string }>;
  checkedAt: string;
}

/** 宿主管理缝（M7）：操作逻辑一份住宿主，REST 与会话内工具两调用方共用（user-actions
 *  方法论「一操作两调用者」）。自保护由宿主 OFFICIAL 集承担（回执 [protected]）。 */
export interface PluginAdminService {
  /** 装配快照（GET /api/plugins 同源投影：官方件 + 目录件状态 + 告警；每次现场发现） */
  snapshot(): Promise<{ plugins: PluginAdminRow[]; warnings: string[] }>;
  /** 安装本地目录包（D-112 三路之二「AI 直写 / 手工放」；拷贝进 plugins/<id>/ 非 link；
   *  官方保留字/坏清单/同版本异内容拒绝；回执权威 application + nextStep 静态码表）。
   *  **缝契约（2026-12-22 审查批）**：装成功（非 failed）宿主须刷全部在订顶层会话的内容
   *  槽读者件（skills/commands）并**等完才回执**——工具面不自刷（双刷收口），第三方宿主同责 */
  installFromDirectory(sourceDir: string): Promise<PluginChangeReceipt>;
  /** 安装 npm 包（D-112 决定 1 第二来源，批 1；GitHub 拉取批 name 扩收 git 形态）：
   *  npm 名（`@henira/<id>` 剥 scope 落位 plugins/<id>/）或 git 地址（github: 简写 /
   *  GitHub 网页链接 / git URL，透传 npm pack，id 从清单 name 换算）；version 缺省 =
   *  registry latest（git 形态不接 version——钉版本在 spec 里带 #ref）；engines.henira
   *  装前预检（不满足 = incompatible-version 拒装；豁免住设置层 engineWaiver，本缝无
   *  豁免参数——AI 撞门报给用户）。换装语义同 installFromDirectory（落新删旧一盘一份）。
   *  缝契约同上 */
  installFromNpm(name: string, version?: string): Promise<PluginChangeReceipt>;
  /** 恢复默认（D-112 决定 4 缺件恢复路）：外圈 21 件（OUTER_PRESET_IDS）逐件按
   *  `@henira/<id>@latest` 装**缺件**——在盘不覆盖（尊重用户已装版本）。installed =
   *  本次装回的 id，skipped = 盘上已在的 id，failed = 拉取/校验失败明细 */
  restoreDefaults(): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }>;
  /** 启停（settings.plugins.<id>.enabled；内圈官方件拒） */
  setEnabled(id: string, enabled: boolean): Promise<PluginChangeReceipt>;
  /** 卸载（删 plugins/<id>/ 整目录，数据区保留；壳核心拒） */
  removePlugin(id: string): Promise<PluginChangeReceipt>;
  /** 放行预览（D-111 §5.1）：装配扫描可读字段的人话清单；无可放行面（纯内容包 /
   *  已全放行 / 未知 id）= undefined——工具面据非空与否决定弹不弹放行卡 */
  releasePreview(id: string): Promise<ReleasePreview | undefined>;
  /** 放行（D-111）：一次确认写三份放行记录（confirmedVersion / mcpFingerprint /
   *  hooksFingerprint，从装配扫描现读）；由对话放行卡的批准答案触发，REST 无入口。
   *  expected = 卡上所见预览（批旧放新防线，2026-12-30 审查 P1）：落账前现扫重算预览
   *  与卡上比对，不匹配 = fail-closed 不写放行记录（回执 awaiting-confirm 说真话，
   *  下一回合按新 id@version 重弹新内容卡） */
  release(id: string, expected?: ReleasePreview): Promise<PluginChangeReceipt>;
}
