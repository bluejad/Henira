// @vitest-environment jsdom
// settings.test（拆包批 5 随包搬入）：设置域行为（设置弹窗+插件页×3；自 web-ui parts.test 搬入）。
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
import { SettingsModal } from "./settings-modal.js";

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
        removePlugin: async (id) => {
          calls.push(`remove:${id}`);
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("bad-pack"));
    expect(container.textContent).toContain(zh["settings.plugins.state.failed"]);
    expect(container.textContent).toContain(zh["settings.plugins.state.confirm"]);
    expect(container.textContent).toContain(zh["settings.plugins.coreSection"]);
    // 内置件只读：switch 只有两个第三方件
    expect(container.querySelectorAll('button[role="switch"]').length).toBe(2);
    // D-111：确认入口 = 对话放行卡——设置页不再有确认按钮
    const confirmButton = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "确认并启用",
    );
    expect(confirmButton).toBeUndefined();
    expect(calls.every((c) => !c.startsWith("confirm:"))).toBe(true);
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

  it("版本只读展示（D-112 版本钉退役锁）+ 数据区展示/删除（D-029）", async () => {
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
    // 版本钉退役（D-112）：多版本存量也只读展示——版本下拉不再存在（钮复活照样抓）
    expect(multi.querySelector(".henira-plugin-version")).toBeNull();
    expect(multi.textContent).toContain("v2.0.0");
    expect(solo.textContent).toContain("v1.0.0");
    // 数据区住详情页（2026-12-22 下沉）：下钻 multi-pack 才见占用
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

  it("三组分组（D-112 批 4，R189 判定源演进）：壳核心 locked 灰锁、外圈官方件可停用、用户安装件来源小标", async () => {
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
              origin: "ai" as const,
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
    // 三组分组（D-112 批 4）：壳核心 / 官方功能件 / 用户安装件——判定源 = locked+source
    expect(sections.length).toBe(3);
    // 壳核心段 = plugin-session（内圈回落集）：灰锁只读（核心章 + 无开关 + 无卸载）
    expect(sections[0]?.textContent).toContain("plugin-session");
    expect(sections[0]?.textContent).toContain(zh["settings.plugins.coreSection"]);
    expect(sections[0]?.textContent).toContain(zh["settings.plugins.coreBadge"]);
    expect(sections[0]?.querySelectorAll('button[role="switch"]').length).toBe(0);
    expect(sections[0]?.textContent).not.toContain(zh["settings.plugins.remove"]);
    // 官方功能件段 = plugin-fs（外圈官方）：可停用（有开关）、列表无卸载（住详情页）
    expect(sections[1]?.textContent).toContain("plugin-fs");
    expect(sections[1]?.textContent).toContain(zh["settings.plugins.officialSection"]);
    expect(sections[1]?.querySelectorAll('button[role="switch"]').length).toBe(1);
    expect(sections[1]?.textContent).not.toContain(zh["settings.plugins.remove"]);
    // 用户安装件段 = user-pack：来源小标（ai 章 → AI 创建）+ 可下钻进详情
    expect(sections[2]?.textContent).toContain("user-pack");
    expect(sections[2]?.textContent).toContain(zh["settings.plugins.managedSection"]);
    expect(sections[2]?.textContent).toContain(zh["settings.plugins.originAi"]);
    expect(sections[2]?.querySelector(".henira-plugin-drill")).not.toBeNull();
    expect(sections[2]?.textContent).not.toContain(zh["settings.plugins.remove"]);
  });

  it("壳核心组首秀（D-112 批 4）：界面件 9 静态行显示 locked、核心章、零开关", async () => {
    const base = fixtureCtx();
    const interfaceIds = [
      "web-ui",
      "ui-foundation",
      "ui-settings",
      "ui-shell",
      "ui-sidebar",
      "ui-composer",
      "ui-conversation",
      "ui-approval",
      "ui-attachment",
    ];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: interfaceIds.map((id) => ({
            id,
            version: "0.4.0",
            name: id,
            source: "official" as const,
            locked: true,
            forms: ["ui"] as const,
            enabled: true,
            state: "loaded" as const,
            warnings: [],
          })),
          fingerprint: "abc123456789",
        }),
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("ui-attachment"));
    expect(container.textContent).toContain(zh["settings.plugins.coreSection"]);
    // 灰锁：整组零开关 + 核心章一行一枚（9 枚——章数按段内徽章数，不数全文「核心」词）
    expect(container.querySelectorAll('button[role="switch"]').length).toBe(0);
    const coreSection = container.querySelector('[data-plugin-group="core"]');
    expect(coreSection?.querySelectorAll('.henira-plugin-badge[data-state="core"]').length).toBe(9);
  });

  it("卸载钮门控（D-112 审查批 P1）：官方外圈盘上件详情页有卸载钮，dev 可达行与壳核心行无", async () => {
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
              versionDir: "C:\\henira\\plugins\\plugin-fs",
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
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
        setPluginEnabled: async () => {},
        removePlugin: async () => {},
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("plugin-fs"));
    const drill = (id: string): void => {
      fireEvent.click(
        container.querySelector(`[data-plugin-id="${id}"] .henira-plugin-drill`) as HTMLElement,
      );
    };
    const detailRemove = (): Element | null =>
      container.querySelector(".henira-plugin-detail .henira-plugin-remove");
    // 官方外圈盘上件（versionDir 在场）→ 卸载钮在场（D-112「可卸载」判据的 UI 兑现——
    // 审查抓出旧门控 !builtin 把外圈也挡死，页头「可卸载」话术零兑现）
    drill("plugin-fs");
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="plugin-fs"]')).not.toBeNull(),
    );
    expect(detailRemove()).not.toBeNull();
    // dev 可达行（versionDir 缺席）→ 无卸载钮：无盘上目录无可删（与更新钮同判），
    // 出了钮也是「plugin not found」恒败钮
    fireEvent.click(container.querySelector(".henira-plugin-back") as HTMLElement);
    drill("plugin-web");
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="plugin-web"]')).not.toBeNull(),
    );
    expect(detailRemove()).toBeNull();
    // 壳核心行 → 详情页零开关零卸载（服务端 403 双保险）
    fireEvent.click(container.querySelector(".henira-plugin-back") as HTMLElement);
    drill("plugin-session");
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="plugin-session"]')).not.toBeNull(),
    );
    expect(detailRemove()).toBeNull();
    expect(container.querySelector('.henira-plugin-detail button[role="switch"]')).toBeNull();
  });

  it("清单拉取失败（D-112 审查批 P3）：出错误行不再置空列表说「还没有已装插件」假话", async () => {
    const base = fixtureCtx();
    let fail = true;
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => {
          if (fail) throw new Error("server down");
          return { plugins: [], fingerprint: "abc123456789" };
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    // 失败路：错误行点名；旧形状（置空 rows）会渲染「还没有已装插件」假话
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.loadFailed"]));
    expect(container.textContent).not.toContain("还没有已装插件");
  });

  it("插件清单信号驱动（R176 同纪律）：空闲零请求、plugins.changed 到达单次重载、连发帧去抖", async () => {
    const { ctx, emit } = signalFixture();
    let calls = 0;
    let fail = false;
    const listPlugins = async (): Promise<{ plugins: never[]; fingerprint: string }> => {
      calls += 1;
      if (fail) throw new Error("server down");
      return { plugins: [], fingerprint: "abc123456789" };
    };
    const { container, unmount } = render(
      <SettingsModal
        ctx={{ ...ctx, client: { ...ctx.client, listPlugins } }}
        section="plugins"
        onClose={() => {}}
      />,
    );
    await waitFor(() => expect(calls).toBe(1)); // 进页装载一次
    // 空闲零请求：旧形状（2s 轮询）在 2.5s 窗口内会再拉一次以上
    await new Promise((r) => setTimeout(r, 2500));
    expect(calls).toBe(1);
    // 信号到 → 去抖后恰一次重载
    emit({ kind: "plugins.changed" });
    await waitFor(() => expect(calls).toBe(2));
    // 连发多帧 → 去抖合并（在飞只标脏、落定恰补一枪）：上限两次，不会每帧一拉
    for (let i = 0; i < 5; i += 1) emit({ kind: "plugins.changed" });
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(3), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 600));
    expect(calls).toBeLessThanOrEqual(4);
    // 失败保旧不自动重试（下个信号再来）
    const before = calls;
    fail = true;
    emit({ kind: "plugins.changed" });
    await waitFor(() => expect(calls).toBe(before + 1));
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.loadFailed"]));
    const failedAt = calls;
    await new Promise((r) => setTimeout(r, 1500));
    expect(calls).toBe(failedAt); // 失败后无自动重试
    // 下个信号成功 → 错误行自愈
    fail = false;
    emit({ kind: "plugins.changed" });
    await waitFor(
      () => expect(container.textContent).not.toContain(zh["settings.plugins.loadFailed"]),
      { timeout: 2000 },
    );
    unmount();
    // 卸载后帧不再触发请求（订阅已退）
    const atUnmount = calls;
    emit({ kind: "plugins.changed" });
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toBe(atUnmount);
  });

  it("更新徽章与单件更新（D-112 批 4）：可更新徽章上列表、段头检查/恢复钮、详情更新钮按收据说话", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-fs",
              version: "0.4.0",
              name: "plugin-fs",
              source: "official" as const,
              versionDir: "C:\\henira\\plugins\\plugin-fs",
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        listPluginUpdates: async () => ({
          updates: [{ id: "plugin-fs", version: "0.4.0", latest: "0.5.0", updateAvailable: true }],
          failures: [],
          checkedAt: "2026-12-31T00:00:00.000Z",
        }),
        installPluginFromNpm: async (name) => {
          calls.push(`update:${name}`);
          return { application: "already-installed" as const, nextStep: "x" };
        },
        restoreDefaultPlugins: async () => ({ installed: [], skipped: [], failed: [] }),
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    // 进页首查 → 徽章异步补齐
    await waitFor(() =>
      expect(container.textContent).toContain(zh["settings.plugins.updateBadge"]),
    );
    // 官方功能件段头动作位：检查更新 + 恢复默认
    expect(container.textContent).toContain(zh["settings.plugins.checkUpdates"]);
    expect(container.textContent).toContain(zh["settings.plugins.restoreDefaults"]);
    // 下钻详情 → 更新钮 → 收据 already-installed 分支（已是最新）
    fireEvent.click(
      container.querySelector('[data-plugin-id="plugin-fs"] .henira-plugin-drill') as HTMLElement,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-plugin-detail="plugin-fs"]')).not.toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: zh["settings.plugins.updateBtn"] }));
    await waitFor(() =>
      expect(container.textContent).toContain(zh["settings.plugins.updateAlready"]),
    );
    expect(calls).toEqual(["update:@henira/plugin-fs"]);
  });

  it("更新流 awaiting-confirm 收据（D-112 批 4）：说真话指路对话放行卡——设置页不出确认钮", async () => {
    const base = fixtureCtx();
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({
          plugins: [
            {
              id: "plugin-fs",
              version: "0.4.0",
              name: "plugin-fs",
              source: "official" as const,
              versionDir: "C:\\henira\\plugins\\plugin-fs",
              forms: ["engine"] as const,
              enabled: true,
              state: "loaded" as const,
              warnings: [],
            },
          ],
          fingerprint: "abc123456789",
        }),
        installPluginFromNpm: async () => ({
          application: "awaiting-confirm" as const,
          nextStep: "x",
        }),
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("plugin-fs"));
    fireEvent.click(
      container.querySelector('[data-plugin-id="plugin-fs"] .henira-plugin-drill') as HTMLElement,
    );
    fireEvent.click(screen.getByRole("button", { name: zh["settings.plugins.updateBtn"] }));
    await waitFor(() =>
      expect(container.textContent).toContain(zh["settings.plugins.updateConfirm"]),
    );
    // D-111 铁律：确认入口 = 对话放行卡——更新流也不在设置页出确认钮
    expect(
      [...container.querySelectorAll("button")].some((b) => b.textContent === "确认并启用"),
    ).toBe(false);
  });

  it("engines 豁免入口（D-112 批 1 挂账兑现）：incompatible-version 失败出豁免钮 → 豁免写缝 + 原表单重试", async () => {
    const base = fixtureCtx();
    const calls: string[] = [];
    let attempt = 0;
    const ctx: WebPartContext = {
      ...base,
      client: {
        ...base.client,
        listPlugins: async () => ({ plugins: [], fingerprint: "abc123456789" }),
        installPluginFromNpm: async (name: string) => {
          calls.push(`install:${name}`);
          attempt += 1;
          if (attempt === 1) {
            return {
              application: "failed" as const,
              id: "gated-pack",
              failureCode: "incompatible-version",
              reason: "[incompatible-version] Pack requires Henira ^9.9",
            };
          }
          return { application: "applied" as const, id: "gated-pack", version: "1.0.0" };
        },
        setEngineWaiver: async (id: string, waived: boolean) => {
          calls.push(`waive:${id}:${String(waived)}`);
        },
      },
    };
    const { container } = render(<SettingsModal ctx={ctx} section="plugins" onClose={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.addPack"]));
    fireEvent.click(screen.getByRole("button", { name: zh["settings.plugins.addPack"] }));
    const input = container.querySelector(".henira-plugins-install-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "@scope/gated-pack" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    // 失败 + 豁免入口在场（failureCode 静态码分支，非兼容格式不出钮）
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.waiveBtn"]));
    fireEvent.click(screen.getByRole("button", { name: zh["settings.plugins.waiveBtn"] }));
    // 豁免写缝 → 原表单重提 → applied 收据
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.addPackOk"]));
    expect(calls).toEqual([
      "install:@scope/gated-pack",
      "waive:gated-pack:true",
      "install:@scope/gated-pack",
    ]);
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
    // 等清单装载完成（汇总行随 rows 非空渲染；旧空态文案已随审查批 P3 删除——
    // 核心行恒在，列表永不为空，空态分支不存在）
    await waitFor(() => expect(container.textContent).toContain(zh["settings.plugins.installed"]));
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
    expect(container.textContent).toContain(zh["settings.plugins.officialSection"]);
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
    // D-111：设置页无 MCP 确认钮——连接走对话放行卡
    const mcpConfirmButton = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "确认连接", // 死键已删：字面量锚（钮复活照样抓）
    );
    expect(mcpConfirmButton).toBeUndefined();
    expect(calls.every((c) => !c.startsWith("confirmMcp:"))).toBe(true);
  });
});

describe("插件页两级下转（2026-12-22）", () => {
  it("一级行带描述与计数摘要、钩子原文不下放列表；下钻详情分段齐全；返回回列表", async () => {
    const base = fixtureCtx();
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
                  confirmed: false,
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
    // 钩子段（D-111 后）：警示行在场、**无**段头确认钮（启用走对话放行卡）；行 = 标题行 +
    // statusMessage 第二行（写了才显）、无箭头无 hover 面；命令默认收起点行展开
    expect(detail.textContent).not.toContain("确认执行"); // 死键已删：字面量锚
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
    // D-111：全卡面无任何确认钮（警示行保留——启用走对话放行卡）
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
