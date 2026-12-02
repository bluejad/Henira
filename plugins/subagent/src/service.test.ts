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
  settings?: { maxActive?: number; maxQueued?: number };
}

function mountHost(opts: HostOptions = {}) {
  interface Event {
    type: string;
    data: Record<string, unknown>;
    seq: number;
    time: number;
  }
  const events: Event[] = [];
  const sent: Array<{ text: string; settleId?: string }> = [];
  const notices: Array<{ text: string; settleId?: string }> = [];
  const pending: Array<{ id: string; kind: string; steer?: boolean }> = [];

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
        let release!: () => void;
        const settled = new Promise<void>((resolve) => {
          release = resolve;
        });
        let interrupted: string | undefined;
        const handle: ChildAgentHandle = {
          sessionId: input.runId,
          directory: path.join(root, "children", input.runId),
          run: async (): Promise<ChildSettlement> => {
            await settled;
            return {
              status:
                interrupted !== undefined && interrupted !== "system" ? "cancelled" : "interrupted",
              ...(interrupted !== undefined
                ? { stoppedBy: interrupted as "user" | "model" | "system" }
                : {}),
              report: "",
              usage: { inputTokens: 0, outputTokens: 0 },
              toolUseCount: 0,
              durationMs: 0,
            };
          },
          send: async () => {},
          interrupt: async (reason) => {
            interrupted = reason;
            release();
          },
          activity: () => ({ lastProgressAt: Date.now(), runningTools: [] }),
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
        promptOptions: async (): Promise<SubagentSnapshot> => ({}),
        warn: () => {},
      }),
    );
  return { harness, events, sent, notices, pending };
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
});
