// deriveMessages 派生规则（session.md §4 已定稿）：纯函数、永不改日志。
// 顺序：key 去重（先于 surfaceOp）→ surfaceOp replace（先写生效、区间内跳过、
// 摘要消息插在区间起点）→ callId 配对（孤儿 tool/call 合成错误结果，防 400）→
// 无可见内容的 assistant 剔除（空完成/孤立 reasoning，防 provider 400）→
// 审批问答对 / 审计事件跳过 → reasoning 不回灌模型。

import type {
  ModelMessage,
  SessionAttachment,
  SessionEvent,
  SurfaceEntry,
  ToolCallDraft,
  ToolImageRef,
} from "@henira/protocol";
import { renderAttachmentHandleText } from "@henira/protocol";
import { overlaps, type ReplaceInterval, readSurfaceOp } from "./surface-op.js";

const MESSAGE_TYPES = new Set(["user/message", "system/message", "assistant/message"]);
const CALL_TYPES = new Set(["tool/call", "tool/result"]);
const ORPHAN_RESULT = "[no tool result recorded: the call was interrupted]";

/** 派生选项（D-108 §1.2）：sessionDirectory = 附件句柄文本的绝对路径素材（缺席 = 不注入
 *  句柄文本——老测试与纯形状消费者零牵动） */
export interface DeriveOptions {
  sessionDirectory?: string;
}

interface CallEntry {
  draft: ToolCallDraft;
  seq: number;
}

interface Anchor {
  seq: number;
  order: number;
  message: ModelMessage;
}

export function deriveSurface(
  events: readonly SessionEvent[],
  opts?: DeriveOptions,
): SurfaceEntry[] {
  const latestByKey = latestKeySeqs(events);
  const { intervals, acceptedByRecordSeq } = collectAcceptedIntervals(events);
  const isReplaced = (seq: number): boolean =>
    intervals.some((interval) => seq >= interval.startSeq && seq <= interval.endSeq);

  const anchors: Anchor[] = [];
  const pendingCalls = new Map<string, CallEntry>();
  let currentAssistant: Extract<ModelMessage, { role: "assistant" }> | null = null;

  for (const event of events) {
    if (event.ignorable === true) continue; // 不认识/声明可跳过 → 透明跳过（opaque）
    if (!MESSAGE_TYPES.has(event.type) && !CALL_TYPES.has(event.type)) continue;
    const key = readKey(event.data);
    if (key !== undefined && latestByKey.get(key) !== event.seq) continue; // 同名 key 旧条目

    const surfaceOp = readSurfaceOp(event.data);
    if (surfaceOp !== null) {
      const interval = acceptedByRecordSeq.get(event.seq);
      if (interval === undefined) continue; // 重叠败者：整条忽略（与写入裁决一致）
      // 滚动摘要（compaction.md §4.5 修订）：替换记录自身 seq 落在更晚被接受的区间内时，
      // 它同样退出表面——否则后到的区间罩不掉先前的摘要，摘要会一份份累积
      if (isReplaced(event.seq)) continue;
      // 替换：区间内全部事件被跳过（isReplaced），摘要消息插在区间起点
      currentAssistant = null;
      anchors.push({
        seq: interval.startSeq,
        order: anchors.length,
        message: toMessage(event, opts?.sessionDirectory),
      });
      continue;
    }
    if (isReplaced(event.seq)) continue;

    if (event.type === "tool/call") {
      const data = event.data as ToolCallEventData;
      const entry: CallEntry = {
        draft: { callId: data.callId, name: data.name, arguments: data.arguments },
        seq: event.seq,
      };
      pendingCalls.set(data.callId, entry);
      if (currentAssistant !== null) {
        if (currentAssistant.toolCalls === undefined) currentAssistant.toolCalls = [];
        currentAssistant.toolCalls.push(entry.draft);
      }
      continue;
    }
    if (event.type === "tool/result") {
      const data = event.data as ToolResultEventData;
      const entry = pendingCalls.get(data.callId);
      if (entry === undefined) continue; // 孤儿 result：审计事实，不进模型历史
      pendingCalls.delete(data.callId);
      // 读图引用透传（D-108 §1.2.3）：账本 meta.imageRef → 模型面 imageRef——请求装配时
      // 按它从盘水合（loop step），冷恢复不改历史前缀（ZCode pathReferenceText 同纪律）
      anchors.push({
        seq: event.seq,
        order: anchors.length,
        message: {
          role: "tool",
          callId: data.callId,
          name: entry.draft.name,
          content: data.content,
          isError: data.isError,
          ...(data.meta?.imageRef !== undefined ? { imageRef: data.meta.imageRef } : {}),
        },
      });
      continue;
    }

    const message = toMessage(event, opts?.sessionDirectory);
    anchors.push({ seq: event.seq, order: anchors.length, message });
    currentAssistant = message.role === "assistant" ? message : null;
  }

  // 孤儿 tool/call（无 result）→ 派生时合成错误结果，锚在 call 位置（紧跟 assistant）
  for (const [callId, entry] of pendingCalls) {
    anchors.push({
      seq: entry.seq,
      order: anchors.length,
      message: {
        role: "tool",
        callId,
        name: entry.draft.name,
        content: ORPHAN_RESULT,
        isError: true,
      },
    });
  }

  anchors.sort((a, b) => a.seq - b.seq || a.order - b.order);
  return (
    anchors
      .map((anchor) => ({ seq: anchor.seq, message: anchor.message }))
      // 无可见内容的 assistant（正文空白且无工具调用）不进派生历史：Kimi/Moonshot 等端点
      // 直接 400「the message at position N with role 'assistant' must not be empty」
      // （2026-11-27 活体：agnes 返回空完成落账后切模型，下一次请求被拒）。ZCode 核心投影
      // 同样删除孤立 reasoning / signed-only / 纯空白回复；工具轮正文为空但有 tool_calls，保留。
      .filter((entry) => {
        const message = entry.message;
        return !(
          message.role === "assistant" &&
          message.content.trim() === "" &&
          (message.toolCalls === undefined || message.toolCalls.length === 0)
        );
      })
  );
}

