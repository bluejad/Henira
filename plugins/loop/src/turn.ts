// 回合骨架（loop.md §1 两级状态机 + P6 中断纪律五条，各条具名测试见 loop-interrupt.test.ts）。
// 单步执行（请求头 / 流消费 / 结算）按职责分家在 step.ts（D-054：回合骨架与单步执行是
// 两个变化原因）。回调形态：run() 包成 AsyncIterable、send() 忙时入队 / 闲时后台跑——同走这条
// 路。总线广播 turn/start / step/start（approval 的审计对靠它定位回合）。

import type {
  ApprovalService,
  ConfigService,
  HeniraContext,
  LlmService,
  LoopEvent,
  PromptOptions,
  SessionService,
  TokenUsage,
  ToolsService,
  TurnEndReason,
  TurnStoppingValue,
  UserPromptGateValue,
} from "@henira/protocol";
import { DeltaBatcher } from "./batcher.js";
import type { ContextMeter } from "./meter.js";
import { BASE_SYSTEM_KEY, BASE_SYSTEM_PROMPT } from "./prompts.js";
import type { PromptQueue } from "./queue.js";
import { runStep } from "./step.js";

/** 钩子上下文回合预算帽（hooks.md §10.5 ③ 下篇；2027-01 SDK 缝批落码）：UPS
 *  additionalContext 多钩子合并体的回合合计上限——单条帽 10K 住 hooks merge 层
 *  （HOOK_CONTEXT_MAX_CHARS），本帽管合计（参照 ZCode 每回合 24K 预算同值）。
 *  超帽截断 + 尾注（promptInjection 处），不弃条目——条目序与可见性保真优先。 */
const TURN_HOOK_CONTEXT_BUDGET = 24_000;

/** 用量逐字段累加（回合级 usage = 各步之和；未报字段落 0——turn/end.usage 是整回合合计） */
function addUsage(a: TokenUsage, b: TokenUsage | undefined): TokenUsage {
  if (b === undefined) return a;
  return {
    inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
  };
}

export interface LoopDeps {
  ctx: HeniraContext;
  session: SessionService;
  llm: LlmService;
  tools: ToolsService;
  approval: ApprovalService;
  config: ConfigService;
  queue: PromptQueue;
  meter: ContextMeter;
  maxStepsPerTurn?: number; // 步数上限：机制可选、默认不设（D-045）
}

export interface TurnHandle {
  turn: string;
  signal: AbortSignal;
}

export interface TurnCallbacks {
  /** 每个 LoopEvent（攒批已应用）——run() 喂消费者、send() 喂总线 */
  onEvent: (event: LoopEvent) => void;
  onTurnStart?: (handle: TurnHandle) => void;
}

/** 单回合（含步循环与全部落账）；返回终局原因。队列冲刷由外层驱动。
 * opts = 模型/思考按次覆盖（每次提问绑定；插话条目进场不换档——回合档位在
 * 回合开始即定，steer 只进文本）。
 * queueId = 队列条目 id（D-086：只由冲刷路径传入，落进 user/message 供客户端对账）。
 * source = 开场 user/message 来源词（M5 批 1：子 harness 任务 = "subagent-task"；
 * 缺省 "send"）。 */
