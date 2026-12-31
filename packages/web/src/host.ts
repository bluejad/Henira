import * as React from "react";
import { createElement } from "react";
import * as ReactJsxRuntime from "react/jsx-runtime";
import * as ReactDOMClient from "react-dom/client";
import { createRoot, type Root } from "react-dom/client";
// 职责：帧流消费（喂 store）/ PluginUiHost 门面实现（14 方法）/ UI 模块激活
// （公共注册路径）或安全模式（编译期出口默认组合）/ 主题接线 / 双击 Alt 切安全模式 /
// 第三方 UI 件装载与免刷新重装（批 C）。
// 渲染 = 只挂 layout 槽的官方框架件（D-062 整页框架槽）——宿主零界面 JSX，一切可见物
// 都在 plugin-web-ui 件（框架件同一注册声明子槽，声明=独占渲染权，dsh AppFrame 行为层）。

import {
  canonicalPreviewSlotName,
  defaultApprovalViews,
  defaultChainEntries,
  defaultComposerBar,
  defaultComposerDockExtras,
  defaultComposerSeats,
  defaultConversationImages,
  defaultParts,
  defaultPreviewViews,
  defaultToolViews,
  type EventFilter,
  type LayoutOption,
  makeT,
  type PluginUiHost,
  type PrefillRequest,
  type PreviewTarget,
  type ResourceSnapshot,
  type SettingsSection,
  type SlotPart,
  type TurnResult,
  type UiModuleContext,
  type WebPart,
  type WebPartContext,
  type WebSlotName,
  webUiModule,
} from "@henira/plugin-web-ui";
import type {
  GlobalUiState,
  Row,
  ServerFrame,
  SessionState,
  SessionSummary,
  SessionUiState,
} from "@henira/protocol";
import {
  DEFAULT_PREVIEW_OPEN,
  type PreviewKind,
  type PreviewOpenMode,
  type PreviewOpenSettings,
  previewMode,
} from "@henira/protocol";
import type { HeniraFacade } from "@henira/sdk";
import { foundationModule } from "@henira/ui-foundation";
import { markdownNode, tokenizeCode as tokenizeMarkdownCode } from "./markdown.js";
import { createResourcePump } from "./resource-pump.js";
import { createSlotRegistry } from "./slot-registry.js";
import { isSingleSlot, slotAccepted } from "./slot-vocabulary.js";
import { RowStore } from "./store.js";
import { streamingMarkdownNode } from "./streaming-markdown.js";
import { createFrameSubscription, type FrameSubscription } from "./subscribe-queue.js";
import { createTurnLedger } from "./turn-finished.js";
import { auditUiSlots } from "./ui-slot-audit.js";
import { sanitizeSessionUiState } from "./ui-state-sanitize.js";

/** 整页布局选项（形状真源在 plugin-web-ui types.LayoutOption；API 兼容别名） */
export type Layout = LayoutOption;

// 第三方 UI 共享实例表（批 C）：宿主 React family 挂 window，server 伺服的小 ESM shim
// （/api/ui-shims/*）从这里 re-export——import map 把 "react" 等说明符指到 shim，
// 插件与宿主零复制共用唯一实例（plugins.md §4 :227 口子）。SSR/无 window 环境跳过。
if (typeof window !== "undefined") {
  (window as unknown as { __HENIRA_UI__?: { modules: Record<string, unknown> } }).__HENIRA_UI__ = {
    modules: {
      react: React,
      "react/jsx-runtime": ReactJsxRuntime,
      "react-dom/client": ReactDOMClient,
    },
  };
}

export interface WebAppOptions {
  client: HeniraFacade;
  layout?: Layout;
  /** 初始主题 id（官方 light/dark 或已装主题包名，D-059；缺省浅色） */
  theme?: string;
  /** 强制安全模式（URL ?ui=safe 由入口解析后传入；双击 Alt 运行时切换） */
  safeMode?: boolean;
}

export interface WebApp {
  mount(el: HTMLElement): void;
  dispose(): Promise<void>;
  /** 切主题：官方 id 或主题包名；主题包须带 cssUrl（宿主注入 <link>，D-059） */
  setTheme(theme: string, cssUrl?: string): void;
  /** 安全模式运行时切换（双击 Alt 的宿主入口） */
  setSafeMode(on: boolean): void;
  /** 插件宿主门面本体（第三方件经 hostFor 拿绑定副本，这里是原件） */
  host: PluginUiHost;
}

