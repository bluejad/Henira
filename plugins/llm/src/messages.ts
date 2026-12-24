// 引擎消息 → AI SDK 消息（D-040：适配器是唯一翻译点；P1 不变量保证此处可从日志重建）。
// system 角色不进 messages 数组——AI SDK 拒收（InvalidPromptError），单独走 streamText
// 的 instructions 选项（toAiInstructions）；这是真模型 smoke 揪出的映射层缺陷（mock 不经此层）。
// 思维链回传（思考档批 2026-11-19）：本次请求开思考且模型声明 interleaved（reasoning_content）
// 时，历史 assistant 消息拼一个 reasoning part——AI SDK openai-compatible 会自动发
// reasoning_content；关思考 = 全剥（严格网关安全）。2026-11-26 真 key 采样未复现
// 「带 tool_calls 不回传 400」（deepseek-v4-flash 思考开 / 网关 deepseek-v4.1-flash 均 200）——
// 回传保留为多轮一致性，非端点硬要求。

import type { ModelMessage } from "@henira/protocol";
import type { ModelMessage as AiModelMessage, ToolResultPart } from "ai";

/** system 块合并为 instructions 文本（多块按序空行连接；无 system = 空串，调用方据此省略选项） */
export function toAiInstructions(messages: readonly ModelMessage[]): string {
  return messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
}

/** 读图水合的合成 user 消息（图片块）攒后归并：OpenAI-compatible 协议要求 assistant 的
 * tool_calls 之后**连续**跟完所有 tool 消息——中间插 user = 网关报「Tool result is missing」
 * （2026-12-24 活体实锚）。合成消息统一排到本组 tool 消息末尾。 */
interface MappedMessage {
  /** 直接映射的消息（tool / assistant / user） */
  head: AiModelMessage[];
  /** 该条产生的读图合成 user 消息（攒起，归并到 tool 组末尾） */
  synthetic: AiModelMessage[];
}

export function toAiMessages(
  messages: readonly ModelMessage[],
  opts?: { echoReasoning?: boolean },
): AiModelMessage[] {
  const echo = opts?.echoReasoning === true;
  const out: AiModelMessage[] = [];
  let pendingSynthetic: AiModelMessage[] = [];
  const flushSynthetic = (): void => {
    if (pendingSynthetic.length > 0) {
      out.push(...pendingSynthetic);
      pendingSynthetic = [];
    }
  };
  for (const mapped of messages.map((message) => mapMessage(message, echo))) {
    if (mapped.head.length > 0 && mapped.head[0].role === "tool") {
      // 还在 assistant 的 tool 组内——合成消息继续攒
      out.push(...mapped.head);
    } else {
      // 离开 tool 组（新的 assistant / 真实 user / 结尾）——合成消息排到组尾
      flushSynthetic();
      out.push(...mapped.head);
    }
    pendingSynthetic.push(...mapped.synthetic);
  }
  flushSynthetic();
  return out;
}

function mapMessage(message: ModelMessage, echo: boolean): MappedMessage {
  switch (message.role) {
    case "system":
      return { head: [], synthetic: [] }; // 不进 messages——见 toAiInstructions
    case "user":
      // 附件（图片 / 文件进模型上下文）随 M4 附件批定稿后扩展；M2 文本会话
      return { head: [{ role: "user", content: message.content }], synthetic: [] };
    case "assistant": {
      // 思维链 part（echo 关闭 = 空——不回传；历史消息缺 reasoning 也跳过）
      const reasoningParts =
        echo && message.reasoning !== undefined && message.reasoning !== ""
          ? [{ type: "reasoning" as const, text: message.reasoning }]
          : [];
      if (!message.toolCalls || message.toolCalls.length === 0) {
        if (reasoningParts.length === 0) {
          return { head: [{ role: "assistant", content: message.content }], synthetic: [] };
        }
        return {
          head: [
            {
              role: "assistant",
              content: [
                ...reasoningParts,
                ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
              ],
            },
          ],
          synthetic: [],
        };
      }
      return {
        head: [
          {
            role: "assistant",
            content: [
              ...reasoningParts,
              ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
              ...message.toolCalls.map((call) => ({
                type: "tool-call" as const,
                toolCallId: call.callId,
                toolName: call.name,
                // 日志侧 arguments 恒为模型原始 JSON 文本（P3-1）；此处解析回对象上送。
                // 解析失败 = 会话账本被外部改坏，fail-loud 不静默（P2 降级必须可见）。
                input: JSON.parse(call.arguments),
              })),
            ],
          },
        ],
        synthetic: [],
      };
    }
    case "tool": {
      // 读图水合块（D-108 §1.3；活体验收修正 2026-12-24）：OpenAI-compatible 协议的
      // tool 消息不支持 image content——AI SDK 转换层把 tool-result file part 拼成
      // base64 文本（glm-5.3-flash 与 deepseek 视觉模型双活体实锚：模型只见
      // 「一串字母数字编码」）。图片改走合成 user 消息 image part（归并到 tool 组
      // 末尾——见 toAiMessages）——转换层原生翻 image_url，兼容端点全吃；[ZCode]
      // 读图分支同构（工具结果后以独立图片块续进上下文）。无水合（默认路径）零变化。
      if (message.images !== undefined && message.images.length > 0) {
        const part: ToolResultPart = {
          type: "tool-result",
          toolCallId: message.callId,
          toolName: message.name,
          output: message.isError
            ? { type: "error-text", value: message.content }
            : { type: "text", value: message.content },
        };
        return {
          head: [{ role: "tool", content: [part] }],
          synthetic: [
            {
              role: "user",
              content: [
                ...message.images.map((image) => ({
                  type: "image" as const,
                  image: image.data,
                })),
                {
                  type: "text" as const,
                  text: `[Tool result image(s) from ${message.name} call ${message.callId}]`,
                },
              ],
            },
          ],
        };
      }
      const part: ToolResultPart = {
        type: "tool-result",
        toolCallId: message.callId,
        toolName: message.name,
        output: message.isError
          ? { type: "error-text", value: message.content }
          : { type: "text", value: message.content },
      };
      return { head: [{ role: "tool", content: [part] }], synthetic: [] };
    }
    default:
      // 封闭联合兜底：新角色加入 protocol 时编译在此报错（P3 封闭判别联合纪律）
      throw new Error(`unreachable message role: ${JSON.stringify(message)}`);
  }
}
