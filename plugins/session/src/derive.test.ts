import type { SessionEvent } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { deriveMessages } from "./index.js";

// 派生规则（session.md §4，纯函数直接钉——不依赖存储）。

let seq = 0;
function ev(type: string, data: unknown, ignorable?: boolean): SessionEvent {
  seq += 1;
  return { type, seq, time: 0, data, ...(ignorable !== undefined && { ignorable }) };
}
function reset(): void {
  seq = 0;
}

const userMsg = (content: string) =>
  ev("user/message", { turn: "t1", step: 0, content, source: "user" });
const userMsgModel = (content: string, modelText: string) =>
  ev("user/message", { turn: "t1", step: 0, content, modelText, source: "user" });
const sysMsg = (content: string, key?: string) =>
  ev("system/message", { turn: "t1", step: 0, content, ...(key && { key }) });
const asstMsg = (content: string, reasoning?: string) =>
  ev("assistant/message", {
    turn: "t1",
    step: 0,
    content,
    model: "mock",
    finishReason: "stop",
    ...(reasoning && { reasoning }),
  });
const call = (callId: string, name: string, args = "{}") =>
  ev("tool/call", { turn: "t1", step: 0, callId, name, arguments: args });
const result = (callId: string, content: string, isError = false) =>
  ev("tool/result", { turn: "t1", step: 0, callId, isError, content, durationMs: 1 });

describe("基本派生", () => {
  it("消息进、审批对与审计事件跳过、reasoning 随 assistant 带上（回传条件在 llm 层）", () => {
    reset();
    const events = [
      ev("turn/start", { turn: "t1" }),
      ev("step/start", { turn: "t1", step: 1 }),
      ev("request/header", {
        turn: "t1",
        step: 1,
        model: "m",
        params: {},
        toolNames: [],
        systemPromptHash: "h",
      }),
      userMsg("hi"),
      ev("approval/asked", {
        turn: "t1",
        step: 1,
        requestId: "r1",
        callId: "c1",
        tool: "bash",
        argsDigest: "{}",
      }),
      ev("approval/decided", { turn: "t1", step: 1, requestId: "r1", decision: "allowed-once" }),
      asstMsg("here is the answer", "internal reasoning"),
      call("c1", "fs_read", '{"path":"a.txt"}'),
      result("c1", "file content"),
      ev("assistant/attempt", { turn: "t1", step: 1, error: { code: "x", message: "y" } }),
      ev("step/end", { turn: "t1", step: 1, usage: { inputTokens: 1, outputTokens: 1 } }),
      ev("turn/end", { turn: "t1", reason: "completed" }),
    ];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: "here is the answer",
        reasoning: "internal reasoning",
        toolCalls: [{ callId: "c1", name: "fs_read", arguments: '{"path":"a.txt"}' }],
      },
      { role: "tool", callId: "c1", name: "fs_read", content: "file content", isError: false },
    ]);
  });

  it("user/message 带 modelText → 模型面用合成文本，缺席回落 content（展示/模型面分离）", () => {
    reset();
    const events = [
      userMsgModel("帮我 /deploy staging", "帮我 请针对环境 staging 生成部署计划"),
      userMsg("plain"),
    ];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "帮我 请针对环境 staging 生成部署计划" },
      { role: "user", content: "plain" },
    ]);
  });

  it("孤儿 tool/call（无 result）在派生时合成错误结果，紧跟 assistant（防 400）", () => {
    reset();
    const events = [userMsg("go"), asstMsg("calling"), call("c1", "bash", '{"cmd":"ls"}')];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "calling",
        toolCalls: [{ callId: "c1", name: "bash", arguments: '{"cmd":"ls"}' }],
      },
      { role: "tool", callId: "c1", name: "bash", content: expect.any(String), isError: true },
    ]);
  });

  it("孤儿 result（无 call）不进模型历史", () => {
    reset();
    const events = [userMsg("go"), result("ghost", "??")];
    expect(deriveMessages(events)).toEqual([{ role: "user", content: "go" }]);
  });

  it("attachments 随 user 消息派生", () => {
    reset();
    const events = [
      ev("user/message", {
        turn: "t1",
        step: 0,
        content: "看这个",
        source: "user",
        attachments: [{ path: "attachments/1/a.png", mime: "image/png" }],
      }),
    ];
    expect(deriveMessages(events)).toEqual([
      {
        role: "user",
        content: "看这个",
        attachments: [{ path: "attachments/1/a.png", mime: "image/png" }],
      },
    ]);
  });

  it("空完成（正文空、无工具调用）不进派生历史；前后 user 消息照常保留（D-094）", () => {
    reset();
    const events = [userMsg("a"), asstMsg(""), userMsg("b")];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "a" },
      { role: "user", content: "b" },
    ]);
  });

  it("纯空白 / 只有 reasoning 的空 assistant 同样剔除（D-094）", () => {
    reset();
    const events = [userMsg("a"), asstMsg("   "), asstMsg("", "孤立的思考"), userMsg("b")];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "a" },
      { role: "user", content: "b" },
    ]);
  });

  it("正文为空但有 tool_calls 的 assistant 保留（工具轮，D-094）", () => {
    reset();
    const events = [
      userMsg("go"),
      asstMsg(""),
      call("c1", "bash", '{"cmd":"ls"}'),
      result("c1", "ok"),
    ];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ callId: "c1", name: "bash", arguments: '{"cmd":"ls"}' }],
      },
      { role: "tool", callId: "c1", name: "bash", content: "ok", isError: false },
    ]);
  });
});

