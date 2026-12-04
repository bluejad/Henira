// 服务件状态机测试（M5 批 1，subagent.md §15 判据的并发半边）：并发上限 8 / FIFO 队列 /
// 空槽推进 / 队列满报错 / 建子 harness 失败回滚名册 / waitInput 语义。
// 宿主 = 桩（agentHost 句柄挂起直到 interrupt 放行）；session / loop / config 同桩。
// 真宿主链路（server / SDK）由 packages/server/src/subagent.test.ts 四景覆盖。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type ChildAgentHandle,
  type ChildSettlement,
  type SubagentSnapshot,
} from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { subagentPlugin } from "./index.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-subagent-service-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

interface HostOptions {
  /** agentHost.create 抛错的谓词（测回滚；可做成「只失败一次」） */
  failCreate?: (input: { name: string; agent: string }) => boolean;
  /** config.get("plugin-subagent") 的返回值（并发上限等） */
  settings?: {
    maxActive?: number;
    maxQueued?: number;
    stallNotifyMs?: number;
    stallMaxIntervalMs?: number;
  };
  /** 活动快照的固定“最近进展”时间（缺省 Date.now——冻结值用于无进展提醒测试） */
  activityAt?: number;
  /** 父会话记忆取数（启动窗口竞态测试用：可挂起） */
  promptOptions?: () => Promise<SubagentSnapshot>;
  /** 预置账本事件（挂载回放用：排序/恢复类测试给可控时间戳） */
  seedEvents?: Array<{ type: string; data: Record<string, unknown>; seq: number; time: number }>;
}

