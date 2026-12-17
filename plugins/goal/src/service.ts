// GoalService 实现（interfaces goal 段）：CAS 变更全家 + armed 运行态 + goal/changed 广播。
// 持久态 = 账本 `goal/change` 全量快照重放（fold.ts；开档重放重建）；armed 是进程内闭包
// 字段，不落账本（重启恒 disarmed——「重启不复活」机制本体）。
// 变更纪律（评审批 C-1）：CAS 校验（同步读 fold）与落账+应用（await 点）之间必须串行——
// JS 在 await 点交错，「唯一写者」不成立（UI 端点 × 模型工具、双标签页都是并发通道）。
// 所有变更操作把「读-构造-提交」整体排进闭包内一条 promise 链（serialize），链内无
// await 间隙可被第二个变更插队；CAS 失败收 GOAL_STALE_REVISION，不再可能双写同 revision。
// 每次持久变更与 armed 翻转都广播总线 `goal/changed`（宿主桥进 SessionState.goal——
// compactionBreaker 同款活态通道）；载荷不变不重发（省 state.updated 帧）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  GOAL_BLOCKED_THRESHOLD_DEFAULT,
  GOAL_MAX_ROUNDS_DEFAULT,
  type GoalActor,
  type GoalBanner,
  type GoalChangeEventData,
  GoalError,
  type GoalRef,
  type GoalService,
  type GoalSettings,
  type GoalState,
  type GoalView,
  type LoopService,
  type PromptOptions,
  type SessionEvent,
  type SessionService,
  type ToolsService,
  type UserPromptGateValue,
} from "@henira/protocol";
import { installDriver, sweepStaleGoalRounds } from "./driver.js";
import {
  applyGoalChange,
  applyGoalRound,
  classifyGoalRound,
  emptyGoalFoldState,
  type GoalFoldState,
} from "./fold.js";
import { GOAL_POLICY, GOAL_POLICY_KEY } from "./prompt.js";
import { installTools } from "./tools.js";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** view 派生（快照 + 折算轮数 + activation） */
function viewOf(state: GoalFoldState, activation: GoalView["activation"]): GoalView | undefined {
  if (state.goal === undefined) return undefined;
  return { ...state.goal, roundsStarted: state.roundsStarted, activation };
}

/** UI 活态摘要（SessionState.goal 的载荷形状） */
export function bannerOf(view: GoalView): GoalBanner {
  return {
    goalId: view.goalId,
    revision: view.revision,
    phase: view.phase,
    text: view.text,
    roundsStarted: view.roundsStarted,
    maxRounds: view.maxRounds,
    ...(view.blockedReason !== undefined ? { blockedReason: view.blockedReason } : {}),
    activation: view.activation,
  };
}

