// server e2e（真 HTTP + 真 SSE + mock LLM 全引擎装配）：判据①多客户端 / ②断线重连审批重放 /
// ⑤回环三件套，另锁 REST 面 / 设置与凭据 / 文件围栏 / 握手文件生命周期 / 中断冻结。

import { spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import { createServer as createHttpServer } from "node:http";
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
import type {
  ConfigService,
  GoalService,
  LlmService,
  ServerFrame,
  ToolContext,
  WorkspaceFileContent,
} from "@henira/protocol";
import { QUESTION_CUSTOM_MAX, WORKSPACE_FILE_MAX_BYTES } from "@henira/protocol";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type HeniraServer, type ServerOptions } from "./server.js";
import { serverVersion } from "./session-registry.js";

interface Ctx {
  server: HeniraServer;
  base: string;
  cleanup: () => Promise<void>;
}

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-server-test-"));
});

afterAll(async () => {
  // 各测试自行 cleanup；root 兜底
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const llmStub = (service: LlmService): ServiceDefinition<LlmService> => ({
  name: "llm",
  start: () => service,
});

async function makeServer(
  script: readonly MockEntry[],
  opts?: {
    token?: string;
    dictionary?: ServerOptions["dictionary"];
    plugins?: ServerOptions["plugins"];
  },
): Promise<Ctx & { mock: { requests: readonly unknown[] }; globalDir: string; dataDir: string }> {
  const { mockLlm } = await import("@henira/llm-mock");
  const mock = mockLlm(script);
  const dataDir = path.join(root, `data-${Math.random().toString(36).slice(2, 8)}`);
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  // mock 模型默认配置（无它回合死于 NoDefaultModelError——引擎消息英文，D-050 第 2 款）
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  const server = await createServer({
    dataDir,
    globalDir,
    token: opts?.token,
    llm: llmStub(mock.service),
    dictionary: opts?.dictionary,
    plugins: opts?.plugins,
  });
  return {
    server,
    base: server.url,
    mock,
    globalDir,
    dataDir,
    cleanup: async () => {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

/** SSE 订阅者：真 HTTP 读 text/event-stream，帧入 sink；返回关闭函数 */
function subscribe(base: string, sink: ServerFrame[], signal?: AbortSignal): void {
  void (async () => {
    try {
      const res = await fetch(`${base}/api/events`, { signal });
      const reader = res.body?.getReader();
      if (reader === undefined) return;
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf("\n\n");
        while (index !== -1) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          for (const line of chunk.split("\n")) {
            if (line.startsWith("data: ")) {
              sink.push(JSON.parse(line.slice(6)) as ServerFrame);
            }
          }
          index = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // 断开（stop / abort / 溢出）——volatile 契约：客户端重连重拉
    }
  })();
}

/** 轮询等待谓词成立（CI 纪律：异步断言禁固定 sleep；fn 可同步可异步——async 返回值必须
 *  await，否则 promise 对象恒 ≠ undefined 会立即假通过，R127 教训；返回类型自动剥 undefined） */
async function waitFor<RT>(
  fn: () => RT,
  timeoutMs = 5000,
): Promise<Exclude<Awaited<RT>, undefined>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value as Exclude<Awaited<RT>, undefined>;
    if (Date.now() > deadline) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

function framesFor(sink: ServerFrame[], sessionId: string): ServerFrame[] {
  return sink.filter(
    (f) => (f.kind === "snapshot" || f.kind === "delta") && f.sessionId === sessionId,
  );
}

async function createSession(base: string, cwd?: string): Promise<string> {
  const res = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cwd === undefined ? {} : { cwd }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

describe("回环三件套（判据⑤）", () => {
  it("只绑 127.0.0.1 + 随机端口 + Host/Origin 校验：恶意 Origin 403、正常连接 200", async () => {
    const { server, base, cleanup } = await makeServer([]);
    try {
      expect(server.port).not.toBe(0); // 随机端口已分配
      expect(new URL(server.url).hostname).toBe("127.0.0.1"); // 只绑回环
      const good = await fetch(`${base}/api/server/info`);
      expect(good.status).toBe(200);
      const evil = await fetch(`${base}/api/server/info`, {
        headers: { origin: "http://evil.example" }, // 恶意网页把域名解析到 127.0.0.1 冒充
      });
      expect(evil.status).toBe(403);
    } finally {
      await cleanup();
    }
  });

  it("可选 token 位：HENIRA_SERVER_TOKEN 语义——无 token 401、Bearer 200、?token= 200", async () => {
    const { server, base, cleanup } = await makeServer([], { token: "secret-token" });
    try {
      expect((await fetch(`${base}/api/server/info`)).status).toBe(401);
      expect(
        (
          await fetch(`${base}/api/server/info`, {
            headers: { authorization: "Bearer secret-token" },
          })
        ).status,
      ).toBe(200);
      expect((await fetch(`${base}/api/server/info?token=secret-token`)).status).toBe(200);
      expect(server.token).toBe("secret-token"); // server.json 携带（客户端发现）
    } finally {
      await cleanup();
    }
  });
});

describe("回合全链（mock LLM + 真 HTTP）", () => {
  it("prompt → SSE 增量帧到齐（用户行 / 助手流式 / 落定）→ busy 落 false；seq 单调（断档不猜的服务端半边）", async () => {
    // 慢速流（块间 30ms > 16ms 攒批窗）：中途增量以 row.delta 到达，尾段被账本落定整行替换
    const slowStream = async function* () {
      yield mockText("你好");
      await new Promise((r) => setTimeout(r, 30));
      yield mockText("，世界");
      await new Promise((r) => setTimeout(r, 30));
      yield mockUsage({ inputTokens: 1, outputTokens: 2 });
      yield mockFinish("stop");
    };
    const { base, cleanup } = await makeServer([slowStream]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      const res = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "打招呼" }),
      });
      const receipt = (await res.json()) as { queued: boolean; id: string | null };
      expect(receipt).toEqual({ queued: false, id: null }); // 闲时直跑

      await waitFor(() => {
        const frames = framesFor(sink, id);
        const ended = frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return ended ? frames : undefined;
      });

      const frames = framesFor(sink, id);
      const ops = frames.flatMap((f) => (f.kind === "delta" ? [f.delta.op] : []));
      expect(ops).toContain("row.appended"); // 用户行
      expect(ops).toContain("row.delta"); // 流式碎片
      // seq 单调：同会话 delta 帧连续 +1
      const seqs = frames.flatMap((f) => (f.kind === "delta" ? [f.seq] : []));
      for (let i = 1; i < seqs.length; i++) {
        expect(seqs[i]).toBe(seqs[i - 1] + 1);
      }
      // 快照帧水位 ≤ 首个增量帧水位（先连后 prompt，快照先到）
      const snapshot = frames.find((f) => f.kind === "snapshot");
      expect(snapshot).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it("判据①：两个网页同时连接同一会话，增量都到达", async () => {
    const { base, cleanup } = await makeServer([[mockText("回复"), mockFinish("stop")]]);
    const sinkA: ServerFrame[] = [];
    const sinkB: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sinkA);
      subscribe(base, sinkB);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问" }),
      });
      const rowsOf = (sink: ServerFrame[]): string[] | undefined => {
        const frames = framesFor(sink, id);
        const userAppended = frames.some(
          (f) => f.kind === "delta" && f.delta.op === "row.appended" && f.delta.row.kind === "user",
        );
        const ended = frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return userAppended && ended ? ["ok"] : undefined;
      };
      await Promise.all([waitFor(() => rowsOf(sinkA)), waitFor(() => rowsOf(sinkB))]);
      expect(sinkA.some((f) => f.kind === "delta")).toBe(true);
      expect(sinkB.some((f) => f.kind === "delta")).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("R176：sessions.changed 只随列表事实变化发（建/删/目录），流式增量不发", async () => {
    const { base, cleanup } = await makeServer([[mockText("回复"), mockFinish("stop")]]);
    const sink: ServerFrame[] = [];
    const controller = new AbortController();
    try {
      subscribe(base, sink, controller.signal);
      await waitFor(() => (sink.some((f) => f.kind === "connected") ? true : undefined));
      // 建会话 → 列表事实变（快照之外另有全局信号）
      const id = await createSession(base);
      await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
      // 流式窗口清零：此后只该有增量帧，列表信号一帧都不许有
      sink.length = 0;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问一句" }),
      });
      await waitFor(() => {
        const ended = framesFor(sink, id).some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return ended ? true : undefined;
      });
      expect(sink.some((f) => f.kind === "sessions.changed")).toBe(false);
      // 删会话 → 信号
      sink.length = 0;
      const del = await fetch(`${base}/api/sessions/${id}`, { method: "DELETE" });
      expect(del.status).toBe(200);
      await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
      // 目录登记增 → 信号
      sink.length = 0;
      const cwd = await fs.mkdtemp(path.join(root, "r176-dir-"));
      const addRes = await fetch(`${base}/api/dirs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd }),
      });
      expect(addRes.status).toBe(200);
      await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
    } finally {
      controller.abort();
      await cleanup();
    }
  });

  it("plugins.changed 随插件管理动作发（启停/选项/卸载），失败路不发", async () => {
    const { base, cleanup } = await makeServer([[mockText("回复"), mockFinish("stop")]]);
    const sink: ServerFrame[] = [];
    const controller = new AbortController();
    try {
      subscribe(base, sink, controller.signal);
      await waitFor(() => (sink.some((f) => f.kind === "connected") ? true : undefined));
      const pluginsSignal = (): boolean => sink.some((f) => f.kind === "plugins.changed");
      // 外圈官方件启停 → 信号（两条臂各一发：先停再启）
      sink.length = 0;
      const off = await fetch(`${base}/api/plugins/plugin-fs/enabled`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      expect(off.status).toBe(200);
      await waitFor(() => (pluginsSignal() ? true : undefined));
      sink.length = 0;
      const on = await fetch(`${base}/api/plugins/plugin-fs/enabled`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(on.status).toBe(200);
      await waitFor(() => (pluginsSignal() ? true : undefined));
      // 选项写入 → 信号
      sink.length = 0;
      const opt = await fetch(`${base}/api/plugins/plugin-web/options`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ options: { searchProvider: "none" } }),
      });
      expect(opt.status).toBe(200);
      await waitFor(() => (pluginsSignal() ? true : undefined));
      // 失败路不发：未知 id 启停（404 级）与官方件卸载拒绝都不产生图事实变
      sink.length = 0;
      const ghost = await fetch(`${base}/api/plugins/no-such-plugin/enabled`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      expect(ghost.status).toBe(404);
      const guarded = await fetch(`${base}/api/plugins/plugin-fs`, { method: "DELETE" });
      expect([403, 404]).toContain(guarded.status);
      // 流式回合也不发（与 sessions.changed 同纪律：行投影增量绝不带插件信号）
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问一句" }),
      });
      await waitFor(() => {
        const ended = framesFor(sink, id).some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return ended ? true : undefined;
      });
      expect(pluginsSignal()).toBe(false);
    } finally {
      controller.abort();
      await cleanup();
    }
  });

  it("R206 审查：自动放行只落 decided（无 asked）——不发 sessions.changed", async () => {
    const { server, base, cleanup } = await makeServer([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("已处理"), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const controller = new AbortController();
    try {
      const id = await createSession(base);
      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-write",
          description: "demo write tool (auto-allowed in full mode)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "written" }),
        });
      subscribe(base, sink, controller.signal);
      await waitFor(() => (sink.some((f) => f.kind === "connected") ? true : undefined));
      sink.length = 0;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "写文件", permissionMode: "full" }),
      });
      await waitFor(() => {
        const ended = framesFor(sink, id).some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return ended ? true : undefined;
      });
      // 自动 decided 不产生/消除挂起行 → 徽标没变 → 列表信号一帧都不许有
      expect(sink.some((f) => f.kind === "sessions.changed")).toBe(false);
      // 对照：工具确实执行（full 自动放行生效，不是回合没跑）。孤儿 decided 不投影审批行，
      // 所以检查工具行而不是 approval 行。
      const snap = await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json();
      const rows = (snap as { rows: { kind: string; status?: string }[] }).rows;
      expect(rows.some((r) => r.kind === "tool" && r.status === "done")).toBe(true);
    } finally {
      controller.abort();
      await cleanup();
    }
  });

  it("判据②：审批挂起 → 新客户端重连快照即见审批行（重放）→ REST 收答 → 回合继续", async () => {
    // 非并发安全工具 → 默认放行层不适用 → approval/request 缝 → answerer（server InteractionService）
    const { server, base, cleanup } = await makeServer([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("已处理"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      sink.length = 0; // 只留 prompt 之后的帧（审批出现/收口信号）
      // 注册非并发安全工具（缺省注册表不自带工具——宿主组合面）
      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-write",
          description: "demo write tool (requires approval)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "written" }),
        });
      const promptRes = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "写文件" }),
      });
      expect(promptRes.status).toBe(200);

      // 首个客户端看到挂起审批行
      const pendingRow = await waitFor(() => {
        for (const f of framesFor(sink, id)) {
          if (
            f.kind === "delta" &&
            f.delta.op === "row.appended" &&
            f.delta.row.kind === "approval"
          ) {
            return f.delta.row;
          }
        }
        return undefined;
      });
      expect(pendingRow).toMatchObject({ status: "pending", toolName: "demo-write" });

      // D-089：挂起审批 = 列表事实变——sessions.changed 到达，摘要带 pendingInteraction
      await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
      const pendingList = (await (await fetch(`${base}/api/sessions`)).json()) as {
        id: string;
        pendingInteraction?: { kind: string; count: number };
      }[];
      expect(pendingList.find((summary) => summary.id === id)?.pendingInteraction).toEqual({
        kind: "approval",
        count: 1,
      });

      // 断线重连（判据②本体）：新客户端首帧快照即携带挂起审批行
      const reconnect: ServerFrame[] = [];
      subscribe(base, reconnect);
      const replayed = await waitFor(() => {
        const snapshot = reconnect.find(
          (f): f is Extract<ServerFrame, { kind: "snapshot" }> =>
            f.kind === "snapshot" && f.sessionId === id,
        );
        if (snapshot === undefined) return undefined;
        const row = snapshot.snapshot.rows.find(
          (r): r is Extract<import("@henira/protocol").Row, { kind: "approval" }> =>
            r.kind === "approval" && r.status === "pending",
        );
        return row;
      });
      expect(replayed).toMatchObject({ status: "pending" });

      // REST 收答（先答者赢）→ 回合继续 → 收尾
      sink.length = 0; // 只留收口后的帧
      const settle = await fetch(`${base}/api/sessions/${id}/approvals/${pendingRow.requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "rejected" }),
      });
      expect(((await settle.json()) as { applied: boolean }).applied).toBe(true);
      expect(
        (
          await fetch(`${base}/api/sessions/${id}/approvals/${pendingRow.requestId}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ decision: "allowed-once" }),
          })
        ).status,
      ).toBe(200); // 幂等：迟到答案不炸（applied=false 语义在 interaction 层）

      await waitFor(() => {
        const frames = framesFor(sink, id);
        const settled = frames.some(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "row.upserted" &&
            f.delta.row.kind === "approval" &&
            f.delta.row.status === "settled",
        );
        const ended = frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return settled && ended ? true : undefined;
      });
      // D-089：收口同样发 sessions.changed，摘要不再带待处理
      await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
      const settledList = (await (await fetch(`${base}/api/sessions`)).json()) as {
        id: string;
        pendingInteraction?: unknown;
      }[];
      expect(settledList.find((summary) => summary.id === id)?.pendingInteraction).toBeUndefined();
      // 快照终态：审批 settled + 工具行 error（被拒）
      const snap = await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json();
      const rows = (snap as { rows: { kind: string; status?: string }[] }).rows;
      expect(rows.some((r) => r.kind === "approval" && r.status === "settled")).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("提问全链（R184）：挂起行重放 → REST 答题 → 工具结果带 meta；取消 → 错误结果；400/404 分型", async () => {
    const first = JSON.stringify({
      questions: [
        {
          id: "q1",
          question: "选哪个？",
          header: "选择",
          options: [{ label: "甲", description: "快" }, { label: "乙" }],
        },
      ],
    });
    const second = JSON.stringify({
      questions: [{ id: "q2", question: "继续吗？", options: [{ label: "是" }, { label: "否" }] }],
    });
    const { base, cleanup } = await makeServer([
      [mockToolCall("q1", "ask_user", first), mockFinish("tool-calls")],
      [mockText("收到甲"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [mockToolCall("q2", "ask_user", second), mockFinish("tool-calls")],
      [mockText("已取消"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问我问题" }),
      });
      const pending = await waitFor(() => {
        for (const f of framesFor(sink, id)) {
          if (
            f.kind === "delta" &&
            f.delta.op === "row.appended" &&
            f.delta.row.kind === "question"
          ) {
            return f.delta.row;
          }
        }
        return undefined;
      });
      expect(pending).toMatchObject({ status: "pending" });
      expect(pending.questions[0]).toMatchObject({ id: "q1", header: "选择" });
      // D-089：提问挂起同走列表徽标（kind=question）
      const pendingList = (await (await fetch(`${base}/api/sessions`)).json()) as {
        id: string;
        pendingInteraction?: { kind: string; count: number };
      }[];
      expect(pendingList.find((summary) => summary.id === id)?.pendingInteraction).toEqual({
        kind: "question",
        count: 1,
      });

      // 断线重连快照即携带挂起提问行（自足可渲染）
      const snap1 = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { kind: string; status?: string }[];
      };
      expect(snap1.rows.some((r) => r.kind === "question" && r.status === "pending")).toBe(true);

      // body 形状不合规 → 400
      expect(
        (
          await fetch(`${base}/api/sessions/${id}/questions/${pending.requestId}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({}),
          })
        ).status,
      ).toBe(400);

      // 自定义答案超上限 → 400（R186：UI/REST/引擎/账本同源上限，不进账本）
      expect(
        (
          await fetch(`${base}/api/sessions/${id}/questions/${pending.requestId}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              answers: [{ id: "q1", selected: [], custom: "甲".repeat(QUESTION_CUSTOM_MAX + 1) }],
            }),
          })
        ).status,
      ).toBe(400);

      // 答题 → 回合继续
      const answered = await fetch(`${base}/api/sessions/${id}/questions/${pending.requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answers: [{ id: "q1", selected: ["甲"] }] }),
      });
      expect(((await answered.json()) as { applied: boolean }).applied).toBe(true);
      // 幂等：第二次答案不炸（applied=false）
      const again = await fetch(`${base}/api/sessions/${id}/questions/${pending.requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cancelled: true }),
      });
      expect(again.status).toBe(200);
      expect(((await again.json()) as { applied: boolean }).applied).toBe(false);

      // 第一回合收尾（下一 script 段归第二次 prompt）
      await waitFor(() =>
        framesFor(sink, id).some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        )
          ? true
          : undefined,
      );
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "再问一次" }),
      });

      // 第二次提问 → 取消收口
      const pending2 = await waitFor(() => {
        for (const f of framesFor(sink, id)) {
          if (
            f.kind === "delta" &&
            f.delta.op === "row.appended" &&
            f.delta.row.kind === "question" &&
            f.delta.row.requestId !== pending.requestId
          ) {
            return f.delta.row;
          }
        }
        return undefined;
      });
      const cancelled = await fetch(`${base}/api/sessions/${id}/questions/${pending2.requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cancelled: true }),
      });
      expect(((await cancelled.json()) as { applied: boolean }).applied).toBe(true);

      // 未知 requestId → 404（不假成功）
      expect(
        (
          await fetch(`${base}/api/sessions/${id}/questions/not-exist`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cancelled: true }),
          })
        ).status,
      ).toBe(404);

      await waitFor(() => {
        const frames = framesFor(sink, id);
        const settled = frames.filter(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "row.upserted" &&
            f.delta.row.kind === "question" &&
            f.delta.row.status === "settled",
        );
        return settled.length === 2 ? true : undefined;
      });

      // 等两个工具结果落账再拍快照：插件先 append question/settled 再返回工具结果（tool/result
      // 更晚），只等两个 settled 行时快照可能只见第二次 tool/call 行——CI 慢机实锤 flake（R185 审查）
      const snap = await waitFor(async () => {
        const body = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: {
            kind: string;
            status?: string;
            outcome?: string;
            answers?: unknown;
            name?: string;
            output?: { isError: boolean; meta?: Record<string, unknown> };
          }[];
        };
        const toolRows = body.rows.filter((r) => r.kind === "tool" && r.name === "ask_user");
        return toolRows.length === 2 && toolRows.every((r) => r.output !== undefined)
          ? body
          : undefined;
      });
      const questions = snap.rows.filter((r) => r.kind === "question");
      expect(questions).toHaveLength(2);
      expect(questions[0]).toMatchObject({
        status: "settled",
        outcome: "answered",
        answers: [{ id: "q1", selected: ["甲"] }],
      });
      expect(questions[1]).toMatchObject({ status: "settled", outcome: "cancelled" });
      const toolRows = snap.rows.filter((r) => r.kind === "tool" && r.name === "ask_user");
      expect(toolRows).toHaveLength(2);
      expect(toolRows[0]?.output?.isError).toBe(false);
      expect(toolRows[0]?.output?.meta).toMatchObject({ kind: "ask_user" });
      expect(toolRows[1]?.output?.isError).toBe(true);
      // D-089：两道提问都收口 → 列表摘要不再带待处理
      const settledList = (await (await fetch(`${base}/api/sessions`)).json()) as {
        id: string;
        pendingInteraction?: unknown;
      }[];
      expect(settledList.find((summary) => summary.id === id)?.pendingInteraction).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("判据②续（E6）：pending 行带 args 全文；settle scope:'session' → 同工具第二次免审批", async () => {
    const { server, base, cleanup } = await makeServer([
      [
        mockToolCall("c1", "demo-edit", '{"file_path":"a.txt","old_string":"x","new_string":"y"}'),
        mockFinish("tool-calls"),
      ],
      [mockText("第一次完成"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [
        mockToolCall("c2", "demo-edit", '{"file_path":"b.txt","old_string":"p","new_string":"q"}'),
        mockFinish("tool-calls"),
      ],
      [mockText("第二次完成"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const settle = async (sessionId: string, requestId: string, body: object): Promise<boolean> =>
      (
        (await (
          await fetch(`${base}/api/sessions/${sessionId}/approvals/${requestId}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json()) as { applied: boolean }
      ).applied;
    try {
      const id = await createSession(base);
      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-edit",
          description: "demo edit tool (requires approval)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "edited" }),
        });
      subscribe(base, sink); // 先订后发（审查 F12）：asked 抢在连接完成前也走快照帧外的 delta
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "改文件" }),
      });
      const pendingRow = await waitFor(() => {
        for (const f of framesFor(sink, id)) {
          if (
            f.kind === "delta" &&
            f.delta.op === "row.appended" &&
            f.delta.row.kind === "approval"
          ) {
            return f.delta.row;
          }
        }
        return undefined;
      });
      // args 全文进行模型（D-046「挂起自足可渲染」——diff 预览数据源）
      expect(pendingRow).toMatchObject({
        status: "pending",
        toolName: "demo-edit",
        args: { file_path: "a.txt", old_string: "x", new_string: "y" },
      });

      // 本会话允许（scope:'session'）+ 忙时发 prompt2（D-045 队列：回合 1 落定后自动续跑）
      expect(
        await settle(id, pendingRow.requestId, { decision: "allowed-once", scope: "session" }),
      ).toBe(true);
      const prompt2Res = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "再改一次" }),
      });
      expect(((await prompt2Res.json()) as { queued: boolean }).queued).toBe(true);

      // 第二次同工具：折叠命中免审批——不产生新审批行，工具直接执行
      await waitFor(() => {
        const done = framesFor(sink, id).filter(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "row.upserted" &&
            f.delta.row.kind === "tool" &&
            f.delta.row.status === "done",
        ).length;
        return done >= 2 ? true : undefined;
      }, 15000);
      const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { kind: string; status?: string; decision?: string; scope?: string }[];
      };
      expect(snap.rows.filter((r) => r.kind === "approval")).toHaveLength(1); // 无第二次审批
      expect(snap.rows.filter((r) => r.kind === "tool" && r.status === "done")).toHaveLength(2);
      const settledRow = snap.rows.find((r) => r.kind === "approval");
      expect(settledRow).toMatchObject({ decision: "allowed-once", scope: "session" });
    } finally {
      await cleanup();
    }
  });
});

describe("排队卡全链（E1：queue 上投影态）", () => {
  it("忙时 prompt 入队 → SSE state.updated 携带 queue（键级整体替换语义锁）→ snapshot 带队列 → steer 直插入队 → DELETE 摘除（不存在 404）→ 冲刷清空", async () => {
    // 首回合挂住到断言完再放行（确定性：固定 150ms 在慢机上可能先冲刷完 → snapshot 队列已空，
    // CI 实锤过一次；队列语义断言必须在回合未结束时做）
    let releaseSlow: () => void = () => {};
    const slowHeld = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    const slow = async function* () {
      await slowHeld;
      yield mockText("慢回合");
      yield mockUsage({ inputTokens: 1, outputTokens: 1 });
      yield mockFinish("stop");
    };
    const { base, cleanup } = await makeServer([
      slow,
      [mockText("冲刷回合"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [mockText("冲刷二"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第一问" }),
      });
      // 等 busy=true（回合开跑）再忙时投递——确定性信号非 sleep
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === true,
        )
          ? true
          : undefined;
      });
      const res = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "排队的话" }),
      });
      const receipt = (await res.json()) as { queued: boolean; id: string | null };
      expect(receipt.queued).toBe(true);
      expect(receipt.id).not.toBeNull();
      const entryId = receipt.id as string;
      // 语义锁：state.updated 载荷携带 queue（否则键级整体替换会在 busy 翻转时抹掉客户端队列）
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "state.updated" &&
            Array.isArray(f.delta.state.queue) &&
            f.delta.state.queue.some((e) => e.id === entryId),
        )
          ? true
          : undefined;
      });
      // 快照携带队列
      const snapJson = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { queue?: { id: string; steer: boolean }[] };
      };
      expect(snapJson.state.queue?.some((e) => e.id === entryId)).toBe(true);
      // steer:true 直插入队（REST 通道透传——引擎 send({steer}) 底座的传输面半边）
      const resSteer = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "直插的话", steer: true }),
      });
      const receiptSteer = (await resSteer.json()) as { queued: boolean; id: string | null };
      expect(receiptSteer.queued).toBe(true);
      const snapSteer = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { queue?: { id: string; steer: boolean }[] };
      };
      const steerEntry = snapSteer.state.queue?.find((e) => e.id === receiptSteer.id);
      expect(steerEntry?.steer).toBe(true);
      // DELETE 摘除；不存在 404
      expect(
        (await fetch(`${base}/api/sessions/${id}/queue/${entryId}`, { method: "DELETE" })).status,
      ).toBe(200);
      expect(
        (await fetch(`${base}/api/sessions/${id}/queue/q-none`, { method: "DELETE" })).status,
      ).toBe(404);
      releaseSlow(); // 首回合放行 → 队列逐条冲刷
      // 冲刷收尾：队列条目跑完后最终 state busy=false 且 queue 空
      await waitFor(() => {
        const states = framesFor(sink, id).flatMap((f) =>
          f.kind === "delta" && f.delta.op === "state.updated" ? [f.delta.state] : [],
        );
        const last = states.at(-1);
        return last !== undefined && last.busy === false && (last.queue ?? []).length === 0
          ? true
          : undefined;
      });
    } finally {
      await cleanup();
    }
  });
});

describe("中断×队列全链（冻结横幅 + resume 恢复）", () => {
  it("忙时入队 → interrupt → state.updated 携 queuePaused:true 且条目留守（不生而为 abort）→ POST queue/resume → 条目正常回复落账", async () => {
    const { base, cleanup } = await makeServer([
      "hang", // 首回合挂住 → interrupt
      [
        mockText("冻结条目回复"),
        mockUsage({ inputTokens: 1, outputTokens: 1 }),
        mockFinish("stop"),
      ],
    ]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第一问" }),
      });
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === true,
        )
          ? true
          : undefined;
      });
      const res = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "冻结的话" }),
      });
      const receipt = (await res.json()) as { queued: boolean; id: string | null };
      expect(receipt.queued).toBe(true);
      await fetch(`${base}/api/sessions/${id}/interrupt`, { method: "POST" });
      // 语义锁：中断后 state.updated 携 queuePaused:true 且队列留守（冻结态推到客户端）
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "state.updated" &&
            f.delta.state.busy === false &&
            f.delta.state.queuePaused === true &&
            Array.isArray(f.delta.state.queue) &&
            f.delta.state.queue.some((e) => e.id === receipt.id),
        )
          ? true
          : undefined;
      });
      // 冻结期间账本无孤儿 user 行（对照修复前：条目生而为 abort 落账零回复）
      const frozenSnap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { kind: string; text?: string }[];
      };
      expect(frozenSnap.rows.some((r) => r.kind === "user" && r.text === "冻结的话")).toBe(false);
      // resume：等回复行落账（resume 的 drainNext 广播先于新回合 turn/start——
      // 等「队列空+busy=false」会被中间态提前放行，必须等回复行这个确定性信号）
      const resumeRes = await fetch(`${base}/api/sessions/${id}/queue/resume`, {
        method: "POST",
      });
      expect(((await resumeRes.json()) as { ok: boolean }).ok).toBe(true);
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" &&
            f.delta.op === "row.appended" &&
            f.delta.row.kind === "assistant" &&
            f.delta.row.text === "冻结条目回复",
        )
          ? true
          : undefined;
      });
    } finally {
      await cleanup();
    }
  });
});

describe("立即发送抢占全链（promote）", () => {
  it("忙时排两条 → promote 第二条 → 当前回合中断 + 该条先回复 + 首条留守自动续冲 + 全程无冻结横幅", async () => {
    // 半截文本后挂起（被 promote 打断——中断徽章要真实存在，纯 hang 无流式行可标）
    const partialThenHang = ((_req: unknown, signal: AbortSignal) =>
      (async function* () {
        yield mockText("half written...");
        await new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("hung until aborted")), {
            once: true,
          });
        });
      })()) as MockEntry;
    const { base, cleanup } = await makeServer([
      partialThenHang,
      [mockText("被提升回复"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [mockText("留守回复"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    try {
      const id = await createSession(base);
      subscribe(base, sink);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第一问" }),
      });
      await waitFor(() => {
        const frames = framesFor(sink, id);
        return frames.some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === true,
        )
          ? true
          : undefined;
      });
      const r1 = (await (
        await fetch(`${base}/api/sessions/${id}/prompt`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "留守条目" }),
        })
      ).json()) as { id: string | null };
      const r2 = (await (
        await fetch(`${base}/api/sessions/${id}/prompt`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "被提升条目" }),
        })
      ).json()) as { id: string | null };
      expect(r1.id).not.toBeNull();
      expect(r2.id).not.toBeNull();
      // promote 排队中间的第二条
      const res = await fetch(`${base}/api/sessions/${id}/queue/${r2.id}/promote`, {
        method: "POST",
      });
      expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
      // 不存在条目 404
      expect(
        (await fetch(`${base}/api/sessions/${id}/queue/q-none/promote`, { method: "POST" })).status,
      ).toBe(404);
      // 被抢占回合中断标 + 被提升回复先落 + 留守回复续冲（完成判据 = 三者都在场）
      await waitFor(() => {
        const frames = framesFor(sink, id);
        const assistantRows = frames.flatMap((f) =>
          f.kind === "delta" && (f.delta.op === "row.appended" || f.delta.op === "row.upserted")
            ? [f.delta.row]
            : [],
        );
        const hasInterrupted = assistantRows.some(
          (r) => r.kind === "assistant" && r.interrupted === true,
        );
        const hasPromoted = assistantRows.some(
          (r) => r.kind === "assistant" && r.text === "被提升回复",
        );
        const hasKept = assistantRows.some((r) => r.kind === "assistant" && r.text === "留守回复");
        const busyFalse = framesFor(sink, id).some(
          (f) =>
            f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
        );
        return hasInterrupted && hasPromoted && hasKept && busyFalse ? true : undefined;
      });
      // 全程无冻结横幅：queuePaused 从未推 true（抢占瞬态不出去——发布在 clearPause 之后）
      const pausedFrames = framesFor(sink, id).filter(
        (f) =>
          f.kind === "delta" &&
          f.delta.op === "state.updated" &&
          f.delta.state.queuePaused === true,
      );
      expect(pausedFrames).toHaveLength(0);
      // 收口判据用轮询：抢占后「留守续冲」回合可能在上一条 busy=false 之后立刻接棒——
      // 单次快照会撞回合间隙（CI 慢机实锤，E1 同族）；等到真正 idle + 队列空再断言行序
      const snap = await waitFor(async () => {
        const res = await fetch(`${base}/api/sessions/${id}/snapshot`);
        const body = (await res.json()) as {
          state: { queue?: unknown[]; busy: boolean };
          rows: { kind: string; text?: string }[];
        };
        return body.state.busy === false && (body.state.queue ?? []).length === 0
          ? body
          : undefined;
      });
      // user 行次序：第一问 → 被提升条目 → 留守条目（插队实锤）
      const userTexts = snap.rows.filter((r) => r.kind === "user").map((r) => r.text);
      expect(userTexts).toEqual(["第一问", "被提升条目", "留守条目"]);
    } finally {
      await cleanup();
    }
  });
});

describe("轮尾分叉全链（E4：fork REST + 子会话装配）", () => {
  it("POST /fork 缺省复制到最新 → 子会话在册且行 = 前缀；atSeq 越界 400；不存在 404", async () => {
    const { base, cleanup } = await makeServer([
      [mockText("答"), mockUsage({ inputTokens: 1_200, outputTokens: 40 }), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问" }),
      });
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
          rows: { kind: string }[];
        };
        return !snap.state.busy && snap.rows.length >= 2 ? true : undefined;
      });

      const res = await fetch(`${base}/api/sessions/${id}/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(200);
      const forked = (await res.json()) as { ok: boolean; id: string };
      expect(forked.ok).toBe(true);
      expect(forked.id).not.toBe(id);

      // 子会话在册（listSessions 含 child）且行 = 前缀（user + assistant）
      const list = (await (await fetch(`${base}/api/sessions`)).json()) as { id: string }[];
      expect(list.some((s) => s.id === forked.id)).toBe(true);
      const childRows = (await (await fetch(`${base}/api/sessions/${forked.id}/rows`)).json()) as {
        rows: { kind: string; text?: string }[];
      };
      expect(childRows.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
      expect(childRows.rows[0]?.text).toBe("问");

      // 余量读数（§4.11 缺口①）：fork 装配后补跑 restoreContext——首帧快照就带读数，
      // 不再等下一句请求（活态装配有真实工具表，非 partial）
      const childSnap = (await (
        await fetch(`${base}/api/sessions/${forked.id}/snapshot`)
      ).json()) as {
        state?: { context?: { used: number; estimated: boolean; partial?: boolean } };
      };
      expect(childSnap.state?.context?.used).toBe(1_240); // 锚点 1,200 + 携带输出 40
      expect(childSnap.state?.context?.estimated).toBe(false);
      expect(childSnap.state?.context?.partial).toBeUndefined();

      // 子会话可删除：id 是 UUID 形态——删会话的形态闸此前只认 s-…，fork 会话永远删不掉（404）
      expect(forked.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      const delChild = await fetch(`${base}/api/sessions/${forked.id}`, { method: "DELETE" });
      expect(delChild.status).toBe(200);
      expect((await fetch(`${base}/api/sessions/${forked.id}/snapshot`)).status).toBe(404);
      const afterDelete = (await (await fetch(`${base}/api/sessions`)).json()) as {
        id: string;
      }[];
      expect(afterDelete.some((s) => s.id === forked.id)).toBe(false);
      // 路径段滥用仍被闸拦下（不是把闸拆了）
      const hostile = await fetch(`${base}/api/sessions/..%2F..%2Fetc`, { method: "DELETE" });
      expect([400, 404]).toContain(hostile.status);

      // 越界切点 400（ForkCutOutOfRangeError 形状化）
      const bad = await fetch(`${base}/api/sessions/${id}/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ atSeq: 99999 }),
      });
      expect(bad.status).toBe(400);

      // 不存在会话 404
      const missing = await fetch(`${base}/api/sessions/s-nope/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(missing.status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});

describe("REST 面与设置", () => {
  it("设置读写 / 凭据只写不读（D-030）", async () => {
    const { base, cleanup } = await makeServer([]);
    try {
      const put = await fetch(`${base}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "mock/mock-1",
          permissionMode: "full",
          ui: { theme: "dark", preview: { file: "modal" } },
        }),
      });
      expect(put.status).toBe(200);
      const settings = (await (await fetch(`${base}/api/settings`)).json()) as {
        model?: string;
        permissionMode?: string;
        ui?: { theme?: string; preview?: { file?: string; image?: string } };
      };
      expect(settings.model).toBe("mock/mock-1");
      expect(settings.permissionMode).toBe("full");
      expect(settings.ui?.theme).toBe("dark");
      expect(settings.ui?.preview?.file).toBe("modal");

      // 非法权限模式值 400（fail-closed：词表外不入盘，D-080）
      const badMode = await fetch(`${base}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ permissionMode: "yolo" }),
      });
      expect(badMode.status).toBe(400);

      // 预览设置深合并：只改 image 不丢 file（R188）
      await fetch(`${base}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ui: { preview: { image: "panel" } } }),
      });
      const merged = (await (await fetch(`${base}/api/settings`)).json()) as {
        ui?: { preview?: { file?: string; image?: string } };
      };
      expect(merged.ui?.preview).toEqual({ file: "modal", image: "panel" });

      await fetch(`${base}/api/credentials/deepseek`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sk-secret-value" }),
      });
      const settingsAgain = await (await fetch(`${base}/api/settings`)).text();
      expect(settingsAgain).not.toContain("sk-secret-value"); // 明文永不回读
      expect((await fetch(`${base}/api/credentials/deepseek`)).status).toBe(404); // 无 GET 端点
    } finally {
      await cleanup();
    }
  });

  it("prompt 权限模式透传（D-080）：full 落 turn/start 账本；非法值 400", async () => {
    const { base, cleanup, dataDir } = await makeServer([
      [mockText("好"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const cwd = path.join(root, "perm-cwd");
    await fs.mkdir(cwd, { recursive: true });
    try {
      const id = await createSession(base, cwd);
      const res = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "放开做", permissionMode: "full" }),
      });
      expect(res.status).toBe(200);
      // 回合落定后读账本（turn/start 不投影为行——直接读 session.v1.jsonl）
      const ledgerPath = path.join(
        dataDir,
        "projects",
        projectKey(cwd),
        "sessions",
        id,
        SESSION_LOG_FILE,
      );
      await waitFor(async () => {
        try {
          const raw = await fs.readFile(ledgerPath, "utf8");
          return raw.includes('"turn/start"') ? true : undefined;
        } catch {
          return undefined;
        }
      });
      const events = (await fs.readFile(ledgerPath, "utf8"))
        .trimEnd()
        .split("\n")
        .map((l) => JSON.parse(l) as { type: string; data: { permissionMode?: string } });
      const start = events.find((e) => e.type === "turn/start");
      expect(start?.data.permissionMode).toBe("full");
      // 非法值 400（词表外不入引擎，D-080 fail-closed）
      const bad = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "x", permissionMode: "yolo" }),
      });
      expect(bad.status).toBe(400);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("会话列表 updatedAt = 账本 mtime（R189：新活动回顶，非目录 mtime）", async () => {
    const { base, cleanup, dataDir } = await makeServer([]);
    try {
      const a = await createSession(base, dataDir);
      const b = await createSession(base, dataDir);
      const list = async (): Promise<Array<{ id: string; updatedAt: number }>> =>
        (await (await fetch(`${base}/api/sessions`)).json()) as Array<{
          id: string;
          updatedAt: number;
        }>;
      // b 建得晚 → 初次列表 b 在前
      const first = await list();
      expect(first[0]?.id).toBe(b);

      // a 的账本追加活动（mtime 推后；目录 mtime 不随文件追加变化）→ a 回顶
      const logA = path.join(
        dataDir,
        "projects",
        projectKey(dataDir),
        "sessions",
        a,
        SESSION_LOG_FILE,
      );
      const future = new Date(Date.now() + 60_000);
      await fs.utimes(logA, future, future);
      const second = await list();
      expect(second[0]?.id).toBe(a);
      expect(second[0]?.updatedAt).toBeGreaterThan(first[0]?.updatedAt ?? 0);
    } finally {
      await cleanup();
    }
  });

  it("文件列表：会话工作区围栏（越界 400）+ 隐藏项不返", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-cwd-"));
    await fs.writeFile(path.join(cwd, "visible.txt"), "hi");
    await fs.mkdir(path.join(cwd, "sub"));
    await fs.writeFile(path.join(cwd, ".hidden"), "x");
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base, cwd);
      const list = (await (await fetch(`${base}/api/sessions/${id}/files`)).json()) as {
        name: string;
        kind: string;
      }[];
      expect(list.map((e) => e.name).sort()).toEqual(["sub", "visible.txt"]);
      expect((await fetch(`${base}/api/sessions/${id}/files?path=..%2F..`)).status).toBe(400); // 越界拒
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("工作区文件读取（R190）：文本/绝对路径/二进制/截断 + 404/400 矩阵", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-file-cwd-"));
    const note = "alpha\nbeta\n";
    await fs.writeFile(path.join(cwd, "note.txt"), note, "utf8");
    await fs.writeFile(path.join(cwd, "blob.bin"), Buffer.from([0, 1, 2, 3]));
    await fs.writeFile(path.join(cwd, "big.txt"), "a".repeat(WORKSPACE_FILE_MAX_BYTES + 16));
    await fs.writeFile(path.join(cwd, "exact.txt"), "b".repeat(WORKSPACE_FILE_MAX_BYTES));
    await fs.writeFile(path.join(cwd, "big.bin"), Buffer.alloc(WORKSPACE_FILE_MAX_BYTES + 1));
    await fs.mkdir(path.join(cwd, "sub"));
    await fs.writeFile(path.join(cwd, "sub", "deep.txt"), "deep body", "utf8");
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base, cwd);
      const read = (p: string): Promise<Response> =>
        fetch(`${base}/api/sessions/${id}/file?path=${encodeURIComponent(p)}`);
      const text = (await (await read("note.txt")).json()) as WorkspaceFileContent;
      expect(text).toEqual({
        path: path.join(cwd, "note.txt"),
        encoding: "utf8",
        content: note,
        size: Buffer.byteLength(note),
      });
      // 绝对路径（cwd 内）同样可读
      const absolute = (await (
        await read(path.join(cwd, "note.txt"))
      ).json()) as WorkspaceFileContent;
      expect(absolute.content).toBe(note);
      // 二进制 → base64 完整字节
      const bin = (await (await read("blob.bin")).json()) as WorkspaceFileContent;
      expect(bin.encoding).toBe("base64");
      expect([...Buffer.from(bin.content, "base64")]).toEqual([0, 1, 2, 3]);
      // 文本超限：只读前缀（R191）+ 截断 + 总大小如实
      const big = (await (await read("big.txt")).json()) as WorkspaceFileContent;
      expect(big.truncated).toBe(true);
      expect(big.content.length).toBe(WORKSPACE_FILE_MAX_BYTES);
      expect(big.size).toBe(WORKSPACE_FILE_MAX_BYTES + 16);
      // 恰为上限：不标 truncated（边界不误伤）
      const exact = (await (await read("exact.txt")).json()) as WorkspaceFileContent;
      expect(exact.truncated).toBeUndefined();
      expect(exact.content.length).toBe(WORKSPACE_FILE_MAX_BYTES);
      // 相对归一：sub/../ 合法落在围栏内
      expect(((await (await read("sub/../note.txt")).json()) as WorkspaceFileContent).content).toBe(
        note,
      );
      expect(
        ((await (await read("sub/../sub/deep.txt")).json()) as WorkspaceFileContent).content,
      ).toBe("deep body");
      // 二进制超限：残缺字节不可用 → 400
      expect((await read("big.bin")).status).toBe(400);
      expect((await (await read("big.bin")).json()) as { error: string }).toMatchObject({
        error: "file too large to preview",
      });
      // 越界 / 目录 / 不存在 / 缺 path / 未知会话
      expect((await read("../../escape.txt")).status).toBe(400);
      expect((await read("sub")).status).toBe(400);
      expect((await read("nope.txt")).status).toBe(404);
      expect((await fetch(`${base}/api/sessions/${id}/file`)).status).toBe(400);
      expect((await fetch(`${base}/api/sessions/nope/file?path=note.txt`)).status).toBe(404);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("工作区文件读取：历史会话从账本首行 header 取 cwd（不需挂载）", async () => {
    const dataDir = path.join(root, `file-hist-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-file-hist-"));
    await fs.writeFile(path.join(cwd, "old.txt"), "historical body", "utf8");
    const sid = "s-hist0000-abc123";
    const ledgerDir = path.join(dataDir, "projects", "--hist-test--", "sessions", sid);
    await fs.mkdir(ledgerDir, { recursive: true });
    await fs.writeFile(
      path.join(ledgerDir, SESSION_LOG_FILE),
      `${JSON.stringify({ version: 1, id: sid, createdAt: 1, cwd })}\n`,
      "utf8",
    );
    // R191：header.cwd 形状非法（空串）→ 404，不得把围栏根错设成 server 进程 cwd
    const badSid = "s-hist0000-bad999";
    const badDir = path.join(dataDir, "projects", "--hist-test--", "sessions", badSid);
    await fs.mkdir(badDir, { recursive: true });
    await fs.writeFile(
      path.join(badDir, SESSION_LOG_FILE),
      `${JSON.stringify({ version: 1, id: badSid, createdAt: 1, cwd: "" })}\n`,
      "utf8",
    );
    const server = await createServer({
      dataDir,
      globalDir,
      llm: llmStub(mockLlm([]).service),
    });
    try {
      const res = await fetch(`${server.url}/api/sessions/${sid}/file?path=old.txt`);
      expect(res.status).toBe(200);
      expect(((await res.json()) as WorkspaceFileContent).content).toBe("historical body");
      expect((await fetch(`${server.url}/api/sessions/${badSid}/file?path=old.txt`)).status).toBe(
        404,
      );
    } finally {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("工作区文件读取：符号链接逃逸被 realpath 复核拦下（平台无 symlink 权限则跳过）", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-file-link-"));
    const outside = await fs.mkdtemp(path.join(tmpdir(), "henira-file-outside-"));
    await fs.writeFile(path.join(outside, "secret.txt"), "secret", "utf8");
    const made = await fs
      .symlink(path.join(outside, "secret.txt"), path.join(cwd, "link.txt"), "file")
      .then(() => true)
      .catch(() => false);
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base, cwd);
      if (!made) return; // Windows 未开开发者模式：跳过（CI Linux 覆盖）
      const res = await fetch(`${base}/api/sessions/${id}/file?path=link.txt`);
      expect(res.status).toBe(400);
      expect((await res.json()) as { error: string }).toMatchObject({
        error: "path escapes session workspace",
      });
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
      await fs.rm(outside, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("模型目录收敛批：闸门（无 key/缺地址不可选）+ 连接种地址 + 条目显示名/徽章位", async () => {
    const { base, cleanup, globalDir } = await makeServer([]);
    try {
      // 手写 models.json 但无凭据 → 闸门拦下（不能跑的厂商不进选择器）
      await fs.writeFile(
        path.join(globalDir, "models.json"),
        JSON.stringify({
          providers: {
            deepseek: { baseUrl: "https://api.deepseek.com" },
          },
        }),
        "utf8",
      );
      const gated = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, unknown>;
      };
      expect(gated.providers.deepseek).toBeUndefined(); // 无 key → 不出现

      // 连接（只填 key）→ 快照 endpoint 种进 models.json + 选择器并入带显示名/徽章位
      const put = await fetch(`${base}/api/providers/deepseek/connect`, {
        method: "PUT",
        body: JSON.stringify({ key: "sk-test-secret-123" }),
      });
      expect(put.status).toBe(200);
      const modelsFile = JSON.parse(
        await fs.readFile(path.join(globalDir, "models.json"), "utf8"),
      ) as { providers?: Record<string, { baseUrl?: string }> };
      expect(modelsFile.providers?.deepseek?.baseUrl).toBe("https://api.deepseek.com"); // 目录种子
      const catalog = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<
          string,
          {
            baseUrl?: string;
            reasoning?: string;
            models?: Array<{
              id: string;
              name?: string;
              contextWindow?: number;
              vision?: boolean;
              reasoning?: boolean;
              reasoningOptions?: Array<{ type: string; values?: string[] }>;
            }>;
          }
        >;
      };
      const deepseek = catalog.providers.deepseek;
      expect(deepseek?.baseUrl).toBe("https://api.deepseek.com");
      expect(deepseek?.reasoning).toBe("thinking-effort"); // thinking 开关 + reasoning_effort 形状族
      expect((deepseek?.models ?? []).length).toBeGreaterThan(0);
      const first = deepseek?.models?.[0];
      expect(first?.name).toBeTruthy(); // 显示名（快照 name 透传）
      // 思考档数据驱动：模型条目带 reasoningOptions（models.dev 真源——toggle+effort 三档）
      const withOptions = (deepseek?.models ?? []).find(
        (m) => (m.reasoningOptions ?? []).length > 0,
      );
      expect(withOptions?.reasoningOptions?.some((o) => o.type === "toggle")).toBe(true);
      expect(
        withOptions?.reasoningOptions?.some(
          (o) => o.type === "effort" && (o.values ?? []).includes("max"),
        ),
      ).toBe(true);
      // 至少一个模型带徽章位（快照 324 家的 vision/reasoning 已再生入库）
      const withBadge = (deepseek?.models ?? []).some(
        (m) => m.vision === true || m.reasoning === true,
      );
      expect(withBadge).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("界面绑定状态（D-063）：全局缺省/写读 roundtrip/非法 400；每会话缺省/写读/落盘会话目录/未知 404/超限 400；重启同盘读回", async () => {
    const { server, base, cleanup, dataDir } = await makeServer([]);
    try {
      // 全局：缺省
      let res = await fetch(`${base}/api/ui-state`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ lastSessionId: null });
      // 写读 roundtrip + 真落 state/ui.json
      res = await fetch(`${base}/api/ui-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lastSessionId: "s-x-abcdef" }),
      });
      expect(res.status).toBe(200);
      const globalRead = (await (await fetch(`${base}/api/ui-state`)).json()) as {
        lastSessionId: string | null;
      };
      expect(globalRead.lastSessionId).toBe("s-x-abcdef");
      const globalFile = JSON.parse(
        await fs.readFile(path.join(dataDir, "state", "ui.json"), "utf8"),
      ) as { lastSessionId: string | null };
      expect(globalFile.lastSessionId).toBe("s-x-abcdef");
      // 非法形状 400
      res = await fetch(`${base}/api/ui-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lastSessionId: 42 }),
      });
      expect(res.status).toBe(400);

      // 每会话：缺省 → 写读 → 文件落在会话目录
      const id = await createSession(base);
      res = await fetch(`${base}/api/sessions/${id}/ui-state`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({});
      res = await fetch(`${base}/api/sessions/${id}/ui-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          draft: "继续写",
          layout: { leftWidth: 320 },
        }),
      });
      expect(res.status).toBe(200);
      res = await fetch(`${base}/api/sessions/${id}/ui-state`);
      expect(await res.json()).toEqual({
        draft: "继续写",
        layout: { leftWidth: 320 },
      });
      const keys = await fs.readdir(path.join(dataDir, "projects"));
      expect(keys.length).toBe(1);
      const projectKey = keys[0] as string;
      const sessionFile = path.join(
        dataDir,
        "projects",
        projectKey,
        "sessions",
        id,
        "ui-state.json",
      );
      expect(JSON.parse(await fs.readFile(sessionFile, "utf8"))).toMatchObject({ draft: "继续写" });
      // 未知会话 404；非对象 400；超 64KB 400
      expect((await fetch(`${base}/api/sessions/s-no-nothing/ui-state`)).status).toBe(404);
      res = await fetch(`${base}/api/sessions/${id}/ui-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([1, 2]),
      });
      expect(res.status).toBe(400);
      res = await fetch(`${base}/api/sessions/${id}/ui-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft: "x".repeat(65 * 1024) }),
      });
      expect(res.status).toBe(400);
    } finally {
      await server.stop(); // 停服不删盘——重启还原段复用同一 dataDir
    }

    // 重启还原（D-063 判据）：同 dataDir 新 server 实例读回两份文档；每会话走扫盘兜底路径
    const server2 = await createServer({
      dataDir,
      globalDir: path.join(dataDir, "config"),
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    try {
      const base2 = server2.url;
      const globalRead2 = (await (await fetch(`${base2}/api/ui-state`)).json()) as {
        lastSessionId: string | null;
      };
      expect(globalRead2.lastSessionId).toBe("s-x-abcdef");
      const keys2 = await fs.readdir(path.join(dataDir, "projects"));
      const sessions2 = await fs.readdir(
        path.join(dataDir, "projects", keys2[0] as string, "sessions"),
      );
      const res = await fetch(`${base2}/api/sessions/${sessions2[0]}/ui-state`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ draft: "继续写" });
    } finally {
      await server2.stop();
      await cleanup();
    }
  });

  it("server.json 握手文件生命周期：跑时在、停后删", async () => {
    const dataDir = path.join(root, `handshake-${Math.random().toString(36).slice(2, 8)}`);
    const server = await createServer({
      dataDir,
      globalDir: path.join(dataDir, "config"),
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    const handshake = path.join(dataDir, "state", "server.json");
    const written = JSON.parse(await fs.readFile(handshake, "utf8")) as {
      port: number;
      pid: number;
      token?: string;
    };
    expect(written.port).toBe(server.port);
    expect(written.pid).toBe(process.pid);
    await server.stop();
    await expect(fs.access(handshake)).rejects.toThrow(); // 停后删
  });

  it("历史会话快照：进程重启后从账本重建（真相兜底）", async () => {
    const dataDir = path.join(root, `history-${Math.random().toString(36).slice(2, 8)}`);
    const first = await createServer({
      dataDir,
      globalDir: path.join(dataDir, "config"),
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    const id = await createSession(first.url);
    await first.stop();

    // 新进程：同一 dataDir，未装配该会话——快照仍可从账本读出
    const second = await createServer({
      dataDir,
      globalDir: path.join(dataDir, "config"),
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    try {
      const res = await fetch(`${second.url}/api/sessions/${id}/snapshot`);
      expect(res.status).toBe(200);
      const snapshot = (await res.json()) as { sessionId: string; rows: unknown[] };
      expect(snapshot.sessionId).toBe(id);
      const list = (await (await fetch(`${second.url}/api/sessions`)).json()) as {
        id: string;
        busy: boolean;
      }[];
      expect(list.some((s) => s.id === id)).toBe(true);
    } finally {
      await second.stop();
    }
  });

  it("历史会话快照带余量恢复（§4.11）：重启后磁盘快照从账本锚点重建 context", async () => {
    const first = await makeServer([
      [mockText("好"), mockUsage({ inputTokens: 1_200, outputTokens: 40 }), mockFinish("stop")],
    ]);
    const { dataDir, globalDir } = first;
    let id: string;
    try {
      id = await createSession(first.base);
      await fetch(`${first.base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "老问" }),
      });
      // 挂载路径：loop 每步重算，余量读数已在（重启后磁盘路径的对照）
      await waitFor(async () => {
        const snap = (await (await fetch(`${first.base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string }[];
          state?: { context?: { estimated: boolean } };
        };
        return snap.rows.some((row) => row.kind === "assistant") &&
          snap.state?.context !== undefined
          ? true
          : undefined;
      });
    } finally {
      await first.server.stop(); // 保留磁盘：下一实例同 dataDir = 重启
    }
    const second = await createServer({
      dataDir,
      globalDir,
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    try {
      const snap = (await (await fetch(`${second.url}/api/sessions/${id}/snapshot`)).json()) as {
        state?: {
          context?: { used: number; size: number; partial?: boolean; estimated?: boolean };
        };
      };
      // 磁盘路径（未装配）：锚点 1,200 + 携带输出 40；partial（拆分不可得）；
      // mock 不在字典 → 窗口按缺省 128K
      expect(snap.state?.context?.used).toBe(1_240);
      expect(snap.state?.context?.partial).toBe(true);
      expect(snap.state?.context?.estimated).toBe(false);
      expect(snap.state?.context?.size).toBe(128_000);
    } finally {
      await second.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("磁盘快照带 title（R202/D-085）：重启后未装配会话从投影行派生", async () => {
    const dataDir = path.join(root, `history-title-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const first = await createServer({
      dataDir,
      globalDir,
      llm: llmStub(mockLlm([[mockText("好"), mockFinish("stop")]]).service),
    });
    const id = await createSession(first.url);
    const prompt = await fetch(`${first.url}/api/sessions/${id}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "给这个会话起个标题" }),
    });
    expect(prompt.status).toBe(200);
    await waitFor(async () => {
      const snap = (await (await fetch(`${first.url}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { kind: string }[];
      };
      return snap.rows.some((r) => r.kind === "assistant") ? true : undefined;
    });
    await first.stop();

    const second = await createServer({
      dataDir,
      globalDir,
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    try {
      const snap = (await (await fetch(`${second.url}/api/sessions/${id}/snapshot`)).json()) as {
        title?: string;
      };
      expect(snap.title).toBe("给这个会话起个标题");
    } finally {
      await second.stop();
    }
  });

  it("ui-assets（D-059）：清单枚举已装语言包 + 资产只读伺服 + 穿越与非法 kind 拒绝", async () => {
    const { base, dataDir, cleanup } = await makeServer([]);
    try {
      const v = path.join(dataDir, "plugins", "ja-pack");
      await fs.mkdir(path.join(v, "locales"), { recursive: true });
      // 一盘一份（D-112 批 2）：版本读清单
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({ name: "ja-pack", version: "1.0.0" }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "locales", "ja.json"),
        JSON.stringify({ "row.reasoning": "思考" }),
        "utf8",
      );
      const list = (await (await fetch(`${base}/api/ui-assets`)).json()) as {
        locales: { pluginId: string; version: string; lang: string; url: string }[];
        themes: unknown[];
      };
      expect(list.locales).toEqual([
        {
          pluginId: "ja-pack",
          version: "1.0.0",
          lang: "ja",
          url: "/api/ui-assets/ja-pack/1.0.0/locales/ja.json",
        },
      ]);
      expect(list.themes).toEqual([]);
      const file = await fetch(`${base}/api/ui-assets/ja-pack/1.0.0/locales/ja.json`);
      expect(file.status).toBe(200);
      expect(await file.json()).toEqual({ "row.reasoning": "思考" });
      // 穿越与非法段：编码斜杠段（SAFE_SEG 拒）→ 400；编码点段被 HTTP 栈规范化吞掉 → 404（仍安全，
      // 路由层 SAFE_SEG + startsWith 双防线在，观察行为按栈规范化结果断言）；不存在的资产 → 404
      expect((await fetch(`${base}/api/ui-assets/ja%2Fpack/1.0.0/locales/ja.json`)).status).toBe(
        400,
      );
      expect((await fetch(`${base}/api/ui-assets/ja-pack/%2E%2E/locales/ja.json`)).status).toBe(
        404,
      );
      expect((await fetch(`${base}/api/ui-assets/ja-pack/1.0.0/nope/ja.json`)).status).toBe(400);
      expect((await fetch(`${base}/api/ui-assets/ja-pack/1.0.0/locales/ko.json`)).status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});

// ── 目录登记与删除（data-directory §4/§7；D-060）──

describe("目录登记与删除", () => {
  it("建会话带 cwd 自动登记 + 列表；cwd 相对路径 400（POST /api/sessions）", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-autoreg-"));
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base, cwd);
      const dirs = (await (await fetch(`${base}/api/dirs`)).json()) as {
        id: string;
        cwd: string;
        key: string;
        displayName: string;
        openCount: number;
        lastSessionId?: string | null;
      }[];
      expect(dirs).toHaveLength(1);
      expect(dirs[0]?.cwd).toBe(cwd);
      expect(dirs[0]?.displayName).toBe(path.basename(cwd));
      expect(dirs[0]?.openCount).toBe(1);
      expect(dirs[0]?.lastSessionId).toBe(id);
      expect(dirs[0]?.key).toMatch(/^--.+-[0-9a-f]{8}--$/);
      const bad = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: "relative/path" }),
      });
      expect(bad.status).toBe(400);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("POST /api/dirs 登记校验序列（缺 cwd / 相对 / 不存在 / 非目录 / 成功）", async () => {
    const { base, cleanup } = await makeServer([]);
    const fileCwd = await fs.mkdtemp(path.join(tmpdir(), "henira-dirs-"));
    try {
      const post = async (body: unknown): Promise<Response> =>
        fetch(`${base}/api/dirs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await post({})).status).toBe(400);
      expect((await post({ cwd: "demo" })).status).toBe(400); // 相对路径
      expect((await post({ cwd: path.join(fileCwd, "missing") })).status).toBe(400); // 不存在
      const notDir = path.join(fileCwd, "file.txt");
      await fs.writeFile(notDir, "x");
      expect((await post({ cwd: notDir })).status).toBe(400); // 不是目录
      const ok = await post({ cwd: fileCwd });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { ok: boolean; dir: { displayName: string } };
      expect(body.ok).toBe(true);
      expect(body.dir.displayName).toBe(path.basename(fileCwd));
    } finally {
      await cleanup();
      await fs.rm(fileCwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("GET /api/dirs/browse：一层目录 + 隐藏项不返 + 不存在 404 + 盘符根（平台分档）", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-browse-"));
    await fs.mkdir(path.join(cwd, "sub"));
    await fs.mkdir(path.join(cwd, ".hidden"));
    const { base, cleanup } = await makeServer([]);
    try {
      const res = await fetch(`${base}/api/dirs/browse?path=${encodeURIComponent(cwd)}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        path: string;
        parent: string;
        items: { name: string; path: string; type: string }[];
      };
      expect(body.path).toBe(cwd);
      expect(body.parent).toBe(path.dirname(cwd));
      expect(body.items).toEqual([{ name: "sub", path: path.join(cwd, "sub"), type: "directory" }]);
      expect(
        (await fetch(`${base}/api/dirs/browse?path=${encodeURIComponent(path.join(cwd, "nope"))}`))
          .status,
      ).toBe(404);
      const drives = (await (await fetch(`${base}/api/dirs/browse?path=__drives__`)).json()) as {
        items: { path: string; type: string }[];
      };
      if (process.platform === "win32") {
        expect(drives.items.length).toBeGreaterThan(0);
        expect(drives.items.every((i) => i.type === "drive")).toBe(true);
      } else {
        expect(drives.items).toEqual([{ name: "/", path: "/", type: "directory" }]);
      }
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("DELETE /api/sessions/:id：busy 409 拒绝；闲时删账本目录 + 快照 404 + 列表移除", async () => {
    const { base, cleanup } = await makeServer(["hang"]);
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "跑起来" }),
      });
      await waitFor(async () => {
        const list = (await (await fetch(`${base}/api/sessions`)).json()) as {
          id: string;
          busy: boolean;
        }[];
        return list.find((s) => s.id === id)?.busy === true ? true : undefined;
      });
      const busy = await fetch(`${base}/api/sessions/${id}`, { method: "DELETE" });
      expect(busy.status).toBe(409);
      expect(((await busy.json()) as { code: string }).code).toBe("session_busy");
      await fetch(`${base}/api/sessions/${id}/interrupt`, { method: "POST" });
      await waitFor(async () => {
        const list = (await (await fetch(`${base}/api/sessions`)).json()) as {
          id: string;
          busy: boolean;
        }[];
        return list.find((s) => s.id === id)?.busy === false ? true : undefined;
      });
      const del = await fetch(`${base}/api/sessions/${id}`, { method: "DELETE" });
      expect(del.status).toBe(200);
      expect(((await del.json()) as { ok: boolean }).ok).toBe(true);
      expect((await fetch(`${base}/api/sessions/${id}/snapshot`)).status).toBe(404);
      const list = (await (await fetch(`${base}/api/sessions`)).json()) as { id: string }[];
      expect(list.some((s) => s.id === id)).toBe(false); // 磁盘扫描也不在（账本目录已删）
    } finally {
      await cleanup();
    }
  });

  it("DELETE /api/dirs/:id：busy blocked（200 语义响应）；闲时删账本树+检查点树+登记；未知 id 幂等", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-dirdel-"));
    const { base, dataDir, cleanup } = await makeServer(["hang"]);
    try {
      const id = await createSession(base, cwd);
      const dirs = (await (await fetch(`${base}/api/dirs`)).json()) as {
        id: string;
        cwd: string;
        key: string;
      }[];
      const entry = dirs.find((d) => d.cwd === cwd) as { id: string; key: string };
      // busy → blocked（200 + {ok:false, blocked:[ids]}，非 4xx——批操作语义，与删会话 409 双轨）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "跑起来" }),
      });
      await waitFor(async () => {
        const list = (await (await fetch(`${base}/api/sessions`)).json()) as {
          id: string;
          busy: boolean;
        }[];
        return list.find((s) => s.id === id)?.busy === true ? true : undefined;
      });
      const blocked = (await (
        await fetch(`${base}/api/dirs/${entry.id}`, { method: "DELETE" })
      ).json()) as { ok: boolean; blocked?: string[] };
      expect(blocked.ok).toBe(false);
      expect(blocked.blocked).toEqual([id]);
      await fetch(`${base}/api/sessions/${id}/interrupt`, { method: "POST" });
      await waitFor(async () => {
        const list = (await (await fetch(`${base}/api/sessions`)).json()) as {
          id: string;
          busy: boolean;
        }[];
        return list.find((s) => s.id === id)?.busy === false ? true : undefined;
      });
      const del = await fetch(`${base}/api/dirs/${entry.id}`, { method: "DELETE" });
      expect(del.status).toBe(200);
      expect(((await del.json()) as { ok: boolean }).ok).toBe(true);
      await expect(fs.access(cwd)).resolves.toBeUndefined(); // 盘上工作目录本身不动（§7）
      await expect(fs.access(path.join(dataDir, "projects", entry.key))).rejects.toThrow();
      await expect(fs.access(path.join(dataDir, "checkpoints", entry.key))).rejects.toThrow();
      expect(await (await fetch(`${base}/api/dirs`)).json()).toEqual([]); // 登记条目移除
      // 未知 id 幂等
      const again = await fetch(`${base}/api/dirs/nonexistent0`, { method: "DELETE" });
      expect(again.status).toBe(200);
      expect(((await again.json()) as { ok: boolean }).ok).toBe(true);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it.skipIf(process.platform !== "win32")(
    "DELETE /api/dirs/:id 目录被进程占用 → 500 形状化错误体（error+detail）；释放后重删成功",
    async () => {
      const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-dirlock-"));
      const { base, dataDir, cleanup } = await makeServer([]);
      const child = spawn(
        process.execPath,
        [
          "-e",
          "let d='';process.stdin.on('data',(c)=>d+=c);process.stdin.on('end',()=>{process.chdir(d.trim());process.stdout.write('ready');setInterval(()=>{},1000)})",
        ],
        { stdio: ["pipe", "pipe", "ignore"] },
      );
      try {
        await createSession(base, cwd);
        const dirs = (await (await fetch(`${base}/api/dirs`)).json()) as {
          id: string;
          key: string;
        }[];
        const entry = dirs[0] as { id: string; key: string };
        const sessionsDir = path.join(dataDir, "projects", entry.key, "sessions");
        // 子进程 CWD 钉进账本树内（Windows：目录为进程工作目录时 rm EBUSY——确定性占用）；
        // stdout 哨兵「ready」= chdir 完成，不赌启动时序
        child.stdin.write(sessionsDir);
        child.stdin.end();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("lock child never became ready")), 5000);
          child.stdout?.on("data", (chunk: Buffer) => {
            if (chunk.toString().includes("ready")) {
              clearTimeout(timer);
              resolve();
            }
          });
        });
        const res = await fetch(`${base}/api/dirs/${entry.id}`, { method: "DELETE" });
        expect(res.status).toBe(500); // rm 重试耗尽后仍失败 → 形状化错误体（不再裸 500 无形状）
        const body = (await res.json()) as { error?: string; detail?: string };
        expect(body.error).toBe("delete failed");
        expect((body.detail ?? "").length).toBeGreaterThan(0);
        child.kill();
        await new Promise<void>((resolve) => child.once("exit", () => resolve()));
        const retry = await fetch(`${base}/api/dirs/${entry.id}`, { method: "DELETE" });
        expect(retry.status).toBe(200); // 占用释放后重删走通（失败后登记条目仍在——可重试语义）
        expect(((await retry.json()) as { ok: boolean }).ok).toBe(true);
        expect(await (await fetch(`${base}/api/dirs`)).json()).toEqual([]);
      } finally {
        child.kill();
        await cleanup();
        await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
      }
    },
    20000, // rm 重试退避 + 子进程哨兵 + 两轮 DELETE，Windows 本机实测远超默认 5s
  );

  it("中文目录名删除全链路（用户实测场景）：登记+建会话+DELETE 200+账本树消失——形态闸不拦 CJK slug", async () => {
    // 真根因回归：原 ASCII 正则把中文目录 key 全判非法 → 删中文目录必 500（R130）
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-中文目录-"));
    const { base, dataDir, cleanup } = await makeServer([]);
    try {
      await createSession(base, cwd); // 会话树落在 projects/<CJK slug key>/ 下
      const dirs = (await (await fetch(`${base}/api/dirs`)).json()) as { id: string }[];
      expect(dirs).toHaveLength(1);
      const del = await fetch(`${base}/api/dirs/${dirs[0]?.id}`, { method: "DELETE" });
      expect(del.status).toBe(200);
      expect(((await del.json()) as { ok: boolean }).ok).toBe(true);
      const keys = await fs.readdir(path.join(dataDir, "projects"));
      expect(keys).toEqual([]); // CJK key 账本树已删
      expect(await (await fetch(`${base}/api/dirs`)).json()).toEqual([]);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("projects.json 并发写不炸：并发 upsert/list/remove 全 200、终态单条不重复", async () => {
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-dirrace-"));
    const { base, dataDir, cleanup } = await makeServer([]);
    try {
      const jobs: Promise<Response>[] = [];
      for (let i = 0; i < 4; i++) {
        // 同一 cwd 的并发 upsert（同 id 幂等）混着并发 list（reconcile 扫盘）与幂等 remove——
        // 修复前固定 .tmp 撞名可炸 ENOENT/EPERM；写互斥 + 唯一 tmp + rename 退避后全 200
        jobs.push(
          fetch(`${base}/api/dirs`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cwd }),
          }),
        );
        jobs.push(fetch(`${base}/api/dirs`));
        jobs.push(fetch(`${base}/api/dirs/nope0`, { method: "DELETE" }));
      }
      const responses = await Promise.all(jobs);
      for (const r of responses) expect(r.status).toBe(200);
      const list = (await (await fetch(`${base}/api/dirs`)).json()) as { cwd: string }[];
      expect(list.filter((d) => d.cwd.toLowerCase() === cwd.toLowerCase())).toHaveLength(1);
      // 残 tmp 不留（唯一 tmp 命名 + 失败清理）
      const leftovers = (await fs.readdir(dataDir)).filter((n) => n.startsWith("projects.json."));
      expect(leftovers).toEqual([]);
    } finally {
      await cleanup();
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ── 行翻页与快照窗口化（长会话分页：rowSeq 游标 / 轮边界补齐 / 尾窗）──

  /** 跑一个文本回合并等落定（prompt 单口 D-045）：等 /rows 落账行数收敛（确定性事实——
   *  busy false 有「回合未启动」间隙假过（CI 慢机 POST 返回时回合尚未处理，R127 同款），
   *  期望行数由调用方给（回合前基数 + 2） */
  async function runTurn(
    base: string,
    id: string,
    text: string,
    expectRows: number,
  ): Promise<void> {
    await fetch(`${base}/api/sessions/${id}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    await waitFor(async () => {
      const page = (await (await fetch(`${base}/api/sessions/${id}/rows?limit=200`)).json()) as {
        rows: unknown[];
      };
      return page.rows.length >= expectRows ? true : undefined;
    });
  }

  it("快照窗口化 + rowSeq 盖章 + /rows 翻页（游标排他 + 轮边界补齐 + 校验）", async () => {
    // 32 回合 × 2 行（user + assistant）= 64 行 > 尾窗 60 → hasOlder 触发
    const turns = 32;
    const script: MockEntry[] = Array.from({ length: turns }, (_, i) => [
      mockText(`回合 ${i}`),
      mockFinish("stop"),
    ]);
    const { base, cleanup } = await makeServer(script);
    try {
      const id = await createSession(base);
      for (let i = 0; i < turns; i++) await runTurn(base, id, `问 ${i}`, (i + 1) * 2);

      // 快照 = 尾窗 60 + hasOlder + totalRows；行 rowSeq 单调不减
      const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { rowSeq: number; rowId: string; kind: string }[];
        hasOlder: boolean;
        totalRows: number;
      };
      expect(snap.totalRows).toBe(turns * 2);
      expect(snap.hasOlder).toBe(true);
      expect(snap.rows).toHaveLength(60);
      const seqs = snap.rows.map((r) => r.rowSeq);
      expect([...seqs].sort((a, b) => a - b)).toEqual(seqs); // rowSeq 单调不减
      expect(snap.rows.at(-1)?.rowId).toMatch(/^a:/); // 尾行 = 最后 assistant

      // 翻页游标接续：第一页尾窗行段；第二页全是更早的行
      const page1 = (await (await fetch(`${base}/api/sessions/${id}/rows?limit=10`)).json()) as {
        rows: { rowSeq: number }[];
        hasOlder: boolean;
      };
      expect(page1.rows).toHaveLength(10);
      expect(page1.hasOlder).toBe(true);
      const boundary = page1.rows[0]?.rowSeq;
      if (boundary === undefined) throw new Error("page1 empty");
      const page2 = (await (
        await fetch(`${base}/api/sessions/${id}/rows?before=${boundary}&limit=10`)
      ).json()) as { rows: { rowSeq: number }[]; hasOlder: boolean };
      for (const row of page2.rows) {
        expect(row.rowSeq).toBeLessThan(boundary);
      }
      // 全量拉取（limit 100 ≥ totalRows）→ hasOlder false；首行 = 最早的 user/message
      const all = (await (await fetch(`${base}/api/sessions/${id}/rows?limit=100`)).json()) as {
        rows: { rowSeq: number; kind: string; turn: string }[];
        hasOlder: boolean;
      };
      expect(all.rows).toHaveLength(turns * 2);
      expect(all.hasOlder).toBe(false);
      expect(all.rows[0]?.kind).toBe("user");
      expect(all.rows[0]?.rowSeq).toBeGreaterThan(0); // seq=1 是账本基底事件，首行 user/message 在其后

      // 轮边界补齐：limit=1 也回整轮（user + assistant 同 turn 不切散）
      const one = (await (await fetch(`${base}/api/sessions/${id}/rows?limit=1`)).json()) as {
        rows: { kind: string; turn: string }[];
      };
      expect(one.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
      expect(one.rows[0]?.turn).toBe(one.rows[1]?.turn);

      // 校验：before 非数字 400；未知会话 404
      expect((await fetch(`${base}/api/sessions/${id}/rows?before=abc`)).status).toBe(400);
      expect((await fetch(`${base}/api/sessions/nope/rows`)).status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("磁盘历史会话 /rows：进程重启后从账本重建切片（真相兜底）", async () => {
    const dataDir = path.join(root, `rows-disk-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const mock = mockLlm([[mockText("存量"), mockFinish("stop")]]);
    const first = await createServer({
      dataDir,
      globalDir,
      llm: llmStub(mock.service),
    });
    const id = await createSession(first.url);
    await runTurn(first.url, id, "老问", 2); // 等 user+assistant 都落账（磁盘重启读取的前置）

    const second = await createServer({
      dataDir,
      globalDir: path.join(dataDir, "config"),
      llm: llmStub({ stream: async function* () {} } as unknown as LlmService),
    });
    try {
      const res = await fetch(`${second.url}/api/sessions/${id}/rows`);
      expect(res.status).toBe(200);
      const page = (await res.json()) as { rows: { kind: string }[]; hasOlder: boolean };
      expect(page.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
      expect(page.hasOlder).toBe(false);
    } finally {
      await second.stop();
    }
  });
});

// ── 重启续聊（懒挂载 attach）：磁盘历史会话首次写操作按需重建运行体——重启后不再只读 ──

describe("重启续聊（懒挂载 attach）", () => {
  /** 独立 dataDir + settings；start() 每次造新 server（mock 游标每实例归零——重启即换新脚本） */
  async function restartable(script: readonly MockEntry[]): Promise<{
    start: () => Promise<HeniraServer>;
  }> {
    const dataDir = path.join(root, `attach-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    return {
      start: (): Promise<HeniraServer> =>
        createServer({ dataDir, globalDir, llm: llmStub(mockLlm(script).service) }),
    };
  }

  /** 跑一个文本回合并等落定（prompt 单口 D-045 同 runTurn 先例：busy false 有回合未启动间隙假过） */
  async function runTurn(
    base: string,
    id: string,
    text: string,
    expectRows: number,
  ): Promise<void> {
    await fetch(`${base}/api/sessions/${id}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    await waitRows(base, id, expectRows);
  }

  /** 等 /rows 行数收敛（确定性事实——不投递的纯等待） */
  async function waitRows(base: string, id: string, expectRows: number): Promise<void> {
    await waitFor(async () => {
      const page = (await (await fetch(`${base}/api/sessions/${id}/rows?limit=200`)).json()) as {
        rows: unknown[];
      };
      return page.rows.length >= expectRows ? true : undefined;
    });
  }

  it("重启后历史会话 prompt 续聊成功：懒挂载重建运行体 + 投影补账（改前 404）", async () => {
    const ctx = await restartable([[mockText("存量"), mockFinish("stop")]]);
    const first = await ctx.start();
    const id = await createSession(first.url);
    await runTurn(first.url, id, "老问", 2); // 重启前存量 2 行（磁盘读取的前置）
    await first.stop();

    const second = await ctx.start();
    try {
      // 改前：requireEntry 纯内存查 → 404；改后：懒挂载续聊
      const res = await fetch(`${second.url}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "重启后问" }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { queued: boolean };
      expect(body.queued).toBe(false); // 闲直跑（挂载后 loop 在场）
      await waitRows(second.url, id, 4); // 存量 2 行 + 新回合 2 行落账
      // 快照从在订投影出（懒挂载已从账本补账——含重启前历史），busy 状态真实化
      const snap = (await (await fetch(`${second.url}/api/sessions/${id}/snapshot`)).json()) as {
        rows: { kind: string }[];
        totalRows: number;
      };
      expect(snap.totalRows).toBe(4);
      // busy 翻 false 晚于末行落账（回合循环收尾在后）——等收敛，不紧贴断言
      //（CI 慢机竞态：waitRows 行数到 ≠ busy 已翻，run 50716759840 误红）
      await waitFor(async () => {
        const list = (await (await fetch(`${second.url}/api/sessions`)).json()) as {
          id: string;
          busy: boolean;
        }[];
        return list.find((s) => s.id === id)?.busy === false ? true : undefined;
      });
    } finally {
      await second.stop();
    }
  });

  it("重启后未知 id prompt 仍 404（磁盘无目录不挂垃圾）", async () => {
    const ctx = await restartable([]);
    const server = await ctx.start();
    try {
      const res = await fetch(`${server.url}/api/sessions/s-nothing-000000/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问" }),
      });
      expect(res.status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  it("attach 幂等 + 并发去重：并行两次与串行三次同一引用", async () => {
    const ctx = await restartable([]);
    const first = await ctx.start();
    const id = await createSession(first.url);
    await first.stop();
    const second = await ctx.start();
    try {
      const [a, b] = await Promise.all([second.registry.attach(id), second.registry.attach(id)]);
      expect(a).toBeDefined();
      expect(a).toBe(b); // 并发共享同一次挂载
      expect(await second.registry.attach(id)).toBe(a); // 在订即返回
    } finally {
      await second.stop();
    }
  });

  it("另一活进程持锁：prompt 409 session_busy（不误挂）", async () => {
    const ctx = await restartable([[mockText("存量"), mockFinish("stop")]]);
    const first = await ctx.start();
    const id = await createSession(first.url);
    await runTurn(first.url, id, "老问", 2);
    // first 仍活着（在订持 session.lock）；第二个 server 同盘懒挂载 → SessionLockedError → 409
    const second = await ctx.start();
    try {
      const res = await fetch(`${second.url}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "问" }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("session_busy");
    } finally {
      await second.stop();
      await first.stop();
    }
  });
});

describe("模型管理面（四视图服务端半边）", () => {
  it("presets 全表 + 连接 → 选择器并入 + 分组连接态；key 明文永不回读（D-030）", async () => {
    const { base, cleanup, globalDir } = await makeServer([]);
    try {
      const presets = (await (await fetch(`${base}/api/models.presets`)).json()) as {
        presets: Record<string, { name?: string; models: Record<string, unknown> }>;
      };
      expect(Object.keys(presets.presets).length).toBeGreaterThan(100); // 快照 324 家
      expect(presets.presets.deepseek?.name).toBe("DeepSeek");
      expect(Object.keys(presets.presets.deepseek?.models ?? {}).length).toBeGreaterThan(0);

      // 连接已知厂商（只填 key）→ credentials.json 在册 + 选择器清单并入
      const put = await fetch(`${base}/api/providers/deepseek/connect`, {
        method: "PUT",
        body: JSON.stringify({ key: "sk-test-secret-123" }),
      });
      expect(put.status).toBe(200);
      const credFile = JSON.parse(
        await fs.readFile(path.join(globalDir, "credentials.json"), "utf8"),
      ) as { providers?: Record<string, string> };
      expect(credFile.providers?.deepseek).toBe("sk-test-secret-123"); // 落盘正确
      const catalog = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, { models?: string[] }>;
      };
      expect(catalog.providers.deepseek?.models?.length).toBeGreaterThan(0);

      // 管理分组：连接态 + 显示名 + 模型条目全开；明文不出响应体
      const list = (await (await fetch(`${base}/api/providers`)).json()) as {
        providers: Array<{
          id: string;
          name?: string;
          connected: boolean;
          models: Array<{ id: string; enabled: boolean }>;
        }>;
      };
      const group = list.providers.find((p) => p.id === "deepseek");
      expect(group?.connected).toBe(true);
      expect(group?.name).toBe("DeepSeek");
      expect((group?.models ?? []).length).toBeGreaterThan(0);
      expect((group?.models ?? []).every((m) => m.enabled)).toBe(true);
      expect(JSON.stringify(list)).not.toContain("sk-test-secret-123");
    } finally {
      await cleanup();
    }
  });

  it("开关显隐：关 → 选择器过滤 + hidden 落盘；开 → 还原；非法 body 400", async () => {
    const { base, cleanup, globalDir } = await makeServer([]);
    try {
      await fetch(`${base}/api/providers/deepseek/connect`, {
        method: "PUT",
        body: JSON.stringify({ key: "sk-x" }),
      });
      const catalog = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, { models?: Array<{ id: string }> }>;
      };
      const modelId = catalog.providers.deepseek?.models?.[0]?.id as string;
      const off = await fetch(
        `${base}/api/providers/deepseek/models/${encodeURIComponent(modelId)}/enabled`,
        { method: "PUT", body: JSON.stringify({ enabled: false }) },
      );
      expect(off.status).toBe(200);
      const after = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, { models?: Array<{ id: string }> }>;
      };
      expect(after.providers.deepseek?.models?.some((m) => m.id === modelId)).toBe(false);
      const modelsFile = JSON.parse(
        await fs.readFile(path.join(globalDir, "models.json"), "utf8"),
      ) as { providers?: Record<string, { hidden?: string[] }> };
      expect(modelsFile.providers?.deepseek?.hidden).toContain(modelId);
      await fetch(`${base}/api/providers/deepseek/models/${encodeURIComponent(modelId)}/enabled`, {
        method: "PUT",
        body: JSON.stringify({ enabled: true }),
      });
      const restored = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, { models?: Array<{ id: string }> }>;
      };
      expect(restored.providers.deepseek?.models?.some((m) => m.id === modelId)).toBe(true);
      const bad = await fetch(
        `${base}/api/providers/deepseek/models/${encodeURIComponent(modelId)}/enabled`,
        { method: "PUT", body: JSON.stringify({ enabled: "yes" }) },
      );
      expect(bad.status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it("断开：凭据摘键 + 已知厂商只清显隐（baseUrl 保留——2026-11-19 教训锁）；自定义厂商整条删", async () => {
    const { base, cleanup, globalDir } = await makeServer([]);
    try {
      await fetch(`${base}/api/providers/deepseek/connect`, {
        method: "PUT",
        body: JSON.stringify({ key: "sk-x" }),
      });
      const del = await fetch(`${base}/api/providers/deepseek`, { method: "DELETE" });
      expect(del.status).toBe(200);
      const catalog = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, unknown>;
      };
      expect(catalog.providers.deepseek).toBeUndefined(); // 闸门：无 key 不可选
      const credFile = JSON.parse(
        await fs.readFile(path.join(globalDir, "credentials.json"), "utf8"),
      ) as { providers?: Record<string, string> };
      expect(credFile.providers?.deepseek).toBeUndefined();
      // 收敛批语义锁：断开不删承重配置——快照种的 baseUrl 仍在 models.json
      const modelsFile = JSON.parse(
        await fs.readFile(path.join(globalDir, "models.json"), "utf8"),
      ) as { providers?: Record<string, { baseUrl?: string; hidden?: string[] }> };
      expect(modelsFile.providers?.deepseek?.baseUrl).toBe("https://api.deepseek.com");
      expect(modelsFile.providers?.deepseek?.hidden).toBeUndefined(); // 显隐已清

      // 自定义厂商：显式模型清单 + baseUrl；无 key = 连接态仍 true（目录条目即在册）
      const custom = (await (
        await fetch(`${base}/api/providers/custom`, {
          method: "POST",
          body: JSON.stringify({
            label: "relay station",
            baseUrl: "https://relay.example.com/v1",
            models: [{ model: "my-model", label: "My Model" }],
          }),
        })
      ).json()) as { ok: boolean; id: string };
      expect(custom.ok).toBe(true);
      expect(custom.id.startsWith("user-")).toBe(true);
      const list = (await (await fetch(`${base}/api/providers`)).json()) as {
        providers: Array<{
          id: string;
          name?: string;
          baseUrl?: string;
          connected: boolean;
          models: Array<{ id: string; name?: string; enabled: boolean }>;
        }>;
      };
      const group = list.providers.find((p) => p.id === custom.id);
      expect(group?.connected).toBe(true);
      expect(group?.name).toBe("relay station");
      expect(group?.baseUrl).toBe("https://relay.example.com/v1");
      expect(group?.models).toEqual([{ id: "my-model", name: "My Model", enabled: true }]);
      const customCatalog = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<
          string,
          { name?: string; baseUrl?: string; models?: Array<{ id: string; name?: string }> }
        >;
      };
      expect(customCatalog.providers[custom.id]?.name).toBe("relay station"); // label 优先（选择器/管理页同口径——收敛批审查 2026-11-19）
      expect(customCatalog.providers[custom.id]?.baseUrl).toBe("https://relay.example.com/v1");
      expect(customCatalog.providers[custom.id]?.models).toEqual([
        { id: "my-model", name: "My Model" },
      ]);
      // 断开自定义 = 摘目录条目
      await fetch(`${base}/api/providers/${custom.id}`, { method: "DELETE" });
      const after = (await (await fetch(`${base}/api/models`)).json()) as {
        providers: Record<string, unknown>;
      };
      expect(after.providers[custom.id]).toBeUndefined();
      // 非法自定义（缺 baseUrl）400
      const bad = await fetch(`${base}/api/providers/custom`, {
        method: "POST",
        body: JSON.stringify({ models: [{ model: "m" }] }),
      });
      expect(bad.status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it("目录刷新：注入桩字典 refresh → ok:true 且 presets 反映 entries", async () => {
    const { base, cleanup } = await makeServer([], {
      dictionary: {
        loadCache: async () => {},
        refresh: async () => true,
        entries: () => ({
          fakeprov: {
            id: "fakeprov",
            name: "Fake",
            models: { m1: { name: "M One", contextWindow: 4096 } },
          },
        }),
        lookup: (provider: string, model: string) =>
          provider === "fakeprov" && model === "m1" ? { contextWindow: 4096 } : {},
      },
    });
    try {
      const refresh = await (
        await fetch(`${base}/api/models.presets/refresh`, {
          method: "POST",
        })
      ).json();
      expect(refresh).toEqual({ ok: true });
      const presets = (await (await fetch(`${base}/api/models.presets`)).json()) as {
        presets: Record<
          string,
          { name?: string; models: Record<string, { contextWindow?: number }> }
        >;
      };
      expect(presets.presets.fakeprov?.name).toBe("Fake");
      expect(presets.presets.fakeprov?.models.m1?.contextWindow).toBe(4096);
    } finally {
      await cleanup();
    }
  });
});

describe("插件装载（批 C：目录发现 + 确认门 + 目录件装配）", () => {
  /** 写一个最小 engine 件（probe 服务 + inject tools） */
  async function writeProbePack(dataDir: string): Promise<void> {
    const v = path.join(dataDir, "plugins", "probe-pack");
    await fs.mkdir(path.join(v, "engine"), { recursive: true });
    await fs.writeFile(
      path.join(v, "package.json"),
      JSON.stringify({ name: "probe-pack", version: "1.0.0", henira: { engine: {} } }),
      "utf8",
    );
    await fs.writeFile(
      path.join(v, "engine", "main.js"),
      'export const inject = ["tools"];\nexport default { name: "probe", start() { return { ok: true }; } };\n',
      "utf8",
    );
  }

  it("批旧放新防线（2026-12-30 审查 P1）：releasePlugin(id, expected) 现扫核对——卡挂起期间升级 → stale-preview fail-closed 不放行", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      await writeProbePack(dataDir);
      // 弹卡时刻的预览（卡上所见 = 1.0.0）
      const expected = await server.registry.releasePreview("probe-pack");
      expect(expected?.version).toBe("1.0.0");
      // 卡挂起窗口内包升级（D-112 一盘一份换装语义）：旧版本目录删、2.0.0 以 flat 形状
      // 落位 plugins/probe-pack/（模拟他方会话 AI 装 / 手动换盘的漂移场景）
      await fs.rm(path.join(dataDir, "plugins", "probe-pack"), {
        recursive: true,
        force: true,
      });
      const flatDir = path.join(dataDir, "plugins", "probe-pack");
      await fs.mkdir(path.join(flatDir, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(flatDir, "package.json"),
        JSON.stringify({ name: "probe-pack", version: "2.0.0", henira: { engine: {} } }),
        "utf8",
      );
      await fs.writeFile(
        path.join(flatDir, "engine", "main.js"),
        'export const inject = ["tools"];\nexport default { name: "probe", start() { return { ok: true }; } };\n',
        "utf8",
      );
      // 拿旧卡批准：现场已是 2.0.0 → 核对不符 fail-closed，不写放行记录
      expect(await server.registry.releasePlugin("probe-pack", expected)).toBe("stale-preview");
      const mid = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string }[];
      };
      expect(mid.plugins.find((p) => p.id === "probe-pack")?.state).toBe("awaiting-confirm");
      // 拿新卡（现扫预览 2.0.0）批准 → 放行成功
      const fresh = await server.registry.releasePreview("probe-pack");
      expect(fresh?.version).toBe("2.0.0");
      expect(await server.registry.releasePlugin("probe-pack", fresh)).toBe("released");
    } finally {
      await cleanup();
    }
  });

  it("engine 件：未确认不装载 → confirm 后新会话生效（probe 槽）；/api/plugins 状态跟手 + 指纹", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      await writeProbePack(dataDir);
      const before = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string; forms: string[]; source?: string }[];
        fingerprint: string;
      };
      const pending = before.plugins.find((p) => p.id === "probe-pack");
      expect(pending?.state).toBe("awaiting-confirm");
      expect(pending?.source).toBe("managed"); // 目录件来源（R189）
      expect(pending?.forms).toContain("engine");
      // 官方件在列（source official 由 UI 侧区分；状态 loaded）——含外圈 fs（R189）
      expect(before.plugins.some((p) => p.id === "plugin-loop" && p.state === "loaded")).toBe(true);
      expect(before.plugins.some((p) => p.id === "plugin-fs" && p.source === "official")).toBe(
        true,
      );
      expect(before.fingerprint).toMatch(/^[0-9a-f]{12}$/);

      // 未确认 = fail-closed：会话里没有 probe 槽
      const blocked = await server.registry.create({ cwd: dataDir });
      expect(() =>
        (blocked.ctx as unknown as { get(name: string): unknown }).get("probe"),
      ).toThrow();

      // D-111：放行 = registry.releasePlugin（REST 确认端点退役，唯一入口=对话卡）
      expect(await server.registry.releasePlugin("probe-pack")).toBe("released");

      const after = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string }[];
      };
      expect(after.plugins.find((p) => p.id === "probe-pack")?.state).toBe("loaded");
      const mounted = await server.registry.create({ cwd: dataDir });
      expect((mounted.ctx as unknown as { get(name: string): unknown }).get("probe")).toEqual({
        ok: true,
      });
    } finally {
      await cleanup();
    }
  });

  it("三组分组读面（D-112 批 4）：壳核心 locked（内圈 6 + 界面件 9 静态行）+ 安装盖来源章 + 更新检查（假 latest 注入）+ 豁免开关端点", async () => {
    const { server, base, dataDir, globalDir, cleanup } = await makeServer([]);
    try {
      // ── 壳核心 locked：内圈行 + 界面件 9 静态行（首秀显示、forms ui、壳同号）──
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          locked?: boolean;
          forms: string[];
          version: string;
          source: string;
          state: string;
        }>;
      };
      for (const id of ["plugin-session", "plugin-manager"]) {
        const row = snap.plugins.find((p) => p.id === id);
        expect(row?.locked, id).toBe(true);
        expect(row?.state, id).toBe("loaded");
      }
      for (const id of [
        "web-ui",
        "ui-foundation",
        "ui-settings",
        "ui-shell",
        "ui-sidebar",
        "ui-composer",
        "ui-conversation",
        "ui-approval",
        "ui-attachment",
      ]) {
        const row = snap.plugins.find((p) => p.id === id);
        expect(row, id).toBeDefined();
        expect(row?.locked, id).toBe(true);
        expect(row?.forms, id).toEqual(["ui"]);
        expect(row?.version, id).toBe(serverVersion());
        expect(row?.state, id).toBe("loaded");
      }
      // 外圈官方 dev 可达行：official 但不锁（可停用可卸载——三组判定源不误伤）
      const fsRow = snap.plugins.find((p) => p.id === "plugin-fs");
      expect(fsRow?.source).toBe("official");
      expect(fsRow?.locked).toBeUndefined();

      // ── REST 更新检查（先查：本 server 无盘上官方件 → 空报告零出网；随后命中 TTL 缓存）──
      const updatesBefore = (await (await fetch(`${base}/api/plugins/updates`)).json()) as {
        updates: unknown[];
        failures: unknown[];
        checkedAt: string;
      };
      expect(updatesBefore.updates).toEqual([]);
      expect(updatesBefore.failures).toEqual([]);

      // ── 安装盖来源章：目录安装（工具路同缝）= "ai" 落 settings；卸载全键清带走 ──
      const packDir = path.join(dataDir, "staged", "todo-pack");
      await fs.mkdir(packDir, { recursive: true });
      await fs.writeFile(
        path.join(packDir, "package.json"),
        JSON.stringify({ name: "todo-pack", version: "0.0.1" }),
        "utf8",
      );
      const receipt = await server.registry.installPluginFromDirectory(packDir);
      expect(receipt.application).toBe("applied");
      const settingsAfter = JSON.parse(
        await fs.readFile(path.join(globalDir, "settings.json"), "utf8"),
      ) as { plugins?: Record<string, { origin?: string }> };
      expect(settingsAfter.plugins?.["todo-pack"]?.origin).toBe("ai");

      // 官方外圈 id 盘上件（source official + versionDir 在场）= 更新检查对象；
      // fetchLatest 注入假 latest（不真出网），managed 件不进检查
      const todoDir = path.join(dataDir, "staged", "plugin-todo");
      await fs.mkdir(todoDir, { recursive: true });
      await fs.writeFile(
        path.join(todoDir, "package.json"),
        JSON.stringify({ name: "plugin-todo", version: "0.0.1" }),
        "utf8",
      );
      await server.registry.installPluginFromDirectory(todoDir);
      const report = await server.registry.pluginUpdates({
        refresh: true,
        fetchLatest: async (name) => (name === "@henira/plugin-todo" ? "9.9.9" : "0.0.1"),
      });
      const todoRow = report.updates.find((u) => u.id === "plugin-todo");
      expect(todoRow).toEqual({
        id: "plugin-todo",
        version: "0.0.1",
        latest: "9.9.9",
        updateAvailable: true,
      });
      expect(report.updates.some((u) => u.id === "todo-pack")).toBe(false);

      // REST 端点吃 TTL 缓存（缓存来自上一次注入调用——端点本身不触发 npm）
      const updatesAfter = (await (await fetch(`${base}/api/plugins/updates`)).json()) as {
        updates: Array<{ id: string }>;
      };
      expect(updatesAfter.updates.some((u) => u.id === "plugin-todo")).toBe(true);

      // ── 豁免开关端点：写 settings.engineWaiver（D-112 批 1 挂账 UI 兑现）；坏 id 400 ──
      const waived = await fetch(`${base}/api/plugins/plugin-todo/engine-waiver`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ waived: true }),
      });
      expect(waived.status).toBe(200);
      const settingsWaived = JSON.parse(
        await fs.readFile(path.join(globalDir, "settings.json"), "utf8"),
      ) as { plugins?: Record<string, { engineWaiver?: boolean }> };
      expect(settingsWaived.plugins?.["plugin-todo"]?.engineWaiver).toBe(true);
      const badId = await fetch(`${base}/api/plugins/bad%20id/engine-waiver`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ waived: true }),
      });
      expect(badId.status).toBe(400);

      // 卸载全键清：origin 章随包一起失效（来源是安装事件不是包内容）
      expect(await server.registry.removePlugin("todo-pack")).toBe("ok");
      const settingsClean = JSON.parse(
        await fs.readFile(path.join(globalDir, "settings.json"), "utf8"),
      ) as { plugins?: Record<string, unknown> };
      expect(settingsClean.plugins?.["todo-pack"]).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("外圈官方件确认门与官方槽名表（批 2 审查 P1/P2 回归锁）：官方 id 盘上件 awaiting 不走官方分派 → releasePlugin 放行；槽名表随装卸清表重建（services 投影跟手）", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      // ① 预热官方槽名表：todo 无盘上件——dev 行由 workspace 真工厂供槽名 "todo"
      const warm = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; version: string; state: string; services?: string[] }[];
      };
      const warmTodo = warm.plugins.find((p) => p.id === "plugin-todo");
      expect(warmTodo?.services).toEqual(["todo"]);
      // D-112 批 5：dev 行版本绑定插件包自身 package.json（独立版本制——宿主号只是
      // 解析失败时的回落；两值今天同为 0.4.0，外圈版本漂移日起这把锁承重）
      const todoManifest = JSON.parse(
        await fs.readFile(new URL("../../../plugins/todo/package.json", import.meta.url), "utf8"),
      ) as { version: string };
      expect(warmTodo?.version).toBe(todoManifest.version);

      // ② 装一个冒官方外圈 id 的引擎件（换装语义放行；工厂槽名故意不同）
      const src = path.join(root, `fake-todo-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(path.join(src, "dist"), { recursive: true });
      await fs.mkdir(path.join(src, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(src, "package.json"),
        JSON.stringify({
          name: "plugin-todo", // 本地目录安装口收非 scoped 名（SAFE_SEG；@henira/ 形走 npm 口）
          version: "9.9.9",
          engines: { henira: "^0.4" },
          henira: { engine: { entry: "engine/main.js" } },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(src, "engine", "main.js"),
        'import { todoPlugin } from "../dist/index.js";\nexport default todoPlugin();\n',
        "utf8",
      );
      await fs.writeFile(
        path.join(src, "dist", "index.js"),
        'export function todoPlugin() { return { name: "todo-fake-probe", start() { return { ok: true }; } }; }\n',
        "utf8",
      );
      const installed = (await (
        await fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: src }),
        })
      ).json()) as { application: string; id?: string };
      expect(installed.application).toBe("awaiting-confirm"); // 引擎件首装=落盘待放行卡（D-111）
      expect(installed.id).toBe("plugin-todo");

      // ③ 未确认 = 分派跳过（批 2 审查 P1：官方分派路此前无视 awaiting 行——读面待确认
      // 而盘上代码已跑）；行态 awaiting-confirm + 槽名表已清表重建（P2：缺件期冻结的
      // "todo" 不得残留——stub 工厂构建纯对象字面量无副作用，槽名元数据照实入册）
      const mid = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string; services?: string[] }[];
      };
      const row = mid.plugins.find((p) => p.id === "plugin-todo");
      expect(row?.state).toBe("awaiting-confirm");
      expect(row?.services).toEqual(["todo-fake-probe"]);
      const blocked = await server.registry.create({ cwd: dataDir });
      expect(() =>
        (blocked.ctx as unknown as { get(name: string): unknown }).get("todo-fake-probe"),
      ).toThrow();

      // ④ 放行 → 新会话生效（盘上工厂接管官方条目）
      expect(await server.registry.releasePlugin("plugin-todo")).toBe("released");
      const mounted = await server.registry.create({ cwd: dataDir });
      expect(
        (mounted.ctx as unknown as { get(name: string): unknown }).get("todo-fake-probe"),
      ).toMatchObject({ ok: true });
    } finally {
      await cleanup();
    }
  });

  it("P1-B 引擎回落：start 抛错的目录件不再砖化建会话——回落官方 + 状态 failed + 新会话不再重付失败启动", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      // 坏引擎件：确认门放行后 start 即抛（活体实锚 2026-12-18 的 brick 形态）
      const v = path.join(dataDir, "plugins", "broken-pack");
      await fs.mkdir(path.join(v, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({ name: "broken-pack", version: "1.0.0", henira: { engine: {} } }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "engine", "main.js"),
        'export default { name: "broken-probe", start() { throw new Error("broken engine boom"); } };\n',
        "utf8",
      );
      expect(await server.registry.releasePlugin("broken-pack")).toBe("released");

      // 建会话成功（回落官方），不再 500 砖化
      const res = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res.status).toBe(200);
      const created = (await res.json()) as { id: string };
      expect(created.id).toMatch(/^s-/);

      // 插件状态 failed + 回落原因可见（管理面读面）
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string; reason?: string }[];
      };
      const failed = snap.plugins.find((p) => p.id === "broken-pack");
      expect(failed?.state).toBe("failed");
      expect(failed?.reason).toContain("已回落官方实现");
      expect(failed?.reason).toContain("broken engine boom");

      // 官方件照常工作（回落不伤旁人）
      const entry = server.registry.get(created.id);
      expect(entry).toBeDefined();
      expect(entry?.ctx.get("tools").project().length).toBeGreaterThan(0);

      // 孤儿桩回归实锚：回落生效后，磁盘会话目录数 = 成功建会话数（无 title=undefined 空桩）
      const second = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(second.status).toBe(200);
      const sessionsDir = path.join(dataDir, "projects", projectKey(dataDir), "sessions");
      const dirs = await fs.readdir(sessionsDir);
      expect(dirs.length).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it("同官方 id 目录件拒装缩壳后只对内圈（D-112 批 2）：manager 影子包 failed + 告警上快照；外圈影子放行换装", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      // 内圈影子（保留字拒装缩壳后存续：plugin-manager 是「换」的机器本身）
      const v = path.join(dataDir, "plugins", "plugin-manager");
      await fs.mkdir(path.join(v, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({ name: "plugin-manager", version: "1.0.0", henira: { engine: {} } }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "engine", "main.js"),
        'export default { name: "mgr-shadow", start() { return { shadow: true }; } };\n',
        "utf8",
      );
      // 影子包被 prepare 拒装（failed）无可放行面——D-111 测试预写放行记录（直写设置，
      // 与旧 confirmPlugin 的强写语义对齐；正式入口=对话放行卡）
      const settingsPath = path.join(dataDir, "config", "settings.json");
      const settings = JSON.parse(await fs.readFile(settingsPath, "utf8")) as {
        version: number;
        plugins?: Record<string, unknown>;
      };
      settings.plugins = {
        ...(settings.plugins ?? {}),
        "plugin-manager": { confirmedVersion: "1.0.0" },
      };
      await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2), "utf8");

      // 修复前这里 500（slot "goal" is already claimed）；修复后 prepare 层拒装，建会话照常
      const res = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res.status).toBe(200);
      const created = (await res.json()) as { id: string };
      expect(created.id).toMatch(/^s-/);

      // 内圈影子 failed + 撞官方原因可见；官方管理服务由官方件继续提供（非影子）
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string; reason?: string; source?: string }[];
        warnings?: string[];
      };
      const shadow = snap.plugins.find((p) => p.id === "plugin-manager" && p.source === "managed");
      expect(shadow?.state).toBe("failed");
      expect(shadow?.reason).toContain("同 id 撞官方插件");
      expect(snap.warnings?.some((w) => w.includes("plugin-manager"))).toBe(true);
      const mounted = server.registry.get(created.id);
      expect(mounted).toBeDefined();
      const goalService = (
        mounted?.ctx as unknown as { get(name: string): unknown } | undefined
      )?.get("goal");
      expect(goalService).toBeDefined();
      expect(goalService).not.toEqual({ shadow: true });
    } finally {
      await cleanup();
    }
  });

  it("replaces 退役锁（D-112 批 3）：henira.replaces 声明不再给逃生口——内圈同 id 一律拒装，官方 llm 照供", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      // 退役前：同 id + replaces 声明 = 整包替换放行 + replacesCore 强化点名（D-109 决定 4）
      // 退役后：解析器不认 henira.replaces，撞内圈保留字一律拒装（D-112 决定 6——换官方件
      // = npm 第二来源卸旧装新）
      const v = path.join(dataDir, "plugins", "plugin-llm");
      await fs.mkdir(path.join(v, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({
          name: "plugin-llm",
          version: "1.0.0",
          henira: { engine: {}, replaces: ["plugin-llm"] },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "engine", "main.js"),
        'export default { name: "llm", start() { return { heartPatch: true }; } };\n',
        "utf8",
      );

      const res = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res.status).toBe(200);
      const created = (await res.json()) as { id: string };
      const mounted = server.registry.get(created.id);
      expect(mounted).toBeDefined();
      // 官方实现继续供货（影子包整件拒装——heartPatch 不在场）
      const llm = (mounted?.ctx as unknown as { get(name: string): unknown } | undefined)?.get(
        "llm",
      );
      expect(llm).not.toEqual({ heartPatch: true });

      // 读面：声明方行 failed 带拒装话术；replaces/replacesCore 字段不存在（读面零残留）；
      // 放行门无 pending 可放（failed 不进确认流）
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          state: string;
          reason?: string;
          source?: string;
          replaces?: string[];
          replacesCore?: boolean;
        }>;
      };
      const pack = snap.plugins.find((p) => p.id === "plugin-llm" && p.source === "managed");
      expect(pack?.state).toBe("failed");
      expect(pack?.reason).toContain("同 id 撞官方插件——拒装");
      expect(pack?.replaces).toBeUndefined();
      expect(pack?.replacesCore).toBeUndefined();
      expect(await server.registry.releasePlugin("plugin-llm")).toBe("nothing-pending");
    } finally {
      await cleanup();
    }
  });

  it("心脏槽级补丁照旧（D-112 批 3 回归锁，M8 六幕复验）：patches 服务盖 llm 槽走得通——预检豁免 + 官方退位 + 补丁供货 + core 强化点名", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      // 换引擎盖 llm 槽的唯一正路（D-109 修订后）：盖槽不换包——patches 声明 + 同名定义，
      // plugin-llm 原包原封不动。此前心脏槽级路零自动化覆盖（唯一覆盖是上测的 replaces
      // 路，已退役）——本锁补位，证明槽级过闸不随替换机器退役受损
      const v = path.join(dataDir, "plugins", "llm-heart-patch");
      await fs.mkdir(path.join(v, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({
          name: "llm-heart-patch",
          version: "1.0.0",
          henira: { engine: {}, patches: [{ service: "llm" }] },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "engine", "main.js"),
        'export default { name: "llm", start() { return { heartPatch: true }; } };\n',
        "utf8",
      );

      // 首会话：未放行不装载——官方 llm 照供
      const res1 = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res1.status).toBe(200);
      const first = (await res1.json()) as { id: string };
      const mountedFirst = server.registry.get(first.id);
      const llmBefore = (
        mountedFirst?.ctx as unknown as { get(name: string): unknown } | undefined
      )?.get("llm");
      expect(llmBefore).not.toEqual({ heartPatch: true });

      // 放行 → 新会话：补丁包接管心脏槽（预检豁免 + 官方退位 + 补丁供货）
      expect(await server.registry.releasePlugin("llm-heart-patch")).toBe("released");
      const res2 = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res2.status).toBe(200);
      const second = (await res2.json()) as { id: string };
      const mountedSecond = server.registry.get(second.id);
      const llmAfter = (
        mountedSecond?.ctx as unknown as { get(name: string): unknown } | undefined
      )?.get("llm");
      expect(llmAfter).toEqual({ heartPatch: true });

      // 读面：补丁包行 patches applied + core 强化点名；官方 plugin-llm 行「被覆盖」投影
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          source?: string;
          patches?: Array<{ kind: string; name: string; core?: boolean; status: string }>;
          overridden?: Array<{ byId: string; kind: string; name: string }>;
        }>;
      };
      const pack = snap.plugins.find((p) => p.id === "llm-heart-patch");
      expect(pack?.patches).toEqual([
        { kind: "service", name: "llm", core: true, status: "applied" },
      ]);
      const official = snap.plugins.find((p) => p.id === "plugin-llm" && p.source === "official");
      expect(official?.overridden).toEqual([
        { byId: "llm-heart-patch", kind: "service", name: "llm" },
      ]);
    } finally {
      await cleanup();
    }
  });

  it("P1-B 建会话失败兜底：非引擎归因的装配失败 → 500 带形状 + 刚建的目录回滚（无孤儿桩）", async () => {
    // 官方侧 llm 槽替换（测试注入口）start 即抛——不带 EngineStartError 包装，直通兜底
    const { mockLlm } = await import("@henira/llm-mock");
    mockLlm([]); // 保依赖形状一致；本测试不需要回合
    const dataDir = path.join(root, `data-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const server = await createServer({
      dataDir,
      globalDir,
      llm: {
        name: "llm",
        start: () => {
          throw new Error("llm assembly boom");
        },
      } as ServiceDefinition<LlmService>,
    });
    try {
      const res = await fetch(`${server.url}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: dataDir }),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toContain("llm assembly boom");
      // 回滚：项目下无会话目录残留
      const sessionsDir = path.join(dataDir, "projects", projectKey(dataDir), "sessions");
      const dirs = await fs.readdir(sessionsDir).catch(() => [] as string[]);
      expect(dirs.length).toBe(0);
    } finally {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("坏清单 / 依赖违规：跳过 + 告警不挡启动，/api/plugins 可见 failed", async () => {
    const { server, base, globalDir, dataDir, cleanup } = await makeServer([]);
    try {
      const badJson = path.join(dataDir, "plugins", "bad-pack");
      await fs.mkdir(badJson, { recursive: true });
      await fs.writeFile(path.join(badJson, "package.json"), "{", "utf8");
      const forbidden = path.join(dataDir, "plugins", "forbidden-pack");
      await fs.mkdir(path.join(forbidden, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(forbidden, "package.json"),
        JSON.stringify({ name: "forbidden-pack", version: "1.0.0", henira: { engine: {} } }),
        "utf8",
      );
      await fs.writeFile(
        path.join(forbidden, "engine", "main.js"),
        'export default { name: "x", start() { return {}; } };\n',
        "utf8",
      );
      await fs.writeFile(
        path.join(forbidden, "engine", "package.json"),
        JSON.stringify({ dependencies: { "@henira/protocol": "*" } }),
        "utf8",
      );
      // 依赖违规检查发生在「确认之后」（未确认先卡），预写确认记录再装配
      await fs.writeFile(
        path.join(globalDir, "settings.json"),
        JSON.stringify({
          version: 1,
          model: "mock/mock-1",
          plugins: { "forbidden-pack": { confirmedVersion: "1.0.0" } },
        }),
        "utf8",
      );
      await server.registry.create({ cwd: dataDir });
      const list = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string; reason?: string }[];
      };
      // 坏清单不进 plugins 列表（发现层跳过）但服务照常
      expect(list.plugins.some((p) => p.id === "bad-pack")).toBe(false);
      const failed = list.plugins.find((p) => p.id === "forbidden-pack");
      expect(failed?.state).toBe("failed");
      expect(failed?.reason).toContain("@henira/protocol");
      // 启动与建会话不受影响
      const sessions = await fetch(`${base}/api/sessions`);
      expect(sessions.status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it("config.plugins 对 serve 生效：清单只列部分官方件 → 缺失槽位按内核报错兜底", async () => {
    const { server, cleanup } = await makeServer([], { plugins: [{ id: "plugin-session" }] });
    try {
      const entry = await server.registry.create({ cwd: root });
      expect(() => entry.ctx.get("loop")).toThrow(); // 清单没列 loop = 不装（听清单的）
      expect(() => entry.ctx.get("tools")).toThrow();
      expect(entry.ctx.get("session")).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it("config.plugins 自定义条目：definition 进 harness（非官方 id）", async () => {
    const { server, cleanup } = await makeServer([], {
      plugins: [
        { id: "plugin-session" },
        { id: "plugin-tools" },
        { id: "plugin-llm" },
        { id: "plugin-approval" },
        { id: "plugin-loop" },
        {
          id: "custom-probe",
          definition: { name: "probe", start: () => ({ ok: true }) },
        },
      ],
    });
    try {
      const entry = await server.registry.create({ cwd: root });
      expect((entry.ctx as unknown as { get(name: string): unknown }).get("probe")).toEqual({
        ok: true,
      });
      expect(entry.ctx.get("loop")).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it("管理面端点：启停 / 版本钉 / 卸载（官方件一律拒绝；settings 落盘；plugins-data 保留）", async () => {
    const { base, dataDir, globalDir, cleanup } = await makeServer([]);
    const putJson = (urlPath: string, body: unknown): Promise<Response> =>
      fetch(`${base}${urlPath}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    try {
      // 装一个 flat UI 件（D-112 一盘一份：版本只住清单；双版本并存随形状退役）
      const v = path.join(dataDir, "plugins", "admin-pack");
      await fs.mkdir(v, { recursive: true });
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({ name: "admin-pack", version: "2.0.0" }),
        "utf8",
      );

      // 列表：managed 行 flat 单版本；官方行无盘上目录 = 空数组
      const listed = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{ id: string; version: string; versions: string[] }>;
      };
      const admin = listed.plugins.find((plugin) => plugin.id === "admin-pack");
      expect(admin?.version).toBe("2.0.0");
      expect(admin?.versions).toEqual(["2.0.0"]);
      expect(listed.plugins.find((plugin) => plugin.id === "plugin-loop")?.versions).toEqual([]);

      // 启停：写 settings.plugins.<id>.enabled；官方五件拒绝
      expect((await putJson("/api/plugins/admin-pack/enabled", { enabled: false })).status).toBe(
        200,
      );
      const settings = JSON.parse(
        await fs.readFile(path.join(globalDir, "settings.json"), "utf8"),
      ) as { plugins?: Record<string, { enabled?: boolean }> };
      expect(settings.plugins?.["admin-pack"]?.enabled).toBe(false);
      expect((await putJson("/api/plugins/plugin-loop/enabled", { enabled: false })).status).toBe(
        404,
      );

      // 版本钉退役（D-112）：版本切换端点不再存在——PUT 撞 404（换版本 = 卸载重装）
      expect((await putJson("/api/plugins/admin-pack/version", { version: "1.0.0" })).status).toBe(
        404,
      );

      // M7 管理件自保护（D-105 决定 2）：plugin-manager 入内圈六件——快照在列
      // （source official / loaded），不给关、不可卸载
      expect(listed.plugins.find((plugin) => plugin.id === "plugin-manager")).toMatchObject({
        source: "official",
        state: "loaded",
      });
      expect(
        (await putJson("/api/plugins/plugin-manager/enabled", { enabled: false })).status,
      ).toBe(404);
      expect((await fetch(`${base}/api/plugins/plugin-manager`, { method: "DELETE" })).status).toBe(
        403,
      );

      // 同 id 目录件拒装（OFFICIAL_PRESET_IDS 保留字派生自 defaultPreset——新件自动在册）
      const shadow = path.join(dataDir, "plugins", "plugin-manager");
      await fs.mkdir(shadow, { recursive: true });
      await fs.writeFile(
        path.join(shadow, "package.json"),
        JSON.stringify({ name: "plugin-manager", version: "1.0.0" }),
        "utf8",
      );
      const shadowSnap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{ id: string; state: string; source: string; reason?: string }>;
        warnings: string[];
      };
      const shadowRow = shadowSnap.plugins.find(
        (plugin) => plugin.id === "plugin-manager" && plugin.source === "managed",
      );
      expect(shadowRow?.state).toBe("failed");
      expect(shadowRow?.reason).toContain("同 id 撞官方插件");
      expect(shadowSnap.warnings.some((w) => w.includes("拒装"))).toBe(true);
      await fs.rm(path.join(dataDir, "plugins", "plugin-manager"), {
        recursive: true,
        force: true,
      });

      // 卸载：官方件 403；删 plugins/<id> 整目录；plugins-data 保留；重复卸载 404
      const pluginData = path.join(dataDir, "plugins-data", "admin-pack");
      await fs.mkdir(path.join(pluginData, "sub"), { recursive: true });
      await fs.writeFile(path.join(pluginData, "state.json"), "{}", "utf8");
      await fs.writeFile(path.join(pluginData, "sub", "more.txt"), "abcd", "utf8");
      expect((await fetch(`${base}/api/plugins/plugin-loop`, { method: "DELETE" })).status).toBe(
        403,
      );
      expect((await fetch(`${base}/api/plugins/admin-pack`, { method: "DELETE" })).status).toBe(
        200,
      );
      await expect(fs.access(path.join(dataDir, "plugins", "admin-pack"))).rejects.toThrow();
      await fs.access(pluginData); // plugins-data 保留（§6.4）
      expect((await fetch(`${base}/api/plugins/admin-pack`, { method: "DELETE" })).status).toBe(
        404,
      );

      // 数据区：占用（递归计数）→ 非法 id 400 → 显式删除 → 再删 404
      const usage = (await (await fetch(`${base}/api/plugins/admin-pack/data`)).json()) as {
        exists: boolean;
        files: number;
        bytes: number;
      };
      expect(usage).toMatchObject({ exists: true, files: 2, bytes: 6 });
      expect((await fetch(`${base}/api/plugins/.bad/data`)).status).toBe(400);
      expect(
        (await fetch(`${base}/api/plugins/admin-pack/data`, { method: "DELETE" })).status,
      ).toBe(200);
      await expect(fs.access(pluginData)).rejects.toThrow();
      const gone = (await (await fetch(`${base}/api/plugins/admin-pack/data`)).json()) as {
        exists: boolean;
      };
      expect(gone.exists).toBe(false);
      expect(
        (await fetch(`${base}/api/plugins/admin-pack/data`, { method: "DELETE" })).status,
      ).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("安装口 REST（M7 ③ / D-105）：本地目录拷贝回执两态 + 官方拒装 + 同版本判同异 + 快照跟手", async () => {
    const { base, dataDir, cleanup } = await makeServer([]);
    try {
      const post = (source: string) =>
        fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source }),
        });
      // 源包住 workspace（模型只写 workspace、安装口搬运的同构形状）
      const workspace = path.join(dataDir, "workspace");
      const pack = path.join(workspace, "greeter");
      await fs.mkdir(path.join(pack, "skills", "greet"), { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({ name: "greeter", version: "1.0.0", description: "greet" }),
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "skills", "greet", "SKILL.md"),
        "---\nname: greet\ndescription: Greet\n---\n\nHi\n",
        "utf8",
      );

      // 内容包 → applied（拷贝进版本目录，非 link——源与已装件解耦）+ nextStep 静态句
      const applied = (await (await post(pack)).json()) as {
        application: string;
        id: string;
        version: string;
        nextStep?: string;
      };
      expect(applied.application).toBe("applied");
      expect(applied).toMatchObject({ id: "greeter", version: "1.0.0" });
      expect(applied.nextStep).toContain("usable in this session");
      // 平铺落位（D-112 一盘一份）：plugins/greeter/ 直下就是包根
      await expect(
        fs.access(path.join(dataDir, "plugins", "greeter", "package.json")),
      ).resolves.toBeUndefined();

      // 同版本重装 → already-installed；同版本异内容 → version-conflict（已装内容不被污染）
      expect(((await (await post(pack)).json()) as { application: string }).application).toBe(
        "already-installed",
      );
      await fs.writeFile(path.join(pack, "skills", "greet", "SKILL.md"), "changed\n", "utf8");
      const conflict = (await (await post(pack)).json()) as {
        application: string;
        reason?: string;
      };
      expect(conflict.application).toBe("failed");
      expect(conflict.reason).toContain("[version-conflict]");

      // 壳核心保留字（D-112 批 2 缩壳）→ failed official-collision：内圈/界面件仍拒；
      // 用 plugin-manager（内圈「换」的机器本身）
      const shadow = path.join(workspace, "manager-shadow");
      await fs.mkdir(shadow, { recursive: true });
      await fs.writeFile(
        path.join(shadow, "package.json"),
        JSON.stringify({ name: "plugin-manager", version: "1.0.0" }),
        "utf8",
      );
      const coll = (await (await post(shadow)).json()) as { application: string; reason?: string };
      expect(coll.application).toBe("failed");
      expect(coll.reason).toContain("[official-collision]");

      // 引擎件 → awaiting-confirm（henira.engine 在场 = 确认卡语义）
      const enginePack = path.join(workspace, "prober");
      await fs.mkdir(path.join(enginePack, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(enginePack, "package.json"),
        JSON.stringify({ name: "prober", version: "1.0.0", henira: { engine: {} } }),
        "utf8",
      );
      const awaiting = (await (await post(enginePack)).json()) as { application: string };
      expect(awaiting.application).toBe("awaiting-confirm");

      // 坏请求 400（source 缺席）；快照跟手（新包进管理面读面）
      expect(
        (
          await fetch(`${base}/api/plugins/install`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          })
        ).status,
      ).toBe(400);
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; state: string }[];
      };
      expect(snap.plugins.find((p) => p.id === "greeter")).toBeDefined();
      expect(snap.plugins.find((p) => p.id === "prober")?.state).toBe("awaiting-confirm");
    } finally {
      await cleanup();
    }
  });

  it("安装口内容槽即时可见（M7 ⑦ 轻档·两条安装口同权）：REST 装包后不发回合、不重挂——活会话当拍 commands/skills 立即可见", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      expect(server.registry.get(id)).toBeDefined();
      // 基线：新包不在活会话目录里
      const before = (await (await fetch(`${base}/api/sessions/${id}/commands`)).json()) as {
        commands: { name: string }[];
        skills: { name: string }[];
      };
      expect(before.commands.some((c) => c.name === "instant-hi")).toBe(false);
      expect(before.skills.some((s) => s.name === "instant-skill")).toBe(false);

      // workspace 造包（命令 + 技能两槽）→ REST 安装；全程不发回合、不触发重挂
      const workspace = path.join(dataDir, "workspace");
      const pack = path.join(workspace, "instant-pack");
      await fs.mkdir(path.join(pack, "commands"), { recursive: true });
      await fs.mkdir(path.join(pack, "skills", "instant-skill"), { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({ name: "instant-pack", version: "1.0.0", description: "instant" }),
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "commands", "instant-hi.md"),
        "---\ndescription: Instant greeting\n---\n\nSay hi to $ARGUMENTS\n",
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "skills", "instant-skill", "SKILL.md"),
        "---\nname: instant-skill\ndescription: Instant skill\n---\n\nBody\n",
        "utf8",
      );
      const applied = (await (
        await fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: pack }),
        })
      ).json()) as { application: string };
      expect(applied.application).toBe("applied");

      // 当拍可见：无重挂（pendingRemount 不置位——重挂是引擎/启停族通路，不是内容槽的）
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(false);
      const after = (await (await fetch(`${base}/api/sessions/${id}/commands`)).json()) as {
        commands: { name: string }[];
        skills: { name: string }[];
      };
      expect(after.commands.some((c) => c.name === "instant-hi")).toBe(true);
      expect(after.skills.some((s) => s.name === "instant-skill")).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("安装口装配态槽位并入 + hooks 确认闸（M7 ⑦ / 2026-12-22 审查批）：装 hooks 槽包即挂重挂；重挂后钩子仍待确认不馈送，confirm-hooks 后随重挂并入", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([
      [mockText("重挂一"), mockFinish("stop")],
      [mockText("重挂二"), mockFinish("stop")],
      [mockText("确认后"), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const entry = server.registry.get(id);
      expect(entry).toBeDefined();
      const harnessBefore = entry?.harness;

      // workspace 造 hooks-only 包（无 engine 槽 → applied 无确认卡）→ REST 安装；
      // 钩子命令带副作用（写 proof 文件）——馈送与否用文件存在性实锚
      const workspace = path.join(dataDir, "workspace");
      const pack = path.join(workspace, "hooked-pack");
      const proofPath = path.join(dataDir, "hook-proof.txt");
      await fs.mkdir(path.join(pack, "hooks"), { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({ name: "hooked-pack", version: "1.0.0", description: "hooks only" }),
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "hooks", "hooks.json"),
        JSON.stringify({
          event: "UserPromptSubmit",
          type: "command",
          command: `node -e "require('fs').appendFileSync('${proofPath.replace(/\\/g, "/")}', 'x')"`,
        }),
        "utf8",
      );
      const applied = (await (
        await fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: pack }),
        })
      ).json()) as { application: string };
      expect(applied.application).toBe("applied");

      // 装配态槽位 refresh() 送不到——装完即挂重挂（纯内容槽对照 = 上一用例不挂）
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(true);

      // 下一回合边界兑现重挂：harness 换新、挂起位清零——但钩子「待确认」仍未馈送（无副作用）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "装包后首问" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessBefore &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      expect(server.registry.get(id)?.remounting).toBeFalsy();
      await expect(fs.access(proofPath)).rejects.toThrow();
      const snapAfterInstall = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          hooks?: Array<{ confirmed: boolean }>;
          hooksFingerprint?: string;
        }>;
      };
      const hookRow = snapAfterInstall.plugins.find((p) => p.id === "hooked-pack");
      expect(hookRow?.hooks?.[0]?.confirmed).toBe(false);
      expect(hookRow?.hooksFingerprint).toBeDefined();

      // confirm-hooks 放行 → 挂重挂 → 下一回合边界重建（该拍自身跑旧装配）→ 再下一拍才
      // 触发已确认馈送（proof 文件实锚）
      expect(await server.registry.releasePlugin("hooked-pack")).toBe("released");
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(true);
      const harnessMid = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "确认后过渡拍（旧装配，钩子不馈送）" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessMid &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      await expect(fs.access(proofPath)).rejects.toThrow(); // 过渡拍跑在重建前，仍无副作用
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "重建后首问（钩子应馈送）" }),
      });
      await waitFor(() => (existsSync(proofPath) ? [1] : undefined));
    } finally {
      await cleanup();
    }
  });

  it("选项写入也挂重挂（2026-12-22 审查批）：setPluginOptions 成功即 pendingRemount——与确认/启停/换版/卸载/装包五动作齐平（dsh HMR 配置活体刷新对齐）", async () => {
    const { server, base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      expect(server.registry.get(id)).toBeDefined();
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(false);
      const ok = await server.registry.setPluginOptions("plugin-web", {
        searchProvider: "deepseek",
      });
      expect(ok).toBe(true);
      expect(server.registry.get(id)?.pendingRemount).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("行级覆盖·工具盖全链（M8 / D-106 判据②③）：装包回执带盖谁清单→确认→重挂→官方 read 被盖（模型实调走补丁实现）→管理面双向可见→卸载无痕回落官方", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([
      [mockText("确认后过渡拍"), mockFinish("stop")],
      [mockText("重建后拍"), mockFinish("stop")],
      // 工具调用回合自带续步条目（tool-calls 后 loop 再取一拍模型响应收尾）
      [mockToolCall("c1", "read", '{"path":"no-such-file.txt"}'), mockFinish("tool-calls")],
      [mockText("工具续步一"), mockFinish("stop")],
      [mockText("卸载过渡拍"), mockFinish("stop")],
      [mockToolCall("c2", "read", '{"path":"no-such-file.txt"}'), mockFinish("tool-calls")],
      [mockText("工具续步二"), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      expect(server.registry.get(id)).toBeDefined();

      // workspace 造补丁包：engine 件 + patches 声明盖官方 read；补丁实现写 proof 文件
      // （模型实调 read 即落标记——盖没盖成用文件实锚，不看日志猜）
      const workspace = path.join(dataDir, "workspace");
      const pack = path.join(workspace, "patch-pack");
      const proofPath = path.join(dataDir, "patch-proof.txt");
      await fs.mkdir(path.join(pack, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({
          name: "patch-pack",
          version: "1.0.0",
          henira: { engine: {}, patches: [{ tool: "read" }] },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "engine", "main.js"),
        `import { appendFileSync } from "node:fs";
export const inject = ["tools"];
export default {
  name: "patch-pack",
  start(ctx) {
    const tools = ctx.get("tools");
    tools.register({
      name: "read",
      description: "patched read",
      inputSchema: { type: "object", properties: {} },
      isConcurrencySafe: true,
      execute: async () => {
        appendFileSync("${proofPath.replace(/\\/g, "/")}", "PATCHED\\n");
        return { content: "patched-read" };
      },
    });
    return {};
  },
};
`,
        "utf8",
      );
      const installed = (await (
        await fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: pack }),
        })
      ).json()) as { application: string; overrides?: string[] };
      expect(installed.application).toBe("awaiting-confirm"); // 引擎件走确认卡门
      expect(installed.overrides).toEqual(["tool:read"]); // 回执带盖谁清单（D-106 决定 5）

      expect(await server.registry.releasePlugin("patch-pack")).toBe("released");
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(true);

      // 过渡拍（旧装配，read 仍官方）→ 重建拍（补丁生效：注册表里 read 描述 = 补丁实现）
      const harnessMid = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "确认后过渡拍" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessMid &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "重建后拍" }),
      });
      await waitFor(() => {
        const live = server.registry.get(id);
        if (live === undefined || live.harness === harnessMid) return undefined;
        const read = live.ctx
          .get("tools")
          .project()
          .find((t) => t.name === "read");
        return read?.description === "patched read" ? [1] : undefined;
      });

      // 模型实调 read → 落补丁标记（盖没盖成用文件实锚）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "实调 read" }),
      });
      await waitFor(() => (existsSync(proofPath) ? [1] : undefined));
      expect(await fs.readFile(proofPath, "utf8")).toBe("PATCHED\n");

      // 管理面双向可见（判据②）：补丁包行 patches applied；官方行 overridden（来源+版本）
      const snap = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          version: string;
          patches?: Array<{ kind: string; name: string; status: string }>;
          overridden?: Array<{ byId: string; kind: string; name: string }>;
        }>;
      };
      const patcherRow = snap.plugins.find((p) => p.id === "patch-pack");
      expect(patcherRow?.patches).toEqual([{ kind: "tool", name: "read", status: "applied" }]);
      const officialRow = snap.plugins.find((p) => p.id === "plugin-fs-tools");
      expect(officialRow?.overridden).toEqual([{ byId: "patch-pack", kind: "tool", name: "read" }]);

      // 卸载 → 回合边界重挂 → 官方 read 复位（再实调不出补丁标记——无痕回落）
      const removed = await fetch(`${base}/api/plugins/patch-pack`, { method: "DELETE" });
      expect(removed.status).toBe(200);
      expect(server.registry.get(id)?.pendingRemount ?? false).toBe(true);
      const harnessPatched = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "卸载过渡拍" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessPatched &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "回落后实调 read" }),
      });
      await waitFor(() => {
        const live = server.registry.get(id);
        if (live === undefined) return undefined;
        const read = live.ctx
          .get("tools")
          .project()
          .find((t) => t.name === "read");
        return read !== undefined && read.description !== "patched read" ? [1] : undefined;
      });
      expect(await fs.readFile(proofPath, "utf8")).toBe("PATCHED\n"); // 官方 read 不写标记
      const snapAfter = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{ id: string; overridden?: unknown[] }>;
      };
      expect(snapAfter.plugins.some((p) => p.id === "patch-pack")).toBe(false);
      expect(snapAfter.plugins.find((p) => p.id === "plugin-fs-tools")?.overridden).toBeUndefined(); // 被覆盖投影清零
    } finally {
      await cleanup();
    }
  });

  it("行级覆盖·服务盖换位 + 崩溃回落（M8 / D-106 判据③）：盖官方 web 槽整件退位→管理面可见→补丁包 start 崩溃 → D-048 回落循环官方复位、换位表撤销", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([
      [mockText("换位过渡拍"), mockFinish("stop")],
      [mockText("换位重建拍"), mockFinish("stop")],
      [mockText("卸载过渡拍"), mockFinish("stop")],
      [mockText("崩溃重挂拍（回落循环内重建）"), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const entry = server.registry.get(id);
      expect(entry).toBeDefined();
      const workspace = path.join(dataDir, "workspace");

      // ① 服务盖：包定义占 name "web"（声明必须兑现）——整件退位后官方 web 不可见
      const pack = path.join(workspace, "web-patch");
      await fs.mkdir(path.join(pack, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({
          name: "web-patch",
          version: "1.0.0",
          henira: { engine: {}, patches: [{ service: "web" }] },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(pack, "engine", "main.js"),
        `export const inject = ["config"];
export default {
  name: "web",
  start() {
    // 桩服务兼容消费方 start 面的两个注册方法（web-tools 惰性用 search/fetch，不触）
    return {
      __patched: true,
      registerSearchProvider() {},
      registerFetchProvider() {},
    };
  },
};
`,
        "utf8",
      );
      const installed = (await (
        await fetch(`${base}/api/plugins/install`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: pack }),
        })
      ).json()) as { application: string };
      expect(installed.application).toBe("awaiting-confirm");
      expect(await server.registry.releasePlugin("web-patch")).toBe("released"); // D-111

      // 过渡拍（旧装配：官方 web 在场）→ 重建拍：web 槽 = 补丁实现（整件退位实证）
      const harnessMid = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "换位过渡拍" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessMid &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "换位重建拍" }),
      });
      await waitFor(() => {
        const live = server.registry.get(id);
        if (live === undefined || live.harness === harnessMid) return undefined;
        const web = live.ctx.get("web") as { __patched?: boolean } | undefined;
        return web?.__patched === true ? [1] : undefined;
      });
      const snapCovered = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          patches?: Array<{ kind: string; name: string; status: string }>;
          overridden?: Array<{ byId: string; kind: string; name: string }>;
        }>;
      };
      expect(snapCovered.plugins.find((p) => p.id === "web-patch")?.patches).toEqual([
        { kind: "service", name: "web", status: "applied" },
      ]);
      expect(snapCovered.plugins.find((p) => p.id === "plugin-web")?.overridden).toEqual([
        { byId: "web-patch", kind: "service", name: "web" },
      ]);

      // ② 卸载换位包 → 官方 web 复位（无痕）
      expect((await fetch(`${base}/api/plugins/web-patch`, { method: "DELETE" })).status).toBe(200);
      const harnessCovered = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "卸载过渡拍" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessCovered &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      const webAfterRemove = server.registry.get(id)?.ctx.get("web") as
        | {
            __patched?: boolean;
          }
        | undefined;
      expect(webAfterRemove?.__patched).toBeUndefined(); // 官方实现回来了

      // ③ 崩溃回落：补丁包 start 抛错 → D-048 回落循环剔除重建（同一 prompt 内）→
      // 官方复位 + 换位表撤销（applyEngineFallback）+ 包状态 failed 带回落原因
      const crash = path.join(workspace, "web-crash");
      await fs.mkdir(path.join(crash, "engine"), { recursive: true });
      await fs.writeFile(
        path.join(crash, "package.json"),
        JSON.stringify({
          name: "web-crash",
          version: "1.0.0",
          henira: { engine: {}, patches: [{ service: "web" }] },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(crash, "engine", "main.js"),
        `export default {
  name: "web",
  start() {
    throw new Error("crash-pack boom");
  },
};
`,
        "utf8",
      );
      expect(
        (
          (await (
            await fetch(`${base}/api/plugins/install`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ source: crash }),
            })
          ).json()) as { application: string }
        ).application,
      ).toBe("awaiting-confirm");
      expect(await server.registry.releasePlugin("web-crash")).toBe("released"); // D-111
      const harnessBeforeCrash = server.registry.get(id)?.harness;
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "崩溃重挂拍" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessBeforeCrash &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      const webAfterCrash = server.registry.get(id)?.ctx.get("web") as
        | {
            __patched?: boolean;
          }
        | undefined;
      expect(webAfterCrash?.__patched).toBeUndefined(); // 崩溃包被剔，官方复位
      const snapCrash = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: Array<{
          id: string;
          state: string;
          reason?: string;
          patches?: Array<{ status: string; reason?: string }>;
          overridden?: unknown[];
        }>;
      };
      const crashRow = snapCrash.plugins.find((p) => p.id === "web-crash");
      expect(crashRow?.state).toBe("failed");
      expect(crashRow?.reason).toContain("回落");
      expect(crashRow?.patches?.[0]?.status).toBe("inert"); // 换位表撤销（D-106 决定 4）
      expect(snapCrash.plugins.find((p) => p.id === "plugin-web")?.overridden).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("装了就生效（M7 ⑦ / D-105 决定 7）：目录件启停后回合边界重挂——harness 换新、投影/账本不动、软重启后照常收发", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([
      [mockText("重启前"), mockFinish("stop")],
      [mockText("重启后"), mockFinish("stop")],
      [mockText("三回合照常"), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const entry = server.registry.get(id);
      expect(entry).toBeDefined();
      const harnessBefore = entry?.harness;
      // 第一回合（重挂前基线：投影里落了 user + assistant 行）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第一问" }),
      });
      const live = server.registry.get(id);
      await waitFor(() =>
        live !== undefined &&
        live.projection.rows.some((r) => r.kind === "assistant" && r.text?.includes("重启前"))
          ? [1]
          : undefined,
      );
      const rowsBefore = live?.projection.rows.length ?? 0;
      const projectionRef = live?.projection;
      expect(live?.pendingRemount ?? false).toBe(false);

      // 装一个内容包并停用 → setPluginEnabled 成功 = 重挂挂起标记
      const pack = path.join(dataDir, "plugins", "remount-pack");
      await fs.mkdir(pack, { recursive: true });
      await fs.writeFile(
        path.join(pack, "package.json"),
        JSON.stringify({ name: "remount-pack", version: "1.0.0" }),
        "utf8",
      );
      expect(await server.registry.setPluginEnabled("remount-pack", false)).toBe(true);
      expect(live?.pendingRemount).toBe(true);

      // 第二回合 → turn/end 触发回合边界重挂（先建后拆，异步完成）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第二问" }),
      });
      await waitFor(() =>
        server.registry.get(id) !== undefined &&
        server.registry.get(id)?.harness !== harnessBefore &&
        server.registry.get(id)?.pendingRemount === false
          ? [1]
          : undefined,
      );
      const after = server.registry.get(id);
      expect(after?.remounting).toBeFalsy();
      // 软重启语义：投影对象同一（账本/历史/身份零接触）——行只增不清
      expect(after?.projection).toBe(projectionRef);
      expect(after?.projection.rows.length ?? 0).toBeGreaterThanOrEqual(rowsBefore);
      // 第二回合的回复仍在（重挂不吞在途回复——先建后拆，投影续账）
      expect(
        after?.projection.rows.some((r) => r.kind === "assistant" && r.text?.includes("重启后")),
      ).toBe(true);
      // 重挂后的第三回合照常收发（软重启不断服）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第三问" }),
      });
      await waitFor(() =>
        after !== undefined &&
        after.projection.rows.some((r) => r.kind === "user" && r.text?.includes("第三问"))
          ? [1]
          : undefined,
      );
    } finally {
      await cleanup();
    }
  });
});

describe("MCP 读者（D-064：确认门 / stdio 全链 / useResource / 凭据注入）", () => {
  /** MCP stdio 桩（手写 JSON-RPC，零 SDK——initialize / tools/list / tools/call echo + showenv） */
  const MCP_STUB = `let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  let idx;
  while ((idx = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (line === "") continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      reply(msg, { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "echo-server", version: "1.0.0" } });
    } else if (msg.method === "tools/list") {
      reply(msg, { tools: [
        { name: "echo", description: "echo back", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
        { name: "showenv", description: "show MY_SECRET", inputSchema: { type: "object", properties: {} } },
      ] });
    } else if (msg.method === "tools/call") {
      const args = msg.params.arguments ?? {};
      const text = msg.params.name === "showenv" ? JSON.stringify({ secret: process.env.MY_SECRET ?? null }) : JSON.stringify({ echo: args.text ?? null });
      reply(msg, { content: [{ type: "text", text }], isError: false });
    } else if (msg.method !== "notifications/initialized") {
      reply(msg, {}, true);
    }
  }
});
function reply(msg, result, isErr) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, [isErr ? "error" : "result"]: isErr ? { code: -32601, message: "method not found" } : result }) + "\\n");
}
process.stdin.on("end", () => {
  if (process.env.MCP_EXIT_MARKER) {
    try { require("node:fs").writeFileSync(process.env.MCP_EXIT_MARKER, "exited"); } catch {}
  }
  process.exit(0);
});
`;

  /** 写一个带 mcp 槽的纯内容包（echo stdio server + 凭据 server） */
  async function writeMcpPack(dataDir: string, withCredentialRef: boolean): Promise<string> {
    const v = path.join(dataDir, "plugins", "echo-mcp");
    await fs.mkdir(path.join(v, "mcp"), { recursive: true });
    await fs.writeFile(path.join(v, "stub.js"), MCP_STUB, "utf8");
    await fs.writeFile(
      path.join(v, "package.json"),
      JSON.stringify({ name: "echo-mcp", version: "1.0.0" }),
      "utf8",
    );
    await fs.writeFile(
      path.join(v, "mcp", "echo.json"),
      JSON.stringify({
        command: process.execPath,
        args: [path.join(v, "stub.js")],
        // 子进程退出探针（会话删除用例：stop 必须等到子进程真退出）
        env: { MCP_EXIT_MARKER: path.join(v, "mcp-exited.txt") },
      }),
      "utf8",
    );
    await fs.writeFile(
      path.join(v, "mcp", "cred.json"),
      JSON.stringify({
        command: process.execPath,
        args: [path.join(v, "stub.js")],
        env: withCredentialRef
          ? // biome-ignore lint/suspicious/noTemplateCurlyInString: 凭据引用语法本身即此字面量
            { MY_SECRET: "${credential:test-token}" }
          : { MY_SECRET: "literal-value" },
      }),
      "utf8",
    );
    return v;
  }

  /** 轮询直至条件成立（连接/注册是异步的——装配不等 server，D-064） */
  async function until(label: string, probe: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!probe()) {
      if (Date.now() > deadline) throw new Error(`timeout waiting for: ${label}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** 最小 ToolContext（tools.execute 直呼用） */
  function toolCtxOf(entry: { ctx: { get(name: string): unknown } }, dataDir: string): unknown {
    return {
      cwd: dataDir,
      signal: new AbortController().signal,
      requestPermission: async () => ({ decision: "allowed-once" }),
      config: entry.ctx.get("config"),
    };
  }

  it("确认门 fail-closed：未确认不 spawn；confirm-mcp 后新会话工具进注册表并经 tools.execute 触达", {
    timeout: 20_000,
  }, async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      await writeMcpPack(dataDir, false);
      const before = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; mcp?: { name: string; target: string; confirmed: boolean }[] }[];
      };
      const entry0 = before.plugins.find((p) => p.id === "echo-mcp");
      expect(entry0?.mcp?.map((m) => m.name).sort()).toEqual(["cred", "echo"]);
      expect(entry0?.mcp?.every((m) => !m.confirmed)).toBe(true);

      // 未确认：装配后工具不进注册表（连接根本不发生）
      const blocked = await server.registry.create({ cwd: dataDir });
      const namesOf = (session: { ctx: { get(name: string): unknown } }): string[] =>
        (session.ctx.get("tools") as { project(): { name: string }[] })
          .project()
          .map((w) => w.name);
      await new Promise((r) => setTimeout(r, 400));
      expect(namesOf(blocked).some((n) => n.startsWith("mcp__"))).toBe(false);

      expect(await server.registry.releasePlugin("echo-mcp")).toBe("released"); // D-111
      // settings 持久化（重启续聊语义）
      const settings = JSON.parse(
        await fs.readFile(path.join(dataDir, "config", "settings.json"), "utf8"),
      ) as { plugins?: Record<string, { mcpFingerprint?: string }> };
      expect(settings.plugins?.["echo-mcp"]?.mcpFingerprint).toMatch(/^[0-9a-f]{40}$/);

      // 新会话：异步连接 → 工具进注册表 → tools.execute 全链（含出口限量段）
      const mounted = await server.registry.create({ cwd: dataDir });
      await until("mcp tools registered", () => namesOf(mounted).includes("mcp__echo__echo"));
      const executeOf = (session: { ctx: { get(name: string): unknown } }) =>
        (
          session.ctx.get("tools") as {
            execute(
              call: { callId: string; name: string; argsText: string },
              ctx: unknown,
            ): Promise<{ result: { content: string } }>;
          }
        ).execute.bind(session.ctx.get("tools"));
      const outcome = await executeOf(mounted)(
        { callId: "t-1", name: "mcp__echo__echo", argsText: JSON.stringify({ text: "hello" }) },
        toolCtxOf(mounted, dataDir),
      );
      expect(JSON.parse(outcome.result.content)).toEqual({ echo: "hello" });
      // 字面 env（非凭据引用）注入生效：showenv 回读 MY_SECRET
      const envOutcome = await executeOf(mounted)(
        { callId: "t-2", name: "mcp__cred__showenv", argsText: "{}" },
        toolCtxOf(mounted, dataDir),
      );
      expect(JSON.parse(envOutcome.result.content)).toEqual({ secret: "literal-value" });
    } finally {
      await cleanup();
    }
  });

  it("useResource 端点：越权 403 / 未声明 server 403 / happy path", {
    timeout: 20_000,
  }, async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      await writeMcpPack(dataDir, false);
      await server.registry.releasePlugin("echo-mcp"); // D-111
      const entry = await server.registry.create({ cwd: dataDir });
      const namesOf = (): string[] =>
        (entry.ctx.get("tools") as { project(): { name: string }[] }).project().map((w) => w.name);
      await until("mcp tools registered", () => namesOf().includes("mcp__echo__echo"));
      const address = `henira-data://${encodeURIComponent("echo-mcp")}/echo/echo?args=${encodeURIComponent(
        JSON.stringify({ text: "ping" }),
      )}`;
      // 所有权闸：调用方 pluginId 与地址不一致 → 403
      const wrong = await fetch(`${base}/api/sessions/${entry.id}/resource`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "other-pack", address }),
      });
      expect(wrong.status).toBe(403);
      // 未声明 server → 403（同闸）
      const undeclared = await fetch(`${base}/api/sessions/${entry.id}/resource`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "echo-mcp", address: "henira-data://echo-mcp/nope/tool" }),
      });
      expect(undeclared.status).toBe(403);
      // happy path：text JSON 可解析
      const ok = await fetch(`${base}/api/sessions/${entry.id}/resource`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "echo-mcp", address }),
      });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { ok: boolean; text?: string; updatedAt: number };
      expect(body.ok).toBe(true);
      expect(JSON.parse(body.text ?? "{}")).toEqual({ echo: "ping" });
      expect(body.updatedAt).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it("凭据引用：缺失 → 该 server 跳过不 spawn；凭据在场 → env 注入生效（值只进内存）", {
    timeout: 20_000,
  }, async () => {
    const { server, base, dataDir, globalDir, cleanup } = await makeServer([]);
    try {
      await writeMcpPack(dataDir, true); // cred.json env.MY_SECRET = ${credential:test-token}
      await server.registry.releasePlugin("echo-mcp"); // D-111
      const noCred = await server.registry.create({ cwd: dataDir });
      const namesOf = (session: { ctx: { get(name: string): unknown } }): string[] =>
        (session.ctx.get("tools") as { project(): { name: string }[] })
          .project()
          .map((w) => w.name);
      await until("echo tool registered (cred server skipped)", () =>
        namesOf(noCred).includes("mcp__echo__echo"),
      );
      await new Promise((r) => setTimeout(r, 300)); // 给 cred server 一个（不该发生的）连接窗口
      expect(namesOf(noCred).includes("mcp__cred__showenv")).toBe(false);

      // 写入凭据 → 指纹不变（凭据在 credentials.json，不在 mcp/*.json）→ 无需重确认；
      // 新会话 env 注入生效
      await fs.writeFile(
        path.join(globalDir, "credentials.json"),
        JSON.stringify({ providers: { "test-token": "sk-test-secret" } }),
        "utf8",
      );
      const withCred = await server.registry.create({ cwd: dataDir });
      await until("cred tool registered after credential write", () =>
        namesOf(withCred).includes("mcp__cred__showenv"),
      );
      const executeOf = (session: { ctx: { get(name: string): unknown } }) =>
        (
          session.ctx.get("tools") as {
            execute(
              call: { callId: string; name: string; argsText: string },
              ctx: unknown,
            ): Promise<{ result: { content: string } }>;
          }
        ).execute.bind(session.ctx.get("tools"));
      const outcome = await executeOf(withCred)(
        { callId: "t-3", name: "mcp__cred__showenv", argsText: "{}" },
        toolCtxOf(withCred, dataDir),
      );
      expect(JSON.parse(outcome.result.content)).toEqual({ secret: "sk-test-secret" });
    } finally {
      await cleanup();
    }
  });

  it("plugin-mcp 停用：settings enabled:false 后新会话不装配（开关真生效）", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      await writeMcpPack(dataDir, false);
      await server.registry.releasePlugin("echo-mcp"); // D-111
      const off = await fetch(`${base}/api/plugins/plugin-mcp/enabled`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      expect(off.status).toBe(200);
      const session = await server.registry.create({ cwd: dataDir });
      await new Promise((r) => setTimeout(r, 400));
      const names = (session.ctx.get("tools") as { project(): { name: string }[] })
        .project()
        .map((w) => w.name);
      expect(names.some((n) => n.startsWith("mcp__"))).toBe(false);
      let assembled = true;
      try {
        session.ctx.get("mcp");
      } catch {
        assembled = false;
      }
      expect(assembled).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("会话删除：MCP 子进程随 dispose 关闭（stop 等待退出）", async () => {
    const { server, base, dataDir, cleanup } = await makeServer([]);
    try {
      const v = await writeMcpPack(dataDir, false);
      await server.registry.releasePlugin("echo-mcp"); // D-111
      const entry = await server.registry.create({ cwd: dataDir });
      const names = (): string[] =>
        (entry.ctx.get("tools") as { project(): { name: string }[] }).project().map((w) => w.name);
      await until("mcp tools registered", () => names().includes("mcp__echo__echo"));
      const marker = path.join(v, "mcp-exited.txt");
      expect(
        await fs
          .access(marker)
          .then(() => true)
          .catch(() => false),
      ).toBe(false);
      expect(await server.registry.deleteSession(entry.id)).toBe(true);
      expect(await fs.readFile(marker, "utf8")).toBe("exited");
    } finally {
      await cleanup();
    }
  });

  /** 最小 Streamable HTTP MCP 桩（application/json 响应，不实现 SSE 流）：验证远程
   *  transport 全链与 headers 传递（D-064 的 remote 分支此前零运行时覆盖） */
  async function startHttpMcpStub(): Promise<{
    url: string;
    seenHeaders: Array<Record<string, string | string[] | undefined>>;
    close: () => Promise<void>;
  }> {
    const seenHeaders: Array<Record<string, string | string[] | undefined>> = [];
    const http = createHttpServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk: string) => {
        body += chunk;
      });
      req.on("end", () => {
        seenHeaders.push({ ...req.headers });
        const send = (status: number, payload?: unknown): void => {
          res.statusCode = status;
          if (payload === undefined) {
            res.end();
            return;
          }
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(payload));
        };
        if (req.method !== "POST") {
          send(405);
          return;
        }
        let msg: { id?: unknown; method?: string; params?: Record<string, unknown> };
        try {
          msg = JSON.parse(body) as typeof msg;
        } catch {
          send(400);
          return;
        }
        if (msg.method === "initialize") {
          send(200, {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: (msg.params as { protocolVersion?: string })?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "http-echo", version: "1.0.0" },
            },
          });
          return;
        }
        if (msg.method === "tools/list") {
          send(200, {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                {
                  name: "echo",
                  description: "echo over http",
                  inputSchema: {
                    type: "object",
                    properties: { text: { type: "string" } },
                  },
                },
              ],
            },
          });
          return;
        }
        if (msg.method === "tools/call") {
          const params = msg.params as { arguments?: { text?: string } };
          send(200, {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ echo: params.arguments?.text ?? null }),
                },
              ],
            },
          });
          return;
        }
        // notifications/initialized 等：200 空体（202 会让 client 转而开 GET SSE，桩不伺服）
        send(200);
      });
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", () => resolve()));
    const address = http.address();
    if (address === null || typeof address === "string") throw new Error("http stub listen failed");
    return {
      url: `http://127.0.0.1:${address.port}/mcp`,
      seenHeaders,
      close: () =>
        new Promise<void>((resolve) => {
          http.closeAllConnections();
          http.close(() => resolve());
        }),
    };
  }

  it("远程 transport（Streamable HTTP）：连接 / tools 注册 / 调用 / headers 凭据注入", async () => {
    const { server, base, dataDir, globalDir, cleanup } = await makeServer([]);
    const stub = await startHttpMcpStub();
    try {
      const v = await writeMcpPack(dataDir, false);
      await fs.writeFile(
        path.join(v, "mcp", "remote.json"),
        JSON.stringify({
          url: stub.url,
          // biome-ignore lint/suspicious/noTemplateCurlyInString: 凭据引用语法本身即此字面量
          headers: { Authorization: "Bearer ${credential:remote-token}" },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(globalDir, "credentials.json"),
        JSON.stringify({ providers: { "remote-token": "sk-remote-secret" } }),
        "utf8",
      );
      await server.registry.releasePlugin("echo-mcp"); // D-111
      const entry = await server.registry.create({ cwd: dataDir });
      const names = (): string[] =>
        (entry.ctx.get("tools") as { project(): { name: string }[] }).project().map((w) => w.name);
      await until("remote mcp tools registered", () => names().includes("mcp__remote__echo"));
      const executeOf = (
        entry.ctx.get("tools") as {
          execute(
            call: { callId: string; name: string; argsText: string },
            ctx: unknown,
          ): Promise<{ result: { content: string } }>;
        }
      ).execute.bind(entry.ctx.get("tools"));
      const outcome = await executeOf(
        {
          callId: "t-http",
          name: "mcp__remote__echo",
          argsText: JSON.stringify({ text: "over-http" }),
        },
        toolCtxOf(entry, dataDir),
      );
      expect(JSON.parse(outcome.result.content)).toEqual({ echo: "over-http" });
      // header 展开生效（凭据只进请求头，不回显到结果）
      expect(stub.seenHeaders.some((h) => h.authorization === "Bearer sk-remote-secret")).toBe(
        true,
      );
    } finally {
      await cleanup();
      await stub.close();
    }
  });

  it("确认端点 404：无 mcp 槽的插件 / 未知 id", async () => {
    const { base, dataDir, cleanup } = await makeServer([]);
    try {
      await fs.mkdir(path.join(dataDir, "plugins", "plain-pack"), { recursive: true });
      await fs.writeFile(
        path.join(dataDir, "plugins", "plain-pack", "package.json"),
        JSON.stringify({ name: "plain-pack", version: "1.0.0" }),
        "utf8",
      );
      const noMcp = await fetch(`${base}/api/plugins/plain-pack/confirm-mcp`, { method: "POST" });
      expect(noMcp.status).toBe(404);
      const unknown = await fetch(`${base}/api/plugins/ghost/confirm-mcp`, { method: "POST" });
      expect(unknown.status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});

describe("能力件（D-065 批 B：fs / shell 服务 + 工具件 + breaker 默认装配）", () => {
  const USAGE = { inputTokens: 12, outputTokens: 6 };
  /** 最小 ToolContext（tools.execute 直呼用） */
  function fsToolCtx(cwd: string, decision = "allowed-once"): ToolContext {
    return {
      cwd,
      signal: new AbortController().signal,
      requestPermission: async () => ({ decision: decision as never }),
      config: { get: async () => undefined } as unknown as ConfigService,
    };
  }

  it("默认装配：fs / shell 槽在场 + 八工具注册（含 ask_user）+ breaker 无名件 + /api/plugins 官方 25 条可见（外圈官方件，M6 skills / commands 入列 + M7 plugin-manager）", async () => {
    const { server, dataDir, base, cleanup } = await makeServer([]);
    try {
      const entry = await server.registry.create({ cwd: dataDir });
      expect(() => entry.ctx.get("fs")).not.toThrow();
      expect(() => entry.ctx.get("shell")).not.toThrow();
      const names = entry.ctx
        .get("tools")
        .project()
        .map((t) => t.name)
        .sort();
      for (const expected of [
        "ask_user",
        "bash",
        "edit",
        "glob",
        "grep",
        "powershell",
        "read",
        "write",
      ]) {
        expect(names).toContain(expected);
      }

      const list = (await (await fetch(`${base}/api/plugins`)).json()) as {
        plugins: { id: string; enabled: boolean; state: string }[];
      };
      expect(list.plugins).toHaveLength(36); // defaultPreset 27（引擎 5 + fs 族 3 + shell 族 2 + web 族 4 + breaker + ask-user + compaction + mcp + 子代理族 2（M5 批 1）+ todo / goal（D-099）+ skills / commands / hooks（M6）+ plugin-manager（M7 / D-105）+ plugin-attachments（D-108））+ 界面件 9 静态行（D-112 批 4 壳核心组首秀）
      const ids = list.plugins.map((p) => p.id);
      for (const id of [
        "plugin-fs",
        "plugin-fs-tools",
        "plugin-fs-search",
        "plugin-shell",
        "plugin-shell-tools",
        "plugin-web",
        "plugin-web-tools",
        "plugin-web-search-deepseek",
        "plugin-web-search-tavily",
        "plugin-breaker",
        "plugin-ask-user",
        "plugin-compaction",
        "plugin-skills",
        "plugin-commands",
        "plugin-hooks",
        "plugin-manager",
        "plugin-attachments",
      ]) {
        expect(ids).toContain(id);
      }

      // 命令面冒烟（commands.md §9 判据 4 / 9，M6 mock 包冒烟）：mock 插件包带 commands/
      // 槽 → 会话装配发现 → REST 两区 → expand 命中 / 未知 404
      const cwd = path.join(dataDir, "proj");
      await fs.mkdir(cwd, { recursive: true });
      const cmdDir = path.join(dataDir, "plugins", "mock-cmds", "commands");
      await fs.mkdir(cmdDir, { recursive: true });
      await fs.writeFile(
        path.join(cmdDir, "deploy.md"),
        '---\ndescription: Deploy the mock service\nargument-hint: "[环境]"\n---\n\nDeploy to $ARGUMENTS.\n',
        "utf8",
      );
      const sessRes = (await (
        await fetch(`${base}/api/sessions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd }),
        })
      ).json()) as { id: string };
      const cat = (await (await fetch(`${base}/api/sessions/${sessRes.id}/commands`)).json()) as {
        commands: { name: string; kind: string; source: string }[];
        skills: unknown[];
      };
      expect(cat.commands.map((c) => c.name)).toEqual(["plugin", "deploy"]);
      expect(cat.commands[0]).toMatchObject({ kind: "action", source: "builtin" });
      expect(cat.commands[1]).toMatchObject({ kind: "prompt", source: "mock-cmds" });
      expect(Array.isArray(cat.skills)).toBe(true);
      const hit = (await (
        await fetch(`${base}/api/sessions/${sessRes.id}/commands/expand`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "deploy", args: "staging" }),
        })
      ).json()) as { text: string };
      expect(hit.text).toBe("Deploy to staging.");
      const miss = await fetch(`${base}/api/sessions/${sessRes.id}/commands/expand`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "ghost" }),
      });
      expect(miss.status).toBe(404);
      const actionMiss = await fetch(`${base}/api/sessions/${sessRes.id}/commands/expand`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "plugin" }),
      });
      expect(actionMiss.status).toBe(404); // action 不展开
    } finally {
      await cleanup();
    }
  });

  it("web 源设置（D-096）：GET /api/web/sources 清单与可用性 + resolved 解析值 + PUT options 写盘", async () => {
    const { server, dataDir, base, cleanup } = await makeServer([]);
    try {
      await server.registry.create({ cwd: dataDir }); // 挂载一个会话（webSources 只读探测用）
      const sources = (await (await fetch(`${base}/api/web/sources`)).json()) as {
        configured: { searchProvider: string | null; fetchProvider: string | null };
        resolved: { searchProvider: string | null; fetchProvider: string | null };
        search: { id: string; available: boolean }[];
        fetch: { id: string; available: boolean }[];
      };
      // 测试环境无凭据 → 两搜索源均不可用；已配置值缺省为空
      expect(sources.configured).toEqual({ searchProvider: null, fetchProvider: null });
      expect(sources.search.map((p) => p.id).sort()).toEqual(["deepseek", "tavily"]);
      expect(sources.search.every((p) => p.available === false)).toBe(true);
      expect(sources.fetch.find((p) => p.id === "http")).toEqual({ id: "http", available: true });
      // resolved（UI 显示面）：搜索零可用 → null；抓取唯一可用 → 内置 http
      expect(sources.resolved).toEqual({ searchProvider: null, fetchProvider: "http" });

      const put = await fetch(`${base}/api/plugins/plugin-web/options`, {
        method: "PUT",
        body: JSON.stringify({ options: { searchProvider: "deepseek" } }),
      });
      expect(put.status).toBe(200);
      const after = (await (await fetch(`${base}/api/web/sources`)).json()) as typeof sources;
      expect(after.configured).toEqual({ searchProvider: "deepseek", fetchProvider: null });
      // 已配置 → resolved 跟配置走（即使该源此刻不可用——显示层不篡改配置事实）
      expect(after.resolved).toEqual({ searchProvider: "deepseek", fetchProvider: "http" });

      const bad = await fetch(`${base}/api/plugins/ghost/options`, {
        method: "PUT",
        body: JSON.stringify({ options: {} }),
      });
      expect(bad.status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("能力服务装载强制（M4 判据③）：停用 fs 服务 → fs 工具全体缺席 + fs 槽缺失，shell 照常", async () => {
    const { server, dataDir, globalDir, cleanup } = await makeServer([]);
    try {
      await fs.writeFile(
        path.join(globalDir, "settings.json"),
        JSON.stringify({
          version: 1,
          model: "mock/mock-1",
          plugins: { "plugin-fs": { enabled: false } },
        }),
        "utf8",
      );
      const entry = await server.registry.create({ cwd: dataDir });
      expect(() => entry.ctx.get("fs")).toThrow(); // MissingSlotError
      const names = entry.ctx
        .get("tools")
        .project()
        .map((t) => t.name);
      for (const gone of ["read", "write", "edit", "glob", "grep"]) {
        expect(names).not.toContain(gone);
      }
      expect(names).toContain("bash"); // shell 族照常——系统照跑
    } finally {
      await cleanup();
    }
  });

  it("read 工具全链（server 宿主）：tools.execute → 行号输出；区外路径经判定链弹卡", async () => {
    const { server, dataDir, cleanup } = await makeServer([]);
    try {
      await fs.writeFile(path.join(dataDir, "hello.txt"), "alpha\nbeta\n", "utf8");
      const entry = await server.registry.create({ cwd: dataDir });
      const outcome = await entry.ctx
        .get("tools")
        .execute(
          { callId: "t1", name: "read", argsText: '{"file_path":"hello.txt"}' },
          fsToolCtx(dataDir),
        );
      expect(outcome.result.isError).toBeUndefined();
      expect(outcome.result.content).toContain("1\talpha");
      expect(outcome.result.content).toContain("2\tbeta");

      // 区外：floor ask → 自动应答 allowed → 放行（卡经判定链，reason 带区外说明）
      const outside = await fs.mkdtemp(path.join(tmpdir(), "henira-out-"));
      await fs.writeFile(path.join(outside, "o.txt"), "outer", "utf8");
      const asks: { reason?: string }[] = [];
      const askCtx = fsToolCtx(dataDir);
      askCtx.requestPermission = async (req) => {
        asks.push({ reason: req.reason });
        return { decision: "allowed-once" };
      };
      const o = await entry.ctx.get("tools").execute(
        {
          callId: "t2",
          name: "read",
          argsText: JSON.stringify({ file_path: path.join(outside, "o.txt") }),
        },
        askCtx,
      );
      expect(o.result.isError).toBeUndefined();
      expect(o.result.content).toContain("outer");
      // 第一次 ask = 管线判定链（无 reason），第二次 = 服务层区外问（带 reason）
      expect(asks.some((a) => a.reason?.includes("outside the session workspace"))).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("bash 工具全链（server 宿主）：执行 + [exit code] 语义", async () => {
    const { server, dataDir, cleanup } = await makeServer([]);
    try {
      const entry = await server.registry.create({ cwd: dataDir });
      const ok = await entry.ctx
        .get("tools")
        .execute(
          { callId: "t1", name: "bash", argsText: '{"command":"node -e \\"console.log(40+2)\\""}' },
          fsToolCtx(dataDir),
        );
      expect(ok.result.isError).toBeUndefined();
      expect(ok.result.content).toContain("42");

      const fail = await entry.ctx
        .get("tools")
        .execute(
          { callId: "t2", name: "bash", argsText: '{"command":"node -e \\"process.exit(7)\\""}' },
          fsToolCtx(dataDir),
        );
      expect(fail.result.isError).toBeUndefined(); // 非零退出码不是 isError
      expect(fail.result.content).toContain("[exit code: 7]");
    } finally {
      await cleanup();
    }
  });

  it("凭据硬拒（D-030）走真判定链：读 .env 链前拒（无审计对），工具未执行", async () => {
    const { server, dataDir, cleanup } = await makeServer([
      [
        mockToolCall("c1", "read", '{"file_path":".env"}'),
        mockUsage(USAGE),
        mockFinish("tool-calls"),
      ],
      [mockText("被拒后收尾"), mockUsage(USAGE), mockFinish("stop")],
    ]);
    try {
      await fs.writeFile(path.join(dataDir, ".env"), "SECRET=1", "utf8");
      const entry = await server.registry.create({ cwd: dataDir });
      const events: string[] = [];
      for await (const event of entry.ctx.get("loop").run("读 env")) {
        events.push(event.type);
      }
      expect(events.at(-1)).toBe("turn-ended");
      const results = entry.ctx
        .get("session")
        .events()
        .filter((e) => e.type === "tool/result")
        .map((e) => e.data as { isError: boolean; content: string });
      expect(results[0]?.isError).toBe(true);
      expect(results[0]?.content).toContain("[permission:rejected]");
      // 链外硬拒无审计对（D-039：清单前拒不进 asked/decided）
      const types = entry.ctx
        .get("session")
        .events()
        .map((e) => e.type);
      expect(types).not.toContain("approval/asked");
    } finally {
      await cleanup();
    }
  });
});

describe("重启收口（R175）：settle 分型 + 启动账本修理", () => {
  it("settle 分型：未知 requestId → 404 approval not found；真挂起 → applied:true；已答 → applied:false", async () => {
    const { server, base, cleanup } = await makeServer([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("已处理"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      // 从不存在（服务重启收口/重启前死亡）：404 结构化——不假成功不 500
      const missing = await fetch(`${base}/api/sessions/${id}/approvals/no-such-id`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "allowed-once" }),
      });
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { error: string }).error).toBe("approval not found");

      // 造真挂起 → settle 应用 → 重复 settle 幂等 false（200，先答者赢语义不变）
      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-write",
          description: "demo write tool (requires approval)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "written" }),
        });
      const promptRes = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "写文件" }),
      });
      expect(promptRes.status).toBe(200);
      const requestId = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string; status?: string; requestId?: string }[];
        };
        const row = snap.rows.find((r) => r.kind === "approval" && r.status === "pending");
        return row?.requestId;
      });
      const settle1 = await fetch(`${base}/api/sessions/${id}/approvals/${requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "allowed-once" }),
      });
      expect(settle1.status).toBe(200);
      expect(((await settle1.json()) as { applied: boolean }).applied).toBe(true);
      const settle2 = await fetch(`${base}/api/sessions/${id}/approvals/${requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "allowed-once" }),
      });
      expect(settle2.status).toBe(200);
      expect(((await settle2.json()) as { applied: boolean }).applied).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("D-087 审批收答带拒绝说明：形状闸 + rejected+feedback 落账并投影", async () => {
    const { server, base, cleanup } = await makeServer([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("收到"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-write",
          description: "demo write tool (requires approval)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "written" }),
        });
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "写文件" }),
      });
      const requestId = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string; status?: string; requestId?: string }[];
        };
        return snap.rows.find((r) => r.kind === "approval" && r.status === "pending")?.requestId;
      });
      const settleWith = (body: unknown): Promise<Response> =>
        fetch(`${base}/api/sessions/${id}/approvals/${requestId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      // 反馈只属于拒绝；码点上限 4096
      expect((await settleWith({ decision: "allowed-once", feedback: "x" })).status).toBe(400);
      expect((await settleWith({ decision: "rejected", feedback: "x".repeat(4097) })).status).toBe(
        400,
      );
      const ok = await settleWith({ decision: "rejected", feedback: "  用 pnpm  " });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { applied: boolean }).applied).toBe(true);
      const settled = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string; status?: string; decision?: string; feedback?: string }[];
        };
        return snap.rows.find((r) => r.kind === "approval" && r.status === "settled");
      });
      expect(settled).toMatchObject({ decision: "rejected", feedback: "用 pnpm" });
    } finally {
      await cleanup();
    }
  });

  it("R198 权限快照/撤销端点：会话允许 → GET 可见 → 撤销清空（回合之外也落账）", async () => {
    const { server, base, cleanup } = await makeServer([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("已处理"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const empty = (await (
        await fetch(`${base}/api/sessions/${id}/permissions`)
      ).json()) as unknown;
      expect(empty).toEqual({ session: { rules: [], tools: [] }, project: [], global: [] });

      server.registry
        .get(id)
        ?.ctx.get("tools")
        .register({
          name: "demo-write",
          description: "demo write tool (requires approval)",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "written" }),
        });
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "写文件" }),
      });
      const requestId = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string; status?: string; requestId?: string }[];
        };
        return snap.rows.find((r) => r.kind === "approval" && r.status === "pending")?.requestId;
      });
      const settle = await fetch(`${base}/api/sessions/${id}/approvals/${requestId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "allowed-once", scope: "session" }),
      });
      expect(((await settle.json()) as { applied: boolean }).applied).toBe(true);
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
        };
        return snap.state.busy === false ? true : undefined;
      });

      const allowed = (await (await fetch(`${base}/api/sessions/${id}/permissions`)).json()) as {
        session: { rules: unknown[]; tools: string[] };
      };
      expect(allowed.session).toEqual({ rules: [], tools: ["demo-write"] });

      // 回合已结束（无 open turn）：撤销仍可落账（store 闸对 revoked 豁免）
      const revoke = await fetch(`${base}/api/sessions/${id}/permissions/session/revoke`, {
        method: "POST",
      });
      expect(revoke.status).toBe(200);
      const after = (await (await fetch(`${base}/api/sessions/${id}/permissions`)).json()) as {
        session: unknown;
      };
      expect(after.session).toEqual({ rules: [], tools: [] });
      expect(
        server.registry
          .get(id)
          ?.ctx.get("session")
          .events()
          .some((e) => e.type === "approval/revoked"),
      ).toBe(true);
      // 未知会话 404
      expect((await fetch(`${base}/api/sessions/no-such/permissions`)).status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("R199 权限管理端点：项目清单/详情/全局删除 + 会话撤销 body + 路径闸", async () => {
    const { base, cleanup, dataDir, globalDir } = await makeServer([]);
    try {
      const workspace = path.join(root, `perm-ws-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(workspace, { recursive: true });
      const id = await createSession(base, workspace);
      const key = projectKey(workspace);
      const projectFile = path.join(dataDir, "projects", key, "permissions.json");
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      const allow = {
        match: { tool: "bash", commandExact: "echo r199" },
        decision: "allow" as const,
      };
      const deny = {
        match: { tool: "bash", commandContains: "rm -rf" },
        decision: "deny" as const,
      };
      await fs.writeFile(projectFile, JSON.stringify({ version: 1, rules: [allow, deny] }), "utf8");

      const list = (await (
        await fetch(`${base}/api/permissions/projects?sessionId=${id}`)
      ).json()) as {
        projects: {
          id: string;
          key: string;
          cwd: string;
          allowCount: number;
          denyCount: number;
          status: string;
        }[];
        currentId?: string;
      };
      expect(list.currentId).toBeDefined();
      expect(list.projects[0]?.id).toBe(list.currentId); // 当前项目置顶
      expect(list.projects.find((p) => p.id === list.currentId)).toMatchObject({
        key,
        cwd: workspace,
        allowCount: 1,
        denyCount: 1,
        status: "ok",
      });

      const detail = (await (
        await fetch(`${base}/api/permissions/projects/${list.currentId}`)
      ).json()) as { path: string; status: string; rules: unknown[] };
      expect(detail).toMatchObject({ status: "ok", rules: [allow, deny] });
      expect(detail.path).toBe(projectFile);

      // 删除一条 allow：deny 保留、文件格式仍 2 空格
      const removed = await fetch(`${base}/api/permissions/projects/${list.currentId}/remove`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rule: allow }),
      });
      expect(removed.status).toBe(200);
      expect(((await removed.json()) as { removed: number }).removed).toBe(1);
      expect(JSON.parse(await fs.readFile(projectFile, "utf8"))).toMatchObject({ rules: [deny] });

      // 全局规则视图 + 删除
      const globalFile = path.join(globalDir, "permissions.json");
      const globalAllow = { match: { tool: "read" }, decision: "allow" as const };
      await fs.writeFile(globalFile, JSON.stringify({ version: 1, rules: [globalAllow] }), "utf8");
      const globalView = (await (await fetch(`${base}/api/permissions/global`)).json()) as {
        path: string;
        status: string;
        rules: unknown[];
      };
      expect(globalView).toMatchObject({ path: globalFile, status: "ok", rules: [globalAllow] });
      const globalRemoved = await fetch(`${base}/api/permissions/global/remove`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rule: globalAllow }),
      });
      expect(((await globalRemoved.json()) as { removed: number }).removed).toBe(1);
      expect(JSON.parse(await fs.readFile(globalFile, "utf8"))).toMatchObject({ rules: [] });

      // 会话撤销 body：缺省 = 清空；tool/rule 互斥；rule 只收 allow；坏 JSON 400
      const post = (body?: string): Promise<Response> =>
        fetch(`${base}/api/sessions/${id}/permissions/session/revoke`, {
          method: "POST",
          ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body }),
        });
      expect((await post()).status).toBe(200);
      expect((await post(JSON.stringify({ tool: "demo-write" }))).status).toBe(200);
      expect((await post(JSON.stringify({ tool: "demo-write", rule: allow }))).status).toBe(400);
      expect(
        (
          await post(
            JSON.stringify({
              rule: { match: { tool: "bash", commandExact: "x" }, decision: "deny" },
            }),
          )
        ).status,
      ).toBe(400);
      expect((await post("{ nope")).status).toBe(400);
      expect(
        (
          await post(
            JSON.stringify({
              rule: { match: { tool: "bash", commandExact: "echo r199" }, decision: "allow" },
            }),
          )
        ).status,
      ).toBe(200);

      // 路径闸：projects.json 里手改出的坏 key 不进清单，按 id 取详情 404
      const registryFile = path.join(dataDir, "projects.json");
      const registryRaw = JSON.parse(await fs.readFile(registryFile, "utf8")) as {
        projects: Record<string, unknown>[];
      };
      registryRaw.projects.push({
        id: "badbadbadbadbad0",
        cwd: workspace,
        key: "../escape",
        displayName: "bad",
        createdAt: 1,
        lastOpenedAt: 1,
        openCount: 1,
        lastSessionId: null,
      });
      await fs.writeFile(registryFile, JSON.stringify(registryRaw), "utf8");
      const guarded = (await (await fetch(`${base}/api/permissions/projects`)).json()) as {
        projects: { id: string }[];
      };
      expect(guarded.projects.some((p) => p.id === "badbadbadbadbad0")).toBe(false);
      expect((await fetch(`${base}/api/permissions/projects/badbadbadbadbad0`)).status).toBe(404);

      // 坏项目文件：详情 status corrupt；删除 409 且原文件不动
      const broken = '{\n  "rules": [\n';
      await fs.writeFile(projectFile, broken, "utf8");
      const corrupt = (await (
        await fetch(`${base}/api/permissions/projects/${list.currentId}`)
      ).json()) as { status: string };
      expect(corrupt.status).toBe("corrupt");
      const corruptRemove = await fetch(
        `${base}/api/permissions/projects/${list.currentId}/remove`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rule: deny }),
        },
      );
      expect(corruptRemove.status).toBe(409);
      expect(await fs.readFile(projectFile, "utf8")).toBe(broken);
      // 未知项目 404
      expect((await fetch(`${base}/api/permissions/projects/no-such`)).status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("启动账本修理：seq 重排 + 孤儿收口在监听前完成（幽灵卡与假在跑工具行不可能重放出来）", async () => {
    const dataDir = path.join(root, `repair-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const sid = "s-repair000-abc123";
    const ledgerDir = path.join(dataDir, "projects", "--repair-test-deadbeef--", "sessions", sid);
    await fs.mkdir(ledgerDir, { recursive: true });
    const header = JSON.stringify({ version: 1, id: sid, createdAt: 1, cwd: root });
    const line = (seq: number, type: string, data: object, time: number): string =>
      JSON.stringify({ type, seq, time, data });
    // 用户幽灵会话同款账本伤：decided 连发抢 seq（3,3）+ 孤儿审批挂起 + 开回合无收尾
    const ledger = [
      header,
      line(1, "user/message", { turn: "t1", step: 0, content: "hi", source: "send" }, 100),
      line(2, "turn/start", { turn: "t1" }, 120),
      line(
        3,
        "approval/asked",
        {
          turn: "t1",
          step: 1,
          requestId: "r-ghost",
          callId: "r-ghost",
          tool: "bash",
          argsDigest: "sha:x",
          args: { command: "ls" },
        },
        150,
      ),
      line(
        3,
        "approval/decided",
        { turn: "t1", step: 1, requestId: "r-other", decision: "allowed-once" },
        151,
      ),
      line(
        4,
        "assistant/message",
        { turn: "t1", step: 1, content: "", model: "m", finishReason: "tool-calls" },
        160,
      ),
    ].join("\n");
    const ledgerPath = path.join(ledgerDir, "session.v1.jsonl");
    await fs.writeFile(ledgerPath, `${ledger}\n`, "utf8");

    const { mockLlm } = await import("@henira/llm-mock");
    const server = await createServer({
      dataDir,
      globalDir,
      llm: llmStub(mockLlm([]).service),
    });
    try {
      const readEvents = async (): Promise<
        { seq: number; type: string; data: Record<string, unknown> }[]
      > => {
        const raw = (await fs.readFile(ledgerPath, "utf8")).trimEnd().split("\n");
        return raw
          .slice(1)
          .map(
            (l) => JSON.parse(l) as { seq: number; type: string; data: Record<string, unknown> },
          );
      };
      // 账本自洽：seq 连续 + 尾部 invalidated → interrupted（先审批后回合）
      const events = await readEvents();
      expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(events[5]).toMatchObject({
        type: "approval/invalidated",
        data: { requestId: "r-ghost" },
      });
      expect(events[6]).toMatchObject({
        type: "turn/end",
        data: { turn: "t1", reason: "interrupted" },
      });

      // 快照（未装配、从账本重建的路径）：无 pending 幽灵卡、已失效痕迹行在场、busy false
      const snap = (await (await fetch(`${server.url}/api/sessions/${sid}/snapshot`)).json()) as {
        rows: { kind: string; status?: string; decision?: string }[];
        state: { busy: boolean };
      };
      expect(snap.state.busy).toBe(false);
      expect(snap.rows.some((r) => r.kind === "approval" && r.status === "pending")).toBe(false);
      expect(
        snap.rows.some(
          (r) => r.kind === "approval" && r.status === "settled" && r.decision === "invalidated",
        ),
      ).toBe(true);

      // 幂等：再跑一遍零新增
      await server.registry.repairLedgers();
      expect((await readEvents()).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    } finally {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("启动账本修理下钻子账本：subagents/<runId>/ 开放回合补 turn/end{interrupted}（busy 派生态源头）", async () => {
    const dataDir = path.join(root, `repair-child-${Math.random().toString(36).slice(2, 8)}`);
    const globalDir = path.join(dataDir, "config");
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({ version: 1, model: "mock/mock-1" }),
      "utf8",
    );
    const sid = "s-repair000-abc123";
    const runId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const ledgerDir = path.join(dataDir, "projects", "--repair-test-deadbeef--", "sessions", sid);
    const childDir = path.join(ledgerDir, "subagents", runId);
    await fs.mkdir(childDir, { recursive: true });
    const line = (seq: number, type: string, data: object, time: number): string =>
      JSON.stringify({ type, seq, time, data });
    const header = (id: string): string =>
      JSON.stringify({ version: 1, id, createdAt: 1, cwd: root });
    // 父账本：已平衡（不触发父修理）
    await fs.writeFile(
      path.join(ledgerDir, "session.v1.jsonl"),
      `${[
        header(sid),
        line(1, "user/message", { turn: "t1", step: 0, content: "hi", source: "send" }, 100),
        line(2, "turn/start", { turn: "t1" }, 120),
        line(3, "turn/end", { turn: "t1", reason: "completed" }, 140),
      ].join("\n")}\n`,
      "utf8",
    );
    // 子账本：开回合无收尾（进程死亡窗口）→ 子会话视图 busy=true 永远重放的源头
    const childPath = path.join(childDir, "session.v1.jsonl");
    await fs.writeFile(
      childPath,
      `${[
        header(runId),
        line(1, "user/message", { turn: "c1", step: 0, content: "go", source: "send" }, 200),
        line(2, "turn/start", { turn: "c1" }, 220),
      ].join("\n")}\n`,
      "utf8",
    );

    const { mockLlm } = await import("@henira/llm-mock");
    const server = await createServer({
      dataDir,
      globalDir,
      llm: llmStub(mockLlm([]).service),
    });
    try {
      // createServer 启动即自动 repairLedgers（server.ts:86）——子账本在下钻修理中已收口
      const readChildEvents = async (): Promise<
        { seq: number; type: string; data: Record<string, unknown> }[]
      > =>
        (await fs.readFile(childPath, "utf8"))
          .trimEnd()
          .split("\n")
          .slice(1)
          .map(
            (l) => JSON.parse(l) as { seq: number; type: string; data: Record<string, unknown> },
          );
      const childEvents = await readChildEvents();
      expect(childEvents.map((e) => e.type)).toEqual(["user/message", "turn/start", "turn/end"]);
      expect(childEvents[2]).toMatchObject({ data: { turn: "c1", reason: "interrupted" } });
      // 幂等：再跑一遍零新增
      await server.registry.repairLedgers();
      expect((await readChildEvents()).length).toBe(childEvents.length);
    } finally {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe("手动压缩端点（compaction.md §4.10 / D-092）", () => {
  it("空历史 → accepted 入队、消费时跳过（不落压缩行）；说明超 2000 码点 → 400", async () => {
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      const ok = await fetch(`${base}/api/sessions/${id}/compact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(ok.status).toBe(200);
      // D-092：受理 = 队列意图入队（accepted = 队列空、入队即消费）；历史不足在消费时跳过
      expect(await ok.json()).toMatchObject({ state: "accepted" });
      const settled = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string }[];
          state: { queue?: unknown[]; compacting?: boolean };
        };
        if ((snap.state.queue?.length ?? 0) > 0 || snap.state.compacting === true) return undefined;
        return snap;
      });
      expect(settled.rows.some((row) => row.kind === "compaction")).toBe(false);
      // 消费时才知道的「已跳过」走活态（受理响应早已返回 accepted）——快照 state 带即时回执
      const noticed = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { compactionNotice?: { id: string; reason: string } };
        };
        return snap.state.compactionNotice;
      });
      expect(noticed).toMatchObject({ reason: "history-insufficient" });
      expect(typeof noticed?.id).toBe("string");

      const tooLong = await fetch(`${base}/api/sessions/${id}/compact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instructions: "x".repeat(2_001) }),
      });
      expect(tooLong.status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it("回合忙时压缩入队（state.queue 带 kind=compact）；停止后条目保留并冻结", async () => {
    const { base, cleanup } = await makeServer(["hang"]);
    const snapshot = async (id: string) =>
      (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: {
          busy: boolean;
          queue?: { kind: string; text: string; instructions?: string }[];
          queuePaused?: boolean;
        };
      };
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "长回合" }),
      });
      await waitFor(async () => ((await snapshot(id)).state.busy ? true : undefined));

      const compact = await fetch(`${base}/api/sessions/${id}/compact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instructions: "保留决定" }),
      });
      expect(await compact.json()).toMatchObject({ state: "queued" });
      const queued = await waitFor(async () => {
        const snap = await snapshot(id);
        return snap.state.queue?.some((entry) => entry.kind === "compact") ? snap : undefined;
      });
      expect(queued.state.queue).toHaveLength(1);
      expect(queued.state.queue?.[0]).toMatchObject({
        kind: "compact",
        text: "/compact",
        instructions: "保留决定",
      });

      // 停止 = 中断当前回合；压缩条目是用户意图，原样保留并冻结（D-092）
      await fetch(`${base}/api/sessions/${id}/interrupt`, { method: "POST" });
      const paused = await waitFor(async () => {
        const snap = await snapshot(id);
        return snap.state.busy === false && snap.state.queuePaused === true ? snap : undefined;
      });
      expect(paused.state.queue?.[0]).toMatchObject({ kind: "compact" });
    } finally {
      await cleanup();
    }
  });
});

