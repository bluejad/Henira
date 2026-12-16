// plugin-goal 集成单测（goal.md §10 判据 2-8）：生命周期 / 鉴权矩阵 / 预算熔断 / armed×
// turn/end / 重启不复活（含队列清残留）/ 过期条目自查 / session/appended 轮折算实时性。

import { createHarness, type ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type GoalService,
  type LoopService,
  type PromptOptions,
  type QueuedPrompt,
  type SessionEvent,
  type SessionEventInput,
  type SessionService,
  type ToolDefinition,
  type ToolResult,
} from "@henira/protocol";
import { describe, expect, it, vi } from "vitest";
import { type GoalPluginOptions, goalPlugin } from "./index.js";

interface Fixture {
  ctx: ReturnType<typeof asHeniraContext>;
  appended: SessionEvent[];
  sends: Array<{ prompt: string; opts: Record<string, unknown> }>;
  queue: QueuedPrompt[];
  tools: Map<string, ToolDefinition>;
  busy: { value: boolean };
  paused: { value: boolean };
  calls: { cancels: number; resumes: number; interrupts: number };
  loop: LoopService;
  service: GoalService;
}

async function mount(opts?: {
  goalOpts?: GoalPluginOptions;
  settings?: Record<string, unknown>;
  seed?: Array<{ type: string; data: unknown; ignorable?: boolean }>;
  queue?: QueuedPrompt[];
  /** append 人为延迟（毫秒）——并发竞态测试用：拉出 CAS 校验与落账之间的交错窗口 */
  appendDelayMs?: number;
}): Promise<Fixture> {
  const appended: SessionEvent[] = (opts?.seed ?? []).map((item, index) => ({
    type: item.type,
    data: item.data,
    ...(item.ignorable !== undefined ? { ignorable: item.ignorable } : {}),
    seq: index + 1,
    time: 0,
  })) as SessionEvent[];
  const queue = [...(opts?.queue ?? [])];
  const sends: Array<{ prompt: string; opts: Record<string, unknown> }> = [];
  const removed: string[] = [];
  const busy = { value: false };
  const paused = { value: false };
  const calls = { cancels: 0, resumes: 0, interrupts: 0 };

  const fakeSession = {
    append: async (input: SessionEventInput) => {
      if ((opts?.appendDelayMs ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, opts?.appendDelayMs));
      }
      const event = {
        type: input.type,
        data: input.data,
        ignorable: input.ignorable,
        seq: appended.length + 1,
        time: 0,
      } as SessionEvent;
      appended.push(event);
      return event;
    },
    events: () => appended,
  } as unknown as SessionService;

  const fakeLoop = {
    send: async (prompt: string, sendOpts?: Record<string, unknown>) => {
      sends.push({ prompt, opts: sendOpts ?? {} });
      const entry: QueuedPrompt = {
        id: `q${sends.length}`,
        kind: sendOpts?.["source"] === "goal-round" ? "goal-round" : "prompt",
        text: prompt,
        steer: false,
        ...(sendOpts as Record<string, never> | undefined),
      };
      // 忙/冻结才真入队（真实 loop 闲时 send 直接开新回合、不占队列——pending 空
      // 才是闲态判据，驱动器投轮幂等依赖它）
      if (busy.value || paused.value) queue.push(entry);
      return entry;
    },
    pending: () => queue.map((e) => ({ ...e })),
    remove: async (id: string) => {
      const index = queue.findIndex((e) => e.id === id);
      if (index < 0) return false;
      queue.splice(index, 1);
      return true;
    },
    isBusy: () => busy.value,
    paused: () => paused.value,
    parked: () => false,
    steer: async () => false,
    promote: async () => false,
    enqueueCompact: async () => {
      throw new Error("not implemented");
    },
    enqueueNotice: async () => {
      throw new Error("not implemented");
    },
    registerCompactWorker: () => {},
    interrupt: async () => {
      calls.interrupts += 1;
    },
    cancelCurrentTurn: async () => {
      calls.cancels += 1;
      busy.value = false; // 真实语义：等链收尾后才 resolve（在跑回合已中止）
    },
    resume: async () => {
      calls.resumes += 1;
      return false;
    },
    contextUsage: () => undefined,
    restoreContext: async () => {},
  } as unknown as LoopService;

  const fakeConfig = { get: async <T>() => opts?.settings as T };
  const tools = new Map<string, ToolDefinition>();
  const fakeTools = {
    register: (def: ToolDefinition) => {
      tools.set(def.name, def);
      return () => {};
    },
  };

  const harness = createHarness()
    .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
    .use({ name: "tools", start: () => fakeTools } as ServiceDefinition)
    .use({ name: "config", start: () => fakeConfig } as ServiceDefinition)
    .use({ name: "loop", start: () => fakeLoop } as ServiceDefinition)
    .use(goalPlugin(opts?.goalOpts));
  await harness.start();
  const ctx = asHeniraContext(harness.context);
  // session/appended 广播（真实 sessionPlugin 壳层行为——goal 的轮折算实时性依赖它）
  const originalAppend = fakeSession.append.bind(fakeSession);
  (fakeSession as unknown as { append: typeof fakeSession.append }).append = async (
    input: SessionEventInput,
  ) => {
    const event = await originalAppend(input);
    ctx.events.emit("session/appended", { event });
    return event;
  };
  return {
    ctx,
    appended,
    sends,
    queue,
    tools,
    busy,
    paused,
    calls,
    loop: fakeLoop,
    service: (await ctx.get("goal")) as GoalService,
  };
}

