// 模型面三工具（goal.md §7 / dsh tool-goal 同形）：get_goal / create_goal / update_goal。
// 鉴权在 execute 内读账本自判（authority.ts——本仓 ToolContext 无回合信息）；结构化错误
// 经 GoalError → isError 结果回模型重发（todo 同款形状）。isConcurrencySafe：只追加自有
// 事件、账本 append 自身串行化（todo 同款理由——不标则 ask 模式下每次更新都要人点审批卡）。

import type { GoalView, ToolDefinition, ToolResult, ToolsService } from "@henira/protocol";
import { GoalError } from "@henira/protocol";
import { isCurrentGoalRound, isHumanTurn } from "./authority.js";
import type { GoalRuntimeDeps } from "./service.js";

const CREATE_DESCRIPTION =
  "Create a persisted goal that keeps this session working across automatic continuation " +
  "rounds. Use it when the direct human request is a long-running objective, even if the " +
  'user did not say "goal"; not for single-turn work.';

const GET_DESCRIPTION =
  "Read the current session goal, including the id and revision that update_goal requires.";

const UPDATE_DESCRIPTION =
  "Update the current goal. edit, pause, and resume require a direct top-level human " +
  "request; resume cannot undo a pause the human made. complete and blocked are also " +
  "allowed during an automatic continuation round of this goal; blocked is rejected " +
  "before the configured minimum round count.";

/** 稳定紧凑的模型结果（dsh goalValue 同形——camelCase key 跟随训练先验） */
function goalValue(goal: GoalView | undefined): string {
  if (goal === undefined) return JSON.stringify({ goal: null });
  return JSON.stringify({
    goal: {
      id: goal.goalId,
      revision: goal.revision,
      objective: goal.text,
      phase: goal.phase,
      roundsStarted: goal.roundsStarted,
      maxGoalRounds: goal.maxRounds,
      ...(goal.blockedReason !== undefined ? { blockedReason: goal.blockedReason } : {}),
    },
    activation: goal.activation,
  });
}