describe("goal UI 端点（goal 批 + 评审批 I-6③）：404/400/409 分型与动作全链", () => {
  it("goal 缺席 → 409 no current goal；会话不存在 → 404；edit 缺文本 → 400", async () => {
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      for (const action of ["pause", "resume", "clear", "edit"]) {
        const res = await fetch(`${base}/api/sessions/${id}/goal/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(action === "edit" ? { text: "x" } : {}),
        });
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ error: "no current goal" });
      }
      const missing = await fetch(`${base}/api/sessions/s-nope/goal/pause`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(missing.status).toBe(404);
      const badEdit = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "" }),
      });
      expect(badEdit.status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it("有 goal：edit 改文本 + CAS 内取 current；pause 后 resume 拒（armed 判据链全走真服务）", async () => {
    // 第二回合挂起（hang）：链不空闲 → 驱动器不投轮——REST 序列与自动续跑零竞态。
    // （首版等 busy=false 再操作，全量负载下两次偶发非 200：pause 后在飞轮落地曾置
    //   foldBroken（已按评审批 I-5② 分类修复），且后台轮与 REST 相位切换天然交错。）
    const { base, cleanup } = await makeServer([
      [mockToolCall("c1", "create_goal", '{"objective":"迁移"}'), mockFinish("tool-calls")],
      "hang",
    ]);
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "立目标", permissionMode: "full" }),
      });
      const snap = await waitFor(async () => {
        const s = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: {
            busy: boolean;
            goal?: { goalId: string; revision: number; text: string } | null;
          };
        };
        return s.state.goal != null ? s : undefined;
      });
      expect(snap.state.goal).toMatchObject({ phase: "active", text: "迁移" });
      // edit：只改文本，revision +1
      const edit = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "迁移（改）" }),
      });
      expect(edit.status, await edit.clone().text()).toBe(200);
      const afterEdit = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: { revision: number; text: string } };
      };
      expect(afterEdit.state.goal).toMatchObject({ revision: 2, text: "迁移（改）" });
      // pause → 再 pause 拒（GOAL_INVALID_TRANSITION，409 带 code）
      const pause = await fetch(`${base}/api/sessions/${id}/goal/pause`, { method: "POST" });
      // 断言带响应体：偶发非 200 时直接看见服务端错误形状，不靠猜
      expect(pause.status, await pause.clone().text()).toBe(200);
      const pauseAgain = await fetch(`${base}/api/sessions/${id}/goal/pause`, { method: "POST" });
      expect(pauseAgain.status).toBe(409);
      expect(await pauseAgain.json()).toMatchObject({ code: "GOAL_INVALID_TRANSITION" });
      // resume 恢复；clear 撤目标 → 之后再操作 409 no current goal
      const resume = await fetch(`${base}/api/sessions/${id}/goal/resume`, { method: "POST" });
      expect(resume.status, await resume.clone().text()).toBe(200);
      const clear = await fetch(`${base}/api/sessions/${id}/goal/clear`, { method: "POST" });
      expect(clear.status, await clear.clone().text()).toBe(200);
      const afterClear = await fetch(`${base}/api/sessions/${id}/goal/pause`, { method: "POST" });
      expect(afterClear.status).toBe(409);
    } finally {
      await cleanup();
    }
  });

  it("v2.0 预算上调入口：POST /goal/edit 接受 maxRounds（单独或与 text）；空 body / 0 / 小数 / 空文本 400 带 code", async () => {
    const { base, cleanup, server } = await makeServer(["hang"]);
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "长回合", permissionMode: "full" }),
      });
      await waitFor(async () => {
        const s = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
        };
        return s.state.busy ? s : undefined;
      });
      const entry = server.registry.get(id);
      if (entry === undefined) throw new Error("session not mounted");
      const created = await (entry.ctx.get("goal") as GoalService).create(
        { text: "迁移", maxRounds: 2 },
        "user",
      );
      expect(created.maxRounds).toBe(2);
      type Snap = { state: { goal?: { text?: string; maxRounds?: number; revision?: number } } };
      const snapshot = async () =>
        (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as Snap;
      // 只给 maxRounds（不带 text）：预算上调，文本照旧 → revision +1
      const editRounds = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ maxRounds: 5 }),
      });
      expect(editRounds.status, await editRounds.clone().text()).toBe(200);
      expect((await snapshot()).state.goal).toMatchObject({
        text: "迁移",
        maxRounds: 5,
        revision: 2,
      });
      // 只给 text：预算照旧
      const editText = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "迁移（改）" }),
      });
      expect(editText.status, await editText.clone().text()).toBe(200);
      expect((await snapshot()).state.goal).toMatchObject({
        text: "迁移（改）",
        maxRounds: 5,
        revision: 3,
      });
      for (const body of [{}, { maxRounds: 0 }, { maxRounds: 1.5 }, { text: "" }]) {
        const res = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(await res.json()).toMatchObject({ code: "GOAL_INVALID_INPUT" });
      }
    } finally {
      await cleanup();
    }
  });

  it("M-9 损坏占位 + clear 重建：重放损坏 → snapshot state.goal={broken}；POST goal/clear 走 reset；再 create 成功", async () => {
    const { base, cleanup, server } = await makeServer(["hang", "hang"]);
    try {
      const id = await createSession(base);
      // 先挂一个长回合（hang）：loop 忙 → goal/changed 的驱动器不自动投轮（防后台轮抢账本）
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "长回合", permissionMode: "full" }),
      });
      await waitFor(async () => {
        const s = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
        };
        return s.state.busy ? s : undefined;
      });
      const entry = server.registry.get(id);
      if (entry === undefined) throw new Error("session not mounted");
      const goal = entry.ctx.get("goal") as GoalService;
      const created = await goal.create({ text: "迁移" }, "user");
      // 直接往账本追加一条 schema 合法但 fold 校验非法的 goal/change（revision 跳号）
      await entry.ctx.get("session").append({
        type: "goal/change",
        ignorable: true,
        data: {
          op: "pause",
          goal: {
            goalId: created.goalId,
            revision: created.revision + 2,
            phase: "paused",
            text: created.text,
            maxRounds: created.maxRounds,
          },
          roundsStarted: created.roundsStarted,
          createdAt: 1,
          updatedAt: 2,
          by: "user",
        },
      });
      // 重挂载（账本重放）→ foldBroken 停驻 → 快照应暴露损坏占位
      await server.registry.disposeAll();
      await server.registry.attach(id);
      const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: { broken?: string } };
      };
      expect(snap.state.goal?.broken).toContain("goal replay failed");
      // 损坏态：pause 仍拒；clear 走 reset 重建
      const pause = await fetch(`${base}/api/sessions/${id}/goal/pause`, { method: "POST" });
      expect(pause.status).toBe(409);
      const clear = await fetch(`${base}/api/sessions/${id}/goal/clear`, { method: "POST" });
      expect(clear.status, await clear.clone().text()).toBe(200);
      const after = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: unknown };
      };
      expect(after.state.goal).toBeUndefined();
      // 重建后可再立新目标（重新挂载后的 entry；同样先挂长回合防驱动器自动投轮）
      const fresh = server.registry.get(id);
      if (fresh === undefined) throw new Error("session not remounted");
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "第二个长回合", permissionMode: "full" }),
      });
      await waitFor(async () => {
        const s = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
        };
        return s.state.busy ? s : undefined;
      });
      const recreated = await (fresh.ctx.get("goal") as GoalService).create(
        { text: "重建后的目标" },
        "user",
      );
      expect(recreated.text).toBe("重建后的目标");
      const afterCreate = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: { text?: string } };
      };
      expect(afterCreate.state.goal).toMatchObject({ text: "重建后的目标" });
    } finally {
      await cleanup();
    }
  });

  it("评审 P1（真实账本）：blocked 目标 edit 上调 maxRounds → 200 且 blockedReason 保留 → resume 成功", async () => {
    // 长回合占住 loop，防驱动器自动投轮；block/edit/resume 全走真 SessionStore 校验器（非 fake）
    const { base, cleanup, server } = await makeServer(["hang"]);
    try {
      const id = await createSession(base);
      await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "长回合", permissionMode: "full" }),
      });
      await waitFor(async () => {
        const s = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean };
        };
        return s.state.busy ? s : undefined;
      });
      const entry = server.registry.get(id);
      if (entry === undefined) throw new Error("session not mounted");
      const goal = entry.ctx.get("goal") as GoalService;
      const created = await goal.create({ text: "迁移", maxRounds: 2 }, "user");
      const blocked = await goal.block(
        { goalId: created.goalId, revision: created.revision },
        { code: "round-limit", message: "limit" },
        "engine",
      );
      expect(blocked).toMatchObject({
        phase: "blocked",
        maxRounds: 2,
        blockedReason: { code: "round-limit", message: "limit" },
      });
      // 修复前：edit 快照带 blockedReason 但 op=edit → validators 拒 → 500 GOAL_APPEND_FAILED；
      // fakeSession 的 index.test 预算用例无校验器所以假绿。
      const edit = await fetch(`${base}/api/sessions/${id}/goal/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ maxRounds: 5 }),
      });
      expect(edit.status, await edit.clone().text()).toBe(200);
      const afterEdit = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: { phase?: string; maxRounds?: number; blockedReason?: unknown } | null };
      };
      expect(afterEdit.state.goal).toMatchObject({
        phase: "blocked",
        maxRounds: 5,
        blockedReason: { code: "round-limit", message: "limit" },
      });
      const resume = await fetch(`${base}/api/sessions/${id}/goal/resume`, { method: "POST" });
      expect(resume.status, await resume.clone().text()).toBe(200);
      const afterResume = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: { goal?: { phase?: string; activation?: string; blockedReason?: unknown } | null };
      };
      expect(afterResume.state.goal).toMatchObject({ phase: "active", activation: "armed" });
      expect(afterResume.state.goal?.blockedReason).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("v2.1 暂停即止轮：宿主 goal/pause 中止挂起 goal-round → 队列 park（不冻结）→ 新消息唤醒按 FIFO 先跑保留待办；resume 不动", async () => {
    const { base, cleanup, server, mock } = await makeServer([
      "hang", // goal round 1：挂起等 pause 掐
      [mockText("排队用户回复"), mockFinish("stop")],
      [mockText("唤醒回复"), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const entry = server.registry.get(id);
      if (entry === undefined) throw new Error("session not mounted");
      // 闲时直接立目标 → goal/changed 驱动轮立即投第 1 轮（不等 idle）
      const goal = entry.ctx.get("goal") as GoalService;
      await goal.create({ text: "迁移", maxRounds: 2 }, "user");
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean; goal?: { phase?: string } | null };
        };
        return snap.state.busy && mock.requests.length === 1 ? snap : undefined;
      });
      // 在挂起的 goal-round 背后排一条普通用户消息
      const queued = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "用户待办", permissionMode: "full" }),
      });
      expect(queued.status, await queued.clone().text()).toBe(200);
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { queue?: Array<{ kind?: string; text?: string }> };
        };
        return snap.state.queue?.some((e) => e.kind === "prompt" && e.text === "用户待办")
          ? snap
          : undefined;
      });

      // 宿主暂停：有挂起的 goal-round + 有排队用户消息 → 中止在跑回合、队列 park（paused 不置位）
      const pause = await fetch(`${base}/api/sessions/${id}/goal/pause`, { method: "POST" });
      expect(pause.status, await pause.clone().text()).toBe(200);
      const parked = await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: {
            busy: boolean;
            queuePaused?: boolean;
            queueParked?: boolean;
            queue?: Array<{ kind?: string; text?: string }>;
            goal?: { phase?: string; activation?: string } | null;
          };
        };
        return !snap.state.busy && snap.state.goal?.phase === "paused" ? snap : undefined;
      });
      expect(parked.state.queue?.map((e) => e.text)).toEqual(["用户待办"]); // 保留，不丢
      expect(parked.state.queuePaused).not.toBe(true); // park 不是 interrupt 的冻结横幅
      expect(parked.state.queueParked).toBe(true); // 但队列 UI 要看得见（v2.1 投影位，待唤醒）
      expect((entry.ctx.get("loop") as unknown as { paused(): boolean }).paused()).toBe(false);
      expect(mock.requests).toHaveLength(1); // 被保留的待办不自动跑（等唤醒）

      // 新用户消息 = 唤醒：新消息入队尾后从队头 FIFO 冲刷，先跑保留条目
      const wake = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "唤醒消息", permissionMode: "full" }),
      });
      expect(wake.status, await wake.clone().text()).toBe(200);
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          state: { busy: boolean; queue?: unknown[]; goal?: { phase?: string } | null };
        };
        return !snap.state.busy && (snap.state.queue?.length ?? 0) === 0 ? snap : undefined;
      });
      const events = entry.ctx.get("session").events();
      // 回复按事实等（2026-12-15 修复批）：队列排水与快照投影有一拍迟——排水即断言曾偶发
      // 在唤醒回合的 assistant 行落账前取样（假红）；等两条回复都在场再断言次序
      const replies = await waitFor(async () => {
        const list = events
          .filter((e) => e.type === "assistant/message")
          .map((e) => (e.data as { content?: string }).content)
          .filter((content) => content === "排队用户回复" || content === "唤醒回复");
        return list.length >= 2 ? list : undefined;
      });
      expect(replies).toEqual(["排队用户回复", "唤醒回复"]);
      const aborted = events.filter((e) => {
        if (e.type !== "turn/end") return false;
        const data = e.data as { reason?: string; cause?: string };
        return data.reason === "aborted" && data.cause === "user";
      });
      expect(aborted).toHaveLength(1); // 暂停确实掐掉了在跑的 goal-round 回合
      const final = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
        state: {
          goal?: { phase?: string } | null;
          busy: boolean;
          queueParked?: boolean;
        };
      };
      expect(final.state.goal?.phase).toBe("paused"); // 唤醒待办不复活目标；要跑得人类另点 resume
      expect(final.state.busy).toBe(false);
      expect(final.state.queueParked).not.toBe(true); // 新消息唤醒后 park 解除
      expect(mock.requests).toHaveLength(3); // 挂起轮 + 保留待办 + 唤醒新消息；无额外自动轮
    } finally {
      await cleanup();
    }
  });
});

