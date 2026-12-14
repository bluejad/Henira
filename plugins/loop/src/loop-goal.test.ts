// goal-round 队列语义测试（goal 批 + 评审批 I-1/I-2）：service 层不可删守卫（例外口
// by:"plugin-goal"）+ prompt 条目 source 透传冲刷（v3 契约，interfaces loop 段）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { mockFinish, mockLlm, mockText } from "@henira/llm-mock";
import { sessionPlugin } from "@henira/plugin-session";
import { toolsPlugin } from "@henira/plugin-tools";
import { asHeniraContext, type LlmService } from "@henira/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loopPlugin } from "./service.js";

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-loop-goal-"));
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const llmStub = (service: LlmService): ServiceDefinition<LlmService> => ({
  name: "llm",
  start: () => service,
});

function approvalStub(): ServiceDefinition {
  return {
    name: "approval",
    start: () => ({ requestPermission: async () => ({ decision: "allowed-once" }) }),
  } as never;
}

function configStub(): ServiceDefinition {
  return {
    name: "config",
    start: () => ({
      cwd: root,
      model: () => ({ provider: "mock", model: "mock-1" }),
      credential: async () => "k",
      get: () => undefined,
      permissionRules: async () => [],
    }),
  } as never;
}

async function startedLoop(script: Parameters<typeof mockLlm>[0]) {
  const mock = mockLlm(script);
  const harness = createHarness()
    .use(sessionPlugin({ directory: path.join(root, "sess-goal"), cwd: root }))
    .use(toolsPlugin({}))
    .use(llmStub(mock.service))
    .use(approvalStub())
    .use(configStub())
    .use(loopPlugin());
  await harness.start();
  const ctx = asHeniraContext(harness.context);
  return { harness, loop: ctx.get("loop"), session: ctx.get("session") };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("waitUntil timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("goal-round 队列语义（评审批 I-1 / I-2）", () => {
  it("I-1：goal-round 不可删（remove false）；例外口 by:plugin-goal 放行；普通条目照删", async () => {
    const { harness, loop } = await startedLoop([
      "hang", // 首回合挂着——后续 send 全部入队
      [mockText("done"), mockFinish("stop")],
      [mockText("done"), mockFinish("stop")],
    ]);
    void loop.send("长回合");
    await waitUntil(() => loop.isBusy());
    const goalRound = await loop.send("<goal_round> round 1", {
      source: "goal-round",
      goalId: "g-t",
      round: 1,
      goalRevision: 1,
    });
    const userLine = await loop.send("用户的话");
    expect(goalRound.kind).toBe("goal-round");
    // 用户通道不可删 goal-round（守卫）；例外口可删（goal 插件自查/重启清队）
    expect(await loop.remove(goalRound.id)).toBe(false);
    expect(await loop.remove(goalRound.id, { by: "plugin-goal" })).toBe(true);
    expect(await loop.remove(userLine.id)).toBe(true);
    await harness.dispose();
  });

  it("I-2：prompt 条目带 source 入队 → 冲刷时透传为开场 user/message 来源", async () => {
    const { harness, loop, session } = await startedLoop([
      "hang",
      [mockText("drained"), mockFinish("stop")],
    ]);
    void loop.send("长回合");
    await waitUntil(() => loop.isBusy());
    await loop.send("带来源的插话", { source: "custom-src" });
    expect(loop.pending()).toHaveLength(1);
    await loop.interrupt(); // 停当前回合 → 队列进冻结（留守），resume 恢复冲刷
    await waitUntil(() => loop.paused());
    expect(await loop.resume()).toBe(true);
    await waitUntil(() => !loop.isBusy() && loop.pending().length === 0);
    const row = session
      .events()
      .find(
        (event) =>
          event.type === "user/message" &&
          (event.data as { content?: unknown }).content === "带来源的插话",
      );
    expect((row?.data as { source?: string } | undefined)?.source).toBe("custom-src");
    await harness.dispose();
  });
});
