// 消息翻译测试：引擎 ModelMessage → AI SDK ModelMessage（P1 的出向对偶）。

import { describe, expect, it } from "vitest";
import { toAiInstructions, toAiMessages } from "./messages.js";

describe("toAiMessages", () => {
  it("system 不进 messages 数组（AI SDK 拒收，走 instructions）；user 直通", () => {
    expect(
      toAiMessages([
        { role: "system", content: "你是" },
        { role: "user", content: "hi" },
      ]),
    ).toEqual([{ role: "user", content: "hi" }]);
  });

  it("assistant 无工具 = 纯文本；有工具 = text part + tool-call parts（arguments 解析回对象）", () => {
    expect(
      toAiMessages([
        { role: "assistant", content: "我看一下" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ callId: "c1", name: "read", arguments: '{"path":"a.txt"}' }],
        },
      ]),
    ).toEqual([
      { role: "assistant", content: "我看一下" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "c1", toolName: "read", input: { path: "a.txt" } },
        ],
      },
    ]);
  });

  it("assistant 空内容 + 工具时不产空 text part", () => {
    const msgs = toAiMessages([
      { role: "assistant", content: "", toolCalls: [{ callId: "c1", name: "t", arguments: "{}" }] },
    ]);
    expect(msgs[0].content).toHaveLength(1);
  });

  it("tool 结果：isError → error-text output（模型可见错误形态）", () => {
    expect(
      toAiMessages([{ role: "tool", callId: "c1", name: "read", content: "boom", isError: true }]),
    ).toEqual([
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "read",
            output: { type: "error-text", value: "boom" },
          },
        ],
      },
    ]);
  });

  it("账本被外部改坏（arguments 非 JSON）→ fail-loud 不静默（P2）", () => {
    expect(() =>
      toAiMessages([
        {
          role: "assistant",
          content: "",
          toolCalls: [{ callId: "c", name: "t", arguments: "{截断" }],
        },
      ]),
    ).toThrow();
  });

  it("思维链回传：echo 开启时 assistant 带 reasoning part（tool 轮与纯文本轮同形）；关闭全剥", () => {
    const history = [
      {
        role: "assistant" as const,
        content: "我查一下",
        reasoning: "先调 read",
        toolCalls: [{ callId: "c1", name: "read", arguments: "{}" }],
      },
      { role: "assistant" as const, content: "答案", reasoning: "整理结论" },
    ];
    const echoed = toAiMessages(history, { echoReasoning: true });
    expect(echoed[0].content).toEqual([
      { type: "reasoning", text: "先调 read" },
      { type: "text", text: "我查一下" },
      { type: "tool-call", toolCallId: "c1", toolName: "read", input: {} },
    ]);
    expect(echoed[1].content).toEqual([
      { type: "reasoning", text: "整理结论" },
      { type: "text", text: "答案" },
    ]);
    // 关思考 = 全剥（严格网关安全——未知字段不出现）
    const plain = toAiMessages(history, { echoReasoning: false });
    expect(plain[1].content).toBe("答案");
    expect(JSON.stringify(plain)).not.toContain("reasoning");
    // 历史消息缺 reasoning → 不产 part
    expect(
      toAiMessages([{ role: "assistant", content: "纯文本" }], { echoReasoning: true }),
    ).toEqual([{ role: "assistant", content: "纯文本" }]);
  });
});

describe("toAiInstructions", () => {
  it("system 块按序合并，多块空行连接", () => {
    expect(
      toAiInstructions([
        { role: "system", content: "基底块" },
        { role: "user", content: "hi" },
        { role: "system", content: "追加块" },
      ]),
    ).toBe("基底块\n\n追加块");
  });

  it("无 system = 空串（调用方据此省略 instructions 选项）", () => {
    expect(toAiInstructions([{ role: "user", content: "hi" }])).toBe("");
  });
});

describe("读图水合块映射（D-108 §1.3）", () => {
  it("tool 消息带 images → tool-result output=content（text + file media part）", () => {
    const msgs = toAiMessages([
      {
        role: "tool",
        callId: "c1",
        name: "read",
        content: "Read image /ws/pic.png (image/png, 8x8)",
        isError: false,
        images: [{ mediaType: "image/png", data: "aGVsbG8=" }],
      },
    ]);
    expect(msgs).toHaveLength(1);
    const part = (msgs[0].content as Array<Record<string, unknown>>)[0];
    expect(part.type).toBe("tool-result");
    const output = part.output as { type: string; value: Array<Record<string, unknown>> };
    expect(output.type).toBe("content");
    expect(output.value[0]).toMatchObject({
      type: "text",
      text: "Read image /ws/pic.png (image/png, 8x8)",
    });
    expect(output.value[1]).toMatchObject({
      type: "file",
      data: { type: "data", data: "aGVsbG8=" },
      mediaType: "image/png",
    });
  });

  it("无 images 的 tool 消息走原形状（text / error-text 输出，零牵动）", () => {
    const ok = toAiMessages([
      { role: "tool", callId: "c2", name: "read", content: "plain", isError: false },
    ]);
    expect((ok[0].content as Array<Record<string, unknown>>)[0].output).toEqual({
      type: "text",
      value: "plain",
    });
    const bad = toAiMessages([
      { role: "tool", callId: "c3", name: "read", content: "boom", isError: true },
    ]);
    expect((bad[0].content as Array<Record<string, unknown>>)[0].output).toEqual({
      type: "error-text",
      value: "boom",
    });
  });
});