export function createWebApp(opts: WebAppOptions): WebApp {
  const store = new RowStore();
  let root: Root | undefined;
  let container: HTMLElement | undefined;
  let sessionId: string | null = null;
  /** boot 会话选定的在飞承诺（mount 时赋值）：插件件可与三连 HTTP 竞速先挂出——
   *  sendPrompt 见 sessionId=null 先等它（dsh 准入纪律「不拒收已发起的发送」）；
   *  未 mount 时 = 已结算空承诺，null 判定照旧当拍拒（真没会话可发） */
  let bootSelection: Promise<void> = Promise.resolve();
  let sessionCwd = "";
  let theme: string = opts.theme ?? "light";
  /** 当前生效语言 id（官方 zh 或语言包 lang）：设置弹窗语言页显示生效值（审查 P3-b） */
  let localeLang = "zh";
  /** 打开预览（R188）：按设置路由——右侧 = 当前会话 rightPanel 加/激活一个 tab；
   *  弹窗 = 宿主持目标、框架件渲染。文件只存行引用（正文不塞 ui-state）。 */
  function openPreview(target: PreviewTarget): void {
    // 大内联图（data URI >16KB）不进 ui-state（64KB 闸）：直接弹窗，避免把会话文档撑爆
    if (target.kind === "image" && target.src.length > 16_000) {
      previewModal = target;
      render();
      return;
    }
    const mode = previewMode(previewSettings, target.kind);
    if (mode === "modal" || sessionId === null) {
      previewModal = target;
      render();
      return;
    }
    const id = previewTabId(target);
    const tabs = uiState?.rightPanel?.tabs ?? [];
    const tab =
      target.kind === "file"
        ? {
            id,
            kind: "preview-file",
            path: target.path,
            rowId: target.rowId,
            ...(target.folder === true ? { folder: true } : {}),
          }
        : {
            id,
            kind: "preview-image",
            src: target.src,
            ...(target.alt !== undefined ? { alt: target.alt } : {}),
          };
    const nextTabs = tabs.some((t) => t.id === id) ? tabs : [...tabs, tab];
    updateUiState({ rightPanel: { open: true, active: id, tabs: nextTabs } });
  }

  /** 预览 tab id：有行按行复用（同一行复用 tab）；附件草稿无行按路径（同文件复用）；
   *  图片按 src 指纹（同图复用） */
  function previewTabId(target: PreviewTarget): string {
    if (target.kind === "file") {
      return target.rowId !== undefined
        ? `preview:file:${target.rowId}`
        : `preview:file:${target.path}`;
    }
    let hash = 2166136261;
    for (let i = 0; i < target.src.length; i += 1) {
      hash ^= target.src.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `preview:image:${(hash >>> 0).toString(36)}`;
  }

  /** 设置页写预览打开方式：内存即时生效 + 落 settings.json（旧服务器静默） */
  function setPreviewMode(kind: PreviewKind, mode: PreviewOpenMode): void {
    if (previewSettings[kind] === mode) return;
    previewSettings = { ...previewSettings, [kind]: mode };
    void opts.client.putSettings?.({ ui: { preview: previewSettings } }).catch(() => {});
    render();
  }

  function closePreview(): void {
    if (previewModal === null) return;
    previewModal = null;
    render();
  }

  /** 外观已被显式选择（用户手选/嵌入方 setTheme）——boot 还原竞态守卫：getSettings 晚到的
   *  磁盘旧值不翻回用户刚做的选择（审查 P3-a；与语言侧 override 判据同旨） */
  let appearanceTouched = false;
  /** 已知主题包的 css 资产地址（onTheme 传入；applyTheme 据此注入 <link>，D-059） */
  const themeUrls = new Map<string, string>();
  let themeLink: HTMLLinkElement | undefined;
  /** 语言包覆盖字典（D-059：缺 key 回落官方 zh；undefined = 官方 zh） */
  let localeOverride: Record<string, string> | undefined;
  let safeMode = opts.safeMode ?? false;
  const turnListeners = new Set<(result: TurnResult) => void>();
  const subscriptions = new Set<FrameSubscription>();
  /** 自己发起、尚未收口的回合信用（按会话；busy 沿账本见 turn-finished.ts） */
  const turnLedger = createTurnLedger();
  let frameAbort: AbortController | undefined;
  /** 链路状态（R193）：client 供给（runtime 缺 onLinkState = 恒 connected）；驱动重连横幅 */
  let linkState: "connected" | "reconnecting" = "connected";
  let linkUnsubscribe: (() => void) | undefined;
  let moduleDispose: (() => void) | undefined;
  let keyListener: ((e: KeyboardEvent) => void) | undefined;
  let pageHideListener: (() => void) | undefined;
  // ── 会话绑定界面状态协调器（D-063）：宿主是唯一写者——部件/布局交 patch，此处顶层合并
  //    + 统一 500ms 防抖整份 PUT；切会话前冲刷、pagehide 冲刷。undefined = 新会话文档未加载。
  let uiState: SessionUiState | undefined;
  let uiStateTimer: ReturnType<typeof setTimeout> | undefined;
  /** 预览打开方式（R188）：settings.json ui.preview；缺省文件右侧/图片弹窗 */
  let previewSettings: Required<PreviewOpenSettings> = { ...DEFAULT_PREVIEW_OPEN };
  /** 弹窗模式的当前目标（框架件渲染；右栏模式走会话 ui-state 的 rightPanel tab） */
  let previewModal: PreviewTarget | null = null;
  /** 设置弹窗当前分区（null = 关闭；宿主持有开合，框架件经 ctx 读渲染） */
  let settingsSection: SettingsSection | null = null;
  /** 模型目录版本号：设置内写操作（连接/断开/开关/自定义/刷新）成功 → 自增重渲 → composer
   * 即时重拉 listModels（断开当场回落，不等设置关闭——2026-11-19） */
  let modelCatalogVersion = 0;
  /** 交给输入框的请求（host.prefill，D-092 接线）：常驻到被消费——输入框运行时处理完（回填，
   *  或因已有草稿跳过）调 ack() 清除。不能「投递一次即清」：root.render 是调度的，投递后、
   *  提交前若插进一帧别处触发的重渲（流式回合里每 16ms 一帧），带请求的那帧会被顶掉，命令
   *  凭空丢失。 */
  let prefillRequest: PrefillRequest | undefined;
  /** 取字工厂引用稳定（行 memo 比较器比 ctx.t 引用——语言包变化才换新） */
  let t = makeT(localeOverride);

  function flushUiState(): Promise<void> {
    if (uiStateTimer !== undefined) {
      clearTimeout(uiStateTimer);
      uiStateTimer = undefined;
    }
    const id = sessionId;
    const doc = uiState;
    if (id === null || doc === undefined) return Promise.resolve();
    if (opts.client.putSessionUiState === undefined) return Promise.resolve(); // 旧宿主端点缺席
    // 内联图 tab 不进 ui-state（内容不是引用，且 64KB 闸会连草稿一起拒掉）
    return opts.client.putSessionUiState(id, sanitizeSessionUiState(doc)).catch(() => {});
  }

  function updateUiState(patch: SessionUiState): void {
    if (sessionId === null) return;
    uiState = { ...(uiState ?? {}), ...patch };
    if (uiStateTimer !== undefined) clearTimeout(uiStateTimer);
    uiStateTimer = setTimeout(() => {
      uiStateTimer = undefined;
      void flushUiState();
    }, 500);
    render(); // 缓存已同步——消费 uiState 的件（折叠组等）要看到新值
  }

  /** 加载指定会话的界面绑定态（旧服务器无端点 / 加载失败 = 空文档，不阻塞选中） */
  function loadUiState(id: string): void {
    const job =
      opts.client.getSessionUiState !== undefined
        ? opts.client.getSessionUiState(id)
        : Promise.resolve({} as SessionUiState);
    void job
      .then((doc) => {
        if (sessionId !== id) return; // 期间用户已切走——丢弃过期文档
        // 旧版落盘的 data: 图片 tab 也按新语义丢弃（内联图只活在本页内存）
        uiState = sanitizeSessionUiState(doc);
        render();
      })
      .catch(() => {
        if (sessionId === id) {
          uiState = {};
          render();
        }
      });
  }

  // ── 槽位管理：激活 UI 模块（公共注册路径）或安全模式直用编译期出口 ──
  // 词表住在 slot-vocabulary.ts（R186 抽出可单测；词表外 = 完全未知 → 告警并忽略，§7.2）
  /** UI 装载告警（管理面 C3 消费；先 console + 收集） */
  const uiWarnings: string[] = [];
  // 槽位登记簿（slot-registry.ts，可单测）：官方默认件可被插件 replaceSlot 顶替、卸载回落
  //（D-057/D-048 全语义——审查 F3：旧「占位即报错」判据在 E5 官方注册七键后会把第三方
  // 整个 UI 模块挡在装载门外，承诺的顶替路径从此不通）
  const registry = createSlotRegistry({
    slotAccepted,
    onUnknownSlot: (name) => {
      const message = `unknown UI slot, ignored: ${name}`;
      console.warn(`[henira] ${message}`);
      uiWarnings.push(message);
    },
    officialId: "plugin-web-ui",
    isSingleSlot: (name) => isSingleSlot(name),
    // R191 自审：预览键注册口归一（大小写/前导点/空后缀变体落同一规范键，冲突当场报错）
    canonicalSlotName: (name) => canonicalPreviewSlotName(name),
  });
  const slots = registry.slots;
  let moduleCtx: UiModuleContext | undefined;
  // D-110：render() 里构建的零件 ctx 引用（围栏认领件的 props.ctx 来源；首帧前 = undefined
  // → CodeBlock 回落官方块，claims 不可能先于首帧存在——官方零内置件、第三方件经 renderSlots 装载）
  let partCtx: WebPartContext | undefined;

  function makeModuleContext(callerPluginId: string): UiModuleContext {
    return { ...registry.apiFor(callerPluginId), host: hostFor(callerPluginId) };
  }

  function renderSlots(): void {
    // 清登记簿在第三方 dispose 之前：重建期卸载回落不得复活旧列表（dispose 闭包查不到
    // 登记 = no-op），清场后全量重装
    registry.reset();
    disposeThirdPartyUi();
    if (safeMode) {
      // 安全模式 = 同一零件库的直接组装：官方也走公共注册路径（含 R182 座位子槽与
      // chain 条目）——观感/语义与插件通道一致，不额外开特权旁路。
      const official = registry.apiFor("plugin-web-ui");
      for (const [name, part] of Object.entries(defaultParts) as [WebSlotName, WebPart][]) {
        official.registerSlot(name, part);
      }
      // per-tool 官方卡同灌（E5）：安全模式也是「同一零件库的直接组装」——缺了它工具行
      // 全退化成通用卡，与插件通道观感不一致
      for (const [name, view] of Object.entries(defaultToolViews)) {
        official.registerSlot(name, view as SlotPart);
      }
      // per-tool 官方审批卡同灌（E6）：同上——审批卡 keyed 缝同一语义
      for (const [name, view] of Object.entries(defaultApprovalViews)) {
        official.registerSlot(name, view as SlotPart);
      }
      // R190：预览兜底体（通配键同走公共注册路径——安全模式与插件通道观感一致）
      for (const [name, view] of Object.entries(defaultPreviewViews)) {
        official.registerSlot(name, view as SlotPart);
      }
      // D-108：消息图片画廊官方默认件（与插件通道 webUiModule 同表）
      official.registerSlot("conversation.images", defaultConversationImages as SlotPart);
      official.registerSlot("composer.bar", defaultComposerBar);
      // R183 四席官方默认件（model 认领 single、dock 排队面板；left/right 官方空）
      for (const [name, part] of Object.entries(defaultComposerSeats)) {
        official.registerSlot(name, part);
      }
      // TodoDock 常驻进度条（order −10 排排队面板上方——与插件通道 webUiModule 同表）
      for (const { name, part, order } of defaultComposerDockExtras) {
        official.registerSlot(name, part, { order });
      }
      for (const [name, entries] of Object.entries(defaultChainEntries)) {
        for (const entry of entries) official.registerChainSlot(name, entry);
      }
      // D-109 批 2：`ui.*` 零件槽官方默认件（foundation 名册 module 同表同灌——全部
      // single：第三方 replaceSlot 顶替、卸载回落）
      foundationModule(official);
    } else {
      moduleCtx = makeModuleContext("plugin-web-ui");
      moduleDispose = webUiModule(moduleCtx);
      // 官方件就位 → 第三方件重同步：首连时 connected 帧也会调度（去抖合并成一次）；
      // 安全模式退出走这里而 connected 帧不会再来——此处是「官方件重建完毕」的唯一汇点
      scheduleUiSync();
    }
  }

  // ── 第三方 UI 件装载（批 C）：清单 → 动态 import → apply(ctx)；`plugins.changed` 帧驱动
  // 重同步（免刷新重装；进页一次 + 信号驱动，不轮询清单）
  //（plugins.md §4 :206 升级口径：版本化 URL，停用/启用/切版本 = dispose + 重装，不刷新页面）
  interface ThirdPartyEntry {
    version: string;
    dispose?: () => void;
  }
  const thirdParty = new Map<string, ThirdPartyEntry>();
  let lastFingerprint = "";
  /** 第三方 UI 件重同步调度（`plugins.changed` 帧驱动，R176 同纪律）：去抖合并连发帧
   *  （恢复默认逐件装回会连发二十来帧）；在飞只标脏、落定恰补一枪；失败保旧不自动
   *  重试（下个信号再来）。 */
  let uiSyncTimer: ReturnType<typeof setTimeout> | undefined;
  let uiSyncInFlight = false;
  let uiSyncDirty = false;

  function scheduleUiSync(): void {
    if (uiSyncTimer !== undefined) return;
    uiSyncTimer = setTimeout(() => {
      uiSyncTimer = undefined;
      void syncThirdPartyUi();
    }, 250);
  }

  function disposeThirdPartyUi(): void {
    for (const [id, entry] of [...thirdParty]) {
      try {
        entry.dispose?.();
      } catch (err) {
        console.warn(`[henira] UI plugin dispose failed ${id}:`, err);
      }
      // 模块没返回 dispose / dispose 抛错也整批撤出登记（R186：单槽泄漏会顶掉官方件）
      registry.releaseOwner(id);
      thirdParty.delete(id);
    }
    if (uiSyncTimer !== undefined) {
      clearTimeout(uiSyncTimer);
      uiSyncTimer = undefined;
    }
    // 在飞旗不动：有一次同步真在飞就是真在飞，强行清零 = 放第二个同步并发进来双装。
    // 它落定时 finally 自会收口（安全模式下落定 → 直接返回；已退出安全模式 → 补一枪）
    uiSyncDirty = false;
    lastFingerprint = "";
    // 数据泵随件退订清场（重装后由新件的 effect 重新首拉）
    resourcePump.clearAll();
  }

  async function syncThirdPartyUi(): Promise<void> {
    if (safeMode || moduleCtx === undefined) return;
    if (typeof opts.client.listPlugins !== "function") return; // 旧 facade / 假 client
    if (uiSyncInFlight) {
      uiSyncDirty = true; // 在飞只标脏——落定后恰补一枪
      return;
    }
    uiSyncInFlight = true;
    try {
      let snapshot: Awaited<ReturnType<HeniraFacade["listPlugins"]>>;
      try {
        snapshot = await opts.client.listPlugins();
      } catch {
        return; // 目录拉不到不挡官方界面
      }
      if (safeMode) return; // 拉取期间切了安全模式
      if (snapshot.fingerprint !== lastFingerprint) {
        lastFingerprint = snapshot.fingerprint;
        await applyThirdPartySnapshot(snapshot);
      }
    } finally {
      uiSyncInFlight = false;
      if (uiSyncDirty) {
        uiSyncDirty = false;
        scheduleUiSync();
      }
    }
  }

  async function applyThirdPartySnapshot(
    snapshot: Awaited<ReturnType<HeniraFacade["listPlugins"]>>,
  ): Promise<void> {
    for (const [id, entry] of [...thirdParty]) {
      try {
        entry.dispose?.();
      } catch (err) {
        console.warn(`[henira] UI plugin dispose-before-reload failed ${id}:`, err);
      }
      // 换版本/停用 = 旧件的全部登记整批回退（与 dispose 是否返回无关；R186）
      registry.releaseOwner(id);
      thirdParty.delete(id);
    }
    const targets = snapshot.plugins.filter(
      (plugin) =>
        plugin.enabled &&
        plugin.state === "loaded" &&
        plugin.forms.includes("ui") &&
        plugin.ui !== undefined,
    );
    for (const plugin of targets) {
      const entryPath = plugin.ui?.entry;
      if (entryPath === undefined) continue;
      const url = `/api/ui-assets/${encodeURIComponent(plugin.id)}/${encodeURIComponent(
        plugin.version,
      )}/file/${entryPath}?v=${encodeURIComponent(plugin.version)}`;
      try {
        const mod = (await import(/* @vite-ignore */ url)) as {
          apply?: unknown;
          default?: unknown;
        };
        const candidate =
          typeof mod.apply === "function"
            ? mod.apply
            : typeof (mod.default as { apply?: unknown } | undefined)?.apply === "function"
              ? (mod.default as { apply: (ctx: UiModuleContext) => unknown }).apply
              : typeof mod.default === "function"
                ? (mod.default as (ctx: UiModuleContext) => unknown)
                : undefined;
        if (candidate === undefined) throw new Error("module does not export apply(ctx)");
        // per-module ctx：host 绑定该插件 id（useResource 所有权闸按插件隔离）+ 注册 API
        // 同步按该插件 id 绑定（partOwners 所有权 → replaceSlot 顶替语义按插件判定，审查 F3）
        const moduleUiCtx: UiModuleContext = {
          ...moduleCtx,
          ...registry.apiFor(plugin.id),
          host: hostFor(plugin.id),
        };
        const dispose = await (candidate as (ctx: UiModuleContext) => unknown)(moduleUiCtx);
        thirdParty.set(plugin.id, {
          version: plugin.version,
          dispose: typeof dispose === "function" ? (dispose as () => void) : undefined,
        });
        // D-031 / D-085：manifest 声明 vs 实际注册双向比对（只告警不阻断；未声明 = 不校验；
        // slots 元素含描述对象——审计只认槽名，映名后喂）
        const audit = auditUiSlots({
          declared: plugin.ui?.slots?.map((slot) => slot.name),
          registered: registry.ownedSlotNames(plugin.id),
          accepted: slotAccepted,
          canonical: canonicalPreviewSlotName,
        });
        for (const name of audit.unknown) {
          const message = `UI slot declared but unknown, ignored: ${plugin.id} ${name}`;
          console.warn(`[henira] ${message}`);
          uiWarnings.push(message);
        }
        for (const name of audit.missing) {
          const message = `UI slot declared but not registered: ${plugin.id} ${name}`;
          console.warn(`[henira] ${message}`);
          uiWarnings.push(message);
        }
        for (const name of audit.undeclared) {
          const message = `UI slot registered but not declared: ${plugin.id} ${name}`;
          console.warn(`[henira] ${message}`);
          uiWarnings.push(message);
        }
      } catch (err) {
        // apply 注册到一半抛错：已登记的槽/chain 整批撤出，不留半装件（R186 审查 P3⑨）
        registry.releaseOwner(plugin.id);
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[henira] UI plugin load failed ${plugin.id}: ${message}`);
        uiWarnings.push(`UI load failed ${plugin.id}: ${message}`);
      }
    }
    render();
  }

  // ── useResource 数据泵（plugins.md §4 / D-064）：实现在 resource-pump.ts（可单测）；
  //    所有权闸在此——绑定 pluginId 必须 = 地址 pluginId（hostFacade 共享，第三方件拿
  //    per-module 绑定 host）──
  const resourcePump = createResourcePump({
    execute: (sid, pluginId, address) => {
      const execute = opts.client.executeResource;
      if (execute === undefined) {
        return Promise.resolve({
          ok: false,
          error: "resource endpoint not available",
          updatedAt: Date.now(),
        });
      }
      return execute(sid, pluginId, address);
    },
    getSessionId: () => sessionId,
  });

  function parseAddressPluginId(address: string): string | undefined {
    const m = /^henira-data:\/\/([^/?#]+)\//.exec(address);
    if (m === null) return undefined;
    try {
      return decodeURIComponent(m[1] ?? "");
    } catch {
      return undefined;
    }
  }

  /** per-module 绑定的 useResource（React hook 语义——只被 UI 件的 render 期调用，plugins.md §4；
   *  biome 的 hook 规则看不见跨模块调用约定，两处调用行具名豁免） */
  function resourceSnapshotFor(callerPluginId: string, address: string): ResourceSnapshot {
    const owned = parseAddressPluginId(address) === callerPluginId;
    // biome-ignore lint/correctness/useHookAtTopLevel: 仅在 UI 件组件 render 期调用（门面契约）
    const [snapshot, setSnapshot] = React.useState<ResourceSnapshot>(() =>
      owned ? (resourcePump.snapshotOf(address) ?? { status: "loading" }) : { status: "loading" },
    );
    // biome-ignore lint/correctness/useHookAtTopLevel: 同上
    React.useEffect(() => {
      if (!owned) return; // 越权地址：不订阅不拉取（failed 语义在下方快照呈现）
      return resourcePump.subscribe(address, callerPluginId, setSnapshot);
    }, [address, owned, callerPluginId]);
    if (!owned) {
      return {
        status: "failed",
        error: "resource ownership violated (address plugin mismatch)",
      };
    }
    return snapshot;
  }

  /** per-module host 绑定：官方件 = plugin-web-ui；第三方件 = 各自插件 id（useResource 所有权闸） */
  function hostFor(pluginId: string): PluginUiHost {
    return {
      ...hostFacade,
      useResource: (address: string) => resourceSnapshotFor(pluginId, address),
    };
  }

  // ── PluginUiHost 门面（官方件共享基座；第三方件经 hostFor(pluginId) 拿绑定副本）──
  const hostFacade: PluginUiHost = {
    async sendPrompt(text: string) {
      if (sessionId === null) {
        // boot 选定可能在插件挂出之后才结算（三连 HTTP 与插件装载竞速）——等它，不当场拒
        await bootSelection;
      }
      if (sessionId === null) {
        fireTurnFinished({ ok: false, reason: "submit_failed" }); // D-028：提交失败 / 未进入回合
        throw new Error("no active session");
      }
      const sid = sessionId; // 回执按发起时会话返回（await 期间可能已切会话）
      // 先记账再发（D-085）：快回合可能在 prompt 回执返回前就收口，后记会永久漏投
      turnLedger.sent(sid);
      let receipt: Awaited<ReturnType<HeniraFacade["prompt"]>>;
      try {
        receipt = await opts.client.prompt(sid, text);
      } catch (err) {
        turnLedger.settle(sid); // 没开出回合：当场出账
        fireTurnFinished({ ok: false, reason: "submit_failed" });
        throw err;
      }
      // 排队回执（id !== null）没有直接回合（D-086）：出掉发起时记的信用，登记条目 id
      // 等账本 `user/message.queueId` 回声；回执可能晚于行帧——已落 store 的行当场对回
      if (receipt.id !== null) {
        turnLedger.settle(sid);
        turnLedger.queued(sid, receipt.id);
        const echoed = store
          .getSession(sid)
          .rows.find((row) => row.kind === "user" && row.queueId === receipt.id);
        if (echoed !== undefined) claimQueuedTurn(sid, echoed);
      }
      return { messageId: receipt.id, sessionId: sid };
    },
    subscribe(filter: EventFilter, cb: (frame: ServerFrame) => void): () => void {
      const sub = createFrameSubscription(filter, {
        lookupRow: (sid, rowId) => store.getRow(sid, rowId),
        deliver: cb,
      });
      subscriptions.add(sub);
      return () => {
        subscriptions.delete(sub);
        sub.dispose();
      };
    },
    onTurnFinished(cb: (result: TurnResult) => void) {
      turnListeners.add(cb);
      return () => {
        turnListeners.delete(cb);
      };
    },
    prefill(input) {
      // 只回填不发送（D-092 接线）：请求常驻 ctx.prefillRequest 到输入框运行时消费（回填并聚焦，
      // 或因已有草稿跳过）后 ack 清除；期间的重渲不会把它顶掉
      const request: PrefillRequest = {
        text: input.text,
        ack: () => {
          if (prefillRequest === request) {
            prefillRequest = undefined;
            render();
          }
        },
      };
      prefillRequest = request;
      render();
    },
    openSubagentTab(runId: string, name: string, title?: string) {
      // 子会话 tab 合并在宿主侧做：这里读的是宿主**当前**的 uiState 闭包值——行卡/面板 ctx 里
      // 冻结的旧快照不再参与（2026-12-03 活体：行 memo 比较器不比 uiState，部件侧各拿旧 tabs
      // 互相顶掉，永远只剩最后点的一个）。title=人读的描述（2026-12-04 用户拍板：tab 用
      // 「探索图片网站子项目」不用代号 explore-site；name 仍在面板行第二位可对号）；
      // 已开 tab 的旧 title 同步刷新（否则 tab 恢复后永远留旧 name）。
      const rp = uiState?.rightPanel;
      const tabs: Array<{ id: string; kind: string } & Record<string, unknown>> = Array.isArray(
        rp?.tabs,
      )
        ? [...rp.tabs]
        : [];
      const id = `sub-${runId}`;
      const existing = tabs.find((tab) => tab.id === id);
      const effectiveTitle = title ?? name;
      if (existing === undefined) {
        tabs.push({ id, kind: "subagent", title: effectiveTitle, childSessionId: runId });
      } else if (title !== undefined) {
        tabs[tabs.indexOf(existing)] = { ...existing, title: effectiveTitle };
      }
      updateUiState({ rightPanel: { open: true, active: id, tabs } });
    },
    renderMarkdown(text: string, opts?: { streaming?: boolean }) {
      // markdown 落地（M4 批 A；E2 增量管线）：settled 臂在 markdown.ts（GFM；raw HTML
      // 不渲染），流式臂在 streaming-markdown.ts（冻结已完成块、每帧只重渲尾段）。
      // t 由宿主注入（代码块复制钮文案跟随语言包）；图片点击路由到预览（R188）。
      const mdOpts = {
        t,
        // D-109：`ui.*` 零件槽只读视图（代码块复制钮等宿主管线消费——槽上解析 + 静态兜底）
        parts: slots,
        // D-110：零件 ctx（围栏认领件 props.ctx——client/sessionId 动作回传通道；首帧前 undefined）
        ctx: partCtx,
        onImageClick: (image: { src: string; alt?: string }) => {
          openPreview({
            kind: "image",
            src: image.src,
            ...(image.alt !== undefined ? { alt: image.alt } : {}),
          });
        },
      };
      return opts?.streaming === true
        ? streamingMarkdownNode(text, mdOpts)
        : markdownNode(text, mdOpts);
    },
    tokenizeCode(code: string, lang: string) {
      return tokenizeMarkdownCode(code, lang);
    },
    getSession() {
      return sessionId === null ? null : { sessionId, cwd: sessionCwd };
    },
    openInExplorer: async () => false, // 仅桌面宿主；web 恒 false（能力查询语义）
    openPlugin() {}, // M3 无插件面板（插件管理面随 M4）
    getInitialView() {
      return undefined;
    },
    async listDir(path: string) {
      if (sessionId === null) return [];
      return opts.client.listDir(sessionId, path);
    },
    async readWorkspaceFile(path: string) {
      if (sessionId === null) throw new Error("no active session");
      return opts.client.readWorkspaceFile(sessionId, path);
    },
    async listSessionsByCwd(cwd: string) {
      const all: SessionSummary[] = await opts.client.listSessions();
      // R202/D-085：cwd 过滤 + 保留 title + updatedAt 降序
      return all
        .filter((s) => s.cwd === cwd)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((s) => ({
          id: s.id,
          cwd: s.cwd,
          updatedAt: s.updatedAt,
          ...(s.title !== undefined ? { title: s.title } : {}),
        }));
    },
    useResource: (address: string) => resourceSnapshotFor("plugin-web-ui", address),
    async listPlugins() {
      const snapshot = await opts.client.listPlugins();
      return snapshot.plugins
        .filter((plugin) => plugin.enabled)
        .map((plugin) => ({
          id: plugin.id,
          name: plugin.name,
          version: plugin.version,
          description: plugin.description,
          enabled: plugin.enabled,
        }));
    },
  };

  // ── 帧流消费：store 应用 + busy 终局结算（onTurnFinished 恰一次）+ 帧监听分发 ──
  store.setRefetch((id) => {
    void opts.client.snapshot(id).then((snapshot) => {
      store.applySnapshot({ kind: "snapshot", sessionId: id, snapshot });
    });
  });

  /** 终局回调扇出（单个监听者抛错不拖累其他监听者） */
  function fireTurnFinished(result: TurnResult): void {
    for (const cb of turnListeners) {
      try {
        cb(result);
      } catch (err) {
        console.warn("[henira] onTurnFinished callback failed:", err);
      }
    }
  }

  /** 从该轮行派生终局（D-028 映射）：error 行 → error；assistant interrupted → interrupted */
  function turnResultFor(sid: string, state: SessionState): TurnResult {
    const turn = state.lastTurnId;
    const rows =
      turn === undefined ? [] : store.getSession(sid).rows.filter((row) => row.turn === turn);
    if (rows.some((row) => row.kind === "error")) return { ok: false, reason: "error" };
    if (rows.some((row) => row.kind === "assistant" && row.interrupted === true)) {
      return { ok: false, reason: "interrupted" };
    }
    let text = "";
    for (const row of rows) {
      if (row.kind === "assistant" && row.text !== "") text = row.text;
    }
    return { ok: true, text };
  }

  /** 排队回执行回声对回（D-086）：命中登记 → 记一次回合信用。该回合已收口（回执晚于整轮
   *  结束）只清账不补投——信用会泄漏到下一轮冒领；`turnTimings` 是「已结束」的权威标记
   *  （user 行先于 turn/start 落账，不能用 busy/lastTurnId 判——那一刻新回合还没开） */
  function claimQueuedTurn(sid: string, row: Row): void {
    if (row.kind !== "user" || row.queueId === undefined) return;
    if (!turnLedger.match(sid, row.queueId)) return;
    if (store.getSession(sid).state.turnTimings?.[row.turn] !== undefined) return;
    turnLedger.sent(sid);
  }

  /** 重连补发（审查批，2027-01-01）：全局信号帧 volatile——断线期间发的 sessions.changed /
   *  plugins.changed 服务端不补发，永久丢了。信号驱动的消费者（侧栏列表 / 设置-插件页 /
   *  第三方 UI 件）靠「装载一次 + 信号重载」，漏一帧就停在旧状态直到下次变化（旧轮询
   *  形态 2s 自愈，没有这个洞）。connected 帧按 subscribe-queue 既定规矩不投递给订阅者，
   *  所以由宿主在重连那一刻替每种信号补一帧，所有订阅者一律重拉——消费者不必各自记得
   *  处理重连。首连不补：订阅者挂载时自己首载。 */
  function replayGlobalSignals(): void {
    for (const sub of subscriptions) {
      sub.push({ kind: "sessions.changed" });
      sub.push({ kind: "plugins.changed" });
    }
  }
  let connectedOnce = false;

  async function consumeFrames(signal: AbortSignal): Promise<void> {
    for await (const frame of opts.client.events()) {
      if (signal.aborted) break;
      if (frame.kind === "plugins.changed") {
        scheduleUiSync(); // 插件图事实变 → 第三方 UI 件重同步（去抖合并在飞单飞）
      } else if (frame.kind === "snapshot" || frame.kind === "delta") {
        lastFrameAt.set(frame.sessionId, Date.now()); // 数据保险丝只认带会话的帧
      }
      if (frame.kind === "connected") {
        // 重连（或首连）：断线期间的 busy 沿不可知——信用与起点一律出清，随后快照重建；
        // 断线期间错过的 plugins.changed 不补发（volatile）——连上即重同步一次补齐
        turnLedger.reset();
        scheduleUiSync();
        if (connectedOnce) replayGlobalSignals();
        connectedOnce = true;
      } else if (frame.kind === "snapshot") {
        store.applySnapshot(frame);
        // 快照对账（D-086）：busy=true 补起点（重连后仍在途的排队回合靠它结算）；
        // busy=false 而本地还挂着起点 = 错过终局，出清信用——否则会冒领到下一轮
        turnLedger.sync(frame.sessionId, frame.snapshot.state.busy);
        // 断线重连快照里可能已有排队回合的行：当场对回（回合已结束则丢弃——D-086）
        for (const row of frame.snapshot.rows) claimQueuedTurn(frame.sessionId, row);
      } else if (frame.kind === "delta") {
        store.applyFrame(frame);
        if (frame.delta.op === "row.appended" || frame.delta.op === "row.upserted") {
          claimQueuedTurn(frame.sessionId, frame.delta.row);
        }
        if (frame.delta.op === "state.updated") {
          const sid = frame.sessionId;
          const busy = frame.delta.state.busy;
          // 每会话 busy→false 消耗一次自己回合的信用；只有当前会话才投递（D-085）
          if (turnLedger.onBusy(sid, busy) && sid === sessionId) {
            fireTurnFinished(turnResultFor(sid, frame.delta.state));
          }
        }
      }
      for (const sub of subscriptions) sub.push(frame);
    }
  }

  /** 帧流消费监督（R193）：单次异常不再静默吞掉——记日志、半秒后重建事件循环。
   *  客户端 events() 自己管重连；这里兜的是「消费方自己抛错把循环打死」这一类。 */
  /** 数据保险丝（interfaces #19，opencode invalidate 限量版）：服务端心跳只证明「字节在
   *  流」，不证明「数据在流」——半开连接 / 广播停摆时链接显示已连接、帧却永不再来，
   *  界面静默冻死（busy 卡转圈、子 tab 不再实时输出，刷新才好）。busy 会话超过
   *  FUSE_IDLE_MS 没有任何帧 → 主动重拉快照对账（store.resync：服务端领先/busy 翻转
   *  才应用——长工具静默期无帧是常态，不空转）。参数对齐 dsh 握手硬闸 15s 档。 */
  const FUSE_IDLE_MS = 15_000;
  const FUSE_TICK_MS = 5_000;
  const lastFrameAt = new Map<string, number>();
  let fuseTimer: ReturnType<typeof setInterval> | undefined;
  function startFuse(): void {
    fuseTimer = setInterval(() => {
      for (const id of store.busySessions()) {
        const last = lastFrameAt.get(id);
        if (last !== undefined && Date.now() - last <= FUSE_IDLE_MS) continue;
        void opts.client
          .snapshot(id)
          .then((snapshot) => {
            store.resync({ kind: "snapshot", sessionId: id, snapshot });
          })
          .catch(() => {});
      }
    }, FUSE_TICK_MS);
  }

  function startFrameConsumption(): void {
    frameAbort = new AbortController();
    const signal = frameAbort.signal;
    void (async (): Promise<void> => {
      while (!signal.aborted) {
        try {
          await consumeFrames(signal);
          return; // events() 自然结束（stop/dispose）——不重启
        } catch (err) {
          console.error("[henira] frame consumer crashed; restarting", err);
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    })().catch(() => {});
  }

  /** 主题落地：容器 data-theme + 第三方主题包 <link> 注入（官方 light/dark 无 link，D-059） */
  function applyTheme(): void {
    if (container === undefined) return;
    container.dataset.theme = theme;
    const url = themeUrls.get(theme);
    if (url === undefined) {
      themeLink?.remove();
      themeLink = undefined;
      return;
    }
    if (themeLink === undefined) {
      themeLink = document.createElement("link");
      themeLink.rel = "stylesheet";
      themeLink.dataset.heniraTheme = "true"; // 回落清理锚点（安全模式/官方主题移除用）
      document.head.append(themeLink);
    }
    themeLink.href = url;
  }

  /** D-059：安全模式回落官方默认——第三方主题/语言收起（官方 light/zh） */
  function enterSafeMode(): void {
    theme = "light";
    themeLink?.remove();
    themeLink = undefined;
    localeOverride = undefined;
    localeLang = "zh"; // 生效语言同步回落官方（语言页显示值跟手）
    t = makeT(undefined); // 取字工厂同步回落官方（残留第三方字典 = 安全模式漏字）
  }

  /**
   * 外观还原（①读侧）：官方主题直落／主题包按资产清单回查地址注入 <link>／磁盘 id 已不在场
   * （包卸载）回落官方默认；语言包 fetch 字典覆盖。boot 调一次（checkTouched=true——用户/
   * 嵌入方已显式选择则磁盘旧值不覆盖，竞态守卫）；安全模式退出重跑（checkTouched=false——
   * 进入时被强制官方，退出后从磁盘还原，不停留 light/zh 直到刷新，审查 P2）。
   * 旧服务器无 getSettings 静默跳过。
   */
  async function restoreAppearance(checkTouched: boolean): Promise<void> {
    if (safeMode || opts.client.getSettings === undefined) return;
    const s = await opts.client.getSettings();
    // 预览打开方式与外观无关：先读（别被 appearanceTouched 的早退挡掉）
    previewSettings = {
      file: previewMode(s.ui?.preview, "file"),
      image: previewMode(s.ui?.preview, "image"),
    };
    if (checkTouched && appearanceTouched) return;
    const assets =
      opts.client.listUiAssets !== undefined
        ? await opts.client.listUiAssets().catch(() => ({ locales: [], themes: [] }))
        : { locales: [], themes: [] };
    const wantedTheme = s.ui?.theme;
    if (wantedTheme !== undefined && wantedTheme !== theme) {
      const pack = assets.themes.find((x) => x.name === wantedTheme);
      if (pack !== undefined) {
        theme = wantedTheme;
        themeUrls.set(wantedTheme, pack.url);
      } else if (wantedTheme === "light" || wantedTheme === "dark") {
        theme = wantedTheme;
        themeLink?.remove(); // 官方主题无 link
        themeLink = undefined;
      } else {
        theme = "light"; // 磁盘 id 已不在场（主题包卸载）——回落官方默认
        themeLink?.remove();
        themeLink = undefined;
      }
      applyTheme();
      render();
    }
    const wantedLocale = s.ui?.locale;
    if (wantedLocale !== undefined && wantedLocale !== "zh" && localeOverride === undefined) {
      const pack = assets.locales.find((x) => x.lang === wantedLocale);
      if (pack !== undefined) {
        const dict = await fetch(pack.url)
          .then((r) => r.json() as Promise<Record<string, string>>)
          .catch(() => null);
        if (dict !== null && Object.keys(dict).length > 0) {
          localeOverride = dict;
          localeLang = wantedLocale; // 语言页显示值跟生效走（审查 P3-b）
          t = makeT(localeOverride); // 引用稳定纪律：语言包变化才换新
          render();
        }
      }
    }
  }

  /**
   * 激活会话——boot 还原与列表点选的唯一路径。曾分叉：boot 只摆"选中"不补拉快照，
   * 刷新/重启后 store 恒空、正文整片空白（活体 selftest8 抓到），而点击路径会补拉。
   * 两条路径合一即封闭这类"状态还原了、内容没了"的分叉回归。
   */
  function activateSession(id: string, cwd?: string): void {
    if (id === sessionId) return; // 重复点当前会话：无变更（boot 首帧 sessionId=null 不受影响）
    void flushUiState(); // 冲刷旧会话 pending（flush 捕获的是切换前的 id+doc，不会串写）
    sessionId = id;
    uiState = undefined; // 新会话文档未加载——件保持现状，到位后回填
    previewModal = null; // 弹窗目标属于旧会话行引用——切会话即收
    if (cwd !== undefined) {
      sessionCwd = cwd;
    } else {
      // cwd 就近回查（SessionList 只传 id；facade 的 getSession 带 cwd 供 listDir 等用）
      void opts.client
        .listSessions()
        .then((all) => {
          if (sessionId !== id) return; // 期间又切走
          sessionCwd = all.find((s) => s.id === id)?.cwd ?? "";
          render();
        })
        .catch(() => {});
    }
    // 全局"上次选中"（D-063）：重启/刷新还原的依据；boot 选定（含回落最新更新/新建）同样
    // 固化——不写则指针恒 null、回落随"最新更新"漂移（活体 selftest7 抓到）；旧服务器静默跳过
    if (opts.client.putUiState !== undefined) {
      void opts.client.putUiState({ lastSessionId: id }).catch(() => {});
    }
    // 磁盘历史会话（不在扇出范围）补拉快照——否则选中即空对话（SSE 快照帧只发在订会话）。
    // 刷新/重启后 store 恒空，boot 路径正踩这一支（selftest8：正文空白）
    if (!store.has(id)) {
      void opts.client
        .snapshot(id)
        .then((snapshot) => {
          if (sessionId !== id) return; // 期间又切走——丢弃过期快照
          store.applySnapshot({ kind: "snapshot", sessionId: id, snapshot });
          render();
        })
        .catch(() => {});
    }
    render();
    loadUiState(id);
  }

  function render(): void {
    if (root === undefined || container === undefined) return;
    applyTheme();
    const ctx: WebPartContext = {
      client: opts.client,
      sessionId,
      selectSession: (id) => {
        if (id === null) {
          // 列表受控选中恒有会话——null 属签名兜底：清选中不补拉
          void flushUiState();
          sessionId = null;
          uiState = undefined;
          previewModal = null;
          render();
          return;
        }
        activateSession(id); // 与 boot 还原同一路径（补拉快照/写指针/载文档都在里面）
      },
      t,
      theme,
      locale: localeLang,
      store,
      host: hostFacade,
      slots,
      chains: registry.chains,
      uiState,
      updateUiState,
      prefillRequest,
      layout: opts.layout ?? "full",
      safeMode,
      sessionCwd,
      linkState,
      onTheme: (next, cssUrl) => {
        appearanceTouched = true; // 显式选择——boot 还原不再覆盖（审查 P3-a）
        theme = next;
        if (cssUrl !== undefined) themeUrls.set(next, cssUrl);
        applyTheme();
        render(); // 主题变了要重渲 React 侧——漏了则设置弹窗显示值与实际主题脱节（R125）
      },
      onLocale: (dict, lang) => {
        appearanceTouched = true; // 同上（语言侧）
        localeOverride = dict !== undefined && Object.keys(dict).length > 0 ? dict : undefined;
        localeLang = lang ?? "zh"; // 生效语言跟手（审查 P3-b）
        t = makeT(localeOverride); // 引用稳定纪律：语言包变化才换新（行 memo 比较器比 ctx.t）
        render();
      },
      openSettings: (section) => {
        settingsSection = section ?? "theme";
        render();
      },
      closeSettings: () => {
        settingsSection = null;
        render();
      },
      settingsSection,
      notifyModelCatalogChanged: () => {
        modelCatalogVersion += 1; // 设置内写操作广播——消费方（composer 目录）重渲染即重拉
        render();
      },
      modelCatalogVersion,
      preview: {
        settings: previewSettings,
        open: openPreview,
        setMode: setPreviewMode,
        modal: previewModal,
        close: closePreview,
      },
    };
    // root 只挂 layout 槽的官方框架件（D-062 整页框架槽；顶替者经 replaceSlot("layout")
    // 占槽即整页重排——官方区域件声明随框架件消失，安全模式回落官方框架）
    const [framePart] = (slots.get("layout") ?? []) as WebPart[];
    root.render(framePart === undefined ? null : createElement(framePart, ctx));
    // D-110：当前零件 ctx 快照（renderMarkdown 构 mdOpts 用——围栏认领件经 props.ctx 拿
    // client/sessionId，动作回传走 ctx.client.prompt）。render() 每次重建即刷新引用。
    partCtx = ctx;
  }

  return {
    mount(el) {
      container = el;
      container.classList.add("henira-app");
      renderSlots();
      root = createRoot(el);
      render();
      startFrameConsumption();
      startFuse();
      linkUnsubscribe = opts.client.onLinkState?.((state) => {
        if (state === linkState) return;
        const reconnected = linkState === "reconnecting" && state === "connected";
        linkState = state;
        render();
        // 重连补拉当前会话（R193 活体抓的缺口）：服务端重连只推「在册会话」的快照帧；
        // 重启后当前会话可能不在册——不补拉会永久停在上次状态（busy 卡住/走秒不停）。
        // 与激活路径同一语义：GET snapshot → applySnapshot（服务端 repair 已收口开档回合）。
        const id = sessionId;
        if (reconnected && id !== null) {
          void opts.client
            .snapshot(id)
            .then((snapshot) => {
              if (sessionId !== id) return; // 期间又切走——丢弃过期快照
              store.applySnapshot({ kind: "snapshot", sessionId: id, snapshot });
              render();
            })
            .catch(() => {});
        }
      });
      // 初始选择（D-063 还原语义）：全局"上次选中"在列表则选它；否则最新更新（列表首）/建新。
      // 旧服务器无 getUiState 端点 → 回落原行为，不阻塞启动。承诺存外层 bootSelection：
      // 插件件可在选定完成前挂出并发起发送（插件装载与这三连 HTTP 竞速，CI 慢机实锤）——
      // sendPrompt 见 sessionId=null 先等它而非当场拒。boot 崩溃时承诺照旧结算，
      // sessionId 仍 null → sendPrompt 按原语义拒（真没会话可发）。
      bootSelection = (async () => {
        const bootUi: Promise<GlobalUiState> =
          opts.client.getUiState !== undefined
            ? opts.client.getUiState().catch(() => ({ lastSessionId: null }))
            : Promise.resolve({ lastSessionId: null });
        const [all, ui] = await Promise.all([opts.client.listSessions(), bootUi]);
        const restored =
          ui.lastSessionId !== null ? all.find((s) => s.id === ui.lastSessionId) : undefined;
        const picked = restored ?? (all.length === 0 ? await opts.client.createSession() : all[0]);
        // 与点击切换同一路径（activateSession）：补拉快照 + 写全局指针 + 载会话文档。
        // 曾在此直接赋 sessionId 分叉——刷新/重启后正文空白（活体 selftest8）
        activateSession(picked.id, picked.cwd);
      })().catch(() => {});
      // 启动还原外观（补全①：设置弹窗已写 ui.theme/ui.locale 落盘，改前启动不读——
      // 选深色刷新回落亮色）。语义全在 restoreAppearance（boot 带 touched 守卫——
      // 用户在还原窗口内已手选则磁盘旧值不覆盖，审查 P3-a）。
      void restoreAppearance(true).catch(() => {});
      // 关页前尽力冲刷草稿（D-063 写时机：防抖之外补冲刷；同源无 token 场景可靠，
      // 带 token 时 best-effort——防抖主通道通常已落盘）
      pageHideListener = (): void => {
        void flushUiState();
      };
      window.addEventListener("pagehide", pageHideListener);
      // 双击 Alt 切安全模式（判据④运行时入口；?ui=safe 由入口解析 opts.safeMode）
      let lastAlt = 0;
      keyListener = (e: KeyboardEvent): void => {
        if (e.key === "Alt" && !e.repeat) {
          const now = Date.now();
          if (now - lastAlt < 600) {
            safeMode = !safeMode;
            moduleDispose?.();
            moduleDispose = undefined;
            if (safeMode) enterSafeMode();
            else void restoreAppearance(false).catch(() => {}); // 双击 Alt 退出同样从磁盘还原（审查 P2——setSafeMode 同款）
            renderSlots();
            render();
            lastAlt = 0;
          } else {
            lastAlt = now;
          }
        }
      };
      window.addEventListener("keydown", keyListener);
    },
    async dispose() {
      frameAbort?.abort();
      if (fuseTimer !== undefined) clearInterval(fuseTimer);
      fuseTimer = undefined;
      linkUnsubscribe?.();
      linkUnsubscribe = undefined;
      if (keyListener !== undefined) window.removeEventListener("keydown", keyListener);
      if (pageHideListener !== undefined) window.removeEventListener("pagehide", pageHideListener);
      disposeThirdPartyUi();
      moduleDispose?.();
      root?.unmount();
      await opts.client.stop();
    },
    setTheme(next, cssUrl) {
      appearanceTouched = true; // 嵌入方显式选择——boot 还原不再覆盖（审查 P3-a）
      theme = next;
      if (cssUrl !== undefined) themeUrls.set(next, cssUrl);
      applyTheme();
    },
    setSafeMode(on) {
      safeMode = on;
      moduleDispose?.();
      moduleDispose = undefined;
      if (on) enterSafeMode();
      else void restoreAppearance(false).catch(() => {}); // 退出安全模式从磁盘还原（审查 P2——改前停留 light/zh 直到刷新）
      renderSlots();
      render();
    },
    // 插件宿主门面本体（第三方件经 hostFor 拿绑定副本；嵌入方/测试拿原件直达 sendPrompt
    // 等 API——boot 选定竞态的回归锁就从这面进）
    host: hostFacade,
  };
}
