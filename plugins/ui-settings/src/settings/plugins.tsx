// 插件页（R177 拆分；R188 视觉收口）：页头 + 三组（D-112 批 4：壳核心灰锁 / 官方功能件 /
// 用户安装件）；行内去重复 id / 「官方」胶囊，统一 switch；卸载 hover 浮现（系统内确认
// 弹窗——ConfirmDialog，不用浏览器原生 confirm）。
// D-096：plugin-web 行内搜索源 / 抓取源下拉——只列真实源（「自动」非真实模式，R218 退场），
// 显示值走 resolved 解析面；缺 key 项灰样式可点，点击展开行内填 key 表单（putCredential）。

import type { PluginDataUsage, WebPartContext } from "@henira/ui-foundation";
import { ConfirmDialog, HeniraSelect, slotPart } from "@henira/ui-foundation";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

// ── 插件页（批 C，plugins.md §6.4）：列表 / 状态 / 启停 / 卸载 / 数据区 + 装载告警 ──
// （2026-12-02 补数据区展示/删除，D-029；D-112 版本下拉退役为只读；批 4 放行确认口全部
// 收对话放行卡——设置页只读展示状态）
// 状态模型见 §5（enabled 只是选择；loaded/failed/awaiting-confirm 才是装载结果）。
// 三组分组（D-112 批 4）：壳核心 = locked 行（内圈 6 + 界面件 9，灰锁只读）；官方功能件 =
// 其余 source official（外圈 21，可停用可卸载可更新）；用户安装件 = 其余（来源小标）。

type PluginRow = Awaited<
  ReturnType<NonNullable<WebPartContext["client"]["listPlugins"]>>
>["plugins"][number];

/** 危险动作的确认目标：卸载 / 删除数据（界面内 ConfirmDialog；原 window.confirm 退场） */
type PluginConfirmTarget =
  | { kind: "remove"; id: string; usage?: PluginDataUsage; deleteData: boolean }
  | { kind: "deleteData"; id: string; usage: PluginDataUsage };

/** 壳核心回落集（旧服务器无 locked 字段）：内圈 6 按 id 回落；界面件 9 行只有新服务器
 *  才发（发即带 locked），回落面收不到即整组缺席——零误判面 */
const CORE_PLUGIN_IDS = new Set([
  "plugin-session",
  "plugin-tools",
  "plugin-llm",
  "plugin-approval",
  "plugin-loop",
  "plugin-manager",
]);

/** 壳核心判定（D-112 批 4 三组分组判定源）：新服务器 locked 随行走；旧服务器按内圈 id 回落 */
function isCoreRow(row: PluginRow): boolean {
  return row.locked === true || CORE_PLUGIN_IDS.has(row.id);
}

/** 官方件判定：新服务器读 source；旧服务器按内核件 + plugin-mcp 回落（兼容面） */
function isOfficialRow(row: PluginRow): boolean {
  if (row.source !== undefined) return row.source === "official";
  return CORE_PLUGIN_IDS.has(row.id) || row.id === "plugin-mcp";
}

