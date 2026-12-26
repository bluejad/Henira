// @vitest-environment jsdom
// 官方件测试（jsdom）：locale 取字 / 交互回调 / 哑渲染。件纯呈现——数据经承重缝注入。

import type {
  ApprovalRow,
  AssistantRow,
  GoalActionResult,
  GoalBanner,
  GoalState,
  QuestionRow,
  QueuedPrompt,
  Row,
  ServerFrame,
  SessionState,
  SessionSummary,
  SubagentRow,
  ToolRow,
} from "@henira/protocol";
import { QUESTION_CUSTOM_MAX } from "@henira/protocol";
import { attachmentIdOf, looksBinary } from "@henira/ui-attachment";
import {
  approvalTakeover,
  Composer,
  ComposerDock,
  ModelSeat,
  ModelSelect,
  PermissionRuleLine,
  QueueDock,
  QueuePanel,
  questionTakeover,
  useCommandFace,
} from "@henira/ui-composer";
import {
  AskUserCard,
  CompactionView,
  Conversation,
  McpCard,
  PreviewBody,
  ReadCard,
  ReasoningView,
  SubagentCardView,
  SubagentDispatchCard,
  SubagentSessionView,
  SubagentsPanelView,
  WebFetchCard,
  WebSearchCard,
} from "@henira/ui-conversation";
import type {
  ComposerApi,
  HeniraClientLike,
  PreviewApi,
  PreviewViewArgs,
  RowStoreLike,
  SlotPart,
  WebPart,
  WebPartContext,
  WebSlotName,
} from "@henira/ui-foundation";
import { defineChainEntry, HeniraSelect, zh } from "@henira/ui-foundation";
import { SettingsModal } from "@henira/ui-settings";
import { LayoutFrame, RightPanel } from "@henira/ui-shell";
import { SessionList } from "@henira/ui-sidebar";
import {
  act,
  cleanup,
  fireEvent,
  render,
  type Screen,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPreviewViews, defaultToolViews, webUiModule } from "./module.js";

const t = (key: string): string => {
  const value = (zh as Record<string, string>)[key];
  if (value === undefined) throw new Error(`missing locale key: ${key}`); // fail-loud（D-050）
  return value;
};

/** R182 chain 通用性测试件（模块级：组件不随 render 重建） */
function DemoTakeover({
  matched,
}: {
  ctx: WebPartContext;
  matched: { key: string; label: string };
  owner: unknown;
}) {
  return <div data-testid="demo-takeover">{matched.label}</div>;
}

/** R183 左席探针：经 ComposerApi 写草稿 + 聚焦（座位件不私存状态） */
function LeftSeatProbe(props: WebPartContext) {
  const api = props.composer;
  return (
    <button
      type="button"
      onClick={() => {
        api?.setDraft("左席插入");
        api?.focus();
      }}
    >
      左席
    </button>
  );
}

/** R183 右席探针：读 busy、经 API 发送 */
function RightSeatProbe(props: WebPartContext) {
  const api = props.composer;
  return (
    <button type="button" onClick={() => api?.submit("右席发送")}>
      {api?.busy === true ? "忙" : "闲"}
    </button>
  );
}

/** R183 模型席顶替件：显示绑定、点击写绑定（same ComposerApi） */
function ModelSeatProbe(props: WebPartContext) {
  const api = props.composer;
  return (
    <button type="button" onClick={() => api?.setModel("probe/model")}>
      {api?.model === "" ? "empty" : api?.model}
    </button>
  );
}

/** R183 dock 条目探针：读审批面 + 乐观摘卡回调 */
function DockProbe(props: WebPartContext) {
  const api = props.composer;
  const pending = api?.pendingApproval;
  return (
    <div>
      <span data-testid="dock-probe-state">{pending === undefined ? "none" : "pending"}</span>
      <button
        type="button"
        onClick={() => {
          if (api !== undefined && pending !== undefined) api.onApprovalDecided(pending.requestId);
        }}
      >
        dock决定
      </button>
    </div>
  );
}

/** 审查 P3-2 探针：dock 里的 textarea 不得抢走接管结束后的回焦 */
function DockAreaProbe() {
  return <textarea aria-label="dock-area" />;
}

function fixtureCtx(overrides?: Partial<WebPartContext>): WebPartContext {
  const client: HeniraClientLike = {
    createSession: async () => ({ id: "s-1", cwd: "C:\\demo", updatedAt: 0, busy: false }),
    listSessions: async () => [
      { id: "s-1", cwd: "C:\\demo", updatedAt: 1, busy: true },
      { id: "s-2", cwd: "C:\\other", updatedAt: 2, busy: false },
    ],
    prompt: async () => ({ queued: false, id: null }),
    steer: async () => true,
    promoteQueueEntry: async () => true,
    removeQueueEntry: async () => true,
    resumeQueue: async () => true,
    interrupt: async () => {},
    settleApproval: async () => true,
    settleQuestion: async () => true,
    events: async function* () {
      yield {} as ServerFrame;
    },
    listUiAssets: async () => ({ locales: [], themes: [] }),
  };
  const rows: Row[] = [];
  const store: RowStoreLike = {
    getSession: () => ({ rows, state: { busy: false } }),
    subscribe: () => () => {},
  };
  return {
    client,
    sessionId: "s-1",
    selectSession: vi.fn(),
    t,
    theme: "light",
    store,
    slots: new Map<string, readonly SlotPart[]>(),
    chains: new Map(),
    host: {
      sendPrompt: async () => ({ messageId: null, sessionId: "s-1" }),
      subscribe: () => () => {},
      onTurnFinished: () => () => {},
      prefill: () => {},
      renderMarkdown: (text) => text,
      getSession: () => ({ sessionId: "s-1", cwd: "C:\\demo" }),
      openInExplorer: async () => false,
      openPlugin: () => {},
      getInitialView: () => undefined,
      listDir: async () => [],
      listSessionsByCwd: async () => [],
      useResource: () => ({ status: "failed", error: "M4" }),
      listPlugins: async () => [],
    },
    ...overrides,
  };
}

/** R190 预览缝探针（模块级：组件不随 render 重建；captured 记录最近一次 args） */
const capturedPreview: { args?: PreviewViewArgs } = {};
function previewSeamArgs(): PreviewViewArgs | undefined {
  return capturedPreview.args;
}
function PreviewSeamProbe(args: PreviewViewArgs) {
  capturedPreview.args = args;
  return (
    <div data-testid="seam">
      {args.ext}:{args.target.path}:{args.row?.name}
    </div>
  );
}
function PreviewCrashProbe(): never {
  throw new Error("intentional preview crash");
}

afterEach(cleanup);

/** R182/R183：输入座位组合（bar + 四席官方默认件 + 审批条目）——Composer 单件已不含接管，
 *  草稿/模型状态在 ComposerDock 运行时；单件测试一律经整座渲染。 */
function dockCtx(overrides?: Partial<WebPartContext>): WebPartContext {
  const base = fixtureCtx(overrides);
  return {
    ...base,
    slots: new Map<string, readonly SlotPart[]>([
      ...base.slots,
      ["composer.bar", [Composer]],
      ["composer.model", [ModelSeat]],
      ["composer.dock", [QueueDock]],
    ]),
    chains: new Map([["composer.takeover", [questionTakeover, approvalTakeover]]]),
  };
}

/** 输入座位整座树（rerender 用：同构造两帧，只换 ctx） */
function composerTree(ctx: WebPartContext) {
  return (
    <ComposerDock
      {...ctx}
      slots={
        new Map<string, readonly SlotPart[]>([
          ...ctx.slots,
          ["composer.bar", [Composer]],
          ["composer.model", [ModelSeat]],
          ["composer.dock", [QueueDock]],
        ])
      }
    />
  );
}

/** 整座渲染（保留调用方 spy 的 ctx 对象）：<Composer/> 不再接受单独装配 */
function renderComposer(ctx: WebPartContext) {
  return render(composerTree(ctx));
}

/** 输入面定位（§3 条 9 contenteditable 批）：data-testid 锚点（e2e 同名同锚） */
function composerAreaOf(container: HTMLElement | Screen): HTMLElement {
  const el =
    container instanceof HTMLElement
      ? container.querySelector("[data-testid='composer-input']")
      : container.getByTestId("composer-input");
  if (el === null) throw new Error("composer input not found");
  return el as HTMLElement;
}

/** 打字模拟（contenteditable）：直写文本 + input 事件——handleInput 回灌草稿/光标，
 *  React act 提交后装饰 effect 落 token span。jsdom 无 execCommand/选区，装饰与插入走回落路径 */
async function typeComposer(area: HTMLElement, value: string): Promise<void> {
  area.textContent = value;
  fireEvent.input(area);
}

/** R176：可控帧流宿主——fixtureCtx 的 host.subscribe 换成可推帧的发射器 */
function signalFixture(overrides?: Partial<WebPartContext>): {
  ctx: WebPartContext;
  emit: (frame: ServerFrame) => void;
} {
  const listeners = new Set<(frame: ServerFrame) => void>();
  const base = fixtureCtx(overrides);
  const ctx: WebPartContext = {
    ...base,
    host: {
      ...base.host,
      subscribe: (_filter: { sessionId?: string }, cb: (frame: ServerFrame) => void) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
    },
  };
  return {
    ctx,
    emit: (frame) => {
      for (const cb of [...listeners]) cb(frame);
    },
  };
}

describe("ApprovalCard·composer dock 集成（拆包批 2：卡交互随 ui-approval 包；跨域组合留壳）", () => {
  const pendingRow = {
    kind: "approval",
    rowId: "p:r-1",
    turn: "t-1",
    step: 1,
    requestId: "r-1",
    toolName: "demo-write",
    status: "pending",
  } as ApprovalRow;

  it("pending 审批接管 composer dock（R182 chain）：输入栏让位（隐藏但挂载），Enter 不发送", () => {
    const approvalRows: Row[] = [pendingRow];
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows: approvalRows, state: { busy: false } }),
        subscribe: () => () => {},
      },
    });
    const prompt = vi.spyOn(ctx.client, "prompt");
    const { container } = render(<ComposerDock {...ctx} />);
    expect(screen.getByRole("dialog", { name: t("approval.title") })).toBeDefined();
    // 输入栏仍在 DOM（草稿/DOM 态不丢），但被 display:none 藏起
    const barSlot = container.querySelector(".henira-composer-bar-slot") as HTMLElement;
    expect(barSlot.style.display).toBe("none");
    fireEvent.keyDown(composerAreaOf(container), { key: "Enter" });
    expect(prompt).not.toHaveBeenCalled();
  });

  it("点击即退场（R171）：点允许卡立即离场不等回传；settle 失败回滚可重试", async () => {
    const approvalRows: Row[] = [pendingRow];
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows: approvalRows, state: { busy: false } }),
        subscribe: () => () => {},
      },
    });
    const settle = vi.spyOn(ctx.client, "settleApproval").mockRejectedValueOnce(new Error("net"));
    render(<ComposerDock {...ctx} />);
    expect(screen.getByRole("dialog", { name: t("approval.title") })).toBeDefined();
    fireEvent.click(screen.getByText(t("approval.allow")));
    // 点击瞬间卡已离场（乐观移除——不等 SSE settled）
    expect(screen.queryByRole("dialog", { name: t("approval.title") })).toBeNull();
    // settle 失败 → 回滚：卡回 dock 可重试
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: t("approval.title") })).toBeDefined(),
    );
    expect(settle).toHaveBeenCalledTimes(1);
    // 重试成功 → 再度离场
    settle.mockResolvedValueOnce(undefined as never);
    fireEvent.click(screen.getByText(t("approval.allow")));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: t("approval.title") })).toBeNull(),
    );
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("404 不回滚（R175）：审批对象已不存在（服务重启收口）——卡保持离场当已解决", async () => {
    const approvalRows: Row[] = [pendingRow];
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows: approvalRows, state: { busy: false } }),
        subscribe: () => () => {},
      },
    });
    // HttpError 形状（sdk client 非 2xx：message 照旧 + status 结构化）
    const notFound = Object.assign(new Error("POST /approvals → 404 approval not found"), {
      status: 404,
    });
    const settle = vi.spyOn(ctx.client, "settleApproval").mockRejectedValueOnce(notFound);
    render(<ComposerDock {...ctx} />);
    expect(screen.getByRole("dialog", { name: t("approval.title") })).toBeDefined();
    fireEvent.click(screen.getByText(t("approval.allow")));
    expect(screen.queryByRole("dialog", { name: t("approval.title") })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20)); // catch 链微任务排空
    // 404 → 不回滚：卡不复活（死卡复活再点再炸的循环不再存在）
    expect(screen.queryByRole("dialog", { name: t("approval.title") })).toBeNull();
    expect(settle).toHaveBeenCalledTimes(1);
  });
});