const FAKE_TOOL_CTX = {
  cwd: ".",
  signal: new AbortController().signal,
  requestPermission: async () => ({ decision: "allowed-once" }),
  config: { get: async <T>() => undefined as T },
} as never;

/** 人类回合开场（回合内出现 source=send 的 user/message 才是人类回合——goal.md §7；
 *  busy 置真 = 回合在跑，真实 loop 语义；user/message → turn/start 落账序照 loop） */
async function beginHumanTurn(fixture: Fixture, turn = "t-h1"): Promise<void> {
  const session = fixture.ctx.get("session");
  await session.append({
    type: "user/message",
    data: { turn, step: 0, content: "帮我把 X 迁移完", source: "send" },
  });
  await session.append({ type: "turn/start", data: { turn } });
  fixture.ctx.events.emit("turn/start", { turn });
  fixture.busy.value = true;
}

/** 回合收尾（busy 释放——loop 链死后才发 loop/idle 的真实顺序；turn/end 落账照 loop。
 *  await 落账：真实 loop 里 turn/end 结算完成后才可能链死广播，在飞守卫据此查账本） */
async function endTurn(
  fixture: Fixture,
  turn: string,
  reason: "completed" | "max-tokens" | "aborted" = "completed",
): Promise<void> {
  const cause = reason === "aborted" ? { cause: "user" } : {};
  const session = fixture.ctx.get("session");
  await session.append({ type: "turn/end", data: { turn, reason, ...cause } });
  fixture.ctx.events.emit("turn/end", { turn, reason, ...cause });
  fixture.busy.value = false;
}

/** goal-round 回合开场（自动轮进场） */
async function beginGoalRound(
  fixture: Fixture,
  goalId: string,
  round: number,
  turn = `t-g${round}`,
): Promise<void> {
  const session = fixture.ctx.get("session");
  await session.append({
    type: "user/message",
    data: {
      turn,
      step: 0,
      content: `<goal_round> round ${round}`,
      source: "goal-round",
      goalId,
      round,
    },
  });
  await session.append({ type: "turn/start", data: { turn } });
  fixture.ctx.events.emit("turn/start", { turn });
  fixture.busy.value = true;
}

async function call(
  fixture: Fixture,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const tool = fixture.tools.get(name);
  if (tool === undefined) throw new Error(`tool ${name} not registered`);
  return tool.execute(args, FAKE_TOOL_CTX) as Promise<ToolResult>;
}

const GOAL_SEED = {
  type: "goal/change",
  ignorable: true,
  data: {
    op: "create",
    goal: { goalId: "g-1", revision: 1, phase: "active", text: "迁移", maxRounds: 3 },
    roundsStarted: 0,
    createdAt: 1,
    updatedAt: 1,
    by: "user",
  },
};

