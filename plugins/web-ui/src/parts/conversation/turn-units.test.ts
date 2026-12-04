// 轮分堆单测（2026-12-03 修订）：全场归堆——晚到旧行并回原轮不切碎（相邻归堆切出同
// key 多块，虚拟滚动 key 撞车 = 叠影/闪烁/空白的根因）；无轮号行自成一块。
import type { Row } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { buildTurnUnits } from "./turn-units.js";

let seq = 0;

function nextId(prefix: string): { rowId: string; rowSeq: number } {
  seq += 1;
  return { rowId: `${prefix}:${seq}`, rowSeq: seq };
}

function user(value: string, turn: string): Row {
  return { kind: "user", ...nextId("u"), turn, text: value, source: "send" };
}

function text(value: string, turn: string): Row {
  return { kind: "assistant", ...nextId("a"), turn, step: 1, text: value, streaming: false };
}

function settledNotice(turn: string): Row {
  return {
    kind: "notice",
    ...nextId("n"),
    turn,
    step: 1,
    source: "subagent-settled",
    name: "agent-1",
    childSessionId: "child-1",
    status: "completed",
    text: "报告",
    settleId: `settle:${seq}`,
  };
}

function stallNotice(): Row {
  return {
    kind: "notice",
    ...nextId("n"),
    source: "subagent-stall",
    name: "agent-1",
    childSessionId: "child-1",
    status: "running",
    text: "没动静",
    settleId: `settle:${seq}`,
  };
}

describe("buildTurnUnits", () => {
  it("晚到的旧行并回原轮：一轮一块、key 不重复", () => {
    // 真实时序：结算通知（带派发轮号 t-a）在新一轮 t-b 开始后才落到流尾
    const rows = [
      user("派个活", "t-a"),
      text("派好了", "t-a"),
      user("下一问", "t-b"),
      text("答", "t-b"),
      settledNotice("t-a"),
    ];
    const units = buildTurnUnits(rows);
    expect(units.map((unit) => unit.key)).toEqual(["t-a", "t-b"]);
    expect(units[0]?.rows).toHaveLength(3); // 通知回到第一轮块尾
    expect(units[0]?.rows[2]).toBe(rows[4]);
    expect(units[1]?.rows).toHaveLength(2);
  });

  it("相邻同轮归堆不变（回归哨兵）", () => {
    const units = buildTurnUnits([
      user("一", "t-a"),
      text("答", "t-a"),
      user("二", "t-b"),
      text("答", "t-b"),
    ]);
    expect(units.map((unit) => unit.key)).toEqual(["t-a", "t-b"]);
  });

  it("无轮号行（stall 提醒 / 致命错误）自成一块：key=行 id，留在到达位置", () => {
    const rows = [user("问", "t-a"), text("答", "t-a"), stallNotice()];
    const units = buildTurnUnits(rows);
    expect(units.map((unit) => unit.key)).toEqual(["t-a", `e:${rows[2]?.rowId}`]);
    expect(units[1]?.turn).toBeUndefined();
  });
});
