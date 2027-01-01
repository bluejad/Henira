// 行为一致套件（D-037 / D-034①）：同一组用例对双形态各跑一遍——进程内 runtime（③）与
// 远端 client（①连真 HTTP server）。门面契约、ServerEvent 词表、审批流、终局语义必须一致。
// 另锁 client 独有纪律：断档不猜（跳号 → 回拉快照换发）。

import { existsSync, promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { INNER_PRESET_IDS, INTERFACE_PRESET_IDS } from "@henira/config-loader";
import type { ServiceDefinition } from "@henira/kernel";
import { type MockEntry, mockFinish, mockText, mockToolCall, mockUsage } from "@henira/llm-mock";
import { projectKey } from "@henira/plugin-session";
import type {
  InteractionAnswer,
  InteractionRequest,
  InteractionService,
  LlmRequest,
  LlmService,
  Row,
  ServerFrame,
  StreamEvent,
  ToolRow,
} from "@henira/protocol";
import { PLUGIN_NEXT_STEP, WORKSPACE_FILE_MAX_BYTES } from "@henira/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { autoRejectInteraction, createClient, createRuntime } from "./index.js";

const root = await fs.mkdtemp(path.join(tmpdir(), "henira-sdk-test-"));
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

const llmStub = (service: LlmService): ServiceDefinition<LlmService> => ({
  name: "llm",
  start: () => service,
});

async function tempDirs(): Promise<{ dataDir: string; globalDir: string }> {
  const dataDir = path.join(root, `d-${Math.random().toString(36).slice(2, 8)}`);
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  return { dataDir, globalDir };
}

/** 可控 InteractionService：ask 挂起、外部 resolve（审批流测试用） */
function controlledInteraction(): ServiceDefinition<InteractionService> {
  const resolvers = new Map<string, (answer: InteractionAnswer) => void>();
  return {
    name: "interaction",
    start() {
      return {
        ask: (req: InteractionRequest) =>
          new Promise<InteractionAnswer>((resolve) => {
            resolvers.set(req.requestId, resolve);
          }),
        settle: (requestId: string, answer: InteractionAnswer): boolean => {
          const resolve = resolvers.get(requestId);
          if (resolve === undefined) return false;
          resolvers.delete(requestId);
          resolve(answer);
          return true;
        },
        listPending: () => [],
      };
    },
  };
}

interface FormHandle {
  facade: import("./facade.js").HeniraFacade;
  /** 运行数据目录（MCP 用例写插件包用；D-064） */
  dataDir: string;
  /** 宿主组合面：注册工具（审批测试需要非并发安全工具） */
  registerTool(sessionId: string): Promise<void>;
  /** mock Llm 收到的请求（prompt opts 到引擎侧的双形态观测口） */
  mockRequests(): readonly unknown[];
}

const DEMO_WRITE = {
  name: "demo-write",
  description: "demo write tool (requires approval)",
  inputSchema: { type: "object", properties: {} },
  execute: async () => ({ content: "written" }),
} as const;

const forms: {
  name: string;
  /** client 形态走真 HTTP——REST 语义显面（R175：未知审批 id = 404 HttpError）；
   * runtime 进程内无 HTTP 面，程序化调用保持布尔契约 */
  usesHttp: boolean;
  make: (script: import("@henira/llm-mock").MockEntry[]) => Promise<FormHandle>;
}[] = [
  {
    name: "runtime(③进程内)",
    usesHttp: false,
    async make(script) {
      const { mockLlm } = await import("@henira/llm-mock");
      const { dataDir, globalDir } = await tempDirs();
      const mock = mockLlm(script);
      const facade = await createRuntime({
        dataDir,
        globalDir,
        llm: llmStub(mock.service),
        interaction: controlledInteraction(),
        tools: [DEMO_WRITE],
      });
      cleanups.push(async () => {
        await facade.stop();
        await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      });
      // 工具已经 opts.tools 进每个新会话
      return { facade, dataDir, registerTool: async () => {}, mockRequests: () => mock.requests };
    },
  },
  {
    name: "client(①远端)",
    usesHttp: true,
    async make(script) {
      const { createServer } = await import("@henira/server");
      const { mockLlm } = await import("@henira/llm-mock");
      const mock = mockLlm(script);
      const { dataDir, globalDir } = await tempDirs();
      const server = await createServer({ dataDir, globalDir, llm: llmStub(mock.service) });
      const facade = createClient({ baseUrl: server.url });
      cleanups.push(async () => {
        await facade.stop();
        await server.stop();
        await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      });
      return {
        facade,
        dataDir,
        registerTool: async (sessionId) => {
          server.registry
            .get(sessionId)
            ?.ctx.get("tools")
            .register({ ...DEMO_WRITE });
        },
        mockRequests: () => mock.requests,
      };
    },
  },
];

function framesOf(sink: ServerFrame[], sessionId: string): ServerFrame[] {
  return sink.filter(
    (f) => (f.kind === "snapshot" || f.kind === "delta") && f.sessionId === sessionId,
  );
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

describe.each(forms.map((f) => [f.name, f] as const))("行为一致：%s", (_name, form) => {
  it("createSession → prompt → events 流到齐（用户行 / 助手落定 / busy false）→ snapshot 形状", async () => {
    const { facade } = await form.make([
      [mockText("回复正文"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop 时流自然结束
      }
    })();
    const receipt = await facade.prompt(session.id, "问一句");
    expect(receipt.queued).toBe(false);

    const frames = await waitFor(() => {
      const list = framesOf(sink, session.id);
      const user = list.some(
        (f) => f.kind === "delta" && f.delta.op === "row.appended" && f.delta.row.kind === "user",
      );
      const ended = list.some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return user && ended ? list : undefined;
    });

    const snapshot = await facade.snapshot(session.id);
    expect(snapshot.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
    expect(snapshot.state.busy).toBe(false);
    expect(snapshot.title).toBe("问一句"); // R202/D-085：双形态快照同源派生 title
    void frames;
  });

  it("出厂默认装配注册 todo_write（接线锁：defaultPreset 有条目 ≠ 内置工厂真装上——两份同构 switch 缺 case 时 default 分支静默跳过，2026-12-13 活体前查获）", async () => {
    const handle = await form.make([[mockText("好的"), mockFinish("stop")]]);
    const session = await handle.facade.createSession();
    await handle.facade.prompt(session.id, "列个清单");
    const requests = (await waitFor(() => {
      const list = handle.mockRequests();
      return list.length >= 1 ? list : undefined;
    })) as { tools: { name: string }[] }[];
    expect(requests[0].tools.some((t) => t.name === "todo_write")).toBe(true);
  });

  it("会话 updatedAt 随活动推进（R189：列表排序真源，不再停在建会话时刻）", async () => {
    const { facade } = await form.make([[mockText("回复正文"), mockFinish("stop")]]);
    const session = await facade.createSession();
    expect(session.updatedAt).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 5)); // 毫秒分辨率：拉开建会话与首次活动的时戳
    await facade.prompt(session.id, "问一句");
    const listed = (await facade.listSessions()).find((s) => s.id === session.id);
    expect(listed?.updatedAt).toBeGreaterThan(session.updatedAt);
  });

  it("R176：列表事实变化 → 全局 sessions.changed（双形态同形；流式增量不发）", async () => {
    const { facade } = await form.make([
      [mockText("回复正文"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop 时流自然结束
      }
    })();
    await waitFor(() => (sink.some((f) => f.kind === "connected") ? true : undefined));
    // 建会话 → 列表事实变
    const session = await facade.createSession();
    await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
    // 流式回合期间不得再发列表信号
    sink.length = 0;
    await facade.prompt(session.id, "问一句");
    await waitFor(() => {
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return ended ? true : undefined;
    });
    expect(sink.some((f) => f.kind === "sessions.changed")).toBe(false);
    // 目录登记增 → 信号
    sink.length = 0;
    const cwd = await fs.mkdtemp(path.join(root, "r176-dir-"));
    await facade.addDir(cwd);
    await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
    // 删会话 → 信号
    sink.length = 0;
    await facade.deleteSession(session.id);
    await waitFor(() => (sink.some((f) => f.kind === "sessions.changed") ? true : undefined));
  });

  it("plugins.changed 随插件管理动作发（与 server 同形；抛错路不发；流式增量不发）", async () => {
    const { facade } = await form.make([[mockText("回复"), mockFinish("stop")]]);
    const sink: ServerFrame[] = [];
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop 时流自然结束
      }
    })();
    await waitFor(() => (sink.some((f) => f.kind === "connected") ? true : undefined));
    const signaled = (): boolean => sink.some((f) => f.kind === "plugins.changed");
    // 外圈官方件启停 → 信号（两臂各一发：先停再启）
    sink.length = 0;
    await facade.setPluginEnabled("plugin-fs", false);
    await waitFor(() => (signaled() ? true : undefined));
    sink.length = 0;
    await facade.setPluginEnabled("plugin-fs", true);
    await waitFor(() => (signaled() ? true : undefined));
    // 选项写入 → 信号
    sink.length = 0;
    await facade.setPluginOptions("plugin-web", { searchProvider: "none" });
    await waitFor(() => (signaled() ? true : undefined));
    // 抛错路不发：内圈官方件不可启停——图事实没变
    sink.length = 0;
    await expect(facade.setPluginEnabled("plugin-llm", false)).rejects.toThrow();
    expect(signaled()).toBe(false);
    // 流式回合期间不得发（与 sessions.changed 同纪律：行投影增量绝不带插件信号）
    const session = await facade.createSession();
    sink.length = 0;
    await facade.prompt(session.id, "问一句");
    await waitFor(() => {
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return ended ? true : undefined;
    });
    expect(signaled()).toBe(false);
  });

  it("settleApproval：未知 requestId → 分型（R175）；挂起审批 → 收答放行", async () => {
    const { facade, registerTool } = await form.make([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("完成"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    await registerTool(session.id);
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    // 未知 id 的语义分型（R175 重启收口）：client 形态忠实透传 REST——从不存在 = 404 HttpError
    // （「已答过」仍是 resolve false，双形态语义一致）；runtime 进程内无 HTTP 面，保持布尔契约
    // false（嵌入式程序化调用的既有形状）。UI 两侧殊途同归：resolve(false) 与 404 都不回滚。
    if (form.usesHttp) {
      const err = await facade
        .settleApproval(session.id, "no-such-request", "allowed-once")
        .then(() => undefined)
        .catch((e: unknown) => e);
      expect((err as Error & { status?: number })?.status).toBe(404);
    } else {
      expect(await facade.settleApproval(session.id, "no-such-request", "allowed-once")).toBe(
        false,
      );
    }

    await facade.prompt(session.id, "写文件");
    const requestRow = await waitFor(() => {
      for (const f of framesOf(sink, session.id)) {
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
    expect(requestRow.status).toBe("pending");
    expect(await facade.settleApproval(session.id, requestRow.requestId, "allowed-once")).toBe(
      true,
    );

    await waitFor(() => {
      const snapshotRows = () => undefined; // 占位：经流断言终态
      void snapshotRows;
      const done = framesOf(sink, session.id).some(
        (f) =>
          f.kind === "delta" &&
          f.delta.op === "row.upserted" &&
          f.delta.row.kind === "approval" &&
          f.delta.row.status === "settled",
      );
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return done && ended ? true : undefined;
    });
  });

  it("D-087 拒绝说明（双形态）：rejected + feedback → settled 行携带说明", async () => {
    const { facade, registerTool } = await form.make([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("收到"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    await registerTool(session.id);
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    await facade.prompt(session.id, "写文件");
    const requestRow = await waitFor(() => {
      for (const f of framesOf(sink, session.id)) {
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
    expect(
      await facade.settleApproval(
        session.id,
        requestRow.requestId,
        "rejected",
        undefined,
        "用 pnpm",
      ),
    ).toBe(true);
    const settled = await waitFor(() => {
      for (const f of framesOf(sink, session.id)) {
        if (
          f.kind === "delta" &&
          f.delta.op === "row.upserted" &&
          f.delta.row.kind === "approval" &&
          f.delta.row.status === "settled"
        ) {
          return f.delta.row;
        }
      }
      return undefined;
    });
    expect(settled).toMatchObject({ decision: "rejected", feedback: "用 pnpm" });
  });

  it("R198 会话权限快照/撤销（双形态）：本会话允许 → 快照可见 → 撤销清空", async () => {
    const { facade, registerTool } = await form.make([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [mockText("完成"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    await registerTool(session.id);
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    expect(await facade.sessionPermissions(session.id)).toEqual({
      session: { rules: [], tools: [] },
      project: [],
      global: [],
    });
    await facade.prompt(session.id, "写文件");
    const requestRow = await waitFor(() => {
      for (const f of framesOf(sink, session.id)) {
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
    expect(
      await facade.settleApproval(session.id, requestRow.requestId, "allowed-once", "session"),
    ).toBe(true);
    await waitFor(async () => {
      const snap = await facade.snapshot(session.id);
      return snap.state.busy === false &&
        snap.rows.some((r) => r.kind === "approval" && r.status === "settled")
        ? true
        : undefined;
    });
    const allowed = await facade.sessionPermissions(session.id);
    expect(allowed.session).toEqual({ rules: [], tools: ["demo-write"] });
    await facade.revokeSessionApprovals(session.id);
    const after = await facade.sessionPermissions(session.id);
    expect(after.session).toEqual({ rules: [], tools: [] });
  });

  it("R199 权限管理面（双形态）：项目清单/规则视图/删除 + 全局删除 + 会话撤销 body", async () => {
    const { facade, dataDir } = await form.make([]);
    const workspace = path.join(dataDir, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    const session = await facade.createSession({ cwd: workspace });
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

    const list = await facade.permissionProjects(session.id);
    expect(list.currentId).toBeDefined();
    expect(list.projects[0]?.id).toBe(list.currentId); // 当前项目置顶
    expect(list.projects.find((p) => p.id === list.currentId)).toMatchObject({
      key,
      cwd: workspace,
      allowCount: 1,
      denyCount: 1,
      status: "ok",
    });
    const currentId = list.currentId;
    if (currentId === undefined) throw new Error("current project missing");
    const detail = await facade.projectPermissions(currentId);
    expect(detail).toMatchObject({ path: projectFile, status: "ok", rules: [allow, deny] });

    expect(await facade.removeProjectPermissionRule(currentId, allow)).toBe(1);
    expect((await facade.projectPermissions(currentId)).rules).toEqual([deny]);

    const globalFile = path.join(dataDir, "config", "permissions.json");
    const globalAllow = { match: { tool: "read" }, decision: "allow" as const };
    await fs.writeFile(globalFile, JSON.stringify({ version: 1, rules: [globalAllow] }), "utf8");
    expect(await facade.globalPermissions()).toMatchObject({
      path: globalFile,
      status: "ok",
      rules: [globalAllow],
    });
    expect(await facade.removeGlobalPermissionRule(globalAllow)).toBe(1);
    expect((await facade.globalPermissions()).rules).toEqual([]);

    // 会话撤销：tool 与 rule 两种 body 都接受（无挂起审批也可落账——设置动作）
    await facade.revokeSessionApprovals(session.id, { tool: "demo-write" });
    await facade.revokeSessionApprovals(session.id, { rule: allow });
    // 未知项目：双形态都拒绝
    await expect(facade.projectPermissions("no-such")).rejects.toThrow();
  });

  it("权限模式全链（D-080 双形态）：prompt 携带 full → 写工具免审批直接执行；不带 → 审批卡挂起", async () => {
    const write = [
      mockToolCall("w1", "demo-write", "{}"),
      mockUsage({ inputTokens: 1, outputTokens: 1 }),
      mockFinish("tool-calls"),
    ];
    const wrap = [
      mockText("完"),
      mockUsage({ inputTokens: 1, outputTokens: 1 }),
      mockFinish("stop"),
    ];
    const { facade, registerTool } = await form.make([write, wrap, write, wrap]);
    const session = await facade.createSession();
    await registerTool(session.id);
    // full：无审批行，工具直接执行到位
    await facade.prompt(session.id, "写", { permissionMode: "full" });
    const snapFull = await waitFor(async () => {
      const s = await facade.snapshot(session.id);
      const toolDone = s.rows.some((r) => r.kind === "tool" && r.status === "done");
      const ended = s.state.busy === false;
      return toolDone && ended ? s : undefined;
    });
    expect(snapFull.rows.filter((r) => r.kind === "approval")).toHaveLength(0);
    // 第二回合不带模式 → ask 语义，审批挂起（fail-closed 未被 full 灼穿）
    await facade.prompt(session.id, "再写");
    const pending = await waitFor(async () => {
      const s = await facade.snapshot(session.id);
      const row = s.rows.find((r) => r.kind === "approval");
      return row !== undefined && row.status === "pending" ? row : undefined;
    });
    expect(pending.kind).toBe("approval");
  });

  it("settleQuestion（R184 双形态）：未知 id 分型；挂起提问 → 逐题答案收回、settled 行落地", async () => {
    const { facade } = await form.make([
      [
        mockToolCall(
          "q1",
          "ask_user",
          JSON.stringify({
            questions: [
              {
                id: "a",
                question: "选哪个？",
                options: [{ label: "甲" }, { label: "乙" }],
              },
            ],
          }),
        ),
        mockFinish("tool-calls"),
      ],
      [mockText("完成"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    if (form.usesHttp) {
      const err = await facade
        .settleQuestion(session.id, "no-such-question", { cancelled: true })
        .then(() => undefined)
        .catch((e: unknown) => e);
      expect((err as Error & { status?: number })?.status).toBe(404);
    } else {
      expect(await facade.settleQuestion(session.id, "no-such-question", { cancelled: true })).toBe(
        false,
      );
    }

    await facade.prompt(session.id, "问我一个问题");
    const row = await waitFor(() => {
      for (const f of framesOf(sink, session.id)) {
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
    expect(row.status).toBe("pending");
    expect(
      await facade.settleQuestion(session.id, row.requestId, [{ id: "a", selected: ["乙"] }]),
    ).toBe(true);
    await waitFor(() => {
      const settled = framesOf(sink, session.id).some(
        (f) =>
          f.kind === "delta" &&
          f.delta.op === "row.upserted" &&
          f.delta.row.kind === "question" &&
          f.delta.row.status === "settled",
      );
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return settled && ended ? true : undefined;
    });
  });

  it("目录登记：建会话带 cwd 自动登记 + addDir 校验拒绝 + browseDirs 一层 + deleteDir 收树", async () => {
    const { facade } = await form.make([]);
    const cwd = await fs.mkdtemp(path.join(tmpdir(), "henira-sdk-dir-"));
    cleanups.push(async () => {
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    });
    await fs.mkdir(path.join(cwd, "sub"));

    const session = await facade.createSession({ cwd });
    const dirs1 = await facade.listDirs();
    expect(dirs1.some((d) => d.cwd === cwd && d.lastSessionId === session.id)).toBe(true);

    await expect(facade.addDir("relative/path")).rejects.toThrow(); // 相对路径
    await expect(facade.addDir(path.join(cwd, "missing"))).rejects.toThrow(); // 不存在
    const added = await facade.addDir(cwd);
    expect(added.cwd).toBe(cwd);

    const browse = await facade.browseDirs(cwd);
    expect(browse.items.some((i) => i.name === "sub")).toBe(true);
    await expect(facade.browseDirs(path.join(cwd, "missing"))).rejects.toThrow();

    // 闲时删目录：登记移除 + 该 cwd 会话消失（在订/磁盘两边语义一致）
    const delDir = dirs1.find((d) => d.cwd === cwd);
    if (delDir !== undefined) {
      await facade.deleteDir(delDir.id);
      expect((await facade.listDirs()).some((d) => d.cwd === cwd)).toBe(false);
      expect((await facade.listSessions()).some((s) => s.id === session.id)).toBe(false);
    }
  });

  it("listPlugins（批 C）：官方五件在列、状态 loaded、指纹 12 hex（双形态同形状）", async () => {
    const { facade } = await form.make([]);
    const snapshot = await facade.listPlugins();
    const ids = new Set(snapshot.plugins.map((p) => p.id));
    for (const id of [
      "plugin-session",
      "plugin-tools",
      "plugin-llm",
      "plugin-approval",
      "plugin-loop",
    ]) {
      expect(ids.has(id)).toBe(true);
    }
    // D-112 批 2 真话：缺件行如实 failed + reason 点名（不再假绿 loaded）；其余行 loaded 且 enabled
    const missing = snapshot.plugins.filter((p) => p.state === "failed");
    for (const m of missing) {
      expect(m.reason).toContain("缺件");
      expect(m.source).toBe("official");
    }
    // D-112 批 4：web 族 4 件 devDeps 补声明——sdk dev checkout 外圈件全集可达，
    // 此前「sdk 形态无 web 族包恒降级」的缺件行随声明兑现消失
    for (const id of [
      "plugin-web",
      "plugin-web-tools",
      "plugin-web-search-deepseek",
      "plugin-web-search-tavily",
    ]) {
      const row = snapshot.plugins.find((p) => p.id === id);
      expect(row, id).toBeDefined();
      expect(row?.state, id).toBe("loaded");
    }
    expect(snapshot.plugins.every((p) => (p.state === "loaded" ? p.enabled : true))).toBe(true);
    // D-112 批 5：dev 可达行报自己包的版本（独立版本制配套——不再借宿主号；绑定
    // 插件包自身 package.json 的 version，外圈版本漂移日起承重）
    const todoRow = snapshot.plugins.find((p) => p.id === "plugin-todo");
    const todoManifest = JSON.parse(
      await fs.readFile(new URL("../../../plugins/todo/package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(todoRow?.version).toBe(todoManifest.version);
    // 来源标记（R189）：官方件全部 official（管理面据此分段/隐藏卸载）
    expect(snapshot.plugins.every((p) => p.source === "official")).toBe(true);
    // D-112 审查批 P2 单源锁：壳核心锁随 INNER_PRESET_IDS/INTERFACE_PRESET_IDS 行走——
    // 内圈 6 行恒 locked=true，locked 行不出壳核心（内圈∪界面件；client 形态的 server
    // 快照带界面件 9 锁行也成立——成员互锁不锁死计数）
    for (const id of INNER_PRESET_IDS) {
      expect(snapshot.plugins.find((p) => p.id === id)?.locked, id).toBe(true);
    }
    const shellCore = new Set([...INNER_PRESET_IDS, ...INTERFACE_PRESET_IDS]);
    for (const row of snapshot.plugins) {
      if (row.locked === true) expect(shellCore.has(row.id), row.id).toBe(true);
    }
    expect(snapshot.fingerprint).toMatch(/^[0-9a-f]{12}$/);
  });

  it("更新检查与豁免开关（D-112 批 4）：dev 无盘上官方件 = 空报告零出网；进程内 TTL 缓存同对象；豁免写 settings 可撤销", async () => {
    const { facade, dataDir } = await form.make([]);
    // dev checkout 无盘上官方件（versionDir 缺席）→ 空报告且不触 npm（零出网）
    const report = await facade.listPluginUpdates();
    expect(report.updates).toEqual([]);
    expect(Array.isArray(report.failures)).toBe(true);
    if (!form.usesHttp) {
      // 进程内形态：TTL 缓存命中 = 同一报告对象（轮询/多窗口共享批查的实锚）；
      // HTTP 形态两次响应是新对象，只验形状
      const again = await facade.listPluginUpdates();
      expect(again).toBe(report);
    }
    // 豁免开关：写 + 读回 + 撤销（settings.json 直查）
    await facade.setEngineWaiver("some-pack", true);
    const read = async (): Promise<{ plugins?: Record<string, { engineWaiver?: boolean }> }> =>
      JSON.parse(await fs.readFile(path.join(dataDir, "config", "settings.json"), "utf8")) as {
        plugins?: Record<string, { engineWaiver?: boolean }>;
      };
    expect((await read()).plugins?.["some-pack"]?.engineWaiver).toBe(true);
    await facade.setEngineWaiver("some-pack", false);
    expect((await read()).plugins?.["some-pack"]?.engineWaiver).toBe(false);
  });

  it("插件数据区（双形态）：占用递归计数 / 显式删除 / 无数据 exists=false", async () => {
    const { facade, dataDir } = await form.make([]);
    const id = "data-pack";
    const dir = path.join(dataDir, "plugins-data", id);
    await fs.mkdir(path.join(dir, "sub"), { recursive: true });
    await fs.writeFile(path.join(dir, "a.txt"), "12345", "utf8");
    await fs.writeFile(path.join(dir, "sub", "b.txt"), "12", "utf8");
    expect(await facade.getPluginData(id)).toMatchObject({ exists: true, files: 2, bytes: 7 });
    await facade.deletePluginData(id);
    expect(await facade.getPluginData(id)).toMatchObject({ exists: false, files: 0, bytes: 0 });
    await expect(facade.deletePluginData(id)).rejects.toThrow(/not found/);
    // 官方件无数据目录
    expect((await facade.getPluginData("plugin-loop")).exists).toBe(false);
  });

  it("deleteSession：闲删后列表移除 + snapshot 拒绝；回合悬挂时拒绝（busy 保护）", async () => {
    const { facade } = await form.make(["hang"]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "跑起来");
    // busy 判定：listSessions 形态差异（runtime 仅在订 / client 含磁盘）——统一按该会话 busy 位
    await waitFor(async () => {
      const hit = (await facade.listSessions()).find((s) => s.id === session.id);
      return hit?.busy === true ? true : undefined;
    });
    await expect(facade.deleteSession(session.id)).rejects.toThrow(/busy/);

    await facade.interrupt(session.id);
    await waitFor(async () => {
      const hit = (await facade.listSessions()).find((s) => s.id === session.id);
      return hit?.busy === false ? true : undefined;
    });
    await facade.deleteSession(session.id);
    expect((await facade.listSessions()).some((s) => s.id === session.id)).toBe(false);
    await expect(facade.snapshot(session.id)).rejects.toThrow();
    await expect(facade.getSessionUiState(session.id)).rejects.toThrow(); // 删后目录随树走
  });

  it("界面绑定状态（D-063）：全局缺省 + 写读 roundtrip；每会话缺省 + 写读 roundtrip；未知会话拒绝", async () => {
    const { facade } = await form.make([]);
    // 全局：缺省 → 写读
    expect(await facade.getUiState()).toEqual({ lastSessionId: null });
    await facade.putUiState({ lastSessionId: null });
    const session = await facade.createSession();
    await facade.putUiState({ lastSessionId: session.id });
    expect(await facade.getUiState()).toEqual({ lastSessionId: session.id });
    // 每会话：缺省 → 写读（整份换——第二笔不保留第一笔没有的字段语义）
    expect(await facade.getSessionUiState(session.id)).toEqual({});
    await facade.putSessionUiState(session.id, {
      draft: "接着来",
      layout: { leftWidth: 320 },
    });
    expect(await facade.getSessionUiState(session.id)).toEqual({
      draft: "接着来",
      layout: { leftWidth: 320 },
    });
    await facade.putSessionUiState(session.id, { draft: "" });
    expect((await facade.getSessionUiState(session.id)).layout).toBeUndefined();
    // 未知会话拒绝
    await expect(facade.getSessionUiState("s-zz-000000")).rejects.toThrow();
  });

  // 30s 裕量：client 形态走真 SSE + 磁盘落账，满载 Windows 上可超默认 5s（断言与流程不变）
  it("sessionRows 翻页 + 快照窗口形状（rowSeq 游标排他 / 轮边界补齐 / hasOlder+totalRows）", {
    timeout: 30_000,
  }, async () => {
    const { facade } = await form.make([
      [mockText("一"), mockFinish("stop")],
      [mockText("二"), mockFinish("stop")],
      [mockText("三"), mockFinish("stop")],
    ]);
    const session = await facade.createSession();
    const prompts = ["问一", "问二", "问三"];
    for (let i = 0; i < prompts.length; i++) {
      await facade.prompt(session.id, prompts[i] ?? "");
      // 等落账行数收敛（行数单调不减——mock 短回合 busy true 窗口不可观察，直接等行数到位）
      await waitFor(async () => {
        const page = await facade.sessionRows(session.id);
        return page.rows.length >= (i + 1) * 2 ? true : undefined;
      });
    }

    // 快照形状：6 行 < 尾窗 60 → hasOlder false；totalRows = 全序行数
    const snap = await facade.snapshot(session.id);
    expect(snap.rows).toHaveLength(6);
    expect(snap.hasOlder).toBe(false);
    expect(snap.totalRows).toBe(6);

    // 缺省翻页 = 尾部一页（全量）；limit=4 → 尾部 4 行 + hasOlder
    const full = await facade.sessionRows(session.id);
    expect(full.rows).toHaveLength(6);
    expect(full.hasOlder).toBe(false);
    expect(full.rows[0]?.kind).toBe("user");
    const page1 = await facade.sessionRows(session.id, { limit: 4 });
    expect(page1.rows).toHaveLength(4);
    expect(page1.hasOlder).toBe(true);

    // 游标排他接续：before = page1 首行 rowSeq → 全部更早；轮边界补齐把同轮行收进
    const boundary = page1.rows[0]?.rowSeq;
    if (boundary === undefined) throw new Error("page1 empty");
    const page2 = await facade.sessionRows(session.id, { before: boundary, limit: 60 });
    expect(page2.rows.every((r) => r.rowSeq < boundary)).toBe(true);
    expect(page2.hasOlder).toBe(false);
    // limit=1 也回整轮（user + assistant 同 turn 不切散）
    const one = await facade.sessionRows(session.id, { limit: 1 });
    expect(one.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
  });

  it("fork 全链（E4 轮尾分叉）：子会话在册 + 行 = 前缀 + 越界切点抛错（双形态同行为）", async () => {
    const reply = [mockText("答"), mockFinish("stop")];
    const { facade } = await form.make([reply, [...reply]]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "问");
    await waitFor(async () => {
      const snap = await facade.snapshot(session.id);
      return !snap.state.busy && snap.rows.length >= 2 ? true : undefined;
    });
    const childId = await facade.fork(session.id);
    expect(childId).not.toBe(session.id);
    const list = await facade.listSessions();
    expect(list.some((s) => s.id === childId)).toBe(true);
    const childRows = await facade.sessionRows(childId);
    expect(childRows.rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
    expect(childRows.rows[0]).toMatchObject({ kind: "user", text: "问" });
    await expect(facade.fork(session.id, 99999)).rejects.toThrow();
  });

  it("prompt opts（每次提问绑定）：modelId/reasoningEffort 随请求到达引擎侧 LlmRequest", async () => {
    const reply = [
      mockText("回"),
      mockUsage({ inputTokens: 1, outputTokens: 1 }),
      mockFinish("stop"),
    ];
    const { facade, mockRequests } = await form.make([reply, [...reply]]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "缺省");
    await facade.prompt(session.id, "覆盖", { modelId: "mock/mock-1", reasoningEffort: "high" });
    await waitFor(() => (mockRequests().length >= 2 ? mockRequests() : undefined));
    const requests = mockRequests() as { reasoningEffort?: string }[];
    expect(requests[0]?.reasoningEffort).toBeUndefined(); // 缺省不带字段
    expect(requests[1]?.reasoningEffort).toBe("high"); // 显式档位到引擎
  });

  it("模型管理面：connect → 选择器并入 → 开关隐藏 → 自定义厂商 → 断开摘净（双形态同行为）", async () => {
    const { facade } = await form.make([]);
    // presets 全表（快照兜底）
    const presets = await facade.listModelPresets();
    expect(Object.keys(presets.presets).length).toBeGreaterThan(100);
    expect(presets.presets.deepseek?.name).toBe("DeepSeek");
    // 连接已知厂商 → 选择器并入 + 分组连接态；明文不出分组响应（D-030）
    await facade.connectProvider("deepseek", "sk-test-secret-123");
    const catalog = await facade.listModels();
    expect(catalog.providers.deepseek?.models?.length).toBeGreaterThan(0);
    const groups = await facade.listProviders();
    const group = groups.providers.find((p) => p.id === "deepseek");
    expect(group?.connected).toBe(true);
    expect(JSON.stringify(groups)).not.toContain("sk-test-secret-123");
    // 开关隐藏 → 选择器过滤；管理面 enabled:false；开回还原
    const modelId = catalog.providers.deepseek?.models?.[0]?.id as string;
    await facade.setModelEnabled("deepseek", modelId, false);
    expect(
      (await facade.listModels()).providers.deepseek?.models?.some((m) => m.id === modelId),
    ).toBe(false);
    const off = (await facade.listProviders()).providers.find((p) => p.id === "deepseek");
    expect(off?.models.find((m) => m.id === modelId)?.enabled).toBe(false);
    await facade.setModelEnabled("deepseek", modelId, true);
    expect(
      (await facade.listModels()).providers.deepseek?.models?.some((m) => m.id === modelId),
    ).toBe(true);
    // 自定义厂商（无 key 也算连接）：显式清单 + baseUrl；断开摘净
    const custom = await facade.putCustomProvider({
      label: "relay",
      baseUrl: "https://relay.example.com/v1",
      models: [{ model: "my-model", label: "My Model" }],
    });
    expect(custom.id.startsWith("user-")).toBe(true);
    const customCatalog = await facade.listModels();
    expect(customCatalog.providers[custom.id]?.models?.some((m) => m.id === "my-model")).toBe(true);
    expect(customCatalog.providers[custom.id]?.baseUrl).toBe("https://relay.example.com/v1");
    await facade.disconnectProvider(custom.id);
    expect((await facade.listModels()).providers[custom.id]).toBeUndefined();
    // 断开已知厂商 → 选择器摘除
    await facade.disconnectProvider("deepseek");
    expect((await facade.listModels()).providers.deepseek).toBeUndefined();
  });
});

describe("client 独有：断档不猜", () => {
  it("增量帧跳号 → 丢弃并回拉快照换发（消费端永不猜中间态）", async () => {
    const sessionId = "s-gap-test";
    const snapshot = { sessionId, seq: 9, rows: [], state: { busy: false } };
    let snapshotReads = 0;
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/api/events")) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const enc = new TextEncoder();
            const frame = (obj: unknown): void => {
              controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
            };
            frame({ kind: "connected", server: { version: "t", startedAt: 0 } });
            frame({ kind: "snapshot", sessionId, snapshot }); // 水位 9
            // 跳号增量（期望 10 来了 12）——client 必须丢弃并回拉
            frame({
              kind: "delta",
              sessionId,
              seq: 12,
              delta: { op: "state.updated", state: { busy: true } },
            });
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }
      if (url.includes("/snapshot")) {
        snapshotReads += 1;
        return new Response(JSON.stringify({ ...snapshot, seq: 12 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const facade = createClient({ baseUrl: "http://127.0.0.1:0", fetch: fakeFetch });
    const sink: ServerFrame[] = [];
    for await (const frame of facade.events()) {
      sink.push(frame);
      // 确定性退出条件：初始快照 + 回拉换发快照都到齐（回拉与消费竞态无关紧要）
      if (sink.filter((f) => f.kind === "snapshot").length >= 2) break;
    }
    await facade.stop();
    expect(snapshotReads).toBe(1);
    // 跳号 delta 未透传（被快照替换）
    expect(sink.some((f) => f.kind === "delta")).toBe(false);
    expect(sink.filter((f) => f.kind === "snapshot")).toHaveLength(2); // 初始 + 回拉换发
  });
});

describe("client 独有：链路字节看门狗（R193）", () => {
  it("有字节后静默（半开连接）→ 强制断开重连；链路状态 connected → reconnecting", async () => {
    let calls = 0;
    const states: string[] = [];
    const enc = new TextEncoder();
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (!url.includes("/api/events")) return new Response("{}", { status: 200 });
      calls += 1;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode(": heartbeat\n\n")); // 一个心跳后彻底静默
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;

    const facade = createClient({
      baseUrl: "http://127.0.0.1:0",
      fetch: fakeFetch,
      linkIdleTimeoutMs: 30, // 测试压缩：30ms 无字节即判半开
      maxBackoffMs: 10,
    });
    const off = facade.onLinkState?.((state) => states.push(state));
    const iterator = facade.events()[Symbol.asyncIterator]();
    void iterator.next(); // 启动事件泵（本用例只看连接层行为，帧永不到达）
    try {
      await waitFor(() => (calls >= 2 ? true : undefined), 2_000);
      expect(states).toContain("connected");
      expect(states).toContain("reconnecting"); // 看门狗掐连接后进入退避重连
    } finally {
      off?.();
      await facade.stop(); // stop = 事件泵收口（挂起中的 next() 随之 done）
    }
  });

  it("建连阶段悬挂（拿不到响应头）→ 同一空闲上限掐连接并退避重连（审查补）", async () => {
    let calls = 0;
    const states: string[] = [];
    const fakeFetch = ((input: string | URL, init?: RequestInit) => {
      if (!String(input).includes("/api/events")) return Promise.resolve(new Response("{}"));
      calls += 1;
      // 接受连接但永不回响应头；只对 abort 收口（悬挂 fetch 的确定性复现）
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }) as unknown as typeof fetch;

    const facade = createClient({
      baseUrl: "http://127.0.0.1:0",
      fetch: fakeFetch,
      linkIdleTimeoutMs: 30,
      maxBackoffMs: 10,
    });
    const off = facade.onLinkState?.((state) => states.push(state));
    const iterator = facade.events()[Symbol.asyncIterator]();
    void iterator.next();
    try {
      await waitFor(() => (calls >= 2 ? true : undefined), 2_000);
      expect(states).not.toContain("connected"); // 从没拿到响应头
      expect(states).toContain("reconnecting"); // 看门狗判半开 → 同一退避路径
    } finally {
      off?.();
      await facade.stop();
    }
  });

  it("断档回拉快照悬挂 → 同一空闲上限掐连接并重连（审查补）", async () => {
    let eventCalls = 0;
    const states: string[] = [];
    const enc = new TextEncoder();
    const frame = enc.encode(
      `data: ${JSON.stringify({
        kind: "delta",
        sessionId: "s-1",
        seq: 5, // lastSeq 0 → 期望 1：断档触发回拉
        delta: { op: "state.updated", state: {} },
      })}\n\n`,
    );
    const fakeFetch = ((input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/events")) {
        eventCalls += 1;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(frame); // 一帧后保持打开（链路本身没死）
          },
        });
        return Promise.resolve(
          new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }),
        );
      }
      if (url.includes("/snapshot")) {
        // 回拉悬挂：只对 abort 收口（泵关键路径上的 REST 等待）
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    }) as unknown as typeof fetch;

    const facade = createClient({
      baseUrl: "http://127.0.0.1:0",
      fetch: fakeFetch,
      linkIdleTimeoutMs: 30,
      maxBackoffMs: 10,
    });
    const off = facade.onLinkState?.((state) => states.push(state));
    const iterator = facade.events()[Symbol.asyncIterator]();
    void iterator.next();
    try {
      await waitFor(() => (eventCalls >= 2 ? true : undefined), 2_000);
      expect(states).toContain("reconnecting");
    } finally {
      off?.();
      await facade.stop();
    }
  });

  it("本地帧队列溢出 → events() 抛错（监督可重建），不再静默自然结束（审查补）", async () => {
    const enc = new TextEncoder();
    const burst = enc.encode(
      `data: ${JSON.stringify({ kind: "connected" })}\n\n`.repeat(300), // > QUEUE_CAP 256
    );
    const fakeFetch = (async (input: string | URL) => {
      if (!String(input).includes("/api/events")) return new Response("{}", { status: 200 });
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(burst);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;

    const facade = createClient({
      baseUrl: "http://127.0.0.1:0",
      fetch: fakeFetch,
      linkIdleTimeoutMs: 1_000,
      maxBackoffMs: 10,
    });
    const iterator = facade.events()[Symbol.asyncIterator]();
    try {
      const first = await iterator.next();
      expect(first.done).toBe(false);
      // 消费端慢一拍：让泵把 256 上限灌满（溢出即 ended）
      await new Promise((r) => setTimeout(r, 50));
      let thrown: unknown;
      try {
        for (;;) {
          const next = await iterator.next();
          if (next.done === true) break;
        }
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe("event frame queue overflow");
    } finally {
      await facade.stop();
    }
  });
});

describe("runtime 独有：安装回执键（2027-01 SDK 缝批——重挂机在场，键改回无后缀）", () => {
  it("安装 applied → nextStep=appliedContent：hooks/MCP 句说「回合边界」（重挂机在场为真话；*Restart 键退役）", async () => {
    const { dataDir, globalDir } = await tempDirs();
    const facade = await createRuntime({ dataDir, globalDir });
    cleanups.push(async () => {
      await facade.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    });
    const workspace = path.join(dataDir, "workspace", "sdk-pack");
    await fs.mkdir(path.join(workspace, "skills", "greet"), { recursive: true });
    await fs.writeFile(
      path.join(workspace, "package.json"),
      JSON.stringify({ name: "sdk-pack", version: "1.0.0", description: "greet" }),
      "utf8",
    );
    await fs.writeFile(
      path.join(workspace, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greet\n---\n\nHi\n",
      "utf8",
    );
    const receipt = await facade.installPlugin(workspace);
    expect(receipt.application).toBe("applied");
    expect(receipt.nextStep).toBe(PLUGIN_NEXT_STEP.appliedContent);
    // 内容槽即时可见照旧（refreshContentReaders 与 server 同构，server.test 已锁）；
    // 重挂行为本身（hooks 槽包装完即挂回合边界重建）归下方重挂机 describe 行为锁
  });

  it("快照不发界面件行（D-112 审查批 P3 锚定）：SDK 宿主无 web bundle，报了就是假话；锁行恰为内圈 6", async () => {
    const { dataDir, globalDir } = await tempDirs();
    const facade = await createRuntime({ dataDir, globalDir });
    cleanups.push(async () => {
      await facade.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    });
    const snapshot = await facade.listPlugins();
    // 界面件 9 静态行是 server 快照专属（server.test 锁 15 锁行）——runtime 快照零 ui 行
    expect(snapshot.plugins.some((p) => p.forms.includes("ui"))).toBe(false);
    // 锁行恰为内圈 6（单源 INNER_PRESET_IDS——server 同一份集合，不存在手抄漂移面）
    const locked = snapshot.plugins
      .filter((p) => p.locked === true)
      .map((p) => p.id)
      .sort();
    expect(locked).toEqual(
      [
        "plugin-approval",
        "plugin-loop",
        "plugin-llm",
        "plugin-manager",
        "plugin-session",
        "plugin-tools",
      ].sort(),
    );
  });
});

describe("SDK 回合边界重挂机（M7 ⑦ port 补齐，2027-01 SDK 缝批）", () => {
  it("装 hooks 槽包 → 回合边界重建装配：放行前不馈送（proof 无副作用），放行后随重挂馈送（proof 实锚）；重挂完成有真话日志", async () => {
    const { mockLlm } = await import("@henira/llm-mock");
    const { setPluginSetting } = await import("./settings.js");
    const { dataDir, globalDir } = await tempDirs();
    const mock = mockLlm([
      [mockText("过渡一"), mockFinish("stop")],
      [mockText("过渡二"), mockFinish("stop")],
      [mockText("馈送拍"), mockFinish("stop")],
    ]);
    const facade = await createRuntime({
      dataDir,
      globalDir,
      llm: llmStub(mock.service),
      interaction: autoRejectInteraction(),
    });
    cleanups.push(async () => {
      await facade.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    });
    const session = await facade.createSession();

    // workspace 造 hooks-only 包（无 engine 槽 → applied 无确认卡）；钩子命令带副作用写
    // proof——馈送与否用文件存在性实锚（server.test 同款判据，行为级零内部面）
    const pack = path.join(dataDir, "workspace", "hooked-pack");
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
    const receipt = await facade.installPlugin(pack);
    expect(receipt.application).toBe("applied");

    // 重挂完成信号 = 真实路径的真实日志（行为级——SDK 无 server registry 内部观察面）
    const warnCalls: string[] = [];
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnCalls.push(args.map(String).join(" "));
    });
    cleanups.push(async () => warnSpy.mockRestore());

    // 拍一（过渡拍）：装包后首拍自身跑旧装配（装配态槽位 refresh 送不到）；turn/end
    // 兑现重挂 → 新装配含「待确认」钩子仍不馈送（确认闸 fail-closed，无副作用）
    await facade.prompt(session.id, "过渡一");
    await waitFor(() => (mock.requests.length >= 1 ? [1] : undefined));
    await waitFor(() => (warnCalls.some((c) => c.includes("已回合边界重建")) ? [1] : undefined));
    expect(warnCalls.some((c) => c.includes("重挂失败"))).toBe(false);
    await expect(fs.access(proofPath)).rejects.toThrow();

    // 放行（测试直写 settings = releasePluginRecords 同账目；宿主正路是会话内 confirm
    // 工具——缝内 releasePluginRecords 自带 mark）+ 同值启停一次（管理动作 → markRemountPending，
    // server「选项写入也挂重挂」同款——直写路不走缝时旗子由管理动作补）
    const snap = await facade.listPlugins();
    const row = snap.plugins.find((p) => p.id === "hooked-pack");
    expect(row?.hooksFingerprint).toBeDefined();
    await setPluginSetting(globalDir, "hooked-pack", {
      confirmedVersion: "1.0.0",
      hooksFingerprint: row?.hooksFingerprint,
    });
    await facade.setPluginEnabled("hooked-pack", true);

    // 拍二（过渡拍）：该拍自身跑重建前装配——turn/end 边界才兑现第二次重挂（确认后）
    await facade.prompt(session.id, "过渡二");
    await waitFor(() => (mock.requests.length >= 2 ? [1] : undefined));
    const rebuiltCount = warnCalls.filter((c) => c.includes("已回合边界重建")).length;
    await waitFor(() =>
      warnCalls.filter((c) => c.includes("已回合边界重建")).length >= 2 ? [1] : undefined,
    );
    expect(rebuiltCount).toBeLessThan(warnCalls.filter((c) => c.includes("已回合边界重建")).length);
    await expect(fs.access(proofPath)).rejects.toThrow(); // 拍二跑在重建前，仍无副作用

    // 拍三：确认钩子已随新装配并入——UPS 馈送（钩子先于模型请求，proof 先落），
    // 回合照常跑完（requests 实锚），proof 副作用 = 装了就生效（D-105）
    await facade.prompt(session.id, "馈送拍");
    await waitFor(() => (mock.requests.length >= 3 ? [1] : undefined));
    expect(existsSync(proofPath)).toBe(true);
  });
});

describe("runtime 独有：缺省 fail-closed", () => {
  it("autoRejectInteraction：ask 即拒——工具被拒、回合照常收尾（fail-closed 语义）", async () => {
    const { mockLlm } = await import("@henira/llm-mock");
    const { dataDir, globalDir } = await tempDirs();
    const mock = mockLlm([
      [mockToolCall("c1", "demo-write", "{}"), mockFinish("tool-calls")],
      [
        mockText("被拒后的回应"),
        mockUsage({ inputTokens: 1, outputTokens: 1 }),
        mockFinish("stop"),
      ],
    ]);
    const facade = await createRuntime({
      dataDir,
      globalDir,
      llm: llmStub(mock.service),
      interaction: autoRejectInteraction(), // 显式缺省（不传同款）
    });
    cleanups.push(async () => {
      await facade.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    });
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    await facade.prompt(session.id, "写文件");
    await waitFor(() => {
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return ended ? true : undefined;
    });
    const snapshot = await facade.snapshot(session.id);
    // 审批被自动拒：无挂起审批行（hard-reject 在链外、无审计）；回合照常收尾
    expect(snapshot.rows.some((r) => r.kind === "approval" && r.status === "pending")).toBe(false);
    expect(snapshot.state.busy).toBe(false);
  });

  it("autoRejectInteraction 对提问返回 cancelled：工具收 Error、回合照常收尾（R184）", async () => {
    const { mockLlm } = await import("@henira/llm-mock");
    const { dataDir, globalDir } = await tempDirs();
    const mock = mockLlm([
      [
        mockToolCall(
          "q1",
          "ask_user",
          JSON.stringify({
            questions: [
              { id: "a", question: "继续？", options: [{ label: "是" }, { label: "否" }] },
            ],
          }),
        ),
        mockFinish("tool-calls"),
      ],
      [
        mockText("取消后的回应"),
        mockUsage({ inputTokens: 1, outputTokens: 1 }),
        mockFinish("stop"),
      ],
    ]);
    const facade = await createRuntime({
      dataDir,
      globalDir,
      llm: llmStub(mock.service),
      interaction: autoRejectInteraction(),
    });
    cleanups.push(async () => {
      await facade.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    });
    const sink: ServerFrame[] = [];
    const session = await facade.createSession();
    void (async () => {
      try {
        for await (const frame of facade.events()) sink.push(frame);
      } catch {
        // stop
      }
    })();
    await facade.prompt(session.id, "问我");
    await waitFor(() => {
      const ended = framesOf(sink, session.id).some(
        (f) => f.kind === "delta" && f.delta.op === "state.updated" && f.delta.state.busy === false,
      );
      return ended ? true : undefined;
    });
    const snapshot = await facade.snapshot(session.id);
    expect(snapshot.rows.some((r) => r.kind === "question" && r.status === "pending")).toBe(false);
    const questionRow = snapshot.rows.find((r) => r.kind === "question");
    expect(questionRow).toMatchObject({ status: "settled", outcome: "cancelled" });
    const toolRow = snapshot.rows.find((r) => r.kind === "tool" && r.name === "ask_user");
    expect(toolRow).toMatchObject({ status: "error" });
    expect(snapshot.state.busy).toBe(false);
  });
});

describe.each(forms.map((f) => [f.name, f] as const))(
  "MCP 读者（D-064）双形态：%s",
  (_name, form) => {
    it("放行卡 → executeResource 全链（D-111：回合开头主动挂卡 + settleApproval 放行）；未确认/越权拒绝", async () => {
      const handle = await form.make([
        [
          mockToolCall("c1", "plugin_manager", '{"action":"confirm","id":"echo-mcp"}'),
          mockUsage({ inputTokens: 1, outputTokens: 1 }),
          mockFinish("tool-calls"),
        ],
        [mockText("放好了"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      ]);
      const { facade, dataDir } = handle;
      const sink: ServerFrame[] = [];
      void (async () => {
        try {
          for await (const frame of facade.events()) sink.push(frame);
        } catch {
          // stop
        }
      })();
      // 写一个带 mcp 槽的纯内容包（stdio echo 桩——手写 JSON-RPC，零 SDK）
      const v = path.join(dataDir, "plugins", "echo-mcp");
      await fs.mkdir(path.join(v, "mcp"), { recursive: true });
      await fs.writeFile(
        path.join(v, "stub.js"),
        `let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  let idx;
  while ((idx = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (line === "") continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "e", version: "1" } } }) + "\\n");
    } else if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] } }) + "\\n");
    } else if (msg.method === "tools/call") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ echo: msg.params.arguments?.text ?? null }) }] } }) + "\\n");
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`,
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "package.json"),
        JSON.stringify({ name: "echo-mcp", version: "1.0.0" }),
        "utf8",
      );
      await fs.writeFile(
        path.join(v, "mcp", "echo.json"),
        JSON.stringify({ command: process.execPath, args: [path.join(v, "stub.js")] }),
        "utf8",
      );

      // 未确认：清单可见待确认态；executeResource 拒绝（未确认 = 不连接）
      const snapshot = await facade.listPlugins();
      const row = snapshot.plugins.find((p) => p.id === "echo-mcp");
      expect(row?.mcp?.[0]?.confirmed).toBe(false);
      const session = await facade.createSession({ cwd: dataDir });
      await expect(
        facade.executeResource(session.id, "echo-mcp", "henira-data://echo-mcp/echo/echo"),
      ).rejects.toThrow();

      // D-111：确认入口 = 对话放行卡——用户说一声 → 模型调 confirm → 工具内挂卡 →
      // settleApproval 放行 → 写 mcp 指纹；新会话连接（异步 waitFor 轮询）
      await facade.prompt(session.id, "把 echo-mcp 启用");
      const releaseRow = await waitFor(() => {
        for (const f of framesOf(sink, session.id)) {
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
      expect(releaseRow.status).toBe("pending");
      expect(await facade.settleApproval(session.id, releaseRow.requestId, "allowed-once")).toBe(
        true,
      );
      const confirmed = await waitFor(async () => {
        const snap = await facade.listPlugins();
        const row = snap.plugins.find((p) => p.id === "echo-mcp");
        return row?.mcp?.[0]?.confirmed === true ? row : undefined;
      });
      expect(confirmed.mcp?.[0]?.confirmed).toBe(true);
      const session2 = await facade.createSession({ cwd: dataDir });
      const address = `henira-data://echo-mcp/echo/echo?args=${encodeURIComponent(
        JSON.stringify({ text: "pong" }),
      )}`;
      const reply = await waitFor(async () => {
        try {
          const r = await facade.executeResource(session2.id, "echo-mcp", address);
          return r.ok ? r : undefined;
        } catch {
          return undefined; // 连接未就绪——继续轮询
        }
      });
      expect(JSON.parse(reply.text ?? "{}")).toEqual({ echo: "pong" });
      // 所有权闸（双形态同语义）：调用方 pluginId ≠ 地址 pluginId → 拒
      await expect(facade.executeResource(session2.id, "other-pack", address)).rejects.toThrow();
      // 停用 plugin-mcp → 新会话不装配（D-064 开关真生效，双形态同语义）
      await facade.setPluginEnabled("plugin-mcp", false);
      const session3 = await facade.createSession({ cwd: dataDir });
      await expect(facade.executeResource(session3.id, "echo-mcp", address)).rejects.toThrow();
    });
  },
);

describe.each(forms.map((f) => [f.name, f] as const))(
  "能力件一致（D-065 批 B）：%s",
  (_name, form) => {
    const U1 = { inputTokens: 1, outputTokens: 1 };
    const asTool = (r: Row): r is ToolRow => r.kind === "tool";
    it("官方清单含 6 新件；read 工具经 mock 回合真执行（行模型可见，isError false）", async () => {
      const { facade, dataDir } = await form.make([
        [
          mockToolCall("c1", "read", '{"file_path":"note.txt"}'),
          mockUsage(U1),
          mockFinish("tool-calls"),
        ],
        [mockText("read 完成"), mockUsage(U1), mockFinish("stop")],
      ]);
      await fs.writeFile(path.join(dataDir, "note.txt"), "alpha\nbeta\n", "utf8");

      const ids = (await facade.listPlugins()).plugins.map((p) => p.id);
      for (const id of [
        "plugin-fs",
        "plugin-fs-tools",
        "plugin-fs-search",
        "plugin-shell",
        "plugin-shell-tools",
        "plugin-breaker",
      ]) {
        expect(ids).toContain(id);
      }

      const session = await facade.createSession({ cwd: dataDir });
      const receipt = await facade.prompt(session.id, "读一下");
      expect(receipt.queued).toBe(false);
      const toolRow = await waitFor(async () => {
        const rows = await facade.sessionRows(session.id, {});
        const hit = rows.rows.find((r): r is ToolRow => asTool(r) && r.name === "read");
        return hit !== undefined && hit.status === "done" ? hit : undefined;
      });
      expect(toolRow.output?.isError).toBe(false);
      expect(toolRow.output?.content).toContain("1\talpha");
    });

    it("readWorkspaceFile（R190）：双形态同形——相对路径/二进制/截断/围栏/404", async () => {
      const { facade, dataDir } = await form.make([]);
      await fs.writeFile(path.join(dataDir, "note.txt"), "alpha\nbeta\n", "utf8");
      await fs.writeFile(path.join(dataDir, "blob.bin"), Buffer.from([0, 1, 2, 3]));
      await fs.writeFile(
        path.join(dataDir, "big.txt"),
        "a".repeat(WORKSPACE_FILE_MAX_BYTES + 16),
        "utf8",
      );
      await fs.writeFile(path.join(dataDir, "big.bin"), Buffer.alloc(WORKSPACE_FILE_MAX_BYTES + 1));
      const session = await facade.createSession({ cwd: dataDir });
      const text = await facade.readWorkspaceFile(session.id, "note.txt");
      expect(text).toMatchObject({
        encoding: "utf8",
        content: "alpha\nbeta\n",
        size: Buffer.byteLength("alpha\nbeta\n"),
      });
      expect(text.path).toBe(path.join(dataDir, "note.txt"));
      const binary = await facade.readWorkspaceFile(session.id, "blob.bin");
      expect(binary.encoding).toBe("base64");
      expect([...Buffer.from(binary.content, "base64")]).toEqual([0, 1, 2, 3]);
      // R191：双形态截断/二进制超限同形（上限只管输出，前端仍拿 size + truncated）
      const big = await facade.readWorkspaceFile(session.id, "big.txt");
      expect(big.truncated).toBe(true);
      expect(big.content.length).toBe(WORKSPACE_FILE_MAX_BYTES);
      expect(big.size).toBe(WORKSPACE_FILE_MAX_BYTES + 16);
      await expect(facade.readWorkspaceFile(session.id, "big.bin")).rejects.toThrow();
      await expect(facade.readWorkspaceFile(session.id, "../escape.txt")).rejects.toThrow();
      await expect(facade.readWorkspaceFile(session.id, "missing.txt")).rejects.toThrow();
    });

    it("停用 fs 服务 → fs 工具不注册、shell 照常（能力服务装载强制，双形态）", async () => {
      const { facade, dataDir } = await form.make([
        [
          mockToolCall("c1", "bash", '{"command":"node -e \\"console.log(41+1)\\""}'),
          mockUsage(U1),
          mockFinish("tool-calls"),
        ],
        [mockText("bash 完成"), mockUsage(U1), mockFinish("stop")],
      ]);
      await facade.setPluginEnabled("plugin-fs", false);
      const after = (await facade.listPlugins()).plugins.find((p) => p.id === "plugin-fs");
      expect(after?.enabled).toBe(false);

      const session = await facade.createSession({ cwd: dataDir });
      const sink: ServerFrame[] = [];
      void (async () => {
        try {
          for await (const frame of facade.events()) sink.push(frame);
        } catch {
          // stop
        }
      })();
      await facade.prompt(session.id, "跑个命令");
      // bash 非只读 → 审批卡（fail-closed 默认）；收答放行
      const requestRow = await waitFor(() => {
        for (const f of framesOf(sink, session.id)) {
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
      expect(await facade.settleApproval(session.id, requestRow.requestId, "allowed-once")).toBe(
        true,
      );

      const done = await waitFor(async () => {
        const page = await facade.sessionRows(session.id, {});
        const hit = page.rows.find((r): r is ToolRow => asTool(r) && r.name === "bash");
        return hit?.status === "done" ? hit : undefined;
      }, 15_000);
      // fs 工具全体缺席的正面证据：bash 照常执行成功（系统照跑）
      expect(done.output?.isError).toBe(false);
      expect(done.output?.content).toContain("42");
    });
  },
);

// ── 排队卡全链（E1）：queue 上投影态——双形态同语义 ─────────────────────────────
describe.each(forms.map((f) => [f.name, f] as const))("排队卡（E1）双形态：%s", (_name, form) => {
  // 30s 裕量：client 形态走真 SSE + 磁盘落账（同 sessionRows 先例）
  it("忙时 prompt 入队 → snapshot.state.queue 可见 → steer 直插带徽章字段 → removeQueueEntry 摘除（不存在 false）→ 冲刷清空", {
    timeout: 30_000,
  }, async () => {
    const slow = async function* () {
      await new Promise((r) => setTimeout(r, 150));
      yield mockText("慢回合");
      yield mockUsage({ inputTokens: 1, outputTokens: 1 });
      yield mockFinish("stop");
    };
    const { facade } = await form.make([
      slow,
      [mockText("冲刷回合"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [mockText("冲刷二"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "第一问");
    // 等 busy=true（确定性信号：listSessions busy 位）
    await waitFor(async () => {
      const hit = (await facade.listSessions()).find((s) => s.id === session.id);
      return hit?.busy === true ? true : undefined;
    });
    const receipt = await facade.prompt(session.id, "排队的话");
    expect(receipt.queued).toBe(true);
    expect(receipt.id).not.toBeNull();
    const entryId = receipt.id as string;
    // 快照携带队列（投影态并线）
    const snap = await facade.snapshot(session.id);
    expect(snap.state.queue?.some((e) => e.id === entryId)).toBe(true);
    // steer:true 直插入队
    const steerReceipt = await facade.prompt(session.id, "直插的话", { steer: true });
    expect(steerReceipt.queued).toBe(true);
    const snapSteer = await facade.snapshot(session.id);
    expect(snapSteer.state.queue?.find((e) => e.id === steerReceipt.id)?.steer).toBe(true);
    // 删除：存在 true / 不存在 false；摘除后快照不可见
    expect(await facade.removeQueueEntry(session.id, entryId)).toBe(true);
    expect(await facade.removeQueueEntry(session.id, "q-none")).toBe(false);
    const snapAfter = await facade.snapshot(session.id);
    expect(snapAfter.state.queue?.some((e) => e.id === entryId)).toBe(false);
    // 冲刷收尾：busy=false 且 queue 空
    await waitFor(async () => {
      const end = await facade.snapshot(session.id);
      return end.state.busy === false && (end.state.queue ?? []).length === 0 ? true : undefined;
    }, 15_000);
  });

  it("中断×队列双形态：interrupt → snapshot.state.queuePaused 且条目留守 → resumeQueue 恢复 → 条目正常回复", {
    timeout: 30_000,
  }, async () => {
    const { facade } = await form.make([
      "hang", // 首回合挂住 → interrupt
      [mockText("冻结回复"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "第一问");
    await waitFor(async () => {
      const hit = (await facade.listSessions()).find((s) => s.id === session.id);
      return hit?.busy === true ? true : undefined;
    });
    await facade.prompt(session.id, "冻结的话");
    await facade.interrupt(session.id);
    // 冻结态：busy=false + queuePaused=true + 条目留守（两形态同投影）
    await waitFor(async () => {
      const snap = await facade.snapshot(session.id);
      return snap.state.busy === false && snap.state.queuePaused === true ? true : undefined;
    });
    const frozen = await facade.snapshot(session.id);
    expect(frozen.state.queue?.some((e) => e.text === "冻结的话")).toBe(true);
    // resume：等回复行落账（不能等「队列空+busy=false」——resume 的 drainNext 广播
    // 先于新回合 turn/start，中间态会提前放行）
    expect(await facade.resumeQueue(session.id)).toBe(true);
    await waitFor(async () => {
      const snap = await facade.snapshot(session.id);
      return snap.rows.some((r) => r.kind === "assistant" && r.text === "冻结回复") &&
        snap.state.busy === false
        ? true
        : undefined;
    }, 15_000);
  });

  it("立即发送抢占双形态：promote 中间条目 → 当前回合中断 + 该条先回复 + 首条留守续冲", {
    timeout: 30_000,
  }, async () => {
    const { facade } = await form.make([
      "hang", // 首回合挂住 → 被 promote 打断
      [mockText("被提升回复"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
      [mockText("留守回复"), mockUsage({ inputTokens: 1, outputTokens: 1 }), mockFinish("stop")],
    ]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "第一问");
    await waitFor(async () => {
      const hit = (await facade.listSessions()).find((s) => s.id === session.id);
      return hit?.busy === true ? true : undefined;
    });
    const kept = await facade.prompt(session.id, "留守条目");
    const promoted = await facade.prompt(session.id, "被提升条目");
    expect(await facade.promoteQueueEntry(session.id, promoted.id as string)).toBe(true);
    expect(await facade.promoteQueueEntry(session.id, "q-none")).toBe(false);
    // 完成判据 = 两条回复在场 **且** busy 翻 false（同一等待窗——行先到、turn/end 晚到时
    // busy 断言会伪红：慢机负载下实测，审查批 R164 续加固）
    await waitFor(async () => {
      const snap = await facade.snapshot(session.id);
      const texts = snap.rows.filter((r) => r.kind === "assistant").map((r) => r.text);
      return texts.includes("被提升回复") && texts.includes("留守回复") && snap.state.busy === false
        ? true
        : undefined;
    }, 15_000);
    const done = await facade.snapshot(session.id);
    const userTexts = done.rows.filter((r) => r.kind === "user").map((r) => r.text);
    expect(userTexts).toEqual(["第一问", "被提升条目", "留守条目"]); // 插队实锤
    expect(done.state.queue ?? []).toHaveLength(0);
    expect(done.state.busy).toBe(false);
    void kept;
  });

  it("subagent 双形态（批 2）：派发→列表 usage→子快照/翻页→sendSubagentMessage 续聊", async () => {
    const isChild = (req: LlmRequest): boolean =>
      req.messages.some(
        (message) =>
          message.role === "system" &&
          message.content.includes("You are a subagent spawned by another session"),
      );
    const lastUser = (req: LlmRequest): string => {
      for (let i = req.messages.length - 1; i >= 0; i -= 1) {
        const message = req.messages[i];
        if (message?.role === "user") {
          return typeof message.content === "string" ? message.content : "";
        }
      }
      return "";
    };
    const hasToolResult = (req: LlmRequest): boolean =>
      req.messages.some((message) => message.role === "tool");
    const route = (req: LlmRequest): readonly StreamEvent[] => {
      if (isChild(req)) {
        if (lastUser(req).includes("Deploy to staging")) {
          return [
            mockText("deploy pong"),
            mockUsage({ inputTokens: 5, outputTokens: 1 }),
            mockFinish(),
          ];
        }
        return [
          mockText("child done"),
          mockUsage({ inputTokens: 5, outputTokens: 1 }),
          mockFinish(),
        ];
      }
      if (lastUser(req).includes("Background subagent")) {
        return [mockText("acknowledged"), mockFinish()];
      }
      if (!hasToolResult(req)) {
        return [
          mockToolCall(
            "call-1",
            "subagent",
            JSON.stringify({ description: "probe", prompt: "do the work" }),
          ),
          mockFinish("tool-calls"),
        ];
      }
      return [mockText("dispatched"), mockFinish()];
    };
    const { facade, mockRequests } = await form.make([route as MockEntry]);
    const session = await facade.createSession();
    await facade.prompt(session.id, "go");

    const first = await waitFor(async () => {
      const list = await facade.listSubagents(session.id);
      return list.agents[0]?.status === "completed" ? list : undefined;
    }, 15_000);
    expect(first.agents[0]?.name).toBe("agent-1");
    expect(first.usage).toMatchObject({ inputTokens: 5 });
    const runId = first.agents[0]?.childSessionId as string;

    const childSnap = await facade.readSubagentSnapshot(session.id, runId);
    expect(childSnap.rows.some((row) => row.kind === "assistant")).toBe(true);
    const page = await facade.subagentRows(session.id, runId);
    expect(Array.isArray(page.rows)).toBe(true);

    // 已结算续聊 → 子账本开新一轮；usage 累计到 10。
    // modelText 随续聊透传（interfaces #35 命令面同链）：子账本 user 行 content = 原文
    //（展示行），模型面吃合成文——子 mock LLM 末条 user 文本的断言在结算等待之后
    const receipt = await facade.sendSubagentMessage(session.id, runId, "/deploy staging", {
      modelText: "Deploy to staging.",
    });
    expect(receipt.ok).toBe(true);
    const second = await waitFor(async () => {
      const list = await facade.listSubagents(session.id);
      return list.usage?.inputTokens === 10 ? list : undefined;
    }, 15_000);
    expect(second.agents[0]?.status).toBe("completed");
    expect(second.agents[0]?.usage).toMatchObject({ inputTokens: 5 });
    // 模型面合成文实锚：子 mock LLM 末条 user 文本 = 合成文（derive 组装优先 modelText），
    // 不是原文 "/deploy staging"。双形态共用本用例——runtime / client 两条都锁
    const childRequests = mockRequests().filter((r) => isChild(r as LlmRequest)) as LlmRequest[];
    const lastChild = childRequests[childRequests.length - 1];
    expect(lastChild === undefined ? undefined : lastUser(lastChild)).toBe("Deploy to staging.");
    expect(await facade.interruptSubagent(session.id, runId)).toEqual({ ok: true }); // 已结算 no-op
  }, 30_000);
});

describe.each(forms.map((f) => [f.name, f] as const))(
  "命令面双形态（commands.md §4 / D-102）：%s",
  (_name, form) => {
    it("commands 含 builtin /plugin（runtime P1-1 修复锁：builtinDefinition 曾缺 plugin-commands case 致命令面恒空）+ 用户级包命令 expand 命中", async () => {
      const { facade, dataDir } = await form.make([]);
      // 用户级包命令（造数据同 composer-surface.e2e：demo 包 + deploy.md）——先落盘再建
      // 会话：命令读者装配期扫描恰一次（commands plugin start() ensureScan），会后写不入表
      const cmdDir = path.join(dataDir, "plugins", "demo", "commands");
      await fs.mkdir(cmdDir, { recursive: true });
      await fs.writeFile(
        path.join(dataDir, "plugins", "demo", "package.json"),
        JSON.stringify({
          name: "demo",
          version: "1.0.0",
          description: "demo commands",
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(cmdDir, "deploy.md"),
        '---\ndescription: deploy the demo service\nargument-hint: "[env]"\n---\n\nDeploy the demo service to $ARGUMENTS.\n',
        "utf8",
      );
      const session = await facade.createSession();
      const names = (await facade.commands(session.id)).commands.map((c) => c.name);
      expect(names).toContain("plugin"); // builtin（action）恒在——P1-1 修复的核心读数
      expect(names).toContain("deploy"); // 用户级包命令被发现
      const expanded = await facade.expandCommand(session.id, "deploy", "staging");
      expect(expanded.text).toBe("Deploy the demo service to staging.");
    });
  },
);

describe("client 独有：HttpError 带 status（R175 settle 分型——404 当已解决的判别依据）", () => {
  it("非 2xx 抛 HttpError（message 形状照旧 + status 结构化暴露）", async () => {
    const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
      void url;
      if ((init?.method ?? "GET") === "POST") {
        return new Response(JSON.stringify({ error: "approval not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: "s-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const facade = createClient({ baseUrl: "http://127.0.0.1:0", fetch: fakeFetch });
    const err = await facade
      .settleApproval("s-1", "r-1", "allowed-once")
      .then(() => undefined)
      .catch((e: unknown) => e);
    expect(err).toBeDefined();
    expect((err as Error).name).toBe("HttpError");
    expect((err as Error & { status?: number }).status).toBe(404);
    expect((err as Error).message).toContain("404");
  });
});
