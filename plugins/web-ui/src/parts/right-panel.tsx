// 官方默认件（槽 sidebar.right，D-062）：右栏 tab 框架——⌄ 已开面板清单在最左 + tab 条 +
// ＋ 新建 + ⤢ 最大化/还原 + 收起（R194：收起后不渲染窄轨，重开入口在中列 header）。
// tab 总账 = ui-state.json rightPanel{open,active,tabs}（D-063 留位本批接线；按会话各记各的，
// 只存引用，＋ 建空白面板展位 kind:"blank"——内容随插件接入）。`sidebar.right.tab` 追加位的
// 注册件各成一 tab（官方 tab 与插件 tab 并存，D-062），标签暂取件名；顶替 sidebar.right 本体
// = 整条右栏替换（D-043 区域替换语义）。⤢ 最大化 = 覆盖视口的瞬态视图，不落盘。

import { type ReactNode, useRef, useState } from "react";
import type { WebPart, WebPartContext } from "../types.js";
import { SubagentSessionView, SubagentsPanelView } from "./conversation/subagent.js";
import { useDismiss } from "./dropdown.js";
import {
  ArrowsInGlyph,
  ArrowsOutGlyph,
  CaretDownGlyph,
  FileGlyph,
  ImageGlyph,
  PlusGlyph,
  SidebarGlyph,
  XGlyph,
} from "./icons.js";
import { PreviewBody, type PreviewTabPayload } from "./preview.js";
import { baseName } from "./tool-cards/shell.js";

type PanelTab = {
  id: string;
  kind: string;
  title?: string;
  path?: string;
  rowId?: string;
  /** 文件夹附件单元（预览桥显「暂不支持预览」；host openPreview 存入） */
  folder?: boolean;
  src?: string;
  alt?: string;
  /** kind:"subagent"（M5 批 1）：子会话 runId（UUID）——SubagentSessionView 装载键 */
  childSessionId?: string;
};

function isPreviewTab(tab: PanelTab): tab is PanelTab & PreviewTabPayload {
  return tab.kind === "preview-file" || tab.kind === "preview-image";
}

export const RightPanel: WebPart = (ctx: WebPartContext): ReactNode => {
  const rp = ctx.uiState?.rightPanel;
  const open = rp?.open === true;
  // ui-state 是开放文档（服务端不解释内容）：坏形状不许炸掉整条右栏（R189 防御）
  const rawTabs: unknown = rp?.tabs;
  const tabs: PanelTab[] = Array.isArray(rawTabs) ? (rawTabs as PanelTab[]) : [];
  const pluginParts = (ctx.slots.get("sidebar.right.tab") ?? []) as WebPart[];

  const persist = (patch: { active?: string | null; tabs?: PanelTab[]; open?: boolean }): void => {
    ctx.updateUiState?.({
      rightPanel: {
        open: patch.open ?? true,
        active: patch.active !== undefined ? patch.active : (rp?.active ?? null),
        tabs: patch.tabs ?? tabs,
      },
    });
  };

  const newTab = (): void => {
    const id = `blank-${Date.now().toString(36)}`;
    persist({ active: id, tabs: [...tabs, { id, kind: "blank" }] });
  };

  /** 子代理面板（M5 批 2）：固定 id 的常驻 tab——已开则只激活 */
  const openSubagents = (): void => {
    const id = "subagents-panel";
    const existing = tabs.find((tab) => tab.id === id);
    if (existing === undefined) {
      persist({ active: id, tabs: [...tabs, { id, kind: "subagents" }] });
    } else {
      persist({ active: id });
    }
  };

  // 收起态由框架件直接不渲染本件（R194：去掉窄轨；重开入口见 LayoutFrame 中列 header）
  if (!open) return null;

  const active = rp?.active ?? tabs[0]?.id ?? null;
  const select = (id: string): void => persist({ active: id });
  const closeTab = (id: string): void => {
    const next = tabs.filter((t) => t.id !== id);
    persist({
      tabs: next,
      active: active === id ? (next[next.length - 1]?.id ?? null) : active,
      open: next.length > 0,
    });
  };

  return (
    <RightPanelView
      ctx={ctx}
      tabs={tabs}
      pluginParts={pluginParts}
      active={active}
      onSelect={select}
      onNew={newTab}
      onOpenSubagents={openSubagents}
      onClose={closeTab}
      onCollapse={() => persist({ open: false })}
    />
  );
};

