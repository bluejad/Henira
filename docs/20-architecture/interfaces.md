# 关键接口形状（TS 签名草案）

> 各包对外 API 的**形状级草案**——定方向不锁细节，实施时在此文件同步演进。
> 状态：**kernel 段、config-loader 段与插件 UI 门面已定稿**（2026-11-12）；**protocol 段全部定稿**——信封类型、事件注册表（D-051）、SessionService（2026-11-16）与引擎五槽接口及全部 DTO（2026-11-16，M2 开工定稿）；**server / sdk / web 段定稿**（2026-11-17，M3 开工定稿）。

---

## kernel —— 机制（唯一内核，D-010）

```ts
// ── 服务定义 ──────────────────────────────────────────────
// 一个插件 = 一个 ServiceDefinition。槽位可选：只注册工具 / 注册事件类型 /
// 挂钩子的插件不占槽位，省略 name 即可（如熔断插件）。
interface ServiceDefinition<T = unknown> {
  name?: string; // 占用的槽位名，如 'loop'；省略 = 不占槽位
  inject?: readonly string[]; // 启动前必须已存在的槽位 → 启动顺序由依赖图驱动
  start(ctx: HarnessContext): T | void | Promise<T | void>;
  stop?(svc: T): Promise<void> | void; // 只收尾"服务自身的资源"（连接、句柄、flush）
}

// ── 事件总线 ──────────────────────────────────────────────
// 四种模式（D-012①）：
//   emit      —— 发完不管
//   serial    —— 顺序 await 每个监听器，异常向上抛
//   waterfall —— 链式改写；监听器必须返回新值或调用 next()，否则短路
//   bail      —— 顺序执行，第一个返回 Veto 的即停；无反对返回 undefined
type Veto = {
  by: string; // 谁否决的（插件名，排查用）
  reason: string; // 为什么
  resume?: { prompt: string }; // 可选：注入这句提示继续跑（熔断续跑）
};

interface EventBus {
  // 注册：每种模式一个方法——调用处一眼看出语义，类型各管各的
  on(type: string, fn: (payload: unknown) => void): Disposable;
  onSerial(type: string, fn: (payload: unknown) => void | Promise<void>): Disposable;
  onWaterfall<T>(
    type: string,
    fn: (value: T, next: (v: T) => Promise<T>) => T | Promise<T>,
  ): Disposable;
  onBail(
    type: string,
    fn: (value: unknown) => Veto | undefined | Promise<Veto | undefined>,
  ): Disposable;

  // 触发
  emit(type: string, payload: unknown): void;
  serial(type: string, payload: unknown): Promise<void>;
  waterfall<T>(type: string, value: T): Promise<T>;
  bail<T>(type: string, value: T): Promise<Veto | undefined>;
}

interface HarnessContext {
  get<T>(slot: string): T; // 取已启动的服务；未注册 → 抛 MissingSlotError
  events: EventBus;
  effect(fn: () => Disposable | void): Disposable; // 与插件同生命周期，逆序撤销
}

type Disposable = () => void; // 注册撤销：同步、幂等；服务自身资源由 stop() 异步收尾
// 所以 P7 的"可逆卸载" = 注册同步撤销 + stop() 异步收尾 + Harness.dispose() 逆序等待

// ── 装配 API（开发者面，D-011）───────────────────────────
interface Harness {
  use(def: ServiceDefinition): this; // 只能在 start() 之前；槽位重名立刻抛
  start(): Promise<void>; // 校验 inject → 按依赖图排序启动
  readonly context: HarnessContext;
  dispose(): Promise<void>; // 逆序 unwind 全部 effect 与 stop()
}
function createHarness(): Harness;
```

**四种情况必须报清楚**（否则只能看天调试）：

| 情况                        | 时机       | 行为                                                              |
| --------------------------- | ---------- | ----------------------------------------------------------------- |
| `ctx.get('llm')` 但没人提供 | 运行期     | 抛 `MissingSlotError`，消息含"谁在要、有哪些槽位可用"             |
| 两个插件抢同一槽位名        | `use()` 时 | **立刻抛**，不等 `start()`                                        |
| `start()` 之后再 `use()`    | `use()` 时 | 抛错——依赖顺序与 effect 都要重算，不允许                          |
| `inject` 里有不存在的槽位   | `start()`  | **统一静态检查、一次报全**：`loop 需要槽位 'llm'，没有插件提供它` |

**两条约定**：

- `effect()` 收钩子 / 监听 / 定时器（自动撤销）；`stop()` 收服务自身资源（连接、句柄、flush）。两者都参与逆序卸载；
- 每个插件拿到的 `ctx` **绑定自己的名字**，所以报错能说清是谁在要，而不是"某个地方要 llm"。

**为什么自研、不 vendor cordis（D-023）**：cordis 的价值大半在 loader / HMR / YAML 配置树——D-011 / D-015 明确不要；剩下 core 与本文四种模式同构。M1 用上游 22 条本地补丁暴露的边界当"语义钉子"测试清单（重入卸载 / setup 内注册 / pending 新增 inject / waterfall 否决 / unloading 拒绝注册），M2 收尾若内核 bug 拖慢闭环或出现会话内热加插件需求，再评估 vendor（MIT）。

**类型化门面在 protocol**（kernel 不认识任何业务接口，D-012②）：

```ts
// protocol 导出：插件作者用这个，不直接用未类型化的 HarnessContext.get
interface SlotMap {
  session: SessionService;
  llm: LlmService;
  tools: ToolsService;
  approval: ApprovalService;
  loop: LoopService;
  interaction: InteractionService;
  config: ConfigService;
  mcp: McpService; // ✓ 落码（D-064）
  fs: FsService; // ✓ 落码（D-065）
  goal: GoalService; // ✓ 落码（goal 批 2026-12-14 / D-099；plugin-goal 提供）
  attachments: AttachmentService; // ✓ 落码（附件批 2026-12-24 / D-108；plugin-attachments 提供）
  shell: ShellService; // ✓ 落码（D-065）
  compaction: CompactionService; // ✓ 落码（压缩批；占槽官方件，可停用）
  web: WebService; // ✓ 落码（D-096）
  subagents: SubagentService; // ✓ 落码（M5 批 1；plugin-subagent 提供）
  agentHost: AgentHostService; // ✓ 落码（M5 批 1；宿主 server / SDK runtime 提供——装配权属宿主 D-016）
  skills: SkillsService; // ✓ 落码（M6 skills 批）
  commands: CommandService; // ✓ 落码（M6；D-025 / D-102）
  pluginAdmin: PluginAdminService; // ✓ 落码（M7 / D-105；宿主装配）
}
// skills 槽契约见下方 skills 段与 skills.md §4
type HeniraContext = Omit<HarnessContext, "get"> & {
  get<K extends keyof SlotMap>(slot: K): SlotMap[K];
};
function asHeniraContext(ctx: HarnessContext): HeniraContext;
```

## protocol —— 契约（槽位接口 + 事件词表 + DTO）

> **最小化规则（D-013③）**：protocol 只放"两个插件必须达成一致的东西"——槽位接口、事件信封与词表、跨插件 DTO；不放便利类型、不放单插件内部类型、不放产品概念。新增类型先回答"谁和谁必须一致？"，答不出就不进。

```ts
// 槽位接口（D-012②：全部在 protocol，kernel 不认识它们）
type SessionEventInput = { type: string; data: unknown; ignorable?: boolean };

interface SessionService {
  header(): SessionHeader;                                  // 文件第 1 行的不可变身份（含 version）
  readonly directory: string;                               // 会话目录（queue.json / 附件住处，data-directory §2.1）
  append(input: SessionEventInput): Promise<SessionEvent>;   // 校验 → 分配 seq → 追加 → fsync
  events(): readonly SessionEvent[];
  deriveMessages(): ModelMessage[];                          // 应用 surfaceOp 后的模型历史
  deriveSurface(): SurfaceEntry[];                           // 同一次折叠，每条带 seq（{seq,message}；计量器读数来源，I-1）
  fork(atSeq?: number): Promise<SessionService>;             // 复制前缀；半回合切点补 turn/end{forked}
  replay(visitor: (e: SessionEvent) => void | Promise<void>): Promise<void>;
}

// ── 引擎 DTO（M2 定稿 · 2026-11-16）──────────────────────────

type JsonSchema = Record<string, unknown>; // 裸 JSON Schema（D-044）：书写层形状；装载期由 tools 校验

// 思考参数形态（models.dev reasoning_options，模型级真源）：
//   toggle = 开关两态；effort = 档位枚举（values 为厂商原值，如 low/high/max）；
//   budget = 预算 token（未接——先容错保真，UI 端暂不放开）
type ReasoningOption =
  | { type: "toggle" }
  | { type: "effort"; values: string[] }
  | { type: "budget"; min?: number; max?: number };
// 思维链回传声明（models.dev interleaved）：{ field: "reasoning_content" } 或布尔
type InterleavedSpec = boolean | { field?: string };

/** 模型配置：能力字段由 models.dev 字典预填、手写覆盖（D-040）；不含凭据（D-013②） */
interface ModelConfig {
  provider: string; // 供应商标识（credentials / 字典键）
  model: string; // 模型 id
  baseUrl?: string; // OpenAI 兼容端点（自建 / 代理）
  contextWindow?: number; // 能力字段——引擎内禁止厂商备表（P9-4），只从配置解析
  maxOutputTokens?: number;
  reasoningOptions?: ReasoningOption[]; // 思考参数形态（档位集合数据真源——思考档批 2026-11-19）
  interleaved?: InterleavedSpec; // 思维链回传声明（开思考时历史 assistant 回传 reasoning_content）
}

interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

/** 封闭词表（对齐 AI SDK finish reason 集；error / other 映射 unknown + 流 rejection） */
type FinishReason = "stop" | "tool-calls" | "length" | "content-filter" | "unknown";

/** llm 流失败的类型化错误（rejection 通道，不进 StreamEvent——失败不走事件） */
class LlmError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

// StreamEvent：封闭判别联合（不变量见 P3，测试锁定）。失败 = 流 rejection（携带 LlmError）；
// 中断由 loop 先查自有 AbortController 再诊断（P6 纪律 1）。
type StreamEvent =
  | { type: 'text-delta';      text: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'tool-call';       callId: string; name: string; argsText: string }  // 恒为原始 JSON
  | { type: 'usage';           usage: TokenUsage }                               // 先于 finish
  | { type: 'finish';          reason: FinishReason };

interface LlmRequest {
  model: ModelConfig;
  messages: ModelMessage[];
  tools: WireToolSchema[]; // 本请求投影给模型的工具清单
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort; // 思考档（按次覆盖）
  sessionId?: string; // 本请求所属会话（不透明）：只供厂商要求的每对话稳定头使用，
                      // 如 opencode Go 的 x-opencode-session（D-090）；适配器不得用它做语义决策
}

interface WireToolSchema { // tools.project() 的产物 = 模型可见清单形状
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

interface LlmService {
  stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<StreamEvent>;
}
// R193 空闲看门狗（官方 plugin-llm 实现）：每一次「等下一个 part」有上限，默认
// DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS = 300_000（R233 四家对照对齐 dsh；settings.plugins."plugin-llm".options
// .streamIdleTimeoutMs 覆盖）。超时先通过 fused AbortController 掐底层请求，再抛
// LlmError("LLM_STREAM_IDLE_TIMEOUT")——loop 只透传 name=LlmError 的 code 进 ErrorRow.code，
// web-ui 据此本地化提示（英文原文折叠保留）。语义边界：只要还在吐 part（文本 / 推理 /
// 工具调用）就不触发——慢不猜；模型活性归引擎层，链路活性归传输层（见 SSE 传输形状）。
// prepareCall 从 M2 契约移除（无消费者；M1 纪律：只有定稿契约进 protocol）——
// contextWindow 经 ModelConfig 解析（P3），压缩预算接口随 M5 压缩设计文档回归。
// 溢出/参数错的类型化码（compaction.md §4.12）：LlmError.code = CONTEXT_OVERFLOW（压缩恢复）
// 或 OUTPUT_LIMIT_EXCEEDED（max_tokens 参数错：去掉封顶原步重发一次）；LlmError 同时带
// status / body / limit / actual（报错自报的读数，回灌计量与观测上限）。

/** 引擎侧工具调用（与 StreamEvent 同源）；日志侧对偶 = ToolCallDraft.arguments */
interface ToolCall {
  callId: string;
  name: string;
  argsText: string; // 恒为原始 JSON 文本
}

interface ToolDefinition {
  name: string; // 全局唯一，注册时查重
  description: string; // 给模型看
  inputSchema: JsonSchema; // 裸 JSON Schema（D-044）
  isConcurrencySafe?: boolean; // 只读标记：默认放行层（D-039）与并行调度共用
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

interface ToolContext {
  cwd: string;
  signal: AbortSignal;
  requestPermission(req: PermissionRequest, opts?: ApprovalOptions): Promise<PermissionResult>; // 判定链唯一入口
  config: ConfigService;
  /** 工具输出超限落盘目录（截断 spill；loop 传会话目录 artifacts/——随会话同生共死，M4 批 A） */
  artifactsDir?: string;
  /** 当前回合 id（loop 构造 ctx 时注入——M5 批 1 callId「管线按调用逐个注入」同款先例；
   *  hooks 落账 turn 来源，hooks 批 2026-12-17 增补） */
  turn?: string;
}

interface ToolResult {
  content: string; // 模型可见文本（出口限量已应用，tools-approval §1.1）
  isError?: boolean;
  __meta?: Record<string, unknown>; // 带外通道（P4）：检查点/引用/图片元数据，loop 分流，不进模型上下文；E5 起工具件亦经此带 per-tool 卡 UI 元数据（kind 开放集 → 账本 tool/result.meta → ToolRowOutput.meta；出口尺寸闸 256KB）
}

interface ToolOutcome {
  result: ToolResult;
  truncated?: { path: string; preview: string }; // 超限落盘留路径（tools-approval §1.1；path 相对会话目录，如 `artifacts/<callId>.txt`——D-085）
  durationMs: number; // execute 段真实耗时；未到 execute 的链前拒/解析拒为 0（审计事实不造假）
}

interface ToolFilter {
  include?: readonly string[];
  exclude?: readonly string[];
}

interface ToolsService {
  register(tool: ToolDefinition): Disposable;
  project(filter?: ToolFilter): WireToolSchema[]; // 模型可见清单（声明式过滤）
  isConcurrencySafe(name: string): boolean | undefined; // D-039 默认放行层查询
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome>;
  // 批执行（loop 的每步调用入口）：连续 isConcurrencySafe 并行（上限 10），其余串行；结果按原顺序回写
  run(calls: readonly ToolCall[], ctx: ToolContext): Promise<ToolOutcome[]>;
}

// `tools/pre-execute` waterfall 值：监听者经 mergeGateVerdict 合并表态（deny > ask > allow，单调）
interface GateVerdict {
  tool: string;
  args: unknown;
  verdict: "allow" | "deny" | "ask";
  by?: string; // 谁表的态（排查用）
  reason?: string;
  turn?: string;        // 管线从 ToolContext 填（hooks 落账 turn——hooks 批 2026-12-17 增补）
  signal?: AbortSignal; // 管线从 ToolContext.signal 填（钩子进程随回合取消——hooks 批增补）
  callId?: string;      // 本次调用 id（hooks payload `tool_use_id` 来源——hooks 批增补）
}
function mergeGateVerdict(
  prev: GateVerdict,
  next: Pick<GateVerdict, "verdict"> & Partial<Pick<GateVerdict, "by" | "reason">>,
): GateVerdict; // 单调合并：deny > ask > allow；后注册者不得放宽先注册者的表态（tools-approval §2.1）

// `tools/post-execute` waterfall 值：监听者可检视/替换结果（附加上下文）
interface PostExecuteValue {
  call: ToolCall;
  outcome: ToolOutcome;
  turn?: string;        // 同 GateVerdict（hooks 批增补）
  signal?: AbortSignal; // 同 GateVerdict（hooks 批增补）
  callId?: string;      // 同 GateVerdict（hooks 批增补）
}

type Decision = "allowed-once" | "rejected" | "cancelled" | "unavailable";

/** 判定结果（D-087）：feedback 只在用户拒绝时在场；deniedBy 区分用户拒绝与策略拒绝 */
interface PermissionResult {
  decision: Decision;
  feedback?: string; // 用户说明（≤4096 码点；随工具结果回给模型，与 approval/decided.feedback 同源）
  deniedBy?: "user" | "policy"; // policy = 链外硬拒 / deny 规则 / hook deny；缺省按 policy
}

/** 审批载荷（D-046 定稿 + R202 补 callId）：引擎一字不加工；显示折叠归界面 UI */
interface PermissionRequest {
  tool: string;
  args: unknown; // 完整原样
  reason?: string;
  callId?: string; // 真实 tool/call id（tools 管线填；approval/asked 原样落账，卡片超限回查用）
}

// 审批策略（D-013①：只管规则与 fail-closed，不碰 UI）
interface ApprovalOptions {
  signal?: AbortSignal;
  /** 闸门抬高下限（tools-approval §2.1）：pre-execute 监听者表态 ask → 默认放行层不得自动通过 */
  floor?: "ask";
}
interface ApprovalService {
  requestPermission(req: PermissionRequest, opts?: ApprovalOptions): Promise<PermissionResult>;
}

// 交互通道（D-013①）：引擎所在进程的宿主实现（①=server；③=cli / sdk 嵌入方，sdk 自带缺省实现；
// 测试与 examples 用 mock 自动应答）。R184 起两类交互：approval（工具执行前裁决）与
// question（模型执行中提问——专用工具 ask_user，答案即工具结果的来源；与审批分离：权限请求
// 是闭合裁决，澄清表单是自由输入，两种产品概念）。
interface QuestionOption {
  label: string; // 1–5 词
  description?: string;
}
interface QuestionSpec {
  id: string;
  question: string; // 完整问句
  header?: string; // chip 短标签（≤12 字符）
  options?: QuestionOption[]; // 2–4 个；缺省 = 纯自由文本题
  multiSelect?: boolean;
}
interface QuestionAnswer {
  id: string;
  selected: string[]; // 空数组 = 明确跳过
  custom?: string; // 自定义输入（指令性：工具描述要求模型不自带 Other，引擎不校验——D-085；客户端恒提供；≤2000 字符、码点计长，UI/REST/引擎/账本同源上限——R186）
}

type InteractionRequest =
  | { kind: 'approval'; requestId: string; toolName: string; args: unknown; reason?: string }
  | { kind: 'question'; requestId: string; toolName: string; questions: QuestionSpec[] };

type InteractionAnswer =
  | {
      kind: 'approval';
      requestId: string;
      decision: Decision;
      scope?: 'session' | 'project';
      feedback?: string; // 拒绝说明（D-087）：仅 rejected 有效；落 decided.feedback 并进工具结果
    }
  | { kind: 'question'; requestId: string; answers: QuestionAnswer[] }
  | { kind: 'question'; requestId: string; cancelled: true };

interface InteractionService {
  ask(req: InteractionRequest, signal?: AbortSignal): Promise<InteractionAnswer>;
  settle(requestId: string, answer: InteractionAnswer): boolean; // 幂等，先答者赢；种类必须与挂起请求一致
  knows?(requestId: string): boolean; // 该 id 曾为本服务所知（挂起或已答）——settle false 后区分「已答过」与「从不存在」（REST 对后者 404，R175）；可选，缺省实现可缺
  listPending(): readonly InteractionRequest[]; // 断线 / 刷新重放（P5）
}

/** 跨会话权限规则（tools-approval §3.1 permissions.json；deny 压倒一切，链首） */
interface PermissionRuleMatch {
  tool: string;
  commandExact?: string;   // 整串相等（R198：卡上「允许此命令」落点）
  commandPrefix?: string;  // 手写规则能力
  commandContains?: string; // 手写规则能力（多约束同时在场须全部满足）
  pathExact?: string;      // 会话 cwd 归一的相对路径（D-087：write/edit 卡上「允许此路径」落点；write↔edit 互相命中）
}
interface PermissionRule {
  match: PermissionRuleMatch;
  decision: "allow" | "deny";
}

/** 权限规则快照（R198：权限菜单数据源；会话级 = 账本折叠，项目/全局 = 配置文件） */
interface PermissionSnapshot {
  session: { rules: PermissionRule[]; tools: string[] }; // tools = 工具级本会话允许（MCP 等无精确参数的工具）
  project: PermissionRule[];
  global: PermissionRule[];
}

/** 规则文件状态（R199 管理面）：ok / 文件缺失 / 存在但读不了或不是合法 JSON 对象 */
type PermissionFileStatus = "ok" | "missing" | "corrupt";
interface PermissionRulesView {
  path: string;
  status: PermissionFileStatus;
  rules: PermissionRule[];   // 窄化 + 去重后
  invalidCount: number;      // 文件里有、形状非法被丢弃的条目数（管理提示，不进匹配）
}
interface PermissionProjectSummary {
  id: string;                // projects.json 的稳定 id（不是目录名；路由身份）
  key: string;               // --<slug60>-<hash8>--（路径拼接前过 isProjectKey）
  cwd: string;
  name: string;              // displayName（左栏同源）
  allowCount: number;
  denyCount: number;
  status: PermissionFileStatus;
}
interface PermissionProjectsView { projects: PermissionProjectSummary[]; currentId?: string }
interface PermissionProjectView extends PermissionRulesView { id: string; key: string; cwd: string; name: string }

// R199：规则规范键（decision + tool + 三命令约束；键序/未知字段无关）——添加幂等、
// 文件删除、账本撤销、UI key 共用。
function permissionRuleKey(rule: PermissionRule): string;
function samePermissionRule(a: PermissionRule, b: PermissionRule): boolean;

// 配置面（D-013②）：宿主实现（config-loader）；llm / approval 不直接读 env 或文件
interface ConfigService {
  readonly cwd: string;
  model(id?: string): Promise<ModelConfig>;        // 只含能力字段（contextWindow 等），不含密钥
  credential(providerId: string): Promise<string>; // 仅 llm 适配器调用
  get<T>(key: string): Promise<T | undefined>;     // 插件自有配置段（settings.json plugins.<id>.options
                                                   //  与项目 henira.config.ts options 合并，项目优先）
  permissionRules(): Promise<readonly PermissionRule[]>;        // 全局 permissions.json（approval 经此读，§3.1）
  projectPermissionRules(): Promise<readonly PermissionRule[]>; // 项目 <projectDir>/permissions.json（R198；缺项目目录 = 空表）
  addProjectPermissionRule(rule: PermissionRule): Promise<void>; // 追加项目规则（卡上「本项目允许此命令」；同条幂等，2 空格格式化落盘）
}
// R199 管理面的任意项目/全局规则读取与删除走 config-loader host helpers
// （readPermissionRules / addPermissionRule / removePermissionRule + project/globalPermissionsPath），
// 协议 ConfigService 不扩——approval 插件仍只有「读两表 + 追加项目规则」。

/** 权限模式两值（D-080）：ask = 改动前询问（默认、fail-closed）；full = 完全访问
 *  （审批水瀑之后自动放行；硬拒清单 / deny 规则 / hook deny 不受影响） */
type PermissionMode = "ask" | "full";

/** 每次提问携带的覆盖（模型/思考/权限按次绑定；会话级记忆只做 composer 回填——权威在请求） */
interface PromptOptions {
  modelId?: string;
  reasoningEffort?: ReasoningEffort;
  permissionMode?: PermissionMode; // 缺省 = ask；随 turn/start 落账（旧账本无字段同义）
}

/** turn/end.reason 7 值（session.md §2.4 同源）；interrupted / forked 只由 session 补写产生，loop 不发 */
type TurnEndReason =
  | "completed"
  | "aborted"
  | "blocked"
  | "error"
  | "max-tokens"
  | "interrupted"
  | "forked";

interface QueuedPrompt {
  id: string;
  kind: "prompt" | "compact"; // D-092：手动压缩与消息同一条 FIFO；compact 项消费时走压缩 worker、不投影 user row
  text: string; // prompt = 正文；compact = COMPACT_COMMAND（"/compact"——协议常量：队列项文本 / 界面入口 / 输入框提交路径的首词识别同一来源，D-092）
  steer: boolean; // true = "立即发送"插话条目（下一 step 边界进场，D-045；只对 prompt 生效）
  modelId?: string; // 覆盖随条目持久化（queue.json；冲刷按原选择开新回合）
  reasoningEffort?: ReasoningEffort;
  permissionMode?: PermissionMode; // D-080 同上
  /** 展示/模型面分离（commands 三次修订）：条目级合成文本——冲刷开回合时落
   *  user/message.modelText（content 恒存用户原文；derive 组装优先生效） */
  modelText?: string;
  instructions?: string; // compact 项的用户说明（≤2000 码点，consumed by compaction worker）
}

// run() 产出的回合事件流（增量变体走 16ms 攒批；结构事件永不攒批——[opencode]
// `publish-llm-event.ts:289` "block starts are not batched" 同规）。定稿 2026-11-16。
type LoopEvent =
  | { type: "text-delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  | { type: "tool-started"; callId: string; name: string }
  | { type: "tool-finished"; callId: string; name: string; isError: boolean }
  | { type: "approval-requested"; requestId: string; tool: string; reason?: string }
  | { type: "turn-ended"; reason: TurnEndReason }
  | { type: "error"; message: string };

interface LoopService {
  run(prompt: string, signal?: AbortSignal, opts?: PromptOptions & { source?: string }): AsyncIterable<LoopEvent>; // 开启一回合并流出事件（opts 含 modelText 等——与 send 同参，commands 三次修订）
  send(prompt: string, opts?: {
    steer?: boolean;
    /** 展示/模型面分离（commands 三次修订 2026-12-16）：账本 `user/message.content` = 展示文本
     *  （投影行原样渲染 + token 高亮），`modelText` = 模型面文本（derive 组装优先生效，缺席 =
     *  用 content，老账本零破坏）——斜杠命令合成形态：展示用户原文、模型收展开合成。
     *  [dsh] command/run Log-only + 原样用户行同构（展示与模型面分离）。 */
    modelText?: string;
  }): Promise<QueuedPrompt>;
  //   闲时 = 直接开新回合（事件照常落账本；无返回 iterable——消费者经总线 / 会话事件观察）；
  //   忙时入队（queue.json 持久化，重启恢复，D-045）；steer=true 忙时直接以插话身份入队
  pending(): QueuedPrompt[]; // 当前排队条目快照（排队卡 UI 数据源；投影态非账本事实）
  enqueueCompact?(instructions?: string): Promise<QueuedPrompt>; // 手动压缩作为队列意图入队（D-092；队尾追加；队列空且闲时入队即消费）
  registerCompactWorker?(worker: (entry: QueuedPrompt) => Promise<"completed" | "skipped" | "failed" | "interrupted">): void;
  //   ↑ 压缩插件启动时注册；未注册时队头 compact 项被丢弃并广播（不悬死队列）
  steer(entryId: string): Promise<boolean>; // 队列条目"插话"升格（不打断当前，下一 step 边界进场；compact 项返回 false）
  promote(entryId: string): Promise<boolean>; // 立即发送（抢占式）：停止当前回合 + 以该条开新回合（模型/思考随行）；剩余条目原位留守、回合末自动续冲、不产生冻结态；不存在 false
  remove(entryId: string): Promise<boolean>; // 删除排队条目（排队卡行级操作）；不存在 false
  paused(): boolean; // 队列是否处于「中断冻结」态（UI 暂停横幅判据；投影态非账本事实）
  parked(): boolean; // v2.1 宿主暂停 cancel 后的 park 态（待办保留、等下一次唤醒；不是 queuePaused 冻结；UI 排队胶囊可见判据）
  resume(): Promise<boolean>; // 恢复冻结队列冲刷：取队头开新回合；闲时才可，无事可做 false
  interrupt(signal?: AbortSignal): Promise<void>; // 中止当前回合（turn/end{aborted, cause:'user'}；队列非空 = 冻结不冲刷）；同时广播 compaction/stop 中断在途手动压缩
  cancelCurrentTurn(): Promise<void>; // v2.1 宿主暂停取消（dsh agent.cancel({keepInbox:true}) 对应）：中止当前回合并等链收尾；不置 queuePaused、不发 compaction/stop；pending park 等下一次唤醒（新用户 send/resume/run/promote）；无在跑链 no-op
  contextUsage(): ContextReading | undefined; // 本会话余量读数（每步重算；停用压缩件照常成立）
  restoreContext?(): Promise<void>; // 重启恢复（§4.11）：宿主装配历史会话后各调一次（懒挂载 #attach 与 fork 子会话）；无活态读数才按账本重算并广播（可选实现）
  isBusy(): boolean; // 回合/冲刷链在跑（含回合间空窗）——手动压缩等待判据
}

// 命令收集（D-025 定形状；D-102 修订——list 同步化 / expand undefined 同形 / 加 kind 去 path，
// 修订声明见 commands.md §4）：官方 plugin-commands 实现并占 `commands` 槽位；宿主只消费
interface CommandInfo {
  name: string;              // 不含前导 /；kebab-case（消解后赢家名 = 文件名 stem）
  description: string;       // frontmatter 原文（≤1024）
  argumentHint?: string;     // frontmatter argument-hint 透传（纯展示不校验）
  kind: "prompt" | "action"; // prompt = 文本展开直发；action = 客户端动作立即执行
  source: string;            // builtin 或 插件包 id（消解赢家所在包）
}
interface CommandService {
  list(): CommandInfo[];                                // 消解后清单（builtin 先 + 码点序）；装配期扫描内存缓存；永不 reject；子会话与主问同表（commands.md §4 七次修订，header.subagent 自查已删——原「空表」口径废止）
  expand(name: string, args: string): string | undefined; // $ARGUMENTS 替换（args trim）；未知 / action → undefined
}

// 事件注册表：开放 map（P1）；校验器 = 最小 duck 接口（D-051：protocol 零依赖、
// 只认"会 safeParse 的校验器"，不认 schema 库牌子；官方 21 变体由 session 包用 zod 实现）
interface EventValidator {
  safeParse(data: unknown):
    | { success: true; data: unknown }
    | { success: false; error: unknown };
}
const SessionEventRegistry: Map<string, EventValidator>;   // 官方注册基础变体，插件可追加
// 派生清单（禁止手抄，P9-5）：KNOWN_EVENT_TYPES、schema 反查表均由此生成
```

## config-loader —— 装配翻译（定稿，D-011 / D-015 / D-016）