function errorResult(err: unknown): ToolResult {
  if (err instanceof GoalError) {
    return { content: `[error] ${err.message} (${err.code})`, isError: true };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { content: `[error] ${message}`, isError: true };
}

function refFromArgs(args: Record<string, unknown>): { goalId: string; revision: number } {
  const goalId = typeof args.goal_id === "string" ? args.goal_id : "";
  const revision = typeof args.revision === "number" ? args.revision : Number.NaN;
  if (
    goalId === "" ||
    goalId !== goalId.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new GoalError(
      "goal_id must be a non-empty string and revision must be a positive safe integer (both come from get_goal)",
      "GOAL_INVALID_INPUT",
    );
  }
  return { goalId, revision };
}

export function installTools(deps: GoalRuntimeDeps, tools: ToolsService): void {
  const tools_: ToolDefinition[] = [
    {
      name: "get_goal",
      description: GET_DESCRIPTION,
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      isConcurrencySafe: true,
      async execute() {
        return { content: goalValue(deps.view()) };
      },
    },
    {
      name: "create_goal",
      description: CREATE_DESCRIPTION,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          objective: {
            type: "string",
            minLength: 1,
            description:
              "The concrete completion objective inferred from the direct human request.",
          },
          max_goal_rounds: {
            type: "integer",
            minimum: 1,
            description: "Optional positive safe-integer limit on automatic continuation rounds.",
          },
        },
        required: ["objective"],
      },
      isConcurrencySafe: true,
      async execute(args) {
        try {
          if (!isHumanTurn(deps.session)) {
            throw new GoalError(
              "create_goal requires a direct human turn on a top-level session",
              "GOAL_INVALID_TRANSITION",
            );
          }
          const objective = typeof args.objective === "string" ? args.objective : "";
          const maxRounds =
            typeof args.max_goal_rounds === "number" ? args.max_goal_rounds : undefined;
          const view = await deps.service.create(
            { text: objective, ...(maxRounds !== undefined ? { maxRounds } : {}) },
            "model",
          );
          return { content: goalValue(view) };
        } catch (err) {
          return errorResult(err);
        }
      },
    },
    {
      name: "update_goal",
      description: UPDATE_DESCRIPTION,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          goal_id: { type: "string", minLength: 1, description: "Exact id returned by get_goal." },
          revision: {
            type: "integer",
            minimum: 1,
            description: "Exact positive revision returned by get_goal.",
          },
          action: {
            type: "string",
            enum: ["edit", "pause", "resume", "complete", "blocked"],
            description:
              "edit, pause, and resume require a direct top-level human request. complete and blocked are also " +
              "allowed during an automatic continuation of this goal; blocked is rejected before the configured " +
              "minimum round count.",
          },
          objective: {
            type: "string",
            description: "Replacement objective; valid only with action edit.",
          },
          max_goal_rounds: {
            type: "integer",
            minimum: 1,
            description:
              "Replacement round cap; valid only with action edit (the only way to raise the budget).",
          },
          blocked_reason: {
            type: "string",
            description:
              "Required only with action blocked: the concrete condition that persisted across rounds and blocks progress.",
          },
          summary: {
            type: "string",
            description:
              "Optional with action complete: one-line summary of the outcome recorded on the " +
              "goal (shown to the user). Defaults to the current objective text.",
          },
        },
        required: ["goal_id", "revision", "action"],
      },
      isConcurrencySafe: true,
      async execute(args) {
        try {
          const action = typeof args.action === "string" ? args.action : "";
          const ref = refFromArgs(args);
          // 鉴权（goal.md §7 矩阵）：edit/pause/resume 仅人类回合；模型不得 undo 人类的 pause
          if (action === "edit" || action === "pause" || action === "resume") {
            if (!isHumanTurn(deps.session)) {
              throw new GoalError(
                `${action} requires a direct human turn on a top-level session`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const current = deps.view();
            if (
              action === "resume" &&
              current !== undefined &&
              current.goalId === ref.goalId &&
              current.revision === ref.revision &&
              current.phase === "paused"
            ) {
              throw new GoalError(
                "the model cannot resume a paused goal; the user must resume it",
                "GOAL_INVALID_TRANSITION",
              );
            }
            if (action === "edit") {
              const text = typeof args.objective === "string" ? args.objective : undefined;
              const maxRounds =
                typeof args.max_goal_rounds === "number" ? args.max_goal_rounds : undefined;
              const view = await deps.service.edit(
                ref,
                {
                  ...(text !== undefined ? { text } : {}),
                  ...(maxRounds !== undefined ? { maxRounds } : {}),
                },
                "model",
              );
              return { content: goalValue(view) };
            }
            const view = await (action === "pause"
              ? deps.service.pause(ref, "model")
              : deps.service.resume(ref, "model"));
            return { content: goalValue(view) };
          }
          // complete / blocked：人类回合或当前 goal-round 回合（dsh completionAuthority 同构）
          const current = deps.view();
          const human = isHumanTurn(deps.session);
          const inGoalRound = current !== undefined && isCurrentGoalRound(deps.session, current);
          if (!human && !inGoalRound) {
            throw new GoalError(
              "complete and blocked require a direct human turn or the current goal round",
              "GOAL_INVALID_TRANSITION",
            );
          }
          const actor: "model" = "model";
          if (action === "complete") {
            // 真字段 summary（P3 复审 2026-12-18：此前只能借 blocked_reason 传，schema 没说）；
            // blocked_reason 兜底保留一版——旧习惯调用不破
            const summary =
              (typeof args.summary === "string" && args.summary !== ""
                ? args.summary
                : undefined) ??
              (typeof args.blocked_reason === "string" && args.blocked_reason !== ""
                ? args.blocked_reason
                : undefined) ??
              current?.text ??
              "";
            const view = await deps.service.complete(ref, summary, actor);
            return { content: goalValue(view) };
          }
          if (action === "blocked") {
            const reason =
              typeof args.blocked_reason === "string" ? args.blocked_reason.trim() : "";
            if (reason === "") {
              throw new GoalError(
                "blocked_reason is required with action blocked: state the concrete condition",
                "GOAL_INVALID_INPUT",
              );
            }
            // 轮数下闸（goal.md §5 / dsh tool-goal:287-294 同构）：goal-round 内折算轮数
            // 未达阈值即拒——「连续 N 轮」的机制层兜底（人类回合不闸）
            if (
              !human &&
              current !== undefined &&
              current.roundsStarted < deps.blockedThreshold()
            ) {
              throw new GoalError(
                `blocked requires at least ${deps.blockedThreshold()} consecutive goal rounds; current round is ${current.roundsStarted}`,
                "GOAL_INVALID_TRANSITION",
              );
            }
            const view = await deps.service.block(
              ref,
              { code: "model-reported", message: reason },
              actor,
            );
            return { content: goalValue(view) };
          }
          throw new GoalError(`unknown action "${action}"`, "GOAL_INVALID_INPUT");
        } catch (err) {
          return errorResult(err);
        }
      },
    },
  ];
  for (const tool of tools_) tools.register(tool);
}
