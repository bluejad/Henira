// goal fold 单测（goal.md §10 判据 1）：生命周期迁移矩阵 + 非法迁移拒绝 + 轮次折算。
// 全量快照语义（dsh fold 同构）的严格校验面逐景钉死。

import type { GoalChangeEventData } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import {
  applyGoalChange,
  applyGoalRound,
  classifyGoalRound,
  emptyGoalFoldState,
  type GoalFoldState,
} from "./fold.js";

const BASE = 1_700_000_000_000;

function snapshot(
  overrides: Partial<NonNullable<GoalChangeEventData["goal"]>> = {},
): NonNullable<GoalChangeEventData["goal"]> {
  return {
    goalId: "g-1",
    revision: 1,
    phase: "active",
    text: "把 X 迁移完",
    maxRounds: 8,
    ...overrides,
  };
}

function createData(goalId = "g-1", maxRounds = 8): GoalChangeEventData {
  return {
    op: "create",
    goal: snapshot({ goalId, revision: 1, maxRounds }),
    roundsStarted: 0,
    createdAt: BASE,
    updatedAt: BASE,
    by: "user",
  };
}

function expectThrow(state: GoalFoldState, data: GoalChangeEventData, fragment: string): void {
  expect(() => applyGoalChange(state, data)).toThrowError(fragment);
}

function seededWithGoal(maxRounds = 8): GoalFoldState {
  const state = emptyGoalFoldState();
  applyGoalChange(state, createData("g-1", maxRounds));
  return state;
}