describe("行级挂载点（D-057）", () => {
  const toolRow: Row = {
    kind: "tool",
    rowId: "t:t-1:1:c1",
    rowSeq: 2,
    turn: "t-1",
    step: 1,
    callId: "c1",
    name: "read",
    status: "done",
    input: "{}",
    output: { content: "file body", isError: false, durationMs: 3 },
  };

  function ctxWithRows(rows: Row[], slots: Map<string, readonly SlotPart[]>): WebPartContext {
    const snapshot = { rows, state: { busy: false } }; // 引用稳定——useSyncExternalStore 语义
    return fixtureCtx({
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
      slots,
    });
  }

  it("keyed 槽 tool.call.view.<工具名> 顶替官方工具卡（ToolCallView 拿得到行）", () => {
    const slots = new Map<string, readonly SlotPart[]>([
      [
        "tool.call.view.read",
        [
          ({ row }: { ctx: WebPartContext; row: ToolRow }) =>
            `自定义工具卡:${row.name}:${row.status}:${row.output?.content ?? ""}`,
        ],
      ],
    ]);
    render(<Conversation {...ctxWithRows([toolRow], slots)} />);
    expect(screen.getByText("自定义工具卡:read:done:file body")).toBeDefined();
    expect(screen.queryByText("read")).toBeNull(); // 官方工具卡被顶替
  });

  it("官方默认读写卡可经 keyed 槽渲染（卸载即回落同一语义）", () => {
    const slots = new Map<string, readonly SlotPart[]>([["tool.call.view.read", [ReadCard]]]);
    render(<Conversation {...ctxWithRows([toolRow], slots)} />);
    expect(screen.getByText("已读取")).toBeDefined();
  });

  it("审批挂起时工具行动词换「等待审批」：callId 精确匹配、结算即回原词（P3①）", () => {
    const running: Row = {
      kind: "tool",
      rowId: "t:t-1:1:c-await",
      rowSeq: 2,
      turn: "t-1",
      step: 1,
      callId: "c-await",
      name: "read",
      status: "running",
      input: JSON.stringify({ file_path: "a.ts" }),
    };
    const approval: ApprovalRow = {
      kind: "approval",
      rowId: "p:r-await",
      rowSeq: 3,
      turn: "t-1",
      step: 1,
      requestId: "r-await",
      callId: "c-await",
      toolName: "read",
      status: "pending",
    };
    const slots = new Map<string, readonly SlotPart[]>([["tool.call.view.read", [ReadCard]]]);
    const view = render(<Conversation {...ctxWithRows([running, approval], slots)} />);
    expect(view.container.textContent).toContain("等待审批");
    expect(view.container.textContent).not.toContain("正在读取");
    // 结算（审批行不再 pending）→ 回原词
    view.rerender(
      <Conversation {...ctxWithRows([running, { ...approval, status: "settled" }], slots)} />,
    );
    expect(view.container.textContent).toContain("正在读取");
    expect(view.container.textContent).not.toContain("等待审批");
    // ApprovalRow.callId 缺失（>256KB args 丢弃路径）→ 不换词，保持现状
    const noCallId: ApprovalRow = { ...approval, callId: undefined };
    view.rerender(<Conversation {...ctxWithRows([running, noCallId], slots)} />);
    expect(view.container.textContent).toContain("正在读取");
  });

  it("MCP 工具路由（E5）：精确 wire 名无注册 → 查 tool.call.view.mcp 总缝渲染官方 MCP 卡", () => {
    const mcpRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:m1",
      rowSeq: 3,
      turn: "t-1",
      step: 1,
      callId: "m1",
      name: "mcp__office__read_doc",
      status: "done",
      input: "{}",
      output: {
        content: "doc body",
        isError: false,
        durationMs: 3,
        meta: { kind: "mcp", server: "office", tool: "read_doc" },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([["tool.call.view.mcp", [McpCard]]]);
    render(<Conversation {...ctxWithRows([mcpRow], slots)} />);
    // 类别词 MCP + server 弱信息 + 工具名 Title Case（wire 名只走 title）
    expect(screen.getByText("MCP")).toBeDefined();
    expect(screen.getByText("Read Doc")).toBeDefined();
    expect(screen.getByText("office")).toBeDefined();
    expect(screen.queryByText("read_doc")).toBeNull();
  });

  it("web_search 卡（D-096）：类别词 + 查询词 + provider 弱信息 + 条数徽章", () => {
    const searchRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:w1",
      rowSeq: 5,
      turn: "t-1",
      step: 1,
      callId: "w1",
      name: "web_search",
      status: "done",
      input: '{"query":"henira"}',
      output: {
        content: "[External content] …",
        isError: false,
        durationMs: 5,
        meta: {
          kind: "web_search",
          provider: "deepseek",
          query: "henira",
          results: [{ url: "https://a" }, { url: "https://b" }],
          truncated: false,
        },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.web_search", [WebSearchCard]],
    ]);
    render(<Conversation {...ctxWithRows([searchRow], slots)} />);
    expect(screen.getByText("已搜索网络")).toBeDefined();
    expect(screen.getByText("搜索 henira")).toBeDefined();
    expect(screen.getByText("经 deepseek")).toBeDefined();
    expect(screen.getByText("2 条结果")).toBeDefined();
  });

  it("web_search 卡（R224）：引擎出口截断（meta.truncated=false）也显示「已截断」", () => {
    const searchRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:w4",
      rowSeq: 8,
      turn: "t-1",
      step: 1,
      callId: "w4",
      name: "web_search",
      status: "done",
      input: '{"query":"henira"}',
      output: {
        content: "[truncated] output exceeds limit",
        isError: false,
        durationMs: 5,
        truncated: { path: "artifacts/w4.txt", preview: "[External content] …" },
        meta: {
          kind: "web_search",
          provider: "deepseek",
          query: "henira",
          results: [{ url: "https://a" }, { url: "https://b" }],
          truncated: false,
        },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.web_search", [WebSearchCard]],
    ]);
    render(<Conversation {...ctxWithRows([searchRow], slots)} />);
    expect(screen.getByText(/2\+ 条结果 · 已截断/)).toBeDefined();
  });

  it("web_fetch 卡（D-096）：URL 主行 + HTTP 状态弱信息 + 字符徽章与截断标", () => {
    const fetchRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:w2",
      rowSeq: 6,
      turn: "t-1",
      step: 1,
      callId: "w2",
      name: "web_fetch",
      status: "done",
      input: '{"url":"https://example.com/page"}',
      output: {
        content: "[External content] …",
        isError: false,
        durationMs: 5,
        meta: {
          kind: "web_fetch",
          url: "https://example.com/page",
          statusCode: 200,
          chars: 1234,
          truncated: true,
        },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.web_fetch", [WebFetchCard]],
    ]);
    render(<Conversation {...ctxWithRows([fetchRow], slots)} />);
    expect(screen.getByText("已抓取")).toBeDefined();
    expect(screen.getByText("https://example.com/page")).toBeDefined();
    expect(screen.getByText("HTTP 200")).toBeDefined();
    expect(screen.getByText(/1,234 字符 · 已截断/)).toBeDefined();
  });

  it("web_fetch 卡（R224）：引擎出口截断（meta.truncated=false）也显示「已截断」", () => {
    const fetchRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:w3",
      rowSeq: 7,
      turn: "t-1",
      step: 1,
      callId: "w3",
      name: "web_fetch",
      status: "done",
      input: '{"url":"https://example.com/big"}',
      output: {
        content: "[truncated] output exceeds limit",
        isError: false,
        durationMs: 5,
        truncated: { path: "artifacts/w3.txt", preview: "[External content] …" },
        meta: {
          kind: "web_fetch",
          url: "https://example.com/big",
          statusCode: 200,
          chars: 100_000,
          truncated: false,
        },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.web_fetch", [WebFetchCard]],
    ]);
    render(<Conversation {...ctxWithRows([fetchRow], slots)} />);
    expect(screen.getByText(/100,000 字符 · 已截断/)).toBeDefined();
  });

  it("web 卡展开（R219）：点行开来源列表——安全外链纪律 + snippet 纯文本 + 抓取详情", async () => {
    const searchRow: Row = {
      kind: "tool",
      rowId: "t:t-2:1:w1",
      rowSeq: 5,
      turn: "t-2",
      step: 1,
      callId: "w1",
      name: "web_search",
      status: "done",
      input: '{"query":"henira"}',
      output: {
        content: "[External content] …",
        isError: false,
        durationMs: 5,
        meta: {
          kind: "web_search",
          provider: "deepseek",
          query: "henira",
          results: [
            {
              url: "https://a.example/path",
              title: "Alpha 标题",
              snippet: "第一条摘要",
              publishedAt: "2 days ago",
            },
            { url: "javascript:alert(1)", title: "危险链接" },
            { url: "https://b.example" },
          ],
          truncated: true,
        },
      },
    };
    const fetchRow: Row = {
      kind: "tool",
      rowId: "t:t-2:1:w2",
      rowSeq: 6,
      turn: "t-2",
      step: 1,
      callId: "w2",
      name: "web_fetch",
      status: "done",
      input: '{"url":"https://example.com/page"}',
      output: {
        content: "[External content] …",
        isError: false,
        durationMs: 5,
        meta: {
          kind: "web_fetch",
          url: "https://example.com/page",
          statusCode: 200,
          chars: 10,
          truncated: true,
        },
      },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.web_search", [WebSearchCard]],
      ["tool.call.view.web_fetch", [WebFetchCard]],
    ]);
    const { container } = render(<Conversation {...ctxWithRows([searchRow, fetchRow], slots)} />);
    // R221：两行 web 已进过程组——先展开组头（统计句），子行才挂出
    fireEvent.click(
      screen.getByRole("button", {
        name: `${t("tools.groupWebSearch")} 1 ${t("tools.unitCalls")}，${t("tools.groupWebFetch")} 1 ${t("tools.unitPages")}`,
      }),
    );
    // 收起态不挂载展开体
    expect(container.querySelectorAll(".henira-web-result").length).toBe(0);
    const triggers = container.querySelectorAll(".henira-row-trigger");
    // 点搜索行展开：三条来源挂出
    fireEvent.click(triggers[0] as HTMLElement);
    await waitFor(() => expect(container.querySelectorAll(".henira-web-result").length).toBe(3));
    const links = [...container.querySelectorAll(".henira-web-result-link")];
    // 安全外链纪律：http(s) 才成锚（title 优先/域名兜底）；javascript: 降级纯文本
    expect(links[0]?.tagName).toBe("A");
    expect(links[0]?.getAttribute("href")).toBe("https://a.example/path");
    expect(links[0]?.textContent).toBe("Alpha 标题");
    expect(links[1]?.tagName).toBe("SPAN");
    expect(links[2]?.getAttribute("href")).toBe("https://b.example");
    expect(links[2]?.textContent).toBe("b.example");
    // snippet 纯文本 + 截断标
    expect(container.textContent).toContain("第一条摘要");
    expect(container.textContent).toContain("已截断");
    // 发布时间（R222：web-tools meta 补带 publishedAt 后日期行不再恒空）
    expect(container.textContent).toContain("2 days ago");
    // R221 挂线缩进：搜索体在竖线壳里（ZCode 样式基准；此前裸列表从行首起排「顶头」）
    expect(
      container.querySelector(".henira-web-results")?.closest(".henira-row-detail"),
    ).not.toBeNull();
    // 点抓取行展开：完整 URL 外链 + HTTP 状态
    fireEvent.click(triggers[1] as HTMLElement);
    await waitFor(() => expect(container.querySelector(".henira-web-fetch-body")).not.toBeNull());
    // R221 挂线缩进 + 完整 URL：链接文字 = 完整 URL（此前只有域名），截断词「内容已截断」
    expect(
      container.querySelector(".henira-web-fetch-body")?.closest(".henira-row-detail"),
    ).not.toBeNull();
    const fetchLink = container.querySelector(".henira-web-fetch-body a");
    expect(fetchLink?.getAttribute("href")).toBe("https://example.com/page");
    expect(fetchLink?.textContent).toBe("https://example.com/page");
    expect(container.textContent).toContain("内容已截断");
  });

  it("MCP 工具总缝也缺席 → ToolView 通用卡兜底（工具名人类化）", () => {
    const mcpRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:m2",
      rowSeq: 4,
      turn: "t-1",
      step: 1,
      callId: "m2",
      name: "mcp__fs__read_file",
      status: "done",
      input: "{}",
      output: { content: "body", isError: false, durationMs: 3 },
    };
    render(<Conversation {...ctxWithRows([mcpRow], new Map())} />);
    expect(screen.getByText("Fs Read File")).toBeDefined();
    expect(screen.queryByText("mcp__fs__read_file")).toBeNull();
  });

  it("MCP 总缝渲染槽内件本身（审查 F1 回归）：第三方顶替件生效，不是硬编码官方卡", () => {
    const mcpRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:m3",
      rowSeq: 5,
      turn: "t-1",
      step: 1,
      callId: "m3",
      name: "mcp__office__read_doc",
      status: "done",
      input: "{}",
      output: { content: "doc body", isError: false, durationMs: 3 },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.mcp", [() => "总缝顶替件甲"]],
    ]);
    render(<Conversation {...ctxWithRows([mcpRow], slots)} />);
    expect(screen.getByText("总缝顶替件甲")).toBeDefined();
    expect(screen.queryByText("read_doc")).toBeNull(); // 官方 McpCard 未被渲染
  });

  it("字面名 mcp 的工具不走总缝（保留键守卫，审查 F9）：顶替件与官方卡都不渲染", () => {
    const literalRow: Row = {
      kind: "tool",
      rowId: "t:t-1:1:m4",
      rowSeq: 6,
      turn: "t-1",
      step: 1,
      callId: "m4",
      name: "mcp",
      status: "done",
      input: "{}",
      output: { content: "body", isError: false, durationMs: 3 },
    };
    const slots = new Map<string, readonly SlotPart[]>([
      ["tool.call.view.mcp", [() => "总缝顶替件甲"]],
    ]);
    render(<Conversation {...ctxWithRows([literalRow], slots)} />);
    expect(screen.queryByText("总缝顶替件甲")).toBeNull();
    expect(screen.getByText("Mcp")).toBeDefined(); // ToolView 通用卡兜底渲染工具名人类化
  });

  it("turn.tail 追加位：行列表之后渲染全部件（官方无默认件）", () => {
    const slots = new Map<string, readonly SlotPart[]>([
      ["turn.tail", [() => "回合尾追加块甲", () => "回合尾追加块乙"]],
    ]);
    const { container } = render(<Conversation {...ctxWithRows([], slots)} />);
    // 件可返回裸字符串（纯呈现函数）——按容器文本断言
    expect(container.textContent).toContain("回合尾追加块甲");
    expect(container.textContent).toContain("回合尾追加块乙");
  });

  it("conversation.images 槽（D-108 消费搬家）：用户行图片附件经槽件渲染、assistant 行不再消费", () => {
    const slots = new Map<string, readonly SlotPart[]>([
      [
        "conversation.images",
        [
          ({ attachments }: { attachments: { path: string }[] }) =>
            `画廊位:${attachments.length}:${attachments[0]?.path ?? ""}`,
        ],
      ],
    ]);
    const userRow: Row = {
      kind: "user",
      rowId: "u:t-1:0",
      rowSeq: 1,
      turn: "t-1",
      text: "看图",
      source: "send",
      attachments: [{ path: "attachments/att-1/pic.png", name: "pic.png", mime: "image/png" }],
    };
    const assistantRow: Row = {
      kind: "assistant",
      rowId: "a:t-1:1",
      rowSeq: 3,
      turn: "t-1",
      step: 1,
      text: "看图",
      streaming: false,
    };
    render(<Conversation {...ctxWithRows([userRow, assistantRow], slots)} />);
    expect(screen.getByText("画廊位:1:attachments/att-1/pic.png")).toBeDefined();
  });

  it("usage 不上屏：token 数不进对话区（数据仍留在行上）", () => {
    const row: Row = {
      kind: "assistant",
      rowId: "a:t-1:1",
      rowSeq: 3,
      turn: "t-1",
      step: 1,
      text: "答",
      streaming: false,
      usage: { inputTokens: 12, outputTokens: 4 },
    };
    const { container } = render(<Conversation {...ctxWithRows([row], new Map())} />);
    expect(container.textContent).not.toContain("↑");
    expect(container.textContent).not.toContain("12");
  });

  it("官方模块注册区域槽 + per-tool keyed 卡（E5 起官方自己消费 keyed 缝；插件通道与安全模式同形）", () => {
    const registered: string[] = [];
    const chainRegistered: string[] = [];
    const host = fixtureCtx().host;
    webUiModule({
      registerSlot: (name) => {
        registered.push(name);
        return () => {};
      },
      replaceSlot: () => () => {},
      registerChainSlot: (name, entry) => {
        chainRegistered.push(`${name}#${entry.id}`);
        return () => {};
      },
      replaceChainSlot: () => () => {},
      host,
    });
    // D-062 UI 侧子项：layout 框架件 + sidebar.right 右栏件随骨架批入列（区域级五名）
    // E5：defaultToolViews 八工具键 + mcp 总缝，官方 keyed 注册示范（D-057 全语义闭环；todo_write 随 D-099 入列）
    // E6：defaultApprovalViews 八审批键（approval.view.<工具名>，词表 10→11）
    // R182：composer 座位拆出 composer.bar（fallback）+ composer.takeover chain（审批条目）
    // R183：四席官方默认件 = composer.model（单槽模型席）+ composer.dock（排队面板）；
    //       composer.left/right 官方空不注册
    // R184：ask_user 痕迹卡入 keyed 缝；提问接管条目入 chain（priority 5 压过审批）
    // todo 批 2026-12-13：composer.dock 第二官方件 TodoDock（order −10 排排队面板上方）
    // goal 批 2026-12-14：composer.dock 第三官方件 GoalDock（order 5 最贴输入卡）
    // D-108：conversation.images 官方画廊件入列（消息图片显示正主，第三方可顶替）
    // D-109 批 2：ui.* 零件槽七名（foundation 名册 foundationModule 经 webUiModule 入列）
    expect([...registered].sort()).toEqual([
      "approval.view.bash",
      "approval.view.edit",
      "approval.view.glob",
      "approval.view.grep",
      "approval.view.mcp",
      "approval.view.powershell",
      "approval.view.read",
      "approval.view.write",
      "composer",
      "composer.bar",
      "composer.dock",
      "composer.dock",
      "composer.dock",
      "composer.dock",
      "composer.model",
      "conversation",
      "conversation.images",
      "layout",
      "sidebar",
      "sidebar.right",
      "sidebar.right.preview.*",
      "tool.call.view.ask_user",
      "tool.call.view.bash",
      "tool.call.view.create_goal",
      "tool.call.view.edit",
      "tool.call.view.get_goal",
      "tool.call.view.glob",
      "tool.call.view.grep",
      "tool.call.view.interrupt_agent",
      "tool.call.view.list_agents",
      "tool.call.view.mcp",
      "tool.call.view.powershell",
      "tool.call.view.read",
      "tool.call.view.send_message",
      "tool.call.view.todo_write",
      "tool.call.view.update_goal",
      "tool.call.view.wait_agent",
      "tool.call.view.web_fetch",
      "tool.call.view.web_search",
      "tool.call.view.write",
      "ui.confirm-dialog",
      "ui.copy-button",
      "ui.diff-rows",
      "ui.row-chrome.disclosure",
      "ui.row-chrome.tool-row",
      "ui.select",
      "ui.status-glyph",
    ]);
    expect(chainRegistered).toEqual(["composer.takeover#question", "composer.takeover#approval"]);
    expect(
      registered.every(
        (n) =>
          (
            ["layout", "sidebar", "conversation", "composer", "sidebar.right"] as WebSlotName[]
          ).includes(n as WebSlotName) ||
          n === "composer.bar" ||
          n === "composer.model" ||
          n === "composer.dock" ||
          n === "conversation.images" || // D-108 官方画廊件（词表区域内追加位）
          n.startsWith("tool.call.view.") ||
          n.startsWith("approval.view.") ||
          n.startsWith("sidebar.right.preview.") ||
          n.startsWith("ui."), // D-109 零件槽七名（foundation 名册）
      ),
    ).toBe(true);
  });
});

