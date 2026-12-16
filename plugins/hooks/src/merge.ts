// 多钩子折叠（dsh HP-merge.ts:34-99 逐条同构，hooks.md §4.1）：最严者胜
// deny > ask > allow（block≡deny、approve≡allow）；reason 只取胜方等级、\n\n 连接；
// continue:false 首个 sticky；additionalContext / systemMessage 按钩子序累积。

import type { HookOutput } from "./codec.js";

export type MergedDecision = "allow" | "ask" | "deny" | "none";

export interface MergedHookOutcome {
  decision: MergedDecision;
  reason?: string;
  stop: boolean;
  stopReason?: string;
  additionalContext: string[];
  systemMessages: string[];
}

function rank(decision: HookOutput["decision"]): number {
  switch (decision) {
    case "deny":
    case "block":
      return 3;
    case "ask":
      return 2;
    case "approve":
    case "allow":
      return 1;
    default:
      return 0;
  }
}

function decisionForRank(maxRank: number): MergedDecision {
  switch (maxRank) {
    case 3:
      return "deny";
    case 2:
      return "ask";
    case 1:
      return "allow";
    default:
      return "none";
  }
}

export function mergeHookOutputs(outputs: HookOutput[]): MergedHookOutcome {
  let maxRank = 0;
  const reasonsByRank = new Map<number, string[]>();
  let stop = false;
  let stopReason: string | undefined;
  const additionalContext: string[] = [];
  const systemMessages: string[] = [];

  for (const out of outputs) {
    const r = rank(out.decision);
    if (r > maxRank) maxRank = r;
    if ((r === 3 || r === 2) && out.reason !== undefined && out.reason.length > 0) {
      const list = reasonsByRank.get(r) ?? [];
      list.push(out.reason);
      reasonsByRank.set(r, list);
    }
    if (out.continue === false && !stop) {
      stop = true;
      if (out.stopReason !== undefined) stopReason = out.stopReason;
    }
    if (out.additionalContext !== undefined && out.additionalContext.length > 0) {
      additionalContext.push(out.additionalContext);
    }
    if (out.systemMessage !== undefined && out.systemMessage.length > 0) {
      systemMessages.push(out.systemMessage);
    }
  }

  const reasons = reasonsByRank.get(maxRank) ?? [];
  return {
    decision: decisionForRank(maxRank),
    ...(reasons.length > 0 ? { reason: reasons.join("\n\n") } : {}),
    stop,
    ...(stopReason !== undefined ? { stopReason } : {}),
    additionalContext,
    systemMessages,
  };
}
