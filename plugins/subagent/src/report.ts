// 报告提取 / 截断 / 通知包装（subagent.md §11 / §13.1）。
// 报告 = 本次 activation 最后一条非空 assistant 文本（最后一步只有 tool_use 时向前找）；
// 全空 → 固定文案（opencode NO_TEXT 同款）。截断按 Unicode 码点（不劈代理对）。
// 通知正文全字段与报告正文 XML 转义——报告里出现 </subagent-result> 也只是一段文字。

import { promises as fs } from "node:fs";
import path from "node:path";
import type { TokenUsage } from "@henira/protocol";

/** 子账本文件名（与 plugins/session 同值；插件互不 import——check:deps 规则 2，就地复制） */
const SESSION_LOG_FILE = "session.v1.jsonl";

/** 空报告固定文案（subagent.md §11） */
export const EMPTY_REPORT_TEXT = "Subagent completed without a text response.";

interface AssistantMessageData {
  content?: unknown;
}

/** 从子账本事件提取最后一条非空 assistant 文本 */
export function extractReport(events: readonly { type: string; data: unknown }[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.type !== "assistant/message") continue;
    const content = (event.data as AssistantMessageData).content;
    if (typeof content === "string" && content.trim() !== "") return content;
  }
  return EMPTY_REPORT_TEXT;
}

/** 码点截断（subagent.md §11：不切代理对） */
export function truncateReport(text: string, limit: number): { text: string; truncated: boolean } {
  const chars = [...text];
  if (chars.length <= limit) return { text, truncated: false };
  return { text: chars.slice(0, limit).join(""), truncated: true };
}

/** XML 属性 / 文本安全转义（五个实体足够——ZCode 通知同口径） */
export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export interface NoticeFields {
  name: string;
  agent: string;
  childSessionId: string;
  status: string;
  stoppedBy?: string;
  /** 派发它的 tool/call id（模型把结果对回 subagent 调用） */
  toolUseId: string;
  report: string;
  /** 其余仍在跑的子代理（name + description），≤20 条；空 = 省略块 */
  stillRunning?: { name: string; description: string }[];
}

/** 结算通知正文（subagent.md §11 载荷形状）：模型可见的 user-role 合成消息 */
export function wrapNotice(fields: NoticeFields): string {
  const attrs = [
    `name="${escapeXml(fields.name)}"`,
    `agent="${escapeXml(fields.agent)}"`,
    `child="${escapeXml(fields.childSessionId)}"`,
    `status="${escapeXml(fields.status)}"`,
    ...(fields.stoppedBy !== undefined ? [`stopped-by="${escapeXml(fields.stoppedBy)}"`] : []),
    `tool-use-id="${escapeXml(fields.toolUseId)}"`,
  ].join(" ");
  const still =
    fields.stillRunning !== undefined && fields.stillRunning.length > 0
      ? `\n<still-running>\n${fields.stillRunning
          .map((item) => `- ${escapeXml(item.name)}: ${escapeXml(item.description)}`)
          .join("\n")}\n</still-running>`
      : "";
  return `<subagent-result ${attrs}>\n${escapeXml(fields.report)}\n</subagent-result>${still}`;
}