describe("Conversation 长会话渲染（批 A'——虚拟化降级路径 / bottom-follow / 翻页）", () => {
  const userRow: Row = {
    kind: "user",
    rowId: "u:1",
    rowSeq: 1,
    turn: "t-1",
    text: "问",
    source: "send",
  };
  const assistantRow: AssistantRow = {
    kind: "assistant",
    rowId: "a:t-1:1",
    rowSeq: 2,
    turn: "t-1",
    step: 1,
    text: "答",
    streaming: false,
  };

  function ctxWithView(
    view: {
      rows: readonly Row[];
      state: { busy: boolean };
      hasOlder?: boolean;
      totalRows?: number;
    },
    overrides?: Partial<WebPartContext>,
  ) {
    return fixtureCtx({
      store: {
        getSession: () => view,
        subscribe: () => () => {},
        mergeOlderRows: () => true,
      },
      ...overrides,
    });
  }

  it("RowView memo：行引用不变的重渲染跳过（store 未变行同引用契约——renderMarkdown 调用次数不增）", () => {
    const view = {
      rows: [userRow, assistantRow],
      state: { busy: false },
      hasOlder: false,
      totalRows: 2,
    };
    const renderMarkdown = vi.fn((text: string) => text);
    const ctx = ctxWithView(view, {
      host: {
        ...fixtureCtx().host,
        renderMarkdown,
      },
    });
    const { rerender } = render(<Conversation {...ctx} />);
    const afterFirst = renderMarkdown.mock.calls.length;
    expect(afterFirst).toBeGreaterThan(0); // assistant 行渲染过
    rerender(<Conversation {...ctx} />); // 同 view 同 ctx 重渲 → memo 命中（行引用与 ctx 引用皆不变）
    expect(renderMarkdown.mock.calls.length).toBe(afterFirst);
  });

  it("十二修整树集成：带派发行的会话渲染——回合折展开后派发卡现身（Conversation 全路径）", () => {
    const dispatchRow: ToolRow = {
      kind: "tool",
      rowId: "t:t:3:call_1",
      rowSeq: 29,
      turn: "t-1",
      step: 3,
      callId: "call_1",
      name: "subagent",
      status: "done",
      input: JSON.stringify({
        name: "site-3d",
        description: "Explore 3D site implementation",
        prompt: "只读探查",
        agent: "general-purpose",
      }),
      output: { content: "", isError: false, durationMs: 357 },
    };
    const partner: SubagentRow = {
      kind: "subagent",
      rowId: "s:t-1:call_1",
      rowSeq: 43,
      turn: "t-1",
      step: 3,
      callId: "call_1",
      name: "site-3d",
      agent: "general-purpose",
      description: "Explore 3D site implementation",
      childSessionId: "child-1",
      status: "completed",
    };
    const view = {
      rows: [userRow, dispatchRow, partner, assistantRow] as Row[],
      state: { busy: false },
      hasOlder: false,
      totalRows: 4,
    };
    const ctx = ctxWithView(view);
    const { container } = render(<Conversation {...ctx} />);
    const conv = document.querySelector(".henira-conversation");
    expect(conv).not.toBeNull();
    // 回合折叠默认收起 → 展开「已工作」折
    const fold = container.querySelector(".henira-turn-history-trigger");
    if (fold != null) fireEvent.click(fold);
    const cards = container.querySelectorAll(".henira-subagent-dispatch");
    expect(cards.length).toBe(1); // 派发卡在整树中出现
    expect(container.textContent).toContain("Explore 3D site implementation");
  });

  it("回底按钮：上滚手势（wheel deltaY<0）出现、点击回底消失；图标钮无可见文字", () => {
    const view = {
      rows: [userRow, assistantRow],
      state: { busy: false },
      hasOlder: false,
      totalRows: 2,
    };
    const ctx = ctxWithView(view);
    render(<Conversation {...ctx} />);
    const back = t("conversation.backToBottom");
    expect(screen.queryByRole("button", { name: back })).toBeNull(); // 初始跟随无按钮
    const conv = document.querySelector(".henira-conversation");
    if (conv === null) throw new Error("conversation container missing");
    fireEvent.wheel(conv, { deltaY: -100 }); // 用户上滚 → 解除跟随
    const button = screen.getByRole("button", { name: back });
    expect(button).toBeDefined();
    expect(button.textContent).toBe(""); // R195：圆图标钮——文案只做 aria-label/title
    expect(button.querySelector("svg")).not.toBeNull();
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: back })).toBeNull(); // 回底恢复
  });

  it("内容高度变化：跟随中经 ResizeObserver 重贴底；用户上滚后不抢视口", () => {
    const view = {
      rows: [userRow, assistantRow],
      state: { busy: false },
      hasOlder: false,
      totalRows: 2,
    };
    const ctx = ctxWithView(view);
    const callbacks: ResizeObserverCallback[] = [];
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    try {
      render(<Conversation {...ctx} />);
      const conv = document.querySelector(".henira-conversation");
      if (conv === null) throw new Error("conversation container missing");
      Object.defineProperty(conv, "scrollHeight", { value: 1000, configurable: true });
      Object.defineProperty(conv, "clientHeight", { value: 400, configurable: true });
      Object.defineProperty(conv, "scrollTop", { value: 0, writable: true, configurable: true });
      expect(callbacks.length).toBeGreaterThan(0); // 内容层已挂观察
      for (const cb of callbacks) cb([], {} as ResizeObserver);
      expect(conv.scrollTop).toBe(1000); // 跟随中行内长高 → 重贴底
      fireEvent.wheel(conv, { deltaY: -100 }); // 用户上滚解除跟随
      conv.scrollTop = 300;
      for (const cb of callbacks) cb([], {} as ResizeObserver);
      expect(conv.scrollTop).toBe(300); // 已离底 → 不再写视口
      fireEvent.click(screen.getByRole("button", { name: t("conversation.backToBottom") }));
      expect(conv.scrollTop).toBe(1000); // 点回底 → 立即到底
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("滚顶翻页：hasOlder 且滚到顶 → sessionRows 拉页 → mergeOlderRows 前插（宿主缺方法不触发）", async () => {
    const olderRow: Row = {
      kind: "user",
      rowId: "u:0",
      rowSeq: 0,
      turn: "t-0",
      text: "更早",
      source: "send",
    };
    const mergeOlderRows = vi.fn(() => true);
    const sessionRows = vi.fn(async () => ({ rows: [olderRow], hasOlder: false }));
    const view = {
      rows: [userRow],
      state: { busy: false },
      hasOlder: true,
      totalRows: 61,
    };
    const withRows = fixtureCtx({
      store: {
        getSession: () => view,
        subscribe: () => () => {},
        mergeOlderRows,
      },
      client: { sessionRows } as unknown as HeniraClientLike,
    });
    render(<Conversation {...withRows} />);
    const conv = document.querySelector(".henira-conversation");
    if (conv === null) throw new Error("conversation container missing");
    Object.defineProperty(conv, "scrollTop", { value: 10, configurable: true });
    fireEvent.scroll(conv);
    await waitFor(() => expect(mergeOlderRows).toHaveBeenCalledWith("s-1", [olderRow]));
    expect(sessionRows).toHaveBeenCalledWith("s-1", { before: 1, limit: 60 }); // 游标 = 窗口首行 rowSeq

    // 宿主缺 sessionRows → 不拉页（静态窗口）
    const noRows = fixtureCtx({
      store: {
        getSession: () => view,
        subscribe: () => () => {},
        mergeOlderRows,
      },
    });
    cleanup();
    render(<Conversation {...noRows} />);
    const conv2 = document.querySelector(".henira-conversation");
    if (conv2 === null) throw new Error("conversation container missing");
    const calls = sessionRows.mock.calls.length;
    Object.defineProperty(conv2, "scrollTop", { value: 5, configurable: true });
    fireEvent.scroll(conv2);
    expect(sessionRows.mock.calls.length).toBe(calls); // 未增加
  });
});

describe("界面绑定状态（D-063）", () => {
  it("Composer：uiState 回填草稿 + 输入上报 updateUiState + 发送成功清持久层", async () => {
    const updateUiState = vi.fn();
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const ctx = fixtureCtx({ uiState: { draft: "上次的草稿" }, updateUiState });
    ctx.client.prompt = prompt;
    renderComposer(ctx);
    const area = composerAreaOf(screen);
    await waitFor(() => expect(area.textContent).toBe("上次的草稿")); // 回填（外部草稿落 DOM）
    await typeComposer(area, "新输入");
    expect(updateUiState).toHaveBeenCalledWith({ draft: "新输入" });
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "新输入", {
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
    expect(updateUiState).toHaveBeenCalledWith({ draft: "" }); // 持久层同步清空
  });

  it("Composer：启动窗内已输入不被首份 uiState 回填抹掉（R200 慢机 e2e 抓出）", () => {
    const updateUiState = vi.fn();
    const ctx = fixtureCtx({ updateUiState }); // fixture 缺省 uiState = boot 未回
    const { rerender } = renderComposer(ctx);
    const area = composerAreaOf(screen);
    typeComposer(area, "启动窗输入"); // fireEvent 同步派发，无内部 await——非 async 用例直接调
    expect(updateUiState).toHaveBeenCalledWith({ draft: "启动窗输入" });
    // boot 的 uiState 晚到（空草稿）——首会话回填不得覆盖已输入内容
    rerender(composerTree({ ...ctx, uiState: {} }));
    expect(area.textContent).toBe("启动窗输入");
  });

  it("SessionList：折叠纯本地——初值非活跃组收起、toggle 不上报持久层", async () => {
    const updateUiState = vi.fn();
    const ctx = fixtureCtx({ updateUiState });
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
    });
    // 初值（刷新/重启语义）：选中会话所在组（demo）展开、其余组收起——不上报、不落盘
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1);
    });
    expect(updateUiState).not.toHaveBeenCalled();
    const headers = container.querySelectorAll("button.henira-session-group");
    fireEvent.click(headers[1] as HTMLButtonElement); // 展开 other 组（纯本地）
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2);
    });
    expect(updateUiState).not.toHaveBeenCalled(); // 折叠状态不进持久层
  });
});

