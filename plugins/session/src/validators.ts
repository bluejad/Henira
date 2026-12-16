// 官方基础事件的 zod 校验器（session.md §2.2 事件表逐字落地）。
// zod 是本包的实现细节，不进协议词汇（D-051）；注册进 protocol 的开放注册表，
// 插件经 registerPluginEvent 追加自有事件（前缀 = 包名，session.md §2.3）。

import {
  APPROVAL_FEEDBACK_MAX,
  fitsApprovalFeedback,
  PERMISSION_MODES,
  QUESTION_CUSTOM_MAX,
  SessionEventRegistry,
} from "@henira/protocol";
import { z } from "zod";

const surfaceOpSchema = z.union([
  z.literal("append"),
  z.object({
    op: z.literal("replace"),
    startSeq: z.number().int().positive(),
    endSeq: z.number().int().positive(),
  }),
]);

const usageSchema = z.looseObject({ inputTokens: z.number(), outputTokens: z.number() });

const attachmentSchema = z.object({
  path: z.string().min(1),
  mime: z.string().optional(),
  name: z.string().optional(),
});

/** 账本里的允许规则（R198）：只记精确允许（deny 规则住配置文件，不进决策行）。
 *  形状与 protocol PermissionRule 一致，decision 收窄为 allow。 */
const permissionRuleSchema = z.object({
  match: z.object({
    tool: z.string().min(1),
    commandExact: z.string().min(1).optional(),
    commandPrefix: z.string().min(1).optional(),
    commandContains: z.string().min(1).optional(),
    pathExact: z.string().min(1).optional(),
  }),
  decision: z.literal("allow"),
});

const turnReasonSchema = z.enum([
  "completed",
  "aborted",
  "blocked",
  "error",
  "max-tokens",
  "interrupted",
  "forked",
]);