describe("plugin-goal 生命周期（goal.md §10 判据 1）", () => {
  it("人类回合 create → active+armed（落账 op=create、广播 activation=armed）", async () => {
    const fixture = await mount();
    const banners: Array<Record<string, unknown> | null> = [];
    fixture.ctx.events.on("goal/changed", (payload: unknown) => {
      banners.push((payload as { goal?: unknown }).goal as Record<string, unknown> | null);
    });
    await beginHumanTurn(fixture);
    const result = await call(fixture, "create_goal", { objective: "把 X 迁移完" });
    expect(result.isError).toBeFalsy();
    const view = fixture.service.get();
    expect(view?.phase).toBe("active");
    expect(view?.activation).toBe("armed");
    // 落账：goal/change op=create（ignorable: true）
    const change = fixture.appended.find((e) => e.type === "goal/change");
    expect(change?.ignorable).toBe(true);
    expect((change?.data as { op?: string }).op).toBe("create");
    // 广播：banner 含 activation（armed）——宿主桥的 SessionState.goal 数据源
    const armed = banners.find((b) => b !== null && b["activation"] === "armed");
    expect(armed).toBeDefined();
  });

  it("create → idle 投轮 round1 → 轮进场折算 → complete 终局", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "把 X 迁移完" });
    expect(created.isError).toBeFalsy();
    const view = fixture.service.get();
    expect(view?.phase).toBe("active");
    expect(view?.activation).toBe("armed");
    // 回合收尾（链死）→ 全闲边沿投轮；create 时回合在跑（busy）不得提前投轮
    expect(fixture.sends.length).toBe(0);
    await endTurn(fixture, "t-h1");
    fixture.ctx.events.emit("loop/idle", {});
    await vi.waitFor(() => expect(fixture.sends.length).toBe(1));
    const send = fixture.sends[0];
    expect(send.opts["source"]).toBe("goal-round");
    expect(send.opts["goalId"]).toBe(view?.goalId);
    expect(send.opts["round"]).toBe(1);
    expect(send.opts["goalRevision"]).toBe(1);
    expect(send.prompt).toContain("<goal_round>");
    expect(send.prompt).toContain("把 X 迁移完");
    // 轮进场（loop 冲刷落账）→ session/appended 折算 rounds=1
    const goalId = (created.content ? JSON.parse(created.content).goal.id : view?.goalId) as string;
    await beginGoalRound(fixture, goalId, 1);
    expect(fixture.service.get()?.roundsStarted).toBe(1);
    // goal-round 回合内宣示完成
    const done = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 1,
      action: "complete",
    });
    expect(done.isError).toBeFalsy();
    const doneValue = JSON.parse(done.content) as { goal: { phase: string }; activation: string };
    expect(doneValue.goal.phase).toBe("complete");
    expect(doneValue.activation).toBe("disarmed");
    const change = fixture.appended.find((e) => e.type === "goal/change");
    expect(change).toBeDefined();
  });
});

describe("plugin-goal 鉴权矩阵（goal.md §10 判据 4）", () => {
  it("非人类回合 create 拒；人类回合内插话（steer）也算人类", async () => {
    const fixture = await mount();
    const rejected = await call(fixture, "create_goal", { objective: "无回合立目标" });
    expect(rejected.isError).toBe(true);
    expect(rejected.content).toContain("direct human turn");
    await beginHumanTurn(fixture);
    const ok = await call(fixture, "create_goal", { objective: "人类回合立目标" });
    expect(ok.isError).toBeFalsy();
  });

  it("模型 resume paused 拒（人类的 pause 模型不可 undo）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    const goalId = (JSON.parse(created.content) as { goal: { id: string } }).goal.id;
    await call(fixture, "update_goal", { goal_id: goalId, revision: 1, action: "pause" });
    const resumed = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 2,
      action: "resume",
    });
    expect(resumed.isError).toBe(true);
    expect(resumed.content).toContain("cannot resume a paused goal");
  });

  it("blocked 轮数下闸：goal-round 内折算轮数 < 阈值拒；reason 缺失拒", async () => {
    const fixture = await mount({ settings: { blockedThreshold: 3 } });
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    const goalId = (JSON.parse(created.content) as { goal: { id: string } }).goal.id;
    const noReason = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 1,
      action: "blocked",
    });
    expect(noReason.isError).toBe(true);
    expect(noReason.content).toContain("blocked_reason is required");
    await beginGoalRound(fixture, goalId, 1);
    const underThreshold = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 1,
      action: "blocked",
      blocked_reason: "依赖服务不可用",
    });
    expect(underThreshold.isError).toBe(true);
    expect(underThreshold.content).toContain("at least 3 consecutive goal rounds");
  });

  it("过期 CAS ref 拒（stale revision）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    const goalId = (JSON.parse(created.content) as { goal: { id: string } }).goal.id;
    await call(fixture, "update_goal", { goal_id: goalId, revision: 1, action: "pause" });
    const stale = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 1,
      action: "resume",
    });
    expect(stale.isError).toBe(true);
    expect(stale.content).toContain("stale goal ref");
  });
});

