// goal 事件校验器直测（评审批 I-6①）：goal/change 的 op↔字段交叉校验与 user/message
// 的 goal-round 对账键配套校验——此前仅靠「store 通用测试」间接触达，交叉分支零覆盖。
// validators.ts 导入即注册（SessionEventRegistry），经 validatorFor 取 schema 解析。

import { validatorFor } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import "./validators.js";

const goalChange = validatorFor("goal/change");
const goalReset = validatorFor("goal/reset");
const userMessage = validatorFor("user/message");

const base = {
  roundsStarted: 0,
  createdAt: 1,
  updatedAt: 1,
  by: "user",
};

const snapshot = {
  goalId: "g-1",
  revision: 1,
  phase: "active",
  text: "迁移",
  maxRounds: 8,
};

function parseGoalChange(data: Record<string, unknown>): { ok: boolean } {
  return { ok: goalChange?.safeParse(data).success === true };
}

describe("goal/change 校验器（op↔字段交叉，评审批 I-6①）", () => {
  it("合法 create / pause / clear 通过", () => {
    expect(parseGoalChange({ ...base, op: "create", goal: snapshot })).toEqual({ ok: true });
    expect(
      parseGoalChange({
        ...base,
        op: "pause",
        goal: { ...snapshot, revision: 2, phase: "paused" },
      }),
    ).toEqual({ ok: true });
    expect(
      parseGoalChange({
        ...base,
        roundsStarted: 3,
        op: "clear",
        cleared: { goalId: "g-1", revision: 3 },
        clearedAt: 9,
      }),
    ).toEqual({ ok: true });
  });

  it("clear 带 goal 拒；clear 缺 cleared/clearedAt 拒", () => {
    expect(parseGoalChange({ ...base, op: "clear", goal: snapshot }).ok).toBe(false);
    expect(parseGoalChange({ ...base, roundsStarted: 1, op: "clear" }).ok).toBe(false);
    expect(
      parseGoalChange({
        ...base,
        roundsStarted: 1,
        op: "clear",
        cleared: { goalId: "g-1", revision: 2 },
      }).ok,
    ).toBe(false);
  });

  it("block 必带 blockedReason；blocked 相位快照必带；blocked 中 edit 保留 blockedReason 合法", () => {
    expect(parseGoalChange({ ...base, op: "block", goal: { ...snapshot, revision: 2 } }).ok).toBe(
      false,
    );
    expect(
      parseGoalChange({
        ...base,
        op: "block",
        goal: {
          ...snapshot,
          revision: 2,
          phase: "blocked",
          blockedReason: { code: "round-limit", message: "limit" },
        },
      }).ok,
    ).toBe(true);
    expect(
      parseGoalChange({
        ...base,
        op: "pause",
        goal: {
          ...snapshot,
          revision: 2,
          phase: "paused",
          blockedReason: { code: "x", message: "y" },
        },
      }).ok,
    ).toBe(false);
    const blocked = {
      ...snapshot,
      revision: 2,
      phase: "blocked" as const,
      blockedReason: { code: "round-limit", message: "limit" },
    };
    // v2.1 评审 P1：预算耗尽 blocked 后必须能 edit 上调 maxRounds（快照保留 blockedReason，
    // 相位仍是 blocked）——dsh fold.ts:217-221 edit 要求 phase/blockedReason 与当前一致。
    expect(
      parseGoalChange({ ...base, op: "edit", goal: { ...blocked, revision: 3, maxRounds: 8 } }).ok,
    ).toBe(true);
    expect(
      parseGoalChange({ ...base, op: "edit", goal: { ...snapshot, revision: 3, phase: "blocked" } })
        .ok,
    ).toBe(false);
    expect(
      parseGoalChange({
        ...base,
        op: "edit",
        goal: { ...snapshot, revision: 3, blockedReason: { code: "x", message: "y" } },
      }).ok,
    ).toBe(false);
  });

  it("complete 必带 summary；create 必须 revision 1 + 零轮；updatedAt ≥ createdAt", () => {
    expect(
      parseGoalChange({
        ...base,
        op: "complete",
        goal: { ...snapshot, revision: 2, phase: "complete" },
      }).ok,
    ).toBe(false);
    expect(
      parseGoalChange({
        ...base,
        op: "create",
        goal: { ...snapshot, revision: 2 },
        roundsStarted: 1,
      }).ok,
    ).toBe(false);
    expect(
      parseGoalChange({ ...base, createdAt: 9, updatedAt: 1, op: "create", goal: snapshot }).ok,
    ).toBe(false);
  });

  it("非 clear 变更缺 goal 快照拒；cleared 字段只许 clear 带", () => {
    expect(parseGoalChange({ ...base, op: "pause" }).ok).toBe(false);
    expect(
      parseGoalChange({
        ...base,
        op: "pause",
        goal: { ...snapshot, revision: 2, phase: "paused" },
        cleared: { goalId: "g-1", revision: 3 },
        clearedAt: 4,
      }).ok,
    ).toBe(false);
  });
});

describe("user/message goal-round 对账键校验（评审批 I-6①）", () => {
  const row = {
    turn: "t-1",
    step: 0,
    content: "<goal_round> round 1",
    source: "goal-round",
  };

  it("goal-round 缺 goalId/round 拒；非 goal-round 带键拒", () => {
    expect(userMessage?.safeParse(row).success).toBe(false);
    expect(
      userMessage?.safeParse({ ...row, source: "send", goalId: "g-1", round: 1 }).success,
    ).toBe(false);
  });

  it("合法 goal-round（键齐全）通过", () => {
    expect(userMessage?.safeParse({ ...row, goalId: "g-1", round: 1 }).success).toBe(true);
  });
});

describe("goal/reset 校验器（M-9 重建点）", () => {
  it("合法 { at, by? } 通过；缺 at / at 负数 / by 非法枚举拒", () => {
    expect(goalReset?.safeParse({ at: 1 }).success).toBe(true);
    expect(goalReset?.safeParse({ at: 1, by: "user" }).success).toBe(true);
    expect(goalReset?.safeParse({}).success).toBe(false);
    expect(goalReset?.safeParse({ at: -1 }).success).toBe(false);
    expect(goalReset?.safeParse({ at: 1, by: "nobody" }).success).toBe(false);
  });
});
