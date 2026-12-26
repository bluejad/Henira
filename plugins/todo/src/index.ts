// plugin-todo（D-099 / todo.md）：任务清单件——模型自维护执行清单。
// todo_write 全量重写落账本 `todo/write` 事件（ignorable: true，session 包注册为
// 基础事件 I-11）；清单跨回合持久、回合打断不自动收口（新回合重注入权威态 +
// 催更 cadence，两机制走 loop/pre-step 缝、不落账本）。不占服务槽（无跨包消费者，
// breaker 无名件先例）。与 dsh 的唯一显式偏离 = 不随 turn/start 清空（D-099 修订注）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type PreStepValue,
  systemReminder,
  TODO_REMINDER_STEP_INTERVAL,
  type TodoInjectEventData,
  type TodoInjectReason,
  type TodoItem,
  type TodoSettings,
  type TodoWriteEventData,
  type ToolDefinition,
  type ToolResult,
  type UserPromptGateValue,
} from "@henira/protocol";

const STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "completed", "cancelled"]);

/** 常驻系统块的账本 key（session.md §4：同名最新者胜；本件只在缺席时补一次） */
const TODO_POLICY_KEY = "todo/policy";

/** 常驻系统块正文（模型每回合可见；D-050 第 2 款：引擎/插件提示词英文。
 *  为什么不用工具描述：活体三测证明描述层（含"3 次以上工具调用就先写清单"与改名
 *  `todo_write`）都不能让模型自发建清单——系统块是唯一有效的杠杆位置。 */
const TODO_POLICY =
  "Planning discipline: before you start, judge whether the job needs more than one look — " +
  "several files or directories to inspect, more than one search or command to run, or any work " +
  "you would describe in more than one step. If so, record the plan with the todo_write tool " +
  "before the first tool call and keep it updated as you go, so the user can see progress. Mark " +
  "an item completed as soon as it is done, keep exactly one item in progress, and rewrite the " +
  "list when the mainline changes. Skip it only when the whole job is a single read, a single " +
  "lookup, or one command.";

/** 提醒包裹（2026-12-13 缓存修正）：尾部 user 消息 + 标签，与 dsh / ZCode 同形。
 *  为什么不用 system 角色：适配器把全部 system 块拼成 instructions（请求第 0 位），
 *  每条提醒都会改写前缀 → 整个对话按全价重算（实测 7 次注入 6 次缓存归零）。
 *  （P1-A 复审 2026-12-18 收编为协议公共件 systemReminder——hooks 注入同坑同修） */
const wrapReminder = systemReminder;

/** todo_write 工具定义（todo.md §4）：schema 校验（枚举 / min(1)）由 registry 的 ajv
 *  免费提供；语义校验（去重 / ≤1 in_progress）在 execute 内、结构化错误回模型重发 */
function makeWriteTodo(execute: (todos: TodoItem[]) => Promise<ToolResult>): ToolDefinition {
  return {
    name: "todo_write",
    description:
      "Write the full task list for the current mainline. Before starting a task that will " +
      "need 3 or more tool calls (or touches several files), write the list first — one item " +
      "per step, and keep it updated as you go so the user can see progress. Skip it for " +
      "single-step or one-shot tasks. Send the complete list on every call — it replaces the " +
      "previous one. Keep exactly one item in_progress while working; mark items completed " +
      "immediately when done. Starting a new task = rewrite the list (stale unrelated " +
      "items → cancelled).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        todos: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              content: { type: "string", minLength: 1 },
              status: {
                type: "string",
                enum: ["pending", "in_progress", "completed", "cancelled"],
              },
            },
            required: ["content", "status"],
          },
        },
      },
      required: ["todos"],
    },
    // 并发安全 + 默认放行（D-039）：只追加自有事件，不碰文件 / 网络 / 进程；会话 append
    // 本身串行化，批内两次调用 last-write-wins、不会交错损坏。若不标，ask 权限模式下
    // 模型每更新一次进度都要人点一次审批卡（回合卡死），这是它的正常高频用法
    isConcurrencySafe: true,
    execute: async (args) => execute(args.todos as TodoItem[]),
  };
}

function summarize(todos: TodoItem[]): string {
  const count = (status: TodoItem["status"]): number =>
    todos.filter((item) => item.status === status).length;
  const lines = todos.map((item) => `- [${item.status}] ${item.content}`);
  return (
    `Todo list updated (${todos.length} item(s): ${count("completed")} completed, ` +
    `${count("in_progress")} in progress, ${count("pending")} pending, ` +
    `${count("cancelled")} cancelled):\n${lines.join("\n")}`
  );
}

function renderAuthoritative(todos: TodoItem[]): string {
  const lines = todos.map((item, index) => `${index + 1}. [${item.status}] ${item.content}`);
  return (
    "Current todo state (authoritative; rewrite via todo_write when the mainline " +
    "changes; stale unrelated items → cancelled):\n" +
    lines.join("\n")
  );
}

