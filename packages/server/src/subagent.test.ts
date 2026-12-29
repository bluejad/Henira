// 子代理集成（M5 批 1，subagent.md §15 判据的 server 层）：真 HTTP + mock LLM 全引擎装配。
// 四景：A 派发→子跑→审批永不问拒→结算→通知进场（父闲开新回合）→REST 三端点；
// B interrupt 运行中（hang 流被 abort 掐停 → cancelled/user）；C 删除父会话级联（disposeTree
// 先行、整树消失）；D 重启恢复对账（崩溃窗口：子账本已收尾、父 settled 缺席 → 懒挂载补收口 +
// 通知补入队并在下一回合进场）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import {
  type MockEntry,
  mockFinish,
  mockLlm,
  mockText,
  mockToolCall,
  mockUsage,
} from "@henira/llm-mock";
import { projectKey, SESSION_LOG_FILE } from "@henira/plugin-session";
import type { LlmRequest, LlmService, StreamEvent } from "@henira/protocol";
import { LlmError } from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type HeniraServer } from "./server.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-subagent-test-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const llmStub = (service: LlmService): ServiceDefinition<LlmService> => ({
  name: "llm",
  start: () => service,
});

/** 固定 dataDir 版（重启景 D 两次装配同一数据目录） */
async function makeServerAt(
  dataDir: string,
  script: readonly MockEntry[],
): Promise<{ server: HeniraServer; base: string; close: () => Promise<void> }> {
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  const settingsPath = path.join(globalDir, "settings.json");
  const existing = await fs.readFile(settingsPath, "utf8").catch(() => undefined);
  if (existing === undefined) {
    // mock 模型默认配置（无它回合死于 NoDefaultModelError）
    await fs.writeFile(settingsPath, JSON.stringify({ version: 1, model: "mock/mock-1" }), "utf8");
  }
  const mock = mockLlm(script);
  const server = await createServer({
    dataDir,
    globalDir,
    llm: llmStub(mock.service),
  });
  return { server, base: server.url, close: () => server.stop() };
}

async function createSession(base: string, cwd: string): Promise<string> {
  const res = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cwd }),
  });
  return ((await res.json()) as { id: string }).id;
}