describe("附件面（D-108）：消息图片画廊 + 预览桥", () => {
  /** 带附件直链能力的会话 ctx（store 快照带行；preview API 按需注入） */
  function attachCtxWithRows(rows: Row[], preview?: PreviewApi): WebPartContext {
    const snapshot = { rows, state: { busy: false } };
    const base = fixtureCtx({
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
    });
    return {
      ...base,
      client: {
        ...base.client,
        attachmentContentUrl: (sessionId: string, id: string): string =>
          `/api/sessions/${sessionId}/attachments/${id}/content?token=t`,
      },
      ...(preview !== undefined ? { preview } : {}),
    };
  }

  const imageRow: Row = {
    kind: "user",
    rowId: "u:1",
    rowSeq: 1,
    turn: "t-1",
    text: "图",
    source: "send",
    attachments: [{ path: "attachments/att-1/pic.png", name: "pic.png", mime: "image/png" }],
  };

  it("槽缺席 = 内置画廊兜底：单图 singleFit 直链 <img>，点图开全屏查看器、Esc 关", () => {
    const { container } = render(<Conversation {...attachCtxWithRows([imageRow])} />);
    const thumb = container.querySelector<HTMLElement>(".henira-msg-attach-thumb");
    expect(thumb).not.toBeNull();
    const img = thumb?.querySelector("img");
    expect(img?.getAttribute("src")).toContain("/attachments/att-1/content");
    // 未量出原尺寸 = 240×240 占位（[dsh] 同口径）；multi 场景走 64px tile
    expect(thumb?.style.width).toBe("240px");
    fireEvent.click(thumb as HTMLElement);
    expect(document.querySelector(".henira-img-viewer img")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".henira-img-viewer")).toBeNull();
  });

  it("文件胶囊点开预览（带行引用）；文件夹胶囊点击 = folder 标志走「暂不支持预览」桥", () => {
    const open = vi.fn();
    const preview: PreviewApi = {
      open,
      setMode: () => {},
      close: () => {},
      modal: null,
      settings: { file: "panel", image: "modal" },
    };
    const row: Row = {
      kind: "user",
      rowId: "u:2",
      rowSeq: 2,
      turn: "t-1",
      text: "件",
      source: "send",
      attachments: [
        { path: "attachments/att-2/src", name: "src", files: 12 },
        { path: "attachments/att-3/a.txt", name: "a.txt", bytes: 2048 },
      ],
    };
    render(<Conversation {...attachCtxWithRows([row], preview)} />);
    const filePill = screen.getByTitle("a.txt");
    expect(filePill.tagName).toBe("BUTTON");
    // 名字 span 带省略号类（无 nowrap 时长名换行撑破胶囊——2026-12-25 活体实锚）
    expect(filePill.querySelector(".henira-attach-pill-name")).not.toBeNull();
    fireEvent.click(filePill);
    expect(open).toHaveBeenCalledWith({
      kind: "file",
      path: "attachments/att-3/a.txt",
      rowId: "u:2",
    });
    // 文件夹同一点击反馈（2026-12-25 用户「点了要反应」）：folder 标志 → 预览桥「暂不支持」
    fireEvent.click(screen.getByTitle("src"));
    expect(open).toHaveBeenCalledWith({
      kind: "file",
      path: "attachments/att-2/src",
      rowId: "u:2",
      folder: true,
    });
    expect(
      screen.getByText(t("composer.attach.folderFiles").replace("{count}", "12")),
    ).toBeDefined();
  });

  it("预览桥：文件夹单元（folder 标志）显「暂不支持预览」、不发起内容请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(
        <PreviewBody
          tab={{ kind: "preview-file", path: "attachments/att-2/src", folder: true }}
          ctx={attachCtxWithRows([])}
        />,
      );
      await waitFor(() => {
        expect(container.textContent).toBe(t("preview.unsupported"));
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("预览桥：附件图片 = 内容端点直链 <img>（不走 workspace 读）", () => {
    const { container } = render(
      <PreviewBody
        tab={{ kind: "preview-file", path: "attachments/att-1/pic.png" }}
        ctx={attachCtxWithRows([])}
      />,
    );
    const img = container.querySelector(".henira-preview-image");
    expect(img?.getAttribute("src")).toContain("/attachments/att-1/content");
  });

  it("预览桥：工具行读图的绝对路径也能抽附件 id 显图（Windows 反斜杠兼容；此前显 output 文本，2026-12-25 用户报）", () => {
    expect(attachmentIdOf("D:\\henira-live\\attachments\\att-9\\shot.png")).toBe("att-9");
    expect(attachmentIdOf("attachments/att-1/pic.png")).toBe("att-1");
    expect(looksBinary("ok-text")).toBe(false);
    const { container } = render(
      <PreviewBody
        tab={{
          kind: "preview-file",
          path: "D:\\henira-live\\attachments\\att-9\\shot.png",
          rowId: "r:1",
        }}
        ctx={attachCtxWithRows([])}
      />,
    );
    const img = container.querySelector(".henira-preview-image");
    expect(img?.getAttribute("src")).toContain("/attachments/att-9/content");
  });

  it("预览桥：附件文本 read() 路由内容端点（不撞 cwd 围栏）", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => "附件正文",
      headers: { get: (name: string) => (name === "content-type" ? "text/plain" : "12") },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(
        <PreviewBody
          tab={{ kind: "preview-file", path: "attachments/att-3/a.txt" }}
          ctx={attachCtxWithRows([])}
        />,
      );
      await waitFor(() => {
        expect(container.querySelector(".henira-preview-text")?.textContent).toBe("附件正文");
      });
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/s-1/attachments/att-3/content?token=t");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("预览桥：py/html 等文本族真文本可预览——端点 mime=octet-stream 也不误杀（判定=扩展名白名单，不看 content-type；2026-12-25 用户报「暂不支持预览」误杀）", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => "print('hello')\n",
      headers: {
        get: (name: string) => (name === "content-type" ? "application/octet-stream" : "15"),
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(
        <PreviewBody
          tab={{ kind: "preview-file", path: "attachments/att-5/app.py" }}
          ctx={attachCtxWithRows([])}
        />,
      );
      await waitFor(() => {
        expect(container.querySelector(".henira-preview-text")?.textContent).toBe(
          "print('hello')\n",
        );
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("预览桥：文本族白名单内但内容首段含 NUL = 二进制伪装，回落「暂不支持预览」（[zcode] 试读兜底同语义）", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => "PK\u0000\u0003fake-zip-bytes",
      headers: { get: (name: string) => (name === "content-type" ? "text/plain" : "19") },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(
        <PreviewBody
          tab={{ kind: "preview-file", path: "attachments/att-6/disguised.txt" }}
          ctx={attachCtxWithRows([])}
        />,
      );
      await waitFor(() => {
        expect(container.textContent).toBe(t("preview.unsupported"));
      });
      expect(container.querySelector(".henira-preview-text")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("预览桥：白名单外附件（xls/pdf/zip 等）显「暂不支持预览」不出乱码（判定=扩展名白名单；端点 mime 表只是安全口径）", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => "\u0000\u0001garbage-bytes",
      headers: {
        get: (name: string) => (name === "content-type" ? "application/octet-stream" : "8"),
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(
        <PreviewBody
          tab={{ kind: "preview-file", path: "attachments/att-4/book.xls" }}
          ctx={attachCtxWithRows([])}
        />,
      );
      await waitFor(() => {
        expect(container.textContent).toBe(t("preview.unsupported"));
      });
      expect(container.querySelector(".henira-preview-text")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("附件草稿持久化（D-108 补齐批：文字记住了附件也要记住）", () => {
  it("uiState.draftAttachments 到位即回显 ready 胶囊；回写同集幂等（不进每渲染写环）", () => {
    const updateUiState = vi.fn();
    const persisted = [
      { id: "att-77", name: "kept.txt", bytes: 5, path: "attachments/att-77/kept.txt" },
    ];
    const ctx = dockCtx({
      uiState: { draftAttachments: persisted },
      updateUiState,
    });
    const { container } = renderComposer(ctx);
    const pill = container.querySelector(".henira-attach-pill");
    expect(pill?.textContent).toContain("kept.txt");
    const writes = updateUiState.mock.calls.filter((c) => "draftAttachments" in c[0]);
    // 挂载首帧恢复未落时可能先有一笔空集写（同 tick 内被恢复集覆盖——防抖只发最后一笔）；
    // 稳态 = 恢复集在写序列里
    expect(
      writes.some((c) => JSON.stringify(c[0].draftAttachments) === JSON.stringify(persisted)),
    ).toBe(true);
  });

  it("切会话：按目标会话整份回填，不残留上一会话的附件（宿主先置 undefined 再到文档）", () => {
    const ctxA = dockCtx({
      sessionId: "s-1",
      uiState: {
        draftAttachments: [
          { id: "att-1", name: "a.txt", bytes: 1, path: "attachments/att-1/a.txt" },
        ],
      },
    });
    const ctxB = dockCtx({
      sessionId: "s-2",
      uiState: {
        draftAttachments: [
          { id: "att-2", name: "b.txt", bytes: 2, path: "attachments/att-2/b.txt" },
        ],
      },
    });
    const { container, rerender } = render(composerTree(ctxA));
    expect(container.querySelector(".henira-attach-pill")?.textContent).toContain("a.txt");
    rerender(composerTree(dockCtx({ sessionId: "s-2" }))); // 文档未到：保持现状
    rerender(composerTree(ctxB)); // 文档到位：整份回填
    const names = [...container.querySelectorAll(".henira-attach-pill-name")].map(
      (el) => el.textContent,
    );
    expect(names).toEqual(["b.txt"]);
  });
});

describe("预览缝（R190 sidebar.right.preview.<后缀>）", () => {
  const toolRow: ToolRow = {
    kind: "tool",
    rowId: "t:1:1:c1",
    rowSeq: 2,
    turn: "t-1",
    step: 1,
    callId: "c1",
    name: "read",
    status: "done",
    input: '{"file_path":"C:\\\\demo\\\\notes.md"}',
    output: { content: "row snapshot body", isError: false, durationMs: 1 },
  };

  function seamCtx(
    rows: Row[],
    slots: Map<string, readonly SlotPart[]>,
    read: (
      path: string,
    ) => Promise<{ path: string; encoding: "utf8"; content: string; size: number }>,
  ): WebPartContext {
    const base = fixtureCtx();
    const snapshot = { rows, state: { busy: false } }; // 引用稳定（useSyncExternalStore 语义）
    return {
      ...base,
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
      slots,
      host: { ...base.host, readWorkspaceFile: read },
    };
  }

  it("精确后缀命中：件拿 target/ext/row/read；内置体不进 DOM", async () => {
    capturedPreview.args = undefined;
    const read = vi.fn(async (path: string) => ({
      path,
      encoding: "utf8" as const,
      content: "disk body",
      size: 9,
    }));
    const slots = new Map<string, readonly SlotPart[]>([
      ["sidebar.right.preview.md", [PreviewSeamProbe as SlotPart]],
    ]);
    render(
      <PreviewBody
        tab={{ kind: "preview-file", path: "C:\\demo\\notes.md", rowId: toolRow.rowId }}
        ctx={seamCtx([toolRow], slots, read)}
      />,
    );
    expect(screen.getByTestId("seam").textContent).toBe("md:C:\\demo\\notes.md:read");
    expect(previewSeamArgs()?.row?.rowId).toBe(toolRow.rowId);
    expect(previewSeamArgs()?.read).toBeDefined();
    await expect(previewSeamArgs()?.read()).resolves.toMatchObject({ content: "disk body" });
    expect(read).toHaveBeenCalledWith("C:\\demo\\notes.md");
    expect(document.querySelector(".henira-preview-text")).toBeNull();
  });

  it("无件回落官方内置体：行在窗 = 行快照；图片无路径只落通配", () => {
    const slots = new Map<string, readonly SlotPart[]>([
      ["sidebar.right.preview.md", [() => <div data-testid="md-seam">md</div>]],
    ]);
    const { container } = render(
      <PreviewBody
        tab={{ kind: "preview-file", path: "C:\\demo\\plain.txt", rowId: toolRow.rowId }}
        ctx={seamCtx([toolRow], slots, vi.fn())}
      />,
    );
    expect(screen.queryByTestId("md-seam")).toBeNull();
    expect(container.querySelector(".henira-preview-text")?.textContent).toBe("row snapshot body");

    let captured: PreviewViewArgs | undefined;
    const wildcard = (args: PreviewViewArgs) => {
      captured = args;
      return <div data-testid="wildcard">{args.ext === "" ? "no-ext" : args.ext}</div>;
    };
    cleanup();
    render(
      <PreviewBody
        tab={{ kind: "preview-image", src: "https://example.test/a.png" }}
        ctx={seamCtx([], new Map([["sidebar.right.preview.*", [wildcard as SlotPart]]]), vi.fn())}
      />,
    );
    expect(screen.getByTestId("wildcard").textContent).toBe("no-ext");
    expect(captured?.target.kind).toBe("preview-image");
  });

  it("行出窗：官方体按路径读当前磁盘文本（提示当前磁盘内容）", async () => {
    const read = vi.fn(async (path: string) => ({
      path,
      encoding: "utf8" as const,
      content: "disk body",
      size: 9,
      truncated: true,
    }));
    const wildcard = defaultPreviewViews["sidebar.right.preview.*"];
    expect(wildcard).toBeDefined();
    const { container } = render(
      <PreviewBody
        tab={{ kind: "preview-file", path: "C:\\demo\\out.md", rowId: "t:gone" }}
        ctx={seamCtx([], new Map([["sidebar.right.preview.*", [wildcard as SlotPart]]]), read)}
      />,
    );
    await waitFor(() => {
      expect(container.querySelector(".henira-preview-text")?.textContent).toBe("disk body");
    });
    expect(container.querySelector(".henira-preview-note")?.textContent).toContain(
      t("preview.diskCurrent"),
    );
    expect(container.querySelector(".henira-preview-note")?.textContent).toContain(
      t("preview.truncated"),
    );
    expect(read).toHaveBeenCalledWith("C:\\demo\\out.md");
  });

  it("件渲染崩溃：SlotBoundary 隔离并回落官方体（行快照仍在）", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(
      <PreviewBody
        tab={{ kind: "preview-file", path: "C:\\demo\\notes.md", rowId: toolRow.rowId }}
        ctx={seamCtx(
          [toolRow],
          new Map([["sidebar.right.preview.md", [PreviewCrashProbe as SlotPart]]]),
          vi.fn(),
        )}
      />,
    );
    expect(container.querySelector(".henira-preview-text")?.textContent).toBe("row snapshot body");
    error.mockRestore();
    warn.mockRestore();
  });
});

describe("思考展开跟底（R194）", () => {
  const ctx = { t } as unknown as WebPartContext;
  const bodyOf = (container: HTMLElement): HTMLDivElement =>
    container.querySelector(".henira-reasoning-body") as HTMLDivElement;
  const mockScroll = (el: HTMLElement, scrollHeight: number, clientHeight: number): void => {
    Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true });
    Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
  };

  it("流式中展开 → 内滚落在最新一行；新内容继续贴底", () => {
    const { container, rerender } = render(
      <ReasoningView reasoning={"第一行"} streaming ctx={ctx} />,
    );
    fireEvent.click(screen.getByRole("button"));
    const body = bodyOf(container);
    mockScroll(body, 500, 240);
    rerender(<ReasoningView reasoning={"第一行\n第二行"} streaming ctx={ctx} />);
    expect(body.scrollTop).toBe(500);
    mockScroll(body, 620, 240);
    rerender(<ReasoningView reasoning={"第一行\n第二行\n第三行"} streaming ctx={ctx} />);
    expect(body.scrollTop).toBe(620);
  });

  it("用户上滚离开底部 >4px → 暂停跟随；滚回底部恢复", () => {
    const { container, rerender } = render(<ReasoningView reasoning={"a"} streaming ctx={ctx} />);
    fireEvent.click(screen.getByRole("button"));
    const body = bodyOf(container);
    mockScroll(body, 500, 240);
    rerender(<ReasoningView reasoning={"a\nb"} streaming ctx={ctx} />);
    expect(body.scrollTop).toBe(500);
    body.scrollTop = 100;
    fireEvent.scroll(body);
    rerender(<ReasoningView reasoning={"a\nb\nc"} streaming ctx={ctx} />);
    expect(body.scrollTop).toBe(100); // 阅读权：新 token 不把视口拽回底部
    body.scrollTop = 500;
    fireEvent.scroll(body);
    mockScroll(body, 700, 240);
    rerender(<ReasoningView reasoning={"a\nb\nc\nd"} streaming ctx={ctx} />);
    expect(body.scrollTop).toBe(700);
  });

  it("已收尾的思考展开：不抢滚动（从头看）", () => {
    const { container, rerender } = render(
      <ReasoningView reasoning={"历史"} streaming={false} ctx={ctx} />,
    );
    fireEvent.click(screen.getByRole("button"));
    const body = bodyOf(container);
    mockScroll(body, 500, 240);
    rerender(<ReasoningView reasoning={"历史\n更多"} streaming={false} ctx={ctx} />);
    expect(body.scrollTop).toBe(0);
  });
});

describe("统一下拉基础件·消费面（HeniraSelect 专项已随 ui-foundation 包——拆包批 1；选项数组自建）", () => {
  it("排队卡行操作钮 = henira-iconbtn 基类 + hover 浮现容器（浮现语义收口在 CSS，此处锁 class 结构）", () => {
    const queue = [{ id: "q1", kind: "prompt" as const, text: "第一条排队", steer: false }];
    const queueCtx = fixtureCtx({
      store: {
        getSession: () => ({ rows: [] as Row[], state: { busy: true, queue } }),
        subscribe: () => () => {},
      },
    });
    render(<QueuePanel ctx={queueCtx} />);
    fireEvent.click(document.querySelector(".henira-queue-pill")!);
    expect(document.querySelector(".henira-queue-row .henira-queue-actions")).not.toBeNull();
    expect(document.querySelector(".henira-queue-actions .henira-iconbtn")).not.toBeNull();
  });

  it("模型下拉键盘导航：活动项初值=当前绑定值，↓ 移动（data-kbd）、Enter 选中", async () => {
    const onChange = vi.fn();
    const ctx = fixtureCtx();
    render(
      <ModelSelect
        ctx={ctx}
        value="deepseek/deepseek-v4-flash"
        onChange={onChange}
        ariaLabel={t("composer.model")}
        providers={{
          deepseek: { models: [{ id: "deepseek-v4-flash" }, { id: "deepseek-flash" }] },
        }}
      />,
    );
    const trigger = screen.getByRole("button", { name: t("composer.model") });
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(
        document.querySelector(".henira-model-item[data-kbd='true']")?.getAttribute("title"),
      ).toBe("deepseek/deepseek-v4-flash"),
    );
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(
      document.querySelector(".henira-model-item[data-kbd='true']")?.getAttribute("title"),
    ).toBe("deepseek/deepseek-flash");
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("deepseek/deepseek-flash");
  });
});

// ── 生命感（E3）：回合头 / 相邻工具聚合 / busy 计时行 ──

describe("生命感（E3）", () => {
  const toolInput = (name: string): string => {
    if (name === "bash" || name === "powershell") return JSON.stringify({ command: "echo" });
    if (name === "read") return JSON.stringify({ file_path: "x.txt" });
    if (name === "edit") {
      return JSON.stringify({ file_path: "x.txt", old_string: "a", new_string: "b" });
    }
    if (name === "write") return JSON.stringify({ file_path: "x.txt", content: "x" });
    return JSON.stringify({ pattern: "x" });
  };
  const mkTool = (callId: string, name: string, seq: number, status = "done"): Row =>
    ({
      kind: "tool",
      rowId: `t:t-1:1:${callId}`,
      rowSeq: seq,
      turn: "t-1",
      step: 1,
      callId,
      name,
      status: status as "running" | "done" | "error",
      input: toolInput(name),
      output:
        status === "running"
          ? undefined
          : { content: `${name} body`, isError: false, durationMs: 3 },
    }) as Row;

  function ctxWithState(
    rows: Row[],
    state: Record<string, unknown>,
    extra?: Partial<WebPartContext>,
  ): WebPartContext {
    const snapshot = { rows, state }; // 引用稳定——useSyncExternalStore 语义（每调用新对象=无限重渲）
    // 生产里官方 per-tool 卡经 webUiModule 注册进 keyed 槽；测试同形注入，
    // 让对话组织的断言跑在真实卡上而不是通用兜底卡。
    const slots = new Map<string, readonly SlotPart[]>(
      Object.entries(defaultToolViews).map(([key, view]) => [key, [view]]),
    );
    return fixtureCtx({
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
      slots,
      ...extra,
    } as unknown as Partial<WebPartContext>);
  }

  it("回合头：settled 轮有 turnTimings → 已工作 4 秒；无 timing → 已处理；都不带工具数", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "完成",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: { "t-1": { durationMs: 4000, endedAt: 1_700_000_060_000, forkSeq: 3 } },
    });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(`${t("turn.worked")} 4 ${t("tool.unitSec")}`);
    expect(container.textContent).not.toContain(t("turn.toolsSuffix"));
    expect(container.textContent).not.toContain("用时");

    cleanup();
    const noTiming = ctxWithState(rows, { busy: false });
    const { container: c2 } = render(<Conversation {...noTiming} />);
    expect(c2.textContent).toContain(t("turn.processed"));
    expect(c2.textContent).not.toContain("用时");
  });

  it("相邻工具聚合：≥2 连续工具按类别折叠组头；点开 = 全部子行", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2),
      mkTool("c2", "grep", 3),
      mkTool("c3", "glob", 4),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 5,
        turn: "t-1",
        step: 1,
        text: "完成",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    const { container } = render(<Conversation {...ctx} />);
    // 完成轮过程默认折叠：先展开「已工作」，再展开过程组
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    const groupLabel = `${t("tools.groupExplore")} 2 ${t("tools.unitItems")}，${t("tools.groupRun")} 1 ${t("tools.unitCommands")}`;
    expect(screen.getByRole("button", { name: groupLabel })).toBeDefined();
    expect(screen.queryByText("bash body")).toBeNull(); // 折叠中子行不渲染
    fireEvent.click(screen.getByRole("button", { name: groupLabel }));
    // 子行 = 工具卡默认收起——组展开后再点开终端行
    for (const btn of [...container.querySelectorAll('[role="button"][aria-expanded="false"]')]) {
      fireEvent.click(btn);
    }
    expect(screen.getByText("bash body")).toBeDefined();

    cleanup();
    const twoRows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2),
      mkTool("c2", "grep", 3),
    ];
    const two = ctxWithState(twoRows, { busy: false });
    const { container: c3 } = render(<Conversation {...two} />);
    expect(c3.textContent).toContain(t("tools.groupExplore"));
    expect(c3.textContent).toContain(t("tools.groupRun"));
  });

  it("web 搜索/抓取进过程组（R221）：组头分开计数「已搜索 N 次，已抓取 M 页」", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "查新闻", source: "send" },
      mkTool("c1", "web_search", 2),
      mkTool("c2", "web_fetch", 3),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 4,
        turn: "t-1",
        step: 1,
        text: "完成",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    render(<Conversation {...ctx} />);
    // 完成轮过程默认折叠：先展开「已工作」，组头（统计句按钮）在过程组里
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    const groupLabel = `${t("tools.groupWebSearch")} 1 ${t("tools.unitCalls")}，${t("tools.groupWebFetch")} 1 ${t("tools.unitPages")}`;
    expect(screen.getByRole("button", { name: groupLabel })).toBeDefined();
  });

  it("goal 三工具进过程组（熔断定标批 2026-12-21）：组头单列「目标操作 N 次」+ 中文卡出行", () => {
    const goalTool = (
      callId: string,
      name: "create_goal" | "get_goal" | "update_goal",
      seq: number,
      status: "done" | "error",
      input: Record<string, unknown>,
    ): Row =>
      ({
        kind: "tool",
        rowId: `t:t-1:1:${callId}`,
        rowSeq: seq,
        turn: "t-1",
        step: 1,
        callId,
        name,
        status,
        input: JSON.stringify(input),
        output: { content: "{}", isError: status === "error", durationMs: 2 },
      }) as Row;
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "推进目标", source: "send" },
      goalTool("cg", "get_goal", 2, "done", {}),
      goalTool("u1", "update_goal", 3, "error", {
        goal_id: "g",
        revision: 1,
        action: "blocked",
      }),
      goalTool("u2", "update_goal", 4, "done", {
        goal_id: "g",
        revision: 2,
        action: "blocked",
      }),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 5,
        turn: "t-1",
        step: 1,
        text: "已阻塞",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    render(<Conversation {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    const groupLabel = `${t("tools.groupGoal")} 3 ${t("tools.unitCalls")}`;
    expect(screen.getByRole("button", { name: groupLabel })).toBeDefined();
    // 展开组：三张中文卡出行（类别词 + 动作摘要 + 失败徽章），裸英文名消失
    fireEvent.click(screen.getByRole("button", { name: groupLabel }));
    expect(screen.getByText(t("tool.kind.goalViewed"))).toBeDefined();
    expect(screen.getAllByText(t("tool.kind.goalUpdated")).length).toBe(2);
    expect(screen.getAllByText(t("tool.goal.action.blocked")).length).toBe(2);
    expect(screen.getAllByText(t("row.status.error")).length).toBe(1);
    expect(screen.queryByText("Get Goal")).toBeNull();
    expect(screen.queryByText("Update Goal")).toBeNull();
    // 行首图标（行级图标批 2026-12-21）：组内三张卡各带靶心 svg——卡自带 icon 不因入组被砍
    const groupBody = document.querySelector(".henira-work-group-body");
    expect(groupBody?.querySelectorAll(".henira-row-icon svg").length).toBe(3);

    cleanup();
    // create_goal 带预算 → 摘要「轮次预算 N 轮」
    const created: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "立目标", source: "send" },
      goalTool("cg", "create_goal", 2, "done", { objective: "x", max_goal_rounds: 3 }),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "建好了",
        streaming: false,
      },
    ];
    const created2 = ctxWithState(created, { busy: false });
    render(<Conversation {...created2} />);
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    expect(screen.getByText(t("tool.goal.budget").replace("{n}", "3"))).toBeDefined();
  });

  it("子代理控制四件行首图标（行级图标批 2026-12-21）：入 toolGlyph 分派表出机器人，不再扳手兜底", () => {
    const controlRow = (callId: string, name: string, seq: number): Row =>
      ({
        kind: "tool",
        rowId: `t:t-1:1:${callId}`,
        rowSeq: seq,
        turn: "t-1",
        step: 1,
        callId,
        name,
        status: "done",
        input: JSON.stringify({}),
        output: { content: "{}", isError: false, durationMs: 1 },
      }) as Row;
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "看看子智能体", source: "send" },
      controlRow("l1", "list_agents", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "没有在跑的",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    render(<Conversation {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    expect(screen.getByText(t("tool.subagent.listed"))).toBeDefined();
    // 单件不成组（<2 散行）：行首图标直接可见——此前此行落扳手兜底
    expect(document.querySelectorAll(".henira-row-icon svg").length).toBe(1);
  });

  it("修改组收起态显示文件名（R179）：多文件统计 + 文件名；展开回统计", () => {
    const editRow = (callId: string, filePath: string, seq: number): Row => ({
      kind: "tool",
      rowId: `t:t-1:1:${callId}`,
      rowSeq: seq,
      turn: "t-1",
      step: 1,
      callId,
      name: "edit",
      status: "done",
      input: JSON.stringify({ file_path: filePath, old_string: "a", new_string: "b" }),
      output: { content: "", isError: false, durationMs: 1 },
    });
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "改文件", source: "send" },
      editRow("c1", "src/x.ts", 2),
      editRow("c2", "src/y.ts", 3),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 4,
        turn: "t-1",
        step: 1,
        text: "改完",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    render(<Conversation {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    const stats = `${t("tools.groupChange")} 2 ${t("tools.unitFiles")}`;
    expect(screen.getByRole("button", { name: stats })).toBeDefined();
    expect(screen.getByText("x.ts，y.ts")).toBeDefined(); // 收起态给文件名（basename）
    fireEvent.click(screen.getByRole("button", { name: stats }));
    expect(screen.queryByText("x.ts，y.ts")).toBeNull(); // 展开改显统计
  });

  it("busy 计时行：busy 时「工作中 + 时长」；空闲不渲染", () => {
    const ctx = ctxWithState([], { busy: true });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.querySelector(".henira-loading-dots")).not.toBeNull();
    expect(container.textContent).toContain(t("conversation.working"));

    cleanup();
    const idle = ctxWithState([], { busy: false });
    const { container: c2 } = render(<Conversation {...idle} />);
    expect(c2.querySelector(".henira-loading-dots")).toBeNull();
  });

  it("busy 计时权威起点（R173）：state.busySince 在场时从服务端起点续算，刷新不归零", () => {
    const ctx = ctxWithState([], { busy: true, busySince: Date.now() - 30_000 });
    const { container } = render(<Conversation {...ctx} />);
    const m = container.textContent?.match(/工作中 (\d+) 秒/);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(28); // 续表 ≥28s（tick 容差）——而非从 0 重数
  });

  it("R227：长运行（>60s）仍显示「工作中」，不切「等待」；秒数照走", () => {
    const ctx = ctxWithState([], { busy: true, busySince: Date.now() - 61_000 });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(t("conversation.working"));
    expect(container.textContent).not.toContain("仍在等待模型响应");
    // 秒数照走（61s 会格式化成「1 分 1 秒」——只断言计时元素在场且非空）
    expect(container.querySelector(".henira-loading-duration")?.textContent).toBeTruthy();
    expect(container.querySelector(".henira-sweep")).not.toBeNull();
    expect(container.querySelector(".henira-waiting")).toBeNull();
    expect(container.querySelector(".henira-stalled")).toBeNull();
  });

  it("R193：断链横幅 5s 才出现；connected 永不出现", () => {
    vi.useFakeTimers();
    try {
      const down = ctxWithState([], { busy: false }, { linkState: "reconnecting" });
      const { container } = render(<Conversation {...down} />);
      expect(container.querySelector(".henira-link-banner")).toBeNull(); // 退避重连不闪
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(container.querySelector(".henira-link-banner")?.textContent).toContain(
        t("connection.reconnecting"),
      );
      cleanup();
      const up = ctxWithState([], { busy: false }, { linkState: "connected" });
      const { container: c2 } = render(<Conversation {...up} />);
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(c2.querySelector(".henira-link-banner")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R193：provider 静默超时错误行 → 可行动中文提示 + 原始信息折叠", () => {
    const ctx = ctxWithState(
      [
        {
          kind: "error",
          rowId: "e:1",
          rowSeq: 1,
          code: "LLM_STREAM_IDLE_TIMEOUT",
          message: "llm stream idle timeout: no output for 180000ms",
        },
      ],
      { busy: false },
    );
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(t("error.idleTimeoutHint"));
    expect(container.querySelector(".henira-error-details")).not.toBeNull();
  });

  it("D-095：空完成（EMPTY_COMPLETION）错误行 → 可行动中文提示 + 原始信息折叠", () => {
    const ctx = ctxWithState(
      [
        {
          kind: "error",
          rowId: "e:2",
          rowSeq: 2,
          code: "EMPTY_COMPLETION",
          message: "model returned an empty response (retried once)",
        },
      ],
      { busy: false },
    );
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(t("error.emptyCompletionHint"));
    expect(container.querySelector(".henira-error-details")).not.toBeNull();
  });

  // 审查批（2026-11-21）：空文本步级行分两档——纯空行剔除；带可视内容（步级 usage/
  // reasoning/中断徽章）为透明行随组携带不拆组，展开按原序可见
  const mkStep = (
    step: number,
    seq: number,
    usage?: { inputTokens?: number; outputTokens?: number },
    interrupted?: boolean,
  ): Row =>
    ({
      kind: "assistant",
      rowId: `a:t-1:${step}`,
      rowSeq: seq,
      turn: "t-1",
      step,
      text: "",
      streaming: false,
      ...(usage !== undefined ? { usage } : {}),
      ...(interrupted === true ? { interrupted: true } : {}),
    }) as Row;

  it("空步级行不再携 usage 上屏：纯空行剔除，工具仍折叠成组", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkStep(1, 2, { inputTokens: 10, outputTokens: 5 }),
      mkTool("c1", "bash", 3),
      mkStep(2, 4, { inputTokens: 20, outputTokens: 6 }),
      mkTool("c2", "grep", 5),
      mkStep(3, 6, { inputTokens: 30, outputTokens: 7 }),
      mkTool("c3", "glob", 7),
    ];
    const ctx = ctxWithState(rows, { busy: false });
    const { container } = render(<Conversation {...ctx} />);
    const groupLabel = `${t("tools.groupExplore")} 2 ${t("tools.unitItems")}，${t("tools.groupRun")} 1 ${t("tools.unitCommands")}`;
    expect(screen.getByRole("button", { name: groupLabel })).toBeDefined();
    expect(container.textContent).not.toContain("↑");
    fireEvent.click(screen.getByRole("button", { name: groupLabel }));
    for (const btn of [...container.querySelectorAll('[role="button"][aria-expanded="false"]')]) {
      fireEvent.click(btn);
    }
    expect(container.textContent).not.toContain("↑");
    expect(screen.getByText("bash body")).toBeDefined();
  });

  it("纯空步级行剔除：无任何可视内容的空文本行不拆组也不残留渲染", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkStep(1, 2),
      mkTool("c1", "bash", 3),
      mkStep(2, 4),
      mkTool("c2", "grep", 5),
      mkStep(3, 6),
      mkTool("c3", "glob", 7),
    ];
    const ctx = ctxWithState(rows, { busy: false });
    const { container } = render(<Conversation {...ctx} />);
    const groupLabel = `${t("tools.groupExplore")} 2 ${t("tools.unitItems")}，${t("tools.groupRun")} 1 ${t("tools.unitCommands")}`;
    expect(screen.getByRole("button", { name: groupLabel })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: groupLabel }));
    for (const btn of [...container.querySelectorAll('[role="button"][aria-expanded="false"]')]) {
      fireEvent.click(btn);
    }
    expect(screen.getByText("bash body")).toBeDefined();
  });

  it("中断可见性：零文本中止行不被空行剔除——轮头「已停止」在场", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "写一段", source: "send" },
      mkStep(1, 2, undefined, true),
    ];
    const ctx = ctxWithState(rows, { busy: false });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(t("turn.stopped"));
  });

  // R177：完成轮历史折叠（ZCode 形态）——过程收进「已工作」，最终回答留在外面
  it("完成轮折叠：默认只见最终回答 + 已工作；展开后过程与工具行可见", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "最终回答",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: { "t-1": { durationMs: 4000, endedAt: 1_700_000_060_000, forkSeq: 3 } },
    });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain("最终回答");
    expect(container.textContent).toContain(t("turn.worked"));
    expect(screen.queryByText("bash body")).toBeNull(); // 过程默认收起
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    for (const btn of [...container.querySelectorAll('[role="button"][aria-expanded="false"]')]) {
      fireEvent.click(btn);
    }
    expect(screen.getByText("bash body")).toBeDefined();
  });

  // R229：只有**最终回答**留在明面——中间回答收进折叠体（dsh 'final' / ZCode visibleAssistantTextRow）
  it("中间回答收进折叠体：折叠态只见最终回答，展开后按真实顺序现身", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("r228a", "bash", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "中间回答",
        streaming: false,
      },
      mkTool("r228b", "powershell", 4),
      {
        kind: "assistant",
        rowId: "a:2",
        rowSeq: 5,
        turn: "t-1",
        step: 1,
        text: "最终回答",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: { "t-1": { durationMs: 5000, endedAt: 1_700_000_060_000, forkSeq: 5 } },
    });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain("最终回答");
    expect(container.textContent).not.toContain("中间回答"); // 折叠态：中间回答收进「已工作」
    expect(screen.queryByText("bash body")).toBeNull(); // 工作行默认收起
    // R230：轮内平铺流，回答块带 is-text（文字边界档）——折叠态只露最终回答一块
    const flow = container.querySelector(".henira-turn-flow");
    expect(flow).not.toBeNull();
    expect(flow?.querySelectorAll(":scope > .is-text")).toHaveLength(1);
    expect(flow?.querySelector(".is-text")?.classList.contains("henira-answer-block")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    for (const btn of [...container.querySelectorAll('[role="button"][aria-expanded="false"]')]) {
      fireEvent.click(btn);
    }
    const text = container.textContent ?? "";
    expect(text.indexOf("bash body")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("bash body")).toBeLessThan(text.indexOf("中间回答"));
    expect(text.indexOf("中间回答")).toBeLessThan(text.indexOf("powershell body"));
    expect(text.indexOf("powershell body")).toBeLessThan(text.indexOf("最终回答"));
  });

  it("最终回答自带的思考收进折叠体：折叠态不留思考行，展开后在场", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "想一想", source: "send" },
      mkTool("c1", "bash", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "最终回答",
        reasoning: "先想一下再回答",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: { "t-1": { durationMs: 3000, endedAt: 1_700_000_060_000, forkSeq: 3 } },
    });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain("最终回答");
    expect(screen.queryByText(t("row.reasoning.done"))).toBeNull(); // 折叠态：思考收进「已工作」
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    expect(screen.getByText(t("row.reasoning.done"))).toBeDefined();
    // R228 修正：思考渲染在自己文字上方（先思考后回答），不漂给前面的工具行
    const text = container.textContent ?? "";
    expect(text.indexOf(t("row.reasoning.done"))).toBeLessThan(text.indexOf("最终回答"));
  });

  it("思考+回答（无工具）也折叠：头不显示「0 个工具」，展开后思考可见", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "想一想", source: "send" },
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 2,
        turn: "t-1",
        step: 1,
        text: "回答",
        reasoning: "想一想再答",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: { "t-1": { durationMs: 2000, endedAt: 1_700_000_060_000, forkSeq: 2 } },
    });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain(t("turn.worked"));
    expect(container.textContent?.includes(`0 ${t("turn.toolsSuffix")}`)).toBe(false);
    expect(container.textContent?.includes("回答")).toBe(true);
    expect(screen.queryByText(t("row.reasoning.done"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /已处理|已工作/ }));
    expect(screen.getByText(t("row.reasoning.done"))).toBeDefined();
  });

  it("运行中轮：不显示轮级折叠头，过程直接展开，加载行「工作中」", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2, "running"),
    ];
    const ctx = ctxWithState(rows, { busy: true, lastTurnId: "t-1" });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.querySelector(".henira-turn-history-trigger")).toBeNull();
    expect(container.textContent).toContain(t("tool.kind.running"));
    expect(container.textContent).toContain(t("conversation.working"));
  });

  it("中断轮：过程强制展开，最终回答与已停止头同时可见", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "跑工具", source: "send" },
      mkTool("c1", "bash", 2),
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text: "半截回答",
        streaming: false,
        interrupted: true,
      },
    ];
    const ctx = ctxWithState(rows, { busy: false });
    const { container } = render(<Conversation {...ctx} />);
    expect(container.textContent).toContain("半截回答");
    expect(container.textContent).toContain(t("turn.stopped"));
    expect(container.textContent).toContain(t("tool.kind.ran")); // 折开态：工具行可见
  });

  // 2026-12-04：无用户行垫头的轮（子代理结算通知自动开轮）带 --leadless——间距查表给
  // 头顶 20px 顶距（虚拟条目零间距堆叠，缝原来≈0）；有用户行的轮不带类（气泡自隔）。
  it("通知轮（无用户行）带 --leadless 类，用户行垫头的轮不带", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "派子代理", source: "send" },
      {
        kind: "assistant",
        rowId: "a:1",
        rowSeq: 2,
        turn: "t-1",
        step: 1,
        text: "已派出",
        streaming: false,
      },
      {
        kind: "assistant",
        rowId: "a:2",
        rowSeq: 3,
        turn: "t-2",
        step: 1,
        text: "explore-docs 已返回",
        streaming: false,
      },
    ];
    const ctx = ctxWithState(rows, {
      busy: false,
      turnTimings: {
        "t-1": { durationMs: 4000, endedAt: 1_700_000_060_000, forkSeq: 3 },
        "t-2": { durationMs: 3000, endedAt: 1_700_000_090_000, forkSeq: 4 },
      },
    });
    const { container } = render(<Conversation {...ctx} />);
    const groups = [...container.querySelectorAll(".henira-turn-group")];
    expect(groups.length).toBe(2);
    const leadless = groups.filter((g) => g.classList.contains("henira-turn-group--leadless"));
    expect(leadless.length).toBe(1);
    // 无用户行 → 组的第一个元素就是「已工作」头（20px 顶距加在它上方）
    expect(leadless[0]?.firstElementChild?.classList.contains("henira-turn-history")).toBe(true);
    const anchored = groups.find((g) => !g.classList.contains("henira-turn-group--leadless"));
    expect(anchored?.querySelector(".henira-user-group")).not.toBeNull();
  });
});

