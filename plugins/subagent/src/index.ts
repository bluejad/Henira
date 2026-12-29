// plugin-subagent 服务件（占 'subagents' 槽；subagent.md §14）：工种解析 / 名字分配 /
// 并发队列（8 + FIFO 32）/ 派发（经 agentHost——装配权属宿主 D-016）/ 结算通知 /
// 恢复对账。深度 1 是结构锁：子 harness 不装 plugin-subagent-tools，工具面里没有
// subagent（裁剪是宿主装配的注册白名单，subagent.md §7.1）。
// 审批永不问的快照与自动拒在 approval（neverAsk 装配）与宿主（会话允许种子）两侧——
// 本件只负责每次 activation 把父会话当前记忆取来当快照（§8）。
// 账目是 P1 对偶：无独立权威态，全部从父账本 subagent/start + subagent/settled 重建；
// 宿主在挂载（投影补账）之后调 reconcile() 一次——补收口 + 补投通知（loop.restoreContext
// 同款增强项约定，自定义宿主不调 = 恢复与对账缺席，不影响其他功能）。

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import {
  type AgentKind,
  type AgentKindSources,
  asHeniraContext,
  type ChildAgentHandle,
  type ChildSettlement,
  type PermissionMode,
  type ReasoningEffort,
  SUBAGENT_AGENTS_SOURCE,
  SUBAGENT_GUIDANCE_SOURCE,
  SUBAGENT_LIST_MAX,
  SUBAGENT_MAX_ACTIVE,
  SUBAGENT_MAX_QUEUED,
  SUBAGENT_NAME_PATTERN,
  SUBAGENT_REPORT_LIMIT,
  SUBAGENT_STALL_MAX_INTERVAL_MS,
  SUBAGENT_STALL_NOTIFY_MS,
  SUBAGENT_STALL_SOURCE,
  SUBAGENT_STATE_DESCRIPTION_MAX,
  SUBAGENT_STATE_MAX,
  SUBAGENT_STATE_SOURCE,
  SUBAGENT_STILL_RUNNING_MAX,
  type SubagentActivity,
  type SubagentInfo,
  type SubagentService,
  type SubagentSettings,
  type SubagentSnapshot,
  type SubagentStatus,
  type TokenUsage,
} from "@henira/protocol";
import { collapseKinds, discoverKinds } from "./agents.js";
import { childOutcomeFromLedger, readChildLedger, truncateReport, wrapNotice } from "./report.js";

export { BUILTIN_KINDS, collapseKinds, discoverKinds } from "./agents.js";
// 宿主复用出口（agentHost 结算提取——server / sdk runtime 同函数同语义，规则 3 宿主聚合）
export { childOutcomeFromLedger, childSettlementFromEvents, readChildLedger } from "./report.js";

/** 子 harness 工具面必剔清单（subagent.md §7.4）：六控制工具 + ask_user（v1.4 剔除——
 *  缺事实写进报告）。深度 1 由「工具面里没有 subagent」结构性保证。 */
const CHILD_EXCLUDED_TOOLS = new Set([
  "subagent",
  "subagent_fork",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "ask_user",
]);

const TASK_PROMPT_PREFIX = "You are a subagent spawned by another session.\n\n";

/** 子会话目录（subagent.md §12.2）：父目录下一层一目录一会话 */
const SUBAGENTS_DIR = "subagents";

export interface SubagentPluginOptions {
  /** 工种来源（宿主装配时喂——路径发现属宿主，P8：插件不 import config-loader） */
  sources: AgentKindSources;
  /** 父工具面（提权闸基准——「只能收紧」的父集合；宿主懒供给，装配时 ctx 尚未就绪） */
  parentTools: () => string[];
  /** 父会话当前记忆（ui-state 与输入框提交同源；每次 activation 取一次 = 权限快照 §8） */
  promptOptions: () => Promise<SubagentSnapshot>;
  /** 诊断出口（缺省 console.warn） */
  warn?: (message: string) => void;
}

interface BookEntry {
  name: string;
  agent: string;
  description: string;
  runId: string;
  model: string;
  /** 续聊思考档（会话级改选；缺省沿 activation 快照口径——2026-12-16 续聊 chrome 批） */
  effort?: ReasoningEffort;
  /** 续聊权限模式（会话级改选；下一 activation 放行快照宽严——审批永不问不变） */
  permissionMode?: PermissionMode;
  status: SubagentStatus;
  stoppedBy?: "user" | "model" | "system";
  callId: string;
  turn: string;
  step: number;
  fork: boolean;
  startedAt: number;
  endedAt?: number;
  settleId?: string;
  usage?: SubagentInfo["usage"];
  toolUseCount?: number;
  durationMs?: number;
  report?: string;
  truncated?: boolean;
  error?: string;
  /** 排队中的任务正文（拿到槽位时交给 handle.run） */
  prompt?: string;
  /** 排队续聊的干净配对合成文（整体审查批修法 A，commands.md §3 排队例外）：仅当
   *  「无派发正文、本条是唯一排队内容」时暂存——launch 随 activation 透传（子账本
   *  user 行存原文展示、合成入模）；任务正文 / 多条排队合并时清空（模型面不替换，
   *  token 原样进正文——真实降级，commands.md §3 登记） */
  pendingModelText?: string;
  /** fork 切点（派发时刻冻结的父账本最后一个 turn/end seq——建立推迟到启动后，
   *  cut 点不能再取启动时的实时账本，否则切点漂移） */
  forkAtSeq?: number;
  /** 运行中句柄（重启恢复 / 排队中的条目没有——建立推迟到 activation 时刻） */
  handle?: ChildAgentHandle;
  /** 显式停止的 stoppedBy（结算据此落账——abort 信号本身不带原因） */
  pendingStop?: "user" | "model" | "system";
  /** 已结算次数（settleId = `<runId>#<n>`；批 2 续聊按次自增） */
  activations: number;
  /** 历次 activation 的 usage 累计（批 2 familyUsage；父 token 预算不吸收） */
  usageTotal: TokenUsage;
  /** 无进展提醒档位（批 2）：0 = 距首档；每次提醒 +1，进展恢复归零 */
  stallLevel: number;
  /** 档位基线（最近一次进展的毫秒时间；进展变化才归零） */
  stallBase: number;
  /** 无进展提醒计数（settleId = `<runId>#stall#<n>` 的 n） */
  stallCount: number;
  /** 收尾进行中（settle 窗口：状态已落终态、句柄尚未 dispose）——续聊/收尾要等它，
   *  否则会撞子会话文件锁（批量续聊测试暴露的竞态） */
  settling?: Promise<void>;
  /** 续聊重装配进行中（并发 send_message 到同一已结算子代理时串行化——后到者等它完成，
   *  再作为新 activation 的插话进场） */
  resuming?: Promise<void>;
  /** 派发（activation 起点）的父会话记忆快照（子 run 的 PromptOptions） */
  snapshot: SubagentSnapshot;
}

/** meta.json 形状（subagent.md §12.2）：状态 / 工种 / 模型 / usage / 起止 / settleId。
 *  批 1 的消费者是人工排查与批 2 续聊；恢复以父账本为准（P1 对偶），meta 只是随写快照。 */
interface ChildMeta {
  name: string;
  agent: string;
  description: string;
  runId: string;
  model: string;
  effort?: ReasoningEffort;
  permissionMode?: PermissionMode;
  status: SubagentStatus;
  stoppedBy?: string;
  settleId?: string;
  callId: string;
  startedAt: number;
  endedAt?: number;
  usage?: SubagentInfo["usage"];
  toolUseCount?: number;
  durationMs?: number;
}

