// loop 槽位契约（interfaces.md protocol 段，2026-11-16 定稿）。
// turn/step 状态机与中断纪律见 loop.md（P6）；忙时投递唯一化见 D-045。

import type { ContextBudget } from "./context-budget.js";
import type { ContextReading } from "./context-meter.js";
import type { LlmError, ModelConfig, ReasoningEffort, WireToolSchema } from "./llm.js";
import type { ModelMessage, SessionAttachment } from "./services.js";

/** 权限模式两值（D-080）：ask = 改动前询问（默认、fail-closed）；full = 完全访问
 * （审批水瀑之后自动放行；硬拒清单 / deny 规则 / hook deny 不受影响） */
export const PERMISSION_MODES = ["ask", "full"] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** turn/end.reason 7 值（session.md §2.4 同源）；interrupted / forked 只由 session 补写产生，loop 不发 */
export const TURN_END_REASONS = [
  "completed",
  "aborted",
  "blocked",
  "error",
  "max-tokens",
  "interrupted",
  "forked",
] as const;
export type TurnEndReason = (typeof TURN_END_REASONS)[number];

/** `<system-reminder>` 包裹（P1-A 复审 2026-12-18）：进站注入一律 user 角色 + 本包裹——
 *  system 角色会被 llm 适配器并进 instructions 第 0 位，每回合改写请求前缀、打穿
 *  provider 前缀缓存（D-100 附录；todo 件同款先例 plugins/todo/src/index.ts wrapReminder）。
 *  消费者：plugin-loop 进站注入（hooks UPS additionalContext）、plugin-todo 状态注入。 */
export function systemReminder(text: string): string {
  return `<system-reminder>\n${text}\n</system-reminder>`;
}

/** `loop/user-prompt-gate` 载荷（waterfall；P2-A 复审 2026-12-18，dsh agent-loop
 *  「先闸后落账」同构）：runTurnCore 在任何落账（含开场 user/message）之前派发。
 *  UserPromptSubmit 钩子在此执行——被拒 prompt 不进账本（模型永不可见），零模型请求
 *  收口；放行时可携 additionalContext（进站步请求尾追加，user 角色 + systemReminder 包裹，
 *  只进本次请求、不落账本）。置位 blocked 的监听者应不调 next() 短路下游。
 *  本缝也是账本写类监听者的正位（P3 复审 2026-12-18）：goal/todo 常驻政策块补写在此
 *  await——turn/start emit 的 fire-and-forget 不再承载账本写（此前政策块与首请求竞速，
 *  块落在 request/header 之后）。 */
export interface UserPromptGateValue {
  turn: string;
  prompt: string;
  /** 开场 user/message 来源词（goal-round 等合成轮同过本闸——matcher 语义与旧 pre-step 一致） */
  source?: string;
  signal: AbortSignal;
  /** 拒绝置位（plugin-hooks UserPromptSubmit deny）：落一行 error（code PROMPT_BLOCKED，
   *  用户可见、模型不可见——derive 不收 error 事件）后本回合收口 */
  blocked?: { reason?: string };
  /** 放行附加上下文（UserPromptSubmit additionalContext；进站步注入请求尾） */
  additionalContext?: string[];
}

/** 每次提问携带的模型/思考覆盖（模型与思考档按每次提问绑定，会话级记忆只做
 * composer 回填——权威在每次请求携带；缺省回落 settings.model 全局默认） */
export interface PromptOptions {
  /** 显式模型 id（provider/model）；loop 经 config.model(id) 既有显式缝解析 */
  modelId?: string;
  /** 思考档（适配器按厂商能力映射，none 厂商忽略——llm.ts ReasoningEffort） */
  reasoningEffort?: ReasoningEffort;
  /** 权限模式（D-080：按每次提问绑定，与模型/思考档同权威；缺省 = ask）。
   * 会话级记忆只做 composer 回填——权威在每次请求携带 */
  permissionMode?: PermissionMode;
  /** 模型面文本（commands 三次修订 2026-12-16，展示/模型面分离）：账本 `user/message.content`
   *  = 展示文本（用户原文，投影行渲染），`modelText` = 模型组装实际使用的合成文本
   *  （derive 优先生效；缺席 = 用 content，老账本零破坏）。斜杠命令 token 展开走此通道 */
  modelText?: string;
  /** 附件引用（D-108 / attachment.md §1.1）：发送只带引用列表——字节已在 admit 时落盘
   *  `attachments/`，confirm（服务端以盘重算）之后的引用形状。只进开场 `user/message`
   *  （steer / veto 不带）；随队列条目持久化（重启恢复不丢）。句柄文本注入在请求装配
   *  （kernel derive，attachment.md §1.2），不在本层 */
  attachments?: SessionAttachment[];
}

