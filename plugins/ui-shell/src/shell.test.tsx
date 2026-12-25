// @vitest-environment jsdom
// shell.test（拆包批 5 随包搬入）：外壳域行为（右栏 tab+LayoutFrame；自 web-ui parts.test 搬入）。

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
import { LayoutFrame, RightPanel } from "./index.js";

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
