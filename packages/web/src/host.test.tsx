// @vitest-environment jsdom
// web 宿主测试：槽位激活（公共注册路径）与安全模式（编译期出口）双通道 / 槽位收起 / 主题接线 /
// D-059 主题包下拉（<link> 注入与安全模式回落）。

import { zh } from "@henira/plugin-web-ui";
import type { ServerFrame } from "@henira/protocol";
import type { HeniraFacade } from "@henira/sdk";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebApp } from "./host.js";

afterEach(cleanup);

function fakeClient(overrides?: Partial<HeniraFacade>): HeniraFacade {
  return {
    createSession: async () => ({ id: "s-1", cwd: "C:\\demo", updatedAt: 0, busy: false }),
    listSessions: async () => [],
    prompt: async () => ({ queued: false, id: null }),
    steer: async () => true,
    interrupt: async () => {},
    settleApproval: async () => true,
    snapshot: async () => ({ sessionId: "s-1", seq: 0, rows: [], state: { busy: false } }),
    getSettings: async () => ({ version: 1 }),
    putSettings: async () => ({ version: 1 }),
    listModels: async () => ({ providers: {} }),
    putCredential: async () => {},
    listDir: async () => [],
    listUiAssets: async () => ({ locales: [], themes: [] }),
    events: async function* () {}, // 无帧（宿主挂空流即可）
    stop: async () => {},
    ...overrides,
  } as unknown as HeniraFacade;
}