/** 队列条目类型（D-092）：prompt = 普通消息；compact = 手动压缩维护意图；notice =
 *  子代理结算通知（M5 批 1，subagent.md §12.3）——插话身份（step 边界进场）、不可删除
 *  / 提升、合成投递不解冻中断冻结；goal-round = 自动续跑轮（goal 批 2026-12-14，interfaces
 *  goal 段）——带来源对账键、不可删/提升、冻结只入队不解冻（点火权归人类）。共用同一条
 *  FIFO 与同一个冲刷链。 */
export const QUEUED_KINDS = ["prompt", "compact", "notice", "goal-round"] as const;
export type QueuedKind = (typeof QUEUED_KINDS)[number];

/** 手动压缩的提交形状（D-092）：输入框里的一行命令——首词即本串，其后为说明（可空）。
 *  队列项 `text`、界面入口（宿主 prefill）与输入框提交路径的首词识别共用同一来源。 */
export const COMPACT_COMMAND = "/compact";

/** 压缩队列项的执行结果（worker 返回；决定冲刷链是否继续） */
export type CompactQueueOutcome = "completed" | "skipped" | "failed" | "interrupted";

/** 压缩队列项的执行口：由压缩插件在 start 时注册（loop 不依赖 compaction 包）。
 *  `completed`/`skipped` → 队列继续；`failed`/`interrupted` → 剩余条目冻结等显式恢复。 */
export type CompactQueueWorker = (entry: QueuedPrompt) => Promise<CompactQueueOutcome>;

/** 排队条目（queue.json 持久化，重启恢复）；steer = "立即发送"插话条目（下一 step 边界进场，
 * D-045）。模型/思考覆盖随条目持久化——重启恢复后按原选择开新回合 */
export interface QueuedPrompt {
  id: string;
  /** prompt = 普通消息；compact = 手动压缩（D-092；与消息同一 FIFO，消费时进入压缩、
   *  不投影 user row） */
  kind: QueuedKind;
  /** 展示文本：prompt = 正文；compact = COMPACT_COMMAND（排队卡一行） */
  text: string;
  steer: boolean;
  modelId?: string;
  reasoningEffort?: ReasoningEffort;
  /** 权限模式随条目持久化（重启恢复后按原选择开新回合） */
  permissionMode?: PermissionMode;
  /** compact 项的用户说明（≤ COMPACTION_INSTRUCTIONS_MAX；prompt 不带） */
  instructions?: string;
  /** goal-round 条目（goal 批 2026-12-14）：source 恒 "goal-round"，goalId/round/goalRevision
   *  = 投递对账键（过期条目由 plugin-goal 监听 queue/changed 自查清理；冲刷时 goalId/round
   *  落开场 user/message 供折算，goalRevision 供 CAS 对账） */
  source?: string;
  settleId?: string;
  goalId?: string;
  round?: number;
  goalRevision?: number;
  /** 模型面文本（commands 三次修订；随条目持久化——冲刷开回合时落 user/message.modelText，
   *  账本 content 保留展示原文） */
  modelText?: string;
  /** 附件引用（D-108；prompt 条目可带，随条目持久化——冲刷开回合时落 user/message.attachments） */
  attachments?: SessionAttachment[];
}

/** loop/pre-step 载荷（waterfall；compaction.md §4.1）：在 runStep 内、派生之后
 *  request/header 之前派发（回合主循环与熔断续跑两条路径都经过）。监听器可替换
 *  messages / tools（压缩后重新派生），context = 本次请求前的计量读数。
 *  UserPromptSubmit 钩子不在此缝（P2-A 复审 2026-12-18：拒绝判据挪 `loop/user-prompt-gate`，
 *  落账之前——被拒 prompt 不进账本）。 */
