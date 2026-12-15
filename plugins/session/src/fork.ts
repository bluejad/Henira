// fork 语义（session.md §6 已定稿）：任意 seq 前缀复制到新目录（新 id、parentSession 指源），
// 切点落在半回合时补写 turn/end{forked}；整目录复制（附件/计划/任务随走，相对路径原样有效）；
// 复制而非引用——源会话不动。嵌套侧问 header 改写随侧问目录格式定稿（M5）补齐，M1 原样复制。

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  type SessionEvent,
  type SessionHeader,
  SUBAGENT_AGENTS_KEY,
  SUBAGENT_AGENTS_SOURCE,
  SUBAGENT_GUIDANCE_KEY,
  SUBAGENT_GUIDANCE_SOURCE,
  SUBAGENT_STATE_KEY,
  SUBAGENT_STATE_SOURCE,
} from "@henira/protocol";
import { atomicWriteFile } from "./atomic.js";
import { acquireSessionLock, SESSION_LOCK_FILE } from "./lock.js";
import { SESSION_LOG_FILE, SessionStore } from "./store.js";

/** fork 种子剥离的父域 system/message key（2026-12-05 审查 ④）：派发指引/工种表/状态
 *  快照是父会话的派发记忆——fork 子代理是独立会话，挂载时会自己写一份新的；带着旧
 *  的进场，子代理会「看到」父域的子代理上下文（活体实锚：fork 子自称能看到）。seq
 *  保原值留空洞：store 追加按 lastSeq+1 单调，读路不依赖连续 seq */
const FORK_STRIP_KEYS = new Set<string>([
  SUBAGENT_GUIDANCE_KEY,
  SUBAGENT_AGENTS_KEY,
  SUBAGENT_STATE_KEY,
]);

/** fork 种子同样剥离的父域 user/message source（2026-12-13 缓存铁律改追加式后新增）：
 *  三个注记从 system 块迁到这里，剥离语义不变——父会话的派发记忆不随 fork 进场 */
const FORK_STRIP_SOURCES = new Set<string>([
  SUBAGENT_GUIDANCE_SOURCE,
  SUBAGENT_AGENTS_SOURCE,
  SUBAGENT_STATE_SOURCE,
]);

export class ForkCutOutOfRangeError extends Error {
  constructor(cut: number, lastSeq: number) {
    super(`fork cut seq ${cut} is out of range [0, ${lastSeq}]`);
    this.name = "ForkCutOutOfRangeError";
  }
}

export interface ForkOptions {
  sourceDir: string;
  sourceHeader: SessionHeader;
  sourceEvents: readonly SessionEvent[];
  /** 缺省 = 复制到最新 */
  atSeq?: number;
}

/** 分叉点未完成调用的合成结果（模型可见；D-085 / dsh TOOL_OUTCOME_UNKNOWN 行为层） */
const FORKED_TOOL_RESULT =
  "[forked] This tool call has no recorded result at the fork point. " +
  "The parent session may have completed it after the fork; do not retry blindly.";

export interface SeedForkOptions {
  /** 目标目录（子会话目录；不存在则建） */
  targetDir: string;
  /** 子账本 header（id = runId；parentSession / parentToolCallId / subagent 已填） */
  header: SessionHeader;
  /** 父账本事件（复制 seq ≤ atSeq 的前缀，seq/time 保原值） */
  sourceEvents: readonly SessionEvent[];
  /** 切点；缺省 = 最新（fork 子代理传最后一个 turn/end 的 seq） */
  atSeq?: number;
}

/** 子代理 fork 的账本种子（subagent.md §5.2/§7.3，批 2）：把父账本已完成轮前缀写成
 *  子账本首开内容。目标目录已有账本 = 幂等跳过。前缀捕获一次，之后父账本变化不同步。 */
