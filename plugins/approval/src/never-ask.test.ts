// 「永不问」装配测试（M5 批 1，subagent.md §8 / §19#4）：自动放行层照常（规则 / 只读标记 /
// full 模式 / 会话允许快照含 delegation 种子）；边界不问直接拒（reason=subagent-no-ask，
// 无 asked 配对）；装配不 inject interaction（子 harness 无跨会话交互的结构形态）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { asHeniraContext } from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalPlugin } from "./service.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-approval-never-ask-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** session 槽桩（service.test.ts 同款）：内存事件表 + approval/* 需开回合。
 *  开回合双通道：总线 turn/start（approval 跟踪模式）+ open()（append 闸的回合包裹）——
 *  真系统里 turn/start 既落账本又上总线，桩把两半都交给测试显式驱动 */
function sessionStub(): { def: ServiceDefinition; open(turn?: string): void } {
  const events: { type: string; data: unknown }[] = [];
  let openTurn: string | undefined;
  const def: ServiceDefinition = {
    name: "session",
    start() {
      return {
        async append(input: { type: string; data: unknown }) {
          if (
            input.type.startsWith("approval/") &&
            input.type !== "approval/revoked" &&
            openTurn === undefined
          ) {
            throw new Error("requires an open turn");
          }
          if (input.type === "turn/start") openTurn = (input.data as { turn: string }).turn;
          if (input.type === "turn/end") openTurn = undefined;
          events.push(input);
          return { ...input, seq: events.length, time: 0 };
        },
        events: () => events,
        header: () => ({ cwd: root }),
      };
    },
  } as never;
  return { def, open: (turn?: string) => (openTurn = turn) };
}

function toolsStub(safe: Record<string, boolean>): ServiceDefinition {
  return {
    name: "tools",
    start() {
      return { isConcurrencySafe: (name: string) => safe[name] };
    },
  } as never;
}

function configStub(
  rules: { match: { tool: string; commandPrefix?: string }; decision: string }[] = [],
): ServiceDefinition {
  return {
    name: "config",
    start() {
      return {
        permissionRules: async () => rules,
        projectPermissionRules: async () => [],
        addProjectPermissionRule: async () => {},
      };
    },
  } as never;
}

/** 永不问装配绝不消费 interaction：本桩一被 ask 就炸测试（注入缺席时链根本走不到） */
function interactionStub(): ServiceDefinition {
  return {
    name: "interaction",
    start() {
      return {
        ask: async () => {
          throw new Error("never-ask assembly must not reach interaction.ask");
        },
        settle: () => false,
      };
    },
  } as never;
}

async function mount(neverAsk: boolean, opts?: { safe?: Record<string, boolean>; rules?: [] }) {
  const harness = createHarness();
  const session = sessionStub();
  harness.use(session.def);
  harness.use(toolsStub(opts?.safe ?? { read: true, bash: false }));
  harness.use(configStub(opts?.rules ?? []));
  harness.use(interactionStub()); // 槽在——链若走到 answerer 立刻炸（neverAsk 必须拦在前面）
  harness.use(approvalPlugin(neverAsk ? { neverAsk: true } : {}));
  await harness.start();
  const cx = asHeniraContext(harness.context);
  return { cx, openTurn: session.open };
}

const REQ = { tool: "bash", args: { command: "rm -rf x" } } as never;

describe("approval neverAsk（子代理永不问）", () => {
  it("边界操作：不问、直接拒、审计对只有 decided（reason=subagent-no-ask）", async () => {
    const { cx, openTurn } = await mount(true);
    // 开回合（真系统 turn/start 既落账本又上总线——桩两半都由测试驱动）
    cx.events.emit("turn/start", { turn: "t1", permissionMode: "ask" });
    openTurn("t1");
    const result = await cx.get("approval").requestPermission(REQ);
    expect(result).toEqual({ decision: "rejected", deniedBy: "policy" });
    const events = cx.get("session").events();
    const asked = events.filter((e) => e.type === "approval/asked");
    const decided = events.filter((e) => e.type === "approval/decided");
    expect(asked).toHaveLength(0); // 没有「等人」段
    expect(decided).toHaveLength(1);
    expect((decided[0]?.data as { reason?: string } | undefined)?.reason).toBe("subagent-no-ask");
    expect((decided[0]?.data as { decision?: string } | undefined)?.decision).toBe("rejected");
  });

  it("只读标记照常自动放行（自动放行层在永不问闸之前）", async () => {
    const { cx, openTurn } = await mount(true);
    cx.events.emit("turn/start", { turn: "t1", permissionMode: "ask" });
    openTurn("t1");
    const result = await cx.get("approval").requestPermission({ tool: "read", args: {} } as never);
    expect(result.decision).toBe("allowed-once");
  });

  it("规则 allow 照常放行；deny 照常拒", async () => {
    const rules = [{ match: { tool: "bash", commandPrefix: "echo" }, decision: "allow" }];
    const { cx, openTurn } = await mount(true, { rules: rules as never });
    cx.events.emit("turn/start", { turn: "t1", permissionMode: "ask" });
    openTurn("t1");
    const allowed = await cx.get("approval").requestPermission({
      tool: "bash",
      args: { command: "echo hi" },
    } as never);
    expect(allowed.decision).toBe("allowed-once");
    const denied = await cx.get("approval").requestPermission({
      tool: "bash",
      args: { command: "rm -rf x" },
    } as never);
    // 规则未命中（命令不匹配 echo 前缀）——落到边界 → 永不问拒
    expect(denied).toEqual({ decision: "rejected", deniedBy: "policy" });
  });

  it("full 模式快照照常自动放行（实现类子代理照常干活）", async () => {
    const { cx, openTurn } = await mount(true);
    cx.events.emit("turn/start", { turn: "t1", permissionMode: "full" });
    openTurn("t1");
    const result = await cx.get("approval").requestPermission(REQ);
    expect(result.decision).toBe("allowed-once");
    const decided = cx
      .get("session")
      .events()
      .filter((e) => e.type === "approval/decided");
    expect((decided[0]?.data as { mode?: string } | undefined)?.mode).toBe("full");
  });

  it("delegation 种子（scope:'session' 允许规则）照常折叠成免问允许", async () => {
    const { cx, openTurn } = await mount(true);
    // 父会话允许快照种子（agentHost 写入子账本的 delegation 事件；无 asked 配对）
    cx.events.emit("turn/start", { turn: "t1", permissionMode: "ask" });
    openTurn("t1");
    const session = cx.get("session");
    await session.append({
      type: "approval/decided",
      data: {
        turn: "t1",
        step: 0,
        requestId: "seed-1",
        decision: "allowed-once",
        scope: "session",
        source: "delegation",
        rule: { match: { tool: "bash", commandPrefix: "echo" }, decision: "allow" },
      },
    });
    const result = await cx.get("approval").requestPermission({
      tool: "bash",
      args: { command: "echo seeded" },
    } as never);
    expect(result.decision).toBe("allowed-once");
  });
});
