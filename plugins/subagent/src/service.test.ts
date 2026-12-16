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
  type AgentHostCreateInput,
  type AgentKindSources,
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
  /** create 挂起闸（建立窗竞态测试用）：返回的 promise 放行前 create 不返回 */
  gateCreate?: (input: { name: string }) => Promise<void>;
  /** session.append 抛错注入（结算落账失败测试用） */
  failAppend?: (type: string) => boolean;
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
  /** 工种来源（工种文件解析 / 白名单透传测试用） */
  sources?: AgentKindSources;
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
  const sendOpts: Array<{ modelText?: string } | undefined> = [];
  const runs: string[] = [];
  const runOpts: Array<SubagentSnapshot | undefined> = [];
  const createdInputs: AgentHostCreateInput[] = [];
  let creates = 0;

  const disposed: string[] = [];
  const sessionStub: ServiceDefinition = {
    name: "session",
    start: () => ({
      header: () => ({ id: "s-test", cwd: root, createdAt: Date.now() }),
      directory: path.join(root, "sess"),
      events: () => events,
      append: async (input: { type: string; data: Record<string, unknown> }) => {
        if (opts.failAppend?.(input.type) === true) throw new Error("append injected failure");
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
      create: async (input: AgentHostCreateInput) => {
        createdInputs.push(input);
        if (opts.gateCreate !== undefined) await opts.gateCreate(input);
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
          run: async (prompt: string, options?: SubagentSnapshot): Promise<ChildSettlement> => {
            runs.push(prompt);
            runOpts.push(options);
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
          send: async (message: string, opts?: { modelText?: string }) => {
            sends.push(message);
            sendOpts.push(opts);
          },
          interrupt: async (reason) => {
            interrupted = reason;
            release();
          },
          activity: () => ({
            lastProgressAt: opts.activityAt ?? Date.now(),
            runningTools: [],
          }),
          dispose: async () => {
            disposed.push(input.runId);
          },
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
        sources: opts.sources ?? {},
        parentTools: () => ["read", "write", "bash", "skill", "subagent", "ask_user"],
        promptOptions: opts.promptOptions ?? (async (): Promise<SubagentSnapshot> => ({})),
        warn: () => {},
      }),
    );
  return {
    harness,
    events,
    sent,
    notices,
    pending,
    sends,
    sendOpts,
    runs,
    runOpts,
    creates: () => creates,
    createdInputs,
    disposed,
  };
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
  it("工种 skills 白名单：解析终值随 dispatch 透传 AgentHostCreateInput.skills（skills.md §7）", async () => {
    const dir = path.join(root, "agents");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "skilled.md"),
      "---\ndescription: Skilled worker\nskills: [alpha, beta]\n---\nDo skilled work.\n",
      "utf8",
    );
    const { harness, createdInputs } = mountHost({ sources: { projectDir: dir } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    await cx.get("subagents").dispatch(dispatchInput({ agent: "skilled" }));
    await waitUntil(() => createdInputs.length > 0);
    expect(createdInputs[0]?.skills).toEqual(["alpha", "beta"]);
    // 白名单在场 = 「这工种要用技能」的强信号：显式 tools 面不含 skill 时自动并入
    // （否则注入目录却调不到工具 = unknown tool，盲审整体审查 P2-3）
    expect(createdInputs[0]?.tools.allow).toContain("skill");
    await harness.dispose();
  });

  it("工种 skills 白名单 + 显式 tools 面不含 skill → 注册面自动并入 skill（盲审 P2-3）", async () => {
    const dir = path.join(root, "agents2");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "scoped.md"),
      "---\ndescription: Scoped worker\ntools: [read, grep]\nskills: [alpha]\n---\nDo scoped work.\n",
      "utf8",
    );
    const { harness, createdInputs } = mountHost({ sources: { projectDir: dir } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    await cx.get("subagents").dispatch(dispatchInput({ agent: "scoped" }));
    await waitUntil(() => createdInputs.length > 0);
    expect(createdInputs[0]?.tools.allow).toContain("read");
    expect(createdInputs[0]?.tools.allow).toContain("skill");
    await harness.dispose();
  });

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

  it("并发派发容量一致：maxActive=1 时并发 5 派发恒只 1 running（清单 #6 锁）", async () => {
    const { harness } = mountHost({ settings: { maxActive: 1, maxQueued: 8 } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await Promise.all(
      Array.from({ length: 5 }, () => service.dispatch(dispatchInput())),
    );
    const entries = service.list();
    const running = entries.filter((entry) => entry.status === "running");
    const queued = entries.filter((entry) => entry.status === "queued");
    expect(running).toHaveLength(1); // 容量永不越 maxActive——快照竞态会让它瞬时 2+
    expect(running.length + queued.length).toBe(5);
    const names = new Set(entries.map((entry) => entry.name));
    expect(names.size).toBe(5); // 起名不受并发影响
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

  it("send_message 到排队项：并入任务正文，拿到槽位时一并交付（修法 A：原文并正文 / 合成文干净配对）", async () => {
    const { harness, runs, runOpts } = mountHost({ settings: { maxActive: 1 } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput({ prompt: "first task" }));
    const queued = await service.dispatch(dispatchInput({ prompt: "second task" }));
    expect(queued.status).toBe("queued");
    // 合并清空（修法 A）：任务正文非空时 message 带 modelText——原文并入正文，
    // 模型面不替换（启动时 run 的 options.modelText 必须是 undefined，不能拿续聊
    // 合成文顶替任务正文的模型面）
    await service.message(queued.name, "extra constraint", { modelText: "synthetic constraint" });

    // 空出槽位 → 排队项启动，任务正文含追加消息
    await service.interrupt("agent-1", "model");
    await waitUntil(() => runs.length === 2);
    expect(runs[1]).toContain("second task");
    expect(runs[1]).toContain("extra constraint");
    expect(runs[1]).not.toContain("synthetic constraint"); // 合成文不进 prompt（模型面单独走）
    expect(runOpts[1]?.modelText).toBeUndefined(); // 合并场景：模型面清空（降级登记）

    // 干净配对（修法 A）：空正文条目 + 首条 message 带 modelText——原文进 prompt，
    // 合成文暂存 pendingModelText，启动时配对交付（run options.modelText = 合成文）：
    // 子账本 user 行能落原文展示 + 模型面合成文两面
    const queuedPair = await service.dispatch(dispatchInput({ prompt: "" }));
    expect(queuedPair.status).toBe("queued");
    await service.message(queuedPair.name, "请 /deploy staging", { modelText: "Deploy to staging." });
    await service.interrupt("agent-2", "model"); // agent-2 已占槽（agent-1 已收口）
    await waitUntil(() => runs.length === 3);
    expect(runs[2]).toContain("请 /deploy staging"); // run prompt 含原文
    expect(runs[2]).not.toContain("Deploy to staging."); // prompt 不含合成文
    expect(runOpts[2]?.modelText).toBe("Deploy to staging."); // 合成文走 options.modelText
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

  it("subagents/state：派发/结算不推运行态（对齐 dsh「平时可查」），压缩后写一条快照", async () => {
    const { harness, events } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.dispatch(dispatchInput());
    const snapshots = (): string[] =>
      events
        .filter((event) => event.type === "user/message" && event.data.source === "subagent-state")
        .map((event) => String(event.data.content ?? ""));
    expect(snapshots()).toHaveLength(0); // 派发不推
    await service.interrupt("agent-1", "model");
    expect(snapshots()).toHaveLength(0); // 结算也不推
    // 压缩真正的替换落账后写一条（compaction/applied 是 serial 事件）：此时历史已改写，
    // 缓存本来就要重算，写入是免费的
    await cx.events.serial("compaction/applied", { trigger: "manual", before: 10, after: 2 });
    await waitUntil(() => snapshots().length === 1);
    expect(snapshots()[0]).toContain("agent-1");
    expect(snapshots()[0]).toContain("cancelled");
    // 每次压缩都重发（force）：内容相同也不跳过——旧快照可能已被替换区间遮蔽
    await cx.events.serial("compaction/applied", { trigger: "auto", before: 10, after: 2 });
    await waitUntil(() => snapshots().length === 2);
    // 缓存铁律：本件全程不写 system/message（那条路会让指令前缀从中间变化）
    expect(events.some((event) => event.type === "system/message")).toBe(false);
    await harness.dispose();
  });

  it("subagents/state：从没用过子智能体时压缩不写空快照；跳过/进行中也不写", async () => {
    const { harness, events } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    // 守卫在 appendModelNote 之前同步返回：无需等待异步链，立即断言即可
    await cx.events.serial("compaction/applied", { trigger: "manual", before: 10, after: 2 });
    // 若守卫被删，写入会走 Promise 链——给两个宏任务窗口，负向断言才咬得住回归
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      events.filter(
        (event) => event.type === "user/message" && event.data.source === "subagent-state",
      ),
    ).toHaveLength(0);
    // 压缩被跳过（只发 active / skipped，不发 applied）也不写
    cx.events.emit("compaction/active", { active: false });
    cx.events.emit("compaction/skipped", { id: "c-1", reason: "history-insufficient" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      events.filter(
        (event) => event.type === "user/message" && event.data.source === "subagent-state",
      ),
    ).toHaveLength(0);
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

describe("建立推迟与恢复对齐（2026-12-05 收口审查批）", () => {
  const startEvent = (
    name: string,
    runId: string,
    callId: string,
    seq: number,
    time: number,
    status = "running",
  ) => ({
    type: "subagent/start",
    seq,
    time,
    data: {
      turn: "t1",
      step: 1,
      name,
      childSessionId: runId,
      agent: "explore",
      callId,
      depth: 1,
      status,
    },
  });

  it("①建立推迟：排队项派发不建 harness（creates 不涨），拿到槽位才建；撞车窗不再产出假「启动失败」", async () => {
    const { harness, events, creates, runs } = mountHost({ settings: { maxActive: 1 } });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput({ name: "a" }));
    const queued = await service.dispatch(dispatchInput({ name: "b" }));
    expect(queued.status).toBe("queued");
    expect(creates()).toBe(1); // 旧实现派发即建（=2）；推迟后排队项不建

    // a 收口 → tryLaunchQueued 启动 b（此刻才建）→ 正常进 run，无假错误结算
    await service.interrupt("a", "model");
    await waitUntil(() => runs.length === 2);
    expect(creates()).toBe(2);
    expect(service.list().find((agent) => agent.name === "b")?.status).toBe("running");
    const settleds = events.filter((event) => event.type === "subagent/settled");
    expect(
      settleds.some((event) => String(event.data.report ?? "").includes("failed to start")),
    ).toBe(false);
    await harness.dispose();
  });

  it("①建立窗重入闸：create 挂起期间兄弟再结算，同一条目不双启动", async () => {
    let releaseB!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseB = resolve;
    });
    const { harness, events, creates, runs } = mountHost({
      settings: { maxActive: 2 },
      gateCreate: async (input) => {
        if (input.name === "b") await gate;
      },
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    await service.dispatch(dispatchInput({ name: "a1" }));
    await service.dispatch(dispatchInput({ name: "a2" }));
    const b = await service.dispatch(dispatchInput({ name: "b" }));
    expect(b.status).toBe("queued");
    expect(creates()).toBe(2); // a1/a2 派发即建（直启路）；b 未建

    // a1 收口 → b 启动 → create 挂在闸上（状态已翻 running 占位）
    await service.interrupt("a1", "model");
    await waitUntil(() => service.list().find((agent) => agent.name === "b")?.status === "running");
    // a2 收口 → 第二个 tryLaunchQueued 不得再捡 b（running 占位挡住）
    await service.interrupt("a2", "model");
    await waitUntil(
      () => service.list().find((agent) => agent.name === "a2")?.status === "cancelled",
    );
    releaseB();
    await waitUntil(() => runs.length === 3);
    expect(creates()).toBe(3); // b 只建一次、只 run 一次
    const settleds = events.filter((event) => event.type === "subagent/settled");
    expect(settleds.every((event) => event.data.name !== "b")).toBe(true); // b 无错误结算
    await harness.dispose();
  });

  it("②重启回放清残留：续聊后的完成行不再挂旧 stoppedBy / 旧报告", async () => {
    const t0 = 1_700_000_000_000;
    const settled = (seq: number, time: number, data: Record<string, unknown>) => ({
      type: "subagent/settled",
      seq,
      time,
      data: {
        turn: "t1",
        step: 1,
        settleId: String(data.settleId),
        name: "agent-1",
        childSessionId: "run-1",
        runId: "run-1",
        agent: "explore",
        callId: "call-1",
        usage: { inputTokens: 1, outputTokens: 1 },
        toolUseCount: 0,
        durationMs: 1_000,
        ...data,
      },
    });
    const { harness } = mountHost({
      seedEvents: [
        startEvent("agent-1", "run-1", "call-1", 1, t0),
        settled(2, t0 + 1_000, {
          status: "interrupted",
          stoppedBy: "system",
          settleId: "run-1#1",
          report: "",
        }),
        startEvent("agent-1", "run-1", "call-1", 3, t0 + 2_000), // 续聊重落 start
        settled(4, t0 + 3_000, {
          status: "completed",
          settleId: "run-1#2",
          report: "第二轮最终报告",
        }),
      ],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    const row = service.list().find((agent) => agent.name === "agent-1");
    expect(row?.status).toBe("completed");
    expect(row?.stoppedBy).toBeUndefined(); // 旧实现残留 system
    expect(row?.error).toBeUndefined();
    await harness.dispose();
  });

  it("③崩溃恢复 endedAt 取子账本最后活动：不用恢复时刻，未竟时长=真活动跨度", async () => {
    const t0 = 1_700_000_000_000;
    const childDir = path.join(root, "sess", "subagents", "run-m");
    await fs.mkdir(childDir, { recursive: true });
    // 死在回合中途：无 turn/end，最后一次活动 = assistant 事件（t0+3000）
    const childLedger = [
      JSON.stringify({ version: 1, id: "run-m", createdAt: t0, cwd: root }),
      JSON.stringify({ type: "turn/start", seq: 1, time: t0 + 1_000, data: { turn: "c1" } }),
      JSON.stringify({
        type: "assistant/message",
        seq: 2,
        time: t0 + 3_000,
        data: { turn: "c1", step: 1, content: "进行中", model: "m", finishReason: "stop" },
      }),
    ].join("\n");
    await fs.writeFile(path.join(childDir, "session.v1.jsonl"), `${childLedger}\n`, "utf8");
    const { harness, events } = mountHost({
      seedEvents: [startEvent("explore-m", "run-m", "call-m", 1, t0)],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.reconcile();
    const row = service.list()[0];
    expect(row?.status).toBe("interrupted");
    expect(row?.endedAt).toBe(t0 + 3_000); // 旧实现 = Date.now()（恢复时刻，面板虚高）
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data.durationMs).toBe(3_000); // lastActivity(t0+3000) − startedAt(t0)
    await harness.dispose();
  });

  it("⑧结算落账失败不漏收尾：句柄照常释放、排队项照常推进、无异常外逃", async () => {
    let settledFails = 0;
    const { harness, runs, disposed } = mountHost({
      settings: { maxActive: 1 },
      failAppend: (type) => {
        if (type === "subagent/settled" && settledFails === 0) {
          settledFails += 1;
          return true;
        }
        return false;
      },
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");

    const a = await service.dispatch(dispatchInput({ name: "a" }));
    await service.dispatch(dispatchInput({ name: "b" }));
    await service.interrupt("a", "model");
    // 落账失败被保险吃掉：a 的句柄照常释放、b 照常被推进启动
    await waitUntil(() => runs.length === 2);
    expect(settledFails).toBe(1);
    expect(disposed).toContain(a.childSessionId);
    expect(service.list().find((agent) => agent.name === "b")?.status).toBe("running");
    await harness.dispose();
  });

  it("⑨resolveByRunId：超 list() 200 保险闸的 runId 照查得到名字", async () => {
    const t0 = 1_700_000_000_000;
    const starts = Array.from({ length: 205 }, (_, i) =>
      startEvent(`a-${i}`, `run-a-${i}`, `call-${i}`, i + 1, t0 + i),
    );
    const { harness } = mountHost({ seedEvents: starts });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    expect(service.list()).toHaveLength(200); // 闸照旧
    expect(service.resolveByRunId?.("run-a-0")).toBe("a-0"); // 最老的（被闸截掉）也查得到
    expect(service.resolveByRunId?.("run-a-204")).toBe("a-204");
    expect(service.resolveByRunId?.("run-nope")).toBeUndefined();
    await harness.dispose();
  });

  it("⑫并发派发指引只写一份：guidance / agents 各恰一条 user/message", async () => {
    const { harness, events } = mountHost();
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await Promise.all(Array.from({ length: 10 }, () => service.dispatch(dispatchInput())));
    const guidance = events.filter(
      (event) => event.type === "user/message" && event.data.source === "subagent-guidance",
    );
    const agents = events.filter(
      (event) => event.type === "user/message" && event.data.source === "subagent-agents",
    );
    expect(guidance).toHaveLength(1); // 旧实现并发判等各判旧值：×2
    expect(agents).toHaveLength(1); // 旧实现：×3
    await harness.dispose();
  });

  it("③b中断收口登记簿同步 stoppedBy（#28-⑤ 漏网处）：账本有 system、名册不再缺", async () => {
    const t0 = 1_700_000_000_000;
    const childDir = path.join(root, "sess", "subagents", "run-i");
    await fs.mkdir(childDir, { recursive: true });
    // 子账本有终局 turn/end{interrupted}（启动修理合成的形状）→ reconcile 走 finished 分支
    const childLedger = [
      JSON.stringify({ version: 1, id: "run-i", createdAt: t0, cwd: root }),
      JSON.stringify({ type: "turn/start", seq: 1, time: t0 + 1_000, data: { turn: "c1" } }),
      JSON.stringify({
        type: "turn/end",
        seq: 2,
        time: t0 + 4_000,
        data: { turn: "c1", reason: "interrupted" },
      }),
    ].join("\n");
    await fs.writeFile(path.join(childDir, "session.v1.jsonl"), `${childLedger}\n`, "utf8");
    const { harness, events } = mountHost({
      seedEvents: [startEvent("agent-i", "run-i", "call-i", 1, t0)],
    });
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const service = cx.get("subagents");
    await service.reconcile();
    const row = service.list()[0];
    expect(row?.status).toBe("interrupted");
    expect(row?.stoppedBy).toBe("system"); // 活体实锚：漏写时行 undefined，回放后才「自己好」
    const settled = events.find((event) => event.type === "subagent/settled");
    expect(settled?.data).toMatchObject({ status: "interrupted", stoppedBy: "system" });
    await harness.dispose();
  });

  it("⑤list 不再携带 report/truncated（面板轮询瘦身）：error 等其余字段照常", async () => {
    const t0 = 1_700_000_000_000;
    const { harness } = mountHost({
      seedEvents: [
        startEvent("agent-1", "run-1", "call-1", 1, t0),
        {
          type: "subagent/settled",
          seq: 2,
          time: t0 + 1_000,
          data: {
            turn: "t1",
            step: 1,
            settleId: "run-1#1",
            name: "agent-1",
            childSessionId: "run-1",
            runId: "run-1",
            agent: "explore",
            callId: "call-1",
            status: "error",
            error: "boom",
            report: "长报告",
            truncated: true,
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
    const row = service.list()[0];
    expect(row?.status).toBe("error");
    expect(row?.error).toBe("boom");
    expect(row?.report).toBeUndefined();
    expect(row?.truncated).toBeUndefined();
    await harness.dispose();
  });
});
