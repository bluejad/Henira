// 排队持久化（D-045 / D-092）：会话目录 queue.json，tmp+rename 原子重写（同 plugins/session 的
// atomicWriteFile 语义——十行小函数就地复制，M4 若再现第三处使用则抽支撑包，P9-5 不两处手抄清单只禁清单）。
// 队列状态不进事件账本（P9-1：队列不是对话事实）；重启恢复 = start 时装载。
// v2：条目分型 kind = prompt | compact（手动压缩与消息同一条 FIFO）；v1 文件按 prompt 读（D-092）。
// v3：kind 增 notice（M5 批 1）与 goal-round（goal 批）；prompt 条目可带 source
//（评审批 I-2——冲刷时透传为开场 user/message 来源，interfaces loop 段）；读侧 version≤3 兼容。
// v4：prompt 条目可带 attachments（D-108 附件批——引用随条目持久化，冲刷时落
// user/message.attachments）；纯增量字段，读侧 version≤4 兼容（旧条目缺席即无附件）。

import { promises as fs } from "node:fs";
import {
  COMPACT_COMMAND,
  type PromptOptions,
  type QueuedKind,
  type QueuedPrompt,
} from "@henira/protocol";

export interface QueueEntry extends QueuedPrompt {
  queuedAt: number;
}

const QUEUE_FILE = "queue.json";
/** 写入版本（读兼容 ≤4：旧条目没有 kind 按 prompt 处理、没有 source / attachments 按缺省处理） */
const QUEUE_VERSION = 4;