async function prompt(base: string, id: string, text: string): Promise<void> {
  await fetch(`${base}/api/sessions/${id}/prompt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

interface SubagentListRow {
  name: string;
  status: string;
  childSessionId: string;
  startedAt?: number;
  endedAt?: number;
}

async function listSubagents(base: string, id: string): Promise<SubagentListRow[]> {
  const res = await fetch(`${base}/api/sessions/${id}/subagents`);
  const body = (await res.json()) as { agents?: SubagentListRow[] };
  return body.agents ?? [];
}

async function ledger(
  sessionDir: string,
): Promise<Array<{ type: string; data: Record<string, unknown>; seq: number; time: number }>> {
  const raw = await fs.readFile(path.join(sessionDir, SESSION_LOG_FILE), "utf8");
  return raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(1)
    .map(
      (line) =>
        JSON.parse(line) as {
          type: string;
          data: Record<string, unknown>;
          seq: number;
          time: number;
        },
    );
}

async function waitFor(fn: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/** 派发 → 子代理跑一步越界命令（被永不问拒）→ 子代理报告限制 → 父闲通知开新回合。
 *  并发安全：按请求内容路由（父 loop 与子 loop 并发请求模型，数组脚本的 FIFO 消费顺序
 *  不确定——CI 上子请求抢走父条目的假挂起锚定过这类竞态）。 */
type RouteResult = readonly StreamEvent[] | Promise<readonly StreamEvent[]>;
type Route = (req: LlmRequest, signal: AbortSignal) => RouteResult;

const isChildRequest = (req: LlmRequest): boolean =>
  req.messages.some(
    (message) =>
      message.role === "system" &&
      // 系统块可能被派生成合并块 / 以 loop/base 打头——用包含判定而非前缀
      //（preamble 首句 = "You are a subagent spawned by another session (the parent)."）
      message.content.includes("You are a subagent spawned by another session"),
  );

const lastUserText = (req: LlmRequest): string => {
  for (let i = req.messages.length - 1; i >= 0; i -= 1) {
    const message = req.messages[i];
    if (message?.role !== "user") continue;
    return typeof message.content === "string" ? message.content : "";
  }
  return "";
};

const hasToolResult = (req: LlmRequest): boolean =>
  req.messages.some((message) => message.role === "tool");

const dispatchCall = (description: string, prompt: string): StreamEvent[] => [
  mockToolCall("call-1", "subagent", JSON.stringify({ description, prompt })),
  mockFinish("tool-calls"),
];

function dispatchRoute(opts: {
  description: string;
  prompt: string;
  childTool: StreamEvent[];
  childReply: StreamEvent[];
  ack?: string;
}): Route {
  return (req) => {
    if (isChildRequest(req)) {
      return hasToolResult(req) ? opts.childReply : opts.childTool;
    }
    if (lastUserText(req).includes("Background subagent")) {
      return [mockText(opts.ack ?? "acknowledged"), mockFinish()];
    }
    if (!hasToolResult(req)) return dispatchCall(opts.description, opts.prompt);
    return [mockText("dispatched"), mockFinish()];
  };
}

/** 子代理请求挂起（interrupt / dispose 时以 ABORTED 拒绝收场） */
function hangChildRoute(description: string, prompt: string): Route {
  return (req, signal) => {
    if (isChildRequest(req)) {
      return new Promise<readonly StreamEvent[]>((_resolve, reject) => {
        const fail = (): void => reject(new LlmError("ABORTED", "mock stream aborted by signal"));
        if (signal.aborted) fail();
        else signal.addEventListener("abort", fail, { once: true });
      });
    }
    if (!hasToolResult(req)) return dispatchCall(description, prompt);
    return [mockText("dispatched"), mockFinish()];
  };
}

const SCENARIO_A: readonly MockEntry[] = [
  dispatchRoute({
    description: "probe",
    prompt: "run the risky thing",
    // 子 activation step1：越界命令（ask 模式边界 → 永不问自动拒）
    childTool: [
      mockToolCall("child-call-1", "bash", JSON.stringify({ command: "rm -rf /tmp/x" })),
      mockFinish("tool-calls"),
    ],
    // 子 activation step2：报告限制（结算报告）
    childReply: [
      mockText("could not run the command; permission was denied"),
      mockUsage({ inputTokens: 100, outputTokens: 20 }),
      mockFinish(),
    ],
  }),
];

/** 景 E：父 dispatch 指定带 skills 白名单的工种（<cwd>/.henira/agents/skilled.md）；
 *  子 activation 一步直接完成（无工具调用）。用于宿主 header 写入端到端断言。 */
const SCENARIO_E: readonly MockEntry[] = [
  (req) => {
    if (isChildRequest(req)) {
      return hasToolResult(req)
        ? [mockText("done"), mockUsage({ inputTokens: 10, outputTokens: 2 }), mockFinish()]
        : [mockText("working on it"), mockFinish()];
    }
    if (lastUserText(req).includes("Background subagent")) {
      return [mockText("acknowledged"), mockFinish()];
    }
    if (!hasToolResult(req)) {
      return [
        mockToolCall(
          "call-1",
          "subagent",
          JSON.stringify({ description: "probe", prompt: "do it", agent: "skilled" }),
        ),
        mockFinish("tool-calls"),
      ];
    }
    return [mockText("dispatched"), mockFinish()];
  },
];

describe("subagent server integration（M5 批 1）", () => {
  it("A: 派发→永不问拒→结算通知进场→REST；子工具面无控制工具；父账本无子审批卡", async () => {
    const dataDir = path.join(root, "data-a");
    const { server, base, close } = await makeServerAt(dataDir, SCENARIO_A);
    try {
      const cwd = path.join(root, "proj-a");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "start work");

      await waitFor(async () => {
        const agents = await listSubagents(base, id);
        return agents[0]?.status === "completed";
      });
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      await waitFor(async () => {
        const events = await ledger(parentDir);
        return events.some(
          (e) => e.type === "user/message" && e.data.source === "subagent-settled",
        );
      });

      const events = await ledger(parentDir);
      const start = events.find((e) => e.type === "subagent/start");
      expect(start).toBeDefined();
      expect(start?.data).toMatchObject({
        name: "agent-1",
        agent: "general-purpose",
        status: "running",
        callId: "call-1",
      });
      const settled = events.filter((e) => e.type === "subagent/settled");
      expect(settled).toHaveLength(1);
      expect(settled[0]?.data).toMatchObject({ status: "completed", name: "agent-1" });
      expect(String(settled[0]?.data.report)).toContain("permission was denied");
      const runId = String(start?.data.childSessionId);
      expect(settled[0]?.data.settleId).toBe(`${runId}#1`);
      // 通知进场：user/message 带 source + queueId（对账键）
      const noticeMessage = events.find(
        (e) => e.type === "user/message" && e.data.source === "subagent-settled",
      );
      expect(noticeMessage?.data.queueId).toBe(`notice:${runId}#1`);
      // 父账本没有子代理的审批卡（永不问：拒绝对只落子账本）
      expect(events.some((e) => e.type === "approval/asked")).toBe(false);

      // 子账本：preamble + role + 任务消息 + 永不问拒审计对 + 工具面无控制工具
      const childDir = path.join(parentDir, "subagents", runId);
      const childEvents = await ledger(childDir);
      const systemKeys = childEvents
        .filter((e) => e.type === "system/message")
        .map((e) => String(e.data.key));
      expect(systemKeys).toContain("subagent/preamble");
      // general-purpose 无工种正文（内置 prompt=""）→ 无 role 键（宿主非空才写）
      expect(systemKeys).not.toContain("subagent/role");
      expect(systemKeys).toContain("loop/base"); // 常规 loop 装配（基底系统块）
      expect(
        childEvents.some((e) => e.type === "user/message" && e.data.source === "subagent-task"),
      ).toBe(true);
      const childAsked = childEvents.filter((e) => e.type === "approval/asked");
      const childDecided = childEvents.filter((e) => e.type === "approval/decided");
      expect(childAsked).toHaveLength(0);
      expect(childDecided).toHaveLength(1);
      expect(childDecided[0]?.data).toMatchObject({
        decision: "rejected",
        reason: "subagent-no-ask",
      });
      const toolNames = childEvents
        .filter((e) => e.type === "request/header")
        .flatMap((e) => e.data.toolNames as string[]);
      expect(toolNames.length).toBeGreaterThan(0);
      expect(new Set(toolNames)).not.toContain("subagent");
      expect(new Set(toolNames)).not.toContain("ask_user");
      expect(new Set(toolNames)).toContain("bash");

      // REST：列表 / 快照 / 行翻页 / 已结算 interrupt no-op
      const agents = await listSubagents(base, id);
      expect(agents).toHaveLength(1);
      expect(agents[0]).toMatchObject({ name: "agent-1", status: "completed" });
      const snapRes = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/snapshot`);
      expect(snapRes.status).toBe(200);
      const snap = (await snapRes.json()) as { rows: Array<{ kind: string }> };
      // 子会话快照 = 子账本行（preamble/assistant），不含父的子代理卡（卡片住父账本）
      expect(snap.rows.some((row) => row.kind === "assistant")).toBe(true);
      expect(snap.rows.some((row) => row.kind === "subagent")).toBe(false);
      const parentSnapRes = await fetch(`${base}/api/sessions/${id}/snapshot`);
      const parentSnap = (await parentSnapRes.json()) as { rows: Array<{ kind: string }> };
      expect(parentSnap.rows.some((row) => row.kind === "subagent")).toBe(true);
      expect(parentSnap.rows.some((row) => row.kind === "notice")).toBe(true);
      const rowsRes = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/rows`);
      expect(rowsRes.status).toBe(200);
      const interruptRes = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/interrupt`, {
        method: "POST",
      });
      expect(((await interruptRes.json()) as { ok: boolean }).ok).toBe(true);

      // 断档回拉认得子会话（interfaces #19）：通用 /snapshot 端点对子 runId 也 200——
      // 此前 registry.get 只查顶层 + ledgerEvents 不认 subagents/ 嵌套路径 → 404，
      // 客户端 seq 跳号后子会话永久失步（子 tab 卡「工作中」）
      const childSnapRes = await fetch(`${base}/api/sessions/${runId}/snapshot`);
      expect(childSnapRes.status).toBe(200);
      const childSnap = (await childSnapRes.json()) as {
        sessionId: string;
        rows: Array<{ kind: string }>;
      };
      expect(childSnap.sessionId).toBe(runId);
      expect(childSnap.rows.some((row) => row.kind === "assistant")).toBe(true);
      // 未装配子会话（进程内查无）也从磁盘嵌套账本兜底：直接打 ledgerEvents 语义
      expect(await server.registry.ledgerEvents(runId)).toBeDefined();
    } finally {
      await close();
    }
  }, 20000);

  it("B: interrupt 运行中（hang 流被 abort 掐停）→ cancelled/stoppedBy=user + 通知", async () => {
    const dataDir = path.join(root, "data-b");
    const { server, base, close } = await makeServerAt(dataDir, [
      hangChildRoute("slow", "take forever"),
    ]);
    try {
      const cwd = path.join(root, "proj-b");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "go");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "running");
      const runId = (await listSubagents(base, id))[0]?.childSessionId as string;
      const res = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/interrupt`, {
        method: "POST",
      });
      expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "cancelled");
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      // 等账本事实本身（投影 cancelled 可先于父账本 settled 落账——CI 慢机窗口放大，本地永不复现）
      let settled: { data?: unknown } | undefined;
      await waitFor(async () => {
        const events = await ledger(parentDir);
        settled = events.find((e) => e.type === "subagent/settled");
        return settled !== undefined;
      });
      expect(settled?.data).toMatchObject({ status: "cancelled", stoppedBy: "user" });
    } finally {
      await close();
    }
  }, 20000);

  it("C: 删除父会话级联——disposeTree 先行、整树消失", async () => {
    const dataDir = path.join(root, "data-c");
    const { server, base, close } = await makeServerAt(dataDir, [
      hangChildRoute("doomed", "hold"), // 删除时子代理仍在跑
    ]);
    try {
      const cwd = path.join(root, "proj-c");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "go");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "running");
      // 父回合收尾（dispatch 回执回合可能还在跑）——busy 闸对进行中的删除本就该拒
      await waitFor(async () => {
        const snap = (await fetch(`${base}/api/sessions/${id}/snapshot`).then((r) => r.json())) as {
          state: { busy?: boolean };
        };
        return snap.state.busy !== true;
      });
      const childId = (await listSubagents(base, id))[0]?.childSessionId as string;
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      expect(
        await fs
          .stat(path.join(parentDir, "subagents", childId))
          .then(() => true)
          .catch(() => false),
      ).toBe(true);
      const res = await fetch(`${base}/api/sessions/${id}`, { method: "DELETE" });
      expect(res.status).toBe(200);
      expect(
        await fs
          .stat(parentDir)
          .then(() => true)
          .catch(() => false),
      ).toBe(false);
      expect(server.registry.childEntry(childId)).toBeUndefined();
    } finally {
      await close();
    }
  }, 20000);

  it("D: 重启恢复对账——崩溃窗口（子已收尾、父 settled 缺席）懒挂载补收口 + 通知补投", async () => {
    const dataDir = path.join(root, "data-d");
    const cwd = path.join(root, "proj-d");
    await fs.mkdir(cwd, { recursive: true });
    let parentSessionId = "";
    // 第一程：跑 A 景产生完整事实（server1 关闭后做账本手术）
    {
      const { base, close } = await makeServerAt(dataDir, SCENARIO_A);
      parentSessionId = await createSession(base, cwd);
      await prompt(base, parentSessionId, "start work");
      await waitFor(async () => {
        const agents = await listSubagents(base, parentSessionId);
        return agents[0]?.status === "completed";
      }, 15000);
      await close();
    }
    // 账本手术：向父账本追加一条「start 无 settled」的合成委托（runId=uuid-d），并造一份
    // 已收尾的子账本（崩溃窗口：子 activation 完成、父 settled 未写就死了）
    const parentDir = path.join(dataDir, "projects", projectKey(cwd), "sessions", parentSessionId);
    const raw = await fs.readFile(path.join(parentDir, SESSION_LOG_FILE), "utf8");
    const lines = raw.split("\n").filter((line) => line.trim() !== "");
    const lastSeq = JSON.parse(lines[lines.length - 1] as string) as { seq: number };
    const runId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const appendLine = `${JSON.stringify({
      type: "subagent/start",
      seq: lastSeq.seq + 1,
      time: Date.now(),
      data: {
        turn: "t-crafted",
        step: 1,
        name: "agent-2",
        childSessionId: runId,
        agent: "explore",
        model: "mock/mock-1",
        description: "crashed before settle",
        callId: "call-9",
        depth: 1,
        status: "running",
      },
    })}\n`;
    await fs.appendFile(path.join(parentDir, SESSION_LOG_FILE), appendLine, "utf8");
    const childDir = path.join(parentDir, "subagents", runId);
    await fs.mkdir(childDir, { recursive: true });
    const childLedger = `${[
      JSON.stringify({
        version: 1,
        id: runId,
        createdAt: Date.now(),
        cwd,
        parentSession: parentSessionId,
        parentToolCallId: "call-9",
        subagent: { name: "agent-2", agent: "explore", model: "mock/mock-1", depth: 1 },
      }),
      JSON.stringify({
        type: "system/message",
        seq: 1,
        time: Date.now(),
        data: { turn: "spawn", step: 0, content: "pre", key: "subagent/preamble" },
      }),
      JSON.stringify({
        type: "user/message",
        seq: 2,
        time: Date.now(),
        data: {
          turn: "t1",
          step: 0,
          content: "You are a subagent spawned by another session.\n\ntask",
          source: "subagent-task",
        },
      }),
      JSON.stringify({
        type: "assistant/message",
        seq: 3,
        time: Date.now(),
        data: {
          turn: "t1",
          step: 1,
          content: "crash-recovered report",
          model: "mock/mock-1",
          finishReason: "stop",
        },
      }),
      JSON.stringify({ type: "turn/start", seq: 4, time: Date.now(), data: { turn: "t1" } }),
      JSON.stringify({
        type: "step/end",
        seq: 5,
        time: Date.now(),
        data: { turn: "t1", step: 1, usage: { inputTokens: 7, outputTokens: 3 } },
      }),
      JSON.stringify({
        type: "turn/end",
        seq: 6,
        time: Date.now(),
        data: { turn: "t1", reason: "completed" },
      }),
    ].join("\n")}`;
    // 尾部必须带换行（store.append 的行都以 \n 收尾）：缺尾行会被 reader 当崩溃半行
    // 截断丢弃——turn/end{completed} 没了 → 下钻修理合成 interrupted（假信号）
    await fs.writeFile(path.join(childDir, SESSION_LOG_FILE), `${childLedger}\n`, "utf8");

    // 第二程：重启 → 懒挂载（prompt 触发 attach）→ reconcile 补收口 + 通知补入队 → 本回合进场
    {
      const { base, close } = await makeServerAt(dataDir, [
        [mockText("restarted and drained"), mockFinish()],
      ]);
      try {
        await prompt(base, parentSessionId, "resume");
        await waitFor(async () => {
          const events = await ledger(parentDir);
          return events.some((e) => e.type === "subagent/settled" && e.data.name === "agent-2");
        }, 15000);
        await waitFor(async () => {
          const events = await ledger(parentDir);
          return events.some(
            (e) =>
              e.type === "user/message" &&
              e.data.source === "subagent-settled" &&
              e.data.queueId === `notice:${runId}#1`,
          );
        }, 15000);
        const events = await ledger(parentDir);
        const recovered = events.find(
          (e) => e.type === "subagent/settled" && e.data.name === "agent-2",
        );
        expect(recovered?.data).toMatchObject({ status: "completed", name: "agent-2" });
        expect(String(recovered?.data.report)).toBe("crash-recovered report");
        expect(recovered?.data.usage).toMatchObject({ inputTokens: 7, outputTokens: 3 });
        // 通知补投进场已由上方 waitFor 断言（queueId 对账键）
      } finally {
        await close();
      }
    }
  }, 60000);

  it("I: 回放不重盖 endedAt——重启后已结算行保持真实结算时刻（时长不随重启增长）", async () => {
    const dataDir = path.join(root, "data-i");
    let parentSessionId = "";
    let settledTime = 0;
    // 第一程：跑 A 景产生事实，抓 settled 事件自带时间（真实结算时刻）
    {
      const { server, base, close } = await makeServerAt(dataDir, SCENARIO_A);
      try {
        const cwd = path.join(root, "proj-i");
        await fs.mkdir(cwd, { recursive: true });
        parentSessionId = await createSession(base, cwd);
        await prompt(base, parentSessionId, "start work");
        await waitFor(async () => {
          const agents = await listSubagents(base, parentSessionId);
          return agents[0]?.status === "completed";
        });
        const parentDir = (await server.registry.resolveSessionDir(parentSessionId)) as string;
        await waitFor(async () => {
          const events = await ledger(parentDir);
          return events.some((e) => e.type === "subagent/settled");
        });
        const settled = (await ledger(parentDir)).find((e) => e.type === "subagent/settled");
        expect(settled).toBeDefined();
        settledTime = settled?.time ?? 0;
        expect(settledTime).toBeGreaterThan(0);
      } finally {
        await close();
      }
    }
    // 第二程：重启后直打面板端点（requireEntry 懒挂载触发账本回放）。旧实现回放盖戳用
    // Date.now()——endedAt 变成重启时刻、显示时长随重启无限增长；严格相等锚定回归。
    {
      const { base, close } = await makeServerAt(dataDir, [[mockText("idle"), mockFinish()]]);
      try {
        const agents = await listSubagents(base, parentSessionId);
        const row = agents.find((a) => a.name === "agent-1");
        expect(row?.status).toBe("completed");
        expect(row?.startedAt).toBeGreaterThan(0);
        expect(row?.endedAt).toBe(settledTime);
      } finally {
        await close();
      }
    }
  }, 60000);

  it("E: 父会话允许快照播种——scope:session 允许落子账本 delegation 种子，子代理照常免问", async () => {
    const dataDir = path.join(root, "data-e");
    const cwd = path.join(root, "proj-e");
    await fs.mkdir(cwd, { recursive: true });
    let parentSessionId = "";
    // 第一程：只建会话（写 header），随后停机做账本手术（追加会话级允许的审计对）
    {
      const { base, close } = await makeServerAt(dataDir, []);
      parentSessionId = await createSession(base, cwd);
      await close();
    }
    const parentDir = path.join(dataDir, "projects", projectKey(cwd), "sessions", parentSessionId);
    const lines = (await fs.readFile(path.join(parentDir, SESSION_LOG_FILE), "utf8"))
      .split("\n")
      .filter((line) => line.trim() !== "");
    // 第一程只建了会话（账本仅有 header 行）——seq 从 0 起算
    const lastSeq = (() => {
      const last = JSON.parse(lines[lines.length - 1] as string) as { seq?: number };
      return typeof last.seq === "number" ? last.seq : 0;
    })();
    // 父会话曾点过「本会话允许 bash」（asked + decided{scope:"session"} 审计对）
    const seedEvents = [
      {
        type: "approval/asked",
        seq: lastSeq + 1,
        time: Date.now(),
        data: {
          turn: "t-old",
          step: 1,
          requestId: "seed-1",
          callId: "seed-call-1", // 现行 schema 必带（读路 data 形状闸，2026-12-15 修复批 #2）
          tool: "bash",
          argsDigest: "{}",
        },
      },
      {
        type: "approval/decided",
        seq: lastSeq + 2,
        time: Date.now(),
        data: {
          turn: "t-old",
          step: 1,
          requestId: "seed-1",
          decision: "allowed-once",
          scope: "session",
        },
      },
    ];
    await fs.appendFile(
      path.join(parentDir, SESSION_LOG_FILE),
      `${seedEvents.map((event) => JSON.stringify(event)).join("\n")}\n`,
      "utf8",
    );

    // 第二程：派发子代理 → 子 bash 命令命中父会话允许（先于永不问闸）→ 子照常执行
    {
      const { base, close } = await makeServerAt(dataDir, [
        dispatchRoute({
          description: "seeded",
          prompt: "run the seeded command",
          childTool: [
            mockToolCall("child-call-1", "bash", JSON.stringify({ command: "echo seeded-ok" })),
            mockFinish("tool-calls"),
          ],
          childReply: [mockText("seeded command completed"), mockFinish()],
          ack: "ack",
        }),
      ]);
      try {
        await prompt(base, parentSessionId, "start work");
        await waitFor(async () => {
          const agents = await listSubagents(base, parentSessionId);
          return agents[0]?.status === "completed";
        }, 15000);
        const runId = (await listSubagents(base, parentSessionId))[0]?.childSessionId as string;
        const childEvents = await ledger(path.join(parentDir, "subagents", runId));
        // 种子在子账本：工具级允许带 source:"delegation" + tool（首回合之前落账）
        const seeds = childEvents.filter(
          (event) => event.type === "approval/decided" && event.data.source === "delegation",
        );
        expect(seeds).toHaveLength(1);
        expect(seeds[0]?.data).toMatchObject({
          decision: "allowed-once",
          scope: "session",
          tool: "bash",
          turn: "spawn",
        });
        // bash 命中允许：没有 subagent-no-ask 拒审计；工具结果非错误
        expect(
          childEvents.some(
            (event) => event.type === "approval/decided" && event.data.reason === "subagent-no-ask",
          ),
        ).toBe(false);
        const result = childEvents.find(
          (event) => event.type === "tool/result" && event.data.callId === "child-call-1",
        );
        expect(result?.data.isError).not.toBe(true);
        expect(String(result?.data.content)).toContain("seeded-ok");
      } finally {
        await close();
      }
    }
  }, 60000);

  it("F: send_message 续聊——运行中插话 / 已结算从子账本恢复开新一轮（REST + 槽位 + usage）", async () => {
    const dataDir = path.join(root, "data-f");
    const route: Route = (req) => {
      if (isChildRequest(req)) {
        if (lastUserText(req).includes("continue now")) {
          return [mockText("second done"), mockFinish()];
        }
        return [mockText("first done"), mockFinish()];
      }
      if (lastUserText(req).includes("Background subagent")) {
        return [mockText("acknowledged"), mockFinish()];
      }
      if (!hasToolResult(req)) return dispatchCall("probe", "long task");
      return [mockText("dispatched"), mockFinish()];
    };
    const { server, base, close } = await makeServerAt(dataDir, [route]);
    try {
      const cwd = path.join(root, "proj-f");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "go");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "completed");
      const runId = (await listSubagents(base, id))[0]?.childSessionId as string;
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;

      const res = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "continue now" }),
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { ok: boolean }).ok).toBe(true);

      // 第二次结算（settleId #2）+ 父账本 subagent/message 审计
      await waitFor(async () => {
        const events = await ledger(parentDir);
        return (
          events.filter((event) => event.type === "subagent/settled").length === 2 &&
          events.some(
            (event) => event.type === "subagent/message" && event.data.text === "continue now",
          )
        );
      });
      const events = await ledger(parentDir);
      const settled = events.filter((event) => event.type === "subagent/settled");
      expect(settled[0]?.data.settleId).toBe(`${runId}#1`);
      expect(settled[1]?.data.settleId).toBe(`${runId}#2`);
      expect(String(settled[1]?.data.report)).toContain("second done");
      // 续聊重落 start{running}（卡片原位翻回运行中），callId 不变
      const starts = events.filter((event) => event.type === "subagent/start");
      expect(starts).toHaveLength(2);
      expect(starts[1]?.data).toMatchObject({
        name: "agent-1",
        callId: "call-1",
        status: "running",
      });
      // 子账本：第二次 activation 不带 spawn 前导（preamble 只有一条），任务消息是原文；
      // 续聊 = activation 重快照：先 revoked{scope:"session"} 清旧允许（父当前无允许）
      const childEvents = await ledger(path.join(parentDir, "subagents", runId));
      const taskMessages = childEvents.filter(
        (event) => event.type === "user/message" && event.data.source === "subagent-task",
      );
      expect(taskMessages).toHaveLength(2);
      expect(String(taskMessages[1]?.data.content)).toBe("continue now");
      const resumeRevokes = childEvents.filter(
        (event) => event.type === "approval/revoked" && event.data.scope === "session",
      );
      expect(resumeRevokes).toHaveLength(1);
      // 第二次结算的通知会开父回合（ack）——busy 闸对进行中的删除本就该拒，等它收尾
      await waitFor(async () => {
        const snap = (await fetch(`${base}/api/sessions/${id}/snapshot`).then((r) => r.json())) as {
          state: { busy?: boolean };
        };
        return snap.state.busy !== true;
      });
      // 子账本抬头三字段（2026-12-05 审查 ⑥）：服务端装配的子会话首行带父会话 id /
      // 父工具调用 id / 子代理身份块（SDK 路早已正确，server 路此前的漏透传回归锁）
      const firstLine = (
        await fs.readFile(path.join(parentDir, "subagents", runId, SESSION_LOG_FILE), "utf8")
      ).split("\n")[0];
      const childHeader = JSON.parse(firstLine ?? "{}") as Record<string, unknown>;
      expect(childHeader.parentSession).toBe(id);
      expect(childHeader.parentToolCallId).toBe("call-1");
      expect(childHeader.subagent).toMatchObject({ name: "agent-1", depth: 1 });
      // 结算后子 harness 已释放：删除父会话（含整棵子目录）成功。
      // 上面的 busy 轮询只证明「当时闲」——第二次结算的 ack 回合随时把 busy 翻回 true
      // （2026-12-29 gate 竞窗：轮询落在两 ack 回合之间，DELETE 落下时 busy 已翻回 → 409）。
      // busy 闸拒删是正确产品行为，所以对 409 重试直到真闲。
      await waitFor(async () => {
        const del = await fetch(`${base}/api/sessions/${id}`, { method: "DELETE" });
        return del.status === 200;
      });
    } finally {
      await close();
    }
  }, 30000);

  it("G: 父会话 fork——切点子代理连账本复制、header parentSession 改写、新父面板可见", async () => {
    const dataDir = path.join(root, "data-g");
    const { server, base, close } = await makeServerAt(dataDir, SCENARIO_A);
    try {
      const cwd = path.join(root, "proj-g");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "start work");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "completed");
      const runId = (await listSubagents(base, id))[0]?.childSessionId as string;
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      // 持久基线（2026-12-29 CI 竞窗修复）：上面等到的 completed 是内存登记簿态——settle()
      // 先翻登记簿后落账（subagent/settled 在写路径末尾），而 fork 复制的是磁盘账本前缀；
      // 复制若抢在落盘前，前缀缺 settled → 重放成 started-无-settled → 重启收口误判
      // interrupted。settled 之后还有结算通知的 ack 回合要开（并发写账本/队列——fork 撞上
      // 就是 CI 52461747785 的 500），所以判据 = settled 在账 + 回合全闭 + 账本 800ms 零增长
      // 的安静窗（ack 回合要开早就开了）。
      let quietLen = 0;
      let quietSince = 0;
      await waitFor(async () => {
        const events = await ledger(parentDir);
        const settled = events.some(
          (event) => event.type === "subagent/settled" && event.data.childSessionId === runId,
        );
        if (!settled) return false;
        const starts = events.filter((event) => event.type === "turn/start").length;
        const ends = events.filter((event) => event.type === "turn/end").length;
        if (ends < starts) return false;
        if (events.length !== quietLen) {
          quietLen = events.length;
          quietSince = Date.now();
          return false;
        }
        return Date.now() - quietSince >= 800;
      });

      const forkRes = await fetch(`${base}/api/sessions/${id}/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(forkRes.status).toBe(200);
      const forkedId = ((await forkRes.json()) as { id: string }).id;

      // 新父：子代理面板可见（账本前缀恢复 + 复制账本可读）
      const agents = await listSubagents(base, forkedId);
      expect(agents).toHaveLength(1);
      expect(agents[0]).toMatchObject({
        name: "agent-1",
        status: "completed",
        childSessionId: runId,
      });
      const forkedDir = (await server.registry.resolveSessionDir(forkedId)) as string;
      expect(
        await fs
          .stat(path.join(forkedDir, "subagents", runId, SESSION_LOG_FILE))
          .then(() => true)
          .catch(() => false),
      ).toBe(true);
      // 子账本 header.parentSession 改写为新父 id
      const childLog = await fs.readFile(
        path.join(forkedDir, "subagents", runId, SESSION_LOG_FILE),
        "utf8",
      );
      const childHeader = JSON.parse(childLog.split("\n")[0] as string) as {
        parentSession: string;
      };
      expect(childHeader.parentSession).toBe(forkedId);
      // 新父子会话快照可读（账本重建）
      const snapRes = await fetch(`${base}/api/sessions/${forkedId}/subagents/${runId}/snapshot`);
      expect(snapRes.status).toBe(200);
      // 新父投影有卡片（前缀复制）
      const parentSnap = (await fetch(`${base}/api/sessions/${forkedId}/snapshot`).then((r) =>
        r.json(),
      )) as { rows: Array<{ kind: string }> };
      expect(parentSnap.rows.some((row) => row.kind === "subagent")).toBe(true);

      // 复制出来的子代理在新父下可续聊（已结算副本）：新父账本出现第二次结算，
      // 子账本追加新 activation 的任务消息
      const resumeRes = await fetch(
        `${base}/api/sessions/${forkedId}/subagents/${runId}/messages`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "continue in fork" }),
        },
      );
      expect(resumeRes.status).toBe(200);
      await waitFor(async () => {
        const events = await ledger(forkedDir);
        return (
          events.filter(
            (event) => event.type === "subagent/settled" && event.data.childSessionId === runId,
          ).length >= 2
        );
      });
      const forkedChildEvents = await ledger(path.join(forkedDir, "subagents", runId));
      expect(
        forkedChildEvents.some(
          (event) =>
            event.type === "user/message" && String(event.data.content) === "continue in fork",
        ),
      ).toBe(true);
      void parentDir;
    } finally {
      await close();
    }
  }, 30000);

  it("H: subagent_fork——子账本带父已完成轮前缀（in-flight 不带）+ 子代理前导；start.fork=true", async () => {
    const dataDir = path.join(root, "data-h");
    const route: Route = (req) => {
      if (isChildRequest(req)) return [mockText("fork done"), mockFinish()];
      const last = lastUserText(req);
      if (last.includes("Background subagent")) return [mockText("acknowledged"), mockFinish()];
      if (last.includes("seed history")) return [mockText("seed reply"), mockFinish()];
      if (last.includes("now fork it") && !hasToolResult(req)) {
        return [
          mockToolCall(
            "call-fork",
            "subagent_fork",
            JSON.stringify({ description: "fork probe", prompt: "continue from here" }),
          ),
          mockFinish("tool-calls"),
        ];
      }
      return [mockText("dispatched"), mockFinish()];
    };
    const { server, base, close } = await makeServerAt(dataDir, [route]);
    try {
      const cwd = path.join(root, "proj-h");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      // 先造一个已完成轮（fork 前缀的唯一样本）
      await prompt(base, id, "seed history");
      await waitFor(async () => {
        const snap = (await fetch(`${base}/api/sessions/${id}/snapshot`).then((r) => r.json())) as {
          rows: Array<{ kind: string; text?: string }>;
          state: { busy?: boolean };
        };
        return (
          snap.state.busy === false && snap.rows.some((row) => row.text?.includes("seed reply"))
        );
      });
      // 再开一轮调用 subagent_fork（当前 in-flight 轮不应进入子账本）
      await prompt(base, id, "now fork it");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "completed");

      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      const events = await ledger(parentDir);
      const start = events.find((e) => e.type === "subagent/start");
      expect(start?.data).toMatchObject({ name: "agent-1", fork: true, callId: "call-fork" });
      const runId = String(start?.data.childSessionId);
      const childEvents = await ledger(path.join(parentDir, "subagents", runId));
      const childUsers = childEvents
        .filter((e) => e.type === "user/message")
        .map((e) => String(e.data.content));
      // 前缀：父的 seed 轮进来了；in-flight 的「now fork it」没有
      expect(childUsers.some((content) => content.includes("seed history"))).toBe(true);
      expect(childUsers.some((content) => content.includes("now fork it"))).toBe(false);
      // 子任务正文在末尾、带 spawn 式首句前缀（续跑在前缀之上）
      expect(childUsers[childUsers.length - 1]).toContain("continue from here");
      // 子代理前导照常写在 fork 前缀之后
      const keys = childEvents
        .filter((e) => e.type === "system/message")
        .map((e) => String(e.data.key));
      expect(keys).toContain("subagent/preamble");
      const preambleIndex = childEvents.findIndex(
        (e) => e.type === "system/message" && e.data.key === "subagent/preamble",
      );
      const seedIndex = childEvents.findIndex(
        (e) => e.type === "user/message" && String(e.data.content).includes("seed history"),
      );
      expect(preambleIndex).toBeGreaterThan(seedIndex);
      // 子账本 header 记 parentSession / parentToolCallId
      const childLog = await fs.readFile(
        path.join(parentDir, "subagents", runId, SESSION_LOG_FILE),
        "utf8",
      );
      const childHeader = JSON.parse(childLog.split("\n")[0] as string) as {
        parentSession: string;
        parentToolCallId: string;
      };
      expect(childHeader.parentSession).toBe(id);
      expect(childHeader.parentToolCallId).toBe("call-fork");
    } finally {
      await close();
    }
  }, 30000);

  it("E: 带 skills 白名单的工种 dispatch → 子账本首行 header.subagent.skills（宿主写入端到端，盲审 P2-1）", async () => {
    const dataDir = path.join(root, "data-e");
    const { server, base, close } = await makeServerAt(dataDir, SCENARIO_E);
    try {
      const cwd = path.join(root, "proj-e");
      const agentsDir = path.join(cwd, ".henira", "agents");
      await fs.mkdir(agentsDir, { recursive: true });
      await fs.writeFile(
        path.join(agentsDir, "skilled.md"),
        "---\ndescription: Skilled worker\nskills: [alpha, beta]\n---\nDo skilled work.\n",
        "utf8",
      );
      const id = await createSession(base, cwd);
      await prompt(base, id, "start work");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "completed");

      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      const start = (await ledger(parentDir)).find((e) => e.type === "subagent/start");
      expect(start?.data).toMatchObject({ agent: "skilled" });
      const runId = String(start?.data.childSessionId);
      // 子账本首行 header：skills 白名单经宿主写入（解析终值透传链的最后一跳）
      const childLog = await fs.readFile(
        path.join(parentDir, "subagents", runId, SESSION_LOG_FILE),
        "utf8",
      );
      const childHeader = JSON.parse(childLog.split("\n")[0] as string) as {
        subagent?: { agent?: string; skills?: string[] };
      };
      expect(childHeader.subagent?.agent).toBe("skilled");
      expect(childHeader.subagent?.skills).toEqual(["alpha", "beta"]);
      // 工种正文经同链落 role 块（skilled.md 有正文）
      const childEvents = await ledger(path.join(parentDir, "subagents", runId));
      expect(
        childEvents.some((e) => e.type === "system/message" && e.data.key === "subagent/role"),
      ).toBe(true);
    } finally {
      await close();
    }
  }, 30000);

  it("J: commands 键解析三态 + hint——在订 childEntry / 已结算路径派生 / 未知 id / 不误挂载", async () => {
    const dataDir = path.join(root, "data-j");
    // 用户级插件包命令（造数据同 server.test.ts 命令面冒烟）：挂载前落盘——父装配、
    // 子装配、直读兜底三路同源发现
    const cmdDir = path.join(dataDir, "plugins", "mock-cmds", "1.0.0", "commands");
    await fs.mkdir(cmdDir, { recursive: true });
    await fs.writeFile(
      path.join(cmdDir, "deploy.md"),
      '---\ndescription: Deploy the mock service\nargument-hint: "[环境]"\n---\n\nDeploy to $ARGUMENTS.\n',
      "utf8",
    );
    const { server, base, close } = await makeServerAt(dataDir, [
      hangChildRoute("slow", "take forever"), // 子代理挂起：留出稳定的「在订」窗口
    ]);
    try {
      const cwd = path.join(root, "proj-j");
      await fs.mkdir(cwd, { recursive: true });
      const id = await createSession(base, cwd);
      await prompt(base, id, "go");
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "running");
      const runId = (await listSubagents(base, id))[0]?.childSessionId as string;

      // ── 态 1：在订 childEntry 命中 ──────────────────────────────
      // 在订确认：子会话快照经 childEntry 可读（REST 子会话活态源）。
      // 并行满载下 mount 滞后于 start 投影——先等 childEntry 在订再断言快照（K 景同款加固）
      await vi.waitFor(() => {
        expect(server.registry.childEntry(runId)).toBeDefined();
      });
      const snapRes = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/snapshot`);
      expect(snapRes.status).toBe(200);
      expect(server.registry.childEntry(runId)).toBeDefined();
      const liveRes = await fetch(`${base}/api/sessions/${runId}/commands`);
      expect(liveRes.status).toBe(200);
      const live = (await liveRes.json()) as { commands: { name: string }[] };
      const liveNames = live.commands.map((c) => c.name);
      expect(liveNames).toContain("plugin"); // builtin 恒在
      expect(liveNames).toContain("deploy"); // 用户级包命令被发现
      // hint 形态同结果。客户端契约（command-face）：路径 id = 子会话，?subagent= 捎父 id；
      // 字面形（路径 = 父、hint = runId）同表——两读法都不得把表弄空
      const clientHintRes = await fetch(`${base}/api/sessions/${runId}/commands?subagent=${id}`);
      expect(clientHintRes.status).toBe(200);
      const clientHint = (await clientHintRes.json()) as { commands: { name: string }[] };
      expect(clientHint.commands.map((c) => c.name)).toEqual(liveNames);
      const literalHintRes = await fetch(`${base}/api/sessions/${id}/commands?subagent=${runId}`);
      expect(literalHintRes.status).toBe(200);
      const literalHint = (await literalHintRes.json()) as { commands: { name: string }[] };
      expect(literalHint.commands.map((c) => c.name)).toEqual(liveNames);

      // ── 态 2：已结算 + 路径派生（childEntry 随结算 dispose 摘除）──
      const interruptRes = await fetch(`${base}/api/sessions/${id}/subagents/${runId}/interrupt`, {
        method: "POST",
      });
      expect(((await interruptRes.json()) as { ok: boolean }).ok).toBe(true);
      await waitFor(async () => (await listSubagents(base, id))[0]?.status === "cancelled");
      // 收尾窗口（settled 已落账、句柄未 dispose）有界：等 #children 真摘除再断言
      await waitFor(async () => server.registry.childEntry(runId) === undefined);
      // 存在性闸的事实基础：子会话账本真实住在父目录 subagents/<runId>/（路径派生 /
      // 直读兜底都按这个住址找）
      const parentDir = (await server.registry.resolveSessionDir(id)) as string;
      expect(
        await fs
          .stat(path.join(parentDir, "subagents", runId, SESSION_LOG_FILE))
          .then(() => true)
          .catch(() => false),
      ).toBe(true);
      const settledRes = await fetch(`${base}/api/sessions/${runId}/commands`);
      expect(settledRes.status).toBe(200);
      const settled = (await settledRes.json()) as { commands: { name: string }[] };
      expect(settled.commands.length).toBeGreaterThan(0);
      expect(settled.commands.map((c) => c.name)).toContain("plugin");
      // 已结算子 id 照常展开（路径找父 → 父装配命令表；用户命令命中 200 展开文）
      const expandRes = await fetch(`${base}/api/sessions/${runId}/commands/expand`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "deploy", args: "staging" }),
      });
      expect(expandRes.status).toBe(200);
      expect(((await expandRes.json()) as { text: string }).text).toBe("Deploy to staging.");
      // hint 形态在已结算态真走 hint 支（验「该父名下确有此子账本」）——同结果
      const settledHintRes = await fetch(`${base}/api/sessions/${runId}/commands?subagent=${id}`);
      expect(settledHintRes.status).toBe(200);
      const settledHint = (await settledHintRes.json()) as { commands: { name: string }[] };
      expect(settledHint.commands.map((c) => c.name)).toEqual(settled.commands.map((c) => c.name));

      // ── 态 3：未知 id（存在性闸：不把全局表发给任意 id）──────────
      const unknownRes = await fetch(`${base}/api/sessions/no-such-id/commands`);
      expect(((await unknownRes.json()) as { commands: string[] }).commands).toEqual([]);
      const unknownExpand = await fetch(`${base}/api/sessions/no-such-id/commands/expand`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "deploy" }),
      });
      expect(unknownExpand.status).toBe(404);

      // ── 态 4：不误挂载——子 id 键解析/展开不把 runId 挂成顶层会话 ──
      expect(server.registry.childEntry(runId)).toBeUndefined(); // 结算后状态不变（仍摘除）
      const sessions = (await (await fetch(`${base}/api/sessions`)).json()) as { id: string }[];
      expect(sessions.some((s) => s.id === runId)).toBe(false);
    } finally {
      await close();
    }
  }, 30000);

  it("K: 子会话权限允许区——GET/撤销读子账本：delegation 规则可见、撤销落子账本、父不受影响", async () => {
    // 口径（2026-12-16 拍板「子会话 permissions 读子自己的账本」）：键解析 = 顶层 get →
    // childEntry 在订子会话 → 都没有再 attach（顶层语义不变）。挂载中的子会话：GET 快照的
    // session.rules 来自子账本（含派发时从父种子的 delegation 规则）；POST revoke 往子账本
    // 追加 approval/revoked{scope:"session"}，再 GET 对应规则消失；父允许区不受子撤销影响。
    // 未挂载（已结算摘除）的子会话缺席——审批视图要装配态，404 由客户端允许区优雅降级，
    // 子 id 绝不误 attach 成顶层会话。
    const dataDir = path.join(root, "data-k");
    const cwd = path.join(root, "proj-k");
    await fs.mkdir(cwd, { recursive: true });
    // 规则级种子：命令类工具的 scope:"session" 允许落 rule（R198 粒度——折叠进
    // session.rules 而非 tools），允许区断言得以写清匹配字段
    const seededRule = {
      match: { tool: "bash", commandExact: "echo seeded-ok" },
      decision: "allow" as const,
    };
    let parentSessionId = "";
    // 第一程：只建会话（写 header），随后停机做账本手术（E 景同款）
    {
      const { base, close } = await makeServerAt(dataDir, []);
      parentSessionId = await createSession(base, cwd);
      await close();
    }
    const parentDir = path.join(dataDir, "projects", projectKey(cwd), "sessions", parentSessionId);
    const lines = (await fs.readFile(path.join(parentDir, SESSION_LOG_FILE), "utf8"))
      .split("\n")
      .filter((line) => line.trim() !== "");
    // 第一程只建了会话（账本仅有 header 行）——seq 从 0 起算
    const lastSeq = (() => {
      const last = JSON.parse(lines[lines.length - 1] as string) as { seq?: number };
      return typeof last.seq === "number" ? last.seq : 0;
    })();
    // 父会话曾点过「本会话允许此命令」（asked + decided{scope:"session", rule} 审计对）
    const seedEvents = [
      {
        type: "approval/asked",
        seq: lastSeq + 1,
        time: Date.now(),
        data: {
          turn: "t-old",
          step: 1,
          requestId: "seed-1",
          callId: "seed-call-1", // 现行 schema 必带（读路 data 形状闸，2026-12-15 修复批 #2）
          tool: "bash",
          argsDigest: "{}",
        },
      },
      {
        type: "approval/decided",
        seq: lastSeq + 2,
        time: Date.now(),
        data: {
          turn: "t-old",
          step: 1,
          requestId: "seed-1",
          decision: "allowed-once",
          scope: "session",
          rule: seededRule,
        },
      },
    ];
    await fs.appendFile(
      path.join(parentDir, SESSION_LOG_FILE),
      `${seedEvents.map((event) => JSON.stringify(event)).join("\n")}\n`,
      "utf8",
    );

    // 第二程：派发子代理并挂住（B 景同款 hang route——子保持 running、childEntry 在订）
    const { server, base, close } = await makeServerAt(dataDir, [
      hangChildRoute("slow", "take forever"),
    ]);
    try {
      await prompt(base, parentSessionId, "go");
      await waitFor(
        async () => (await listSubagents(base, parentSessionId))[0]?.status === "running",
      );
      const runId = (await listSubagents(base, parentSessionId))[0]?.childSessionId as string;
      // 并行满载下 mount（全套插件装配）滞后于 start 事件投影——轮询等在订（2026-12-17
      // hooks 批加固：此断言曾三跑两红，非产物缺陷而是竞速）
      await vi.waitFor(() => {
        expect(server.registry.childEntry(runId)).toBeDefined(); // 在订确认（J 景同款活态源）
      });

      type PermSnapshot = {
        session: {
          rules: Array<{ match: { tool: string; commandExact?: string }; decision: string }>;
          tools: string[];
        };
        project: unknown[];
        global: unknown[];
      };

      // ── GET 子会话允许区：读子账本，delegation 种的规则折叠可见 ──
      const childRes = await fetch(`${base}/api/sessions/${runId}/permissions`);
      expect(childRes.status).toBe(200);
      const childSnap = (await childRes.json()) as PermSnapshot;
      expect(childSnap.session.rules).toHaveLength(1);
      expect(childSnap.session.rules[0]).toEqual({
        match: { tool: "bash", commandExact: "echo seeded-ok" },
        decision: "allow",
      });
      expect(childSnap.session.tools).toEqual([]); // 父只种了规则级 → 工具级桶空
      expect(childSnap.project).toEqual([]);
      expect(childSnap.global).toEqual([]);
      // 子账本直读对照（E 景读法）：GET 折叠的就是这份账本——种子带 source:"delegation"
      const childEvents = await ledger(path.join(parentDir, "subagents", runId));
      const seeds = childEvents.filter(
        (event) => event.type === "approval/decided" && event.data.source === "delegation",
      );
      expect(seeds).toHaveLength(1);
      expect(seeds[0]?.data).toMatchObject({
        decision: "allowed-once",
        scope: "session",
        turn: "spawn",
        rule: seededRule,
      });

      // ── POST 撤销（空 body = 清空）：往子账本追加 approval/revoked{scope:"session"} ──
      const revokeRes = await fetch(`${base}/api/sessions/${runId}/permissions/session/revoke`, {
        method: "POST",
      });
      expect(revokeRes.status).toBe(200);
      expect(((await revokeRes.json()) as { ok: boolean }).ok).toBe(true);
      // 再 GET：子允许区已空
      const childAfter = (await (
        await fetch(`${base}/api/sessions/${runId}/permissions`)
      ).json()) as PermSnapshot;
      expect(childAfter.session).toEqual({ rules: [], tools: [] });
      // 撤销审计落在子账本：revoked{scope:"session"}，空 body = 无 tool/rule 键
      const childAfterEvents = await ledger(path.join(parentDir, "subagents", runId));
      const revokes = childAfterEvents.filter((event) => event.type === "approval/revoked");
      expect(revokes).toHaveLength(1);
      expect(revokes[0]?.data).toEqual({ scope: "session" });

      // ── 父允许区不受影响：父的规则仍在、父账本无 revoked（撤销只落子账本）──
      const parentSnap = (await (
        await fetch(`${base}/api/sessions/${parentSessionId}/permissions`)
      ).json()) as PermSnapshot;
      expect(parentSnap.session).toEqual({
        rules: [{ match: { tool: "bash", commandExact: "echo seeded-ok" }, decision: "allow" }],
        tools: [],
      });
      expect((await ledger(parentDir)).some((event) => event.type === "approval/revoked")).toBe(
        false,
      );

      // ── 未挂载子会话缺席：结算摘除后 runId 打允许区 404（不误 attach 成顶层会话）──
      const interruptRes = await fetch(
        `${base}/api/sessions/${parentSessionId}/subagents/${runId}/interrupt`,
        { method: "POST" },
      );
      expect(((await interruptRes.json()) as { ok: boolean }).ok).toBe(true);
      await waitFor(
        async () => (await listSubagents(base, parentSessionId))[0]?.status === "cancelled",
      );
      await waitFor(async () => server.registry.childEntry(runId) === undefined);
      expect((await fetch(`${base}/api/sessions/${runId}/permissions`)).status).toBe(404);
    } finally {
      await close();
    }
  }, 30000);
});