function RightPanelView(props: {
  ctx: WebPartContext;
  tabs: PanelTab[];
  pluginParts: WebPart[];
  active: string | null;
  onSelect(id: string): void;
  onNew(): void;
  onOpenSubagents(): void;
  onClose(id: string): void;
  onCollapse(): void;
}): ReactNode {
  const { ctx, tabs, pluginParts, active } = props;
  const [maximized, setMaximized] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const listRef = useRef<HTMLSpanElement>(null);

  // ⌄ 清单：点外 / Escape 收（useDismiss 统一出口）
  useDismiss(listOpen, listRef, () => {
    setListOpen(false);
  });

  const labelOf = (tab: PanelTab): string => {
    if (tab.kind === "blank") return ctx.t("rightPanel.blank");
    if (tab.kind === "preview-file") {
      return tab.title ?? (baseName(tab.path ?? "") || ctx.t("rightPanel.previewFile"));
    }
    if (tab.kind === "preview-image") return tab.title ?? ctx.t("preview.image");
    if (tab.kind === "subagent") return tab.title ?? ctx.t("subagent.tab");
    // 子代理面板 tab 与 ⌄ 清单固定入口统一称呼（2026-12-03 用户拍板「就留个子代理面板吧」）
    if (tab.kind === "subagents") return tab.title ?? ctx.t("subagent.panel");
    return tab.kind;
  };

  return (
    // 几何（flex 列 + 满高）在 .henira-right-panel 基类里；--max 只换定位（R196：内联/类
    // 两套几何曾让最大化的 body 失去 flex 约束 → 全屏预览滚不动）
    <div
      className={maximized ? "henira-right-panel henira-right-panel--max" : "henira-right-panel"}
    >
      <div className="henira-right-tabs">
        <span className="henira-right-tablist-wrap" ref={listRef}>
          <button
            type="button"
            className="henira-iconbtn"
            aria-label={ctx.t("rightPanel.list")}
            title={ctx.t("rightPanel.list")}
            aria-expanded={listOpen}
            onClick={() => {
              setListOpen((v) => !v);
            }}
          >
            <CaretDownGlyph size={12} />
          </button>
          {listOpen ? (
            <span className="henira-context-menu henira-right-tabmenu" role="menu">
              {tabs.length === 0 && pluginParts.length === 0 ? (
                <span className="henira-model-empty">{ctx.t("rightPanel.new")}</span>
              ) : null}
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="menuitem"
                  className="henira-menu-item"
                  onClick={() => {
                    props.onSelect(tab.id);
                    setListOpen(false);
                  }}
                >
                  {labelOf(tab)}
                </button>
              ))}
              {pluginParts.map((Part) => (
                <button
                  key={`p:${Part.name}`}
                  type="button"
                  role="menuitem"
                  className="henira-menu-item"
                  onClick={() => {
                    props.onSelect(`plugin:${Part.name}`);
                    setListOpen(false);
                  }}
                >
                  {Part.name}
                </button>
              ))}
              {/* 面板已开时清单里不再重复固定入口（2026-12-03 用户拍板：只留一个「子代理面板」） */}
              {tabs.some((tab) => tab.kind === "subagents") ? null : (
                <button
                  type="button"
                  role="menuitem"
                  className="henira-menu-item"
                  onClick={() => {
                    props.onOpenSubagents();
                    setListOpen(false);
                  }}
                >
                  {ctx.t("subagent.panel")}
                </button>
              )}
            </span>
          ) : null}
        </span>
        <span
          className="henira-right-tabstrip"
          onWheel={(e) => {
            // 滚动条已藏（用户裁定）——滚轮纵向增量转横向滚动保住可达性；
            // 不 preventDefault：本条滚不动时不吞页面滚动
            const el = e.currentTarget;
            if (el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY;
          }}
        >
          {tabs.map((tab) => (
            <span
              key={tab.id}
              className="henira-right-tab"
              data-active={tab.id === active ? "true" : undefined}
            >
              <button
                type="button"
                className="henira-right-tab-label"
                title={labelOf(tab)}
                onClick={() => {
                  props.onSelect(tab.id);
                }}
              >
                {tab.kind === "preview-file" ? (
                  <FileGlyph size={12} />
                ) : tab.kind === "preview-image" ? (
                  <ImageGlyph size={12} />
                ) : null}
                <span className="henira-right-tab-text">{labelOf(tab)}</span>
              </button>
              <button
                type="button"
                className="henira-right-tab-close"
                aria-label={`${ctx.t("rightPanel.close")} ${labelOf(tab)}`}
                onClick={() => {
                  props.onClose(tab.id);
                }}
              >
                <XGlyph size={12} />
              </button>
            </span>
          ))}
          {pluginParts.map((Part) => {
            const id = `plugin:${Part.name}`;
            return (
              <span
                key={id}
                className="henira-right-tab"
                data-active={id === active ? "true" : undefined}
              >
                <button
                  type="button"
                  className="henira-right-tab-label"
                  onClick={() => {
                    props.onSelect(id);
                  }}
                >
                  {Part.name}
                </button>
              </span>
            );
          })}
        </span>
        <button
          type="button"
          className="henira-iconbtn"
          aria-label={ctx.t("rightPanel.new")}
          title={ctx.t("rightPanel.new")}
          onClick={props.onNew}
        >
          <PlusGlyph size={14} />
        </button>
        <button
          type="button"
          className="henira-iconbtn"
          aria-label={maximized ? ctx.t("rightPanel.restore") : ctx.t("rightPanel.maximize")}
          title={maximized ? ctx.t("rightPanel.restore") : ctx.t("rightPanel.maximize")}
          onClick={() => {
            setMaximized((v) => !v);
          }}
        >
          {maximized ? <ArrowsInGlyph size={12} /> : <ArrowsOutGlyph size={12} />}
        </button>
        <button
          type="button"
          className="henira-iconbtn"
          aria-label={ctx.t("rightPanel.collapse")}
          title={ctx.t("rightPanel.collapse")}
          onClick={props.onCollapse}
        >
          <SidebarGlyph side="right" size={14} />
        </button>
      </div>
      <div className="henira-right-body">
        {tabs.length === 0 && pluginParts.length === 0 ? (
          <div className="henira-right-empty">{ctx.t("rightPanel.placeholder")}</div>
        ) : null}
        {tabs.map((tab) => {
          if (tab.id !== active) return null;
          if (tab.kind === "blank") {
            return (
              <div key={tab.id} className="henira-right-empty">
                {ctx.t("rightPanel.placeholder")}
              </div>
            );
          }
          if (isPreviewTab(tab)) {
            return (
              <div key={tab.id} className="henira-right-preview">
                <PreviewBody tab={tab} ctx={ctx} />
              </div>
            );
          }
          if (tab.kind === "subagent" && tab.childSessionId !== undefined) {
            return (
              <div key={tab.id} className="henira-right-subagent">
                <SubagentSessionView ctx={ctx} runId={tab.childSessionId} />
              </div>
            );
          }
          if (tab.kind === "subagents") {
            return (
              <div key={tab.id} className="henira-right-subagent">
                <SubagentsPanelView ctx={ctx} />
              </div>
            );
          }
          return null;
        })}
        {pluginParts.map((Part) => {
          const id = `plugin:${Part.name}`;
          return id === active ? <Part key={id} {...ctx} /> : null;
        })}
      </div>
    </div>
  );
}