describe("plugin-goal 预算熔断（goal.md §10 判据 2）", () => {
  it("预算耗尽 idle 自动 block{round-limit}；resume 闸拦；edit 上调后 resume 成功", async () => {
    const fixture = await mount({ settings: { maxRounds: 1 } });
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    const goalId = (JSON.parse(created.content) as { goal: { id: string } }).goal.id;
    await beginGoalRound(fixture, goalId, 1);
    expect(fixture.service.get()?.roundsStarted).toBe(1);
    await endTurn(fixture, "t-g1");
    fixture.ctx.events.emit("loop/idle", {});
    await vi.waitFor(() => {
      const blocked = fixture.appended.filter((e) => e.type === "goal/change");
      expect(blocked.some((e) => (e.data as { op?: string }).op === "block")).toBe(true);
    });
    expect(fixture.sends.length).toBe(0); // 不投轮
    const blockData = fixture.appended
      .filter((e) => e.type === "goal/change")
      .map((e) => e.data as { op: string; goal?: { blockedReason?: { code: string } } })
      .find((d) => d.op === "block");
    expect(blockData?.goal?.blockedReason?.code).toBe("round-limit");
    // resume 被预算闸拦（人类回合内）
    await beginHumanTurn(fixture, "t-h2");
    const resumed = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 2,
      action: "resume",
    });
    expect(resumed.isError).toBe(true);
    expect(resumed.content).toContain("raise maxRounds via edit");
    // edit 上调 → resume 成功 + armed
    const edited = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 2,
      action: "edit",
      max_goal_rounds: 5,
    });
    expect(edited.isError).toBeFalsy();
    const resumed2 = await call(fixture, "update_goal", {
      goal_id: goalId,
      revision: 3,
      action: "resume",
    });
    expect(resumed2.isError).toBeFalsy();
    expect(fixture.service.get()?.activation).toBe("armed");
  });
});

describe("plugin-goal armed × turn/end（goal.md §3 表）", () => {
  it("max-tokens / aborted 收尾 disarm；completed 保持", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    expect(fixture.service.get()?.activation).toBe("armed");
    fixture.ctx.events.emit("turn/end", { turn: "t-h1", reason: "completed" });
    expect(fixture.service.get()?.activation).toBe("armed");
    fixture.ctx.events.emit("turn/end", { turn: "t-h1", reason: "max-tokens" });
    expect(fixture.service.get()?.activation).toBe("disarmed");
    fixture.ctx.events.emit("turn/start", { turn: "t-h2" });
    // 重新点火（人类 resume）后再遇 aborted → disarm
    const goalId = fixture.service.get()?.goalId as string;
    const revision = fixture.service.get()?.revision as number;
    await beginHumanTurn(fixture, "t-h2");
    await call(fixture, "update_goal", { goal_id: goalId, revision, action: "resume" });
    expect(fixture.service.get()?.activation).toBe("armed");
    fixture.ctx.events.emit("turn/end", { turn: "t-h2", reason: "aborted", cause: "user" });
    expect(fixture.service.get()?.activation).toBe("disarmed");
  });
});

describe("plugin-goal 重启不复活（goal.md §10 判据 5）", () => {
  it("重放复原 durable 相位、armed 恒 disarmed、队列残留 goal-round 清除", async () => {
    const fixture = await mount({
      seed: [GOAL_SEED],
      queue: [
        {
          id: "q-stale",
          kind: "goal-round",
          text: "<goal_round>…",
          steer: false,
          source: "goal-round",
          goalId: "g-1",
          round: 1,
          goalRevision: 1,
        },
      ],
    });
    const view = fixture.service.get();
    expect(view?.phase).toBe("active");
    expect(view?.roundsStarted).toBe(0);
    expect(view?.activation).toBe("disarmed"); // armed 不落账——重启恒失
    expect(fixture.queue.length).toBe(0); // 残留自动轮意图作废
  });

  it("fold 损坏账本：get() undefined、变更全家拒（fail-closed）", async () => {
    const fixture = await mount({
      seed: [
        GOAL_SEED,
        {
          type: "goal/change",
          ignorable: true,
          data: {
            op: "pause",
            goal: { goalId: "g-1", revision: 3, phase: "paused", text: "迁移", maxRounds: 3 },
            roundsStarted: 0,
            createdAt: 1,
            updatedAt: 2,
            by: "user",
          },
        },
      ],
    });
    expect(fixture.service.get()).toBeUndefined(); // revision 跳 2 → 3 非法，fold 停驻
    await beginHumanTurn(fixture);
    const rejected = await call(fixture, "create_goal", { objective: "损坏后拒绝" });
    expect(rejected.isError).toBe(true);
  });
});

