// plugin-subagent-tools 工具件（M5 批 1，subagent.md §5）：缺省五工具——subagent /
// subagent_fork / send_message / list_agents / interrupt_agent。wait_agent 缺省**不注册**
// （2026-12-03 B+A：活体里 GLM 连传 timeoutMs=300000 守夜 2–5 分钟，纪律句劝不住——
// ZCode 同款先例是直接废弃阻塞等，只留「派完收工、结果通知开新回合」；设置 waitTool=true
// 才给，且窗口上限硬钳 60s（protocol WAIT_AGENT_MAX_MS））。
// 注入 ['subagents', 'session', 'config']：config 为 modelSelection / waitTool 开关（关 =
// 参数从 schema 消失 / 工具不注册，dsh 式整体关闭）；wait_agent 经 subagents.waitInput——
// 工具件不直接 inject loop（§14）。派发不过审批（isConcurrencySafe + 权限检查下沉到子代理
// 的工具，subagent.md §5.7）。描述是静态文本；工种列表与派发指引由服务件写 system/message。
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
      // waitTool（§5.5 二修，缺省关）：give the model a wait tool at all? 缺省不给——
      // 派完回合直接结束、报告通知开新回合（ZCode 弃阻塞等的同路）；显式开才注册。
      const waitToolEnabled = settings.waitTool === true;

      const dispatch: ToolDefinition = {
        name: "subagent",
        description:
          "Launch a background subagent: an independent session with its own context window, ledger and tool face. " +
          "The subagent cannot see this conversation — write a self-contained prompt containing every fact, file path and constraint it needs. " +
          "It cannot spawn further subagents and cannot ask you or the user questions; missing facts go into its final report. " +
          "The tool result only confirms the launch — the final report arrives later as a notice in your context. " +
          "Dispatch independent tasks together in one message so they run concurrently. " +
          "After dispatching, continue work that does not depend on the results, or end your turn — do not sleep or poll; " +
          "each report arrives as a notice and opens a new turn if yours has already ended.",
        isConcurrencySafe: true,
        inputSchema: {
          type: "object",
          properties: {
            description: {
              type: "string",
              minLength: 1,
              maxLength: 120,
              description:
                "Short label (3-5 words) for UI and the child session title. " +
                "Use the language of the user's current request.",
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
          "List the subagents of this session (running first, newest first) with capacity info (running/limit), " +
          "plus a non-blocking activity snapshot of each running subagent (last progress time and tools in flight). " +
          "While you remain active you are notified when a child finishes — there is no need to keep polling. " +
          "`running` only means a turn is executing; it does not indicate completion, success or failure. " +
          "After a context compaction, call this to see which subagents are still running. " +
          "Use it to glance at what your subagents are doing without waiting.",
        isConcurrencySafe: true,
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        async execute(): Promise<ToolResult> {
          const capacity = subagents.capacity();
          // 行裁成 dsh 形 {name, status, description, activity?}（2026-12-05 审查 ⑤）：
          // report 已在结算通知里给过，usage/childSessionId 模型用不上（控制工具全按名字）。
          // 排序兑现描述承诺「running 在前、新在前」——服务件 list() 的创建时间倒序是
          // 面板排序（2026-12-04 用户拍板），工具输出按 dsh 另排，两者互不牵动
          const agents = subagents
            .list()
            .sort(
              (a, b) =>
                Number(b.status === "running") - Number(a.status === "running") ||
                (b.startedAt ?? 0) - (a.startedAt ?? 0),
            )
            .map((agent) => ({
              name: agent.name,
              status: agent.status,
              description: agent.description,
              ...(agent.activity !== undefined ? { activity: agent.activity } : {}),
            }));
          return {
            content: JSON.stringify({
              running: capacity.running + capacity.queued,
              limit: capacity.limit,
              agents,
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
      // wait_agent 缺省不注册（B+A，2026-12-03）：模型拿不到它就只能「派完收工」，
      // 报告通知自动开新回合；显式 waitTool=true 才给（窗口上限 60s 已由常量钳死）
      if (waitToolEnabled) tools.register(waitAgent);
      tools.register(interruptAgent);
    },
  };
}
