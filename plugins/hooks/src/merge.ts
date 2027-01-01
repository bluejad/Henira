// 多钩子折叠（dsh HP-merge.ts:34-99 逐条同构，hooks.md §4.1）：最严者胜
// deny > ask > allow（block≡deny、approve≡allow）；reason 只取胜方等级、\n\n 连接；
// continue:false 首个 sticky；additionalContext / systemMessage 按钩子序累积。

import type { HookOutput } from "./codec.js";

/** 单条 additionalContext 帽（hooks.md §10.5 ③ 注入预算上篇；2027-01 SDK 缝批落码）：
 *  超长截断留尾注——钩子是任意进程，一条坏钩子返回几 MB 文本就能毒爆模型上下文；
 *  参照家同值：CC 单条 10K 截断、ZCode 单条 10K 落盘。回合合计预算归 loop 注入点
 *  （TURN_HOOK_CONTEXT_BUDGET，两帽分工：本帽保单条不撑爆、彼帽保回合合计有界）。 */
export const HOOK_CONTEXT_MAX_CHARS = 10_000;

/** 超帽截断的尾部标记（截断可见性——读得出「这话被剪过」，不装完整） */
const TRUNCATION_MARK = "…[truncated]";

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
      const ctx = out.additionalContext;
      additionalContext.push(
        ctx.length > HOOK_CONTEXT_MAX_CHARS
          ? ctx.slice(0, HOOK_CONTEXT_MAX_CHARS) + TRUNCATION_MARK
          : ctx,
      );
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
