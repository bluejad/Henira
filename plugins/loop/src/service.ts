// plugin-loop 服务件（packages.md：turn/step 状态机、inbox、中断纪律、16ms 合并、bail 缝）。
// run() = 开新回合（生成器流 LoopEvent；忙时抛 LoopBusyError——忙时投递唯一 = 排队，D-045）；
// send() = 闲时直开回合（后台跑，事件走总线 loop/event）/ 忙时入队持久化；
// steer() = 条目"插话"升格（不打断当前，step 边界进场）；promote() = 抢占式"立即发送"
// （abort 当前 + 等收尾 + 该条开新回合）；interrupt() = 中止当前回合（中断纪律全家桶在 turn.ts）。
// 中断×队列：队列非空时中断 = 冻结不冲刷（paused 标志 + resume() 显式恢复），不把 abort
// 信号传进冲刷循环（否则条目「生而为 abort」——user 行落账、无回复）。
// 会话目录（queue.json 住处）从 session 槽取（SessionService.directory，protocol 定稿字段）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type CompactQueueOutcome,
  type CompactQueueWorker,
  type LoopEvent,
  type LoopService,
  type PromptOptions,
} from "@henira/protocol";
import { ContextMeter } from "./meter.js";
import { PromptQueue, type QueueEntry } from "./queue.js";
import { systemPromptHash } from "./step.js";
import { type LoopDeps, runTurnCore, type TurnHandle } from "./turn.js";

export { systemPromptHash };

export class LoopBusyError extends Error {
  constructor() {
    super("a turn is already running; queue it with send() (D-045: busy delivery = queue only)");
    this.name = "LoopBusyError";
  }
}

/** 单消费者事件通道：回合执行（回调）→ 生成器（消费者） */
class EventChannel {
  #buffer: LoopEvent[] = [];
  #waiters: (() => void)[] = [];
  #closed = false;

  push(event: LoopEvent): void {
    this.#buffer.push(event);
    this.#wake();
  }

  close(): void {
    this.#closed = true;
    this.#wake();
  }

  #wake(): void {
    this.#waiters.shift()?.();
  }

  async *stream(): AsyncGenerator<LoopEvent> {
    while (true) {
      if (this.#buffer.length > 0) {
        yield this.#buffer.shift() as LoopEvent;
      } else if (this.#closed) {
        return;
      } else {
        await new Promise<void>((resolve) => this.#waiters.push(resolve));
      }
    }
  }
}

export interface LoopPluginOptions {
  maxStepsPerTurn?: number; // 可选默认不设（D-045）
}

