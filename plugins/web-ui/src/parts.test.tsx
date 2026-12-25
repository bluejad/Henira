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
import { defineChainEntry } from "./chain.js";
import { zh } from "./locales/zh.js";
import { defaultPreviewViews, defaultToolViews, webUiModule } from "./module.js";
import { attachmentIdOf, looksBinary } from "./parts/attachment-kind.js";
import { ApprovalCard, ApprovalQueueCard, ApprovalSettledRow } from "./parts/approval-card.js";
import { parseCompactCommand, useCommandFace } from "./parts/command-face.js";
import { Composer } from "./parts/composer.js";
import { AttachmentRail } from "./parts/composer-attachments.js";
import {
  approvalTakeover,
  ComposerDock,
  pruneAnswered,
  questionTakeover,
} from "./parts/composer-dock.js";
import { ContextUsageButton } from "./parts/context-usage.js";
import { ReasoningView } from "./parts/conversation/reasoning.js";
import { CompactionView } from "./parts/conversation/rows.js";
import {
  SubagentCardView,
  SubagentSessionView,
  SubagentsPanelView,
} from "./parts/conversation/subagent.js";
import { SubagentDispatchCard } from "./parts/conversation/subagent-dispatch.js";
import { Conversation } from "./parts/conversation.js";
import { HeniraSelect } from "./parts/dropdown.js";
import { GoalDock } from "./parts/goal-dock.js";
import { LayoutFrame } from "./parts/layout-frame.js";
import { ModelSeat } from "./parts/model-seat.js";
import { ModelSelect } from "./parts/model-select.js";
import { PermissionRuleLine } from "./parts/permission-rule.js";
import { PreviewBody } from "./parts/preview.js";
import { QuestionCard } from "./parts/question-card.js";
import { QueueDock } from "./parts/queue-dock.js";
import { QueuePanel } from "./parts/queue-panel.js";
import { RightPanel } from "./parts/right-panel.js";
import { SessionList } from "./parts/session-list.js";
import { SettingsModal } from "./parts/settings-modal.js";
import { SubagentDock } from "./parts/subagent-dock.js";
import { TodoDock } from "./parts/todo-dock.js";
import { AskUserCard, McpCard, ReadCard, WebFetchCard, WebSearchCard } from "./parts/tool-cards.js";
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
} from "./types.js";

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