/** 模型历史（session.md §4）：表面的去 seq 投影——deriveMessages 与计量器共用同一份折叠（I-1） */
export function deriveMessages(
  events: readonly SessionEvent[],
  opts?: DeriveOptions,
): ModelMessage[] {
  return deriveSurface(events, opts).map((entry) => entry.message);
}

interface ToolCallEventData {
  callId: string;
  name: string;
  arguments: string;
}

interface ToolResultEventData {
  callId: string;
  content: string;
  isError: boolean;
  /** 带外元数据（P4；loop 落账）——imageRef = 读图引用（D-108 §1.2.3） */
  meta?: { imageRef?: ToolImageRef };
}

function toMessage(event: SessionEvent, sessionDirectory?: string): ModelMessage {
  const data = event.data as {
    content: string;
    modelText?: string;
    attachments?: SessionAttachment[];
    reasoning?: string;
  };
  switch (event.type) {
    case "user/message": {
      const baseContent = data.modelText ?? data.content;
      // 附件句柄文本（D-108 §1.2，模型面唯一附件可见面）：模型永不收附件字节——
      // 引用在请求装配时投影成路径句柄，模型按需用文件工具读。只进模型面（content
      // 合成文本），展示行（projection）不受影响；缺席 sessionDirectory 不注入（老测试零牵动）
      const handleText =
        data.attachments !== undefined &&
        data.attachments.length > 0 &&
        sessionDirectory !== undefined
          ? renderAttachmentHandleText(data.attachments, sessionDirectory)
          : undefined;
      return {
        role: "user",
        // 展示/模型面分离（commands 三次修订）：模型面优先合成文本，缺席回落展示原文
        content: handleText !== undefined ? `${baseContent}\n\n${handleText}` : baseContent,
        ...(data.attachments !== undefined && { attachments: data.attachments }),
      };
    }
    case "system/message":
      return { role: "system", content: data.content };
    case "assistant/message":
      // 思维链随消息带上（llm 层按「本次开思考 + 模型 interleaved 声明」条件回传；
      // 2026-11-19 思考档批。2026-11-26 真 key 采样未复现「带 tool_calls 不回传
      // reasoning_content 会 400」——回传保留为多轮一致性，非端点硬要求）
      return {
        role: "assistant",
        content: data.content,
        ...(typeof data.reasoning === "string" && data.reasoning !== ""
          ? { reasoning: data.reasoning }
          : {}),
      };
    default:
      throw new Error(`not a message event: ${event.type}`);
  }
}

/** key 去重候选：同名 key 取 seq 最大者（日志按 seq 升序，取最后即可） */
function latestKeySeqs(events: readonly SessionEvent[]): Map<string, number> {
  const latest = new Map<string, number>();
  for (const event of events) {
    const key = readKey(event.data);
    if (key !== undefined) latest.set(key, event.seq);
  }
  return latest;
}

function readKey(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const key = (data as { key?: unknown }).key;
  return typeof key === "string" ? key : undefined;
}

/** 已接受的替换区间（seq 升序、先写生效）；返回区间表 + 记录 seq → 区间映射 */
function collectAcceptedIntervals(events: readonly SessionEvent[]): {
  intervals: ReplaceInterval[];
  acceptedByRecordSeq: Map<number, ReplaceInterval>;
} {
  const intervals: ReplaceInterval[] = [];
  const acceptedByRecordSeq = new Map<number, ReplaceInterval>();
  for (const event of events) {
    const surfaceOp = readSurfaceOp(event.data);
    if (surfaceOp === null) continue;
    if (overlaps(intervals, surfaceOp)) continue; // 败者
    intervals.push(surfaceOp);
    acceptedByRecordSeq.set(event.seq, surfaceOp);
  }
  return { intervals, acceptedByRecordSeq };
}
