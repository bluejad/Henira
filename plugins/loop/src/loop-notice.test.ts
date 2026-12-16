// notice 条目语义测试（M5 批 1，subagent.md §12.3 / §4.1 #4）：入队幂等 / claim 认领 /
// 装载归一（重启恢复）/ service 层不可删不可提升守卫 / 冻结态合成投递只入队不解冻。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { mockFinish, mockLlm, mockText } from "@henira/llm-mock";
import { sessionPlugin } from "@henira/plugin-session";
import { toolsPlugin } from "@henira/plugin-tools";
import {
  type ApprovalService,
  asHeniraContext,
  type ConfigService,
  type LlmService,
  type LoopEvent,
} from "@henira/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PromptQueue } from "./queue.js";
import { loopPlugin } from "./service.js";

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-loop-notice-"));
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

describe("PromptQueue.notice（M5 批 1）", () => {
  it("enqueueNotice：id=notice:<settleId>、插话身份、同 settleId 幂等", async () => {
    await fs.mkdir(path.join(root, "q1"), { recursive: true });
    const queue = new PromptQueue(path.join(root, "q1"));
    await queue.load();
    const first = await queue.enqueueNotice("report-1", {
      source: "subagent-settled",
      settleId: "run-1#1",
    });
    expect(first.id).toBe("notice:run-1#1");
    expect(first.kind).toBe("notice");
    expect(first.steer).toBe(true);
    const again = await queue.enqueueNotice("report-1", {
      source: "subagent-settled",
      settleId: "run-1#1",
    });
    expect(again.id).toBe(first.id);
    expect(queue.pending).toHaveLength(1);
  });

  it("claimSteers：notice 与普通插话同批进场；compact 不动", async () => {
    await fs.mkdir(path.join(root, "q2"), { recursive: true });
    const queue = new PromptQueue(path.join(root, "q2"));
    await queue.load();
    await queue.enqueueNotice("r", { source: "subagent-settled", settleId: "x#1" });
    await queue.enqueue("user line", true);
    await queue.enqueueCompact();
    const claimed = await queue.claimSteers();
    expect(claimed.map((e) => e.kind).sort()).toEqual(["notice", "prompt"]);
    expect(queue.pending.map((e) => e.kind)).toEqual(["compact"]);
  });

  it("装载归一：notice 条目跨重启保留 kind + source/settleId + PromptOptions", async () => {
    const dir = path.join(root, "q3");
    await fs.mkdir(dir, { recursive: true });
    const queue = new PromptQueue(dir);
    await queue.load();
    await queue.enqueueNotice("r", {
      source: "subagent-settled",
      settleId: "x#2",
      modelId: "mock/m",
      reasoningEffort: "high",
      permissionMode: "ask",
    });
    const reloaded = new PromptQueue(dir);
    await reloaded.load();
    expect(reloaded.pending).toHaveLength(1);
    const entry = reloaded.pending[0];
    expect(entry?.kind).toBe("notice");
    expect(entry?.source).toBe("subagent-settled");
    expect(entry?.settleId).toBe("x#2");
    expect(entry?.modelId).toBe("mock/m");
    expect(entry?.reasoningEffort).toBe("high");
    expect(entry?.permissionMode).toBe("ask");
    expect(entry?.id).toBe("notice:x#2");
  });

  it("notice 项 steer() 拒绝（非 prompt kind）", async () => {
    await fs.mkdir(path.join(root, "q4"), { recursive: true });
    const queue = new PromptQueue(path.join(root, "q4"));
    await queue.load();
    const entry = await queue.enqueueNotice("r", {
      source: "subagent-settled",
      settleId: "x#3",
    });
    expect(await queue.steer(entry.id)).toBe(false);
  });
});

// ── service 层：冻结态合成投递（send(settleId)）只入队不解冻 ───────────────────

const llmStub = (service: LlmService): ServiceDefinition<LlmService> => ({
  name: "llm",
  start: () => service,
});