describe("Composer", () => {
  it("Enter 发送走 client.prompt；busy+空草稿 显示停止", async () => {
    const ctx = fixtureCtx();
    const prompt = vi.spyOn(ctx.client, "prompt");
    const { container } = renderComposer(ctx);
    const area = composerAreaOf(container);
    await typeComposer(area, "你好");
    fireEvent.keyDown(area, { key: "Enter" });
    expect(prompt).toHaveBeenCalledWith("s-1", "你好", {
      modelId: undefined,
      reasoningEffort: undefined,
      permissionMode: "ask",
    });
    // busy 形态（store 契约=rows 引用稳定：快照提出闭包，getSnapshot 每次新对象会让 useSyncExternalStore 死循环）
    const busyRows: Row[] = [];
    const busyCtx = fixtureCtx({
      store: {
        getSession: () => ({ rows: busyRows, state: { busy: true } }),
        subscribe: () => () => {},
      },
    });
    cleanup();
    renderComposer(busyCtx);
    expect(screen.getByRole("button", { name: t("composer.stop") })).toBeDefined();
    // R182：忙态常驻提示退场，占位改为排队文案
    expect(composerAreaOf(screen).getAttribute("data-placeholder")).toBe(
      t("composer.placeholder.queue"),
    );
  });

  it("R182 占位三态：空会话=新提问 / 有历史=追问 / 忙=排队", () => {
    const placeholderOf = (container: HTMLElement): string =>
      composerAreaOf(container).getAttribute("data-placeholder") ?? "";
    const empty = renderComposer(fixtureCtx());
    expect(placeholderOf(empty.container)).toBe(t("composer.placeholder"));
    empty.unmount();
    const historyRow: Row = {
      kind: "user",
      rowId: "u:1",
      rowSeq: 1,
      turn: "t-1",
      text: "问",
      source: "send",
    };
    const historyRows = [historyRow];
    const history = renderComposer(
      fixtureCtx({
        store: {
          getSession: () => ({ rows: historyRows, state: { busy: false } }),
          subscribe: () => () => {},
        },
      }),
    );
    expect(placeholderOf(history.container)).toBe(t("composer.placeholder.followUp"));
    history.unmount();
    const busy = renderComposer(
      fixtureCtx({
        store: {
          getSession: () => ({ rows: historyRows, state: { busy: true } }),
          subscribe: () => () => {},
        },
      }),
    );
    expect(placeholderOf(busy.container)).toBe(t("composer.placeholder.queue"));
  });

  it("R182 chain 槽通用选举：非审批条目同样接管，fallback bar 隐藏但挂载", () => {
    const entry = defineChainEntry<unknown, { key: string; label: string }>({
      id: "demo",
      priority: 0,
      select: () => ({ key: "demo-1", label: "接管件" }),
      Component: DemoTakeover,
    });
    const ctx = dockCtx();
    const { container } = render(
      <ComposerDock {...ctx} chains={new Map([["composer.takeover", [entry]]])} />,
    );
    expect(screen.getByTestId("demo-takeover").textContent).toBe("接管件");
    expect(
      (container.querySelector(".henira-composer-bar-slot") as HTMLElement).style.display,
    ).toBe("none");
    cleanup();
    // 无条目当选 → fallback 输入栏可见
    const plain = render(<ComposerDock {...dockCtx()} />);
    expect(
      (plain.container.querySelector(".henira-composer-bar-slot") as HTMLElement).style.display,
    ).toBe("");
  });

  it("ZCode 语义：忙+有草稿=发送钮（排队插话）而非停止——点击发送走 prompt（E1：忙时钮文案=排队发送）", async () => {
    const ctx = fixtureCtx();
    const promptSpy = vi.spyOn(ctx.client, "prompt");
    const busyRows: Row[] = [];
    const busyCtx = fixtureCtx({
      ...ctx,
      store: {
        getSession: () => ({ rows: busyRows, state: { busy: true } }),
        subscribe: () => () => {},
      },
    });
    const { container } = renderComposer(busyCtx);
    const area = composerAreaOf(container);
    await typeComposer(area, "排队的话");
    // 有草稿 → 停止钮不在场，发送钮点亮（E1：忙时 aria-label=排队发送）
    expect(screen.queryByRole("button", { name: t("composer.stop") })).toBeNull();
    const send = screen.getByRole("button", { name: t("composer.queueSend") });
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() =>
      expect(promptSpy).toHaveBeenCalledWith("s-1", "排队的话", {
        steer: undefined,
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
  });

  it("E1 发送模式：Ctrl+Enter=插话入队（prompt 携带 steer:true）；普通 Enter 照旧", async () => {
    const ctx = fixtureCtx();
    const promptSpy = vi.spyOn(ctx.client, "prompt");
    const { container } = renderComposer(ctx);
    const area = composerAreaOf(container);
    await typeComposer(area, "插话的话");
    fireEvent.keyDown(area, { key: "Enter", ctrlKey: true });
    await waitFor(() =>
      expect(promptSpy).toHaveBeenCalledWith("s-1", "插话的话", {
        steer: true,
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
    await typeComposer(area, "普通的话");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(promptSpy).toHaveBeenCalledWith("s-1", "普通的话", {
        steer: undefined,
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
  });

  it("E1 排队卡：忙时队列可见（静音列表，无标题/计数头），steer 条目带插话徽章；空队列不渲染", () => {
    const queue = [
      { id: "q1", kind: "prompt" as const, text: "第一条排队", steer: false },
      { id: "q2", kind: "prompt" as const, text: "插话条目", steer: true },
    ];
    const queueCtx = fixtureCtx({
      store: {
        getSession: () => ({ rows: [] as Row[], state: { busy: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const { container } = render(<QueuePanel ctx={queueCtx} />);
    // 2026-12-14 用户拍板：排队改胶囊——默认收起，胶囊只显示计数
    const pill = container.querySelector(".henira-queue-pill") as HTMLButtonElement;
    expect(pill).not.toBeNull();
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(pill.textContent).toContain("排队 2 条");
    expect(container.querySelector(".henira-queue-panel")).toBeNull();
    fireEvent.click(pill);
    expect(container.querySelector(".henira-queue-panel")).not.toBeNull();
    expect(screen.getByRole("list", { name: t("composer.queue.title") })).toBeDefined();
    expect(screen.getByText("第一条排队")).toBeDefined();
    expect(screen.getByText(t("composer.queue.badgeSteer"))).toBeDefined();
    expect(container.querySelectorAll(".henira-queue-row")).toHaveLength(2);
    expect(container.querySelector(".henira-queue-head")).toBeNull();
    expect(container.querySelector(".henira-queue-count")).toBeNull();
    // 空队列 → null
    const emptyCtx = fixtureCtx();
    const empty = render(<QueuePanel ctx={emptyCtx} />);
    expect(empty.container.querySelector(".henira-queue-dock")).toBeNull();
  });

  it("M5 二修（四家对齐）：notice 不进排队面板——纯 notice 队列整面板不渲染", () => {
    // ZCode/CC 排队期通知藏在用户视线外；进场后走通知行。2026-12-03 前的「待进场」卡无四家先例
    const queue: QueuedPrompt[] = [
      {
        id: "n1",
        kind: "notice",
        text: '<subagent-result name="agent-1" status="completed">…</subagent-result>',
        steer: false,
        source: "subagent-settled",
      },
      { id: "n2", kind: "notice", text: "stall", steer: false, source: "subagent-stall" },
      { id: "q1", kind: "prompt", text: "真人排队", steer: false },
    ];
    const mixed = fixtureCtx({
      store: {
        getSession: () => ({ rows: [] as Row[], state: { busy: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const shown = render(<QueuePanel ctx={mixed} />);
    fireEvent.click(shown.container.querySelector(".henira-queue-pill")!);
    expect(screen.getByText("真人排队")).toBeDefined();
    expect(shown.container.querySelectorAll(".henira-queue-row")).toHaveLength(1);

    const onlyNoticeQueue = queue.slice(0, 2);
    const onlyNotices = fixtureCtx({
      store: {
        // getSnapshot 必须返回稳定引用——slice 提到闭包外（内联每次新数组会死循环）
        getSession: () => ({
          rows: [] as Row[],
          state: { busy: true, queue: onlyNoticeQueue },
        }),
        subscribe: () => () => {},
      },
    });
    const none = render(<QueuePanel ctx={onlyNotices} />);
    expect(none.container.querySelector(".henira-queue-dock")).toBeNull();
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

  it("D-092 压缩队列项：显示 /compact + 压缩徽章、不可编辑；压缩中（无回合 busy）面板照常可见", async () => {
    const queue: QueuedPrompt[] = [
      { id: "q-c", kind: "compact", text: "/compact", steer: false, instructions: "保留决定" },
    ];
    const ctx = fixtureCtx({
      store: {
        getSession: () => ({ rows: [], state: { busy: false, compacting: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const { container } = render(<QueuePanel ctx={ctx} onEdit={vi.fn()} />);
    fireEvent.click(container.querySelector(".henira-queue-pill")!);
    expect(screen.getByText("/compact")).toBeDefined();
    expect(screen.getByText(t("composer.queue.badgeCompact"))).toBeDefined();
    // 压缩项没有可回填正文：编辑钮不渲染
    expect(screen.queryByRole("button", { name: t("composer.queue.edit") })).toBeNull();
    expect(container.querySelector(".henira-queue-row")).not.toBeNull();
    // 删除/立即发送仍可用
    expect(screen.getByRole("button", { name: t("composer.queue.sendNow") })).toBeDefined();
    expect(screen.getByRole("button", { name: t("composer.queue.delete") })).toBeDefined();
  });

  it("E1 排队卡操作：立即发送钮调 promoteQueueEntry；删除调 removeQueueEntry；编辑回填草稿并删条目", async () => {
    const queue = [{ id: "q9", kind: "prompt" as const, text: "被操作条目", steer: false }];
    const ctx = fixtureCtx();
    const promoteSpy = vi.spyOn(ctx.client, "promoteQueueEntry");
    const removeSpy = vi.spyOn(ctx.client, "removeQueueEntry");
    const onEdit = vi.fn();
    const busyCtx = fixtureCtx({
      ...ctx,
      store: {
        getSession: () => ({ rows: [], state: { busy: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const first = render(<QueuePanel ctx={busyCtx} onEdit={onEdit} />);
    fireEvent.click(first.container.querySelector(".henira-queue-pill")!);
    fireEvent.click(screen.getByRole("button", { name: t("composer.queue.sendNow") }));
    await waitFor(() => expect(promoteSpy).toHaveBeenCalledWith("s-1", "q9"));
    fireEvent.click(screen.getByRole("button", { name: t("composer.queue.edit") }));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledWith("s-1", "q9"));
    expect(onEdit).toHaveBeenCalledWith("被操作条目");
    fireEvent.click(screen.getByRole("button", { name: t("composer.queue.delete") }));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledTimes(2));
    first.unmount();
    // 闲时未冻结 + 队列非空 = 回合末冲刷瞬态窗口 → 不渲染（防每对回合间面板闪现）
    const idleCtx = fixtureCtx({
      ...ctx,
      store: {
        getSession: () => ({ rows: [], state: { busy: false, queue } }),
        subscribe: () => () => {},
      },
    });
    const idle = render(<QueuePanel ctx={idleCtx} />);
    expect(idle.container.querySelector(".henira-queue-dock")).toBeNull();
    idle.unmount();
    // 旧嵌入方缺 promoteQueueEntry → 立即发送钮禁用（不崩）
    const { promoteQueueEntry: _omitPromote, ...clientWithoutPromote } = ctx.client;
    const legacyCtx = fixtureCtx({
      ...ctx,
      client: clientWithoutPromote as HeniraClientLike,
      store: {
        getSession: () => ({ rows: [], state: { busy: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const legacy = render(<QueuePanel ctx={legacyCtx} />);
    fireEvent.click(legacy.container.querySelector(".henira-queue-pill")!);
    expect(
      (screen.getByRole("button", { name: t("composer.queue.sendNow") }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    legacy.unmount();
    // 冻结（paused）态可见：立即发送钮三态都可点（闲时 preempt = no-op 直接发这条）
    const pausedCtx = fixtureCtx({
      ...ctx,
      store: {
        getSession: () => ({ rows: [], state: { busy: false, queuePaused: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const pausedView = render(<QueuePanel ctx={pausedCtx} />);
    fireEvent.click(pausedView.container.querySelector(".henira-queue-pill")!);
    expect(
      (screen.getByRole("button", { name: t("composer.queue.sendNow") }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("E1 中断冻结：头部切「队列已暂停」+「继续发送」钮（调 resumeQueue；client 缺方法时禁用）", async () => {
    const queue = [{ id: "q1", kind: "prompt" as const, text: "冻结条目", steer: false }];
    const ctx = fixtureCtx();
    const resumeSpy = vi.spyOn(ctx.client, "resumeQueue");
    const pausedCtx = fixtureCtx({
      ...ctx,
      store: {
        getSession: () => ({ rows: [], state: { busy: false, queuePaused: true, queue } }),
        subscribe: () => () => {},
      },
    });
    const view = render(<QueuePanel ctx={pausedCtx} />);
    fireEvent.click(view.container.querySelector(".henira-queue-pill")!);
    expect(screen.getByText(t("composer.queue.pausedTitle"))).toBeDefined();
    const resumeBtn = screen.getByRole("button", { name: t("composer.queue.resume") });
    fireEvent.click(resumeBtn);
    await waitFor(() => expect(resumeSpy).toHaveBeenCalledWith("s-1"));
    // 旧嵌入方缺 resumeQueue → 继续钮禁用（不崩）
    const { resumeQueue: _omit, ...clientWithoutResume } = ctx.client;
    const legacyCtx = fixtureCtx({
      ...ctx,
      client: clientWithoutResume as HeniraClientLike,
      store: {
        getSession: () => ({ rows: [], state: { busy: false, queuePaused: true, queue } }),
        subscribe: () => () => {},
      },
    });
    view.unmount();
    const legacyView = render(<QueuePanel ctx={legacyCtx} />);
    fireEvent.click(legacyView.container.querySelector(".henira-queue-pill")!);
    expect(
      (screen.getByRole("button", { name: t("composer.queue.resume") }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("prompt 失败不静默：草稿回填 + 行内错误提示", async () => {
    const ctx = fixtureCtx();
    vi.spyOn(ctx.client, "prompt").mockRejectedValueOnce(new Error("boom"));
    const { container } = renderComposer(ctx);
    const area = composerAreaOf(container);
    await typeComposer(area, "会失败的话");
    fireEvent.keyDown(area, { key: "Enter" });
    const hint = await screen.findByRole("alert");
    expect(hint.textContent).toBe(t("composer.sendFailed"));
    // 草稿回填经 ComposerInput 的 effect 落 DOM：alert 先现身后文本可能还差一拍（CI 偶发实测）
    await waitFor(() => expect(composerAreaOf(container).textContent).toBe("会失败的话"));
  });

  it("模型选择器（弹层）：按厂商分组清单；选择=会话级绑定记忆（不写全局 settings）；「管理模型…」开设置弹窗", async () => {
    const putSettings = vi.fn().mockResolvedValue({ version: 1 });
    const updateUiState = vi.fn();
    const openSettings = vi.fn();
    const ctx = fixtureCtx({
      updateUiState,
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "deepseek/deepseek-v4-flash" }),
        listModels: async () => ({
          providers: {
            deepseek: {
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
            zhipuai: {
              models: [
                {
                  id: "glm-5.3-flash",
                  name: "GLM-5.3-Flash",
                  contextWindow: 1000000,
                  reasoning: true,
                },
              ],
            },
          },
        }),
        putSettings,
      },
      openSettings,
    });
    const { container } = renderComposer(ctx);
    const trigger = (await screen.findByRole("button", {
      name: t("composer.model"),
    })) as HTMLButtonElement;
    // 触发钮显示模型显示名（厂商 id 不进按钮）
    await waitFor(() => expect(trigger.textContent).toContain("DeepSeek V4 Flash"));
    expect(trigger.textContent).not.toContain("deepseek/");
    fireEvent.click(trigger);
    const listbox = await screen.findByRole("listbox", { name: t("composer.model") });
    expect(listbox.textContent).toContain("zhipuai"); // 按厂商分组
    // 条目可访问名 = 显示名+徽章排——按 title 定位完整 id
    fireEvent.click(screen.getByRole("option", { name: "DeepSeek Flash" }));
    // 笔 6 语义：composer 选择 = 会话绑定（ui-state 记忆），全局默认归设置弹窗·模型管理页
    expect(updateUiState).toHaveBeenCalledWith({ model: "deepseek/deepseek-flash" });
    expect(putSettings).not.toHaveBeenCalled();
    // 底部「管理模型…」→ openSettings("models")
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: t("composer.manageModels") }));
    expect(openSettings).toHaveBeenCalledWith("models");
    void container;
  });
});

describe("输入座位四席 + Composer API（R183）", () => {
  const readyClient = (): HeniraClientLike => ({
    ...fixtureCtx().client,
    getSettings: async () => ({ version: 1 }),
    listModels: async () => ({ providers: {} }),
  });

  it("composer.model 单槽：官方席渲染模型触发钮；顶替件拿同一 API（写会话绑定）", () => {
    const updateUiState = vi.fn();
    const ctx = dockCtx({ updateUiState, client: readyClient() });
    const official = render(<ComposerDock {...ctx} />);
    expect(screen.getByRole("button", { name: t("composer.model") })).toBeDefined();
    official.unmount();

    const slots = new Map(ctx.slots);
    slots.set("composer.model", [ModelSeatProbe]);
    render(<ComposerDock {...ctx} slots={slots} />);
    expect(screen.queryByRole("button", { name: t("composer.model") })).toBeNull(); // 官方席已让位
    fireEvent.click(screen.getByRole("button", { name: "empty" }));
    expect(updateUiState).toHaveBeenCalledWith({ model: "probe/model" });
  });

  it("composer.left / composer.right：追加件在工具排渲染，经 API 写草稿/聚焦/发送", async () => {
    const updateUiState = vi.fn();
    const ctx = dockCtx({ updateUiState });
    const prompt = vi.spyOn(ctx.client, "prompt");
    const slots = new Map(ctx.slots);
    slots.set("composer.left", [LeftSeatProbe]);
    slots.set("composer.right", [RightSeatProbe]);
    const { container } = render(<ComposerDock {...ctx} slots={slots} />);
    fireEvent.click(screen.getByRole("button", { name: "左席" }));
    const area = composerAreaOf(container);
    expect(area.textContent).toBe("左席插入"); // 草稿真源在运行时（外部草稿回填落 DOM）
    expect(updateUiState).toHaveBeenCalledWith({ draft: "左席插入" }); // setDraft 双写（审查 P3⑦）
    expect(document.activeElement).toBe(area); // api.focus() 落输入框
    fireEvent.click(screen.getByRole("button", { name: "闲" }));
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "右席发送", {
        steer: undefined,
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
  });

  it("工具排 DOM 顺序：权限 chip → 模型席 → 左追加位 → 右追加位 → 发送钮（审查 P3⑦ + D-080）", () => {
    const ctx = dockCtx({ client: readyClient() });
    const slots = new Map(ctx.slots);
    slots.set("composer.left", [LeftSeatProbe]);
    slots.set("composer.right", [RightSeatProbe]);
    const { container } = render(<ComposerDock {...ctx} slots={slots} />);
    const bar = container.querySelector(".henira-composer-bar") as HTMLElement;
    const children = [...bar.children];
    // 权限 chip（D-080）恒为工具排第一件（引擎安全语义直通控件，非槽）
    expect(children[0]?.classList.contains("henira-permission")).toBe(true);
    const seats = children.filter((el) => el.classList.contains("henira-composer-seat"));
    expect(seats.length).toBe(3); // 模型/左/右（各一件；官方 bar 不再另开座位）
    expect(seats[0]?.querySelector(`button[aria-label="${t("composer.model")}"]`)).not.toBeNull();
    expect(seats[1]?.textContent).toContain("左席");
    expect(seats[2]?.textContent).toContain("闲");
    const sendIndex = children.findIndex((el) => el.classList.contains("henira-icon-round"));
    expect(sendIndex).toBeGreaterThan(children.indexOf(seats[2] as Element));
  });

  it("宿主无设置方法：模型席 null 时座位 wrapper 无子节点（:empty 退场，不占 8px gap——审查 P3⑧）", () => {
    const ctx = dockCtx(); // fixtureCtx 无 getSettings/listModels → settingsReady=false
    const { container } = render(<ComposerDock {...ctx} />);
    const emptySeat = [...container.querySelectorAll(".henira-composer-seat")].find(
      (el) => el.childNodes.length === 0,
    );
    expect(emptySeat).toBeDefined(); // 无子节点 = composer/00-shell.css 的 :empty 规则命中
  });

  it("composer.dock：排队面板在 bar 外；审批接管时 dock 仍可见、bar 槽隐藏；dock 件拿审批面", () => {
    const approvalRow = {
      kind: "approval",
      rowId: "p:r-1",
      turn: "t-1",
      step: 1,
      requestId: "r-1",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    const queue = [{ id: "q1", kind: "prompt" as const, text: "排队的话", steer: false }];
    // 快照引用必须稳定（useSyncExternalStore 语义：每次新数组会死循环）
    const approvalRows: Row[] = [approvalRow];
    const sessionState = { busy: true, queue };
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows: approvalRows, state: sessionState }),
        subscribe: () => () => {},
      },
    });
    const slots = new Map(ctx.slots);
    slots.set("composer.dock", [QueueDock, DockProbe]);
    const { container } = render(<ComposerDock {...ctx} slots={slots} />);

    const barSlot = container.querySelector(".henira-composer-bar-slot") as HTMLElement;
    const queueEl = container.querySelector(".henira-queue-dock") as HTMLElement;
    expect(barSlot.style.display).toBe("none"); // 接管中
    expect(queueEl).not.toBeNull();
    expect(barSlot.contains(queueEl)).toBe(false); // 排队面板不在被隐藏的 bar 子树里
    expect(screen.getByTestId("dock-probe-state").textContent).toBe("pending"); // API 审批面

    // 乐观摘卡：dock 条目点决定 → pending 让位（bar 回来）；settle 结果不影响本断言
    fireEvent.click(screen.getByRole("button", { name: "dock决定" }));
    expect(screen.getByTestId("dock-probe-state").textContent).toBe("none");
    expect(barSlot.style.display).toBe("");
  });

  it("审查修复：乐观已答不再吞发送；接管时排队编辑禁用；回焦不被 dock textarea 抢走", async () => {
    const approvalRow = {
      kind: "approval",
      rowId: "p:r-1",
      turn: "t-1",
      step: 1,
      requestId: "r-1",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    const approvalRows: Row[] = [approvalRow];
    const sessionState = {
      busy: true,
      queue: [{ id: "q1", kind: "prompt" as const, text: "排队的话", steer: false }],
    };
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows: approvalRows, state: sessionState }),
        subscribe: () => () => {},
      },
    });
    const prompt = vi.spyOn(ctx.client, "prompt");
    // settle 挂起 = 乐观窗口：answered 已置、行仍 pending（卡已离场、bar 已回来）
    vi.spyOn(ctx.client, "settleApproval").mockImplementation(() => new Promise(() => {}));
    const slots = new Map(ctx.slots);
    slots.set("composer.dock", [QueueDock, DockAreaProbe]);
    const { container } = render(<ComposerDock {...ctx} slots={slots} />);

    // 接管中：排队编辑钮禁用（bar 隐藏，编辑会写进看不见的草稿）
    fireEvent.click(container.querySelector(".henira-queue-pill")!);
    expect(
      (screen.getByRole("button", { name: t("composer.queue.edit") }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(screen.getByText(t("approval.allow"))); // 乐观摘卡，settle 不回
    const barSlot = container.querySelector(".henira-composer-bar-slot") as HTMLElement;
    await waitFor(() => expect(barSlot.style.display).toBe(""));
    // bar 回来 → 编辑恢复
    expect(
      (screen.getByRole("button", { name: t("composer.queue.edit") }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    // 回焦到登记输入面，不是 composer.dock 里的 textarea
    const area = composerAreaOf(container);
    await waitFor(() => expect(document.activeElement).toBe(area));

    // 乐观已答后发送不再被兜底吞掉（审查 P2）
    await typeComposer(area, "接着说");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "接着说", {
        steer: undefined,
        modelId: undefined,
        reasoningEffort: undefined,
        permissionMode: "ask",
      }),
    );
  });

  it("pruneAnswered：settled 的 id 出集合、仍 pending 的保留；无变化返回原引用（审查 P3④）", () => {
    const pendingApproval = {
      kind: "approval",
      rowId: "p:r1",
      turn: "t-1",
      step: 1,
      requestId: "r1",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    const settledApproval = {
      ...pendingApproval,
      rowId: "p:r2",
      requestId: "r2",
      status: "settled",
    } as ApprovalRow;
    const pendingQuestion = {
      kind: "question",
      rowId: "q:r3",
      turn: "t-1",
      step: 1,
      requestId: "r3",
      questions: [{ id: "q1", question: "?" }],
      status: "pending",
    } as QuestionRow;

    const answered = new Set(["r1", "r2", "r3"]);
    const next = pruneAnswered(answered, [pendingApproval, settledApproval, pendingQuestion]);
    expect([...next].sort()).toEqual(["r1", "r3"]); // r2 已 settled → 裁掉（集合不再无限增长）

    const unchanged = new Set(["r1"]);
    expect(pruneAnswered(unchanged, [pendingApproval])).toBe(unchanged); // 引用不变，空转不渲染
    expect([...pruneAnswered(unchanged, [])]).toEqual([]); // 行清空 → 集合清空
  });

  it("接管出现不夺座位外焦点（审查 P3③）：在设置弹窗输入时审批到达不拽走", () => {
    let rows: Row[] = [];
    const listeners = new Set<() => void>();
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows, state: { busy: true } }),
        subscribe: (cb) => {
          listeners.add(cb);
          return () => {
            listeners.delete(cb);
          };
        },
      },
    });
    const approvalRow = {
      kind: "approval",
      rowId: "p:r-1",
      turn: "t-1",
      step: 1,
      requestId: "r-1",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    render(
      <>
        <input aria-label="设置项" />
        <ComposerDock {...ctx} />
      </>,
    );
    const outside = screen.getByLabelText("设置项") as HTMLInputElement;
    outside.focus();
    expect(document.activeElement).toBe(outside);
    act(() => {
      rows = [approvalRow];
      for (const cb of [...listeners]) cb();
    });
    expect(document.querySelector(".henira-composer-takeover")).not.toBeNull(); // 卡已出现
    expect(document.activeElement).toBe(outside); // 焦点仍在设置项
  });

  it("接管出现且焦点在 body → 接管容器获焦（守门不误伤常规路径）", () => {
    let rows: Row[] = [];
    const listeners = new Set<() => void>();
    const ctx = dockCtx({
      store: {
        getSession: () => ({ rows, state: { busy: true } }),
        subscribe: (cb) => {
          listeners.add(cb);
          return () => {
            listeners.delete(cb);
          };
        },
      },
    });
    const approvalRow = {
      kind: "approval",
      rowId: "p:r-1",
      turn: "t-1",
      step: 1,
      requestId: "r-1",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    render(<ComposerDock {...ctx} />);
    act(() => {
      rows = [approvalRow];
      for (const cb of [...listeners]) cb();
    });
    const takeover = document.querySelector(".henira-composer-takeover") as HTMLElement;
    expect(takeover).not.toBeNull();
    // D-088 起审批卡自聚焦第 1 行：dock 把焦点送进座位后，卡内立刻把焦点落到选中行
    expect(takeover.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(
      takeover.querySelector(".henira-approval-option.is-selected"),
    );
  });
});

describe("提问卡（R184）", () => {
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

  function questionCtx(
    rows: Row[],
    state: { busy: boolean; queue?: QueuedPrompt[] } = {
      busy: true,
    },
  ) {
    return dockCtx({
      store: {
        getSession: () => ({ rows, state }),
        subscribe: () => () => {},
      },
    });
  }

  it("接管出现后焦点落在提问卡内——卡级键盘通道当场可达（不被接管容器回焦盖掉，R185）", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn(async () => true);
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;
    // 卡级 onKeyDown（Enter/Esc/Arrow）只在焦点位于卡内时可达；dock 父级 effect 后跑，
    // 若无条件 focus 接管容器就会把卡的自聚焦顶掉——键盘提示全成假话
    expect(card.contains(document.activeElement)).toBe(true);
  });

  it("点选后焦点留在选项上——Space 连选 / ↓ 逐项依赖选项焦点（R185）", () => {
    const multiRow = {
      ...questionRow,
      requestId: "r-focus",
      rowId: "q:r-focus",
      questions: [
        {
          id: "a",
          question: "要哪些能力？",
          multiSelect: true,
          options: [{ label: "搜索" }, { label: "写作" }],
        },
      ],
    } as QuestionRow;
    const ctx = questionCtx([multiRow]);
    ctx.client.settleQuestion = vi.fn(async () => true);
    render(<ComposerDock {...ctx} />);
    const first = screen.getAllByRole("checkbox")[0] as HTMLButtonElement;
    first.focus();
    fireEvent.click(first);
    // 点击处理器不得把焦点收回卡容器：否则 ArrowDown 的 indexOf 见 -1，永远跳回第一项
    expect(document.activeElement).toBe(first);
  });

  it("单选点选 = 选中并提交（单题）：只带一个答案来源；乐观摘卡后 bar 回来", async () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    const { container } = render(<ComposerDock {...ctx} />);
    const barSlot = container.querySelector(".henira-composer-bar-slot") as HTMLElement;
    expect(barSlot.style.display).toBe("none"); // 提问接管

    // R192：单选点选与键盘 Enter 同路径（选中即推进；单题 = 提交）
    fireEvent.click(screen.getByRole("option", { name: /甲/ }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-q", [{ id: "q1", selected: ["甲"] }]);
    await waitFor(() => expect(barSlot.style.display).toBe(""));
  });

  it("单选：先填自定义再点选项——自定义被清空，载荷只有选项", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    render(<ComposerDock {...ctx} />);

    const custom = screen.getByPlaceholderText(t("question.customPlaceholder"));
    fireEvent.change(custom, { target: { value: "丙" } });
    fireEvent.click(screen.getByRole("option", { name: /甲/ }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-q", [{ id: "q1", selected: ["甲"] }]);
  });

  it("单选互斥：输入自定义清空已选项（提交只有一个答案来源）", () => {
    const two = {
      ...questionRow,
      requestId: "r-exclusive",
      rowId: "q:r-exclusive",
      questions: [
        { id: "a", question: "第一题？", options: [{ label: "甲" }, { label: "乙" }] },
        { id: "b", question: "第二题？" },
      ],
    } as QuestionRow;
    const rows: Row[] = [two];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;

    // 点选项甲 = 选中并推进到第二题；Esc 回第一题后甲仍选中
    fireEvent.click(screen.getByRole("option", { name: /甲/ }));
    expect(screen.getByText("第二题？")).toBeDefined();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.getByRole("option", { name: /甲/ }).getAttribute("aria-selected")).toBe("true");

    // 输入自定义 → 选项被清空；自定义行显示「已选」态
    const custom = screen.getByPlaceholderText(t("question.customPlaceholder"));
    fireEvent.change(custom, { target: { value: "丙" } });
    expect(screen.getByRole("option", { name: /甲/ }).getAttribute("aria-selected")).toBe("false");
    expect(container.querySelector(".henira-question-custom.is-selected")).not.toBeNull();

    fireEvent.keyDown(custom, { key: "Enter", ctrlKey: true });
    expect(settle).toHaveBeenCalledWith("s-1", "r-exclusive", [
      { id: "a", selected: [], custom: "丙" },
      { id: "b", selected: [] },
    ]);
  });

  it("多选：选项与自定义可并存（互斥只作用于单选）", () => {
    const multi = {
      ...questionRow,
      requestId: "r-coexist",
      rowId: "q:r-coexist",
      questions: [
        {
          id: "a",
          question: "要哪些能力？",
          multiSelect: true,
          options: [{ label: "搜索" }, { label: "写作" }],
        },
      ],
    } as QuestionRow;
    const rows: Row[] = [multi];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    render(<ComposerDock {...ctx} />);

    fireEvent.click(screen.getByRole("checkbox", { name: /搜索/ }));
    const custom = screen.getByPlaceholderText(t("question.customPlaceholder"));
    fireEvent.change(custom, { target: { value: "还要总结" } });
    // 多选：自定义行 = 勾选框（有内容即勾选），与上面的选项行同形
    expect(
      document.querySelector(".henira-question-custom.is-selected .henira-question-check.is-on"),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("question.submit") }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-coexist", [
      { id: "a", selected: ["搜索"], custom: "还要总结" },
    ]);
  });

  it("多题导航常驻页头（← 页码 →）：首题上一题禁用、footer 不随翻页长按钮", () => {
    const two = {
      ...questionRow,
      requestId: "r-nav",
      rowId: "q:r-nav",
      questions: [
        { id: "a", question: "第一题？", options: [{ label: "甲" }, { label: "乙" }] },
        { id: "b", question: "第二题？" },
      ],
    } as QuestionRow;
    const rows: Row[] = [two];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn(async () => true);
    const { container } = render(<ComposerDock {...ctx} />);
    const head = container.querySelector(".henira-question-head") as HTMLElement;
    const foot = container.querySelector(".henira-question-foot") as HTMLElement;
    expect(head.querySelector(".henira-question-nav")).not.toBeNull();
    expect(foot.querySelector(".henira-question-nav")).toBeNull();
    expect(foot.querySelectorAll("button").length).toBe(2); // 取消 + 继续（不因翻页增删）
    const prev = head.querySelector(
      `[aria-label="${t("question.previous")}"]`,
    ) as HTMLButtonElement;
    const next = head.querySelector(`[aria-label="${t("question.next")}"]`) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(head.textContent).toContain("1 / 2");
    expect(foot.textContent).toContain(t("question.continue"));

    fireEvent.click(next);
    expect(head.textContent).toContain("2 / 2");
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(true);
    expect(foot.querySelectorAll("button").length).toBe(2);
  });

  it("单选聚焦项未选时按提交：自动补选聚焦项（焦点即意图）", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;

    fireEvent.keyDown(card, { key: "ArrowDown" }); // 焦点落到甲，但未选中
    fireEvent.click(screen.getByRole("button", { name: t("question.submit") }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-q", [{ id: "q1", selected: ["甲"] }]);
  });

  it("单选聚焦项按继续：补选写回草稿（回退上一题仍选中）", () => {
    const two = {
      ...questionRow,
      requestId: "r-auto-persist",
      rowId: "q:r-auto-persist",
      questions: [
        { id: "a", question: "第一题？", options: [{ label: "甲" }, { label: "乙" }] },
        { id: "b", question: "第二题？" },
      ],
    } as QuestionRow;
    const rows: Row[] = [two];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn(async () => true);
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;

    fireEvent.keyDown(card, { key: "ArrowDown" }); // 焦点落到甲
    fireEvent.click(screen.getByRole("button", { name: t("question.continue") }));
    expect(screen.getByText("第二题？")).toBeDefined();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.getByRole("option", { name: /甲/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("焦点回到卡本体：不再按旧聚焦项补选（空选 = 跳过）", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;

    fireEvent.keyDown(card, { key: "ArrowDown" }); // 聚焦甲
    fireEvent.focus(card); // 焦点回卡本体（点空白区/换题同形）
    fireEvent.click(screen.getByRole("button", { name: t("question.submit") }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-q", [{ id: "q1", selected: [] }]);
  });

  it("自定义输入 ↑↓ 可离开输入框回到选项", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn(async () => true);
    render(<ComposerDock {...ctx} />);
    const custom = screen.getByPlaceholderText(
      t("question.customPlaceholder"),
    ) as HTMLTextAreaElement;
    const options = screen.getAllByRole("option") as HTMLButtonElement[];
    custom.focus();
    fireEvent.keyDown(custom, { key: "ArrowUp" });
    expect(document.activeElement).toBe(options[1]); // 自定义是末位 → 向上 = 最后一个选项
    fireEvent.keyDown(options[1] as HTMLButtonElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(custom);
  });

  it("D-089 Tab 围栏：卡容器/选项/自定义输入/页脚都在卡内循环", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn(async () => true);
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;
    const options = screen.getAllByRole("option") as HTMLButtonElement[];
    const custom = screen.getByPlaceholderText(
      t("question.customPlaceholder"),
    ) as HTMLTextAreaElement;
    const cancel = screen.getByRole("button", {
      name: t("question.cancel"),
    }) as HTMLButtonElement;
    const submit = screen.getByRole("button", {
      name: t("question.submit"),
    }) as HTMLButtonElement;

    act(() => card.focus());
    fireEvent.keyDown(card, { key: "Tab" });
    expect(document.activeElement).toBe(options[0]); // 卡容器 Tab = 第一项（不跳页头/页脚）
    fireEvent.keyDown(options[0] as HTMLButtonElement, { key: "Tab" });
    expect(document.activeElement).toBe(options[1]);
    fireEvent.keyDown(options[1] as HTMLButtonElement, { key: "Tab" });
    expect(document.activeElement).toBe(custom); // 选项循环末尾 = 自定义输入
    fireEvent.keyDown(custom, { key: "Tab" });
    expect(document.activeElement).toBe(cancel); // 自定义 Tab = 页脚（ZCode 原生顺序，仍在卡内）
    fireEvent.keyDown(cancel, { key: "Tab" });
    expect(document.activeElement).toBe(submit);
    fireEvent.keyDown(submit, { key: "Tab" });
    expect(document.activeElement).toBe(options[0]); // 页脚 Tab 回第一项，出不了卡
    fireEvent.keyDown(options[0] as HTMLButtonElement, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(custom); // Shift+Tab 反向循环
  });

  it("多选 + 分页 + 自定义输入：下一页 Enter 提交，答案按题对齐", async () => {
    const multi = {
      ...questionRow,
      requestId: "r-m",
      rowId: "q:r-m",
      questions: [
        {
          id: "a",
          question: "要哪些能力？",
          multiSelect: true,
          options: [{ label: "搜索" }, { label: "写作" }],
        },
        { id: "b", question: "补充说明？" },
      ],
    } as QuestionRow;
    const rows: Row[] = [multi];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    render(<ComposerDock {...ctx} />);

    fireEvent.click(screen.getByRole("checkbox", { name: /搜索/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /写作/ }));
    fireEvent.click(screen.getByRole("button", { name: t("question.continue") }));
    // 第二题：纯文本题（自定义输入直接成答案）
    const custom = screen.getByPlaceholderText(
      t("question.customPlaceholder"),
    ) as HTMLTextAreaElement;
    expect(custom.maxLength).toBe(QUESTION_CUSTOM_MAX); // 自由文本上限与协议同源（R186）
    fireEvent.change(custom, { target: { value: "都要" } });
    fireEvent.keyDown(custom, { key: "Enter" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-m", [
      { id: "a", selected: ["搜索", "写作"] },
      { id: "b", selected: [], custom: "都要" },
    ]);
  });

  it("多选连点两下（同一批事件）不互相覆盖——函数式更新（活体实锤）", () => {
    const multi = {
      ...questionRow,
      requestId: "r-batch",
      rowId: "q:r-batch",
      questions: [
        {
          id: "a",
          question: "要哪些能力？",
          multiSelect: true,
          options: [{ label: "搜索" }, { label: "写作" }],
        },
      ],
    } as QuestionRow;
    const rows: Row[] = [multi];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    render(<ComposerDock {...ctx} />);
    const boxes = screen.getAllByRole("checkbox") as HTMLButtonElement[];
    // 同一批里连点两下：闭包里的 drafts 都是旧值，必须函数式合并
    act(() => {
      boxes[0]?.click();
      boxes[1]?.click();
    });
    fireEvent.click(screen.getByRole("button", { name: t("question.submit") }));
    expect(settle).toHaveBeenCalledWith("s-1", "r-batch", [
      { id: "a", selected: ["搜索", "写作"] },
    ]);
  });

  it("Esc：后续题回上一题、首题取消整个请求；IME 组合中 Enter 不推进", () => {
    const two = {
      ...questionRow,
      questions: [
        { id: "a", question: "第一题？", options: [{ label: "是" }, { label: "否" }] },
        { id: "b", question: "第二题？" },
      ],
    } as QuestionRow;
    const rows: Row[] = [two];
    const ctx = questionCtx(rows);
    const settle = vi.fn(async () => true);
    ctx.client.settleQuestion = settle;
    const { container } = render(<ComposerDock {...ctx} />);
    const card = container.querySelector(".henira-question") as HTMLElement;
    // 翻到第二题
    fireEvent.click(screen.getByRole("button", { name: t("question.continue") }));
    expect(screen.getByText("第二题？")).toBeDefined();
    // Esc → 回上一题（不是取消）
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.getByText("第一题？")).toBeDefined();
    expect(settle).not.toHaveBeenCalled();
    // IME 组合中的 Enter 不推进
    fireEvent.keyDown(card, { key: "Enter", isComposing: true });
    expect(screen.getByText("第一题？")).toBeDefined();
    // 首题 Esc → 取消整个请求
    fireEvent.keyDown(card, { key: "Escape" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-q", { cancelled: true });
  });

  it("提问压过审批（dsh precedence）：答完提问后审批卡才浮出", async () => {
    const approvalRow = {
      kind: "approval",
      rowId: "p:r-a",
      turn: "t-1",
      step: 1,
      requestId: "r-a",
      toolName: "demo-write",
      status: "pending",
    } as ApprovalRow;
    const rows: Row[] = [approvalRow, questionRow];
    const ctx = questionCtx(rows);
    ctx.client.settleQuestion = vi.fn((): Promise<boolean> => new Promise(() => {}));
    render(<ComposerDock {...ctx} />);
    expect(screen.getByRole("dialog", { name: t("question.title") })).toBeDefined();
    expect(screen.queryByText(t("approval.title"))).toBeNull();
    // 提交（空选 = 跳过）→ 乐观摘卡；settle 不回、行仍 pending——提示卡已离场即让位
    fireEvent.click(screen.getByRole("button", { name: t("question.submit") }));
    await waitFor(() => expect(screen.getByText(t("approval.title"))).toBeDefined());
  });

  it("接管期间排队编辑禁用（提问与审批同一判据）", () => {
    const rows: Row[] = [questionRow];
    const ctx = questionCtx(rows, {
      busy: true,
      queue: [{ id: "q-1", kind: "prompt" as const, text: "排队的话", steer: false }],
    });
    render(<ComposerDock {...ctx} />);
    fireEvent.click(document.querySelector(".henira-queue-pill")!);
    expect(
      (screen.getByRole("button", { name: t("composer.queue.edit") }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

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

  it("QuestionCard 直接渲染：无写入通道（旧宿主）时提交禁用", () => {
    const ctx = fixtureCtx({ client: { ...fixtureCtx().client, settleQuestion: undefined } });
    render(<QuestionCard row={questionRow} ctx={ctx} />);
    expect(
      (screen.getByRole("button", { name: t("question.submit") }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(t("question.unsupported"))).toBeDefined();
  });
});

describe("ApprovalCard", () => {
  const pendingRow = {
    kind: "approval",
    rowId: "p:r-1",
    turn: "t-1",
    step: 1,
    requestId: "r-1",
    toolName: "demo-write",
    status: "pending",
  } as ApprovalRow;

  it("pending 显示允许/拒绝；点击走 settleApproval", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    fireEvent.click(screen.getByText(t("approval.allow")));
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once");
  });

  it("非 bash 工具三选项：点未选中行只选中、再点才裁决（D-088）；本会话允许带 scope:'session'（E6）", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    const sessionAllow = screen.getByText(t("approval.sessionAllow")).closest("button");
    if (sessionAllow === null) throw new Error("session allow button missing");
    fireEvent.click(sessionAllow);
    expect(settle).not.toHaveBeenCalled(); // 第一下只移动选中
    expect(sessionAllow.classList.contains("is-selected")).toBe(true);
    const allow = screen.getByText(t("approval.allow")).closest("button");
    expect(allow?.classList.contains("is-selected")).toBe(false); // 首行退选（D-088 截图缺口）
    fireEvent.click(sessionAllow);
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "session");
  });

  it("R198 bash 带命令：本会话/本项目都落精确命令（scope 分别 session/project）", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    expect(screen.queryByText(t("approval.sessionAllow"))).toBeNull(); // 工具级文案不出现
    const sessionAllow = screen.getByText(t("approval.sessionAllowCommand")).closest("button");
    if (sessionAllow === null) throw new Error("session command button missing");
    fireEvent.click(sessionAllow); // 选中 → 裁决（D-088）
    fireEvent.click(sessionAllow);
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "session");

    cleanup(); // 点击即进入 settling（选项退场）——项目级选项重挂一张卡验证
    const projectCtx = fixtureCtx();
    const projectSettle = vi.spyOn(projectCtx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={projectCtx}
      />,
    );
    const projectAllow = screen.getByText(t("approval.projectAllowCommand")).closest("button");
    if (projectAllow === null) throw new Error("project command button missing");
    fireEvent.click(projectAllow);
    fireEvent.click(projectAllow);
    expect(projectSettle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "project");
  });

  it("R198 bash 无命令：不提供会话/项目选项（工具级 bash 放行过宽）", () => {
    const ctx = fixtureCtx();
    render(<ApprovalCard row={{ ...pendingRow, toolName: "bash" } as ApprovalRow} ctx={ctx} />);
    expect(screen.getByText(t("approval.allow"))).toBeDefined();
    expect(screen.queryByText(t("approval.sessionAllow"))).toBeNull();
    expect(screen.queryByText(t("approval.sessionAllowCommand"))).toBeNull();
    expect(screen.queryByText(t("approval.projectAllowCommand"))).toBeNull();
  });

  it("D-087 write/edit 带路径：会话/项目都落「此路径」；无路径时只留一次/拒绝", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            toolName: "write",
            args: { file_path: "src/a.ts", content: "x" },
          } as ApprovalRow
        }
        ctx={ctx}
      />,
    );
    expect(screen.queryByText(t("approval.sessionAllow"))).toBeNull(); // 工具级文案不出现
    const sessionAllow = screen.getByText(t("approval.sessionAllowPath")).closest("button");
    if (sessionAllow === null) throw new Error("session path button missing");
    fireEvent.click(sessionAllow);
    fireEvent.click(sessionAllow);
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "session");

    cleanup(); // 点击即进入 settling——项目级选项重挂一张卡验证
    const projectCtx = fixtureCtx();
    const projectSettle = vi.spyOn(projectCtx.client, "settleApproval");
    render(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            toolName: "write",
            args: { file_path: "src/a.ts", content: "x" },
          } as ApprovalRow
        }
        ctx={projectCtx}
      />,
    );
    const projectAllow = screen.getByText(t("approval.projectAllowPath")).closest("button");
    if (projectAllow === null) throw new Error("project path button missing");
    fireEvent.click(projectAllow);
    fireEvent.click(projectAllow);
    expect(projectSettle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "project");

    cleanup();
    const bareCtx = fixtureCtx();
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "write", args: {} } as ApprovalRow}
        ctx={bareCtx}
      />,
    );
    expect(screen.queryByText(t("approval.sessionAllowPath"))).toBeNull();
    expect(screen.queryByText(t("approval.projectAllowPath"))).toBeNull();
    expect(screen.getByText(t("approval.deny"))).toBeDefined();
  });

  it("D-087 拒绝说明：独立输入行；输入后回车 = 拒绝 + 说明；点拒绝也带草稿；Esc 只失焦", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    expect(input).toBeDefined();
    fireEvent.change(input, { target: { value: "  用 pnpm  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "rejected", undefined, "用 pnpm");

    cleanup();
    const denyCtx = fixtureCtx();
    const denySettle = vi.spyOn(denyCtx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={denyCtx} />);
    fireEvent.change(screen.getByLabelText(t("approval.feedbackAria")), {
      target: { value: "换个做法" },
    });
    const deny = screen.getByText(t("approval.deny")).closest("button");
    if (deny === null) throw new Error("deny button missing");
    fireEvent.click(deny); // 先选中（D-088）
    fireEvent.click(deny); // 再裁决——草稿一并带上
    expect(denySettle).toHaveBeenCalledWith("s-1", "r-1", "rejected", undefined, "换个做法");

    cleanup();
    const escCtx = fixtureCtx();
    const escSettle = vi.spyOn(escCtx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={escCtx} />);
    const escInput = screen.getByLabelText(t("approval.feedbackAria"));
    escInput.focus();
    fireEvent.keyDown(escInput, { key: "Escape" });
    expect(escSettle).not.toHaveBeenCalled();
  });

  it("D-088 选中态：默认第 1 行；↓ 移动选中与焦点；Enter 裁决选中行", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const allow = screen.getByText(t("approval.allow")).closest("button");
    const session = screen.getByText(t("approval.sessionAllowCommand")).closest("button");
    if (allow === null || session === null) throw new Error("options missing");
    expect(allow.classList.contains("is-selected")).toBe(true); // 默认选中第 1 行
    await waitFor(() => expect(document.activeElement).toBe(allow)); // RAF 自聚焦落位
    fireEvent.keyDown(allow, { key: "ArrowDown" });
    expect(session.classList.contains("is-selected")).toBe(true);
    expect(allow.classList.contains("is-selected")).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(session)); // 焦点跟随选中
    fireEvent.keyDown(session, { key: "Enter" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "session");
  });

  it("D-088 说明框聚焦即选中末行、首行退选（截图缺口回归锁）", () => {
    const ctx = fixtureCtx();
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    const allow = screen.getByText(t("approval.allow")).closest("button");
    const row = input.closest(".henira-approval-feedback");
    if (allow === null || row === null) throw new Error("rows missing");
    act(() => input.focus());
    expect(row.classList.contains("is-selected")).toBe(true);
    expect(allow.classList.contains("is-selected")).toBe(false);
    // 同屏只允许一个选中行
    const options = document.querySelectorAll(".henira-approval-option.is-selected");
    expect(options).toHaveLength(0);
  });

  it("D-088 常驻确认钮：说明行为空时禁用、填写后发送拒绝说明；选中选项时裁决该选项", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    act(() => input.focus());
    const confirm = screen.getByRole("button", {
      name: t("approval.confirm"),
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true); // 说明行选中 + 空内容 = 不可确认
    fireEvent.change(input, { target: { value: " 先看下日志 " } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "rejected", undefined, "先看下日志");

    cleanup();
    const onceCtx = fixtureCtx();
    const onceSettle = vi.spyOn(onceCtx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={onceCtx} />);
    fireEvent.click(screen.getByRole("button", { name: t("approval.confirm") }));
    expect(onceSettle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once"); // 默认选中第 1 行
  });

  it("D-089 ↑↓ 从说明框移出：焦点跟随选中回选项（R206 焦点滞留回归）", async () => {
    const ctx = fixtureCtx();
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    const deny = screen.getByText(t("approval.deny")).closest("button");
    if (deny === null) throw new Error("deny missing");
    act(() => input.focus());
    expect(input.closest(".henira-approval-feedback")?.classList.contains("is-selected")).toBe(
      true,
    );
    fireEvent.keyDown(input, { key: "ArrowUp" });
    await waitFor(() => expect(document.activeElement).toBe(deny));
    expect(deny.classList.contains("is-selected")).toBe(true);
    fireEvent.keyDown(deny, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("D-089 Tab 围栏：选项/说明框循环，确认钮上 Tab 回选中行（不出卡）", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const allow = screen.getByText(t("approval.allow")).closest("button");
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    const confirm = screen.getByRole("button", { name: t("approval.confirm") });
    if (allow === null) throw new Error("allow missing");
    await waitFor(() => expect(document.activeElement).toBe(allow)); // RAF 自聚焦落位
    // 首行 Shift+Tab 回说明行（撤掉 D-088 的边界放行——ZCode 普通审批窗没有上方控件）
    fireEvent.keyDown(allow, { key: "Tab", shiftKey: true });
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.closest(".henira-approval-feedback")?.classList.contains("is-selected")).toBe(
      true,
    );
    // 说明框 Tab 回第 1 行，不落到确认钮
    fireEvent.keyDown(input, { key: "Tab" });
    await waitFor(() => expect(document.activeElement).toBe(allow));
    expect(allow.classList.contains("is-selected")).toBe(true);
    // 用户先点确认钮再按 Tab：卡根兜底回选中行，且不裁决
    act(() => confirm.focus());
    fireEvent.keyDown(confirm, { key: "Tab" });
    expect(document.activeElement).toBe(allow);
    expect(settle).not.toHaveBeenCalled();
  });

  it("D-089 首帧焦点不依赖 RAF（后台标签页 rAF 停摆仍落在选中行）", () => {
    const ctx = fixtureCtx();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    try {
      render(
        <ApprovalCard
          row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
          ctx={ctx}
        />,
      );
      const allow = screen.getByText(t("approval.allow")).closest("button");
      if (allow === null) throw new Error("allow missing");
      expect(document.activeElement).toBe(allow);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("D-089 焦点由接管容器转投后，↑↓ 仍跟随选中（e2e 实锤回归）", async () => {
    const ctx = fixtureCtx();
    render(
      <div className="henira-composer-takeover" tabIndex={-1}>
        <ApprovalCard
          row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
          ctx={ctx}
        />
      </div>,
    );
    const host = document.querySelector(".henira-composer-takeover") as HTMLElement;
    const allow = screen.getByText(t("approval.allow")).closest("button");
    const sessionPath = screen.getByText(t("approval.sessionAllowCommand")).closest("button");
    if (allow === null || sessionPath === null) throw new Error("options missing");
    // dock 晚到：容器获焦 → 卡内 focusin 转投（这条路径不会设置首帧标志，旧实现会让
    // ArrowDown 只改选中不跟焦点——D-088 e2e 实锤）
    act(() => {
      host.focus();
      host.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    await waitFor(() => expect(document.activeElement).toBe(allow));
    fireEvent.keyDown(allow, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(sessionPath));
  });

  it("D-088 数字键：1..N 直接裁决、N+1 聚焦说明行（不裁决）", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const allow = screen.getByText(t("approval.allow")).closest("button");
    if (allow === null) throw new Error("allow missing");
    fireEvent.keyDown(allow, { key: "3" }); // 第 3 行 = 本项目允许此命令
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "project");

    cleanup();
    const selectCtx = fixtureCtx();
    const selectSettle = vi.spyOn(selectCtx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={selectCtx}
      />,
    );
    const allowAgain = screen.getByText(t("approval.allow")).closest("button");
    if (allowAgain === null) throw new Error("allow missing");
    fireEvent.keyDown(allowAgain, { key: "5" }); // 末位说明行：只聚焦
    expect(selectSettle).not.toHaveBeenCalled();
    const feedbackRow = screen
      .getByLabelText(t("approval.feedbackAria"))
      .closest(".henira-approval-feedback");
    expect(feedbackRow?.classList.contains("is-selected")).toBe(true);
  });

  it("D-088 座位内全局键：body 上 Enter 确认选中行、Esc 拒绝；卡外按钮不抢", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <>
        <ApprovalCard row={pendingRow} ctx={ctx} />
        <button type="button" aria-label="probe">
          probe
        </button>
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText("probe"), { key: "Enter" });
    fireEvent.keyDown(screen.getByLabelText("probe"), { key: "Escape" });
    expect(settle).not.toHaveBeenCalled(); // 卡外按钮走自己的行为
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "rejected");
  });

  it("R206 审查：默认焦点在首行选项按钮时 Esc 仍拒绝（按钮不吞 Esc）", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    const allow = screen.getByText(t("approval.allow")).closest("button");
    if (allow === null) throw new Error("option missing");
    await waitFor(() => expect(document.activeElement).toBe(allow));
    fireEvent.keyDown(allow, { key: "Escape" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "rejected");
  });

  it("R206 审查：Ctrl/Cmd/Alt+数字不裁决（系统快捷键不误放行）", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    const allow = screen.getByText(t("approval.allow")).closest("button");
    if (allow === null) throw new Error("option missing");
    fireEvent.keyDown(allow, { key: "1", ctrlKey: true });
    fireEvent.keyDown(allow, { key: "2", metaKey: true });
    fireEvent.keyDown(allow, { key: "3", altKey: true });
    expect(settle).not.toHaveBeenCalled();
  });

  it("R206 审查：挂载时焦点在座位外，说明框 ↑ 移出后焦点仍跟选中", async () => {
    const ctx = fixtureCtx();
    render(
      <>
        <input aria-label="outside" />
        <ApprovalCard row={pendingRow} ctx={ctx} />
      </>,
    );
    const outside = screen.getByLabelText("outside");
    outside.focus();
    expect(document.activeElement).toBe(outside); // 座位守卫：不抢外部焦点
    const feedback = screen.getByLabelText(t("approval.feedbackAria"));
    feedback.focus();
    fireEvent.keyDown(feedback, { key: "ArrowUp" });
    const deny = screen.getByText(t("approval.deny")).closest("button");
    if (deny === null) throw new Error("deny missing");
    expect(deny.classList.contains("is-selected")).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(deny));
  });

  it("R206 审查：换请求复位乐观离场——队列下一张卡不被上张吞掉", async () => {
    const ctx = fixtureCtx();
    vi.spyOn(ctx.client, "settleApproval").mockImplementation(() => new Promise(() => {}));
    const { rerender } = render(<ApprovalCard row={pendingRow} ctx={ctx} />);
    fireEvent.click(screen.getByText(t("approval.allow")));
    rerender(
      <ApprovalCard
        row={{ ...pendingRow, rowId: "p:r-2", requestId: "r-2" } as ApprovalRow}
        ctx={ctx}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(t("approval.allow")).closest("button")).not.toBeNull(),
    );
    expect(screen.getByRole("button", { name: t("approval.confirm") })).toBeTruthy();
  });

  it("D-088 body 上 Enter = 确认当前选中行（旧全局「允许一次」退场）", async () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const session = screen.getByText(t("approval.sessionAllowCommand")).closest("button");
    if (session === null) throw new Error("session button missing");
    fireEvent.click(session); // 只选中（不进卡焦点也能确认选中行）
    expect(settle).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(settle).toHaveBeenCalledWith("s-1", "r-1", "allowed-once", "session");
  });

  it("D-088 换请求复位选中与草稿（不跨请求泄漏）", () => {
    const ctx = fixtureCtx();
    const { rerender } = render(
      <ApprovalCard
        row={{ ...pendingRow, toolName: "bash", args: { command: "git status" } } as ApprovalRow}
        ctx={ctx}
      />,
    );
    const input = screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "草稿" } });
    const project = screen.getByText(t("approval.projectAllowCommand")).closest("button");
    if (project === null) throw new Error("project button missing");
    fireEvent.click(project); // 选中第 3 行
    rerender(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            rowId: "p:r-2",
            requestId: "r-2",
            toolName: "bash",
            args: { command: "git status" },
          } as ApprovalRow
        }
        ctx={ctx}
      />,
    );
    const allow = screen.getByText(t("approval.allow")).closest("button");
    expect(allow?.classList.contains("is-selected")).toBe(true);
    expect((screen.getByLabelText(t("approval.feedbackAria")) as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("per-tool 预览体（E6）：edit 显示 diff 行；bash 显示命令行；args 缺 → 通用回落", () => {
    const editCtx = fixtureCtx();
    render(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            toolName: "edit",
            args: { file_path: "f.ts", old_string: "alpha\nbeta", new_string: "alpha\nBETA" },
          } as ApprovalRow
        }
        ctx={editCtx}
      />,
    );
    expect(screen.getByText("f.ts")).toBeDefined();
    expect(screen.getByText("BETA")).toBeDefined();

    cleanup();
    const bashCtx = fixtureCtx();
    render(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            toolName: "bash",
            args: { command: "echo hi" },
          } as ApprovalRow
        }
        ctx={bashCtx}
      />,
    );
    expect(screen.getByText("echo hi")).toBeDefined();

    cleanup();
    const legacyCtx = fixtureCtx();
    render(<ApprovalCard row={pendingRow} ctx={legacyCtx} />); // 无 args（旧账本/超尺寸闸）→ digest 弱色行回落
    expect(screen.queryByText("f.ts")).toBeNull();
  });

  it("超限 args 丢弃 → 按真实 callId 从同会话 tool/call 行回查（R202/D-085）", () => {
    const rows: Row[] = [
      {
        kind: "tool",
        rowId: "t:t-1:1:c-9",
        rowSeq: 1,
        turn: "t-1",
        step: 1,
        callId: "c-9",
        name: "edit",
        status: "done",
        input: JSON.stringify({ file_path: "f.ts", old_string: "alpha", new_string: "BETA" }),
      },
    ];
    const ctx = fixtureCtx({
      store: {
        getSession: () => ({ rows, state: { busy: false } }),
        subscribe: () => () => {},
      },
    });
    render(
      <ApprovalCard
        row={
          {
            ...pendingRow,
            toolName: "edit",
            callId: "c-9",
            argsSummary: "digest-only",
          } as ApprovalRow
        }
        ctx={ctx}
      />,
    );
    expect(screen.getByText("f.ts")).toBeDefined();
    expect(screen.getByText("BETA")).toBeDefined();
  });

  it("队列计数徽标（E6）：queueTotal > 1 时显示「待审批 N」", () => {
    const ctx = fixtureCtx();
    render(<ApprovalCard row={pendingRow} ctx={ctx} queueTotal={3} />);
    expect(screen.getByText(`${t("approval.queueCount")} 3`)).toBeDefined();
  });

  it("keyed 顶替件收到乐观回调（R171）：onDecided 可调——顶替件与官方件同行为缝", () => {
    let received: { onDecided?: (id: string) => void } = {};
    const slots = new Map<string, readonly SlotPart[]>([
      [
        "approval.view.demo-write",
        [
          (args: { onDecided?: (id: string) => void }) => {
            received = args;
            return "顶替件乙";
          },
        ],
      ],
    ]);
    const ctx = fixtureCtx({ slots } as Partial<WebPartContext>);
    render(<ApprovalQueueCard row={pendingRow} ctx={ctx} queueTotal={1} onDecided={() => {}} />);
    expect(screen.getByText("顶替件乙")).toBeDefined();
    expect(typeof received.onDecided).toBe("function"); // 透传在场——顶替件可接线乐观摘卡
  });

  it("队首单卡路由（E6 keyed 缝 approval.view.<工具名>）：槽件顶替生效、缺席回落通用卡", () => {
    const slots = new Map<string, readonly SlotPart[]>([
      ["approval.view.demo-write", [() => "审批顶替件甲"]],
    ]);
    const ctx = fixtureCtx({ slots } as Partial<WebPartContext>);
    render(<ApprovalQueueCard row={pendingRow} ctx={ctx} queueTotal={1} />);
    expect(screen.getByText("审批顶替件甲")).toBeDefined();

    const plainCtx = fixtureCtx();
    render(<ApprovalQueueCard row={pendingRow} ctx={plainCtx} queueTotal={1} />);
    expect(screen.getByRole("dialog", { name: t("approval.title") })).toBeDefined();
  });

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

  it("审批卡键盘守卫（R180）：焦点在输入框时 Enter/Esc 不抢——打字不误放行/误拒绝", () => {
    const ctx = fixtureCtx();
    const settle = vi.spyOn(ctx.client, "settleApproval");
    render(
      <>
        <ApprovalCard row={pendingRow} ctx={ctx} />
        <textarea aria-label="probe" />
      </>,
    );
    const probe = screen.getByLabelText("probe");
    fireEvent.keyDown(probe, { key: "Enter" });
    fireEvent.keyDown(probe, { key: "Escape" });
    expect(settle).not.toHaveBeenCalled();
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

  it("已失效痕迹行（R175）：decision:'invalidated' 显「已失效（服务重启）」", () => {
    const ctx = fixtureCtx();
    render(
      <ApprovalSettledRow
        row={{ ...pendingRow, status: "settled", decision: "invalidated" } as ApprovalRow}
        ctx={ctx}
      />,
    );
    expect(screen.getByText(t("approval.decision.invalidated"))).toBeDefined();
    cleanup();
  });

  it("settled 行走 ApprovalSettledRow：中文决策词在场；scope:'session' 显「允许（本会话）」（R171 词表化）", () => {
    const ctx = fixtureCtx();
    render(
      <ApprovalSettledRow
        row={{ ...pendingRow, status: "settled", decision: "rejected" }}
        ctx={ctx}
      />,
    );
    expect(screen.getByText(t("approval.decision.rejected"))).toBeDefined();

    cleanup();
    render(
      <ApprovalSettledRow
        row={
          {
            ...pendingRow,
            status: "settled",
            decision: "allowed-once",
            scope: "session",
          } as ApprovalRow
        }
        ctx={ctx}
      />,
    );
    expect(screen.getByText(t("approval.decision.session"))).toBeDefined();
  });

  it("settled 痕迹行带参数摘要与展开全文（R171：点得开——当时批的命令可回看）", () => {
    const ctx = fixtureCtx();
    render(
      <ApprovalSettledRow
        row={
          {
            ...pendingRow,
            status: "settled",
            decision: "allowed-once",
            toolName: "bash",
            args: { command: "echo hi" },
          } as ApprovalRow
        }
        ctx={ctx}
      />,
    );
    // 摘要在头行可见；点开 = 完整 args JSON
    expect(screen.getByText("echo hi")).toBeDefined();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText(/"command"/).textContent).toContain("echo hi");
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
          n.startsWith("sidebar.right.preview."),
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

describe("右栏 tab 框架（D-062 sidebar.right 官方默认件）", () => {
  function rightCtx(overrides?: {
    rightPanel?: {
      open?: boolean;
      active?: string | null;
      tabs?: Array<{ id: string; kind: string }>;
    };
    updateUiState?: (patch: unknown) => void;
  }): WebPartContext {
    const updateUiState = overrides?.updateUiState ?? vi.fn();
    return fixtureCtx({
      updateUiState: updateUiState as never,
      uiState: { rightPanel: overrides?.rightPanel },
    });
  }

  it("收起态不渲染（R194 去窄轨）；开态全栏 + 收起钮回写 open:false", () => {
    const closed = render(<RightPanel {...rightCtx({ rightPanel: { open: false } })} />);
    // 收起 = 整件不渲染：既无面板体，也无 36px 竖条
    expect(closed.container.querySelector(".henira-right-panel")).toBeNull();
    expect(closed.container.querySelector(".henira-right-rail")).toBeNull();
    expect(closed.container.firstChild).toBeNull();
    cleanup();
    // 开态：全栏在；收起钮回写 open:false 且保留既有 tab 总账
    const updateUiState = vi.fn();
    const open = render(
      <RightPanel
        {...rightCtx({
          rightPanel: { open: true, tabs: [{ id: "t-1", kind: "blank" }] },
          updateUiState,
        })}
      />,
    );
    expect(open.container.querySelector(".henira-right-panel")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.collapse") }));
    expect(updateUiState).toHaveBeenCalledWith({
      rightPanel: { open: false, active: null, tabs: [{ id: "t-1", kind: "blank" }] },
    });
  });

  it("＋ 新建空白面板展位 tab：rightPanel 总账经 updateUiState 持久化（open:true + active 指向新 tab）", () => {
    const updateUiState = vi.fn();
    const { container } = render(
      <RightPanel {...rightCtx({ rightPanel: { open: true }, updateUiState })} />,
    );
    expect(container.querySelector(".henira-right-panel")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.new") }));
    expect(updateUiState).toHaveBeenCalledTimes(1);
    const patch = updateUiState.mock.calls[0][0] as {
      rightPanel: { open: boolean; active: string; tabs: Array<{ id: string; kind: string }> };
    };
    expect(patch.rightPanel.open).toBe(true);
    expect(patch.rightPanel.tabs).toHaveLength(1);
    expect(patch.rightPanel.tabs[0]?.kind).toBe("blank");
    expect(patch.rightPanel.active).toBe(patch.rightPanel.tabs[0]?.id);
  });

  it("tab 条渲染已开面板 + ✕ 关闭末个 tab → open:false（整栏收起）", () => {
    const updateUiState = vi.fn();
    const { container } = render(
      <RightPanel
        {...rightCtx({
          rightPanel: { open: true, active: "b1", tabs: [{ id: "b1", kind: "blank" }] },
          updateUiState,
        })}
      />,
    );
    expect(
      (container.querySelector(".henira-right-tab") as HTMLElement).getAttribute("data-active"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: `${t("rightPanel.close")} ${t("rightPanel.blank")}` }),
    );
    const patch = updateUiState.mock.calls[0][0] as {
      rightPanel: { open: boolean; tabs: unknown[] };
    };
    expect(patch.rightPanel.open).toBe(false);
    expect(patch.rightPanel.tabs).toHaveLength(0);
  });

  it("⌄ 清单列已开面板；⤢ 最大化是瞬态视图（面板体出现空占位）", () => {
    const { container } = render(
      <RightPanel
        {...rightCtx({
          rightPanel: { open: true, active: "b1", tabs: [{ id: "b1", kind: "blank" }] },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.list") }));
    expect(screen.getByRole("menu")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect((container.querySelector(".henira-right-empty") as HTMLElement).textContent).toBe(
      t("rightPanel.placeholder"),
    );
    // ⤢ 最大化（瞬态，不落盘）
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.maximize") }));
    expect(container.querySelector(".henira-right-panel--max")).not.toBeNull();
    expect(screen.getByRole("button", { name: t("rightPanel.restore") })).not.toBeNull();
  });

  it("⌄ 清单去重（2026-12-03 拍板「就留个子代理面板吧」）：面板已开时固定入口不重复出；称呼统一「子代理面板」", () => {
    const opened = render(
      <RightPanel
        {...rightCtx({
          rightPanel: {
            open: true,
            active: "subagents-panel",
            tabs: [{ id: "subagents-panel", kind: "subagents" }],
          },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.list") }));
    expect(screen.getAllByRole("menuitem", { name: t("subagent.panel") }).length).toBe(1);
    fireEvent.keyDown(document, { key: "Escape" });
    opened.unmount();

    render(
      <RightPanel
        {...rightCtx({
          rightPanel: { open: true, active: "b1", tabs: [{ id: "b1", kind: "blank" }] },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.list") }));
    expect(screen.getAllByRole("menuitem", { name: t("subagent.panel") }).length).toBe(1);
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

  it("草稿附件行：ready 媒体缩略块点击开全屏查看器；✕ 不触发查看器", () => {
    const api = {
      attachments: [
        {
          id: "att-9",
          name: "pic.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-9/pic.png",
          state: "ready",
        },
        {
          id: "att-10",
          name: "a.txt",
          bytes: 10,
          path: "attachments/att-10/a.txt",
          state: "ready",
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail
        ctx={attachCtxWithRows([])}
        api={api as unknown as Parameters<typeof AttachmentRail>[0]["api"]}
      />,
    );
    const thumb = container.querySelector<HTMLElement>(".henira-attach-thumb");
    expect(thumb).not.toBeNull();
    fireEvent.click(thumb as HTMLElement);
    const img = document.querySelector(".henira-img-viewer img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toContain("/attachments/att-9/content");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".henira-img-viewer")).toBeNull();
    // ✕ 是缩略块内 span（stopPropagation）——删除归删除，不开查看器
    fireEvent.click(container.querySelector(".henira-attach-thumb-x") as HTMLElement);
    expect(api.removeAttachment).toHaveBeenCalledWith("att-9");
    expect(document.querySelector(".henira-img-viewer")).toBeNull();
  });

  it("草稿文件胶囊点击开预览（无行引用）；文件夹草稿带 folder 标志；上传中不可点", () => {
    const open = vi.fn();
    const preview: PreviewApi = {
      open,
      setMode: () => {},
      close: () => {},
      modal: null,
      settings: { file: "panel", image: "modal" },
    };
    const api = {
      attachments: [
        {
          id: "att-20",
          name: "book.xls",
          bytes: 10,
          path: "attachments/att-20/book.xls",
          state: "ready",
        },
        {
          id: "att-21",
          name: "pkg",
          bytes: 30,
          path: "attachments/att-21/pkg",
          files: 3,
          state: "ready",
        },
        {
          id: "att-22",
          name: "slow.txt",
          bytes: 10,
          state: "uploading",
          progress: 0.4,
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail
        ctx={attachCtxWithRows([], preview)}
        api={api as unknown as Parameters<typeof AttachmentRail>[0]["api"]}
      />,
    );
    fireEvent.click(screen.getByTitle("book.xls"));
    expect(open).toHaveBeenCalledWith({ kind: "file", path: "attachments/att-20/book.xls" });
    fireEvent.click(screen.getByTitle("pkg"));
    expect(open).toHaveBeenCalledWith({
      kind: "file",
      path: "attachments/att-21/pkg",
      folder: true,
    });
    // 上传中无 path——点了不开预览（也不炸）
    fireEvent.click(screen.getByTitle("slow.txt"));
    expect(open).toHaveBeenCalledTimes(2);
    // 键盘回归锁（审查批二轮）：焦点在内嵌 ✕ 上按 Enter 不冒泡成「打开预览」
    fireEvent.keyDown(screen.getAllByLabelText(t("composer.attach.remove"))[0], {
      key: "Enter",
    });
    expect(open).toHaveBeenCalledTimes(2);
    // 胶囊两行形（名字 + 类型标签）与图标块（对齐批 2026-12-25）
    expect(screen.getByText("XLS")).toBeDefined();
    expect(
      screen.getByText(t("composer.attach.folderFiles").replace("{count}", "3")),
    ).toBeDefined();
    expect(container.querySelector(".henira-attach-pill-icon")).not.toBeNull();
    // 进度环覆盖在上传中媒体缩略块上？——slow.txt 是文件胶囊：状态行显「上传中」
    expect(screen.getByText(t("composer.attach.uploading"))).toBeDefined();
  });

  it("草稿多图查看器：点第 2 张开第 2 张、‹›/←→ 循环切换、计数与换图复位", () => {
    const api = {
      attachments: [
        {
          id: "att-30",
          name: "one.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-30/one.png",
          state: "ready",
        },
        {
          id: "att-31",
          name: "two.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-31/two.png",
          state: "ready",
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail
        ctx={attachCtxWithRows([])}
        api={api as unknown as Parameters<typeof AttachmentRail>[0]["api"]}
      />,
    );
    const thumbs = container.querySelectorAll(".henira-attach-thumb");
    expect(thumbs.length).toBe(2);
    fireEvent.click(thumbs[1] as HTMLElement);
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-31/content",
    );
    expect(document.querySelector(".henira-img-viewer-count")?.textContent).toBe("2/2");
    // → 循环回第 1 张（index 1 → 0）
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-30/content",
    );
    // ‹ 钮从第 1 张循环回第 2 张
    fireEvent.click(document.querySelector(".henira-img-viewer-nav-prev") as HTMLElement);
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-31/content",
    );
    expect(document.querySelector(".henira-img-viewer-count")?.textContent).toBe("2/2");
  });

  it("查看器：切换/关闭钮上的 pointerdown 不启动拖拽捕获（真实浏览器指针捕获会把 click 重定向到根 = 点箭头整个关闭，2026-12-25 用户报）", () => {
    const capture = vi.fn();
    // setPointerCapture 是 Element API（不在 HTMLElement 原型上——挂错层 spy 恒空、测试恒绿）
    const proto = Element.prototype as unknown as Record<string, unknown>;
    const original = proto.setPointerCapture;
    proto.setPointerCapture = capture;
    const api = {
      attachments: [
        {
          id: "att-30",
          name: "one.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-30/one.png",
          state: "ready",
        },
        {
          id: "att-31",
          name: "two.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-31/two.png",
          state: "ready",
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail
        ctx={attachCtxWithRows([])}
        api={api as unknown as Parameters<typeof AttachmentRail>[0]["api"]}
      />,
    );
    const thumbs = container.querySelectorAll(".henira-attach-thumb");
    expect(thumbs.length).toBe(2);
    try {
      fireEvent.click(thumbs[0] as HTMLElement);
      // jsdom 不加载图片（naturalWidth 恒 0 → 手势早退）：注入自然尺寸并派发 load，
      // 让拖拽手势可达——否则本测试恒绿、测不到捕获行为
      const viewerImg = document.querySelector(".henira-img-viewer img") as HTMLImageElement;
      Object.defineProperty(viewerImg, "naturalWidth", { value: 800, configurable: true });
      Object.defineProperty(viewerImg, "naturalHeight", { value: 600, configurable: true });
      fireEvent.load(viewerImg);
      const prev = document.querySelector(".henira-img-viewer-nav-prev") as HTMLElement;
      // pointerdown 序列（真实浏览器路径：pointerdown 冒泡到根）——目标在钮上 = 不捕获。
      // jsdom 无 PointerEvent 构造器，fireEvent.pointerDown 回落普通 Event（button=undefined
      // 会在处理器首行早退）——必须派发带 button/bubbles 的 MouseEvent("pointerdown")
      fireEvent(
        prev,
        new MouseEvent("pointerdown", { button: 0, bubbles: true, cancelable: true }),
      );
      expect(capture).not.toHaveBeenCalled();
      // click 正常到达钮 = 换图且查看器不关
      fireEvent.click(prev);
      expect(document.querySelector(".henira-img-viewer")).not.toBeNull();
      expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
        "/attachments/att-31/content",
      );
      fireEvent.keyDown(document, { key: "Escape" });
      expect(document.querySelector(".henira-img-viewer")).toBeNull();
    } finally {
      proto.setPointerCapture = original;
    }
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

describe("设置弹窗（左菜单右内容——D-080 起五页：外观/语言/权限/模型管理/插件）", () => {
  it("默认分区渲染主题页（下拉列官方双主题——原生 select 退场，HeniraSelect 自制弹层）；模型管理页无全局默认模型入口（用户裁定 2026-11-19）+ 行带视觉徽章", async () => {
    const putSettings = vi.fn().mockResolvedValue({ version: 1 });
    const onTheme = vi.fn();
    const ctx = fixtureCtx({
      theme: "dark",
      onTheme,
      closeSettings: vi.fn(),
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "deepseek/deepseek-v4-flash" }),
        listModels: async () => ({
          providers: {
            deepseek: { models: [{ id: "deepseek-v4-flash", name: "DeepSeek V4 Flash" }] },
          },
        }),
        listProviders: async () => ({
          providers: [
            {
              id: "deepseek",
              name: "DeepSeek",
              reasoning: "none",
              connected: true,
              models: [
                {
                  id: "deepseek-v4-flash",
                  name: "DeepSeek V4 Flash",
                  contextWindow: 1048576,
                  vision: true,
                  enabled: true,
                },
              ],
            },
          ],
        }),
        putSettings,
        putCredential: async () => {},
      },
    });
    render(<SettingsModal ctx={ctx} section="theme" onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: t("settings.title") });
    expect(dialog).not.toBeNull();
    // 主题页：触发钮显示当前主题「深色」；点开面板选「浅色」走 onTheme
    //（定位走容器内 class——左导航分区钮的可访问名同为「主题」，role 查询撞名）
    const themeTrigger = dialog.querySelector(".henira-select-trigger") as HTMLButtonElement;
    expect(themeTrigger.textContent).toContain(t("settings.theme.dark"));
    fireEvent.click(themeTrigger);
    fireEvent.click(await screen.findByRole("option", { name: t("settings.theme.light") }));
    expect(onTheme).toHaveBeenCalledWith("light", undefined);
    // 切模型管理页：无「当前模型」入口（收敛裁定）；行徽章带 1M + 视觉
    fireEvent.click(screen.getByRole("button", { name: t("settings.section.models") }));
    await screen.findByText("DeepSeek V4 Flash");
    expect(screen.queryByText(t("settings.models.current"))).toBeNull();
    expect(screen.queryByRole("button", { name: t("settings.save") })).toBeNull();
    const rowMeta = document.querySelector(".henira-model-meta")?.textContent ?? "";
    expect(rowMeta).toContain("1M");
    expect(rowMeta).toContain(t("settings.models.visionBadge"));
    // putSettings 只被主题切换调过一次（ui.theme）；模型管理页不再写全局 model
    expect(putSettings).toHaveBeenCalledTimes(1);
    expect(putSettings).toHaveBeenCalledWith({ ui: { theme: "light" } });
  });

  it("语言页显示实际生效语言（宿主 ctx.locale）：包卸载 boot 回落官方后不读磁盘旧值漂移显示（审查 P3-b）", async () => {
    const ctx = fixtureCtx({
      locale: "zh", // 宿主生效值（boot 时磁盘上的 fr 包不在场已回落官方）
      closeSettings: vi.fn(),
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, ui: { locale: "fr" } }), // 磁盘残留装不上的语言
        listUiAssets: async () => ({ locales: [], themes: [] }),
      },
    });
    render(<SettingsModal ctx={ctx} section="locale" onClose={() => {}} />);
    // 触发钮显示生效语言（不是磁盘残留的 fr）
    const localeTrigger = await screen.findByRole("button", { name: t("settings.locale") });
    expect(localeTrigger.textContent).toContain(t("settings.locale.zh"));
  });

  it("外观页（R188）：预览打开方式两行 + 分段切换写 ctx.preview.setMode", async () => {
    const setMode = vi.fn();
    const base = fixtureCtx();
    const ctx: WebPartContext = {
      ...base,
      preview: {
        settings: { file: "panel", image: "modal" },
        open: vi.fn(),
        setMode,
        modal: null,
        close: vi.fn(),
      },
    };
    render(<SettingsModal ctx={ctx} section="theme" onClose={() => {}} />);
    const fileLabel = await screen.findByText(t("settings.preview.file"));
    const fileRow = fileLabel.closest(".henira-settings-row") as HTMLElement;
    const modalButton = [...fileRow.querySelectorAll("button")].find(
      (b) => b.textContent === t("settings.preview.modal"),
    );
    expect(modalButton).toBeDefined();
    fireEvent.click(modalButton as HTMLButtonElement);
    expect(setMode).toHaveBeenCalledWith("file", "modal");
    // 图片行默认弹窗档为选中态
    const imageLabel = screen.getByText(t("settings.preview.image"));
    const imageRow = imageLabel.closest(".henira-settings-row") as HTMLElement;
    expect(imageRow.querySelector('button[data-active="true"]')?.textContent).toBe(
      t("settings.preview.modal"),
    );
  });

  it("模型管理面板（四视图）：分组+开关回调 → 厂商选择页 → 连接表单 → 自定义表单", async () => {
    const setModelEnabled = vi.fn().mockResolvedValue(undefined);
    const connectProvider = vi.fn().mockResolvedValue(undefined);
    const putCustomProvider = vi.fn().mockResolvedValue({ id: "user-relay-1" });
    const disconnectProvider = vi.fn().mockResolvedValue(undefined);
    const notifyCatalog = vi.fn();
    const ctx = fixtureCtx({
      closeSettings: vi.fn(),
      notifyModelCatalogChanged: notifyCatalog,
      client: {
        ...fixtureCtx().client,
        getSettings: async () => ({ version: 1, model: "deepseek/deepseek-chat" }),
        listModels: async () => ({ providers: {} }),
        listProviders: async () => ({
          providers: [
            {
              id: "deepseek",
              name: "DeepSeek",
              reasoning: "none",
              connected: true,
              models: [
                {
                  id: "deepseek-chat",
                  name: "DeepSeek Chat",
                  contextWindow: 131072,
                  enabled: true,
                },
                { id: "deepseek-reasoner", enabled: false },
              ],
            },
            {
              id: "user-relay-1",
              name: "relay station",
              connected: true,
              models: [{ id: "my-model", enabled: true }],
            },
            {
              id: "moonshotai",
              name: "Moonshot",
              connected: false, // 主列表不列未连接厂商——连接态只在挑选页显示
              models: [{ id: "kimi-x", enabled: true }],
            },
          ],
        }),
        listModelPresets: async () => ({
          presets: {
            deepseek: { name: "DeepSeek", models: { "deepseek-chat": {} } },
            anthropic: { name: "Anthropic", models: { "claude-x": {} } },
            moonshotai: { name: "Moonshot", models: { "kimi-x": {} } },
          },
        }),
        refreshModelPresets: async () => ({ ok: false }),
        setModelEnabled,
        connectProvider,
        putCustomProvider,
        disconnectProvider,
      },
    });
    render(<SettingsModal ctx={ctx} section="models" onClose={() => {}} />);
    await screen.findByText("DeepSeek"); // 分组头（显示名）
    // 模型行：显示名 + 上下文窗紧凑显示 + 开关（off 行在场）
    expect(screen.getByTitle("deepseek/deepseek-chat")).not.toBeNull();
    expect(screen.getByText("131k")).not.toBeNull();
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(3); // deepseek×2 + relay×1（moonshot 未连接：不进主列表）
    // 主列表只列已连接厂商——未连接组与模型行整块不渲染
    const groups = document.querySelectorAll(".henira-provider-group");
    expect(groups).toHaveLength(2);
    expect(
      Array.from(groups).some((g) => g.textContent?.includes(t("settings.models.notConnected"))),
    ).toBe(false);
    expect(screen.queryByText("Moonshot")).toBeNull();
    const off = switches.find((s) => s.getAttribute("aria-checked") === "false");
    expect(off).toBeDefined();
    fireEvent.click(off as HTMLElement);
    await waitFor(() =>
      expect(setModelEnabled).toHaveBeenCalledWith("deepseek", "deepseek-reasoner", true),
    );
    expect(notifyCatalog).toHaveBeenCalled(); // 开关=目录变更广播（composer 即时重拉）
    // 断开=目录广播（composer 当场回落，不等设置关闭——用户纠偏 2026-11-19）
    notifyCatalog.mockClear();
    const dsGroup = Array.from(document.querySelectorAll(".henira-provider-group")).find((g) =>
      g.textContent?.includes("DeepSeek"),
    );
    fireEvent.click(dsGroup?.querySelector(".henira-provider-disconnect") as HTMLElement);
    await waitFor(() => expect(disconnectProvider).toHaveBeenCalledWith("deepseek"));
    expect(notifyCatalog).toHaveBeenCalled();
    // 厂商选择页：返回在顶部工具行 + 自定义入口第一行（用户拍板 2026-11-19）+ 热门节
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.addProvider") }));
    await screen.findByText(t("settings.models.hot"));
    const toolbar = document.querySelector(".henira-models-toolbar");
    expect(toolbar?.textContent).toContain(t("settings.models.back"));
    const firstItem = document.querySelector(".henira-provider-picker .henira-picker-item");
    expect(firstItem?.textContent).toContain(t("settings.models.customEntry"));
    // 连接态标只住挑选页：未连接厂商在这里显示「未连接」，已连接显示 is-on
    const pickerItems = Array.from(document.querySelectorAll(".henira-picker-item"));
    const moonItem = pickerItems.find((el) => el.textContent?.includes("Moonshot"));
    expect(moonItem?.textContent).toContain(t("settings.models.notConnected"));
    const deepItem = pickerItems.find((el) => el.textContent?.includes("DeepSeek"));
    expect(deepItem?.querySelector(".henira-picker-state.is-on")).not.toBeNull();
    fireEvent.click(screen.getByText("Anthropic"));
    // 连接已知厂商：空 key 本地拦（词表文案——服务端 400 英文原文不出用户眼前，审查 P2）
    const keyInput = await screen.findByPlaceholderText(t("settings.models.keyPlaceholder"));
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.submit") }));
    expect(screen.getByText(t("settings.models.errKey"))).not.toBeNull();
    expect(connectProvider).not.toHaveBeenCalled();
    fireEvent.change(keyInput, { target: { value: "sk-abc" } });
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.submit") }));
    await waitFor(() => expect(connectProvider).toHaveBeenCalledWith("anthropic", "sk-abc"));
    // 回选择页 → 自定义入口 → 表单校验 + 提交回调
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.addProvider") }));
    fireEvent.click(screen.getByText(t("settings.models.customEntry")));
    const urlInput = await screen.findByPlaceholderText("https://api.example.com/v1");
    fireEvent.change(urlInput, { target: { value: "https://relay.example.com/v1" } });
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.submit") }));
    await waitFor(() => expect(putCustomProvider).not.toHaveBeenCalled()); // 缺 model-id 拦下
    fireEvent.change(screen.getAllByPlaceholderText(t("settings.models.formModelId"))[0], {
      target: { value: "my-model" },
    });
    fireEvent.click(screen.getByRole("button", { name: t("settings.models.submit") }));
    await waitFor(() =>
      expect(putCustomProvider).toHaveBeenCalledWith({
        baseUrl: "https://relay.example.com/v1",
        models: [{ model: "my-model" }],
      }),
    );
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

describe("官方框架件 LayoutFrame（D-062 layout 槽——宿主零界面 JSX 的载体）", () => {
  function frameCtx(overrides?: Partial<WebPartContext>): WebPartContext {
    const stub: WebPart = () => <div data-stub="part" />;
    return fixtureCtx({
      layout: "full",
      sessionCwd: "C:\\demo",
      slots: new Map<string, readonly SlotPart[]>([
        ["sidebar", [stub]],
        ["conversation", [stub]],
        ["composer", [stub]],
        ["sidebar.right", [RightPanel]], // 真件——收起轨形态可断言（stub 是哑 div 没有轨）
      ]),
      ...overrides,
    });
  }

  it("full：三栏骨架在场 + header 目录名 · 标题占位 + 齿轮开设置", () => {
    const openSettings = vi.fn();
    const { container } = render(<LayoutFrame {...frameCtx({ openSettings })} />);
    expect(container.querySelector(".henira-header")).not.toBeNull();
    expect((container.querySelector(".henira-header-dir") as HTMLElement).textContent).toBe("demo");
    expect((container.querySelector(".henira-header-title") as HTMLElement).textContent).toBe(
      t("app.untitled"),
    );
    expect(container.querySelectorAll("[data-stub='part']")).toHaveLength(3); // 三区
    // R194：右栏收起 = 整列不渲染（无窄轨）；重开入口在中列 header
    expect(container.querySelector(".henira-right-rail")).toBeNull();
    const rightOpenButton = screen.getByRole("button", {
      name: t("rightPanel.open"),
    }) as HTMLButtonElement;
    expect(rightOpenButton).toBeDefined();
    // ui-state 未加载时重开禁用——空 tabs 写入会抹掉磁盘上的 tab 总账
    expect(rightOpenButton.disabled).toBe(true);
    // R194：footer 左状态 + 右齿轮
    expect(container.textContent).toContain(t("footer.localService"));
    fireEvent.click(screen.getByRole("button", { name: t("settings.open") }));
    expect(openSettings).toHaveBeenCalled(); // 缺省分区由宿主定（默认主题页）
  });

  it("左栏收起/展开（R194）：列宽收 0 保持挂载（列表状态不丢）；header 展开钮恢复", () => {
    const { container } = render(<LayoutFrame {...frameCtx()} />);
    const col = (): HTMLElement => container.querySelector(".henira-left-col") as HTMLElement;
    expect(col().style.width).not.toBe("0px");
    expect(container.querySelector(".henira-brand")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("app.collapseSidebar") }));
    // 不是卸载：品牌行/列表仍挂载，只是列宽收 0 + opacity 0 + 不可交互
    expect(col().style.width).toBe("0px");
    expect(col().dataset.collapsed).toBe("true");
    expect(col().getAttribute("aria-hidden")).toBe("true");
    expect(col().hasAttribute("inert")).toBe(true); // 焦点/读屏也不得进入隐藏栏
    expect(container.querySelector(".henira-brand")).not.toBeNull();
    expect(screen.getByRole("button", { name: t("app.expandSidebar") })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("app.expandSidebar") }));
    // 宽度回填是 var(--henira-sidebar-width)——jsdom 不接受 var() 进 width，故只锁折叠标记；
    // 真浏览器宽度恢复由活体验收（R194 活体：收起 0 → 展开 260，列表滚动位置保留）
    expect(col().dataset.collapsed).toBeUndefined();
    expect(col().getAttribute("aria-hidden")).toBeNull();
    expect(col().hasAttribute("inert")).toBe(false);
    expect(container.querySelector(".henira-brand")).not.toBeNull();
  });

  it("右栏重开走 header（R194）：只发 open 会丢 tab——必须带既有总账", () => {
    const updateUiState = vi.fn();
    render(
      <LayoutFrame
        {...frameCtx({
          updateUiState,
          uiState: {
            rightPanel: {
              open: false,
              active: "t-9",
              tabs: [{ id: "t-9", kind: "blank" }],
            },
          },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("rightPanel.open") }));
    expect(updateUiState).toHaveBeenCalledWith({
      rightPanel: { open: true, active: "t-9", tabs: [{ id: "t-9", kind: "blank" }] },
    });
  });

  it("conversation 区域槽可整块顶替（「一切皆插件」不回退）", () => {
    const stub: WebPart = () => <div data-stub="part" />;
    const slots = new Map<string, readonly SlotPart[]>([
      ["sidebar", [stub]],
      ["conversation", [() => "自定义会话区"]],
      ["composer", [stub]],
      ["sidebar.right", [RightPanel]],
    ]);
    const { container } = render(<LayoutFrame {...frameCtx({ slots })} />);
    expect(container.textContent).toContain("自定义会话区");
    expect(container.querySelector(".henira-conversation")).toBeNull(); // 官方 Conversation 未渲染
  });

  it("layout=composer：只渲染输入区（D-043 挑件语义——无 header/侧栏）", () => {
    const { container } = render(<LayoutFrame {...frameCtx({ layout: "composer" })} />);
    expect(container.querySelector(".henira-header")).toBeNull();
    expect(container.querySelectorAll("[data-stub='part']")).toHaveLength(1);
  });

  it("safeMode 徽标 + settingsSection 非空渲染设置弹窗", () => {
    const closeSettings = vi.fn();
    const { container } = render(
      <LayoutFrame {...frameCtx({ safeMode: true, settingsSection: "theme", closeSettings })} />,
    );
    expect(container.textContent).toContain(t("app.safeMode"));
    expect(screen.getByRole("dialog", { name: t("settings.title") })).not.toBeNull();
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

describe("插件页（批 C，plugins.md §6.4 管理面）", () => {
  it("列表状态徽章 + 官方件只读 + 确认/启停/卸载接线", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-loop",
              version: "0.0.0",
              name: "plugin-loop",
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
            {
              id: "bad-pack",
              version: "1.0.0",
              name: "bad-pack",
              forms: ["ui"] as const,
              enabled: true,
              state: "failed" as const,
              reason: "装载失败：boom",
              warnings: [],
            },
            {
              id: "new-pack",
              version: "2.0.0",
              name: "new-pack",
              forms: ["engine"] as const,
              enabled: true,
              state: "awaiting-confirm" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        setPluginEnabled: async (id, enabled) => {
          calls.push(`enabled:${id}:${String(enabled)}`);
        },
        confirmPlugin: async (id, version) => {
          calls.push(`confirm:${id}:${version}`);
        },
        removePlugin: async (id) => {
          calls.push(`remove:${id}`);
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("bad-pack"));
    expect(container.textContent).toContain(zh["settings.plugins.state.failed"]);
    expect(container.textContent).toContain(zh["settings.plugins.state.confirm"]);
    expect(container.textContent).toContain(zh["settings.plugins.builtinSection"]);
    // 内置件只读：switch 只有两个第三方件
    expect(container.querySelectorAll('button[role="switch"]').length).toBe(2);
    // 确认按钮 → confirmPlugin（版本取行上的 version）
    const confirmButton = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === zh["settings.plugins.confirm"],
    );
    expect(confirmButton).toBeDefined();
    fireEvent.click(confirmButton as HTMLButtonElement);
    await waitFor(() => expect(calls).toContain("confirm:new-pack:2.0.0"));
    // 启停开关 → setPluginEnabled
    const firstSwitch = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    fireEvent.click(firstSwitch);
    await waitFor(() => expect(calls.some((c) => c.startsWith("enabled:bad-pack:"))).toBe(true));
    // 卸载 → 详情页页头（2026-12-22 下沉：列表不给卸载）→ 界面内确认弹窗（不是浏览器原生
    // confirm）；取消不发请求，确认后才调 removePlugin
    fireEvent.click(
      container.querySelector('[data-plugin-id="bad-pack"] .henira-plugin-drill') as HTMLElement,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="bad-pack"]')).not.toBeNull(),
    );
    const nativeConfirm = vi.spyOn(window, "confirm");
    const removeButtons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === zh["settings.plugins.remove"],
    );
    expect(removeButtons.length).toBe(1);
    fireEvent.click(removeButtons[0] as HTMLButtonElement);
    const removeDialog = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    expect(removeDialog.textContent).toContain(zh["settings.plugins.removeConfirm"]);
    // 无数据区（宿主也没给 getPluginData）→ 不出「同时删除数据区」勾选
    expect(removeDialog.querySelector('input[type="checkbox"]')).toBeNull();
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(calls.some((c) => c.startsWith("remove:"))).toBe(false);
    // 取消：弹窗关、不发请求
    fireEvent.click(
      [...removeDialog.querySelectorAll("button")].find(
        (b) => b.textContent === zh["common.cancel"],
      ) as HTMLButtonElement,
    );
    expect(screen.queryByRole("dialog", { name: zh["settings.plugins.removeTitle"] })).toBeNull();
    expect(calls.some((c) => c.startsWith("remove:"))).toBe(false);
    // 再开 → 确认
    fireEvent.click(removeButtons[0] as HTMLButtonElement);
    const removeDialog2 = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    fireEvent.click(
      [...removeDialog2.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.remove"],
      ) as HTMLButtonElement,
    );
    await waitFor(() => expect(calls.some((c) => c.startsWith("remove:"))).toBe(true));
    nativeConfirm.mockRestore();
  });

  it("装配告警上屏（2026-12-21）：快照带 warnings 出告警区，缺省无区", async () => {
    const base = fixtureCtx();
    const warningLine = 'bad-pack-1221@1.0.0: name "wrong" 与目录名不一致——跳过该版本';
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "ok-pack",
              version: "1.0.0",
              name: "ok-pack",
              forms: ["content"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
          warnings: [warningLine],
        }),
      },
    };
    const { container, unmount } = render(
      <SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />,
    );
    await waitFor(() => expect(container.textContent).toContain("ok-pack"));
    expect(container.textContent).toContain(zh["settings.plugins.warningsTitle"]);
    expect(container.textContent).toContain(warningLine);
    unmount();
    // 旧服务器无 warnings 字段 → 不出告警区
    const ctxLegacy: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "ok-pack",
              version: "1.0.0",
              name: "ok-pack",
              forms: ["content"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
      },
    };
    const legacy = render(<SettingsModal ctx={ctxLegacy} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(legacy.container.textContent).toContain("ok-pack"));
    expect(legacy.container.textContent).not.toContain(zh["settings.plugins.warningsTitle"]);
  });

  it("版本切换下拉 + 数据区展示/删除（D-029）", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "multi-pack",
              version: "2.0.0",
              versions: ["2.0.0", "1.0.0"],
              name: "multi-pack",
              source: "managed" as const,
              forms: ["ui"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
            {
              id: "solo-pack",
              version: "1.0.0",
              versions: ["1.0.0"],
              name: "solo-pack",
              source: "managed" as const,
              forms: ["ui"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        setPluginVersion: async (id, version) => {
          calls.push(`version:${id}:${version}`);
        },
        getPluginData: async (id) =>
          id === "multi-pack"
            ? { exists: true, files: 3, bytes: 2048 }
            : { exists: false, files: 0, bytes: 0 },
        deletePluginData: async (id) => {
          calls.push(`data-remove:${id}`);
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("multi-pack"));
    const multi = container.querySelector('[data-plugin-id="multi-pack"]') as HTMLElement;
    const solo = container.querySelector('[data-plugin-id="solo-pack"]') as HTMLElement;
    // 多版本 → 下拉；单版本 → 纯文本，没有下拉
    expect(multi.querySelector(".henira-plugin-version .henira-select-trigger")).not.toBeNull();
    expect(solo.querySelector(".henira-plugin-version")).toBeNull();
    // 数据区住详情页（2026-12-22 下沉）：下钻 multi-pack 才见占用
    // 切版本 → setPluginVersion（版本下拉留在一级行，布局按当前代码）
    fireEvent.click(
      multi.querySelector(".henira-plugin-version .henira-select-trigger") as HTMLElement,
    );
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (el) => el.textContent === "v1.0.0",
    );
    expect(option).toBeDefined();
    fireEvent.click(option as HTMLElement);
    await waitFor(() => expect(calls).toContain("version:multi-pack:1.0.0"));
    fireEvent.click(multi.querySelector(".henira-plugin-drill") as HTMLElement);
    const detail = await waitFor(() => {
      const el = container.querySelector('[data-plugin-detail="multi-pack"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    await waitFor(() => expect(detail.textContent).toContain("3 个文件"));
    expect(detail.textContent).toContain("2.0 KB");
    expect(solo.querySelector("[data-plugin-data]")).toBeNull();
    // 删除数据 → 界面内确认弹窗（非原生 confirm），文案带占用；确认后 → deletePluginData
    const nativeConfirm = vi.spyOn(window, "confirm");
    const dataButton = [...detail.querySelectorAll("button")].find(
      (b) => b.textContent === zh["settings.plugins.dataDelete"],
    );
    expect(dataButton).toBeDefined();
    fireEvent.click(dataButton as HTMLButtonElement);
    const dataDialog = await screen.findByRole("dialog", {
      name: zh["settings.plugins.dataDeleteTitle"],
    });
    expect(dataDialog.textContent).toContain(zh["settings.plugins.dataDeleteConfirm"]);
    expect(dataDialog.textContent).toContain("3 个文件");
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(calls).not.toContain("data-remove:multi-pack");
    fireEvent.click(
      [...dataDialog.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.dataDelete"],
      ) as HTMLButtonElement,
    );
    await waitFor(() => expect(calls).toContain("data-remove:multi-pack"));
    nativeConfirm.mockRestore();
  });

  it("卸载确认弹窗：Esc 只关这一层不连关设置；点遮罩取消（都不调 removePlugin）", async () => {
    const base = fixtureCtx();
    const onClose = vi.fn();
    const removePlugin = vi.fn(async () => {});
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "esc-pack",
              version: "1.0.0",
              name: "esc-pack",
              source: "managed" as const,
              forms: ["ui"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        removePlugin,
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={onClose} />);
    await waitFor(() => expect(container.textContent).toContain("esc-pack"));
    // 卸载住详情页（2026-12-22 下沉）：先下钻
    fireEvent.click(
      container.querySelector('[data-plugin-id="esc-pack"] .henira-plugin-drill') as HTMLElement,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="esc-pack"]')).not.toBeNull(),
    );
    const removeButton = (): HTMLButtonElement =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.remove"],
      ) as HTMLButtonElement;

    // 弹窗在 portal（body 下）——按 role 在整屏范围找
    fireEvent.click(removeButton());
    const confirmDialog = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    fireEvent.keyDown(confirmDialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: zh["settings.plugins.removeTitle"] })).toBeNull();
    expect(onClose).not.toHaveBeenCalled(); // 设置弹窗的 Esc 监听被 capture 截停
    expect(removePlugin).not.toHaveBeenCalled();

    fireEvent.click(removeButton());
    const confirmDialog2 = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    expect(confirmDialog2.classList.contains("henira-confirm-overlay")).toBe(true);
    fireEvent.mouseDown(confirmDialog2); // 只点遮罩本体 → 取消
    expect(screen.queryByRole("dialog", { name: zh["settings.plugins.removeTitle"] })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(removePlugin).not.toHaveBeenCalled();
  });

  it("卸载确认：有数据区才显示「同时删除数据区」勾选（默认不勾）；勾选后先清数据再卸载", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    const removePlugin = vi.fn(async (id: string) => {
      calls.push(`remove:${id}`);
    });
    const deletePluginData = vi.fn(async (id: string) => {
      calls.push(`data-remove:${id}`);
    });
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "data-pack",
              version: "1.0.0",
              name: "data-pack",
              source: "managed" as const,
              forms: ["ui"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        getPluginData: async () => ({ exists: true, files: 3, bytes: 2048 }),
        deletePluginData,
        removePlugin,
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("data-pack"));
    // 卸载与数据区都住详情页（2026-12-22 下沉）：先下钻
    fireEvent.click(
      container.querySelector('[data-plugin-id="data-pack"] .henira-plugin-drill') as HTMLElement,
    );
    const detailData = await waitFor(() => {
      const el = container.querySelector('[data-plugin-detail="data-pack"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    await waitFor(() => expect(detailData.textContent).toContain("3 个文件"));
    const removeButton = (): HTMLButtonElement =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.remove"],
      ) as HTMLButtonElement;

    // 默认不勾 → 只卸载，数据区保留
    fireEvent.click(removeButton());
    const dialog = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    const checkbox = dialog.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).not.toBeNull();
    expect(checkbox.checked).toBe(false);
    expect(dialog.textContent).toContain(zh["settings.plugins.removeKeepDataHint"]);
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.remove"],
      ) as HTMLButtonElement,
    );
    await waitFor(() => expect(calls).toEqual(["remove:data-pack"]));
    expect(deletePluginData).not.toHaveBeenCalled();

    // 勾选 → 先删数据区再卸载
    fireEvent.click(removeButton());
    const dialog2 = await screen.findByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    const checkbox2 = dialog2.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(checkbox2);
    expect(checkbox2.checked).toBe(true);
    fireEvent.click(
      [...dialog2.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.remove"],
      ) as HTMLButtonElement,
    );
    await waitFor(() =>
      expect(calls).toEqual(["remove:data-pack", "data-remove:data-pack", "remove:data-pack"]),
    );
  });

  it("source 驱动分段（R189）：外圈官方件进内置段、可停用不可卸载", async () => {
    const base = fixtureCtx();
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-session",
              version: "0.0.0",
              name: "plugin-session",
              source: "official" as const,
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
            {
              id: "plugin-fs",
              version: "0.0.0",
              name: "plugin-fs",
              source: "official" as const,
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
            {
              id: "user-pack",
              version: "1.0.0",
              name: "user-pack",
              source: "managed" as const,
              forms: ["ui"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        setPluginEnabled: async () => {},
        removePlugin: async () => {},
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("user-pack"));
    const sections = [...container.querySelectorAll(".henira-plugin-section")];
    expect(sections.length).toBe(2);
    // 内置段 = 官方件全部（含外圈 fs）；内核件无开关、外圈官方件有开关、都无卸载
    expect(sections[0]?.textContent).toContain("plugin-session");
    expect(sections[0]?.textContent).toContain("plugin-fs");
    expect(sections[0]?.querySelectorAll('button[role="switch"]').length).toBe(1);
    expect(sections[0]?.textContent).not.toContain(zh["settings.plugins.remove"]);
    // 可管理段 = 目录件（可下钻进详情——卸载住详情页，2026-12-22 下沉：列表无卸载钮）
    expect(sections[1]?.textContent).toContain("user-pack");
    expect(sections[1]?.querySelector(".henira-plugin-drill")).not.toBeNull();
    expect(sections[1]?.textContent).not.toContain(zh["settings.plugins.remove"]);
  });

  it("创建插件入口（skills.md §5 批 2）：prefill 引导文案 + 关设置弹窗，文案走 locale", async () => {
    const base = fixtureCtx();
    const prefill = vi.fn();
    const closeSettings = vi.fn();
    const ctx: WebPartContext = {
      ...base,
      host: { ...base.host, prefill },
      closeSettings,
      client: {
        ...base.client,
        listPlugins: async () => ({ plugins: [], fingerprint: "abc123456789" }),
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.empty"]));
    const button = screen.getByRole("button", { name: zh["settings.plugins.createPlugin"] });
    button.click();
    expect(prefill).toHaveBeenCalledWith({ text: zh["settings.plugins.createPluginDraft"] });
    expect(closeSettings).toHaveBeenCalledTimes(1);
  });

  it("web 源设置（D-096 续）：无自动项 + resolved 显示 + 缺 key 项点开填 key 表单（不选中）", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    let searchProviders = [
      { id: "deepseek", available: true },
      { id: "tavily", available: false },
    ];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-web",
              version: "0.0.0",
              name: "plugin-web",
              source: "official" as const,
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        getWebSources: async () => ({
          configured: { searchProvider: null, fetchProvider: null },
          resolved: { searchProvider: "deepseek", fetchProvider: "http" },
          search: searchProviders,
          fetch: [{ id: "http", available: true }],
        }),
        setPluginOptions: async (_id, options) => {
          calls.push(`options:${JSON.stringify(options)}`);
        },
        putCredential: async (sourceId, key) => {
          calls.push(`credential:${sourceId}:${key}`);
          // 写凭据后该源可用（availability = 凭据在场语义）
          searchProviders = searchProviders.map((p) =>
            p.id === sourceId ? { ...p, available: true } : p,
          );
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("plugin-web"));
    // 网络源住详情页（2026-12-22 下沉）：下钻 plugin-web
    fireEvent.click(
      container.querySelector('[data-plugin-id="plugin-web"] .henira-plugin-drill') as HTMLElement,
    );
    await waitFor(() =>
      expect(container.querySelector(".henira-plugin-web-sources")).not.toBeNull(),
    );
    const triggers = container.querySelectorAll(
      ".henira-plugin-web-sources .henira-select-trigger",
    );
    // 触发钮显示 resolved 解析值（deepseek / http）——不是「自动」
    expect(triggers[0]?.textContent).toContain("deepseek");
    expect(triggers[1]?.textContent).toContain("http");
    // 弹层：无「自动」项；缺 key 项灰样式但可点（data-action）
    fireEvent.click(triggers[0] as HTMLButtonElement);
    const options = [...container.querySelectorAll("[role='option']")];
    expect(options.some((o) => o.textContent?.includes("自动"))).toBe(false);
    const missing = options.find((o) => o.textContent?.includes("tavily")) as HTMLButtonElement;
    expect(missing.disabled).toBe(false);
    expect(missing.getAttribute("data-action")).toBe("true");
    // 点缺 key 项 → 填 key 表单展开（不触发 options 写）
    fireEvent.click(missing);
    const form = await waitFor(() => {
      const el = container.querySelector(".henira-web-key-form");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(form.getAttribute("data-source")).toBe("tavily");
    // 保存 → putCredential + 表单收起 + refetch 后 tavily 变白项
    fireEvent.change(form.querySelector("input") as HTMLInputElement, {
      target: { value: "tvly-test" },
    });
    const save = [...form.querySelectorAll("button")].find(
      (b) => b.textContent === zh["settings.plugins.webKeySave"],
    ) as HTMLButtonElement;
    fireEvent.click(save);
    await waitFor(() => expect(calls).toContain("credential:tavily:tvly-test"));
    await waitFor(() => expect(container.querySelector(".henira-web-key-form")).toBeNull());
    fireEvent.click(triggers[0] as HTMLButtonElement);
    const tavily = [...container.querySelectorAll("[role='option']")].find(
      (o) => o.textContent === "tavily",
    ) as HTMLButtonElement;
    fireEvent.click(tavily);
    await waitFor(() =>
      expect(calls.some((c) => c.startsWith("options:") && c.includes("tavily"))).toBe(true),
    );
  });
});

describe("插件页 MCP 详情（C5，D-064）", () => {
  it("mcp server 行渲染（名/目标/确认徽章）+ 确认按钮接线 confirmPluginMcp；plugin-mcp 可停用不可卸载", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-mcp",
              version: "0.0.0",
              name: "plugin-mcp",
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
            {
              id: "echo-mcp",
              version: "1.0.0",
              name: "echo-mcp",
              forms: ["content"] as const,
              enabled: true,
              state: "loaded" as const,
              mcp: [
                {
                  name: "echo",
                  target: "node stub.js",
                  confirmed: true,
                  kind: "stdio" as const,
                  command: "node stub.js",
                  args: [],
                },
                {
                  name: "cred",
                  target: "node stub.js --x",
                  confirmed: false,
                  kind: "stdio" as const,
                  command: "node stub.js",
                  args: ["--x"],
                  description: "带凭据的回显服务",
                },
              ],
              warnings: [],
            },
          ],
          fingerprint: "fedcba987654",
        }),
        setPluginEnabled: async (id, enabled) => {
          calls.push(`enabled:${id}:${String(enabled)}`);
        },
        confirmPluginMcp: async (id) => {
          calls.push(`confirmMcp:${id}`);
        },
        removePlugin: async (id) => {
          calls.push(`remove:${id}`);
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("echo-mcp"));
    // 一级列表：plugin-mcp 内置外圈件——有停用开关（可关）、归入内置段；卸载住详情页
    const listSwitches = container.querySelectorAll('button[role="switch"]');
    const mcpToggle = [...listSwitches].find(
      (el) => el.closest('[data-plugin-id="plugin-mcp"]') !== null,
    );
    expect(mcpToggle).toBeDefined();
    expect(
      [...container.querySelectorAll("button")].every(
        (b) =>
          b.textContent !== zh["settings.plugins.remove"] ||
          b.closest('[data-plugin-detail="echo-mcp"]') !== null,
      ),
    ).toBe(true);
    expect(container.textContent).toContain(zh["settings.plugins.builtinSection"]);
    // MCP 明细住详情页（2026-12-22 下沉）：下钻 echo-mcp
    fireEvent.click(
      container.querySelector('[data-plugin-id="echo-mcp"] .henira-plugin-drill') as HTMLElement,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="echo-mcp"]')).not.toBeNull(),
    );
    // server 名行可见（§6.4：连接目标必须在详情可见）——2026-12-23 行语法终形：
    // 一行服务名（写了 description 显第二行）、点行出整宽 JSON 块（cred 是未确认的行）
    const mcpDetail = container.querySelector('[data-plugin-detail="echo-mcp"]') as HTMLElement;
    expect(mcpDetail.textContent).toContain("cred");
    expect(mcpDetail.textContent).toContain("带凭据的回显服务");
    expect(mcpDetail.querySelector(".henira-plugin-item-command")).toBeNull();
    const credRow = mcpDetail.querySelector('[data-server="cred"]') as HTMLElement;
    expect(credRow.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(credRow);
    const mcpJson = mcpDetail.querySelector(".henira-plugin-item-command");
    expect(mcpJson?.textContent).toContain('"cred"');
    expect(mcpJson?.textContent).toContain('"--x"');
    expect(credRow.getAttribute("aria-expanded")).toBe("true");
    // 待确认警示行在场；详情段零徽章
    expect(mcpDetail.textContent).toContain(zh["settings.plugins.mcpNotice"]);
    expect(mcpDetail.querySelector(".henira-plugin-badge")).toBeNull();
    // 确认按钮（有未确认 server 才出，住段头动作位）→ confirmPluginMcp
    const confirmButton = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === zh["settings.plugins.mcpConfirm"],
    );
    expect(confirmButton).toBeDefined();
    fireEvent.click(confirmButton as HTMLButtonElement);
    await waitFor(() => expect(calls).toContain("confirmMcp:echo-mcp"));
  });
});

describe("插件页两级下转（2026-12-22）", () => {
  it("一级行带描述与计数摘要、钩子原文不下放列表；下钻详情分段齐全；返回回列表", async () => {
    const base = fixtureCtx();
    // 确认态可变（点「确认执行」后重取清单 → 警示行与段头钮消失的回归锁）
    let hooksConfirmed = false;
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "kitchen-sink",
              version: "1.2.0",
              name: "kitchen-sink",
              source: "managed" as const,
              description: "啥都有的演示包",
              forms: ["content"] as const,
              enabled: true,
              state: "loaded" as const,
              skills: [{ name: "greet", description: "打招呼" }],
              commands: [{ name: "deploy", description: "部署" }],
              hooks: [
                {
                  event: "UserPromptSubmit",
                  type: "shell" as const,
                  command: "node -e \"fs.appendFileSync(p, 'UPS')\"",
                  statusMessage: "记录提问进站",
                  confirmed: hooksConfirmed,
                },
              ],
              mcp: [{ name: "echo", target: "node stub.js", confirmed: true }],
              ui: {
                entry: "ui/main.js",
                title: "番茄测试件",
                slots: [{ name: "composer.left", description: "输入框左侧座位测试件" }],
              },
              themes: [{ name: "ocean", description: "深海蓝绿档" }],
              locales: ["zh-Hant"],
              sections: [
                {
                  dir: "prompts",
                  title: "提示词模板",
                  description: "场景化提示词",
                },
              ],
              tools: [{ name: "get_time", description: "读取当前时间" }],
              services: ["web"],
              patches: [{ kind: "tool" as const, name: "read", status: "applied" as const }],
              warnings: ["老清单告警"],
            },
          ],
          fingerprint: "abc123456789",
        }),
        setPluginEnabled: async () => {},
        removePlugin: async () => {},
        confirmPluginHooks: async () => {
          hooksConfirmed = true;
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("kitchen-sink"));
    // 一级：描述一行 + 计数摘要；钩子命令原文是明细，不进列表（用户拍板口径）
    expect(container.textContent).toContain("啥都有的演示包");
    expect(container.textContent).toContain("1 项技能");
    expect(container.textContent).toContain("1 条钩子");
    expect(container.textContent).not.toContain("node -e");
    // 下钻 → 详情分段（技能→命令→钩子→MCP→界面件→引擎→覆盖→告警）
    fireEvent.click(
      container.querySelector(
        '[data-plugin-id="kitchen-sink"] .henira-plugin-drill',
      ) as HTMLElement,
    );
    const detail = await waitFor(() => {
      const el = container.querySelector('[data-plugin-detail="kitchen-sink"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    for (const key of [
      "sectionSkills",
      "sectionCommands",
      "sectionHooks",
      "sectionMcp",
      "sectionUi",
      "sectionThemes",
      "sectionLocales",
      "sectionEngine",
      "sectionPatches",
      "sectionWarnings",
    ]) {
      expect(detail.textContent).toContain(
        (zh as Record<string, string>)[`settings.plugins.${key}`],
      );
    }
    // 引擎两小节：工具行 = 名/描述两行（行语法 2026-12-23）；服务槽带提供/顶替语义
    expect(detail.textContent).toContain(zh["settings.plugins.engineTools"]);
    expect(detail.textContent).toContain("get_time");
    expect(detail.textContent).toContain("读取当前时间");
    const toolRow = detail.querySelector('[data-tool="get_time"]') as HTMLElement;
    expect(toolRow.classList.contains("henira-plugin-item-stacked")).toBe(true);
    expect(detail.textContent).toContain(zh["settings.plugins.engineServices"]);
    expect(detail.textContent).toContain("web");
    // 界面件行（2026-12-23 终形）：第一行人话名、第二行包作者描述；槽位键=开发面地址不上行
    const uiRow = detail.querySelector('[data-slot="composer.left"]') as HTMLElement;
    expect(uiRow.textContent).toContain("番茄测试件");
    expect(uiRow.textContent).toContain("输入框左侧座位测试件");
    expect(uiRow.textContent).not.toContain("composer.left");
    expect(uiRow.classList.contains("henira-plugin-item-stacked")).toBe(true);
    // 主题段：stem 名 + 首注释描述两行；语言段：Intl 人话名 + 标记 mono 两行
    const themeRow = detail.querySelector('[data-theme-name="ocean"]') as HTMLElement;
    expect(themeRow.textContent).toContain("ocean");
    expect(themeRow.textContent).toContain("深海蓝绿档");
    const langRow = detail.querySelector('[data-lang="zh-Hant"]') as HTMLElement;
    // Intl.DisplayNames 按界面语言渲染：简体 UI 下 zh-Hant = 繁体中文（CLDR 口径）
    expect(langRow.textContent).toContain("繁体中文");
    expect(langRow.textContent).toContain("zh-Hant");
    // 词表外声明段（2026-12-23 用户裁：文件名零意义）：标题+描述即全部，
    // 无详情不可点（无 click-row、文件名永不上屏）
    const sectionRow = detail.querySelector('[data-section-dir="prompts"]') as HTMLElement;
    expect(sectionRow.textContent).toContain("提示词模板");
    expect(sectionRow.textContent).toContain("场景化提示词");
    expect(sectionRow.textContent).not.toContain("meeting.md");
    expect(sectionRow.querySelector(".henira-plugin-click-row")).toBeNull();
    // 钩子段（2026-12-23 终形）：待确认 → 段头「确认执行」+ 警示行；行 = 标题行 +
    // statusMessage 第二行（写了才显）、无箭头无 hover 面；命令默认收起点行展开
    expect(detail.textContent).toContain(zh["settings.plugins.hooksConfirm"]);
    expect(detail.textContent).toContain(zh["settings.plugins.hooksNotice"]);
    expect(detail.textContent).toContain("记录提问进站");
    const hookRow = detail.querySelector(
      '.henira-plugin-click-row[data-event="UserPromptSubmit"]',
    ) as HTMLElement;
    expect(hookRow?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(hookRow);
    expect(detail.querySelector(".henira-plugin-item-command")?.textContent).toContain(
      "appendFileSync",
    );
    expect(hookRow.getAttribute("aria-expanded")).toBe("true");
    // 确认执行 → 重取清单 → 警示行与段头钮一起消失（整段回归纯目录，无「已确认」第二套样式）
    fireEvent.click(
      [...detail.querySelectorAll("button")].find(
        (b) => b.textContent === zh["settings.plugins.hooksConfirm"],
      ) as HTMLButtonElement,
    );
    await waitFor(() =>
      expect(detail.textContent).not.toContain(zh["settings.plugins.hooksConfirm"]),
    );
    expect(detail.textContent).not.toContain(zh["settings.plugins.hooksNotice"]);
    // 返回回列表
    fireEvent.click(
      [...detail.querySelectorAll("button")].find(
        (b) => b.textContent === `← ${zh["settings.plugins.detailBack"]}`,
      ) as HTMLButtonElement,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="kitchen-sink"]')).toBeNull(),
    );
    expect(container.textContent).toContain("kitchen-sink");
  });
});

describe("统一下拉基础件（基础件批 2026-11-20）", () => {
  const opts = [
    { value: "off", label: "关" },
    { value: "low", label: "低" },
    { value: "high", label: "高" },
    { value: "max", label: "最高" },
  ];

  it("键盘：关闭态 ↓ 开面板；End/↑/Home 移动活动项（data-active）；Enter 选中收面板", () => {
    const onChange = vi.fn();
    render(<HeniraSelect value="off" options={opts} onChange={onChange} ariaLabel="档位" />);
    const trigger = screen.getByRole("button", { name: "档位" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" }); // 关闭态 ↓ = 开面板（活动项=当前值）
    const active = () => document.querySelector("[role='option'][data-kbd='true']");
    expect(active()?.textContent).toBe("关");
    fireEvent.keyDown(trigger, { key: "End" });
    expect(active()?.textContent).toBe("最高");
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(active()?.textContent).toBe("高");
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("high");
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
  });

  it("Esc 收（焦点归还触发钮）+ 外点收（useDismiss 统一出口）", () => {
    const onChange = vi.fn();
    render(<HeniraSelect value="off" options={opts} onChange={onChange} ariaLabel="档位" />);
    const trigger = screen.getByRole("button", { name: "档位" });
    fireEvent.click(trigger);
    expect(screen.getByRole("listbox", { name: "档位" })).not.toBeNull();
    fireEvent.keyDown(trigger, { key: "Escape" }); // capture 到 document 监听
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body); // 面板外按下
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
  });

  it("Esc 只收最上层：弹层在 capture 止住，外层 document 监听不触发（设置弹窗不连关）", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      render(<HeniraSelect value="off" options={opts} onChange={vi.fn()} ariaLabel="档位" />);
      const trigger = screen.getByRole("button", { name: "档位" });
      fireEvent.click(trigger);
      expect(screen.getByRole("listbox", { name: "档位" })).not.toBeNull();
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
      expect(outer).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("弹向：auto 在 jsdom（rect 全 0）判向下；direction=up 钉死向上", () => {
    render(<HeniraSelect value="off" options={opts} onChange={vi.fn()} ariaLabel="档位" />);
    fireEvent.click(screen.getByRole("button", { name: "档位" }));
    expect(document.querySelector(".henira-select-pop")?.getAttribute("data-direction")).toBe(
      "down",
    );
    cleanup();
    render(
      <HeniraSelect
        value="off"
        options={opts}
        onChange={vi.fn()}
        ariaLabel="档位"
        direction="up"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "档位" }));
    expect(document.querySelector(".henira-select-pop")?.getAttribute("data-direction")).toBe("up");
  });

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

describe("ContextUsageButton（compaction.md §4.11）", () => {
  type Context = NonNullable<SessionState["context"]>;

  function contextCtx(
    context: Context | undefined,
    compacting = false,
    queue: QueuedPrompt[] = [],
  ): WebPartContext {
    const store: RowStoreLike = {
      getSession: () => ({
        rows: [],
        state: {
          busy: false,
          ...(context !== undefined ? { context } : {}),
          ...(compacting ? { compacting: true } : {}),
          ...(queue.length > 0 ? { queue } : {}),
        },
      }),
      subscribe: () => () => {},
    };
    return fixtureCtx({ store });
  }

  const normal: Context = {
    used: 80_000,
    size: 128_000,
    pressure: 108_800,
    hardLimit: 127_000,
    estimated: false,
    cacheHitRate: 0.82,
    parts: { system: 10_000, tools: 6_000, messages: 64_000 },
  };

  it("用量为 0 / 无读数 / 非法时不渲染", () => {
    for (const context of [undefined, { ...normal, used: 0 }, { ...normal, size: 0 }]) {
      const { container } = render(<ContextUsageButton ctx={contextCtx(context)} />);
      expect(container.querySelector(".henira-context-entry")).toBeNull();
      cleanup();
    }
  });

  it("圆环入口无数字；aria-label/ title 带完整读数", () => {
    const { container, getByRole } = render(<ContextUsageButton ctx={contextCtx(normal)} />);
    const button = getByRole("button", { name: /上下文用量/ });
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("");
    expect(button.getAttribute("aria-label")).toBe("上下文用量 80K/128K (63%)");
    expect(button.getAttribute("title")).toBe("上下文用量 80K/128K (63%)");
    expect(button.getAttribute("data-warning")).toBeNull();
    expect(container.querySelector(".henira-context-pop")).toBeNull();
  });

  it("点击开面板：分段 + 精确/估算 + 缓存命中率（低于 78% 不显示）", () => {
    const { getByRole, queryByText, rerender } = render(
      <ContextUsageButton ctx={contextCtx(normal)} />,
    );
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    expect(screen.getByText("上下文用量")).not.toBeNull();
    expect(screen.getByText("80K/128K (63%)")).not.toBeNull();
    expect(screen.getByText("精确")).not.toBeNull();
    expect(screen.getByText("系统提示")).not.toBeNull();
    expect(screen.getByText("工具表")).not.toBeNull();
    expect(screen.getByText("消息")).not.toBeNull();
    expect(screen.getByText("缓存命中率 82%")).not.toBeNull();
    expect(queryByText(/距自动压缩还差/)).toBeNull();

    rerender(
      <ContextUsageButton ctx={contextCtx({ ...normal, estimated: true, cacheHitRate: 0.5 })} />,
    );
    expect(screen.getByText("估算")).not.toBeNull();
    expect(queryByText(/缓存命中率/)).toBeNull();
  });

  it("三段条按上限折算（占用 + 构成二合一）：段宽分母是 size，用量 63% 就渲染 63% 宽", () => {
    const { getByRole, container } = render(<ContextUsageButton ctx={contextCtx(normal)} />);
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    const segs = container.querySelectorAll<HTMLElement>(".henira-context-seg");
    expect(segs).toHaveLength(3);
    // normal: used 80K / size 128K / parts 10K+6K+64K——按 used 折是恒满格的旧实现（2026-11-27 纠偏）
    expect([...segs].map((el) => el.style.width)).toEqual(["8%", "5%", "50%"]);
  });

  it("磁盘快照恢复（partial）：只显示总量与恢复说明，不渲染三段明细（§4.11）", () => {
    const { getByRole, queryByText } = render(
      <ContextUsageButton ctx={contextCtx({ ...normal, partial: true })} />,
    );
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    expect(screen.getByText("80K/128K (63%)")).not.toBeNull();
    expect(screen.getByText(/已按账本恢复/)).not.toBeNull();
    expect(queryByText("系统提示")).toBeNull();
    expect(queryByText("工具表")).toBeNull();
    expect(queryByText("消息")).toBeNull();
  });

  it("预警窗口：圆环警示色 + 写明距自动压缩还差 N%", () => {
    const { getByRole } = render(
      <ContextUsageButton ctx={contextCtx({ ...normal, used: 100_000 })} />,
    );
    const button = getByRole("button", { name: /上下文用量/ });
    expect(button.getAttribute("data-warning")).toBe("true");
    fireEvent.click(button);
    expect(screen.getByText("距自动压缩还差 6%")).not.toBeNull();
  });

  it("N 为 0 换文案；悬停开合（指针移入面板不收起）", async () => {
    const { container, getByRole } = render(
      <ContextUsageButton ctx={contextCtx({ ...normal, used: 108_800 })} />,
    );
    const trigger = getByRole("button", { name: /上下文用量/ });
    fireEvent.mouseEnter(trigger);
    expect(screen.getByText("下一步请求前自动压缩")).not.toBeNull();
    fireEvent.mouseLeave(trigger);
    await waitFor(() => {
      expect(container.querySelector(".henira-context-pop")).toBeNull();
    });
  });

  it("压缩进行中：入口禁用（40% 态由 data 属性驱动）", () => {
    const { getByRole } = render(<ContextUsageButton ctx={contextCtx(normal, true)} />);
    const button = getByRole("button", { name: /上下文用量/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("data-compacting")).toBe("true");
  });

  it("手动压缩入口（D-092）：「压缩」只把 /compact 交给输入框（host.prefill），不调 compact()", () => {
    const compact = vi.fn(async () => ({ state: "accepted" as const }));
    const prefill = vi.fn();
    const base = fixtureCtx({ store: contextCtx(normal).store });
    const ctx: WebPartContext = {
      ...base,
      client: { ...base.client, compact },
      host: { ...base.host, prefill },
    };
    const { getByRole, queryByRole } = render(<ContextUsageButton ctx={ctx} />);
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    fireEvent.click(getByRole("button", { name: "压缩" }));
    expect(prefill).toHaveBeenCalledWith({ text: "/compact" });
    expect(compact).not.toHaveBeenCalled();
    // 命令交给输入框后面板收起——视线归输入框，发送由用户点
    expect(queryByRole("dialog")).toBeNull();
  });

  it("输入框已有草稿：「压缩」不交给输入框（不覆盖），就地提示先发送或清空（D-092）", () => {
    const prefill = vi.fn();
    const base = fixtureCtx({ store: contextCtx(normal).store });
    const ctx: WebPartContext = {
      ...base,
      host: { ...base.host, prefill },
      composer: { draft: "还没发的话" } as ComposerApi,
    };
    const { getByRole } = render(<ContextUsageButton ctx={ctx} />);
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    fireEvent.click(getByRole("button", { name: "压缩" }));
    expect(prefill).not.toHaveBeenCalled();
    expect(screen.getByText("输入框里有未发送的内容，先发送或清空再压缩")).not.toBeNull();
  });

  it("压缩已排队（state.queue 带 compact）：面板显示排队态、不再给第二次提交入口", () => {
    const queued: QueuedPrompt = {
      id: "q-c",
      kind: "compact",
      text: "/compact",
      steer: false,
    };
    const { getByRole } = render(<ContextUsageButton ctx={contextCtx(normal, false, [queued])} />);
    fireEvent.click(getByRole("button", { name: /上下文用量/ }));
    expect(screen.getByText("压缩已排队（在排队卡中可删除或立即发送）")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "压缩" })).toBeNull();
  });
});

describe("压缩活态与熔断横幅（composer）", () => {
  function stateCtx(
    state: Partial<SessionState>,
    overrides: Partial<WebPartContext> = {},
  ): WebPartContext {
    const base = fixtureCtx();
    const snapshot = { rows: [], state: { busy: false, ...state } };
    return {
      ...base,
      ...overrides,
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
    };
  }

  it("压缩中（忙或闲）：空草稿显示停止钮，点击走 interrupt", () => {
    const ctx = stateCtx({ compacting: true });
    const interrupt = vi.spyOn(ctx.client, "interrupt");
    renderComposer(ctx);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(interrupt).toHaveBeenCalledWith("s-1");
  });

  it("熔断横幅：失败原因 + 重试压缩 / 新开会话；重试只把 /compact 交给输入框（D-092）", () => {
    const compact = vi.fn(async () => ({ state: "accepted" as const }));
    const prefill = vi.fn();
    const base = stateCtx({ compactionBreaker: "failures" });
    const ctx: WebPartContext = {
      ...base,
      client: { ...base.client, compact },
      host: { ...base.host, prefill },
    };
    renderComposer(ctx);
    expect(screen.getByText("自动压缩已暂停：连续失败 3 次。")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试压缩" }));
    expect(prefill).toHaveBeenCalledWith({ text: "/compact" });
    expect(compact).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "新开会话" })).not.toBeNull();
  });
});

describe("命令菜单与提交（commands.md §9 判据 5–7 / 10 / 11，D-102）", () => {
  const COMMAND_CATALOG = {
    commands: [
      { name: "plugin", description: "打开插件管理", kind: "action" as const, source: "builtin" },
      {
        name: "deploy",
        description: "部署服务",
        kind: "prompt" as const,
        source: "mock",
        argumentHint: "[环境]",
      },
    ],
    skills: [
      { name: "git-commit-helper", description: "写提交信息", source: "user-plugin", path: "x" },
    ],
  };

  function commandCtx(opts: {
    commands?: unknown;
    expandCommand?: (sessionId: string, name: string, args?: string) => Promise<{ text: string }>;
    openSettings?: () => void;
    prompt?: ReturnType<typeof vi.fn>;
  }): { ctx: WebPartContext; prompt: ReturnType<typeof vi.fn> } {
    const base = fixtureCtx();
    const prompt = opts.prompt ?? vi.fn(async () => ({ queued: false, id: null }));
    const snapshot = { rows: [], state: { busy: false } };
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        prompt,
        ...(opts.commands !== undefined ? { commands: opts.commands as never } : {}),
        ...(opts.expandCommand !== undefined ? { expandCommand: opts.expandCommand } : {}),
      },
      ...(opts.openSettings !== undefined ? { openSettings: opts.openSettings } : {}),
      store: {
        getSession: () => snapshot,
        subscribe: () => () => {},
      },
    };
    return { ctx, prompt };
  }

  async function typeInto(area: HTMLElement, value: string): Promise<void> {
    await typeComposer(area, value);
  }

  function areaOf(container: HTMLElement): HTMLElement {
    return composerAreaOf(container);
  }

  it("菜单：/ 起手弹两区（命令 + 技能）、前缀过滤收窄（判据 5 数据面）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const openSettings = vi.fn();
    const { ctx } = commandCtx({ commands, openSettings });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/");
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull());
    expect(screen.getByText("/plugin")).not.toBeNull();
    expect(screen.getByText("/git-commit-helper")).not.toBeNull();
    expect(screen.getByText("命令")).not.toBeNull();
    expect(screen.getByText("技能")).not.toBeNull();
    await typeInto(areaOf(view.container), "/dep");
    expect(screen.getByText("部署服务")).not.toBeNull();
    expect(screen.queryByText("/plugin")).toBeNull(); // 前缀过滤收窄
    expect(screen.queryByText("git-commit-helper")).toBeNull();
    expect(commands).toHaveBeenCalledWith("s-1");
  });

  it("命令起手上升沿重拉：装完插件的命令当拍进菜单（非空快照不再整段会话缓存，2026-12-22）", async () => {
    const catalog = {
      commands: [
        { name: "plugin", description: "打开插件管理", kind: "action" as const, source: "builtin" },
      ],
      skills: [],
    };
    const commands = vi.fn(async () => catalog);
    const { ctx } = commandCtx({ commands });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    // 旧表基线：/hel 无匹配（hello 还没装）
    await typeInto(area, "/hel");
    await waitFor(() => expect(screen.getByText("无匹配命令")).not.toBeNull());
    // 装完插件（服务端读者件已刷、目录已变）：清空草稿再起手 = 上升沿 → 必须重拉出新表
    catalog.commands.push({
      name: "hello",
      description: "即时验收",
      kind: "prompt" as const,
      source: "instant",
    } as never); // 基线数组字面量只推了 action 一项——宽入档（同文件 partial 测试 as never 口径）
    await typeInto(area, "");
    await typeInto(area, "/hel");
    await waitFor(() => expect(screen.getByText("/hello")).not.toBeNull());
    expect(commands.mock.calls.length).toBeGreaterThanOrEqual(3); // 预热 + 首起手 + 重起手
  });

  it("选中 prompt 命令 → 回填 /deploy + 空格；技能 → 回填 /名（§3.4 三次修订）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const { ctx } = commandCtx({ commands });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "/");
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull());
    fireEvent.mouseDown(screen.getByText("部署服务"));
    expect(area.textContent).toBe("/deploy ");
    await typeInto(area, "/");
    await waitFor(() => expect(screen.getByText("/git-commit-helper")).not.toBeNull());
    fireEvent.mouseDown(screen.getByText("/git-commit-helper"));
    expect(area.textContent).toBe("/git-commit-helper "); // §3.4 三次修订：技能统一 `/名 ` 回填
  });

  it("中间位置输 /：词段触发弹菜单、回填只替换词段保留两侧文字（§3.1/§3.4）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const openSettings = vi.fn(); // 无门面 = action 行被能力协商过滤，须有门 /plugin 才在列
    const { ctx } = commandCtx({ commands, openSettings });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "帮我 /dep");
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull()); // 光标处词段触发 + 前缀过滤
    fireEvent.mouseDown(screen.getByText("部署服务"));
    expect(area.textContent).toBe("帮我 /deploy "); // 两侧保留：「帮我 」在前
  });

  it("中间命令提交：token 内联展开、用户文字保留（§3 提交三次修订）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn(async (_sessionId: string, name: string, args?: string) => ({
      text: `展开(${name};${args ?? ""})`,
    }));
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, expandCommand, prompt });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "帮我 /deploy staging 好的");
    fireEvent.keyDown(area, { key: "Enter" });
    // 展示/模型面分离（§3 提交 2″）：text = 用户原文（账本行渲染），modelText = 合成文本
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith(
        "s-1",
        "帮我 /deploy staging 好的",
        expect.objectContaining({ modelText: "帮我 展开(deploy;staging 好的)" }),
      ),
    );
    expect(area.textContent).toBe("");
  });

  it("中间技能 token 提交：客户端转提示句内联替换（§3 提交 2′）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn();
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, expandCommand, prompt });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "先 /git-commit-helper 看看");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith(
        "s-1",
        "先 /git-commit-helper 看看",
        expect.objectContaining({
          modelText: "先 请使用技能 `git-commit-helper` 处理以下任务：\n\n看看",
        }),
      ),
    );
    expect(expandCommand).not.toHaveBeenCalled();
  });

  it("未识别 token：整条照常当消息发（/etc/hosts 不误伤）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, prompt });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "看 /etc/hosts 配置");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "看 /etc/hosts 配置", expect.anything()),
    );
  });

  it("选中 action 命令 → 回填 `/plugin ` 不立即执行；完整名提交才执行（§3.7 修订）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const openSettings = vi.fn();
    const { ctx } = commandCtx({ commands, openSettings });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/");
    await waitFor(() => expect(screen.getByText("/plugin")).not.toBeNull());
    fireEvent.mouseDown(screen.getByText("/plugin"));
    expect(areaOf(view.container).textContent).toBe("/plugin "); // 选中不直发：统一回填
    expect(openSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" }); // 草稿完整名 → 提交路径单点执行
    await waitFor(() => expect(openSettings).toHaveBeenCalledWith("plugins"));
    expect(areaOf(view.container).textContent).toBe("");
  });

  it("↑↓ 移动高亮且不被渲染重置（箭头死锁回归锁：actionFace memo 身份稳定，§3.7）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const openSettings = vi.fn();
    const { ctx } = commandCtx({ commands, openSettings }); // 无门面 = action 行被过滤，/plugin 不在
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "/");
    await waitFor(() => expect(screen.getByText("/plugin")).not.toBeNull());
    const rows = () => [...view.container.querySelectorAll(".henira-command-menu-row")];
    expect(rows()[0].classList.contains("is-highlighted")).toBe(true); // 初始第 0 行
    fireEvent.keyDown(area, { key: "ArrowDown" });
    await waitFor(() => expect(rows()[1].classList.contains("is-highlighted")).toBe(true));
    fireEvent.keyDown(area, { key: "ArrowDown" });
    await waitFor(() => expect(rows()[2].classList.contains("is-highlighted")).toBe(true));
    fireEvent.keyDown(area, { key: "ArrowUp" });
    await waitFor(() => expect(rows()[1].classList.contains("is-highlighted")).toBe(true));
  });

  it("↓ 到 deploy 后 Enter → 回填 `/deploy `（所有者实测口径：选中填回输入框）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const openSettings = vi.fn();
    const expandCommand = vi.fn();
    const { ctx } = commandCtx({ commands, openSettings, expandCommand });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "/");
    await waitFor(() => expect(screen.getByText("/plugin")).not.toBeNull());
    const rows = () => [...view.container.querySelectorAll(".henira-command-menu-row")];
    // 等「目录到达 → menuItems 变化 → 高亮复位」这一拍的 passive effect 刷完：
    // CI 偶发它晚于 ArrowDown 才跑，setHighlight(0) 会把箭头刚设的 1 压回去（推断，见 50-open）。
    await act(async () => {});
    fireEvent.keyDown(area, { key: "ArrowDown" }); // 0 → 1 = /deploy
    // 高亮是 React 状态：等行真的亮起来再 Enter（CI 偶发：Enter 仍选中 /plugin）
    await waitFor(() => expect(rows()[1].classList.contains("is-highlighted")).toBe(true));
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(area.textContent).toBe("/deploy "));
    expect(expandCommand).not.toHaveBeenCalled();
  });

  it("提交 prompt 命令 → REST expand → 展开文本直发，草稿清空（判据 6）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn(async () => ({ text: "Deploy to staging." }));
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, expandCommand, prompt });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/deploy staging");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    // 展示/模型面分离：prompt 收用户原文，模型面走 modelText（合成文本）
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith(
        "s-1",
        "/deploy staging",
        expect.objectContaining({ modelText: "Deploy to staging." }),
      ),
    );
    expect(expandCommand).toHaveBeenCalledWith("s-1", "deploy", "staging");
    expect(areaOf(view.container).textContent).toBe("");
  });

  it("完整裸命令名回车 → 走提交（无参展开直发），不被菜单回填拦下（活体实锚）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn(async () => ({ text: "Deploy to ." }));
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, expandCommand, prompt });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/deploy");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith(
        "s-1",
        "/deploy",
        expect.objectContaining({ modelText: "Deploy to ." }),
      ),
    );
    expect(expandCommand).toHaveBeenCalledWith("s-1", "deploy", "");
  });

  it("部分名回车 → 选中高亮行回填补全（判据 5 键盘面）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn();
    const { ctx } = commandCtx({ commands, expandCommand });
    const view = renderComposer(ctx);
    const area = areaOf(view.container);
    await typeInto(area, "/dep");
    await waitFor(() => expect(screen.getByText("/deploy")).not.toBeNull());
    fireEvent.keyDown(area, { key: "Enter" });
    expect(area.textContent).toBe("/deploy ");
    expect(expandCommand).not.toHaveBeenCalled();
  });

  it("发送失败恢复原始命令草稿（不是展开文本）（盲审 P3-5）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn(async () => ({ text: "Deploy to staging." }));
    const prompt = vi.fn(async () => {
      throw new Error("boom");
    });
    const { ctx } = commandCtx({ commands, expandCommand, prompt });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/deploy staging");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() => expect(prompt).toHaveBeenCalled());
    expect(areaOf(view.container).textContent).toBe("/deploy staging");
  });

  it("/compact 特判先于命令表：表里没有 compact 也不影响（D-092 回归）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const expandCommand = vi.fn();
    const compact = vi.fn(async () => ({ state: "queued" as const }));
    const { ctx } = commandCtx({ commands, expandCommand });
    const ctxWithCompact: WebPartContext = {
      ...ctx,
      client: { ...ctx.client, compact },
    };
    const view = renderComposer(ctxWithCompact);
    await typeInto(areaOf(view.container), "/compact 保留决定");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() => expect(compact).toHaveBeenCalledWith("s-1", "保留决定"));
    expect(expandCommand).not.toHaveBeenCalled();
  });

  it("旧宿主（client.commands 缺席）→ /deploy 照常当消息发（能力缺席口径）", async () => {
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ prompt });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/deploy staging");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith("s-1", "/deploy staging", expect.anything()),
    );
    expect(screen.queryByText("命令")).toBeNull(); // 菜单不弹
  });

  it("无门面宿主：action 行不渲染；直敲 /plugin 当消息发（判据 11）", async () => {
    const commands = vi.fn(async () => COMMAND_CATALOG);
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, prompt }); // openSettings 缺席
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/");
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull());
    expect(screen.queryByText("/plugin")).toBeNull(); // action 过滤
    await typeInto(areaOf(view.container), "/plugin");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() => expect(prompt).toHaveBeenCalledWith("s-1", "/plugin", expect.anything()));
  });

  it("拉取失败 → 两区缺席「无匹配命令」兜底；提交按未命中当消息发（判据 10）", async () => {
    const commands = vi.fn(async () => {
      throw new Error("boom");
    });
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const { ctx } = commandCtx({ commands, prompt });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/");
    await waitFor(() => expect(screen.getByText("无匹配命令")).not.toBeNull());
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    await waitFor(() => expect(prompt).toHaveBeenCalledWith("s-1", "/", expect.anything()));
  });

  it("预热空表（装配窗口）→ 重开菜单补拉出真表（commands.md §3 每次需要时重拉）", async () => {
    // 活体实锤（2026-12-16）：硬刷新进已有会话，预热 GET 只读在册 → 未装配空表是真话；
    // 空表态唯一出口 = `/` 起手补拉，否则「无匹配命令」永久死路（提交路径已有对称补拉）。
    // 2026-12-22 起手上升沿语义：预热与首次起手各拉一拍（起手沿作废重拉），仍空 →
    // 无匹配兜底；下一拍装配落定后再起手 → 出真表。
    const empty = { commands: [], skills: [] };
    const commands = vi
      .fn()
      .mockResolvedValueOnce(empty) // 预热：会话未装配完成
      .mockResolvedValueOnce(empty) // 首次起手重拉：仍未装配（真话）
      .mockResolvedValue(COMMAND_CATALOG); // 再次起手：装配已落
    const { ctx } = commandCtx({ commands });
    const view = renderComposer(ctx);
    await typeInto(areaOf(view.container), "/");
    await waitFor(() => expect(screen.getByText("无匹配命令")).not.toBeNull()); // 空表态兜底
    await typeInto(areaOf(view.container), ""); // 收起草稿
    await typeInto(areaOf(view.container), "/"); // 重开菜单 = 需要目录 → 起手重拉
    await waitFor(() => expect(screen.getByText("部署服务")).not.toBeNull());
    expect(commands).toHaveBeenCalledTimes(3);
  });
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

describe("手动压缩经输入框提交（D-092）", () => {
  type CompactFn = NonNullable<HeniraClientLike["compact"]>;

  function compactCtx(
    compact: CompactFn | undefined,
    state: Partial<SessionState> = {},
  ): {
    ctx: WebPartContext;
    compact: CompactFn;
  } {
    const base = fixtureCtx();
    const mock = compact ?? vi.fn(async () => ({ state: "queued" as const }));
    const snapshot = { rows: [], state: { busy: false, ...state } };
    return {
      compact: mock,
      ctx: {
        ...base,
        ...(compact === undefined ? {} : { client: { ...base.client, compact: mock } }),
        store: {
          getSession: () => snapshot,
          subscribe: () => () => {},
        },
      },
    };
  }

  function areaOf(container: HTMLElement): HTMLElement {
    return composerAreaOf(container);
  }

  function typeInto(area: HTMLElement, value: string): void {
    area.textContent = value;
    fireEvent.input(area); // contenteditable：DOM 真源同步（同步派发，无 await 需求）
  }

  it("parseCompactCommand：只认整条输入的首词（大小写不敏感），其后为说明", () => {
    expect(parseCompactCommand("/compact")).toEqual({});
    expect(parseCompactCommand("  /COMPACT \n 保留决定与文件 ")).toEqual({
      instructions: "保留决定与文件",
    });
    expect(parseCompactCommand("/compactfoo")).toBeUndefined();
    expect(parseCompactCommand("请执行 /compact")).toBeUndefined();
    expect(parseCompactCommand("普通消息")).toBeUndefined();
  });

  it("输入框敲 /compact + 回车 → compact(sessionId, instructions)，不走 prompt，草稿清空", async () => {
    const compact = vi.fn(async () => ({ state: "queued" as const }));
    const { ctx } = compactCtx(compact);
    const prompt = vi.spyOn(ctx.client, "prompt");
    const { container } = renderComposer(ctx);
    const area = areaOf(container);
    typeInto(area, "/compact 保留决定与文件");
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => {
      expect(compact).toHaveBeenCalledWith("s-1", "保留决定与文件");
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(areaOf(container).textContent).toBe("");
  });

  it("正文里的 /compact 不是命令：照常当消息发", async () => {
    const { ctx, compact } = compactCtx(undefined);
    const prompt = vi.spyOn(ctx.client, "prompt");
    const { container } = renderComposer(ctx);
    typeInto(areaOf(container), "请执行 /compact 清理上下文");
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    await waitFor(() => {
      expect(prompt).toHaveBeenCalledWith("s-1", "请执行 /compact 清理上下文", expect.anything());
    });
    expect(compact).not.toHaveBeenCalled();
  });

  it("忙时 Ctrl+Enter 对 /compact 仍是排队提交（steer 对压缩无效）", async () => {
    const compact = vi.fn(async () => ({ state: "queued" as const }));
    const { ctx } = compactCtx(compact, { busy: true });
    const { container } = renderComposer(ctx);
    typeInto(areaOf(container), "/compact");
    fireEvent.keyDown(areaOf(container), { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(compact).toHaveBeenCalledWith("s-1", undefined);
    });
  });

  it("被拒（已有压缩在跑或排队）→ 草稿回填 + 行内原因，不静默清空", async () => {
    const compact = vi.fn(async () => ({
      state: "rejected" as const,
      reason: "compaction-in-progress" as const,
    }));
    const { ctx } = compactCtx(compact);
    const { container } = renderComposer(ctx);
    typeInto(areaOf(container), "/compact");
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    const hint = await screen.findByRole("alert");
    expect(hint.textContent).toBe("已有压缩在进行或排队，命令已留在输入框");
    // 草稿回填经 ComposerInput 的 effect 落 DOM：alert 先现身后文本可能还差一拍（CI 偶发实测）
    await waitFor(() => expect(areaOf(container).textContent).toBe("/compact"));
  });

  it("历史不足在消费时被跳过 → 活态回执到达时行内说明（非失败态），草稿不回填；旧回执不重放", async () => {
    const compact = vi.fn(async () => ({ state: "accepted" as const }));
    const base = fixtureCtx();
    const snapshot = { rows: [], state: { busy: false } as SessionState };
    const ctx: WebPartContext = {
      ...base,
      client: { ...base.client, compact },
      store: { getSession: () => snapshot, subscribe: () => () => {} },
    };
    // 快照里带来的旧回执（刷新 / 重开）不重放
    snapshot.state = {
      ...snapshot.state,
      compactionNotice: { id: "n-old", reason: "history-insufficient" },
    };
    const { container, rerender } = renderComposer(ctx);
    expect(screen.queryByText("可压缩的历史不足，无需压缩")).toBeNull();
    typeInto(areaOf(container), "/compact");
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    await waitFor(() => {
      expect(compact).toHaveBeenCalledWith("s-1", undefined);
    });
    // 受理 ≠ 结果：accepted 之后还没有任何说明（跳过要到消费时才知道）
    expect(screen.queryByText("可压缩的历史不足，无需压缩")).toBeNull();
    // 宿主活态带回执（新 id）→ 输入栏行内说明，草稿不回填、不是失败态
    snapshot.state = {
      ...snapshot.state,
      compactionNotice: { id: "n-1", reason: "history-insufficient" },
    };
    rerender(composerTree(ctx));
    expect(await screen.findByText("可压缩的历史不足，无需压缩")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(areaOf(container).textContent).toBe("");
    // 同一回执再次重渲不重复提示无关；回执退场（下一次压缩开始）→ 说明收起
    snapshot.state = { busy: false };
    rerender(composerTree(ctx));
    await waitFor(() => {
      expect(screen.queryByText("可压缩的历史不足，无需压缩")).toBeNull();
    });
  });

  it("切会话即收：回执属会话，不跟人走", async () => {
    const compact = vi.fn(async () => ({ state: "accepted" as const }));
    const base = fixtureCtx();
    const snapshot = { rows: [], state: { busy: false } as SessionState };
    const ctx: WebPartContext = {
      ...base,
      client: { ...base.client, compact },
      store: { getSession: () => snapshot, subscribe: () => () => {} },
    };
    const { container, rerender } = renderComposer(ctx);
    typeInto(areaOf(container), "/compact");
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    await waitFor(() => {
      expect(compact).toHaveBeenCalled();
    });
    snapshot.state = {
      ...snapshot.state,
      compactionNotice: { id: "n-1", reason: "history-insufficient" },
    };
    rerender(composerTree(ctx));
    expect(await screen.findByText("可压缩的历史不足，无需压缩")).not.toBeNull();
    // 切到别的会话：行内回执（连同失败态）必须收起——旧实现切走不清，提示跟到别的会话
    //（2026-11-27 用户纠偏；切走分支同时把 ref 归位，切回原会话也不重放旧回执）
    ctx.sessionId = "s-2";
    rerender(composerTree(ctx));
    expect(screen.queryByText("可压缩的历史不足，无需压缩")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("宿主经受理响应回 skipped（自定义压缩件）：算已消费，不回填、不报错", async () => {
    const compact = vi.fn(async () => ({
      state: "skipped" as const,
      reason: "history-insufficient" as const,
    }));
    const { ctx } = compactCtx(compact);
    const { container } = renderComposer(ctx);
    typeInto(areaOf(container), "/compact");
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    await waitFor(() => {
      expect(compact).toHaveBeenCalled();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(areaOf(container).textContent).toBe("");
  });

  it("请求失败 / 未启用压缩 → 草稿回填 + 行内原因", async () => {
    const failing = vi.fn(async () => {
      throw new Error("boom");
    });
    const first = compactCtx(failing as unknown as CompactFn);
    const view = renderComposer(first.ctx);
    typeInto(areaOf(view.container), "/compact");
    fireEvent.keyDown(areaOf(view.container), { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toBe("压缩请求失败，命令已留在输入框");
    await waitFor(() => expect(areaOf(view.container).textContent).toBe("/compact"));
    cleanup();

    // client.compact 缺席（旧宿主）：提交时就地拦下，不发请求
    const { ctx } = compactCtx(undefined);
    const second = renderComposer(ctx);
    typeInto(areaOf(second.container), "/compact");
    fireEvent.keyDown(areaOf(second.container), { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "当前会话未启用压缩，命令已留在输入框",
    );
    await waitFor(() => expect(areaOf(second.container).textContent).toBe("/compact"));
  });

  it("说明超 2 000 码点：提交前拦下（不发请求），草稿保留", async () => {
    const compact = vi.fn(async () => ({ state: "accepted" as const }));
    const { ctx } = compactCtx(compact);
    const { container } = renderComposer(ctx);
    const long = `/compact ${"x".repeat(2001)}`;
    typeInto(areaOf(container), long);
    fireEvent.keyDown(areaOf(container), { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "压缩说明过长（最多 2000 字），命令已留在输入框",
    );
    expect(compact).not.toHaveBeenCalled();
    await waitFor(() => expect(areaOf(container).textContent).toBe(long));
  });

  it("host.prefill 请求：草稿为空 → 回填并聚焦、处理完 ack；已有草稿 → 只 ack 不覆盖", async () => {
    // 已有草稿：请求被消费（ack）但不覆盖
    const busy = compactCtx(undefined);
    const ackBusy = vi.fn();
    const first = renderComposer(busy.ctx);
    typeInto(areaOf(first.container), "先写着的话");
    first.rerender(
      composerTree({ ...busy.ctx, prefillRequest: { text: "/compact", ack: ackBusy } }),
    );
    await waitFor(() => {
      expect(ackBusy).toHaveBeenCalledTimes(1);
    });
    expect(areaOf(first.container).textContent).toBe("先写着的话");
    cleanup();

    // 空草稿：回填 + 聚焦 + ack；宿主清除请求后（下一帧不带请求）清空输入框不会重放
    const idle = compactCtx(undefined);
    const ack = vi.fn();
    const second = renderComposer(idle.ctx);
    second.rerender(composerTree({ ...idle.ctx, prefillRequest: { text: "/compact", ack } }));
    await waitFor(() => {
      expect(areaOf(second.container).textContent).toBe("/compact");
    });
    expect(ack).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(areaOf(second.container));
    second.rerender(composerTree(idle.ctx));
    typeInto(areaOf(second.container), "");
    expect(areaOf(second.container).textContent).toBe("");
  });
});

// ── 输入面 contenteditable 单层装饰（§3 条 9 四次修订：textarea→contenteditable，镜像垫层废除）──
describe("输入面 contenteditable（§3 条 9）", () => {
  it("单层结构：无 textarea / 无镜像垫层；/token 为文档内真 span（形状与气泡同源）", async () => {
    const { container } = renderComposer(fixtureCtx());
    expect(container.querySelector("textarea")).toBeNull(); // 底座已换
    expect(container.querySelector(".henira-composer-mirror")).toBeNull(); // 垫层已废
    const area = composerAreaOf(container);
    expect(area.getAttribute("contenteditable")).toBe("true");
    await typeComposer(area, "帮我 /deploy staging 好的");
    expect(area.querySelector("span.henira-user-token")?.textContent).toBe("/deploy");
    expect(area.textContent).toBe("帮我 /deploy staging 好的"); // 纯文本投影 = 草稿字符串
    expect(composerAreaOf(container).getAttribute("data-placeholder") ?? "").not.toBe(""); // 占位经 data-placeholder
  });

  it("IME 组合期 DOM 零重写：组合中不落装饰 span（拼音不被打断）；组合结束装饰恢复", async () => {
    const updateUiState = vi.fn();
    const { container } = renderComposer(fixtureCtx({ updateUiState }));
    const area = composerAreaOf(container);
    fireEvent.compositionStart(area);
    await typeComposer(area, "/deploy"); // 组合中文本照常同步草稿（菜单触发面不断）
    expect(area.querySelector("span.henira-user-token")).toBeNull(); // 装饰跳过
    expect(updateUiState).toHaveBeenCalledWith({ draft: "/deploy" });
    fireEvent.compositionEnd(area);
    await waitFor(() =>
      expect(area.querySelector("span.henira-user-token")?.textContent).toBe("/deploy"),
    );
  });

  it("Shift+Enter = 文本换行（模型是字符串 \\n）；jsdom 无 execCommand 走手拼回落（无选区落文末）", async () => {
    const updateUiState = vi.fn();
    const { container } = renderComposer(fixtureCtx({ updateUiState }));
    const area = composerAreaOf(container);
    await typeComposer(area, "第一行");
    fireEvent.keyDown(area, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(updateUiState).toHaveBeenCalledWith({ draft: "第一行\n" }));
    expect(area.textContent).toBe("第一行\n");
    fireEvent.keyDown(area, { key: "Enter" }); // 无 Shift = 提交语义不变（prompt 收整条含 \n）
    await waitFor(() => expect(updateUiState).toHaveBeenCalledWith({ draft: "" }));
  });

  it("粘贴收纯文本并剥 U+FFFC 占位（[dsh] runtime.ts:41-47 同构——占位符伪造会错位 token 坐标）", async () => {
    const updateUiState = vi.fn();
    const { container } = renderComposer(fixtureCtx({ updateUiState }));
    const area = composerAreaOf(container);
    fireEvent.paste(area, { clipboardData: { getData: () => "/deploy\uFFFC 继续" } });
    await waitFor(() => expect(updateUiState).toHaveBeenCalledWith({ draft: "/deploy 继续" }));
    expect(area.textContent).toBe("/deploy 继续");
  });

  it("装饰定点重建：纯文本打字不重建 DOM（span 引用稳定——撤销栈/光标零扰动面）", async () => {
    const { container } = renderComposer(fixtureCtx());
    const area = composerAreaOf(container);
    await typeComposer(area, "/deploy staging");
    const span = area.querySelector("span.henira-user-token");
    expect(span).not.toBeNull();
    area.append(" x"); // 模拟真实打字：增量插入，不整体重写
    fireEvent.input(area);
    await waitFor(() => expect(area.textContent).toBe("/deploy staging x"));
    expect(area.querySelector("span.henira-user-token")).toBe(span); // 同一节点——未重建
    // token 布局变了（/deployx 不再是独立 token）→ 定点重建 + 光标按偏移还原
    await typeComposer(area, "deploy staging x");
    expect(area.querySelector("span.henira-user-token")).toBeNull();
  });

  it("外部草稿回填落 DOM：宿主 prefill → contenteditable 呈现回填文本", async () => {
    const ctx = fixtureCtx();
    const view = renderComposer(ctx);
    view.rerender(composerTree({ ...ctx, prefillRequest: { text: "/compact", ack: () => {} } }));
    await waitFor(() => expect(composerAreaOf(view.container).textContent).toBe("/compact"));
  });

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

  it("换行物化为 <br> 时投影不丢行：token 落在自己的行上，重建后换行保留（六次修订——「token 跳行」回归锁）", async () => {
    const updateUiState = vi.fn();
    const { container } = renderComposer(fixtureCtx({ updateUiState }));
    const area = composerAreaOf(container);
    await typeComposer(area, "撒扩大拉萨的");
    // 复刻浏览器物化路径：execCommand insertText 的 \n 在 Chrome 落成 <br> 元素
    area.appendChild(document.createElement("br"));
    area.append("/diagnosing-superpowers");
    fireEvent.input(area);
    // 投影 = 草稿带换行；token 停在自己行（textContent 读不到 br，但投影/草稿读得到）
    await waitFor(() =>
      expect(updateUiState).toHaveBeenCalledWith({
        draft: "撒扩大拉萨的\n/diagnosing-superpowers",
      }),
    );
    expect(area.querySelector("span.henira-user-token")?.textContent).toBe(
      "/diagnosing-superpowers",
    );
    // （重建已把 br 物化回 \n 文本节点——textContent 此时即草稿，行为由下方断言锁）
    // 继续打字触发重建：换行保留，行不再被合并
    area.append(" 后续");
    fireEvent.input(area);
    await waitFor(() =>
      expect(updateUiState).toHaveBeenCalledWith({
        draft: "撒扩大拉萨的\n/diagnosing-superpowers 后续",
      }),
    );
    expect(area.textContent).toBe("撒扩大拉萨的\n/diagnosing-superpowers 后续");
    expect(area.querySelector("span.henira-user-token")?.textContent).toBe(
      "/diagnosing-superpowers",
    );
  });
});

// ── TodoDock（任务进度条：composer.dock 第二官方条目，todo.md §9 / D-099 方案 A）──
describe("TodoDock（任务进度条）", () => {
  const todoItem = (content: string, status: string) => ({ content, status });
  const mkTodoRow = (seq: number, meta: unknown): Row =>
    ({
      kind: "tool",
      rowId: `t:t-9:1:w${seq}`,
      rowSeq: seq,
      turn: "t-9",
      step: 1,
      callId: `w${seq}`,
      name: "todo_write",
      status: "done",
      input: JSON.stringify({ todos: [] }),
      output: {
        content: "ok",
        isError: false,
        durationMs: 1,
        ...(meta === undefined ? {} : { meta }),
      },
    }) as unknown as Row;
  const userRow = (seq: number, turn = "t-9"): Row =>
    ({ kind: "user", rowId: `u:${seq}`, rowSeq: seq, turn, text: "继续", source: "send" }) as Row;
  const assistantRow = (seq: number, interrupted = false): Row =>
    ({
      kind: "assistant",
      rowId: `a:${seq}`,
      rowSeq: seq,
      turn: "t-9",
      step: 1,
      text: "……",
      streaming: false,
      ...(interrupted ? { interrupted: true } : {}),
    }) as unknown as Row;
  function todoCtx(rows: Row[]): WebPartContext {
    const snapshot = { rows, state: { busy: false } }; // 引用稳定（useSyncExternalStore 语义）
    return fixtureCtx({
      store: { getSession: () => snapshot, subscribe: () => () => {} },
    } as unknown as Partial<WebPartContext>);
  }
  const workingTodos = [
    todoItem("分析 schema 差异", "completed"),
    todoItem("编写迁移脚本", "in_progress"),
    todoItem("验证回滚", "pending"),
    todoItem("清理临时表", "cancelled"),
  ];

  it("无清单不渲染：无 todo_write 行 / meta 缺失 / meta kind 不符 / todos 空（宁缺毋滥）", () => {
    expect(render(<TodoDock {...todoCtx([])} />).container.textContent).toBe("");
    expect(render(<TodoDock {...todoCtx([userRow(1)])} />).container.textContent).toBe("");
    expect(render(<TodoDock {...todoCtx([mkTodoRow(1, undefined)])} />).container.textContent).toBe(
      "",
    );
    expect(
      render(<TodoDock {...todoCtx([mkTodoRow(1, { kind: "shell", todos: [] })])} />).container
        .textContent,
    ).toBe("");
    expect(
      render(<TodoDock {...todoCtx([mkTodoRow(1, { kind: "todo", todos: [] })])} />).container
        .textContent,
    ).toBe("");
  });

  it("非终态常驻窄条：计数 + 当前 in_progress 条目；默认收起，展开列全清单（符号同流内卡）", () => {
    const { container } = render(
      <TodoDock {...todoCtx([userRow(1), mkTodoRow(2, { kind: "todo", todos: workingTodos })])} />,
    );
    const text = container.textContent;
    expect(text).toContain("编写迁移脚本"); // 当前项露出（in_progress）
    expect(text).toContain("1/4"); // 计数（小字，不是头条）
    expect(text).not.toContain("验证回滚"); // 收起态不列全清单
    // 胶囊形态 + 圆盘族图标（data-status 钩子）
    expect(container.querySelector(".henira-todo-pill")).not.toBeNull();
    expect(container.querySelector('[data-status="in_progress"]')).not.toBeNull();
    expect(container.querySelector(".henira-todo-panel")).toBeNull(); // 默认收起
    fireEvent.click(screen.getByRole("button", { name: /展开任务清单/ }));
    const panel = container.querySelector(".henira-todo-panel");
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("分析 schema 差异");
    expect(panel?.textContent).toContain("验证回滚");
    expect(panel?.textContent).toContain("清理临时表");
    // 四态各一枚圆盘族图标
    expect(panel?.querySelectorAll('[data-status="completed"]').length).toBe(1);
    expect(panel?.querySelectorAll('[data-status="in_progress"]').length).toBe(1);
    expect(panel?.querySelectorAll('[data-status="pending"]').length).toBe(1);
    expect(panel?.querySelectorAll('[data-status="cancelled"]').length).toBe(1);
  });

  it("全终态收口一行（已完成），不再显示当前项；可展开回看且不消失", () => {
    const doneTodos = [
      todoItem("分析 schema 差异", "completed"),
      todoItem("编写迁移脚本", "completed"),
      todoItem("验证回滚", "cancelled"),
    ];
    const { container } = render(
      <TodoDock {...todoCtx([userRow(1), mkTodoRow(2, { kind: "todo", todos: doneTodos })])} />,
    );
    const text = container.textContent;
    expect(text).toContain("2/3");
    expect(text).toContain(t("composer.todo.done"));
    expect(container.querySelector('[data-status="in_progress"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /展开任务清单/ }));
    expect(container.querySelector(".henira-todo-panel")?.textContent).toContain("验证回滚");
  });

  it("中断角标：最新写入后且最后一条 user 行后存在 interrupted 行 → 显示；新 user 行无新中断 → 消退", () => {
    const todos = { kind: "todo", todos: workingTodos };
    const hit = render(
      <TodoDock {...todoCtx([userRow(1), mkTodoRow(2, todos), assistantRow(3, true)])} />,
    );
    expect(hit.container.textContent).toContain(t("composer.todo.interrupted"));
    cleanup();
    const cleared = render(
      <TodoDock
        {...todoCtx([
          userRow(1),
          mkTodoRow(2, todos),
          assistantRow(3, true),
          userRow(4, "t-10"),
          assistantRow(5),
        ])}
      />,
    );
    expect(cleared.container.textContent).not.toContain(t("composer.todo.interrupted"));
  });
});

// ── GoalDock（会话目标条：composer.dock 第三官方条目，goal 批 / dsh ui-goal GoalBar
//    行为层同形：相位标签 + 目标全文 + ✎/🗑/⏯ 三钮；complete 不渲染；轮数不上条）──
describe("GoalDock（目标胶囊 + 面板，goal.md §8 v1.5）", () => {
  const goalState = (over: Partial<GoalBanner> = {}): GoalBanner => ({
    goalId: "g-1",
    revision: 1,
    phase: "active",
    text: "把 X 迁移完并全量过测",
    roundsStarted: 2,
    maxRounds: 256,
    activation: "armed",
    ...over,
  });
  function goalCtx(
    goal: GoalState | undefined,
    client?: Partial<HeniraClientLike>,
  ): WebPartContext {
    const snapshot = { rows: [], state: goal === undefined ? {} : { goal } };
    return fixtureCtx({
      store: { getSession: () => snapshot, subscribe: () => () => {} },
      client: {
        goalEdit: async () => ({ ok: true }),
        goalPause: async () => ({ ok: true }),
        goalResume: async () => ({ ok: true }),
        goalClear: async () => ({ ok: true }),
        ...client,
      },
    } as unknown as Partial<WebPartContext>);
  }
  const pill = (c: HTMLElement) => c.querySelector(".henira-goal-pill") as HTMLButtonElement;
  const openPanel = (c: HTMLElement) => {
    fireEvent.click(pill(c));
    return c.querySelector(".henira-goal-panel") as HTMLElement;
  };

  it("无目标 / complete 不渲染（完成即无胶囊，账本留档不变）", () => {
    expect(render(<GoalDock {...goalCtx(undefined)} />).container.textContent).toBe("");
    expect(
      render(<GoalDock {...goalCtx(goalState({ phase: "complete", activation: "disarmed" }))} />)
        .container.textContent,
    ).toBe("");
  });

  it("胶囊只读：相位标签 + 截断文本 + 展开箭头，无行级动作钮（v1.5 拍板）", () => {
    const { container } = render(<GoalDock {...goalCtx(goalState())} />);
    const p = pill(container);
    expect(p).not.toBeNull();
    expect(p.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain(t("goal.phase.active"));
    expect(container.textContent).toContain("把 X 迁移完并全量过测");
    // 只读：胶囊上没有任何动作钮（面板才有）
    expect(container.querySelector(".henira-goal-panel-foot")).toBeNull();
    expect(container.querySelector(`[aria-label="${t("goal.action.edit")}"]`)).toBeNull();
  });

  it("点开面板：aria-expanded=true + 目标全文 + 三动作钮；再点收起", () => {
    const { container } = render(<GoalDock {...goalCtx(goalState())} />);
    expect(container.querySelector(".henira-goal-panel")).toBeNull();
    fireEvent.click(pill(container));
    const panel = container.querySelector(".henira-goal-panel") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(pill(container).getAttribute("aria-expanded")).toBe("true");
    expect(panel.textContent).toContain("把 X 迁移完并全量过测");
    // 标题行（用户拍板：todo / goal 面板都加）
    expect(panel.querySelector(".henira-goal-panel-title")?.textContent).toBe(t("goal.panel"));
    // 动作在 foot 行（todo 面板同款结构）
    expect(panel.querySelector(".henira-goal-panel-foot")).not.toBeNull();
    for (const key of ["goal.action.edit", "goal.action.clear", "goal.action.pause"]) {
      expect(panel.querySelector(`[aria-label="${t(key)}"]`)).not.toBeNull();
    }
    fireEvent.click(pill(container));
    expect(container.querySelector(".henira-goal-panel")).toBeNull();
  });

  it("blocked：胶囊与相位取告警语义，面板带原因行（role=alert）", () => {
    const { container } = render(
      <GoalDock
        {...goalCtx(
          goalState({
            phase: "blocked",
            activation: "disarmed",
            blockedReason: { code: "round-limit", message: "预算耗尽" },
          }),
        )}
      />,
    );
    expect(container.querySelector(".henira-goal-dock[data-phase='blocked']")).not.toBeNull();
    const panel = openPanel(container);
    const alert = panel.querySelector("[role='alert']");
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("预算耗尽");
  });

  it("待点火（active+disarmed）：面板恢复钮；暂停钮调 goalPause、恢复钮调 goalResume", async () => {
    const pause = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const armed = render(<GoalDock {...goalCtx(goalState(), { goalPause: pause })} />);
    fireEvent.click(
      openPanel(armed.container).querySelector(`[aria-label="${t("goal.action.pause")}"]`)!,
    );
    await waitFor(() => expect(pause).toHaveBeenCalled());
    cleanup();
    const resume = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const disarmed = render(
      <GoalDock {...goalCtx(goalState({ activation: "disarmed" }), { goalResume: resume })} />,
    );
    expect(disarmed.container.textContent).toContain(t("goal.phase.active.disarmed"));
    fireEvent.click(
      openPanel(disarmed.container).querySelector(`[aria-label="${t("goal.action.resume")}"]`)!,
    );
    await waitFor(() => expect(resume).toHaveBeenCalled());
  });

  it("client 缺方法 = 对应钮禁用（能力查询纪律）", () => {
    const { container } = render(
      <GoalDock {...goalCtx(goalState(), { goalEdit: undefined, goalPause: undefined })} />,
    );
    const panel = openPanel(container);
    expect(
      (panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (panel.querySelector(`[aria-label="${t("goal.action.pause")}"]`) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (panel.querySelector(`[aria-label="${t("goal.action.clear")}"]`) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("编辑：✎ 进面板内多行编辑区（textarea），Enter 保存调 goalEdit；Shift+Enter 换行不保存；Esc 只取消编辑不收面板", async () => {
    const edit = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalEdit: edit })} />);
    const panel = openPanel(container);
    fireEvent.click(panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    const input = container.querySelector(".henira-goal-edit") as HTMLTextAreaElement;
    expect(input).not.toBeNull();
    expect(input.tagName).toBe("TEXTAREA"); // 多行编辑区（单行窄框是用户实拍指认的痛点）
    expect(input.value).toBe("把 X 迁移完并全量过测"); // 草稿 = 当前目标全文（dsh 同款）
    fireEvent.change(input, { target: { value: "改后的目标" } });
    // Shift+Enter = 换行，不触发保存
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(edit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(edit).toHaveBeenCalledWith("s-1", { text: "改后的目标", maxRounds: 256 }),
    );
    // 保存成功 → 回展示态（面板仍在）
    await waitFor(() => expect(container.querySelector(".henira-goal-edit")).toBeNull());
    expect(container.querySelector(".henira-goal-panel")).not.toBeNull();
    // 再进编辑 → Esc 取消编辑：编辑区退场、面板不关（dismiss 在编辑态不生效）
    fireEvent.click(panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    const input2 = container.querySelector(".henira-goal-edit") as HTMLTextAreaElement;
    fireEvent.keyDown(input2, { key: "Escape" });
    expect(container.querySelector(".henira-goal-edit")).toBeNull();
    expect(container.querySelector(".henira-goal-panel")).not.toBeNull();
  });

  it("goalId 变化重置面板态（编辑草稿 + 展开态一并作废——防旧草稿写进新目标）", () => {
    const { container, rerender } = render(<GoalDock {...goalCtx(goalState())} />);
    const panel = openPanel(container);
    fireEvent.click(panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    expect(container.querySelector(".henira-goal-edit")).not.toBeNull();
    rerender(<GoalDock {...goalCtx(goalState({ goalId: "g-2", text: "新目标" }))} />);
    expect(container.querySelector(".henira-goal-edit")).toBeNull();
    expect(container.querySelector(".henira-goal-panel")).toBeNull(); // 展开态一并作废
    expect(pill(container).getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("新目标");
  });

  it("放弃带界面内确认弹窗守卫调 goalClear（面板内，不用原生 confirm）", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm");
    const clear = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalClear: clear })} />);
    fireEvent.click(
      openPanel(container).querySelector(`[aria-label="${t("goal.action.clear")}"]`)!,
    );
    const dialog = await screen.findByRole("dialog", { name: t("goal.action.clear") });
    expect(dialog.textContent).toContain(t("goal.clear.confirm"));
    expect(clear).not.toHaveBeenCalled();
    expect(nativeConfirm).not.toHaveBeenCalled();
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === t("goal.action.clear"),
      ) as HTMLButtonElement,
    );
    await waitFor(() => expect(clear).toHaveBeenCalled());
    nativeConfirm.mockRestore();
  });

  it("pendingRef 双击去重：慢动作解析期间连点只提交一次", async () => {
    let release!: (v: GoalActionResult) => void;
    const pause = vi.fn(
      () =>
        new Promise<GoalActionResult>((resolve) => {
          release = resolve;
        }),
    );
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalPause: pause })} />);
    const btn = openPanel(container).querySelector(`[aria-label="${t("goal.action.pause")}"]`)!;
    fireEvent.click(btn);
    fireEvent.click(btn); // 同渲染窗口第二击——ref 关掉
    fireEvent.click(btn);
    release({ ok: true });
    await waitFor(() => expect(pause).toHaveBeenCalledTimes(1));
  });

  it("M-9 损坏占位：胶囊 warn 相位 + 文本；面板显示原因行 + 唯一「清除并重建」钮（界面内确认 → goalClear）；无编辑/暂停", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm");
    const clear = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const { container } = render(
      <GoalDock
        {...goalCtx(
          { broken: "goal replay failed at seq 2: revision jumped" },
          { goalClear: clear },
        )}
      />,
    );
    expect(container.querySelector(".henira-goal-dock[data-phase='broken']")).not.toBeNull();
    expect(container.textContent).toContain(t("goal.phase.broken"));
    expect(container.textContent).toContain(t("goal.broken.pill"));
    const panel = openPanel(container);
    const alert = panel.querySelector("[role='alert']");
    expect(alert?.textContent).toContain("goal replay failed at seq 2: revision jumped");
    for (const key of ["goal.action.edit", "goal.action.pause", "goal.action.resume"]) {
      expect(panel.querySelector(`[aria-label="${t(key)}"]`)).toBeNull();
    }
    const rebuild = panel.querySelector(
      `[aria-label="${t("goal.action.rebuild")}"]`,
    ) as HTMLButtonElement;
    expect(rebuild).not.toBeNull();
    fireEvent.click(rebuild);
    const dialog = await screen.findByRole("dialog", { name: t("goal.action.rebuild") });
    expect(dialog.textContent).toContain(t("goal.rebuild.confirm"));
    expect(clear).not.toHaveBeenCalled();
    expect(nativeConfirm).not.toHaveBeenCalled();
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === t("goal.action.rebuild"),
      ) as HTMLButtonElement,
    );
    await waitFor(() => expect(clear).toHaveBeenCalledWith("s-1"));
    nativeConfirm.mockRestore();
  });

  it("v2.0 预算上调入口：编辑态轮次预算数字输入（初值 maxRounds）；改数保存 → goalEdit(sessionId, {text, maxRounds})；非法/空禁保存", async () => {
    const edit = vi.fn(async (): Promise<GoalActionResult> => ({ ok: true }));
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalEdit: edit })} />);
    const panel = openPanel(container);
    fireEvent.click(panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    const input = container.querySelector(".henira-goal-edit") as HTMLTextAreaElement;
    const budget = container.querySelector(".henira-goal-edit-budget") as HTMLInputElement;
    expect(budget).not.toBeNull();
    expect(budget.type).toBe("number");
    expect(budget.value).toBe("256");
    expect(budget.getAttribute("aria-label")).toBe(t("goal.edit.maxRounds"));
    fireEvent.change(input, { target: { value: "改后的目标" } });
    fireEvent.change(budget, { target: { value: "300" } });
    fireEvent.click(container.querySelector(`[aria-label="${t("goal.action.save")}"]`)!);
    await waitFor(() =>
      expect(edit).toHaveBeenCalledWith("s-1", { text: "改后的目标", maxRounds: 300 }),
    );
    await waitFor(() => expect(container.querySelector(".henira-goal-edit")).toBeNull());
    // 再进编辑：非法预算（0 / 小数）禁保存 + aria-invalid；合法值恢复可保存
    fireEvent.click(panel.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    const budget2 = container.querySelector(".henira-goal-edit-budget") as HTMLInputElement;
    const save2 = container.querySelector(
      `[aria-label="${t("goal.action.save")}"]`,
    ) as HTMLButtonElement;
    expect(budget2.value).toBe("256"); // 重新进入编辑 = 当前目标预算
    fireEvent.change(budget2, { target: { value: "0" } });
    expect(save2.disabled).toBe(true);
    expect(budget2.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(budget2, { target: { value: "1.5" } });
    expect(save2.disabled).toBe(true);
    fireEvent.change(budget2, { target: { value: "257" } });
    expect(save2.disabled).toBe(false);
    expect(budget2.getAttribute("aria-invalid")).toBeNull();
  });

  it("v2.0 动作失败内联错误：非 ok 回执把 error(code) 显示在面板 role=alert；成功后清空", async () => {
    const results: GoalActionResult[] = [
      { ok: false, code: "GOAL_INVALID_TRANSITION", error: "goal cannot be paused" },
      { ok: true },
    ];
    const pause = vi.fn(async (): Promise<GoalActionResult> => results.shift() ?? { ok: true });
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalPause: pause })} />);
    openPanel(container);
    const pauseBtn = () =>
      container.querySelector(`[aria-label="${t("goal.action.pause")}"]`) as HTMLButtonElement;
    fireEvent.click(pauseBtn());
    await waitFor(() => {
      const alert = container.querySelector(".henira-goal-panel-error");
      expect(alert?.getAttribute("role")).toBe("alert");
      expect(alert?.textContent).toContain("goal cannot be paused");
      expect(alert?.textContent).toContain("GOAL_INVALID_TRANSITION");
    });
    fireEvent.click(pauseBtn());
    await waitFor(() => expect(pause).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container.querySelector(".henira-goal-panel-error")).toBeNull());
  });

  it("v2.0 保存失败：编辑态保留草稿与预算、错误内联显示；Esc 取消编辑清错", async () => {
    const edit = vi.fn(
      async (): Promise<GoalActionResult> => ({
        ok: false,
        code: "GOAL_STALE_REVISION",
        error: "stale goal ref",
      }),
    );
    const { container } = render(<GoalDock {...goalCtx(goalState(), { goalEdit: edit })} />);
    openPanel(container);
    fireEvent.click(container.querySelector(`[aria-label="${t("goal.action.edit")}"]`)!);
    const input = container.querySelector(".henira-goal-edit") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "失败草稿" } });
    fireEvent.click(container.querySelector(`[aria-label="${t("goal.action.save")}"]`)!);
    await waitFor(() => {
      const alert = container.querySelector(".henira-goal-panel-error");
      expect(alert?.textContent).toContain("stale goal ref");
      expect(alert?.textContent).toContain("GOAL_STALE_REVISION");
    });
    expect(container.querySelector(".henira-goal-edit")).not.toBeNull(); // 失败留在编辑态
    expect((container.querySelector(".henira-goal-edit") as HTMLTextAreaElement).value).toBe(
      "失败草稿",
    );
    fireEvent.keyDown(container.querySelector(".henira-goal-edit") as HTMLElement, {
      key: "Escape",
    });
    expect(container.querySelector(".henira-goal-edit")).toBeNull();
    expect(container.querySelector(".henira-goal-panel-error")).toBeNull();
  });

  it("v2.0 损坏态重建失败：损坏占位面板内联显示错误（仍可再试）", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm");
    const clear = vi.fn(
      async (): Promise<GoalActionResult> => ({
        ok: false,
        code: "GOAL_APPEND_FAILED",
        error: "disk full",
      }),
    );
    const { container } = render(
      <GoalDock {...goalCtx({ broken: "stop" }, { goalClear: clear })} />,
    );
    openPanel(container);
    fireEvent.click(container.querySelector(`[aria-label="${t("goal.action.rebuild")}"]`)!);
    const dialog = await screen.findByRole("dialog", { name: t("goal.action.rebuild") });
    expect(nativeConfirm).not.toHaveBeenCalled();
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === t("goal.action.rebuild"),
      ) as HTMLButtonElement,
    );
    await waitFor(() => {
      const alert = container.querySelector(".henira-goal-panel-error");
      expect(alert?.getAttribute("role")).toBe("alert");
      expect(alert?.textContent).toContain("disk full");
      expect(alert?.textContent).toContain("GOAL_APPEND_FAILED");
    });
    expect(container.querySelector(`[aria-label="${t("goal.action.rebuild")}"]`)).not.toBeNull();
    nativeConfirm.mockRestore();
  });
});

// ── 排队胶囊 / 子智能体入口胶囊（2026-12-14 用户拍板）──

describe("QueuePanel 胶囊化（2026-12-14 用户拍板：点击胶囊显示排队内容）", () => {
  const queue = [
    { id: "q1", kind: "prompt" as const, text: "第一条排队", steer: false },
    { id: "q2", kind: "prompt" as const, text: "第二条", steer: true },
  ];
  function ctxWith(state: { busy: boolean } & Record<string, unknown>) {
    return fixtureCtx({
      store: {
        getSession: () => ({ rows: [] as Row[], state }),
        subscribe: () => () => {},
      },
    });
  }

  it("默认收起只读：胶囊显示「排队 N 条」+ 展开箭头；点开面板见条目；再点收起", () => {
    const { container } = render(<QueuePanel ctx={ctxWith({ busy: true, queue })} />);
    const pill = container.querySelector(".henira-queue-pill") as HTMLButtonElement;
    expect(pill).not.toBeNull();
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(pill.textContent).toContain("排队 2 条");
    // 收起态：无行级操作（只读）
    expect(container.querySelector(".henira-queue-panel")).toBeNull();
    expect(screen.queryByRole("button", { name: t("composer.queue.delete") })).toBeNull();
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".henira-queue-panel")).not.toBeNull();
    expect(container.querySelectorAll(".henira-queue-row")).toHaveLength(2);
    expect(container.querySelector(".henira-queue-panel-title")?.textContent).toBe(
      t("composer.queue.title"),
    );
    fireEvent.click(pill);
    expect(container.querySelector(".henira-queue-panel")).toBeNull();
  });

  it("冻结态：胶囊挂「已中断」角标；面板内仍有暂停横幅 + 继续发送钮", async () => {
    const ctx = ctxWith({ busy: false, queuePaused: true, queue });
    const resumeSpy = vi.spyOn(ctx.client, "resumeQueue");
    const { container } = render(<QueuePanel ctx={ctx} />);
    const pill = container.querySelector(".henira-queue-pill") as HTMLButtonElement;
    expect(pill.textContent).toContain(t("composer.queue.pausedBadge"));
    fireEvent.click(pill);
    expect(screen.getByText(t("composer.queue.pausedTitle"))).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("composer.queue.resume") }));
    await waitFor(() => expect(resumeSpy).toHaveBeenCalledWith("s-1"));
  });

  it("v2.1 宿主暂停 park：busy=false 仍显示排队胶囊 +「待唤醒」角标；面板保留说明与继续发送钮（调 resumeQueue）", async () => {
    const ctx = ctxWith({ busy: false, queueParked: true, queue });
    const resumeSpy = vi.spyOn(ctx.client, "resumeQueue");
    const { container } = render(<QueuePanel ctx={ctx} />);
    const pill = container.querySelector(".henira-queue-pill") as HTMLButtonElement;
    expect(pill).not.toBeNull(); // 待办不因宿主暂停而隐身（旧实现 busy=false && !queuePaused 直接 null）
    expect(pill.textContent).toContain(t("composer.queue.parkedBadge"));
    expect(pill.textContent).not.toContain(t("composer.queue.pausedBadge"));
    fireEvent.click(pill);
    expect(screen.getByText(t("composer.queue.parkedTitle"))).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("composer.queue.resume") }));
    await waitFor(() => expect(resumeSpy).toHaveBeenCalledWith("s-1"));
  });

  it("空队列 / 闲时无活动 → 不渲染胶囊", () => {
    const empty = render(<QueuePanel ctx={fixtureCtx()} />);
    expect(empty.container.querySelector(".henira-queue-dock")).toBeNull();
    const idle = render(<QueuePanel ctx={ctxWith({ busy: false, queue })} />);
    expect(idle.container.querySelector(".henira-queue-dock")).toBeNull();
  });
});

