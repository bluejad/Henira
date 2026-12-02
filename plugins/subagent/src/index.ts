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
  SUBAGENT_AGENTS_KEY,
  SUBAGENT_GUIDANCE_KEY,
  SUBAGENT_LIST_MAX,
  SUBAGENT_MAX_ACTIVE,
  SUBAGENT_MAX_QUEUED,
  SUBAGENT_NAME_PATTERN,
  SUBAGENT_REPORT_LIMIT,
  SUBAGENT_STILL_RUNNING_MAX,
  type SubagentActivity,
  type SubagentInfo,
  type SubagentService,
  type SubagentSettings,
  type SubagentSnapshot,
  type SubagentStatus,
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
  /** 运行中句柄（重启恢复的条目没有——只有账本事实） */
  handle?: ChildAgentHandle;
  /** 显式停止的 stoppedBy（结算据此落账——abort 信号本身不带原因） */
  pendingStop?: "user" | "model" | "system";
  /** 已结算次数（settleId = `<runId>#<n>`；批 2 续聊按次自增） */
  activations: number;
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
      };
      await refreshLimits();

      // ── 账目重建（P1 对偶）：start 建卡、settled 收口（first-settle-wins 的读半边）──
      const book = new Map<string, BookEntry>();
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
              snapshot: {},
            });
          } else if (existing.status === "queued" && data.status !== "queued") {
            existing.status = "running"; // 排队 → 拿到槽位的翻转（第二条 start{running}）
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
              snapshot: {},
            });
            return;
          }
          if (isTerminal(entry.status)) return; // first-settle-wins（读半边）
          entry.status = status;
          entry.endedAt = Date.now();
          entry.activations += 1;
          if (typeof data.settleId === "string") entry.settleId = data.settleId;
          if (typeof data.stoppedBy === "string") {
            entry.stoppedBy = data.stoppedBy as BookEntry["stoppedBy"];
          }
          if (typeof data.report === "string") entry.report = data.report;
          if (typeof data.durationMs === "number") entry.durationMs = data.durationMs;
          if (typeof data.toolUseCount === "number") entry.toolUseCount = data.toolUseCount;
          if (data.usage !== undefined) entry.usage = data.usage as SubagentInfo["usage"];
          if (data.truncated === true) entry.truncated = true;
          if (typeof data.error === "string") entry.error = data.error;
        }
      };
      for (const event of session.events()) {
        if (event.type === "subagent/start" || event.type === "subagent/settled") {
          restoreEvent(event.type, event.data as Record<string, unknown>, event.time);
        }
      }

      // ── 派发上下文（指引 + 工种列表 system/message，同名 key 最新者胜；内容等值跳过）──
      const guidanceText = (): string => {
        const { maxActive } = cachedLimits;
        return [
          "Subagent dispatch guidance:",
          "- Dispatch independent tasks together in ONE message; they run concurrently.",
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
      const ensureSystemMessage = async (key: string, content: string): Promise<void> => {
        let latest: string | undefined;
        for (const event of session.events()) {
          if (event.type !== "system/message") continue;
          const data = event.data as { key?: unknown; content?: unknown };
          if (data.key !== key) continue;
          latest = typeof data.content === "string" ? data.content : undefined;
        }
        if (latest === content) return;
        await session.append({
          type: "system/message",
          data: { turn: currentTurn || "dispatch", step: currentStep, content, key },
        });
      };

      // ── 结算 ──
      const childDirOf = (runId: string): string =>
        path.join(session.directory, SUBAGENTS_DIR, runId);

      const writeMeta = async (entry: BookEntry): Promise<void> => {
        const meta: ChildMeta = {
          name: entry.name,
          agent: entry.agent,
          description: entry.description,
          runId: entry.runId,
          model: entry.model,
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
        await session.append({
          type: "subagent/settled",
          data: {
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
          },
        });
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
          agent: entry.agent,
          childSessionId: entry.runId,
          status: entry.status,
          ...(entry.stoppedBy !== undefined ? { stoppedBy: entry.stoppedBy } : {}),
          toolUseId: entry.callId,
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

      /** 结算（first-settle-wins 的写半边）：账目 → meta → settled 落账 → 通知 */
      const settle = async (
        entry: BookEntry,
        settlement: ChildSettlement,
        stoppedBy: BookEntry["stoppedBy"],
      ): Promise<void> => {
        if (isTerminal(entry.status)) return;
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
        entry.status = status;
        entry.endedAt = Date.now();
        entry.activations += 1;
        const settleId = `${entry.runId}#${entry.activations}`;
        entry.settleId = settleId;
        if (stoppedBy !== undefined) entry.stoppedBy = stoppedBy;
        entry.report = cut.text;
        entry.truncated = cut.truncated || undefined;
        entry.usage = settlement.usage;
        entry.toolUseCount = settlement.toolUseCount;
        entry.durationMs = settlement.durationMs;
        entry.error = settlement.error;
        entry.handle = undefined;
        await writeMeta(entry);
        await appendSettled(entry, settleId, {
          status: settlement.status,
          ...(stoppedBy !== undefined ? { stoppedBy } : {}),
          report: cut.text,
          truncated: cut.truncated,
          usage: settlement.usage,
          toolUseCount: settlement.toolUseCount,
          durationMs: settlement.durationMs,
          ...(settlement.error !== undefined ? { error: settlement.error } : {}),
        });
        await deliverNotice(entry, settleId, cut.text);
        tryLaunchQueued(); // 空出槽位 → FIFO 推进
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

      /** 拿到槽位后的启动（排队翻转 + handle.run 后台跑 + 结算接线）。
       *  snapshot 在此刻重取 = activation 起点的权限快照（排队项的起点是启动不是派发）。 */
      const launch = async (entry: BookEntry): Promise<void> => {
        if (entry.status === "queued") {
          entry.status = "running";
          await session.append({ type: "subagent/start", data: startPayload(entry, "running") });
        }
        const snapshot = await options.promptOptions();
        entry.snapshot = { ...snapshot, modelId: entry.model };
        const prompt = entry.prompt ?? "";
        entry.prompt = undefined;
        const handle = entry.handle;
        if (handle === undefined) throw new Error(`subagent ${entry.name} has no live handle`);
        const run = handle.run(TASK_PROMPT_PREFIX + prompt, entry.snapshot);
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
              next.status = "error";
              next.endedAt = Date.now();
              next.activations += 1;
              const settleId = `${next.runId}#${next.activations}`;
              next.settleId = settleId;
              next.report = `Subagent failed to start: ${message}`;
              next.error = message;
              next.usage = { inputTokens: 0, outputTokens: 0 };
              next.toolUseCount = 0;
              next.durationMs = 0;
              await appendSettled(next, settleId, {
                status: "error",
                report: next.report,
                usage: next.usage,
                toolUseCount: 0,
                durationMs: 0,
                error: message,
              });
              await deliverNotice(next, settleId, next.report);
              tryLaunchQueued(); // 启动失败的条目已出 active（排队→error）→ 继续推进
            }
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
        return allowed;
      };

      const service: SubagentService = {
        kinds: () => kinds,
        list: () => {
          const entries = [...book.values()];
          const active = entries
            .filter((item) => item.status === "running" || item.status === "queued")
            .reverse();
          const done = entries
            .filter((item) => isTerminal(item.status))
            .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
          return [...active, ...done].slice(0, SUBAGENT_LIST_MAX).map((entry) => {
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
              ...(entry.usage !== undefined ? { usage: entry.usage } : {}),
              startedAt: entry.startedAt,
              ...(entry.endedAt !== undefined ? { endedAt: entry.endedAt } : {}),
              ...(entry.report !== undefined ? { report: entry.report } : {}),
              ...(entry.truncated === true ? { truncated: true } : {}),
              ...(entry.error !== undefined ? { error: entry.error } : {}),
              ...(activity !== undefined ? { activity } : {}),
            };
          });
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
          const usedNames = new Set(book.keys());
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
            snapshot: {},
            prompt: input.prompt,
          };
          book.set(name, entry);
          // 子 harness 建好才落 start（启动失败 = 工具错误、不建卡不建子会话，§11）
          let handle: ChildAgentHandle;
          try {
            handle = await agentHost.create({
              parentSessionId: session.header().id,
              parentToolCallId: entry.callId,
              runId: entry.runId,
              name: entry.name,
              agent: entry.agent,
              description: entry.description,
              cwd: session.header().cwd,
              systemPrompt: kind.prompt,
              model: { provider: resolved.provider, id: resolved.model },
              tools: { allow: childToolFace(kind) },
              maxTurns: kind.maxTurns,
            });
          } catch (err) {
            // 建子 harness 失败：名册回滚（名字不烧、不占并发/队列名额）——工具报错即可，
            // 不留没有句柄的幽灵排队项（那种条目 live 永远 queued，只有重启对账才收口）
            book.delete(name);
            throw err;
          }
          entry.handle = handle;
          await ensureSystemMessage(SUBAGENT_GUIDANCE_KEY, guidanceText());
          await ensureSystemMessage(SUBAGENT_AGENTS_KEY, agentsListText());
          entry.status = active.length < cachedLimits.maxActive ? "running" : "queued";
          await session.append({ type: "subagent/start", data: startPayload(entry, entry.status) });
          await writeMeta(entry);
          if (entry.status === "running") {
            await launch(entry);
          } else {
            tryLaunchQueued();
          }
          return {
            name,
            childSessionId: entry.runId,
            agent: entry.agent,
            status: entry.status === "queued" ? "queued" : "running",
          };
        },
        interrupt: async (name, stoppedBy) => {
          const entry = book.get(name);
          if (entry === undefined) return false;
          if (isTerminal(entry.status)) return true; // 已结算 no-op（§5.6）
          if (entry.status === "queued") {
            entry.status = "cancelled";
            entry.stoppedBy = stoppedBy;
            entry.endedAt = Date.now();
            entry.activations += 1;
            const settleId = `${entry.runId}#${entry.activations}`;
            entry.settleId = settleId;
            entry.report = "";
            entry.usage = { inputTokens: 0, outputTokens: 0 };
            entry.toolUseCount = 0;
            entry.durationMs = 0;
            const handle = entry.handle;
            entry.handle = undefined;
            await writeMeta(entry);
            await appendSettled(entry, settleId, {
              status: "cancelled",
              stoppedBy,
              report: "",
              usage: { inputTokens: 0, outputTokens: 0 },
              toolUseCount: 0,
              durationMs: 0,
            });
            await deliverNotice(entry, settleId, "");
            // 排队项的子 harness 已装配（锁在）——一并收尾，不悬挂
            await handle?.dispose().catch(() => {});
            return true;
          }
          entry.pendingStop = stoppedBy;
          await entry.handle?.interrupt(stoppedBy);
          return true;
        },
        waitInput: (timeoutMs, signal) => {
          // 只认插话身份条目（notice / steer）；普通排队与 compact 意图不算（§5.5——否则
          // 它们躺在队列里会让 wait_agent 立即返回、刷循环）
          const hasIncoming = (): boolean =>
            loop
              .pending()
              .some((e) => e.kind === "notice" || (e.kind === "prompt" && e.steer === true));
          if (hasIncoming()) return Promise.resolve(false);
          return new Promise<boolean>((resolve) => {
            let off: (() => void) | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const done = (value: boolean): void => {
              off?.();
              if (timer !== undefined) clearTimeout(timer);
              signal?.removeEventListener("abort", onAbort);
              resolve(value);
            };
            const onAbort = (): void => done(false); // 取消 = 不等了（timedOut:false）
            off = cx.events.on("queue/changed", () => {
              if (hasIncoming()) done(false);
            });
            timer = setTimeout(() => done(true), timeoutMs);
            signal?.addEventListener("abort", onAbort, { once: true });
          });
        },
        disposeTree: async () => {
          disposing = true; // 收尾开始：settle 路径不再启动排队项
          const running = [...book.values()].filter((item) => item.status === "running");
          for (const entry of running) {
            entry.pendingStop ??= "system";
            await entry.handle?.interrupt("system").catch(() => {});
          }
          // 等子 harness 收尾（结算路异步）——有界等待，不把删除/关机悬死
          const deadline = Date.now() + 5_000;
          while (
            Date.now() < deadline &&
            [...book.values()].some(
              (item) => item.status === "running" && item.handle !== undefined,
            )
          ) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          for (const entry of [...book.values()]) {
            const handle = entry.handle;
            entry.handle = undefined;
            if (isTerminal(entry.status)) {
              await handle?.dispose().catch(() => {});
              continue;
            }
            // 仍在跑 / 排队：强制收口 interrupted（§9 宿主收尾口径；卡片靠 settled 收口）
            entry.status = "interrupted";
            entry.stoppedBy = "system";
            entry.endedAt = Date.now();
            entry.activations += 1;
            const settleId = `${entry.runId}#${entry.activations}`;
            entry.settleId = settleId;
            entry.report = entry.report ?? "";
            entry.usage = entry.usage ?? { inputTokens: 0, outputTokens: 0 };
            entry.toolUseCount = entry.toolUseCount ?? 0;
            entry.durationMs = entry.durationMs ?? 0;
            await writeMeta(entry);
            await appendSettled(entry, settleId, {
              status: "interrupted",
              stoppedBy: "system",
              report: entry.report,
              usage: entry.usage,
              toolUseCount: entry.toolUseCount,
              durationMs: entry.durationMs,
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
            if (entry.status === "queued") {
              // 排队项：丢弃并通知父（§10——不自动重排）；通知只入队（挂载期不开回合）
              entry.status = "interrupted";
              entry.stoppedBy = "system";
              entry.endedAt = Date.now();
              entry.activations += 1;
              const settleId = `${entry.runId}#${entry.activations}`;
              entry.settleId = settleId;
              entry.report = "";
              entry.usage = { inputTokens: 0, outputTokens: 0 };
              entry.toolUseCount = 0;
              entry.durationMs = 0;
              await writeMeta(entry);
              await appendSettled(entry, settleId, {
                status: "interrupted",
                stoppedBy: "system",
                report: "",
                usage: { inputTokens: 0, outputTokens: 0 },
                toolUseCount: 0,
                durationMs: 0,
              });
              continue;
            }
            if (outcome.finished && outcome.reason !== undefined) {
              const status = outcomeStatus(outcome.reason);
              const { reportLimit } = cachedLimits;
              const cut = truncateReport(outcome.report, reportLimit);
              entry.status = status;
              entry.endedAt = Date.now();
              entry.activations += 1;
              const settleId = `${entry.runId}#${entry.activations}`;
              entry.settleId = settleId;
              entry.report = cut.text;
              entry.truncated = cut.truncated || undefined;
              entry.usage = outcome.usage;
              entry.toolUseCount = outcome.toolUseCount;
              entry.durationMs = outcome.durationMs;
              await writeMeta(entry);
              await appendSettled(entry, settleId, {
                status,
                ...(status === "interrupted" ? { stoppedBy: "system" as const } : {}),
                report: cut.text,
                truncated: cut.truncated,
                usage: outcome.usage,
                toolUseCount: outcome.toolUseCount,
                durationMs: outcome.durationMs,
              });
              continue;
            }
            // 死在回合中途：interrupted（§12.3 懒恢复，不自动续跑）
            entry.status = "interrupted";
            entry.stoppedBy = "system";
            entry.endedAt = Date.now();
            entry.activations += 1;
            const settleId = `${entry.runId}#${entry.activations}`;
            entry.settleId = settleId;
            entry.report = "";
            entry.usage = outcome.usage;
            entry.toolUseCount = outcome.toolUseCount;
            entry.durationMs = outcome.durationMs;
            await writeMeta(entry);
            await appendSettled(entry, settleId, {
              status: "interrupted",
              stoppedBy: "system",
              report: "",
              usage: outcome.usage,
              toolUseCount: outcome.toolUseCount,
              durationMs: outcome.durationMs,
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
              agent: entry.agent,
              childSessionId: entry.runId,
              status: entry.status,
              ...(entry.stoppedBy !== undefined ? { stoppedBy: entry.stoppedBy } : {}),
              toolUseId: entry.callId,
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