export async function seedForkLedger(opts: SeedForkOptions): Promise<void> {
  const file = path.join(opts.targetDir, SESSION_LOG_FILE);
  const existing = await fs.stat(file).catch(() => undefined);
  if (existing !== undefined) {
    if (existing.size > 0) return; // 已有账本（重启恢复 / 幂等重试）：不重写
    await fs.rm(file, { force: true }); // 上次失败留下的空文件：按种子重写
  }
  const lastSeq =
    opts.sourceEvents.length > 0 ? opts.sourceEvents[opts.sourceEvents.length - 1].seq : 0;
  const cut = opts.atSeq ?? lastSeq;
  if (cut < 0 || cut > lastSeq) throw new ForkCutOutOfRangeError(cut, lastSeq);
  const prefix = opts.sourceEvents.filter(
    (event) =>
      event.seq <= cut &&
      !(
        event.type === "system/message" &&
        FORK_STRIP_KEYS.has(String((event.data as { key?: unknown }).key ?? ""))
      ) &&
      !(
        event.type === "user/message" &&
        FORK_STRIP_SOURCES.has(String((event.data as { source?: unknown }).source ?? ""))
      ),
  );
  await fs.mkdir(opts.targetDir, { recursive: true });
  const lock = await acquireSessionLock(opts.targetDir);
  try {
    // 种子写盘原子化（session.md §5 唯一例外，清单 #11）：半截只可能留在 tmp，目标文件
    // 要么不存在（下次重试照常种子）要么完整——「非空即跳过」的幂等判据从此无洞
    const tmp = `${file}.seed-tmp`;
    await fs.rm(tmp, { force: true }).catch(() => {}); // 上次崩溃残留（wx 撞名会永久卡死种子）
    const handle = await fs.open(tmp, "wx");
    try {
      await handle.writeFile(`${JSON.stringify(opts.header)}\n`);
      for (const event of prefix) await handle.writeFile(`${JSON.stringify(event)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } finally {
    // 句柄已在写入路径内 close（2026-12-05 活体实锚教训）：打开着的句柄挡住挂载时
    // repair 的 rename（EPERM），fork 整体失败
    await lock.release();
  }
}

export async function forkSession(opts: ForkOptions): Promise<SessionStore> {
  const lastSeq =
    opts.sourceEvents.length > 0 ? opts.sourceEvents[opts.sourceEvents.length - 1].seq : 0;
  const cut = opts.atSeq ?? lastSeq;
  if (cut < 0 || cut > lastSeq) throw new ForkCutOutOfRangeError(cut, lastSeq);
  const prefix = opts.sourceEvents.filter((event) => event.seq <= cut);

  const newId = randomUUID();
  const newDir = path.join(path.dirname(opts.sourceDir), newId);
  await fs.mkdir(newDir, { recursive: true });
  // 子代理副本（subagent.md §12.2，M5 批 2）：只复制 start 落在切点之前的子代理——
  // 切点之后委托的在新父账本里没有记录，复制过去会成孤儿。
  const copiedRuns = copiedSubagentRuns(prefix);
  // 整目录复制（排除顶层日志与锁；子账本显式放行——旧过滤按 basename 全跳会只复制
  // meta 不复制账本）。不属于 copiedRuns 的子目录整棵跳过。
  await fs.cp(opts.sourceDir, newDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      if (base === SESSION_LOCK_FILE) return false;
      const rel = path.relative(opts.sourceDir, src);
      if (rel === SESSION_LOG_FILE) return false;
      const parts = rel.split(path.sep);
      if (parts[0] === "subagents" && parts.length >= 2 && !copiedRuns.has(parts[1])) {
        return false;
      }
      return true;
    },
  });

  const header: SessionHeader = {
    version: 1,
    id: newId,
    createdAt: Date.now(),
    cwd: opts.sourceHeader.cwd,
    parentSession: opts.sourceHeader.id,
    ...(opts.sourceHeader.user !== undefined && { user: opts.sourceHeader.user }),
  };

  const lock = await acquireSessionLock(newDir);
  try {
    const store = await SessionStore.importPrefix({ dir: newDir, header, events: prefix }, lock);
    // 半回合切点：前缀有 turn/start 无 turn/end → 为复制出的前缀补写收尾（session.md §6）
    const open = openTurnOf(prefix);
    if (open !== null) {
      // D-085 / dsh 同款：开回合内无结果的调用先补合成 tool/result，让子账本自洽
      const answered = new Set<string>();
      for (const event of prefix) {
        if (event.type !== "tool/result") continue;
        const callId = (event.data as { callId?: unknown }).callId;
        if (typeof callId === "string") answered.add(callId);
      }
      for (const event of prefix) {
        if (event.type !== "tool/call") continue;
        const data = event.data as { turn?: unknown; step?: unknown; callId?: unknown };
        if (data.turn !== open || typeof data.callId !== "string" || answered.has(data.callId)) {
          continue;
        }
        await store.append({
          type: "tool/result",
          data: {
            turn: open,
            step: typeof data.step === "number" ? data.step : 0,
            callId: data.callId,
            isError: true,
            content: FORKED_TOOL_RESULT,
            durationMs: 0,
          },
        });
      }
      await store.append({ type: "turn/end", data: { turn: open, reason: "forked" } });
    }
    if (copiedRuns.size > 0) {
      // ①子账本 header.parentSession 改写为新父 id（否则新父子代理面板查不到）
      await rewriteChildHeaders(newDir, newId, copiedRuns);
      // ②父队列里的 notice 条目只留被复制子代理的（切点后的委托已不存在）
      await filterForkedNotices(newDir, copiedRuns);
      // ③复制出来的子代理都是已结算副本：前缀里只有 start 没有 settled 的（切点时仍在
      //   跑）补一条 interrupted/system 收口——新父 UI 不会挂一张永远 running 的卡
      await synthesizeUnsettled(store, prefix, copiedRuns);
    }
    return store;
  } catch (err) {
    await lock.release();
    throw err;
  }
}

function openTurnOf(events: readonly SessionEvent[]): string | null {
  let open: string | null = null;
  for (const event of events) {
    if (event.type === "turn/start") {
      open = (event.data as { turn?: string }).turn ?? null;
    }
    if (event.type === "turn/end") {
      open = null;
    }
  }
  return open;
}

/** 切点前缀里委托过的子代理 runId（subagent/start 的 childSessionId） */
function copiedSubagentRuns(events: readonly SessionEvent[]): Set<string> {
  const runs = new Set<string>();
  for (const event of events) {
    if (event.type !== "subagent/start") continue;
    const child = (event.data as { childSessionId?: unknown }).childSessionId;
    if (typeof child === "string" && child !== "") runs.add(child);
  }
  return runs;
}

/** 复制出的子账本 header 改写：parentSession → 新父 id（子账本首行整体重写） */
async function rewriteChildHeaders(
  newDir: string,
  newParentId: string,
  runs: ReadonlySet<string>,
): Promise<void> {
  for (const runId of runs) {
    const file = path.join(newDir, "subagents", runId, SESSION_LOG_FILE);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch {
      continue; // 子账本缺失（畸形目录）：不阻断 fork
    }
    const lines = raw.split("\n");
    if (lines[0] === undefined || lines[0].trim() === "") continue;
    try {
      const header = JSON.parse(lines[0]) as SessionHeader;
      lines[0] = JSON.stringify({ ...header, parentSession: newParentId });
      // 整文件重写走原子写：写到一半崩溃不会留下半截子账本（fork 目录半成品可丢弃）
      await atomicWriteFile(file, lines.join("\n"));
    } catch {
      // 坏账本保持原样（reader 装载时另有 fail-closed）
    }
  }
}

/** 新父队列里的 notice 条目过滤：只留引用被复制子代理的（id = `notice:<runId>#<n>`） */
async function filterForkedNotices(newDir: string, runs: ReadonlySet<string>): Promise<void> {
  const file = path.join(newDir, "queue.json");
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return; // 无队列
  }
  try {
    const parsed = JSON.parse(raw) as { version?: number; entries?: unknown };
    if (!Array.isArray(parsed.entries)) return;
    const entries = parsed.entries.filter((value) => {
      const entry = value as { kind?: unknown; id?: unknown };
      if (entry.kind !== "notice" || typeof entry.id !== "string") return true;
      const settleId = entry.id.startsWith("notice:") ? entry.id.slice("notice:".length) : "";
      const runId = settleId.split("#")[0] ?? "";
      return runs.has(runId);
    });
    await fs.writeFile(file, JSON.stringify({ ...parsed, entries }, null, 2));
  } catch {
    // 坏队列不阻断 fork（队列不是事实源）
  }
}

/** 已结算副本收口：前缀里 open 的 start（切点时仍在跑）补 interrupted/system settled */
async function synthesizeUnsettled(
  store: SessionStore,
  events: readonly SessionEvent[],
  runs: ReadonlySet<string>,
): Promise<void> {
  interface OpenStart {
    turn: string;
    step: number;
    name: string;
    agent: string;
    callId: string;
    runId: string;
    activation: number;
  }
  const open = new Map<string, OpenStart>();
  const activations = new Map<string, number>();
  for (const event of events) {
    const data = event.data as Record<string, unknown>;
    if (event.type === "subagent/start") {
      const name = typeof data.name === "string" ? data.name : undefined;
      const child = typeof data.childSessionId === "string" ? data.childSessionId : undefined;
      if (name === undefined || child === undefined || !runs.has(child)) continue;
      const activation = (activations.get(name) ?? 0) + 1;
      activations.set(name, activation);
      open.set(name, {
        turn: typeof data.turn === "string" ? data.turn : "forked",
        step: typeof data.step === "number" ? data.step : 0,
        name,
        agent: typeof data.agent === "string" ? data.agent : "unknown",
        callId: typeof data.callId === "string" ? data.callId : `fork-${child}`,
        runId: child,
        activation,
      });
    } else if (event.type === "subagent/settled") {
      const name = typeof data.name === "string" ? data.name : undefined;
      if (name !== undefined) open.delete(name);
    }
  }
  for (const info of open.values()) {
    await store.append({
      type: "subagent/settled",
      data: {
        turn: info.turn,
        step: info.step,
        settleId: `${info.runId}#${info.activation}`,
        name: info.name,
        childSessionId: info.runId,
        runId: info.runId,
        agent: info.agent,
        callId: info.callId,
        status: "interrupted",
        stoppedBy: "system",
        report: "",
        usage: { inputTokens: 0, outputTokens: 0 },
        toolUseCount: 0,
        durationMs: 0,
      },
    });
  }
}