/** 子账本事件粗读（恢复 / 报告提取用）：不取锁、不修理——子账本只是事实源，读不出 = 空表 */
export async function readChildLedger(
  childDir: string,
): Promise<{ type: string; time: number; data: Record<string, unknown> }[]> {
  try {
    const raw = await fs.readFile(path.join(childDir, SESSION_LOG_FILE), "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim() !== "")
      .slice(1) // 首行 header
      .flatMap((line) => {
        try {
          const event = JSON.parse(line) as { type?: unknown; time?: unknown; data?: unknown };
          if (typeof event.type !== "string") return [];
          return [
            {
              type: event.type,
              time: typeof event.time === "number" ? event.time : 0,
              data: (event.data ?? {}) as Record<string, unknown>,
            },
          ];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

export interface ChildOutcome {
  /** 最终回合是否已收（turn/end 在场）——false = 死在回合中途（重启收口 interrupted） */
  finished: boolean;
  /** 最后一个 turn/end 的 reason（无回合 = undefined） */
  reason?: string;
  report: string;
  usage: TokenUsage;
  toolUseCount: number;
  durationMs: number;
}

function emptyUsage(): TokenUsage {
  return { inputTokens: 0, outputTokens: 0 };
}

function addUsage(a: TokenUsage, b: unknown): TokenUsage {
  const step = (b ?? {}) as Record<string, unknown>;
  const num = (value: unknown): number => (typeof value === "number" ? value : 0);
  return {
    inputTokens: (a.inputTokens ?? 0) + num(step.inputTokens),
    outputTokens: (a.outputTokens ?? 0) + num(step.outputTokens),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + num(step.cacheReadTokens),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + num(step.cacheWriteTokens),
    reasoningTokens: (a.reasoningTokens ?? 0) + num(step.reasoningTokens),
  };
}

/** 子账本 → 结算原料（恢复路；活活跑的子代理走 ChildSettlement 直通，不经本函数）：
 *  usage = step/end 合计；toolUseCount = tool/call 计数；durationMs = 首个 turn/start 到
 *  最后 turn/end 的跨度（多 activation 的续聊是批 2——批 1 单 activation 近似精确） */
export function childOutcomeFromLedger(
  events: readonly { type: string; time: number; data: unknown }[],
): ChildOutcome {
  let firstTurnStart: number | undefined;
  let lastTurnEnd: { time: number; reason: string } | undefined;
  let usage = emptyUsage();
  let toolUseCount = 0;
  for (const event of events) {
    if (event.type === "turn/start" && firstTurnStart === undefined) firstTurnStart = event.time;
    if (event.type === "turn/end") {
      lastTurnEnd = {
        time: event.time,
        reason: String((event.data as { reason?: unknown }).reason ?? "completed"),
      };
    }
    if (event.type === "step/end") {
      usage = addUsage(usage, (event.data as { usage?: unknown }).usage);
    }
    if (event.type === "tool/call") toolUseCount += 1;
  }
  return {
    finished: lastTurnEnd !== undefined,
    ...(lastTurnEnd !== undefined ? { reason: lastTurnEnd.reason } : {}),
    report: extractReport(events),
    usage,
    toolUseCount,
    durationMs:
      firstTurnStart !== undefined && lastTurnEnd !== undefined
        ? Math.max(0, lastTurnEnd.time - firstTurnStart)
        : 0,
  };
}

/** 账本事件切片 → ChildSettlement（宿主 agentHost 消费：run() 结束后把本 activation 的
 *  事件切片折成结算；恢复路（reconcile）先把子账本读成同形事件列表再走同一函数）。
 *  interruptReason 在场 = 显式停止：user/model → cancelled；system → interrupted；
 *  否则按最后 turn/end reason 映射。 */
export function childSettlementFromEvents(
  events: readonly { type: string; time: number; data: unknown }[],
  interruptReason?: "user" | "model" | "system",
): {
  status: "completed" | "error" | "cancelled" | "interrupted";
  stoppedBy?: "user" | "model" | "system";
  report: string;
  usage: TokenUsage;
  toolUseCount: number;
  durationMs: number;
  error?: string;
} {
  const outcome = childOutcomeFromLedger(events);
  let status: "completed" | "error" | "cancelled" | "interrupted";
  let stoppedBy: "user" | "model" | "system" | undefined;
  if (interruptReason === "user" || interruptReason === "model") {
    status = "cancelled";
    stoppedBy = interruptReason;
  } else if (interruptReason === "system") {
    status = "interrupted";
    stoppedBy = "system";
  } else if (outcome.finished) {
    status = outcomeStatusOf(outcome.reason ?? "completed");
    stoppedBy = undefined;
  } else {
    status = "interrupted";
    stoppedBy = "system";
  }
  return {
    status,
    ...(stoppedBy !== undefined ? { stoppedBy } : {}),
    report: outcome.report,
    usage: outcome.usage,
    toolUseCount: outcome.toolUseCount,
    durationMs: outcome.durationMs,
    ...(status === "error" && outcome.reason === "error"
      ? { error: outcome.report.slice(0, 500) }
      : {}),
  };
}

function outcomeStatusOf(reason: string): "completed" | "error" | "interrupted" {
  if (reason === "completed" || reason === "max-tokens") return "completed";
  if (reason === "error") return "error";
  return "interrupted";
}