// M-9（2026-12-14 评审批挂账）：fold 损坏不再与「无目标」不可分——broken() 给原因、
// goal/changed 广播占位、goal/reset 重建解除停驻（append-only）。
describe("fold 损坏可见化与重建（评审批 M-9）", () => {
  const BROKEN_SEED = [
    GOAL_SEED,
    {
      type: "goal/change",
      ignorable: true,
      data: {
        op: "pause",
        goal: { goalId: "g-1", revision: 3, phase: "paused", text: "迁移", maxRounds: 3 },
        roundsStarted: 0,
        createdAt: 1,
        updatedAt: 2,
        by: "user",
      },
    },
  ];

  it("重放损坏 → broken() 有原因、get() 仍 undefined；reset 落 goal/reset → 解除停驻可再 create；重启重放同一账本仍健康", async () => {
    const fixture = await mount({ seed: BROKEN_SEED });
    expect(fixture.service.get()).toBeUndefined();
    expect(fixture.service.broken()).toContain("goal replay failed at seq 2");
    const banners: unknown[] = [];
    fixture.ctx.events.on("goal/changed", (payload: unknown) => {
      banners.push((payload as { goal?: unknown }).goal);
    });
    await fixture.service.reset("user");
    expect(fixture.service.broken()).toBeNull();
    expect(fixture.service.get()).toBeUndefined();
    expect(banners.at(-1)).toBeNull();
    const resetEvent = fixture.appended.find((event) => event.type === "goal/reset");
    expect(resetEvent?.ignorable).toBe(true);
    expect(resetEvent?.data).toMatchObject({ by: "user" });
    // 重建后可再立目标（人类回合）
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "重建后的目标" });
    expect(created.isError).toBeFalsy();
    expect(fixture.service.get()?.text).toBe("重建后的目标");
    // 重启重放（同一账本含损坏 + goal/reset + 新 create）：不再损坏
    const restarted = await mount({
      seed: fixture.appended.map((event) => ({
        type: event.type,
        data: event.data,
        ignorable: event.ignorable,
      })),
    });
    expect(restarted.service.broken()).toBeNull();
    expect(restarted.service.get()?.text).toBe("重建后的目标");
  });

  it("live 错序轮 → goal/changed 广播 { broken } 占位（不是 null = 无目标）", async () => {
    const fixture = await mount();
    const banners: unknown[] = [];
    fixture.ctx.events.on("goal/changed", (payload: unknown) => {
      banners.push((payload as { goal?: unknown }).goal);
    });
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    expect(created.isError).toBeFalsy();
    const goalId = fixture.service.get()?.goalId as string;
    await fixture.ctx.get("session").append({
      type: "user/message",
      data: {
        turn: "t-h1",
        step: 0,
        content: "<goal_round> round 2",
        source: "goal-round",
        goalId,
        round: 2, // roundsStarted=0 → 不是下一轮 → corrupt
      },
    });
    expect(fixture.service.get()).toBeUndefined();
    expect(fixture.service.broken()).toContain("out of order");
    expect(banners.at(-1)).toEqual({ broken: expect.stringContaining("out of order") });
  });

  it("reset 仅损坏态允许：健康目标 → GOAL_INVALID_TRANSITION", async () => {
    const fixture = await mount({ seed: [GOAL_SEED] });
    expect(fixture.service.broken()).toBeNull();
    await expect(fixture.service.reset("user")).rejects.toMatchObject({
      code: "GOAL_INVALID_TRANSITION",
    });
  });
});