async function atomicWrite(filePath: string, data: string): Promise<void> {
  const tmp = `${filePath}.tmp-${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
  try {
    const handle = await fs.open(tmp, "wx");
    try {
      await handle.writeFile(data);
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

export class PromptQueue {
  #entries: QueueEntry[] = [];
  readonly #file: string;
  /** 落盘写链（见 #save）：前一次写结算后才开始下一次 */
  #writes: Promise<void> = Promise.resolve();

  constructor(sessionDir: string) {
    this.#file = `${sessionDir}/${QUEUE_FILE}`;
  }

  /** 装载（重启恢复）；文件缺失 / 损坏 → 空队列（队列不是事实源，丢了不致命）。
   *  v1 兼容：缺 kind 的条目按 prompt 读；compact 项保留 instructions。 */
  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.#file, "utf8");
      const parsed = JSON.parse(raw) as { entries?: unknown };
      if (!Array.isArray(parsed.entries)) {
        this.#entries = [];
        return;
      }
      this.#entries = parsed.entries.flatMap((value) => {
        const entry = normalizeEntry(value);
        return entry === undefined ? [] : [entry];
      });
    } catch {
      this.#entries = [];
    }
  }

  get pending(): readonly QueueEntry[] {
    return this.#entries;
  }

  async enqueue(
    text: string,
    steer: boolean,
    opts?: PromptOptions & { source?: string },
  ): Promise<QueueEntry> {
    return this.#push({
      id: newId(),
      kind: "prompt",
      text,
      steer,
      ...(opts?.source !== undefined ? { source: opts.source } : {}),
      ...(opts?.modelText !== undefined ? { modelText: opts.modelText } : {}),
      ...(opts?.modelId !== undefined ? { modelId: opts.modelId } : {}),
      ...(opts?.reasoningEffort !== undefined ? { reasoningEffort: opts.reasoningEffort } : {}),
      ...(opts?.permissionMode !== undefined ? { permissionMode: opts.permissionMode } : {}),
      // 附件引用随条目持久化（D-108：引用已由 prompt 端点 confirm 过——落队列即最终形状）
      ...(opts?.attachments !== undefined ? { attachments: opts.attachments } : {}),
      queuedAt: Date.now(),
    });
  }

  /** 手动压缩作为队列意图追加队尾（D-092）：text 固定为 "/compact" 供排队卡一行显示，
   *  说明单独持久化（消费时并入摘要指令）。 */
  async enqueueCompact(instructions?: string): Promise<QueueEntry> {
    return this.#push({
      id: newId(),
      kind: "compact",
      text: COMPACT_COMMAND,
      steer: false,
      ...(instructions !== undefined ? { instructions } : {}),
      queuedAt: Date.now(),
    });
  }

  /** 子代理结算通知（M5 批 1，subagent.md §12.3）：插话身份（step 边界进场）、id 确定性
   *  = `notice:<settleId>`（对账键——挂载对账据此补投）、不可删不可提升（守卫在 service）。 */
  async enqueueNotice(
    text: string,
    opts: { source: string; settleId: string } & PromptOptions,
  ): Promise<QueueEntry> {
    const entry: QueueEntry = {
      id: `notice:${opts.settleId}`,
      kind: "notice",
      text,
      steer: true,
      source: opts.source,
      settleId: opts.settleId,
      ...(opts.modelId !== undefined ? { modelId: opts.modelId } : {}),
      ...(opts.reasoningEffort !== undefined ? { reasoningEffort: opts.reasoningEffort } : {}),
      ...(opts.permissionMode !== undefined ? { permissionMode: opts.permissionMode } : {}),
      queuedAt: Date.now(),
    };
    // 同 settleId 幂等（first-settle-wins 的投递半边）：已在队列/已进场都不重复入队
    if (this.#entries.some((e) => e.id === entry.id)) return entry;
    return this.#push(entry);
  }

  /** 自动续跑轮（goal 批 2026-12-14，interfaces goal 段）：普通 FIFO 身份（回合级进场，
   *  非插话）、带 goalId/round/goalRevision 对账键、不可删不可提升（守卫在 service——
   *  插件侧过期自查的 remove 例外）。冻结语义分派在 service.send（只入队不解冻，点火权归人类）。 */
  async enqueueGoalRound(
    text: string,
    opts: { goalId: string; round: number; goalRevision: number } & PromptOptions,
  ): Promise<QueueEntry> {
    return this.#push({
      id: newId(),
      kind: "goal-round",
      text,
      steer: false,
      source: "goal-round",
      goalId: opts.goalId,
      round: opts.round,
      goalRevision: opts.goalRevision,
      ...(opts.modelId !== undefined ? { modelId: opts.modelId } : {}),
      ...(opts.reasoningEffort !== undefined ? { reasoningEffort: opts.reasoningEffort } : {}),
      ...(opts.permissionMode !== undefined ? { permissionMode: opts.permissionMode } : {}),
      queuedAt: Date.now(),
    });
  }

  /** 条目"立即发送"（D-045）：steer 升格；条目不存在或不是 prompt 返回 false */
  async steer(entryId: string): Promise<boolean> {
    const entry = this.#entries.find((e) => e.id === entryId);
    if (entry?.kind !== "prompt") return false;
    entry.steer = true;
    await this.#save();
    return true;
  }

  /** 删除排队条目（排队卡 UI 的行级删除）；条目不存在返回 false */
  async remove(entryId: string): Promise<boolean> {
    const before = this.#entries.length;
    this.#entries = this.#entries.filter((e) => e.id !== entryId);
    if (this.#entries.length === before) return false;
    await this.#save();
    return true;
  }

  /** claim：取走全部插话条目（step 边界进场，[zcode] turn-guide-drain.ts:9-31 同槽位）；
   *  compact 项不是插话（维护意图只按 FIFO 消费）；notice 项是插话身份（M5 批 1——
   *  子代理结算不等回合结束，下一个 step 边界就进场）；goal-round 项不是插话（自动轮
   *  按回合级 FIFO 进场，不塞 step 边界） */
  async claimSteers(): Promise<QueueEntry[]> {
    const steers = this.#entries.filter(
      (e) => e.kind === "notice" || (e.steer && e.kind === "prompt"),
    );
    if (steers.length > 0) {
      const ids = new Set(steers.map((e) => e.id));
      this.#entries = this.#entries.filter((e) => !ids.has(e.id));
      await this.#save();
    }
    return steers;
  }

  /** drain：回合末 / 冲刷链依次取队头（先进先出，D-045 / D-092） */
  async drainNext(): Promise<QueueEntry | undefined> {
    const [next] = this.#entries.splice(0, 1);
    if (next) await this.#save();
    return next;
  }

  /** 已摘条目回队头：冲刷链被取消（promote 武装 / 手动停止）落在「下一条已摘、
   * 未进回合」的空隙时回收——条目不丢、顺序保持（链取消回收，2026-11-20） */
  async pushBack(entry: QueueEntry): Promise<void> {
    this.#entries.unshift(entry);
    await this.#save();
  }

  /** 条目移到队头：promote 在链空窗（无回合可打断）时的等效插队——旧链下一拍消费 */
  async moveToFront(entryId: string): Promise<boolean> {
    const idx = this.#entries.findIndex((e) => e.id === entryId);
    if (idx < 0) return false;
    const [entry] = this.#entries.splice(idx, 1);
    this.#entries.unshift(entry);
    await this.#save();
    return true;
  }

  async #push(entry: QueueEntry): Promise<QueueEntry> {
    this.#entries.push(entry);
    await this.#save();
    return entry;
  }

  /** 落盘串行化（D-092 决定 6）：冲刷链摘条目的落盘与并发入队的落盘会交错——tmp+rename
   *  各写各的，Windows 上后到的 rename 撞前一个的替换窗口（EPERM/ENOENT），落盘内容还可能
   *  是旧快照（丢更新）。每次写排进同一条链，轮到自己时才序列化 entries（最新态）；单次
   *  失败照常抛给当次调用方，但不中断写链。 */
  #save(): Promise<void> {
    const write = this.#writes.then(() =>
      atomicWrite(
        this.#file,
        JSON.stringify({ version: QUEUE_VERSION, entries: this.#entries }, null, 2),
      ),
    );
    this.#writes = write.catch(() => {});
    return write;
  }
}

function newId(): string {
  return `q${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

/** 装载归一：v1 无 kind → prompt；字段类型不对的条目丢弃（损坏的队列项不能带病消费）。
 *  notice 条目带 source/settleId（M5 批 1）；goal-round 条目带 source/goalId/round（goal 批）；
 *  旧代码读新队列文件把 notice 归 prompt——降级场景可接受（排队卡少一行型别、进场语义等价） */
function normalizeEntry(value: unknown): QueueEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string" || typeof entry.text !== "string") return undefined;
  const kind: QueuedKind =
    entry.kind === "compact" || entry.kind === "notice" || entry.kind === "goal-round"
      ? entry.kind
      : "prompt";
  return {
    id: entry.id,
    kind,
    text: entry.text,
    steer: kind === "prompt" ? entry.steer === true : false,
    ...(typeof entry.modelId === "string" ? { modelId: entry.modelId } : {}),
    ...(typeof entry.reasoningEffort === "string"
      ? { reasoningEffort: entry.reasoningEffort as QueueEntry["reasoningEffort"] }
      : {}),
    ...(typeof entry.permissionMode === "string"
      ? { permissionMode: entry.permissionMode as QueueEntry["permissionMode"] }
      : {}),
    ...(kind === "prompt" && typeof entry.modelText === "string"
      ? { modelText: entry.modelText }
      : {}),
    // 附件引用（D-108 v4 增补）：prompt 条目可带，形状不逐字段重验（写侧已 confirm 过，
    // 读侧信队列文件——queue.json 不是对话事实源，损坏即整队丢弃）
    ...(kind === "prompt" && Array.isArray(entry.attachments)
      ? { attachments: entry.attachments as QueueEntry["attachments"] }
      : {}),
    ...(kind === "prompt" && typeof entry.source === "string" ? { source: entry.source } : {}),
    ...(kind === "compact" && typeof entry.instructions === "string"
      ? { instructions: entry.instructions }
      : {}),
    ...(kind === "notice" && typeof entry.source === "string" ? { source: entry.source } : {}),
    ...(kind === "notice" && typeof entry.settleId === "string"
      ? { settleId: entry.settleId }
      : {}),
    ...(kind === "goal-round" && typeof entry.goalId === "string" ? { goalId: entry.goalId } : {}),
    ...(kind === "goal-round" && typeof entry.round === "number" ? { round: entry.round } : {}),
    ...(kind === "goal-round" && typeof entry.goalRevision === "number"
      ? { goalRevision: entry.goalRevision }
      : {}),
    ...(kind === "goal-round" && typeof entry.source === "string" ? { source: entry.source } : {}),
    queuedAt: typeof entry.queuedAt === "number" ? entry.queuedAt : Date.now(),
  };
}
