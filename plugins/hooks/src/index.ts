// plugin-hooks：钩子读者件（interfaces.md §hooks / hooks.md v1.2 / D-018）——
// 不占槽位、不注册工具（无名件先例同熔断件）；inject session + shell + config。
// 语义单主 [dsh]：codec / runner / matcher / merge 四模块逐条同构 hook-protocol +
// hooks-claude-code 桥；七缝接线缝型 × 注册 API 严格对位（kernel 按模式过滤，错位
// 永不调用）；detached 收尾同构（dispose abort + 逐波排空）。
// 落账：hook/invoked + hook/result 成对（handlerId 关联、ignorable——对话流零痕迹），
// 回合内才落（三个 emit 点在回合外不落，dsh HP-events.ts 同构）。
// 决策映射：PreToolUse deny/ask 短路下游（kernel 钉子④；dsh 桥 deny/ask 不调 next 同构）、
// UserPromptSubmit blocked 置位短路（loop/user-prompt-gate，落账前——P2-A 复审 2026-12-18）、
// PostToolUse outcome 替换、Stop Veto.resume（breaker 同机）。

import path from "node:path";
import type { ServiceDefinition, Veto } from "@henira/kernel";
import {
  asHeniraContext,
  type ConfigService,
  type GateVerdict,
  type HookEventName,
  type HookFeed,
  type PostExecuteValue,
  type SessionService,
  type ShellService,
  type TurnStoppingValue,
  type UserPromptGateValue,
} from "@henira/protocol";
import type { HookOutput } from "./codec.js";
import { type ConfiguredHook, type HookGroups, parseConfig } from "./config.js";
import { createDetachedRuns } from "./detached.js";
import { matchesMatcher } from "./matcher.js";
import { type MergedHookOutcome, mergeHookOutputs } from "./merge.js";
import { runHook } from "./runner.js";

export interface HooksPluginOptions {
  /** config-loader hooks 槽馈送（command 原文——${HENIRA_PLUGIN_ROOT} 装配期替换） */
  hooks: readonly HookFeed[];
  /** 宿主清洗后的父环境（mcp stdio 同款正则；HENIRA_* 已剔——HENIRA_PROJECT_DIR 由读者件注入） */
  spawnEnv: Record<string, string>;
  /** 告警出口（宿主接 console.warn；缺省直落 console.warn） */
  warn?: (message: string) => void;
}

/** stderr 落账摘要封顶（dsh HP-events.ts:53,64-68 同构：500 字符 + 省略号） */
const STDERR_SUMMARY_MAX_CHARS = 500;

function summarizeStderr(stderr: string): string | undefined {
  const t = stderr.trim();
  if (t.length === 0) return undefined;
  return t.length > STDERR_SUMMARY_MAX_CHARS ? `${t.slice(0, STDERR_SUMMARY_MAX_CHARS)}…` : t;
}