const schemas: Record<string, z.ZodType> = {
  // 权限模式随回合开场落账（D-080：按每次提问绑定；缺省 = ask，旧账本无此字段同义）
  "turn/start": z.object({
    turn: z.string().min(1),
    permissionMode: z.enum(PERMISSION_MODES).optional(),
  }),
  "turn/end": z
    .object({
      turn: z.string().min(1),
      reason: turnReasonSchema,
      usage: usageSchema.optional(),
      error: z.looseObject({ code: z.string(), message: z.string() }).optional(),
      cause: z.enum(["user", "parent", "hook", "disposed"]).optional(),
    })
    .check((ctx) => {
      if (ctx.value.reason === "aborted" && !ctx.value.cause) {
        ctx.issues.push({ code: "custom", message: "aborted requires cause", input: ctx.value });
      }
    }),
  "step/start": z.object({ turn: z.string().min(1), step: z.number().int().positive() }),
  "step/end": z.object({
    turn: z.string().min(1),
    step: z.number().int().positive(),
    usage: usageSchema,
    interrupted: z.boolean().optional(),
  }),
  "request/header": z.looseObject({
    turn: z.string().min(1),
    step: z.number().int().positive(),
    model: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    toolNames: z.array(z.string()),
    systemPromptHash: z.string(),
  }),
  "user/message": z
    .object({
      turn: z.string().min(1),
      step: z.number().int().nonnegative(),
      content: z.string(),
      // 展示/模型面分离（commands 三次修订 2026-12-16）：content = 用户原文（展示），modelText =
      // 模型面合成文本（derive 组装优先）；缺席 = 用 content，老账本零破坏
      modelText: z.string().min(1).optional(),
      attachments: z.array(attachmentSchema).max(100).optional(),
      source: z.string().min(1),
      surfaceOp: surfaceOpSchema.optional(),
      // D-086：队列冲刷产生的回合带排队条目 id（客户端把排队回执对回回合；直接发送/插话不带）
      queueId: z.string().min(1).optional(),
      // goal-round 轮对账键（goal 批，interfaces goal 段）：轮次折算的唯一凭据——
      // source="goal-round" 时必带且必须配套，其余来源不得带（fold 据此校验轮序）
      goalId: z.string().min(1).optional(),
      round: z.number().int().positive().optional(),
    })
    .check((ctx) => {
      const { value } = ctx;
      const isGoalRound = value.source === "goal-round";
      const hasPair = value.goalId !== undefined && value.round !== undefined;
      if (isGoalRound && !hasPair) {
        ctx.issues.push({
          code: "custom",
          message: "goal-round user/message requires goalId and round",
          input: ctx.value,
        });
      }
      if (!isGoalRound && (value.goalId !== undefined || value.round !== undefined)) {
        ctx.issues.push({
          code: "custom",
          message: "goalId/round are only valid with source goal-round",
          input: ctx.value,
        });
      }
    }),
  "system/message": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    content: z.string(),
    key: z.string().min(1).optional(),
    surfaceOp: surfaceOpSchema.optional(),
  }),
  "assistant/message": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    content: z.string(),
    reasoning: z.string().optional(),
    model: z.string().min(1),
    finishReason: z.string().min(1),
    surfaceOp: surfaceOpSchema.optional(),
  }),
  "assistant/attempt": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    content: z.string().optional(),
    error: z.looseObject({ code: z.string(), message: z.string() }),
  }),
  "tool/call": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    callId: z.string().min(1),
    name: z.string().min(1),
    /** 恒为模型原始 JSON 文本（P3-1 对偶）；执行前由引擎解析校验 */
    arguments: z.string(),
    origin: z.looseObject({ kind: z.literal("subagent"), id: z.string() }).optional(),
  }),
  "tool/result": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    callId: z.string().min(1),
    isError: z.boolean(),
    content: z.string(),
    error: z.string().optional(),
    durationMs: z.number().nonnegative(),
    /** 输出超限截断（tools 管线结算原样透传；preview 头部 + path 落盘文件） */
    truncated: z.object({ path: z.string().min(1), preview: z.string().min(1) }).optional(),
    meta: z.record(z.string(), z.unknown()).optional(),
  }),
  "approval/asked": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    requestId: z.string().min(1),
    callId: z.string().min(1),
    tool: z.string().min(1),
    argsDigest: z.string(),
    /** 审批载荷 args 完整原样（E6，D-046「审计事件对照记全文」落码归位——挂起卡自足可渲染；
     * 凭据经架构保证不进 args，approval/* 不进 derive） */
    args: z.unknown().optional(),
    /** 引擎判定链解释原样（围栏区外访问等；仅呈现不转述） */
    reason: z.string().optional(),
  }),
  "approval/decided": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    requestId: z.string().min(1),
    decision: z.enum(["allowed-once", "rejected", "cancelled", "unavailable"]),
    scope: z.string().optional(),
    /** 审计标记（D-080）：mode:"full" = 由完全访问模式自动放行（非用户逐次点允许） */
    mode: z.literal("full").optional(),
    /** 允许时落下的精确规则（R198/D-087）：scope:"session" 由折叠消费；scope:"project" 已写
     *  permissions.json，本字段只作审计对照 */
    rule: permissionRuleSchema.optional(),
    /** 用户拒绝说明（D-087）：只在 rejected 且用户填写时在场；码点计长，与 UI/REST/引擎同源 */
    feedback: z
      .string()
      .refine(fitsApprovalFeedback, {
        message: `feedback must be at most ${APPROVAL_FEEDBACK_MAX} characters`,
      })
      .optional(),
    /** 拒绝来源标记（M5 批 1，subagent.md §8/§19#4）：v1 只会是 "subagent-no-ask"——
     *  子代理永不问装配在链尾自动拒的审计（无 asked 配对，投影孤儿抑制不上 UI） */
    reason: z.string().min(1).optional(),
    /** 允许来源标记（M5 批 1，subagent.md §8）：v1 只会是 "delegation"——父会话级允许快照
     *  种子（子账本单看即可重建「它被授予过什么」；sessionAllowance 照常折叠成允许集） */
    source: z.string().min(1).optional(),
    /** 工具级允许的对象（M5 批 1，仅 delegation 种子带）：工具级会话允许没有规则可落，
     *  sessionAllowance 按本字段折叠；普通 decided 仍经 asked 配对解析 tool，不写本字段 */
    tool: z.string().min(1).optional(),
  }),
  "approval/revoked": z.object({
    // 撤销是设置动作不是审批记录（R198）：可发生在回合之外，turn/step 因此可缺省
    turn: z.string().min(1).optional(),
    step: z.number().int().nonnegative().optional(),
    scope: z.string().min(1),
    /** 缺 tool/rule = 清空该 scope 全部允许 */
    tool: z.string().optional(),
    rule: permissionRuleSchema.optional(),
  }),
  // 修理专用（R175 重启收口）：只由 session 开档/启动扫描补写产生，loop 与客户端都不发
  // （turn/end reason "interrupted"/"forked" 的修理词汇同模式）。事件自带 ignorable——
  // 旧读者 fail-closed 闸透明跳过，回滚兼容。
  "approval/invalidated": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    requestId: z.string().min(1),
  }),
  // 提问（R184）：请求与收口配对。callId 记 requestId 关联（同一约定）；settled 三态：
  // answered（answers 在场）/ cancelled / invalidated（修理专用）。
  "question/asked": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    requestId: z.string().min(1),
    callId: z.string().min(1),
    questions: z
      .array(
        z.object({
          id: z.string().min(1),
          question: z.string().min(1),
          // 按码点计长（与工具运行时 / JSON Schema maxLength 同口径；zod .max 数 UTF-16
          // 单元，emoji header 会过模型闸栽在账本闸——R185 审查）
          header: z
            .string()
            .min(1)
            .refine((value) => [...value].length <= 12, "header must be at most 12 characters")
            .optional(),
          options: z
            .array(
              z.object({
                label: z.string().min(1),
                description: z.string().optional(),
              }),
            )
            .min(2)
            .max(4)
            .optional(),
          multiSelect: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(4),
  }),
  "question/settled": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    requestId: z.string().min(1),
    outcome: z.enum(["answered", "cancelled", "invalidated"]),
    answers: z
      .array(
        z.object({
          id: z.string().min(1),
          selected: z.array(z.string()),
          // 码点计长（与工具归一/REST/UI 同上限；zod .max 数 UTF-16 单元）
          custom: z
            .string()
            .refine((value) => [...value].length <= QUESTION_CUSTOM_MAX, {
              message: `custom answer must be at most ${QUESTION_CUSTOM_MAX} characters`,
            })
            .optional(),
        }),
      )
      .optional(),
  }),
  error: z.looseObject({
    turn: z.string().min(1).optional(),
    step: z.number().int().nonnegative().optional(),
    code: z.string().min(1),
    message: z.string().min(1),
    fatal: z.boolean().optional(),
    status: z.number().int().optional(),
    limit: z.number().int().positive().optional(),
    actual: z.number().int().positive().optional(),
  }),
  // 压缩三事件（compaction.md §4.7）：session 包注册为基础事件（I-11——停用压缩插件后
  // 带压缩事件的账本照常打开）。只承载观测值与界面状态，审计事实（失败）另落 error；
  // 写入方一律带 ignorable: true（旧读者 fail-closed 闸的豁免通道）。
  "compaction/start": z.object({
    id: z.string().min(1),
    trigger: z.enum(["auto", "manual"]),
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    before: z.number().nonnegative(),
    plan: z.looseObject({
      startSeq: z.number().int().positive(),
      endSeq: z.number().int().positive(),
      units: z.number().int().nonnegative(),
    }),
    omittedTurns: z.number().int().nonnegative().optional(),
    digestUnits: z.number().int().nonnegative().optional(),
    cause: z.looseObject({ code: z.string(), message: z.string() }).optional(),
  }),
  "compaction/summary": z.object({
    id: z.string().min(1),
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    model: z.string().min(1),
    usage: usageSchema,
    summary: z.string(),
    maskedTokens: z.number().nonnegative(),
  }),
  "compaction/end": z.object({
    id: z.string().min(1),
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    state: z.enum(["completed", "failed", "interrupted"]),
    after: z.number().nonnegative().optional(),
    omittedTurns: z.number().int().nonnegative().optional(),
    error: z.looseObject({ code: z.string(), message: z.string() }).optional(),
  }),
  // 子代理三事件（M5 批 1，subagent.md §12.1）：session 包注册为基础变体（I-11 同路——
  // 停用 plugin-subagent 后含 subagent/* 的旧会话照常打开、卡片照常投影）；非保留域前缀、
  // 不标 ignorable（委托与结算不是可跳过事实）。message 变体随批 2 send_message 消费。
  "subagent/start": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    name: z.string().min(1),
    childSessionId: z.string().min(1),
    agent: z.string().min(1),
    /** 解析后的 provider/model（继承时 = 父当前模型；调用级 / 工种指定时 = 解析结果） */
    model: z.string().min(1),
    description: z.string(),
    /** 派发它的 tool/call id（卡片 rowId 与通知 tool-use-id 同源） */
    callId: z.string().min(1),
    depth: z.literal(1),
    fork: z.boolean().optional(),
    /** 排队（并发槽满）也出卡——status 随 start 一次定格（queued 由 settled 前的收口改写） */
    status: z.enum(["queued", "running"]),
  }),
  "subagent/message": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    name: z.string().min(1),
    text: z.string(),
  }),
  // 无进展提醒（批 2，subagent.md §9）：只提醒不杀；settleId = `<runId>#stall#<n>`，
  // NoticeRow 行号由它派生；模型可见投递另走 user/message source=subagent-stall
  "subagent/stall": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    settleId: z.string().min(1),
    name: z.string().min(1),
    childSessionId: z.string().min(1),
    /** 距最近一次进展的毫秒数（= 本档提醒间隔） */
    idleMs: z.number().int().nonnegative(),
    /** 模型/UI 可见文案（说明这是状态报告不是失败） */
    text: z.string(),
  }),
  "subagent/settled": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    /** `<runId>#<activation 序号>`：确定性、全局唯一；通知条目 id = `notice:<settleId>` */
    settleId: z.string().min(1),
    name: z.string().min(1),
    childSessionId: z.string().min(1),
    runId: z.string().min(1),
    agent: z.string().min(1),
    /** 派发它的 tool/call id（孤儿 settled 兜底出卡用） */
    callId: z.string().min(1),
    status: z.enum(["completed", "error", "cancelled", "interrupted"]),
    stoppedBy: z.enum(["user", "model", "system"]).optional(),
    /** 结算报告（截断后原文；NoticeRow/SubagentRow.report 唯一数据源） */
    report: z.string().optional(),
    usage: usageSchema.optional(),
    toolUseCount: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
    truncated: z.boolean().optional(),
    error: z.string().optional(),
  }),
  // 任务清单（D-099 / todo.md §3）：session 包注册为基础事件（I-11 同路——停用 plugin-todo
  // 后带 todo/* 事件的账本照常打开）；写入方（plugin-todo）一律带 ignorable: true。
  // 全量重写语义：todos 恒为完整清单，重放取最后一条即当前状态（无增量 op、无 id——
  // 四家实证零例外，D-099 修订注）。回合打断不自动收口——未竟条目原样保留。
  "todo/write": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    todos: z
      .array(
        z.object({
          content: z.string().min(1),
          status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
        }),
      )
      .min(1),
  }),
  // 注入记账（todo.md §5 / P1「模型可见 ⟺ 已落日志」）：重注入与催更的**原文**落账，
  // 读取方不消费（ignorable → 不进派生表面、不产生行）——只为「任何一次请求都能从账本
  // 重建」。渲染措辞日后调整也不影响旧账本已记下的真相。
  "todo/inject": z.object({
    turn: z.string().min(1),
    step: z.number().int().nonnegative(),
    reason: z.enum(["turn-reinject", "reminder", "both"]),
    text: z.string().min(1),
  }),
  // 长时目标（D-099 / goal.md v1.1 / interfaces goal 段）：session 包注册为基础事件
  // （I-11——停用 plugin-goal 后带 goal/change 事件的账本照常打开）；写入方（plugin-goal）
  // 一律带 ignorable: true。全量快照语义（dsh goal/change 同构）：非 clear 变更 goal 必带，
  // 最新快照即状态（与 todo/write 同哲学）；clear 为 tombstone（cleared + clearedAt，无 goal）。
  // turn/step 可缺省——UI 端点操作可发生在回合之外（approval/revoked 同款先例，宁缺勿假）。
  "goal/change": z
    .object({
      turn: z.string().min(1).optional(),
      step: z.number().int().nonnegative().optional(),
      op: z.enum(["create", "edit", "pause", "resume", "complete", "block", "clear"]),
      goal: z
        .object({
          goalId: z.string().min(1),
          revision: z.number().int().positive(),
          phase: z.enum(["active", "paused", "blocked", "complete"]),
          text: z.string().min(1),
          maxRounds: z.number().int().positive(),
          blockedReason: z
            .object({ code: z.string().min(1), message: z.string().min(1) })
            .optional(),
        })
        .optional(),
      cleared: z
        .object({ goalId: z.string().min(1), revision: z.number().int().positive() })
        .optional(),
      clearedAt: z.number().nonnegative().optional(),
      roundsStarted: z.number().int().nonnegative(),
      createdAt: z.number().nonnegative(),
      updatedAt: z.number().nonnegative(),
      summary: z.string().min(1).optional(),
      by: z.enum(["user", "model", "engine"]).optional(),
    })
    .check((ctx) => {
      const { value } = ctx;
      if (value.op === "clear") {
        if (value.goal !== undefined) {
          ctx.issues.push({
            code: "custom",
            message: "clear change must not carry goal",
            input: ctx.value,
          });
        }
        if (value.cleared === undefined || value.clearedAt === undefined) {
          ctx.issues.push({
            code: "custom",
            message: "clear change requires cleared and clearedAt",
            input: ctx.value,
          });
        }
        return;
      }
      if (value.goal === undefined) {
        ctx.issues.push({
          code: "custom",
          message: `${value.op} change requires goal snapshot`,
          input: ctx.value,
        });
        return;
      }
      if (value.cleared !== undefined || value.clearedAt !== undefined) {
        ctx.issues.push({
          code: "custom",
          message: "cleared fields are only valid with op clear",
          input: ctx.value,
        });
      }
      // blockedReason 与 phase 配套（评审 P1，2026-12-15）：phase=blocked 的快照必须带原因；
      // 非 blocked 相位（含 pause/resume/complete 离开 blocked）不得带；op=block 必须带。
      // 这把「blocked 中 edit 上调 maxRounds」放行——此前 `op!==block 一律拒` 让预算耗尽后
      // /goal/edit 在真账本上被校验器拒（GOAL_APPEND_FAILED），预算无法上调/恢复；dsh
      // fold.ts:217-221 也是 edit 保留 blockedReason。fold 仍负责 op↔phase 迁移合法性。
      if (
        value.goal.blockedReason === undefined &&
        (value.op === "block" || value.goal.phase === "blocked")
      ) {
        ctx.issues.push({
          code: "custom",
          message: "blocked snapshot requires goal.blockedReason",
          input: ctx.value,
        });
      }
      if (value.goal.blockedReason !== undefined && value.goal.phase !== "blocked") {
        ctx.issues.push({
          code: "custom",
          message: "blockedReason is only valid with phase blocked",
          input: ctx.value,
        });
      }
      if (value.op === "complete" && value.summary === undefined) {
        ctx.issues.push({
          code: "custom",
          message: "complete change requires summary",
          input: ctx.value,
        });
      }
      if (value.op === "create" && (value.goal.revision !== 1 || value.roundsStarted !== 0)) {
        ctx.issues.push({
          code: "custom",
          message: "create requires revision 1 and zero rounds",
          input: ctx.value,
        });
      }
      if (value.updatedAt < value.createdAt) {
        ctx.issues.push({
          code: "custom",
          message: "updatedAt cannot precede createdAt",
          input: ctx.value,
        });
      }
    }),
  // 长时目标重建点（M-9 / goal.md v1.9）：人类确认账本 goal 域损坏后追加的 goal/reset——
  // 重放到它时丢弃此前 goal 域累积并解除停驻（append-only，旧账不删不修）；写入方带 ignorable:true。
  "goal/reset": z.object({
    at: z.number().nonnegative(),
    by: z.enum(["user", "model", "engine"]).optional(),
  }),
  // 钩子运行审计对（hooks.md §5 / dsh HP-events.ts 同构）：plugin-hooks 写入方带
  // ignorable: true（log-only 非 surface——对话流零痕迹）；session 包注册为基础事件
  // （I-11 同款——停用 plugin-hooks 后带 hook/* 事件的账本照常打开）。成对键 handlerId；
  // 回合内才落账（SessionStart / Subagent 三个 emit 点在回合外，不落）。decision 记
  // **解析原值**（七值全收——approve/block 来自顶层 decision、allow/deny/ask 来自
  // permissionDecision、stop/pass 为缺省推导；dsh HP-events.ts:99 同构：折叠 deny 在
  // 缝决策层完成，此处不改名）。
  "hook/invoked": z.object({
    turn: z.string().min(1),
    point: z.string().min(1),
    handlerId: z.string().min(1),
    matcher: z.string().min(1).optional(),
  }),
  "hook/result": z.object({
    turn: z.string().min(1),
    point: z.string().min(1),
    handlerId: z.string().min(1),
    decision: z.enum(["approve", "allow", "block", "deny", "ask", "stop", "pass"]),
    exitCode: z.number().int().optional(),
    stderrSummary: z.string().min(1).max(501).optional(), // 500 字符 + 省略号（dsh HP-events.ts:64-68）
    durationMs: z.number().nonnegative(),
  }),
};

/** 官方基础变体进注册表：核心包直接写 map（保留域，D-051 备注） */
for (const [type, schema] of Object.entries(schemas)) {
  SessionEventRegistry.set(type, schema);
}
