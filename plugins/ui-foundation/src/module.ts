// `ui.*` 零件槽名册（D-109 §7.4 批 2）：跨包共用零件逐一起名入词表——一名字一通道
//（换 `ui.select` = 全产品共用下拉齐变；私有实现不随换）。官方默认件全在本 module 注册
//（webUiModule 插件通道与宿主安全模式双通道同灌）；全部 single 语义（claimSlot：官方在位
// 可顶替、卸载回落，第二家第三方冲突 D-022）。槽名字面量唯一真源在本文件，宿主词表
//（packages/web/src/slot-vocabulary.ts）从此导入——同一字面量消双份漂移（R191 预览前缀
// 同款纪律）；文档镜像四处同改：plugins.md §7.2 / interfaces.md 词表段 / henira-doc
// references/ui-slots.md（漂移由 slot-doc-sync 测试对账锁定）。
// 不入册（D-109 规则 1「包内私有 glue 不入册」）：DetailPane / Pill（单消费域件）与
// 纯函数 glue（icons / toolGlyph / tool-meta / makeT / useDismiss）——静态 import 不变。

import type { Disposable } from "@henira/kernel";
import { ConfirmDialog } from "./confirm-dialog.js";
import { CopyButton } from "./copy-button.js";
import { DiffRowsView } from "./diff.js";
import { HeniraSelect } from "./dropdown.js";
import { DisclosureRow, ToolRow } from "./row-chrome.js";
import { StatusGlyph } from "./subagent-shared.js";
import type { SlotPart, UiModuleContext } from "./types.js";

/** 零件槽名册：全部 single（一位一实现）；名字即契约入口（`ui.<零件>`） */
export const UI_PART_SLOTS = [
  "ui.select",
  "ui.confirm-dialog",
  "ui.diff-rows",
  "ui.row-chrome.tool-row",
  "ui.row-chrome.disclosure",
  "ui.copy-button",
  "ui.status-glyph",
] as const;

export type UiPartSlotName = (typeof UI_PART_SLOTS)[number];

/** 槽名 → 官方默认件（替换件实现同名 Part 别名的 props 契约即接手；卸载回落本表） */
export const foundationParts: Record<UiPartSlotName, SlotPart> = {
  "ui.select": HeniraSelect,
  "ui.confirm-dialog": ConfirmDialog,
  "ui.diff-rows": DiffRowsView,
  "ui.row-chrome.tool-row": ToolRow,
  "ui.row-chrome.disclosure": DisclosureRow,
  "ui.copy-button": CopyButton,
  "ui.status-glyph": StatusGlyph,
};

/** 官方默认件注册（插件通道 webUiModule 与安全模式共用——同一零件库，两条通道）；
 *  参数取 registerSlot 一项（registry.apiFor 结果同形可传） */
export function foundationModule(ctx: Pick<UiModuleContext, "registerSlot">): Disposable {
  const disposables: Disposable[] = [];
  for (const [name, part] of Object.entries(foundationParts) as [UiPartSlotName, SlotPart][]) {
    disposables.push(ctx.registerSlot(name, part));
  }
  return () => {
    for (const dispose of disposables) dispose();
  };
}
