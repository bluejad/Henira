// 报告提取 / 截断 / 通知包装（subagent.md §11 / §13.1）。
// 报告 = 本次 activation 最后一条非空 assistant 文本（最后一步只有 tool_use 时向前找）；
// 全空 → 空串（2026-12-15 修复批 #1：合成句退役——账实相符）。截断按 Unicode 码点（不劈代理对）。
// 通知正文 = dsh 句形（2026-12-05 审查批，主参考拍板）：一句总结 + 结束语原文。

import { promises as fs } from "node:fs";
import path from "node:path";
import type { TokenUsage } from "@henira/protocol";

/** 子账本文件名（与 plugins/session 同值；插件互不 import——check:deps 规则 2，就地复制） */
const SESSION_LOG_FILE = "session.v1.jsonl";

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
  // 全空 → 空串（subagent.md §11，2026-12-15 修复批 #1）：合成固定文案曾混进 settled 的
  // report 字段造成账实不符（下游无法区分「真没说」与「说了这句」）；「没有报告」由
  // status / stoppedBy 表达，通知路的 It left no closing message. 句形不变
  return "";
}

/** 码点截断（subagent.md §11：不切代理对） */
export function truncateReport(text: string, limit: number): { text: string; truncated: boolean } {
  const chars = [...text];
  if (chars.length <= limit) return { text, truncated: false };
  return { text: chars.slice(0, limit).join(""), truncated: true };
}

export interface NoticeFields {
  /** 子代理名（模型侧关联键：派发工具回执给的就是它） */
  name: string;
  status: string;
  report: string;
  /** 其余仍在跑的子代理（name + description），≤20 条；空 = 省略块 */
  stillRunning?: { name: string; description: string }[];
}

/** 结算通知正文（subagent.md §11 载荷形状；模型可见的 user-role 合成消息）。
 *  2026-12-05 审查批改 **dsh 句形**（主参考拍板，continuation-messages.ts:106-176 原句
 *  口径）：一句总结 + 结束语原文；`<subagent-result>` XML 壳（ZCode/opencode 形）退役，
 *  tool-use-id 等属性随之弃（名字即关联键，dsh 同）。stoppedBy 不进正文（dsh 不区分
 *  停止者；谁停的在登记簿与界面）。still-running 尾块保留（等纪律有真值：模型知道
 *  还有谁在跑就不空等）但改纯文本句式——与 dsh 的登记差异。 */
export function wrapNotice(fields: NoticeFields): string {
  const subject = `Background subagent ${fields.name}`;
  let summary: string;
  switch (fields.status) {
    case "completed":
      summary = `${subject} finished and will do no further work unless you send it more.`;
      break;
    case "error":
      summary = `${subject} failed before it finished.`;
      break;
    case "cancelled":
    case "interrupted":
      summary = `${subject} was stopped before it finished.`;
      break;
    default:
      summary = `${subject} ended abnormally (${fields.status}).`;
  }
  const closing =
    fields.report.trim() === ""
      ? "It left no closing message."
      : `Its closing message:\n${fields.report}`;
  const still =
    fields.stillRunning !== undefined && fields.stillRunning.length > 0
      ? `\n\nStill running in this session: ${fields.stillRunning
          .map((item) => `${item.name} (${item.description})`)
          .join(", ")}. Their reports will arrive as separate notices.`
      : "";
  return `${summary}\n${closing}${still}`;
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
  /** 全账本最后一次活动时刻（毫秒；空账本 0）——崩溃恢复的 endedAt 用它，不用恢复时刻 */
  lastActivity: number;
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
 *  usage = step/end 合计；toolUseCount = tool/call 计数；report = 全账本最后一条非空
 *  assistant 文本；durationMs = 首个 turn/start 到最后 turn/end 的跨度。
 *  收局判定（⑪，2026-12-05 审查）：**最后一个 turn/end 的回合 id = 最后一个 turn/start
 *  的回合 id** 才算收——续聊（新 activation）后再崩溃时最后 start 是新回合、最后 end
 *  还停在旧回合（id 不同），旧实现「有 turn/end 就算完」会把上一回合的结局误判成本局
 *  completed。回合内事件序不齐（assistant 可能落在同回合 start 前）——所以按回合 id 配对，
 *  不按事件切片。usage/toolUseCount/report 保持全账本口径。 */
export function childOutcomeFromLedger(
  events: readonly { type: string; time: number; data: unknown }[],
): ChildOutcome {
  let lastActivity = 0;
  let usage = emptyUsage();
  let toolUseCount = 0;
  let firstTurnStart: number | undefined;
  let lastStartTurn: string | undefined;
  let lastEnd: { turn: string; time: number; reason: string } | undefined;
  for (const event of events) {
    if (event.time > lastActivity) lastActivity = event.time;
    if (event.type === "turn/start") {
      if (firstTurnStart === undefined) firstTurnStart = event.time;
      lastStartTurn = String((event.data as { turn?: unknown }).turn ?? "");
    }
    if (event.type === "turn/end") {
      lastEnd = {
        turn: String((event.data as { turn?: unknown }).turn ?? ""),
        time: event.time,
        reason: String((event.data as { reason?: unknown }).reason ?? "completed"),
      };
    }
    if (event.type === "step/end") {
      usage = addUsage(usage, (event.data as { usage?: unknown }).usage);
    }
    if (event.type === "tool/call") toolUseCount += 1;
  }
  const finished =
    lastEnd !== undefined && lastStartTurn !== undefined && lastEnd.turn === lastStartTurn;
  return {
    finished,
    ...(finished && lastEnd !== undefined ? { reason: lastEnd.reason } : {}),
    report: extractReport(events),
    usage,
    toolUseCount,
    durationMs:
      finished && firstTurnStart !== undefined && lastEnd !== undefined
        ? Math.max(0, lastEnd.time - firstTurnStart)
        : 0,
    lastActivity,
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