describe("SubagentDock 子智能体入口胶囊（2026-12-14 用户拍板）", () => {
  const subRow = (n: number, status: string) => ({
    kind: "subagent" as const,
    rowId: `sg:${n}`,
    rowSeq: n,
    turn: "t1",
    step: 0,
    callId: `c${n}`,
    name: `agent-${n}`,
    agent: "general-purpose",
    description: `子任务 ${n}`,
    childSessionId: `run-${n}`,
    status,
  });
  function ctxWith(rows: Row[], host?: Partial<WebPartContext["host"]>) {
    const base = fixtureCtx({
      store: {
        getSession: () => ({ rows, state: { busy: false } }),
        subscribe: () => () => {},
      },
    });
    return { ...base, host: { ...base.host, ...host } };
  }

  it("没有子智能体不渲染", () => {
    const { container } = render(<SubagentDock {...ctxWith([])} />);
    expect(container.textContent).toBe("");
  });

  it("有运行中：显示「子智能体 N 运行中」；点击出**自己的上拉面板**（标题 + 行 = 状态盘/描述/状态词），再点收起", () => {
    const rows = [subRow(1, "running"), subRow(2, "completed")] as unknown as Row[];
    const { container } = render(<SubagentDock {...ctxWith(rows)} />);
    const pill = container.querySelector(".henira-subagent-pill") as HTMLButtonElement;
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain("子智能体 1 运行中");
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".henira-subagent-popup")).toBeNull();
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    const panel = container.querySelector(".henira-subagent-popup") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.querySelector(".henira-subagent-popup-title")?.textContent).toContain(
      t("subagent.panel"),
    );
    expect(panel.querySelectorAll(".henira-subagent-popup-item")).toHaveLength(2);
    expect(panel.textContent).toContain("子任务 1");
    expect(panel.textContent).toContain(t("subagent.status.running"));
    expect(panel.textContent).toContain(t("subagent.status.completed"));
    fireEvent.click(pill);
    expect(container.querySelector(".henira-subagent-popup")).toBeNull();
  });

  it("行可点（2026-12-14 二修）：原生 button（hover 手型）→ 点击走 host.openSubagentTab 打开右栏子会话并收起；无 childSessionId 不可点", () => {
    const openTab = vi.fn();
    const rows = [
      subRow(1, "completed"),
      { ...subRow(2, "completed"), childSessionId: "" },
    ] as unknown as Row[];
    const base = ctxWith(rows, { openSubagentTab: openTab });
    (base.client as unknown as Record<string, unknown>).readSubagentSnapshot = vi.fn();
    const { container } = render(<SubagentDock {...base} />);
    fireEvent.click(container.querySelector(".henira-subagent-pill") as HTMLElement);
    // 类名隔离：上拉面板根类不是右栏列表的 .henira-subagent-panel（撞名曾把右栏挤成空白）
    const popup = container.querySelector(".henira-subagent-popup") as HTMLElement;
    expect(popup.className).toBe("henira-subagent-popup");
    const items = [...container.querySelectorAll(".henira-subagent-popup-item")];
    expect(items).toHaveLength(2);
    expect(items[0]?.tagName).toBe("BUTTON"); // 可点 → 原生按钮 → CSS cursor:pointer
    expect(items[1]?.tagName).toBe("DIV");
    expect(items[1]?.className).toContain("henira-subagent-popup-item--static");
    fireEvent.click(items[0] as HTMLElement);
    expect(openTab).toHaveBeenCalledWith("run-1", "agent-1", "子任务 1");
    expect(container.querySelector(".henira-subagent-popup")).toBeNull();
  });

  it("全部结束：显示「子智能体 N」；所有状态合计", () => {
    const rows = [
      subRow(1, "completed"),
      subRow(2, "cancelled"),
      subRow(3, "error"),
    ] as unknown as Row[];
    const { container } = render(<SubagentDock {...ctxWith(rows)} />);
    expect(container.textContent).toContain("子智能体 3");
    expect(container.textContent).not.toContain("运行中");
  });

  it("排队的也算 active（queued → 运行中计数）", () => {
    const rows = [subRow(1, "queued"), subRow(2, "completed")] as unknown as Row[];
    const { container } = render(<SubagentDock {...ctxWith(rows)} />);
    expect(container.textContent).toContain("子智能体 1 运行中");
  });
});
