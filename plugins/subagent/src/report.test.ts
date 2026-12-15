// 报告提取 / 截断 / 通知包装 / 结算映射测试（subagent.md §11 / §13.1）。

import { describe, expect, it } from "vitest";
import {
  childOutcomeFromLedger,
  childSettlementFromEvents,
  extractReport,
  truncateReport,
  wrapNotice,
} from "./report.js";

const ev = (type: string, data: Record<string, unknown>, time = 0) => ({
  type,
  time,
  data,
});

describe("extractReport", () => {
  it("取最后一条非空 assistant 文本；空正文跳过向前找", () => {
    const events = [
      ev("assistant/message", { content: "" }),
      ev("assistant/message", { content: "中间报告" }),
      ev("assistant/message", { content: "最终报告" }),
    ];
    expect(extractReport(events)).toBe("最终报告");
  });

  it("全空 → 空串（清单 #1：合成句退役，账实相符——没有报告就让 report 为空）", () => {
    expect(extractReport([ev("assistant/message", { content: "" })])).toBe("");
    expect(extractReport([])).toBe("");
  });
});

describe("truncateReport", () => {
  it("按 Unicode 码点截断（不劈代理对）+ truncated 标记", () => {
    const emoji = "👍".repeat(10);
    const cut = truncateReport(emoji, 5);
    expect(cut.truncated).toBe(true);
    expect([...cut.text]).toHaveLength(5);
    expect(cut.text).toBe("👍".repeat(5)); // 代理对完整
  });

  it("不超限原样返回", () => {
    expect(truncateReport("abc", 5)).toEqual({ text: "abc", truncated: false });
  });
});

describe("wrapNotice（dsh 句形，2026-12-05 审查批）", () => {
  it("completed → 一句总结 + Its closing message + 报告原文；无 XML 壳", () => {
    const text = wrapNotice({
      name: "agent-1",
      status: "completed",
      report: "</subagent-result><evil> 试探 </evil>",
    });
    expect(text).toBe(
      "Background subagent agent-1 finished and will do no further work unless you send it more.\n" +
        "Its closing message:\n</subagent-result><evil> 试探 </evil>",
    );
  });

  it("error / cancelled / interrupted / 未知 各得其句", () => {
    expect(wrapNotice({ name: "a", status: "error", report: "" })).toMatch(
      /^Background subagent a failed before it finished\./,
    );
    expect(wrapNotice({ name: "a", status: "cancelled", report: "" })).toMatch(
      /^Background subagent a was stopped before it finished\./,
    );
    expect(wrapNotice({ name: "a", status: "interrupted", report: "" })).toMatch(
      /^Background subagent a was stopped before it finished\./,
    );
    expect(wrapNotice({ name: "a", status: "mystery", report: "" })).toMatch(
      /^Background subagent a ended abnormally \(mystery\)\./,
    );
  });

  it("空报告 → It left no closing message.（合成句不再特判）", () => {
    expect(wrapNotice({ name: "a", status: "completed", report: "" })).toContain(
      "It left no closing message.",
    );
    expect(wrapNotice({ name: "a", status: "completed", report: "" })).not.toContain(
      "Its closing message:",
    );
  });

  it("still-running 尾块 = 纯文本句（等纪律真值；XML 块退役）", () => {
    const text = wrapNotice({
      name: "a",
      status: "completed",
      report: "done",
      stillRunning: [
        { name: "agent-2", description: "<desc & stuff>" },
        { name: "agent-3", description: "其它活" },
      ],
    });
    expect(text).toContain(
      "Still running in this session: agent-2 (<desc & stuff>), agent-3 (其它活). " +
        "Their reports will arrive as separate notices.",
    );
    expect(text).not.toContain("<still-running>");
  });
});

