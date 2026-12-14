// 长时目标（D-099 / goal.md v1.1）：目标生命周期 + 自动续跑驱动。结构进口 dsh goal 包
// （唯一参照家，file:line 见 goal.md §1）；续跑注入走本仓 loop.send 队列（D-045 唯一投递），
// 不进口 dsh followup inbox。持久态 = 账本 `goal/change` 单事件全量快照重放（dsh fold 同构）；
// activation（armed 易失点火位）是进程内字段，不落账本——「重启不复活」的机制本体。
// plugin-goal 为唯一写者；server 端点是 GoalService 槽位的唯一跨包消费者（UI pause/resume/clear）。

/** 自动续跑轮的 user/message 来源词（开场 + 队列条目共用；投影照常出 UserRow，徽章「自动续跑」） */
export const GOAL_ROUND_SOURCE = "goal-round";

/** 单目标轮次预算缺省（dsh 同值起步 `goal/src/index.ts:241,252`；活体定标后回写 goal.md §5） */
export const GOAL_MAX_ROUNDS_DEFAULT = 256;

/** blocked 工具闸轮数下限缺省（dsh 同值 `tool-goal/index.ts:39,127`；活体定标后回写 goal.md §5） */
export const GOAL_BLOCKED_THRESHOLD_DEFAULT = 3;

/** 持久生命周期相位（dsh `goal/src/types.ts:45-50` 同构；账本重放重建） */
export type GoalPhase = "active" | "paused" | "blocked" | "complete";

/** 进程内易失点火位（dsh `GoalActivation` 同构；重启恒 disarmed，点火权归人类） */
export type GoalActivation = "armed" | "disarmed";

/** 变更发起方（落账审计；模型只在授权回合内可为，engine = 驱动器自动熔断） */
export type GoalActor = "user" | "model" | "engine";

/** 单事件操作词（dsh `GoalOperation` 同构：六快照 op + clear tombstone） */
export type GoalOp =
  | "create"
  | "edit"
  | "pause"
  | "resume"
  | "complete"
  | "block"
  | "clear";

/** CAS 身份（dsh `GoalRef` 同构）：每次持久变更 revision 严格 +1，过期 ref 拒 */
export interface GoalRef {
  goalId: string;
  revision: number;
}

/** blocked 的机读码 + 人读说明（dsh `GoalBlockReason` 同构）；
 *  code = "model-reported"（模型在授权回合内报阻）| "round-limit"（驱动器预算熔断） */
export interface GoalBlockReason {
  code: string;
  message: string;
}

/** 全量快照（每次非 clear 变更都写完整快照——dsh `GoalSnapshot` 同构；最新即状态） */
export interface GoalSnapshot extends GoalRef {
  phase: GoalPhase;
  text: string;
  maxRounds: number;
  /** 仅 phase=blocked 时在场 */
  blockedReason?: GoalBlockReason;
}

/** 服务视图 = 快照 + 折算轮数 + 进程内 activation */
export interface GoalView extends GoalSnapshot {
  /** 已进场续跑轮数（账本 goal-round user/message 折算；dsh `roundsStarted` 同构） */
  roundsStarted: number;
  activation: GoalActivation;
}

/** `goal/change` 事件 data（goal.md §6）。turn/step 可缺省——UI 端点操作（pause/resume/clear）
 *  可发生在回合之外（approval/revoked 同款先例）；伪造回合号会让投影 / fork 切点当真，宁缺勿假 */
export interface GoalChangeEventData {
  turn?: string;
  step?: number;
  op: GoalOp;
  /** 非 clear 变更必带（全量快照） */
  goal?: GoalSnapshot;
  /** 仅 clear：tombstone（revision = 被撤目标 +1）与撤除时刻（dsh fold.ts:141-153 同构） */
  cleared?: GoalRef;
  clearedAt?: number;
  roundsStarted: number;
  createdAt: number;
  updatedAt: number;
  /** 仅 complete：模型宣示的完成摘要 */
  summary?: string;
  by?: GoalActor;
}

/** `goal/reset` 事件 data（M-9 重建点，2026-12-14）：人类确认账本 goal 域损坏后追加；
 *  重放到它时丢弃此前 goal 域全部累积并解除停驻（append-only，旧账不删不修）。
 *  at = 重建时刻（审计），by = 发起方。 */
export interface GoalResetEventData {
  at: number;
  by?: GoalActor;
}

/** UI 活态摘要（SessionState.goal；键级整体替换，state.updated 推送——compactionBreaker 同款桥）。
 *  投影态非账本事实（P9-1）；durable 相位以账本为准。activation 必须在场——
 *  横幅据此区分「推进中 armed」与「待点火 disarmed」（重启后的样子） */
