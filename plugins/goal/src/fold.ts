// goal 纯重放 fold（goal.md §6 / dsh goal/src/fold.ts 同构）：持久态 = `goal/change`
// 单事件全量快照重放 + `user/message{source:"goal-round"}` 轮次折算。严格校验全套进口
// （dsh fold.ts:187-308）：revision 严格 +1、非 edit 变更不得改定义、计数与时间戳单调、
// 相位迁移合法性。错账不抛穿调用方——由插件层 try/catch 告警停驻（账本损坏不崩会话）。

import type { GoalChangeEventData, GoalOp, GoalRef, GoalSnapshot } from "@henira/protocol";

/** fold 累积态（插件私有；缓存即「最新快照 + 折算轮数」） */
export interface GoalFoldState {
  goal: GoalSnapshot | undefined;
  roundsStarted: number;
  createdAt: number | undefined;
  updatedAt: number | undefined;
  /** 会话内已用过的目标 id（create 拒同 id 复用——dsh seenGoalIds 同构） */
  seenGoalIds: Set<string>;
  /** 最后一次持久变更的 ref（clear tombstone 记在 lastRef，当前态记在 goal） */
  lastRef: GoalRef | undefined;
}

export function emptyGoalFoldState(): GoalFoldState {
  return {
    goal: undefined,
    roundsStarted: 0,
    createdAt: undefined,
    updatedAt: undefined,
    seenGoalIds: new Set<string>(),
    lastRef: undefined,
  };
}

function changeRef(data: GoalChangeEventData): GoalRef {
  return data.op === "clear"
    ? (data.cleared as GoalRef)
    : {
        goalId: (data.goal as GoalSnapshot).goalId,
        revision: (data.goal as GoalSnapshot).revision,
      };
}

/** 非编辑变更不得改目标定义（dsh requireSameDefinition 同构 fold.ts:188-192） */
function requireSameDefinition(current: GoalSnapshot, next: GoalSnapshot, op: GoalOp): void {
  if (next.text !== current.text || next.maxRounds !== current.maxRounds) {
    throw new Error(`goal ${op} cannot change text or maxRounds`);
  }
}

/** revision 必须严格 +1（dsh requireNextRevision 同构 fold.ts:195-199） */
function requireNextRevision(current: GoalSnapshot, next: GoalRef, op: GoalOp): void {
  if (next.goalId !== current.goalId || next.revision !== current.revision + 1) {
    throw new Error(`goal ${op} must advance the current goal by one revision`);
  }
}

/** 相位迁移合法性（dsh validateSnapshotTransition 同构 fold.ts:202-255，本仓无 edit 外的
 *  定义变更面：edit 改 text/maxRounds 不改相位） */
function validateTransition(
  state: GoalFoldState,
  data: GoalChangeEventData,
  current: GoalSnapshot,
): void {
  const next = data.goal as GoalSnapshot;
  requireNextRevision(current, next, data.op);
  if (state.updatedAt === undefined) throw new Error("current goal fold lacks updatedAt");
  if (data.createdAt !== state.createdAt || data.updatedAt < state.updatedAt) {
    throw new Error(`goal ${data.op} does not preserve the timestamps`);
  }
  if (data.op === "edit") {
    requireSameDefinition(
      current,
      { ...next, text: current.text, maxRounds: current.maxRounds },
      data.op,
    );
    if (next.phase !== current.phase) throw new Error("goal edit cannot change phase");
    // dsh fold.ts:217-221：edit 不得改 blockedReason（blocked 中 edit 必须保留同一原因）
    if (JSON.stringify(next.blockedReason) !== JSON.stringify(current.blockedReason)) {
      throw new Error("goal edit cannot change blockedReason");
    }
    return;
  }
  requireSameDefinition(current, next, data.op);
  if (data.roundsStarted !== state.roundsStarted) {
    throw new Error(`goal ${data.op} does not preserve the round count`);
  }
  switch (data.op) {
    case "pause":
      if (current.phase !== "active" || next.phase !== "paused") {
        throw new Error("goal pause has an invalid phase transition");
      }
      return;
    case "resume":
      if (!["active", "paused", "blocked"].includes(current.phase) || next.phase !== "active") {
        throw new Error("goal resume has an invalid phase transition");
      }
      if (state.roundsStarted >= next.maxRounds) {
        throw new Error("goal resume requires remaining round budget");
      }
      return;
    case "complete":
      if (current.phase === "complete" || next.phase !== "complete") {
        throw new Error("goal complete has an invalid phase transition");
      }
      return;
    case "block":
      if (current.phase !== "active" || next.phase !== "blocked") {
        throw new Error("goal block has an invalid phase transition");
      }
      return;
    /* create 由 applyGoalChange 的专属分支处理；穷尽性保留 */
    case "create":
      throw new Error("goal create cannot be validated as a transition");
    case "clear":
      throw new Error("goal clear cannot be validated as a snapshot transition");
    default:
      data.op satisfies never;
      throw new Error("unknown goal op");
  }
}