describe("goal fold 生命周期矩阵（合法序列）", () => {
  it("create → 轮折算 → pause → resume → 轮折算 → complete", () => {
    const state = seededWithGoal(8);
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 });
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 2 });
    expect(state.roundsStarted).toBe(2);
    applyGoalChange(state, {
      op: "pause",
      goal: snapshot({ revision: 2, phase: "paused" }),
      roundsStarted: 2,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expect(state.goal?.phase).toBe("paused");
    applyGoalChange(state, {
      op: "resume",
      goal: snapshot({ revision: 3, phase: "active" }),
      roundsStarted: 2,
      createdAt: BASE,
      updatedAt: BASE + 2,
      by: "user",
    });
    expect(state.goal?.phase).toBe("active");
    applyGoalChange(state, {
      op: "complete",
      goal: snapshot({ revision: 4, phase: "complete" }),
      roundsStarted: 2,
      createdAt: BASE,
      updatedAt: BASE + 3,
      summary: "迁移完成",
      by: "model",
    });
    expect(state.goal?.phase).toBe("complete");
    expect(state.lastRef).toEqual({ goalId: "g-1", revision: 4 });
  });

  it("blocked（含 reason）→ clear tombstone → 可再 create 新目标", () => {
    const state = seededWithGoal(8);
    applyGoalChange(state, {
      op: "block",
      goal: snapshot({
        revision: 2,
        phase: "blocked",
        blockedReason: { code: "round-limit", message: "上限" },
      }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "engine",
    });
    expect(state.goal?.blockedReason).toEqual({ code: "round-limit", message: "上限" });
    applyGoalChange(state, {
      op: "clear",
      cleared: { goalId: "g-1", revision: 3 },
      clearedAt: BASE + 2,
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expect(state.goal).toBeUndefined();
    expect(state.roundsStarted).toBe(0);
    expect(state.lastRef).toEqual({ goalId: "g-1", revision: 3 });
    applyGoalChange(state, createData("g-2"));
    expect(state.goal?.goalId).toBe("g-2");
  });

  it("edit 改 text/maxRounds 不改相位；已用 id 不可复用", () => {
    const state = seededWithGoal(8);
    applyGoalChange(state, {
      op: "edit",
      goal: snapshot({ revision: 2, text: "把 X 迁移完（含测试）", maxRounds: 16 }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expect(state.goal?.text).toBe("把 X 迁移完（含测试）");
    expect(state.goal?.maxRounds).toBe(16);
    expect(state.goal?.phase).toBe("active");
    // complete 后原 id 也不可复用（seenGoalIds 全史保留——dsh 同构）
    applyGoalChange(state, {
      op: "complete",
      goal: snapshot({
        revision: 3,
        phase: "complete",
        text: "把 X 迁移完（含测试）",
        maxRounds: 16,
      }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 2,
      summary: "done",
      by: "model",
    });
    expectThrow(state, createData("g-1"), "already been used");
    applyGoalChange(state, createData("g-3"));
    expect(state.goal?.goalId).toBe("g-3");
  });

  it("blocked 中 edit 保留同一 blockedReason；改 blockedReason 拒（dsh fold.ts:217-221）", () => {
    const state = seededWithGoal(2);
    const reason = { code: "round-limit", message: "上限" };
    applyGoalChange(state, {
      op: "block",
      goal: snapshot({ revision: 2, phase: "blocked", maxRounds: 2, blockedReason: reason }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "engine",
    });
    // 预算耗尽后上调 maxRounds：phase 仍 blocked、blockedReason 原样保留 → 合法
    applyGoalChange(state, {
      op: "edit",
      goal: snapshot({ revision: 3, phase: "blocked", maxRounds: 8, blockedReason: reason }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 2,
      by: "user",
    });
    expect(state.goal).toMatchObject({
      phase: "blocked",
      maxRounds: 8,
      blockedReason: { code: "round-limit", message: "上限" },
    });
    // 错误快照不得借 edit 静默改写阻塞原因
    expectThrow(
      state,
      {
        op: "edit",
        goal: snapshot({
          revision: 4,
          phase: "blocked",
          maxRounds: 16,
          blockedReason: { code: "other", message: "改写" },
        }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE + 3,
        by: "user",
      },
      "goal edit cannot change blockedReason",
    );
  });
});

describe("goal fold 非法迁移（逐景拒绝）", () => {
  it("pause 仅 active→paused；blocked/paused 不可 pause", () => {
    const state = seededWithGoal();
    applyGoalChange(state, {
      op: "pause",
      goal: snapshot({ revision: 2, phase: "paused" }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expectThrow(
      state,
      {
        op: "pause",
        goal: snapshot({ revision: 3, phase: "paused" }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE + 2,
        by: "user",
      },
      "invalid phase transition",
    );
  });

  it("resume 超预算拒（须先 edit 上调）", () => {
    const state = seededWithGoal(2);
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 });
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 2 });
    applyGoalChange(state, {
      op: "pause",
      goal: snapshot({ revision: 2, phase: "paused", maxRounds: 2 }),
      roundsStarted: 2,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expectThrow(
      state,
      {
        op: "resume",
        goal: snapshot({ revision: 3, phase: "active", maxRounds: 2 }),
        roundsStarted: 2,
        createdAt: BASE,
        updatedAt: BASE + 2,
        by: "user",
      },
      "remaining round budget",
    );
  });

  it("非 edit 变更不得改定义；revision 必须 +1；updatedAt 不得倒退", () => {
    const state = seededWithGoal();
    expectThrow(
      state,
      {
        op: "pause",
        goal: snapshot({ revision: 2, phase: "paused", maxRounds: 99 }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE + 1,
        by: "user",
      },
      "cannot change text or maxRounds",
    );
    expectThrow(
      state,
      {
        op: "pause",
        goal: snapshot({ revision: 5, phase: "paused" }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE + 1,
        by: "user",
      },
      "advance the current goal by one revision",
    );
    expectThrow(
      state,
      {
        op: "pause",
        goal: snapshot({ revision: 2, phase: "paused" }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE - 1,
        by: "user",
      },
      "does not preserve the timestamps",
    );
  });

  it("create 要求 revision 1 + 零轮 + 非重复；无当前目标时一切变更拒", () => {
    const empty = emptyGoalFoldState();
    expectThrow(empty, { ...createData(), goal: snapshot({ revision: 2 }) }, "revision-one");
    expectThrow(
      empty,
      {
        op: "pause",
        goal: snapshot({ revision: 2, phase: "paused" }),
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE,
        by: "user",
      },
      "requires a current goal",
    );
    expectThrow(
      empty,
      {
        op: "clear",
        cleared: { goalId: "g-1", revision: 2 },
        clearedAt: BASE,
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE,
        by: "user",
      },
      "requires a current goal",
    );
  });

  it("clear tombstone revision 必须 +1、clearedAt 不得早于 updatedAt", () => {
    const state = seededWithGoal();
    expectThrow(
      state,
      {
        op: "clear",
        cleared: { goalId: "g-1", revision: 1 },
        clearedAt: BASE + 1,
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE,
        by: "user",
      },
      "advance the current goal by one revision",
    );
    expectThrow(
      state,
      {
        op: "clear",
        cleared: { goalId: "g-1", revision: 2 },
        clearedAt: BASE - 1,
        roundsStarted: 0,
        createdAt: BASE,
        updatedAt: BASE,
        by: "user",
      },
      "cannot precede the current goal update",
    );
  });
});

describe("goal round 折算（dsh fold.ts:315-334 同构严格性）", () => {
  it("round 必须 = 折算值 + 1；goalId 必须匹配；超预算拒；非 goal-round 来源透明跳过", () => {
    const state = seededWithGoal(2);
    expect(() =>
      applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 2 }),
    ).toThrowError("not the next admitted round");
    expect(() =>
      applyGoalRound(state, { source: "goal-round", goalId: "g-9", round: 1 }),
    ).toThrowError("not the next admitted round");
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 });
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 2 });
    expect(state.roundsStarted).toBe(2);
    expect(() =>
      applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 3 }),
    ).toThrowError("not the next admitted round");
    // 非 goal-round 来源不动折叠态
    applyGoalRound(state, { source: "send" });
    expect(state.roundsStarted).toBe(2);
    // 相位非 active 拒
    applyGoalChange(state, {
      op: "pause",
      goal: snapshot({ revision: 2, phase: "paused", maxRounds: 2 }),
      roundsStarted: 2,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expect(() =>
      applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 3 }),
    ).toThrowError("not the next admitted round");
  });
});

describe("goal round 进场分类（评审批 I-5②：过期 ≠ 损坏）", () => {
  it("admit：active + goalId 匹配 + 轮号接续 + 未超预算", () => {
    const state = seededWithGoal(8);
    expect(classifyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 })).toBe(
      "admit",
    );
  });

  it("stale：目标已撤 / 换代 / 非 active（pause·block·complete 后在飞轮落地）/ 超预算——良性不折算", () => {
    // 已撤
    const cleared = seededWithGoal(8);
    applyGoalChange(cleared, {
      op: "clear",
      cleared: { goalId: "g-1", revision: 2 },
      clearedAt: BASE + 1,
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE,
      by: "user",
    });
    expect(classifyGoalRound(cleared, { source: "goal-round", goalId: "g-1", round: 1 })).toBe(
      "stale",
    );
    // 换代
    const other = seededWithGoal(8);
    expect(classifyGoalRound(other, { source: "goal-round", goalId: "g-9", round: 1 })).toBe(
      "stale",
    );
    // 非 active（pause 后在飞轮才落地——v1.4 前此景置 foldBroken 永久停驻）
    const paused = seededWithGoal(8);
    applyGoalChange(paused, {
      op: "pause",
      goal: snapshot({ revision: 2, phase: "paused" }),
      roundsStarted: 0,
      createdAt: BASE,
      updatedAt: BASE + 1,
      by: "user",
    });
    expect(classifyGoalRound(paused, { source: "goal-round", goalId: "g-1", round: 1 })).toBe(
      "stale",
    );
    // 超预算
    const tight = seededWithGoal(1);
    expect(classifyGoalRound(tight, { source: "goal-round", goalId: "g-1", round: 2 })).toBe(
      "stale",
    );
    // 非 goal-round 来源
    expect(classifyGoalRound(seededWithGoal(8), { source: "send" })).toBe("stale");
  });

  it("corrupt：同目标 active 但轮号不接续（丢轮 / 重复轮）——真账本损坏", () => {
    const state = seededWithGoal(8);
    applyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 });
    // 重复轮（round 1 再来）
    expect(classifyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 1 })).toBe(
      "corrupt",
    );
    // 跳轮（round 3 应为 2）
    expect(classifyGoalRound(state, { source: "goal-round", goalId: "g-1", round: 3 })).toBe(
      "corrupt",
    );
  });
});
