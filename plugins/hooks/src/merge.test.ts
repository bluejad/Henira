// @vitest-environment node
// 折叠语义逐条（hooks.md §4.1 / dsh HP-merge.ts:34-99 同构）：deny>ask>allow、
// block≡deny、reason 只取胜方等级 \n\n 连接、stop sticky、context/systemMessage 累积。

import { describe, expect, it } from "vitest";
import type { HookOutput } from "./codec.js";
import { mergeHookOutputs } from "./merge.js";

function out(partial: Partial<HookOutput>): HookOutput {
  return { exitCode: 0, stderr: "", stdout: "", ...partial };
}

describe("mergeHookOutputs 折叠", () => {
  it("空集 = 中性结局（none / 无 stop / 空 context）", () => {
    const merged = mergeHookOutputs([]);
    expect(merged.decision).toBe("none");
    expect(merged.stop).toBe(false);
    expect(merged.additionalContext).toEqual([]);
  });

  it("最严者胜：deny > ask > allow（乱序输入）", () => {
    expect(mergeHookOutputs([out({ decision: "allow" }), out({ decision: "deny" })]).decision).toBe(
      "deny",
    );
    expect(mergeHookOutputs([out({ decision: "deny" }), out({ decision: "ask" })]).decision).toBe(
      "deny",
    );
    expect(mergeHookOutputs([out({ decision: "ask" }), out({ decision: "allow" })]).decision).toBe(
      "ask",
    );
  });

  it("block ≡ deny；approve ≡ allow", () => {
    expect(mergeHookOutputs([out({ decision: "block" })]).decision).toBe("deny");
    expect(mergeHookOutputs([out({ decision: "approve" })]).decision).toBe("allow");
  });

  it("reason 只取胜方等级，\\n\\n 连接", () => {
    const merged = mergeHookOutputs([
      out({ decision: "allow", reason: "won't surface" }),
      out({ decision: "deny", reason: "first" }),
      out({ decision: "deny", reason: "second" }),
    ]);
    expect(merged.reason).toBe("first\n\nsecond");
  });

  it("continue:false 首个 sticky（首个 stopReason 胜）", () => {
    const merged = mergeHookOutputs([
      out({ continue: false, stopReason: "first" }),
      out({ continue: false, stopReason: "second" }),
    ]);
    expect(merged.stop).toBe(true);
    expect(merged.stopReason).toBe("first");
  });

  it("additionalContext / systemMessage 按钩子序累积", () => {
    const merged = mergeHookOutputs([
      out({ additionalContext: "a", systemMessage: "m1" }),
      out({ additionalContext: "b" }),
    ]);
    expect(merged.additionalContext).toEqual(["a", "b"]);
    expect(merged.systemMessages).toEqual(["m1"]);
  });

  it("单条 additionalContext 超帽截断（§10.5 ③ 注入预算上篇）：帽内原样、超帽剪到帽长 + 尾注可见", () => {
    const under = mergeHookOutputs([out({ additionalContext: "x".repeat(10_000) })]);
    expect(under.additionalContext[0]).toBe("x".repeat(10_000)); // 帽内（含等长）不剪
    const over = mergeHookOutputs([out({ additionalContext: "y".repeat(10_000 + 5) })]);
    const overCtx = over.additionalContext[0] ?? "";
    expect(overCtx).toBe(`${"y".repeat(10_000)}…[truncated]`);
    expect(overCtx.length).toBe(10_000 + "…[truncated]".length);
  });
});