describe("createWebApp", () => {
  it("选中 store 无数据的会话（磁盘历史，不在 SSE 扇出）→ 补拉快照渲染行", async () => {
    const snapshots: string[] = [];
    const client = fakeClient({
      listSessions: async () => [
        { id: "s-live", cwd: "C:/live", updatedAt: 2, busy: false },
        { id: "s-disk", cwd: "C:/disk", updatedAt: 1, busy: false },
      ],
      snapshot: async (id) => {
        snapshots.push(id);
        return {
          sessionId: id,
          seq: 1,
          rows: [
            {
              kind: "user",
              rowId: "u:1",
              rowSeq: 1,
              turn: "t-1",
              text: "历史会话存量行",
              source: "send",
            },
          ],
          state: { busy: false },
          hasOlder: false,
          totalRows: 1,
        } as Awaited<ReturnType<HeniraFacade["snapshot"]>>;
      },
      events: async function* () {}, // 无帧：历史会话不在扇出范围
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      // 初始选择 s-live（第一个）；非活跃组（disk）初值收起（本地折叠语义）——先展开其组。
      // 组头按 title（= 完整 cwd）定位，不依赖 label 拼字（CI 慢机回归失败后加固）
      await vi.waitFor(
        () => {
          if (el.querySelectorAll("button.henira-session-group").length < 2) {
            throw new Error("session groups not ready");
          }
          return true;
        },
        { timeout: 4000 },
      );
      // 展开组 → 行在场合并为一段轮询；每轮重查节点（boot 异步重渲染会让捕获引用脱管——
      // aria-expanded 永不变即假失败，CI 两连挂真凶），收起就重点（boot 回放晚到收回免疫）。
      // （831f1a3 同款竞态第三演：1s→4s 预算治标不治本，重查+重点才治本）
      await vi.waitFor(
        () => {
          const group = [...el.querySelectorAll("button.henira-session-group")].find((b) =>
            b.getAttribute("title")?.includes("disk"),
          );
          if (group === undefined) throw new Error("disk group not rendered");
          if (group.getAttribute("aria-expanded") !== "true") {
            fireEvent.click(group);
            throw new Error("disk group not expanded yet");
          }
          const rows = [...el.querySelectorAll(".henira-sessions li button")];
          const disk = rows.find((b) => b.textContent?.includes("disk"));
          if (disk === undefined) {
            throw new Error(
              `s-disk row not ready; rows=${JSON.stringify(rows.map((b) => b.textContent))}`,
            );
          }
          return disk;
        },
        { timeout: 4000 },
      );
      snapshots.length = 0; // 本用例只看点击后的补拉

      const diskRow = [...el.querySelectorAll(".henira-sessions li button")].find((b) =>
        b.textContent?.includes("disk"),
      );
      if (diskRow === undefined) throw new Error("s-disk row not rendered");
      fireEvent.click(diskRow);
      await vi.waitFor(
        () => {
          if (!snapshots.includes("s-disk")) throw new Error("snapshot not refetched"); // 补拉
        },
        { timeout: 4000 },
      );
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("历史会话存量行")) throw new Error("rows not rendered"); // 不再空对话
        },
        { timeout: 4000 },
      );
      expect(snapshots).toEqual(["s-disk"]);
    } finally {
      await app.dispose(); // throw 路径也收尾——残根会污染下一用例（「设置」按钮 multiple 连锁）
      el.remove();
    }
  }, 15_000); // 首用例含 react 冷启动 + 三段等待（组头/行/补拉）——CI 慢机 5s 默认预算不够

  it("正常装载：UI 模块激活 → 三槽位官方件在渲染（公共注册路径，判据④正向）", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client: fakeClient() });
    app.mount(el);
    await new Promise((r) => setTimeout(r, 50)); // 等初始选择 + 渲染
    expect(el.querySelector(".henira-sessions")).not.toBeNull(); // 会话列表件在场
    expect(el.querySelector(".henira-composer")).not.toBeNull(); // 输入框件在场
    await app.dispose();
    el.remove();
  });

  it("安全模式：?ui=safe 语义（opts.safeMode）→ 同一套官方件编译期出口渲染 + safe mode 徽标", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client: fakeClient(), safeMode: true });
    app.mount(el);
    await new Promise((r) => setTimeout(r, 50));
    expect(el.querySelector(".henira-sessions")).not.toBeNull(); // 同一零件库
    expect(el.textContent).toContain(zh["app.safeMode"]); // 徽标文案走字典（死键活化）
    await app.dispose();
    el.remove();
  });

  it("预览缝宿主接线（R191）：ui-state 出窗预览 tab → 按当前会话读工作区文件（read() 真链路）", async () => {
    const reads: Array<[string, string]> = [];
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      // 行已翻页出窗（快照里没有该 rowId）：官方体走 read() 读当前磁盘文本
      snapshot: async () => ({
        sessionId: "s-1",
        seq: 0,
        rows: [],
        state: { busy: false },
        hasOlder: false,
        totalRows: 0,
      }),
      getSessionUiState: async () => ({
        rightPanel: {
          open: true,
          active: "preview:t:gone",
          tabs: [{ id: "preview:t:gone", kind: "preview-file", path: "notes.md", rowId: "t:gone" }],
        },
      }),
      readWorkspaceFile: async (sessionId, path) => {
        reads.push([sessionId, path]);
        return { path: "C:/demo/notes.md", encoding: "utf8", content: "disk body", size: 9 };
      },
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("disk body")) throw new Error("preview read not rendered");
        },
        { timeout: 4000 },
      );
      expect(reads).toEqual([["s-1", "notes.md"]]); // 宿主方法按当前会话转发，不拿 tab 里的残值
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("子会话 tab 宿主侧合并（2026-12-03 活体）：行 memo 冻结旧 ctx，连点两张卡 tab 累积不互顶", async () => {
    // 旧 bug：部件侧各拿 memo 冻结的旧 uiState 算 tabs，第二击把第一击整张顶掉——永远只剩一个
    const subRow = (n: number) => ({
      kind: "subagent",
      rowId: `r:${n}`,
      rowSeq: n,
      turn: "t1",
      step: 0,
      callId: `c${n}`,
      name: `agent-${n}`,
      agent: "general-purpose",
      description: "probe",
      childSessionId: `run-${n}`,
      status: "running",
    });
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      readSubagentSnapshot: async () => ({
        sessionId: "run-x",
        seq: 0,
        rows: [],
        state: { busy: false },
        hasOlder: false,
        totalRows: 0,
      }),
      snapshot: async () => ({
        sessionId: "s-1",
        seq: 3,
        rows: [
          {
            kind: "user",
            rowId: "u:0",
            rowSeq: 0,
            turn: "t1",
            text: "开局",
            source: "send",
          },
          subRow(1),
          subRow(2),
        ] as never,
        state: { busy: false },
        hasOlder: false,
        totalRows: 3,
      }),
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          // 2026-12-04 五修：打开钮换图标，类 henira-subagent-view（旧 henira-subagent-open 已删）
          if (el.querySelectorAll("button.henira-subagent-view").length !== 2) {
            throw new Error("subagent cards not rendered");
          }
        },
        { timeout: 4000 },
      );
      const buttons = [...el.querySelectorAll("button.henira-subagent-view")];
      fireEvent.click(buttons[0] as HTMLElement);
      await vi.waitFor(
        () => {
          const text = el.querySelector(".henira-right-tab")?.textContent ?? "";
          // 2026-12-04 用户拍板：tab 标题 = 人读的描述（probe），不再显示代号 agent-N
          if (!text.includes("probe")) throw new Error(`first tab missing: ${text}`);
        },
        { timeout: 4000 },
      );
      fireEvent.click(buttons[1] as HTMLElement);
      await vi.waitFor(
        () => {
          const texts = [...el.querySelectorAll(".henira-right-tab")].map(
            (tab) => tab.textContent ?? "",
          );
          if (texts.filter((x) => x.includes("probe")).length !== 2) {
            throw new Error(`tabs clobbered: ${texts.join("|")}`);
          }
        },
        { timeout: 4000 },
      );
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("子智能体胶囊（2026-12-14，二修）：点胶囊出自己的上拉面板；点行 → 右栏打开该子智能体子会话并收起", async () => {
    const subRow = {
      kind: "subagent",
      rowId: "sg:1",
      rowSeq: 1,
      turn: "t1",
      step: 0,
      callId: "c1",
      name: "agent-1",
      agent: "general-purpose",
      description: "探索",
      childSessionId: "run-1",
      status: "running",
    };
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      snapshot: async () => ({
        sessionId: "s-1",
        seq: 1,
        rows: [subRow] as never,
        state: { busy: false },
        hasOlder: false,
        totalRows: 1,
      }),
      listSubagents: async () => ({ running: 1, queued: 0, limit: 8, queueLimit: 99, agents: [] }),
      readSubagentSnapshot: async () => ({
        sessionId: "run-1",
        seq: 0,
        rows: [],
        state: { busy: false },
        hasOlder: false,
        totalRows: 0,
      }),
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.querySelector(".henira-subagent-pill") === null) {
            throw new Error("subagent pill missing");
          }
        },
        { timeout: 4000 },
      );
      expect(el.querySelector(".henira-subagent-pill")?.textContent).toContain("子智能体 1 运行中");
      // 收起态：无面板
      expect(el.querySelector(".henira-subagent-popup")).toBeNull();
      fireEvent.click(el.querySelector(".henira-subagent-pill") as HTMLElement);
      await vi.waitFor(
        () => {
          if (el.querySelector(".henira-subagent-popup") === null) {
            throw new Error("subagent panel not shown");
          }
        },
        { timeout: 4000 },
      );
      const panel = el.querySelector(".henira-subagent-popup") as HTMLElement;
      expect(panel.querySelector(".henira-subagent-popup-title")?.textContent).toContain(
        "子智能体面板",
      );
      expect(panel.textContent).toContain("探索"); // 行：描述
      expect(panel.textContent).toContain("运行中"); // 行：状态词
      // 点胶囊本身不动右栏：没开任何右栏 tab
      expect(el.querySelectorAll(".henira-right-tab")).toHaveLength(0);
      // 点行 → 右栏打开该子智能体的子会话 tab（与时间线卡眼睛钮同一路径），上拉面板收起
      const rowButton = panel.querySelector("button.henira-subagent-popup-item") as HTMLElement;
      expect(rowButton).not.toBeNull();
      fireEvent.click(rowButton);
      await vi.waitFor(
        () => {
          const tabs = [...el.querySelectorAll(".henira-right-tab")];
          if (tabs.length !== 1) throw new Error(`right tabs: ${tabs.length}`);
          if (!tabs[0]?.textContent?.includes("探索")) {
            throw new Error(`tab label: ${tabs[0]?.textContent}`);
          }
          if (el.querySelector(".henira-subagent-popup") !== null) {
            throw new Error("popup still open after opening right side");
          }
        },
        { timeout: 4000 },
      );
      expect(el.querySelector(".henira-subagent-session")).not.toBeNull(); // 右栏子会话视图原样
      // 再点开再点收起
      fireEvent.click(el.querySelector(".henira-subagent-pill") as HTMLElement);
      expect(el.querySelector(".henira-subagent-popup")).not.toBeNull();
      fireEvent.click(el.querySelector(".henira-subagent-pill") as HTMLElement);
      expect(el.querySelector(".henira-subagent-popup")).toBeNull();
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("右栏子智能体面板照常渲染（2026-12-14 类名撞车回归）：右栏列表与胶囊上拉面板同时在场、根类互不相同", async () => {
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      snapshot: async () => ({
        sessionId: "s-1",
        seq: 1,
        rows: [
          {
            kind: "subagent",
            rowId: "sg:1",
            rowSeq: 1,
            turn: "t1",
            step: 0,
            callId: "c1",
            name: "agent-1",
            agent: "general-purpose",
            description: "探索",
            childSessionId: "run-1",
            status: "completed",
          },
        ] as never,
        state: { busy: false },
        hasOlder: false,
        totalRows: 1,
      }),
      getSessionUiState: async () => ({
        rightPanel: {
          open: true,
          active: "subagents-panel",
          tabs: [{ id: "subagents-panel", kind: "subagents" }],
        },
      }),
      listSubagents: async () => ({
        running: 0,
        queued: 0,
        limit: 8,
        queueLimit: 99,
        agents: [
          {
            name: "agent-1",
            agent: "general-purpose",
            description: "探索",
            status: "completed",
            childSessionId: "run-1",
          },
        ],
      }),
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          const right = el.querySelector(".henira-right-subagent .henira-subagent-panel");
          if (right === null) throw new Error("right subagent panel missing");
          if (!right.textContent?.includes("探索")) throw new Error("right subagent list empty");
        },
        { timeout: 4000 },
      );
      fireEvent.click(el.querySelector(".henira-subagent-pill") as HTMLElement);
      expect(el.querySelector(".henira-subagent-popup")).not.toBeNull();
      // 上拉面板用自己的根类；右栏列表（.henira-subagent-panel）仍在且唯一
      expect(el.querySelectorAll(".henira-subagent-popup")).toHaveLength(1);
      expect(el.querySelectorAll(".henira-subagent-panel")).toHaveLength(1);
      expect(
        el.querySelector(".henira-subagent-popup .henira-subagent-popup-title")?.textContent,
      ).toContain("子智能体面板");
      expect(
        el.querySelector(".henira-right-subagent .henira-subagent-panel")?.textContent,
      ).toContain("探索");
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("layout=composer：只渲染输入框（挑件语义，D-043 第 7 条）", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client: fakeClient(), layout: "composer" });
    app.mount(el);
    await new Promise((r) => setTimeout(r, 50));
    expect(el.querySelector(".henira-composer")).not.toBeNull();
    expect(el.querySelector(".henira-sessions")).toBeNull(); // 槽位收起（不渲染不占宽）
    await app.dispose();
    el.remove();
  });

  it("host.prefill 接线（D-092）：余量面板「压缩」→ /compact 进输入框并聚焦 → 回车走 compact() 不走 prompt()", async () => {
    const compact = vi.fn(async () => ({
      state: "skipped" as const,
      reason: "history-insufficient" as const,
    }));
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const client = fakeClient({
      prompt,
      compact,
      snapshot: async (id) =>
        ({
          sessionId: id,
          seq: 0,
          rows: [],
          state: {
            busy: false,
            context: {
              used: 80_000,
              size: 128_000,
              pressure: 108_800,
              hardLimit: 127_000,
              estimated: false,
              parts: { system: 10_000, tools: 6_000, messages: 64_000 },
            },
          },
          hasOlder: false,
          totalRows: 0,
        }) as Awaited<ReturnType<HeniraFacade["snapshot"]>>,
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.querySelector(".henira-context-entry") === null)
            throw new Error("ring not rendered");
        },
        { timeout: 4000 },
      );
      fireEvent.click(el.querySelector(".henira-context-entry") as HTMLElement);
      const compactBtn = el.querySelector(".henira-context-compact-btn");
      expect(compactBtn).not.toBeNull();
      fireEvent.click(compactBtn as HTMLElement);
      const area = el.querySelector("[data-testid='composer-input']") as HTMLElement; // §3 条 9：输入面 = contenteditable
      await vi.waitFor(
        () => {
          if (area.textContent !== "/compact")
            throw new Error(`not prefilled: "${area.textContent}"`);
        },
        { timeout: 4000 },
      );
      // 只回填不发送：命令进输入框、焦点跟过去、面板收起；此刻还没有任何压缩请求
      expect(document.activeElement).toBe(area);
      expect(el.querySelector(".henira-context-pop")).toBeNull();
      expect(compact).not.toHaveBeenCalled();
      fireEvent.keyDown(area, { key: "Enter" });
      await vi.waitFor(
        () => {
          if (compact.mock.calls.length === 0) throw new Error("compact not submitted");
        },
        { timeout: 4000 },
      );
      // 与消息同一个提交函数，终点换成压缩入队
      expect(compact).toHaveBeenCalledWith("s-1", undefined);
      expect(prompt).not.toHaveBeenCalled();
      expect(area.textContent).toBe("");
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("设置浮层列已装主题包：选择即注入 <link> + 切 data-theme + 写盘 ui.theme；安全模式回落官方默认（D-059）", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const puts: unknown[] = [];
    const client = fakeClient({
      listUiAssets: async () => ({
        locales: [],
        themes: [
          {
            pluginId: "sea-pack",
            version: "1.0.0",
            name: "sea",
            url: "/api/ui-assets/sea-pack/1.0.0/themes/sea.css",
          },
        ],
      }),
      putSettings: async (doc) => {
        puts.push(doc);
        return { version: 1 };
      },
    });
    const app = createWebApp({ client });
    app.mount(el);
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const dialog = await screen.findByRole("dialog", { name: "设置" });
    // 主题下拉 = HeniraSelect 自制弹层（原生 select 退场，基础件批 2026-11-20）；
    // 定位走容器内 class（左导航分区钮可访问名同为「主题」，role 查询撞名）
    const themeTrigger = dialog.querySelector(".henira-select-trigger") as HTMLButtonElement;
    fireEvent.click(themeTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "sea" }));
    expect(el.dataset.theme).toBe("sea"); // 容器切主题 id
    const link = document.head.querySelector("link[data-henira-theme]");
    expect(link?.getAttribute("href")).toBe("/api/ui-assets/sea-pack/1.0.0/themes/sea.css");
    expect(themeTrigger.textContent).toContain("sea"); // 显示值跟随主题（onTheme 漏 render 回归锚，R125）
    // 持久化（补全①写侧）：选择即落盘 settings.json ui.theme——刷新才有得还原
    expect(puts).toEqual([{ ui: { theme: "sea" } }]);
    // 安全模式回落官方默认：第三方主题/语言收起（D-059 决定 4）
    app.setSafeMode(true);
    expect(el.dataset.theme).toBe("light");
    expect(document.head.querySelector("link[data-henira-theme]")).toBeNull();
    await app.dispose();
    el.remove();
  });

  it("主题持久化还原（补全①读侧）：settings.ui.theme=dark → boot 即深色，刷新不再回落亮色", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const client = fakeClient({
      getSettings: async () => ({ version: 1, ui: { theme: "dark" } }),
    });
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "dark") {
            throw new Error(`theme not restored; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("主题包持久化还原：ui.theme=sea（已装包）→ boot 按资产清单回查地址注入 <link>", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const client = fakeClient({
      getSettings: async () => ({ version: 1, ui: { theme: "sea" } }),
      listUiAssets: async () => ({
        locales: [],
        themes: [
          {
            pluginId: "sea-pack",
            version: "1.0.0",
            name: "sea",
            url: "/api/ui-assets/sea-pack/1.0.0/themes/sea.css",
          },
        ],
      }),
    });
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "sea") {
            throw new Error(`pack theme not restored; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
      const link = document.head.querySelector("link[data-henira-theme]");
      expect(link?.getAttribute("href")).toBe("/api/ui-assets/sea-pack/1.0.0/themes/sea.css");
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("安全模式往返还原外观（审查 P2）：boot dark → 进安全模式强制官方 → 退出即从磁盘还原 dark，不停留 light 直到刷新", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const client = fakeClient({
      getSettings: async () => ({ version: 1, ui: { theme: "dark" } }),
    });
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "dark") {
            throw new Error(`boot not dark; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
      app.setSafeMode(true);
      expect(el.dataset.theme).toBe("light"); // 进入安全模式：强制官方默认（D-059）
      app.setSafeMode(false);
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "dark") {
            throw new Error(`exit safe mode not restored; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("双击 Alt 往返还原外观（审查 P2 真实用户路径）：keyListener 退出分支与 setSafeMode 同款从磁盘还原", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const client = fakeClient({
      getSettings: async () => ({ version: 1, ui: { theme: "dark" } }),
    });
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "dark") {
            throw new Error(`boot not dark; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
      const doubleAlt = (): void => {
        fireEvent.keyDown(window, { key: "Alt" });
        fireEvent.keyDown(window, { key: "Alt" });
      };
      doubleAlt(); // 进安全模式
      expect(el.dataset.theme).toBe("light");
      expect(el.textContent).toContain(zh["app.safeMode"]);
      doubleAlt(); // 退出——keyListener 退出分支重跑 restoreAppearance
      await vi.waitFor(
        () => {
          if (el.dataset.theme !== "dark") {
            throw new Error(`alt-exit not restored; got ${String(el.dataset.theme)}`);
          }
        },
        { timeout: 4000 },
      );
      expect(el.textContent).not.toContain(zh["app.safeMode"]);
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("boot 还原竞态守卫（审查 P3-a）：还原窗口内用户已手选主题 → getSettings 晚到的磁盘旧值不翻回", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    let resolveSettings: (v: { version: 1; ui?: { theme?: string } }) => void = () => {};
    const client = fakeClient({
      // getSettings 挂起不放——模拟「boot 还原请求还在飞」的竞态窗口
      getSettings: () =>
        new Promise<{ version: 1; ui?: { theme?: string } }>((resolve) => {
          resolveSettings = resolve;
        }),
    });
    const app = createWebApp({ client });
    app.mount(el);
    try {
      // 用户先手选 dark（真实 UI 路径：设置弹窗主题页）——findByRole 自带轮询
      //（mount 后 React 并发渲染异步落 DOM，立即 getByRole 是空 body）
      fireEvent.click(await screen.findByRole("button", { name: "设置" }));
      const dialog = await screen.findByRole("dialog", { name: "设置" });
      const themeTrigger = dialog.querySelector(".henira-select-trigger") as HTMLButtonElement;
      fireEvent.click(themeTrigger);
      fireEvent.click(await screen.findByRole("option", { name: "深色" }));
      expect(el.dataset.theme).toBe("dark");
      // 磁盘旧值这才晚到
      resolveSettings({ version: 1, ui: { theme: "light" } });
      await new Promise((r) => setTimeout(r, 60)); // 让还原路径跑完
      expect(el.dataset.theme).toBe("dark"); // 未被旧值 light 翻回
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("界面绑定状态（D-063）：启动还原上次选中（非列表第一个）+ 点选写全局指针 + 会话文档回填", async () => {
    const docs = new Map<string, unknown>([
      ["s-a", { draft: "甲的草稿" }],
      ["s-b", {}],
    ]);
    const puts: unknown[] = [];
    const client = fakeClient({
      listSessions: async () => [
        { id: "s-a", cwd: "C:/alpha", updatedAt: 2, busy: false },
        { id: "s-b", cwd: "C:/beta", updatedAt: 1, busy: false },
      ],
      getUiState: async () => ({ lastSessionId: "s-b" }), // 上次选中 s-b（列表第二个）
      putUiState: async (doc) => {
        puts.push(doc);
      },
      getSessionUiState: async (id) => (docs.get(id) ?? {}) as never,
      putSessionUiState: async (id, doc) => {
        docs.set(id, doc);
      },
      events: async function* () {},
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      // 还原 = s-b（不是最新更新的 s-a）
      await vi.waitFor(
        () => {
          const active = el.querySelector('.henira-sessions li button[data-active="true"]');
          if (active === null || !active.textContent?.includes("beta")) {
            throw new Error(
              `active not s-b; rows=${JSON.stringify(
                [...el.querySelectorAll(".henira-sessions li button")].map((b) => b.textContent),
              )}`,
            );
          }
          return active;
        },
        { timeout: 5000 },
      );
      // boot 选定即固化指针（还原的 s-b 也回写——不写则下次启动回落会随"最新更新"漂移）
      await vi.waitFor(() => {
        if (!puts.some((p) => (p as { lastSessionId?: string }).lastSessionId === "s-b")) {
          throw new Error(`boot pointer not persisted; puts=${JSON.stringify(puts)}`);
        }
        return true;
      });
      // 切到 s-a → 全局指针写 s-a。非活跃组（alpha）初值收起（本地折叠语义）——先展开。
      // 种子 effect 的折叠提交走并发渲染调度，可能晚于前面 waitFor 看到的 DOM——先等
      // 前提本身（alpha 已收起）再点击，不许裸踩时序（2026-12-29 重载下 7 连红实锚）
      const alphaGroup = await vi.waitFor(
        () => {
          const hit = [...el.querySelectorAll("button.henira-session-group")].find((b) =>
            b.textContent?.includes("alpha"),
          );
          if (hit === undefined) throw new Error("alpha group not rendered");
          if (hit.getAttribute("aria-expanded") !== "false")
            throw new Error(
              `alpha group not seeded collapsed; aria-expanded=${String(hit.getAttribute("aria-expanded"))}`,
            );
          return hit;
        },
        { timeout: 5000 },
      );
      fireEvent.click(alphaGroup);
      const rowA = await vi.waitFor(
        () => {
          const hit = [...el.querySelectorAll(".henira-sessions li button")].find((b) =>
            b.textContent?.includes("alpha"),
          );
          if (hit === undefined)
            throw new Error(
              `s-a row not rendered after expand; groups=${JSON.stringify(
                [...el.querySelectorAll("button.henira-session-group")].map((b) => ({
                  t: b.textContent,
                  open: b.getAttribute("aria-expanded"),
                })),
              )}; rows=${JSON.stringify(
                [...el.querySelectorAll(".henira-sessions li button")].map((b) => b.textContent),
              )}`,
            );
          return hit;
        },
        { timeout: 5000 },
      );
      fireEvent.click(rowA);
      await vi.waitFor(() => {
        if (!puts.some((p) => (p as { lastSessionId?: string }).lastSessionId === "s-a")) {
          throw new Error(`global pointer not written; puts=${JSON.stringify(puts)}`);
        }
        return true;
      });
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("界面绑定状态（D-063）：boot 还原选中同样补拉快照——刷新后正文行在场（selftest8 回归）", async () => {
    const snapshots: string[] = [];
    const client = fakeClient({
      listSessions: async () => [
        { id: "s-a", cwd: "C:/alpha", updatedAt: 2, busy: false },
        { id: "s-b", cwd: "C:/beta", updatedAt: 1, busy: false },
      ],
      getUiState: async () => ({ lastSessionId: "s-b" }), // 上次选中 = 磁盘历史会话（store 恒空）
      putUiState: async () => {},
      getSessionUiState: async () => ({}),
      putSessionUiState: async () => {},
      snapshot: async (id) => {
        snapshots.push(id);
        return {
          sessionId: id,
          seq: 1,
          rows: [
            {
              kind: "user",
              rowId: "u:1",
              rowSeq: 1,
              turn: "t-1",
              text: "刷新前的正文",
              source: "send",
            },
          ],
          state: { busy: false },
          hasOlder: false,
          totalRows: 1,
        } as Awaited<ReturnType<HeniraFacade["snapshot"]>>;
      },
      events: async function* () {},
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      // 刷新/重启后 store 恒空——还原选中必须与点选走同一补拉路径，否则正文空白
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("刷新前的正文")) {
            throw new Error(`boot snapshot not rendered; snapshots=${JSON.stringify(snapshots)}`);
          }
          return true;
        },
        { timeout: 5000 },
      );
      expect(snapshots).toEqual(["s-b"]); // 只补拉还原的会话
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  // 审查 P3-2：renderMarkdown 路由分支全链断言——流式行必须落增量臂（settled 臂每帧
  // 重建 DOM，冻结块跨帧不动是增量臂独有签名）；行落定（streaming:false）切 settled 臂照常渲染
  it("renderMarkdown 路由分支：流式行走增量臂（冻结块 DOM 跨帧不动）→ 落定切 settled 臂", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const row = {
      kind: "assistant" as const,
      rowId: "a:t-1:1",
      rowSeq: 2,
      turn: "t-1",
      step: 1,
      text: "第一段。\n\n第二段。",
      streaming: true,
    };
    const userRow = {
      kind: "user" as const,
      rowId: "u:1",
      rowSeq: 1,
      turn: "t-1",
      text: "问",
      source: "send",
    };
    const gates: Array<() => void> = [];
    const nextGate = (): Promise<void> => new Promise((resolve) => gates.push(resolve));
    const client = fakeClient({
      events: async function* () {
        yield {
          kind: "snapshot",
          sessionId: "s-1",
          snapshot: {
            sessionId: "s-1",
            seq: 2,
            rows: [userRow, row],
            state: { busy: true },
            hasOlder: false,
            totalRows: 2,
          },
        };
        await nextGate();
        yield {
          kind: "delta",
          sessionId: "s-1",
          seq: 3,
          delta: { op: "row.delta", rowId: "a:t-1:1", field: "text", text: "\n\n第三段。" },
        };
        await nextGate();
        yield {
          kind: "delta",
          sessionId: "s-1",
          seq: 4,
          delta: { op: "row.delta", rowId: "a:t-1:1", field: "text", text: "\n\n第四段。" },
        };
        await nextGate();
        yield {
          kind: "delta",
          sessionId: "s-1",
          seq: 5,
          delta: { op: "row.upserted", row: { ...row, streaming: false } },
        };
      },
    });
    const app = createWebApp({ client });
    app.mount(el);
    const release = (): void => gates.shift()?.();
    try {
      // 快照：2 块（尾段无冻结）
      await vi.waitFor(
        () => {
          if (el.querySelectorAll(".henira-md p").length !== 2) {
            throw new Error(
              `snapshot rows not rendered; got ${el.querySelectorAll(".henira-md p").length}`,
            );
          }
          return true;
        },
        { timeout: 5000 },
      );
      release(); // delta1：3 块 → 第 1 块冻结（冻结帧节点新建）
      await vi.waitFor(
        () => {
          if (el.querySelectorAll(".henira-md p").length !== 3) {
            throw new Error(
              `delta1 not applied; got ${el.querySelectorAll(".henira-md p").length}`,
            );
          }
          return true;
        },
        { timeout: 5000 },
      );
      const frozenP = el.querySelectorAll(".henira-md p")[0];
      expect(frozenP?.textContent).toBe("第一段。");
      release(); // delta2：4 块 → 冻结元素引用复用
      await vi.waitFor(
        () => {
          if (el.querySelectorAll(".henira-md p").length !== 4) {
            throw new Error(
              `delta2 not applied; got ${el.querySelectorAll(".henira-md p").length}`,
            );
          }
          return true;
        },
        { timeout: 5000 },
      );
      expect(el.querySelectorAll(".henira-md p")[0]).toBe(frozenP); // 增量臂签名：跨帧不动
      expect(el.textContent).toContain("第四段。");
      release(); // 落定：settled 臂接管，全文照常渲染
      await vi.waitFor(() => {
        if (!el.textContent?.includes("第一段。") || !el.textContent?.includes("第四段。")) {
          throw new Error("settled arm lost text");
        }
        return true;
      });
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("R193 帧消费监督：events() 首次抛错 → 半秒后重建循环，第二循环帧照常落地", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {}); // 重启路径有意的诊断日志
    let calls = 0;
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      snapshot: async () => ({
        sessionId: "s-1",
        seq: 0,
        rows: [],
        state: { busy: false },
        hasOlder: false,
        totalRows: 0,
      }),
      events: async function* () {
        calls += 1;
        if (calls === 1) throw new Error("boom"); // 模拟消费方异常把循环打死
        yield {
          kind: "snapshot",
          sessionId: "s-1",
          snapshot: {
            sessionId: "s-1",
            seq: 1,
            rows: [
              {
                kind: "user",
                rowId: "u:1",
                rowSeq: 1,
                turn: "t-1",
                text: "第二循环到达",
                source: "send",
              },
            ],
            state: { busy: false },
          },
        } as Extract<ServerFrame, { kind: "snapshot" }>;
      },
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("第二循环到达")) throw new Error("consumer not restarted");
        },
        { timeout: 4000 },
      );
      expect(calls).toBeGreaterThanOrEqual(2);
    } finally {
      await app.dispose();
      el.remove();
      errSpy.mockRestore();
    }
  });

  it("重连补发（2027-01-01 审查批）：首连不补；再连时订阅者各收 sessions.changed + plugins.changed", async () => {
    // 全局信号帧 volatile：断线期间服务端发的帧永久丢了。设置-插件页 / 侧栏 / 第三方 UI 件
    // 都靠「装载一次 + 信号重载」，connected 又按规矩不投递给订阅者——宿主在重连那一刻替
    // 每种信号补一帧，消费者不必各自记得处理重连
    const gates: Array<() => void> = [];
    const nextGate = (): Promise<void> => new Promise((resolve) => gates.push(resolve));
    const connected = { kind: "connected", server: { version: "test", startedAt: 1 } } as const;
    const client = fakeClient({
      events: async function* () {
        yield connected;
        await nextGate();
        yield connected; // 重连（断线期间错过的信号不补发，靠宿主这一帧补齐）
        await nextGate();
      },
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    // 先订阅再挂载：首连那帧到达时订阅者已在场——首连若补发，这里就会收到
    const got: string[] = [];
    const off = app.host.subscribe({}, (frame) => {
      got.push(frame.kind);
    });
    app.mount(el);
    const release = (): void => gates.shift()?.();
    try {
      await vi.waitFor(() => {
        if (gates.length === 0) throw new Error("first connected not consumed");
      });
      await new Promise((resolve) => setTimeout(resolve, 60)); // 过订阅队列 16ms 攒批窗口
      expect(got).toEqual([]); // 首连不补：订阅者挂载时自己首载
      release(); // 重连
      await vi.waitFor(
        () => {
          if (got.length !== 2) throw new Error(`replay missing; got ${JSON.stringify(got)}`);
        },
        { timeout: 3000 },
      );
      expect(got).toEqual(["sessions.changed", "plugins.changed"]);
    } finally {
      off();
      await app.dispose();
      el.remove();
    }
  });

  it("R193 重连补拉：reconnecting → connected 时补拉当前会话（服务重启后 busy 不再卡死）", async () => {
    let listener: ((state: "connected" | "reconnecting") => void) | undefined;
    let snapshotCalls = 0;
    const client = fakeClient({
      listSessions: async () => [{ id: "s-1", cwd: "C:/demo", updatedAt: 1, busy: false }],
      snapshot: async (id) => {
        snapshotCalls += 1;
        return {
          sessionId: id,
          seq: snapshotCalls,
          rows: [
            {
              kind: "user",
              rowId: `u:${snapshotCalls}`,
              rowSeq: snapshotCalls,
              turn: "t-1",
              text: snapshotCalls === 1 ? "初始快照行" : "重连补拉行",
              source: "send",
            },
          ],
          state: { busy: false },
          hasOlder: false,
          totalRows: 1,
        } as Awaited<ReturnType<HeniraFacade["snapshot"]>>;
      },
      events: async function* () {}, // 无帧：本用例只验证链路状态驱动的补拉
      onLinkState(cb) {
        listener = cb;
        return () => {};
      },
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el);
    try {
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("初始快照行")) throw new Error("initial snapshot missing");
        },
        { timeout: 4000 },
      );
      const before = snapshotCalls;
      listener?.("reconnecting");
      listener?.("connected");
      await vi.waitFor(
        () => {
          if (!el.textContent?.includes("重连补拉行"))
            throw new Error("reconnect snapshot missing");
        },
        { timeout: 4000 },
      );
      expect(snapshotCalls).toBe(before + 1);
    } finally {
      await app.dispose();
      el.remove();
    }
  });

  it("数据保险丝：busy 会话超 15s 无帧 → 重拉快照对账（interfaces #19）", async () => {
    vi.useFakeTimers();
    try {
      const pulled: string[] = [];
      let release: (() => void) | undefined;
      const client = fakeClient({
        events: async function* () {
          yield {
            kind: "snapshot",
            sessionId: "s-1",
            snapshot: {
              sessionId: "s-1",
              seq: 3,
              rows: [],
              state: { busy: true },
              hasOlder: false,
              totalRows: 0,
            },
          } as ServerFrame;
          // 帧流停摆（半开/广播停摆形态）：字节看门狗吃不到场景——心跳另算
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        },
        snapshot: async (id) => {
          pulled.push(id);
          return {
            sessionId: id,
            seq: 4,
            rows: [],
            state: { busy: false },
            hasOlder: false,
            totalRows: 0,
          } as Awaited<ReturnType<HeniraFacade["snapshot"]>>;
        },
      });
      const el = document.createElement("div");
      document.body.append(el);
      const app = createWebApp({ client });
      app.mount(el);
      try {
        await vi.advanceTimersByTimeAsync(50); // 首帧进 store（busy=true）
        await vi.advanceTimersByTimeAsync(20_000); // 越过 15s 无帧线（5s 扫描）
        expect(pulled).toContain("s-1");
      } finally {
        release?.();
        await app.dispose();
        el.remove();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("facade sendPrompt：boot 选定在飞时等待而非当场拒（CI facade e2e 根因锁，2026-12-05）", async () => {
    // 竞态形态（CI 慢机实锤）：插件件可先于会话选定挂出并发起 sendPrompt——旧代码见
    // sessionId=null 当场抛「no active session」，探针只显示 error。修后 = 等 bootSelection
    // 结算再发（dsh agent.send() 无拒绝路径同构）；boot 失败仍按原语义拒。
    let resolveCreate!: (value: {
      id: string;
      cwd: string;
      updatedAt: number;
      busy: boolean;
    }) => void;
    const prompt = vi.fn(async () => ({ queued: false, id: null }));
    const client = fakeClient({
      createSession: () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
      prompt,
    });
    const el = document.createElement("div");
    document.body.append(el);
    const app = createWebApp({ client });
    app.mount(el); // bootSelection 开始竞速（createSession 挂起中）
    try {
      const pending = app.host.sendPrompt("hello"); // 此时 sessionId 仍 null
      await new Promise((r) => setTimeout(r, 30));
      expect(prompt).not.toHaveBeenCalled(); // 还在等选定——未拒未发
      resolveCreate({ id: "s-1", cwd: "C:/demo", updatedAt: 0, busy: false });
      const receipt = await pending; // 选定结算后照常发出
      expect(receipt.sessionId).toBe("s-1");
      expect(prompt).toHaveBeenCalledTimes(1);
      expect(prompt).toHaveBeenCalledWith("s-1", "hello");
    } finally {
      await app.dispose();
      el.remove();
    }
  });
});