// ── 外壳操作栏（E4）：轮尾 时间戳·复制·fork / 用户行 时间戳·复制 / 浮现 data 属性 ──

describe("外壳操作栏（E4）", () => {
  const TIMING = { durationMs: 4000, endedAt: 1_700_000_060_000, forkSeq: 7 };

  function ctxWithActions(
    rows: Row[],
    fork?: (sessionId: string, atSeq?: number) => Promise<string>,
  ): WebPartContext {
    const snapshot = { rows, state: { busy: false, turnTimings: { "t-1": TIMING } } };
    const client: HeniraClientLike = {
      createSession: async () => ({ id: "s-1", cwd: "C:demo", updatedAt: 0, busy: false }),
      listSessions: async () => [],
      prompt: async () => ({ queued: false, id: null }),
      steer: async () => true,
      interrupt: async () => {},
      settleApproval: async () => true,
      events: async function* () {
        yield {} as ServerFrame;
      },
      listUiAssets: async () => ({ locales: [], themes: [] }),
      ...(fork !== undefined ? { fork } : {}),
    };
    return fixtureCtx({
      client,
      store: { getSession: () => snapshot, subscribe: () => () => {} },
    } as unknown as Partial<WebPartContext>);
  }

  const settledRows = (text: string): Row[] =>
    [
      {
        kind: "user",
        rowId: "u:1",
        rowSeq: 1,
        turn: "t-1",
        text: "问",
        source: "send",
        time: 1_700_000_000_000,
      },
      {
        kind: "assistant",
        rowId: "a:t-1:1",
        rowSeq: 3,
        turn: "t-1",
        step: 1,
        text,
        streaming: false,
      },
    ] as Row[];

  it("轮尾操作行：落定轮渲染时间戳+复制+fork；fork 点击 → client.fork(forkSeq) → selectSession(子会话)；最新落定轮常显", async () => {
    const fork = vi.fn(async () => "s-child");
    const ctx = ctxWithActions(settledRows("回答"), fork);
    const { container } = render(<Conversation {...ctx} />);
    const actions = container.querySelector(".henira-turn-actions");
    expect(actions).not.toBeNull();
    expect(actions?.getAttribute("data-actions-reveal")).toBe("always");
    expect(container.querySelector(".henira-turn-time")?.textContent).toMatch(/\d/);
    const forkBtn = container.querySelector<HTMLButtonElement>(".henira-turn-fork");
    expect(forkBtn?.disabled).toBe(false);
    fireEvent.click(forkBtn as HTMLButtonElement);
    await waitFor(() => expect(fork).toHaveBeenCalledWith("s-1", 7));
    expect(ctx.selectSession).toHaveBeenCalledWith("s-child");
  });

  it("轮尾 fork 置灰：文本后跟工具的轮不干净 → disabled + 原因 title；宿主缺 fork 方法 → fork 钮不渲染（时间戳+复制仍在）", () => {
    const rows: Row[] = [
      ...settledRows("先答一半"),
      {
        kind: "tool",
        rowId: "t:t-1:2:c1",
        rowSeq: 4,
        turn: "t-1",
        step: 2,
        callId: "c1",
        name: "bash",
        status: "done",
        input: "{}",
        output: { content: "bash body", isError: false, durationMs: 3 },
      },
    ];
    const ctx = ctxWithActions(rows, async () => "s-child");
    const { container } = render(<Conversation {...ctx} />);
    const forkBtn = container.querySelector<HTMLButtonElement>(".henira-turn-fork");
    expect(forkBtn?.disabled).toBe(true);
    expect(forkBtn?.getAttribute("title")).toBe(t("turn.forkUnavailable"));

    cleanup();
    const noFork = ctxWithActions(settledRows("回答"));
    const { container: c2 } = render(<Conversation {...noFork} />);
    expect(c2.querySelector(".henira-turn-fork")).toBeNull();
    expect(c2.querySelector(".henira-turn-actions")).not.toBeNull();
  });

  it("用户行操作行：时间戳 + 复制在场，hover 浮现 data 属性", () => {
    const ctx = ctxWithActions(settledRows("回答"));
    const { container } = render(<Conversation {...ctx} />);
    const userActions = container.querySelector(".henira-user-actions");
    expect(userActions).not.toBeNull();
    expect(userActions?.getAttribute("data-actions-reveal")).toBe("hover");
    expect(userActions?.querySelector(".henira-turn-time")).not.toBeNull();
  });

  it("流式中轮无操作行（timing 未结算不渲染）", () => {
    const rows: Row[] = [
      { kind: "user", rowId: "u:1", rowSeq: 1, turn: "t-1", text: "问", source: "send" },
      {
        kind: "assistant",
        rowId: "a:t-1:1",
        rowSeq: 2,
        turn: "t-1",
        step: 1,
        text: "写到",
        streaming: true,
      },
    ];
    const snapshot = { rows, state: { busy: true } }; // turn/end 未落账 → 无 turnTimings
    const client: HeniraClientLike = {
      createSession: async () => ({ id: "s-1", cwd: "C:\\demo", updatedAt: 0, busy: false }),
      listSessions: async () => [],
      prompt: async () => ({ queued: false, id: null }),
      steer: async () => true,
      interrupt: async () => {},
      settleApproval: async () => true,
      events: async function* () {
        yield {} as ServerFrame;
      },
      listUiAssets: async () => ({ locales: [], themes: [] }),
      fork: async () => "s-child",
    };
    const ctx = fixtureCtx({
      client,
      store: { getSession: () => snapshot, subscribe: () => () => {} },
    } as unknown as Partial<WebPartContext>);
    const { container } = render(<Conversation {...ctx} />);
    expect(container.querySelector(".henira-turn-actions")).toBeNull();
  });
});

describe("压缩行（compaction.md §4.11）", () => {
  const row = {
    kind: "compaction" as const,
    rowId: "c:c1",
    rowSeq: 9,
    turn: "t-1",
    trigger: "auto" as const,
    state: "completed" as const,
    before: 110_000,
    after: 20_000,
    model: "deepseek/deepseek-v4-flash",
    summary: "decisions and files",
  };

  it("分隔线标题 = 触发因 · 状态 · 前后用量；摘要默认折叠", () => {
    const { container } = render(<CompactionView row={row} ctx={fixtureCtx()} />);
    expect(screen.getByText("自动压缩 · 已压缩 · 110K → 20K")).not.toBeNull();
    expect(container.querySelector(".henira-compaction-summary")).toBeNull();
  });

  it("展开后走宿主 markdown 预览（不是 <pre> 原文）/ 模型；失败态带原因", () => {
    const renderMarkdown = vi.fn((text: string) => <em>{text}</em>);
    const base = fixtureCtx();
    const { container, rerender } = render(
      <CompactionView row={row} ctx={{ ...base, host: { ...base.host, renderMarkdown } }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /自动压缩/ }));
    expect(renderMarkdown).toHaveBeenCalledWith("decisions and files");
    expect(container.querySelector(".henira-compaction-summary pre")).toBeNull();
    expect(screen.getByText("decisions and files").tagName).toBe("EM");
    expect(screen.getByText("模型 deepseek/deepseek-v4-flash")).not.toBeNull();

    rerender(
      <CompactionView
        row={{ ...row, state: "failed", after: undefined, summary: undefined, error: "boom" }}
        ctx={fixtureCtx()}
      />,
    );
    expect(screen.getByText("自动压缩 · 压缩失败 · 110K")).not.toBeNull();
    // 同一组件实例：展开态保留，失败原因直接可见
    expect(screen.getByText("原因 boom")).not.toBeNull();
  });
});

// ── 拆包批 3 回搬：以下四块为跨域组合（渲染 Conversation/SettingsModal/SubagentSessionView），按「跨域组合留壳」住 web-ui ──

it("子会话续聊框复用主输入面（B 拍板）：token 染色 + 换行 + Enter 走 send_message（M5 批 2 链不动）", async () => {
  const send = vi.fn(async () => {});
  const snapshot = {
    sessionId: "child-1",
    seq: 0,
    rows: [],
    state: { busy: false },
    hasOlder: false,
    totalRows: 0,
  };
  const viewSnapshot = { rows: [], state: { busy: false } }; // 引用稳定（store 契约——getSnapshot 新对象会让 useSyncExternalStore 死循环）
  const ctx = fixtureCtx({
    store: {
      getSession: () => viewSnapshot,
      subscribe: () => () => {},
    },
    client: {
      ...fixtureCtx().client,
      sendSubagentMessage: send,
      readSubagentSnapshot: async () => snapshot as never,
    } as never,
  });
  const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
  const area = container.querySelector("[data-testid='subagent-composer-input']") as HTMLElement;
  expect(area).not.toBeNull();
  await typeComposer(area, "甲 /dep 乙\n丙");
  expect(area.querySelector("span.henira-user-token")?.textContent).toBe("/dep"); // 染色同款
  expect(area.textContent).toBe("甲 /dep 乙\n丙"); // 换行投影同款
  fireEvent.keyDown(area, { key: "Enter" });
  await waitFor(() => expect(send).toHaveBeenCalledWith("s-1", "child-1", "甲 /dep 乙\n丙"));
  await waitFor(() => expect(area.textContent).toBe("")); // 发送成功清空（同款行为）
});