describe("key 去重（先于 surfaceOp）", () => {
  it("同名 key 只派生最新一条，候选留在自己的位置", () => {
    reset();
    const events = [
      sysMsg("old state", "tasks/state"), // 2
      userMsg("continue"), // 3
      sysMsg("new state", "tasks/state"), // 4
    ];
    expect(deriveMessages(events)).toEqual([
      { role: "user", content: "continue" },
      { role: "system", content: "new state" },
    ]);
  });

  it("无名 system/message 不参与去重，逐条保留", () => {
    reset();
    const events = [sysMsg("one"), sysMsg("two")];
    expect(deriveMessages(events)).toEqual([
      { role: "system", content: "one" },
      { role: "system", content: "two" },
    ]);
  });

  it("候选落在被替换区间内则随区间一起被替换，不复活", () => {
    reset();
    const events = [
      sysMsg("old", "tasks/state"), // 1
      userMsg("q"), // 2
      ev("system/message", {
        turn: "t1",
        step: 0,
        content: "summary",
        surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
      }), // 3
    ];
    expect(deriveMessages(events)).toEqual([{ role: "system", content: "summary" }]);
  });
});

describe("surfaceOp replace", () => {
  it("区间内事件被替换为摘要消息（插在区间起点），区间外原样输出", () => {
    reset();
    const events = [
      userMsg("turn one"), // 1
      userMsg("turn two"), // 2
      userMsg("turn three"), // 3
      ev("system/message", {
        turn: "t1",
        step: 0,
        content: "digest of 1-2",
        surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
      }), // 4
      userMsg("turn four"), // 5
    ];
    expect(deriveMessages(events)).toEqual([
      { role: "system", content: "digest of 1-2" },
      { role: "user", content: "turn three" },
      { role: "user", content: "turn four" },
    ]);
  });

  it("重叠记录在派生侧同样先写生效（与写入裁决一致的双保险）", () => {
    reset();
    const events = [
      userMsg("a"), // 1
      userMsg("b"), // 2
      ev("system/message", {
        turn: "t1",
        step: 0,
        content: "A",
        surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
      }), // 3
      ev("system/message", {
        turn: "t1",
        step: 0,
        content: "B",
        surfaceOp: { op: "replace", startSeq: 2, endSeq: 3 },
      }), // 4
    ];
    expect(deriveMessages(events)).toEqual([{ role: "system", content: "A" }]);
  });
});

