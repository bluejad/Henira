// @vitest-environment node
// codec 语义逐条（hooks.md §3.3 / dsh HP-codec.ts:59-133 同构）：exit 2 = block+stderr、
// exit 0 且 { 开头才解析、坏 JSON 宽松、顶层 decision 只认 approve/block、
// permissionDecision 覆盖、hookEventName 守卫丢事件域字段、updatedInput 解析记录。

import { describe, expect, it } from "vitest";
import { parseHookOutput } from "./codec.js";

describe("codec：退出码三分法", () => {
  it("exit 2 → block + stderr trimmed 作 reason", () => {
    const out = parseHookOutput(2, "ignored stdout", "  blocked: danger  \n", "PreToolUse");
    expect(out.decision).toBe("block");
    expect(out.reason).toBe("blocked: danger");
    expect(out.stderr).toBe("blocked: danger");
  });

  it("exit 2 空 stderr → block 无 reason", () => {
    const out = parseHookOutput(2, "", "", "PreToolUse");
    expect(out.decision).toBe("block");
    expect(out.reason).toBeUndefined();
  });

  it("其他非零退出 = 非阻断错误（无决策）", () => {
    const out = parseHookOutput(3, "out", "err", "PreToolUse");
    expect(out.decision).toBeUndefined();
    expect(out.exitCode).toBe(3);
    expect(out.stdout).toBe("out");
  });
});

describe("codec：stdout JSON（只在 exit 0 且 { 开头）", () => {
  it("合法 JSON：顶层 decision 只认 approve/block，越界值忽略", () => {
    const out = parseHookOutput(0, '{"decision":"deny"}', "", "PreToolUse");
    expect(out.decision).toBeUndefined(); // {"decision":"deny"} 无效不兑现（dsh 同构）
    const out2 = parseHookOutput(0, '{"decision":"block","reason":"no"}', "", "PreToolUse");
    expect(out2.decision).toBe("block");
    expect(out2.reason).toBe("no");
  });

  it("permissionDecision 覆盖顶层 decision", () => {
    const out = parseHookOutput(
      0,
      '{"decision":"approve","hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"r"}}',
      "",
      "PreToolUse",
    );
    expect(out.decision).toBe("deny");
    expect(out.reason).toBe("r");
  });

  it("additionalContext / continue / stopReason / systemMessage / updatedInput 收录", () => {
    const out = parseHookOutput(
      0,
      '{"continue":false,"stopReason":"halt","systemMessage":"m","hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"ctx","updatedInput":{"command":"rewritten"}}}',
      "",
      "PreToolUse",
    );
    expect(out.continue).toBe(false);
    expect(out.stopReason).toBe("halt");
    expect(out.systemMessage).toBe("m");
    expect(out.additionalContext).toBe("ctx");
    expect(out.updatedInput).toEqual({ command: "rewritten" });
  });

  it("hookEventName 不符 → 事件域字段丢弃、判别符仍记录", () => {
    const out = parseHookOutput(
      0,
      '{"hookSpecificOutput":{"hookEventName":"PostToolUse","permissionDecision":"deny","additionalContext":"x"}}',
      "",
      "PreToolUse",
    );
    expect(out.decision).toBeUndefined();
    expect(out.additionalContext).toBeUndefined();
    expect(out.hookEventName).toBe("PostToolUse"); // 记录给日志
  });

  it("hookEventName 缺失 → 同样丢事件域字段", () => {
    const out = parseHookOutput(
      0,
      '{"hookSpecificOutput":{"permissionDecision":"deny"}}',
      "",
      "PreToolUse",
    );
    expect(out.decision).toBeUndefined();
  });

  it("坏 JSON 宽松：保持纯文本 stdout 不抛", () => {
    const out = parseHookOutput(0, '{"decision":"block"', "", "PreToolUse");
    expect(out.decision).toBeUndefined();
    expect(out.stdout).toBe('{"decision":"block"');
  });

  it("非 { 开头 stdout 不试 JSON（纯文本保留）", () => {
    const out = parseHookOutput(0, "plain output", "", "PreToolUse");
    expect(out.stdout).toBe("plain output");
    expect(out.decision).toBeUndefined();
  });

  it("exit 2 + 合法 JSON：JSON 被无视（exit 2 语义单一——dsh/[zcode] 同，CC 分歧登记）", () => {
    const out = parseHookOutput(
      2,
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}',
      "blocked",
      "PreToolUse",
    );
    expect(out.decision).toBe("block");
    expect(out.reason).toBe("blocked");
  });
});