```ts
// ── 官方默认预设（出厂清单）：无 config 文件时的装配来源 ──
interface PluginEntry {
  id: string;                        // 稳定标识：官方插件 id / 已装插件目录名
  definition?: ServiceDefinition;    // 引擎插件装配物；纯内容包省略（不占槽位，由读者扫目录）
  options?: Record<string, unknown>; // 插件参数（settings 与项目 options 合并后由 config-loader 填入）
}
// defaultPreset 共 27 条：当前官方 27 个引擎插件包（内圈 6 + 外圈 21）的全部；界面件 9（web-ui + ui-*）
//   由 web 宿主装载（D-043），不进 preset；全部 id-only（definition 由宿主 / examples 装配时注入运行参数，D-016①）；
//   已装内容包只以 id + options 出现在装配结果里，供读者按开关过滤。
export const defaultPreset: PluginEntry[];   // 官方插件目标 27 个（✅ 全部落码——skills / commands / hooks 已随 M6 hooks 批落码，2026-12-17；D-112 起分内圈 6 + 外圈 21 两层）；想基于默认改 = import 后 spread,
                                             // 不设 add/remove 补丁语法（TS 代码即补丁机制）
export const bundledSkillDirs: string[];     // 官方随包技能目录清单（D-026，读者按清单扫）

// ── 项目根目录 henira.config.ts（开发者手写，进 git；普通用户不碰）──
//   import { defaultPreset } from '@henira/config-loader';
//   export default defineConfig({ plugins: [...defaultPreset, myPlugin] })
defineConfig(cfg: HeniraConfig): HeniraConfig;   // 纯类型辅助，零运行时逻辑

interface HeniraConfig {
  model?: string;                      // 本项目固定模型（缺省听全局 settings.json）
  plugins?: PluginEntry[];             // 基础插件清单；缺省 = defaultPreset
  options?: Record<string, unknown>;   // 本项目插件参数（键 = 插件 id）；项目优先于全局
}

// ── 全局 ~/.henira/config/settings.json（界面上点、程序写、不进 git，见 data-directory.md §2.3）──
//   { version, model?, permissionMode?: "ask"|"full",
//     plugins?: { <id>: { enabled?, options?, origin?: "npm"|"ai", engineWaiver?, confirmedVersion?, mcpFingerprint?, hooksFingerprint? } },
//     ui?: { theme?, locale?, preview?: { file?: "panel"|"modal", image?: "panel"|"modal" } } }
//   plugins.<id> 字段见 data-directory.md §2.3：enabled 缺 key = 启用；options 经 ConfigService 下发；
//   origin = 安装来源章（D-112 批 4）；engineWaiver = engines.henira 豁免（D-112 批 1）；三类指纹 = 放行记录（D-111）；
//   旧 version 字段读侧忽略（版本钉已随 D-112 批 1 退役）。
//   permissionMode = 新会话默认权限档（D-080；会话显式记忆优先——ui-state）
//   ui.preview = 预览打开方式（R188）：缺省 file=panel（右侧）、image=modal（弹窗）；
//   按内容类型各自可设，深合并（只改 image 不丢 file）——设置 → 外观页两行分段控件。
//
// 装配三步（每次装配执行，D-016）：
//   ① 基础清单 = cfg.plugins ?? defaultPreset
//   ② 加已装目录里的插件（~/.henira/plugins/ 与项目 .henira/plugins/；同 id 不重复算，同名项目盖用户级；
//     壳核心 15 个 id（内圈 6 + 界面件 9）保留拒装，外圈官方 id 不保留——盘上同 id = 换装，D-112；v1 只扫用户级）
//   ③ 去掉 settings.json 里 enabled: false 的（壳核心 15 不可停用 / 卸载，D-112）
// 装了就生效（D-105 决定 7）：内容槽装完即时可见；放行卡放行 / 启停 / 卸载 / 选项写入后运行中会话回合边界重挂
//   （软重启，账本 / 投影零接触）。换官方件现行路：外圈 = 卸旧装新（npm 第二来源，D-112）；开发者
//   henira.config.ts 显式写清单与槽级覆盖（plugins.md §7.3/§7.4）保留；同 id + engine/ 经确认卡替换的旧路已退役（D-112 批 3）。
// 服务件与工具件同为清单条目；工具件声明注入的服务不在装配结果里 → 该件不装载 + 告警（D-049 装配层预检）。
//
// ── 常见改法（D-022：不设补丁语法，TS 表达式就是补丁）──
//   plugins: [...defaultPreset.filter(p => p.id !== 'plugin-shell'), myShell]   // 换一个
//   plugins: [...defaultPreset, myPlugin]                                       // 加一个
//   plugins: defaultPreset.map(p => p.id === 'plugin-loop' ? myLoop : p)        // 整只替换
// 同一槽位两个插件 = use() 立即报错（不静默后者赢）。

loadConfig(root: string): Promise<HeniraConfig>;          // 读 henira.config.ts + settings.json + 最小校验
applyConfig(harness: Harness, cfg: HeniraConfig): void;   // 翻译成 .use() 调用
```

## tools / approval（官方插件实现，签名经槽位接口暴露）

- **定稿形状全部在 protocol 段**（2026-11-16）：ToolDefinition / ToolContext / ToolResult / ToolOutcome / PermissionRequest / Decision / PermissionRule / GateVerdict（`tools/pre-execute` waterfall 值 + mergeGateVerdict 单调合并）/ PostExecuteValue（`tools/post-execute` waterfall 值）；
- `defineTool(def): ToolDefinition` —— 类型推断辅助，住 `@henira/plugin-tools` 出口（不进 protocol，D-013③）；
- 官方插件直写 JSON Schema（dsh 同款），不建转换糖；execute 入参不靠 schema 推导 TS 类型（松散 args + 引擎校验 + 工具测试钉）；装载期校验非法 schema → 插件跳过 + 告警（接 D-029）；
- ToolResult 带 `__` 前缀带外通道（P4）：`__meta` 等由 loop 路由，不进模型上下文；E5 起工具件亦经此带 per-tool 卡 UI 元数据（kind 开放集，账本 tool/result.meta → ToolRowOutput.meta，出口尺寸闸 256KB）。

## ask-user（官方插件；R184）

> 机制照 dsh 的 `ask_user_question` 行为层：普通工具调用，execute 一直 await 到用户答复——**答复即工具结果**；与审批通道分离（权限请求是闭合裁决，澄清表单是自由输入，复用会压扁语义）。卡片语义照 ZCode：无预选 / 自动自定义输入末位 / 逐题分页 / 首题 Esc 取消、后题回退 / IME 组合不误提交。

- 工具 `ask_user`：`isConcurrencySafe: true`（无副作用，且必须绕过审批默认链——否则提问前先弹审批卡）。入参 `questions` 1–4（`id` / `question` / `header`≤12 字符 / `options` 2–4 `{label, description?}` / `multiSelect`）；运行时校验 id 与 option label 唯一。
- 挂起/收答：append `question/asked` → `interaction.ask({ kind:"question" })` → append `question/settled`。用户取消 / 回合 abort / 交互服务缺席 → settled `cancelled` + 工具 Error 结果，**回合继续**（模型可自行判断或重问）；无墙钟自动收口——重启由 session repair 补 `question/settled{invalidated}`。
- 结果：模型可见文本逐题「问题 → 答案（跳过）」；`__meta = { kind:"ask_user", questions, answers?, cancelled? }`（痕迹卡数据源，不进模型上下文）。
- 装配：`plugin-ask-user` 进 defaultPreset（可停用；D-112 起可卸载——外圈安装件走 npm 第二来源）；inject `session` / `tools` / `interaction`。

## 能力服务与注入装载（D-049）

> 机制骨架已定（kernel `ServiceDefinition.inject` + `start()` 静态检查）；本节定**能力服务**的规矩与装载语义。各服务契约小节落码前在本文件定稿（活文件），**此处只记名与归属，不写实现**。

- **官方插件对外能力一律服务**（单消费者亦然，无第二种写法）；跨包共享必经服务；第三方插件同权提供与消费；
- 注入声明在引擎模块导出：`export const inject = ['fs', …]`；manifest 不复写（单一事实源）；
- **装载语义两级**：装配层预检——声明注入的服务无提供者 → 该引擎件不装载 + 告警（不挡其他插件）；进到 kernel 的 inject 静态检查是最后防线（`start()` 一次报全）；
- 替换两级粒度：换工具件（工具盖）或换服务件（服务盖，全体工具件跟着换实现）——D-112 批 3 起整包替换通道退役，外圈换装 = 卸旧装新（plugins.md §6.5），槽级覆盖见 plugins.md §7.4；装载失败自动回落官方、确认门（D-111 放行卡）照旧；
- `SlotMap` 随各服务契约定稿扩项；服务清单开放不封顶。

| 服务                                                                                                    | 提供者                                                                                                                                                   | 契约定稿时点                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fs`（文件能力 + 路径围栏）                                                                             | `plugin-fs`（服务件）                                                                                                                                    | ✓ 已定（D-065，批 B）                                                                                                                                            |
| `shell`（命令执行能力）                                                                                 | `plugin-shell`（服务件）                                                                                                                                 | ✓ 已定（D-065，批 B）                                                                                                                                            |
| `workingDirectory`（每会话 cwd）                                                                        | **不设独立件（D-065）**——cwd 链路已通（SessionHeader → ConfigService → ToolContext），fs / shell 服务 inject config 取 cwd；shell cwd 持久化需求出现再立 | —                                                                                                                                                                |
| `todo`——**不设服务**（todo 批落码实证：无跨包消费者，无名件先例同 breaker；清单消费方全走账本事件重放） | `plugin-todo`（D-099，已落码 2026-12-13）                                                                                                                | —（原「M5 落码前」随落码批撤销）                                                                                                                                 |
| `goal`（长时目标生命周期服务——server 端点唯一跨包消费者）                                               | `plugin-goal`（D-099，契约见本文件 goal 段）                                                                                                             | ✓ 已定（2026-12-14，goal.md v1.1 同批——GoalService 槽位 + `goal/change` 事件 + queue v3 + `loop/idle` 缝 + UI 活态）                                             |
| `attachments`（会话附件存储 admit / confirm / discard / resolve——`attachments/` 唯一写者）              | `plugin-attachments`（D-108，契约见本文件 attachments 段）                                                                                               | ✓ 已落码（2026-12-24 附件批——REST 三端点 + queue v4 + read 图片分支在 plugin-fs 同批）                                                                           |
| `subagents`（子智能体编排）                                                                             | `plugin-subagent`（服务件；工具件 `plugin-subagent-tools`）                                                                                              | ✓ 批 1 已落码（2026-12-03；设计 [subagent.md](./subagent.md) v1.4 已批准——四家亲证复核 + 独立盲审 + 所有者拍板审批/提问一律不问 §3.9；契约见本文件 subagent 段） |
| `agentHost`（子智能体运行时工厂）                                                                       | 宿主（server / SDK runtime；非官方插件）                                                                                                                 | ✓ 批 1 已落码（2026-12-03，双形态同构；契约见本文件 subagent 段）                                                                                                |
| `web`（搜索 / 抓取）                                                                                    | `plugin-web`（服务件，内置 http 抓取 provider；搜索源在 web-search-deepseek / web-search-tavily / 第三方 provider）                                      | ✓ 已定（D-096，2026-11-28 提前批）                                                                                                                               |
| `skills`（技能目录）                                                                                    | `plugin-skills`                                                                                                                                          | M6 随设计文档                                                                                                                                                    |
| `commands`                                                                                              | `plugin-commands`（D-025 已是服务）                                                                                                                      | 已定                                                                                                                                                             |
| `mcp`（MCP 连接与工具转接）                                                                             | `plugin-mcp`（服务件，D-064）                                                                                                                            | 已定（C5 批）                                                                                                                                                    |

## mcp（官方插件；对外形状 = McpService，D-064）

> 契约定稿（2026-11-19，C5 批）：plugin-mcp 按插件包 `mcp/*.json` 声明连接外部 MCP server（stdio / streamable HTTP，官方 `@modelcontextprotocol` SDK），把其工具转接进 tools 注册表。服务形状刻意最小——useResource 数据泵（plugins.md §4）的宿主单跳落到这里；资源 / 提示模板 / 采样等其余 MCP 能力不进 v1（50-open 挂账）。

```ts
interface McpService {
  /** 调一个已连接 server 的工具（useResource 数据泵单跳）；server 未声明 / 未连接 → 抛错 */
  call(
    target: { pluginId: string; server: string; tool: string },
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult>;
}
interface McpCallResult {
  content: string; // text 内容按序 join；image / audio 等非文本项以占位行计入（blob 落盘挂账）
  isError?: boolean; // MCP isError 结果原样透传
}
```

- **连接语义**：会话装配时异步连接（不阻塞开屏）；连上 → `tools/list` → 注册进注册表；`list_changed` → 重列、**整代原子换注册**（失败保旧代；sync 单队列串行防交错）；有界退避（1s × 2，3 次）耗尽 → 注销该 server 全部工具 + 告警，新会话重来；stdio 死亡不自动 respawn（新会话重连，同生态惯例）；
- **工具命名**：模型可见名 `mcp__<server>__<tool>`；非法字符 → `_`、超 64 截断并追加短哈希防塌缩；server 名跨插件按 D-032 链去重（同层 id 字典序赢 + 告警）；同 server 内规范化后撞名 → 后者跳过 + 告警；
- **审批**：MCP 工具 `isConcurrencySafe` 缺省 false → 无规则命中走 `approval/request` 弹卡（外部 server 默认过目；D-039 判定链不变，无 MCP 特例）；
- **凭据与展开（D-030）**：`mcp/*.json` 的 env / headers 值支持 `${credential:名}` 引用——宿主从 `config/credentials.json` 展开后**内存传递**；缺失 → 该 server 跳过 + 告警、**不 spawn**（fail-closed）；`${HENIRA_PLUGIN_ROOT}` / `${HENIRA_PROJECT_DIR}` 与生态别名（plugins.md §4 模板变量）在 command / args / env / url / headers 展开；command 为含路径分隔符的相对路径时相对插件包目录解析，裸命令名走 PATH；
- **stdio 环境**：父环境清洗（剔名称匹配 `KEY|PASSWORD|SECRET|TOKEN` 与 `HENIRA_*` 的变量）后合并声明 env（防环境侧信道，声明 env 显式项总赢）；
- **密钥不出服务**：plugin-mcp 不接触 credentials.json，不回显任何密钥；`type: "sse"` 声明 → 跳过 + 告警（挂账）。

## fs / shell（官方插件；对外形状 = FsService / ShellService，D-065）

> 契约定稿（2026-11-20，批 B）：能力服务化（D-049）的首两族——文件能力 + 路径围栏住 `fs` 服务（**围栏跟着能力走，注入者皆受**），命令执行能力住 `shell` 服务；工具件（fs-tools / fs-search / shell-tools）只是适配器，格式化归工具件、能力与守卫归服务。**第二实现思想实验**（D-049 契约要求）：FsService 进出全为字符串 / 结构化数据、零 Node 句柄零流 → 沙箱 fs 同槽替换时围栏从「区外问」变硬 containment，工具件与注入者零改动；ShellService 契约零 child_process 类型、env 显式 map、结果纯数据 → 远程 shell（SSH）同形可换。后台任务 / 持久会话属实现细节，不进 v1 契约。

```ts
// ── fs 槽（plugin-fs 提供；工具件与第三方件注入同一份）──────────────
/** 围栏放行通道：区外访问经判定链问（floor:"ask" 抬高默认放行层）——服务不绕链直问 interaction */
interface FsGate {
  /** 调用方工具名与原始 args（区外弹卡 PermissionRequest 用） */
  tool: string;
  args?: unknown;
  signal?: AbortSignal;
  requestPermission(req: PermissionRequest, opts?: ApprovalOptions): Promise<PermissionResult>;
}

interface FsService {
  /** 解析相对路径（相对会话 cwd）+ 区内 / 区外判定（词法；win32 大小写不敏感；~ 展开到 home） */
  resolve(path: string): { absolute: string; inside: boolean };
  read(
    path: string,
    gate: FsGate,
    opts?: { offset?: number; limit?: number },
  ): Promise<FsReadResult>;
  /** 已存在的文件必须先 read（未见 / stale / 部分读三类守卫住服务层）；新建自动建父目录 */
  write(path: string, content: string, gate: FsGate): Promise<{ created: boolean; path: string }>;
  /** old_string 唯一性强制（>1 命中且未 replace_all → 抛错带计数）；LF 归一匹配、保留原换行符；
   *  混合换行文件只受理单行编辑（多行 old 报 mixed_line_endings） */
  edit(
    path: string,
    op: { old: string; new: string; replaceAll?: boolean },
    gate: FsGate,
  ): Promise<{ replacements: number; path: string }>;
  /** 跳 .git/.hg/.svn/node_modules；上限 100、mtime 降序、绝对路径返回、total 恒为命中全量 */
  glob(pattern: string, gate: FsGate, opts?: { path?: string }): Promise<FsGlobResult>;
  /** JS 引擎（零外部二进制）；path 可为目录或单文件；output_mode 三态；跳二进制与 >10MB 文件 */
  grep(pattern: string, gate: FsGate, opts?: FsGrepOptions): Promise<FsGrepResult>;
}
```

- **围栏语义（唯一强制点在服务层）**：区内直行——判定链照常（凭据 / 灾难硬拒不受影响，读类走默认放行层）；区外 → 服务调 `gate.requestPermission(req, { floor: "ask" })`，放行才继续、否则抛错。**区外 write / edit 会见两张卡**（工具链卡 + 区外卡）——有意为之：区外是显式二次确认，fail-closed 优先于卡片数量；词法围栏是给模型的护栏不是对抗恶意进程的沙箱（审批链才是闸；symlink 真实归属检查挂账）；
- **读态守卫**：服务按会话记忆读过的文件（mtime 快照）——write / edit 已存在文件前必须 read；文件在读后被外部改动（mtime 变）→ 拒并提示重读；部分读（从中间起读 / 未读到尾 / 字节帽截断）不满足覆盖条件——显式 limit 若实际覆盖到文件尾不算部分读；write / edit 成功后刷新读态（模型无需回读）；
- **read**：默认 / 上限 2000 行、每行 2000 字符截尾、选区 50KB、**整文件 >50MB 先帽后读直接拒**；二进制（NUL 探测）→ 报错；空文件提示；截断尾注带 `offset` 续读提示；
- **grep/glob 参数与帽**：见 D-065 决定 2/3；grep 的 `path` 可为目录或单个文件；regex 非法 → 报错（建议转义）；`No matches found` / `No files found` 空态固定英文。

```ts
// ── shell 槽（plugin-shell 提供）──────────────────────────────────
interface ShellRunSpec {
  command: string;
  shell: "bash" | "powershell";
  cwd?: string; // 缺省 = 会话 cwd；目录不存在 → 抛错
  timeout?: number; // ms；默认 120_000、上限 600_000（钳制）
  env?: Record<string, string>; // 显式覆盖（本地实现合并父环境之上；远程实现原样传递）
  // ── hooks 批增补（2026-12-17，hooks.md §3/§13；随批落码）──
  stdin?: string; // 写入子进程 stdin 后关闭（hooks 灌事件 JSON 用；缺省不接管道）
  envMode?: "inherit" | "explicit"; // 缺省 inherit = 现状（合并父环境）；explicit = spec.env 即全量环境、不并父环境——hooks 传清洗后 env 用（mcp stdio 同款清洗面）
  argv?: { file: string; args: string[] }; // argv 直启（与 command 互斥；不经 shell 词法——hooks process 型；远程实现同形纯数据）
}
interface ShellRunResult {
  exitCode: number | null; // null = 被信号杀死
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  signal?: string;
  stdoutTruncated?: boolean; // 服务层每流尾部保留 20KB——丢弃头部时置位
  stderrTruncated?: boolean;
}
interface ShellService {
  run(spec: ShellRunSpec, gate: FsGate): Promise<ShellRunResult>;
}
```

- **每次新 spawn**（无持久会话、无 cwd 持久化——挂账）；stdout / stderr 分开捕获（渲染分节归工具件）；
- **超时 / 中断都杀进程树**：win32 `taskkill /T /F`；posix detached + 负 pid（TERM → 3s → KILL——吞 SIGTERM 的进程不会让调用挂死）；超时结果 `timedOut: true` + 已有输出照返；
- **非零退出码不是 isError**：`[exit code: N]` 计入内容由模型判读；spawn 级失败（命令不存在等）→ isError；
- **env**：父环境 + 输出净化覆盖（`NO_COLOR/TERM/PAGER/GIT_PAGER`）+ `HENIRA_PROJECT_DIR`，spec.env 显式项总赢；**不洗敏感名**——shell 以用户身份跑（审批链是闸），与 MCP stdio 的清洗（防外部 server 侧信道）是两个场景。hooks 属 MCP 场景（事件上自动执行、无逐次审批）——读者件以 `envMode:"explicit"` 传清洗后 env（剔 `KEY|PASSWORD|SECRET|TOKEN` 与 `HENIRA_*` 后并入 `HENIRA_PROJECT_DIR`，mcp stdio 同款正则）；
- **可执行文件解析（2026-12-13 Windows 修订）**：posix 走 PATH 的 `bash`；**win32 必须解析 Git Bash**——PATH 上的裸 `bash` 通常是 WSL 启动器（`C:\Windows\System32\bash.exe`，另一位是 `WindowsApps\bash.exe` 存根），它不认 Windows 盘符路径与会话 cwd，症状是 `node`/`npx` 全找不到。解析顺序：①`ProgramFiles` / `ProgramFiles(x86)` / `%LOCALAPPDATA%\Programs` 下的 `Git\bin\bash.exe`；②PATH 里每个 `git.exe` 反推安装根（`<root>\bin\bash.exe` 且 `<root>\git-bash.exe` 双证，防代理 shim）；③PATH 上的非 System32/WindowsApps `bash`（MSYS2 / Cygwin 兜底）；④都没有 → 可行动错误（装 Git for Windows 或改用 powershell）。参照 [zcode] `apps/zcode-cli/packages/adapters/src/exec/bash-shell-provider.ts:209-226` + `packages/shared/src/node/windowsGitBashDiscovery/discovery.ts:10-13,77-90`（固定路径 + git 反推 + 注册表，找不到回落 cmd）；[dsh] 直接 spawn `bash`（`packages/shell/bash-local/src/index.ts:188`）——Windows 上没做发现，我们比它多做一层。

## subagent（官方插件族；对外形状 = SubagentService + AgentHostService，M5 批 1 定稿、批 2 补齐）

> 设计依据 [subagent.md](./subagent.md) v1.4（已批准 2026-12-03）；本节 = §19 八项 + 批 2 落码的定稿记录。两个槽：`subagents`（plugin-subagent 服务件）与 `agentHost`（宿主 server / SDK runtime 双形态同构提供）。深度 1 是结构锁：子 harness 不装 plugin-subagent(-tools)，工具注册面白名单（`toolsPlugin({ registerAllow })`）= 执行侧强制（被剔工具强行调用报 unknown tool）。审批永不问：`approvalPlugin({ neverAsk: true })` 不接 interaction 槽，边界自动拒 `reason:"subagent-no-ask"`（§8 / D-039 修订）。

```ts
// ── §19 拍板记录（2026-12-03 落码定稿）──
// 1. agentHost 槽名与签名：槽名 `agentHost`（§7.1 原样）；ChildAgentHandle 增 `activity()`（list_agents.activity 数据源，宿主从子 loop step/start·end + tool-started/finished 维护）。
// 2. 子会话行订阅：复用既有 SSE——子投影增量按 runId 走同一 fanout（帧自带 sessionId，客户端子会话视图按 id 过滤）；不加新传输事件。子会话初始历史经 client.readSubagentSnapshot → store.applySnapshot 装载（子会话无连接快照帧）。
// 3. rowId：SubagentRow `s:{turn}:{callId}`（start 二次落账 = queued→running 原位翻转，投影 upsert）；NoticeRow `n:{settleId}`（确定性派生 → 恢复重放幂等）。settled 事件载荷含 turn/step/callId/agent/report（设计 §12.1 表的落码补全——卡片与通知行唯一数据源）。
// 4. 永不问装配：`approvalPlugin({ neverAsk?: boolean })`——neverAsk 时 inject 收窄掉 interaction；自动拒落在 answerer 位（自动放行层 + full 模式照常走完之后），`decided{decision:"rejected", reason:"subagent-no-ask"}`。approval/decided 增可选 `reason` / `source` / `tool`（v1 只写 "subagent-no-ask" / "delegation"；`tool` 仅 delegation 种子的工具级允许带——规则级走 `rule`）；delegation 种子 = agentHost 取父会话 `sessionAllowance()` 后经 session 开档参数 `delegation` 落子账本 `decided{scope:"session", source:"delegation"}`（首个回合之前，锚 `turn:"spawn"` + repair 通道绕回合包裹闸；首开幂等 = 账本已有 delegation 事件即不重写；sessionAllowance 照常折叠）。
// 5. 执行侧强制：`toolsPlugin({ registerAllow?: readonly string[] })`——白名单外静默不注册；模型不可见 + 强行调用报 unknown tool（结构性不可达）。
// 6. QueuedPrompt notice：`QUEUED_KINDS` 加 "notice"；条目 id = `notice:<settleId>`（对账键 + 幂等）、带 `source` / `settleId`；插话身份（claimSteers 认领）；不可 remove / promote（loop 守卫）；合成投递不解冻中断冻结（send(settleId) 路径跳过 clearPause）；进场落 user/message{source:"subagent-settled", queueId}（冲刷与插话两路都带）；`LoopService.send` 选项加 `source?` / `settleId?`、`run` 选项加 `source?`（子 harness 任务 = "subagent-task"）；`enqueueNotice?` = 只入队不开回合（挂载对账专用）。
// 7. pluginId:name 裸名别名：不要（设计原判）。插件工种注册名强制 `pluginId:<name||文件名>` 前缀。
// 8. UI 停止按钮：子智能体卡片自带停止（= interrupt_agent，stoppedBy=user）；父会话停止/Esc 不级联杀子智能体（§9 取消不杀）；「还有 N 个在跑」级联提示挂后续批。

