// 子代理投影测试（M5 批 1，subagent.md §13.1）：start 出卡（upsert 翻转不重复）/
// settled 收口 + NoticeRow（rowId=settleId 派生 → 重放幂等）/ user/message
// source=subagent-settled 不投影 UserRow。

import { describe, expect, it } from "vitest";
import type { SessionEvent } from "./envelope.js";
import { Projection, rebuildProjection } from "./projection.js";

let seq = 0;
const event = (type: string, data: Record<string, unknown>): SessionEvent => {
  seq += 1;
  return { type, seq, time: 1700000000000 + seq, data };
};

const START = {
  turn: "t1",
  step: 1,
  name: "agent-1",
  childSessionId: "uuid-1",
  agent: "explore",
  model: "mock/m",
  description: "scout the code",
  callId: "call-1",
  depth: 1,
  status: "running",
};

describe("Projection subagent rows（M5 批 1）", () => {
  it("subagent/start 出卡；第二条 start（queued→running）原位翻转不重复", () => {
    const p = new Projection();
    p.ingest(event("subagent/start", { ...START, status: "queued" }));
    p.ingest(event("subagent/start", { ...START, status: "running" }));
    const cards = p.rows.filter((row) => row.kind === "subagent");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      rowId: "s:t1:call-1",
      status: "running",
      name: "agent-1",
      agent: "explore",
      childSessionId: "uuid-1",
    });
  });

  it("subagent/settled 收口卡片 + 通知行恰好一行（含报告与 usage）", () => {
    const p = new Projection();
    p.ingest(event("subagent/start", START));
    const deltas = p.ingest(
      event("subagent/settled", {
        turn: "t1",
        step: 1,
        settleId: "uuid-1#1",
        name: "agent-1",
        childSessionId: "uuid-1",
        runId: "uuid-1",
        agent: "explore",
        callId: "call-1",
        status: "completed",
        report: "all findings here",
        usage: { inputTokens: 10, outputTokens: 4 },
        toolUseCount: 3,
        durationMs: 1200,
      }),
    );
    const card = p.rows.find((row) => row.kind === "subagent");
    expect(card).toMatchObject({
      status: "completed",
      report: "all findings here",
      durationMs: 1200,
    });
    const notices = p.rows.filter((row) => row.kind === "notice");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      rowId: "n:uuid-1#1",
      settleId: "uuid-1#1",
      text: "all findings here",
      source: "subagent-settled",
    });
    // 增量帧语义：卡片收口 = upserted、通知 = appended
    const ops = deltas.map((delta) => delta.op);
    expect(ops).toContain("row.upserted");
    expect(ops).toContain("row.appended");
  });

  it("同一条 settled 重放（恢复重建）不长出第二行通知（rowId=settleId 幂等）", () => {
    const settled = event("subagent/settled", {
      turn: "t1",
      step: 1,
      settleId: "uuid-1#1",
      name: "agent-1",
      childSessionId: "uuid-1",
      runId: "uuid-1",
      agent: "explore",
      callId: "call-1",
      status: "completed",
      report: "r",
      toolUseCount: 0,
      durationMs: 0,
    });
    const p = new Projection();
    p.ingest(event("subagent/start", START));
    p.ingest(settled);
    p.ingest(settled); // 恢复重放同一条
    expect(p.rows.filter((row) => row.kind === "notice")).toHaveLength(1);
  });

  it("孤儿 settled（无 start 配对）兜底出卡 + 通知（结算事实不丢）", () => {
    const p = new Projection();
    p.ingest(
      event("subagent/settled", {
        turn: "t1",
        step: 1,
        settleId: "u2#1",
        name: "ghost",
        childSessionId: "u2",
        runId: "u2",
        agent: "explore",
        callId: "call-9",
        status: "interrupted",
        stoppedBy: "system",
        report: "",
        toolUseCount: 0,
        durationMs: 0,
      }),
    );
    expect(p.rows.filter((row) => row.kind === "subagent")).toHaveLength(1);
    expect(p.rows.filter((row) => row.kind === "notice")).toHaveLength(1);
  });

  it("user/message source=subagent-settled 不投影 UserRow（compaction 跳过先例同款）", () => {
    const p = new Projection();
    p.ingest(
      event("user/message", {
        turn: "t1",
        step: 0,
        content: "<subagent-result name=&quot;a&quot;>…</subagent-result>",
        source: "subagent-settled",
        queueId: "notice:u1#1",
      }),
    );
    expect(p.rows.filter((row) => row.kind === "user")).toHaveLength(0);
    // 普通用户消息照常出气泡
    p.ingest(event("user/message", { turn: "t1", step: 0, content: "hello", source: "send" }));
    expect(p.rows.filter((row) => row.kind === "user")).toHaveLength(1);
  });
});

describe("子代理行悬挂收口（2026-12-04 三本账对齐批）", () => {
  it("running/queued → 已中断（stoppedBy system）；settled 行不动（rebuild 集成）", () => {
    const p = rebuildProjection([
      event("subagent/start", { ...START, callId: "call-1", childSessionId: "run-1" }),
      event("subagent/start", {
        ...START,
        callId: "call-2",
        childSessionId: "run-2",
        status: "queued",
      }),
      event("subagent/start", { ...START, callId: "call-3", childSessionId: "run-3" }),
      event("subagent/settled", {
        turn: "t1",
        step: 1,
        settleId: "run-3#1",
        name: "agent-1",
        childSessionId: "run-3",
        runId: "run-3",
        agent: "explore",
        callId: "call-3",
        status: "completed",
        report: "",
        usage: { inputTokens: 1, outputTokens: 1 },
        toolUseCount: 0,
        durationMs: 1,
      }),
    ]);
    const subs = p.rows.filter((row) => row.kind === "subagent") as Array<{
      status: string;
      stoppedBy?: string;
    }>;
    expect(subs.map((row) => row.status)).toEqual(["interrupted", "interrupted", "completed"]);
    expect(subs[0]?.stoppedBy).toBe("system");
    expect(subs[2]?.stoppedBy).toBeUndefined();
  });

  it("直接调用返回 row.upserted delta；二次调用零新增（幂等）", () => {
    const p = new Projection();
    p.ingest(event("subagent/start", START));
    const deltas = p.finalizeHangingSubagents();
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({ op: "row.upserted" });
    const upserted = (deltas[0] as { row: { status: string; stoppedBy?: string } }).row;
    expect(upserted.status).toBe("interrupted");
    expect(upserted.stoppedBy).toBe("system");
    expect(p.finalizeHangingSubagents()).toHaveLength(0);
  });
});