export interface PreStepValue {
  messages: ModelMessage[];
  tools: WireToolSchema[];
  model: ModelConfig;
  reasoningEffort?: ReasoningEffort;
  sessionId: string;
  turn: string;
  step: number;
  context: ContextReading;
  /** 本次请求的预算（压缩插件选区/摘要预算用，与 loop 同一份公式） */
  budget: ContextBudget;
  /** 回合中断信号（摘要请求随之取消） */
  signal: AbortSignal;
}

/** loop/request-failed 载荷（waterfall；compaction.md §4.1）：请求失败后派发。
 *  监听器置 `retry: true` = 已处理（如压缩完成），原步重发（不新开 step、不写 error 行）。
 *  载荷带当前请求面（messages / model / tools / budget / signal），压缩不需要重新猜环境。 */
export interface RequestFailedValue {
  error: LlmError;
  turn: string;
  step: number;
  /** 本步已重试次数（0 = 首次失败） */
  retries: number;
  messages: ModelMessage[];
  tools: WireToolSchema[];
  model: ModelConfig;
  reasoningEffort?: ReasoningEffort;
  sessionId: string;
  context: ContextReading;
  budget: ContextBudget;
  signal: AbortSignal;
  /** 监听器置 true = 已处理，原步重发 */
  retry?: boolean;
}

export interface RequestFailedResult {
  retry?: boolean;
}

/** `loop/turn-stopping` bail 载荷（hooks 批 2026-12-17 类型化；派发点 plugins/loop/src/turn.ts，
 *  仅 completed / max-tokens 触发——D-012①）。监听者返回 Veto = 同回合内联续跑一步
 *  （breaker 同机）；signal 供钩子进程随回合取消 */
export interface TurnStoppingValue {
  turn: string;
  reason: "completed" | "max-tokens";
  signal?: AbortSignal;
}

