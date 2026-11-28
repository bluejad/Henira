// 插件页（R177 拆分；R188 视觉收口）：页头 + 内置/可管理两段；行内去重复 id / 「官方」胶囊，
// 统一 switch；卸载 hover 浮现（仍带原生确认）。
// D-096：plugin-web 行内搜索源 / 抓取源下拉（自动 + 各源可用性标记）——源的「看见与选择」
// 从第一天就在界面上（配置面不是文件专属）。
import { type ReactNode, useEffect, useState } from "react";
import type { WebPartContext } from "../../types.js";
import { HeniraSelect } from "../dropdown.js";

// ── 插件页（批 C，plugins.md §6.4）：列表 / 状态 / 启停 / 确认 / 卸载 + 装载告警 ──
// 状态模型见 §5（enabled 只是选择；loaded/failed/awaiting-confirm 才是装载结果）。
// 官方五件只读展示（不给关、不给版本钉、不可卸载——§5 :222）；分段与卸载可见性按
// 服务端 source 判定（R188 审查 P2：外圈官方件曾被误分到「可管理」并给出必 404 的卸载）。

type PluginRow = Awaited<
  ReturnType<NonNullable<WebPartContext["client"]["listPlugins"]>>
>["plugins"][number];

/** 内核五件（不可停用；外圈官方件可停用但不可卸载）——这是内圈槽位事实，不随 source 变化 */
const CORE_PLUGIN_IDS = new Set([
  "plugin-session",
  "plugin-tools",
  "plugin-llm",
  "plugin-approval",
  "plugin-loop",
]);

/** 官方件判定：新服务器读 source；旧服务器按五件 + plugin-mcp 回落（兼容面） */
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
): { value: string; label: string; disabled?: boolean }[] {
  const configured = sources.configured[kind === "search" ? "searchProvider" : "fetchProvider"];
  const list = sources[kind];
  const options = [
    { value: "auto", label: ctx.t("settings.plugins.webSourceAuto") },
    ...list.map((p) => ({
      value: p.id,
      label: p.available ? p.id : `${p.id} · ${ctx.t("settings.plugins.webSourceMissing")}`,
      disabled: !p.available,
    })),
  ];
  // 配置值不在清单（未知 id / 旧服务）→ 补显示项，避免选中值显示为空
  if (configured !== null && !list.some((p) => p.id === configured)) {
    options.push({ value: configured, label: configured });
  }
  return options;
}

function WebSourceSelect(props: {
  kind: "search" | "fetch";
  sources: WebSources;
  ctx: WebPartContext;
  onError(message: string): void;
  onSaved(): void;
}): ReactNode {
  const { kind, sources, ctx } = props;
  const configured = sources.configured[kind === "search" ? "searchProvider" : "fetchProvider"];
  const value = configured ?? "auto";
  const setOption = (picked: string): void => {
    // options 整对象替换：两键一起构造，「自动」= 不写该键（服务端缺省逻辑接管）
    const next: Record<string, unknown> = {};
    const search = kind === "search" ? picked : (sources.configured.searchProvider ?? undefined);
    const fetch = kind === "fetch" ? picked : (sources.configured.fetchProvider ?? undefined);
    if (search !== undefined && search !== "auto") next.searchProvider = search;
    if (fetch !== undefined && fetch !== "auto") next.fetchProvider = fetch;
    const write = ctx.client.setPluginOptions;
    if (write === undefined) return;
    write("plugin-web", next)
      .then(() => props.onSaved())
      .catch((err: unknown) => props.onError(err instanceof Error ? err.message : String(err)));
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
      <HeniraSelect
        variant="input"
        ariaLabel={ctx.t(
          kind === "search"
            ? "settings.plugins.webSearchSource"
            : "settings.plugins.webFetchSource",
        )}
        value={value}
        options={webSourceOptions(kind, sources, ctx)}
        onChange={setOption}
      />
    </div>
  );
}