describe("plugin-goal 过期条目自查（goal.md §10 判据 7）", () => {
  it("queue/changed → revision 过期 / 目标换代 / 轮序错位被 remove（相位非 active 由 v2.1 pause 用例覆盖）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    const created = await call(fixture, "create_goal", { objective: "迁移" });
    const goalId = (JSON.parse(created.content) as { goal: { id: string } }).goal.id;
    // 手动塞四条：过期 revision、合法、别的目标残留、轮序错位（round 应为 roundsStarted+1=1）
    fixture.queue.push(
      {
        id: "q-old",
        kind: "goal-round",
        text: "old",
        steer: false,
        source: "goal-round",
        goalId,
        round: 1,
        goalRevision: 99,
      },
      {
        id: "q-ok",
        kind: "goal-round",
        text: "ok",
        steer: false,
        source: "goal-round",
        goalId,
        round: 1,
        goalRevision: 1,
      },
      {
        id: "q-other",
        kind: "goal-round",
        text: "other",
        steer: false,
        source: "goal-round",
        goalId: "g-dead",
        round: 1,
        goalRevision: 1,
      },
      {
        id: "q-wrong-round",
        kind: "goal-round",
        text: "wrong round",
        steer: false,
        source: "goal-round",
        goalId,
        round: 2,
        goalRevision: 1,
      },
    );
    fixture.ctx.events.emit("queue/changed", { queue: fixture.queue.map((e) => ({ ...e })) });
    await vi.waitFor(() => expect(fixture.queue.length).toBe(1));
    expect(fixture.queue[0]?.id).toBe("q-ok");
  });
});

describe("plugin-goal 投轮档位快照（promptOptions 注入）", () => {
  it("投轮随行模型/思考/权限快照（宿主注入，subagent 同款）", async () => {
    const snapshot: PromptOptions = { modelId: "opencode-go/glm-5.3", permissionMode: "full" };
    const fixture = await mount({ goalOpts: { promptOptions: async () => snapshot } });
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    await endTurn(fixture, "t-h1");
    fixture.ctx.events.emit("loop/idle", {});
    await vi.waitFor(() => expect(fixture.sends.length).toBe(1));
    expect(fixture.sends[0]?.opts["modelId"]).toBe("opencode-go/glm-5.3");
    expect(fixture.sends[0]?.opts["permissionMode"]).toBe("full");
  });
});

describe("plugin-goal 并发纪律（评审批 C-1 / I-5 / M-4）", () => {
  it("C-1：并发双 pause 一成一败（GOAL_STALE_REVISION），账本单条 pause、fold 不损坏", async () => {
    // append 延迟拉出 CAS 校验与落账之间的交错窗口——无串行链时两路都通过 CAS，
    // 第二个 revision N+1 事件置 foldBroken（永久停驻）；串行链下第二路重读 CAS 被拒
    const fixture = await mount({ appendDelayMs: 15 });
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    const ref = { goalId: view?.goalId ?? "", revision: view?.revision ?? 0 };
    await endTurn(fixture, "t-h1");
    const [a, b] = await Promise.allSettled([
      fixture.service.pause(ref, "user"),
      fixture.service.pause(ref, "user"),
    ]);
    const fulfilled = a.status === "fulfilled" ? a : b;
    const rejected = a.status === "rejected" ? a : b;
    expect(fulfilled.status).toBe("fulfilled");
    expect(rejected.status).toBe("rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      code: "GOAL_STALE_REVISION",
    });
    // 账本恰一条 op=pause（无重复 revision）；fold 未损坏（get 正常、变更可用）
    const pauses = fixture.appended.filter(
      (e) => e.type === "goal/change" && (e.data as { op?: string }).op === "pause",
    );
    expect(pauses.length).toBe(1);
    const after = fixture.service.get();
    expect(after?.phase).toBe("paused");
    expect(after?.revision).toBe(ref.revision + 1);
    // 损坏链路未触发：后续变更照常工作（resume 走通 = foldBroken 未置位）
    await expect(
      fixture.service.resume({ goalId: ref.goalId, revision: ref.revision + 1 }, "user"),
    ).resolves.toBeDefined();
  });

  it("重入闸：promptSnapshot 延迟窗口内连发两个触发只投一轮", async () => {
    const fixture = await mount({
      goalOpts: {
        promptOptions: async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
          return undefined;
        },
      },
    });
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    await endTurn(fixture, "t-h1");
    fixture.ctx.events.emit("loop/idle", {});
    fixture.ctx.events.emit("loop/idle", {}); // 窗口内第二触发——重入闸拦住
    await vi.waitFor(() => expect(fixture.sends.length).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fixture.sends.length).toBe(1);
  });

  it("在飞守卫：goal-round 回合账本未收尾（无 turn/end）时 goal/changed 不重投", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    await endTurn(fixture, "t-h1");
    fixture.ctx.events.emit("loop/idle", {});
    await vi.waitFor(() => expect(fixture.sends.length).toBe(1));
    // 轮进场但收尾信号丢失（无 turn/end、busy 已落）——goal/changed 重触发不得重投
    await beginGoalRound(fixture, view?.goalId ?? "", 1);
    fixture.busy.value = false;
    fixture.ctx.events.emit("goal/changed", {});
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fixture.sends.length).toBe(1);
    // 收尾落账后再触发 → 正常投下一轮
    await endTurn(fixture, "t-g1");
    fixture.ctx.events.emit("goal/changed", {});
    await vi.waitFor(() => expect(fixture.sends.length).toBe(2));
  });

  it("M-4：active+armed 直接 resume 拒绝（GOAL_INVALID_TRANSITION，不白烧 revision）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    const before = fixture.appended.filter((e) => e.type === "goal/change").length;
    await expect(
      fixture.service.resume({ goalId: view?.goalId ?? "", revision: view?.revision ?? 0 }, "user"),
    ).rejects.toMatchObject({ code: "GOAL_INVALID_TRANSITION" });
    expect(fixture.appended.filter((e) => e.type === "goal/change").length).toBe(before);
  });
});