// run() 产出的回合事件流（增量变体走 16ms 攒批；结构事件永不攒批——[opencode]
// `publish-llm-event.ts:289` "block starts are not batched" 同规）。
export type LoopEvent =
  | { type: "text-delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  | { type: "tool-started"; callId: string; name: string }
  | { type: "tool-finished"; callId: string; name: string; isError: boolean }
  | { type: "approval-requested"; requestId: string; tool: string; reason?: string }
  | { type: "turn-ended"; reason: TurnEndReason }
  | { type: "error"; message: string };

export interface LoopService {
  /** 开启一回合并流出事件（opts = 模型/思考按次覆盖；source 可改写开场 user/message
   *  的来源词——子 harness 首个 activation 用 "subagent-task"，缺省 "send"） */
  run(
    prompt: string,
    signal?: AbortSignal,
    opts?: PromptOptions & { source?: string },
  ): AsyncIterable<LoopEvent>;
  /**
   * 闲时 = 直接开新回合（事件照常落账本；无返回 iterable——消费者经总线 / 会话事件观察）；
   * 忙时入队（queue.json 持久化，D-045，模型/思考覆盖随条目持久化）。
   * settleId 在场 = notice 语义（M5 批 1）：条目 kind="notice"、id=`notice:<settleId>`、
   * 插话身份；闲时未冻结照常直接开新回合、冻结时只入队不解冻
   */
  send(
    prompt: string,
    opts?: {
      steer?: boolean;
      source?: string;
      settleId?: string;
      /** goal-round 语义（source="goal-round" 时必带）：自动续跑轮对账键——条目落
       *  goalId/round/goalRevision、冲刷时 goalId/round 进开场 user/message（interfaces goal 段） */
      goalId?: string;
      round?: number;
      goalRevision?: number;
    } & PromptOptions,
  ): Promise<QueuedPrompt>;
  /** 当前排队条目快照（排队卡 UI 数据源；投影态——非账本事实，P9-1 不变） */
  pending(): QueuedPrompt[];
  /** 手动压缩作为队列意图入队（D-092，compaction.md §4.10）：追加队尾，与 send() 同一条
   *  FIFO；队列空且冲刷链不在跑时入队即消费。重复检查/说明校验归 compaction 槽（本方法
   *  只负责投递）。可选：自定义 loop 不实现时压缩槽返回 compaction-unavailable。 */
  enqueueCompact?(instructions?: string): Promise<QueuedPrompt>;
  /**
   * notice 条目只入队不开回合（M5 批 1，subagent.md §12.3 挂载对账专用）：崩溃窗口
   * （已写 settled、通知未进场）重启后补投——只入队，等下一次回合的 step 边界进场，
   * 不在挂载时自发开新回合。幂等 id = `notice:<settleId>`。可选：与 enqueueCompact
   * 同为增强项；缺省实现可回落 send(settleId) 语义
   */
  enqueueNotice?(
    text: string,
    opts: { source: string; settleId: string } & PromptOptions,
  ): Promise<QueuedPrompt>;
  /** 压缩队列项的执行口：压缩插件启动时注册；未注册时队头 compact 项被丢弃并广播
   *  （持久队列跨插件启停的边角——不把队列悬死） */
  registerCompactWorker?(worker: CompactQueueWorker): void;
  /** 队列条目"立即发送" = 插话升格；compact / notice / goal-round 项不适用（返回 false） */
  steer(entryId: string): Promise<boolean>;
  /**
   * 立即发送（抢占式升格）：中止当前回合并等待其收尾，然后以该条原文（模型/思考覆盖随行）
   * 开新回合，此刻才从队列摘除（条目不存在返回 false）。剩余条目原位不动、原序保留，
   * 提升回合结束后照常自动续冲；本动作不产生冻结态。与 steer() 分工：steer = 不打断当前、
   * step 边界插话；promote = 打断 + 立即独占新回合。notice 项不可提升（返回 false）——
   * 子代理结果只按插话身份进场，抢占会把用户排队的真消息甩在身后
   */
  promote(entryId: string): Promise<boolean>;
  /** 删除排队条目；条目不存在返回 false。notice 项不可删（子代理结算不是可丢弃的用户
   *  意图）；goal-round 项不可删（自动续跑轮不是可丢弃的用户意图，goal.md §4）——
   *  唯一例外口 by:"plugin-goal" 供 goal 插件的过期自查 / 重启清队（自我清理非用户删除） */
  remove(entryId: string, opts?: { by?: "plugin-goal" }): Promise<boolean>;
  /** 队列是否处于「中断冻结」态（中断后不自动冲刷，等显式恢复；UI 暂停横幅判据） */
  paused(): boolean;
  /** 宿主暂停取消（cancelCurrentTurn）后的 park 态：待办保留、不自动冲刷，等下一次唤醒
   *  （新用户 send / resume / run / promote）。不是 queuePaused 冻结；UI 排队胶囊可见判据。 */
  parked(): boolean;
  /** 本会话当前余量读数（每步重算；尚无读数时 undefined）。停用压缩插件照常成立 */
  contextUsage(): ContextReading | undefined;
  /** 重启恢复（compaction.md §4.11）：装载历史会话后由宿主调用一次——无活态读数时
   *  按账本最近一条 request/header 的模型 + 当前工具表重算余量并广播；从未请求过的
   *  会话没有 header，读数保持缺省（余量入口不显示，不猜）。可选：自定义 loop 可实现 */
  restoreContext?(): Promise<void>;
  /** 是否忙（回合或冲刷链在跑，含回合间空窗）——手动压缩互斥判据（compaction.md §4.10） */
  isBusy(): boolean;
  /** 恢复被中断冻结的队列冲刷：取队头开新回合（闲时才可；无冻结/无条目返回 false） */
  resume(): Promise<boolean>;
  /** 中止当前回合（turn/end{aborted, cause:'user'}；队列非空时中断 = 队列冻结不冲刷） */
  interrupt(signal?: AbortSignal): Promise<void>;
  /**
   * 宿主暂停取消（goal.md §4 v2.1；dsh `agent.cancel({kind:"user"},{keepInbox:true})` 对应物）：
   * 中止当前回合并等冲刷链收尾（Promise resolve = 链死透）；不广播 compaction/stop、不置
   * queuePaused——剩余队列条目 park（保留、不自动冲刷），等下一次唤醒（新用户 send 入队尾后
   * 从队头 FIFO 冲刷 / resume / run / promote）。无在跑链时 no-op。
   */
  cancelCurrentTurn(): Promise<void>;
}
