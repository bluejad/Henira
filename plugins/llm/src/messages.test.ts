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

describe("读图水合块映射（D-108 §1.3；活体验收修正——openai-compatible tool 消息不带图）", () => {
  it("tool 消息带 images → tool 文本结果 + 紧随 user image 消息（openai-compatible 协议 tool 消息不支持 image content）", () => {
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
    expect(msgs).toHaveLength(2);
    const toolPart = (msgs[0].content as Array<Record<string, unknown>>)[0];
    expect(toolPart.type).toBe("tool-result");
    expect(toolPart.output).toEqual({
      type: "text",
      value: "Read image /ws/pic.png (image/png, 8x8)",
    });
    const user = msgs[1] as { role: string; content: Array<Record<string, unknown>> };
    expect(user.role).toBe("user");
    expect(user.content[0]).toEqual({ type: "image", image: "aGVsbG8=" });
    expect(user.content[1]).toMatchObject({ type: "text", text: /read call c1/ });
  });

  it("并行 tool 组归并：合成 user 消息排整组 tool 之后（OpenAI 协议 tool 消息必须连续）", () => {
    const msgs = toAiMessages([
      {
        role: "tool",
        callId: "c-img",
        name: "read",
        content: "Read image /ws/pic.png (image/png)",
        isError: false,
        images: [{ mediaType: "image/png", data: "aGk=" }],
      },
      { role: "tool", callId: "c-txt", name: "read", content: "text body", isError: false },
    ]);
    const roles = msgs.map((m) => (m as { role: string }).role);
    expect(roles).toEqual(["tool", "tool", "user"]); // 合成 user 不插在两条 tool 中间
    const last = msgs[2] as { content: Array<Record<string, unknown>> };
    expect(last.content[0]).toEqual({ type: "image", image: "aGk=" });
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