export function loopPlugin(options: LoopPluginOptions = {}): ServiceDefinition<LoopService> {
  return {
    name: "loop",
    inject: ["session", "llm", "tools", "approval", "config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const queue = new PromptQueue(cx.get("session").directory); // directory 是 SessionService 定稿字段
      await queue.load(); // 重启恢复（D-045）
      // 余量计量器（compaction.md §4.2）：每步重算并广播读数；停用压缩插件照常成立
      const meter = new ContextMeter((reading) => {
        cx.events.emit("context/changed", { context: reading });
      });

      let current: TurnHandle | undefined;
      let currentController: AbortController | undefined;
      // 冲刷链在跑标志：链 = 一个后台 drainQuietly 驱动的 executeAndDrain 递归生成器
      // （首回合 + 回合末依次冲刷）。回合间存在空窗：上一回合已结算、current 尚未清
      // （清点在链尾 finally），旧链挂在 drainNext 上等新条目——纯回合判定会把空窗
      // 当全闲，第二条链穿透起跑 = 双链并跑、队列互相踩（CI promote 全链两次实锤）。
      // 忙判定（send 入队 / run·resume 拒绝）与 promote 的收尾等待一律以此为准。
      let drainChainAlive = false;
      // promote 武装标志：守卫据此跳过冻结置位。不用 signal.reason 判读——回合收尾
      // 路径的兜底 abort()（无 reason）会覆盖 PROMOTE 标记，慢机上守卫读到被覆盖的
      // reason 就误置冻结（CI 第二次实锤同款时序）。
      let promoteArmed = false;
      // 中断冻结标志（投影源：LoopService.paused()；UI 暂停横幅判据）。只在「中断且队列
      // 非空」时置位；resume()/冲刷成功/send 闲时开跑三处清除——不能由 !busy 推导
      // （回合末 busy 翻 false 与冲刷广播之间有真实窗口，推导会让横幅每对回合间闪烁）。
      let queuePaused = false;
      // 宿主取消后的 park（v2.1，goal 暂停用）：`cancelCurrentTurn` 中止当前回合，剩余队列保留
      // 但不再自动冲刷；不置 queuePaused（不亮「已中断」冻结横幅），等下一次唤醒（新用户 send /
      // resume / run / promote）才从队头继续。一次性 abort 标记 keepQueueArmed 只在本次链收尾
      // 消费；chainWaiters 让 cancelCurrentTurn 能 await 到链死透（goal pause 返回 = 回合已收）。
      let queueParked = false;
      let keepQueueArmed = false;
      let chainWaiters: Array<() => void> = [];
      const notifyChainSettled = (): void => {
        const waiters = chainWaiters;
        chainWaiters = [];
        for (const resolve of waiters) resolve();
      };
      /** 压缩队列项的执行口（D-092）：压缩插件 start 时注册；loop 不依赖 compaction 包。
       *  未注册 = 压缩件缺席——队头 compact 项丢弃并广播，不悬死队列 */
      let compactWorker: CompactQueueWorker | undefined;
      /** 消费一个 compact 项：执行的压缩已经结束时返回 outcome（队列据它继续或冻结） */
      const runCompactEntry = async (entry: QueueEntry): Promise<CompactQueueOutcome> => {
        const worker = compactWorker;
        if (worker === undefined) {
          console.warn("[loop] compact queue item dropped: compaction plugin not installed");
          return "skipped";
        }
        return worker(entry);
      };
      /** goal 槽在册？（M-8 冲刷守卫）：`get` 对未注册 / 未启动的槽都抛（这里 flush 时插件
       *  装配已全 start）。goal 件停用 / 子 harness / 自定义清单 = 缺席 → 队列残留的
       *  goal-round 条目在冲刷时丢弃，绝不能当普通消息进场（仿 compact worker 缺席守卫）。 */
      const goalSlotPresent = (): boolean => {
        try {
          cx.get("goal");
          return true;
        } catch {
          return false;
        }
      };
      /** 余量重算并广播（压缩后刷新入口）：取账本最近一条 request/header 的模型重算读数。
       *  手动压缩不走 step 路径——step.ts 的 setReading 只在 pre-step 换过表面时触发，压缩项
       *  跑完若不在补一次，UI 会一直显示压缩前的用量直到下一回合（2026-12-14 活体实锚：
       *  compaction/end.after=42676，快照仍报 323606，下一回合才变）。 */
      const refreshContextReading = async (): Promise<void> => {
        const session = cx.get("session");
        const events = session.events();
        let model: string | undefined;
        for (let index = events.length - 1; index >= 0; index -= 1) {
          const event = events[index];
          if (event?.type !== "request/header") continue;
          const value = (event.data as { model?: unknown }).model;
          if (typeof value === "string" && value !== "") {
            model = value;
            break;
          }
        }
        if (model === undefined) return;
        const modelConfig = await cx.get("config").model(model);
        const measured = meter.peek({
          events,
          surface: session.deriveSurface(),
          tools: cx.get("tools").project(),
          modelConfig,
          model,
        });
        meter.setReading(measured.reading);
      };
      /** promote 抢占的 abort 标记（标记位见 promoteArmed——reason 会被收尾兜底 abort
       * 覆盖不可作判据；常量保留给 abort 调用本身，语义自文档） */
      const PROMOTE_ABORT_REASON = "queue-promote";
      /** 抢占收尾等待（2026-12-15 修复批 #4）：旧实现 compact / prompt 两分支各一份
       *  `while (drainChainAlive) + setTimeout(25ms)` 忙等（10s deadline 空转 400 次），
       *  且逻辑手抄两份。改挂 chainWaiters（cancelCurrentTurn 同一机制——链尾 finally 的
       *  notifyChainSettled 兑现，事件驱动零轮询）；超时把自己的 waiter 摘除再返回 false
       *  （promote 语义：收尾失败条目原位不动、无半完成态）。 */
      const abortAndAwaitChainDeath = async (): Promise<boolean> => {
        promoteArmed = true;
        currentController?.abort(PROMOTE_ABORT_REASON);
        const died = await new Promise<boolean>((resolve) => {
          const waiter = (): void => {
            if (timer !== undefined) clearTimeout(timer);
            resolve(true);
          };
          const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
            chainWaiters = chainWaiters.filter((candidate) => candidate !== waiter);
            resolve(false);
          }, 10_000);
          chainWaiters.push(waiter);
        });
        if (!died) promoteArmed = false;
        return died;
      };

      /** 队列变更总线广播（排队卡 UI 的观察口，同 user/steer 模式）：载荷 = 当前条目快照 */
      const broadcastQueue = (): void => {
        cx.events.emit("queue/changed", { queue: queue.pending.map((e) => ({ ...e })) });
      };

      /** 解除中断冻结（显式开新回合 = 重新上路；回合末队列照常自动续冲） */
      const clearPause = (): void => {
        if (!queuePaused && !queueParked) return;
        queuePaused = false;
        queueParked = false;
        broadcastQueue();
      };

      const makeDeps = (): LoopDeps => ({
        ctx: cx,
        session: cx.get("session"),
        llm: cx.get("llm"),
        tools: cx.get("tools"),
        approval: cx.get("approval"),
        config: cx.get("config"),
        queue,
        meter,
        maxStepsPerTurn: options.maxStepsPerTurn,
      });

      /** 单回合执行（channel 包装；事件双喂：本生成器 + 总线 loop/event）。
       *  queueId = 队列条目 id（D-086：只由冲刷分支传入，落进 user/message 供客户端对账）。
       *  source = 开场 user/message 来源词（M5 批 1：子代理通知/子 harness 任务改写；缺省 send）。
       *  goal = goal-round 轮对账键（goal 批：落进开场 user/message 供轮次折算）。
       *  只管一个回合，队列续冲在 drainQueue（D-092：压缩与消息共用冲刷链）。 */
      async function* executeTurn(
        prompt: string,
        signal: AbortSignal,
        opts?: PromptOptions,
        queueId?: string,
        source?: string,
        goalId?: string,
        round?: number,
      ): AsyncGenerator<LoopEvent> {
        const channel = new EventChannel();
        const core = runTurnCore(
          prompt,
          makeDeps(),
          {
            onEvent: (event) => {
              channel.push(event);
              cx.events.emit("loop/event", event); // send() 路径的唯一观察口（M3 SSE 同源）
            },
            onTurnStart: (handle) => {
              current = handle;
            },
          },
          signal,
          opts,
          queueId,
          source,
          goalId !== undefined && round !== undefined ? { goalId, round } : undefined,
        );
        const settled = core.then(
          () => channel.close(),
          (err) => {
            // 引擎级异常已由 runTurnCore 自身落盘为事件（纪律 5）——到达这里只能是落盘
            // 兜底自身也失败的极端情形，绝不静默（D-109 活体：回合零行蒸发事故的反面教材）
            console.error("[plugin-loop] turn rejected:", err);
            channel.close();
          }, // 通道照常收尾
        );
        yield* channel.stream();
        await settled;
      }

      /** 队列冲刷链（D-045 / D-092）：严格 FIFO，按队头类型派发。
       *  prompt → 开回合；compact → 交给压缩插件注册的 worker（同一链上串行，一次只有一个
       *  active work）。失败/中断 → 剩余条目原位冻结（queuePaused），显式 resume 才继续。 */
      async function* drainQueue(signal: AbortSignal): AsyncGenerator<LoopEvent> {
        while (true) {
          // 中断冻结：abort 后不冲刷（信号已废，冲出的条目只会生而为 abort）——队列原地
          // 留守，等 resume() 显式恢复；队列空则无事可冻。promote 抢占的 abort 不置冻结
          // （剩余队列在其新回合结束后照常自动续冲）
          if (signal.aborted) {
            if (queue.pending.length > 0 && !promoteArmed && !keepQueueArmed) {
              queuePaused = true;
              broadcastQueue();
            }
            return;
          }
          const next = await queue.drainNext();
          if (next !== undefined && signal.aborted) {
            // 摘条目与中断撞在同一拍（drain 的落盘 await 期间）：塞回队头，不丢不乱序
            await queue.pushBack(next);
            if (queue.pending.length > 0 && !promoteArmed && !keepQueueArmed) {
              queuePaused = true;
            }
            broadcastQueue();
            return;
          }
          if (next === undefined) {
            // 收口与入队撞拍：drainNext 返回空之后、链清标志之前可能有新条目入队
            //（send 看到链活 → 选择入队）——此处重查一次，别把条目留在空链后
            if (queue.pending.length > 0) continue;
            queuePaused = false; // 队空 = 冻结态自然解除
            broadcastQueue();
            return;
          }
          queuePaused = false; // 自动续冲 = 冻结态解除（广播由下方统一发）
          broadcastQueue();
          if (next.kind === "compact") {
            // worker 抛错按失败收口（不炸掉整条链、不把后续条目悬在无链队列里）
            let outcome: CompactQueueOutcome;
            try {
              outcome = await runCompactEntry(next);
            } catch {
              outcome = "failed";
            }
            if (outcome === "failed" || outcome === "interrupted") {
              // 压缩失败/被停止：后续队列不越过维护意图（[zcode] F07/F09 同规）
              if (queue.pending.length > 0) queuePaused = true;
              broadcastQueue();
              return;
            }
            await refreshContextReading(); // 压缩改写了表面：余量入口立即跟上，不等下一回合
            continue;
          }
          if (next.kind === "goal-round" && !goalSlotPresent()) {
            // M-8：goal 插件停用后的残留自动轮——条目刚从队列摘除（drainNext 已落盘），
            // 不发 user/message、不开回合；继续冲刷后续条目
            console.warn("[loop] goal-round queue item dropped: goal plugin not installed");
            continue;
          }
          yield* executeTurn(
            next.text,
            signal,
            {
              modelId: next.modelId,
              reasoningEffort: next.reasoningEffort,
              permissionMode: next.permissionMode,
              modelText: next.modelText,
              ...(next.attachments !== undefined ? { attachments: next.attachments } : {}),
            },
            next.id,
            // 来源透传（评审批 I-2）：notice/goal-round 恒带；prompt 条目带 source 时
            // 一并透传为开场 user/message 来源（v3 契约，interfaces loop 段）
            next.source,
            next.kind === "goal-round" ? next.goalId : undefined,
            next.kind === "goal-round" ? next.round : undefined,
          );
        }
      }

      /** 一回合 + 回合末队列依次冲刷（send / run 的直跑路径）；没有回合时直接走冲刷链 */
      async function* executeAndDrain(
        prompt: string,
        signal: AbortSignal,
        opts?: PromptOptions & { source?: string },
        queueId?: string,
      ): AsyncGenerator<LoopEvent> {
        const { source, ...promptOpts } = opts ?? {};
        yield* executeTurn(prompt, signal, promptOpts, queueId, source);
        if (signal.aborted) {
          if (queue.pending.length > 0 && !promoteArmed && !keepQueueArmed) {
            queuePaused = true;
            broadcastQueue();
          }
          return;
        }
        yield* drainQueue(signal);
      }

      async function drainQuietly(gen: AsyncGenerator<LoopEvent>): Promise<void> {
        let count = 0;
        for await (const event of gen) {
          void event;
          count += 1;
        }
        void count;
      }

      /** 起后台冲刷链的唯一入口（send / promote / resume / 压缩入队四路共用）：链活标志在此置/清 */
      const startChainWith = (make: (signal: AbortSignal) => AsyncGenerator<LoopEvent>): void => {
        drainChainAlive = true;
        const controller = new AbortController();
        currentController = controller;
        const gen = make(controller.signal);
        void drainQuietly(gen)
          .finally(() => {
            drainChainAlive = false;
            current = undefined;
            currentController = undefined;
            const parked = keepQueueArmed && queue.pending.length > 0;
            keepQueueArmed = false;
            if (parked) {
              queueParked = true;
              broadcastQueue(); // 宿主并入 SessionState.queueParked：闲时队列 UI 仍可见（待唤醒）
            }
            notifyChainSettled();
            // 收口竞态兜底：链清标志的同一拍已有新条目入队（send 看到链活而排队）——
            // 直接续一条链消费，条目不会留在「无链的队列」里。promote 武装期间跳过
            //（下一拍由 promote 自己开新链，不能抢跑）
            if (!queuePaused && !promoteArmed && !queueParked && queue.pending.length > 0) {
              startChainWith((signal) => drainQueue(signal));
            } else if (
              !queuePaused &&
              !promoteArmed &&
              !queueParked &&
              queue.pending.length === 0
            ) {
              // 全闲边沿（goal 批，loop.md §4）：链死 + 队空 + 未冻结——goal 驱动器唯一
              // 投轮触发点（此前链死无任何广播，闲边沿只能轮询）；不落账本（投影态纪律）
              cx.events.emit("loop/idle", {});
            }
          })
          .catch(() => {});
      };

      const startChain = (prompt: string, opts?: PromptOptions & { source?: string }): void => {
        startChainWith((signal) => executeAndDrain(prompt, signal, opts));
      };

      const service: LoopService = {
        async *run(prompt, signal, opts) {
          if (drainChainAlive) throw new LoopBusyError();
          clearPause(); // 显式开新回合 = 重新上路
          const controller = new AbortController();
          currentController = controller;
          // 转发监听收命名引用（清单 #7）：finally 里逐对摘除——旧匿名箭头无 cleanup，
          // run() 生成器提前 break 后监听残留在调用方的 signal 上
          const forwardAbort = (): void => {
            if (signal !== undefined) controller.abort(signal.reason);
          };
          signal?.addEventListener("abort", forwardAbort, { once: true });
          drainChainAlive = true;
          try {
            yield* executeAndDrain(prompt, controller.signal, opts);
          } finally {
            signal?.removeEventListener("abort", forwardAbort);
            drainChainAlive = false;
            current = undefined;
            currentController = undefined;
            const parked = keepQueueArmed && queue.pending.length > 0;
            keepQueueArmed = false;
            if (parked) {
              queueParked = true;
              broadcastQueue();
            }
            notifyChainSettled();
            // run() 直跑路径的全闲边沿同广播（startChainWith finally 同款；SDK 形态下
            // goal 驱动器靠它点火）
            if (!queuePaused && !queueParked && queue.pending.length === 0) {
              cx.events.emit("loop/idle", {});
            }
          }
        },

        async send(prompt, opts) {
          // goal-round 语义（goal 批，interfaces goal 段）：自动续跑轮——忙时入队（回合级
          // FIFO，非插话）、闲时未冻结起链照常消费、冻结只入队不解冻（点火权归人类：
          // 用户中断后自动轮不得自己开跑，等 resume()/人类消息顺带冲出）
          if (
            opts?.source === "goal-round" &&
            opts.goalId !== undefined &&
            opts.round !== undefined
          ) {
            const entry = await queue.enqueueGoalRound(prompt, {
              goalId: opts.goalId,
              round: opts.round,
              goalRevision: opts.goalRevision ?? 0,
              modelId: opts.modelId,
              reasoningEffort: opts.reasoningEffort,
              permissionMode: opts.permissionMode,
            });
            broadcastQueue();
            if (!drainChainAlive && !queuePaused && !queueParked) {
              startChainWith((signal) => drainQueue(signal));
            }
            return entry;
          }
          // notice 语义（M5 批 1，subagent.md §12.3）：合成投递——忙时入队（插话身份）、
          // 闲且未冻结照常直接开新回合（下一个结果开新回合）、冻结时只入队不解冻
          //（不走 send() 的「用户主动发新消息 = 重新上路」语义，不把用户排队的真消息
          // 一并自动开跑）。entry id = `notice:<settleId>`（对账键，幂等在 queue 层）
          if (opts?.settleId !== undefined) {
            const entry = await queue.enqueueNotice(prompt, {
              source: opts.source ?? "subagent-settled",
              settleId: opts.settleId,
              modelId: opts.modelId,
              reasoningEffort: opts.reasoningEffort,
              permissionMode: opts.permissionMode,
            });
            broadcastQueue();
            if (!drainChainAlive && !queuePaused && !queueParked) {
              startChainWith((signal) => drainQueue(signal));
            }
            return entry;
          }
          if (drainChainAlive) {
            // 链活一律入队（queue.json 持久化；模型/思考覆盖随条目持久化）——回合间
            // 空窗（current 已清、链仍挂 drainNext）也被此判定覆盖，不再穿透起第二链
            const entry = await queue.enqueue(prompt, opts?.steer === true, {
              source: opts?.source,
              modelText: opts?.modelText,
              modelId: opts?.modelId,
              reasoningEffort: opts?.reasoningEffort,
              permissionMode: opts?.permissionMode,
              ...(opts?.attachments !== undefined ? { attachments: opts.attachments } : {}),
            });
            broadcastQueue();
            return entry;
          }
          // 宿主取消后的 park（v2.1）：下一次用户唤醒 = 新消息入队尾，再从队头按 FIFO 冲刷
          //（保留条目先跑——dsh keepInbox 的 next-wake 次序）。
          if (queueParked) {
            const entry = await queue.enqueue(prompt, opts?.steer === true, {
              source: opts?.source,
              modelText: opts?.modelText,
              modelId: opts?.modelId,
              reasoningEffort: opts?.reasoningEffort,
              permissionMode: opts?.permissionMode,
              ...(opts?.attachments !== undefined ? { attachments: opts.attachments } : {}),
            });
            queueParked = false;
            broadcastQueue();
            // 两个并发唤醒都在 await enqueue 的窗口里看到 queueParked——先落盘的那个起链，
            // 后到的只留队尾等它冲刷（不能让第二条链抢跑）
            if (!drainChainAlive && !queuePaused) {
              startChainWith((signal) => drainQueue(signal));
            }
            return entry;
          }
          // 闲时直开回合：后台跑，事件经总线 loop/event 观察（D-045：无第二种投递语义）
          clearPause(); // 用户主动发新消息 = 重新上路（回合末队列照常自动续冲）
          startChain(prompt, {
            modelText: opts?.modelText,
            modelId: opts?.modelId,
            reasoningEffort: opts?.reasoningEffort,
            permissionMode: opts?.permissionMode,
            ...(opts?.attachments !== undefined ? { attachments: opts.attachments } : {}),
          });
          return { id: "", kind: "prompt", text: prompt, steer: false }; // id 空 = 未排队（直接开跑）
        },

        async enqueueCompact(instructions) {
          // 手动压缩 = 队列意图（D-092）：与消息同一条 FIFO，队尾追加。队列空且冲刷链
          // 不在跑（也不在冻结态）时入队即消费——与「闲时发消息立即开跑」同语义。
          const entry = await queue.enqueueCompact(instructions);
          broadcastQueue();
          if (!drainChainAlive && !queuePaused && !queueParked) {
            startChainWith((signal) => drainQueue(signal));
          }
          return entry;
        },

        registerCompactWorker(worker) {
          compactWorker = worker;
        },

        async enqueueNotice(text, opts) {
          // 只入队不开回合（挂载对账专用，subagent.md §12.3）：冻结态也照入——等下一次
          // 回合的 step 边界进场；幂等（同 settleId 不重复）在 queue.enqueueNotice
          const entry = await queue.enqueueNotice(text, opts);
          broadcastQueue();
          return entry;
        },

        async steer(entryId) {
          const ok = await queue.steer(entryId);
          if (ok) broadcastQueue();
          return ok;
        },

        async promote(entryId) {
          // 先查条目：不存在直接 false（不 abort 任何东西——否则运行中的提升回合会被
          // 二次点击/重复 promote 误杀）
          const entry = queue.pending.find((e) => e.id === entryId);
          if (entry === undefined) return false;
          // notice 不可提升（M5 批 1）：子代理结果只按插话身份进场——抢占会把用户排队的
          // 真消息甩在身后（subagent.md §4.1 #4 / §12.3）
          // goal-round 同守卫（goal 批）：自动续跑轮不是可抢占的人类意图
          if (entry.kind === "notice" || entry.kind === "goal-round") return false;
          // 压缩项提升 = 把它挪到队头后由冲刷链立即消费（D-092：与消息同一套「立即发送」）。
          // 先挪队头再打断：旧链收尾时条目已在正确位置，新链从队头开跑（压缩或紧随其后）
          if (entry.kind === "compact") {
            await queue.moveToFront(entryId);
            clearPause();
            broadcastQueue();
            if (!drainChainAlive) {
              startChainWith((signal) => drainQueue(signal));
              return true;
            }
            if (current === undefined) {
              // 链活在首回合尚未起跑的微窗：没有回合可打断——旧链下一拍消费队头
              return true;
            }
            if (!(await abortAndAwaitChainDeath())) return false;
            promoteArmed = false;
            startChainWith((signal) => drainQueue(signal));
            return true;
          }
          if (drainChainAlive) {
            if (current === undefined) {
              // 链活在首回合尚未起跑的微窗（startChain 到 onTurnStart 之间）：没有回合
              // 可打断——条目移到队头，链的下一拍消费它（等效立即发送，零竞态）
              await queue.moveToFront(entryId);
              clearPause();
              broadcastQueue();
              return true;
            }
            // 抢占式立即发送：abort 当前回合 → 等整条链死（不是等 current 清——current
            // 的清点在链尾 finally，链在回合间空窗时 current 仍在册）→ 摘条目 → 开新回合。
            // 此刻才摘条目：等收尾失败（超时）则条目原位不动，无半完成态
            if (!(await abortAndAwaitChainDeath())) return false;
          }
          promoteArmed = false;
          await queue.remove(entryId);
          clearPause(); // 抢占不产生冻结态；原本已冻结则解冻（回合末队列照常自动续冲）
          broadcastQueue();
          startChain(entry.text, {
            modelId: entry.modelId,
            reasoningEffort: entry.reasoningEffort,
            permissionMode: entry.permissionMode,
            // 展示/模型面分离（整体审查 P1-3）：promote 与正常冲刷同款透传 modelText
            ...(entry.modelText !== undefined ? { modelText: entry.modelText } : {}),
            // 附件引用同款透传（D-108）
            ...(entry.attachments !== undefined ? { attachments: entry.attachments } : {}),
          });
          return true;
        },

        pending() {
          return queue.pending.map((e) => ({ ...e })); // 快照副本——调用方改动不回灌
        },

        async remove(entryId, opts) {
          // notice 不可删（M5 批 1）：子代理结算不是可丢弃的用户意图（对账键在，
          // 删了挂载对账还会补投——守卫在此挡住 UI 行级删除）
          // goal-round 不可删（goal 批 + 评审批 I-1）：自动续跑轮不是可丢弃的用户意图
          //（goal.md §4）；唯一例外口 by:"plugin-goal" = goal 插件自查/重启清队
          const entry = queue.pending.find((e) => e.id === entryId);
          if (entry === undefined) return false;
          if (entry.kind === "notice") return false;
          if (entry.kind === "goal-round" && opts?.by !== "plugin-goal") return false;
          const ok = await queue.remove(entryId);
          if (ok) {
            // 待办被删空后 park 自然解除（否则下一次 goal resume / goal-round 会被残留的
            // queueParked 误判为仍有待唤醒队列）
            if (queue.pending.length === 0 && queueParked) queueParked = false;
            broadcastQueue();
          }
          return ok;
        },

        paused() {
          return queuePaused;
        },

        parked() {
          return queueParked;
        },

        contextUsage() {
          return meter.reading();
        },

        async restoreContext() {
          // 重启恢复（compaction.md §4.11）：只在没有活态读数时重算（热路径不覆盖）。
          // 模型取账本最近一条 request/header 的模型字符串 `provider/model`（按最后
          // 一次请求的模型查窗口，与按消息归属模型的参照同规）；无 header（从未请求）
          // 或模型配置查不到时不建读数——余量入口保持空，不显示假数字
          if (meter.reading() !== undefined) return;
          await refreshContextReading();
        },

        isBusy() {
          return drainChainAlive;
        },

        async resume() {
          // 忙时判定从严：链在跑（含回合间空窗）一律拒绝——冻结态下 UI 横幅在场，
          // 点击间隔够不着该窗口；链彻底死透才允许显式恢复
          if (drainChainAlive) return false;
          const hadHold = queuePaused || queueParked;
          queuePaused = false;
          queueParked = false;
          if (queue.pending.length === 0) {
            if (hadHold) broadcastQueue();
            return false;
          }
          broadcastQueue();
          // 从队头恢复冲刷（D-092：队头可能是消息也可能是压缩项，同一套 FIFO 消费）
          startChainWith((signal) => drainQueue(signal));
          return true;
        },

        async interrupt() {
          // 在途手动压缩也归停止钮管（compaction.md §4.11）：插件监听总线自行中断
          cx.events.emit("compaction/stop", {});
          keepQueueArmed = false; // 用户停止优先：不按 cancelCurrentTurn 的保留语义走
          currentController?.abort(); // 中止当前回合（中断纪律在 turn.ts 逐条收尾）
        },

        async cancelCurrentTurn() {
          // 宿主暂停取消（goal.md §4 v2.1；dsh agent.cancel({keepInbox:true}) 对应物）：只中止
          // 当前回合，不广播 compaction/stop、不置 queuePaused；await = 本次冲刷链死透（链收尾
          // 时由 keepQueueArmed 把剩余 pending 置 queueParked，等下一次唤醒再冲刷）。
          if (!drainChainAlive) return;
          const controller = currentController;
          if (controller === undefined || controller.signal.aborted) return;
          await new Promise<void>((resolve) => {
            chainWaiters.push(resolve);
            keepQueueArmed = true;
            controller.abort();
          });
        },
      };
      return service;
    },
  };
}