describe("子会话续聊命令面（command-face 复用批）", () => {
  const CHILD_CATALOG = {
    commands: [
      {
        name: "deploy",
        description: "部署服务",
        kind: "prompt" as const,
        source: "mock",
        argumentHint: "[环境]",
      },
    ],
    skills: [],
  };

  /** 子会话视图桩（照「子会话续聊框复用主输入面」既有桩形）：store 稳定快照 + 续聊四件
   *  客户端方法 + 命令面两区（commands/expandCommand 挂 runId 作用域） */
  function childCtx(): {
    ctx: WebPartContext;
    send: ReturnType<typeof vi.fn>;
    commands: ReturnType<typeof vi.fn>;
    expandCommand: ReturnType<typeof vi.fn>;
  } {
    const base = fixtureCtx();
    const send = vi.fn(async () => ({ ok: true }));
    const commands = vi.fn(async () => CHILD_CATALOG);
    const expandCommand = vi.fn(async (_sessionId: string, name: string, args?: string) => ({
      text: `展开(${name};${args ?? ""})`,
    }));
    const snapshot = {
      sessionId: "child-1",
      seq: 0,
      rows: [],
      state: { busy: false },
      hasOlder: false,
      totalRows: 0,
    };
    const viewSnapshot = {
      rows: [],
      state: {
        busy: false,
        // 余量读数（compaction.md §4.11）：圆环判据 used>0/size>0——件序锁需要圆环在场
        context: {
          used: 1000,
          size: 1000000,
          pressure: 900000,
          hardLimit: 999000,
          outputBase: 131072,
          estimated: false,
          cacheHitRate: 0,
          parts: { system: 0, tools: 0, messages: 1000 },
        },
      },
    }; // 引用稳定（useSyncExternalStore 契约）
    const ctx = fixtureCtx({
      store: {
        getSession: () => viewSnapshot,
        subscribe: () => () => {},
      },
      client: {
        ...base.client,
        sendSubagentMessage: send,
        readSubagentSnapshot: async () => snapshot as never,
        listSubagents: async () => ({
          running: 0,
          limit: 1,
          queued: 0,
          queueLimit: 0,
          agents: [
            {
              name: "worker",
              agent: "explore",
              description: "探索",
              status: "running",
              childSessionId: "child-1",
              model: "agnes/agnes-1",
              permissionMode: "ask",
            },
          ],
        }),
        listModels: async () => ({ providers: {} }),
        selectSubagentModel: async () => ({ ok: true }),
        selectSubagentPermission: async () => ({ ok: true }),
        commands: commands as never,
        expandCommand,
      } as never,
    });
    return { ctx, send, commands, expandCommand };
  }

  function areaOf(container: HTMLElement): HTMLElement {
    const el = container.querySelector("[data-testid='subagent-composer-input']");
    if (el === null) throw new Error("subagent composer input not found");
    return el as HTMLElement;
  }

  it("续聊 chrome 换主输入栏原样件：盾形权限 chip 在场、自造压缩文字钮退场", async () => {
    const { ctx } = childCtx();
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    await waitFor(() =>
      expect(container.querySelector(".henira-permission-trigger")).not.toBeNull(),
    );
    expect(container.querySelector(".henira-context-compact-btn")).toBeNull(); // 自造钮退场
    expect(container.querySelector(".henira-model-trigger")).not.toBeNull(); // 模型席原样件
    expect(container.querySelector(".henira-thinking-select")).not.toBeNull(); // 思考档原样件
  });

  it("子输入面打 / 弹命令菜单：目录来自 client.commands(runId)（子会话作用域，非主会话 id）", async () => {
    const { ctx, commands } = childCtx();
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    await typeComposer(area, "/");
    await waitFor(() => expect(container.querySelector(".henira-command-menu")).not.toBeNull());
    expect(screen.getByText("部署服务")).not.toBeNull();
    // runId + 父 hint 断言：目录按子会话作用域拉、fork 各是各（commands.md §4 整体审查批）
    expect(commands).toHaveBeenCalledWith("child-1", { parentHint: "s-1" });
  });

  it("子会话提交 /deploy staging：走 expandCommand(runId,…) 且 sendSubagentMessage 收到 modelText", async () => {
    const { ctx, send, expandCommand } = childCtx();
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    await typeComposer(area, "/deploy staging");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(expandCommand).toHaveBeenCalledWith("child-1", "deploy", "staging"));
    // 展示/模型面分离（主输入栏同款）：text = 用户原文，modelText = 合成文本
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("s-1", "child-1", "/deploy staging", {
        modelText: "展开(deploy;staging)",
      }),
    );
    await waitFor(() => expect(area.textContent).toBe("")); // 发送成功清空（同款行为）
  });

  it("consumed（/compact 已受理）后发送态复位、输入面不被锁死（整体审查 P1-1）", async () => {
    const { ctx, send } = childCtx();
    const compactSubagent = vi.fn(async () => ({ state: "accepted" as const }));
    // 旧宿主无此方法要另测；本用例给一个能受理的实现
    (ctx.client as { compactSubagent?: unknown }).compactSubagent = compactSubagent;
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    await typeComposer(area, "/compact");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(compactSubagent).toHaveBeenCalledWith("s-1", "child-1", undefined));
    await waitFor(() => expect(area.textContent).toBe("")); // consumed 清草稿、不发送
    // 关键断言：consumed 后 sending 必须复位——再敲普通文本 Enter 仍能提交
    await typeComposer(area, "hello");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(send).toHaveBeenCalledWith("s-1", "child-1", "hello"));
  });

  it("compactSubagent 缺席（旧宿主）：/compact 不静默吃文本、当消息发、输入面可用（整体审查 P2-1）", async () => {
    const { ctx, send } = childCtx(); // 桩未挂 compactSubagent = 旧宿主形态
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    await typeComposer(area, "/compact");
    fireEvent.keyDown(area, { key: "Enter" });
    // 能力协商口径（主问同款）：/compact 当普通文本发，不静默清空
    await waitFor(() => expect(send).toHaveBeenCalledWith("s-1", "child-1", "/compact"));
    await waitFor(() => expect(area.textContent).toBe(""));
    // 输入面仍可用
    await typeComposer(area, "after");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(send).toHaveBeenCalledWith("s-1", "child-1", "after"));
  });

  it("超长说明本地预检：不发请求、本地化文案、草稿回填（整体审查 P3-3）", async () => {
    const { ctx, send } = childCtx();
    const compactSubagent = vi.fn(async () => ({ state: "accepted" as const }));
    (ctx.client as { compactSubagent?: unknown }).compactSubagent = compactSubagent;
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    const longNote = "x".repeat(2001);
    await typeComposer(area, `/compact ${longNote}`);
    fireEvent.keyDown(area, { key: "Enter" });
    expect(compactSubagent).not.toHaveBeenCalled(); // 本地拦下，不发请求
    await waitFor(() => expect(container.querySelector(".henira-send-error")).not.toBeNull());
    expect(area.textContent).toBe(`/compact ${longNote}`); // 草稿回填（不被清空覆盖）
    expect(send).not.toHaveBeenCalled();
  });

  it("chrome 件序锁：权限 → 模型席 → 思考档 → 圆环 → 发送（DOM 顺序，整体审查 P2-3）", async () => {
    const { ctx } = childCtx();
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    await waitFor(() =>
      expect(container.querySelector(".henira-permission-trigger")).not.toBeNull(),
    );
    const bar = container.querySelector(".henira-composer-bar");
    expect(bar).not.toBeNull();
    const order = [
      ".henira-permission",
      ".henira-model-trigger",
      ".henira-thinking-select",
      ".henira-context-entry",
      ".henira-subagent-composer-send",
    ].map((sel) => {
      const el = (container as HTMLElement).querySelector(sel);
      expect(el, sel).not.toBeNull();
      return el as Element;
    });
    for (let i = 0; i < order.length - 1; i++) {
      // FOLLOWING 位 = 前者严格在后者之前（jsdom 支持compareDocumentPosition）
      expect(
        order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
    }
  });

  it("权限 chip 真行为：菜单两档、升格 full 弹确认卡（整体审查 P2-3）", async () => {
    const { ctx } = childCtx();
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const chip = await waitFor(() => {
      const el = container.querySelector(".henira-permission-trigger");
      if (el === null) throw new Error("chip not ready");
      return el as HTMLElement;
    });
    fireEvent.click(chip);
    const pop = await waitFor(() => {
      const el = container.querySelector(".henira-permission-pop");
      if (el === null) throw new Error("menu not open");
      return el as HTMLElement;
    });
    expect(pop.querySelectorAll(".henira-permission-option")).toHaveLength(2); // ask/full 两档
    const full = pop.querySelector('.henira-permission-option[data-mode="full"]');
    expect(full).not.toBeNull();
    fireEvent.click(full as HTMLElement);
    // 升格必过确认卡（主问同款）：确认卡在场 = 模式未直接改选
    await waitFor(() =>
      expect(container.querySelector(".henira-permission-confirm-title")).not.toBeNull(),
    );
  });

  it("partial 残表不当完整快照缓存死：直读路展示后重拉补齐技能区（整体审查 P1-2）", async () => {
    const { ctx, commands } = childCtx();
    const partial = {
      commands: CHILD_CATALOG.commands,
      skills: [],
      partial: true as const,
    };
    const full = {
      commands: CHILD_CATALOG.commands,
      skills: [
        { name: "code-review", description: "审查代码", source: "user", path: "/x" } as never,
      ],
    };
    commands
      .mockImplementationOnce(async () => partial) // 预热
      .mockImplementationOnce(async () => partial) // 首次起手重拉（起手沿语义）：残表展示不缓存
      .mockResolvedValue(full); // 再次起手：装配已落全表
    const { container } = render(<SubagentSessionView ctx={ctx} runId="child-1" />);
    const area = await waitFor(() => areaOf(container));
    await typeComposer(area, "/");
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull()); // 残表也展示命令区
    // 残表不缓存（cacheRef.data 仍 null）
    await typeComposer(area, " done");
    await waitFor(() => expect(commands).toHaveBeenCalledTimes(2));
    // 第二次全表：菜单再开出现技能区
    await typeComposer(area, "/");
    await waitFor(() => expect(container.querySelector(".henira-command-menu")).not.toBeNull());
    await waitFor(() => expect(screen.getByText("/code-review")).not.toBeNull());
  });

  it("face 缺席窗兜底回填不写父 uiState（persistDraft 缝，整体审查 P3-5）", async () => {
    const base = fixtureCtx();
    const updateUiState = vi.fn();
    const ctx = { ...base, updateUiState } as unknown as WebPartContext;
    const inputRef = { current: null } as { current: null };
    const setDraftState = vi.fn();
    let face: ReturnType<typeof useCommandFace> | undefined;
    // biome-ignore lint/correctness/noComponentHookFactories: 测试夹具单次渲染取 face 引用——无重渲染语义，规则针对的子树销毁担忧不适用
    function Harness(): null {
      face = useCommandFace({
        ctx,
        sessionId: "child-1", // 子会话作用域：不传 persistDraft = 兜底只落本地
        inputRef,
        draft: "",
        setDraftState,
        actionFace: () => undefined,
      });
      return null;
    }
    render(<Harness />);
    face?.acceptItem({ kind: "command", name: "deploy", description: "", isAction: false });
    await waitFor(() => expect(setDraftState).toHaveBeenCalled()); // 本地回填照常
    expect(updateUiState).not.toHaveBeenCalled(); // 子草稿绝不写进父 uiState
  });
});

describe("思考档按次绑定（骨架批）", () => {
  function ctxWithRows(rows: Row[]): WebPartContext {
    const snapshot = { rows, state: { busy: false } }; // 引用稳定——useSyncExternalStore 语义
    return fixtureCtx({
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
    });
  }

  it("模型条目显示：行首显示名、行尾上下文窗/视觉徽章；纯 id 条目无徽章排（模型目录收敛批）", async () => {
    const ctx = fixtureCtx();
    const providers = {
      deepseek: {
        name: "DeepSeek",
        baseUrl: "x",
        models: [
          {
            id: "deepseek-v4-flash",
            name: "DeepSeek V4 Flash",
            contextWindow: 1048576,
            vision: true,
          },
          { id: "deepseek-flash", name: "DeepSeek Flash" },
        ],
      },
    };
    render(
      <ModelSelect
        ctx={ctx}
        value=""
        onChange={() => {}}
        ariaLabel={t("composer.model")}
        providers={providers}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("composer.model") }));
    const items = await screen.findAllByRole("option");
    expect(items).toHaveLength(2);
    const first = items[0] as HTMLElement;
    expect(first.querySelector(".henira-model-item-label")?.textContent).toBe("DeepSeek V4 Flash");
    expect(first.getAttribute("title")).toBe("deepseek/deepseek-v4-flash"); // 完整 id 住 title
    const meta = first.querySelector(".henira-model-item-meta")?.textContent ?? "";
    expect(meta).toContain("1M"); // 上下文窗紧凑显示
    expect(meta).toContain(t("settings.models.visionBadge"));
    const second = items[1] as HTMLElement;
    expect(second.querySelector(".henira-model-item-label")?.textContent).toBe("DeepSeek Flash");
    expect(second.querySelector(".henira-model-item-meta")).toBeNull(); // 无徽章位不渲染排
  });

  it("触发钮显示模型显示名（不出厂商 id）；绑定值目录里失效 → 回落清单首个", async () => {
    const ctx = fixtureCtx();
    const providers = {
      deepseek: {
        name: "DeepSeek",
        baseUrl: "x",
        models: [
          { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash" },
          { id: "deepseek-flash", name: "DeepSeek Flash" },
        ],
      },
    };
    const onChange = vi.fn();
    render(
      <ModelSelect
        ctx={ctx}
        value="deepseek/deepseek-v4-flash"
        onChange={onChange}
        ariaLabel={t("composer.model")}
        providers={providers}
      />,
    );
    // 按钮显示显示名——provider/model 裸串不出现在触发钮上
    const trigger = screen.getByRole("button", { name: t("composer.model") });
    expect(trigger.querySelector(".henira-model-trigger-label")?.textContent).toBe(
      "DeepSeek V4 Flash",
    );
    expect(trigger.textContent).not.toContain("deepseek/");
    expect(onChange).not.toHaveBeenCalled(); // 绑定有效不纠正
    cleanup();

    // 绑定失效（断开后目录里已无该厂商）→ 回落清单首个并回调纠正（按钮不挂已断厂商）
    const stray = vi.fn();
    render(
      <ModelSelect
        ctx={ctx}
        value="deepseek/deepseek-flash"
        onChange={stray}
        ariaLabel={t("composer.model")}
        providers={{
          agnes: {
            name: "Agnes AI",
            baseUrl: "x",
            models: [{ id: "agnes-3.0-flash", name: "Agnes 3.0 Flash" }],
          },
        }}
      />,
    );
    await waitFor(() => expect(stray).toHaveBeenCalledWith("agnes/agnes-3.0-flash"));
    cleanup();

    // 目录为空/未到 → 不动绑定（目录外绑定不误换），按钮显示去前缀模型 id
    const untouched = vi.fn();
    render(
      <ModelSelect
        ctx={ctx}
        value="mock/mock-1"
        onChange={untouched}
        ariaLabel={t("composer.model")}
        providers={{}}
      />,
    );
    expect(untouched).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: t("composer.model") }).textContent).toContain(
      "mock-1",
    );
  });

  it("思考档数据驱动：未知厂商置灰「—」；zhipu 数据四档（关/低/高/最高）；agnes 两档（关/开）", async () => {
    const noneCtx = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "foo/bar" }),
        listModels: async () => ({
          providers: { foo: { models: [{ id: "bar", name: "Bar" }] } },
        }),
      },
    });
    const { container } = renderComposer(noneCtx);
    await waitFor(() => {
      if (container.querySelector(".henira-thinking-select[data-disabled='true']") === null) {
        throw new Error("thinking control not grayed");
      }
    });
    expect(container.querySelector(".henira-thinking-select button")).toBeNull();
    expect(container.textContent).toContain("—");
    cleanup();

    const glmCtx = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "zhipuai-coding-plan/glm-5.3-flash" }),
        listModels: async () => ({
          providers: {
            "zhipuai-coding-plan": {
              models: [
                {
                  id: "glm-5.3-flash",
                  name: "GLM-5.3-Flash",
                  contextWindow: 1000000,
                  reasoning: true,
                  reasoningOptions: [{ type: "effort", values: ["low", "high", "max"] }],
                },
              ],
            },
          },
        }),
      },
    });
    const glm = renderComposer(glmCtx);
    // 数据驱动档位：effort 值直通——关/低/高/最高 四档（max 独立成档，不归并）；
    // 点开自制面板断言选项排（原生 select 退场）
    fireEvent.click(await screen.findByRole("button", { name: t("composer.thinking") }));
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(4);
    expect(options.map((o) => o.textContent)).toEqual([
      t("composer.thinking.off"),
      t("composer.thinking.low"),
      t("composer.thinking.high"),
      t("composer.thinking.max"),
    ]);
    void glm;
    cleanup();

    // agnes 数据仅 toggle → 两档「关/开」（开承载 medium）
    const agnesUpdateUiState = vi.fn();
    const agnesCtx = fixtureCtx({
      updateUiState: agnesUpdateUiState,
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "agnes/agnes-3.0-flash" }),
        listModels: async () => ({
          providers: {
            agnes: {
              models: [
                {
                  id: "agnes-3.0-flash",
                  name: "Agnes 3.0 Flash",
                  reasoning: true,
                  reasoningOptions: [{ type: "toggle" }],
                },
              ],
            },
          },
        }),
      },
    });
    renderComposer(agnesCtx);
    fireEvent.click(await screen.findByRole("button", { name: t("composer.thinking") }));
    const agnesOptions = await screen.findAllByRole("option");
    expect(agnesOptions.map((o) => o.textContent)).toEqual([
      t("composer.thinking.off"),
      t("composer.thinking.on"),
    ]);
    // 「开」承载 medium（原 select option value 断言的行为化等价——点它落会话记忆）
    fireEvent.click(screen.getByRole("option", { name: t("composer.thinking.on") }));
    expect(agnesUpdateUiState).toHaveBeenCalledWith({ reasoningEffort: "medium" });
  });

  it("选档写会话记忆（updateUiState）；发送携带 {modelId, reasoningEffort}", async () => {
    const updateUiState = vi.fn();
    const promptSpy = vi.fn(async () => ({ queued: false, id: null }));
    const ctx = fixtureCtx({
      updateUiState,
      uiState: { model: "zhipuai-coding-plan/glm-5.3-flash" }, // 会话级记忆回填
      client: {
        ...fixtureCtx().client,
        prompt: promptSpy,
        getSettings: async () => ({ version: 1, model: "deepseek/deepseek-v4-flash" }),
        listModels: async () => ({
          providers: {
            "zhipuai-coding-plan": {
              models: [
                {
                  id: "glm-5.3-flash",
                  name: "GLM-5.3-Flash",
                  contextWindow: 1000000,
                  reasoning: true,
                  reasoningOptions: [{ type: "effort", values: ["low", "high", "max"] }],
                },
              ],
            },
          },
        }),
      },
    });
    const { container } = renderComposer(ctx);
    // 会话绑定优先于全局默认（触发钮显示 glm）
    const trigger = await screen.findByRole("button", { name: t("composer.model") });
    await waitFor(() => expect(trigger.textContent).toContain("GLM-5.3-Flash"));
    const thinkTrigger = await screen.findByRole("button", { name: t("composer.thinking") });
    fireEvent.click(thinkTrigger);
    fireEvent.click(await screen.findByRole("option", { name: t("composer.thinking.high") }));
    expect(updateUiState).toHaveBeenCalledWith({ reasoningEffort: "high" });
    const area = composerAreaOf(screen);
    await typeComposer(area, "问一句");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(promptSpy).toHaveBeenCalledWith("s-1", "问一句", {
        modelId: "zhipuai-coding-plan/glm-5.3-flash",
        reasoningEffort: "high",
        permissionMode: "ask",
      }),
    );
    void container;
  });

  it("切模型档位 clamp：存储 high 在 toggle-only 模型（agnes）上不合法 → 落「开」=medium 并写会话记忆", async () => {
    const updateUiState = vi.fn();
    const ctx = fixtureCtx({
      updateUiState,
      uiState: { model: "agnes/agnes-3.0-flash", reasoningEffort: "high" }, // 旧模型档位残留
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "agnes/agnes-3.0-flash" }),
        listModels: async () => ({
          providers: {
            agnes: {
              models: [
                {
                  id: "agnes-3.0-flash",
                  name: "Agnes 3.0 Flash",
                  reasoning: true,
                  reasoningOptions: [{ type: "toggle" }],
                },
              ],
            },
          },
        }),
      },
    });
    renderComposer(ctx);
    await waitFor(() => expect(updateUiState).toHaveBeenCalledWith({ reasoningEffort: "medium" }));
    // 触发钮显示为「开」（medium 的 toggle 文案）
    const thinkTrigger = await screen.findByRole("button", { name: t("composer.thinking") });
    await waitFor(() => expect(thinkTrigger.textContent).toContain(t("composer.thinking.on")));
  });

  it("思考档不上屏：行上徽章移除（档位只在 composer 控件）", () => {
    const row: Row = {
      kind: "assistant",
      rowId: "a:t-1:1",
      rowSeq: 1,
      turn: "t-1",
      step: 1,
      text: "答",
      streaming: false,
      reasoningEffort: "high",
    };
    render(<Conversation {...ctxWithRows([row])} />);
    expect(screen.queryByTitle(t("composer.thinking"))).toBeNull();
  });
});