/** 应用一条 goal/change（账本 seq 顺序；非法迁移抛错——调用方决定告警策略） */
export function applyGoalChange(state: GoalFoldState, data: GoalChangeEventData): void {
  if (data.op === "clear") {
    const current = state.goal;
    if (current === undefined) throw new Error("goal clear requires a current goal");
    const cleared = data.cleared;
    if (cleared === undefined || data.clearedAt === undefined) {
      throw new Error("goal clear requires cleared and clearedAt");
    }
    requireNextRevision(current, cleared, "clear");
    if (state.updatedAt === undefined) throw new Error("current goal fold lacks updatedAt");
    if (data.clearedAt < state.updatedAt) {
      throw new Error("goal clear timestamp cannot precede the current goal update");
    }
    state.lastRef = cleared;
    state.goal = undefined;
    state.roundsStarted = 0;
    state.createdAt = undefined;
    state.updatedAt = undefined;
    return;
  }
  const goal = data.goal;
  if (goal === undefined) throw new Error("goal change requires a snapshot");
  if (data.op === "create") {
    if (goal.revision !== 1 || goal.phase !== "active" || data.roundsStarted !== 0) {
      throw new Error("goal create requires a fresh active revision-one goal with zero rounds");
    }
    if (state.goal !== undefined && state.goal.phase !== "complete") {
      throw new Error(
        `goal "${state.goal.goalId}" already exists with phase "${state.goal.phase}"`,
      );
    }
    if (state.seenGoalIds.has(goal.goalId)) {
      throw new Error(`goal id "${goal.goalId}" has already been used in this session`);
    }
    state.seenGoalIds.add(goal.goalId);
  } else {
    const current = state.goal;
    if (current === undefined) throw new Error(`goal ${data.op} requires a current goal`);
    validateTransition(state, data, current);
  }
  state.goal = goal;
  state.roundsStarted = data.roundsStarted;
  state.createdAt = data.createdAt;
  state.updatedAt = data.updatedAt;
  state.lastRef = changeRef(data);
}

/** goal-round 进场分类（评审批 I-5②）：live 与重放共用同一判定，账实一致。
 *  - `admit`：当前 active 目标、goalId 匹配、轮号接续（= 折算值 + 1）且未超预算 → 折算；
 *  - `stale`：**过期轮**——目标已撤 / 换代 / 非 active（pause·block·complete 后在飞轮
 *    才进场）/ 超预算。良性：不折算、不停驻（否则「pause 后在飞轮落地」= 账本永久损坏，
 *    而语义上只是这一轮不该计数）；
 *  - `corrupt`：同目标 active 但轮号不接续（丢轮 / 重复轮）——真账本损坏，停驻。 */
export function classifyGoalRound(
  state: GoalFoldState,
  message: { source?: string; goalId?: string; round?: number },
): "admit" | "stale" | "corrupt" {
  if (message.source !== "goal-round") return "stale";
  const current = state.goal;
  if (current === undefined || message.goalId !== current.goalId) return "stale";
  if (current.phase !== "active") return "stale";
  const round = message.round as number;
  if (round > current.maxRounds) return "stale";
  return round === state.roundsStarted + 1 ? "admit" : "corrupt";
}

/** 应用一条 goal-round 轮折算（dsh fold.ts:315-334 同构）：round 必须 = 折算值 + 1、
 *  goalId 必须匹配当前 active 目标、不超预算——错序 = 账本损坏，抛错停驻。
 *  调用方先经 classifyGoalRound 分类：stale 不调本函数（不折算也不停驻）。 */
export function applyGoalRound(
  state: GoalFoldState,
  message: { source?: string; goalId?: string; round?: number },
): void {
  if (message.source !== "goal-round") return;
  const current = state.goal;
  if (
    current === undefined ||
    current.phase !== "active" ||
    message.goalId !== current.goalId ||
    message.round !== state.roundsStarted + 1 ||
    (message.round as number) > current.maxRounds
  ) {
    throw new Error("goal round is not the next admitted round of the active goal");
  }
  state.roundsStarted = message.round as number;
}