/** 官方 plugin-hooks 工厂（挂缝读者件：无名件，D-018 形状） */
export function hooksPlugin(options: HooksPluginOptions): ServiceDefinition {
  return {
    // 具名（D-109）：本件监听器入可盖清单（user-prompt-submit / stop）——kernel 运行时
    // owner = 定义 name，匿名件的名字无法被 claims/officialIds 认领（会被误判第三方冲突）
    name: "hooks",
    inject: ["session", "shell", "config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const warn = options.warn ?? ((message: string) => console.warn(`[plugin-hooks] ${message}`));
      const session = cx.get("session") as SessionService;
      const shell = cx.get("shell") as ShellService;
      const config = cx.get("config") as ConfigService;
      const cwd = config.cwd;
      const sessionId = session.header().id;
      // transcript_path 给真账本路径（dsh 空串缺口我们补上；文件名 = plugins/session store.ts:22）
      const transcriptPath = path.join(session.directory, "session.v1.jsonl");

      const groups: HookGroups = parseConfig(options.hooks, warn);
      const detached = createDetachedRuns();
      cx.effect(() => () => void detached.drain());

      const runFor = async (
        point: HookEventName,
        subject: string,
        payload: Record<string, unknown>,
        runContext: { turn?: string; signal?: AbortSignal },
      ): Promise<MergedHookOutcome> => {
        const outputs: HookOutput[] = [];
        const matched: ConfiguredHook[] = (groups[point] ?? []).filter((configured) =>
          matchesMatcher(configured.hook.matcher, subject),
        );
        for (const configured of matched) {
          const { hook, handlerId } = configured;
          if (runContext.turn !== undefined) {
            await session.append({
              type: "hook/invoked",
              data: {
                turn: runContext.turn,
                point,
                handlerId,
                ...(hook.matcher !== undefined ? { matcher: hook.matcher } : {}),
              },
              ignorable: true,
            });
          }
          const { output, durationMs } = await runHook(
            shell,
            hook,
            {
              payload: {
                session_id: sessionId,
                transcript_path: transcriptPath,
                hook_event_name: point,
                cwd,
                ...payload,
              },
              cwd,
              parentEnv: options.spawnEnv,
              signal: runContext.signal ?? detached.signal,
              expectedEventName: point,
            },
            Date.now,
          );
          if (output.updatedInput !== undefined) {
            warn(
              `${point}(${handlerId}): 钩子请求 updatedInput——v1 记录不兑现（dsh 上游 TODO 同步）`,
            );
          }
          if (runContext.turn !== undefined) {
            const decision = output.decision ?? (output.continue === false ? "stop" : "pass");
            const stderrSummary = summarizeStderr(output.stderr);
            await session.append({
              type: "hook/result",
              data: {
                turn: runContext.turn,
                point,
                handlerId,
                decision,
                ...(output.exitCode !== undefined ? { exitCode: output.exitCode } : {}),
                ...(stderrSummary !== undefined ? { stderrSummary } : {}),
                durationMs,
              },
              ignorable: true,
            });
          }
          outputs.push(output);
        }
        const merged = mergeHookOutputs(outputs);
        for (const message of merged.systemMessages) {
          warn(`${point}: 钩子 systemMessage 不浮现（dsh 同构）: ${message}`);
        }
        return merged;
      };

      // ── PreToolUse → tools/pre-execute（waterfall）─────────────────────
      cx.events.onWaterfall<GateVerdict>("tools/pre-execute", async (value, next) => {
        const merged = await runFor(
          "PreToolUse",
          value.tool,
          {
            tool_name: value.tool,
            tool_input: value.args,
            ...(value.callId !== undefined ? { tool_use_id: value.callId } : {}),
          },
          { turn: value.turn, signal: value.signal },
        );
        if (merged.decision === "deny") {
          // 短路下游（kernel 钉子④；dsh 桥 deny 不调 next 同构）——链前拒接管（pipeline :88）
          return {
            ...value,
            verdict: "deny",
            by: "plugin-hooks",
            reason: merged.reason ?? "blocked by PreToolUse hook",
          };
        }
        if (merged.decision === "ask") {
          return {
            ...value,
            verdict: "ask",
            by: "plugin-hooks",
            ...(merged.reason !== undefined ? { reason: merged.reason } : {}),
          };
        }
        return next(value);
      });

      // ── PostToolUse → tools/post-execute（waterfall）───────────────────
      cx.events.onWaterfall<PostExecuteValue>("tools/post-execute", async (value, next) => {
        let toolInput: unknown = value.call.argsText;
        try {
          toolInput = JSON.parse(value.call.argsText);
        } catch {
          /* 原始 JSON 文本兜底（dsh 同面：payload 尽量结构化） */
        }
        const merged = await runFor(
          "PostToolUse",
          value.call.name,
          {
            tool_name: value.call.name,
            tool_input: toolInput,
            tool_response: value.outcome.result.content,
            tool_use_id: value.call.callId,
          },
          { turn: value.turn, signal: value.signal },
        );
        if (merged.decision === "deny") {
          // 短路下游：结果替换为错误结果（dsh CC-i:255-279 同文；context 并入）
          const feedback = merged.reason ?? "blocked by PostToolUse hook";
          const context =
            merged.additionalContext.length > 0
              ? `\n\n${merged.additionalContext.join("\n\n")}`
              : "";
          return {
            ...value,
            outcome: {
              result: { content: `${feedback}${context}`, isError: true },
              durationMs: value.outcome.durationMs,
            },
          };
        }
        const downstream = await next(value);
        if (merged.additionalContext.length === 0) return downstream;
        return {
          ...downstream,
          outcome: {
            ...downstream.outcome,
            result: {
              ...downstream.outcome.result,
              content: `${downstream.outcome.result.content}\n\n${merged.additionalContext.join("\n\n")}`,
            },
          },
        };
      });

      // ── UserPromptSubmit → loop/user-prompt-gate（waterfall；P2-A 复审 2026-12-18）──
      // 此前挂在 loop/pre-step（进站步判定）：拒绝发生在开场 user/message 落账之后，
      // 被拒消息悬在历史里、后续回合模型照常看见并作答（活体两次）。现随回合闸前移
      // （dsh agent-loop 先闸后落账同构）——拒绝时账本零 user/message，通知由 loop 落
      // error 行（PROMPT_BLOCKED）；放行时携 additionalContext 由 loop 注入请求尾
      // （user 角色 + systemReminder 包裹——不再走 role:"system"，前缀缓存纪律 D-100）
      cx.events.onWaterfall<UserPromptGateValue>(
        "loop/user-prompt-gate",
        async (value, next) => {
          const merged = await runFor(
            "UserPromptSubmit",
            "",
            { prompt: value.prompt },
            { turn: value.turn, signal: value.signal },
          );
          if (merged.decision === "deny") {
            // 短路下游 + blocked 置位：零模型请求、零 user/message 收口（loop 落 error 行）
            return {
              ...value,
              blocked: { ...(merged.reason !== undefined ? { reason: merged.reason } : {}) },
            };
          }
          const downstream = await next(value);
          if (merged.additionalContext.length === 0) return downstream;
          return { ...downstream, additionalContext: merged.additionalContext };
        },
        { name: "user-prompt-submit" },
      );

      // ── Stop → loop/turn-stopping（bail；breaker 同机内联续跑）──────────
      // P3 复审 2026-12-18 两道护栏（dsh 此处是 TODO、CC query.ts:1294-1303 有烧钱教训注释）：
      // ① stop_hook_active 旗——续跑回合再触发 Stop 时置 true（CC 同语义），钩子作者可据此
      //   不再拦；② 连续续跑帽——同回合连续 veto 达帽后不再续跑，落 error 行收口（用户可见、
      //   模型不可见），防止失控钩子把回合变成无界烧钱循环。
      const STOP_CONTINUATION_CAP = 5;
      let stopContinuations = 0;
      cx.events.on("turn/start", () => {
        stopContinuations = 0; // 新回合 = 重新计帽（veto 续跑不开新回合，同回合累计）
      });
      cx.events.onBail(
        "loop/turn-stopping",
        async (value) => {
          const v = value as TurnStoppingValue;
          const merged = await runFor(
            "Stop",
            "",
            { stop_hook_active: stopContinuations > 0 },
            { turn: v.turn, signal: v.signal },
          );
          if (merged.decision !== "deny") return undefined;
          if (stopContinuations >= STOP_CONTINUATION_CAP) {
            const reason = merged.reason ?? "continue: blocked by Stop hook";
            warn(
              `Stop 钩子连续续跑已达 ${STOP_CONTINUATION_CAP} 次上限，强制收口（最后一拦：${reason}）`,
            );
            await session.append({
              type: "error",
              data: {
                turn: v.turn,
                code: "HOOK_STOP_CAP",
                message: `Stop hook blocked completion ${STOP_CONTINUATION_CAP} times in one turn; force-stopped. Last block reason: ${reason}`,
              },
            });
            return undefined;
          }
          stopContinuations += 1;
          const reason = merged.reason ?? "continue: blocked by Stop hook";
          const veto: Veto = { by: "plugin-hooks", reason, resume: { prompt: reason } };
          return veto;
        },
        { name: "stop" },
      );

      // ── SessionStart → session/created（emit，detached；回合外不落账）────
      cx.events.on("session/created", (payload) => {
        const p = payload as { sessionId?: unknown; source?: unknown };
        const source = typeof p.source === "string" ? p.source : "";
        const run = (async () => {
          const merged = await runFor(
            "SessionStart",
            source,
            { source },
            { signal: detached.signal },
          );
          if (merged.additionalContext.length === 0) return;
          // 注入会话开场：追加式 user/message + source（**不带 ignorable**——要进派生
          // 表面模型才看得见；投影侧按 source 排除不产行，projection.ts hooks 批 2026-12-17）。
          // turn "spawn" 与子代理 preamble 同款先例
          await session.append({
            type: "user/message",
            data: {
              turn: "spawn",
              step: 0,
              content: merged.additionalContext.join("\n\n"),
              source: "hooks:SessionStart",
            },
          });
        })();
        detached.track(
          run.catch((error: unknown) =>
            warn(`SessionStart 钩子失败（不影响会话开启）: ${String(error)}`),
          ),
        );
      });

      // ── SubagentStart / SubagentStop（emit，detached；v1 只观测——子会话注入通路
      //    不在场，登记 hooks.md §9⑨；matcher subject = 载荷 agent 工种）────────
      cx.events.on("subagent/start", (payload) => {
        const p = payload as { agent?: unknown };
        const agent = typeof p.agent === "string" ? p.agent : "";
        const run = runFor("SubagentStart", agent, { agent_type: agent }, {}).then(
          (merged) => merged,
        );
        detached.track(
          run.catch((error: unknown) => warn(`SubagentStart 钩子失败: ${String(error)}`)),
        );
      });
      cx.events.on("subagent/settled", (payload) => {
        const p = payload as { agent?: unknown; status?: unknown };
        const agent = typeof p.agent === "string" ? p.agent : "";
        const run = runFor(
          "SubagentStop",
          agent,
          { agent_type: agent, stop_hook_active: false, status: p.status ?? null },
          {},
        );
        detached.track(
          run.catch((error: unknown) => warn(`SubagentStop 钩子失败: ${String(error)}`)),
        );
      });
    },
  };
}