async function atomicWriteJson(filePath: string, value: unknown): Promise<void> {
  const tmp = `${filePath}.tmp-${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
  try {
    const handle = await fs.open(tmp, "wx");
    try {
      await handle.writeFile(JSON.stringify(value, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, filePath);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

const isTerminal = (status: SubagentStatus): boolean => status !== "queued" && status !== "running";

/** usage 累计（familyUsage；字段全可缺省——只加出现过的键） */
const USAGE_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "reasoningTokens",
] as const;
function addUsage(total: TokenUsage, delta: TokenUsage): TokenUsage {
  const out: TokenUsage = { ...total };
  for (const key of USAGE_FIELDS) {
    const value = delta[key];
    if (typeof value === "number") out[key] = (out[key] ?? 0) + value;
  }
  return out;
}

/** 子账本 turn/end reason → 结算状态（恢复路；终态词表） */
function outcomeStatus(reason: string): "completed" | "error" | "interrupted" {
  if (reason === "completed" || reason === "max-tokens") return "completed";
  if (reason === "error") return "error";
  return "interrupted"; // aborted / blocked / interrupted / forked → 宿主收尾口径
}

export function subagentPlugin(options: SubagentPluginOptions): ServiceDefinition<SubagentService> {
  return {
    name: "subagents",
    inject: ["agentHost", "config", "session", "loop"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const warn = options.warn ?? ((message: string) => console.warn(`[subagent] ${message}`));
      const session = cx.get("session");
      const loop = cx.get("loop");
      const agentHost = cx.get("agentHost");
      const config = cx.get("config");

      // 回合游标（工具执行在回合内——派发 system/message 与 start 事件要落对锚点）
      let currentTurn = "";
      let currentStep = 0;
      ctx.events.on("turn/start", (payload: unknown) => {
        currentTurn = String((payload as { turn?: unknown }).turn ?? "");
        currentStep = 0;
      });
      ctx.events.on("step/start", (payload: unknown) => {
        const p = payload as { turn?: unknown; step?: unknown };
        if (typeof p.turn === "string") currentTurn = p.turn;
        if (typeof p.step === "number") currentStep = p.step;
      });

      // ── 工种表（挂载时发现一次；指纹变化 = 重装配 = 重发现，subagent.md §5.7）──
      const discovery = await discoverKinds(options.sources);
      for (const diagnostic of discovery.diagnostics) warn(diagnostic);
      const kinds = collapseKinds(discovery.kinds);

      // ── 可配（settings plugins.plugin-subagent.options；§18）：缓存 + 每次派发刷新
      const cachedLimits = {
        maxActive: SUBAGENT_MAX_ACTIVE,
        maxQueued: SUBAGENT_MAX_QUEUED,
        reportLimit: SUBAGENT_REPORT_LIMIT,
        stallNotifyMs: SUBAGENT_STALL_NOTIFY_MS,
        stallMaxIntervalMs: SUBAGENT_STALL_MAX_INTERVAL_MS,
      };
      const refreshLimits = async (): Promise<void> => {
        const s = (await config.get<SubagentSettings>("plugin-subagent")) ?? {};
        cachedLimits.maxActive =
          typeof s.maxActive === "number" && s.maxActive > 0 ? s.maxActive : SUBAGENT_MAX_ACTIVE;
        cachedLimits.maxQueued =
          typeof s.maxQueued === "number" && s.maxQueued >= 0 ? s.maxQueued : SUBAGENT_MAX_QUEUED;
        cachedLimits.reportLimit =
          typeof s.reportLimit === "number" && s.reportLimit > 0
            ? s.reportLimit
            : SUBAGENT_REPORT_LIMIT;
        cachedLimits.stallNotifyMs =
          typeof s.stallNotifyMs === "number" && s.stallNotifyMs > 0
            ? s.stallNotifyMs
            : SUBAGENT_STALL_NOTIFY_MS;
        cachedLimits.stallMaxIntervalMs =
          typeof s.stallMaxIntervalMs === "number" && s.stallMaxIntervalMs > 0
            ? s.stallMaxIntervalMs
            : SUBAGENT_STALL_MAX_INTERVAL_MS;
      };
      await refreshLimits();

      // ── 账目重建（P1 对偶）：start 建卡、settled 收口（first-settle-wins 的读半边）──
      const book = new Map<string, BookEntry>();
      /** 起名预留集（2026-12-03 原子化）：名字在同步段先落这里、book.set 后由 finally 释放。
       *  不进 list/capacity（不闪卡不占额）——只用于查册防撞。活体教训：GLM 一句话并发派三
       *  个，三个调用都在对方 book.set 前查册（中间隔着 await 刷新上限/解析模型），全领
       *  agent-1 → Map 同键覆盖 → 前两个成幽灵：在跑、会结算，但 list/interrupt 查无此人。 */
      const reserving = new Set<string>();
      /** 收尾态（disposeTree 起置 true）：阻止收口路径再启动排队项 */
      let disposing = false;
      const restoreEvent = (type: string, data: Record<string, unknown>, time: number): void => {
        if (type === "subagent/start") {
          const name = String(data.name ?? "");
          const existing = book.get(name);
          if (existing === undefined) {
            book.set(name, {
              name,
              agent: String(data.agent ?? ""),
              description: String(data.description ?? ""),
              runId: String(data.childSessionId ?? ""),
              model: String(data.model ?? ""),
              status: (data.status === "queued" ? "queued" : "running") as SubagentStatus,
              callId: String(data.callId ?? ""),
              turn: String(data.turn ?? ""),
              step: typeof data.step === "number" ? data.step : 0,
              fork: data.fork === true,
              startedAt: time,
              activations: 0,
              usageTotal: {},
              stallLevel: 0,
              stallBase: time,
              stallCount: 0,
              snapshot: {},
            });
          } else {
            // 排队 → 拿到槽位的翻转（第二条 start{running}）；批 2：已结算后的续聊也会
            // 重落 start{running}（新 activation），同样从终态翻回运行中
            existing.status = data.status === "queued" ? "queued" : "running";
            if (existing.status === "running") {
              existing.endedAt = undefined;
              // 在线续聊路（message()）同款：新 activation 起点清上一轮结算残留——
              // 否则重启回放后「续聊已完成」的行仍挂旧 stoppedBy（2026-12-05 审查 ②）
              existing.stoppedBy = undefined;
              existing.report = undefined;
              existing.truncated = undefined;
              existing.error = undefined;
            }
            existing.stallLevel = 0;
            existing.stallBase = time;
          }
          return;
        }
        if (type === "subagent/settled") {
          const name = String(data.name ?? "");
          const status = String(data.status ?? "completed") as SubagentStatus;
          const entry = book.get(name);
          if (entry === undefined) {
            // 孤儿 settled（畸形序兜底）：照建终态条目——名字占用与通知对账照常成立
            book.set(name, {
              name,
              agent: String(data.agent ?? ""),
              description: "",
              runId: String(data.runId ?? data.childSessionId ?? ""),
              model: "",
              status,
              ...(typeof data.stoppedBy === "string"
                ? { stoppedBy: data.stoppedBy as BookEntry["stoppedBy"] }
                : {}),
              callId: String(data.callId ?? ""),
              turn: String(data.turn ?? ""),
              step: typeof data.step === "number" ? data.step : 0,
              fork: false,
              startedAt: time,
              endedAt: time,
              ...(typeof data.settleId === "string" ? { settleId: data.settleId } : {}),
              activations: 1,
              usageTotal: (data.usage as TokenUsage | undefined) ?? {},
              stallLevel: 0,
              stallBase: time,
              stallCount: 0,
              snapshot: {},
            });
            return;
          }
          if (isTerminal(entry.status)) return; // first-settle-wins（读半边）
          entry.status = status;
          // 结算时刻必须取事件自带时间（time）：本函数只被账本回放调用（挂载/重挂重建），
          // 曾用 Date.now() 导致每次重启把已结算行重盖成「重启时刻 − 派发时刻」，显示时长
          // 随重启无限增长（2026-12-04 用户双截图锚定：同批五行恰好同涨 9503.6s = 两次重启间隔）
          entry.endedAt = time;
          entry.activations += 1;
          entry.stallLevel = 0;
          if (typeof data.settleId === "string") entry.settleId = data.settleId;
          if (typeof data.stoppedBy === "string") {
            entry.stoppedBy = data.stoppedBy as BookEntry["stoppedBy"];
          }
          if (typeof data.report === "string") entry.report = data.report;
          if (typeof data.durationMs === "number") entry.durationMs = data.durationMs;
          if (typeof data.toolUseCount === "number") entry.toolUseCount = data.toolUseCount;
          if (data.usage !== undefined) {
            entry.usage = data.usage as SubagentInfo["usage"];
            entry.usageTotal = addUsage(entry.usageTotal, data.usage as TokenUsage);
          }
          if (data.truncated === true) entry.truncated = true;
          if (typeof data.error === "string") entry.error = data.error;
        }
      };
      for (const event of session.events()) {
        if (event.type === "subagent/start" || event.type === "subagent/settled") {
          restoreEvent(event.type, event.data as Record<string, unknown>, event.time);
        }
      }

      // ── 派发上下文（指引 + 工种列表：追加式 user/message，内容等值跳过）──
      const guidanceText = (): string => {
        const { maxActive } = cachedLimits;
        return [
          "Subagent dispatch guidance:",
          "- Dispatch independent tasks together in ONE message; they run concurrently.",
          "- After dispatching, do NOT sleep or poll while waiting (foreground `sleep` ≥ 25s is hard-blocked): continue with work that does not depend on the results, or end your turn — each final report arrives as a notice and opens a new turn. This rule exists because subagents run in the background, not because waiting is forbidden.",
          // dsh 原句（tool-subagent/src/index.ts:224；2026-12-05 审查补缺口）
          "- Collect the subagent results required to complete the task before giving the user a final answer.",
          `- Concurrency limit is ${maxActive}. As you approach the limit, stop dispatching and wait for existing subagents to finish.`,
          "- Subagents share the parent's working directory with NO conflict detection: parallel shells, formatters or scripts can overwrite each other's changes. Coordinate explicitly; review the final diff and run relevant tests yourself.",
        ].join("\n");
      };
      const agentsListText = (): string =>
        [
          "Available subagent kinds (use with the subagent tool's `agent` parameter):",
          ...kinds.map(
            (kind) =>
              `- ${kind.name}: ${kind.description}${
                kind.tools !== undefined && !kind.tools.includes("*")
                  ? ` (tools: ${kind.tools.join(", ")})`
                  : ""
              }`,
          ),
        ].join("\n");
      // ── 模型专用注记（2026-12-13 缓存铁律，session.md §4）──
      // 运行期状态一律 **追加** `user/message`（source 标记 → 投影不产行、只进模型历史），
      // 不得再写 `system/message`：系统块被适配器并进 `instructions`（请求第 0 个 token），
      // 同名 key 改写 = 指令前缀从中间变化 = 其后整个对话按全价重算（实测单次
      // `349,248 → 0`，40 份账本累计重算 117 万 token）。追加式前缀只增不改，缓存不失效。
      // 写链串行化：并发派发各自「读最新→判等→追加」会各判一次旧值、重复追加同内容
      // （2026-12-05 活体：10 连发 guidance×2、agents×3）。
      const noteContent = new Map<string, string>();
      for (const event of session.events()) {
        if (event.type !== "user/message") continue;
        const data = event.data as { source?: unknown; content?: unknown };
        if (typeof data.source === "string" && typeof data.content === "string") {
          noteContent.set(data.source, data.content);
        }
      }
      // 落账时机（2026-12-13 活体一拍修正）：`user/message` 若落在 `tool/call` 与
      // `tool/result` **之间**，派生历史会变成 assistant(tool_calls) → user → tool，
      // 破坏工具配对（provider 400「Tool result is missing for tool call」）。派发/结算
      // 都发生在工具执行期间，故：工具有在飞调用时只排队，等下一个 `loop/pre-step`
      // （步边界，必无在飞调用）再落账并随本步请求可见。
      const pendingNotes = new Map<string, { content: string; force: boolean }>();
      const toolCallInFlight = (): boolean => {
        const open = new Map<string, string>(); // callId → turn
        for (const event of session.events()) {
          const data = event.data as { callId?: unknown; turn?: unknown };
          const callId = String(data.callId ?? "");
          if (event.type === "tool/call") open.set(callId, String(data.turn ?? ""));
          else if (event.type === "tool/result") open.delete(callId);
        }
        for (const turn of open.values()) if (turn === currentTurn) return true;
        return false; // 跨回合孤儿（被打断无 result）不堵排队
      };
      let noteWriteTail: Promise<void> = Promise.resolve();
      /** 落账排队中的注记；force = 压缩后重发（旧注记可能被替换区间遮蔽）。返回真正落下的条目 */
      const flushModelNotes = (): Promise<Array<{ source: string; content: string }>> => {
        // landed 提到外层：失败时把已落下的部分照常返回（见下面的 catch）
        const landed: Array<{ source: string; content: string }> = [];
        const run = noteWriteTail.then(async () => {
          for (const [source, note] of [...pendingNotes]) {
            pendingNotes.delete(source);
            if (!note.force && noteContent.get(source) === note.content) continue;
            await session.append({
              type: "user/message",
              data: {
                turn: currentTurn || "dispatch",
                step: currentStep,
                content: note.content,
                source,
              },
            });
            noteContent.set(source, note.content);
            landed.push({ source, content: note.content });
          }
          return landed;
        });
        noteWriteTail = run.then(
          () => undefined,
          (err: unknown) => {
            warn(`model note write failed: ${err instanceof Error ? err.message : String(err)}`);
          },
        );
        // **注记落账失败绝不外抛**：pre-step 里 `await` 它——抛了会把整个回合作废；
        // `compaction/applied`（serial）里 `void` 它——抛了就是未捕获拒绝。失败只告警，
        // 已落下的条目照常返回（软机制不阻断主流程，同 todo/inject 记账口径）。
        return run.catch(() => landed);
      };
      const appendModelNote = (source: string, content: string, force = false): Promise<void> => {
        pendingNotes.set(source, { content, force });
        return toolCallInFlight() ? Promise.resolve() : flushModelNotes().then(() => undefined);
      };
      // 步边界兜底：工具有在飞调用时排下的注记在这里落账，并随本步请求一并可见
      cx.events.onWaterfall(
        "loop/pre-step",
        async (raw, next) => {
          const value = raw as { messages?: unknown };
          // 无排队 = 零成本放行；仍有在飞调用（被打断的孤儿）→ 留到回合切换后再落
          if (pendingNotes.size === 0 || toolCallInFlight()) return next(value);
          const landed = await flushModelNotes();
          if (landed.length > 0 && Array.isArray(value.messages)) {
            value.messages = [
              ...value.messages,
              ...landed.map((note) => ({ role: "user", content: note.content })),
            ];
          }
          return next(value);
        },
        { name: "subagent" },
      );

      /** 父压缩子代理快照（批 2，subagent.md §7.5）：运行中优先 + 最近已结算，≤20 条；
       *  追加 `user/message source=subagent-state`（append-only；投影不产行、只进模型历史）。
       *  只渲染文本，不决定时机——写入时机见下面 compaction/active 钩子：只在压缩后写一次。 */
      const stateSnapshotText = (): string => {
        const active = [...book.values()]
          .filter((item) => item.status === "running" || item.status === "queued")
          .reverse();
        const done = [...book.values()]
          .filter((item) => isTerminal(item.status))
          .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
        const picked = [...active, ...done].slice(0, SUBAGENT_STATE_MAX);
        const clip = (text: string): string => {
          const chars = [...text];
          return chars.length <= SUBAGENT_STATE_DESCRIPTION_MAX
            ? text
            : `${chars.slice(0, SUBAGENT_STATE_DESCRIPTION_MAX).join("")}…`;
        };
        return [
          "Subagents of this session (state snapshot; running first, then most recently settled; " +
            "this supersedes any earlier subagent snapshot):",
          ...picked.map(
            (item) =>
              `- ${item.name} (${item.agent}, ${item.status}): ${clip(item.description)} — child ${item.runId}`,
          ),
          ...(picked.length === 0 ? ["- (none)"] : []),
        ].join("\n");
      };
      // 快照**只在压缩之后写一次**（2026-12-13 收敛，对齐 dsh「完成时推、平时可查」）：
      // 替换区间已改写历史，缓存本来就要重算，这一次写入是免费的；平时（派发 / 结算）
      // 不再推运行态——模型靠 `list_agents` 查、靠结算通知里的 stillRunning 知道剩余。
      // 旧实现每次派发/结算都推一条：既在历史里累积，又是这次缓存与工具配对 bug 的来源。
      // 钩子用 `compaction/applied`（serial，替换记录真的落账后才发）而不是
      // `compaction/active{active:false}`——后者在「历史不足被跳过」时也会发（2026-12-14
      // 活体实锚：27K 会话压缩被跳过，快照照写了一条），跳过/失败时无需补快照。
      cx.events.onSerial("compaction/applied", () => {
        if (book.size === 0) return; // 从没用过子智能体：不写空快照
        void appendModelNote(SUBAGENT_STATE_SOURCE, stateSnapshotText(), true);
      });

      // ── 结算 ──
      const childDirOf = (runId: string): string =>
        path.join(session.directory, SUBAGENTS_DIR, runId);

      const writeMeta = async (entry: BookEntry): Promise<void> => {
        // 建立推迟到启动后（2026-12-05 审查 ①）：排队项派发时子目录还不存在——先补建
        await fs.mkdir(childDirOf(entry.runId), { recursive: true }).catch(() => {});
        const meta: ChildMeta = {
          name: entry.name,
          agent: entry.agent,
          description: entry.description,
          runId: entry.runId,
          model: entry.model,
          ...(entry.effort !== undefined ? { effort: entry.effort } : {}),
          ...(entry.permissionMode !== undefined ? { permissionMode: entry.permissionMode } : {}),
          status: entry.status,
          ...(entry.stoppedBy !== undefined ? { stoppedBy: entry.stoppedBy } : {}),
          ...(entry.settleId !== undefined ? { settleId: entry.settleId } : {}),
          callId: entry.callId,
          startedAt: entry.startedAt,
          ...(entry.endedAt !== undefined ? { endedAt: entry.endedAt } : {}),
          ...(entry.usage !== undefined ? { usage: entry.usage } : {}),
          ...(entry.toolUseCount !== undefined ? { toolUseCount: entry.toolUseCount } : {}),
          ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
        };
        await atomicWriteJson(path.join(childDirOf(entry.runId), "meta.json"), meta).catch((err) =>
          warn(
            `meta write failed for ${entry.name}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      };

      /** 选择三件套从 meta 回灌（六次 chrome 批）：父账本无此域（选择发生在 start 之后），
       *  meta.json 是唯一持久处——重启恢复 / 首次改选前调用，幂等 */
      const hydrateSelection = async (entry: BookEntry): Promise<void> => {
        if (entry.effort !== undefined && entry.permissionMode !== undefined) return;
        try {
          const raw = await fs.readFile(path.join(childDirOf(entry.runId), "meta.json"), "utf8");
          const meta = JSON.parse(raw) as ChildMeta;
          if (entry.model === "" && meta.model !== "") entry.model = meta.model;
          if (meta.effort !== undefined && entry.effort === undefined) entry.effort = meta.effort;
          if (meta.permissionMode !== undefined && entry.permissionMode === undefined) {
            entry.permissionMode = meta.permissionMode;
          }
        } catch {
          // 无 meta / 读不了：维持现状（选择缺省沿 activation 口径）
        }
      };

      const appendSettled = async (
        entry: BookEntry,
        settleId: string,
        settlement: {
          status: "completed" | "error" | "cancelled" | "interrupted";
          stoppedBy?: "user" | "model" | "system";
          report: string;
          truncated?: boolean;
          usage: SubagentInfo["usage"];
          toolUseCount: number;
          durationMs: number;
          error?: string;
        },
      ): Promise<void> => {
        const settledData = {
          turn: entry.turn || currentTurn || "settle",
          step: entry.step,
          settleId,
          name: entry.name,
          childSessionId: entry.runId,
          runId: entry.runId,
          agent: entry.agent,
          callId: entry.callId,
          status: settlement.status,
          ...(settlement.stoppedBy !== undefined ? { stoppedBy: settlement.stoppedBy } : {}),
          report: settlement.report,
          ...(settlement.truncated === true ? { truncated: true } : {}),
          usage: settlement.usage,
          toolUseCount: settlement.toolUseCount,
          durationMs: settlement.durationMs,
          ...(settlement.error !== undefined ? { error: settlement.error } : {}),
        };
        // 账本 append + 总线 emit 同点（hooks 批 2026-12-17）：SubagentStop 生态钩子
        // 监听总线（此前仅账本 append 无总线事件——读者件七缝无缝可挂）
        await session.append({ type: "subagent/settled", data: settledData });
        cx.events.emit("subagent/settled", settledData);
      };

      /** 结算落账保险（⑧，2026-12-05 审查）：写账失败不阻断收尾——登记簿已终态，重启对账
       *  按差集自愈补账；句柄释放与队列推进必须照走（原实现 appendSettled 抛出会跳过
       *  dispose 与 tryLaunchQueued，异常外逃还可能带崩进程）。全部收口路共用 */
      const appendSettledSafe = async (
        entry: BookEntry,
        settleId: string,
        settlement: Parameters<typeof appendSettled>[2],
      ): Promise<void> => {
        try {
          await appendSettled(entry, settleId, settlement);
        } catch (err) {
          warn(
            `settled append failed for ${entry.name}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      };

      /** 手工收口统一尾段（2026-12-15 修复批 #8）：填终态 → endedAt → activations+1 →
       *  settleId → writeMeta → settled 落账。此前同一套约 20 行 ×8 份手抄（派发启动失败 /
       *  排队取消 / 启动失败推进 / disposeTree 强制收口 / reconcile 三路 / 孤儿审计），
       *  已现漂移——stoppedBy 有的写有的不写、tryLaunchQueued 失败路漏 writeMeta。收编
       *  一处后语义只有一个版本。settle() 主路不经此（它另有 first-settle-wins 与
       *  settling 收尾窗口语义）。返回 settleId 供通知投递用。 */
      const finalizeEntry = async (
        entry: BookEntry,
        outcome: {
          status: "completed" | "error" | "cancelled" | "interrupted";
          stoppedBy?: "user" | "model" | "system";
          endedAt?: number;
          report: string;
          truncated?: boolean;
          usage?: TokenUsage;
          toolUseCount?: number;
          durationMs?: number;
          error?: string;
        },
      ): Promise<string> => {
        entry.status = outcome.status;
        entry.endedAt = outcome.endedAt ?? Date.now();
        entry.activations += 1;
        const settleId = `${entry.runId}#${entry.activations}`;
        entry.settleId = settleId;
        if (outcome.stoppedBy !== undefined) entry.stoppedBy = outcome.stoppedBy;
        entry.report = outcome.report;
        entry.truncated = outcome.truncated || undefined;
        entry.usage = outcome.usage ?? { inputTokens: 0, outputTokens: 0 };
        entry.toolUseCount = outcome.toolUseCount ?? 0;
        entry.durationMs = outcome.durationMs ?? 0;
        entry.error = outcome.error;
        await writeMeta(entry);
        await appendSettledSafe(entry, settleId, {
          status: outcome.status,
          ...(outcome.stoppedBy !== undefined ? { stoppedBy: outcome.stoppedBy } : {}),
          report: outcome.report,
          ...(outcome.truncated ? { truncated: outcome.truncated } : {}),
          usage: entry.usage,
          toolUseCount: entry.toolUseCount,
          durationMs: entry.durationMs,
          ...(outcome.error !== undefined ? { error: outcome.error } : {}),
        });
        return settleId;
      };

      /** 通知投递（subagent.md §12.3）：忙时入队 / 闲且未冻结开新回合 / 冻结只入队——
       *  loop.send(settleId) 一条路径全覆盖。PromptOptions = 投递时父会话当前记忆
       *  （与输入框提交同源，非派发时快照——用户中途换模型，通知开的回合跟新选择）。 */
      const deliverNotice = async (
        entry: BookEntry,
        settleId: string,
        report: string,
      ): Promise<void> => {
        const stillRunning = [...book.values()]
          .filter(
            (item) => item !== entry && (item.status === "running" || item.status === "queued"),
          )
          .slice(0, SUBAGENT_STILL_RUNNING_MAX)
          .map((item) => ({ name: item.name, description: item.description }));
        const text = wrapNotice({
          name: entry.name,
          status: entry.status,
          report,
          ...(stillRunning.length > 0 ? { stillRunning } : {}),
        });
        const snapshot = await options.promptOptions();
        await loop.send(text, {
          source: "subagent-settled",
          settleId,
          modelId: snapshot.modelId,
          reasoningEffort: snapshot.reasoningEffort,
          permissionMode: snapshot.permissionMode,
        });
      };

      /** 无进展提醒（批 2，subagent.md §9/§18）：15min 起、每次翻倍、上限 4h；只提醒不杀。
       *  「无进展」= 没有新的模型请求、也没有工具调用结束（handle.activity 同一份事实）。
       *  提醒走 notice 通道（source=subagent-stall，settleId=`<runId>#stall#<n>`）——父忙时
       *  入队、step 边界进场；父冻结时只入队不解冻（loop 既有 notice 纪律） */
      const stallTextFor = (entry: BookEntry, idleMs: number): string => {
        const minutes = Math.max(1, Math.round(idleMs / 60_000));
        const tools = entry.handle?.activity().runningTools ?? [];
        const inFlight =
          tools.length > 0 ? `; tools in flight: ${tools.map((item) => item.tool).join(", ")}` : "";
        return [
          `Subagent ${entry.name} (${entry.agent}) has made no progress for ${minutes} minute(s)${inFlight}.`,
          "This is a status report, not a failure: long tests, builds and polling loops can take this long. If this is expected, do nothing and end your turn.",
          "Only if there is a concrete reason it is stuck (for example waiting for input that will never arrive), stop it with interrupt_agent.",
        ].join("\n");
      };
      const stallInterval = (level: number): number =>
        Math.min(
          cachedLimits.stallNotifyMs * 2 ** Math.min(level, 30),
          cachedLimits.stallMaxIntervalMs,
        );
      const emitStall = async (entry: BookEntry, idleMs: number): Promise<void> => {
        if (entry.status !== "running" || entry.handle === undefined) return; // 收尾竞态：不再发
        const settleId = `${entry.runId}#stall#${entry.stallCount + 1}`;
        const text = stallTextFor(entry, idleMs);
        await session.append({
          type: "subagent/stall",
          data: {
            turn: entry.turn || currentTurn || "stall",
            step: entry.step,
            settleId,
            name: entry.name,
            childSessionId: entry.runId,
            idleMs,
            text,
          },
        });
        entry.stallLevel += 1;
        entry.stallCount += 1;
        const snapshot = await options.promptOptions();
        await loop.send(text, {
          source: SUBAGENT_STALL_SOURCE,
          settleId,
          modelId: snapshot.modelId,
          reasoningEffort: snapshot.reasoningEffort,
          permissionMode: snapshot.permissionMode,
        });
      };
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      let stallTicking = false;
      let stopped = false;
      const tickStalls = async (): Promise<void> => {
        if (stallTicking || disposing || stopped) return;
        stallTicking = true;
        try {
          for (const entry of [...book.values()]) {
            if (entry.status !== "running") continue;
            const handle = entry.handle;
            if (handle === undefined) continue;
            const last = handle.activity().lastProgressAt;
            if (last > entry.stallBase) {
              // 有进展：档位归零，重新从首档计时
              entry.stallBase = last;
              entry.stallLevel = 0;
            }
            let guard = 0;
            while (guard < 8) {
              const idle = Date.now() - entry.stallBase;
              if (idle < stallInterval(entry.stallLevel)) break;
              await emitStall(entry, idle);
              guard += 1;
            }
          }
        } catch (err) {
          warn(`stall check failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          stallTicking = false;
          scheduleStallTick();
        }
      };
      const scheduleStallTick = (): void => {
        if (stopped || disposing) return;
        const period = Math.max(20, Math.min(60_000, Math.floor(cachedLimits.stallNotifyMs)));
        stallTimer = setTimeout(() => void tickStalls(), period);
        stallTimer.unref?.();
      };
      scheduleStallTick();

      /** 结算（first-settle-wins 的写半边）：账目 → meta → settled 落账 → 通知 */
      const settle = async (
        entry: BookEntry,
        settlement: ChildSettlement,
        stoppedBy: BookEntry["stoppedBy"],
      ): Promise<void> => {
        if (isTerminal(entry.status)) return;
        // 收尾窗口（状态已终态、句柄尚未 dispose）：续聊必须等收尾完成再重装配，
        // 否则同目录文件锁未释放 → SessionLockedError
        let releaseSettling!: () => void;
        entry.settling = new Promise<void>((resolve) => {
          releaseSettling = resolve;
        });
        try {
          const { reportLimit } = cachedLimits;
          const cut = truncateReport(settlement.report, reportLimit);
          const status: SubagentStatus =
            stoppedBy !== undefined && stoppedBy !== "system"
              ? "cancelled"
              : settlement.status === "completed"
                ? "completed"
                : settlement.status === "error"
                  ? "error"
                  : stoppedBy === "system"
                    ? "interrupted"
                    : settlement.status;
          // 顺序即窗口：登记簿先终态、账本后落（下方 appendSettledSafe）——窗内 fork/重启
          // 重放只见 started-无-settled（收口 interrupted）；外部要持久基线必须直读账本
          entry.status = status;
          entry.endedAt = Date.now();
          entry.activations += 1;
          const settleId = `${entry.runId}#${entry.activations}`;
          entry.settleId = settleId;
          if (stoppedBy !== undefined) entry.stoppedBy = stoppedBy;
          entry.report = cut.text;
          entry.truncated = cut.truncated || undefined;
          entry.usage = settlement.usage;
          entry.usageTotal = addUsage(entry.usageTotal, settlement.usage);
          entry.toolUseCount = settlement.toolUseCount;
          entry.durationMs = settlement.durationMs;
          entry.error = settlement.error;
          entry.stallLevel = 0;
          const handle = entry.handle;
          entry.handle = undefined;
          await writeMeta(entry);
          await appendSettledSafe(entry, settleId, {
            // 状态同源（登记簿与账本一字不差）：book 侧收敛成 cancelled/interrupted 时
            // 账本也落收敛值——否则重启重放（restoreEvent 读账本）会把用户停止的子代理
            // 翻回原始态，面板与卡片各说各话。此处必为四终态之一（上方收敛链已定）。
            status: status as "completed" | "error" | "cancelled" | "interrupted",
            ...(stoppedBy !== undefined ? { stoppedBy } : {}),
            report: cut.text,
            truncated: cut.truncated,
            usage: settlement.usage,
            toolUseCount: settlement.toolUseCount,
            durationMs: settlement.durationMs,
            ...(settlement.error !== undefined ? { error: settlement.error } : {}),
          });
          try {
            await deliverNotice(entry, settleId, cut.text);
          } catch (err) {
            // 通知投递失败不吞账：settled 已落账，挂载对账会补投
            warn(
              `notice delivery failed for ${entry.name}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          // 结算即收尾：子 harness 释放（文件锁 / SSE 订阅）——续聊由 message() 从子账本
          // 重新装配（§5.3/§12.3）；批 1 只丢引用不 dispose 会悬住锁，Windows 上删父目录 EBUSY
          await handle?.dispose().catch(() => {});
          tryLaunchQueued(); // 空出槽位 → FIFO 推进
        } finally {
          releaseSettling();
          entry.settling = undefined;
        }
      };

      const startPayload = (entry: BookEntry, status: "queued" | "running") => ({
        turn: entry.turn || currentTurn || "dispatch",
        step: entry.step,
        name: entry.name,
        childSessionId: entry.runId,
        agent: entry.agent,
        model: entry.model,
        description: entry.description,
        callId: entry.callId,
        depth: 1 as const,
        ...(entry.fork ? { fork: true } : {}),
        status,
      });

      /** 子 harness 装配（launch / 续聊共用，2026-12-05 审查 ①+⑩）：建立**推迟到
       *  activation 时刻**——派发只挂号不装配。撞车窗（派发 await create 期间兄弟结算 →
       *  tryLaunchQueued 捡起无句柄排队项 → 假「启动失败」通知）随「排队项不再持句柄」
       *  整体消失；agentHost 侧的允许快照（sessionAllowance）与 PromptOptions 从此都落
       *  真启动点，「快照点 = activation 起点」名实相符。宿主（server / sdk）零改动。 */
      const createChildHandle = async (
        entry: BookEntry,
        opts?: { forkAtSeq?: number },
      ): Promise<ChildAgentHandle> => {
        const kind = kinds.find((item) => item.name === entry.agent);
        if (kind === undefined) {
          throw new Error(
            `agent kind "${entry.agent}" is no longer available; cannot start ${entry.name}`,
          );
        }
        const slash = entry.model.indexOf("/");
        return agentHost.create({
          parentSessionId: session.header().id,
          parentToolCallId: entry.callId,
          runId: entry.runId,
          name: entry.name,
          agent: entry.agent,
          description: entry.description,
          cwd: session.header().cwd,
          systemPrompt: kind.prompt,
          ...(slash > 0
            ? {
                model: {
                  provider: entry.model.slice(0, slash),
                  id: entry.model.slice(slash + 1),
                },
              }
            : {}),
          tools: { allow: childToolFace(kind) },
          maxTurns: kind.maxTurns,
          ...(kind.skills !== undefined ? { skills: kind.skills } : {}),
          ...(opts?.forkAtSeq !== undefined ? { forkAtSeq: opts.forkAtSeq } : {}),
        });
      };

      /** 拿到槽位后的启动（排队翻转 + handle.run 后台跑 + 结算接线）。
       *  snapshot 在此刻重取 = activation 起点的权限快照（排队项的起点是启动不是派发）。
       *  promptOverride = 续聊正文（不带 spawn 前导；前缀已在子账本历史里）。 */
      const launch = async (
        entry: BookEntry,
        promptOverride?: string,
        launchOpts?: { prefix?: boolean; modelText?: string },
      ): Promise<void> => {
        // 翻转先于建立（同步段占位）：并发 tryLaunchQueued 循环不会双启动同一条目；
        // 建立失败时两条失败路（排队→启动失败收口 / 直接→派发回滚）都会落 error 结算，
        // 不会留下 start{running} 无下文的孤儿行
        if (entry.status === "queued") {
          entry.status = "running";
          const startData = startPayload(entry, "running");
          await session.append({ type: "subagent/start", data: startData });
          cx.events.emit("subagent/start", startData);
        }
        if (entry.handle === undefined) {
          const fresh = await createChildHandle(entry, { forkAtSeq: entry.forkAtSeq });
          // 建立窗内条目可能已被收口（如重启恢复前点停止）：新句柄不进 run，直接释放
          if (isTerminal(entry.status)) {
            await fresh.dispose().catch(() => {});
            return;
          }
          entry.handle = fresh;
        }
        const snapshot = await options.promptOptions();
        // 排队续聊的干净配对合成文（修法 A）：launch 消费即清——settled 显式参优先
        const queuedModelText = entry.pendingModelText;
        entry.pendingModelText = undefined;
        entry.snapshot = {
          ...snapshot,
          modelId: entry.model,
          ...(entry.effort !== undefined ? { reasoningEffort: entry.effort } : {}),
          ...(entry.permissionMode !== undefined ? { permissionMode: entry.permissionMode } : {}),
          ...(launchOpts?.modelText !== undefined
            ? { modelText: launchOpts.modelText }
            : queuedModelText !== undefined
              ? { modelText: queuedModelText }
              : {}),
        };
        const prompt = promptOverride ?? entry.prompt ?? "";
        entry.prompt = undefined;
        entry.stallLevel = 0;
        entry.stallBase = Date.now();
        const handle = entry.handle;
        if (handle === undefined) throw new Error(`subagent ${entry.name} has no live handle`);
        if (entry.pendingStop !== undefined) {
          // 启动窗口内已被停止（interrupt 落在快照取数期间）：handle.interrupt 此时没有
          // controller 可掐——不启动 activation，直接按取消/收尾落账（否则会悬挂到无进展）
          await settle(
            entry,
            {
              status: "cancelled",
              report: "",
              usage: { inputTokens: 0, outputTokens: 0 },
              toolUseCount: 0,
              durationMs: 0,
            },
            entry.pendingStop,
          );
          return;
        }
        const text = launchOpts?.prefix === false ? prompt : TASK_PROMPT_PREFIX + prompt;
        const run = handle.run(text, entry.snapshot);
        void run
          .then((settlement) => settle(entry, settlement, entry.pendingStop))
          .catch((err: unknown) => {
            warn(
              `subagent ${entry.name} crashed: ${err instanceof Error ? err.message : String(err)}`,
            );
            entry.pendingStop ??= "system";
            void settle(
              entry,
              {
                status: "error",
                report: `Subagent failed: ${err instanceof Error ? err.message : String(err)}`,
                usage: { inputTokens: 0, outputTokens: 0 },
                toolUseCount: 0,
                durationMs: 0,
              },
              entry.pendingStop,
            );
          });
      };

      /** 槽位释放后按 FIFO 启动排队项（同一条派发路径，一次只推进一个空位）。
       *  调用点 = 任何让运行/排队条目离开 active 的收口（settle / 启动失败 / 排队项取消）
       *  ——漏一个就会出现「槽位空着、队列不动」的死队列（M5 批 1 审查抓出）。 */
      const tryLaunchQueued = (): void => {
        if (disposing) return; // 收尾路径（disposeTree）不再启动新子代理
        void (async () => {
          // 顶层兜底（⑧）：循环内任何未预料的抛出（如刷新快照失败）不得外逃成
          // unhandledRejection——void promise 的拒绝没人接会带崩进程
          try {
            for (;;) {
              // 只在「真正在跑」的数量腾出空位时推进——queued 项不占运行槽（用 active 判
              // 会让排队项彼此挡住：8 跑 + 1 排时空出一个槽，active 仍 = 8，永远推不动）
              const runningCount = [...book.values()].filter(
                (item) => item.status === "running",
              ).length;
              if (runningCount >= cachedLimits.maxActive) return;
              const next = [...book.values()].find((item) => item.status === "queued");
              if (next === undefined) return;
              try {
                await launch(next);
              } catch (err) {
                // 启动失败：条目收口 error，不占槽（派发已回执 queued——失败走通知）
                const message = err instanceof Error ? err.message : String(err);
                warn(`launch failed for ${next.name}: ${message}`);
                const report = `Subagent failed to start: ${message}`;
                const settleId = await finalizeEntry(next, {
                  status: "error",
                  report,
                  error: message,
                });
                await deliverNotice(next, settleId, report).catch(() => {});
                tryLaunchQueued(); // 启动失败的条目已出 active（排队→error）→ 继续推进
              }
            }
          } catch (err) {
            warn(`tryLaunchQueued crashed: ${err instanceof Error ? err.message : String(err)}`);
          }
        })();
      };

      const childToolFace = (kind: AgentKind): string[] => {
        const base = options.parentTools().filter((name) => !CHILD_EXCLUDED_TOOLS.has(name));
        let allowed =
          kind.tools !== undefined && !kind.tools.includes("*")
            ? base.filter((name) => kind.tools?.includes(name) === true)
            : base;
        const deny = kind.disallowedTools ?? [];
        if (deny.length > 0) allowed = allowed.filter((name) => !deny.includes(name));
        // 工种 skills 白名单在场 = 「这工种要用技能」的强信号：注册面自动并入 skill 工具
        // （盲审整体审查 P2-3——否则注入裁剪目录却调不到工具 = unknown tool，知情位与
        // 注册面互相打架）。父工具面没有 skill（宿主未装 plugin-skills）则无从并入。
        if (kind.skills !== undefined && !allowed.includes("skill") && base.includes("skill")) {
          allowed = [...allowed, "skill"];
        }
        return allowed;
      };

      const service: SubagentService = {
        kinds: () => kinds,
        list: () => {
          // 创建时间倒序（2026-12-04 用户拍板）：最新派发在前，一行终生占位不跳组；
          // startedAt 是台账事件时间（回放忠实），同批毫秒级同键由稳定排序落回派发序。
          // 分页不在服务端切——全量给到保险闸，界面按页翻（「加载更多」）
          const entries = [...book.values()].sort((a, b) => b.startedAt - a.startedAt);
          return entries.slice(0, SUBAGENT_LIST_MAX).map((entry) => {
            const activity: SubagentActivity | undefined =
              entry.status === "running" && entry.handle !== undefined
                ? entry.handle.activity()
                : undefined;
            return {
              name: entry.name,
              agent: entry.agent,
              description: entry.description,
              status: entry.status,
              childSessionId: entry.runId,
              ...(entry.model !== "" ? { model: entry.model } : {}),
              ...(entry.effort !== undefined ? { effort: entry.effort } : {}),
              ...(entry.permissionMode !== undefined
                ? { permissionMode: entry.permissionMode }
                : {}),
              ...(entry.usage !== undefined ? { usage: entry.usage } : {}),
              startedAt: entry.startedAt,
              ...(entry.endedAt !== undefined ? { endedAt: entry.endedAt } : {}),
              ...(entry.stoppedBy !== undefined
                ? { stoppedBy: entry.stoppedBy as "user" | "model" | "system" }
                : {}),
              // report/truncated 不出列表（⑤，2026-12-05 审查）：报告已在结算通知里给过
              // 模型，界面零消费——列表最胖时 200×32KB、面板每 2s 轮询一次纯属白抬
              ...(entry.error !== undefined ? { error: entry.error } : {}),
              ...(activity !== undefined ? { activity } : {}),
            };
          });
        },
        // 按 runId 直查名字（⑨，2026-12-05 审查）：不吃 list() 的 200 条保险闸——
        // 子会话输入框续聊的钥匙是 runId，超闸会话照常可续
        resolveByRunId: (runId) => {
          for (const entry of book.values()) {
            if (entry.runId === runId) return entry.name;
          }
          return undefined;
        },
        capacity: () => {
          const active = [...book.values()].filter(
            (item) => item.status === "running" || item.status === "queued",
          );
          const queued = active.filter((item) => item.status === "queued").length;
          return {
            running: active.length - queued,
            limit: cachedLimits.maxActive,
            queued,
            queueLimit: cachedLimits.maxQueued,
          };
        },
        dispatch: async (input) => {
          await refreshLimits();
          const kind =
            kinds.find((item) => item.name === (input.agent ?? "general-purpose")) ?? undefined;
          if (kind === undefined) {
            throw new Error(
              `unknown agent kind "${input.agent ?? ""}"; available: ${kinds.map((k) => k.name).join(", ")}`,
            );
          }
          // 起名 + 预留（同步段，原子）：查册 = book ∪ reserving。名字先落预留集再进任何
          // await——并发派发各查各的旧册、全领同名、后写覆盖先写（幽灵子代理）的竞态由此关死
          const usedNames = new Set([...book.keys(), ...reserving]);
          const name =
            input.name ??
            (() => {
              let index = 1;
              while (usedNames.has(`agent-${index}`)) index += 1;
              return `agent-${index}`;
            })();
          if (!SUBAGENT_NAME_PATTERN.test(name)) {
            throw new Error(
              `invalid subagent name "${name}" (lowercase letters, digits, hyphens; max 32 chars)`,
            );
          }
          if (usedNames.has(name)) {
            throw new Error(`subagent name "${name}" is already used in this session`);
          }
          reserving.add(name);
          try {
            // 模型解析（调用级 > 工种 > 继承父）：解析失败抛错 → 工具错误，不建子会话（§11）
            const wantedModel =
              input.model ??
              (kind.model !== "inherit" ? kind.model : undefined) ??
              (await options.promptOptions()).modelId ??
              undefined;
            const resolved = await config.model(wantedModel);
            const active = [...book.values()].filter(
              (item) => item.status === "running" || item.status === "queued",
            );
            const queued = active.filter((item) => item.status === "queued").length;
            if (active.length >= cachedLimits.maxActive && queued >= cachedLimits.maxQueued) {
              throw new Error(
                `subagent queue is full (${cachedLimits.maxQueued} queued, ${cachedLimits.maxActive} active); wait for existing subagents to settle`,
              );
            }
            const entry: BookEntry = {
              name,
              agent: kind.name,
              description: input.description,
              runId: randomUUID(),
              model: `${resolved.provider}/${resolved.model}`,
              status: "queued",
              callId: input.callId,
              turn: input.turn || currentTurn,
              step: currentStep,
              fork: input.fork === true,
              startedAt: Date.now(),
              activations: 0,
              usageTotal: {},
              stallLevel: 0,
              stallBase: Date.now(),
              stallCount: 0,
              snapshot: {},
              prompt: input.prompt,
            };
            book.set(name, entry);
            // fork 子代理（§5.2/§7.3）：切点 = 派发时刻父账本最后一个 turn/end（当前
            // in-flight turn 不带；一个都没有则从空开始）。派发时冻结进条目——建立推迟
            // 到启动后，cut 点不能等到启动再取实时账本（中间新收的回合会漂移切点）
            if (input.fork === true) {
              const forkAtSeq = [...session.events()]
                .reverse()
                .find((event) => event.type === "turn/end")?.seq;
              if (forkAtSeq !== undefined) entry.forkAtSeq = forkAtSeq;
            }
            // 建立（agentHost.create）推迟到 launch（审查 ①+⑩）：派发只挂号、落 start
            // 事件、写 meta——排队卡立即出现；排队项不再持子目录锁
            await appendModelNote(SUBAGENT_GUIDANCE_SOURCE, guidanceText());
            await appendModelNote(SUBAGENT_AGENTS_SOURCE, agentsListText());
            entry.status = active.length < cachedLimits.maxActive ? "running" : "queued";
            await session.append({
              type: "subagent/start",
              data: startPayload(entry, entry.status),
            });
            cx.events.emit("subagent/start", startPayload(entry, entry.status));
            await writeMeta(entry);
            if (entry.status === "running") {
              try {
                await launch(entry);
              } catch (err) {
                // 直接启动路的建立失败（①建立推迟后 create 移到 launch）：名册回滚 +
                // 账本落 error 收口——工具照旧报错、名字不烧、容量干净；start 事件已落，
                // settled 让重启回放不会复活幽灵条目（live 与回放两端一致）
                book.delete(name);
                entry.error = err instanceof Error ? err.message : String(err);
                await finalizeEntry(entry, {
                  status: "error",
                  report: `Subagent failed to start: ${entry.error}`,
                  error: entry.error,
                });
                throw err;
              }
            } else {
              tryLaunchQueued();
            }
            return {
              name,
              childSessionId: entry.runId,
              agent: entry.agent,
              status: entry.status === "queued" ? "queued" : "running",
            };
          } finally {
            // 预留释放（成功 = 名字已进 book；失败 = 名字不烧，可重用）——与 book.delete
            // 回滚互补：book 收正式账，reserving 只管并发窗口
            reserving.delete(name);
          }
        },
        // 按 runId 中止（2026-12-03 二修）：UI 停止的钥匙是孩子 id，不走「runId→查名字」
        // 绕路（四家同形；旧绕路在并发同名覆盖的名册下会 404——按钮死了都不报错）
        interruptByRunId: async (runId, stoppedBy) => {
          const entry = [...book.values()].find((item) => item.runId === runId);
          if (entry === undefined) return false;
          return service.interrupt(entry.name, stoppedBy);
        },
        interrupt: async (name, stoppedBy) => {
          const entry = book.get(name);
          if (entry === undefined) return false;
          if (isTerminal(entry.status)) {
            // 已结算 no-op（§5.6）；但续聊重装配在飞时记下停止意图——resume 启动前会看到
            if (entry.resuming !== undefined) entry.pendingStop = stoppedBy;
            return true;
          }
          if (entry.status === "queued") {
            entry.status = "cancelled";
            const handle = entry.handle;
            entry.handle = undefined;
            const settleId = await finalizeEntry(entry, {
              status: "cancelled",
              stoppedBy,
              report: "",
            });
            await deliverNotice(entry, settleId, "").catch(() => {});
            // 排队项的子 harness 已装配（锁在）则一并收尾；建立推迟后排队项通常无句柄
            //（no-op），有句柄 = 已在启动窗（锁在）——同样收尾不悬挂
            await handle?.dispose().catch(() => {});
            return true;
          }
          if (entry.handle === undefined) {
            // 重启恢复后句柄缺失（挂载对账前点停止）：子进程早已不存在——按取消直接
            // 收口落账，不再只记 pendingStop 空转（行会一直挂 running 等到对账）
            await settle(
              entry,
              {
                status: "cancelled",
                report: "",
                usage: { inputTokens: 0, outputTokens: 0 },
                toolUseCount: 0,
                durationMs: 0,
              },
              stoppedBy,
            );
            return true;
          }
          entry.pendingStop = stoppedBy;
          await entry.handle?.interrupt(stoppedBy);
          return true;
        },
        message: async (name, text, opts) => {
          await refreshLimits();
          const entry = book.get(name);
          if (entry === undefined) throw new Error(`unknown subagent "${name}"`);
          if (text.trim() === "") throw new Error("message must not be empty");
          const anchor = {
            turn: entry.turn || currentTurn || "message",
            step: entry.step,
            name,
            text,
          };
          if (entry.status === "running") {
            const handle = entry.handle;
            if (handle === undefined) {
              throw new Error(
                `subagent ${name} has no live handle (wait for restart reconciliation)`,
              );
            }
            await handle.send(text, opts); // 插话进子 loop 队列，下一 step 边界进场（§5.3；modelText 随队——interfaces #35）
            await session.append({ type: "subagent/message", data: anchor });
            return { ok: true };
          }
          if (entry.status === "queued") {
            // 尚未开跑：并入任务正文的是**原文**（子账本显示面正确——子 tab 显示用户
            // 敲的字，修法 A 拍板）；合成文走干净配对暂存（见 pendingModelText 注）
            const cleanPair =
              (entry.prompt === undefined || entry.prompt === "") &&
              entry.pendingModelText === undefined;
            entry.prompt =
              entry.prompt === undefined || entry.prompt === ""
                ? text
                : `${entry.prompt}\n\n${text}`;
            if (cleanPair && opts?.modelText !== undefined) {
              entry.pendingModelText = opts.modelText;
            } else if (!cleanPair) {
              entry.pendingModelText = undefined; // 合并场景：模型面不替换（降级登记）
            }
            await session.append({ type: "subagent/message", data: anchor });
            return { ok: true };
          }
          // 已结算：从子账本恢复子 Agent，开新一轮（新 activation，占并发槽——§5.3）。
          // 收尾尚未完成时先等（句柄未 dispose → 同目录锁未释放）
          if (entry.settling !== undefined) await entry.settling;
          // 并发续聊串行化：后到者等第一个重装配完成，再作为新 activation 的插话进场
          if (entry.resuming !== undefined) {
            await entry.resuming.catch(() => {});
            // status 在等待期间被别的续聊改写（TS 看不到异步变异，收窄需显式放宽）
            const now = entry.status as SubagentStatus;
            if (now === "running" && entry.handle !== undefined) {
              await entry.handle.send(text, opts);
              await session.append({ type: "subagent/message", data: anchor });
              return { ok: true };
            }
          }
          // 上一 activation 的停止意图不作数；本次装配期间 interrupt 新写入的会保留，
          // launch 见到即按取消收口（启动窗口竞态）
          entry.pendingStop = undefined;
          let releaseResume!: () => void;
          entry.resuming = new Promise<void>((resolve) => {
            releaseResume = resolve;
          });
          try {
            // 选择回灌在串行化窗口内（六次 chrome 批）：await 不得落在窗口建立之前，
            // 否则并发第二条消息读到 resuming=undefined 各开各的 activation（测试实锚）
            await hydrateSelection(entry);
            if (disposing || stopped) {
              throw new Error(`session is shutting down; cannot resume ${name}`);
            }
            const runningCount = [...book.values()].filter(
              (item) => item.status === "running",
            ).length;
            if (runningCount >= cachedLimits.maxActive) {
              throw new Error(
                `no free subagent slot (${runningCount}/${cachedLimits.maxActive}); wait for a running subagent to settle`,
              );
            }
            const kind = kinds.find((item) => item.name === entry.agent);
            if (kind === undefined) {
              throw new Error(
                `agent kind "${entry.agent}" is no longer available; cannot resume ${name}`,
              );
            }
            if (entry.model === "") {
              // 孤儿 settled（无 start）恢复时没有模型记录：按工种 / 父当前模型重新解析
              const wanted =
                kind.model !== "inherit" ? kind.model : (await options.promptOptions()).modelId;
              const resolved = await config.model(wanted);
              entry.model = `${resolved.provider}/${resolved.model}`;
            }
            let handle = entry.handle;
            if (handle === undefined) {
              // 续聊同路共用装配助手（审查 ①）：forkAtSeq 不带——子账本已存在，
              // seedForkLedger 幂等跳过，无需再标 fork
              handle = await createChildHandle(entry);
              entry.handle = handle;
            }
            // 装配期间会话可能开始收尾（删除 / 关机）：不启动新 activation
            if (disposing || stopped) {
              const orphan = entry.handle;
              entry.handle = undefined;
              await orphan?.dispose().catch(() => {});
              throw new Error(`session is shutting down; cannot resume ${name}`);
            }
            entry.status = "running";
            entry.stoppedBy = undefined;
            entry.endedAt = undefined;
            // 上一 activation 的结果不再代表本次运行（列表/接口不返回陈旧报告）
            entry.report = undefined;
            entry.truncated = undefined;
            entry.error = undefined;
            entry.stallLevel = 0;
            entry.stallBase = Date.now();
            const startData = startPayload(entry, "running");
            await session.append({ type: "subagent/start", data: startData });
            cx.events.emit("subagent/start", startData);
            await session.append({ type: "subagent/message", data: anchor });
            await writeMeta(entry);
            // 续聊不带 spawn 前导；modelText 经 activation 选项进子账本（原文展示/合成入模）
            await launch(entry, text, { prefix: false, modelText: opts?.modelText });
            return { ok: true };
          } finally {
            releaseResume();
            entry.resuming = undefined;
          }
        },
        selectModel: async (name, modelId, effort) => {
          const entry = book.get(name);
          if (entry === undefined) throw new Error(`unknown subagent "${name}"`);
          await hydrateSelection(entry);
          const resolved = await config.model(modelId);
          entry.model = `${resolved.provider}/${resolved.model}`;
          if (effort !== undefined) entry.effort = effort;
          await writeMeta(entry); // 运行中改选不打断在跑回合——下一 activation 生效
        },
        selectPermission: async (name, mode) => {
          const entry = book.get(name);
          if (entry === undefined) throw new Error(`unknown subagent "${name}"`);
          await hydrateSelection(entry);
          entry.permissionMode = mode;
          await writeMeta(entry); // 下一 activation 的放行快照口径（审批永不问不变）
        },
        familyUsage: () => {
          let total: TokenUsage = {};
          for (const entry of book.values()) total = addUsage(total, entry.usageTotal);
          return total;
        },
        waitInput: (timeoutMs, signal) => {
          // 叫醒只认"会进场的输入"：notice / steer。普通排队消息在等待期间**升格为插话**
          // （dsh wait_agent "including user steering" 同义）：用户中途发话必须能叫醒等待，
          // 且升格后下一个 step 边界真进场——不升格它只会躺到回合末，等待被反复叫醒就刷
          // 循环（§5.5 的原防）。compact 意图仍不算。
          const hasIncoming = (): boolean =>
            loop
              .pending()
              .some((e) => e.kind === "notice" || (e.kind === "prompt" && e.steer === true));
          const promotePlain = async (): Promise<boolean> => {
            if (signal?.aborted === true) return false;
            const plain = loop.pending().filter((e) => e.kind === "prompt" && e.steer !== true);
            if (plain.length === 0) return false;
            for (const e of plain) await loop.steer(e.id).catch(() => false);
            return true;
          };
          const wake = async (): Promise<boolean> => hasIncoming() || (await promotePlain());
          if (hasIncoming()) return Promise.resolve(false);
          return new Promise<boolean>((resolve) => {
            let off: (() => void) | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let settled = false;
            const done = (value: boolean): void => {
              if (settled) return;
              settled = true;
              off?.();
              if (timer !== undefined) clearTimeout(timer);
              signal?.removeEventListener("abort", onAbort);
              resolve(value);
            };
            const onAbort = (): void => done(false); // 取消 = 不等了（timedOut:false）
            const onChanged = (): void => {
              void wake()
                .then((hit) => {
                  if (hit) done(false);
                })
                .catch(() => {});
            };
            off = cx.events.on("queue/changed", onChanged);
            timer = setTimeout(() => done(true), timeoutMs);
            signal?.addEventListener("abort", onAbort, { once: true });
            onChanged(); // 订阅后再补一次检查（入队与订阅撞拍的窗口）
          });
        },
        disposeTree: async () => {
          disposing = true; // 收尾开始：settle 路径不再启动排队项
          stopped = true;
          if (stallTimer !== undefined) clearTimeout(stallTimer);
          const running = [...book.values()].filter((item) => item.status === "running");
          for (const entry of running) {
            entry.pendingStop ??= "system";
            await entry.handle?.interrupt("system").catch(() => {});
          }
          // 等子 harness 收尾（结算路异步）——有界等待，不把删除/关机悬死
          //（清单 #5：指数步进 50→500ms——旧固定 50ms 在 5s 窗里空转百次）
          const deadline = Date.now() + 5_000;
          let stepMs = 50;
          while (
            Date.now() < deadline &&
            [...book.values()].some(
              (item) => item.status === "running" && item.handle !== undefined,
            )
          ) {
            await new Promise((resolve) => setTimeout(resolve, stepMs));
            stepMs = Math.min(stepMs * 2, 500);
          }
          for (const entry of [...book.values()]) {
            await entry.settling?.catch(() => {}); // 等收尾窗口关闭（句柄释放）再收树
            const handle = entry.handle;
            entry.handle = undefined;
            if (isTerminal(entry.status)) {
              await handle?.dispose().catch(() => {});
              continue;
            }
            // 仍在跑 / 排队：强制收口 interrupted（§9 宿主收尾口径；卡片靠 settled 收口）
            await finalizeEntry(entry, {
              status: "interrupted",
              stoppedBy: "system",
              report: entry.report ?? "",
              usage: entry.usage ?? { inputTokens: 0, outputTokens: 0 },
              toolUseCount: entry.toolUseCount ?? 0,
              durationMs: entry.durationMs ?? 0,
            });
            await handle?.dispose().catch(() => {});
          }
        },
        reconcile: async () => {
          // 宿主挂载（投影补账）后调用一次（loop.restoreContext 同款约定）：
          // ①未收口条目按子账本收口（崩溃窗口闭合）②已结算而通知未进场的补入队
          for (const entry of [...book.values()]) {
            if (isTerminal(entry.status)) continue;
            const outcome = childOutcomeFromLedger(await readChildLedger(childDirOf(entry.runId)));
            // endedAt 取子账本最后一次活动（③，2026-12-05 审查）：崩溃恢复的时刻不是孩子
            // 的死亡时刻——用 reconcile 时刻会让面板把「死亡→重启」的空洞算进耗时（活体
            // 实锚：~1s 的任务显示 48s）。子账本空（排队项未建立）→ 退回 startedAt（耗时 0）
            const endedAt = Math.max(outcome.lastActivity, entry.startedAt);
            if (entry.status === "queued") {
              // 排队项：丢弃并通知父（§10——不自动重排）；通知只入队（挂载期不开回合）
              await finalizeEntry(entry, {
                status: "interrupted",
                stoppedBy: "system",
                endedAt,
                report: "",
              });
              continue;
            }
            if (outcome.finished && outcome.reason !== undefined) {
              const status = outcomeStatus(outcome.reason);
              const { reportLimit } = cachedLimits;
              const cut = truncateReport(outcome.report, reportLimit);
              await finalizeEntry(entry, {
                // 中断收口也写 stoppedBy（#28-⑤ 同病同治的漏网处）：登记簿与账本一字不差
                status,
                ...(status === "interrupted" ? { stoppedBy: "system" as const } : {}),
                endedAt,
                report: cut.text,
                truncated: cut.truncated,
                usage: outcome.usage,
                toolUseCount: outcome.toolUseCount,
                durationMs: outcome.durationMs,
              });
              continue;
            }
            // 死在回合中途：interrupted（§12.3 懒恢复，不自动续跑）
            await finalizeEntry(entry, {
              status: "interrupted",
              stoppedBy: "system",
              endedAt,
              report: "",
              usage: outcome.usage,
              toolUseCount: outcome.toolUseCount,
              durationMs: Math.max(0, endedAt - entry.startedAt),
            });
          }
          // ③ callId 级孤儿审计（同名合并的历史债 + 一切写端漏网的兜底）：book 按
          // 名字建键，同名多孩（旧版派发不查重，如一批三个全叫 agent-1）只有
          // entry.callId 一个口能被收——其余 callId 的 start 行永远等不到 settled
          // （2026-12-04 用户实测：s-mx7dh1fm 的 website 卡永挂进行中）。按 callId
          // 差集逐个补结算：子账本有终局 turn/end → 真结局；死在半途 → interrupted。
          // 差集推导天然幂等（部分写崩溃重跑只补剩余）。通知不入队（模型侧 derive
          // 的合成错误结果已覆盖；避免历史债每次挂载刷队列）。
          const startByCallId = new Map<
            string,
            {
              runId: string;
              turn: string;
              step: number;
              name: string;
              agent: string;
              model: string;
              description: string;
              startedAt: number;
              fork: boolean;
            }
          >();
          const settledCallIds = new Set<string>();
          for (const event of session.events()) {
            if (event.type === "subagent/start") {
              const d = event.data as Record<string, unknown>;
              const orphanCallId = String(d.callId ?? "");
              if (orphanCallId === "") continue;
              startByCallId.set(orphanCallId, {
                runId: String(d.childSessionId ?? d.runId ?? ""),
                turn: String(d.turn ?? ""),
                step: typeof d.step === "number" ? d.step : 0,
                name: String(d.name ?? ""),
                agent: String(d.agent ?? ""),
                model: String(d.model ?? ""),
                description: String(d.description ?? ""),
                startedAt: event.time,
                fork: d.fork === true,
              });
            } else if (event.type === "subagent/settled") {
              const closed = String((event.data as Record<string, unknown>).callId ?? "");
              if (closed !== "") settledCallIds.add(closed);
            }
          }
          for (const [orphanCallId, start] of startByCallId) {
            if (settledCallIds.has(orphanCallId)) continue;
            const outcome = childOutcomeFromLedger(await readChildLedger(childDirOf(start.runId)));
            // lastActivity：子账本最后一次活动（真话，③ 同源）——空账本退回派发时刻
            const lastActivity = Math.max(outcome.lastActivity, start.startedAt);
            const finished = outcome.finished && outcome.reason !== undefined;
            const status =
              outcome.finished && outcome.reason !== undefined
                ? outcomeStatus(outcome.reason)
                : "interrupted";
            const cut = truncateReport(outcome.report, cachedLimits.reportLimit);
            // endedAt 取子账本最后一次活动（真话）： interrupted 的真实死亡时刻只有子
            // 账本知道——用审计时刻会重演九修的「时长随重启增长」病
            const durationMs = finished
              ? outcome.durationMs
              : Math.max(0, lastActivity - start.startedAt);
            const auditEntry: BookEntry = {
              name: start.name,
              agent: start.agent,
              description: start.description,
              runId: start.runId,
              model: start.model,
              status,
              ...(status === "interrupted" ? { stoppedBy: "system" as const } : {}),
              callId: orphanCallId,
              turn: start.turn,
              step: start.step,
              fork: start.fork,
              startedAt: start.startedAt,
              endedAt: lastActivity,
              activations: 0, // finalizeEntry 会 +1 → settleId = `<runId>#1`（原手抄同值）
              usageTotal: {},
              stallLevel: 0,
              stallBase: start.startedAt,
              stallCount: 0,
              snapshot: {},
            };
            // 审计孤儿的子目录可能不存在（无句柄历史孩）——writeMeta 现自带 mkdir，仍保留
            // 显式补建（历史孩目录语义不变）
            await fs.mkdir(childDirOf(start.runId), { recursive: true }).catch(() => {});
            await finalizeEntry(auditEntry, {
              status,
              ...(status === "interrupted" ? { stoppedBy: "system" as const } : {}),
              endedAt: lastActivity,
              report: cut.text,
              truncated: cut.truncated,
              usage: outcome.usage,
              toolUseCount: outcome.toolUseCount,
              durationMs,
            });
          }
          // ②通知对账：已结算而「父账本无 queueId 进场记录 且 队列无同 id 条目」→ 补入队
          const delivered = new Set<string>();
          for (const event of session.events()) {
            if (event.type !== "user/message") continue;
            const queueId = (event.data as { queueId?: unknown }).queueId;
            if (typeof queueId === "string") delivered.add(queueId);
          }
          const queuedIds = new Set(loop.pending().map((item) => item.id));
          for (const entry of book.values()) {
            if (entry.settleId === undefined) continue;
            const id = `notice:${entry.settleId}`;
            if (delivered.has(id) || queuedIds.has(id)) continue;
            const text = wrapNotice({
              name: entry.name,
              status: entry.status,
              report: entry.report ?? "",
            });
            const snapshot = await options.promptOptions();
            await loop.enqueueNotice?.(text, {
              source: "subagent-settled",
              settleId: entry.settleId,
              modelId: snapshot.modelId,
              reasoningEffort: snapshot.reasoningEffort,
              permissionMode: snapshot.permissionMode,
            });
          }
        },
      };

      // stop：宿主关机 / 删除树的收尾在 disposeTree（§9）；harness dispose 自动走 stop
      return service;
    },
    async stop(svc) {
      // start 失败时 kernel 回滚仍会调 stop——svc 可能不存在（空安全跳过，R175 教训）
      await svc?.disposeTree();
    },
  };
}