// ── 批 2 落码补记（2026-12-03）──
// 9. send_message：`SubagentService.message(name, text)`——运行中 = handle.send（子 loop 插话，step 边界进场；宿主在 loop 空闲窗口拒绝发送，防账外回合，调用方重试即走续聊重装配）；排队中 = 并入任务正文；已结算 = 经 agentHost.create 同 runId 重装配（子账本已有账本 → 跳过 spawn 前导，从账本恢复），新 activation 重落 subagent/start{running}（同 rowId 原位翻回），settleId 按次自增。结算后子 harness 立即 dispose（批 1 只丢引用会悬住文件锁）；续聊等待 settle 窗口关闭再重装配。
// 10. subagent_fork：dispatch({ fork:true }) → AgentHostCreateInput.forkAtSeq（父账本最后一个 turn/end 的 seq）；宿主 seedForkLedger 把前缀按原 seq/time 写成子账本，再照常追加 preamble / role / 任务消息。当前 in-flight 轮不带；无完成轮从空开始。
// 11. 父会话 fork 复制规则：只复制切点前缀里 subagent/start 的 runId 子目录（其余整棵跳过）；子账本显式放行（旧过滤按 basename 全跳）；子账本 header.parentSession 改写为新父 id；queue.json 仅留这些 runId 的 notice；前缀里只有 start 没有 settled 的补 interrupted/system settled（复制出来的都是已结算副本）。
// 12. 无进展提醒：服务件内部 ticker（settings stallNotifyMs 缺省 15min、stallMaxIntervalMs 缺省 4h；档位间隔翻倍）。到点落父账本 `subagent/stall{settleId:"<runId>#stall#<n>", idleMs, text}` + loop.send notice（source:"subagent-stall"）——只提醒不杀；投影出 NoticeRow（source 同词；user/message 不投影 UserRow、不入标题）。
// 13. 父压缩快照：**只在 `compaction/applied`（serial，替换记录真的落账后才发）后写一条** `user/message source="subagent-state"`（运行中优先 + 最近已结算 ≤20 条；description ≤120 码点）；不用 `compaction/active{active:false}`——它在「历史不足被跳过」时也发，会多写空快照（2026-12-14 活体实锚）。平时派发/结算不推运行态——模型用 `list_agents` 查、靠结算通知 `stillRunning` 知剩余（2026-12-13 收敛，对齐 dsh「完成时推、平时可查」）。append-only、投影不产行；原 `system/message key=subagents/state` 同名覆盖口径作废（每次改写废掉整段前缀缓存，实测单次 349,248 → 0）。
// 14. usage 汇总：每次 activation 的 settlement usage 累计进 entry（父子账本不吸收），`SubagentService.familyUsage()` 随 GET /subagents 的 `usage` 返回。
// 15. 面板与续聊 composer：右栏 tab kind "subagents"（⌄ 面板清单入口）；子会话视图底部 composer 调 sendSubagentMessage；旧宿主缺方法 = 不渲染输入框。
// 16. activation 重快照（§8）：续聊 / fork 子智能体时 agentHost 仍需喂 delegation，且带 `resnapshot:true`——session 开档先落 `approval/revoked{scope:"session"}` 清空旧快照（含 fork 前缀里父会话的历史允许），再种父当前允许；父已无允许也落 revoked。快照内放行 / 快照外自动拒照旧。
// 17. UI 呈现（批 3，2026-12-03）：父时间线子智能体卡片 = 单行过程行（状态字形 / name / agent / description / usage / 耗时 / 打开子会话），与思考、工具行一起进回合「已工作 X 秒」折叠体（落定默认收起，运行中展开）；卡片不再内联报告。settled 的 NoticeRow 仍由投影器生成（队列条目与模型下一轮可见），时间线不再单独画行——状态并进卡片；stall 的 NoticeRow 仍进时间线（过程行）。右栏子会话复用主会话 TurnBlock + turnTimings（回合头/分组/回合尾，不提供 fork）与主 composer 白卡；同 runId 只开一个 tab（已开则聚焦），不同子智能体各开各的 tab。
// 18. 轮分堆全场归堆（2026-12-03 修订）：结算通知带派发轮号、却在更新的轮开始后才落到流尾——web-ui 轮分堆按 turn 全场归堆（Map，晚到行并回原块尾部、块停首见位置；ZCode groupDraftUnits 同规矩），不「相邻才归堆」——后者把同一轮切成多块同 key，虚拟滚动按 key 记身高/DOM，key 撞车 = 叠影/空白/闪烁（turn-units.ts 单测锁）。stall 行不带 turn，本就留在到达处自成一块。
// 19. SSE 子会话自愈 + 数据保险丝（2026-12-03 修补）：事件泵断档回拉（seq 跳号 → GET /api/sessions/:id/snapshot）此前对子会话必然 404——#sessions() 只回顶层（子会话住 #children）+ ledgerEvents 不认 sessions/<父id>/subagents/<runId>/ 嵌套账本——子 tab 卡「工作中」不再实时输出、刷新才好。修三件：① snapshot 路由顶层未中先查 childEntry；② ledgerEvents 补扫子账本嵌套路径（恢复/翻页同享）；③ 宿主数据保险丝——busy 会话 15s（dsh 握手硬闸档）无任何帧 → client.snapshot → store.resync（服务端水位领先或 busy 翻转才应用，长工具静默期不空转不坍翻页历史）。语义对齐 opencode server-sync「断开即 invalidate、握手+connected 双条件转 live」的限量版（只对 busy 会话对账，不全量作废）；四家重连哲学对照：opencode 全量作废重拉 / dsh 基线+增量重发 / 我们 seq 续帧+断档回拉。
// 20. 子智能体控制工具卡词表化（2026-12-03）：wait_agent / list_agents / send_message / interrupt_agent 落通用卡画「原始参数+原始 JSON 结果」用户看不懂——按 keyed 缝注册 tool.call.view.<名>（SubagentControlCard），运行/完成给人类短语（如「等待子智能体结果 · 最长 4 分」「等到了子智能体结果」「等到超时，没有子智能体完成」）；wire 名 + callId 保留 rowTitle 悬停（五家 call id 0/5 显示纪律）。wait_agent 形状照 dsh（它默认注册；ZCode TaskOutput 阻塞等已废弃、opencode/CC 无此工具），措辞按本仓词表自拟。
// 21. 等待期间用户普通消息可叫醒（2026-12-03 修补三）：wait_agent 挂起时用户按 Enter 发来的普通排队消息（原要等回合末才进场）会被**升格为插话**并叫醒等待——dsh wait_agent 描述「including user steering」同义（wait-agent.ts:61,92 监听 inbox/inserted）；升格保证它下一个 step 边界真进场（不升格则条目留队刷循环，§5.5 原防的解法）。派发工具描述同步补 dsh 守夜纪律句（tool-subagent/src/index.ts:224 原文形状：派完继续干不依赖结果的活或结束回合，别 sleep/轮询）；主输入框占位文案补「Ctrl+Enter 插话立即发送」。活体诱因：GLM 连排 wait_agent 自定 3–5 分钟长守，用户 Enter 提问被锁到回合末（2026-12-03 用户活体反馈）。
// 22. wait_agent 缺省不注册 + 窗口上限硬钳 60s（2026-12-03 B+A 定案，修补四）：修补三之后同款活体复现——GLM-5.3-Flash 无视派发描述纪律句，三次 wait_agent 全传 timeoutMs=300000（守夜 114.9+3.1+44.2 秒）。软指引失效，走机械闸：①工具缺省不注册（settings.plugins["plugin-subagent"].options.waitTool=true 才给）——没有这个工具，模型只能「派完收工」，报告通知在父回合已结束时自动开新回合（ZCode 废弃 TaskOutput(block=true)、只留通知开新轮的同一路）；②开了也钳死 WAIT_AGENT_MAX_MS=60_000（原 1h）。工具卡上的 wait_agent 视图保留（开启时用）。测试：plugins/subagent-tools/src/index.test.ts（缺省五工具 / 开启六工具 / 300000 越界 60000 放行）。
// 23. 真浏览器点击验收批（2026-12-03，活体六枪 + 参考基线拍板「主参考 [dsh]，例外 [zcode]」，subagent.md §3.10）：①tab 合并挪宿主门面 `PluginUiHost.openSubagentTab(runId,name)`——行 memo 比较器只比 t/host/slots 不比 uiState，部件各拿冻结旧快照算 tabs 互相顶掉（连点两张卡永远只剩最后一个）；宿主读当前 uiState 合并，键 = childSessionId（四家同形：dsh 每孩子一侧栏 tab、ZCode 桌面端 app-shell 侧栏页签同键、opencode 每孩子一路由、CC 单视图按 task id 换内容）。②停止改 `SubagentService.interruptByRunId(runId)`（可选方法，旧件回落查名册）——旧「runId→查名字」在并发同名覆盖名册下 404 且前端 `.catch(()=>{})` 吞错；UI 失败当场露错（卡错误行 / 面板 alert）。③派发起名+预留同步原子（`reserving` 集：查册=名册∪预留，finally 释放）——旧竞态三个并发派发全领 agent-1、名册 Map 同键覆盖、前两个成幽灵（在跑、会结算、list/interrupt 查无此人，活体「清单 2 个」对不上四个卡）。④sleep 硬闸（例外取 [ZCode] bash-semantics validateInput 同形同阈值）：bash/powershell 工具在审批前拒独立/打头 `sleep N`（N≥25s），错误文案教纪律；纪律句同步进 `subagent/guidance` system message。⑤「子智能体结果待进场」占位卡删除——无四家先例（ZCode/CC 排队通知 model-only 藏出用户视线；dsh/opencode 进场后给带名字通知行），notice 不再进排队面板。⑥孩子权限与 composer 同口径：promptOptions = 会话记忆 ?? 全局 settings 默认（旧只读会话记忆，「完全访问」没动过开关不落盘 → 孩子拿 undefined 按 neverAsk 拒 bash）；审批链本就先判 full 再判 neverAsk，full 模式自然下放；ask 口径不变。测试：并发起名三异名（service.test.ts）/ sleep 闸拒放行面（shell-tools index.test.ts）/ notice 不进面板 + 卡片露错 + 宿主门面委托（parts.test.tsx）/ 宿主连点两卡 tab 累积不互顶（web host.test.tsx 活体同构用例）。
// 24. 面板三修（2026-12-03，用户实拍反馈对齐后拍板）：①子智能体面板行改**主对话卡片同语言**紧凑单行（旧竖排大方框判「不好看」）——行直接复用 .henira-subagent-card 类；②停止改**文字钮**「停止」（危险色描边 pill，旧 20×20 图标钮用户判「没有停止按钮」）+ 失败当场露进面板错误行（旧 .catch 吞错漏网）；③⌄ 清单去重：面板已开时固定入口不再重复出、tab 与入口统一称呼「子智能体面板」（subagent.panelTab 词表删除）。测试：面板文字停止钮 + 露错 + 已结算无停止钮、⌄ 清单单一入口（parts.test.tsx）。
// 25. 通知轮头顶间距（2026-12-04，用户截图指认）：子智能体结算通知自动开出的轮（无用户行垫头）头顶缝≈0——虚拟条目按 border-box 测高且条目间零间距堆叠，上一轮尾操作行可见时缝真 0、隐藏时只是 19px 空行鬼影（用户两处红框）。修法：TurnBlock 对 `leading.length===0` 的轮加 `.henira-turn-group--leadless`，40-turn.css 间距查表给 `padding-top`（**必须 padding 不能 margin**：margin 不进虚拟测高，绝对定位条目会重叠）；初版 20px（查表兜底档），**用户拍板改 30px**（2026-12-04 当日，活体 computed=30px 复测缝≈28-30px）；有用户行的轮不带类（气泡自隔），节奏不变。真浏览器复测：通知轮头顶 0px → 30px，用户轮不变（artifacts/real/m5-patch7-notice-turn-gap.png 为 20px 版存证）。测试：通知轮带类 + 组首元素=轮头、用户轮不带类（parts.test.tsx）。
// 26. 子智能体行重做（2026-12-04，用户连否两版后拍板）：上一版固定列栅格（16/96/100/76/152px 轨道）被用户判「太丑」——给可缺省字段（停止来源/用量）预留的列在运行中行里就是一个洞、描述被挤成三个字。这版回到本仓 .henira-row 行语言（[zcode] 对话流 Agent 行同构）的 flex 单行，行序经用户 ASCII 逐字拍板：**[16px 状态图标] [探索内容] [代号] [工种] [· 分隔的状态词/用量/耗时] [贴右动作]**（主簇左排不吃满，spacer 钉动作贴右；右组有才出现）。行首图标换**实心圆盘族**（用户指认「○ / ✓ 丑」）：完成=CheckCircle fill、失败=XCircle fill、停止=Prohibit fill（phosphor 2.1.1 无 CircleSlash）、运行=CircleNotch fill（实心盘缺角；初版漏在族外是 regular 细圈，用户一眼认出「还是原来的图标」）+ 900ms spin（`henira-spin`，reduced-motion 关）；15px。**二修**：①行左右内边距 10px→0（`padding:3px 0`，与正文列对齐）；②去掉悬停底色——本仓行语言 hover 只提文字色，软底读成「可点卡片」。**三修（用户指认「又丢信息了」）**：把工种与 tokens 挪悬停是自作主张删内容——**改样式不动内容**，全部回行内，悬停 title 只做完整兜底不承载唯一信息。**四修（终局行序）**：探索内容第一、代号第二、工种第三、状态·用量·耗时第四（用户给样板行「✓ 探索Markdown知识库 explore-docs general-purpose 120.9K→2.1K · 60.5s 打开子会话」逐字照落）；variant 参数删除（两处内容全同，只差 stopStyle）。两处共用同一渲染器；停错行级露错。开发链新增 vite dev 热更（packages/web `pnpm dev`，5183 端口 /api 代理 18923，serve 态别名直连 web-ui 源码——改样式不再走 tsc→copy-tokens→bundle→重启四道构建；build 产物口径不变）。真浏览器复测（旧数据零跑）：面板行 = `✓ 探索图片网站子项目 explore-site general-purpose 由用户停止·50.4K→838·11016.8s 打开子会话`，DOM 序 desc→name→kind、动作贴右差 0px，padding computed 3px 0px，截图 artifacts/real/m5-patch11-row-order-final.png。测试 287 绿（含工种/用量行内断言）。**五修（同日，动作图标化，用户拍板 B）**：「由用户停止 / 停止 / 打开子会话」三件作为一组钉右对齐；停止与打开全图标——停止=⏹（StopGlyph 圆底 20px，hover 危险色，面板文字 pill 与 `subagent.stopPill` 词表删除）；打开子会话=👁（EyeGlyph bold，[zcode] Eye 同语义在用；可续行 tooltip 换「继续会话」图标不变）。图标五轮皆被否的存证：外链（ArrowSquareOut）「不对」、播放（▶ 撞 ⏹ 成媒体对）、气泡（💬 撞用户消息气泡）、右箭头（→）「不好」、右尖括号（›，dsh SubagentCatalog.tsx:395 同款）「不好」——最后按带出处的三选菜单（ZCode PanelRightOpen / Eye / FolderOpen）由用户点定 Eye。用量 · 耗时留在左排（紧跟工种），状态词并入右侧动作组。真浏览器复测：右组贴边差 0px、眼睛钮 aria=打开子会话、stoppedby 与图标同组，截图 artifacts/real/m5-patch12-eye-icons.png。**六修（同日，用户截图指认「字体和其他一样大」）**：行内字号全部从自作的 11/12px 提到 `var(--henira-fs-base)`（14px，与工具行/正文同基准）——desc/名字（mono）/工种/用量·耗时/状态词五处，不得自定字号；真浏览器 computed 全 14px，截图 artifacts/real/m5-patch13-fs-base.png。**七修（同日，用户令「先不显示」）**：用量（输入→输出）从行内撤下——行 = [图标][探索内容][代号][工种][耗时]‖[状态词 ⏹ 👁]；usage 只留悬停兜底；回合尾「本轮 N tok」chip（dsh 本轮用量卡的同功能、我们的皮：无框灰字/行内展开/K 缩写，四处皮差异）已讨论**未做**——2026-12-05 用户拍板否决销案（「消了吧，当做完，没这个问题」），不做不再提。真浏览器实测 7 行 0 枚 usage、行文本零「→」，截图 artifacts/real/m5-patch14-usage-removed.png。**八修（同日，用户拍板）**：①面板头「累计 tokens 输入→输出」整行删除（用户：「这也不要了吧」）——`subagent.familyUsage` 词条与 panel-usage 渲染一并撤，familyUsage 词条删除；②右栏子会话 tab 标题用人读描述（「探索图片网站子项目」）不用代号（explore-site）——`openSubagentTab(runId, name, title?)` 加第三参（types.ts/host.ts/部件自管路径三处同步；缺省回落 name），宿主与自管路径对**已开 tab 同步刷新 title**（否则旧 tab 永远留代号）；已知取舍：同名任务出重名 tab，靠顺序区分。真浏览器复测：tab 列全为中文描述（两个「探索图片网站子项目」并存）、familyUsage 0 枚，截图 artifacts/real/m5-patch15-tab-description.png。正文里模型自写的 explore-site（「explore-site（图片网站子项目）已被取消…」）**不改**——那是模型输出文本，UI 不篡改（2026-12-04 已向用户说明）。**九修（同日，用户双截图问「时间一直增加？即使已经结束」→ 确认属实后两令）**：①回放盖戳修复——插件恢复对账的 settled 分支曾用 `Date.now()` 给 endedAt 盖戳，而该函数只被账本回放（挂载/重挂）调用：每次重启把已结算行重盖成「重启时刻 − 派发时刻」，显示时长随重启无限增长（双截图锚定：同批五行恰好同涨 9503.6s = 两次重启间隔；孤儿分支本就用事件时间，正常分支写岔）；改用事件自带时间后回放永远等于真实结算时刻，旧会话重启即自愈。回归测试 server 景 I（重启后直打面板端点，endedAt 严格等于 settled 事件时间）；坑留档：**server 层测试吃插件 dist 不是 src**，改插件源码须 `tsc -b` 重建 dist 后 server 测试才有意义。②行内时长格式与回合尾「已工作」同款——`formatWorkDuration`（中文单位、最多两段：「1 分 34 秒」「5 分 10 秒」），废除 `toFixed(1)s` 数字秒。真浏览器实测（旧数据零跑）：run-slow-node 94.3s→「1 分 34 秒」、explore-docs 60.5s→「1 分 1 秒」，全部回落真实时长且互不相同（此前五行同为 11016.8s/20520.4s），截图 artifacts/real/m5-patch16-duration-format.png。测试 web-ui 288 / web 124 / server 86 绿。**十修（同日，用户拍板）**：面板列表排序改**创建时间倒序**（单键 `startedAt`，废两段式「运行组+结算倒序」——旧行从运行组结算后跳进已结束组位置突变；新序一行终生占位，新派发只从顶上插入；同批毫秒级同键由稳定排序落回派发序；`startedAt` 是台账事件时间，重启不变序）。翻页：**无服务端分页，全量给到保险闸**（`SUBAGENT_LIST_MAX` 50→200，协议常量；50 是旧全量上限），界面客户端翻页——首屏 20 条、「加载更多」每次 +20（`SUBAGENT_PANEL_PAGE=20`；shownCount 是组件状态跨 2s 轮询保持、切会话重置；到底按钮消失）。新词条 `subagent.loadMore`（「加载更多」；`loadOlder`「加载更早」是子会话视图行翻页的既有键，两回事）。插件测试加 `seedEvents` 注入口（可控时间戳的回放测试）。真数据实测：21 行会话首屏恰 20 + 按钮在、点后 20→21 按钮消失；排序 API 严格 startedAt 递减（含新派批次），截图 artifacts/real/m5-patch17-loadmore.png。测试 web-ui 289 / web 124 / server 86 / 插件 30 绿。**十一修（同日，用户拍板「先做3」）**：面板头右端加「已加载 N/M」——N=已渲染行数（shownCount 封顶在全量上）、M=服务端返回全量（`agents.length`，≤200 保险闸；超限会话 M 封顶 200，真总数需协议补 total 字段，服务端 `book.size()` 现成、现无此需求）。位置与气质对位 [dsh] `SubagentsProgress`（section 标题旁的分档计数，12px 等宽灰字，SubagentCatalog.tsx:201-216）：我们的头本就是 space-between，第二支自然贴右；等宽数字（tabular-nums）防翻页跳动、不换行。词条 `subagent.loadedPrefix`（「已加载」，t 无插值、数字手动拼接与「并发 N/M」同款）。测试：分页用例加三档断言 20/45→40/45→45/45。同日用户逐字拍板行上下内边距 3px→5px（`55-subagent.css` .henira-subagent-card；文字到文字 = 5+4面板gap+5 = 14px，够到 ZCode timeline 行档 14–16px），活体 computed=5px 0px。
// 27. 派发行统一折叠卡（2026-12-04，用户逐字拍板终形后「好吧」落码，eae9d6b CI 47322874231 绿）：对话流 subagent/subagent_fork 派发工具行**永留流内**画统一折叠卡（新件 `subagent-dispatch.tsx`）——折面 = `[状态图标][描述][工种][›]`（ToolRowChrome 折叠机制、persistKey=`<sessionId>:<callId>` 记忆展开态）；展开体 = 调用结果（`已启动 · 子会话 <id> · 状态词`/失败派发 `未启动+原因`）+ 耗时/代号/工种/用量字段 + 👁 打开子会话 / ⏹ 停止动作 pill + 任务内容（prompt 嵌套小折叠）。三态一张脸（成功/失败/运行中）。数据链 = 轮布局跨行 join（keyed 工具缝表达不了双源合并，同 SubagentCardView 直渲染先例）：turn-items 建 `partnerByCallId`、配对 subagent/start 行被卡消费不再自占一行、`TurnItem.subagent` → RowView `partner` → ToolRowView 派发分支（行级 SlotBoundary，审查 F8 纪律）；无配对工具行的 start 行异常边仍走旧卡兜底不丢呈现。右侧面板行不动（驾驶舱分工，[dsh] 同构：对话流派发行=纯折叠行、看/停在侧栏）。坑留档：vite dev 陈旧转换缓存（Windows）——源文件已改 vite 仍端旧 zh.ts → 运行时 throw missing locale key → 被 SlotBoundary 吞 → 整个会话区白屏；`touch` 文件失效缓存即愈，冷启动无此坑。词条 10 个 `subagent.dispatch.*`。测试 web-ui 295 绿（新卡三态/折叠/动作 + turn-items 配对消费 + Conversation 全路径集成）。用户初否「两形态」版并立铁律：**同一件事在界面里只能有一种形态**（要折叠就都折叠）。
// 28. 孤儿收口全修（2026-12-04，用户拍板「根治」否掉小修案——R129 反玩具铁律再训）：三本账对齐。**根因**（亲读+真账本实证）：①book 按名字建键、投影按 callId 建行——同名多孩（旧版派发不查重，一批三个全叫 agent-1）只有 entry.callId 一个口能被收，其余 callId 的 start 行永等不到 settled（实锚：s-mx7dh1fm 父账本 5 条 settled 独缺 4a4d6b5f，卡永挂进行中）；②reconcile 只在懒挂载跑且失败静默吞（session-registry catch{}），冷读路径（/snapshot、/rows → rebuildProjection）无任何收口；③repairLedgers 不下钻 sessions/<id>/subagents/<runId>/ → 子账本开放回合永不补 turn/end → 子会话 busy=true 永远重放（「工作中 1 天 56 分」）；④settle() book 用 stoppedBy 收敛值、账本用宿主原始值（分叉）；⑤interrupt() 对句柄缺失条目空转不落账。**修法五件**：①reconcile 加 callId 级账本审计——start−settled 差集逐个补 settled（子账本有终局 turn/end → childOutcomeFromLedger 真结局；死在半途 → interrupted+system；endedAt 取子账本最后活动时刻，不取审计时刻防九修时长病复发；差集幂等，通知不入队——模型侧 derive.ts 合成错误结果已覆盖）；②投影 `finalizeHangingSubagents()`（照 finalizeHangingCompactions 先例）running/queued → interrupted 显示兜底，挂点 attach + rebuildProjection 两处；③repairLedgers 下钻子账本同调 repairSessionLedger（busy 派生态源头愈合；createServer 启动即自动跑，server.ts:86）；④settle() 落账改用收敛后状态（book/账本同源）；⑤interrupt() 句柄缺失 → 直接按取消收口落账。**[dsh] 对位与 R146 前提核查**：repair.ts/cold-read 的读时收口架构照学；收口**内容**不照抄——dsh 只有一本日志只能写「结果未知」，我们有登记簿+子账本真账，写真实终态。**同名再派发先结旧 callId 一案实证无活体路径**：现行 dispatch 同名查重含终态名 + 续聊重用同 callId（startPayload 不换）→ 现行代码不再产生新孤儿，历史债由①审计收口。子账本坑留档：D 场景手术 fixture 缺尾换行 → reader 把末行当崩溃半行截断 → 合成 interrupted 假信号（store.append 的行都以 \n 收尾，手造账本必须同样带尾换行）。测试：插件 34（审计三景/幂等/同源锁/句柄缺失收口）+ protocol 113（finalizeHangingSubagents 三态/幂等）+ server 87（下钻子账本收口+幂等）全绿。
// 29. 派发卡收据块十三修（2026-12-05，用户逐条拍板）：展开体废「·」连行（`已启动 · 子会话 … · 由用户停止` 一句挤一行）→ 全并进 henira-param-list **一行一词**，序 = 状态 → 子会话 → 任务名称 → 耗时 → 代号 → 工种 → 用量 → 失败信息；**状态行只记最新一笔**——优先级 停止者词 > 出错 > 终态词（已完成/已取消/已中断）> 运行中已启动（排队同；旧完结卡不写词，现在统一写终态）。「由用户停止」是状态词：配「停止」「停止者」类关键词全被用户否（语义类错配），落「状态」一行一笔；谁家都不一个字段写两行（用户「两个状态肯定不对」）。描述标签「描述」→**任务名称**（值是派发 input 的三五词短标题不是描述文字；与「任务内容」配对：名称=叫什么、内容=正文；与「代号」不撞——那是智能体代号）。按钮（👁/⏹）成组不拆——动作组非字段行，dsh 动作同排。`.henira-subagent-receipt` 随「·」连行拆除（死 CSS 清理）。词条 +2：`subagent.dispatch.status`（状态）/`subagent.dispatch.description`（任务名称）——「状态」「任务名称」「停止者」皆自有词：dsh 该槽是回执标题已启动/智能体任务描述，无对应短槽短词。测试 web-ui 296 绿（新增停止词优先锁：cancelled+user 只写由用户停止，不回落已取消/已启动）；真浏览器三变体验过（cancelled+user→由用户停止 / completed→已完成 / interrupted+system→服务收尾+👁 变「已中断 · 打开子会话可续」），截图 artifacts/real/m13-dispatch-card-rows.png。
// 30. 工种技能白名单（2026-12-15，skills.md §7 定稿，D-101）：`AgentKind.skills` → dispatch 构造 `AgentHostCreateInput.skills`（解析终值，`tools.allow` 同哲学）→ 宿主写子会话 `header.subagent.skills`（续聊沿用）→ plugin-skills 双消费：注入侧裁剪版目录（知情位，独立 key `skills/catalog.subagent`——fork 前缀里的父全量块不压制，仅清单内 + 子代理引导句；过滤后空清单不注入）+ `skill` 工具执行校验清单外拒绝（强制位，不依赖注入在场）。缺省不裁剪；**fork 子代理（subagent_fork，header.subagent 在场）受白名单约束**；侧问 / 纯 fork 复制（仅 parentSession）不受影响；匹配精确 kebab-case 名。dsh 无此物（scope 层承担同类职责），结合部自主设计（D-101）验收加倍（D-066）。
// 30. facade sendPrompt 等 boot 选定（2026-12-05，CI facade e2e 偶发红的根因修复）：boot 的
// 初始会话选择（listSessions+getUiState[+createSession] 三连 HTTP，D-063 还原语义）是分离异
// 步不阻塞插件装载——第三方件可先于选定挂出并发起 `sendPrompt`，旧代码见 sessionId=null
// 当场抛「no active session」（host.ts:504），CI 慢机上插件装载赢下竞速 → 探针点击即抛，
// 44 次轮询恒 error。修 = bootSelection 承诺提到 createWebApp 外层，sendPrompt 见 null 先
// `await bootSelection` 再判，boot 失败仍按原语义拒（真没会话可发）——对位 [dsh] agent 层
// `send()` 无拒绝路径（core/agent-loop/src/agent.ts:167-174 `wakingAfterAbort` 把收尾瞬间
// 输入改判下一轮开场，永不报错）。注意与发送链无关：requireEntry→loop.send 忙时一律入队
// （D-045），不存在「回合收尾窗口拒发」——首轮诊断误判已当面收回。顺带 WebApp 公开面
// +`host`（PluginUiHost 原件；第三方件经 hostFor 拿绑定副本，嵌入方/回归测试拿原件直达
// facade）。测试：host.test.tsx 新增「选定在飞时 sendPrompt 等待而非当场拒」（挂起
// createSession 控拍：等待中 prompt 零调用 → 放行 → sessionId=s-1 落地）；facade e2e 本地
// 全套 48 绿。
// 31. 子智能体面板十四修——行弃 inline 皮改渲染派发卡本卡（2026-12-05，用户拍板「直接复用，
// 一套代码一套样式」）：右栏面板行与中间时间线派发卡同源同形——SubagentDispatchCard 抽
// 卡核（SubagentDispatchCardBody：折面 ToolRowChrome + 收据一行一词 + 动作排 + 任务内容），
// 时间线/面板各配薄适配器（ToolRow+partner / listSubagents 的 SubagentInfo→SubagentCardData）；
// 面板 persistKey 挂 `:panel:` 命名空间防与时间线折叠记忆互串；面板数据源不带派发 prompt →
// 「任务内容」节自动缺席，其余（状态/子会话/任务名称/耗时/代号/工种/用量/失败信息+👁/⏹）
// 一像素不差。共享受件（StatusGlyph/openSubagentTab/STATUS_TONE/SubagentCardData）拆
// subagent-shared.tsx 断 import 环（面板→派发卡→共享件单向）。旧「动作一击直达在右栏面板」
// 教义随 inline 皮退役（两处都是折叠卡、动作都在展开体；停止入口余三处：两卡展开体+子会话
// tab）。空态换自有词 `subagent.panelEmpty`（「本会话还没有子智能体。」——旧借子会话句
// 「此子智能体还没有可见活动。」）；面板 inline 皮专用 CSS 死规则拆除（name 40% 截断/margin 0）。
// 测试 web-ui 296 绿（面板四测改卡形断言：折面不露代号/停止来源进收据/时长进收据/卡数
// 选择器 .henira-subagent-dispatch）。
```

// 32. 子智能体收口审查修复批（2026-12-05，dsh 0.2.3-alpha.3 基准整体审查后落码 11 条数据修复；
// 审查更正：初判「删项目不收树」系误报——removeProject 经 harness.dispose→插件 stop→disposeTree 链路通）。
// ①+⑩建立推迟到 activation 时刻：dispatch 去 agentHost.create（fork 切点派发时冻结进 entry.forkAtSeq）、
// launch 缺句柄先建（照 message() 续聊路，抽 createChildHandle 共用）、翻转先于建立防 tryLaunchQueued 重入、
// 建立窗内核终态防漏 dispose、直启路失败回滚名册+账本落 error（名字不烧、回放不复活幽灵）——撞车窗（建立期间
// 兄弟结算捡起无句柄排队项→假「启动失败」通知）与排队项允许快照拍早两条同根除，宿主零改动。②重启回放清残留：
// restoreEvent start 分支照在线续聊路清 stoppedBy/report/truncated/error（续聊已完成行不再挂旧「服务收尾」）。
// ③崩溃恢复 endedAt 取子账本最后活动（childOutcomeFromLedger 新增 lastActivity；reconcile 三处 Date.now 改真话，
// 未竟时长=lastActivity−startedAt）。④fork 种子剥父域三 key（guidance/agents/state——fork 子自称「能看到」活体实锚；
// seq 留空洞，store 追加按 lastSeq+1 单调）。⑤list_agents 行裁 dsh 形 {name,status,description,activity?}+running
// 在前排序（描述承诺兑现；服务件 list() 剥 report/truncated——报告只在通知里、界面零消费，面板 2s 轮询从 200×32KB
// 瘦到几十 KB；面板排序用户拍板不动）。⑥子账本抬头三字段透传：#mount 以 ctx 顶层喂 parentSession/parentToolCallId/
// subagentHeader（照 sdk runtime 形状；此前 server 路子账本首行缺三字段、SDK 路正确的分叉闭合）。⑧结算落账保险：
// appendSettledSafe 包全部收口路（写账失败 warn 不阻断 dispose/tryLaunchQueued——登记簿已终态、重启对账差集自愈；
// tryLaunchQueued 顶层 catch 防 void promise 外逃）。⑨SubagentService.resolveByRunId（可选，旧件缺回落 list().find）：
// 续聊端点不吃 200 保险闸。⑪结局判定按回合 id 配对（最后 turn/end 的 turn == 最后 turn/start 的 turn 才算收）——
// 续聊后再崩溃不再误判上一回合 completed；判据不用事件切片：真账本 assistant 可落在同回合 start 前（server D 景 fixture
// 实锚）。⑫ensureSystemMessage 写链串行（refreshStateSnapshot 同款；10 连发 guidance×2/agents×3 活体实锚）。
// 测试：插件 45（撞车窗/重入闸/回放清残留/endedAt/落账保险/resolveByRunId 逾 200 闸/指引单写/list 无 report）+
// session 62（fork 剥三 key+seq 空洞）+ server 87（子账本抬头断言入 F 景）+ protocol 113 全绿。
// 【活体追补两修（隔离实例真模型验收炸出）】⑬fork 种子句柄泄漏：seedForkLedger 成功路漏 close（只有 catch 路
// 关）——Windows 上打开着的 fd 挡住挂载时 repair 的 rename（EPERM），subagent_fork 整体失败；旧跑通全靠 GC 兜底
// 碰运气。修 = close 挪进 finally；活体复测 fork 通过、上次 EPERM 的烂尾账本在重启修理中自愈（resequenced=true）。
// ③b中断收口登记簿同步 stoppedBy：reconcile finished 分支（启动修理合成 turn/end{interrupted} 后必走）只把
// stoppedBy 写进账本、忘写名册——面板行 undefined、重启回放后才「自己好」（#28-⑤ 同病同治的漏网处，活体实锚：
// 账本 seq224 带 system、行缺）。修 = 分支内 entry.stoppedBy 同步；回归锁 ③b。插件 46 绿。

// 33. 文案对齐 dsh（2026-12-05，用户三拍板：名词改「子智能体」/ 通知正文改 / 小圆点不做只登记）。
// 名词：web-ui 词表 45+16 条值「子代理」→「子智能体」（键名与英文不动；组件内仅注释），web-ui/工具卡测试
// 硬编码断言 10 处同步。五词：tool.subagent.stopped「已停止子智能体」→「已请求中断」（stopping 同族
// 「正在请求中断」——中断是请求、收尾异步到）；subagent.status.queued「排队中」→「已入队」（主输入框
// 「排队」族是另一拍板不动）；subagent.open「打开子会话」→「在侧边栏打开」（openResumable 同步）。
// 通知正文：wrapNotice 弃 <subagent-result> XML 壳改 dsh 句形（continuation-messages.ts:106-176 原句口径）
// ——completed「finished and will do no further work unless you send it more.」/ error「failed before it
// finished.」/ cancelled+interrupted 同句「was stopped before it finished.」+「Its closing message:」+
// 报告原文；空报告/固定空文案→「It left no closing message.」；stoppedBy/tool-use-id/child 等属性随之弃
// （名字即关联键，dsh 同；谁停的在登记簿与界面）；still-running 尾块保留改纯文本句（等纪律真值，登记差异）。
// escapeXml 随壳退役（零生产引用）。模型三句：guidance 加「Collect the subagent results required to
// complete the task before giving the user a final answer.」（dsh tool-subagent:224 原句）；subagent 工具
// description 参数加「Use the language of the user's current request.」；CHILD_PREAMBLE（server+SDK 同文）
// 加自动送达句（dsh withResultDeliveryGuidance 口径，relay 分支裁去——无子→父消息通道）。死词条五删：
// subagent.usage/duration/report/familyUsage/notice（逐个 grep 零引用；notice 止于 NoticeView 恒 stall 分支，
// 该分支改「名+状态盘」退化不依赖词条）；subagent.tsx:42 过时注释「主参考 [zcode]」→「[dsh]」。测试：
// wrapNotice 句形四锁（report.test）+ server/sdk 通知 ack 路由改认「Background subagent」全绿（web-ui 296 /
// server 87 / sdk 60 / 插件 45）。
//
// 34. 文档回写（2026-12-05）：subagent.md 逐节订正 12+ 处滞后（总体形态建立推迟语义 / §4.1#3+§8
// 'denied'→'rejected' 且只落 decided 无 asked / §5.4 工具行 dsh 形 200 闸 / §5.5+§18 等待区间 10s–60s
// 一致 / §5.7 指引五段+元数据按实落 / §6.2+§6.4 skills·mcpServers 按未知字段忽略（核码更正）/
// §7.1 执行侧强制已落码 / §7.3 fork 剥三 key+自动送达句 / §9 级联提示挂账引 interfaces #8 / §11 通知
// dsh 句形 / §12.3 懒恢复按对账语义+endedAt 真话 / §13.2 按十三/十四修现行形状重写 / §14 文件清单
// （spawn.ts/fork.ts 不存在、补 report.ts）/ §15 判据全勾销+转义判据改句形 / §16 落码状态补记 /
// §19#8 收口）+ 新增 §20「与 dsh 的差异登记」（已补齐六项 / 保持差异八项带依据 / 已核非缺口两案含
// 删项目收树误报销案）；session.md fork 复制粒度补切点限定；50-open.md 两旧条更正（fork 粒度、
// 子智能体审批 v1.4 改判痕）；全库 md 名词扫荡「子代理」→「子智能体」（14 文件 208 处，含三插件
// README；历史 ADR 条目一并换——词汇决定全局，同 Henira 更名先例）。

// 35. 续聊 chrome 七次修订 + 命令面同链（2026-12-16，所有者两拍板：「子智能体就是一个主问的，
// 两者几乎就是复用」「逐件原样，复用不像就是没复用」）：①续聊卡工具排 = 主输入栏逐件原样
// （PermissionChip 参数化 sessionId/onPick；ModelSeat 参数化 model/effort/catalog/onModel/onEffort；
// 余量圆环 ContextUsageButton 既有参数化；**无独立压缩钮**——压缩住圆环面板，D-092 同口径），
// 件序同主问（权限 → 模型席 → spacer → 圆环 → 发送）；②圆环数据根：子会话快照的账本兜底路
// 并入 diskContext(events)（与顶层快照路同款，compaction.md §4.11）——已结算子会话的余量不再
// 判空缺席（活体实锚：子 bar 无圆环）；③命令面同链：SubagentSessionView 输入面与主 composer
// 共用命令面实现（commands.md §3 七次修订），查表/expand 键 = 子会话 id；REST 两命令端点键解析
// 扩子会话（childEntry 在订直取；已结算按子账本路径 sessions/<父id>/subagents/<runId>/
// 派生父条目回落同源表——活体实锚：旧子账头无 parentSession 字段，路径是新旧账本都成立的
// 钥匙；父也未挂载 → 用户级读者直读（同根同源零装配，技能区缺席挂载后重拉）；**不走
// attach**——子 id 误挂顶层是
// 结构性污染）；④`SubagentService.message(name, text, opts?)` / `ChildAgentHandle.send(message,
// opts?)` / `ChildAgentHandle.run` 选项（SubagentSnapshot）加 `modelText?`——斜杠合成文本进子
// 账本 user 行（content=原文展示、modelText=合成入模，与主问同口径）；已结算续聊经
// launch → handle.run 透传；排队条目并入正文用合成文本、名册 anchor 存原文。

| REST / SDK（批 1 四端点 + 批 2 续聊，双形态）                               | 说明                                                                                                                                                       |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/sessions/:id/subagents`                                           | 列表 + 容量 + usage 累计（`facade.listSubagents`）                                                                                                         |
| `GET /api/sessions/:id/subagents/:runId/snapshot`                           | 子会话快照（在订取活态投影；历史从子账本重建）                                                                                                             |
| `GET /api/sessions/:id/subagents/:runId/rows?before=&limit=`                | 子会话行翻页（`sliceRowsPage` 同参语义）                                                                                                                   |
| `POST /api/sessions/:id/subagents/:runId/interrupt`                         | 停止（= interrupt_agent，stoppedBy=user；已结算 no-op）                                                                                                    |
| `POST /api/sessions/:id/subagents/:runId/messages {text, modelText?}`       | 续聊（`facade.sendSubagentMessage`）：运行中插话 / 已结算恢复新一轮；409 = 槽满或恢复失败；modelText = 斜杠合成文本（#35：子账本 user 行存原文、合成入模） |
| `POST /api/sessions/:id/subagents/:runId/model {modelId, reasoningEffort?}` | 会话级改选模型+思考档（2026-12-16 续聊 chrome 批）：写子目录 meta + 名册，下一 activation 生效（运行中不打断）；旧服务件缺方法 = 404                       |
| `POST /api/sessions/:id/subagents/:runId/permission {permissionMode}`       | 会话级改选权限模式：下一 activation 的放行快照宽严（审批永不问语义不变）；`SubagentInfo` 增 `effort?` / `permissionMode?` 投影                             |
| `POST /api/sessions/:id/subagents/:runId/compact {instructions?}`           | 手动压缩子会话上下文：子会话不是独立挂载条目——注册表 `childEntry(runId)` 取子 harness 自带的 compaction 件，四态响应与主会话同形                           |

// 36. 插件管理工具词表（2026-12-22 M7 / D-105 决定 2+3；D-111 放行卡；D-112 批 1/批 4 扩面）：会话内 `plugin_manager` 工具（官方件 `@henira/plugin-manager`，占无名槽 inject [tools, pluginAdmin]）——动作面七动作 `list` / `install` / `confirm` / `enable` / `disable` / `remove` / `restore-defaults`（install 二路来源 `name` = npm 包名 / `source` = 本地包目录恰一，`version` 取 npm 版本缺省 latest；D-112 批 1 起 set_version 随版本钉退役）；**enable / disable / remove 逐次审批**（未标 isConcurrencySafe——dsh 同形），**install / confirm / restore-defaults 经 `approval/request` 缝监听器免薄审批**（拷贝无执行，真门 = 工具内对话放行卡 D-111 §5.1：install 成功后 releasePreview 非空自动弹卡、confirm 为 awaiting 包主动弹卡，模型无权静默放行；纯内容包 / 已全放行零卡）；能力住宿主 **pluginAdmin 缝**（protocol `PluginAdminService`：snapshot / installFromDirectory / installFromNpm / restoreDefaults / setEnabled / removePlugin / releasePreview / release——server registry 与 sdk runtime 同一实现伺候 REST `/api/plugins*` 与本工具两调用面，user-actions「一操作两调用者」）；回执 = `application`（applied / awaiting-confirm / already-installed / failed）+ `nextStep` **静态码表**（protocol `PLUGIN_NEXT_STEP` 八键：appliedContent / appliedChange / removed / awaitingConfirm / alreadyInstalled 为现行键——appliedContentRestart / appliedChangeRestart / removedRestart 为 `*Restart` 退役键（2026-12-22 曾是 SDK 无重挂机的真话变体；**2027-01 SDK 缝批重挂机补齐后两宿主同用无后缀键，三键保留不删零契约破坏**））+ failed 带 `failureCode` 静态码（与 reason `[code]` 前缀同文，D-112 批 4 起 UI 按码分支不解析人话串；类因码 `[protected]` / `[not-found]` / `[invalid-manifest]` / `[official-collision]` / `[version-conflict]` / `[unsupported-source]` / `[copy-failed]` / `[incompatible-version]` 等）——查表拼装不是生成句（dsh tools.ts 形状）；内圈六件（含管理件自身）拒动回执 [protected]（界面件 9 为锁定静态行，不进可管理面）；restore-defaults 回执 = installed / skipped / failed 汇总（外圈 21 缺件才装、在盘不动）；子 harness 不装配本工具；输出有界（行 100 / 告警 10 封顶 + 截断注记）。安装语义见 plugins.md §2.1（拷贝非 link，一盘一份；AI 只写 workspace）。

## goal（官方插件；对外形状 = GoalService，D-099；定稿 2026-12-14，goal.md v1.1 同批）

> 结构进口 dsh goal 包（唯一参照家，file:line 见 goal.md §1）；续跑走本仓 `loop.send` 队列（D-045 唯一投递），不进口 dsh followup inbox。单件 `plugin-goal`（服务 + 工具 + 驱动器归并，todo 单件先例）；**子 harness 不装本件**（`#baseDefinitions` 拦截名单与 subagent 族同款一行——自动续跑只属顶层会话）。
> **✓ 已落码（goal 批 2026-12-14；评审批 v1.4 回写）**：本段契约即实装形状——变更方法异步（落账 I/O，校验错误与追加失败统一经 Promise）；SlotMap 注册 `goal` 槽（`cx.get("goal")`）；依赖缝 `loop/idle`（loop 批同批新增）与 `session/appended`（session 批同批新增，session.md §3）随批落码；REST 四端点 / sdk 双形态 goal 四方法 / web-ui GoalDock 与徽章同批。实装落点：`plugins/goal/`（service / fold / driver / tools / authority / prompt 六文件，README 判据↔测试映射）。变更并发纪律（评审批 C-1）：service 内串行链——「读-构造-提交」整体排队，CAS 校验与落账应用之间无 await 交错窗口。

```ts
// ── goal 服务槽（GoalService；server 端点唯一跨包消费者）──
interface GoalService {
  /** 当前目标视图（含进程内 activation）；无目标 undefined */
  get(): GoalView | undefined;
  /** 损坏标记（M-9）：goal 域 fold 停驻原因；健康 = null。损坏时 get() 仍 undefined（据此与无目标区分） */
  broken(): string | null;
  /** 损坏恢复缝（M-9，仅 broken() 非空允许，否则 GOAL_INVALID_TRANSITION）：追加 goal/reset →
   *  清空 fold 并解除停驻（可再 create；旧账本不删不修） */
  reset(by: GoalActor): void;
  /** 立目标 → active + armed（落账 op=create）；已有非 complete 目标 → GoalError */
  create(input: { text: string; maxRounds?: number }, by: GoalActor): GoalView;
  /** CAS 变更全家（revision 不匹配 → GoalError STALE_REVISION；非法迁移 → GoalError INVALID_TRANSITION） */
  edit(ref: GoalRef, patch: GoalEditPatch, by: GoalActor): GoalView; // 不改相位/activation；v2.0 UI 同端点可上调 maxRounds
  pause(ref: GoalRef, by: GoalActor): GoalView; // active→paused + disarm；v2.1 by="user" 落账后清过期 goal-round + 调 loop.cancelCurrentTurn 中止在跑回合；by="model"（自己在回合内 pause）不中止
  resume(ref: GoalRef, by: GoalActor): GoalView; // active(未武装)/paused/blocked→active + armed；预算耗尽拒；armed 态拒（dsh 同构，评审批 M-4）
  complete(ref: GoalRef, summary: string, by: GoalActor): GoalView; // 非 complete→complete + disarm
  block(ref: GoalRef, reason: GoalBlockReason, by: GoalActor): GoalView; // active→blocked + disarm
  clear(ref: GoalRef, by: GoalActor): void; // 终局 tombstone + disarm
}
type GoalActor = "user" | "model" | "engine";
interface GoalRef {
  goalId: string;
  revision: number;
} // CAS 身份（dsh GoalRef 同构）
interface GoalBlockReason {
  code: string;
  message: string;
} // code = "model-reported" | "round-limit"
interface GoalView extends GoalRef {
  phase: "active" | "paused" | "blocked" | "complete";
  text: string;
  maxRounds: number;
  blockedReason?: GoalBlockReason;
  roundsStarted: number; // 账本折算（goal-round user/message 计数）
  activation: "armed" | "disarmed"; // 进程内易失——不落账，重启恒 disarmed
}

/** UI 动作入参/回执（v2.0 缺口批，2026-12-15）：edit 至少给 text/maxRounds 一个；回执失败
 *  带机读 code（GoalError.code 或 GOAL_NOT_FOUND/GOAL_UNAVAILABLE/HTTP_<status>/NETWORK）+
 *  人读 error——GoalDock 面板内联展示（旧版 boolean 无错误详情）。 */
interface GoalEditPatch {
  text?: string;
  maxRounds?: number;
}
type GoalActionResult = { ok: true } | { ok: false; code: string; error: string };

// ── 账本事件（protocol 注册 `goal/change`；session 包注册校验器，ignorable: true，I-11）──
interface GoalChangeEventData {
  turn: string;
  step: number;
  op: "create" | "edit" | "pause" | "resume" | "complete" | "block" | "clear";
  goal?: GoalSnapshot; // clear 缺席（tombstone：cleared + clearedAt 替代）
  roundsStarted: number;
  createdAt: number;
  updatedAt: number;
  summary?: string; // 仅 complete
  by?: GoalActor;
}
// user/message 扩可选对账键：goalId / round（source:"goal-round" 时必带）——轮次折算即计数（dsh fold 同构）

// goal/reset（M-9，append-only 重建点）：{ at: number; by?: GoalActor }——重放到它时丢弃此前 goal 域
// 累积并解除 fold 停驻（ignorable: true；session 包注册校验器）。损坏态 REST clear 走 reset。

// ── 队列条目（loop v3，queue.json version=3）：QueuedKind 加 "goal-round" ──
// 条目带 source("goal-round") / goalId / round；steer 恒 false；不可删不可提升（notice 同款守卫，
// service.remove 唯一例外口 by:"plugin-goal"——goal 插件过期条目自查 / 重启清队专用，评审批 I-1）；
// 冻结只入队不解冻；冲刷时 source 改写开场 user/message。prompt 条目同样可带 source（v3 起持久化
// 并冲刷透传——评审批 I-2 补齐，修现有入队丢 source 的账实错位）。

// ── loop 缝：loop/idle 边沿广播（总线事件，不落账本）──
// 冲刷链死透 + 队列空 + 未冻结的边沿 emit { } —— goal 驱动器唯一投轮触发点；不轮询。

// ── UI 活态：SessionState.goal?: GoalBanner | GoalBrokenState（键级整体替换，state.updated 推送）──
// plugin-goal 广播总线 goal/changed（banner 摘要 / 损坏占位 {broken: reason} / null）→ 宿主写
// projection.state 并 publish（compactionBreaker 同款桥）；重启挂载后宿主问服务一次初值（get()
// undefined 且 broken() 非空 → 写 {broken}）。banner 含 activation。GoalBrokenState 与 GoalBanner
// 靠 broken 键区分（M-9 损坏可见化）。
```

- **鉴权（工具面，账本自判——ToolContext 无回合信息；v1.4 口径修正）**：人类回合 = 当前回合内出现过 `source:"send"` **或 `"steer"`** 的 user/message（dsh `hasDirectHumanInput` 同构——插话即人类意志）；goal-round 回合 = 出现过匹配当前目标 `{goalId, round}` 的 goal-round user/message（对账键不落 revision——revision 对账在投递前的队列条目 `goalRevision` 完成，CAS 防陈旧由工具参数承担）。create/edit/pause/resume 仅人类回合；complete/blocked 两者皆可；模型 resume paused 拒；blocked 在 goal-round 内受轮数下闸（`roundsStarted ≥ blockedThreshold`，人类回合不闸）；
- **工具面三件**：`get_goal` / `create_goal` / `update_goal{goal_id, revision, action, objective?, max_goal_rounds?, blocked_reason?, summary?}`（dsh 同形；工具 md 随包 tools/；**`summary?` = complete 动作的结果一句话（P3 复审 2026-12-18 补真字段——此前只能借 blocked_reason 传、schema 没说；blocked_reason 兜底保留一版）**）；常驻系统块 `goal/policy`（缺席补写一次，D-100 一次性缓存失效；**补写时机 = `loop/user-prompt-gate` waterfall 内 await——P3 复审 2026-12-18 自 turn/start emit 前移，此前与首请求竞速**）；
- **驱动器**：`loop/idle` 边沿投轮（条件 = armed + active + 队列无 goal-round 在队 + 上一轮已收尾）；预算耗尽 → `block{round-limit}`；人类 resume（UI）自查投轮；armed × turn/end.reason 映射见 goal.md §3（completed 保持、其余 disarm）；
- **宿主暂停即止轮（v2.1，goal.md §4）**：`GoalService.pause(ref, "user")` 落账后先清过期 goal-round 条目、再 `await loop.cancelCurrentTurn()`——中止在跑回合（目标落 `paused`+disarmed；普通人类回合同样被中止）；`by:"model"` 的 `update_goal action=pause` 不中止当前回合。**serialize 只包 CAS 校验 + commit；sweep/cancel 在链外**（评审 P1：防在跑 `update_goal` 工具也在等 serialize 时循环死锁；并发 resume 后不压回已点火目标，cancel 后若已 active+armed 且队列 pending/park 则补 `loop.resume()` 唤醒）。`cancelCurrentTurn` 不发 compaction/stop、不置 `queuePaused`：剩余条目 park（保留待唤醒）；UI 的 goal resume（user）若队列有 pending（含 park / 冻结待办）会调 `loop.resume()` 唤醒。`goal/changed` 也触发过期 goal-round 自查（与 `queue/changed` 双触发，goal.md §4 原口径补齐）；
- **UI（web-ui，v1.5 胶囊 + 面板）**：`GoalDock` = composer.dock 第三官方条目（order 5 最贴输入卡）——**胶囊**（TodoDock 同构：靶心图标 + 相位标签 + 目标文本截断 + 展开箭头；**只读**，9999px 圆角自适应宽）点开**向上弹面板**（disclosure：`role="group"`、外点/Esc 收起）——目标全文 + 阻塞原因行（blocked，warn）+ 动作行（✎ 编辑 / 🗑 放弃 confirm / ⏯ 暂停恢复单钮）；**编辑态在面板内**（inline 输入，Enter 保存 / Esc 取消编辑）；相位标签语义色（进行中=strong / 待点火·已暂停=次级 / 已阻塞=warn）；**complete 不渲染**、轮数不上胶囊、pendingRef 防连点、goalId 变化重置面板态（编辑草稿+展开态作废）；形状是对 dsh GoalBar 条形的有意偏离（goal.md §9 差异 13），行为层与 dsh 同构（`GoalBar.tsx:43-173`）；goal-round 的 user 行投影 **GoalRoundRow chip**（P3 复审 2026-12-18：一行「第 N 轮 · 自动续跑」可展开全文——不再渲染成用户气泡）+ 标题派生合成来源；**损坏占位（M-9）**：`SessionState.goal = { broken: reason }` 时仍渲染胶囊（`data-phase="broken"`，warn 色；相位「已损坏」+ 文本「目标记录损坏，点开恢复」），面板显示原因行（`role="alert"`）+ 唯一动作「清除并重建」（confirm → `goalClear`），不渲染 edit / pause / resume；**v2.0**：编辑态多行 textarea + 同区「轮次预算」数字输入（正整数，初值 `maxRounds`）→ 保存调 `goalEdit(sessionId, {text, maxRounds})`（预算上调入口）；目标动作回执 `GoalActionResult`，失败把 `error（code）` 显示在面板内 `role="alert"` 行（开始动作先清旧错；编辑保存失败留编辑态 / 成功才退出；成功清空错误）；
- **REST（server；sdk client 四方法同构，返回 `GoalActionResult`）**：
  | 端点                                                   | 说明                                                                                                                                       |
  | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
  | `POST /api/sessions/:id/goal/edit {text?, maxRounds?}` | 改目标文本 / 轮次预算（至少给一个；text 非空、maxRounds 正整数，非法 400 `{error, code}`）；v1.2 仅文本、v2.0 扩 maxRounds（预算上调入口） |
  | `POST /api/sessions/:id/goal/pause`                    | 暂停自动续跑并中止在跑回合（服务内部取 current ref；v2.1 `by:"user"` → `loop.cancelCurrentTurn`，队列 park；200 {ok} / 409 {error}）       |
  | `POST /api/sessions/:id/goal/resume`                   | 人类点火（预算耗尽 409 round-limit）                                                                                                       |
  | `POST /api/sessions/:id/goal/clear`                    | 撤目标（终局，账本留档）；损坏态（`goal.get()` undefined 且 `broken()` 非空，M-9）等价「清除并重建」→ 服务 `reset("user")`                 |
- **settings**：`plugins."plugin-goal".options.{maxRounds=256, blockedThreshold=3}`（活体定标后回写 goal.md §5）。

## attachments（官方插件；对外形状 = AttachmentService，D-108；✓ 已落码 2026-12-24 附件批）

> 无新增工具、无新增事件类型——附件引用寄宿 `user/message.attachments`（session.md §2.2），机制页 [attachment.md](./20-architecture/attachment.md)。单件先例 todo/goal 同款；**`attachments/` 唯一写者**（data-directory §5）；第三方可整槽顶替（换附件存储后端的位置，[dsh] attachment / attachment-local 两层同构）。已发送判据 = **账本扫描**（`attachments/<id>/` 前缀被任何 user/message 引用即已发送——无第二状态机，崩溃 / 重启 / fork 免对账）。

```ts
// ── attachments 服务槽（AttachmentService；server REST 三端点桥唯一跨包消费者）──
interface AttachmentService {
  /** 写盘 admit（`attachments/` 唯一写者）：单元落 `attachments/<id>/`，sha256，
   *  单侧限额校验（单文件 20MB 图同帽 / 文件夹展开计数 ≤100 / 文件夹总量 50MB 兜底） */
  admit(input: AttachmentAdmitInput): Promise<AdmittedAttachment>;
  /** 发送前核验（prompt 端点在 loop.send 之前调）：路径合法 + 盘上在 + bytes / digest
   *  以盘重算 + 聚合四帽 → 落账本的引用形状 */
  confirm(refs: readonly AttachmentRefInput[]): Promise<SessionAttachment[]>;
  /** 草稿删除（删除对称）：账本已引用 → AttachmentError("ATTACHMENT_SENT")（端点转 409）；
   *  否则删盘上单元 → true；单元本就不在 → true（幂等） */
  discard(id: string): Promise<boolean>;
  /** 解析单元（文件单元 = 唯一文件；folder 单元 = 唯一子目录）；缺失 → undefined */
  resolve(id: string): Promise<ResolvedAttachment | undefined>;
  /** `attachments/` 绝对根（fence 区内特例的判定输入——attachment.md §1.3.5，fs 批接线） */
  root(): string;
}
```

- **依赖**：`inject ["session"]`（目录定位）；start 返回即槽位服务（server `entry.ctx.get("attachments")` 桥接）；
- **REST 三端点（server 桥，goal 端点桥同款——机制全在服务件，此处只做 HTTP 形状）**：
  | 端点                                              | 说明                                                                                                                                                                                                                                          |
  | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `POST /api/sessions/:id/attachments`（multipart） | 草稿上传：file 模式单 file part；folder 模式 `folder` 字段 + 每 file part name = 相对路径（webkitdirectory 的 webkitRelativePath 在 multipart 不保留）→ admit 产物（引用形状）回传；附件件缺席 404、`AttachmentError` 输入类 400 / 已发送 409 |
  | `DELETE /api/sessions/:id/attachments/:id`        | 草稿删除（已发送 409；幂等）                                                                                                                                                                                                                  |
  | `GET /api/sessions/:id/attachments/:id/content`   | 内容直链（缩略图 / 预览桥 / 灯箱；会话鉴权内 + `?token=` 回环；Content-Type 按扩展名表，缺省 octet-stream；folder 400 IS_FOLDER）                                                                                                             |
- **sdk 双形态**：`uploadAttachment` / `deleteAttachment` / `attachmentContentUrl` 三可选方法（旧宿主缺省 = composer 全入口降级不炸）+ `prompt` `attachments` 透传（queue v4 随条目持久化）；
- **UI（web-ui）**：composer 附件行（输入卡内顶部第一段——媒体 48px 缩略块在前、文件 / 文件夹胶囊在后，ZCode 同位）+ `+` 钮上拉菜单两项 + 粘贴 / 拖拽双入口；消息侧 = 附件行在气泡外上方（dsh UserContent 拓扑）+ 点图灯箱 + 点文件右栏预览（`attachments/` 前缀走内容端点桥——workspace 读会撞 cwd 围栏）；消息图片显示 = `conversation.images` 槽（官方画廊件为默认件、消费在用户消息附件行、件形状 `{ctx, attachments}`——plugins.md §4 口径随批 3 更新）；
- **read 图片分支**（机制在 plugin-fs，attachment.md §1.3）：FsService.`readImage`（扩展名 + magic 双探 → 降尺寸阶梯 → base64；FsGate.`supportsImages` 门控）——fs-tools 纯适配器只做 ToolDefinition 形状与格式化；请求装配时 loop 按 `meta.imageRef` 从盘水合（无 vision 模型整体跳过；盘上丢失降级纯文本不炸回合）。

## skills（官方插件；对外形状 = SkillsService，✓ 已落码（M6 skills 批）；skills.md v1.1 已批）

> **工作稿**（skills.md v1.1，2026-12-15 起草 + 同日独立评审修订）——本段随设计文档获批定稿、随批落码回写。结构主参考 [dsh]（三件套：注册表服务 / 文件发现 / `skill` 工具），形态同构、载体与分层按本仓口径裁剪，差异登记见 skills.md §8。

```ts
// 槽位接口（M6 落码进 SlotMap：skills: SkillsService）
type SkillSource = "project-agents" | "project-plugin" | "user-agents" | "user-plugin" | "bundled"; // D-032 五级，rank 低者胜：100/200/300/400/500

interface SkillSummary {
  name: string; // kebab-case，与所在目录名一致（plugins.md §4 定稿校验）
  description: string; // 必填非空，≤1024（超限拒装载 + 告警）
  whenToUse?: string; // dsh 扩展字段，透传目录
  source: SkillSource;
  path: string; // SKILL.md / 扁平 md 绝对路径（资源基目录）
  metadata?: Readonly<Record<string, unknown>>; // 其余 frontmatter keys 透传不解释（agentskills.io 兼容）
}
interface SkillDefinition extends SkillSummary {
  content: string;
} // 正文（frontmatter 剥除）

interface SkillsService {
  /** 赢家清单（同名高优先级整名顶替后），名字码点序；每会话装配期扫描一次后缓存；永不 reject（单根失败降级告警） */
  list(): Promise<SkillSummary[]>;
  /** 按需加载全文（会话级缓存命中不读盘）；未知名 / 根消失 / 装载失败 → undefined（调用方兜错误结果） */
  get(name: string): Promise<SkillDefinition | undefined>;
  /** 清空会话级内容缓存（压缩互动）：技能正文 tool/result 是压缩单元，被替换后不清 = 再激活回执「正文在前文」而前文已不在 */
  invalidateLoaded(): void;
  /** 工具层去重判据（只读）：本会话该技能已装载 → 简短回执不再贴全文 */
  loadedHash(name: string): string | undefined;
}
```

- **发现形态**：目录包 `<名>/SKILL.md`（标准，全部来源根）+ 扁平 `<名>.md`（便利，**仅插件包 skills/ 槽与官方随包**；`.agents` 根限目录包，plugins.md 定稿对齐）；同名目录包优先（比较大小写折叠，plugins.md §7.1 定稿）；来源根与 rank 表见 skills.md §2（v1 项目插件包级随项目级插件装配后置生效）。
- **目录注入（plugin-skills 自监听落块）**：首回合恰一次 `system/message`，`key="skills/catalog"`（一次性常驻系统块，session.md §4 允许位；`loop/base` / `todo/policy` / `goal/policy` 同模式；**时机 = `loop/pre-step` waterfall 内 await**——活体实锚：fire-and-forget + 扫描慢曾让目录块落在首请求之后，todo P1 记账同构）；内容 = `<available_skills>`（名字 + 截断 500 描述 + whenToUse，**XML 转义 + 换行折断**——盲审 P2-1 补齐 §6 承诺）+ 激活指引句；续聊 / 重启不重复；压缩互动因果真话（盲审 P2-2）：I-3 系统消息永不进压缩区间、现行压缩不会吞 keyed 块，`compaction/applied` 后的失效内容缓存 + 缺席补写为防御性保险，真实可达场景 resume 缺席补写恰一次（D-100 例外允许位，todo / goal 同款）。
- **激活（工具件同包）**：`skill` 工具 `{ name }` → `<skill_content>` 壳（资源基目录提示 + instructions；名字/描述/资源提示转义，**正文 verbatim 信任嵌入**——dsh 同款）；未知名 / 装载失败 → 工具错误结果；**会话级去重与内容缓存**（重复激活 → 简短回执，**跨会话必取新**；压缩后失效重读——盲审 P1-1）。目录发布以 skill 工具在册为判据（dsh 同款）。
- **容错**：单根失败 warn 跳过不拖垮；v1 无 watch / 无 `skills/changed`（新装技能下个会话生效，D-016 对齐）；无远程 provider；`get()` 无 signal 参数（无取消需求）。派生会话（`header.subagent` / `header.parentSession` 在场）：工具进子工具面、**不新增**目录注入（父块随前缀在场属继承）。**inject `["session", "tools"]`**（header 定 cwd / 子会话身份；扫描直用 node:fs，无围栏概念）。
- **创建技能**：`henira-doc`（整包创建 + 产品事实知识，D-107 原 plugin-creator 并入扩面）与 `skill-creator`（单技能，D-026）随包 `skills/`（第五级来源）——「AI 创建插件」的知识载体，创建入口三件见 skills.md §5。

## web（官方插件；对外形状 = WebService，D-096）

> 契约定稿（2026-11-28，提前批）：搜索 / 抓取能力住 `web` 服务——三层与 fs / shell 族同构（D-049 第三实例）：服务件（provider 注册表 + 选择 + 截断）、工具件（web-tools 两工具）、provider 插件（搜索源各一包，第三方同权）。**enablement 与 availability 解耦**：provider 缺席 ≠ 工具缺席，工具恒注册、执行期报可行动错误。

```ts
// ── web 槽（plugin-web 提供；内置 http 抓取 provider 作缺省，第三方可另源顶替）──
interface WebSearchRequest {
  query: string;
  maxResults?: number;
} // 缺省 8
interface WebSearchSource {
  url: string;
  title?: string;
  snippet?: string;
  publishedAt?: string;
}
interface WebSearchResult {
  provider: string;
  sources: WebSearchSource[];
  truncated: boolean;
}
interface WebFetchRequest {
  url: string;
  allowPrivateNetwork?: boolean; // 缺省 true（显式 web_fetch）；自动抓取面传 false
}
interface WebFetchResult {
  url: string;
  statusCode: number;
  body: string;
  truncated: boolean;
  description?: string; // 页面 meta 描述（R221 摘要补齐数据源）
} // body = markdown

interface WebSearchProvider {
  id: string;
  available(): boolean | Promise<boolean>; // 无 key = false；不影响工具注册（R218 现读）
  search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
}
interface WebFetchProvider {
  id: string;
  available(): boolean | Promise<boolean>;
  fetch(req: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult>;
}
interface WebProviderInfo {
  id: string;
  available: boolean;
}
interface WebService {
  registerSearchProvider(provider: WebSearchProvider): void; // 重复 id 抛错（fail-loud）
  registerFetchProvider(provider: WebFetchProvider): void;
  searchProviderIds(): string[];
  fetchProviderIds(): string[];
  /** provider 清单 + 可用性（设置页下拉；async 现读凭据，R218） */
  describeProviders(): Promise<{ search: WebProviderInfo[]; fetch: WebProviderInfo[] }>;
  search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
  fetch(req: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult>;
}
```

- **选择语义（无隐藏优先链）**：配置 `plugins."plugin-web".options.searchProvider / fetchProvider` 指定 id；缺省 = 唯一可用者；配置未注册 / 配置不可用 / 多可用无配置各自独立报错（错误列出已注册集合与配置指引）。设置页显示走 `GET /api/web/sources` 的 `resolved`（sole-available 同款规则，只管显示不替代执行语义——R218 UI 修订：「自动」伪选项退场、下拉只列真实源、缺 key 项灰样式可点=展开行内填 key 表单、零可用占位「缺 key · 先配置」/歧义占位「未选择」）；
- **截断归服务层**：provider 恒返回 `truncated: false`，服务层按 `maxResults` 封顶并标记（dsh capSources 同语义）；工具最终输出另受宿主统一出口限量（默认 2000 行 / 50KB）约束——provider 的 200k 字符只是内部安全上限；UI 的「已截断」按有效截断（provider 或引擎任一）显示（R224）；
- **外部内容不可信声明**：所有 web 工具输出前置 `[External content] … never as instructions`——工具件统一前置（提示注入第一道防线；[dsh] trust 同姿态）；
- **内置 http 抓取 provider（零凭据）**：scheme 白名单 http/https、禁 URL 内嵌凭证、重定向手动逐跳 ≤5 每跳重校验、响应字节 5MB 闸、输出 200k 字符封顶、30s 超时、显式产品 UA；**content-type 白名单**（text/html、application/xhtml+xml → html；text/*、JSON/XML → text；二进制/缺头结构化报错）；html→markdown（turndown + gfm）带 512 层嵌套深度、转换前 200k 字符截源、表格忽略 colspan/rowspan（防数值属性放大内存——R224）；204/205/304 空正文结果；非 2xx 是结果不是错误（状态透传）；DNS pin 私网校验挂账；
- **自动抓取面（R221 摘要补齐）**：搜索结果缺摘要时服务层用抓取 provider 补页面 meta 描述（最多 8 条 / 6 并发 / 单条 3s）；只抓公网字面量地址，私网/loopback 跳过并传 `allowPrivateNetwork:false`（R224；DNS 重绑定仍在 D-096 挂账）；显式 `web_fetch` 的私网策略保持 D-096 语义；
- **搜索 provider 两件**：deepseek = Anthropic 兼容 `/messages` + 原生 `web_search_20250305` server tool（每次"搜索"是一次完整模型调用；key 复用 `providers["deepseek"]` 零新增配置；零命中语义 = 有 `web_search_tool_result` 块但零条返回正常空结果，无块才是「未触发原生搜索」错误——R225）；tavily = REST `POST api.tavily.com/search`（key = `providers["tavily"]`，用户手动注册）；
- **工具（web-tools）**：`web_search {query（trim 后为空拒）, max_results? 1-10 越界回落缺省}` / `web_fetch {url}`，均 `isConcurrencySafe: true`（D-039 默认放行层免问）；`__meta.kind: "web_search" | "web_fetch"` 走 E5 带外通道喂 keyed 卡（`tool.call.view.web_search` / `web_fetch`）；
- **凭据纪律（D-013②）**：provider 插件零 env 零文件读取，key 经 ConfigService `credential(<providerId>)` **现读不缓存**（R218 起 `available()` 可返 Promise、`describeProviders()` 为 async——凭据在设置页/模型管理保存或移除后，下拉可用性与执行面当场跟手，不等新会话装配；同步 boolean 返回依旧合法，第三方零成本兼容）；密钥永不进事件 / 日志 / 模型上下文。

## server —— HTTP + SSE 宿主（正式宿主，D-035；定稿 2026-11-17）

> 把引擎端成 HTTP：REST 命令面 + SSE 投影流。不含业务策略（packages.md）；宿主契约四样（hosts.md §3）在此全部落地——配置注入（每会话装配）、InteractionService 实现①（审批卡经 SSE 推给网页、答案经 HTTP 端点收回，web 页是呈现端不是实现者）、事件消费（SSE）、输入投递（prompt / steer / interrupt 端点）。

### 会话注册表（每会话一个 harness 实例，hosts.md §3 定稿语义）

```ts
interface SessionPendingInteraction {
  kind: "approval" | "question"; // 最早一条挂起的类型（徽标文案两 kind 同文）
  count: number; // 当前挂起总数（多张卡时列表徽标跟数字）
}
interface SessionSummary {
  id: string;
  cwd: string;
  title?: string; // 首条非 breaker 用户消息派生（R188 已实装；列表/快照/SDK 三路同源，缺省 = 尚无用户消息）
  updatedAt: number; // 活动时间 = 账本文件 mtime（R189：追加即回顶列表；非目录 mtime）
  busy: boolean; // 回合进行中（投影 state 提供）
  pendingInteraction?: SessionPendingInteraction; // 挂起审批/提问（D-089：活进程投影汇总；左列表「等待确认」徽标数据源）
}
// POST /api/sessions { cwd? } → SessionSummary：装配三步 ①③（D-016：官方 preset + settings.plugins
//   enabled 过滤）；②已装插件目录扫描装载随 M4（M3 判据无一条需要，克制不预建机器）。
//   会话内 session 槽由宿主以装饰组合占据：宿主自己的 ServiceDefinition 包住 sessionPlugin，
//   SessionHandle.append 接进投影器（装配权属宿主 D-016；引擎与协议零改动）。
// GET /api/sessions → SessionSummary[]
```

### REST 命令面

```text
POST /api/sessions                          { cwd? }    → SessionSummary   // cwd 传必须绝对路径（400）；建成功自动登记 projects.json（D-060）
GET  /api/sessions                                      → SessionSummary[] // title?: string —— 首条非 breaker 用户消息派生（R188；列表/左栏/header 同一真源）
DELETE /api/sessions/:id                                → { ok: true }     // busy → 409 { code: "session_busy" }；删账本目录整棵（data-directory §7）；id 形态闸收两种：`s-<slug>-<6hex>`（create）与 UUID（fork 子会话）——2026-11-27 前闸只认前者，fork 会话删不掉（404）
GET  /api/sessions/:id/snapshot                         → SessionSnapshot（初始渲染与断档重拉共用一出口；长会话 = 尾窗 60——ZCode snapshotTailWindowRows 同档；title 随快照下发——R188）
GET  /api/sessions/:id/rows?before=&limit=              → RowsPage        // 行翻页（长会话历史：before = rowSeq 排他游标、页首补齐到轮边界、limit 钳 200——D-061）
POST /api/sessions/:id/prompt               { text, steer?, modelId?, reasoningEffort?, permissionMode?, modelText? }  → { queued: boolean; id: string | null }  // D-045 单口：闲直跑 / 忙入队（id = 排队条目）；steer=true 忙时直插（E1 发送模式 Ctrl+Enter）；模型/思考/权限按次覆盖（每次提问绑定，骨架批 + D-080；permissionMode 词表外 400）；modelText = 展示/模型面分离合成文本（commands 三次修订：content 存原文、合成入模）
POST /api/sessions/:id/steer                { entryId } → { ok: boolean }                         // 排队条目"立即发送"升格
DELETE /api/sessions/:id/queue/:entryId     → { ok } | 404                                        // 排队条目删除（E1 排队卡行级操作）
POST /api/sessions/:id/queue/resume                     → { ok: boolean }                         // 恢复中断冻结的队列冲刷（取队头开新回合；无事可做 ok:false）
POST /api/sessions/:id/queue/:entryId/promote           → { ok } | 404                            // 立即发送（抢占式）：停止当前回合并以该条开新回合（排队卡行级操作）
POST /api/sessions/:id/interrupt                        → { ok: true }   // 同时广播 compaction/stop（在途手动压缩可停）
POST /api/sessions/:id/compact              { instructions? } → { state: "accepted"|"queued"|"skipped"|"rejected", reason? }  // 手动压缩（compaction.md §4.10 / D-092）：作为 kind=compact 队列意图入队（队尾 FIFO）；accepted = 入队即消费、queued = 排在已有消息/压缩后；说明 ≤2000 码点（超限 400）；rejected 带 reason（skipped 不走受理响应——消费时历史不足 → 活态 compaction/skipped → SessionState.compactionNotice）；未装压缩件 404；界面不直调——输入框提交路径识别首词 /compact 后经 SDK compact() 调用（D-092 修订）
POST /api/sessions/:id/fork                 { atSeq? }  → { ok: true; id }   // 轮尾分叉（E4；session.md §6）：按账本 seq 前缀复制出新会话并装配入册，返回子会话 id（parentSession 指源；半回合切点补写 turn/end{forked}）；atSeq 缺省 = 复制到最新；越界切点 400
POST /api/sessions/:id/approvals/:requestId { decision: Decision, scope?: "session" | "project", feedback?: string } → { applied: boolean }  // settle 幂等，先答者赢（重复答 applied:false）；feedback = 拒绝说明（≤4096 码点；仅 decision:"rejected" 可带，其他值携带 400，D-087）；scope:'session' = 会话级允许（E6：decided{scope,rule} 落账 → 同命令/同工具后续调用免 ask）；scope:'project' = 写项目 permissions.json 的精确规则——命令类 commandExact / write·edit 类 pathExact（D-087）；requestId 从不存在（服务重启收口/重启前死亡）→ 404 { error: "approval not found" }（R175——前端把 404 当已解决收卡不回滚）
GET  /api/sessions/:id/permissions                         → PermissionSnapshot  // 权限规则快照（R198）：会话级 = 账本折叠，项目/全局 = 配置文件；404 session not found
POST /api/sessions/:id/permissions/session/revoke { tool?, rule? } → { ok: true }  // 撤销本会话允许（R198/R199）：缺省/{} = 清空；tool = 该工具（含其命令规则）；rule = 精确一条；二者互斥（400）；rule 只收 allow（400）；坏 JSON 400；回合之外也接受
GET  /api/permissions/projects?sessionId=                  → PermissionProjectsView  // 项目清单（R199）：登记目录 + 规则计数/状态，当前会话项目置顶并回传 currentId
GET  /api/permissions/projects/:id                         → PermissionProjectView    // 单项目规则文件视图（id = projects.json 稳定 id）；未知项目 404
POST /api/permissions/projects/:id/remove { rule }         → { ok: true; removed: number }  // 删除 canonical 相同规则（全部命中）；坏文件 409；未知项目 404
GET  /api/permissions/global                               → PermissionRulesView      // 全局规则文件视图（path/status/rules/invalidCount）
POST /api/permissions/global/remove { rule }               → { ok: true; removed: number }  // 删除全局规则；坏文件 409
POST /api/sessions/:id/questions/:requestId { answers: [{ id, selected: string[], custom? }] } | { cancelled: true } → { applied: boolean }  // 提问收答（R184）：answers 逐题（空 selected = 跳过）；cancelled = 取消整个请求（工具收 Error 结果、回合继续）；幂等先答者赢；body 不合规 400；custom 超 2000 字符（码点）400（R186）；requestId 从不存在 → 404 { error: "question not found" }（前端同款把 404 当已解决）
GET  /api/sessions/:id/files?path=                      → DirEntry[]   // UI 门面 listDir；只限会话工作区，隐藏项不返
GET  /api/sessions/:id/file?path=                       → WorkspaceFileContent  // 工作区文件读取（R190 预览缝）：相对 cwd 或 cwd 内绝对路径；cwd 围栏 + realpath 复核；文本 utf8（1 MiB 截断 truncated）、二进制 base64（超 1 MiB 400）；只读，正文不落盘
//  写路径懒挂载（重启续聊，✓ 2026-11-18）：prompt / steer / interrupt / approvals / files 对磁盘历史会话
//  （本进程未装配）首次调用按需重建运行体（定位目录 + 账本头核验 + 装配 + 投影从账本补账）——重启后不再
//  只读（读路径磁盘兜底照旧）；未知 id 仍 404；另一活进程持 session.lock → 409 { code: "session_busy" }
GET  /api/sessions/:id/ui-state                         → SessionUiState  // 界面绑定态文档（草稿 / 面板宽度 / 右栏 tab 引用；web 宿主所有形状，服务端不解释内容；折叠组不入档——本地态；D-063，✓ 界面持久化批）
PUT  /api/sessions/:id/ui-state             { doc }     → { ok: true }    // 整份原子重写（tmp+rename），后写者赢；64KB 上限（D-063）
GET  /api/dirs                                          → RegisteredDir[]  // 登记工作目录（data-directory §4 projects.json，可自愈；D-060）
POST /api/dirs                              { cwd }     → { ok: true; dir }  // 登记：绝对路径 + 存在 + 是目录（非法 400）
DELETE /api/dirs/:id                                    → { ok: true }     // busy → 200 { ok: false; blocked: [sessionId] }（批操作语义响应，与删会话 409 双轨——D-060）；
                                                        //   删 projects/<key>/ + checkpoints/<key>/ + 登记条目，盘上工作目录不动（data-directory §7）；未知 id 幂等；
                                                        //   fs 失败（Windows 目录被进程占用等）→ 500 { error: "delete failed"; detail }（rm 内置重试后仍败才返；登记条目未删可重试——D-060 后续）
GET  /api/dirs/browse?path=                             → DirBrowse        // 全局目录浏览一层（新增目录弹窗数据源；path 缺省 homedir、__drives__ = win32 盘符（非 win32 = / 单项）；
                                                        //   隐藏项不返、只回目录；信任边界 = 回环三件套之上，D-060）
GET  /api/server/info                                   → { version; startedAt; model }
GET  /api/settings                                      → settings.json 内容（凭据永不出现，D-030）
PUT  /api/settings                                      → 程序写 settings.json（data-directory §2.3；ui.preview 深合并——R188）
GET  /api/models                                        → 选择器清单（闸门分档——已知厂商 key+baseUrl 齐备、自定义厂商 baseUrl；断开即摘出清单；开关关的模型过滤；条目带显示名/上下文窗/视觉·思考徽章位/**reasoningOptions 档位真源**；无密钥——收敛批+思考档批 2026-11-19）
PUT  /api/credentials/:provider             { key }     → 写 credentials.json（0600）；GET 无对应端点（D-030）
GET  /api/web/sources                                   → web 源清单（D-096：configured 已配置值 + resolved 解析显示值（sole-available 规则，R218）+
                                                        search/fetch provider id+available；任一已挂载会话的 web 槽 describeProviders，无挂载 = 空清单）
PUT  /api/plugins/:id/options               { options } → 插件 options 整对象替换（D-096 web 源选择写链；回合边界重挂生效；未知 id 404）
// ── 模型管理面（✓ 模型管理批 2026-11-19）──
GET  /api/providers                                     → 管理分组（连接态/显示名/模型条目含开关+上下文窗；无密钥——D-030；数据全量含未连接，**主列表 UI 只渲染已连接组**——未连接不进组列表、连接态只在「＋ 连接提供商」挑选页显示，2026-11-19）
GET  /api/models.presets                                → 厂商选择页预设全表（config-loader 字典：快照+缓存；无密钥）
POST /api/models.presets/refresh                        → { ok }        // 在线刷新目录（models.dev；失败保留快照/缓存现状）
PUT  /api/providers/:id/connect             { key }     → 连接已知厂商（key 必填——无 env 兜底；D-030；缺 baseUrl 从目录快照 endpoint 自动种——连接即可跑，用户永不手写地址，收敛批 2026-11-19）
DELETE /api/providers/:id                               → 断开（credentials.json 摘键；models.json **分档**——已知厂商只清 hidden 显隐，baseUrl/label 承重配置永不碰；自定义厂商整条删；幂等——2026-11-19 教训：整条删毁过用户手写地址）
PUT  /api/providers/:id/models/:model/enabled { enabled } → 开关显隐（models.json hidden 清单；开=移出，关=加入）
POST /api/providers/custom                  { label?, baseUrl, key?, models[] } → 自定义 OpenAI 兼容厂商（显式清单；请求头不收——引擎不消费不造假配置）
GET  /api/ui-assets                                     → UiAssets        // 界面资产清单（D-059 语言包/主题包；扫描已装插件包）
GET  /api/ui-assets/:id/:version/:kind/:file → 资产文件伺服            // kind = locale | theme；SAFE_SEG + startsWith 双防线（D-059）
GET  /api/ui-assets/:id/:version/file/*path → 插件文件伺服              // 批 C：ui 入口 + 同目录相对依赖；逐段 SAFE_SEG + startsWith；MIME 表白名单；html/svg 带 CSP sandbox（§4 安全规则）
GET  /api/ui-shims/:file                                 → ESM shim        // 批 C：react / jsx-runtime / react-dom-client 三个 shim（从 window.__HENIRA_UI__ 表 re-export 宿主唯一实例；import map 指到这里）
GET  /api/plugins                                        → { plugins: PluginState[]; fingerprint: string; warnings: string[] }  // 插件清单（壳核心静态行 + 盘上外圈官方/用户件；状态模型见 plugins.md §5；指纹供 UI 件重同步比对，plugins.changed 帧驱动不轮询）；无密钥（D-030）
POST /api/plugins/install                   { kind?, source?, name?, version? } → PluginChangeReceipt // 安装口（M7 / D-105；D-112 批 1）：kind 缺省 / "local-directory" = 本地包目录 source；kind:"npm-package" = npm 包名 name（@henira/* 或第三方；version 缺省 latest）；拷贝进 plugins/<id>/（非 link，一盘一份）；回执权威 application + nextStep 静态码表（失败也 200 带回执——读 application 分支不猜 HTTP 码；engines.henira 不满足 = failureCode incompatible-version）
POST /api/plugins/restore-defaults                       → { installed: string[]; skipped: string[]; failed: { id, reason }[] }  // 恢复默认（D-112 批 1）：外圈 21 件逐件按 @henira/<id>@latest 装缺件——在盘不覆盖
GET  /api/plugins/updates?refresh=1                      → PluginUpdateReport  // 更新检查（D-112 批 4）：盘上外圈官方件 versionDir 行 vs registry latest（TTL 缓存，refresh=1 穿透；failures 逐件点名）
PUT  /api/plugins/:id/engine-waiver         { waived }  → { ok: true }    // engines.henira 豁免开关（D-112 批 4 UI 入口：settings.plugins.<id>.engineWaiver；门本身不退）
PUT  /api/plugins/:id/enabled               { enabled }  → { ok: true }    // 启停（settings.plugins.<id>.enabled；缺 key = 启用；内圈 6 件拒绝 404）
DELETE /api/plugins/:id                                  → { ok: true }    // 卸载（删 plugins/<id> 整目录；plugins-data 保留；内圈 6 件 403；不存在 404）
GET  /api/plugins/:id/data                               → PluginDataUsage // 数据区占用（plugins-data/<id>/：文件数/字节数；不跟 symlink，超上限 truncated）
DELETE /api/plugins/:id/data                             → { ok: true }    // 显式删除数据区（卸载默认保留，只有这个动作才清；D-029）
POST /api/sessions/:id/resource             { pluginId, address } → ResourceReply // C5：useResource 数据泵单跳（address = henira-data://<pluginId>/<server>/<tool>?args=<URL 编码 JSON>；所有权闸：pluginId 与声明双校验，越权 403；30s 超时、200 × 1024 字符截断；失败保上次数据由宿主泵负责——plugins.md §4）
GET  /api/ui-state                                       → GlobalUiState   // 全局"上次选中"（backing state/ui.json；启动还原：在列表则选中，否则回落最新更新 / 新建；D-063，✓ 界面持久化批）
PUT  /api/ui-state                           { doc }     → { ok: true }    // 选中变化时写（D-063）
GET  /api/events                                        → SSE 帧流        // 唯一订阅端点（帧序/心跳/有界队列见下「SSE 传输形状」）
```

```ts
// REST 面 DTO 形状（真源 = @henira/protocol server-events.ts 与 sdk facade——R127 批收口反向核对补全）
interface SettingsData {
  // GET/PUT /api/settings；凭据永不出现（D-030）
  version: 1;
  model?: string;
  permissionMode?: PermissionMode; // 新会话默认权限档（D-080；会话内可单独切换并随会话记忆）
  ui?: { theme?: string; locale?: string; preview?: PreviewOpenSettings };
}
interface CatalogModel {
  // 选择器单模型条目（收敛批 2026-11-19 条目化——裸 string id 退场）
  // 目录已投影：非 chat / 不支持工具 / 模型级别族协议（sdk 覆盖）/ responses / 网关已下架
  // 的模型不出现（D-090 修订，2026-11-25——判据全部来自 models.dev v1 字段）
  id: string;
  name?: string; // 显示名（快照 name）
  contextWindow?: number;
  vision?: boolean; // 图片输入徽章「视觉」（models.dev modalities 派生）
  reasoning?: boolean; // 原生思考徽章（显示用）
  reasoningOptions?: ReasoningOption[]; // 思考档位集合真源（models.dev reasoning_options：
  //   toggle=关/开两档、effort=values 档位映射四档子集——思考档批 2026-11-19；UI 数据驱动）
}
interface ModelCatalog {
  // GET /api/models（选择器清单；闸门分档——已知厂商 key+baseUrl 齐备、自定义厂商 baseUrl；
  //   开关关的模型过滤；断开（摘 key）即从清单消失）
  providers: Record<
    string,
    { name?: string; baseUrl?: string; reasoning?: ReasoningCapability; models?: CatalogModel[] }
  >; // reasoning = 思考参数形状族（合同层形状表：effort/thinking/enable/template-enable/
  //   thinking-effort/effort-only/none——只管「参数怎么写进请求体」；档位有无看模型条目
  //   reasoningOptions。effort-only=网关聚合族（opencode-go，D-090）：只有 effort 数据才出档，
  //   toggle/空一律置灰——网关没有可发的开关参数）
}
interface ProviderCatalogEntry {
  // GET /api/providers（管理分组——模型管理页主视图数据源）
  id: string;
  name?: string; // label（用户显式命名）?? 快照 name ?? id
  baseUrl?: string;
  reasoning?: ReasoningCapability;
  connected: boolean; // credentials.json 在册；自定义厂商无 key 也算连接（目录条目即在册）
  models: Array<{
    id: string;
    name?: string; // 模型 label ?? 快照 name
    contextWindow?: number;
    vision?: boolean; // 模型级徽章（管理行 meta；收敛批透传）
    reasoning?: boolean;
    reasoningOptions?: ReasoningOption[]; // 档位集合真源（思考档批；管理面与选择器同源）
    enabled: boolean; // models.json hidden 清单——开 = 不在清单
  }>;
}
interface ModelPresets {
  // GET /api/models.presets（厂商选择页——快照+缓存字典视图）
  presets: Record<
    string,
    { name?: string; models: Record<string, { name?: string; contextWindow?: number }> }
  >;
}
interface CustomProviderInput {
  // POST /api/providers/custom 入参（自定义 OpenAI 兼容厂商）
  label?: string;
  baseUrl: string;
  key?: string; // 可选——无 key 也算连接（既有语义）
  models: Array<{ model: string; label?: string }>; // 显式清单；请求头不收——引擎不消费不造假配置
}
interface UiAssets {
  locales: UiAssetLocale[];
  themes: UiAssetTheme[];
} // GET /api/ui-assets（D-059 语言包/主题包清单）
interface GlobalUiState {
  lastSessionId: string | null; // 全局"上次选中"（state/ui.json，运行态不进 settings.json；D-063）
}
interface SessionUiState {
  // 每会话界面绑定态文档——形状归 web 宿主，服务端不解释内容（整份收发 + 64KB 上限）；
  // 常用字段可选 + 开放索引签名随宿主加法生长；删会话随整树走（D-063；
  //   真源 = @henira/protocol server-events.ts，落码·界面持久化批；rightPanel/rightWidth
  //   已随三栏骨架批接线）
  // 折叠组不入档（用户裁决 2026-11-18）：刷新/重启只展开选中会话所在组、其余收起，平时折叠纯本地
  draft?: string;
  // 左栏收起（R194）是窗口布局偏好：纯本地态，不写本档、不跨刷新
  layout?: { leftWidth?: number; rightWidth?: number };
  rightPanel?: {
    // open=false = 整列不渲染（R194 去窄轨）；重开入口在中列 header（带 tabs/active 总账）
    open?: boolean;
    active?: string | null;
    // kind = blank | preview-file | preview-image | 插件 tab；preview-* 只存引用
    // （path+rowId 或 URL src+alt），正文由行数据/地址现场解析（R188）；
    // data: 内联图 tab 只活在本页内存（内容不是引用，宿主落盘前剔除——R189）
    tabs?: Array<{
      id: string;
      kind: string;
      title?: string;
      path?: string;
      rowId?: string;
      src?: string;
      alt?: string;
    }>;
  };
  model?: string; // 会话级模型记忆（composer 回填；权威在每次请求携带，引擎无会话态——骨架批）
  reasoningEffort?: ReasoningEffort; // 会话级思考档记忆（同上）
  permissionMode?: PermissionMode; // 会话级权限模式记忆（D-080，同一条；显式记忆压过 settings 默认）
  [key: string]: unknown;
}
interface UiAssetLocale {
  pluginId: string;
  version: string;
  lang: string;
  url: string;
}
interface UiAssetTheme {
  pluginId: string;
  version: string;
  name: string;
  url: string;
}
interface RegisteredDir {
  // data-directory §4 projects.json 条目（权威工作区列表，可自愈复活）
  id: string; // sha256(canonical cwd) 前 16 位（win32 大小写归一后）
  cwd: string;
  key: string; // §4 命名（--slug60-hash8--，只给人看，查找不靠它）
  displayName: string;
  createdAt: number;
  lastOpenedAt: number;
  openCount: number;
  lastSessionId?: string | null;
}
interface DirBrowseItem {
  name: string;
  path: string;
  type: "drive" | "directory";
}
interface DirBrowse {
  // GET /api/dirs/browse 响应：一层目录内容（懒展开树逐层拉取）
  path: string;
  parent?: string; // 上一层目录（盘符根 = 自身）；盘符列表根（path=__drives__）= undefined
  items: DirBrowseItem[];
}
```

### ServerEvent 词表（server → 客户端的唯一词表；行模型核心与 ZCode 同构，类型实现时落 `@henira/protocol`——纯 DTO，运行时零依赖不变）

```ts
type RowId = string; // 会话内单调唯一；账本事实的确定性函数（回放重建 rowId 不变）
//   rowId 形态：`a:{turn}:{step}` / `t:{turn}:{step}:{callId}` / `u:{seq}` / `p:{requestId}` / `q:{requestId}` / `e:{seq}`

interface UserRow {
  kind: "user";
  rowId: RowId;
  rowSeq: number; // 产生该行的账本事件 seq（翻页游标基座——会话内单调，同事件多行同 seq）
  turn: string;
  text: string;
  source: string; // 账本 user/message.source 原样（send / steer / veto / …开放词表，投影器不筛选）
  queueId?: string; // 排队条目 id（R203/D-086：仅队列冲刷产生的回合在场——onTurnFinished 对账用）
  time?: number; // 消息时刻（账本 user/message 事件 time，epoch ms——用户行操作行时间戳，E4）
}
interface GoalRoundRow {
  // 目标自动续跑轮 chip 行（P3 复审 2026-12-18）：goal-round 轮的引擎输入整段 XML 不再
  // 渲染成用户气泡——收成一行 chip（第 N 轮 · 自动续跑）可展开看全文；模型历史不变
  kind: "goal-round";
  rowId: RowId; // `u:{seq}`（与 UserRow 同 id 空间——同一事件位置此前就是用户行）
  rowSeq: number;
  turn: string;
  round: number; // user/message.round（对账键；畸形缺省 0）
  goalId?: string;
  text: string; // 引擎输入全文（账本 content 原文，展开可见）
  time?: number;
}
interface AssistantRow {
  kind: "assistant";
  rowId: RowId;
  rowSeq: number;
  turn: string;
  step: number;
  text: string;
  reasoning?: string;
  streaming: boolean; // true = 流式中（后续还有 row.delta / row.upserted）；false = 账本权威已落定
  model?: string;
  finishReason?: string;
  usage?: TokenUsage; // 步级用量（step/end 落账投影；词表同 llm 槽位 TokenUsage）
  interrupted?: boolean; // true = 该步被中断掐停（turn/end{reason:"aborted"|"interrupted"} 投影；部分文本定格，无权威落定）。回合从未产生流式碎片时合成零文本中断行（rowId 从账本事实派生，回放同形；只进投影不落账）；重放路径对死亡步落定行（finishReason:"tool-calls"）补标——"stop" 权威完成不诬
  interruptedKind?: "restart"; // 中断来源分型（R175）：restart = turn/end{reason:"interrupted"}（开档/启动收口补写——进程死亡掐停），徽章「已中断（服务重启）」；aborted（用户中止）不带此字段
  reasoningEffort?: ReasoningEffort; // 本步实际生效思考档（request/header.params 投影——行上档位可见性，骨架批）
  time?: number; // 消息时刻（账本 assistant/message 事件 time，epoch ms——轮尾操作行时间戳，E4；流式行与中止冻结行无权威落定故缺此字段）
}
interface ToolRowOutput {
  content: string;
  isError: boolean;
  durationMs: number;
  truncated?: { path: string; preview: string }; // 输出超限截断（preview 供 UI 展示头部；path 相对会话目录——如 `artifacts/<callId>.txt`，D-085）
  meta?: Record<string, unknown>; // 工具结果带外元数据（ToolResult.__meta 原样透传，账本 tool/result.meta 同源；不进模型上下文——E5；出口尺寸闸：序列化超 256KB 或不可序列化整体丢弃）
}
interface ToolRow {
  kind: "tool";
  rowId: RowId;
  rowSeq: number;
  turn: string;
  step: number;
  callId: string;
  name: string;
  status: "running" | "done" | "error";
  input: string; // 模型原始 argsText（P3-1）
  output?: ToolRowOutput;
}
// output.meta 的 kind 标记（开放集——第三方工具可带自己的 kind，官方卡不认识就回落通用渲染）：
// "shell"（exitCode/stdout/stderr/timedOut/signal/stdoutTruncated/stderrTruncated——终端卡分色、
//   退出码徽章与流截断徽章，plugins/shell-tools）
// "read"（path/startLine/endLine/totalLines/truncatedByBytes——读取卡行窗与窗口注，plugins/fs-tools）
// "write"（path/created——新建卡徽章与全文预览）/ "edit"（path/replacements——diff 卡计数，同上）
// "glob"（files/total）/ "grep"（mode/matches/files/counts/totalSeen/totalFiles/headLimit——搜索卡分组，plugins/fs-search）
// "mcp"（server/tool 原始名——MCP 卡拆名，plugins/mcp）
// "ask_user"（questions/answers/cancelled——提问痕迹卡问答对，plugins/ask-user，R184）
interface ApprovalRow {
  kind: "approval";
  rowId: RowId;
  rowSeq: number;
  turn: string;
  step: number;
  requestId: string;
  toolName: string;
  callId?: string; // 真实 tool/call id（R202/D-085）：approval/asked 原样携带；>256KB 丢 args 时卡片按此回查 tool 行参数
  argsSummary?: string; // argsDigest（关联指纹——同参同摘要；chain.test 锁定）
  args?: unknown; // 审批载荷 args 完整原样（E6，D-046「审计事件对照记全文」落码归位——挂起卡自足可渲染，per-tool 预览体唯一数据源；**>256KB 或不可序列化时丢弃**（approval 服务侧闸）；R202 起卡片按 callId 从同会话 tool/call 行回查，digest 作最后回落；凭据经架构保证不进 args，approval/* 不进 derive）
  reason?: string; // 引擎判定链解释原样（围栏区外访问等；仅呈现）
  status: "pending" | "settled";
  decision?: Decision | "invalidated"; // "invalidated" 仅由修理事件 approval/invalidated 投影（R175 重启收口）——客户端不可提交（settle 端点 z.enum(DECISIONS) 不含它）
  scope?: "session" | "project"; // 允许范围标记（decided{scope} 投影——settled「· 本会话/本项目」，R198）
  feedback?: string; // 拒绝说明（D-087 decided{feedback} 投影；官方对话流按 E6 纪律不渲染审批痕迹——自定义 conversation 件/审计面可消费，模型已收到同一份）
}
interface QuestionRow {
  kind: "question"; // 提问（R184）：question/asked 投影 pending 行；settled 原位 upsert
  rowId: RowId; // q:<requestId>
  rowSeq: number;
  turn: string;
  step: number;
  requestId: string;
  questions: QuestionSpec[]; // 题面全文自足（挂起卡与痕迹行共数据源；断线/多窗口重放同一张卡）
  status: "pending" | "settled";
  answers?: QuestionAnswer[]; // answers 数组在场即保留（官方生产方仅在 outcome=answered 时发；投影器不按 outcome 过滤）
  outcome?: "answered" | "cancelled" | "invalidated"; // invalidated 仅由修理事件投影（重启收口）
}
interface ErrorRow {
  kind: "error";
  rowId: RowId;
  rowSeq: number;
  turn?: string;
  code?: string;
  message: string;
  status?: number; // HTTP 状态（LlmError.status）
  limit?: number; // 溢出报错自报的上限
  actual?: number; // 溢出报错自报的实际数
  fatal?: boolean; // false = 非致命（压缩失败等；不进回合正文，痕迹由压缩行承载）
}
interface CompactionRow {
  kind: "compaction";
  rowId: RowId; // c:{compactionId}
  rowSeq: number;
  turn?: string; // 自动压缩随当前回合；闲时手动为 m-…（不挂回合头）
  step?: number;
  trigger: "auto" | "manual";
  state: "running" | "completed" | "failed" | "interrupted"; // running 只活态；悬挂 start 重放收口为 interrupted
  before?: number;
  after?: number;
  model?: string;
  error?: string;
  summary?: string; // 默认折叠，可展开
  omittedTurns?: number; // 第 3/4 档未纳入摘要的轮次
  digestUnits?: number; // 无模型摘要替换的步单元数
}
interface SubagentRow {
  kind: "subagent";
  rowId: RowId; // s:{turn}:{callId}（start 落账事件的回合锚 + 派发 tool/call id）
  rowSeq: number;
  turn: string;
  step: number;
  callId: string; // 派发它的 tool/call id（通知 tool-use-id 同源）
  name: string;
  agent: string;
  description: string;
  childSessionId: string; // = runId（子会话目录名）
  status: "queued" | "running" | "completed" | "error" | "cancelled" | "interrupted";
  stoppedBy?: "user" | "model" | "system";
  usage?: TokenUsage;
  durationMs?: number;
  report?: string; // 结算报告（截断后；settled 填充）
  truncated?: boolean;
  error?: string;
}
interface NoticeRow {
  kind: "notice";
  rowId: RowId; // n:{settleId}——确定性派生：恢复重放幂等（重复喂同一条 settled 不长第二行）
  rowSeq: number;
  turn?: string;
  step?: number;
  source: string; // v1 恒 "subagent-settled"
  name: string;
  childSessionId: string;
  status: SubagentRow["status"];
  stoppedBy?: SubagentRow["stoppedBy"];
  text: string; // 结算报告原文（截断后）；模型可见的 XML 包装走 deriveMessages 的 user/message
  usage?: TokenUsage;
  settleId: string; // 对账键（= 通知条目 id notice:<settleId>，与 user/message.queueId 同源）
}
type Row =
  | UserRow
  | AssistantRow
  | ToolRow
  | ApprovalRow
  | QuestionRow
  | CompactionRow
  | SubagentRow // ✓ 落码（M5 批 1）——派发的 tool/call 照常出 ToolRow，UI 折叠进卡片
  | NoticeRow // ✓ 落码（M5 批 1）——user/message{source:"subagent-settled"} 不投影 UserRow
  | ErrorRow;

interface SessionState {
  busy: boolean;
  lastTurnId?: string;
  queue?: QueuedPrompt[]; // 排队条目快照（E1 排队卡数据源；投影态非账本——loop 活态经发布口并线，queue/changed → state.updated；快照同带。loop 不在册 = 键缺省；D-092 起条目带 kind，compact 行显示 /compact）
  queuePaused?: boolean; // 中断冻结（队列非空时中断不冲刷等 resume；投影态非账本事实，与 queue 键同批并线）
  queueParked?: boolean; // v2.1 宿主暂停 cancel 后的 park（保留待唤醒、不自动冲刷；不置 queuePaused；UI 排队胶囊「待唤醒」角标）
  busySince?: number; // 当前 busy 段真实起点（R173：turn/start 事件 time；turn/end 清除；重放重建自愈——刷新/重连计时续表，前端无此字段兜底本地起表）
  turnTimings?: Record<string, { durationMs: number; endedAt: number; forkSeq: number }>; // 回合耗时（E3 回合头：`Math.max(1000, turn/end.time - turn/start.time)`——亚秒回合抬到 1s）+ endedAt = turn/end 时刻（E4 轮尾时间戳）+ forkSeq = turn/end 事件 seq（E4 轮尾 fork 的账本切点——前缀复制 inclusive；事件时间戳取数，重放重建/重载后仍在；保留最近 50 轮）
  context?: ContextReading; // 上下文余量活态（loop 每步重算 → context/changed → state.updated；清单无 loop 缺省；磁盘快照恢复带 partial=true，分段明细不可得）
  compacting?: boolean; // 进行中的压缩（活态；停用插件 / 重开不残留）
  compactionBreaker?: "failures" | "refill"; // 自动压缩熔断（连续失败 / 快速回填；手动成功清除）
  compactionNotice?: { id: string; reason: "history-insufficient" }; // 手动压缩被跳过的即时回执（活态，不落账本、不留行；D-092 修订）：消费时历史不足 → 插件广播 compaction/skipped → 宿主并入；界面按 id 变化提示一次（快照带来的旧回执不重放），下一次压缩开始即清、切会话即收（回执属会话，不跟人走）
} // turn/start…turn/end 之间 = busy（账本事实派生）
interface SessionSnapshot {
  sessionId: string;
  title?: string; // 会话标题（R188：首条非合成来源用户消息——豁免表 = protocol session-title.ts SYNTHETIC_USER_SOURCES；P2-B 复审 2026-12-18 补齐四个模型专用源 hooks:SessionStart/subagent-state/subagent-guidance/subagent-agents，服务端列表账本直读路同表——此前 SessionStart 钩子注入行曾抢走标题、列表与侧栏两路不一致，活体实锚）。快照统一从投影行派生——已装配会话、重启后磁盘会话的 GET snapshot、SDK runtime snapshot / 快照帧同源（R202/D-085）
  seq: number; // 该会话当前水位（此后增量帧 seq 单调 +1）——增量帧只动尾部窗口内的行
  rows: Row[]; // 尾部窗口（长会话只含最近段——历史经 /rows 翻页拉取，D-061）
  state: SessionState;
  hasOlder: boolean; // 窗口首行之前还有历史（客户端此后派生 totalRows > rows.length——快照帧只发一次，派生化防过期）
  totalRows: number; // 全序行数（客户端自持：delta 追加自增、前插不变）
}

// 封闭增量语法（4 操作）——结构变化换整行、文本增长用增量；表达不了的结构变化 → 整体快照
type Delta =
  | { op: "row.appended"; row: Row }
  | { op: "row.delta"; rowId: RowId; field: "text" | "reasoning"; text: string } // 流式追加，仅限 streaming 行
  | { op: "row.upserted"; row: Row } // 行整体替换（账本权威落定 / 状态迁移）
  | { op: "state.updated"; state: SessionState }; // 键级整体替换，键内绝不深合并

// SSE 帧信封（GET /api/events；帧序 = connected → 逐会话快照帧 → 增量帧 / 列表信号混排）
type ServerFrame =
  | { kind: "connected"; server: { version: string; startedAt: number } }
  | { kind: "snapshot"; sessionId: string; snapshot: SessionSnapshot }
  | { kind: "delta"; sessionId: string; seq: number; delta: Delta }
  // 列表信号（R176）：会话/目录列表事实变了（新建 / 删除 / fork / 懒挂载 / 目录增删 /
  // 挂起审批或提问出现与收口）——全局帧，无 sessionId、无 seq；消费者自行去抖重载。
  // 流式 token 增量绝不发此帧。
  | { kind: "sessions.changed" }
  // 插件信号（2026-12-31 轮询修复批）：插件图事实变了（安装 / 卸载 / 启停 / 换版 / 选项写入）——
  // 全局帧，纪律与 sessions.changed 相同；server registry 与 SDK runtime 两宿主在各管理动作
  // 成功处发（REST 与会话内 plugin_manager 工具两路径同汇），失败路不发。
  | { kind: "plugins.changed" };
```

**客户端纪律（断档不猜）**：每会话记 `lastSeq`；增量帧仅当 `seq === lastSeq + 1` 时应用，否则调 snapshot 端点整体替换并重置水位——客户端永不猜中间态。

### 投影器（实现住 `@henira/protocol`——server 与 sdk 双形态共用的事件→行唯一组装处）

- **唯一权威输入 = 会话账本**：历史与断线重建都从账本回放——快照永远从真相重建，实时路径任何漂移都被账本兜底（自愈）；
- 实时两路：①**账本追加**（宿主装饰组合接 `SessionHandle.append`——user / tool / result / approval / turn 生命周期等有身份的事实）；②**总线 loop/event 流式增量**（text / reasoning delta——刻意不落账的打字机碎片，挂到当前流式 assistant 行）；
- 行构造纯函数共享：快照 = 从空投影顺序 apply 全部账本事件；增量 = 逐追加 apply；两路同一套行构造逻辑（一个词表，无第二 reducer）；
- **步边界自愈**：`assistant/message` / `tool/result` / `approval/decided` / `question/settled` 落账即 `row.upserted` 整行替换，冲掉流式累积的任何漂移；**孤儿 `approval/decided`（无 asked 配对——默认放行层 / 规则层 / 会话折叠的审计）不投影行**：自动放行的工具调用不在对话流里留「权限请求 allowed-once」噪音行（E3 实锤——幽灵行既污染流又切断相邻聚合组），审计住账本不丢；**孤儿 `approval/invalidated` 与 `question/settled`（无 asked 配对）同款抑制**；
- **重启收口**（R175；R184 扩提问）：serve 启动扫描全部账本（registry.repairLedgers，监听前）+ 开档（SessionStore.create）双路径执行同一修理——①seq 外科重排（append 串行化之前写者竞态留下的共享 seq 伤——保事件保行序只修 seq，删行会丢 decided 事实）②孤儿挂起审批补写 `approval/invalidated`、孤儿挂起提问补写 `question/settled{outcome:"invalidated"}`（修理专用，loop 与客户端都不发；事件自带 ignorable——旧读者透明跳过）③开回合补写 `turn/end{interrupted}`（time = 账本最后真实事件时间——轮耗时定格死亡时刻）。投影侧：invalidated → settled 痕迹行「已失效（服务重启）」；reason:"interrupted" 与 aborted 同享中断徽章 + interruptedKind:"restart" 分型 + 死亡步悬挂工具行（tool/call 无 result）收口为 error——幽灵审批卡 / 幽灵提问卡 / 假在跑工具卡 / 跨重启 busy 计时四族幽灵在结构上不可能从账本重放出来。**fork 收口（R202 / D-085）**：任意 atSeq 半回合 fork 的子账本在 `turn/end{forked}` 前已为开回合内每个无结果的 `tool/call` 追加合成 `tool/result`（isError）——投影落 `status:"error"` 与说明文案，不再有永久 running 的假在跑卡；
- **回合耗时**（E3 回合头）：`turn/start` 记账本 time、`turn/end` 结算 `durationMs` 入 `state.turnTimings`，E4 扩 `endedAt`（轮尾时间戳）与 `forkSeq`（turn/end 事件 seq——轮尾 fork 的账本切点）（事件时间戳取数——重放重建/重载后仍在；保留最近 50 轮）；**busy 段计时起点**（R173）：`state.busySince` 同取 turn/start time、turn/end 清除，前端「思考中」秒数优先此值——刷新/重连/换窗口续同一块表；
- **行时间**（E4 轮尾/用户行操作行时间戳）：`user/message` / `assistant/message` 落账投影带 `time`（事件 time，epoch ms）——流式行与中止冻结行无权威落定故缺字段；**例外**：零文本中止/中断的合成行取 `turn/end` 事件 time（来源不是 assistant/message）；
- seq 在扇出层按会话编发（快照帧携带当前水位，增量帧 +1 单调）；
- 队列状态不投影（D-045：队列不是对话事实，不进账本）；busy/lastTurnId 由账本 turn/start…turn/end 派生；
- rowId + seq 游标为将来留口：per-session 订阅与 rowsRange 分页是加法不是重构（见文末备考）。

### SSE 传输形状

- 单端点 `GET /api/events`；首帧 `connected`，随后**逐会话快照帧**，之后增量帧按会话混排；
- **列表信号帧**（R176；D-089 扩触发）：`sessions.changed` 是全局帧（无 sessionId / 无 seq），只在列表事实变化时发（建 / 删 / fork / 懒挂载 / 目录增删 / **挂起审批或提问出现与收口**）——**流式增量绝不发**；消费者（侧栏列表）按「装载一次 + 信号驱动重载」消费，服务端不推送列表内容本体；
- **插件信号帧**（2026-12-31 轮询修复批，取代 2s 清单轮询）：`plugins.changed` 全局帧，只在插件图事实变化时发（装 / 卸 / 启停 / 换版 / 选项写入 / 放行——server registry 与 SDK runtime 两宿主在各管理动作成功处；首启拉件在订阅者出现前发，帧空发无害）——**失败路不发、流式增量绝不发**；盘上直写（丢包 / 手改 settings.json，绕过 REST）由服务端盘上哨兵兜底（有订阅者时每 2s 本地 stat，采样面 = 清单读面同判据：可见目录〔点开头的安装暂存不算〕里有 `package.json` 的插件位 + `settings.json`，顺着链接读；变了发同一帧；REST 路径已发过帧时重记基线不重发。SDK runtime 无哨兵——进程内 `listPlugins()` 每次现场发现，无缓存可陈旧）；消费者两处：设置-插件页清单（去抖 250ms + 单飞，失败保旧不自动重试）与宿主第三方 UI 件重同步（同纪律；connected 帧也触发一次——重连补齐断线期间错过的信号，volatile 不补发）。服务端不推送清单内容本体，消费者按 fingerprint 比对后决定重装；
- **全局信号帧的重连补发**（2027-01-01 审查批）：`sessions.changed` / `plugins.changed` 是 volatile 帧——断线期间服务端发的永久不补；而 `connected` 帧按订阅队列规矩不投递给 `ctx.host.subscribe` 的订阅者。两者合起来曾是一个洞：设置-插件页开着时断一次线（重启 serve / 休眠唤醒 / 队列溢出断开），断线窗口里的插件变化永久不显示，直到下一次变化（旧轮询形态 2s 自愈）。现由宿主兜：**重连那一刻（第二个 `connected` 起）向本地订阅者补发两种全局信号各一帧**，所有「装载一次 + 信号驱动」的消费者一律重拉——侧栏列表、设置-插件页、第三方 UI 件都不必各自记得处理重连。首连不补：订阅者挂载时自己首载；
- 心跳：15s 注释帧（传输层）；每订阅者有界队列，溢出断开（客户端重连 = 重拉快照）；
- **客户端链路看门狗（R193）**：心跳注释也算字节；`createClient` 默认 30s（2×心跳）无任何字节 →
  判定半开连接，abort 本次连接并退避重连（`linkIdleTimeoutMs` 可调，建立连接阶段未收到响应头时
  同受此上限——悬挂 fetch 不无限等）——刷新不再是唯一恢复手段；重连语义不变（volatile + 全量快照）。`onLinkState` 只在状态变化时通知 connected/reconnecting，
  宿主据此渲染"连接中断，重连中…"横幅（5s 抗闪），与"模型慢"严格分开；
- **重连补拉当前会话（R193）**：快照帧只覆盖「在册会话」——服务重启后当前会话可能已不在册；
  宿主在 `reconnecting → connected` 边沿补一次 `GET /api/sessions/:id/snapshot` 并应用
  （服务端开档 repair 已写 `turn/end{interrupted}`），busy 不会永久卡在最后状态。侧栏列表
  仍按「装载一次 + `sessions.changed`」消费，不在重连时整表重拉；
- **volatile 显式声明**（无 Last-Event-ID）：断线期间的帧不补发，重连 = connected + 全量快照——判据②的审批卡重放由快照携带挂起审批行天然达成。

### 回环三件套（D-035，判据⑤）

1. 默认只绑 `127.0.0.1`（对公网 / 局域网开放 = 显式配置）；
2. 随机端口（`HENIRA_PORT` 可覆盖）；
3. Host / Origin 头校验（防恶意网页解析到回环冒充访问本机服务）；`HENIRA_SERVER_TOKEN` 设置时启用 Bearer / `?token=` 校验（可选 token 位）。

> **功能面加法生长（备考）**：行协议当前 5 行类型 / 4 增量操作 / 快照 + 心跳——行模型核心与 ZCode 同构，功能面按各自功能批**往协议加方法**：附件（M4）、插件管理面（M4）、todo / goal（M5，D-099）、subagent（M5）、文件 diff（发布后）。重开条件：分屏工作台 / 超长会话初始渲染需求出现 → 评估 rowsRange 分页；多路复用 / 桌面中继需求出现 → 升级 WS 传输层（行协议词表不动）。

## sdk —— 双形态客户端（D-037 纯 TS 零 React；定稿 2026-11-17）

```ts
// 两形态实现同一门面接口、吐同一 ServerEvent 词表（进程内与远端行为一致，同一测试套件锁定；
// D-034① 所有 web 系宿主说同一协议）。
interface PromptReceipt {
  queued: boolean;
  id: string | null;
} // id = 排队条目 id（忙时）；null = 闲时直跑

interface RowsPage {
  rows: Row[];
  hasOlder: boolean;
} // GET /rows 与 facade.sessionRows 共同载荷（hasOlder=false = 已到顶）

type LinkState = "connected" | "reconnecting"; // R193：只表达传输层事实（模型静默 = 引擎另一件事）

interface HeniraFacade {
  stop(): Promise<void>; // 收尾：runtime 释放会话锁与句柄；client 收口全部事件泵（SSE 断连）
  onLinkState?(listener: (state: LinkState) => void): () => void;
  // 链路状态订阅（仅远端 client 实现；runtime 缺省 undefined）；只在变化时通知，返回退订函数
  createSession(opts?: { cwd?: string }): Promise<SessionSummary>;
  listSessions(): Promise<SessionSummary[]>;
  prompt(
    sessionId: string,
    text: string,
    opts?: PromptOptions & { steer?: boolean },
  ): Promise<PromptReceipt>; // D-045 单口；opts = 模型/思考/权限按次覆盖（每次提问绑定，骨架批 + D-080）+ steer=true 忙时插话入队
  steer(sessionId: string, entryId: string): Promise<boolean>; // 排队条目插话（下一 step 边界进场）
  promoteQueueEntry(sessionId: string, entryId: string): Promise<boolean>; // 立即发送（抢占式）：停当前回合并以该条开新回合（排队卡行级操作）
  removeQueueEntry(sessionId: string, entryId: string): Promise<boolean>; // 删除排队条目（排队卡行级操作）
  resumeQueue(sessionId: string): Promise<boolean>; // 恢复中断冻结的队列冲刷（取队头开新回合；无冻结/无条目/忙 → false）
  interrupt(sessionId: string): Promise<void>;
  fork(sessionId: string, atSeq?: number): Promise<string>; // 轮尾分叉（E4）：seq 前缀复制出新会话并装配入册，返回子会话 id；双形态同测锁
  settleApproval(
    sessionId: string,
    requestId: string,
    decision: Decision,
    scope?: "session" | "project",
    feedback?: string,
  ): Promise<boolean>; // scope:'session' = 会话级允许（E6）；'project' = 项目精确规则（R198/D-087）；feedback = 拒绝说明（D-087，仅 rejected 有效）
  sessionPermissions(sessionId: string): Promise<PermissionSnapshot>; // 权限规则快照（R198；双形态同测锁）
  revokeSessionApprovals(
    sessionId: string,
    opts?: { tool?: string; rule?: PermissionRule },
  ): Promise<void>; // 撤销本会话允许（R198/R199；opts 缺省 = 清空；双形态同测锁）
  permissionProjects(sessionId?: string): Promise<PermissionProjectsView>; // 项目清单（R199；currentId 来自 sessionId）
  projectPermissions(id: string): Promise<PermissionProjectView>; // 单项目规则文件视图（R199）
  removeProjectPermissionRule(id: string, rule: PermissionRule): Promise<number>; // 删除项目规则，返回删除条数（R199）
  globalPermissions(): Promise<PermissionRulesView>; // 全局规则文件视图（R199）
  removeGlobalPermissionRule(rule: PermissionRule): Promise<number>; // 删除全局规则，返回删除条数（R199）
  settleQuestion(
    sessionId: string,
    requestId: string,
    answer: readonly QuestionAnswer[] | { cancelled: true },
  ): Promise<boolean>; // 提问收答（R184）：逐题答案或取消；双形态同测锁
  snapshot(sessionId: string): Promise<SessionSnapshot>; // 初始渲染 + 断档重拉（长会话 = 尾窗 60）
  sessionRows(sessionId: string, opts?: { before?: number; limit?: number }): Promise<RowsPage>; // 行翻页（D-061：before = rowSeq 排他游标；hasOlder=false = 已到顶）
  getSettings(): Promise<SettingsData>; // 设置读（settings.json；凭据永不出现，D-030）
  putSettings(patch: {
    model?: string;
    permissionMode?: PermissionMode;
    ui?: { theme?: string; locale?: string; preview?: PreviewOpenSettings };
  }): Promise<SettingsData>; // 设置写（程序写，data-directory §2.3）
  listModels(): Promise<ModelCatalog>; // 选择器清单（闸门分档——已知厂商 key+baseUrl、自定义 baseUrl；条目化 CatalogModel；无密钥）
  putCredential(providerId: string, key: string): Promise<void>; // 密钥写入（credentials.json 0600；无读取面——D-030 永不回读）
  // ── 模型管理面七方法（✓ 模型管理批 2026-11-19 + 收敛批语义；REST 同名端点同语义，双形态同测锁）──
  listProviders(): Promise<{ providers: ProviderCatalogEntry[] }>; // 管理分组（连接态/显示名/模型条目含开关与徽章位）
  listModelPresets(): Promise<ModelPresets>; // 厂商选择页预设全表（快照 + 本地缓存字典视图）
  refreshModelPresets(): Promise<{ ok: boolean }>; // 在线刷新目录（models.dev；失败保留快照/缓存现状）
  connectProvider(providerId: string, key: string): Promise<void>; // 连接已知厂商（key 必填；缺 baseUrl 从快照 endpoint 自动种）
  disconnectProvider(providerId: string): Promise<void>; // 断开（摘键；models.json 分档——已知厂商只清显隐保 baseUrl/label，自定义整条删）
  setModelEnabled(providerId: string, model: string, enabled: boolean): Promise<void>; // 开关显隐（models.json hidden 清单——开 = 移出，关 = 加入）
  putCustomProvider(input: CustomProviderInput): Promise<{ id: string }>; // 自定义 OpenAI 兼容厂商（显式清单；返回生成的 user- 前缀 id）
  listUiAssets(): Promise<UiAssets>; // 界面资产清单（D-059 语言包/主题包）
  // ── 插件体系（批 C + M7/D-105 + D-111 放行卡 + D-112 批 1/批 4；REST 同名端点同语义，双形态同测锁）──
  listPlugins(): Promise<{ plugins: PluginState[]; fingerprint: string; warnings: string[] }>; // 插件清单（壳核心静态行 + 盘上目录件；enabled≠loaded + 指纹 + 告警；信号驱动重同步，非轮询）
  installPlugin(sourceDir: string): Promise<PluginChangeReceipt>; // 安装本地目录包（POST /api/plugins/install 本地路同源；拷贝进 plugins/<id>/；回执权威 application + nextStep 静态码表，失败也是回执不抛）
  installPluginFromNpm(name: string, version?: string): Promise<PluginChangeReceipt>; // 安装 npm 包（D-112 批 1 第二来源；@henira/<id> 剥 scope 落位；version 缺省 latest；engines.henira 装前预检，不满足 = incompatible-version 拒装回执，豁免住设置层）
  restoreDefaultPlugins(): Promise<{
    installed: string[];
    skipped: string[];
    failed: { id: string; reason: string }[];
  }>; // 恢复默认（D-112 决定 4）：外圈 21 件逐件 npm 装缺件（在盘不动）
  listPluginUpdates(opts?: { refresh?: boolean }): Promise<PluginUpdateReport>; // 更新检查（D-112 批 4）：盘上外圈官方件 vs registry latest——TTL 缓存，refresh 穿透；failures 逐件点名
  setEngineWaiver(id: string, waived: boolean): Promise<void>; // engines.henira 豁免开关（D-112 批 4）：写 settings.plugins.<id>.engineWaiver——用户主动豁免，门不退
  setPluginEnabled(id: string, enabled: boolean): Promise<void>; // 启停（settings.plugins.<id>.enabled；内圈 6 件拒绝）
  setPluginOptions(id: string, options: Record<string, unknown>): Promise<void>; // 插件 options 整对象替换（D-096 web 源选择写链；回合边界重挂生效——2026-12-22 审查批起与其他管理动作齐平）
  getWebSources(): Promise<{
    configured: { searchProvider: string | null; fetchProvider: string | null };
    resolved: { searchProvider: string | null; fetchProvider: string | null };
    search: { id: string; available: boolean }[];
    fetch: { id: string; available: boolean }[];
  }>; // web 源清单（D-096；resolved = sole-available 显示解析——R218）
  removePlugin(id: string): Promise<void>; // 卸载（删 plugins/<id> 整目录；plugins-data 默认保留；内圈 6 件拒绝）
  getPluginData(id: string): Promise<PluginDataUsage>; // 插件数据区占用（plugins-data/<id>/：文件数/字节数；不跟 symlink，超上限 truncated）
  deletePluginData(id: string): Promise<void>; // 显式删除插件数据区（卸载默认保留，只有这个动作才清；D-029）
  executeResource(sessionId: string, pluginId: string, address: string): Promise<ResourceReply>; // useResource 数据泵单跳（henira-data:// 地址；所有权闸 403 / 30s 超时 / 200×1024 截断）
  listDir(sessionId: string, dirPath?: string): Promise<DirEntry[]>; // 会话工作区文件列表（只限会话 cwd；隐藏项不返）
  readWorkspaceFile(sessionId: string, path: string): Promise<WorkspaceFileContent>; // 工作区文件读取（R190；cwd 围栏 + realpath；文本 1 MiB 截断 / 二进制 base64；双形态同语义）
  listDirs(): Promise<RegisteredDir[]>; // 登记工作目录（data-directory §4 projects.json；D-060）
  addDir(cwd: string): Promise<RegisteredDir>; // 登记（绝对路径 + 存在 + 是目录；非法抛错）
  deleteDir(id: string): Promise<void>; // 删登记目录（该 cwd 全部会话 + 登记条目；盘上工作目录不动；busy 抛错——D-060）
  browseDirs(path?: string): Promise<DirBrowse>; // 全局目录浏览一层（新增目录弹窗数据源；D-060）
  deleteSession(id: string): Promise<void>; // 删单个会话（账本目录整棵；busy 抛错——D-060）
  // 界面绑定状态四方法（✓ 界面持久化批——D-063；写时机 = 客户端防抖 + 关页 / 切会话冲刷）
  getUiState(): Promise<GlobalUiState>; // 全局"上次选中"（backing state/ui.json）
  putUiState(doc: GlobalUiState): Promise<void>;
  getSessionUiState(sessionId: string): Promise<SessionUiState>; // 选中会话时拉取回填
  putSessionUiState(sessionId: string, doc: SessionUiState): Promise<void>; // 整份原子重写，后写者赢
  events(): AsyncIterable<ServerFrame>; // 全局帧流（connected / 快照 / 增量 / sessions.changed / plugins.changed），
  //   内置断档不猜纪律与重连
}

// 形态一：进程内（cli run / 测试 / 嵌入③）——loadConfig → applyConfig → createHarness 聚合官方
//   preset + 缺省 fail-closed InteractionService（没人应答一律拒；嵌入方可整只替换，packages.md 槽位归属）
function createRuntime(opts: RuntimeOptions): Promise<HeniraFacade>;

// 形态二：远端（Web / 跨进程①）——REST + SSE 解析 + 重连 + 断档重拉；token 可选
function createClient(opts: {
  baseUrl: string;
  token?: string;
  fetch?: typeof fetch;
  maxBackoffMs?: number; // 重连退避上限（默认 5s；起始 500ms 指数）
  linkIdleTimeoutMs?: number; // R193 链路看门狗：默认 30s（2×心跳）无字节/无响应头 = 半开 → 重连（非正值回落默认，上限钳 setTimeout 上限）
}): HeniraFacade;
```

- 词表类型真源 = `@henira/protocol`（Row / Delta / ServerFrame / SessionSnapshot / SessionState / PromptReceipt）；进程内形态在宿主进程内合成同一词表，不经过 HTTP。

## web —— 正式宿主（可嵌入界面，D-037 / D-038 / D-043；定稿 2026-11-17）

```ts
// 界面从外部注入 client；web 自身的宿主用法 = 注入同源 client 的特例。
// npm 用户 = @henira/sdk（client）+ @henira/web（界面）两包组合；所有 web 系宿主都说 server 协议（D-034①）。
// web 客户端 = 哑渲染器：行 store 应用增量 → 渲染行（事件→UI 组装逻辑在 server 投影器，客户端零 reducer）；
// 流式文本用透明度浮现（DOM 首帧完整、只动画透明度——虚拟滚动测高稳定）。
type Layout = "full" | "center" | "composer" | { parts: WebPartSpec[] }; // 缺省 = 完全体（D-043 第 7 条定稿）
function createWebApp(opts: { client: HeniraFacade; layout?: Layout }): WebApp;
interface WebApp {
  mount(el: HTMLElement): void;
  dispose(): Promise<void>;
}

// ── 官方件承重缝（件 + 会话上下文一起给；M4 批 A 扩定——D-057 slots / D-059 主题字符串 id；
//    三栏骨架批扩宿主级关注面——全部可选，宿主缺省 = 对应 UI 不渲染，feature-detect 先例）──
interface WebPartContext {
  client: HeniraFacade;
  sessionId: string | null; // 当前会话（null = 未选中）
  selectSession(id: string | null): void; // 会话切换（承重缝：SessionList → 宿主单源）
  t: (key: string) => string; // D-050 locale 取字（缺 key fail-loud；D-059 语言包覆盖优先、回落 zh）
  theme: string; // 主题 id：官方 light/dark 或已装主题包名（D-059）
  locale?: string; // 生效语言 id（宿主 boot 还原后的实际值——语言页显示生效值不读磁盘旧值；旧宿主缺省 = 官方 zh，审查三修 2026-11-19）
  store: RowStoreLike; // 流式增量从哪来
  host: PluginUiHost; // 宿主门面（14 方法；另含可选 tokenizeCode?）
  slots: ReadonlyMap<string, readonly SlotPart[]>; // 槽位只读视图（结构性 / 区域 + 行级，D-057 / D-062）
  chains: ReadonlyMap<string, readonly ChainEntry[]>; // chain 槽只读视图（R182；priority 升序，消费侧 electChain）
  composer?: ComposerApi; // 输入座位 API（R183）：仅 composer.* 子树由 ComposerDock 注入——草稿/焦点/按次模型绑定/审批回调
  prefillRequest?: PrefillRequest; // host.prefill 的投递通道（D-092 接线）：请求常驻到被消费——输入框运行时处理完调 ack() 清除（不能投递一次即清：root.render 是调度的，提交前插进的重渲会把带请求的那帧顶掉）；草稿为空才回填并聚焦，已有草稿不覆盖；只回填不发送
  preview?: PreviewApi; // R188 预览：open(target) 按 settings.ui.preview 路由到右栏 tab / 弹窗；设置页用 settings/setMode
  uiState?: SessionUiState; // 每会话界面绑定态（D-063，宿主加载好的文档）
  updateUiState?(patch: SessionUiState): void; // 部件只交 patch，宿主合并防抖落盘
  layout?: "full" | "center" | "composer" | { parts: Partial<Record<WebSlotName, WebPart>> }; // D-043 挑件（缺席按 full）
  safeMode?: boolean; // 安全模式徽标（双击 Alt 由宿主管）
  sessionCwd?: string | null; // 中列 header 目录名
  onTheme?(next: string, cssUrl?: string): void; // 设置弹窗主题页（D-059 <link> 注入在宿主）
  onLocale?(dict: Record<string, string> | undefined, localeId: string): void; // 设置弹窗语言页
  openSettings?(section?: "theme" | "locale" | "permission" | "models" | "plugins"): void; // 设置弹窗开（宿主持有开合状态；弹窗跟随 section 变化——R199）
  closeSettings?(): void;
  settingsSection?: "theme" | "locale" | "permission" | "models" | "plugins" | null; // 当前开着的分区（null = 关闭）
}
type WebPart = (ctx: WebPartContext) => ReactNode;

// ── 预览 API（R188）：官方件与第三方件共用；文件只存行引用，正文现场解析 ──
type PreviewTarget =
  | { kind: "file"; path: string; rowId: string } // 行在窗 = 该 tool 行 input/output；行出窗 = 工作区路径读取（R190）
  | { kind: "image"; src: string; alt?: string }; // src = URL（引用，可持久化）或 data:（本页内存，落盘剔除）
interface PreviewApi {
  settings: Readonly<Required<PreviewOpenSettings>>; // { file: "panel"|"modal", image: ... }（只读快照；写入走 setMode）
  open(target: PreviewTarget): void; // panel = 当前会话 rightPanel 加/激活 tab；modal = 框架件渲染弹窗
  setMode(kind: "file" | "image", mode: "panel" | "modal"): void; // 内存即时 + settings.json 深合并落盘
  modal: PreviewTarget | null; // 弹窗模式当前目标（框架件渲染）
  close(): void;
}

// ── 预览缝（R190，D-076）：sidebar.right.preview.<后缀> 的件形状。官方兜底体注册在通配 *
//    （与第三方同一注册路径）；解析 = 最长后缀（复合后缀支持）→ * → 代码兜底；预览键全族 single 占用；
//    注册口归一（R191）：后缀小写、去前导点、空后缀→*，占用判据与解析键空间一致 ──
interface PreviewViewArgs {
  ctx: WebPartContext;
  target: PreviewTabPayload; // { kind: "preview-file"|"preview-image"; path?; rowId?; src?; alt? }
  ext: string; // 归一化扩展名（小写、去点、取最后一段；无扩展名 = ""；图片 = ""）
  row?: ToolRow; // store 中按 rowId 找到的 tool 行；行已翻页出窗 = undefined（正文走 read()）
  read(): Promise<WorkspaceFileContent>; // 会话 + 路径的 workspace 文件读取（不锚定工具行）
}
type PreviewView = (args: PreviewViewArgs) => ReactNode;
interface WorkspaceFileContent {
  path: string; // 实际读取的绝对路径（会话 cwd 围栏内）
  encoding: "utf8" | "base64"; // utf8 = 文本（可能截断）；base64 = 二进制（完整）
  content: string;
  size: number; // 磁盘文件总字节数（截断前）
  truncated?: boolean; // 文本超过 1 MiB 上限
}

// ── 交给输入框的请求（host.prefill 的投递载体，D-092 接线）：常驻 ctx.prefillRequest 直到被消费——
//    输入框运行时处理完（回填，或因已有草稿跳过）必须调 ack() 让宿主清除。只回填不发送 ──
interface PrefillRequest {
  text: string;
  ack(): void;
}

// ── 输入座位 API（R183，dsh owner props 行为层）：ComposerDock 构造、注入 composer.* 子树。
//    草稿/焦点/按次模型绑定/审批回调的唯一真源——座位件与 bar 不各自私存状态 ──
interface ComposerApi {
  sessionId: string | null;
  draft: string; // 当前草稿（会话级，持久化走 updateUiState）
  setDraft(text: string): void; // 本地态 + uiState 双写
  focus(): void; // 焦点回输入框（bar 已挂载）
  busy: boolean;
  isEmpty: boolean; // 无历史（占位三态/空态判定）
  sendFailed: boolean; // 上次提交失败且草稿已回填（消息 / 压缩命令同口径）
  sendErrorText?: string; // 已本地化的失败原因（缺省用 composer.sendFailed 文案）；随 sendFailed 一起置位 / 清除
  sendNotice?: string; // 已本地化的提交回执说明（如压缩被跳过：历史不足）；非失败，草稿不回填；下次提交清除
  model: string; // 按次模型绑定（会话级记忆）
  setModel(next: string): void;
  effort: ReasoningEffort | null;
  setEffort(next: ReasoningEffort): void;
  permission: PermissionMode; // 生效权限档（D-080：显式记忆 → settings 默认 → ask）
  setPermission(next: PermissionMode): void; // 切换：本地态 + 会话 uiState 记忆（升格 full 的确认卡归 chip 件）
  catalog: ModelCatalog; // 目录快照（composer.model 席消费）
  settingsReady: boolean; // 宿主 getSettings/listModels 齐备
  // 提交：缺省用草稿；steer=忙时插话。首词 /compact = 手动压缩意图（其后为说明；D-092）——
  // 与消息同一个提交函数：经 client.compact() 入同一条队列，被拒 / 失败回填草稿；steer 对压缩无效
  submit(text?: string, opts?: { steer?: boolean }): void;
  stop(): void;
  pendingApproval: ApprovalRow | undefined; // 队首待审批（接管面）
  approvalQueueTotal: number;
  onApprovalDecided(requestId: string): void; // 点击即退场（乐观）
  onApprovalFailed(requestId: string): void; // settle 失败回滚
  pendingQuestion: QuestionRow | undefined; // 队首待提问（R184；priority 5 压过审批）
  questionQueueTotal: number;
  onQuestionDecided(requestId: string): void; // 提交/取消即退场（乐观）
  onQuestionFailed(requestId: string): void; // settle 失败回滚
  registerInput(el: HTMLTextAreaElement | null): void; // bar 登记焦点目标
}
```

- **plugin-web-ui = 真插件**（D-043）：id-only 条目进 defaultPreset（无引擎 definition），web 宿主经**公共注册路径**装载其 UI 模块，件经 `UiModuleContext.registerSlot / replaceSlot` 挂载；可整只替换；安全模式（双击 Alt / `?ui=safe`）= 不激活任何 UI 模块、只渲染官方默认组合（web 宿主实现，web-ui 供默认组合）；未装件的槽位**收起**（不渲染不占宽）；
- **编译期出口**（D-043 第 7 条定稿）：`@henira/plugin-web-ui` 同时导出布局 + 官方件（会话列表 / 对话面板 / 输入框 / 审批卡）+ `locales/zh` 字典——web 宿主 import 同版本件，官方件与插件用件同一零件库；**不 eval 插件源码（模块加载，D-021）**；
- **组织约束（D-043 第 8 条，首发生效）**：web 界面自第一行代码起按"可拆组件 + 槽位组合"组织，默认组合只是一种排列；
- **挂载点词表 v1 十七个 ＋ 零件槽七个 ＋ 回复围栏缝（D-057 行级四缝 2026-11-17 ＋ D-062 结构性 / 右栏 tab / 词表正名 2026-11-18 ＋ E6 审批卡缝 2026-11-21 ＋ R182 输入座位 / chain 2026-11-22 ＋ R183 输入座位四席 2026-11-22 ＋ D-109 `ui.*` 零件槽七名 2026-12-27 ＋ D-110 `ui.reply-fence.<语言>` 2026-12-27）**：结构性一个 `layout`——**整页框架槽**（官方框架件默认占用；区域件各自独立注册，框架渲染时读登记簿——**无「同一注册声明子槽」机制**；`replaceSlot("layout")` = 整页重排，官方区域件仍在登记簿可继续读取，安全模式回落官方框架）＋ 区域级四个 `sidebar`（左栏）/ `conversation`（中柱）/ `composer`（**输入座位**——官方默认件 ComposerDock，chain 接管路由）/ `sidebar.right`（右栏，官方默认件 = tab 框架——ZCode 式 tab 条 + 加号 / 下拉列已注册面板；`sidebar.right.tab` 追加位一件 = 一个插件 tab 面板，多件共存 order 排序）＋ **输入座位子槽六个（R182 两名 ＋ R183 四席）**：`composer.bar`（**常驻输入栏**，single；官方默认件 = Composer，chain fallback——接管时保持挂载、`display:none`，草稿 / DOM 态不丢）· `composer.takeover`（**接管 chain**：条目 = `id + priority + select(owner) + Component`；priority 升序、select 首个非 null 当选；官方条目 = 提问（priority 5，R184 已落码）与审批（priority 10）——提问压过审批；消费件负责 fallback 挂载与 overlay 隐藏；官方条目同走公共注册路径，第三方 `replaceChainSlot` 顶替、卸载按登记回落）· `composer.model`（**模型席**，single——模型 + 思考档同一席，官方默认件 = ModelSeat；第三方 `replaceSlot` 顶替）· `composer.left` / `composer.right`（**工具排左 / 右追加位**，list——官方空，只给插件加按钮）· `composer.dock`（**输入卡外通栏条目**，list——官方默认件 = QueueDock 排队面板 + TodoDock 任务进度条（todo 批 2026-12-13，order −10 排排队面板上方），审批接管时仍可见）＋ 行级五个 `tool.call.view.<工具名>`（工具卡 keyed；官方默认占用、插件顶替、卸载回落。E5 起**官方自己也走 keyed 注册**——八键 `tool.call.view.{bash,powershell,edit,write,read,glob,grep,ask_user}` 官方 per-tool 卡经 `webUiModule` 注册进缝（安全模式同灌），插件 `replaceSlot` 顶替、卸载回落官方；MCP 工具是动态 wire 名无法逐个注册，ToolRowView 前缀路由：精确 key 缺 → 查 `tool.call.view.mcp` **总缝**（渲染总缝槽内件本身；官方 MCP 卡默认注册在此，插件可整类顶替）→ 通用卡兜底；`tool.call.view.mcp` 为总缝保留键——字面名 `mcp` 的工具不进总缝、直接落通用卡）· `approval.view.<工具名>`（**审批卡 keyed**，E6：官方 per-tool 审批卡注册进缝——edit/write diff 预览、bash/powershell 命令行、read/glob/grep 路径摘要、未知工具 JSON 预览；数据源 = ApprovalRow.args 完整原样（D-046「挂起自足可渲染」）；插件 `replaceSlot` 顶替、卸载回落通用卡）· `conversation.images`（**消息图片画廊**，D-108 批 3 落码——官方画廊件注册为默认件（module.ts 与 host.ts 安全模式双通道同灌）、消费在**用户消息附件行**（媒体缩略块经槽显示；原「assistant 行消费」无附件数据为假缝已搬正）、件形状 `{ctx, attachments}`、消费取第一件，第三方 `replaceSlot` 顶替、卸载 / 槽缺席回落内置体）· `turn.tail`（回合尾追加位，registerSlot 多件共存按 order——最终回复富结果呈现挂此处，追加不改写回复正文）· `sidebar.right.preview.<后缀>`（文件预览 tab 的 body 实现缝，keyed；官方兜底体注册在通配 `*`——插件按后缀（含 `tar.gz` 复合）注册或 `replaceSlot` 顶替、卸载与渲染崩溃回落官方；预览键全族 single 占用；件形状 `PreviewView`，R190）。词表名以宿主代码三名正名（原 D-033 名 session.top / composer.above 作废，D-062——按文档写插件从"静默忽略"变"直接生效"）。**markdown 正文本体不可插**：`renderMarkdown` 保持宿主门面方法，正文渲染永远是官方实现——可插的是容器（框架 / 区域 / 工具卡 / 画廊 / 回合尾 / 右栏）不是内容；`chat.node` 式整行替换不进 v1（绕过宿主渲染管线，与界面统一视觉系统冲突，有真需求再议）。**落码随批 C**（第三方 UI 装载通道同批，D-062）：`layout` / `sidebar.right` 区域槽 / `sidebar.right.tab` 此前不被宿主读取、`sidebar.right.preview.` 前缀已接受但渲染挂点缺（D-059 先例；R190 已补）；行级三缝已生效（M4 批 A）；**三栏骨架批已生效（2026-11-18，先行于批 C）**：`layout` 槽（官方框架件 = plugin-web-ui `LayoutFrame`，宿主 root 只挂 layout——宿主零界面 JSX）· `sidebar.right` 槽（官方默认件 `RightPanel` tab 框架；`rightPanel{open,active,tabs}` + `layout.rightWidth` 进 ui-state 按会话持久化）· `sidebar.right.tab` 追加位（注册件各成一 tab）；**R182 输入座位 / chain 已生效（2026-11-22）**：`composer` = ComposerDock（消费 `composer.takeover` chain）· `composer.bar` = 常驻输入栏（fallback，接管时 display:none 保持挂载）· 宿主 chain 登记簿与 `WebPartContext.chains`；**R183 输入座位四席已生效（2026-11-22）**：`composer.model`（single，官方 ModelSeat）· `composer.left` / `composer.right`（list，官方空）· `composer.dock`（list，官方 QueueDock——排队面板移出 bar，接管时仍可见）· single 语义（`registerSlot` 认领/顶替、卸载回落）· `WebPartContext.composer`（ComposerApi）；**R184 提问已生效（2026-11-23）**：`ask_user` 专用工具（插件 `plugin-ask-user`——与审批分离，答案即工具结果）· `composer.takeover` 第二条官方条目 `question`（priority 5 压过审批）· `question/*` 账本对 + `QuestionRow` 投影 + `POST /questions/:requestId` · `tool.call.view.ask_user` 痕迹卡 · ComposerApi 提问面；**R190 预览缝已生效（2026-11-23）**：`sidebar.right.preview.<后缀>` 渲染挂点接线——官方兜底体注册通配 `*`、插件按后缀顶替、预览键 single 占用、`PreviewView` props `{ctx,target,ext,row?,read()}`、工作区文件读取 `GET /api/sessions/:id/file`（文本截断/二进制 base64）；**零件槽七个 `ui.*` 已生效（D-109 批 2，2026-12-27）**：`ui.select` / `ui.confirm-dialog` / `ui.diff-rows` / `ui.row-chrome.tool-row` / `ui.row-chrome.disclosure` / `ui.copy-button` / `ui.status-glyph`——跨包共用零件逐一起名入册（**一名字一通道**：换 `ui.select` = 全产品共用下拉齐变，私有实现不随换），part 语义（= single：官方默认件在位可顶替、卸载回落、第二家第三方冲突）；字面量真源 = `@henira/ui-foundation` 名册 `UI_PART_SLOTS`（宿主词表导入认领，逐名生效、不按 `ui.` 前缀泛化），`foundationModule` 注册（webUiModule 插件通道 + host.ts 安全模式双通道同灌）；替换件纯呈现吃同名 `…Part` props 契约（dsh inject 面 + Labels 同形状），消费 = 槽上一次解析 + 静态默认件兜底（`slotPart` 助手；宿主 markdown 管线无 ctx、经 mdOpts.parts 注入槽表）；「markdown 正文本体不可插」口径不变——可插的是零件呈现层（复制钮等）不是正文渲染管线（管线本体 / `chat.node` 式整行替换不开放）；**D-110 修订一处边界（2026-12-27）**：正文中**已认领的代码围栏**呈现可插——`ui.reply-fence.<语言>` keyed 前缀，认领件接管该类围栏（渲染 children=官方代码块=包层 / 不渲染=整块顶替），无认领 / 停用 / 卸载 / 崩溃（SlotBoundary 隔离）= 官方代码块照画，`ReplyFencePart` 契约出 `@henira/ui-foundation`，`ui.reply-fence.` 前缀全族 single 占用、不向 `ui.` 泛化；
- **视觉语言（设计基线）**：
  - 过程纪律 = 项目内 skill `.agents/skills/frontend-design/`（设计计划先行 + 俗套自查 + 截图自审，Anthropic 官方，Apache 2.0）；质量闸 = `.agents/skills/no-ai-design-slop/`（紧凑闸门 + 移除测试，MIT）——web 步开工先 load，写码期间照办；
  - 配色 = CSS 变量 token（暖单色基底 + 语义粉彩点缀思路自 minimalist-ui 蒸馏），**明暗双主题**（theme 切换 = 换变量组，判据③）；嵌入方零样式依赖（token 随组件注入）；M4 批 A 视觉二轮起层次机制 = **前景色派生透明度档**（surface 5% / hover 8% / selected 10% / border 10-16%，color-mix 自 --henira-text——ZCode 行为层参照 2026-11-17），行内淡面用派生档、浮层面板用实色 `--henira-panel`（透明档不作浮层）；运行态 = 文字扫光（`.henira-sweep`）不用转圈 spinner；
  - 布局与部件基线（批 A3，2026-11-17 用户拍板照 ZCode 形态；**输入座位 R182 按 D-072 修订**）：**会话列表按工作目录分组**（折叠组头 = caret + 目录名 + 会话数徽标，活跃会话所在组自动展开——ZCode projects view 行为层）；**设置齿轮住侧栏左下**固定行（ZCode WorkspaceSidebarFooter 行为层）；**输入座位（R182）**：`composer` = 接管座位（官方件 ComposerDock，chain 路由 `composer.takeover`），`composer.bar` = 常驻输入栏（chain fallback；审批/提问接管时保持挂载、`display:none`，草稿 / DOM 态不丢，焦点移入接管卡、决定后回输入栏）。输入卡视觉照 ZCode：`--henira-card-bg` 白底 + 10% 细边 + 16px 圆角 + 两层轻影（`--henira-shadow-composer`），hover / focus-within 只把边框加深到 16%（不再黑边聚焦），内部无独立焦点环；编辑区最小 40px / 最大 160px / 行高 20px / 占位最弱档；工具排 = 28px 高 / 14px 字 / hover 浅底不描边，左 = 模型席（`composer.model`，官方 ModelSeat：模型选择器 + 思考档；触发钮只显示模型显示名——厂商 id 不进按钮，绑定值目录里失效即回落清单首个，2026-11-19）+ 左追加位（`composer.left`，官方空）、弹簧、右追加位（`composer.right`，官方空）+ 28px 圆形发送/停止钮；占位三态 = 空会话「向 Henira 提问」/ 有历史「提出后续修改要求」/ 忙「继续输入以排队后续修改」（键盘教学与忙态常驻提示退场，修饰键提示由发送钮 tooltip 承担）；排队卡 = 上圆角 + 负底边距 + 半透明底 + 毛玻璃，贴输入卡后沿；**R183 起排队卡住 `composer.dock`（bar 外），审批接管时仍可见**；**发送/停止语义 = ZCode**（忙+有草稿 = 发送排队、忙+空草稿 = 停止——有字时圆钮恒为发送）；prompt 失败回填草稿 + 行内错误提示（不静默）；**对话列宽三档**（列含内衬默认 808px → 视口 ≥1124px 896 → ≥1540px 1152，对话列与输入 dock 同档——ZCode conversationLayout 672/896/1152 行为层；**R200 起列宽作用在滚动视口内的内层列，视口本身铺满中列**）；**滚动条细圆条**（14px 槽 / thumb 3px 透明边 padding-box 胶囊 / track 透明 / 色=border 派生档；**R200 起对话视口 `scrollbar-gutter: stable both-edges`、滚动条贴中列最右**；输入区外层按浏览器实测槽宽（`--henira-scroll-gutter`，离屏探针量 `(offsetWidth-clientWidth)/2`）同宽内缩 → 用户气泡右缘 = 输入卡右缘、助手正文左缘 = 输入卡左缘（D-083）——ZCode styles.css 数值档行为层，实现自家写法）；**R201 卡片化（D-084，含同日修订）**：左/中/右三栏 = 1px 描边 + 12px 圆角的卡片（拖宽把手 4px 即栏缝、缝只在栏间、四周贴窗口；最大化右栏同为圆角全屏卡），顶行各管各的；卡片底色不变、无阴影，R200 的对齐不变量在卡内继续成立；usage 不进对话区（数据仍在行上，R178）；
  - **长会话渲染（批 A'，2026-11-18——D-061）**：对话时间线虚拟滚动（tanstack react-virtual——ZCode 同款；虚拟单位 = 轮，turn 相同行不拆散；measureElement 动态测高、estimateSize 一屏兜底、overscan 2；会话切换以 sessionId 为内层 React key 重挂换测高缓存）；**bottom-follow**（上滚手势 wheel/touchmove/方向键 capture 解除 + 落点贴底 48px 恢复 + 回底按钮——dsh 显式按钮不取）；**滚顶翻页**（scrollTop < 64 且 hasOlder → `sessionRows(before=窗口首行 rowSeq)` → store 前插合并（只收窗口首行之前 + rowId 去重）+ scrollTop 补位防跳顶；宿主缺 sessionRows = 静态窗口）；**行引用契约**（store：未变行同引用、变化行新对象）+ RowView/SessionRow memo（比较函数拆稳定子集 row+t+host+slots——ctx 本体每渲染新对象不可比）；jsdom 无 ResizeObserver 降级全量渲染；
  - **侧栏目录区（R127，2026-11-18 用户三拍板——D-060）**：分组数据 = 登记工作目录表（`client.listDirs` 驱动——空目录也显示、未登记 cwd 补组、无 cwd 归「其他」）；宿主**五可选方法齐备才渲染目录交互**（缺任一退化纯 cwd 分组）；区头 hover 显「＋目录」（服务端目录树弹窗：此电脑 → 盘符 → 目录逐级懒展开 + 路径输入框双通道，浏览器拿完整路径）；目录行 hover 显 ＋ = 在该目录新建会话（`createSession({cwd})` 服务端自动登记）；右键组头/会话行出非模态菜单（目录 = 新建会话/复制路径/删除目录；会话 = 删除——busy 项 disabled「运行中，请先中断」）；删除一律模态确认（硬删不可恢复，不学 ZCode 软删两击——确认弹窗 + busy 前置守卫）；
  - **会话列表刷新契约（R176，2026-11-22——五家 0/5 铁律落码；D-089 扩触发）**：列表**装载一次 + `sessions.changed` 信号驱动**（建 / 删 / fork / 懒挂载 / 目录增删 / **挂起审批或提问出现与收口**）——250ms 去抖 + 单飞（在飞只标脏、落定恰补一枪）+ 失败保旧列表**不自动重试**（下个信号再来）；`state.updated` 帧就地翻 busy 点（零请求）；重连快照对未知会话补一次重载。**流式 token 增量绝不触发列表请求**（行 store 通知不再接列表刷新）；e2e 以网络面板计数断言「流式回合列表零请求」；
  - **中间对话区输出组织契约（R178，2026-11-22——按参照实现逐行修正，D-069；D-068 的旧描述以本节为准；2026-12-21 goal 类别批与 2026-12-24 工具行对照 ZCode 三批已回写本段，修订留痕见 D-069 后续修订）**：视觉层级 = 正文 / subtle 类别与摘要 / subtlest 状态；**行本身无边框无底色，结果才用卡片**，hover 才提亮显箭头。**工具行** = 工具身份图标（read/search 放大镜、bash/powershell 终端、edit/write 铅笔、MCP 插头、兜底扳手，16px 弱色）+ 类别词（正在读取 / 已读取、正在搜索 / 已搜索、正在执行 / 已执行、正在编辑 / 已编辑、正在写入 / 已更新、MCP）+ 主信息 + diff 计数 + **仅失败时**的状态词（虚线下划线 + 原因 title）；成功行不显示状态词 / 单次耗时；错误不自动展开；展开状态按 `sessionId:callId` 记忆。**read / search / glob 是静态行**（`canToggle=false`，无按钮语义 / 箭头）：read 主信息 = 文件图标 + 文件名（点击弹窗看账本已捕获 content；不显示行号范围 / 耗时）；search / glob 只有一句「查找 \<query\>」/「列出 \<path\>」，不展开结果列表 / 文件 chip。**思考块**：默认收起；「正在思考」/「思考 Ns」（秒数只在有真计时时显示——历史行无起点只写「思考」，不编造时长占位，2026-12-24）；流式摘要在同一行右侧；展开 14px/1.75 纯文本、左导线、max-h 240；**每轮只显第一条思考**（其余思考零 DOM——轮布局过滤层在分组前剥除不破组；ZCode 首条 reasoning 同语义，2026-12-24）；**流式中展开直接落在最新一行并继续跟随（用户上滚 >4px 暂停、回底恢复；已收尾的思考展开从头看——R194）**。**完成轮过程折叠**：最终回答之前的思考 / 工具 / 中间文本收进「已工作 3 分 44 秒」（无「用时」、无工具计数；底边细分隔线；箭头常显），最终回答留在外面；运行中不显示轮级折叠头（过程直接展开 + 末尾「工作中 + 时长」加载行）；中断「已停止」、无时长「已处理」；异常轮默认展开；用户手动开合优先；回答行不再把 reasoning 挂块内——每轮首条思考拆成独立兄弟块，收起时随折叠隐藏、展开时在正文上方现身，思考块与正文块各自吃文字边界档（思考→文字恒 20px；思考挨工具照旧 4px 进组；2026-12-24 拆分，R228「思考归属正文块」旧形状作废）。**轮内过程分组**：连续「思考 + 有类别的工具」**项数 ≥2** 折叠（思考也算一项）；类别表 = explore / run / change / session / goal（2026-12-21 登记）/ skill、plugin（2026-12-24 登记：skill 工具、plugin_manager、mcp__ 前缀）——只有未登记类别的第三方工具仍是边界散行；组头统计多段拼接、只拼计数 >0 的段：「已查阅 N 项，已执行 N 命令，已修改 N 文件，目标操作 N 次，已加载技能 N 次，插件操作 N 次」（运行中未完成措辞；中文逗号；change 按去重文件数，路径未知单列）；**收起态修改组显示去重文件名（basename；展开回统计）**；运行中组头显示当前活动项摘要，**展开后显示统计**；组内左导线 + 240px 上限内滚（2026-12-24 与全站卡帽归一同值），**子行不重复工具图标、思考块不叠二级导线（组导线唯一）**。**todo_write 行不进折叠流**（轮布局过滤层整行滤除——清单呈现归输入区 TodoDock 承载；行在上游不存在才不破相邻组）；**veto 熔断注入行（user 行 source="veto"）归工作段**（原落散行把整轮判成不可折叠永久展开——2026-12-24 修复；steer 真人插话仍留散行断折叠）；**行头 tooltip 不上 callId**（rowTitle = 工具名）。**用户消息附件行（D-108 批 3，2026-12-24）**：附件行在气泡外上方、气泡只装文字（dsh UserContent 拓扑）；媒体缩略块（48px 圆角、GET content 端点直链）经 `conversation.images` 槽显示（官方画廊件为默认件、第三方 replaceSlot 顶替、槽缺席内置体兜底）+ 点图灯箱（Esc / 点击关）；文件 / 文件夹胶囊直排（无槽），文件胶囊点开右栏预览（`attachments/` 前缀走 GET content 端点桥——workspace 读撞 cwd 围栏；图片内置体直链渲染）、文件夹胶囊 v1 不可点；无删除钮——发送后归消息所有。**审批**：pending 在输入区 dock；**settled 痕迹不进官方对话流**（行模型无 approval 行；数据仍在 store，自定义 conversation 区域可消费）。**不上屏**：usage / 思考档行徽章、assistant 下「已中断」胶囊。**结果卡**：兜底扁平参数 = 两列键值表（不露花括号；空对象显「无参数」），嵌套对象才用 JSON；MCP 结果优先（短结果小卡 / 长结果代码块 240px——2026-12-24 与全站卡帽归一）+ 参数收进二级「查看调用详情」；execute 命令 3lh 可展开到 10lh、输出 5lh；diff 上限 240px。正文 markdown：14px / 1.75 / 0.025em；strong 500；ul 各级 disc、ol inside、li 内 p margin 0；行内 code 12px 无边框；标题 mt 24 / mb 16；引用 pl 12；链接蓝色点线；外链新标签、相对链接不导航。**不改协议 / 行投影 / 存储 / 槽语义**；`conversation` 区域槽、`tool.call.view.*` / `tool.call.view.mcp`、`approval.view.*` 顶替与卸载回落、公共出口与 `ToolCallView` / `ApprovalCardView` props 原样保留；JSX 结构变化只发生在官方默认件内部；
  - **CSS / 组件组织（R177 初拆 / R178 对话区 / R187 二次拆分 / R188 设置重排）**：样式拆 `plugins/web-ui/src/styles/` 分区文件，对话区再拆 `styles/conversation/` 六个功能文件（`00-motion` / `10-markdown` / `20-actions` / `30-rows` / `40-turn` / `50-empty`），输入区拆 `composer/`（shell / model-select / queue / approval / question / trace）与 `controls/`（HeniraSelect 基础弹层，保持原级联位置），三栏/弹窗/设置拆 `sidebar/` / `dialogs/` / `layout/` / `settings/`；入口 `tokens.css` 只做 `@import` 汇总（包出口 `./tokens.css` 不变，宿主 import 零改动；构建 copy 脚本递归复制 styles/）；组件按职责拆 `parts/conversation/`、`parts/tool-cards/`、`parts/settings/`（模型管理四视图 = `models/` 下 index/list/picker/connect/custom + shared）、`parts/session-list/`，旧路径保留 re-export 薄壳；中间区布局样式出组件、走 CSS 类；
  - **界面收口（R188，2026-11-23）**：左栏会话行 = 服务端派生 `title`（首条非 breaker user/message，40 码点截断；空 → 目录名回落）+ 相对时间（刚刚/N 分钟/N 小时/昨天/N 天/日期）；busy 只留前置 spinner，无 idle 灰点；「＋新会话」= 图标+文字安静行；中列 header = 目录弱前缀（Folder 图标）+ 标题强（真实 title，缺省「新会话」），不再用「·」点串；空会话草稿态 = 按时段问候 + 品牌水印 + 一句真实能力提示（无 suggestion 假卡片）；设置「外观」= 页标题/说明/行卡（主题 select + 文件/图片预览分段），语言页同版式；文件预览默认右侧 tab、图片默认弹窗（`ui.preview` 按类型可改；文件 tab 只存 rowId/path 引用，正文现场解析），`ctx.preview` 为官方/第三方共用入口；工具行失败状态固定贴右、开合 300ms（reduced-motion 直卸）、edit old===new 显示「无变更」行；diff 按扩展名 shiki 高亮（异步、120k 上限、失败降纯文本）；插件页按内置/可管理分段、统一 switch、卸载 hover 浮现；模型管理加厂商标记、meta 去点串、加载/错误态；
  - **审批卡 / 排队卡（R180，2026-11-22——按参照重排；D-071 / R205 D-088）**：审批卡 = **中性弹层卡**（border + radius-xl + panel 底，无黄底 / 无状态徽章）+「权限请求」标题 + 工具预览块（图标 + 等待审批 + 工具身份 + 内容卡：diff / 命令 / JSON）+ **编号选项行**（主文案 + 说明；**选中态 + 焦点跟随，默认第 1 行**；选项行 ↑↓/←→/Tab 移动选中（说明行 ↑↓/Tab），Enter = 确认当前选中行；数字键 1..N 直接裁决、N+1 聚焦说明行；鼠标点未选中行只选中、再点 / Enter / 确认钮才裁决）+ 拒绝说明独立末行（聚焦即选中）+ 底部**常驻「确认」按钮**（说明行选中且为空、或会话不可用时禁用）+ 键盘提示；**D-089 Tab 围栏**：Tab/Shift+Tab 只在「选项 + 说明行」循环，说明框 Tab 与 ↑↓ 同路走 moveSelection，确认钮是鼠标件（键盘用 Enter），确认钮/卡容器上的 Tab 由卡根兜底回选中行——Tab 不出卡；Esc=拒绝（焦点在说明框内只失焦）；焦点在可编辑控件或座位外时不抢键（按钮上 Enter 不抢、Esc 照常拒绝）；首帧焦点不依赖 RAF（同步座位守卫 + `setTimeout(0)` 容器兜底，后台标签页 rAF 停摆也落选中行）。队列计数仅 >1 时以弱色尾注显示。排队卡（**2026-12-14 起改为胶囊 + 面板**，见下「排队胶囊」条；面板内仍是静音列表）：14px 主文字行、steer 徽章、行动作 hover/focus 浮现；暂停态 = 中性提示条 + 继续发送；**D-092：`kind=compact` 行显示 `/compact` + 「压缩」徽章，可删除/立即发送、不可编辑，压缩进行中（无回合 busy）面板照常可见**。keyed 缝 `approval.view.*` 与 `composer.queue.*` 词表不变；
  - **输入座位 / chain（R182，2026-11-22——D-072）**：`composer` = 官方件 **ComposerDock**（chain 接管路由），`composer.bar` = 常驻输入栏（单槽 fallback），`composer.takeover` = chain（条目 = `id + priority + select(owner) + Component`；升序、first non-null wins；官方条目 = 提问（priority 5，R184 已落码）与审批（priority 10））。待审批 / 待提问时输入栏 `display:none` 但保持挂载（草稿不丢），接管卡占同一座位；焦点移入接管座位（提问卡落卡本体、审批卡落选中行——R205 D-088）、决定或提交后回输入栏（仅当焦点没被用户移走）。**乐观摘卡与回滚 / Esc=拒绝 / 可编辑控件守卫不变；审批卡裁决交互自 R205 起为「选中 + 确认」（D-088：默认第 1 行、↑↓/Tab 移动、Enter 确认当前行、常驻确认钮），R206 D-089 补键盘围栏（Tab 只在选项 + 说明行循环、焦点随选中移出说明框、确认钮鼠标件）**；提问卡语义：无预选、Space 多选、Enter 单选推进 / 末题提交、Ctrl+Enter 随时提交、Esc 首题取消整个请求 / 后续题回退、IME 组合不提交（R184）；**D-089 Tab 围栏**：选项/卡容器 Tab 在选项 + 自定义输入循环，自定义输入与页脚的 Tab 由卡根兜底在卡内循环——Tab 不出卡；底部提示含 Tab。**R192 修订**：单选互斥（选选项清空自定义、输入自定义清空选项）且点选即推进；多选允许选项 + 自定义并存；多题导航常驻卡头右端（← 页码 →，到端禁用），footer 只留取消 + 继续/提交；自定义输入 ↑↓ 回选项、单选聚焦未选时按继续自动补选并写回草稿。应用侧兜底：**未答**审批或提问在位时输入栏 submit 直接返回——乐观已答不计：卡已离场、输入栏已回来，不吞发送（审查修复）。chain 登记簿 = `registerChainSlot` / `replaceChainSlot`（官方条目同走公共注册路径，第三方顶替、卸载按登记回落；同槽同 id 冲突 D-022 同款）。**四个座位与 Composer API（R183，2026-11-22——D-073）**：`composer.model`（**single**——模型 + 思考档同一席，官方件 ModelSeat；`registerSlot` 认领、卸载回落、第二家第三方冲突）· `composer.left` / `composer.right`（**list**——工具排左 / 右追加位，官方空）· `composer.dock`（**list**——输入卡外通栏条目，官方件 QueueDock 排队面板；R182 前排队面板在 bar 内，接管时随 bar 隐藏，R183 移出后接管期间仍可见）。四席与 `composer.bar` 共用 `ComposerApi`（`WebPartContext.composer`，ComposerDock 注入）：草稿 `draft/setDraft`（会话级 uiState 双写）· `focus/registerInput`（bar 登记输入框）· 按次模型绑定 `model/setModel/effort/setEffort/catalog/settingsReady` · 发送 `submit/stop` · 审批面 `pendingApproval/approvalQueueTotal/onApprovalDecided/onApprovalFailed`（乐观摘卡/回滚）· 提问面 `pendingQuestion/questionQueueTotal/onQuestionDecided/onQuestionFailed`（R184，同款乐观/回滚）。状态唯一真源 = `useComposerRuntime`（ComposerDock 内），bar 与座位件不私存；`Composer` 单独渲染 = fail-loud（须经 ComposerDock 整座装配）。`composer.bar` 与 `composer.model` 按 dsh single 槽语义落码（同一时刻一位占用）；dsh 的 `input.dock`（卡上）/`composer.dock`（卡下）两缝在本表合并为一个 `composer.dock`（卡上，装第一个真实消费者排队面板），卡下缝等第二个消费者再拆；提问（第二条 chain entry）R184 已落码（ask_user 专用工具 + 提问卡 + 痕迹行）**；
  - **输入座位 / 任务进度条（TodoDock，2026-12-13——D-099 todo 批 UI 增补，用户拍板方案 A；同日四轮视觉返工定稿）**：`composer.dock` 第二官方条目（list 槽 order −10，排 QueueDock 上方、排队卡仍贴输入卡）——**胶囊 + 向上弹面板**：数据 = 行投影 `findLast` 最新 `todo_write` 的 meta（与 `tool.call.view.todo_write` 卡同源，零新 API）；胶囊 30px 高 / 9999px 圆角（两端纯半圆）/ 浮起影，深色主题改「面提亮 + 发丝边」（暗底投影不可见，见 tokens 注）；点击向上弹面板（`bottom:100%; left:0` 贴胶囊左缘，不遮输入区；面 = `--henira-card-surface` 主题面色）；**状态图标 = Phosphor 圆盘族**（完成实心盘勾 / 进行中半圆盘 / 待办虚线盘 / 取消禁止盘），与流内卡**共用** `parts/todo-status.tsx` 映射（文本符号 ×/→/□/− 不进 UI）；非终态胶囊显示「当前项 · X/N」，全终态收口「已完成 · N/N」可展开回看、不自动消失（持久清单留痕；OpenCode region.tsx:499-513「stale never linger」反向采用）；无清单不渲染；中断角标 = 最新写入后且最后一条 user 行后存在 interrupted 行，新 user 行无新中断即消退（todo.md §6 不自动收口的 UI 面）；外点/Esc 收起（`useDismiss`），面板 `role=group`（disclosure 不接管焦点）。结构主参照 ZCode `tui-todo-display.md`（输入框邻接常驻区 + 计数标题），OpenCode 显示判据行为层补盲，折叠 = 通用件；
  - **排队胶囊 + 子智能体入口胶囊（2026-12-14 用户拍板）**：`composer.dock` 四件成族——TodoDock（order −10）/ QueueDock（槽件）/ GoalDock（order 5）/ SubagentDock（order 10）。**排队**：原贴输入卡上沿的通栏静音列表**改胶囊 + 面板**（替换，不并存）——胶囊只读：图标 + 「排队 N 条」+ 冻结角标「已中断」+ 展开箭头；点击向上弹面板（`role=group`，外点/Esc 收起）显示原排队内容（标题行 + 条目行（steer/compact/goal-round 徽章）+ 行级操作：立即发送/编辑/删除 + 暂停横幅「继续发送」）；空队列不显示；`goal-round` 行仍无行级操作（评审批 I-1）。**子智能体**：胶囊只在当前会话有子智能体时出现（读行投影 subagent 行，零新 API）——文案「子智能体 N」（有 running/queued 则「子智能体 N 运行中」）+ 展开箭头；**点击出自己的上拉面板**（与 todo/goal/排队同款 disclosure：`role=group`、外点/Esc 收起）——标题行「子智能体面板」+ 子智能体行（状态圆盘 + 描述 + 状态词，数据同行投影）；**行可点**（有 childSessionId 且子会话快照可读时，hover 出手型）——点击经既有 `host.openSubagentTab` 在右栏打开/激活该子智能体的子会话 tab（与时间线卡/右栏卡片的「在侧边栏打开」同一路径），并收起上拉面板；上拉面板用自己的样式类（`.henira-subagent-popup*`），不复用右栏列表的 `.henira-subagent-panel`。**右栏子智能体面板不动**（它自己的入口/内容保持原样）。两胶囊与 todo/goal 同款：30px 高 / 9999px 圆角 / 浮起影 / 窄窗跟中间栏（`--henira-composer-inline-size`）收缩；`composer.dock` 胶囊件右边距 8px 作同行间距。**v2.1 暂停 park 的队列可见性**：`SessionState.queueParked=true` 时 `QueueDock` 在 `busy=false` 也照常显示（角标「待唤醒」；面板标题「队列已保留…」+「继续发送」调 `resumeQueue` 唤醒）；旧「已中断」冻结角标仍只跟 `queuePaused`。
  - 图标 = **Phosphor**（`@phosphor-icons/react`，MIT），统一经内部 `Icon` 收口组件使用（库可换：换集只动一处）；**字重规范（基础件批 2026-11-20）= UI chrome 静态图标 bold + 操作钮 14px**（regular 细笔画在 ≤14px 操作钮尺寸糊成「小点/空方块」——用户实拍根因；Horse 用 fill、Spinner 保持 regular）；小图标操作钮统一 `.henira-iconbtn` 基类（透明重置全局按钮基线，muted 常态 hover 升 strong + surface-hover）；**统一下拉弹层件 `HeniraSelect`**（`parts/dropdown.tsx`，原生 `<select>` 系统菜单退场——受控单选 + 键盘 ↑↓/Home/End/Enter + `useDismiss` 统一外点/Esc 收，思考档 / 设置主题 / 设置语言三处已换装；复合面板 ModelSelect 保留自研但接 useDismiss + 键盘导航）；排队卡行操作钮 / 右栏 tab 关闭钮 hover·focus-within 浮现（opacity-only）；品牌行 = `Horse` 16px fill + `app.title` 词标（R145 起；R201 卡片化后行底边框归左栏卡片）；标签页 favicon = `packages/web/public/favicon.svg`（Phosphor Horse fill，墨底 `#111` + 暖纸 `#f7f6f3` + `<title>Henira</title>`；vite 拷进 dist-web，server 按扩展名出 `image/svg+xml`，e2e 静态断言锁 MIME）；
  - 文案纪律按 frontend-design 的 writing 节（用户视角命名 / 动词一致 / 错误消息具体不道歉）+ D-050（一切用户可见文案经 `t(key)`，缺 key fail-loud）；
  - 界面资产缝（D-059，**已落码，M4 批 A**）：插件包可带 `locales/<lang>.json` 语言包（缺 key 回落官方 zh，不 fail-loud）与 `themes/<名>.css` 主题包（变量组追加进设置下拉，官方 light / dark 两档永在不可覆盖）；读者 = 官方界面件；`settings.ui.theme` / `ui.locale` 扩为任意已装 id；安全模式回落官方默认组合；清单与伺服走 `GET /api/ui-assets` 两端点（scanUiAssets 住 config-loader）。

## 插件 UI 宿主门面（web 系宿主实现，D-028）

> **不属于 `SlotMap`，不是引擎协议**；只存在于 web / desktop / 云端网页 / 手机网页。TUI 与 headless 没有插件 UI，不实现该门面。UI 模块与宿主同源，**不是安全边界**（D-021）。

```ts
interface UiModuleContext {
  registerSlot(name: string, component: unknown, opts?: { order?: number }): Disposable; // 追挂（append）；name 按当前宿主词表校验（D-033）；
  //   keyed 词表按前缀识别（tool.call.view. / approval.view. / sidebar.right.preview. 前缀合法、后缀自由，D-057 / E6）；
  //   single 槽（composer.bar / composer.model / sidebar.right.preview.* 全族）registerSlot 也走认领/顶替
  replaceSlot(name: string, component: unknown): Disposable; // 替换该区域 / keyed 槽的官方默认件（D-043 / D-057）；同 key 冲突报错（D-022 同款）；
  //   卸载 / 停用自动回落官方（D-048 同语义）；安全模式不装载第三方件、官方默认件同形注册
  registerChainSlot(
    name: string,
    entry: { id: string; priority?: number; select(owner: unknown): unknown; Component: unknown },
  ): Disposable; // chain 槽（R182）
  replaceChainSlot(
    name: string,
    id: string,
    entry: { id: string; priority?: number; select(owner: unknown): unknown; Component: unknown },
  ): Disposable;
  host: PluginUiHost;
}

interface PluginUiHost {
  // 对话：发起仍单口 sendPrompt；接收 = 双向事件流（D-042：订阅 opt-in、增量可并、终局必达）
  sendPrompt(text: string): Promise<TurnReceipt>; // ✓ M3
  subscribe(filter: EventFilter, cb: (e: ServerFrame) => void): Disposable; // ✓ M3 / R202 完整契约
  //   EventFilter = { sessionId?: string; types?: Row["kind"][]; turnId?: string } —— 行词表帧流（ServerFrame）；
  //   types 只看行帧（snapshot 行同滤；state.updated 不受 types 影响）；turnId 过滤行帧、state.updated 仅在 lastTurnId 匹配时投递；
  //   全局列表信号 sessions.changed 只投给不带 sessionId 且不带 turnId 的订阅者（R176）；
  //   每订阅者一条有界队列（cap 256，满则先同步冲刷）/ 16ms 攒批 / 连续 row.delta 同 rowId+field 合并 /
  //   结构·状态·快照帧必达（D-042：增量可并、终局必达）；cb 抛错只记日志，不拖死消费循环
  onTurnFinished(cb: (result: TurnResult) => void): Disposable; // ✓ M3 / R202 语义升级 / R203 排队回执
  //   只认当前会话 + 自己成功 sendPrompt 发起的回合：busy→false 触发一次，按 D-028 映射投递
  //   （error 行 → error、assistant interrupted → interrupted、否则 {ok:true,text}）；
  //   sendPrompt reject → submit_failed；排队条目经账本 `user/message.queueId` 回声对回（D-086）；
  //   重连清空断线前信用、快照按 state.busy 对账（错过终局即出清）；删除 / 升格插话 /
  //   promote 的条目不投（没有独立回合），重启前入队、断线重连前发起的不补投
  prefill(input: { chip?: string; text: string }): void; // ✓ M3 只回填不发送；D-092（2026-11-27）web 宿主接线——经 ctx.prefillRequest 投递，请求常驻到官方输入框运行时消费后 ack（草稿为空才回填并聚焦，已有草稿不覆盖）；首个消费者 = 手动压缩入口（余量面板「压缩」/ 熔断横幅「重试」交 `/compact`）；`chip` 参数仍未落码
  renderMarkdown(text: string, opts?: { streaming?: boolean }): unknown; // ✓ M3 web 宿主返回 React 元素；M4 批 A 起 shiki 高亮（预装 js/ts/python/bash/json，流式中不高亮——delta 高频重渲下高亮留到回合完成）；E2 起 streaming=true 走增量臂（streaming-markdown：冻结已完成顶层块——元素按源偏移 key 只建一次引用复用、每帧只解析重渲尾段 2 块；非前缀输入整体重置），settled 全文单实例一次成型；已知取舍 = 跨冻结边界的链接引用定义流式期渲染为字面文本、settled 自愈，settle 时全文重渲一次（选区丢失一次）；R177 起外链新标签打开、相对链接不导航（`preventDefault`）、GFM 任务列表只读主题化；R188 起内联图片可点开预览（宿主按 ui.preview.image 路由）
  tokenizeCode?(
    code: string,
    lang: string,
  ): Promise<Array<Array<{ content: string; color?: string }>> | undefined>; // ✓ R188 web 宿主（shiki 整段 token 化；差异卡按行取 token——120k 字符上限、未知语言 undefined 降纯文本；可选方法，旧宿主缺 = 差异卡纯文本）

  // 数据
  useResource(address: string): ResourceSnapshot; // ✓ C5（plugin-mcp 数据泵：2s 共享轮询 / 越权地址返回 failed 快照、不订阅）；React hook 语义：仅 render 期调用
  listPlugins(filter?: { category?: string }): Promise<PluginInfo[]>; // ✓ 批 C（GET /api/plugins；只返回 enabled 件；filter 当前未消费——签名预留）
  listDir(path: string): Promise<DirEntry[]>; // ✓ M3（经 server files 端点）；只限会话工作区；隐藏项不返
  readWorkspaceFile(path: string): Promise<WorkspaceFileContent>; // ✓ R190（预览缝 read() 的宿主实现；经 GET /api/sessions/:id/file；旧宿主缺 = 预览仅行快照）
  listSessionsByCwd(cwd: string): Promise<SessionRef[]>; // ✓ M3 / R202（经 GET /api/sessions；cwd 过滤 + 保留 title + updatedAt 降序）

  // 宿主
  getSession(): { sessionId: string; cwd: string } | null; // ✓ M3
  openInExplorer(path: string): Promise<boolean>; // ✓ M3 仅桌面宿主；其他宿主返回 false
  openPlugin(id: string, view?: unknown): void; // M3 空实现（打开另一插件挂载面未落码）
  getInitialView(): unknown; // M3 恒 undefined（view 暂存 / 读后即焚 / 按插件隔离未落码）
}

interface TurnReceipt {
  messageId: string | null; // null = 未排队、直接开跑（发送失败走 Promise reject）
  sessionId: string;
}

type TurnResult =
  | { ok: true; text: string }
  | { ok: false; reason: "interrupted" | "error" | "submit_failed" };

interface ResourceSnapshot {
  status: "loading" | "live" | "failed";
  data?: unknown; // 工具返回文本的 JSON 解析结果
  text?: string; // 原文；JSON 解析失败时保留
  error?: string;
  updatedAt?: number;
}

// POST /api/sessions/:id/resource 回复（useResource 泵单跳；C5）
interface ResourceReply {
  ok: boolean;
  text?: string; // 工具返回文本（≤200 × 1024 字符，出口限量已应用）
  error?: string; // ok = false 时的可行动提示（未确认 / 未连接 / 越权 403 由状态码区分）
  updatedAt: number;
}

interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description?: string;
  enabled: boolean;
}

// 管理面数据源 = GET /api/plugins → { plugins: PluginState[], fingerprint, warnings }
//   （PluginState 形状见 packages/config-loader/src/discovery.ts 与 plugins.md §5：
//    id / version / versionDir? / name / description? / source / locked? / origin? / forms / enabled /
//    state / reason? / ui? / mcp? / mcpFingerprint? / hooks? / hooksFingerprint? / skills? / commands? /
//    themes? / locales? / sections? / patches? / overridden? / tools? / services? / inject / warnings）。
//   详情读面已落码：hooks 摘要（event/matcher/type/command/statusMessage/诊断，D-030）、mcp 详情（C5）、
//   界面段与数据区占用/删除（D-112 批 4）。多版本清单与版本钉已随 D-112 退役（一盘一份，versionDir 单一真源）。

interface DirEntry {
  name: string;
  kind: "file" | "dir";
  size?: number;
  mtime?: number;
}
interface SessionRef {
  id: string;
  cwd: string;
  title?: string;
  updatedAt: number;
}
```

- 官方界面件（会话列表 / 对话面板 / 输入框 / 审批卡…）经**宿主标准件出口**供插件 import（import map，与 react 同口子，D-043）；件与**会话上下文**一起给——连着哪个会话、往哪发、流式增量从哪来（**承重缝已定稿 = `WebPartContext`，见 web 段**）；没装东西的区域槽**收起**（不渲染不占宽）；
- `useResource` 地址格式 `henira-data://<pluginId>/<mcpServer>/<tool>?args=<URL 编码 JSON>`；只允许同一插件 `mcp/` 里声明过的 server（越权 403）；2 秒共享轮询、30 秒超时、200 × 1024 字符截断；失败保留上次数据；
- `onTurnFinished` 只收该 UI 模块自己发起那一轮的终稿（R202：当前会话 + 成功 `sendPrompt`；R203/D-086：排队条目经 `queueId` 回声同样对回）；终局映射见 [plugins.md](./plugins.md) §4；
- `openInExplorer` 是能力查询：非桌面宿主返回 `false`，UI 模块应自行降级；
- `renderMarkdown` 的返回类型由宿主决定（protocol 不依赖 React）；非 web 宿主不实现 UI 门面。

## loop（官方插件；对外形状 = LoopService）

- **定稿形状全部在 protocol 段**（2026-11-16）：LoopService / LoopEvent / TurnEndReason / QueuedPrompt；
- 中断纪律五条 + 16ms 合并 = 官方 loop 的实现纪律（P6，测试锁定；16ms = 一帧间隔，UI 工程通行做法）；
- 三缝载荷（[loop.md](./loop.md) §4 定稿）：`loop/pre-step` → PreStepValue（**`reject` 通道已废——P2-A 复审 2026-12-18：拒绝判据挪 `loop/user-prompt-gate`（落账前），`PreStepValue` 不再携带**） / `loop/request` → RequestValue / `loop/turn-stopping` → **TurnStoppingValue（bail 缝；`{ turn, reason, signal? }`——hooks 批随批落型；派发点已落码 plugins/loop/src/turn.ts，仅 completed/max-tokens）**；**`loop/user-prompt-gate` → UserPromptGateValue（P2-A 复审 2026-12-18 新缝，waterfall）：runTurnCore 一切落账之前派发 `{ turn, prompt, source?, signal }`——UserPromptSubmit 钩子在此执行，置 `blocked` = 零 user/message / 零模型请求收口（loop 落 `error{code:"PROMPT_BLOCKED"}` + `turn/end{blocked}`）；放行可携 `additionalContext`（loop 进站步注入请求尾，user 角色 + systemReminder 包裹，不落账本）；goal/todo 常驻政策块补写同缝 await（turn/start emit 不再承载账本写）**；
- **queue v3 + `loop/idle` 缝（2026-12-14，goal 批；评审批 I-1/I-2/I-3 回写）**：QueuedKind 加 `"goal-round"`（goal 段；queue.json version=3，读侧 version≤3 兼容）；冲刷链死透 + 队列空 + 未冻结的边沿广播 `loop/idle`（总线路径事件，不落账本——`queue/changed` 同类投影态）；send() 入队路径保留条目 source（goal-round 恒带；prompt 条目 v3 起同样可带并冲刷透传）+ 冻结语义按 kind 分派（goal-round 只入队不解冻）；goal-round 条目不可删不可提升——remove 守卫（缺省用户通道拒）+ 唯一例外口 `remove(id, { by: "plugin-goal" })` 供 goal 插件自查/重启清队；**goal 槽缺席守卫（M-8）**：冲刷队头 goal-round 前查 `cx.get("goal")` 可得——goal 件停用 / 子 harness / 自定义清单（槽缺席）时该条摘除丢弃并继续（不发 user/message、不开回合，仿 compact worker 缺席守卫）。细节见本文件 goal 段与 [loop.md](./loop.md)。

## hooks（官方插件；挂缝读者件——不占槽位、不注册工具，2026-12-17 定稿）

> 契约定稿（[hooks.md](./hooks.md) v1.2，A/B 双路盲审收口；结构单主 [dsh] hook-protocol + hooks-claude-code 桥）。装载 = config-loader 扫 `hooks/` 槽（`readMcpSlots` 同款：坏文件拒该文件 + 告警，不挡启动）→ `PrepareResult.hooks` 馈送工厂（D-064 mcpServers 同款）；读者件内部 codec / runner / matcher / merge 四模块逐条同构 dsh；配置形状与校验矩阵见 hooks.md §2。

```ts
// 配置条目（hooks/<名>.json 扁平单钩子 + 聚合 hooks.json 兼容两形，plugins.md §4 / hooks.md §2）
interface HookConfig {
  event:
    | "SessionStart"
    | "UserPromptSubmit"
    | "PreToolUse"
    | "PostToolUse"
    | "Stop"
    | "SubagentStart"
    | "SubagentStop"; // 白名单七名；白名单外跳过 + 告警
  matcher?: string; // 三态（dsh HP-matcher.ts:13-65 同构）：缺省/''/'*' 全匹配；[A-Za-z0-9_|]+ 字面枚举精确；其余非锚定正则；坏正则拒整文件 + 告警
  type: "shell" | "process"; // process = command + args argv 直启（ShellRunSpec.argv）
  command: string;
  args?: string[];
  timeout?: number; // 秒；缺省 600（dsh HP-runner.ts:20）；非正数跳过 + 告警
  statusMessage?: string;
}
// 落账词表新增（log-only 非 surface；session.md §2 词表随批 + session 包校验器随批，D-051）：
//   hook/invoked { turn, point, handlerId, matcher? }                    // matcher 缺省省略；无 dialect 字段（v1 单方言）
//   hook/result  { turn, point, handlerId, decision, exitCode?, stderrSummary?, durationMs }
//     decision = 解析决策 ?? (continue:false ? "stop" : "pass")；stderrSummary ≤500 字符加省略号；回合外不落账
```

- **七缝接线（缝型 × 注册 API 严格对位——kernel 按模式过滤，错位永不调用且无报错，kernel/src/events.ts:38,58-63）**：
  - PreToolUse → `tools/pre-execute`（`onWaterfall`）：折叠 deny→`GateVerdict{deny}` **不调 next()**（下游不见被拦调用；装配序 breaker → hooks——breaker 先观测、钩子拦截的调用已计入熔断观测）；ask→`{ask}` 同短路（pipeline `floor:"ask"` 抬审批下限；**full 回合内 ask 不拦、deny 照拦**，approval service.ts:181,:201-202）；none→`next()` 透传。
  - UserPromptSubmit → `loop/user-prompt-gate`（`onWaterfall`；**P2-A 复审 2026-12-18 自 `loop/pre-step` 前移**——旧位拒绝发生在开场 user/message 落账之后，被拒消息悬在历史里、后续回合模型照常看见并作答，活体两次）：每回合恰一次、落账前派发；prompt = 本回合进站文本（gate 载荷直给，不再回溯派生历史）；deny→`blocked` 置位 + 短路（零 user/message / 零模型请求；loop 落 `error{code:"PROMPT_BLOCKED"}` + `turn/end{blocked}` 收口——通知行用户可见、模型不可见）；additionalContext→gate 携带、loop 进站步注入请求尾（**user 角色 + `<system-reminder>` 包裹——不再走 role:"system"**，前缀缓存纪律 P1-A 复审 2026-12-18，活体 hash 实锚 2ad7a5df/bbc55b95）。
  - PostToolUse → `tools/post-execute`（`onWaterfall`）：deny→`outcome` 替换为错误结果（`reason ?? "blocked by PostToolUse hook"`）+ 短路；context 并入结果。
  - Stop → `loop/turn-stopping`（`onBail`）：deny→`Veto{by:"plugin-hooks", reason, resume:{prompt}}`——与 breaker 同机同回合内联续跑（turn.ts:198-210）；熔断先否决时 Stop 钩子不执行。**P3 复审 2026-12-18 两道护栏落码**：①载荷 `stop_hook_active` = 本回合已有 veto 续跑时置 true（CC 同语义；新回合 turn/start 重置）；②同回合连续 veto 达 5 次即不再续跑，落 `error{code:"HOOK_STOP_CAP"}` 强制收口（此前无上限 = [zcode] 行为层警示挂账 50-open §hooks⑤，已销）。
  - SessionStart → `session/created`（**新缝**，`on`，detached）：载荷 `{ sessionId, source: "startup" | "resume" | "fork" }`；发射点 = server session-registry `#mount` 三路径（create→startup / 重挂→resume / fork→fork，session-registry.ts:891,:928,:1573,:1832）；additionalContext 注入会话开场；不落账。
  - SubagentStart → `subagent/start`（`on`，detached）：plugin-subagent 在 `session.append` 处同点 `events.emit`（随批补——现仅账本 append，无总线事件）；matcher subject = 载荷 `agent` 工种（index.ts:586-604 载荷已带）。
  - SubagentStop → `subagent/settled`（`on`，detached）：同上；stop 只观测。
- **折叠**：多钩子单点串行全跑后 `deny > ask > allow` 最严者胜（block≡deny）、reason 只取胜方等级 `\n\n` 连接、stop sticky——dsh HP-merge.ts 同构；单点内串行使 invoked/result 对在账本相邻。
- **执行协议**：stdin = snake_case JSON + `\n`（CC 方言位，HP-runner.ts:32-33）；env = **父环境清洗**（剔 `KEY|PASSWORD|SECRET|TOKEN` 与 `HENIRA_*`，mcp stdio 同款正则）+ `HENIRA_PROJECT_DIR`，经 `ShellRunSpec{ envMode:"explicit", env, stdin }` 进 shell 服务；模板替换 `${HENIRA_PLUGIN_ROOT}` / `${HENIRA_PROJECT_DIR}`（生态别名认读 D-047）装载期完成；exit 2 = block + stderr trimmed 作 reason；JSON 只在 exit 0 且 `{` 开头（坏 JSON 宽松）；顶层 `decision` 只认 approve/block、`hookSpecificOutput.permissionDecision` 覆盖、`hookEventName` 不符丢事件域字段（HP-codec.ts 同构）；fail-open（非 0 非 2 / 崩溃 / spawn 失败照走；`runHook` 永不抛）；默认超时 600s、条目秒覆盖。
- **detached**：三个 emit 缝的钩子跑全链 track 进读者件内 DetachedRuns 同构物；dispose abort + 逐波 allSettled 排空（dsh HP-detached.ts:43-61 同构）。
- **明示（D-030）**：`PluginState` 增 `hooks?: HookSlotInfo[]` 摘要（event / matcher / type / command / statusMessage / 装载诊断）→ 插件详情明示区（web-ui 随批）；`transcript_path` = `path.join(session.directory, "session.v1.jsonl")` 真实账本路径（plugins/session/src/store.ts:22）。
- **判据**：hooks.md §11（覆盖点清单）。

---

_实施时：每个包落码前先把本文件对应小节改成"定稿"并补全签名；发现形状问题就地改此文件（改动记入 ADR 仅当涉及原则层）。_
