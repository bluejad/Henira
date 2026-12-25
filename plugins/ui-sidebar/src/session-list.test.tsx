// @vitest-environment jsdom
// session-list.test（拆包批 5 随包搬入）：SessionList 域内行为（自 web-ui parts.test 搬入；夹具自包含——composerTree/座位件经 ui-composer devDep 测试装配）。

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
import { SessionList } from "./session-list.js";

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

describe("SessionList", () => {
  it("列出会话（busy 点）+ 新会话按钮走 client.createSession", async () => {
    const ctx = fixtureCtx();
    const createSession = vi.spyOn(ctx.client, "createSession");
    render(<SessionList {...ctx} />);
    expect(screen.getByText(t("dirs.title"))).toBeDefined();
    await waitFor(() => expect(screen.getAllByRole("button").length).toBeGreaterThan(1));
    const newButton = screen.getByRole("button", { name: t("sessions.new") });
    fireEvent.click(newButton);
    expect(createSession).toHaveBeenCalledOnce();
  });

  it("R176：行 store 通知不再拉列表（流式增量不碰列表）", async () => {
    const storeListeners = new Set<() => void>();
    const ctx = fixtureCtx({
      store: {
        getSession: () => ({ rows: [], state: { busy: false } }),
        subscribe: (cb: () => void) => {
          storeListeners.add(cb);
          return () => {
            storeListeners.delete(cb);
          };
        },
      },
    });
    const listSessions = vi.spyOn(ctx.client, "listSessions");
    render(<SessionList {...ctx} />);
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 100; i++) {
      for (const cb of [...storeListeners]) cb();
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(listSessions).toHaveBeenCalledTimes(1); // 首载之外零请求
    // R188：允许一条活跃标题订阅（store 标题即时换行名）；列表刷新仍不接 store 通知
    expect(storeListeners.size).toBeLessThanOrEqual(1);
  });

  it("R176：sessions.changed 信号风暴 → 250ms 去抖后恰一枪", async () => {
    const { ctx, emit } = signalFixture();
    const listSessions = vi.spyOn(ctx.client, "listSessions");
    render(<SessionList {...ctx} />);
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 10; i++) emit({ kind: "sessions.changed" });
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(listSessions).toHaveBeenCalledTimes(2); // 一束信号只发一枪
  });

  it("R176：在飞时信号只标脏，落定后恰补一枪", async () => {
    const { ctx, emit } = signalFixture();
    const pending: ((rows: SessionSummary[]) => void)[] = [];
    const listSessions = vi.spyOn(ctx.client, "listSessions").mockImplementation(
      () =>
        new Promise<SessionSummary[]>((resolve) => {
          pending.push(resolve);
        }),
    );
    render(<SessionList {...ctx} />);
    await waitFor(() => expect(pending).toHaveLength(1)); // 首载在飞
    emit({ kind: "sessions.changed" });
    await new Promise((resolve) => setTimeout(resolve, 300)); // 去抖到点：在飞 → 只标脏
    expect(pending).toHaveLength(1);
    pending[0]?.([{ id: "s-1", cwd: "C:\\demo", updatedAt: 1, busy: false }]);
    await waitFor(() => expect(pending).toHaveLength(2)); // 落定后补恰一枪
    pending[1]?.([]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(pending).toHaveLength(2); // 无更多补发
    expect(listSessions).toHaveBeenCalledTimes(2);
  });

  it("R176：列表拉取失败 → 保旧列表、不自动重试（等下个信号）", async () => {
    const { ctx, emit } = signalFixture();
    const listSessions = vi.spyOn(ctx.client, "listSessions").mockRejectedValue(new Error("boom"));
    render(<SessionList {...ctx} />);
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1));
    emit({ kind: "sessions.changed" });
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(listSessions).toHaveBeenCalledTimes(2); // 失败不重试
  });

  it("R176：state.updated 就地翻 busy 点（零列表请求）", async () => {
    const { ctx, emit } = signalFixture();
    const listSessions = vi.spyOn(ctx.client, "listSessions");
    render(<SessionList {...ctx} />);
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText(t("sessions.busy"))).toBeDefined());
    emit({
      kind: "delta",
      sessionId: "s-1",
      seq: 7,
      delta: { op: "state.updated", state: { busy: false } },
    });
    await waitFor(() => expect(screen.queryByLabelText(t("sessions.busy"))).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(listSessions).toHaveBeenCalledTimes(1); // 推送翻内存，零请求
  });

  it("D-089 等待确认徽标：pendingInteraction 有值才渲染（多张卡带计数）", async () => {
    const ctx = fixtureCtx();
    ctx.client.listSessions = async () => [
      {
        id: "s-1",
        cwd: "C:\\demo",
        updatedAt: 1,
        busy: false,
        pendingInteraction: { kind: "approval", count: 2 },
      },
      { id: "s-2", cwd: "C:\\other", updatedAt: 2, busy: false },
    ];
    render(<SessionList {...ctx} />);
    const badge = await screen.findByTitle(`${t("sessions.awaiting")} 2`);
    expect(badge.getAttribute("data-session-pending")).toBe("approval");
    expect(badge.textContent).toBe(`${t("sessions.awaiting")} 2`);
    expect(document.querySelectorAll("[data-session-pending]")).toHaveLength(1);
  });

  it("R176：sessions.changed → 新会话上屏（列表事实变重载）", async () => {
    const { ctx, emit } = signalFixture();
    const listSessions = vi
      .spyOn(ctx.client, "listSessions")
      .mockResolvedValueOnce([{ id: "s-1", cwd: "C:\\demo", updatedAt: 1, busy: false }]);
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1));
    expect(container.querySelectorAll("button.henira-session-group")).toHaveLength(1);
    emit({ kind: "sessions.changed" });
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group")).toHaveLength(2);
    });
  });

  it("点会话条目 → selectSession 回调（承重缝）", async () => {
    const selectSession = vi.fn();
    const ctx = fixtureCtx({ selectSession });
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
    });
    const item = container.querySelector(".henira-sessions li button") as HTMLButtonElement;
    fireEvent.click(item);
    expect(selectSession).toHaveBeenCalledWith("s-1");
  });

  it("按 cwd 分组：组头=目录名+计数徽标；点组头折叠/展开", async () => {
    const { container } = render(<SessionList {...fixtureCtx()} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
    });
    const headers = container.querySelectorAll("button.henira-session-group");
    expect(headers).toHaveLength(2); // demo / other 两组
    expect(container.querySelectorAll(".henira-session-count")).toHaveLength(2);
    // 初值：活跃组（demo）展开、非活跃组（other）收起 → 只有 s-1 行（本地折叠语义；
    // 种子 effect 与列表到达同批提交——等一拍再断言，R136 教训）
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1);
    });
    // 折叠 demo 组 → 其子行消失（两组都收起）
    const demoHeader = headers[0] as HTMLButtonElement;
    expect(demoHeader.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(demoHeader);
    expect(demoHeader.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(0);
    fireEvent.click(demoHeader);
    expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1); // demo 行回来（other 仍收起）
  });

  it("目录区标题行本体 = 折叠开关：点标题收起/展开整个目录列表（纯本地，不持久化——用户反馈②）", async () => {
    const { container } = render(<SessionList {...fixtureCtx()} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
    });
    const toggle = container.querySelector("button.henira-dirs-toggle") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll("button.henira-session-group")).toHaveLength(0); // 整个列表收起
    fireEvent.click(toggle);
    expect(container.querySelectorAll("button.henira-session-group")).toHaveLength(2); // 原样回来
  });

  it("活跃会话所在组自动展开（选中即见其组）", async () => {
    const ctx = fixtureCtx();
    const { container, rerender } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
    });
    // 初值：非活跃组（other）收起（种子 effect 与列表到达同一批提交，等一拍再断言）
    const other = container.querySelectorAll("button.henira-session-group")[1] as HTMLButtonElement;
    await waitFor(() => {
      expect(other.getAttribute("aria-expanded")).toBe("false");
    });
    fireEvent.click(other);
    expect(other.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2);
    fireEvent.click(other);
    expect(other.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1); // 只剩活跃组 demo 的 s-1
    // 切选 other 组会话 → 其组自动展开（sessionId 变更即确定性触发）
    rerender(<SessionList {...ctx} sessionId="s-2" />);
    await waitFor(() => {
      const header = container.querySelectorAll(
        "button.henira-session-group",
      )[1] as HTMLButtonElement;
      expect(header.getAttribute("aria-expanded")).toBe("true");
    });
    expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2);
  });

  it("目录区：登记目录驱动分组（空目录也显示）+ 未登记 cwd 补组；退化形态（宿主无方法）不渲染目录交互", async () => {
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      listDirs: async () => [
        {
          id: "d1",
          cwd: "C:\\demo",
          key: "--demo--",
          displayName: "demo",
          createdAt: 1,
          lastOpenedAt: 2,
          openCount: 1,
        },
        {
          id: "d2",
          cwd: "C:\\empty",
          key: "--empty--",
          displayName: "empty",
          createdAt: 1,
          lastOpenedAt: 3,
          openCount: 1,
        },
      ],
      addDir: async (cwd) => ({
        id: "dn",
        cwd,
        key: "--n--",
        displayName: cwd,
        createdAt: 1,
        lastOpenedAt: 1,
        openCount: 1,
      }),
      browseDirs: async (p) => ({ path: p ?? "", items: [] }),
      deleteDir: async () => {},
      deleteSession: async () => {},
    };
    const { container } = render(<SessionList {...fixtureCtx({ client })} />);
    await waitFor(() => {
      // demo（1 会话）+ empty（0 会话也显示）+ other（未登记 cwd 补组）= 3 组
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(3);
    });
    const counts = [...container.querySelectorAll(".henira-session-count")].map(
      (el) => el.textContent,
    );
    expect(counts).toEqual(["1", "0", "1"]); // 登记序 = listDirs 返回序（server 按 lastOpenedAt 排好）
    expect(screen.getByRole("button", { name: t("dirs.add") })).toBeDefined();
    expect(container.querySelector(`button[aria-label='${t("menu.newSession")}']`)).not.toBeNull();

    // 退化形态：无可选方法 → 无新增目录入口、无组内 ＋，分组照旧
    cleanup();
    const bare = fixtureCtx();
    render(<SessionList {...bare} />);
    expect(screen.queryByRole("button", { name: t("dirs.add") })).toBeNull();
  });

  it("目录行 hover ＋ → 该目录新建会话（createSession({cwd})——服务端自动登记）+ 建完即切", async () => {
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      createSession: async () => ({ id: "s-new", cwd: "C:\\demo", updatedAt: 0, busy: false }),
      listDirs: async () => [
        {
          id: "d1",
          cwd: "C:\\demo",
          key: "--demo--",
          displayName: "demo",
          createdAt: 1,
          lastOpenedAt: 2,
          openCount: 1,
        },
      ],
      addDir: async (cwd) => ({
        id: "dn",
        cwd,
        key: "--n--",
        displayName: cwd,
        createdAt: 1,
        lastOpenedAt: 1,
        openCount: 1,
      }),
      browseDirs: async (p) => ({ path: p ?? "", items: [] }),
      deleteDir: async () => {},
      deleteSession: async () => {},
    };
    const ctx = fixtureCtx({ client });
    const createSession = vi.spyOn(ctx.client, "createSession");
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(
        container.querySelector(`button[aria-label='${t("menu.newSession")}']`),
      ).not.toBeNull();
    });
    fireEvent.click(
      container.querySelector(`button[aria-label='${t("menu.newSession")}']`) as HTMLButtonElement,
    );
    expect(createSession).toHaveBeenCalledWith({ cwd: "C:\\demo" });
    // R185 活体抓的回归：组内 ＋ 只建不切（R150 只修了顶部按钮）——建完必须 selectSession
    await waitFor(() => {
      expect(ctx.selectSession).toHaveBeenCalledWith("s-new");
    });
  });

  it("右键目录 → 菜单（新建会话/复制路径/删除目录）→ 删除确认弹窗 → deleteDir(id) + 刷新", async () => {
    // 删「C:\empty」（无会话——busy 前置守卫会拦下有运行会话的目录，busy 拒绝形态在 server 侧用例锁）
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      listDirs: async () => [
        {
          id: "d1",
          cwd: "C:\\empty",
          key: "--empty--",
          displayName: "empty",
          createdAt: 1,
          lastOpenedAt: 2,
          openCount: 1,
        },
      ],
      deleteDir: async () => {},
      deleteSession: async () => {},
    };
    const ctx = fixtureCtx({ client });
    const deleteDir = vi.spyOn(ctx.client, "deleteDir");
    const listSessions = vi.spyOn(ctx.client, "listSessions");
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-group-row").length).toBe(3); // empty + demo + other
    });
    const emptyRow = [...container.querySelectorAll("button.henira-session-group")].find(
      (r) => r.getAttribute("title") === "C:\\empty",
    ) as HTMLElement;
    fireEvent.contextMenu(emptyRow);
    expect(screen.getByText(t("menu.deleteDir"))).toBeDefined();
    expect(screen.getByText(t("menu.copyPath"))).toBeDefined();
    fireEvent.click(screen.getByText(t("menu.deleteDir")));
    // 确认弹窗：标题 + 删除钮
    expect(screen.getByRole("dialog", { name: t("dirs.deleteTitle") })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    expect(deleteDir).toHaveBeenCalledWith("d1");
    // 删除后刷新（listSessions 重拉）
    await waitFor(() => expect(listSessions.mock.calls.length).toBeGreaterThan(1));
  });

  it("右键会话 → 删除项（busy 会话 disabled；非选中会话删后不动选中）→ 确认后 deleteSession(id)", async () => {
    // s-1 busy（demo 组）、s-2 idle（other 组，fixture sessionId=s-1 → s-2 非选中可删）
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      deleteSession: async () => {},
    };
    const ctx = fixtureCtx({ client });
    const deleteSession = vi.spyOn(ctx.client, "deleteSession");
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll("button.henira-session-group").length).toBe(2);
      // 种子落定信号：非活跃组（other）初值收起（index.tsx 初始折叠种子 effect）。
      // CI flake 50774545077：点击早于种子刷新时 other 还是展开态，这一下反把它折上
      // （种子前 collapsed=空集=全展开）——先等种子播完再点，不赛跑
      expect(
        container.querySelectorAll("button.henira-session-group")[1]?.getAttribute("aria-expanded"),
      ).toBe("false");
    });
    // 非活跃组（other）初值收起——先展开才有 s-2 行
    fireEvent.click(
      container.querySelectorAll("button.henira-session-group")[1] as HTMLButtonElement,
    );
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2);
    });
    const rows = container.querySelectorAll(".henira-sessions li");
    // busy 会话：菜单项 disabled + 提示
    fireEvent.contextMenu(rows[0] as HTMLElement);
    const busyItem = screen.getByRole("button", { name: t("menu.delete") });
    expect(busyItem.hasAttribute("disabled")).toBe(true);
    expect(busyItem.getAttribute("title")).toBe(t("menu.deleteBusy"));
    fireEvent.keyDown(window, { key: "Escape" }); // 关菜单
    // idle 非选中会话：删除 → 确认 → deleteSession("s-2")
    fireEvent.contextMenu(rows[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    expect(screen.getByRole("dialog", { name: t("sessions.deleteTitle") })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    expect(deleteSession).toHaveBeenCalledWith("s-2");
    // 删的不是选中会话 → 选中不被打扰（R185 收尾补的回落实现在此处不触发）
    expect(ctx.selectSession).not.toHaveBeenCalled();
  });

  it("删当前选中会话 → 同目录下一条接棒（优先于列表更靠前的别目录会话）", async () => {
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      listSessions: async () => [
        { id: "s-1", cwd: "C:\\demo", updatedAt: 3, busy: false },
        { id: "s-3", cwd: "C:\\other", updatedAt: 2, busy: false },
        { id: "s-2", cwd: "C:\\demo", updatedAt: 1, busy: false },
      ],
      deleteSession: async () => {},
    };
    const ctx = fixtureCtx({ client }); // 选中 = s-1（demo 组自动展开，列表内只有 s-1/s-2 两行）
    const deleteSession = vi.spyOn(ctx.client, "deleteSession");
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2);
    });
    fireEvent.contextMenu(container.querySelectorAll(".henira-sessions li")[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    await waitFor(() => {
      expect(deleteSession).toHaveBeenCalledWith("s-1");
    });
    await waitFor(() => {
      expect(ctx.selectSession).toHaveBeenCalledWith("s-2");
    });
  });

  it("删最后一个会话 → 选中清空（空态，不指向已删 id）", async () => {
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      listSessions: async () => [{ id: "s-1", cwd: "C:\\demo", updatedAt: 1, busy: false }],
      deleteSession: async () => {},
    };
    const ctx = fixtureCtx({ client });
    const deleteSession = vi.spyOn(ctx.client, "deleteSession");
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1);
    });
    fireEvent.contextMenu(container.querySelector(".henira-sessions li") as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    fireEvent.click(screen.getByRole("button", { name: t("menu.delete") }));
    await waitFor(() => {
      expect(deleteSession).toHaveBeenCalledWith("s-1");
    });
    await waitFor(() => {
      expect(ctx.selectSession).toHaveBeenCalledWith(null);
    });
  });

  it("跨窗口：列表刷新后选中会话消失 → 本窗口回落（同目录下一条优先）", async () => {
    let phase = 1;
    const listSessions = vi.fn(async () =>
      phase === 1
        ? [
            { id: "s-1", cwd: "C:\\demo", updatedAt: 3, busy: false },
            { id: "s-3", cwd: "C:\\other", updatedAt: 2, busy: false },
            { id: "s-2", cwd: "C:\\demo", updatedAt: 1, busy: false },
          ]
        : [
            { id: "s-3", cwd: "C:\\other", updatedAt: 2, busy: false },
            { id: "s-2", cwd: "C:\\demo", updatedAt: 1, busy: false },
          ],
    );
    const { ctx, emit } = signalFixture({
      client: { ...fixtureCtx().client, listSessions },
    });
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(2); // demo 组展开
    });
    expect(ctx.selectSession).not.toHaveBeenCalled(); // 首次装载不误清
    phase = 2;
    emit({ kind: "sessions.changed" }); // 别的窗口删了选中会话 → 本窗收到列表信号
    await waitFor(() => {
      expect(listSessions).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(ctx.selectSession).toHaveBeenCalledWith("s-2"); // 同目录下一条（不是列表首个 s-3）
    });
  });

  it("跨窗口：消失的不是选中会话 → 不动选中", async () => {
    let phase = 1;
    const listSessions = vi.fn(async () =>
      phase === 1
        ? [
            { id: "s-1", cwd: "C:\\demo", updatedAt: 2, busy: false },
            { id: "s-2", cwd: "C:\\other", updatedAt: 1, busy: false },
          ]
        : [{ id: "s-1", cwd: "C:\\demo", updatedAt: 2, busy: false }],
    );
    const { ctx, emit } = signalFixture({
      client: { ...fixtureCtx().client, listSessions },
    });
    const { container } = render(<SessionList {...ctx} />);
    await waitFor(() => {
      expect(container.querySelectorAll(".henira-sessions li")).toHaveLength(1);
    });
    phase = 2;
    emit({ kind: "sessions.changed" });
    await waitFor(() => {
      expect(listSessions).toHaveBeenCalledTimes(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ctx.selectSession).not.toHaveBeenCalled();
  });

  it("新增目录弹窗：browseDirs 树渲染 + 确认走 addDir(路径)；Escape 关闭", async () => {
    const client: HeniraClientLike = {
      ...fixtureCtx().client,
      listDirs: async () => [],
      deleteDir: async () => {},
      deleteSession: async () => {},
      browseDirs: async (p) =>
        p === "__drives__"
          ? { path: p, items: [{ name: "C:\\", path: "C:\\", type: "drive" }] }
          : {
              path: p ?? "",
              parent: "C:\\",
              items: [{ name: "work", path: "C:\\work", type: "directory" }],
            },
      addDir: async (cwd) => ({
        id: "dn",
        cwd,
        key: "--new--",
        displayName: "work",
        createdAt: 1,
        lastOpenedAt: 1,
        openCount: 1,
      }),
    };
    const ctx = fixtureCtx({ client });
    const addDir = vi.spyOn(ctx.client, "addDir");
    render(<SessionList {...ctx} />);
    fireEvent.click(await screen.findByRole("button", { name: t("dirs.add") }));
    expect(screen.getByRole("dialog", { name: t("dirs.add") })).toBeDefined();
    await waitFor(() => {
      // 盘符层懒加载到树（行文本 = 图标+名称混排，按容器文本断言）
      expect(screen.getByRole("dialog", { name: t("dirs.add") }).textContent).toContain("C:\\");
    });
    const input = screen.getByPlaceholderText(t("dirs.pathPlaceholder")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "C:\\work" } });
    fireEvent.click(screen.getByRole("button", { name: t("dirs.confirm") }));
    expect(addDir).toHaveBeenCalledWith("C:\\work");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: t("dirs.add") })).toBeNull();
  });
});