describe("权限模式 chip（D-080）", () => {
  it("默认「改前询问」；切完全访问需确认卡（未勾选禁用提交），勾选确认后落会话记忆且 chip 警示", async () => {
    const updateUiState = vi.fn();
    const ctx = fixtureCtx({ updateUiState });
    const { container } = renderComposer(ctx);
    const chip = screen.getByRole("button", { name: t("composer.permission") });
    expect(chip.textContent).toContain(t("composer.permission.ask"));
    expect(chip.getAttribute("data-full")).toBeNull();

    fireEvent.click(chip); // 开菜单
    // 菜单项带档位图标（询问 = 手掌、完全访问 = 警示盾；参照 ZCode 模式菜单的图标列）
    const askOption = screen.getByRole("menuitemradio", {
      name: new RegExp(t("composer.permission.ask")),
    });
    const fullOption = screen.getByRole("menuitemradio", {
      name: new RegExp(t("composer.permission.full")),
    });
    expect(askOption.getAttribute("data-mode")).toBe("ask");
    expect(fullOption.getAttribute("data-mode")).toBe("full");
    expect(askOption.querySelector(".henira-permission-option-icon svg")).not.toBeNull();
    expect(fullOption.querySelector(".henira-permission-option-icon svg")).not.toBeNull();
    expect(chip.querySelector("svg")).not.toBeNull(); // 触发钮也有当前档图标
    fireEvent.click(fullOption);
    // 确认卡在场；确认钮未勾选时禁用
    const dialog = screen.getByRole("dialog", { name: t("composer.permission.confirmTitle") });
    const confirm = screen.getByRole("button", { name: t("composer.permission.confirm") });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(confirm); // 未勾选点击无效
    expect(updateUiState).not.toHaveBeenCalledWith({ permissionMode: "full" });
    fireEvent.click(dialog.querySelector("input[type='checkbox']") as HTMLInputElement);
    fireEvent.click(confirm);
    expect(updateUiState).toHaveBeenCalledWith({ permissionMode: "full" });
    expect(
      screen.queryByRole("dialog", { name: t("composer.permission.confirmTitle") }),
    ).toBeNull();
    const chip2 = screen.getByRole("button", { name: t("composer.permission") });
    expect(chip2.textContent).toContain(t("composer.permission.full"));
    expect(chip2.getAttribute("data-full")).toBe("true");
    void container;
  });

  it("R198/R199 允许区：菜单计数 → 规则面板逐条撤销/全部撤销；本项目跳设置", async () => {
    const sessionPermissions = vi.fn(async () => ({
      session: {
        rules: [
          { match: { tool: "bash", commandExact: "git status" }, decision: "allow" as const },
        ],
        tools: ["demo-write"],
      },
      project: [
        { match: { tool: "bash", commandExact: "npm test" }, decision: "allow" as const },
        // deny 是策略不是「允许」——计数只数 allow（文件可手写 deny）
        { match: { tool: "bash", commandContains: "rm -rf" }, decision: "deny" as const },
      ],
      global: [],
    }));
    const revokeSessionApprovals = vi.fn(async () => {});
    const openSettings = vi.fn();
    const base = fixtureCtx();
    const ctx = fixtureCtx({
      openSettings,
      client: { ...base.client, sessionPermissions, revokeSessionApprovals },
    });
    renderComposer(ctx);
    fireEvent.click(screen.getByRole("button", { name: t("composer.permission") }));
    await waitFor(() => {
      expect(sessionPermissions).toHaveBeenCalledWith("s-1");
    });
    const counts = [...document.querySelectorAll(".henira-permission-extra-count")].map(
      (el) => el.textContent,
    );
    expect(counts).toEqual([
      `2 ${t("composer.permission.unit")}`,
      `1 ${t("composer.permission.unit")}`,
    ]);

    // 本会话 → 规则面板：逐条撤销（rule 进 body）→ 全部撤销（缺省 = 清空）
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(t("composer.permission.viewRules")) }),
    );
    expect(screen.getByText(t("composer.permission.sessionRulesTitle"))).toBeDefined();
    const rowRevokes = screen.getAllByRole("button", { name: t("permission.rule.revoke") });
    expect(rowRevokes).toHaveLength(2);
    fireEvent.click(rowRevokes[0] as HTMLElement);
    await waitFor(() => {
      expect(revokeSessionApprovals).toHaveBeenCalledWith("s-1", {
        rule: { match: { tool: "bash", commandExact: "git status" }, decision: "allow" },
      });
    });
    await waitFor(() => {
      expect(sessionPermissions.mock.calls.length).toBeGreaterThan(1);
    });
    fireEvent.click(screen.getByRole("button", { name: t("composer.permission.revokeAll") }));
    await waitFor(() => {
      expect(revokeSessionApprovals).toHaveBeenCalledWith("s-1");
    });

    // 返回菜单 → 本项目「设置中管理」深链到权限页
    fireEvent.click(screen.getByRole("button", { name: t("composer.permission.back") }));
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(t("composer.permission.manageInSettings")),
      }),
    );
    expect(openSettings).toHaveBeenCalledWith("permission");
  });

  it("D-087 规则行：pathExact 自报路径——设置/会话面板不把「一个文件」显示成「整个工具」", () => {
    render(
      <PermissionRuleLine
        ctx={fixtureCtx()}
        rule={{ match: { tool: "write", pathExact: "src/a.ts" }, decision: "allow" }}
      />,
    );
    const constraint = document.querySelector(".henira-permission-rule-constraint");
    expect(constraint?.textContent).toContain(`${t("permission.rule.path")} "src/a.ts"`);
    expect(constraint?.textContent).not.toContain(t("permission.rule.wholeTool"));
  });

  it("确认卡取消 / 外点 / Esc：档位不变（写零次）", async () => {
    const updateUiState = vi.fn();
    const ctx = fixtureCtx({ updateUiState });
    renderComposer(ctx);
    fireEvent.click(screen.getByRole("button", { name: t("composer.permission") }));
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: new RegExp(t("composer.permission.full")) }),
    );
    fireEvent.click(screen.getByRole("button", { name: t("common.cancel") }));
    expect(
      screen.queryByRole("dialog", { name: t("composer.permission.confirmTitle") }),
    ).toBeNull();
    expect(updateUiState).not.toHaveBeenCalledWith({ permissionMode: "full" });
    // Esc 同款取消（与设置弹窗同一惯例）
    fireEvent.click(screen.getByRole("button", { name: t("composer.permission") }));
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: new RegExp(t("composer.permission.full")) }),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: t("composer.permission.confirmTitle") }),
    ).toBeNull();
    expect(updateUiState).not.toHaveBeenCalledWith({ permissionMode: "full" });
    const chip = screen.getByRole("button", { name: t("composer.permission") });
    expect(chip.getAttribute("data-full")).toBeNull();
  });

  it("uiState.permissionMode=full 回填：chip 即警示（v1 不做横幅，D-080）；发送携带 full", async () => {
    const updateUiState = vi.fn();
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const ctx = fixtureCtx({ uiState: { permissionMode: "full" }, updateUiState });
    ctx.client.prompt = prompt;
    const { container } = renderComposer(ctx);
    const chip = await waitFor(() => {
      const el = screen.getByRole("button", { name: t("composer.permission") });
      if (el.getAttribute("data-full") !== "true") throw new Error("chip not full yet");
      return el;
    });
    expect(chip.textContent).toContain(t("composer.permission.full"));
    const area = composerAreaOf(screen);
    await typeComposer(area, "放开做");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "放开做", {
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "full",
      }),
    );
    void container;
  });

  it("settings 新会话默认兜底：无显式记忆时跟随 settings；显式记忆压过默认", async () => {
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const settings = { version: 1 as const, permissionMode: "full" as const };
    // 无显式记忆 + settings full → 发送带 full
    const ctxFull = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        prompt,
        getSettings: async () => settings,
        listModels: async () => ({ providers: {} }),
      },
    });
    const a = renderComposer(ctxFull);
    let area = composerAreaOf(screen);
    // 等 settings 默认生效（chip 文案随生效档切换）再发送
    await waitFor(() => {
      if (
        !screen
          .getByRole("button", { name: t("composer.permission") })
          .textContent?.includes(t("composer.permission.full"))
      ) {
        throw new Error("default not loaded yet");
      }
    });
    await typeComposer(area, "甲");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "甲", {
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "full",
      }),
    );
    a.unmount();
    // 显式记忆 ask 压过 settings full（会话级记忆优先）
    const prompt2 = vi.fn(async () => ({ queued: false, id: null }));
    const ctxAsk = fixtureCtx({
      uiState: { permissionMode: "ask" },
      client: {
        ...fixtureCtx().client,
        prompt: prompt2,
        getSettings: async () => settings,
        listModels: async () => ({ providers: {} }),
      },
    });
    renderComposer(ctxAsk);
    area = composerAreaOf(screen);
    await typeComposer(area, "乙");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt2).toHaveBeenCalledWith("s-1", "乙", {
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
  });

  it("设置·权限页：读新会话默认值回显；改档写 putSettings({permissionMode})", async () => {
    const putSettings = vi.fn().mockResolvedValue({ version: 1 });
    const ctx = fixtureCtx({
      closeSettings: vi.fn(),
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, permissionMode: "ask" }),
        putSettings,
      },
    });
    render(<SettingsModal ctx={ctx} section="permission" onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: t("settings.title") });
    // 左导航含权限分区（第五页，D-080）
    expect(screen.getByRole("button", { name: t("settings.section.permission") })).not.toBeNull();
    const trigger = dialog.querySelector(".henira-select-trigger") as HTMLButtonElement;
    expect(trigger.textContent).toContain(t("composer.permission.ask"));
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: t("composer.permission.full") }));
    expect(putSettings).toHaveBeenCalledWith({ permissionMode: "full" });
  });

  it("R199 设置·权限页：项目选择器 + 项目/全局规则逐条删除（确认/deny 警示）", async () => {
    const projectId = "pid1";
    const allow = {
      match: { tool: "bash", commandExact: "npm test" },
      decision: "allow" as const,
    };
    const deny = {
      match: { tool: "bash", commandContains: "rm -rf" },
      decision: "deny" as const,
    };
    const globalRule = { match: { tool: "read" }, decision: "allow" as const };
    const permissionProjects = vi.fn(async () => ({
      projects: [
        {
          id: projectId,
          key: "--demo-de960ff4--",
          cwd: "D:\\Work\\Demo",
          name: "Demo",
          allowCount: 1,
          denyCount: 1,
          status: "ok" as const,
        },
      ],
      currentId: projectId,
    }));
    const projectPermissions = vi.fn(async () => ({
      id: projectId,
      key: "--demo-de960ff4--",
      cwd: "D:\\Work\\Demo",
      name: "Demo",
      path: "D:\\data\\projects\\--demo-de960ff4--\\permissions.json",
      status: "ok" as const,
      rules: [allow, deny],
      invalidCount: 0,
    }));
    const globalPermissions = vi.fn(async () => ({
      path: "D:\\data\\config\\permissions.json",
      status: "ok" as const,
      rules: [globalRule],
      invalidCount: 0,
    }));
    const removeProjectPermissionRule = vi.fn(async () => 1);
    const removeGlobalPermissionRule = vi.fn(async () => 1);
    const ctx = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, permissionMode: "ask" as const }),
        permissionProjects,
        projectPermissions,
        globalPermissions,
        removeProjectPermissionRule,
        removeGlobalPermissionRule,
      },
    });
    render(<SettingsModal ctx={ctx} section="permission" onClose={() => {}} />);
    await waitFor(() => {
      expect(projectPermissions).toHaveBeenCalledWith(projectId);
    });
    await waitFor(() => {
      expect(document.querySelectorAll(".henira-permission-rule-row").length).toBe(3);
    });
    const dialog = screen.getByRole("dialog", { name: t("settings.title") });
    const selects = dialog.querySelectorAll(".henira-select-trigger");
    expect(selects[1]?.textContent).toContain("Demo");
    expect(selects[1]?.textContent).toContain("D:\\Work\\Demo");

    // 项目 deny 删除：确认框带拒绝警示 → 调 removeProjectPermissionRule(id, rule)
    const deleteButtons = screen.getAllByRole("button", { name: t("permission.rule.delete") });
    expect(deleteButtons).toHaveLength(3);
    fireEvent.click(deleteButtons[1] as HTMLElement);
    const confirm = screen.getByRole("dialog", { name: t("settings.permission.deleteTitle") });
    expect(screen.getByText(t("settings.permission.deleteDenyHint"))).toBeDefined();
    fireEvent.click(confirm.querySelector("button.henira-danger") as HTMLButtonElement);
    await waitFor(() => {
      expect(removeProjectPermissionRule).toHaveBeenCalledWith(projectId, deny);
    });
    await waitFor(() => {
      expect(projectPermissions.mock.calls.length).toBeGreaterThan(1); // 删除后重拉详情
    });

    // 全局 allow 删除：影响所有项目提示 → removeGlobalPermissionRule(rule)
    const after = screen.getAllByRole("button", { name: t("permission.rule.delete") });
    fireEvent.click(after[2] as HTMLElement);
    expect(screen.getByText(t("settings.permission.deleteGlobalAllow"))).toBeDefined();
    const globalConfirm = screen.getByRole("dialog", {
      name: t("settings.permission.deleteTitle"),
    });
    fireEvent.click(globalConfirm.querySelector("button.henira-danger") as HTMLButtonElement);
    await waitFor(() => {
      expect(removeGlobalPermissionRule).toHaveBeenCalledWith(globalRule);
    });
  });

  it("R199 设置·权限页：坏规则文件显示警示、不给删除按钮", async () => {
    const ctx = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, permissionMode: "ask" as const }),
        permissionProjects: async () => ({
          projects: [
            {
              id: "pid1",
              key: "--demo-de960ff4--",
              cwd: "D:\\Work\\Demo",
              name: "Demo",
              allowCount: 0,
              denyCount: 0,
              status: "corrupt" as const,
            },
          ],
          currentId: "pid1",
        }),
        projectPermissions: async () => ({
          id: "pid1",
          key: "--demo-de960ff4--",
          cwd: "D:\\Work\\Demo",
          name: "Demo",
          path: "D:\\data\\permissions.json",
          status: "corrupt" as const,
          rules: [],
          invalidCount: 0,
        }),
        globalPermissions: async () => ({
          path: "D:\\data\\config\\permissions.json",
          status: "corrupt" as const,
          rules: [],
          invalidCount: 0,
        }),
        removeProjectPermissionRule: async () => 0,
        removeGlobalPermissionRule: async () => 0,
      },
    });
    render(<SettingsModal ctx={ctx} section="permission" onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getAllByText(t("settings.permission.fileCorrupt")).length).toBe(2);
    });
    expect(screen.queryAllByRole("button", { name: t("permission.rule.delete") })).toHaveLength(0);
  });

  it("R199 设置深链：已挂载弹窗跟随 props.section 切页", async () => {
    const ctx = fixtureCtx({
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, permissionMode: "ask" as const }),
      },
    });
    const { rerender } = render(<SettingsModal ctx={ctx} section="theme" onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: t("settings.appearance.title") })).toBeDefined();
    rerender(<SettingsModal ctx={ctx} section="permission" onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: t("settings.permission.title") })).toBeDefined();
    });
  });
});

