// R179：过程分组纯函数单测——「思考也算一项」、未知/MCP 边界、修改去重与路径未知。
// 这些规则是 R178 的核心修正，组件测试不直接触达，单独锁住。
import type { Row } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { buildProcessItems, buildTurnLayout } from "./turn-items.js";

let seq = 0;

function nextId(prefix: string): { rowId: string; rowSeq: number } {
  seq += 1;
  return { rowId: `${prefix}:${seq}`, rowSeq: seq };
}

function thinking(reasoning = "先想想"): Row {
  return {
    kind: "assistant",
    ...nextId("think"),
    turn: "t-1",
    step: 1,
    text: "",
    streaming: false,
    reasoning,
  };
}

function text(value: string): Row {
  return {
    kind: "assistant",
    ...nextId("a"),
    turn: "t-1",
    step: 1,
    text: value,
    streaming: false,
  };
}

function tool(name: string, input: Record<string, unknown> = {}): Row {
  return {
    kind: "tool",
    ...nextId("tool"),
    turn: "t-1",
    step: 1,
    callId: `c${seq}`,
    name,
    status: "done",
    input: JSON.stringify(input),
    output: { content: "", isError: false, durationMs: 1 },
  };
}

function user(value: string): Row {
  return { kind: "user", ...nextId("u"), turn: "t-1", text: value, source: "send" };
}

function subagentRow(): Row {
  return {
    kind: "subagent",
    ...nextId("s"),
    turn: "t-1",
    step: 1,
    callId: "call-1",
    name: "agent-1",
    agent: "general-purpose",
    description: "续聊探针",
    childSessionId: "child-1",
    status: "running",
  };
}

/** 派发工具行（十二修测试用）：subagent 派发调用的投影形状 */
function dispatchToolRow(callId: string): Row {
  return {
    kind: "tool",
    ...nextId("tool"),
    turn: "t-1",
    step: 1,
    callId,
    name: "subagent",
    status: "done",
    input: JSON.stringify({
      name: "agent-1",
      description: "续聊探针",
      agent: "general-purpose",
      prompt: "查一下",
    }),
    output: { content: "", isError: false, durationMs: 1 },
  };
}

function noticeRow(source: "subagent-settled" | "subagent-stall"): Row {
  return {
    kind: "notice",
    ...nextId("n"),
    turn: "t-1",
    step: 1,
    source,
    name: "agent-1",
    childSessionId: "child-1",
    status: "completed",
    text: "报告全文",
    settleId: "child-1#1",
  };
}

