// plugin-skills 装配单测（skills.md §9 判据 4–8）：目录注入恰一次 / 空清单不注入 /
// 子会话不新增注入 / 压缩覆盖补写 / skill 工具（未知名错误 / 全文壳 / 会话级去重回执）/
// list 永不 reject（坏根降级）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type SessionEvent,
  type SessionEventInput,
  type SessionService,
  type ToolDefinition,
} from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { skillsPlugin } from "./index.js";

interface Fixture {
  ctx: ReturnType<typeof asHeniraContext>;
  appended: SessionEvent[];
  tool: ToolDefinition;
  root: string;
}

/** 管线 ToolContext 测试替身（skill 工具不触判定链：只读 + isConcurrencySafe） */
const FAKE_TOOL_CTX = {
  cwd: ".",
  signal: new AbortController().signal,
  requestPermission: async () => ({ decision: "allowed-once" }),
  config: { get: async <T>() => undefined as T },
} as never;

async function mount(opts: {
  /** 写入来源根的技能（相对 agentsHome/skills 的目录包） */
  skills?: { name: string; description: string; body?: string }[];
  /** header.subagent 在场 = 子会话 */
  child?: boolean;
  /** header.parentSession 在场 = fork / 侧问派生会话 */
  fork?: boolean;
  /** agentsHome 指向一个普通文件（坏根） */
  brokenAgentsHome?: boolean;
}): Promise<Fixture> {
  const root = await fs.mkdtemp(path.join(tmpdir(), "henira-skills-plugin-"));
  const agentsHome = path.join(root, "agents");
  if (opts.brokenAgentsHome === true) {
    await fs.writeFile(path.join(root, "agents-file"), "not a dir");
  } else {
    await fs.mkdir(agentsHome, { recursive: true });
    for (const skill of opts.skills ?? []) {
      const dir = path.join(agentsHome, "skills", skill.name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, "SKILL.md"),
        `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${skill.body ?? "Instructions."}\n`,
      );
    }
  }
  const appended: SessionEvent[] = [];
  const fakeSession = {
    header: () => ({
      version: 1,
      id: "s-test",
      createdAt: 0,
      cwd: path.join(root, "proj"),
      ...(opts.child === true
        ? { subagent: { name: "child", agent: "general-purpose", model: "mock/mock-1", depth: 1 } }
        : {}),
      ...(opts.fork === true ? { parentSession: "s-parent" } : {}),
    }),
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
  const captured: { tool?: ToolDefinition } = {};
  const harness = createHarness()
    .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
    .use({
      name: "tools",
      start: () => ({
        register: (def: ToolDefinition) => {
          captured.tool = def;
          return () => {};
        },
      }),
    } as ServiceDefinition)
    .use(
      skillsPlugin({
        agentsHome,
        heniraHome: path.join(root, "henira"),
        bundledDir: path.join(root, "bundled"), // 不存在 = 空随包来源
        projectRoot: path.join(root, "proj"),
      }),
    );
  await harness.start();
  return { ctx: asHeniraContext(harness.context), appended, tool: captured.tool as ToolDefinition, root };
}

const catalogBlocks = (appended: SessionEvent[]): SessionEvent[] =>
  appended.filter(
    (event) =>
      event.type === "system/message" &&
      (event.data as { key?: unknown }).key === "skills/catalog",
  );

/** 注入是 turn/start 监听里的 fire-and-forget 异步 append——断言前轮询到位（AGENTS 禁固定 sleep） */
async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("waitFor timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("目录注入（skills.md §9 判据 4）", () => {
  it("turn/start 后恰一次 skills/catalog 块；重复 turn/start 不重复注入", async () => {
    const { ctx, appended } = await mount({
      skills: [{ name: "deploy", description: "Deploy the service." }],
    });
    ctx.events.emit("turn/start", { turn: "t1" });
    ctx.events.emit("turn/start", { turn: "t2" });
    await until(() => catalogBlocks(appended).length >= 1);
    await new Promise((resolve) => setTimeout(resolve, 25)); // 第二次 ensure 完成窗
    expect(catalogBlocks(appended)).toHaveLength(1);
    const content = (catalogBlocks(appended)[0]?.data as { content?: string }).content ?? "";
    expect(content).toContain("<available_skills>");
    expect(content).toContain("`deploy`");
    expect(content).toContain("Deploy the service.");
    expect(content).toContain("skill tool");
  });

  it("清单为空 → 不注入（空目录无意义）", async () => {
    const { ctx, appended } = await mount({ skills: [] });
    ctx.events.emit("turn/start", { turn: "t1" });
    expect(catalogBlocks(appended)).toHaveLength(0);
  });

  it("派生会话（fork parentSession 在场）：不新增注入（判据 8，skills.md §8④）", async () => {
    const { ctx, appended, tool } = await mount({
      skills: [{ name: "deploy", description: "d" }],
      fork: true,
    });
    expect(tool.name).toBe("skill");
    ctx.events.emit("turn/start", { turn: "t1" });
    expect(catalogBlocks(appended)).toHaveLength(0);
  });

  it("子会话（header.subagent 在场）：工具在册但不新增注入（判据 8）", async () => {
    const { ctx, appended, tool } = await mount({
      skills: [{ name: "deploy", description: "d" }],
      child: true,
    });
    expect(tool.name).toBe("skill");
    ctx.events.emit("turn/start", { turn: "t1" });
    expect(catalogBlocks(appended)).toHaveLength(0);
  });

  it("压缩吞块 → compaction/applied 后补写恰一次（判据 4，D-100 例外允许位）", async () => {
    const { ctx, appended } = await mount({
      skills: [{ name: "deploy", description: "d" }],
    });
    // 模拟压缩替换：目录块被替换区间吞掉（从表面摘除——单测里直接摘账本事件副本）
    ctx.events.emit("turn/start", { turn: "t1" });
    await until(() => catalogBlocks(appended).length === 1);
    const index = appended.findIndex(
      (event) =>
        event.type === "system/message" &&
        (event.data as { key?: unknown }).key === "skills/catalog",
    );
    appended.splice(index, 1);
    await ctx.events.serial("compaction/applied", {});
    expect(catalogBlocks(appended)).toHaveLength(1);
    expect(appended[appended.length - 1]?.type).toBe("system/message");
  });
});