describe("宿主暂停即止轮（v2.1，dsh goal-round-driver pause cancel 对齐）", () => {
  it('宿主 pause（by:"user"）落账后调 cancelCurrentTurn、不调 interrupt；清掉排队 goal-round、普通待办保留；失败/重复 pause 不再中止', async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    if (view === undefined) throw new Error("goal not created");
    await endTurn(fixture, "t-h1");
    fixture.ctx.events.emit("loop/idle", {});
    await vi.waitFor(() => expect(fixture.sends.length).toBe(1));
    await beginGoalRound(fixture, view.goalId, 1);
    // 入队里混一条过期 goal-round 与一条普通用户待办：pause 只清前者，后者保留
    fixture.queue.push(
      {
        id: "q-stale-goal",
        kind: "goal-round",
        text: "<goal_round> stale",
        steer: false,
        source: "goal-round",
        goalId: view.goalId,
        round: 2,
        goalRevision: view.revision,
      },
      { id: "q-user-keep", kind: "prompt", text: "用户待办", steer: false },
    );
    const paused = await fixture.service.pause(
      { goalId: view.goalId, revision: view.revision },
      "user",
    );
    expect(paused).toMatchObject({ phase: "paused", activation: "disarmed" });
    expect(fixture.calls.cancels).toBe(1);
    expect(fixture.calls.interrupts).toBe(0); // 新缝，不是用户停止钮（interrupt 会冻队列）
    expect(fixture.queue.map((e) => e.id)).toEqual(["q-user-keep"]); // 过期自动轮清掉、普通待办留住

    // 已经 paused：再 pause 被 CAS/迁移拒，不重复中止
    await expect(
      fixture.service.pause({ goalId: view.goalId, revision: paused.revision }, "user"),
    ).rejects.toMatchObject({ code: "GOAL_INVALID_TRANSITION" });
    expect(fixture.calls.cancels).toBe(1);

    // 人类 resume 发现待办：一并调 loop.resume() 唤醒（dsh 的 resume 即 wake）
    const resumed = await fixture.service.resume(
      { goalId: view.goalId, revision: paused.revision },
      "user",
    );
    expect(resumed.phase).toBe("active");
    expect(fixture.calls.resumes).toBe(1);
  });

  it("模型自己在回合内 update_goal action=pause 不中止当前回合（by:'model'）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    if (view === undefined) throw new Error("goal not created");
    const result = await call(fixture, "update_goal", {
      goal_id: view.goalId,
      revision: view.revision,
      action: "pause",
    });
    expect(result.isError).toBeFalsy();
    expect(fixture.service.get()).toMatchObject({ phase: "paused", activation: "disarmed" });
    expect(fixture.calls.cancels).toBe(0);
    expect(fixture.calls.interrupts).toBe(0);
  });

  it("goal/changed 也触发过期 goal-round 自查（双触发，补齐 goal.md §4 原口径）", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    if (view === undefined) throw new Error("goal not created");
    fixture.queue.push({
      id: "q-old-revision",
      kind: "goal-round",
      text: "<goal_round> old",
      steer: false,
      source: "goal-round",
      goalId: view.goalId,
      round: 1,
      goalRevision: view.revision,
    });
    // 只发 goal/changed（不发 queue/changed）：revision 变更后该条应被清
    await fixture.service.edit(
      { goalId: view.goalId, revision: view.revision },
      { text: "迁移（改）" },
      "user",
    );
    await vi.waitFor(() =>
      expect(fixture.queue.some((e) => e.id === "q-old-revision")).toBe(false),
    );
  });

  it("评审 P1：pause 等 cancelCurrentTurn 时不占 serialize 链——在跑模型工具（旧 CAS ref）立即 stale 返回、并发 resume 可完成，不互锁", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    if (view === undefined) throw new Error("goal not created");
    let releaseCancel!: () => void;
    let markCancelStarted!: () => void;
    const cancelStarted = new Promise<void>((resolve) => {
      markCancelStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCancel = resolve;
    });
    fixture.loop.cancelCurrentTurn = async () => {
      markCancelStarted();
      await gate;
    };
    type Settled =
      | { kind: "ok"; value?: unknown }
      | { kind: "error"; err: unknown }
      | { kind: "timeout" };
    const timeout = (): Promise<Settled> =>
      new Promise<Settled>((resolve) => {
        setTimeout(() => resolve({ kind: "timeout" }), 300);
      });
    const pausePromise = fixture.service.pause(
      { goalId: view.goalId, revision: view.revision },
      "user",
    );
    try {
      await cancelStarted; // pause 已落账 paused 并进入 cancel 等待（serialize 必须已释放）
      // 模拟在跑模型回合里的 update_goal：旧 CAS ref → 应立刻以 GOAL_STALE_REVISION 返回，而不是被 pause 挡住
      const late = fixture.service.complete(
        { goalId: view.goalId, revision: view.revision },
        "late",
        "model",
      );
      const lateResult: Settled = await Promise.race([
        late.then(
          () => ({ kind: "ok" as const }),
          (err: unknown) => ({ kind: "error" as const, err }),
        ),
        timeout(),
      ]);
      expect(lateResult.kind).not.toBe("timeout");
      expect(lateResult.kind).toBe("error");
      if (lateResult.kind === "error") {
        expect(lateResult.err).toMatchObject({ code: "GOAL_STALE_REVISION" });
      }
      // 并发的 resume 也要能进链（dsh 测试：pause 后立即 resume 不被 pause 收敛挡住）
      const resumed: Settled = await Promise.race([
        fixture.service.resume({ goalId: view.goalId, revision: view.revision + 1 }, "user").then(
          (value) => ({ kind: "ok" as const, value }),
          (err: unknown) => ({ kind: "error" as const, err }),
        ),
        timeout(),
      ]);
      expect(resumed.kind).toBe("ok");
      expect(fixture.service.get()).toMatchObject({ phase: "active", activation: "armed" });
    } finally {
      releaseCancel();
      await pausePromise.catch(() => {});
    }
    // pause 的 cancel 收尾后不得把并发 resume 的结果改回 paused
    expect(fixture.service.get()).toMatchObject({ phase: "active", activation: "armed" });
  });

  it("评审 P1：cancel 收尾期间并发 resume——旧 pause 不把已重新点火的 active+armed 压回，并补唤醒 park 待办", async () => {
    const fixture = await mount();
    await beginHumanTurn(fixture);
    await call(fixture, "create_goal", { objective: "迁移" });
    const view = fixture.service.get();
    if (view === undefined) throw new Error("goal not created");
    fixture.queue.push({ id: "q-wait", kind: "prompt", text: "待办", steer: false });
    let releaseCancel!: () => void;
    let markCancelStarted!: () => void;
    const cancelStarted = new Promise<void>((resolve) => {
      markCancelStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCancel = resolve;
    });
    fixture.loop.cancelCurrentTurn = async () => {
      markCancelStarted();
      await gate;
      fixture.busy.value = false; // 模拟 abort 链收尾完成
    };
    const pausePromise = fixture.service.pause(
      { goalId: view.goalId, revision: view.revision },
      "user",
    );
    try {
      await cancelStarted;
      // cancel 还在等 gate（旧 pause 未收敛）：人类立刻 resume 必须能完成
      await fixture.service.resume({ goalId: view.goalId, revision: view.revision + 1 }, "user");
      expect(fixture.service.get()).toMatchObject({ phase: "active", activation: "armed" });
    } finally {
      releaseCancel();
      await pausePromise;
    }
    // 旧 pause 的 cancel 收尾后：resume 没被回压成 paused；park 的待办被补唤醒
    expect(fixture.service.get()).toMatchObject({ phase: "active", activation: "armed" });
    expect(fixture.calls.resumes).toBeGreaterThanOrEqual(1);
  });
});
