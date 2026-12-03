// plugin-subagent-tools 工具件（M5 批 1，subagent.md §5）：subagent / list_agents /
// wait_agent / interrupt_agent 四工具（send_message / subagent_fork 随批 2）。
// 注入 ['subagents', 'session', 'config']：config 只为 modelSelection 开关（关 = model
// 参数从 schema 消失，dsh 式整体关闭）；wait_agent 经 subagents.waitInput——工具件不直接
// inject loop（§14）。派发不过审批（isConcurrencySafe + 权限检查下沉到子代理的工具，
// subagent.md §5.7）。描述是静态文本；工种列表与派发指引由服务件写 system/message。
// 无名定义（ask-user 同款——工具件占槽无意义，register 即使命达成）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type SubagentSettings,
  type ToolDefinition,
  type ToolResult,
  WAIT_AGENT_DEFAULT_MS,
  WAIT_AGENT_MAX_MS,
  WAIT_AGENT_MIN_MS,
} from "@henira/protocol";

/** 调用级 model 的护栏文案（subagent.md §5.1 取 opencode / dsh 两家口径） */
const MODEL_PARAM_NOTE =
  "provider/model override for this subagent. NEVER set this unless the user explicitly asks for a particular model.";

export function subagentToolsPlugin(): ServiceDefinition {
  return {
    inject: ["subagents", "config", "tools"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const subagents = cx.get("subagents");
      const config = cx.get("config");
      const tools = cx.get("tools");

      // modelSelection（§18，缺省开）：false = 调用级 model 整体关闭，参数从 schema 消失。
      // schema 随装配定格——改开关新会话生效（装配每会话执行）
      const settings = (await config.get<SubagentSettings>("plugin-subagent")) ?? {};
      const modelSelectable = settings.modelSelection !== false;

      const dispatch: ToolDefinition = {
        name: "subagent",
        description:
          "Launch a background subagent: an independent session with its own context window, ledger and tool face. " +
          "The subagent cannot see this conversation — write a self-contained prompt containing every fact, file path and constraint it needs. " +
          "It cannot spawn further subagents and cannot ask you or the user questions; missing facts go into its final report. " +
          "The tool result only confirms the launch — the final report arrives later as a notice in your context. " +
          "Dispatch independent tasks together in one message so they run concurrently.",
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            description: {
              type: "string",
              minLength: 1,
              maxLength: 120,
              description: "Short label (3-5 words) for UI and the child session title.",
            },
            prompt: {
              type: "string",
              minLength: 1,
              description: "The task. Must be self-contained: the subagent sees nothing else.",
            },
            agent: {
              type: "string",
              description:
                "Subagent kind (see the available kinds in your context). Defaults to general-purpose.",
            },
            name: {
              type: "string",
              pattern: "^[a-z0-9][a-z0-9-]{0,31}$",
              description:
                "Unique name for this session; defaults to the next free agent-N. Must not collide with any past subagent of this session.",
            },
            ...(modelSelectable
              ? { model: { type: "string", description: MODEL_PARAM_NOTE } }
              : {}),
          },
          required: ["description", "prompt"],
          additionalProperties: false,
        },
        async execute(args, toolCtx): Promise<ToolResult> {
          const input = args as {
            description: string;
            prompt: string;
            agent?: string;
            name?: string;
            model?: string;
          };
          const result = await subagents.dispatch({
            turn: "",
            callId: toolCtx.callId ?? "",
            description: input.description,
            prompt: input.prompt,
            agent: input.agent,
            name: input.name,
            model: input.model,
          });
          // 模型可见文本（subagent.md §5.1）：不返回最终答案——报告走 notice
          return {
            content:
              result.status === "queued"
                ? `queued subagent ${result.name} (concurrency limit reached; it will start when a slot frees)`
                : `started subagent ${result.name}`,
          };
        },
      };

      const fork: ToolDefinition = {
        name: "subagent_fork",
        description:
          "Launch a background subagent that starts from a copy of this conversation up to its last completed turn (the in-flight turn is not included), then works on the given task in its own session. " +
          "Use it to continue from this context with a different angle, agent kind or tool face. " +
          "The forked prefix is captured once at launch; later changes here are not synchronized. " +
          "The tool result only confirms the launch — the final report arrives later as a notice.",
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            description: {
              type: "string",
              minLength: 1,
              maxLength: 120,
              description: "Short label (3-5 words) for UI and the child session title.",
            },
            prompt: {
              type: "string",
              minLength: 1,
              description:
                "The task, on top of the inherited conversation prefix. Be explicit about what the fork should do differently.",
            },
            agent: {
              type: "string",
              description:
                "Subagent kind (see the available kinds in your context). Defaults to general-purpose.",
            },
            name: {
              type: "string",
              pattern: "^[a-z0-9][a-z0-9-]{0,31}$",
              description:
                "Unique name for this session; defaults to the next free agent-N. Must not collide with any past subagent of this session.",
            },
            ...(modelSelectable
              ? { model: { type: "string", description: MODEL_PARAM_NOTE } }
              : {}),
          },
          required: ["description", "prompt"],
          additionalProperties: false,
        },
        async execute(args, toolCtx): Promise<ToolResult> {
          const input = args as {
            description: string;
            prompt: string;
            agent?: string;
            name?: string;
            model?: string;
          };
          const result = await subagents.dispatch({
            turn: "",
            callId: toolCtx.callId ?? "",
            description: input.description,
            prompt: input.prompt,
            agent: input.agent,
            name: input.name,
            model: input.model,
            fork: true,
          });
          return {
            content:
              result.status === "queued"
                ? `queued subagent ${result.name} (concurrency limit reached; it will start when a slot frees)`
                : `started subagent ${result.name}`,
          };
        },
      };

      const listAgents: ToolDefinition = {
        name: "list_agents",
        description:
          "List the subagents of this session (running first, newest first) with capacity info, " +
          "plus a non-blocking activity snapshot of each running subagent (last progress time and tools in flight). " +
          "Use it to glance at what your subagents are doing without waiting.",
        isConcurrencySafe: true,
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        async execute(): Promise<ToolResult> {
          const capacity = subagents.capacity();
          return {
            content: JSON.stringify({
              running: capacity.running + capacity.queued,
              limit: capacity.limit,
              agents: subagents.list(),
            }),
          };
        },
      };

      const waitAgent: ToolDefinition = {
        name: "wait_agent",
        description:
          'Yield and wait until any input is ready to enter at the next step boundary (a subagent result notice, or a user interjection). Returns {"timedOut":false} as soon as one is pending, {"timedOut":true} when the window closes. This tool never consumes the input and never returns reports — reports always arrive as notices. If all you would do afterwards is wait again, end your turn instead: the next result opens a new turn.',
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            timeoutMs: {
              type: "number",
              description: `How long to wait, ${WAIT_AGENT_MIN_MS}-${WAIT_AGENT_MAX_MS} ms. Defaults to ${WAIT_AGENT_DEFAULT_MS}.`,
            },
          },
          additionalProperties: false,
        },
        async execute(args, toolCtx): Promise<ToolResult> {
          const raw = (args as { timeoutMs?: unknown }).timeoutMs;
          const timeoutMs = raw === undefined ? WAIT_AGENT_DEFAULT_MS : Number(raw);
          if (
            !Number.isFinite(timeoutMs) ||
            timeoutMs < WAIT_AGENT_MIN_MS ||
            timeoutMs > WAIT_AGENT_MAX_MS
          ) {
            return {
              content: `[input] timeoutMs must be between ${WAIT_AGENT_MIN_MS} and ${WAIT_AGENT_MAX_MS}`,
              isError: true,
            };
          }
          const timedOut = await subagents.waitInput(timeoutMs, toolCtx.signal);
          return { content: JSON.stringify({ timedOut }) };
        },
      };

      const sendMessage: ToolDefinition = {
        name: "send_message",
        description:
          "Send a message to a subagent by name. If it is running, the message enters its queue and is delivered at its next step boundary (it does not interrupt the current tool). " +
          "If it has already settled, the subagent resumes from its own ledger with this message as a new turn — that consumes a concurrency slot and fails when all slots are busy. " +
          "Returns {ok:true}; the follow-up report still arrives as a notice.",
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", minLength: 1, description: "The subagent's name." },
            message: {
              type: "string",
              minLength: 1,
              description: "The message or supplementary instruction.",
            },
          },
          required: ["name", "message"],
          additionalProperties: false,
        },
        async execute(args): Promise<ToolResult> {
          const { name, message } = args as { name: string; message: string };
          await subagents.message(name, message);
          return { content: JSON.stringify({ ok: true }) };
        },
      };

      const interruptAgent: ToolDefinition = {
        name: "interrupt_agent",
        description:
          "Stop a subagent by name. A running subagent is aborted; a queued one is removed from the queue; " +
          "a settled one is unaffected. Returns immediately — the cancellation notice arrives asynchronously.",
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", minLength: 1, description: "The subagent's name." },
          },
          required: ["name"],
          additionalProperties: false,
        },
        async execute(args): Promise<ToolResult> {
          const name = (args as { name: string }).name;
          const ok = await subagents.interrupt(name, "model");
          if (!ok) {
            return { content: `[input] unknown subagent "${name}"`, isError: true };
          }
          return { content: JSON.stringify({ ok: true }) };
        },
      };

      tools.register(dispatch);
      tools.register(fork);
      tools.register(sendMessage);
      tools.register(listAgents);
      tools.register(waitAgent);
      tools.register(interruptAgent);
    },
  };
}