function pluginStateKey(state: PluginRow["state"]): "loaded" | "disabled" | "failed" | "confirm" {
  if (state === "loaded") return "loaded";
  if (state === "failed") return "failed";
  if (state === "awaiting-confirm") return "confirm";
  return "disabled";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 数据区占用文案（D-029：文件数 + 字节数；达扫描上限时明示数字是下界） */
function formatPluginData(usage: PluginDataUsage, t: (key: string) => string): string {
  const base = `${usage.files} ${t("settings.plugins.dataFiles")} · ${formatBytes(usage.bytes)}`;
  return usage.truncated === true ? `${base}${t("settings.plugins.dataTruncated")}` : base;
}

/** 语言标记 → 人话名（2026-12-23 详情页语言段）：Intl.DisplayNames 内建翻译，零格式——
 *  zh-Hant → 繁體中文；翻译不出（坏 tag / 老引擎）回落标记本身 */
function localeDisplayName(lang: string): string {
  try {
    return new Intl.DisplayNames(["zh"], { type: "language" }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

/** 更新报告 → 徽章表 + 失败计数（D-112 批 4；进页首查与手动重查共用的纯数据装配——
 *  effect 不碰组件闭包与 ctx，文案翻译在渲染层做） */
function updateReportToState(
  report: Awaited<ReturnType<NonNullable<WebPartContext["client"]["listPluginUpdates"]>>>,
): {
  map: Record<string, { latest: string; updateAvailable: boolean }>;
  failCount: number | null;
} {
  const map: Record<string, { latest: string; updateAvailable: boolean }> = {};
  for (const item of report.updates) {
    map[item.id] = { latest: item.latest, updateAvailable: item.updateAvailable };
  }
  return { map, failCount: report.failures.length > 0 ? report.failures.length : null };
}

/** 安装/更新回执 → 人话通知（详情页单件更新钮用；表单分支自带 addPack* 措辞不同源）：
 *  awaiting-confirm 说真话指路对话放行卡——D-111 起设置页无确认口 */
function receiptNotice(
  receipt: { application: string; version?: string; reason?: string },
  ctx: WebPartContext,
): { kind: "ok" | "warn" | "error"; text: string } {
  if (receipt.application === "failed") {
    return {
      kind: "error",
      text: `${ctx.t("settings.plugins.updateFailed")}${receipt.reason !== undefined ? `：${receipt.reason}` : ""}`,
    };
  }
  if (receipt.application === "awaiting-confirm") {
    return { kind: "warn", text: ctx.t("settings.plugins.updateConfirm") };
  }
  if (receipt.application === "already-installed") {
    return { kind: "warn", text: ctx.t("settings.plugins.updateAlready") };
  }
  return {
    kind: "ok",
    text: `${ctx.t("settings.plugins.updateOk")}${receipt.version !== undefined ? ` v${receipt.version}` : ""}`,
  };
}

// ── web 源设置（D-096）：搜索源 / 抓取源下拉（plugin-web 行内）────────────
// 数据 = GET /api/web/sources（已配置值 + provider 清单与可用性）；写 = options
// 整对象替换（新会话生效）。「自动」= 不写该键（缺省逻辑：唯一可用者，歧义报错）。

type WebSources = NonNullable<
  Awaited<ReturnType<NonNullable<WebPartContext["client"]["getWebSources"]>>>
>;

function webSourceOptions(
  kind: "search" | "fetch",
  sources: WebSources,
  ctx: WebPartContext,
): { value: string; label: string; action?: boolean }[] {
  const configured = sources.configured[kind === "search" ? "searchProvider" : "fetchProvider"];
  const list = sources[kind];
  // 只列真实源（R218 语义修订：「自动」不是一种真实模式，从选项退场）；
  // 缺 key 项 = action 项——灰样式可点，点击打开填 key 表单（不是选中）
  const options = list.map((p) => ({
    value: p.id,
    label: p.available ? p.id : `${p.id} · ${ctx.t("settings.plugins.webSourceMissing")}`,
    action: !p.available,
  }));
  // 配置值不在清单（未知 id / 旧服务）→ 补显示项，避免选中值显示为空
  if (configured !== null && !list.some((p) => p.id === configured)) {
    options.push({ value: configured, label: configured, action: false });
  }
  return options;
}

function WebSourceSelect(props: {
  kind: "search" | "fetch";
  sources: WebSources;
  ctx: WebPartContext;
  onError(message: string): void;
  onSaved(): void;
  onFillKey(sourceId: string): void;
}): ReactNode {
  const { kind, sources, ctx } = props;
  const Select = slotPart(ctx, "ui.select", HeniraSelect);
  const key = kind === "search" ? "searchProvider" : "fetchProvider";
  const configured = sources.configured[key];
  const availableCount = sources[kind].filter((p) => p.available).length;
  // 显示值：已配置 → 它；没配 → resolved（服务端 sole-available 解析）；两者皆无 → 占位
  //（零可用 = 引导配 key；两家用哪家得用户拍板 = 引导选择——显示占位而非假选项）
  const value = configured ?? sources.resolved[key] ?? (availableCount === 0 ? "none" : "unset");
  const valueLabel =
    configured ??
    sources.resolved[key] ??
    (availableCount === 0
      ? ctx.t("settings.plugins.webSourceNone")
      : ctx.t("settings.plugins.webSourceUnset"));
  const setOption = (picked: string): void => {
    // options 整对象替换：两键一起构造；另一类没配置过就保持缺省（不写键）
    const next: Record<string, unknown> = {};
    const search = kind === "search" ? picked : (sources.configured.searchProvider ?? undefined);
    const fetch = kind === "fetch" ? picked : (sources.configured.fetchProvider ?? undefined);
    if (search !== undefined) next.searchProvider = search;
    if (fetch !== undefined) next.fetchProvider = fetch;
    const write = ctx.client.setPluginOptions;
    if (write === undefined) return;
    write("plugin-web", next)
      .then(() => props.onSaved())
      .catch((err: unknown) => props.onError(err instanceof Error ? err.message : String(err)));
  };
  const pick = (picked: string): void => {
    const item = sources[kind].find((p) => p.id === picked);
    if (item !== undefined && !item.available) {
      props.onFillKey(picked); // 缺 key 项：打开填 key 表单，不选中
      return;
    }
    setOption(picked);
  };
  return (
    // div 非 label：HeniraSelect 是自制弹层（无原生控件可关联），a11y 名由 ariaLabel 承担
    <div className="henira-field">
      <span className="henira-field-label">
        {ctx.t(
          kind === "search"
            ? "settings.plugins.webSearchSource"
            : "settings.plugins.webFetchSource",
        )}
      </span>
      <Select
        variant="input"
        ariaLabel={ctx.t(
          kind === "search"
            ? "settings.plugins.webSearchSource"
            : "settings.plugins.webFetchSource",
        )}
        value={value}
        valueLabel={valueLabel}
        options={webSourceOptions(kind, sources, ctx)}
        onChange={pick}
      />
    </div>
  );
}

// ── 行内填 key 表单（D-096 续）：点缺 key 项展开——写 credentials.json（putCredential
// 现成通道，0600 无回读面），保存即 refetch 让灰项当场变白 ──
function WebKeyForm(props: {
  sourceId: string;
  ctx: WebPartContext;
  onError(message: string): void;
  onClose(): void;
  onSaved(): void;
}): ReactNode {
  const { sourceId, ctx } = props;
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const write = ctx.client.putCredential;
  const submit = (): void => {
    const trimmed = key.trim();
    if (write === undefined || trimmed === "" || busy) return;
    setBusy(true);
    write(sourceId, trimmed)
      .then(() => {
        props.onSaved();
        props.onClose();
      })
      .catch((err: unknown) => props.onError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="henira-web-key-form" data-source={sourceId}>
      <div className="henira-web-key-form-head">
        <strong>{sourceId}</strong>
        <span className="henira-field-hint">{ctx.t("settings.plugins.webKeyFormTitle")}</span>
      </div>
      <input
        type="password"
        className="henira-input"
        aria-label={`${sourceId} ${ctx.t("settings.plugins.webKeyFormTitle")}`}
        placeholder={ctx.t("settings.plugins.webKeyPlaceholder")}
        value={key}
        disabled={busy}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
        }}
      />
      <div className="henira-web-key-form-actions">
        <button
          type="button"
          className="henira-ghost"
          disabled={busy || key.trim() === ""}
          onClick={submit}
        >
          {ctx.t("settings.plugins.webKeySave")}
        </button>
        <button type="button" className="henira-ghost" disabled={busy} onClick={props.onClose}>
          {ctx.t("settings.plugins.webKeyCancel")}
        </button>
      </div>
      <span className="henira-field-hint">{ctx.t("settings.plugins.webKeyHintStorage")}</span>
      {sourceId === "deepseek" ? (
        <span className="henira-field-hint">{ctx.t("settings.plugins.webKeyHintShared")}</span>
      ) : null}
      {sourceId === "tavily" ? (
        <span className="henira-field-hint">
          {ctx.t("settings.plugins.webKeySignupTavily")}{" "}
          <a href="https://app.tavily.com" target="_blank" rel="noreferrer">
            app.tavily.com
          </a>
        </span>
      ) : null}
    </div>
  );
}

function PluginsPage(props: { ctx: WebPartContext }): ReactNode {
  const { ctx } = props;
  // D-109 零件槽：卸载/删数据确认弹窗走槽上解析（第三方 replaceSlot 顶替、卸载回落
  // 官方默认件；选择件 ui.select 的解析在 WebSourceSelect 组件内部——版本切换下拉
  // 已随 D-112 批 1 退役，组件级解析随之零消费删除，2026-12-31 审查批）
  const Confirm = slotPart(ctx, "ui.confirm-dialog", ConfirmDialog);
  const [rows, setRows] = useState<PluginRow[] | null>(null);
  // 装配告警（2026-12-21）：坏包跳过/撞官方/装载失败——此前只进 serve 日志，管理面看不见
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 行内填 key 表单展开中的源 id（null = 收起；D-096 续：点缺 key 项打开）
  const [keyFormFor, setKeyFormFor] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<PluginConfirmTarget | null>(null);
  // 两级下转（2026-12-22）：列表一行一包，点行进详情页，← 返回——包内明细（钩子原文/MCP/
  // 覆盖/数据区/网络源/卸载）全部住详情页，列表只留身份与开关（用户拍板「布局按当前代码，
  // 加描述，该下沉的下沉」）
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 钩子命令全文展开态（键 = event:index；换选中即清——详情页局部视图不跨包残留）
  const [hookOpen, setHookOpen] = useState<Record<string, boolean>>({});
  // MCP JSON 配置展开态（键 = 服务名；行语法同钩子行——单行名收起、点行出原文）
  const [mcpOpen, setMcpOpen] = useState<Record<string, boolean>>({});
  // 数据区占用（D-029）：按 managed 行 id 缓存——2s 列表轮询不重拉占用
  const [dataUsage, setDataUsage] = useState<Record<string, PluginDataUsage>>({});
  // 添加插件（M7 ⑤ / D-105；D-112 批 2 表单收 npm 包名——原本地目录表单退役）——
  // 行内表单，回执 application 分支显示；列表 2s 轮询自动跟手，成功后无需手动刷
  const [installOpen, setInstallOpen] = useState(false);
  const [installSource, setInstallSource] = useState("");
  const [installBusy, setInstallBusy] = useState(false);
  const [installNotice, setInstallNotice] = useState<{
    kind: "ok" | "warn" | "error";
    text: string;
  } | null>(null);
  // engines 版本门失败的豁免入口（D-112 批 1 挂账 UI 兑现）：在场 = 表单下方出豁免钮
  const [waiveOffer, setWaiveOffer] = useState<{ id: string } | null>(null);
  // 更新检查（D-112 批 4）：官方功能件行内「可更新」徽章数据源——id → latest/有无更新
  const [updateRows, setUpdateRows] = useState<
    Record<string, { latest: string; updateAvailable: boolean }>
  >({});
  const [updatesBusy, setUpdatesBusy] = useState(false);
  // 单件查询失败计数（registry 不可达等——徽章缺席不说假话，失败点名；文案渲染层翻译，
  // effect 里不碰 ctx）
  const [updatesFailCount, setUpdatesFailCount] = useState<number | null>(null);
  // 恢复默认的段级回执（官方功能件组段头下方一行）
  const [groupNotice, setGroupNotice] = useState<{
    kind: "ok" | "warn" | "error";
    text: string;
  } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  // 详情页单件更新回执（换选中即清）
  const [updateNotice, setUpdateNotice] = useState<{
    kind: "ok" | "warn" | "error";
    text: string;
  } | null>(null);
  // 清单拉取失败（D-112 审查批 P3：失败路不再置空 rows 说「还没有已装插件」假话——
  // 错误行点名；布尔态存这儿，文案渲染层翻译，effect 不碰 ctx）
  const [listError, setListError] = useState(false);
  const listPlugins = ctx.client.listPlugins;
  const canManage = listPlugins !== undefined;

  // 插件清单「装载一次 + 信号驱动重载」（R176 同纪律，取代 2s 轮询）：服务端在全部
  // 管理动作（装 / 卸 / 启停 / 换版 / 选项）成功处发 `plugins.changed` 全局帧——REST 与
  // 会话内 plugin_manager 工具两条路径同汇；AI 改插件后本页跟手。去抖合并连发帧（恢复
  // 默认逐件装回），单飞（在飞只标脏、落定恰补一枪），失败保旧 rows 出错误行不自动
  // 重试（下个信号再来）。hooks 在 early return 前。
  const listInFlightRef = useRef(false);
  const listDirtyRef = useRef(false);
  const mountedRef = useRef(false);
  const listTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 单飞落定后的补枪入口（侧栏 session-list 同款 refreshRef 形状：loadList 与去抖调度
  // 互调，用 ref 打破声明环）
  const scheduleListReloadRef = useRef<() => void>(() => {});
  const loadList = useCallback((): void => {
    if (listPlugins === undefined) return;
    if (listInFlightRef.current) {
      listDirtyRef.current = true;
      return;
    }
    listInFlightRef.current = true;
    void listPlugins()
      .then((snapshot) => {
        if (!mountedRef.current) return;
        setRows(snapshot.plugins);
        setWarnings(snapshot.warnings ?? []);
        setListError(false);
      })
      .catch(() => {
        // 失败不清 rows（三组永不为空——核心行恒在；置空 = 「还没有已装插件」假话）：
        // 出错误行，rows 保持旧值，下次重载成功即自愈
        if (mountedRef.current) setListError(true);
      })
      .finally(() => {
        listInFlightRef.current = false;
        if (listDirtyRef.current) {
          listDirtyRef.current = false;
          scheduleListReloadRef.current();
        }
      });
  }, [listPlugins]);
  const scheduleListReload = useCallback((): void => {
    if (listTimerRef.current !== undefined) return;
    listTimerRef.current = setTimeout(() => {
      listTimerRef.current = undefined;
      loadList();
    }, 250);
  }, [loadList]);
  scheduleListReloadRef.current = scheduleListReload;

  useEffect(() => {
    mountedRef.current = true;
    // 先订阅再首载：装载窗口内的变化不丢
    const off = ctx.host.subscribe({}, (frame) => {
      if (frame.kind === "plugins.changed") scheduleListReload();
    });
    loadList();
    return () => {
      mountedRef.current = false;
      off();
      if (listTimerRef.current !== undefined) {
        clearTimeout(listTimerRef.current);
        listTimerRef.current = undefined;
      }
    };
  }, [loadList, scheduleListReload, ctx.host]);

  // web 源清单（D-096）：进页拉一次；可用性只随凭据 / 搜索源选项变，而本页内每条写路都在
  // 写完那刻定点重拉（WebSourceSelect 选源、WebKeyForm 保存都走 onSaved）；模型页填的 key
  // 切回本页即重挂重拉。不轮询。重连补齐不归这里管——宿主重连时向订阅者补发 plugins.changed
  const [webSources, setWebSources] = useState<WebSources | null>(null);
  const getWebSources = ctx.client.getWebSources;
  const loadWebSources = useCallback((): void => {
    if (getWebSources === undefined) return;
    void getWebSources()
      .then((snapshot) => {
        if (mountedRef.current) setWebSources(snapshot);
      })
      .catch(() => {
        if (mountedRef.current) setWebSources(null);
      });
  }, [getWebSources]);
  useEffect(() => {
    loadWebSources();
  }, [loadWebSources]);

  // 数据区占用（D-029）：只在 managed 行集合变化时拉一次——2s 列表轮询不重拉（占用统计要
  // 遍历目录，别跟轮询同频）；删除数据后由 deleteData 单独刷新该行
  const managedIdsSignature = (rows ?? [])
    .filter((row) => !isOfficialRow(row))
    .map((row) => row.id)
    .sort()
    .join(",");
  const getPluginData = ctx.client.getPluginData;
  useEffect(() => {
    if (getPluginData === undefined || managedIdsSignature === "") return;
    const ids = managedIdsSignature.split(",");
    const device = { alive: true };
    void Promise.all(ids.map(async (id) => [id, await getPluginData(id)] as const))
      .then((entries) => {
        if (device.alive) setDataUsage(Object.fromEntries(entries));
      })
      .catch(() => {});
    return () => {
      device.alive = false;
    };
  }, [managedIdsSignature, getPluginData]);

  // 下钻守卫：选中包被卸载（行消失）→ 回列表；换选中清钩子展开态
  useEffect(() => {
    if (selectedId !== null && rows !== null && !rows.some((row) => row.id === selectedId)) {
      setSelectedId(null);
    }
  }, [rows, selectedId]);
  useEffect(() => {
    // 换选中清钩子/MCP 展开态——selectedId 须在 body 被引用（biome 依赖闸：纯触发器 dep 不认）
    if (selectedId === null) return;
    setHookOpen({});
    setMcpOpen({});
    setUpdateNotice(null);
  }, [selectedId]);

  // 更新检查（D-112 批 4）：进页查一次（服务端 TTL 缓存兜底，多窗口/轮询共享一次批查）；
  // 徽章异步补齐不挡列表。装配走模块级纯函数（effect 不碰组件闭包与 ctx——biome 依赖闸）
  const listPluginUpdates = ctx.client.listPluginUpdates;
  useEffect(() => {
    if (listPluginUpdates === undefined) return;
    const device = { alive: true };
    void listPluginUpdates()
      .then((report) => {
        if (!device.alive) return;
        const { map, failCount } = updateReportToState(report);
        setUpdateRows(map);
        setUpdatesFailCount(failCount);
      })
      .catch(() => {});
    return () => {
      device.alive = false;
    };
  }, [listPluginUpdates]);

  const act = async (id: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // 不在这里直拉清单：成功路服务端发 plugins.changed 帧（去抖重载，与宿主共享同一次
      // 信号）；失败路图没变，rows 本就正确，原因由 error 行点名
      setBusy(null);
    }
  };

  // 数据区显式删除（D-029）：二次确认由 ConfirmDialog 承接（文案带占用）；卸载默认保留数据
  const deleteData = (id: string): void => {
    const remove = ctx.client.deletePluginData;
    if (remove === undefined) return;
    void act(id, async () => {
      await remove(id);
      const get = ctx.client.getPluginData;
      if (get !== undefined) {
        const next = await get(id);
        setDataUsage((prev) => ({ ...prev, [id]: next }));
      }
    });
  };

  const confirmTargetAction = (): void => {
    const target = confirmTarget;
    if (target === null) return;
    setConfirmTarget(null);
    if (target.kind === "remove") {
      const remove = ctx.client.removePlugin;
      if (remove === undefined) return;
      const wipe = target.deleteData ? ctx.client.deletePluginData : undefined;
      // 显式勾选才删数据区（plugins.md §6.4）：先清数据再删包——清数据失败则包还在，可重试
      void act(target.id, async () => {
        if (wipe !== undefined) await wipe(target.id);
        await remove(target.id);
      });
    } else {
      deleteData(target.id);
    }
  };

  // 卸载弹窗的数据区占用：dataUsage 还没拉到时先补拉一次（决定是否显示「同时删除数据区」勾选）
  const openRemoveConfirm = (id: string): void => {
    const show = (usage: PluginDataUsage | undefined): void => {
      setConfirmTarget({ kind: "remove", id, usage, deleteData: false });
    };
    const known = dataUsage[id];
    if (known !== undefined) {
      show(known);
      return;
    }
    const get = ctx.client.getPluginData;
    if (get === undefined) {
      show(undefined);
      return;
    }
    void get(id)
      .then((usage) => {
        setDataUsage((prev) => ({ ...prev, [id]: usage }));
        show(usage);
      })
      .catch(() => show(undefined));
  };

  // 更新检查报告 → 徽章表 + 失败计数（进页首查与手动重查共用；翻译在渲染层）
  const applyUpdateReport = (
    report: Awaited<ReturnType<NonNullable<WebPartContext["client"]["listPluginUpdates"]>>>,
  ): void => {
    const { map, failCount } = updateReportToState(report);
    setUpdateRows(map);
    setUpdatesFailCount(failCount);
  };

  // 「检查更新」（D-112 批 4）：refresh 穿透服务端 TTL 缓存强制重查
  const runCheckUpdates = (): void => {
    const check = ctx.client.listPluginUpdates;
    if (check === undefined || updatesBusy) return;
    setUpdatesBusy(true);
    setGroupNotice(null);
    check({ refresh: true })
      .then(applyUpdateReport)
      .catch((err: unknown) =>
        setGroupNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        }),
      )
      .finally(() => setUpdatesBusy(false));
  };

  // 恢复默认（D-112 决定 4）：外圈缺件 npm 装回——在盘不动（尊重已装版本），无破坏面免卡
  const runRestoreDefaults = (): void => {
    const restore = ctx.client.restoreDefaultPlugins;
    if (restore === undefined || restoreBusy) return;
    setRestoreBusy(true);
    setGroupNotice(null);
    restore()
      .then((r) => {
        const parts = [
          `${ctx.t("settings.plugins.restoreOk")} ${r.installed.length}`,
          `${ctx.t("settings.plugins.restoreSkip")} ${r.skipped.length}`,
        ];
        if (r.failed.length > 0) {
          parts.push(
            `${ctx.t("settings.plugins.restoreFail")} ${r.failed.map((f) => f.id).join(", ")}`,
          );
        }
        setGroupNotice({ kind: r.failed.length > 0 ? "warn" : "ok", text: parts.join(" · ") });
        // 清单不在这里直拉：装回的每件都走安装口 → 每件发 plugins.changed 帧（去抖合并
        // 成一次重载）；全 skipped / 全 failed 时图没变，rows 本就正确
      })
      .catch((err: unknown) =>
        setGroupNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        }),
      )
      .finally(() => setRestoreBusy(false));
  };

  // 单件更新（D-112 批 4 更新流）：手点免卡——npm 换装落新删旧一盘一份；engine 件新版本
  // 落 awaiting-confirm（confirmedVersion 失配），收据说真话指路对话放行卡
  const runUpdate = (row: PluginRow): void => {
    const install = ctx.client.installPluginFromNpm;
    if (install === undefined) return;
    setUpdateNotice(null);
    void act(row.id, async () => {
      const receipt = await install(`@henira/${row.id}`);
      setUpdateNotice(receiptNotice(receipt, ctx));
    });
  };

  // 添加插件提交（M7 ⑤ / D-112 批 2 表单收 npm 包名）——onSubmit 与豁免重试共用
  const submitInstall = (): void => {
    const install = ctx.client.installPluginFromNpm;
    const source = installSource.trim();
    if (install === undefined || source === "" || installBusy) return;
    setInstallBusy(true);
    setInstallNotice(null);
    setWaiveOffer(null);
    install(source)
      .then((receipt) => {
        if (receipt.application === "failed") {
          setInstallNotice({
            kind: "error",
            text: `${ctx.t("settings.plugins.addPackFailed")}${receipt.reason !== undefined ? `：${receipt.reason}` : ""}`,
          });
          // engines 版本门失败（failureCode 静态码分支，不解析人话串）：出豁免入口——
          // 用户主动豁免该 id 后原表单重试（AI 撞门照旧报用户，门不退）
          if (
            receipt.failureCode === "incompatible-version" &&
            receipt.id !== undefined &&
            ctx.client.setEngineWaiver !== undefined
          ) {
            setWaiveOffer({ id: receipt.id });
          }
          return;
        }
        const target =
          receipt.id !== undefined
            ? `${receipt.id}${receipt.version !== undefined ? `@${receipt.version}` : ""}`
            : "";
        setInstallNotice({
          kind:
            receipt.application === "awaiting-confirm"
              ? "warn"
              : receipt.application === "already-installed"
                ? "warn"
                : "ok",
          text:
            receipt.application === "awaiting-confirm"
              ? ctx.t("settings.plugins.addPackConfirm")
              : receipt.application === "already-installed"
                ? ctx.t("settings.plugins.addPackAlready")
                : `${ctx.t("settings.plugins.addPackOk")}${target !== "" ? ` ${target}` : ""}`,
        });
        setInstallSource("");
      })
      .catch((err: unknown) => {
        setInstallNotice({
          kind: "error",
          text: `${ctx.t("settings.plugins.addPackFailed")}：${err instanceof Error ? err.message : String(err)}`,
        });
      })
      .finally(() => setInstallBusy(false));
  };

  // 豁免并重试（D-112 批 4）：写 settings.engineWaiver 后原表单重提——豁免是持久决定
  const waiveAndRetry = (): void => {
    const waive = ctx.client.setEngineWaiver;
    if (waive === undefined || waiveOffer === null || installBusy) return;
    waive(waiveOffer.id, true)
      .then(() => {
        setWaiveOffer(null);
        submitInstall();
      })
      .catch((err: unknown) =>
        setInstallNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        }),
      );
  };

  if (!canManage) {
    return <div className="henira-field-hint">{ctx.t("settings.plugins.unsupported")}</div>;
  }

  /** 一级行内容摘要（2026-12-22 下沉后的行内账）：按段计数，空段不出词——扫一眼知道
   *  「这包里有什么」，细节进详情页 */
  const rowCounts = (row: PluginRow): string => {
    const parts: string[] = [];
    const push = (n: number, key: string): void => {
      if (n > 0) parts.push(`${n} ${ctx.t(key)}`);
    };
    push(row.skills?.length ?? 0, "settings.plugins.countSkills");
    push(row.commands?.length ?? 0, "settings.plugins.countCommands");
    push(row.hooks?.length ?? 0, "settings.plugins.countHooks");
    push(row.mcp?.length ?? 0, "settings.plugins.countMcp");
    push(
      row.ui !== undefined ? Math.max(row.ui.slots?.length ?? 0, 1) : 0,
      "settings.plugins.countUi",
    );
    push(row.tools?.length ?? 0, "settings.plugins.countTools");
    push(row.services?.length ?? 0, "settings.plugins.countServices");
    push(row.patches?.length ?? 0, "settings.plugins.countPatches");
    return parts.join(" · ");
  };

  /** 详情页分段壳（标题 + 计数 + 段头动作位；复用列表段头样式——同系统同语言） */
  const detailSection = (
    label: string,
    count: number,
    body: ReactNode,
    actions?: ReactNode,
  ): ReactNode => (
    <section className="henira-plugin-detail-section">
      <div className="henira-plugin-section-head">
        {label}
        <span className="henira-plugin-section-count">{count}</span>
        {actions !== undefined ? (
          <span className="henira-plugin-section-actions">{actions}</span>
        ) : null}
      </div>
      {body}
    </section>
  );

  /** MCP 区亮 JSON 原文（2026-12-23 详情页改版）：键=服务名，字段按声明
   *  （stdio = command+args，remote = url）；旧服务器只投影 target 时回落单字段形状 */
  const mcpJsonText = (
    servers: Array<{
      name: string;
      target: string;
      command?: string;
      args?: string[];
      url?: string;
    }>,
  ): string =>
    JSON.stringify(
      Object.fromEntries(
        servers.map((server) => [
          server.name,
          server.command !== undefined
            ? { type: "stdio", command: server.command, args: server.args ?? [] }
            : server.url !== undefined
              ? { type: "http", url: server.url }
              : { command: server.target },
        ]),
      ),
      null,
      2,
    );

  const renderRow = (row: PluginRow): ReactNode => {
    const core = isCoreRow(row);
    const official = isOfficialRow(row);
    const stateKey = pluginStateKey(row.state);
    const summary = rowCounts(row);
    const update = updateRows[row.id];
    return (
      <div
        key={row.id}
        className={`henira-plugin-row is-drillable${core ? " is-locked" : ""}`}
        data-plugin-id={row.id}
        data-state={row.state}
      >
        <div className="henira-plugin-main">
          <div className="henira-plugin-title">
            <strong>{row.name}</strong>
            {/* 壳核心锁章（D-112 批 4：灰锁只读——不可停用/卸载，一眼与可动件分开） */}
            {core ? (
              <span className="henira-plugin-badge" data-state="core">
                {ctx.t("settings.plugins.coreBadge")}
              </span>
            ) : null}
            {stateKey !== "loaded" ? (
              <span className="henira-plugin-badge" data-state={stateKey}>
                {ctx.t(`settings.plugins.state.${stateKey}`)}
              </span>
            ) : null}
            {/* 行级覆盖「被覆盖」徽章（M8 / D-106 判据②：官方件侧来源可见——明细进详情页） */}
            {(row.overridden?.length ?? 0) > 0 ? (
              <span className="henira-plugin-badge" data-state="confirm">
                {ctx.t("settings.plugins.overriddenBadge")}
              </span>
            ) : null}
            {/* 单件更新徽章（D-112 批 4：官方功能件组——盘上版本落后 npm latest 时在场） */}
            {official && !core && update?.updateAvailable === true ? (
              <span className="henira-plugin-badge" data-state="confirm">
                {`${ctx.t("settings.plugins.updateBadge")} ${update.latest}`}
              </span>
            ) : null}
          </div>
          <div className="henira-plugin-meta">
            {/* 版本只读展示（D-112：版本钉退役——换版本 = 卸载重装一 id 一份，
                旧形状存量的多版本下拉随之退役） */}
            <span>v{row.version}</span>
            {/* 来源小标（D-112 批 4 用户安装件组）：npm 章 = npm 通道，ai 章 = AI 创建，
                无章 = 手工放目录 */}
            {!core && !official ? (
              <span className="henira-plugin-origin">
                {row.origin === "npm"
                  ? ctx.t("settings.plugins.originNpm")
                  : row.origin === "ai"
                    ? ctx.t("settings.plugins.originAi")
                    : ctx.t("settings.plugins.originLocal")}
              </span>
            ) : null}
            {row.forms.map((form) => (
              <span key={form} className="henira-plugin-form">
                {form}
              </span>
            ))}
            {summary !== "" ? <span className="henira-plugin-counts">{summary}</span> : null}
          </div>
          {/* 描述（2026-12-22 用户令：列表加一句「这是啥插件」；空清单缺省不占行） */}
          {row.description !== undefined && row.description.trim() !== "" ? (
            <div className="henira-plugin-desc">{row.description}</div>
          ) : null}
          {row.reason !== undefined ? (
            <span className="henira-form-error">{row.reason}</span>
          ) : null}
        </div>
        <div className="henira-plugin-actions">
          {!core ? (
            <button
              type="button"
              role="switch"
              aria-checked={row.enabled}
              aria-label={row.id}
              title={ctx.t("settings.plugins.enabled")}
              className={`henira-switch${row.enabled ? " is-on" : ""}`}
              disabled={busy === row.id || ctx.client.setPluginEnabled === undefined}
              onClick={() => {
                const setEnabled = ctx.client.setPluginEnabled;
                if (setEnabled !== undefined) {
                  void act(row.id, () => setEnabled(row.id, !row.enabled));
                }
              }}
            >
              <span className="henira-switch-knob" />
            </button>
          ) : null}
        </div>
        {/* 下钻通道（2026-12-23 用户拍板去可视箭头：行尾只留开关，可点提示交给 hover
            底色+手型光标）。钮隐形零尺寸且必须保持未定位——::after hit-area 锚到行
            （最近定位祖先）拉满整行，指针点行任意空白处即下钻；真元素始终是这枚钮——
            键盘/读屏走它（Tab 聚焦→行亮圈，回车下钻）。不可提层：f2839e0 实证钮一被
            提层 ::after 改锚钮自己，整行命中缩回箭头一圈（plugins.e2e 回归锁在场） */}
        <button
          type="button"
          className="henira-plugin-drill"
          aria-label={`${row.name} ${ctx.t("settings.plugins.rowDetail")}`}
          title={ctx.t("settings.plugins.rowDetail")}
          onClick={() => setSelectedId(row.id)}
        />
      </div>
    );
  };

  /** 详情页（二级，2026-12-22）：段序 = 技能 → 命令 → 钩子 → MCP → 界面件 → 引擎（工具/
   *  服务两小节）→ 覆盖 → 网络源（plugin-web）→ 数据区 → 告警；没有的段整段不出现——
   *  分段即包的真实目录结构（用户拍板口径），页头 = 身份 + 开关 + 卸载 */
  const renderDetail = (row: PluginRow): ReactNode => {
    const core = isCoreRow(row);
    const builtin = isOfficialRow(row);
    const stateKey = pluginStateKey(row.state);
    const data = builtin ? undefined : dataUsage[row.id];
    const hooks = row.hooks ?? [];
    const mcp = row.mcp ?? [];
    const patches = row.patches ?? [];
    const overridden = row.overridden ?? [];
    // 确认态是整包一批（一条指纹罩全包声明）——段头一颗钮就是在场状态（2026-12-23 改版）
    const hooksPending = hooks.some((hook) => !hook.confirmed);
    const mcpPending = mcp.some((server) => !server.confirmed);
    const packWarnings = row.warnings ?? [];
    const isWebRow = row.id === "plugin-web";
    return (
      <div className="henira-plugin-detail" data-plugin-detail={row.id}>
        <button
          type="button"
          className="henira-ghost henira-plugin-back"
          onClick={() => setSelectedId(null)}
        >
          {`← ${ctx.t("settings.plugins.detailBack")}`}
        </button>
        <header className="henira-plugin-detail-head">
          <div className="henira-plugin-detail-id">
            <h3>{row.name}</h3>
            <span className="henira-plugin-meta">
              <span>v{row.version}</span>
              {row.forms.map((form) => (
                <span key={form} className="henira-plugin-form">
                  {form}
                </span>
              ))}
            </span>
            {stateKey !== "loaded" ? (
              <span className="henira-plugin-badge" data-state={stateKey}>
                {ctx.t(`settings.plugins.state.${stateKey}`)}
              </span>
            ) : null}
          </div>
          <div className="henira-plugin-actions">
            {!core ? (
              <button
                type="button"
                role="switch"
                aria-checked={row.enabled}
                aria-label={row.id}
                title={ctx.t("settings.plugins.enabled")}
                className={`henira-switch${row.enabled ? " is-on" : ""}`}
                disabled={busy === row.id || ctx.client.setPluginEnabled === undefined}
                onClick={() => {
                  const setEnabled = ctx.client.setPluginEnabled;
                  if (setEnabled !== undefined) {
                    void act(row.id, () => setEnabled(row.id, !row.enabled));
                  }
                }}
              >
                <span className="henira-switch-knob" />
              </button>
            ) : null}
            {/* 单件更新（D-112 批 4 更新流）：官方功能件盘上件可见——dev 内置可达行无盘上
                目录（versionDir 缺席），更新是 git/pnpm 的事不出此钮 */}
            {core === false && builtin && row.versionDir !== undefined ? (
              <button
                type="button"
                className="henira-ghost henira-plugin-update"
                disabled={busy === row.id}
                onClick={() => runUpdate(row)}
              >
                {ctx.t("settings.plugins.updateBtn")}
              </button>
            ) : null}
            {/* 卸载（D-112 审查批 P1 修复：外圈官方件可卸可装回——门控从 !builtin 收窄到
                !core，官方外圈与用户件同待遇；壳核心组仍无钮，服务端 403 双保险。dev 内置
                可达行无盘上目录（versionDir 缺席）无可删目录不出钮——与更新钮同判；managed
                行与旧服务器行（source 缺省）恒显钮，兼容面不回归 */}
            {!core &&
            (row.source !== "official" || row.versionDir !== undefined) &&
            ctx.client.removePlugin !== undefined ? (
              <button
                type="button"
                className="henira-plugin-remove is-static"
                disabled={busy === row.id}
                onClick={() => {
                  if (ctx.client.removePlugin !== undefined) {
                    openRemoveConfirm(row.id);
                  }
                }}
              >
                {ctx.t("settings.plugins.remove")}
              </button>
            ) : null}
          </div>
        </header>
        {row.description !== undefined && row.description.trim() !== "" ? (
          <p className="henira-plugin-detail-desc">{row.description}</p>
        ) : null}
        {row.reason !== undefined ? <span className="henira-form-error">{row.reason}</span> : null}
        {updateNotice !== null ? (
          <div
            className={updateNotice.kind === "error" ? "henira-form-error" : "henira-field-hint"}
            role="status"
          >
            {updateNotice.text}
          </div>
        ) : null}
        {(row.skills?.length ?? 0) > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionSkills"),
              row.skills?.length ?? 0,
              (row.skills ?? []).map((skill) => (
                // 行语法（2026-12-23 用户拍板）：第一行标题、第二行描述（堆叠两行，ZCode 同构）；
                // 无详情不可点——技能行不装交互形
                <div
                  key={skill.name}
                  className="henira-plugin-item henira-plugin-item-stacked"
                  data-skill={skill.name}
                >
                  <code>{skill.name}</code>
                  <span className="henira-plugin-item-desc">{skill.description}</span>
                </div>
              )),
            )
          : null}
        {(row.commands?.length ?? 0) > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionCommands"),
              row.commands?.length ?? 0,
              (row.commands ?? []).map((command) => (
                <div
                  key={command.name}
                  className="henira-plugin-item henira-plugin-item-stacked"
                  data-command={command.name}
                >
                  <code>/{command.name}</code>
                  <span className="henira-plugin-item-desc">{command.description}</span>
                </div>
              )),
            )
          : null}
        {hooks.length > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionHooks"),
              hooks.length,
              <>
                {/* 待确认警示行（2026-12-23 改版：人话一句，随确认消失——已确认段回归纯目录） */}
                {hooksPending ? (
                  <p className="henira-plugin-confirm-note">
                    {ctx.t("settings.plugins.hooksNotice")}
                  </p>
                ) : null}
                {hooks.map((hook, index) => {
                  // 键预计算（钩子清单只读不重排——event 可重复，event+index 唯一且稳定）
                  const rowKey = `${hook.event}:${index}`;
                  const open = hookOpen[rowKey] === true;
                  const toggle = () => setHookOpen((prev) => ({ ...prev, [rowKey]: !open }));
                  return (
                    // 点标题行展开命令原文（2026-12-23 用户拍板：开关只住标题行——点展开的
                    // 命令块不收拢、文本可选取；键盘/读屏走 role=button+Enter/Space）
                    <Fragment key={rowKey}>
                      <div className="henira-plugin-item">
                        {/* biome-ignore lint/a11y/useSemanticElements: 标题行=开关（div+role+
                            button+键盘为 WAI-ARIA 允许形态，tool-group 组头同款豁免）——展开体
                            （pre 命令块）不合 button 内容模型，故开关收窄在标题行本身 */}
                        <div
                          className="henira-plugin-item-head henira-plugin-click-row"
                          data-event={hook.event}
                          role="button"
                          tabIndex={0}
                          aria-expanded={open}
                          onClick={toggle}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ") return;
                            event.preventDefault();
                            toggle();
                          }}
                        >
                          <code>{hook.event}</code>
                          {hook.matcher !== undefined ? (
                            <span className="henira-plugin-item-desc">{`/${hook.matcher}/`}</span>
                          ) : null}
                        </div>
                        {/* 行语法第二行 = statusMessage（包作者一句人话；未写 = 单行不硬凑） */}
                        {hook.statusMessage !== undefined ? (
                          <span className="henira-plugin-item-desc henira-plugin-item-line">
                            {hook.statusMessage}
                          </span>
                        ) : null}
                        {open ? (
                          <pre className="henira-plugin-item-command">{hook.command}</pre>
                        ) : null}
                      </div>
                    </Fragment>
                  );
                })}
              </>,
            )
          : null}
        {mcp.length > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionMcp"),
              mcp.length,
              <>
                {/* 待确认警示行（同钩子段：随确认消失） */}
                {mcpPending ? (
                  <p className="henira-plugin-confirm-note">
                    {ctx.t("settings.plugins.mcpNotice")}
                  </p>
                ) : null}
                {/* 行语法（2026-12-23 用户拍板）：一行服务名收起、点标题行展开 JSON 配置原文
                    （每服务独立展开；description 为格式可选键——写了显第二行，没写单行不硬凑；
                    点展开的 JSON 块不收拢） */}
                {mcp.map((server) => {
                  const open = mcpOpen[server.name] === true;
                  const toggle = () => setMcpOpen((prev) => ({ ...prev, [server.name]: !open }));
                  return (
                    <Fragment key={server.name}>
                      <div className="henira-plugin-item">
                        {/* biome-ignore lint/a11y/useSemanticElements: 标题行=开关（div+role+
                            button+键盘为 WAI-ARIA 允许形态，钩子行同款豁免）——展开体（pre JSON
                            原文块）不合 button 内容模型，故开关收窄在标题行本身 */}
                        <div
                          className="henira-plugin-item-head henira-plugin-click-row"
                          data-server={server.name}
                          role="button"
                          tabIndex={0}
                          aria-expanded={open}
                          onClick={toggle}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ") return;
                            event.preventDefault();
                            toggle();
                          }}
                        >
                          <code>{server.name}</code>
                        </div>
                        {server.description !== undefined ? (
                          <span className="henira-plugin-item-desc henira-plugin-item-line">
                            {server.description}
                          </span>
                        ) : null}
                        {open ? (
                          <pre className="henira-plugin-item-command">{mcpJsonText([server])}</pre>
                        ) : null}
                      </div>
                    </Fragment>
                  );
                })}
              </>,
            )
          : null}
        {row.ui !== undefined
          ? detailSection(
              ctx.t("settings.plugins.sectionUi"),
              Math.max(row.ui.slots?.length ?? 0, 1),
              <>
                {row.ui.slots !== undefined && row.ui.slots.length > 0 ? (
                  row.ui.slots.map((slot) => {
                    // 行语法（2026-12-23 终形）：第一行 = 人话名（单槽用整包 ui.title，多槽
                    // 用槽位键），第二行 = 包作者 description——槽位键是开发面地址不上行
                    const titled =
                      row.ui?.title !== undefined && (row.ui?.slots?.length ?? 0) === 1;
                    return (
                      <div
                        key={slot.name}
                        className={`henira-plugin-item${slot.description !== undefined ? " henira-plugin-item-stacked" : ""}`}
                        data-slot={slot.name}
                      >
                        <span>{titled ? row.ui?.title : <code>{slot.name}</code>}</span>
                        {slot.description !== undefined ? (
                          <span className="henira-plugin-item-desc">{slot.description}</span>
                        ) : null}
                      </div>
                    );
                  })
                ) : (
                  <div className="henira-plugin-item">
                    <code>{row.ui.entry}</code>
                  </div>
                )}
              </>,
            )
          : null}
        {(row.themes?.length ?? 0) > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionThemes"),
              row.themes?.length ?? 0,
              (row.themes ?? []).map((theme) => (
                <div
                  key={theme.name}
                  className={`henira-plugin-item${theme.description !== undefined ? " henira-plugin-item-stacked" : ""}`}
                  data-theme-name={theme.name}
                >
                  <code>{theme.name}</code>
                  {theme.description !== undefined ? (
                    <span className="henira-plugin-item-desc">{theme.description}</span>
                  ) : null}
                </div>
              )),
            )
          : null}
        {(row.locales?.length ?? 0) > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionLocales"),
              row.locales?.length ?? 0,
              (row.locales ?? []).map((lang) => (
                <div
                  key={lang}
                  className="henira-plugin-item henira-plugin-item-stacked"
                  data-lang={lang}
                >
                  <span>{localeDisplayName(lang)}</span>
                  <span className="henira-plugin-item-desc henira-plugin-item-mono">{lang}</span>
                </div>
              )),
            )
          : null}
        {(row.sections ?? []).map((section) => (
          // 词表外目录声明段（2026-12-23 用户裁：文件名对用户零意义=纯展示）：
          // 一眼=标题+描述即全部，无详情不可点；声明=展示权非执行权
          <div
            key={section.dir}
            className="henira-plugin-item henira-plugin-item-stacked"
            data-section-dir={section.dir}
          >
            <div className="henira-plugin-item-head">
              <span>{section.title}</span>
            </div>
            {section.description !== undefined ? (
              <span className="henira-plugin-item-desc henira-plugin-item-line">
                {section.description}
              </span>
            ) : null}
          </div>
        ))}
        {(row.tools?.length ?? 0) > 0 || (row.services?.length ?? 0) > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionEngine"),
              (row.tools?.length ?? 0) + (row.services?.length ?? 0),
              <>
                {(row.tools?.length ?? 0) > 0 ? (
                  <div className="henira-plugin-subgroup">
                    <span className="henira-plugin-subgroup-label">
                      {ctx.t("settings.plugins.engineTools")}
                    </span>
                    {(row.tools ?? []).map((tool) => (
                      // 行语法（2026-12-23 用户拍板）：名/描述两行（描述=定义里给模型的那段，
                      // 投影链 inventory→快照带上）；无描述单行不硬凑。旧服务器 string[] 兼容
                      <div
                        key={tool.name}
                        className="henira-plugin-item henira-plugin-item-stacked"
                        data-tool={tool.name}
                      >
                        <code>{tool.name}</code>
                        {tool.description !== undefined ? (
                          <span className="henira-plugin-item-desc">{tool.description}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                {(row.services?.length ?? 0) > 0 ? (
                  <div className="henira-plugin-subgroup">
                    <span className="henira-plugin-subgroup-label">
                      {ctx.t("settings.plugins.engineServices")}
                    </span>
                    {(row.services ?? []).map((slot) => (
                      <div key={slot} className="henira-plugin-item" data-service={slot}>
                        <code>{slot}</code>
                        <span className="henira-plugin-item-desc">
                          {ctx.t(
                            builtin
                              ? "settings.plugins.engineSlotProvides"
                              : "settings.plugins.engineSlotReplaces",
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>,
            )
          : null}
        {patches.length > 0 || overridden.length > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionPatches"),
              patches.length + overridden.length,
              <>
                {/* 补丁包侧声明与状态（键预计算——kind+name 唯一且稳定）；确认卡盖谁清单
                    即本区原文，无独立放行钮（引擎确认卡门已罩）。旧整包替换声明方行已随
                    D-112 批 3 替换机器退役——换官方件 = 卸旧装新，无「我替换了谁」行 */}
                {patches.map((patch) => {
                  const rowKey = `${patch.kind}:${patch.name}`;
                  const badge =
                    patch.status === "applied"
                      ? "loaded"
                      : patch.status === "pending"
                        ? "confirm"
                        : "failed";
                  const kindLabel =
                    patch.kind === "tool"
                      ? ctx.t("settings.plugins.patchTool")
                      : patch.kind === "event"
                        ? ctx.t("settings.plugins.patchEvent")
                        : ctx.t("settings.plugins.patchService");
                  return (
                    <div key={rowKey} className="henira-plugin-item" data-patch={patch.name}>
                      <div className="henira-plugin-item-head">
                        <code>{kindLabel}</code>
                        <span>{patch.name}</span>
                        {patch.core === true ? (
                          <span className="henira-plugin-badge" data-state="failed">
                            {ctx.t("settings.plugins.patchCore")}
                          </span>
                        ) : null}
                        <span className="henira-plugin-item-fill" />
                        <span className="henira-plugin-badge" data-state={badge}>
                          {ctx.t(`settings.plugins.patch_${patch.status}`)}
                        </span>
                      </div>
                      {patch.reason !== undefined ? (
                        <span className="henira-plugin-item-desc">{patch.reason}</span>
                      ) : null}
                    </div>
                  );
                })}
                {/* 被覆盖明细（判据②原文口径：来源 + 版本；版本取同清单内补丁包行） */}
                {overridden.map((item) => {
                  const version = (rows ?? []).find((p) => p.id === item.byId)?.version;
                  return (
                    <div
                      key={`${item.kind}:${item.name}`}
                      className="henira-plugin-item"
                      data-overridden={item.name}
                    >
                      <code>{item.name}</code>
                      <span className="henira-plugin-item-desc">
                        {`${ctx.t("settings.plugins.overriddenItem")} ${item.byId}${
                          version !== undefined ? `@v${version}` : ""
                        } · ${
                          item.kind === "tool"
                            ? ctx.t("settings.plugins.patchTool")
                            : item.kind === "event"
                              ? ctx.t("settings.plugins.patchEvent")
                              : ctx.t("settings.plugins.patchService")
                        }`}
                      </span>
                    </div>
                  );
                })}
                <span className="henira-field-hint">{ctx.t("settings.plugins.patchesHint")}</span>
              </>,
            )
          : null}
        {isWebRow && webSources !== null
          ? detailSection(
              ctx.t("settings.plugins.webSourcesSection"),
              2,
              <div className="henira-plugin-web-sources">
                <WebSourceSelect
                  kind="search"
                  sources={webSources}
                  ctx={ctx}
                  onError={setError}
                  onSaved={loadWebSources}
                  onFillKey={setKeyFormFor}
                />
                <WebSourceSelect
                  kind="fetch"
                  sources={webSources}
                  ctx={ctx}
                  onError={setError}
                  onSaved={loadWebSources}
                  onFillKey={setKeyFormFor}
                />
                {keyFormFor !== null ? (
                  <WebKeyForm
                    sourceId={keyFormFor}
                    ctx={ctx}
                    onError={setError}
                    onClose={() => setKeyFormFor(null)}
                    onSaved={loadWebSources}
                  />
                ) : null}
                <span className="henira-field-hint">{ctx.t("settings.plugins.webSourceHint")}</span>
              </div>,
            )
          : null}
        {data?.exists === true
          ? detailSection(
              ctx.t("settings.plugins.sectionData"),
              data.files,
              <div className="henira-plugin-data" data-plugin-data={row.id}>
                <span className="henira-plugin-data-usage">{formatPluginData(data, ctx.t)}</span>
              </div>,
              // 删除数据=段头动作位（2026-12-23 用户拍板：与确认执行/确认连接同位）
              ctx.client.deletePluginData !== undefined ? (
                <button
                  type="button"
                  className="henira-plugin-data-remove"
                  disabled={busy === row.id}
                  onClick={() => {
                    setConfirmTarget({ kind: "deleteData", id: row.id, usage: data });
                  }}
                >
                  {ctx.t("settings.plugins.dataDelete")}
                </button>
              ) : null,
            )
          : null}
        {packWarnings.length > 0
          ? detailSection(
              ctx.t("settings.plugins.sectionWarnings"),
              packWarnings.length,
              packWarnings.map((line) => (
                <div key={line} className="henira-plugin-warnings-line">
                  {line}
                </div>
              )),
            )
          : null}
      </div>
    );
  };

  // 三组分组（D-112 批 4）：壳核心（灰锁只读）/ 官方功能件（可停用可卸载可更新）/
  // 用户安装件（来源小标）——判定源 = locked + source，客户端不持 id 集
  const coreRows = (rows ?? []).filter(isCoreRow);
  const officialOuterRows = (rows ?? []).filter((row) => !isCoreRow(row) && isOfficialRow(row));
  const managedRows = (rows ?? []).filter((row) => !isCoreRow(row) && !isOfficialRow(row));

  // 两级下转（2026-12-22）：选中即详情页接管本页；返回 / 包被卸载回落列表
  const selected =
    selectedId !== null ? (rows ?? []).find((row) => row.id === selectedId) : undefined;
  return (
    <div className="henira-settings-page henira-plugins-page">
      {/* 两支常驻不卸载（2026-12-23 用户拍板）：hidden 切显示——列表滚动位置天然保留，
          下钻/返回不再丢位置；滚动各归各（共享容器会被详情矮内容钳回顶，两支各自
          overflow）；detail pane 按 selectedId 记 key，换包重挂=滚动归零不跨包继承 */}
      <div className="henira-plugin-list-pane" hidden={selected !== undefined}>
        <header className="henira-settings-page-head">
          <h2>{ctx.t("settings.plugins.pageTitle")}</h2>
          <p>{ctx.t("settings.plugins.pageHint")}</p>
          {/* 页头动作行（2026-12-22 按钮修形）：添加插件 = 主钮（安装口两消费者之一，M7 ⑤ /
            D-105；另一消费者 = 会话内 plugin_manager 工具，同一安装实现；收本地目录 → 拷贝装
            非引用），创建插件 = 次钮（skills.md §5 批 2 入口——不是安装器，prefill 引导交给
            AI，发送由用户点，D-092 口径；点击关设置弹窗回输入框） */}
          <div className="henira-plugins-head-actions">
            <button
              type="button"
              className="henira-plugins-create"
              title={ctx.t("settings.plugins.createPluginHint")}
              onClick={() => {
                ctx.host.prefill({ text: ctx.t("settings.plugins.createPluginDraft") });
                ctx.closeSettings?.();
              }}
            >
              {ctx.t("settings.plugins.createPlugin")}
            </button>
            <button
              type="button"
              className="henira-plugins-create henira-primary"
              title={ctx.t("settings.plugins.addPackHint")}
              onClick={() => {
                setInstallOpen((open) => !open);
                setInstallNotice(null);
              }}
            >
              {ctx.t("settings.plugins.addPack")}
            </button>
          </div>
          {rows !== null ? (
            <div className="henira-plugin-summary">
              <span>
                {ctx.t("settings.plugins.installed")} {rows.length}
              </span>
              <span>
                {ctx.t("settings.plugins.builtin")} {coreRows.length + officialOuterRows.length}
              </span>
            </div>
          ) : null}
        </header>
        {installOpen ? (
          <form
            className="henira-plugins-install"
            onSubmit={(event) => {
              event.preventDefault();
              // D-112 批 2：表单收 npm 包名（@henira/* 或第三方名；原本地目录表单退役）；
              // GitHub 拉取批扩收 git 地址（github: 简写 / GitHub 网页链接）——同框同通道
              // 透传；提交逻辑抽 submitInstall——豁免入口重试共用同一条路
              submitInstall();
            }}
          >
            <input
              className="henira-input henira-plugins-install-input"
              type="text"
              value={installSource}
              placeholder={ctx.t("settings.plugins.addPackPlaceholder")}
              disabled={installBusy}
              onChange={(event) => setInstallSource(event.target.value)}
            />
            <button
              type="submit"
              className="henira-ghost"
              disabled={installBusy || installSource.trim() === ""}
            >
              {installBusy
                ? ctx.t("settings.plugins.addPackBusy")
                : ctx.t("settings.plugins.addPackGo")}
            </button>
            <button
              type="button"
              className="henira-ghost"
              disabled={installBusy}
              onClick={() => {
                setInstallOpen(false);
                setInstallNotice(null);
              }}
            >
              {ctx.t("settings.plugins.addPackCancel")}
            </button>
          </form>
        ) : null}
        {installNotice !== null ? (
          <div
            className={installNotice.kind === "error" ? "henira-form-error" : "henira-field-hint"}
            role="status"
          >
            {installNotice.text}
          </div>
        ) : null}
        {waiveOffer !== null ? (
          <div className="henira-plugins-waive">
            <button
              type="button"
              className="henira-ghost"
              disabled={installBusy}
              onClick={waiveAndRetry}
            >
              {ctx.t("settings.plugins.waiveBtn")}
            </button>
            <span className="henira-field-hint">{ctx.t("settings.plugins.waiveHint")}</span>
          </div>
        ) : null}
        {error !== null ? <div className="henira-form-error">{error}</div> : null}
        {warnings.length > 0 ? (
          <div className="henira-plugin-warnings" role="status">
            <div className="henira-plugin-warnings-title">
              {ctx.t("settings.plugins.warningsTitle")}
            </div>
            {warnings.map((line) => (
              <div key={line} className="henira-plugin-warnings-line">
                {line}
              </div>
            ))}
          </div>
        ) : null}
        {rows === null && !listError ? (
          <div className="henira-field-hint">{ctx.t("dirs.loading")}</div>
        ) : null}
        {listError ? (
          <div className="henira-form-error" role="status">
            {ctx.t("settings.plugins.loadFailed")}
          </div>
        ) : null}
        {coreRows.length > 0 ? (
          <section className="henira-plugin-section" data-plugin-group="core">
            <div className="henira-plugin-section-head">
              {ctx.t("settings.plugins.coreSection")}
              <span className="henira-plugin-section-count">{coreRows.length}</span>
            </div>
            {coreRows.map(renderRow)}
          </section>
        ) : null}
        {officialOuterRows.length > 0 ? (
          <section className="henira-plugin-section" data-plugin-group="official">
            <div className="henira-plugin-section-head">
              {ctx.t("settings.plugins.officialSection")}
              <span className="henira-plugin-section-count">{officialOuterRows.length}</span>
              <span className="henira-plugin-section-actions">
                {ctx.client.listPluginUpdates !== undefined ? (
                  <button
                    type="button"
                    className="henira-ghost"
                    disabled={updatesBusy}
                    onClick={runCheckUpdates}
                  >
                    {updatesBusy
                      ? ctx.t("settings.plugins.checkingUpdates")
                      : ctx.t("settings.plugins.checkUpdates")}
                  </button>
                ) : null}
                {ctx.client.restoreDefaultPlugins !== undefined ? (
                  <button
                    type="button"
                    className="henira-ghost"
                    disabled={restoreBusy}
                    onClick={runRestoreDefaults}
                  >
                    {ctx.t("settings.plugins.restoreDefaults")}
                  </button>
                ) : null}
              </span>
            </div>
            {updatesFailCount !== null ? (
              <div className="henira-field-hint">
                {`${ctx.t("settings.plugins.updatesFailPrefix")}${updatesFailCount}`}
              </div>
            ) : null}
            {groupNotice !== null ? (
              <div
                className={groupNotice.kind === "error" ? "henira-form-error" : "henira-field-hint"}
                role="status"
              >
                {groupNotice.text}
              </div>
            ) : null}
            {officialOuterRows.map(renderRow)}
          </section>
        ) : null}
        {managedRows.length > 0 ? (
          <section className="henira-plugin-section" data-plugin-group="managed">
            <div className="henira-plugin-section-head">
              {ctx.t("settings.plugins.managedSection")}
              <span className="henira-plugin-section-count">{managedRows.length}</span>
            </div>
            {managedRows.map(renderRow)}
          </section>
        ) : null}
      </div>
      <div
        className="henira-plugin-detail-pane"
        hidden={selected === undefined}
        key={selectedId ?? "back"}
      >
        {selected !== undefined ? renderDetail(selected) : null}
      </div>
      {confirmTarget !== null ? (
        <Confirm
          ctx={ctx}
          title={ctx.t(
            confirmTarget.kind === "remove"
              ? "settings.plugins.removeTitle"
              : "settings.plugins.dataDeleteTitle",
          )}
          message={
            confirmTarget.kind === "remove" ? (
              <>
                {ctx.t("settings.plugins.removeConfirm")}
                {confirmTarget.usage?.exists === true ? (
                  <label className="henira-confirm-option">
                    <input
                      type="checkbox"
                      checked={confirmTarget.deleteData}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setConfirmTarget((prev) =>
                          prev !== null && prev.kind === "remove"
                            ? { ...prev, deleteData: checked }
                            : prev,
                        );
                      }}
                    />
                    <span>
                      {ctx.t("settings.plugins.removeDeleteData")}
                      <span className="henira-confirm-option-hint">
                        {ctx.t("settings.plugins.dataLabel")}：
                        {formatPluginData(confirmTarget.usage, ctx.t)} ·{" "}
                        {ctx.t("settings.plugins.removeKeepDataHint")}
                      </span>
                    </span>
                  </label>
                ) : confirmTarget.usage !== undefined && confirmTarget.usage.exists === false ? (
                  <div className="henira-field-hint">{ctx.t("settings.plugins.removeNoData")}</div>
                ) : null}
              </>
            ) : (
              <>
                {ctx.t("settings.plugins.dataDeleteConfirm")}
                <br />
                <span className="henira-field-hint">
                  {ctx.t("settings.plugins.dataLabel")}：
                  {formatPluginData(confirmTarget.usage, ctx.t)}
                </span>
              </>
            )
          }
          confirmLabel={ctx.t(
            confirmTarget.kind === "remove"
              ? "settings.plugins.remove"
              : "settings.plugins.dataDelete",
          )}
          onCancel={() => setConfirmTarget(null)}
          onConfirm={confirmTargetAction}
        />
      ) : null}
    </div>
  );
}

export { PluginsPage };