function approvalStub(): ServiceDefinition<ApprovalService> {
  const service: ApprovalService = {
    requestPermission: async () => ({ decision: "allowed-once" }),
  };
  return { name: "approval", start: () => service };
}

function configStub(): ServiceDefinition<ConfigService> {
  const service: ConfigService = {
    cwd: root,
    model: async () => ({ provider: "mock", model: "mock-1" }),
    credential: async () => "k",
    get: async () => undefined,
    permissionRules: async () => [],
    projectPermissionRules: async () => [],
    addProjectPermissionRule: async () => {},
  };
  return { name: "config", start: () => service };
}

async function startedLoop(script: Parameters<typeof mockLlm>[0]) {
  const mock = mockLlm(script);
  const harness = createHarness()
    .use(sessionPlugin({ directory: path.join(root, "sess-service"), cwd: root }))
    .use(toolsPlugin({}))
    .use(llmStub(mock.service))
    .use(approvalStub())
    .use(configStub())
    .use(loopPlugin());
  await harness.start();
  const ctx = asHeniraContext(harness.context);
  return { harness, ctx, loop: ctx.get("loop"), session: ctx.get("session") };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("waitUntil timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("notice 合成投递（service 层，M5 批 1）", () => {
  it("冻结态只入队不解冻；resume 后按队列消费（source + queueId 进场）", async () => {
    const { harness, loop, session } = await startedLoop([
      "hang", // 回合挂着等 interrupt
      [mockText("after user prompt"), mockFinish("stop")],
      [mockText("notice turn"), mockFinish("stop")],
    ]);
    void loop.send("长回合");
    await waitUntil(() => loop.isBusy());
    // 等到首回合真的发起 LLM 请求（"hang" 已被消费）——否则 interrupt 可能抢在
    // step/start 之前，hang 留到恢复后的回合里造成假挂起
    await waitUntil(() => session.events().some((event) => event.type === "request/header"));
    await loop.send("用户排队的话"); // 入队，让中断后进入冻结
    await loop.interrupt();
    await waitUntil(() => loop.paused());
    expect(loop.isBusy()).toBe(false);

    // 冻结态：合成投递只入队，不解冻
    const notice = await loop.send("<subagent-result />", {
      source: "subagent-settled",
      settleId: "run#1",
    });
    expect(notice.id).toBe("notice:run#1");
    expect(loop.paused()).toBe(true);
    expect(loop.isBusy()).toBe(false);
    // 同 settleId 再投 = 幂等（不重复入队）
    await loop.send("<subagent-result />", { source: "subagent-settled", settleId: "run#1" });
    expect(loop.pending().map((entry) => entry.id)).toEqual([
      expect.stringMatching(/^q/),
      "notice:run#1",
    ]);

    // resume → 逐条消费；notice 进场带 source=subagent-settled + queueId 对账键
    expect(await loop.resume()).toBe(true);
    await waitUntil(() => !loop.isBusy() && loop.pending().length === 0);
    const noticeMessage = session
      .events()
      .find(
        (event) =>
          event.type === "user/message" &&
          (event.data as { source?: unknown }).source === "subagent-settled",
      );
    expect((noticeMessage?.data as { queueId?: unknown } | undefined)?.queueId).toBe(
      "notice:run#1",
    );
    await harness.dispose();
  });
});

describe("run() abort 转发监听的生命周期（清单 #7）", () => {
  it("生成器提前弃用 → finally 摘除监听（无泄漏）", async () => {
    const { harness, loop } = await startedLoop([[mockText("hello"), mockFinish("stop")]]);
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
    const gen = loop.run("hello", controller.signal) as AsyncGenerator<LoopEvent>;
    await gen.next(); // 取首个事件（监听已注册）
    expect(addSpy).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    await gen.return(undefined); // 提前弃用 → run 的 finally 收尾
    expect(removeSpy).toHaveBeenCalledWith("abort", addSpy.mock.calls[0]?.[1]);
    await harness.dispose();
  });
});