function PluginsPage(props: { ctx: WebPartContext }): ReactNode {
  const { ctx } = props;
  const [rows, setRows] = useState<PluginRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [webSources, setWebSources] = useState<WebSources | null>(null);
  const listPlugins = ctx.client.listPlugins;
  const canManage = listPlugins !== undefined;

  // 弹窗打开期间 2s 跟手（与宿主轮询同频：AI 改插件后本页也跟手；hooks 在 early return 前）
  useEffect(() => {
    const list = listPlugins;
    if (list === undefined) return;
    const device = { alive: true };
    const load = (): void => {
      void list()
        .then((snapshot) => {
          if (device.alive) setRows(snapshot.plugins);
        })
        .catch(() => {
          if (device.alive) setRows([]);
        });
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      device.alive = false;
      clearInterval(timer);
    };
  }, [listPlugins]);

  // web 源清单（D-096）：与插件列表同频跟手（凭据添加/移除改变可用性——模型管理页连 key 即变）
  useEffect(() => {
    const get = ctx.client.getWebSources;
    if (get === undefined) return;
    const device = { alive: true };
    const load = (): void => {
      void get()
        .then((snapshot) => {
          if (device.alive) setWebSources(snapshot);
        })
        .catch(() => {
          if (device.alive) setWebSources(null);
        });
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      device.alive = false;
      clearInterval(timer);
    };
  }, [ctx.client]);

  const act = async (id: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      if (listPlugins !== undefined) {
        try {
          const snapshot = await listPlugins();
          setRows(snapshot.plugins);
        } catch {
          // 刷新失败保留旧列表（操作本身已由错误分支提示）
        }
      }
    }
  };

  if (!canManage) {
    return <div className="henira-field-hint">{ctx.t("settings.plugins.unsupported")}</div>;
  }

  const renderRow = (row: PluginRow): ReactNode => {
    const officialCore = CORE_PLUGIN_IDS.has(row.id);
    // 外圈官方件（fs / shell / breaker / ask-user / mcp）：可停用，不给卸载
    const builtin = isOfficialRow(row);
    const stateKey = pluginStateKey(row.state);
    return (
      <div
        key={row.id}
        className="henira-plugin-row"
        data-plugin-id={row.id}
        data-state={row.state}
      >
        <div className="henira-plugin-main">
          <div className="henira-plugin-title">
            <strong>{row.name}</strong>
            {stateKey !== "loaded" ? (
              <span className="henira-plugin-badge" data-state={stateKey}>
                {ctx.t(`settings.plugins.state.${stateKey}`)}
              </span>
            ) : null}
          </div>
          <div className="henira-plugin-meta">
            <span>v{row.version}</span>
            {row.forms.map((form) => (
              <span key={form} className="henira-plugin-form">
                {form}
              </span>
            ))}
          </div>
          {row.reason !== undefined ? (
            <span className="henira-form-error">{row.reason}</span>
          ) : null}
          {row.id === "plugin-web" && webSources !== null ? (
            <div className="henira-plugin-web-sources">
              <WebSourceSelect
                kind="search"
                sources={webSources}
                ctx={ctx}
                onError={setError}
                onSaved={() => {
                  const get = ctx.client.getWebSources;
                  if (get !== undefined) {
                    void get()
                      .then(setWebSources)
                      .catch(() => {});
                  }
                }}
              />
              <WebSourceSelect
                kind="fetch"
                sources={webSources}
                ctx={ctx}
                onError={setError}
                onSaved={() => {
                  const get = ctx.client.getWebSources;
                  if (get !== undefined) {
                    void get()
                      .then(setWebSources)
                      .catch(() => {});
                  }
                }}
              />
              <span className="henira-field-hint">{ctx.t("settings.plugins.webSourceHint")}</span>
            </div>
          ) : null}
          {row.mcp !== undefined && row.mcp.length > 0 ? (
            <div className="henira-plugin-mcp">
              {row.mcp.map((server) => (
                <div key={server.name} className="henira-plugin-mcp-row" data-server={server.name}>
                  <code>{server.name}</code>
                  <span className="henira-field-hint">{server.target}</span>
                  <span
                    className="henira-plugin-badge"
                    data-state={server.confirmed ? "loaded" : "confirm"}
                  >
                    {ctx.t(
                      server.confirmed
                        ? "settings.plugins.mcpConfirmed"
                        : "settings.plugins.mcpAwaiting",
                    )}
                  </span>
                </div>
              ))}
              {!row.mcp.every((server) => server.confirmed) &&
              ctx.client.confirmPluginMcp !== undefined ? (
                <button
                  type="button"
                  className="henira-ghost"
                  disabled={busy === row.id}
                  onClick={() => {
                    const confirm = ctx.client.confirmPluginMcp;
                    if (confirm !== undefined) void act(row.id, () => confirm(row.id));
                  }}
                >
                  {ctx.t("settings.plugins.mcpConfirm")}
                </button>
              ) : null}
              <span className="henira-field-hint">{ctx.t("settings.plugins.mcpHint")}</span>
            </div>
          ) : null}
        </div>
        <div className="henira-plugin-actions">
          {row.state === "awaiting-confirm" && ctx.client.confirmPlugin !== undefined ? (
            <button
              type="button"
              className="henira-ghost"
              disabled={busy === row.id}
              onClick={() => {
                const confirm = ctx.client.confirmPlugin;
                if (confirm !== undefined) void act(row.id, () => confirm(row.id, row.version));
              }}
            >
              {ctx.t("settings.plugins.confirm")}
            </button>
          ) : null}
          {!officialCore ? (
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
          {!builtin && ctx.client.removePlugin !== undefined ? (
            <button
              type="button"
              className="henira-plugin-remove"
              disabled={busy === row.id}
              onClick={() => {
                const remove = ctx.client.removePlugin;
                if (
                  remove !== undefined &&
                  window.confirm(ctx.t("settings.plugins.removeConfirm"))
                ) {
                  void act(row.id, () => remove(row.id));
                }
              }}
            >
              {ctx.t("settings.plugins.remove")}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const builtinRows = (rows ?? []).filter(isOfficialRow);
  const managedRows = (rows ?? []).filter((row) => !isOfficialRow(row));

  return (
    <div className="henira-settings-page henira-plugins-page">
      <header className="henira-settings-page-head">
        <h2>{ctx.t("settings.plugins.pageTitle")}</h2>
        <p>{ctx.t("settings.plugins.pageHint")}</p>
        {rows !== null ? (
          <div className="henira-plugin-summary">
            <span>
              {ctx.t("settings.plugins.installed")} {rows.length}
            </span>
            <span>
              {ctx.t("settings.plugins.builtin")} {builtinRows.length}
            </span>
          </div>
        ) : null}
      </header>
      {error !== null ? <div className="henira-form-error">{error}</div> : null}
      {rows === null ? <div className="henira-field-hint">{ctx.t("dirs.loading")}</div> : null}
      {rows !== null && rows.length === 0 ? (
        <div className="henira-field-empty">{ctx.t("settings.plugins.empty")}</div>
      ) : null}
      {builtinRows.length > 0 ? (
        <section className="henira-plugin-section">
          <div className="henira-plugin-section-head">
            {ctx.t("settings.plugins.builtinSection")}
            <span className="henira-plugin-section-count">{builtinRows.length}</span>
          </div>
          {builtinRows.map(renderRow)}
        </section>
      ) : null}
      {managedRows.length > 0 ? (
        <section className="henira-plugin-section">
          <div className="henira-plugin-section-head">
            {ctx.t("settings.plugins.managedSection")}
            <span className="henira-plugin-section-count">{managedRows.length}</span>
          </div>
          {managedRows.map(renderRow)}
        </section>
      ) : null}
    </div>
  );
}

export { PluginsPage };
