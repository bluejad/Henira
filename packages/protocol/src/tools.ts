// tools 槽位契约（interfaces.md protocol 段，2026-11-16 定稿）。
// 五段管线与 pre-execute×判定链组合语义见 tools-approval.md §2 / §2.1。

import type { Disposable } from "@henira/kernel";
import type { ApprovalOptions, PermissionRequest, PermissionResult } from "./approval.js";
import type { ConfigService } from "./config.js";
import type { JsonSchema, WireToolSchema } from "./llm.js";

/** 引擎侧工具调用（与 StreamEvent 同源）；日志侧对偶 = ToolCallDraft.arguments（P3-1） */
export interface ToolCall {
  callId: string;
  name: string;
  /** 恒为原始 JSON 文本；执行前由管线 parseArgs 段解析校验 */
  argsText: string;
}

export interface ToolDefinition {
  /** 全局唯一，注册时查重 */
  name: string;
  /** 给模型看 */
  description: string;
  /** 裸 JSON Schema（D-044）；装载期校验，非法 → 插件跳过 + 告警（接 D-029） */
  inputSchema: JsonSchema;
  /** 只读标记：默认放行层（D-039）与并行调度共用 */
  isConcurrencySafe?: boolean;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

export interface ToolContext {
  cwd: string;
  signal: AbortSignal;
  /** 判定链唯一入口（tools-approval §2.1：管线先查闸、判定链管终审；floor 语义见 ApprovalOptions） */
  requestPermission(req: PermissionRequest, opts?: ApprovalOptions): Promise<PermissionResult>;
  config: ConfigService;
  /** 工具输出超限落盘目录（截断 spill；loop 传会话目录 artifacts/——随会话同生共死，M4 批 A） */
  artifactsDir?: string;
  /** 本次调用的 tool/call id（M5 批 1：管线按调用逐个注入——批内各调用各拿各的；
   *  子代理派发用它回指 tool/call，落 subagent/start.callId 与通知 tool-use-id） */
  callId?: string;
  /** 当前回合 id（loop 构造 ctx 时注入——callId 同款先例；hooks 落账 turn 来源，
   *  hooks 批 2026-12-17 增补） */
  turn?: string;
  /** 本回合模型是否声明图片输入（loop 按 ModelConfig.vision 注入；缺省 false = fail-closed。
   *  read 图片分支的门控判据——D-108 §1.3 / §1.7，dsh read_image 同款路由能力门控） */
  supportsImages?: boolean;
}

export interface ToolResult {
  /** 模型可见文本（出口限量已应用，tools-approval §1.1） */
  content: string;
  isError?: boolean;
  /** 带外通道（P4）：检查点/引用/图片元数据，loop 分流，不进模型上下文；E5 起工具件亦经此
   * 带 per-tool 卡 UI 元数据（kind 开放集 → 账本 tool/result.meta → ToolRowOutput.meta；
   * 出口尺寸闸 256KB——tools 管线超限整体丢弃） */
  __meta?: Record<string, unknown>;
}

export interface ToolOutcome {
  result: ToolResult;
  /** 超限落盘留路径（tools-approval §1.1：头部预览 + 完整输出路径；path 相对会话目录，
   *  如 `artifacts/<callId>.txt`——D-085） */
  truncated?: { path: string; preview: string };
  /** execute 段真实耗时；未到 execute 的链前拒/解析拒为 0（审计事实不造假） */
  durationMs: number;
}

export interface ToolFilter {
  include?: readonly string[];
  exclude?: readonly string[];
}

/** 工具注册归属（M8 / D-106 决定 2）：装配层经 withToolOwner 包装定义后，经 ctx 取到的
 *  tools 服务在 register 时自带 owner = 装配件 id——保护集判定与补丁双挂起的归属判据 */
export interface ToolAttribution {
  owner: string;
}

/** 工具盖核验结果（M8 / D-106 决定 4 双挂起矩阵）：装配 start 完成后宿主调用
 *  verifyPatches 一次性裁决；此后已裁决条目转为常驻策略（applied = 只许补丁包落表） */
export interface ToolPatchOutcome {
  tool: string;
  patcherId: string;
  status: "applied" | "inert" | "refused" | "failed";
  /** applied 在场：被盖的官方件归属（管理面「被覆盖（来源+版本）」投影用） */
  officialOwner?: string;
  /** failed / inert / refused 的人类可读原因（同文进装配告警面） */
  reason?: string;
}

export interface ToolsService {
  register(tool: ToolDefinition, attribution?: ToolAttribution): Disposable;
  /** 模型可见清单（声明式过滤） */
  project(filter?: ToolFilter): WireToolSchema[];
  /** D-039 默认放行层查询：只读标记；未注册工具返回 undefined */
  isConcurrencySafe(name: string): boolean | undefined;
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome>;
  /** 批执行（loop 每步调用入口）：连续 isConcurrencySafe 并行（上限 10），其余串行；结果按原顺序回写 */
  run(calls: readonly ToolCall[], ctx: ToolContext): Promise<ToolOutcome[]>;
  /** 工具盖核验（M8 / D-106）：宿主在 harness.start() 后调用一次；无补丁计划的服务不实现 */
  verifyPatches?(): ToolPatchOutcome[];
  /** 管理面读面（2026-12-22 插件详情页引擎段）：已落表工具按注册归属列——owner = 装配件
   *  id（withToolOwner 归因；无归属的直 注册缺省）。description = 给模型看的那段（2026-12-23
   *  行语法：工具行 = 名/描述两行；可选=旧注册表兼容）。只读现场不执行工具；无归属读面的
   *  服务不实现（旧实现兼容面） */
  inventory?(): Array<{ name: string; owner?: string; description?: string }>;
}

/** `tools/pre-execute` waterfall 值：监听者经 mergeGateVerdict 合并表态（deny > ask > allow，单调） */
export interface GateVerdict {
  tool: string;
  args: unknown;
  verdict: "allow" | "deny" | "ask";
  /** 谁表的态（排查用） */
  by?: string;
  reason?: string;
  /** 管线从 ToolContext 填（hooks 落账 turn 与钩子进程取消——hooks 批增补） */
  turn?: string;
  signal?: AbortSignal;
  /** 本次调用 id（hooks payload `tool_use_id` 来源；管线逐调用注入——hooks 批增补） */
  callId?: string;
}

/** 单调合并：deny > ask > allow；后注册者不得放宽先注册者的表态（tools-approval §2.1） */
export function mergeGateVerdict(
  prev: GateVerdict,
  next: Pick<GateVerdict, "verdict"> & Partial<Pick<GateVerdict, "by" | "reason">>,
): GateVerdict {
  const rank = { allow: 0, ask: 1, deny: 2 } as const;
  const verdict = rank[next.verdict] >= rank[prev.verdict] ? next.verdict : prev.verdict;
  return {
    tool: prev.tool,
    args: prev.args,
    verdict,
    by: verdict === next.verdict ? (next.by ?? prev.by) : prev.by,
    reason: verdict === next.verdict ? (next.reason ?? prev.reason) : prev.reason,
    // turn/signal 随值存活（hooks 批 2026-12-17）：合并新建对象——来源信息必须透传，
    // 否则后位监听者（plugin-hooks）收不到落账 turn 与取消信号
    ...(prev.turn !== undefined ? { turn: prev.turn } : {}),
    ...(prev.signal !== undefined ? { signal: prev.signal } : {}),
  };
}

/** `tools/post-execute` waterfall 值：监听者可检视/替换结果（附加上下文） */
export interface PostExecuteValue {
  call: ToolCall;
  outcome: ToolOutcome;
  /** 同 GateVerdict（hooks 批增补） */
  turn?: string;
  signal?: AbortSignal;
  callId?: string;
}
