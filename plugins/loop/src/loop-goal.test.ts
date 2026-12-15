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

let sessionSerial = 0;

async function startedLoop(
  script: Parameters<typeof mockLlm>[0],
  opts?: { withGoalSlot?: boolean },
) {
  const mock = mockLlm(script);
  // 每个用例一个独立会话目录：某用例失败没走到 dispose 时锁不连累后续用例（全量负载下 I-2
  // 偶发 waitUntil 超时曾把后面用例全抛 SessionLockedError 的连锁假红）
  sessionSerial += 1;
  const builder = createHarness()
    .use(
      sessionPlugin({
        directory: path.join(root, `sess-goal-${sessionSerial}`),
        cwd: root,
      }),
    )
    .use(toolsPlugin({}))
    .use(llmStub(mock.service))
    .use(approvalStub())
    .use(configStub());
  if (opts?.withGoalSlot === true) {
    // 只做 slot 存在性对照（M-8）：loop 只查 `cx.get("goal")` 可得，不用真 goal 插件
    builder.use({ name: "goal", start: () => ({}) } as never);
  }
  builder.use(loopPlugin());
  await builder.start();
  const ctx = asHeniraContext(builder.context);
  return { harness: builder, loop: ctx.get("loop"), session: ctx.get("session"), mock };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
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
    // goal-round 不可提升（自动续跑轮不是可抢占的人类意图）——走真 service.promote 守卫
    expect(await loop.promote(goalRound.id)).toBe(false);
    // 用户通道不可删 goal-round（守卫）；例外口可删（goal 插件自查/重启清队）
    expect(await loop.remove(goalRound.id)).toBe(false);
    expect(await loop.remove(goalRound.id, { by: "plugin-goal" })).toBe(true);
    expect(await loop.remove(userLine.id)).toBe(true);
    await harness.dispose();
  });

  it("I-2：prompt 条目带 source 入队 → 冲刷时透传为开场 user/message 来源", async () => {
    const { harness, loop, session, mock } = await startedLoop([
      "hang",
      [mockText("drained"), mockFinish("stop")],
    ]);
    void loop.send("长回合");
    await waitUntil(() => loop.isBusy());
    // 等首回合真的发出了模型请求（mock 脚本首条 "hang" 已被消费）再中断——否则在请求前
    // 中断会让脚本游标停在 0，续冲的下一回合拿到 "hang" 永久挂起（全量负载下的偶发超时）
    await waitUntil(() => mock.requests.length > 0);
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

  it("投递纪律（§10 判据 6）：goal-round 与普通 prompt 同一条 FIFO；冻结只入队不解冻，resume 后按队头顺序进场", async () => {
    const { harness, loop, session, mock } = await startedLoop(
      [
        "hang",
        [mockText("自动轮回复"), mockFinish("stop")],
        [mockText("普通回复"), mockFinish("stop")],
        [mockText("冻结自动轮回复"), mockFinish("stop")],
      ],
      { withGoalSlot: true },
    );
    try {
      void loop.send("首回合挂住");
      await waitUntil(() => loop.isBusy());
      await waitUntil(() => mock.requests.length > 0);
      // 忙时两条同队：goal-round 先入、普通 prompt 后入
      await loop.send("<goal_round> round 1", {
        source: "goal-round",
        goalId: "g-fifo",
        round: 1,
        goalRevision: 1,
      });
      await loop.send("普通用户消息");
      await loop.interrupt(); // 当前回合中止 → 队列冻结（两条留守）
      await waitUntil(() => loop.paused());
      // 冻结态再投 goal-round：只入队、绝不起链解冻
      const frozenGoal = await loop.send("<goal_round> frozen", {
        source: "goal-round",
        goalId: "g-fifo",
        round: 2,
        goalRevision: 1,
      });
      expect(loop.paused()).toBe(true);
      expect(loop.isBusy()).toBe(false);
      expect(loop.pending().map((e) => e.id)).toContain(frozenGoal.id);
      expect(loop.pending()).toHaveLength(3);

      expect(await loop.resume()).toBe(true);
      await waitUntil(() => !loop.isBusy() && loop.pending().length === 0);
      const userOrder = session
        .events()
        .filter((e) => e.type === "user/message")
        .map((e) => (e.data as { content?: string }).content);
      // 回合 1（已进场）→ resume 后按队头 FIFO：goal-round → 普通 → 冻结期间入队的 goal-round
      expect(userOrder).toEqual([
        "首回合挂住",
        "<goal_round> round 1",
        "普通用户消息",
        "<goal_round> frozen",
      ]);
    } finally {
      await harness.dispose();
    }
  });
});

// M-8（2026-12-14 评审批挂账）：goal 停用 / 子 harness / 自定义清单（goal 槽缺席）时，
// queue.json 残留的 goal-round 在冲刷时必须被丢弃——不能当普通 prompt 落 user/message 开回合。
describe("M-8 goal 槽缺席冲刷守卫（评审批）", () => {
  async function queueGoalRoundThenResume(
    loop: Awaited<ReturnType<typeof startedLoop>>["loop"],
    mock: Awaited<ReturnType<typeof startedLoop>>["mock"],
  ) {
    void loop.send("首回合");
    await waitUntil(() => loop.isBusy());
    // 等首回合真的发出模型请求（首条 "hang" 已消费）再中断——否则续冲回合会拿到 "hang"
    await waitUntil(() => mock.requests.length > 0);
    const entry = await loop.send("<goal_round> round 1", {
      source: "goal-round",
      goalId: "g-m8",
      round: 1,
      goalRevision: 1,
    });
    expect(entry.kind).toBe("goal-round");
    expect(loop.pending()).toHaveLength(1);
    await loop.interrupt();
    await waitUntil(() => loop.paused());
    expect(await loop.resume()).toBe(true);
    await waitUntil(() => !loop.isBusy() && loop.pending().length === 0);
  }

  it("goal 槽缺席 → 队列残留 goal-round 被丢弃：不落 user/message、不开回合", async () => {
    const { harness, loop, session, mock } = await startedLoop([
      "hang",
      [mockText("不该跑"), mockFinish("stop")], // 若误当普通 prompt 进场会跑到这一档
    ]);
    try {
      await queueGoalRoundThenResume(loop, mock);
      const goalRoundMsgs = session
        .events()
        .filter(
          (event) =>
            event.type === "user/message" &&
            (event.data as { source?: string }).source === "goal-round",
        );
      expect(goalRoundMsgs).toHaveLength(0); // 残留自动轮没进场（没落 user/message）
    } finally {
      await harness.dispose();
    }
  });

  it("正向对照：goal 槽在册 → 同一路径照常进场（source/goalId/round 落账）", async () => {
    const { harness, loop, session, mock } = await startedLoop(
      ["hang", [mockText("goal round"), mockFinish("stop")]],
      { withGoalSlot: true },
    );
    try {
      await queueGoalRoundThenResume(loop, mock);
      const roundEvent = session
        .events()
        .find(
          (event) =>
            event.type === "user/message" &&
            (event.data as { source?: string }).source === "goal-round",
        );
      expect(roundEvent).toBeDefined();
      expect(roundEvent?.data).toMatchObject({
        source: "goal-round",
        goalId: "g-m8",
        round: 1,
      });
    } finally {
      await harness.dispose();
    }
  });
});