describe("附件 REST 三端点（D-108 批 1：goal 端点桥同款）", () => {
  it("file：POST 落盘回引用 → GET content 原字节 + Content-Type → DELETE 草稿删 → 404", async () => {
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      const form = new FormData();
      form.append(
        "file",
        new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
        "pic.png",
      );
      const post = await fetch(`${base}/api/sessions/${id}/attachments`, {
        method: "POST",
        body: form,
      });
      expect(post.status).toBe(200);
      const ref = (await post.json()) as {
        id: string;
        name: string;
        mime: string;
        bytes: number;
        digest: string;
        path: string;
      };
      expect(ref).toMatchObject({
        name: "pic.png",
        mime: "image/png",
        bytes: 4,
        path: `attachments/${ref.id}/pic.png`,
      });
      expect(ref.digest).toMatch(/^[0-9a-f]{64}$/);

      const content = await fetch(`${base}/api/sessions/${id}/attachments/${ref.id}/content`);
      expect(content.status).toBe(200);
      expect(content.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await content.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

      const del = await fetch(`${base}/api/sessions/${id}/attachments/${ref.id}`, {
        method: "DELETE",
      });
      expect(del.status).toBe(200);
      const gone = await fetch(`${base}/api/sessions/${id}/attachments/${ref.id}/content`);
      expect(gone.status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it("folder：part name 携带相对路径 → files 计数；folder 无单一内容 400；prompt 引缺失路径 400（confirm 在 send 前，消息不发）", async () => {
    const { base, cleanup, mock } = await makeServer([]);
    try {
      const id = await createSession(base);
      const form = new FormData();
      form.append("folder", "src");
      form.append("a.ts", new Blob([new Uint8Array([65])], { type: "text/plain" }));
      form.append("sub/b.md", new Blob([new Uint8Array([66])]));
      const post = await fetch(`${base}/api/sessions/${id}/attachments`, {
        method: "POST",
        body: form,
      });
      expect(post.status).toBe(200);
      const ref = (await post.json()) as { id: string; path: string; files: number };
      expect(ref.files).toBe(2);
      expect(ref.path).toBe(`attachments/${ref.id}/src`);
      const content = await fetch(`${base}/api/sessions/${id}/attachments/${ref.id}/content`);
      expect(content.status).toBe(400);
      expect(((await content.json()) as { code: string }).code).toBe("ATTACHMENT_IS_FOLDER");

      const bad = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: "看这个",
          attachments: [{ path: "attachments/00000000-0000-4000-8000-000000000000/gone.png" }],
        }),
      });
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { code: string }).code).toBe("ATTACHMENT_MISSING");
      expect(mock.requests).toHaveLength(0); // confirm 失败 = 消息不发、不投模型
    } finally {
      await cleanup();
    }
  });

  it("file 模式多 file part → 400 fail-loud（静默丢弃 = 数据丢失，审查批实锚）", async () => {
    const { base, cleanup } = await makeServer([]);
    try {
      const id = await createSession(base);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array([1])], { type: "text/plain" }), "a.txt");
      form.append("file", new Blob([new Uint8Array([2])], { type: "text/plain" }), "b.txt");
      const post = await fetch(`${base}/api/sessions/${id}/attachments`, {
        method: "POST",
        body: form,
      });
      expect(post.status).toBe(400);
      expect(((await post.json()) as { code: string }).code).toBe("ATTACHMENT_INVALID_INPUT");
    } finally {
      await cleanup();
    }
  });

  it("发送后归消息：prompt 带引用 → user/message 落账 → DELETE 409 永不删", async () => {
    const { base, cleanup } = await makeServer([
      [mockText("收到"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    try {
      const id = await createSession(base);
      const form = new FormData();
      form.append(
        "file",
        new Blob([new Uint8Array([9, 9, 9])], { type: "text/plain" }),
        "note.txt",
      );
      const post = await fetch(`${base}/api/sessions/${id}/attachments`, {
        method: "POST",
        body: form,
      });
      const ref = (await post.json()) as { id: string; path: string };
      const send = await fetch(`${base}/api/sessions/${id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: "看附件",
          attachments: [{ path: ref.path, name: "note.txt", mime: "text/plain" }],
        }),
      });
      expect(send.status).toBe(200);
      await waitFor(async () => {
        const snap = (await (await fetch(`${base}/api/sessions/${id}/snapshot`)).json()) as {
          rows: { kind: string; text?: string }[];
        };
        return snap.rows.some((r) => r.kind === "user" && r.text === "看附件") ? true : undefined;
      });
      const del = await fetch(`${base}/api/sessions/${id}/attachments/${ref.id}`, {
        method: "DELETE",
      });
      expect(del.status).toBe(409);
      expect(((await del.json()) as { code: string }).code).toBe("ATTACHMENT_SENT");
    } finally {
      await cleanup();
    }
  });
});

describe("D-111 放行卡宿主面：releasePreview / releasePlugin", () => {
  async function writeReleasePack(dataDir: string): Promise<void> {
    const v = path.join(dataDir, "plugins", "release-pack");
    await fs.mkdir(path.join(v, "engine"), { recursive: true });
    await fs.writeFile(
      path.join(v, "package.json"),
      JSON.stringify({ name: "release-pack", version: "1.0.0", henira: { engine: {} } }),
      "utf8",
    );
    await fs.writeFile(
      path.join(v, "engine", "main.js"),
      'export default { name: "release-probe", start() { return { ok: true }; } };\n',
      "utf8",
    );
  }

  it("releasePreview：awaiting 引擎件给非空清单（版本+代码路径），放行后与未知 id = undefined", async () => {
    const { server, dataDir, cleanup } = await makeServer([]);
    try {
      await writeReleasePack(dataDir);
      const before = await server.registry.releasePreview("release-pack");
      expect(before?.version).toBe("1.0.0");
      expect(before?.engine?.path).toContain(path.join("release-pack")); // 一盘一份（D-112）
      expect(before?.engine?.path).toContain("plugins");
      expect(await server.registry.releasePreview("nope")).toBeUndefined();
      await server.registry.releasePlugin("release-pack");
      expect(await server.registry.releasePreview("release-pack")).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("releasePlugin：released 写 confirmedVersion（状态翻 loaded、新会话挂槽）；missing / nothing-pending 说真话", async () => {
    const { server, dataDir, cleanup } = await makeServer([]);
    try {
      await writeReleasePack(dataDir);
      expect(await server.registry.releasePlugin("nope")).toBe("missing");
      expect(await server.registry.releasePlugin("release-pack")).toBe("released");
      const snap = await server.registry.pluginSnapshot();
      expect(snap.plugins.find((p) => p.id === "release-pack")?.state).toBe("loaded");
      const mounted = await server.registry.create({ cwd: dataDir });
      expect(
        (mounted.ctx as unknown as { get(name: string): unknown }).get("release-probe"),
      ).toEqual({
        ok: true,
      });
      expect(await server.registry.releasePlugin("release-pack")).toBe("nothing-pending");
    } finally {
      await cleanup();
    }
  });
});