export async function runTurnCore(
  prompt: string,
  deps: LoopDeps,
  callbacks: TurnCallbacks,
  signal: AbortSignal,
  opts?: PromptOptions,
  queueId?: string,
  source?: string,
  goal?: { goalId: string; round: number },
): Promise<TurnEndReason> {
  const { session, ctx } = deps; // llm / tools / approval / config 由 runStep 经 deps 取用
  const turn = `t-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
  callbacks.onTurnStart?.({ turn, signal });

  const batcher = new DeltaBatcher((events) => {
    for (const e of events) callbacks.onEvent(e);
  });
  const emit = (event: LoopEvent): void => callbacks.onEvent(event);

  let step = 0;
  let endReason: TurnEndReason = "completed";
  let turnUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  // 纪律 5 起点前移（D-109 活体实锚）：进站段原先裸奔在网外——闸瀑布 / 开场落账的引擎级
  // 异常只会在 service 层被静默吞掉，回合零行蒸发（账本只有 todo 政策块、无 user 行无
  // error 行、busy 归 false，活体复现）。「setup / 结算」同词收网：进站段并入下方
  // catch（落 error 行 + turn/end{error} 收口，下游守卫照常闭合）。
  try {
    // ── 进站闸（P2-A 复审 2026-12-18，dsh agent-loop「先闸后落账」同构）：UserPromptSubmit
    // 钩子在一切落账之前执行——被拒 prompt 不进账本（模型永不可见），不落 user/message /
    // turn/start；拒绝通知走 error 行（用户可见、模型不可见——derive 不收 error 事件）。
    // 此前的「先落账后闸」让被拒消息悬在历史里，后续回合模型看见并作答（活体两次）。
    const gate = await ctx.events.waterfall<UserPromptGateValue>("loop/user-prompt-gate", {
      turn,
      prompt,
      ...(source !== undefined ? { source } : {}),
      signal,
    });
    if (gate.blocked !== undefined) {
      const reason = gate.blocked.reason ?? "blocked by UserPromptSubmit hook";
      await session.append({
        type: "error",
        data: { turn, step: 0, code: "PROMPT_BLOCKED", message: reason },
      });
      // 收口照旧（旧「先落账后拒」路本就有 turn/end{blocked}）：goal 解除武装、驱动器
      // in-flight 守卫见回合闭合、重放账本轮次闭合——三处下游都靠它；无 turn/start 的
      // 收口是本缝的合法形态（回合未开先拒）
      await session.append({
        type: "turn/end",
        data: { turn, reason: "blocked", usage: { inputTokens: 0, outputTokens: 0 } },
      });
      ctx.events.emit("turn/end", { turn, reason: "blocked" });
      emit({ type: "turn-ended", reason: "blocked" });
      return "blocked";
    }
    // 进站注入（P1-A 复审 2026-12-18）：additionalContext 只进本次请求尾（user 角色 +
    // systemReminder 包裹，不落账本）——此前 role:"system" 注入被 llm 适配器并进
    // instructions 第 0 位，每回合改写前缀、打穿 provider 前缀缓存（活体 hash 实锚）。
    // 只注入进站步（step 1）；续跑/重试步不重复注入（dsh 同语义）。
    // 回合计帽（hooks.md §10.5 ③ 注入预算下篇；2027-01 SDK 缝批落码）：多钩子条目合并
    // 后零上限直进上下文 = N 条坏钩子合计毒爆回合——合并体截到预算帽 + 尾注可见。
    // 单条帽在 hooks merge 层（HOOK_CONTEXT_MAX_CHARS=10K）；本帽=回合合计 24K，
    // 参照 ZCode 每回合 24K 预算同值。
    const rawInjection =
      gate.additionalContext !== undefined && gate.additionalContext.length > 0
        ? gate.additionalContext.join("\n\n")
        : undefined;
    const promptInjection =
      rawInjection !== undefined && rawInjection.length > TURN_HOOK_CONTEXT_BUDGET
        ? `${rawInjection.slice(0, TURN_HOOK_CONTEXT_BUDGET)}…[hook context budget exceeded]`
        : rawInjection;

    // 基底系统块（session.md §4：key 防重复，同名最新；已有即不再注）
    const hasBase = session
      .events()
      .some(
        (e) => e.type === "system/message" && (e.data as { key?: string }).key === BASE_SYSTEM_KEY,
      );
    if (!hasBase) {
      await session.append({
        type: "system/message",
        data: { turn, step: 0, content: BASE_SYSTEM_PROMPT, key: BASE_SYSTEM_KEY },
      });
    }
    await session.append({
      type: "user/message",
      data: {
        turn,
        step: 0,
        content: prompt,
        // 展示/模型面分离（commands 三次修订 2026-12-16）：content = 用户原文（展示行），
        // modelText = 模型面合成文本（derive 组装优先）；缺席 = 用 content
        ...(opts?.modelText !== undefined ? { modelText: opts.modelText } : {}),
        // 附件引用（D-108）：只进开场消息（steer / veto 进场不带）；引用在 prompt 端点
        // 已 confirm（盘上重算）——本层原样落账
        ...(opts?.attachments !== undefined && opts.attachments.length > 0
          ? { attachments: opts.attachments }
          : {}),
        source: source ?? "send",
        ...(queueId !== undefined ? { queueId } : {}),
        // goal-round 轮对账键（goal 批）：轮次折算的唯一凭据（interfaces goal 段）
        ...(goal !== undefined ? { goalId: goal.goalId, round: goal.round } : {}),
      },
    });
    // 权限模式随回合开场落账 + 广播（D-080：approval 靠 turn/start 跟踪本回合模式；
    // 缺省 = ask——旧账本无字段同义）
    const permissionMode = opts?.permissionMode;
    await session.append({
      type: "turn/start",
      data: { turn, ...(permissionMode !== undefined ? { permissionMode } : {}) },
    });
    // 广播（D-080；P3 复审 2026-12-18 注）：emit 保持 fire-and-forget——游标类监听者
    // 纯内存、无序即可。账本写类（goal/todo 政策块补写）已挪 `loop/user-prompt-gate`
    // waterfall（本回合更早、被 await、先于一切落账）——emit 时序不再承载账本写。
    ctx.events.emit("turn/start", {
      turn,
      ...(permissionMode !== undefined ? { permissionMode } : {}),
    });

    while (true) {
      if (signal.aborted) {
        endReason = "aborted";
        break;
      }
      if (deps.maxStepsPerTurn !== undefined && step >= deps.maxStepsPerTurn) {
        endReason = "max-tokens"; // §2.4：步数 / token 上限同词
        break;
      }
      step += 1;
      await session.append({ type: "step/start", data: { turn, step } });
      ctx.events.emit("step/start", { turn, step });

      // ── step 边界：插话进场（D-045：工具结果落定后、模型请求前）────────
      const steers = await deps.queue.claimSteers();
      if (steers.length > 0) {
        // 队列变更广播（排队卡观察口——service 侧 broadcastQueue 同形载荷）
        ctx.events.emit("queue/changed", {
          queue: deps.queue.pending.map((e) => ({ ...e })),
        });
      }
      for (const s of steers) {
        await session.append({
          type: "user/message",
          data: {
            turn,
            step,
            content: s.text,
            // 展示/模型面分离（整体审查 P1-2）：插话进场与直跑同款——合成文本必须落账，
            // 否则模型仍吃原文 `/deploy`（derive 优先 modelText）
            ...(s.modelText !== undefined ? { modelText: s.modelText } : {}),
            // notice 条目带自己的来源词（M5 批 1：subagent-settled）；普通插话恒 steer
            source: s.kind === "notice" ? (s.source ?? "subagent-settled") : "steer",
            // notice 进场一律落 queueId（无论冲刷还是插话进场——对账键，subagent.md §12.3；
            // D-086 原口径不变：普通插话不带）
            ...(s.kind === "notice" ? { queueId: s.id } : {}),
          },
        });
        // 总线广播（D-065 插话重置的观察口）：观察者据此重置回合内累积状态
        ctx.events.emit("user/steer", { turn, step });
      }

      const outcome = await runStep({
        turn,
        step,
        deps,
        batcher,
        signal,
        opts,
        ...(promptInjection !== undefined ? { promptInjection } : {}),
      });
      turnUsage = addUsage(turnUsage, outcome.usage);
      const interrupted = signal.aborted;
      await session.append({
        type: "step/end",
        data: { turn, step, usage: outcome.usage, interrupted: interrupted || undefined },
      });
      if (interrupted) {
        endReason = "aborted";
        break;
      }
      if (outcome.outcome === "tool-round") continue;
      endReason = outcome.outcome;
      break;
    }
  } catch (err) {
    // 纪律 5（回合级兜底）：setup / 结算的引擎级异常同样落盘为事件 + 有收尾。
    // 注意 abort 不走这里：runStep 先查 signal.aborted 以 aborted 返回（纪律 1）
    // 落盘尽力而为（2026-12-26 审查 P2.2）：若异常本身就是 store 之死，这里再抛会把
    // veto/settlement/turn-end 收口整段跳过——下游守卫（goal 解除武装/重放闭合）失去
    // turn/end 事件。账本写失败不拦收口，收口事件恒发。
    const message = err instanceof Error ? err.message : String(err);
    await session
      .append({ type: "error", data: { turn, step, code: "ENGINE", message } })
      .catch(() => {});
    batcher.pushStructural({ type: "error", message });
    endReason = "error";
  } finally {
    batcher.flushNow(); // 纪律 4：inflight 增量兜底补发
  }

  // ── turn-stopping bail 缝（D-012①）：completed / max-tokens 可被否决并续跑一步 ──
  // 纪律 5 结算段收网（D-109 活体实锚同族）：bail 监听器 / veto 续跑的引擎级异常同样
  // 落盘为事件再收口，不走 service 层静默拒绝。
  if (endReason === "completed" || endReason === "max-tokens") {
    try {
      // TurnStoppingValue 类型化（hooks 批 2026-12-17）：signal 供钩子进程随回合取消
      const veto = await ctx.events.bail<TurnStoppingValue>("loop/turn-stopping", {
        turn,
        reason: endReason,
        signal,
      });
      if (veto !== undefined) {
        await session.append({
          type: "user/message",
          data: { turn, step, content: veto.resume?.prompt ?? veto.reason, source: "veto" },
        });
        step += 1;
        await session.append({ type: "step/start", data: { turn, step } });
        ctx.events.emit("step/start", { turn, step });
        const more = await runStep({ turn, step, deps, batcher, signal, opts });
        endReason = more.outcome === "tool-round" ? "completed" : more.outcome;
        turnUsage = addUsage(turnUsage, more.usage);
        await session.append({ type: "step/end", data: { turn, step, usage: more.usage } });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await session
        .append({ type: "error", data: { turn, step, code: "ENGINE", message } })
        .catch(() => {});
      endReason = "error";
    }
  }

  try {
    await session.append({
      type: "turn/end",
      data: {
        turn,
        reason: endReason,
        ...(endReason === "aborted" ? { cause: "user" } : {}),
        usage: turnUsage,
      },
    });
  } catch (err) {
    // 收口落账失败本身也落盘（尽力而为——账本已坏时只能放过，收口事件照发）
    const message = err instanceof Error ? err.message : String(err);
    await session
      .append({ type: "error", data: { turn, step, code: "ENGINE", message } })
      .catch(() => {});
  }
  ctx.events.emit("turn/end", { turn, reason: endReason });
  emit({ type: "turn-ended", reason: endReason });
  return endReason;
}