function mountHost(opts: HostOptions = {}) {
  interface Event {
    type: string;
    data: Record<string, unknown>;
    seq: number;
    time: number;
  }
  const events: Event[] = [];
  if (opts.seedEvents !== undefined) events.push(...opts.seedEvents);
  const sent: Array<{ text: string; settleId?: string }> = [];
  const notices: Array<{ text: string; settleId?: string }> = [];
  const pending: Array<{ id: string; kind: string; steer?: boolean }> = [];
  const sends: string[] = [];
  const runs: string[] = [];
  let creates = 0;

  const sessionStub: ServiceDefinition = {
    name: "session",
    start: () => ({
      header: () => ({ id: "s-test", cwd: root, createdAt: Date.now() }),
      directory: path.join(root, "sess"),
      events: () => events,
      append: async (input: { type: string; data: Record<string, unknown> }) => {
        const event = { ...input, seq: events.length + 1, time: Date.now() };
        events.push(event);
        return event;
      },
    }),
  } as never;

  const loopStub: ServiceDefinition = {
    name: "loop",
    start: () => ({
      pending: () => pending,
      paused: () => false,
      send: async (text: string, o?: { settleId?: string }) => {
        sent.push({ text, settleId: o?.settleId });
        return { id: `q-${sent.length}` };
      },
      enqueueNotice: async (text: string, o: { settleId: string }) => {
        notices.push({ text, settleId: o.settleId });
        pending.push({ id: `notice:${o.settleId}`, kind: "notice", steer: true });
        return { id: `notice:${o.settleId}` };
      },
      steer: async (entryId: string) => {
        const entry = pending.find((e) => e.id === entryId);
        if (entry === undefined || entry.kind !== "prompt") return false;
        entry.steer = true;
        return true;
      },
    }),
  } as never;

  const configStub: ServiceDefinition = {
    name: "config",
    start: () => ({
      get: (id: string) => (id === "plugin-subagent" ? opts.settings : undefined),
      model: (wanted?: string) => ({
        provider: "mock",
        model: wanted?.split("/")[1] ?? "mock-1",
      }),
    }),
  } as never;

  const agentHostStub: ServiceDefinition = {
    name: "agentHost",
    start: () => ({
      create: async (input: { name: string; agent: string; runId: string }) => {
        if (opts.failCreate?.(input) === true) throw new Error("assembly failed");
        creates += 1;
        let release!: () => void;
        const settled = new Promise<void>((resolve) => {
          release = resolve;
        });
        let interrupted: string | undefined;
        const handle: ChildAgentHandle = {
          sessionId: input.runId,
          directory: path.join(root, "children", input.runId),
          run: async (prompt: string): Promise<ChildSettlement> => {
            runs.push(prompt);
            await settled;
            return {
              status:
                interrupted !== undefined && interrupted !== "system" ? "cancelled" : "interrupted",
              ...(interrupted !== undefined
                ? { stoppedBy: interrupted as "user" | "model" | "system" }
                : {}),
              report: "",
              usage: { inputTokens: 10, outputTokens: 2 },
              toolUseCount: 0,
              durationMs: 0,
            };
          },
          send: async (message: string) => {
            sends.push(message);
          },
          interrupt: async (reason) => {
            interrupted = reason;
            release();
          },
          activity: () => ({
            lastProgressAt: opts.activityAt ?? Date.now(),
            runningTools: [],
          }),
          dispose: async () => {},
        };
        return handle;
      },
    }),
  } as never;

  const harness = createHarness()
    .use(sessionStub)
    .use(loopStub)
    .use(configStub)
    .use(agentHostStub)
    .use(
      subagentPlugin({
        sources: {},
        parentTools: () => ["read", "write", "bash", "subagent", "ask_user"],
        promptOptions: opts.promptOptions ?? (async (): Promise<SubagentSnapshot> => ({})),
        warn: () => {},
      }),
    );
  return { harness, events, sent, notices, pending, sends, runs, creates: () => creates };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("waitUntil timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let callSeq = 0;
const dispatchInput = (over: Record<string, unknown> = {}) => {
  callSeq += 1;
  return {
    turn: "t1",
    callId: `call-${callSeq}`,
    description: "probe",
    prompt: "do it",
    ...over,
  };
};

describe("subagent 服务件（M5 批 1）", () => {
  it("并发上限：8 起跑、第 9 排队；interrupt 空出槽位后 FIFO 启动", async () => {
    const { harness } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    const results: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const result = await service.dispatch(dispatchInput());
      results.push(result.status);
    }
    expect(results.slice(0, 8)).toEqual(Array(8).fill("running"));
    expect(results[8]).toBe("queued");
    expect(service.capacity()).toEqual({ running: 8, limit: 8, queued: 1, queueLimit: 32 });
    const statusOf = (name: string) => service.list().find((agent) => agent.name === name)?.status;

    // 掐掉一个 → 排队项拿到槽位（queued→running 再落一条 start 事件）
    expect(await service.interrupt("agent-1", "model")).toBe(true);
    await waitUntil(() => statusOf("agent-1") === "cancelled");
    await waitUntil(() => statusOf("agent-9") === "running");
    expect(service.capacity()).toMatchObject({ running: 8, queued: 0 });
    await harness.dispose();
  });

  it("队列满：maxActive=1 / maxQueued=1 时第三条报错（不钳、不静默丢）", async () => {
    const { harness } = mountHost({ settings: { maxActive: 1, maxQueued: 1 } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.dispatch(dispatchInput());
    await service.dispatch(dispatchInput());
    await expect(service.dispatch(dispatchInput())).rejects.toThrow(/queue is full/);
    expect(service.capacity()).toEqual({ running: 1, limit: 1, queued: 1, queueLimit: 1 });
    await harness.dispose();
  });

  it("建子 harness 失败：名册回滚（名字不烧、不占容量），重派同名可用", async () => {
    let failedOnce = false;
    const { harness } = mountHost({
      failCreate: (input) => {
        if (input.name !== "probe" || failedOnce) return false;
        failedOnce = true;
        return true;
      },
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await expect(service.dispatch(dispatchInput({ name: "probe" }))).rejects.toThrow(
      "assembly failed",
    );
    expect(service.list()).toHaveLength(0);
    expect(service.capacity()).toMatchObject({ running: 0, queued: 0 });
    // 名字不烧：同一名字再派（宿主这次放行）可成功
    const retried = await service.dispatch(dispatchInput({ name: "probe" }));
    expect(retried.name).toBe("probe");
    expect(retried.status).toBe("running");
    await harness.dispose();
  });

  it("并发派发起名原子化（2026-12-03 活体）：同批三个互异名字、名册三条都在、可按 runId 停", async () => {
    const { harness } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    const results = await Promise.all([
      service.dispatch(dispatchInput()),
      service.dispatch(dispatchInput()),
      service.dispatch(dispatchInput()),
    ]);
    // 旧竞态：三个都在对方 book.set 前查册 → 全领 agent-1 → Map 同键覆盖 → 名册只剩一条，
    // 前两个成幽灵（在跑、会结算，list/interrupt 查无此人）
    const names = results.map((r) => r.name);
    expect(new Set(names).size).toBe(3);
    const listed = service.list().map((agent) => agent.name);
    for (const name of names) expect(listed).toContain(name);
    expect(new Set(results.map((r) => r.childSessionId)).size).toBe(3);
    // 停止的钥匙 = 孩子 id（四家同形）：interruptByRunId 直达名册条目
    expect(await service.interruptByRunId?.(results[0].childSessionId, "model")).toBe(true);
    await harness.dispose();
  });

  it("list 排序=创建时间倒序（2026-12-04 十修，用户拍板）：后派发在前、结算不挪位", async () => {
    const t0 = 1_700_000_000_000;
    const startEvent = (name: string, seq: number, time: number) => ({
      type: "subagent/start",
      seq,
      time,
      data: {
        turn: "t1",
        step: 1,
        name,
        childSessionId: `run-${name}`,
        agent: "explore",
        status: "running",
      },
    });
    const { harness } = mountHost({
      seedEvents: [
        startEvent("old-a", 1, t0),
        startEvent("old-b", 2, t0 + 5_000),
        startEvent("new-c", 3, t0 + 10_000),
        {
          type: "subagent/settled",
          seq: 4,
          time: t0 + 60_000,
          data: { name: "old-b", status: "completed" },
        },
      ],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    // 创建倒序：new-c → old-b → old-a；old-b 已结算不挪组（旧两段式会把它压到已结束组尾）
    expect(service.list().map((agent) => agent.name)).toEqual(["new-c", "old-b", "old-a"]);
    await harness.dispose();
  });

  it("list 上限 200（SUBAGENT_LIST_MAX 保险闸）：最老的被截掉、最新在前", async () => {
    const t0 = 1_700_000_000_000;
    const starts = Array.from({ length: 205 }, (_, i) => ({
      type: "subagent/start",
      seq: i + 1,
      time: t0 + i,
      data: {
        turn: "t1",
        step: 1,
        name: `a-${i}`,
        childSessionId: `run-a-${i}`,
        agent: "explore",
        status: "running",
      },
    }));
    const { harness } = mountHost({ seedEvents: starts });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    const listed = service.list();
    expect(listed).toHaveLength(200);
    expect(listed[0]?.name).toBe("a-204");
    expect(listed.some((agent) => agent.name === "a-0")).toBe(false);
    await harness.dispose();
  });

  it("未知工种：工具错误，不建子会话不掉容量", async () => {
    const { harness } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await expect(service.dispatch(dispatchInput({ agent: "nope" }))).rejects.toThrow(
      /unknown agent kind/,
    );
    expect(service.list()).toHaveLength(0);
    await harness.dispose();
  });

  it("waitInput：notice 入队（queue/changed）即返回 false；到时返回 true", async () => {
    const { harness, pending } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    const waiting = service.waitInput(60_000);
    setTimeout(() => {
      pending.push({ id: "notice:x#1", kind: "notice", steer: true });
      cx.events.emit("queue/changed", {});
    }, 10);
    expect(await waiting).toBe(false);

    pending.length = 0; // 清掉上一步的「输入已到」——纯到时路径
    expect(await service.waitInput(20)).toBe(true);
    await harness.dispose();
  });

  it("waitInput：普通排队消息在等待期间升格插话并叫醒（dsh user steering 同义）", async () => {
    // ① 等待已在跑、用户中途发普通消息（Enter 排队）→ 升格 + 叫醒，条目真能在下一个
    //    step 边界进场（不升格它只躺到回合末，等待会被它反复叫醒 → 刷循环）
    const { harness, pending } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    const waiting = service.waitInput(60_000);
    setTimeout(() => {
      pending.push({ id: "q-1", kind: "prompt" });
      cx.events.emit("queue/changed", {});
    }, 10);
    expect(await waiting).toBe(false);
    expect(pending[0]?.steer).toBe(true);

    // ② 入队早于 waitInput（订阅撞拍窗口）→ 初次检查即升格并返回 false
    pending.length = 0; // ①的条目已升格，若留着会被 hasIncoming 直接命中、测不到②的初次升格
    pending.push({ id: "q-2", kind: "prompt" });
    expect(await service.waitInput(60_000)).toBe(false);
    expect(pending[0]?.steer).toBe(true);

    // ③ compact 意图不叫醒、也不升格：纯到时路径
    pending.length = 0;
    pending.push({ id: "q-3", kind: "compact", steer: false });
    expect(await service.waitInput(20)).toBe(true);
    expect(pending[0]?.steer).toBe(false);
    await harness.dispose();
  });

  it("send_message：运行中插话进子 loop；已结算从账本恢复开新一轮（新 settleId + usage 累计）", async () => {
    const { harness, events, sends, runs, creates } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput());
    await service.message("agent-1", "hurry up");
    expect(sends).toEqual(["hurry up"]);
    expect(
      events.some((event) => event.type === "subagent/message" && event.data.text === "hurry up"),
    ).toBe(true);

    // 第一次 activation 结算
    expect(await service.interrupt("agent-1", "model")).toBe(true);
    await waitUntil(
      () => service.list().find((agent) => agent.name === "agent-1")?.status === "cancelled",
    );

    // 续聊：宿主重新装配子 harness（批 1 的句柄已 dispose），开新一轮
    await service.message("agent-1", "one more thing");
    expect(creates()).toBe(2);
    await waitUntil(
      () => service.list().find((agent) => agent.name === "agent-1")?.status === "running",
    );
    expect(runs).toHaveLength(2);
    expect(runs[1]).toBe("one more thing"); // 续聊不带 spawn 前导

    // 第二次结算 → settleId 按次自增
    expect(await service.interrupt("agent-1", "model")).toBe(true);
    await waitUntil(() => {
      const settled = events.filter(
        (event) => event.type === "subagent/settled" && event.data.name === "agent-1",
      );
      return settled.length === 2;
    });
    const settled = events.filter(
      (event) => event.type === "subagent/settled" && event.data.name === "agent-1",
    );
    expect(settled[1]?.data.settleId).toBe(`${settled[1]?.data.runId}#2`);
    expect(service.familyUsage()).toMatchObject({ inputTokens: 20, outputTokens: 4 });
    await harness.dispose();
  });

  it("并发续聊：重装配串行化——第二个消息作为新 activation 的插话进场（不双开句柄）", async () => {
    const { harness, sends, runs, creates } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput());
    await service.interrupt("agent-1", "model");
    await waitUntil(
      () => service.list().find((agent) => agent.name === "agent-1")?.status === "cancelled",
    );

    const results = await Promise.all([
      service.message("agent-1", "first resume"),
      service.message("agent-1", "second message"),
    ]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(creates()).toBe(2); // 只重装配一次
    expect(runs[1]).toBe("first resume");
    expect(sends).toContain("second message"); // 后到者等重装配完成后走插话
    await harness.dispose();
  });

  it("send_message 到排队项：并入任务正文，拿到槽位时一并交付", async () => {
    const { harness, runs } = mountHost({ settings: { maxActive: 1 } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput({ prompt: "first task" }));
    const queued = await service.dispatch(dispatchInput({ prompt: "second task" }));
    expect(queued.status).toBe("queued");
    await service.message(queued.name, "extra constraint");

    // 空出槽位 → 排队项启动，任务正文含追加消息
    await service.interrupt("agent-1", "model");
    await waitUntil(() => runs.length === 2);
    expect(runs[1]).toContain("second task");
    expect(runs[1]).toContain("extra constraint");
    await harness.dispose();
  });

  it("启动窗口内 interrupt：不启动 activation，直接按取消收口（不悬挂到无进展）", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const { harness, events, runs } = mountHost({
      promptOptions: async () => {
        entered();
        await gate;
        return {};
      },
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    const dispatchPromise = service.dispatch(dispatchInput({ model: "mock/mock-1" }));
    await enteredPromise; // launch 已进入快照取数（记账侧已是 running；调用级 model 跳过派发期取数）
    expect(await service.interrupt("agent-1", "model")).toBe(true);
    release();
    await dispatchPromise;
    await waitUntil(
      () => service.list().find((agent) => agent.name === "agent-1")?.status === "cancelled",
    );
    expect(runs).toHaveLength(0); // 被停止的 activation 从未真正启动
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data).toMatchObject({ status: "cancelled", stoppedBy: "model" });
    await harness.dispose();
  });

  it("无进展提醒：冻结进展到点发 subagent/stall + notice（只提醒不杀）", async () => {
    const { harness, events, sent } = mountHost({
      settings: { stallNotifyMs: 20, stallMaxIntervalMs: 40 },
      activityAt: Date.now(),
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.dispatch(dispatchInput());

    await waitUntil(() => events.some((event) => event.type === "subagent/stall"), 2000);
    const stall = events.find((event) => event.type === "subagent/stall");
    expect(String(stall?.data.settleId)).toMatch(/#stall#1$/);
    expect(sent.some((item) => item.settleId?.includes("#stall#1"))).toBe(true);
    // 事件文本 = 纯提醒（UI 直接渲染，不带 XML 边界）
    expect(String(stall?.data.text)).not.toContain("<subagent-stall");
    // 只提醒不杀：子代理仍在跑
    expect(service.list().find((agent) => agent.name === "agent-1")?.status).toBe("running");
    await harness.dispose();
  });

  it("subagents/state：派发与结算刷新同名 system/message（压缩后模型仍知道谁在跑）", async () => {
    const { harness, events } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.dispatch(dispatchInput());
    const latest = (): string | undefined => {
      let content: string | undefined;
      for (const event of events) {
        if (event.type !== "system/message") continue;
        if (event.data.key !== "subagents/state") continue;
        content = String(event.data.content ?? "");
      }
      return content;
    };
    expect(latest()).toContain("agent-1");
    expect(latest()).toContain("running");
    await service.interrupt("agent-1", "model");
    await waitUntil(() => latest()?.includes("cancelled") === true);
    await harness.dispose();
  });
});

describe("孤儿收口审计（2026-12-04 三本账对齐批）", () => {
  // 实锚：s-mx7dh1fm 父账本 5 条 settled 独缺 4a4d6b5f——同名多孩（旧版派发不查重，
  // 一批三个全叫 agent-1）只有 entry.callId 一个口能被收，其余 callId 的 start 行
  // 永远等不到 settled → 卡永挂进行中。审计按 callId 差集逐个补结算。
  it("同名合并孤儿：审计按 callId 差集补齐 + meta 同步终态 + 重跑幂等", async () => {
    const t0 = 1_700_000_000_000;
    const startEvent = (callId: string, runId: string, seq: number, time: number) => ({
      type: "subagent/start",
      seq,
      time,
      data: {
        turn: "t1",
        step: 1,
        name: "agent-1",
        childSessionId: runId,
        agent: "explore",
        callId,
        depth: 1,
        status: "running",
      },
    });
    const { harness, events } = mountHost({
      seedEvents: [
        startEvent("call-1", "run-1", 1, t0),
        startEvent("call-2", "run-2", 2, t0 + 1_000),
        startEvent("call-3", "run-3", 3, t0 + 2_000),
        {
          type: "subagent/settled",
          seq: 4,
          time: t0 + 60_000,
          data: {
            turn: "t1",
            step: 1,
            settleId: "run-1#1",
            name: "agent-1",
            childSessionId: "run-1",
            runId: "run-1",
            agent: "explore",
            callId: "call-1",
            status: "cancelled",
            stoppedBy: "user",
            report: "",
            usage: { inputTokens: 1, outputTokens: 1 },
            toolUseCount: 0,
            durationMs: 1_000,
          },
        },
      ],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.reconcile();
    const settleds = events.filter((event) => event.type === "subagent/settled");
    expect(settleds).toHaveLength(3); // 原 1 + 审计补 2
    const byCallId = new Set(settleds.map((event) => String(event.data.callId)));
    expect(byCallId).toContain("call-2");
    expect(byCallId).toContain("call-3");
    const orphan = settleds.find((event) => event.data.callId === "call-2");
    expect(orphan?.data).toMatchObject({
      status: "interrupted",
      stoppedBy: "system",
      childSessionId: "run-2",
    });
    // meta.json 同步终态（writeMeta 走 entry.runId = 孤儿自己的子目录）
    const meta = JSON.parse(
      await fs.readFile(path.join(root, "sess", "subagents", "run-2", "meta.json"), "utf8"),
    ) as { status: string; callId: string };
    expect(meta).toMatchObject({ status: "interrupted", callId: "call-2" });
    // book 不受审计污染（agent-1 条目维持 first-settle-wins 的 cancelled）
    expect(service.list().find((agent) => agent.name === "agent-1")?.status).toBe("cancelled");
    // 幂等：重跑零新增
    await service.reconcile();
    expect(events.filter((event) => event.type === "subagent/settled")).toHaveLength(3);
    await harness.dispose();
  });

  it("子账本有终局 turn/end → 真结局优先（completed 而非 interrupted），时长取真跨度", async () => {
    const t0 = 1_700_000_000_000;
    const childDir = path.join(root, "sess", "subagents", "run-x");
    await fs.mkdir(childDir, { recursive: true });
    const childLedger = [
      JSON.stringify({ version: 1, id: "run-x", createdAt: t0, cwd: root }),
      JSON.stringify({ type: "turn/start", seq: 1, time: t0 + 1_000, data: { turn: "c1" } }),
      JSON.stringify({
        type: "assistant/message",
        seq: 2,
        time: t0 + 2_000,
        data: { turn: "c1", step: 1, content: "# 最终报告", model: "m", finishReason: "stop" },
      }),
      JSON.stringify({
        type: "turn/end",
        seq: 3,
        time: t0 + 65_000,
        data: { turn: "c1", reason: "completed" },
      }),
    ].join("\n");
    await fs.writeFile(path.join(childDir, "session.v1.jsonl"), `${childLedger}\n`, "utf8");
    const { harness, events } = mountHost({
      seedEvents: [
        {
          type: "subagent/start",
          seq: 1,
          time: t0,
          data: {
            turn: "t1",
            step: 1,
            name: "explore-x",
            childSessionId: "run-x",
            agent: "explore",
            callId: "call-x",
            depth: 1,
            status: "running",
          },
        },
      ],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.reconcile();
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data).toMatchObject({
      status: "completed",
      callId: "call-x",
      durationMs: 64_000,
    });
    expect(String(settled?.data.report)).toContain("最终报告");
    await harness.dispose();
  });

  it("重启后句柄缺失点停止：不再空转挂 running——按取消直接收口落账", async () => {
    const t0 = 1_700_000_000_000;
    const { harness, events } = mountHost({
      seedEvents: [
        {
          type: "subagent/start",
          seq: 1,
          time: t0,
          data: {
            turn: "t1",
            step: 1,
            name: "agent-1",
            childSessionId: "run-1",
            agent: "explore",
            callId: "call-1",
            depth: 1,
            status: "running",
          },
        },
      ],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    expect(service.list()[0]?.status).toBe("running"); // 回放态：只有 start 没有 settled
    expect(await service.interrupt("agent-1", "user")).toBe(true);
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data).toMatchObject({
      status: "cancelled",
      stoppedBy: "user",
      callId: "call-1",
    });
    expect(service.list()[0]?.status).toBe("cancelled");
    await harness.dispose();
  });

  it("状态同源锁：用户停止 → book 与账本 settled 同词（登记簿/账本一致回归锁）", async () => {
    const { harness, events } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.dispatch(dispatchInput());
    expect(await service.interrupt("agent-1", "user")).toBe(true);
    await waitUntil(() => events.some((event) => event.type === "subagent/settled"));
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data).toMatchObject({ status: "cancelled", stoppedBy: "user" });
    await harness.dispose();
  });
});
