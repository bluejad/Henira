// 命令菜单（commands.md §3 / D-102）：`/` 起手的两区候选面板（命令区 + 技能区）。
// 纯渲染件——过滤/高亮/选中逻辑全部住 composer-state（useComposerRuntime.commandMenu），
// 键盘路由在 composer.tsx 的输入面 onKeyDown（ComposerInput 件）。DOM 一律文本节点（React 默认转义，
// commands.md §6——命令名/描述不进 dangerouslySetInnerHTML）。

import type { CommandMenuItem, WebPartContext } from "@henira/ui-foundation";
import type React from "react";
import { useEffect, useRef } from "react";

export function CommandMenu(props: {
  ctx: WebPartContext;
  items: readonly CommandMenuItem[];
  highlight: number;
  onSelect: (item: CommandMenuItem) => void;
}): React.ReactElement {
  const commands = props.items.filter((item) => item.kind === "command");
  const skills = props.items.filter((item) => item.kind === "skill");
  const listRef = useRef<HTMLDivElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: props.highlight 是信号不是读取值——高亮变化即滚动跟随（目标行现场 query，无需读 highlight 本身）
  useEffect(() => {
    // 键盘移动高亮 → 滚动跟随（commands.md §3.7）：技能区长列表高亮行落在折叠区不可见 =
    // 「上下键不能选」体感；nearest 只把高亮行带进可见区，不动用户视口。
    // jsdom 无 scrollIntoView——存在性守卫，测试环境静默跳过
    const target = listRef.current?.querySelector(".is-highlighted") ?? null;
    if (target !== null && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "nearest" });
    }
  }, [props.highlight]);
  if (props.items.length === 0) {
    return (
      <div
        className="henira-command-menu"
        role="listbox"
        aria-label={props.ctx.t("commandMenu.label")}
      >
        <p className="henira-command-menu-empty">{props.ctx.t("commandMenu.empty")}</p>
      </div>
    );
  }
  let flatIndex = -1;
  const rowOf = (item: CommandMenuItem): React.ReactElement => {
    flatIndex += 1;
    const index = flatIndex;
    const highlighted = index === props.highlight;
    return (
      <button
        type="button"
        role="option"
        aria-selected={highlighted}
        key={`${item.kind}:${item.name}`}
        className={
          highlighted ? "henira-command-menu-row is-highlighted" : "henira-command-menu-row"
        }
        onMouseDown={(e) => {
          e.preventDefault(); // textarea 不失焦
          props.onSelect(item);
        }}
      >
        <span className="henira-command-menu-name">
          /{item.name}
          {item.isAction === true ? (
            <span className="henira-command-menu-badge">
              {props.ctx.t("commandMenu.actionHint")}
            </span>
          ) : null}
        </span>
        <span className="henira-command-menu-desc">
          {item.description}
          {item.argumentHint !== undefined ? (
            <span className="henira-command-menu-args"> {item.argumentHint}</span>
          ) : null}
        </span>
      </button>
    );
  };
  return (
    <div
      ref={listRef}
      className="henira-command-menu"
      role="listbox"
      aria-label={props.ctx.t("commandMenu.label")}
    >
      {commands.length > 0 ? (
        <div className="henira-command-menu-group">
          <p className="henira-command-menu-heading">{props.ctx.t("commandMenu.commands")}</p>
          {commands.map(rowOf)}
        </div>
      ) : null}
      {skills.length > 0 ? (
        <div className="henira-command-menu-group">
          <p className="henira-command-menu-heading">{props.ctx.t("commandMenu.skills")}</p>
          {skills.map(rowOf)}
        </div>
      ) : null}
      {/* 底部提示条（[zcode] chat-composer-action-menu「底部横排提示」同款——说明文字，
          不是菜单候选） */}
      <p className="henira-command-menu-footer">{props.ctx.t("commandMenu.hints")}</p>
    </div>
  );
}