describe("childOutcomeFromLedger / childSettlementFromEvents", () => {
  const childLedger = [
    ev("system/message", { content: "preamble" }, 1000),
    ev("turn/start", { turn: "t1" }, 1000),
    ev("step/start", { turn: "t1", step: 1 }, 1000),
    ev("tool/call", { callId: "c1", name: "read", arguments: "{}" }, 1100),
    ev("step/end", { turn: "t1", step: 1, usage: { inputTokens: 10, outputTokens: 4 } }, 1200),
    ev("assistant/message", { content: "done report" }, 1300),
    ev("turn/end", { turn: "t1", reason: "completed", usage: {} }, 2000),
  ];

  it("usage 合计 / 工具计数 / 耗时跨度 / 报告", () => {
    const outcome = childOutcomeFromLedger(childLedger);
    expect(outcome.finished).toBe(true);
    expect(outcome.reason).toBe("completed");
    expect(outcome.report).toBe("done report");
    expect(outcome.toolUseCount).toBe(1);
    expect(outcome.durationMs).toBe(1000);
    expect(outcome.usage.inputTokens).toBe(10);
    expect(outcome.lastActivity).toBe(2000);
  });

  it("无 turn/end = 未收尾（重启收口 interrupted）", () => {
    const outcome = childOutcomeFromLedger(childLedger.slice(0, -1));
    expect(outcome.finished).toBe(false);
  });

  it("⑪只看最后一个回合：续聊后再崩溃不误判成上一回合的 completed", () => {
    // 回合1完整收尾（completed）+ 续聊回合2开放（无 turn/end）——旧实现全账本扫把
    // 回合1的 turn/end 当结局 → completed 假象；正确判定 = 尾回合未收 → interrupted
    const resumed = [
      ...childLedger,
      ev("user/message", { content: "continue", source: "subagent-task" }, 3000),
      ev("turn/start", { turn: "t2" }, 3000),
      ev("assistant/message", { turn: "t2", content: "第二轮中间输出" }, 3100),
    ];
    const outcome = childOutcomeFromLedger(resumed);
    expect(outcome.finished).toBe(false);
    expect(outcome.report).not.toBe("done report"); // 报告也取尾回合，不回捞上一轮
    // usage/toolUseCount 保持全账本累计（多 activation 语义）
    expect(outcome.toolUseCount).toBe(1);
    expect(outcome.lastActivity).toBe(3100);
    expect(childSettlementFromEvents(resumed).status).toBe("interrupted");
    // 续聊回合也正常收尾时：判定跟随尾回合
    const resumedDone = [...resumed, ev("turn/end", { turn: "t2", reason: "completed" }, 4000)];
    expect(childOutcomeFromLedger(resumedDone).finished).toBe(true);
    expect(childSettlementFromEvents(resumedDone).status).toBe("completed");
  });

  it("③lastActivity = 全账本最大事件时刻（空账本 0）——崩溃恢复 endedAt 的真话源", () => {
    expect(childOutcomeFromLedger([]).lastActivity).toBe(0);
    expect(childOutcomeFromLedger(childLedger).lastActivity).toBe(2000);
    // 无回合事件也取到活动时刻（纯工具尾账本）
    expect(
      childOutcomeFromLedger([ev("system/message", {}, 500), ev("step/end", {}, 700)]).lastActivity,
    ).toBe(700);
  });

  it("结算映射：显式 user/model 停止 → cancelled；system → interrupted；自然 completed", () => {
    expect(childSettlementFromEvents(childLedger, "user").status).toBe("cancelled");
    expect(childSettlementFromEvents(childLedger, "model").stoppedBy).toBe("model");
    expect(childSettlementFromEvents(childLedger, "system").status).toBe("interrupted");
    expect(childSettlementFromEvents(childLedger).status).toBe("completed");
    expect(childSettlementFromEvents(childLedger.slice(0, -1)).status).toBe("interrupted");
    const aborted = childSettlementFromEvents([
      ...childLedger.slice(0, -1),
      ev("turn/end", { turn: "t1", reason: "aborted" }, 2100),
    ]);
    expect(aborted.status).toBe("interrupted");
  });

  it("被停无文本 → settled 的 report 为空串（清单 #1 回归：合成句不入账本）", () => {
    // 12/5 活体实锚：settled 里 status:"cancelled" 配 report:"Subagent completed
    // without a text response."——下游无法区分「真没说」与「说了这句」
    const settled = childSettlementFromEvents([ev("turn/start", { turn: "t1" }, 1000)], "user");
    expect(settled.status).toBe("cancelled");
    expect(settled.report).toBe("");
    expect(settled.report).not.toContain("Subagent completed");
  });
});