describe("buildProcessItems（过程分组）", () => {
  it("思考 + 单工具 = 两项成组（思考也算一项，不是只数工具）", () => {
    const items = buildProcessItems([thinking(), tool("read", { file_path: "a.ts" })]);
    expect(items).toHaveLength(1);
    const first = items[0];
    expect(first?.kind).toBe("group");
    if (first?.kind === "group") {
      expect(first.rows).toHaveLength(2);
      expect(first.stats.explore).toBe(1);
    }
  });

  it("思考与工具交错进同一组；单独一项不折组", () => {
    const items = buildProcessItems([
      thinking(),
      tool("read", { file_path: "a.ts" }),
      thinking(),
      tool("bash", { command: "ls" }),
    ]);
    expect(items).toHaveLength(1);
    const first = items[0];
    if (first?.kind === "group") {
      expect(first.rows).toHaveLength(4);
      expect(first.stats.explore).toBe(1);
      expect(first.stats.run).toBe(1);
    } else {
      throw new Error("应为组");
    }

    const single = buildProcessItems([thinking(), text("正文")]);
    expect(single).toHaveLength(2);
    expect(single.every((item) => item.kind === "row")).toBe(true);
  });

  it("未知工具是边界：断组且各成一行（mcp__ 已入表不再是边界，2026-12-24）", () => {
    for (const boundary of ["echo", "roll_dice"]) {
      const items = buildProcessItems([
        tool("read", { file_path: "a.ts" }),
        tool(boundary),
        tool("read", { file_path: "b.ts" }),
      ]);
      expect(items.map((item) => item.kind)).toEqual(["row", "row", "row"]);
    }
  });

  it("skill / plugin_manager / mcp__ 入组（2026-12-24）：技能与插件操作分开计", () => {
    const items = buildProcessItems([
      tool("skill"),
      tool("plugin_manager", { action: "list" }),
      tool("mcp__time__now"),
      tool("read", { file_path: "a.ts" }),
    ]);
    expect(items).toHaveLength(1);
    const first = items[0];
    if (first?.kind !== "group") throw new Error("应为组");
    expect(first.stats.skills).toBe(1);
    expect(first.stats.pluginOps).toBe(2);
    expect(first.stats.explore).toBe(1);
  });

  it("单个 skill 行不折组：孤件照旧平铺", () => {
    const items = buildProcessItems([tool("skill")]);
    expect(items.map((item) => item.kind)).toEqual(["row"]);
  });

  it("web 搜索/抓取进组（R221）：搜索次数与抓取页数分开计", () => {
    const items = buildProcessItems([
      tool("web_search", { query: "娱乐圈" }),
      thinking(),
      tool("web_fetch", { url: "https://a.example" }),
    ]);
    expect(items).toHaveLength(1);
    const first = items[0];
    if (first?.kind !== "group") throw new Error("应为组");
    expect(first.stats.webSearches).toBe(1);
    expect(first.stats.webFetches).toBe(1);
    expect(first.stats.explore).toBe(0);
  });

  it("单个 web 行不折组；web 与查阅/执行混排同组、计数互不打架", () => {
    const single = buildProcessItems([tool("web_search", { query: "a" })]);
    expect(single.map((item) => item.kind)).toEqual(["row"]);
    const items = buildProcessItems([
      tool("read", { file_path: "a.ts" }),
      tool("web_search", { query: "a" }),
      tool("web_fetch", { url: "https://a.example" }),
      tool("bash", { command: "ls" }),
    ]);
    const first = items[0];
    if (first?.kind !== "group") throw new Error("应为组");
    expect(first.stats.explore).toBe(1);
    expect(first.stats.webSearches).toBe(1);
    expect(first.stats.webFetches).toBe(1);
    expect(first.stats.run).toBe(1);
  });

  it("修改按去重文件数统计；路径未知单列；files 保持首现顺序", () => {
    const items = buildProcessItems([
      thinking(),
      tool("edit", { file_path: "a.ts" }),
      tool("edit", { file_path: "a.ts" }),
      tool("write", { file_path: "b.ts" }),
      tool("edit", { content: "无路径" }),
    ]);
    const first = items[0];
    if (first?.kind !== "group") throw new Error("应为组");
    expect(first.stats.change).toBe(2);
    expect(first.stats.files).toEqual(["a.ts", "b.ts"]);
    expect(first.stats.unresolved).toBe(1);
  });

  it("空白正文（\\n\\n）+ reasoning 不算正文边界：与工具同组（R188）", () => {
    const whitespaceThinking: Row = {
      kind: "assistant",
      ...nextId("ws"),
      turn: "t-1",
      step: 1,
      text: "\n\n",
      streaming: false,
      reasoning: "继续查",
    };
    const items = buildProcessItems([tool("bash", { command: "ls" }), whitespaceThinking]);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe("group");
  });

  it("空白正文且无 reasoning 仍是空步级行：剔除，不参与分组", () => {
    const bare: Row = {
      kind: "assistant",
      ...nextId("bare"),
      turn: "t-1",
      step: 1,
      text: "\n\n",
      streaming: false,
    };
    const items = buildProcessItems([bare, tool("bash", { command: "ls" })]);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe("row");
  });

  it("纯空步级行剔除；中断行断组但保留", () => {
    const empty: Row = {
      kind: "assistant",
      ...nextId("empty"),
      turn: "t-1",
      step: 1,
      text: "",
      streaming: false,
    };
    const interrupted: Row = {
      kind: "assistant",
      ...nextId("stop"),
      turn: "t-1",
      step: 1,
      text: "",
      streaming: false,
      interrupted: true,
    };
    const items = buildProcessItems([
      thinking(),
      empty,
      tool("read", { file_path: "a.ts" }),
      interrupted,
      tool("read", { file_path: "b.ts" }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["group", "row", "row"]);
    const last = items[2];
    if (last?.kind !== "row") throw new Error("应为行");
    expect(last.row.kind).toBe("tool");
  });
});

describe("buildTurnLayout（轮布局）", () => {
  it("完成轮：工作折出、回答留外、审批行不进官方流", () => {
    const rows: Row[] = [
      user("干活"),
      thinking(),
      tool("read", { file_path: "a.ts" }),
      text("完成"),
      {
        kind: "approval",
        rowId: "ap:1",
        rowSeq: 900,
        turn: "t-1",
        step: 1,
        requestId: "r1",
        toolName: "bash",
        status: "settled",
      },
    ];
    const layout = buildTurnLayout(rows);
    expect(layout.leading).toHaveLength(1);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text"]);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    expect(work.items).toHaveLength(1);
    expect(work.items[0]?.kind).toBe("group");
    const answer = layout.segments[1];
    if (answer?.kind !== "text") throw new Error("末段应为回答");
    expect(answer.row.text).toBe("完成");
  });

  it("todo_write 整行滤除（2026-12-24，ZCode 同款零 DOM）：不进布局、相邻行照常成组", () => {
    const layout = buildTurnLayout([
      user("做清单"),
      tool("read", { file_path: "a.ts" }),
      tool("todo_write", { todos: [] }),
      tool("read", { file_path: "b.ts" }),
      text("完成"),
    ]);
    const workItems = layout.segments.flatMap((segment) =>
      segment.kind === "work" ? segment.items : [],
    );
    expect(workItems).toHaveLength(1);
    const group = workItems[0];
    if (group?.kind !== "group") throw new Error("todo 滤除后相邻两查阅应成组");
    expect(group.rows).toHaveLength(2);
    expect(group.stats.explore).toBe(2);
    const names = group.rows.map((row) => (row.kind === "tool" ? row.name : row.kind));
    expect(names).not.toContain("todo_write");
  });

  it("熔断注入行（source=veto）进工作段跟着折叠：不把整轮判成不可折叠（2026-12-24）", () => {
    const vetoRow: Row = {
      kind: "user",
      ...nextId("veto"),
      turn: "t-1",
      text: "Circuit breaker: wrap up now.",
      source: "veto",
    };
    const layout = buildTurnLayout([
      user("干活"),
      tool("read", { file_path: "a.ts" }),
      vetoRow,
      tool("read", { file_path: "b.ts" }),
      text("收口完成"),
    ]);
    expect(layout.foldable).toBe(true);
    // veto 行留在工作段里（展开可见、折叠随收），不落散行
    const workItems = layout.segments.flatMap((segment) =>
      segment.kind === "work" ? segment.items : [],
    );
    const kinds = workItems.map((item) => (item.kind === "group" ? "group" : item.row.kind));
    expect(kinds).toContain("user");
    expect(layout.segments.every((segment) => segment.kind !== "raw")).toBe(true);
  });

  it("goal-round chip 行归前置行（P3 复审 2026-12-18）：不进过程容器、不进散行", () => {
    const goalRound: Row = {
      kind: "goal-round",
      rowId: "u:1",
      rowSeq: 1,
      turn: "t-1",
      round: 2,
      text: '<goal_round round="2">…</goal_round>',
    };
    const layout = buildTurnLayout([goalRound, thinking(), text("本轮进展")]);
    expect(layout.leading).toEqual([goalRound]);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text"]);
  });

  it("无最终回答（运行中）不折叠：过程按原序展开", () => {
    const layout = buildTurnLayout([user("干活"), thinking(), tool("read", { file_path: "a.ts" })]);
    expect(layout.foldable).toBe(false);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work"]);
  });

  it("中间回答收进折叠体（R229）：分段仍按真实顺序，最终回答前有内容即折叠", () => {
    const layout = buildTurnLayout([
      user("干活"),
      thinking(),
      tool("read", { file_path: "a.ts" }),
      text("中间回答"),
      thinking(),
      tool("bash", { command: "ls" }),
      text("最终回答"),
    ]);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual([
      "work",
      "text",
      "work",
      "text",
    ]);
    const texts = layout.segments
      .filter((segment) => segment.kind === "text")
      .map((segment) => segment.row.text);
    expect(texts).toEqual(["中间回答", "最终回答"]);
  });

  it("只有中间回答+最终回答（无工具无思考）也折叠（R229）", () => {
    const layout = buildTurnLayout([user("干活"), text("旁白一"), text("旁白二"), text("最终")]);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["text", "text", "text"]);
  });

  it("回答自带的思考挂在回答段自己头上（R228 修正：不漂给前一个工作段）", () => {
    const answer: Row = {
      kind: "assistant",
      ...nextId("a"),
      turn: "t-1",
      step: 1,
      text: "回答",
      streaming: false,
      reasoning: "先想一下",
    };
    const layout = buildTurnLayout([user("干活"), tool("bash", { command: "ls" }), answer]);
    expect(layout.foldable).toBe(true);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    expect(work.items).toHaveLength(1); // 工作段只含工具，不带别人的思考
    const answerSegment = layout.segments[1];
    if (answerSegment?.kind !== "text") throw new Error("末段应为回答");
    expect(answerSegment.reasoning?.text).toBe("先想一下");
  });

  it("只有思考+回答（无工具）也折叠：reasoning 挂在回答段上", () => {
    const answer: Row = {
      kind: "assistant",
      ...nextId("a"),
      turn: "t-1",
      step: 1,
      text: "回答",
      streaming: false,
      reasoning: "想一想再答",
    };
    const layout = buildTurnLayout([user("干活"), answer]);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["text"]);
    const answerSegment = layout.segments[0];
    if (answerSegment?.kind !== "text") throw new Error("应为回答段");
    expect(answerSegment.reasoning?.text).toBe("想一想再答");
  });

  it("思考首条可见制（2026-12-24 跟 ZCode）：第二条起的纯思考步零 DOM、不破组", () => {
    const layout = buildTurnLayout([
      user("干活"),
      thinking("第一段思考"),
      tool("read", { file_path: "a.ts" }),
      thinking("第二段思考"),
      tool("read", { file_path: "b.ts" }),
      text("最终"),
    ]);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    expect(work.items).toHaveLength(1);
    const group = work.items[0];
    if (group?.kind !== "group") throw new Error("两查阅应成组");
    const shape = group.rows.map((row) =>
      row.kind === "assistant" ? "think" : row.kind === "tool" ? row.name : row.kind,
    );
    expect(shape).toEqual(["think", "read", "read"]);
  });

  it("思考首条可见制：挂正文的思考非首条时剥掉，正文照常渲染", () => {
    const answer: Row = {
      kind: "assistant",
      ...nextId("a"),
      turn: "t-1",
      step: 1,
      text: "旁白",
      streaming: false,
      reasoning: "第二条思考",
    };
    const layout = buildTurnLayout([
      user("干活"),
      thinking("首条思考"),
      tool("read", { file_path: "a.ts" }),
      answer,
      text("最终"),
    ]);
    const seg = layout.segments.find(
      (segment) => segment.kind === "text" && segment.row.text === "旁白",
    );
    if (seg?.kind !== "text") throw new Error("旁白段应存在");
    expect(seg.reasoning).toBeUndefined();
  });

  it("以工具收尾不折叠：回答之后还有工具，过程全展开", () => {
    const layout = buildTurnLayout([
      user("干活"),
      thinking(),
      text("半截"),
      tool("bash", { command: "ls" }),
    ]);
    expect(layout.foldable).toBe(false);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text", "work"]);
  });

  it("致命错误在回答之后：折叠仍成立，散行保持可见", () => {
    const layout = buildTurnLayout([
      user("干活"),
      thinking(),
      text("回答"),
      {
        kind: "error",
        ...nextId("e"),
        turn: "t-1",
        code: "LLM_FAILED",
        message: "boom",
        fatal: true,
      },
    ]);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text", "raw"]);
  });

  it("含压缩行的回合可折叠，压缩行在组里独立成格（compaction.md §4.11）", () => {
    const layout = buildTurnLayout([
      user("干活"),
      thinking(),
      {
        kind: "compaction",
        ...nextId("c"),
        turn: "t-1",
        trigger: "auto",
        state: "completed",
        before: 110_000,
        after: 20_000,
        summary: "摘要",
      },
      tool("read", { file_path: "a.ts" }),
      text("完成"),
    ]);
    expect(layout.foldable).toBe(true);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    expect(work.items.some((item) => item.kind === "row" && item.row.kind === "compaction")).toBe(
      true,
    );
  });

  it("压缩失败的非致命 error 行不进正文，不破坏折叠", () => {
    const layout = buildTurnLayout([
      user("干活"),
      {
        kind: "compaction",
        ...nextId("c"),
        turn: "t-1",
        trigger: "auto",
        state: "failed",
        error: "boom",
      },
      {
        kind: "error",
        ...nextId("e"),
        turn: "t-1",
        code: "COMPACTION_FAILED",
        message: "boom",
        fatal: false,
      },
      text("完成"),
    ]);
    expect(layout.foldable).toBe(true);
    expect(layout.abnormal).toBe(false); // 非致命错误不算异常终态
    const all = layout.segments.flatMap((segment) => {
      if (segment.kind === "text") return [segment.row];
      if (segment.kind === "raw") return [segment.row];
      return segment.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows));
    });
    expect(all.some((row) => row.kind === "error")).toBe(false);
  });

  // 批 3：子代理卡片是过程（不是散行）——有子代理的轮必须照常折叠；settled 通知并进卡片。
  it("含子代理卡片与 settled 通知的轮可折叠：卡片进工作段，通知不再单独成行", () => {
    const layout = buildTurnLayout([
      user("派个子代理"),
      thinking(),
      subagentRow(),
      noticeRow("subagent-settled"),
      tool("wait_agent"),
      text("子代理已返回"),
    ]);
    expect(layout.foldable).toBe(true);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text"]);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    const rows = work.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows));
    expect(rows.some((row) => row.kind === "subagent")).toBe(true);
    expect(rows.some((row) => row.kind === "notice")).toBe(false); // settled 通知已被过滤
    expect(rows.some((row) => row.kind === "tool" && row.name === "wait_agent")).toBe(true);
  });

  it("stall 提醒留在时间线、进工作段：不破坏折叠", () => {
    const layout = buildTurnLayout([
      user("派个子代理"),
      subagentRow(),
      noticeRow("subagent-stall"),
      text("还在跑"),
    ]);
    expect(layout.foldable).toBe(true);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    const rows = work.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows));
    expect(rows.some((row) => row.kind === "notice")).toBe(true);
  });

  // 十二修（2026-12-04 用户拍板「一张脸全折叠」）：派发工具行永留流内并由专属派发卡
  // 渲染；配对 start 行被卡消费不再自占；失败（无 start 行）同款留流；无配对工具行的
  // start 行（异常边）走旧卡兜底不丢呈现。
  it("派发工具行永留流内并携带配对 start 行伙伴；start 行不再自占一行", () => {
    const layout = buildTurnLayout([
      user("派个子代理"),
      dispatchToolRow("call-1"),
      subagentRow(),
      text("完成"),
    ]);
    expect(layout.segments.map((segment) => segment.kind)).toEqual(["work", "text"]);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    const rows = work.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows));
    expect(rows.some((row) => row.kind === "subagent")).toBe(false); // start 行被卡消费
    const item = work.items.find(
      (candidate) =>
        candidate.kind === "row" &&
        candidate.row.kind === "tool" &&
        candidate.row.name === "subagent",
    );
    expect(item).toBeDefined();
    if (item?.kind !== "row") throw new Error("派发行应为独立项（不进组）");
    expect(item.subagent?.callId).toBe("call-1"); // 伙伴挂上（卡据此画活态盘/耗时/用量）
  });

  it("派发失败（无 start 行）工具行仍在流内且无伙伴", () => {
    const layout = buildTurnLayout([user("派个子代理"), dispatchToolRow("call-9"), text("失败")]);
    const work = layout.segments[0];
    if (work?.kind !== "work") throw new Error("首段应为工作段");
    const rows = work.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows));
    expect(rows.some((row) => row.kind === "tool" && row.name === "subagent")).toBe(true);
    const item = work.items.find(
      (candidate) => candidate.kind === "row" && candidate.row.kind === "tool",
    );
    if (item?.kind !== "row") throw new Error("派发行应为独立项");
    expect(item.subagent).toBeUndefined();
  });
});