export interface GoalBanner {
  goalId: string;
  revision: number;
  phase: GoalPhase;
  text: string;
  roundsStarted: number;
  maxRounds: number;
  blockedReason?: GoalBlockReason;
  activation: GoalActivation;
}

/** 损坏占位（M-9，2026-12-14 评审批挂账回写）：goal 域 fold 重放/应用失败停驻后，
 *  SessionState.goal 改发此形状（替代 GoalBanner）；broken = 人读停驻原因。与 GoalBanner
 *  靠 broken 键区分。UI 显示损坏占位 + 「清除并重建」（reset）。 */
export interface GoalBrokenState {
  broken: string;
}

/** SessionState.goal 的值：正常 banner | 损坏占位（缺省 = 无目标 / 插件缺席） */
export type GoalState = GoalBanner | GoalBrokenState;

/** UI 目标编辑入参（v2.0，2026-12-15）：文本 / 轮次预算至少给一个；maxRounds 是人类
 *  UI 上调预算的通道（GoalService.edit 同一 patch 形状，工具面走 update_goal action=edit）。 */
export interface GoalEditPatch {
  text?: string;
  maxRounds?: number;
}

/** UI 目标动作回执（v2.0，goal.md §8）：失败带机读 code + 人读 error——GoalDock 面板内联
 *  展示（旧版 boolean 无错误详情）。code = GoalError.code 或 HTTP 形状码（GOAL_NOT_FOUND /
 *  GOAL_UNAVAILABLE / HTTP_<status> / NETWORK）。 */
export type GoalActionResult =
  | { ok: true }
  | { ok: false; code: string; error: string };

/** goal 服务槽拒绝（结构化 code 供端点 409 / 工具 isError 转换） */
export class GoalError extends Error {
  constructor(
    message: string,
    readonly code:
      | "GOAL_NOT_FOUND"
      | "GOAL_ALREADY_EXISTS"
      | "GOAL_STALE_REVISION"
      | "GOAL_INVALID_TRANSITION"
      | "GOAL_INVALID_INPUT"
      | "GOAL_APPEND_FAILED"
      | "GOAL_REPLAY_CORRUPT",
  ) {
    super(message);
    this.name = "GoalError";
  }
}

/** goal 服务槽（interfaces goal 段定稿）：server 端点唯一跨包消费者；驱动器与工具自用。
 *  变更方法异步——落账（session.append）是 I/O，校验错误与追加失败统一经 Promise 传递
 *  （工具转 isError 结果、端点转 409/500） */
export interface GoalService {
  /** 当前目标视图（含进程内 activation）；无目标 / 重放损坏 undefined */
  get(): GoalView | undefined;
  /** 损坏标记（M-9）：fold 停驻原因；健康 = null。损坏时 get() 仍 undefined——据此区分
   *  「无目标」与「损坏待重建」（SessionState.goal 占位 / 端点 / UI 的判据）。 */
  broken(): string | null;
  /** 损坏恢复缝（M-9）：仅 broken() 非空允许（否则 GOAL_INVALID_TRANSITION）；追加
   *  `goal/reset`（append-only）→ 清空 fold 并解除停驻，可再 create（旧账不删）。 */
  reset(by: GoalActor): Promise<void>;
  /** 立目标 → active + armed（落账 op=create）；已有非 complete 目标 → GOAL_ALREADY_EXISTS */
  create(input: { text: string; maxRounds?: number }, by: GoalActor): Promise<GoalView>;
  /** CAS 改文本/预算（不改相位与 activation）；预算上调的唯一通道 */
  edit(ref: GoalRef, patch: GoalEditPatch, by: GoalActor): Promise<GoalView>;
  /** active→paused + disarm */
  pause(ref: GoalRef, by: GoalActor): Promise<GoalView>;
  /** active(未武装)/paused/blocked→active + armed；预算耗尽 → GOAL_INVALID_TRANSITION */
  resume(ref: GoalRef, by: GoalActor): Promise<GoalView>;
  /** 非 complete→complete + disarm（带 summary） */
  complete(ref: GoalRef, summary: string, by: GoalActor): Promise<GoalView>;
  /** active→blocked + disarm（模型报阻 / 引擎熔断共用口） */
  block(ref: GoalRef, reason: GoalBlockReason, by: GoalActor): Promise<GoalView>;
  /** 终局 tombstone + disarm（账本留档；此后可再 create） */
  clear(ref: GoalRef, by: GoalActor): Promise<void>;
}

/** goal 插件可配（settings plugins."plugin-goal".options；goal.md §5） */
export interface GoalSettings {
  maxRounds?: number;
  blockedThreshold?: number;
}