function sameBanner(a: GoalState | null, b: GoalState | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** driver / tools 共享的运行面（service 闭包的字段出口；形状收窄到两模块实际所需） */
export interface GoalRuntimeDeps {
  readonly session: SessionService;
  readonly loop: LoopService;
  readonly service: GoalService;
  warn(message: string): void;
  /** 当前视图（含 activation）；无目标 / 重放损坏 undefined */
  view(): GoalView | undefined;
  isArmed(): boolean;
  /** 重放损坏标记（非 null = 账本 goal 域损坏，变更全家拒） */
  broken(): string | null;
  blockedThreshold(): number;
  /** 父会话记忆快照（驱动器投轮随行；宿主注入缺席时 undefined = loop 缺省档） */
  promptSnapshot(): Promise<PromptOptions | undefined>;
}

export interface GoalPluginOptions {
  /** 父会话记忆快照（宿主注入，subagent 同款；ui-state 与输入框提交同源）；
   *  可返回 undefined = 本次无快照（驱动器投轮按 loop 缺省档走） */
  promptOptions?: () => Promise<PromptOptions | undefined>;
  /** 显式参数优先于 settings（装配 = 明确意图，todo 同款纪律） */
  maxRounds?: number;
  blockedThreshold?: number;
  warn?: (message: string) => void;
}

/** 官方长时目标件（D-099 / goal.md v1.1）：单件提供 `goal` 服务槽（server 端点唯一跨包
 *  消费者）+ 三工具 + 续跑驱动器。inject loop——无 loop 提供者 → 装配层预检不装载 + 告警
 *  （D-049；驱动器是本件存在理由，无 loop 无意义）。子 harness 不装本件（宿主拦截名单，
 *  与 subagent 族同款——自动续跑只属顶层会话）。 */
export function goalPlugin(options: GoalPluginOptions = {}): ServiceDefinition<GoalService> {
  return {
    name: "goal",
    inject: ["session", "tools", "config", "loop"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const session = cx.get("session");
      const tools = cx.get("tools");
      const config = cx.get("config");
      const loop = cx.get("loop");
      const warn = options.warn ?? ((message: string) => console.warn(`[goal] ${message}`));

      // ── 参数（显式传参 > settings > 缺省；非法值按缺省走，todo 同款纪律）──
      let maxRoundsDefault = GOAL_MAX_ROUNDS_DEFAULT;
      let blockedThreshold = GOAL_BLOCKED_THRESHOLD_DEFAULT;
      try {
        const settings = (await config.get<GoalSettings>("plugin-goal")) ?? {};
        if (
          typeof settings.maxRounds === "number" &&
          Number.isSafeInteger(settings.maxRounds) &&
          settings.maxRounds >= 1
        ) {
          maxRoundsDefault = settings.maxRounds;
        }
        if (
          typeof settings.blockedThreshold === "number" &&
          Number.isSafeInteger(settings.blockedThreshold) &&
          settings.blockedThreshold >= 1
        ) {
          blockedThreshold = settings.blockedThreshold;
        }
      } catch {
        // 配置缺席 = 用缺省（软机制，不吵）
      }
      if (typeof options.maxRounds === "number" && options.maxRounds >= 1) {
        maxRoundsDefault = Math.floor(options.maxRounds);
      }
      if (typeof options.blockedThreshold === "number" && options.blockedThreshold >= 1) {
        blockedThreshold = Math.floor(options.blockedThreshold);
      }

      // ── 状态（重放重建）+ armed（进程内，恒 disarmed 起步）──
      let fold: GoalFoldState = emptyGoalFoldState();
      let activation: GoalView["activation"] = "disarmed";
      let foldBroken: string | null = null;
      let currentTurn = "";
      let currentStep = 0;
      let lastBanner: GoalState | null = null;

      for (const event of session.events()) {
        if (event.type === "goal/reset") {
          // M-9 重建点：人类确认损坏后追加的 goal/reset——丢弃此前 goal 域累积、解除停驻，
          // 之后的事件从空 fold 重新开始（append-only，旧账不删不修）
          fold = emptyGoalFoldState();
          foldBroken = null;
          continue;
        }
        if (event.type === "goal/change") {
          if (foldBroken !== null) continue; // 错账停驻：后续 goal 事件不再应用（告警在首错处）
          try {
            applyGoalChange(fold, event.data as GoalChangeEventData);
          } catch (err) {
            foldBroken = `goal replay failed at seq ${event.seq}: ${messageOf(err)}`;
            warn(foldBroken);
          }
        } else if (event.type === "user/message") {
          const data = event.data as { source?: string; goalId?: string; round?: number };
          if (data.source !== "goal-round" || foldBroken !== null) continue;
          // 分类（评审批 I-5②）：过期轮不折算不停驻，真错序才停驻（live 与重放同判）
          const verdict = classifyGoalRound(fold, data);
          if (verdict === "admit") {
            applyGoalRound(fold, data);
          } else if (verdict === "stale") {
            warn(`stale goal round skipped on replay at seq ${event.seq}`);
          } else {
            foldBroken = `goal round replay out of order at seq ${event.seq}`;
            warn(foldBroken);
          }
        }
      }

      /** 广播（载荷不变不重发）；宿主桥进 SessionState.goal */
      const broadcast = (): void => {
        const view = viewOf(fold, activation);
        // M-9：损坏态广播占位 { broken }（旧版发 null → 与「无目标」不可分、横幅静默消失）
        const banner: GoalState | null =
          foldBroken !== null ? { broken: foldBroken } : view === undefined ? null : bannerOf(view);
        if (sameBanner(banner, lastBanner)) return;
        lastBanner = banner;
        cx.events.emit("goal/changed", { goal: banner });
      };

      /** armed 翻转（变了才广播——banner 内 activation 是横幅「推进中/待点火」判据） */
      const setActivation = (next: GoalView["activation"]): void => {
        if (activation === next) return;
        activation = next;
        broadcast();
      };

      const assertReplayable = (): void => {
        if (foldBroken !== null) {
          throw new GoalError(foldBroken, "GOAL_REPLAY_CORRUPT");
        }
      };

      /** CAS 当前态校验（dsh expectCurrent 同构 index.ts:459-469） */
      const expectCurrent = (ref: GoalRef): GoalFoldState["goal"] & object => {
        assertReplayable();
        const current = fold.goal;
        if (current === undefined) throw new GoalError("no current goal", "GOAL_NOT_FOUND");
        if (ref.goalId !== current.goalId || ref.revision !== current.revision) {
          throw new GoalError(
            `stale goal ref "${ref.goalId}" revision ${ref.revision}; current is "${current.goalId}" revision ${current.revision}`,
            "GOAL_STALE_REVISION",
          );
        }
        return current;
      };

      const nextMutationTime = (): number => Math.max(Date.now(), fold.updatedAt ?? 0);

      const resolveMaxRounds = (value: number | undefined): number => {
        const resolved = value ?? maxRoundsDefault;
        if (!Number.isSafeInteger(resolved) || resolved < 1) {
          throw new GoalError("maxRounds must be a positive safe integer", "GOAL_INVALID_INPUT");
        }
        return resolved;
      };

      const resolveText = (value: string): string => {
        const trimmed = value.trim();
        if (trimmed === "") {
          throw new GoalError("goal text must be a non-empty string", "GOAL_INVALID_INPUT");
        }
        return trimmed;
      };

      /** 回合戳（UI 端点操作可在回合之外发生——宁缺勿假，approval/revoked 同款） */
      const turnStamp = (): { turn?: string; step?: number } =>
        currentTurn === "" ? {} : { turn: currentTurn, step: currentStep };

      /** 变更串行链（评审批 C-1）：前序失败不阻断后续（各自收各自的错） */
      let chain: Promise<unknown> = Promise.resolve();
      const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
        const run = chain.then(fn, fn);
        chain = run.catch(() => {});
        return run;
      };

      /** 落账 + 内存应用 + armed 更新 + 广播（先 append 后 apply：落账失败内存不脏；
       *  apply 失败 = 真损坏（串行链已排除并发交错）→ 置 foldBroken 停驻，与重放路径同判） */
      const commit = async (
        data: GoalChangeEventData,
        nextActivation: GoalView["activation"],
      ): Promise<GoalView> => {
        assertReplayable();
        try {
          await session.append({ type: "goal/change", data, ignorable: true });
        } catch (err) {
          throw new GoalError(
            `failed to record goal change: ${messageOf(err)}`,
            "GOAL_APPEND_FAILED",
          );
        }
        try {
          applyGoalChange(fold, data);
        } catch (err) {
          foldBroken = `goal apply failed after append at seq ${session.events().length}: ${messageOf(err)}`;
          warn(foldBroken);
          setActivation("disarmed");
          broadcast();
          throw new GoalError(foldBroken, "GOAL_REPLAY_CORRUPT");
        }
        setActivation(nextActivation);
        broadcast();
        return viewOf(fold, activation) as GoalView;
      };

      /** 快照升版（revision +1 的同定义复制——非 edit 变更不得改定义） */
      const withPhase = (
        current: NonNullable<GoalFoldState["goal"]>,
        phase: GoalView["phase"],
        blockedReason?: GoalView["blockedReason"],
      ): NonNullable<GoalFoldState["goal"]> => ({
        goalId: current.goalId,
        revision: current.revision + 1,
        phase,
        text: current.text,
        maxRounds: current.maxRounds,
        ...(blockedReason !== undefined ? { blockedReason } : {}),
      });

      const service: GoalService = {
        get() {
          if (foldBroken !== null) return undefined;
          return viewOf(fold, activation);
        },

        broken() {
          return foldBroken;
        },

        reset(by) {
          return serialize(async () => {
            if (foldBroken === null) {
              throw new GoalError(
                "goal state is not broken; clear the current goal instead",
                "GOAL_INVALID_TRANSITION",
              );
            }
            const reason = foldBroken;
            try {
              await session.append({
                type: "goal/reset",
                data: { at: Date.now(), by },
                ignorable: true,
              });
            } catch (err) {
              throw new GoalError(
                `failed to record goal reset: ${messageOf(err)}`,
                "GOAL_APPEND_FAILED",
              );
            }
            fold = emptyGoalFoldState();
            foldBroken = null;
            activation = "disarmed";
            warn(`goal state rebuilt by ${by} after: ${reason}`);
            broadcast(); // broken 占位 → null（同一 lastBanner 比较，必发）
          });
        },

        create(input, by) {
          // 读-构造-提交整体进串行链（评审批 C-1）：exists 检查与 commit 间无插队窗口
          return serialize(async () => {
            assertReplayable();
            const text = resolveText(input.text);
            const maxRounds = resolveMaxRounds(input.maxRounds);
            const current = fold.goal;
            if (current !== undefined && current.phase !== "complete") {
              throw new GoalError(
                `goal "${current.goalId}" already exists with phase "${current.phase}" — clear or complete it first`,
                "GOAL_ALREADY_EXISTS",
              );
            }
            const now = Date.now();
            const goalId = `g-${now}-${Math.random().toString(16).slice(2, 8)}`;
            return commit(
              {
                ...turnStamp(),
                op: "create",
                goal: { goalId, revision: 1, phase: "active", text, maxRounds },
                roundsStarted: 0,
                createdAt: now,
                updatedAt: now,
                by,
              },
              "armed",
            );
          });
        },

        edit(ref, patch, by) {
          return serialize(async () => {
            const current = expectCurrent(ref);
            if (patch.text === undefined && patch.maxRounds === undefined) {
              throw new GoalError("goal edit requires text and/or maxRounds", "GOAL_INVALID_INPUT");
            }
            return commit(
              {
                ...turnStamp(),
                op: "edit",
                goal: {
                  goalId: current.goalId,
                  revision: current.revision + 1,
                  phase: current.phase,
                  text: patch.text !== undefined ? resolveText(patch.text) : current.text,
                  maxRounds:
                    patch.maxRounds !== undefined
                      ? resolveMaxRounds(patch.maxRounds)
                      : current.maxRounds,
                  ...(current.blockedReason !== undefined
                    ? { blockedReason: current.blockedReason }
                    : {}),
                },
                roundsStarted: fold.roundsStarted,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                by,
              },
              activation, // edit 不改 activation（dsh commitCurrent 同构）
            );
          });
        },

        pause(ref, by) {
          // 只把「CAS 校验 + 落账」放进 serialize 链；sweep / cancel 等 loop 收尾在链外。
          // 否则在跑模型回合里的 update_goal 工具若已排进同一条 serialize 链，会形成
          // pause 等 loop 收尾、loop 等工具、工具等 serialize 的循环等待（v2.1 评审 P1）。
          const committed = serialize(async () => {
            const current = expectCurrent(ref);
            if (current.phase !== "active") {
              throw new GoalError(
                `cannot pause goal "${current.goalId}" from phase "${current.phase}"`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const paused = await commit(
              {
                ...turnStamp(),
                op: "pause",
                goal: withPhase(current, "paused"),
                roundsStarted: fold.roundsStarted,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                by,
              },
              "disarmed",
            );
            return paused;
          });
          if (by !== "user") return committed;
          // 宿主暂停即止轮（goal.md §4 v2.1，dsh goal-round-driver pause cancel 对齐）：
          // 链外先清掉在队的过期 goal-round（否则 abort 后的唤醒会把它们当合法队列项冲出来），
          // 再等 loop 中止当前回合并收尾。模型自身 pause（by:"model"）不中止当前回合。
          return committed.then(async (paused) => {
            // 并发的 resume / clear / block / complete 可改变状态：只有仍是同一目标且 paused
            // 才继续止轮；pause 已落链，此 guard 是 dsh「暂停收敛前不得回压刚 resume 的目标」的栅栏。
            const stillPausedSameGoal = (): boolean => {
              if (foldBroken !== null) return false;
              const current = viewOf(fold, activation);
              return (
                current !== undefined &&
                current.goalId === paused.goalId &&
                current.phase === "paused"
              );
            };
            if (!stillPausedSameGoal()) return paused;
            await sweepStaleGoalRounds({
              loop,
              view: () => (foldBroken !== null ? undefined : viewOf(fold, activation)),
              warn,
            });
            if (!stillPausedSameGoal()) return paused;
            await loop.cancelCurrentTurn();
            // 释放 serialize 后，人类 resume 可能在 cancel 收尾期间完成点火（dsh 的
            // 「pause 后立即 resume 不得被旧 pause 压回」）：此刻 abort 收尾可能把剩余待办
            // park 住，而 resume 当时还看到 loop 忙没唤醒——这里补一次 queue wake。
            if (foldBroken === null) {
              const after = viewOf(fold, activation);
              if (
                after !== undefined &&
                after.phase === "active" &&
                after.activation === "armed" &&
                !loop.isBusy() &&
                (loop.parked() || loop.pending().length > 0)
              ) {
                await loop.resume();
              }
            }
            return paused;
          });
        },

        resume(ref, by) {
          return serialize(async () => {
            const current = expectCurrent(ref);
            if (!["active", "paused", "blocked"].includes(current.phase)) {
              throw new GoalError(
                `cannot resume goal "${current.goalId}" from phase "${current.phase}"`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            // armed 态 resume = 白烧一个 revision（dsh 同场景抛 already active and armed
            // ——dsh goal/src/index.ts:375-376；interfaces「active(未武装)」同意图）
            if (current.phase === "active" && activation === "armed") {
              throw new GoalError(
                `goal "${current.goalId}" is already active and armed`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            if (fold.roundsStarted >= current.maxRounds) {
              throw new GoalError(
                `goal "${current.goalId}" exhausted ${current.maxRounds} rounds; raise maxRounds via edit before resuming`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const resumed = await commit(
              {
                ...turnStamp(),
                op: "resume",
                goal: withPhase(current, "active"),
                roundsStarted: fold.roundsStarted,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                by,
              },
              "armed",
            );
            // dsh 的 resume 即 wake：宿主暂停 park 的待办（或此前用户停止冻结的队列）要靠
            // 人类 resume 一并唤醒；等队列冲空后的 loop/idle 边沿再由驱动器投下一轮。
            if (by === "user" && !loop.isBusy() && (loop.pending().length > 0 || loop.parked())) {
              await loop.resume();
            }
            return resumed;
          });
        },

        complete(ref, summary, by) {
          return serialize(async () => {
            const current = expectCurrent(ref);
            if (current.phase === "complete") {
              throw new GoalError(
                `goal "${current.goalId}" is already complete`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const trimmed = summary.trim();
            if (trimmed === "") {
              throw new GoalError("complete requires a non-empty summary", "GOAL_INVALID_INPUT");
            }
            return commit(
              {
                ...turnStamp(),
                op: "complete",
                goal: withPhase(current, "complete"),
                roundsStarted: fold.roundsStarted,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                summary: trimmed,
                by,
              },
              "disarmed",
            );
          });
        },

        block(ref, reason, by) {
          return serialize(async () => {
            const current = expectCurrent(ref);
            if (current.phase !== "active") {
              throw new GoalError(
                `cannot block goal "${current.goalId}" from phase "${current.phase}"`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const code = reason.code.trim();
            const message = reason.message.trim();
            if (code === "" || message === "") {
              throw new GoalError(
                "block requires a code and a non-empty message",
                "GOAL_INVALID_INPUT",
              );
            }
            return commit(
              {
                ...turnStamp(),
                op: "block",
                goal: withPhase(current, "blocked", { code, message }),
                roundsStarted: fold.roundsStarted,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                by,
              },
              "disarmed",
            );
          });
        },

        clear(ref, by) {
          return serialize(async () => {
            const current = expectCurrent(ref);
            await commit(
              {
                ...turnStamp(),
                op: "clear",
                cleared: { goalId: current.goalId, revision: current.revision + 1 },
                clearedAt: nextMutationTime(),
                roundsStarted: 0,
                createdAt: fold.createdAt as number,
                updatedAt: nextMutationTime(),
                by,
              },
              "disarmed",
            );
          });
        },
      };

      // ── 轮折算实时性（session.md §3 session/appended）：goal-round 的 user/message 由
      // loop 落账——不监听则内存 fold 滞后（重放值），驱动器会重投同一轮。错序告警停驻。──
      cx.events.on("session/appended", (payload: unknown) => {
        const event = (payload as { event?: SessionEvent }).event;
        if (event === undefined || event.type !== "user/message" || foldBroken !== null) return;
        const data = event.data as { source?: string; goalId?: string; round?: number };
        if (data.source !== "goal-round") return;
        // 分类（评审批 I-5②）：pause/clear 后在飞轮落地 = 过期轮，良性跳过——v1.4 前此处
        // 抛错即置 foldBroken（永久停驻：pause 与自动轮竞态把「语义损失一轮」升级成账本损坏）
        const verdict = classifyGoalRound(fold, data);
        if (verdict === "admit") {
          applyGoalRound(fold, data);
          broadcast();
        } else if (verdict === "stale") {
          warn(`stale goal round skipped at seq ${event.seq} (goal no longer active)`);
        } else {
          foldBroken = `goal round admission out of order at seq ${event.seq}`;
          warn(foldBroken);
          setActivation("disarmed");
          broadcast();
        }
      });

      // ── armed × turn/end（goal.md §3 表）：completed 保持；其余 disarm（人类意志 / 异常
      //  / 收尾上限都压过自动续跑）──
      cx.events.on("turn/end", (payload: unknown) => {
        const reason = (payload as { reason?: unknown }).reason;
        if (activation === "armed" && reason !== "completed") setActivation("disarmed");
      });

      // ── 回合游标（goal/change 落账的 turn/step 戳；todo 同款跟踪）──
      cx.events.on("turn/start", (payload: unknown) => {
        const turn = String((payload as { turn?: unknown }).turn ?? "");
        if (turn !== "") currentTurn = turn;
      });
      // ── 常驻纪律块补写（P3 复审 2026-12-18）：进站 gate waterfall 内 await——先于一切
      // 落账与首请求组装。此前挂 turn/start emit，fire-and-forget 与首请求竞速：块落在
      // request/header 之后，第 1 发吃不到、第 2 发前缀重定价（D-100 纪律）。
      // 缺席时补写一次（真回合戳；todo/policy 同款机制）
      let policyEnsured = false;
      cx.events.onWaterfall<UserPromptGateValue>("loop/user-prompt-gate", async (value, next) => {
        if (!policyEnsured && foldBroken === null && value.turn !== "") {
          policyEnsured = true;
          const present = session
            .events()
            .some(
              (event) =>
                event.type === "system/message" &&
                (event.data as { key?: string }).key === GOAL_POLICY_KEY,
            );
          if (!present) {
            await session
              .append({
                type: "system/message",
                data: { turn: value.turn, step: 0, content: GOAL_POLICY, key: GOAL_POLICY_KEY },
              })
              .catch((err: unknown) => warn(`failed to record goal policy: ${messageOf(err)}`));
          }
        }
        return next(value);
      });
      cx.events.on("step/start", (payload: unknown) => {
        const p = payload as { turn?: unknown; step?: unknown };
        if (typeof p.turn === "string" && p.turn !== "") currentTurn = p.turn;
        if (typeof p.step === "number") currentStep = p.step;
      });

      // ── 驱动器 + 工具（模块装配；运行面收窄出口）──
      const deps: GoalRuntimeDeps = {
        session,
        loop,
        service,
        warn,
        view: () => (foldBroken !== null ? undefined : viewOf(fold, activation)),
        isArmed: () => activation === "armed",
        broken: () => foldBroken,
        blockedThreshold: () => blockedThreshold,
        promptSnapshot: async () => {
          if (options.promptOptions === undefined) return undefined;
          try {
            return await options.promptOptions();
          } catch (err) {
            warn(`prompt snapshot failed: ${messageOf(err)}`);
            return undefined;
          }
        },
      };
      installDriver(deps, cx.events);
      installTools(deps, tools);

      // 重启清队（goal.md §4）：armed 恒失 → 队列中残留的 goal-round 意图全部作废——
      // 否则下一次人类 resume/发消息时会被冲出来（「重启不复活」的队列半边）
      for (const entry of loop.pending()) {
        if (entry.kind === "goal-round") {
          try {
            await loop.remove(entry.id, { by: "plugin-goal" });
            warn(
              `discarded stale goal-round queue entry (goal "${entry.goalId ?? ""}") after restart`,
            );
          } catch (err) {
            warn(`failed to discard stale goal-round entry: ${messageOf(err)}`);
          }
        }
      }

      // 挂载初值广播（宿主桥可能晚于本 start 注册监听——发一次兜底；载荷相同则静默）
      broadcast();

      return service;
    },
  };
}