describe("skill 工具（skills.md §9 判据 5 / 7）", () => {
  it("未知名 → 错误结果不抛穿；命中 → skill_content 壳（resources + instructions）", async () => {
    const { tool } = await mount({
      skills: [{ name: "deploy", description: "d", body: "Run the deploy script." }],
    });
    const miss = await tool.execute({ name: "nope" }, FAKE_TOOL_CTX);
    expect((miss as { isError?: boolean }).isError).toBe(true);
    const hit = (await tool.execute({ name: "deploy" }, FAKE_TOOL_CTX)) as { content: string };
    expect(hit.content).toContain('<skill_content name="deploy">');
    expect(hit.content).toContain("<skill_instructions>");
    expect(hit.content).toContain("Run the deploy script.");
    expect(hit.content).toContain("Base directory for this skill:");
  });

  it("会话级去重：重复激活 → 简短回执不再贴全文（判据 5，plugins.md 披露语义定稿）", async () => {
    const { tool } = await mount({
      skills: [{ name: "deploy", description: "d", body: "Run the deploy script." }],
    });
    await tool.execute({ name: "deploy" }, FAKE_TOOL_CTX);
    const again = (await tool.execute({ name: "deploy" }, FAKE_TOOL_CTX)) as { content: string };
    expect(again.content).toContain("already loaded in this session");
    expect(again.content).not.toContain("<skill_content");
  });

  it("创建技能 skill-creator 随包在册、可经工具激活（判据 7；批 2 前以 bundledDir 注入验证机制）", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "henira-skills-bundled-"));
    const bundled = path.join(root, "bundled");
    await fs.mkdir(path.join(bundled, "skill-creator"), { recursive: true });
    await fs.writeFile(
      path.join(bundled, "skill-creator", "SKILL.md"),
      "---\nname: skill-creator\ndescription: Create a new skill pack.\n---\n\nTeach the harness authoring rules.\n",
    );
    const agentsHome = path.join(root, "agents");
    await fs.mkdir(agentsHome, { recursive: true });
    const appended: SessionEvent[] = [];
    const fakeSession = {
      header: () => ({ version: 1, id: "s", createdAt: 0, cwd: root }),
      append: async (input: SessionEventInput) => {
        appended.push({ ...input, seq: appended.length + 1, time: 0 } as SessionEvent);
        return appended[appended.length - 1];
      },
      events: () => appended,
    } as unknown as SessionService;
    const captured: { tool?: ToolDefinition } = {};
    const harness = createHarness()
      .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
      .use({
        name: "tools",
        start: () => ({
          register: (def: ToolDefinition) => {
            captured.tool = def;
            return () => {};
          },
        }),
      } as ServiceDefinition)
      .use(
        skillsPlugin({
          agentsHome,
          heniraHome: path.join(root, "henira"),
          bundledDir: bundled,
        }),
      );
    await harness.start();
    const cx = asHeniraContext(harness.context);
    const skills = await cx.get("skills").list();
    expect(skills.map((skill) => skill.name)).toEqual(["skill-creator"]);
    expect(skills[0]?.source).toBe("bundled");
    const hit = (await (captured.tool as ToolDefinition).execute({ name: "skill-creator" }, FAKE_TOOL_CTX)) as {
      content: string;
    };
    expect(hit.content).toContain("skill-creator");
  });
});

describe("容错（skills.md §9 判据 6）", () => {
  it("坏根（agentsHome 指向文件）→ list() 永不 reject、返回空表（契约 fail-soft）", async () => {
    const { ctx } = await mount({ brokenAgentsHome: true });
    const skills = await ctx.get("skills").list();
    expect(skills).toEqual([]);
  });
});
