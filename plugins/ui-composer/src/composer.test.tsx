// @vitest-environment jsdom
// 输入域测试（拆包批 3 从 web-ui parts.test 按 describe 归属搬入：座位/命令/提问/dock
// 域内行为；跨域组合（审批 dock 集成/附件草稿持久化/生命感等）留 web-ui）。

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
  ContextUsageButton,
  GoalDock,
  ModelSeat,
  ModelSelect,
  PermissionRuleLine,
  parseCompactCommand,
  pruneAnswered,
  QuestionCard,
  QueueDock,
  QueuePanel,
  questionTakeover,
  SubagentDock,
  TodoDock,
  useCommandFace,
} from "@henira/ui-composer";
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

  it("QuestionCard 直接渲染：无写入通道（旧宿主）时提交禁用", () => {
    const ctx = fixtureCtx({ client: { ...fixtureCtx().client, settleQuestion: undefined } });
    render(<QuestionCard row={questionRow} ctx={ctx} />);
    expect(
      (screen.getByRole("button", { name: t("question.submit") }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(t("question.unsupported"))).toBeDefined();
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