// ── 拆包批 3 回搬（二）：提问痕迹卡（AskUserCard）与子代理卡/面板段（conversation 域卡集成）──
// 审查批 2026-12-25：批 3 回搬时这批用例悬在文件顶层（无 describe，测试报告无分组名）——
// 归组为独立 describe，标签如实写「跨域组合留壳」，不冒用相邻权限 chip 组。
describe("子代理卡/派发卡/痕迹卡（跨域组合留壳；批 3 回搬）", () => {
  const questionRow = {
    kind: "question",
    rowId: "q:r-q",
    rowSeq: 1,
    turn: "t-1",
    step: 1,
    requestId: "r-q",
    questions: [
      {
        id: "q1",
        question: "选哪个方案？",
        header: "方案",
        options: [{ label: "甲" }, { label: "乙", description: "慢但稳" }],
      },
    ],
    status: "pending",
  } as QuestionRow;

  it("痕迹卡：运行中「提问中」；完成逐题问答；取消「已取消」", () => {
    const ctx = fixtureCtx();
    const base: ToolRow = {
      kind: "tool",
      rowId: "t:t-1:1:c1",
      rowSeq: 1,
      turn: "t-1",
      step: 1,
      callId: "c1",
      name: "ask_user",
      status: "running",
      input: JSON.stringify({ questions: questionRow.questions }),
    };
    const running = render(<AskUserCard ctx={ctx} row={base} />);
    expect(screen.getByText(t("question.asking"))).toBeDefined();
    running.unmount();

    const done: ToolRow = {
      ...base,
      status: "done",
      output: {
        content: "The user answered your questions",
        isError: false,
        durationMs: 1,
        meta: {
          kind: "ask_user",
          questions: questionRow.questions,
          answers: [{ id: "q1", selected: ["乙"] }],
        },
      },
    };
    const answered = render(<AskUserCard ctx={ctx} row={done} />);
    // R223：答复后默认折叠（与其余工具行同一默认）；点行才展开逐题问答对
    expect(screen.queryByText("选哪个方案？")).toBeNull();
    fireEvent.click(answered.container.querySelector(".henira-row-trigger") as HTMLElement);
    expect(screen.getAllByText("选哪个方案？").length).toBeGreaterThan(0);
    expect(screen.getAllByText("乙").length).toBeGreaterThan(0);
    // R220 挂线：问答对在竖线缩进壳里（此前顶到行首、对齐不上行标题列）
    expect(screen.getAllByText("选哪个方案？")[0]?.closest(".henira-row-detail")).not.toBeNull();
    answered.unmount();

    const cancelled: ToolRow = {
      ...base,
      status: "error",
      output: {
        content: "cancelled",
        isError: true,
        durationMs: 1,
        meta: { kind: "ask_user", questions: questionRow.questions, cancelled: true },
      },
    };
    render(<AskUserCard ctx={ctx} row={cancelled} />);
    expect(screen.getByText(t("question.cancelled"))).toBeDefined();
  });

  it("子代理卡片：停止失败当场露错（不吞 404）——interruptSubagent 拒绝 → 卡上错误行", async () => {
    // 2026-12-03 活体：404 被 .catch(() => {}) 吞掉，停止按了没反应
    const ctx = fixtureCtx();
    (ctx.client as unknown as Record<string, unknown>).interruptSubagent = vi
      .fn()
      .mockRejectedValue(new Error("subagent not found"));
    const cardRow = {
      kind: "subagent",
      rowId: "r:1",
      rowSeq: 1,
      turn: "t1",
      step: 0,
      callId: "call-1",
      name: "agent-1",
      agent: "general-purpose",
      description: "probe",
      childSessionId: "run-1",
      status: "running",
    } as SubagentRow;
    const { container } = render(<SubagentCardView row={cardRow} ctx={ctx} />);
    fireEvent.click(screen.getByRole("button", { name: t("subagent.stop") }));
    await waitFor(() =>
      expect(container.querySelector(".henira-subagent-error")?.textContent).toContain(
        "subagent not found",
      ),
    );
  });

  it("子代理卡片：打开子会话走宿主门面（宿主读当前 uiState 合并，行旧快照不参与）", () => {
    const openTab = vi.fn();
    const base = fixtureCtx();
    (base.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const ctx = fixtureCtx({
      client: base.client,
      host: { ...base.host, openSubagentTab: openTab },
    });
    const cardRow = {
      kind: "subagent",
      rowId: "r:2",
      rowSeq: 2,
      turn: "t1",
      step: 0,
      callId: "call-2",
      name: "agent-2",
      agent: "general-purpose",
      description: "probe",
      childSessionId: "run-2",
      status: "running",
    } as SubagentRow;
    render(<SubagentCardView row={cardRow} ctx={ctx} />);
    fireEvent.click(screen.getByRole("button", { name: t("subagent.open") }));
    expect(openTab).toHaveBeenCalledWith("run-2", "agent-2", "probe"); // title=人读描述（2026-12-04 拍板）
  });

  // ── 派发卡（2026-12-04 十二修，用户拍板「一张脸全折叠」）──────────────────
  // 行面 = 状态盘+描述+工种+箭头（点行折/展，与读文件行同交互）；展开 = 调用结果 +
  // 任务内容；动作（👁/⏹）住展开体。派发失败不再落通用卡画整墙参数（用户截图指认）。
  // 2026-12-05 十三修：收据块废「·」连行→henira-param-list 一行一词；状态行只记
  // 最新一笔（停止者词 > 出错 > 终态词 > 已启动），完结卡也写词（已完成）。
  const dispatchRow: ToolRow = {
    kind: "tool",
    rowId: "t:t1:3:call-d1",
    rowSeq: 10,
    turn: "t1",
    step: 3,
    callId: "call-d1",
    name: "subagent",
    status: "error",
    input: JSON.stringify({
      name: "disk-scout",
      description: "扫描C盘可迁移空间",
      agent: "general-purpose",
      prompt: "你是磁盘侦察兵。任务：只读扫描。",
    }),
    output: { content: "并发已满（8/8）", isError: true, durationMs: 5 },
  };

  it("派发卡：折着只有 描述/工种/箭头（无参数墙），展开才有 调用结果+任务内容", () => {
    const ctx = fixtureCtx();
    const { container } = render(<SubagentDispatchCard row={dispatchRow} ctx={ctx} />);
    expect(screen.getByText("扫描C盘可迁移空间")).toBeDefined();
    expect(screen.getByText("general-purpose")).toBeDefined();
    expect(screen.queryByText(t("subagent.dispatch.receipt"))).toBeNull();
    expect(screen.queryByText(t("tool.params"))).toBeNull(); // 参数墙绝迹
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    expect(screen.getByText(t("subagent.dispatch.receipt"))).toBeDefined();
    const list = container.querySelector(".henira-param-list")?.textContent ?? "";
    expect(list).toContain(t("subagent.dispatch.status")); // 一行一词：状态/任务名称/失败信息
    expect(list).toContain(t("subagent.dispatch.notStarted"));
    expect(list).toContain(t("subagent.dispatch.description"));
    expect(list).toContain(t("subagent.dispatch.failInfo"));
    expect(list).toContain("并发已满（8/8）");
    expect(container.textContent).toContain(t("subagent.dispatch.code"));
    expect(container.textContent).toContain("disk-scout");
    // 任务内容嵌套折：头可见、prompt 收着，点开才见
    expect(screen.getByText(t("subagent.dispatch.task"))).toBeDefined();
    expect(screen.queryByText("你是磁盘侦察兵。任务：只读扫描。")).toBeNull();
    fireEvent.click(screen.getByText(t("subagent.dispatch.task")));
    expect(screen.getByText("你是磁盘侦察兵。任务：只读扫描。")).toBeDefined();
  });

  it("派发卡：配对 start 行 → 展开体给 已启动/子会话/耗时，👁 走宿主门面", () => {
    const openTab = vi.fn();
    const base = fixtureCtx();
    (base.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const ctx = fixtureCtx({
      client: base.client,
      host: { ...base.host, openSubagentTab: openTab },
    });
    const partner = {
      kind: "subagent",
      rowId: "s:t1:call-d2",
      rowSeq: 11,
      turn: "t1",
      step: 3,
      callId: "call-d2",
      name: "disk-scout",
      agent: "general-purpose",
      description: "扫描C盘可迁移空间",
      childSessionId: "run-d2",
      status: "completed",
      durationMs: 94_400,
      usage: { inputTokens: 1000, outputTokens: 20 },
    } as SubagentRow;
    const settled: ToolRow = {
      ...dispatchRow,
      rowId: "t:t1:3:call-d2",
      callId: "call-d2",
      status: "done",
      output: { content: "", isError: false, durationMs: 5 },
    };
    const { container } = render(
      <SubagentDispatchCard row={settled} ctx={ctx} partner={partner} />,
    );
    expect(container.querySelector(".henira-subagent-state--ok")).not.toBeNull(); // 活态盘 ✓
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    const list = container.querySelector(".henira-param-list")?.textContent ?? "";
    expect(list).toContain(t("subagent.status.completed")); // 状态行=最新一笔：完结卡写已完成
    expect(list).toContain(t("subagent.dispatch.child"));
    expect(list).toContain("run-d2");
    expect(list).toContain(t("subagent.dispatch.description"));
    expect(container.textContent).toContain("1 分 34 秒"); // 时长=已工作同款格式（九修）
    fireEvent.click(screen.getByRole("button", { name: t("subagent.open") }));
    expect(openTab).toHaveBeenCalledWith("run-d2", "disk-scout", "扫描C盘可迁移空间");
  });

  it("派发卡：运行中展开体有 ⏹，停止失败当场露错（不吞错）", async () => {
    const ctx = fixtureCtx();
    (ctx.client as unknown as Record<string, unknown>).interruptSubagent = vi
      .fn()
      .mockRejectedValue(new Error("subagent not found"));
    const { container } = render(
      <SubagentDispatchCard
        row={{
          ...dispatchRow,
          rowId: "t:t1:3:call-d3",
          callId: "call-d3",
          status: "done",
          output: { content: "", isError: false, durationMs: 5 },
        }}
        ctx={ctx}
        partner={{
          kind: "subagent",
          rowId: "s:t1:call-d3",
          rowSeq: 12,
          turn: "t1",
          step: 3,
          callId: "call-d3",
          name: "disk-scout",
          agent: "general-purpose",
          description: "扫描C盘可迁移空间",
          childSessionId: "run-d3",
          status: "running",
        }}
      />,
    );
    expect(container.querySelector(".henira-subagent-state--run")).not.toBeNull();
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    expect(container.querySelector(".henira-param-list")?.textContent ?? "").toContain(
      t("subagent.dispatch.started"),
    ); // 运行卡状态行=已启动
    fireEvent.click(screen.getByRole("button", { name: t("subagent.stop") }));
    await waitFor(() =>
      expect(container.querySelector(".henira-subagent-error")?.textContent).toContain(
        "subagent not found",
      ),
    );
  });

  it("派发卡：停止词优先——被用户停的卡状态行=由用户停止（不回落已取消/已启动）", () => {
    const ctx = fixtureCtx();
    const { container } = render(
      <SubagentDispatchCard
        row={{
          ...dispatchRow,
          rowId: "t:t1:3:call-d4",
          callId: "call-d4",
          status: "done",
          output: { content: "", isError: false, durationMs: 5 },
        }}
        ctx={ctx}
        partner={{
          kind: "subagent",
          rowId: "s:t1:call-d4",
          rowSeq: 13,
          turn: "t1",
          step: 3,
          callId: "call-d4",
          name: "disk-scout",
          agent: "general-purpose",
          description: "扫描C盘可迁移空间",
          childSessionId: "run-d4",
          status: "cancelled",
          stoppedBy: "user",
          durationMs: 1000,
        }}
      />,
    );
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    const list = container.querySelector(".henira-param-list")?.textContent ?? "";
    expect(list).toContain(t("subagent.stoppedBy.user")); // 只记最新一笔：停止者词压过状态词
    expect(list).not.toContain(t("subagent.dispatch.started"));
    expect(list).not.toContain(t("subagent.status.cancelled"));
  });

  it("子代理面板（十四修）：行=派发卡本卡——折面只有描述/工种，展开体有 👁/⏹；停止失败当场露错；已结算卡无停止钮", async () => {
    const ctx = fixtureCtx();
    const agents = [
      {
        name: "run-a",
        agent: "general-purpose",
        description: "在跑",
        status: "running",
        childSessionId: "run-a-id",
        startedAt: 1,
      },
      {
        name: "done-b",
        agent: "general-purpose",
        description: "完事",
        status: "completed",
        childSessionId: "done-b-id",
        startedAt: 1,
        endedAt: 2,
      },
    ];
    (ctx.client as unknown as Record<string, unknown>).listSubagents = vi
      .fn()
      .mockResolvedValue({ running: 1, limit: 8, queued: 0, agents });
    (ctx.client as unknown as Record<string, unknown>).interruptSubagent = vi
      .fn()
      .mockRejectedValue(new Error("subagent not found"));
    (ctx.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const { container } = render(<SubagentsPanelView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText("在跑")).toBeDefined());
    // 十四修：折面不露代号/动作（与时间线一像素不差）；代号收进展开体收据
    expect(screen.queryByText("run-a")).toBeNull();
    const triggers = container.querySelectorAll(".henira-row-trigger");
    fireEvent.click(triggers[0] as Element); // 展开运行中卡（首张 = run-a）
    const stop = screen.getByRole("button", { name: t("subagent.stop") });
    expect(stop.classList.contains("henira-subagent-body-action")).toBe(true);
    expect(stop.querySelector("svg")).not.toBeNull();
    expect(stop.textContent).toContain(t("subagent.stop"));
    const view = screen.getByRole("button", { name: t("subagent.open") });
    expect(view.classList.contains("henira-subagent-body-action")).toBe(true);
    expect(view.querySelector("svg")).not.toBeNull();
    fireEvent.click(stop);
    await waitFor(() =>
      expect(container.querySelector(".henira-subagent-error")?.textContent).toContain(
        "subagent not found",
      ),
    );
    const cards = container.querySelectorAll(".henira-subagent-dispatch");
    expect(cards.length).toBe(2);
    fireEvent.click(triggers[1] as Element); // 展开已结算卡
    // 已结算卡展开体无停止钮（运行卡的 ⏹ 不掺判——卡内 scope）
    expect(cards[1]?.querySelector(`button[aria-label='${t("subagent.stop")}']`)).toBeNull();
  });

  // 2026-12-04 用户指认：右栏面板行没有「由用户停止」（信息在协议/服务件/面板行三层各断一处，
  // 已逐层补：SubagentInfo.stoppedBy → list() 投影 → 两处共用 SubagentRow 渲染）
  it("子代理行：面板与时间线卡都露停止来源（stoppedBy）", async () => {
    const ctx = fixtureCtx();
    const agents = [
      {
        name: "stop-u",
        agent: "general-purpose",
        description: "被停的",
        status: "cancelled",
        childSessionId: "stop-u-id",
        startedAt: 1,
        endedAt: 3,
        stoppedBy: "user",
        usage: { inputTokens: 100, outputTokens: 50 },
      },
    ];
    (ctx.client as unknown as Record<string, unknown>).listSubagents = vi
      .fn()
      .mockResolvedValue({ running: 0, limit: 8, queued: 0, agents });
    (ctx.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const { container } = render(<SubagentsPanelView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText("被停的")).toBeDefined());
    // 十四修：停止来源进收据（折着不露，展开看）——与派发卡十三修口径同源
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    const panelList = container.querySelector(".henira-param-list")?.textContent ?? "";
    expect(panelList).toContain(t("subagent.stoppedBy.user"));
    // 时间线卡同源同形
    const cardRow = {
      kind: "subagent",
      rowId: "r:9",
      rowSeq: 9,
      turn: "t1",
      step: 0,
      callId: "call-9",
      name: "stop-u",
      agent: "general-purpose",
      description: "被停的",
      childSessionId: "stop-u-id",
      status: "cancelled",
      stoppedBy: "user",
      usage: { inputTokens: 100, outputTokens: 50 },
    } as SubagentRow;
    const cardRender = render(<SubagentCardView row={cardRow} ctx={ctx} />);
    expect(cardRender.container.querySelector(".henira-subagent-stoppedby")?.textContent).toBe(
      t("subagent.stoppedBy.user"),
    );
    // 2026-12-04 用户指认「又丢信息了」：工种是行内容，两处都必须可见
    // （十四修面板折面 primary 槽 = 派发卡折面同位）；用量悬停兜底——行内不得再有 .henira-subagent-usage
    const panelCard = container.querySelector(".henira-subagent-dispatch");
    expect(panelCard?.querySelector(".henira-row-primary")?.textContent).toBe("general-purpose");
    expect(container.querySelector(".henira-subagent-usage")).toBeNull();
    expect(cardRender.container.querySelector(".henira-subagent-kind")?.textContent).toBe(
      "general-purpose",
    );
    expect(cardRender.container.querySelector(".henira-subagent-usage")).toBeNull();
  });

  // 2026-12-04 用户令：行内时长与回合尾「已工作」同款（formatWorkDuration，中文单位最多两段）
  it("子代理行：时长显示 n天n时n分n秒（同「已工作」格式），两处同形", async () => {
    const ctx = fixtureCtx();
    const agents = [
      {
        name: "dur-1",
        agent: "general-purpose",
        description: "时长格式",
        status: "completed",
        childSessionId: "dur-1-id",
        startedAt: 0,
        endedAt: 94_400, // 94.4s → 「1 分 34 秒」
        usage: { inputTokens: 10, outputTokens: 5 },
      },
    ];
    (ctx.client as unknown as Record<string, unknown>).listSubagents = vi
      .fn()
      .mockResolvedValue({ running: 0, limit: 8, queued: 0, agents });
    (ctx.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const { container } = render(<SubagentsPanelView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText("时长格式")).toBeDefined());
    fireEvent.click(container.querySelector(".henira-row-trigger") as Element);
    expect(container.querySelector(".henira-param-list")?.textContent ?? "").toContain(
      "1 分 34 秒",
    );
    // 时间线卡同源同形
    const cardRow = {
      kind: "subagent",
      rowId: "r:10",
      rowSeq: 10,
      turn: "t1",
      step: 0,
      callId: "call-10",
      name: "dur-1",
      agent: "general-purpose",
      description: "时长格式",
      childSessionId: "dur-1-id",
      status: "completed",
      durationMs: 94_400,
      usage: { inputTokens: 10, outputTokens: 5 },
    } as SubagentRow;
    const cardRender = render(<SubagentCardView row={cardRow} ctx={ctx} />);
    expect(cardRender.container.querySelector(".henira-subagent-duration")?.textContent).toBe(
      "1 分 34 秒",
    );
  });

  // 2026-12-04 十修（用户拍板）：面板分页——首屏 20 条（最新在前），「加载更多」每次 +20，
  // 到底后按钮消失；shownCount 跨 2s 轮询保持
  it("子代理面板：分页首屏 20 条 + 加载更多", async () => {
    const ctx = fixtureCtx();
    const agents = Array.from({ length: 45 }, (_, i) => ({
      name: `p-${i}`,
      agent: "general-purpose",
      description: `分页 ${i}`,
      status: "completed",
      childSessionId: `p-${i}-id`,
      startedAt: 1_700_000_000_000 + i,
      endedAt: 1_700_000_000_000 + i + 1_000,
    })).reverse(); // 服务端契约：创建时间倒序（最新在前）；面板不排序只翻页
    (ctx.client as unknown as Record<string, unknown>).listSubagents = vi
      .fn()
      .mockResolvedValue({ running: 0, limit: 8, queued: 0, agents });
    (ctx.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const { container } = render(<SubagentsPanelView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText("分页 44")).toBeDefined());
    // 创建时间倒序：最新（p-44）在首屏，最老（p-0）未进页（十四修：折面露描述）
    expect(screen.queryByText("分页 0")).toBeNull();
    expect(container.querySelectorAll(".henira-subagent-dispatch")).toHaveLength(20);
    // 十一修：头右端「已加载 N/M」随翻页走（N=已渲染、M=全量）
    expect(screen.getByText("已加载 20/45")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("subagent.loadMore") }));
    expect(container.querySelectorAll(".henira-subagent-dispatch")).toHaveLength(40);
    expect(screen.getByText("已加载 40/45")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("subagent.loadMore") }));
    expect(container.querySelectorAll(".henira-subagent-dispatch")).toHaveLength(45);
    expect(screen.getByText("已加载 45/45")).toBeDefined();
    expect(screen.queryByRole("button", { name: t("subagent.loadMore") })).toBeNull();
  });
});