describe("ignorable 与未知域", () => {
  it("opaque 记录（ignorable:true）透明跳过", () => {
    reset();
    const events = [userMsg("hi"), ev("mypkg/metric", { any: "thing" }, true)];
    expect(deriveMessages(events)).toEqual([{ role: "user", content: "hi" }]);
  });
});

describe("附件句柄文本（D-108 §1.2）", () => {
  it("带 sessionDirectory：模型面 content 追加句柄行；展示原文不动（attachments 字段原样透传）", () => {
    reset();
    const events = [
      ev("user/message", {
        turn: "t1",
        step: 0,
        content: "看看这个",
        source: "user",
        attachments: [
          {
            path: "attachments/u1/报告.xlsx",
            name: "报告.xlsx",
            mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            bytes: 123,
            digest: "abcdef1234567890",
          },
        ],
      }),
    ];
    const [msg] = deriveMessages(events, { sessionDirectory: "/home/x/sessions/s1" });
    expect(msg.role).toBe("user");
    if (msg.role !== "user") throw new Error("unreachable");
    expect(msg.content).toContain("看看这个");
    expect(msg.content).toContain(
      '[Attached application/vnd.openxmlformats-officedocument.spreadsheetml.sheet: "报告.xlsx" (123 bytes, sha256:abcdef12)',
    );
    expect(msg.content).toContain(
      '"attachments/u1/报告.xlsx"'.replace("attachments/u1", "/home/x/sessions/s1/attachments/u1"),
    );
    expect(msg.content).toContain("Use your file reading tools on that path");
    expect(msg.attachments).toHaveLength(1);
  });

  it("folder 引用 → Folder 句柄（文件计数）", () => {
    reset();
    const events = [
      ev("user/message", {
        turn: "t1",
        step: 0,
        content: "看目录",
        source: "user",
        attachments: [{ path: "attachments/u1/src", name: "src", files: 12 }],
      }),
    ];
    const [msg] = deriveMessages(events, { sessionDirectory: "/s" });
    if (msg.role !== "user") throw new Error("unreachable");
    expect(msg.content).toContain('[Folder "src" (12 files)');
  });

  it("缺席 sessionDirectory：不注入句柄（老调用零牵动）；无 attachments 也不注入", () => {
    reset();
    const withAtt = [
      ev("user/message", {
        turn: "t1",
        step: 0,
        content: "原文",
        source: "user",
        attachments: [{ path: "attachments/u1/a.txt", bytes: 1 }],
      }),
    ];
    expect(deriveMessages(withAtt)[0]).toMatchObject({ content: "原文" });
    reset();
    expect(deriveMessages([userMsg("普通")], { sessionDirectory: "/s" })).toEqual([
      { role: "user", content: "普通" },
    ]);
  });
});

describe("读图引用透传（D-108 §1.2.3）", () => {
  it("tool/result.meta.imageRef → 模型面 tool 消息 imageRef", () => {
    reset();
    const events = [
      call("c1", "read"),
      ev("tool/result", {
        turn: "t1",
        step: 0,
        callId: "c1",
        isError: false,
        content: "Read image",
        durationMs: 2,
        meta: {
          imageRef: {
            base: "session",
            path: "attachments/u1/pic.png",
            mediaType: "image/png",
            bytes: 99,
          },
        },
      }),
    ];
    const msgs = deriveMessages(events, { sessionDirectory: "/s" });
    const tool = msgs.find((m) => m.role === "tool");
    if (tool === undefined || tool.role !== "tool") throw new Error("unreachable");
    expect(tool.imageRef).toEqual({
      base: "session",
      path: "attachments/u1/pic.png",
      mediaType: "image/png",
      bytes: 99,
    });
    expect(tool.images).toBeUndefined(); // 水合是装配时的事，derive 不读盘
  });

  it("无 meta 的 tool/result 零牵动", () => {
    reset();
    const events = [call("c2", "read"), result("c2", "text")];
    const tool = deriveMessages(events).find((m) => m.role === "tool");
    if (tool === undefined || tool.role !== "tool") throw new Error("unreachable");
    expect(tool.imageRef).toBeUndefined();
  });
});