export interface TodoPluginOptions {
  /** 催更间隔（步）；缺省 TODO_REMINDER_STEP_INTERVAL（24），settings 可配（todo.md §5） */
  reminderStepInterval?: number;
}

/** 官方任务清单件（D-099）：不占槽位；inject session（落账）+ tools（注册工具）+
 *  config（催更间隔）——无 loop 服务依赖（pre-step 缝经总线，不需要 loop 服务对象） */
export function todoPlugin(options: TodoPluginOptions = {}): ServiceDefinition {
  return {
    // 具名（D-109）：pre-step 监听器入可盖清单——owner 必须可认领（匿名件会被误判第三方）
    name: "todo",
    inject: ["session", "tools", "config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const session = cx.get("session");
      const tools = cx.get("tools");
      const config = cx.get("config");
      const warn = (message: string): void => console.warn(`[todo] ${message}`);

      // ── 状态（自写事件的派生缓存；开档重放重建——唯一写者是自己，无并发脏读）──
      let currentTodos: TodoItem[] = [];
      let stepsSinceWrite = 0;
      // 显式传参（编程装配 = 明确意图）优先于 settings（用户配置面）：传了就不再被覆盖，
      // 且非法值（≤0 / 非数）按缺省走——避免 0 让催更每步都触发
      const explicitInterval = options.reminderStepInterval;
      const hasExplicitInterval = typeof explicitInterval === "number" && explicitInterval > 0;
      let interval = hasExplicitInterval ? explicitInterval : TODO_REMINDER_STEP_INTERVAL;
      let currentTurn = "";
      let currentStep = 0;
      let reinjectPending = false;

      // 开档重放：清单取最后一条 todo/write；回合游标与催更计步同样从账本恢复——否则
      // 会话中途重启后首次写入会落伪造 turn、催更节奏也会被重启重置（账实要真话）
      const history = session.events();
      let lastWriteIndex = -1;
      for (let i = 0; i < history.length; i += 1) {
        const event = history[i];
        if (event.type === "todo/write") {
          currentTodos = [...(event.data as TodoWriteEventData).todos];
          lastWriteIndex = i;
        } else if (event.type === "turn/start") {
          currentTurn = String((event.data as { turn?: unknown }).turn ?? "");
        }
      }
      stepsSinceWrite =
        lastWriteIndex < 0
          ? 0
          : history.slice(lastWriteIndex + 1).filter((event) => event.type === "step/start").length;

      const refreshInterval = async (): Promise<void> => {
        if (hasExplicitInterval) return; // 显式值不被 settings 盖掉
        try {
          const settings = (await config.get<TodoSettings>("plugin-todo")) ?? {};
          if (
            typeof settings.reminderStepInterval === "number" &&
            settings.reminderStepInterval > 0
          ) {
            interval = settings.reminderStepInterval;
          }
        } catch {
          // 配置缺席 = 用缺省（软机制，不吵）
        }
      };

      /** 常驻系统块：本会话账本里还没有 todo/policy 就补一条（只补一次；事件随账本
       *  持久，重启/重放都不会重复注）。append 失败只告警——纪律块缺席不阻断回合。 */
      const ensurePolicyBlock = async (turn: string): Promise<void> => {
        const present = session
          .events()
          .some(
            (event) =>
              event.type === "system/message" &&
              (event.data as { key?: string }).key === TODO_POLICY_KEY,
          );
        if (present) return;
        try {
          await session.append({
            type: "system/message",
            data: { turn, step: 0, content: TODO_POLICY, key: TODO_POLICY_KEY },
          });
        } catch (err) {
          warn(
            `failed to record planning policy: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      };
      await refreshInterval(); // 开工前拿准间隔：fire-and-forget 会让首个回合按缺省跑（竞态）

      // ── 回合/步游标 + 新回合重注入标记 ──
      ctx.events.on("turn/start", (payload: unknown) => {
        const turn = String((payload as { turn?: unknown }).turn ?? "");
        currentTurn = turn;
        if (currentTodos.length > 0) reinjectPending = true; // 跨回合持久 → 见面重注入
        void refreshInterval();
      });
      // 常驻政策块补写（P3 复审 2026-12-18）：进站 gate waterfall 内 await——先于一切落账
      // 与首请求组装。此前挂 turn/start emit，fire-and-forget 与首请求竞速：块落在
      // request/header 之后，第 1 发吃不到、第 2 发前缀重定价（goal/policy 同批同修）
      ctx.events.onWaterfall<UserPromptGateValue>("loop/user-prompt-gate", async (raw, next) => {
        const value = raw as { turn?: unknown };
        if (typeof value.turn === "string" && value.turn !== "") {
          await ensurePolicyBlock(value.turn);
        }
        return next(raw);
      });
      ctx.events.on("step/start", (payload: unknown) => {
        const p = payload as { turn?: unknown; step?: unknown };
        if (typeof p.turn === "string") currentTurn = p.turn;
        if (typeof p.step === "number") currentStep = p.step;
      });

      // ── pre-step 缝：重注入权威态 + 催更（都不落账本——"现在的样子"，queue.json 同例）──
      cx.events.onWaterfall(
        "loop/pre-step",
        async (raw, next) => {
          // 用协议载荷类型（不手写形状）：注入以尾部 user 消息附加，不得用 system 角色
          // （system 块被 llm 适配器并进 instructions 第 0 位，一变就废掉整段前缀缓存）
          // （signal 之外的字段可能演进，照 loop.ts PreStepValue 走）
          const value = raw as PreStepValue;
          // 载荷防御：自定义 loop 传异形即原样放行——注入是软机制，不能打断整个回合
          if (!Array.isArray(value.messages)) return next(value);
          const injections: string[] = [];
          const reasons: TodoInjectReason[] = [];
          if (reinjectPending && currentTodos.length > 0) {
            injections.push(renderAuthoritative(currentTodos));
            reasons.push("turn-reinject");
          }
          reinjectPending = false;
          const hasOpen = currentTodos.some(
            (item) => item.status === "pending" || item.status === "in_progress",
          );
          if (hasOpen) {
            stepsSinceWrite += 1;
            if (stepsSinceWrite >= interval) {
              injections.push(
                `Todo reminder: the list has not been updated for ${stepsSinceWrite} ` +
                  "steps. Keep it accurate — mark items completed as you finish them and " +
                  "keep exactly one in_progress; rewrite via todo_write.",
              );
              reasons.push("reminder");
              stepsSinceWrite = 0;
            }
          }
          if (injections.length > 0) {
            const text = wrapReminder(injections.join("\n\n"));
            const reason: TodoInjectReason =
              reasons.length > 1 ? "both" : (reasons[0] ?? "reminder");
            value.messages = [...value.messages, { role: "user", content: text }];
            // P1（模型可见 ⟺ 已落日志）：注入原文落账，ignorable → 不进派生表面、不产生行。
            // 记账失败只告警不阻断（注入已生效，缺口由警告暴露；账实缺口不可静默）
            try {
              await session.append({
                type: "todo/inject",
                data: {
                  // 自定义 loop 可能不带 turn/step：回落本件跟踪的游标（恒有值，见上）
                  turn:
                    typeof value.turn === "string" && value.turn !== "" ? value.turn : currentTurn,
                  step: typeof value.step === "number" ? value.step : 0,
                  reason,
                  text,
                } satisfies TodoInjectEventData,
                ignorable: true,
              });
            } catch (err) {
              warn(
                `failed to record todo injection: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              );
            }
          }
          return next(value);
        },
        { name: "todo" },
      );

      // ── todo_write：校验 → 落账（ignorable）→ 更新派生缓存 ──
      const executeWrite = async (todos: TodoItem[]): Promise<ToolResult> => {
        if (!Array.isArray(todos) || todos.length === 0) {
          return {
            content: "[input] todos must be a non-empty array; mark stale items cancelled instead",
            isError: true,
          };
        }
        const seen = new Set<string>();
        let inProgress = 0;
        for (const item of todos) {
          const content = typeof item?.content === "string" ? item.content.trim() : "";
          if (content === "" || typeof item?.status !== "string" || !STATUSES.has(item.status)) {
            return {
              content: "[input] every item needs non-empty content and a valid status",
              isError: true,
            };
          }
          if (seen.has(content)) {
            return {
              content: `[input] duplicate item "${content}" — each content appears once`,
              isError: true,
            };
          }
          seen.add(content);
          if (item.status === "in_progress") inProgress += 1;
        }
        if (inProgress > 1) {
          return {
            content:
              `[input] ${inProgress} items are in_progress — keep exactly one ` +
              "(work on one thing at a time)",
            isError: true,
          };
        }
        if (currentTurn === "") {
          // 账实要真话：没有活动回合就不写（伪造 turn 会让投影 / fork 切点当真）
          return {
            content: "[error] no active turn — todo_write runs inside a turn only",
            isError: true,
          };
        }
        const normalized = todos.map((item) => ({
          content: (item.content as string).trim(),
          status: item.status,
        }));
        try {
          await session.append({
            type: "todo/write",
            data: {
              turn: currentTurn,
              step: currentStep,
              todos: normalized,
            } satisfies TodoWriteEventData,
            ignorable: true,
          });
        } catch (err) {
          return {
            content: `[error] failed to record todo list: ${
              err instanceof Error ? err.message : String(err)
            }`,
            isError: true,
          };
        }
        currentTodos = normalized;
        stepsSinceWrite = 0;
        // 带外通道（P4/E5）：结构化清单喂 keyed 卡；content 文本一字不改（模型可见面零变化）
        return { content: summarize(normalized), __meta: { kind: "todo", todos: normalized } };
      };

      tools.register(makeWriteTodo(executeWrite));

      // stop：宿主关机无专属收尾（状态全在账本；harness dispose 自动走 stop）
      return {};
    },
  };
}
