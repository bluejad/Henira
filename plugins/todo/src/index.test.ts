// plugin-todo 单测（D-099 / todo.md §4-§7）：校验矩阵、全量重写落账（ignorable）、
// 一条主线覆盖、催更 cadence（间隔可配）、新回合重注入权威态、回合打断不自动收口。

import { createHarness, type ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type SessionEvent,
  type SessionEventInput,
  type SessionService,
  type ToolDefinition,
  type ToolResult,
} from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { todoPlugin } from "./index.js";

interface Fixture {
  ctx: ReturnType<typeof asHeniraContext>;
  appended: SessionEvent[];
  tool: ToolDefinition;
}

async function mount(
  pluginOptions?: Parameters<typeof todoPlugin>[0],
  seedTodos?: SessionEvent[],
  settings?: Record<string, unknown>,
  withTurn = true,
  prior?: ServiceDefinition,
): Promise<Fixture> {
  const appended: SessionEvent[] = [...(seedTodos ?? [])];
  const fakeSession = {
    append: async (input: SessionEventInput) => {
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
  const fakeConfig = { get: async <T>() => settings as T };
  const captured: { tool?: ToolDefinition } = {};
  const fakeTools = {
    register: (def: ToolDefinition) => {
      captured.tool = def;
      return () => {};
    },
  };
  let builder = createHarness()
    .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
    .use({ name: "tools", start: () => fakeTools } as ServiceDefinition)
    .use({ name: "config", start: () => fakeConfig } as ServiceDefinition);
  // 出厂清单里 compaction 排在 todo 之前（它整体替换 messages）——用 prior 复现该顺序
  if (prior !== undefined) builder = builder.use(prior);
  const harness = builder.use(todoPlugin(pluginOptions));
  await harness.start();
  if (captured.tool === undefined) throw new Error("todo tool not registered by plugin");
  const fixture: Fixture = {
    ctx: asHeniraContext(harness.context),
    appended,
    tool: captured.tool,
  };
  // 真实运行时工具必在回合内执行：默认把夹具放进一个回合（turn/start 即游标来源）
  if (withTurn) fixture.ctx.events.emit("turn/start", { turn: "t-1" });
  return fixture;
}

async function firePreStepMessages(
  fixture: Fixture,
): Promise<Array<{ role: string; content: string }>> {
  const value = { messages: [] as Array<{ role: string; content: string }> };
  const result = (await fixture.ctx.events.waterfall("loop/pre-step", value)) as typeof value;
  return result.messages;
}

async function firePreStep(fixture: Fixture): Promise<string[]> {
  return (await firePreStepMessages(fixture)).map((message) => message.content);
}

/** 进站 gate（P3 复审 2026-12-18：政策块补写挪本缝）——turn + 信号给足，走完 waterfall */
async function fireGate(fixture: Fixture, turn = "t-1"): Promise<void> {
  await fixture.ctx.events.waterfall("loop/user-prompt-gate", {
    turn,
    prompt: "p",
    signal: new AbortController().signal,
  });
}

/** 注入正文（剥掉 <system-reminder> 传输包裹）：断言关心正文；包裹形态由 P1 用例锁死 */
const unwrapReminder = (content: string): string =>
  content.replace(/^<system-reminder>\n/, "").replace(/\n<\/system-reminder>$/, "");

async function write(
  fixture: Fixture,
  todos: Array<{ content: string; status: string }>,
): Promise<ToolResult> {
  return fixture.tool.execute({ todos }, FAKE_TOOL_CTX) as Promise<ToolResult>;
}

const ONE_OPEN = [{ content: "改 app.js", status: "in_progress" }];

/** 管线 ToolContext 的测试替身（todo_write 语义校验不触判定链） */
const FAKE_TOOL_CTX = {
  cwd: ".",
  signal: new AbortController().signal,
  requestPermission: async () => ({ decision: "allowed-once" }),
  config: { get: async <T>() => undefined as T },
} as never;

describe("plugin-todo 校验矩阵（todo.md §4）", () => {
  it("空数组拒：提示用 cancelled 表达清桌面", async () => {
    const fixture = await mount();
    const result = await write(fixture, []);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("cancelled");
  });

  it(">1 in_progress 拒", async () => {
    const fixture = await mount();
    const result = await write(fixture, [
      { content: "a", status: "in_progress" },
      { content: "b", status: "in_progress" },
    ]);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("exactly one");
  });

  it("同 content 去重拒", async () => {
    const fixture = await mount();
    const result = await write(fixture, [
      { content: "a", status: "pending" },
      { content: "a", status: "completed" },
    ]);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("duplicate");
  });
});

describe("plugin-todo 全量重写落账（todo.md §3）", () => {
  it("合法清单 → todo/write 事件（ignorable: true），汇总回模型", async () => {
    const fixture = await mount();
    const result = await write(fixture, ONE_OPEN);
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain("Todo list updated (1 item(s)");
    const event = fixture.appended.find((event) => event.type === "todo/write");
    expect(event).toBeDefined();
    expect(event!.ignorable).toBe(true);
    expect((event!.data as { todos: unknown }).todos).toEqual(ONE_OPEN);
  });

  it("一条主线：重写覆盖旧清单，最后一条即当前状态", async () => {
    const fixture = await mount();
    await write(fixture, ONE_OPEN);
    await write(fixture, [{ content: "新主线", status: "in_progress" }]);
    const todos = fixture.appended
      .filter((event) => event.type === "todo/write")
      .map((event) => (event.data as { todos: Array<{ content: string }> }).todos);
    expect(todos).toHaveLength(2);
    expect(todos[1]).toEqual([{ content: "新主线", status: "in_progress" }]);
  });

  it("落账失败 = 结构化错误回模型，不抛穿", async () => {
    const failing = {
      append: async (): Promise<never> => {
        throw new Error("disk full");
      },
      events: () => [],
    } as unknown as SessionService;
    const captured: { tool?: ToolDefinition } = {};
    const fakeTools = {
      register: (def: ToolDefinition) => {
        captured.tool = def;
        return () => {};
      },
    };
    const harness = createHarness()
      .use({ name: "session", start: () => failing } as ServiceDefinition)
      .use({ name: "tools", start: () => fakeTools } as ServiceDefinition)
      .use({
        name: "config",
        start: () => ({ get: async <T>() => undefined as T }),
      } as ServiceDefinition)
      .use(todoPlugin());
    await harness.start();
    const ctx = asHeniraContext(harness.context);
    ctx.events.emit("turn/start", { turn: "t-1" }); // 工具必在回合内执行
    const tool = captured.tool!;
    const result = (await tool.execute({ todos: ONE_OPEN }, FAKE_TOOL_CTX)) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content).toContain("disk full");
    void ctx;
  });
});

describe("plugin-todo 催更与重注入（todo.md §5）", () => {
  it("催更 cadence：间隔 3 步，第 3 个 pre-step 注入提醒并归零", async () => {
    const fixture = await mount({ reminderStepInterval: 3 });
    fixture.ctx.events.emit("turn/start", { turn: "t-1" });
    await write(fixture, ONE_OPEN);
    // 更新即归零：紧随的 2 个步不提醒
    await firePreStep(fixture);
    await firePreStep(fixture);
    let messages = await firePreStep(fixture);
    expect(messages.join("\n")).toContain("Todo reminder"); // 第 3 步触发
    // 归零：下一个步不再提醒
    messages = await firePreStep(fixture);
    expect(messages.join("\n")).not.toContain("Todo reminder");
  });

  it("新回合重注入权威态：turn/start 后首个 pre-step 注入全文，之后不再重复", async () => {
    const fixture = await mount();
    await write(fixture, ONE_OPEN);
    fixture.ctx.events.emit("turn/start", { turn: "t-2" });
    const messages = await firePreStep(fixture);
    const injected = messages
      .map(unwrapReminder)
      .find((message) => message.startsWith("Current todo state"));
    expect(injected).toBeDefined();
    expect(injected).toContain("改 app.js");
    // 第二个 pre-step：无重注入、也无催更（刚归零）
    const again = await firePreStep(fixture);
    expect(again).toEqual([]);
  });

  it("回合打断不自动收口：turn 切换不产生 cancelled，重注入保持原 in_progress", async () => {
    const fixture = await mount();
    await write(fixture, ONE_OPEN);
    fixture.ctx.events.emit("turn/start", { turn: "t-2" });
    const messages = await firePreStep(fixture);
    const injected = messages
      .map(unwrapReminder)
      .find((message) => message.startsWith("Current todo state"))!;
    expect(injected).toContain("[in_progress] 改 app.js");
    expect(injected).not.toContain("[cancelled]");
    const todoEvents = fixture.appended.filter((event) => event.type === "todo/write");
    expect(todoEvents).toHaveLength(1); // 无任何自动改写落账
  });

  it("空清单不注入任何内容", async () => {
    const fixture = await mount();
    fixture.ctx.events.emit("turn/start", { turn: "t-1" });
    const messages = await firePreStep(fixture);
    expect(messages).toEqual([]);
  });

  it("开档重放：账本里最后一条 todo/write 重建派生缓存，重启后首个回合即重注入", async () => {
    // P1 核心判据（「状态对不上时按日志重建走得通」）：进程重启 = 新 harness + 同账本
    const seed = [
      { type: "turn/start", data: { turn: "t-7" }, seq: 1, time: 0 },
      {
        type: "todo/write",
        data: {
          turn: "t-7",
          step: 1,
          todos: [
            { content: "重启前完成", status: "completed" },
            { content: "重启前在办", status: "in_progress" },
          ],
        },
        ignorable: true,
        seq: 2,
        time: 0,
      },
    ] as SessionEvent[];
    const fixture = await mount(undefined, seed);
    fixture.ctx.events.emit("turn/start", { turn: "t-8" });
    const messages = await firePreStep(fixture);
    const injected = messages
      .map(unwrapReminder)
      .find((message) => message.startsWith("Current todo state"))!;
    expect(injected).toContain("[completed] 重启前完成");
    expect(injected).toContain("[in_progress] 重启前在办");
    // 重放出的 turn 游标继续生效：写入落 t-8（不是伪造值）
    await write(fixture, [{ content: "重启后", status: "in_progress" }]);
    const written = fixture.appended.filter((event) => event.type === "todo/write").at(-1)!;
    expect((written.data as { turn: string }).turn).toBe("t-8");
  });

  it("间隔可配（settings plugins.plugin-todo.options.reminderStepInterval）：开工即生效，不等首个回合", async () => {
    const fixture = await mount(undefined, [], { reminderStepInterval: 2 });
    await write(fixture, ONE_OPEN);
    await firePreStep(fixture); // 1
    const messages = await firePreStep(fixture); // 2 = 到点
    expect(messages.join("\n")).toContain("Todo reminder");
  });

  it("非法状态拒（schema 之外的语义兜底）", async () => {
    const fixture = await mount();
    const result = await write(fixture, [{ content: "a", status: "doing" }]);
    expect(result.isError).toBe(true);
    expect(fixture.appended.filter((event) => event.type === "todo/write")).toHaveLength(0);
  });

  it("无活动回合拒写：不把伪造 turn 写进账本", async () => {
    const fixture = await mount(undefined, [], undefined, false);
    const result = await write(fixture, ONE_OPEN);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("no active turn");
    expect(fixture.appended.filter((event) => event.type === "todo/write")).toHaveLength(0);
  });

  it("常驻系统块：首回合注入一次 todo/policy（模型每回合可见），后续回合不重复", async () => {
    const fixture = await mount(undefined, [], undefined, false); // 不预发 turn/start
    const policyBlocks = () =>
      fixture.appended.filter(
        (event) =>
          event.type === "system/message" && (event.data as { key?: string }).key === "todo/policy",
      );
    // P3 复审 2026-12-18：补写挪进站 gate waterfall——await 语义，落地即返回（不再轮询）
    await fireGate(fixture, "t-1");
    expect(policyBlocks()).toHaveLength(1);
    expect((policyBlocks()[0]?.data as { content: string } | undefined)?.content).toContain(
      "todo_write",
    );
    await fireGate(fixture, "t-2");
    expect(policyBlocks()).toHaveLength(1); // 账本已有 → 不重复注
  });

  it("无清单不做推测式提醒：本回合再多工具调用也不注入（2026-12-13 决策 A 已删兜底）", async () => {
    const fixture = await mount();
    // 账本里本回合塞 8 次工具调用——旧兜底（3/6 次）下会连发两次提示
    for (let i = 0; i < 8; i += 1) {
      fixture.appended.push({
        type: "tool/call",
        data: { turn: "t-1", step: 1 },
        seq: fixture.appended.length + 1,
        time: 0,
      } as SessionEvent);
    }
    expect(await firePreStep(fixture)).toEqual([]);
    expect(await firePreStep(fixture)).toEqual([]);
    expect(fixture.appended.filter((event) => event.type === "todo/inject")).toHaveLength(0);
  });

  it("P1 记账：注入以尾部 user 消息进入请求（不得用 system——会废掉前缀缓存），原文逐字落 todo/inject", async () => {
    const fixture = await mount();
    await write(fixture, ONE_OPEN);
    fixture.ctx.events.emit("turn/start", { turn: "t-3" });
    const messages = await firePreStepMessages(fixture);
    expect(messages).toHaveLength(1);
    // 角色是契约一部分：system 会被 llm 适配器并进 instructions（请求第 0 位），
    // 一次注入就让整段历史缓存失效（实测 7 次注入 6 次归零），故必须是尾部 user 消息
    expect(messages[0]?.role).toBe("user");
    expect(messages[0]?.content.startsWith("<system-reminder>")).toBe(true);
    const injected = fixture.appended.filter((event) => event.type === "todo/inject");
    expect(injected).toHaveLength(1);
    expect(injected[0]?.ignorable).toBe(true);
    expect(injected[0]?.data).toMatchObject({ turn: "t-3", reason: "turn-reinject" });
    // 账本里的原文 = 真正发给模型的那段（逐字）
    expect((injected[0]?.data as { text: string } | undefined)?.text).toBe(messages[0]?.content);
  });

  it("催更同样记账（reason=reminder）", async () => {
    const fixture = await mount({ reminderStepInterval: 1 });
    fixture.ctx.events.emit("turn/start", { turn: "t-4" });
    await write(fixture, ONE_OPEN);
    await firePreStep(fixture);
    const injected = fixture.appended.filter((event) => event.type === "todo/inject");
    expect(injected.at(-1)?.data).toMatchObject({ reason: "reminder", turn: "t-4" });
  });

  it("催更计步跨重启恢复：账本里已累计的步数不被重启清零", async () => {
    const seed = [
      { type: "turn/start", data: { turn: "t-5" }, seq: 1, time: 0 },
      {
        type: "todo/write",
        data: { turn: "t-5", step: 1, todos: ONE_OPEN },
        ignorable: true,
        seq: 2,
        time: 0,
      },
      { type: "step/start", data: { turn: "t-5", step: 2 }, seq: 3, time: 0 },
      { type: "step/start", data: { turn: "t-5", step: 3 }, seq: 4, time: 0 },
    ] as SessionEvent[];
    const fixture = await mount({ reminderStepInterval: 3 }, seed);
    // 重启前已走 2 步：本步是第 3 步 → 到点提醒（清零则要再等 3 步）
    const messages = await firePreStep(fixture);
    expect(messages.join("\n")).toContain("Todo reminder");
  });

  it("与 compaction 共存：先整体替换 messages 的监听器在前，注入仍附加在其后（出厂清单顺序依赖）", async () => {
    // compaction 在 loop/pre-step 里用 deriveMessages() 整体换表面（compaction/src/index.ts:413）；
    // 出厂清单 compaction 在 todo 之前 → 注入排在替换之后才不被抹。顺序依赖已写进 todo.md §2
    const replacer: ServiceDefinition = {
      name: "replacer",
      start(ctx) {
        ctx.events.onWaterfall("loop/pre-step", (raw, next) => {
          const value = raw as { messages: Array<{ role: string; content: string }> };
          return next({ ...value, messages: [] }); // 模拟压缩后的新表面
        });
        return {};
      },
    } as ServiceDefinition;
    const fixture = await mount(undefined, [], undefined, true, replacer);
    await write(fixture, ONE_OPEN);
    fixture.ctx.events.emit("turn/start", { turn: "t-9" });
    const messages = await firePreStepMessages(fixture);
    expect(
      messages.some((message) => unwrapReminder(message.content).startsWith("Current todo state")),
    ).toBe(true);
  });
});
