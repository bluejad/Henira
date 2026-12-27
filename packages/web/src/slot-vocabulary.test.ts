// 槽位词表接线（R186 收尾，审查 P3⑦）：host.ts 用的真实词表从本文件来——此前只有
// slot-registry 测试自注入谓词，真实词表（尤其 SINGLE_SLOTS）零覆盖。词表内容 = D-062
// 定稿 14 区域槽 + 四类 keyed 前缀；D-109 批 2 增 `ui.*` 零件槽七名（字面量真源 =
// ui-foundation 名册 UI_PART_SLOTS，宿主导入认领，全部 single）；D-110 增
// `ui.reply-fence.` 回复围栏前缀（后缀 = 语言词，single 族）。

import { UI_PART_SLOTS } from "@henira/ui-foundation";
import { describe, expect, it } from "vitest";
import {
  isSingleSlot,
  KEYED_PREFIXES,
  REGION_SLOTS,
  SINGLE_SLOTS,
  slotAccepted,
} from "./slot-vocabulary.js";

describe("UI 槽位词表（host 接线）", () => {
  it("区域槽全量对表（D-062：结构性 layout + 三栏 + 输入七席 + 右栏/行级；D-109：ui.* 零件七名）", () => {
    expect([...REGION_SLOTS].sort()).toEqual(
      [
        "layout",
        "sidebar",
        "conversation",
        "composer",
        "composer.bar",
        "composer.takeover",
        "composer.model",
        "composer.left",
        "composer.right",
        "composer.dock",
        "sidebar.right",
        "sidebar.right.tab",
        "turn.tail",
        "conversation.images",
        ...UI_PART_SLOTS,
      ].sort(),
    );
    expect(REGION_SLOTS.size).toBe(14 + UI_PART_SLOTS.length);
    expect(UI_PART_SLOTS).toEqual([
      "ui.select",
      "ui.confirm-dialog",
      "ui.diff-rows",
      "ui.row-chrome.tool-row",
      "ui.row-chrome.disclosure",
      "ui.copy-button",
      "ui.status-glyph",
    ]);
  });

  it("single 槽 = composer.bar / composer.model + ui.* 零件全族 + 预览键全族；其余区域槽都不单占", () => {
    expect([...SINGLE_SLOTS].sort()).toEqual(
      ["composer.bar", "composer.model", ...UI_PART_SLOTS].sort(),
    );
    for (const name of REGION_SLOTS) {
      if (name === "composer.bar" || name === "composer.model" || name.startsWith("ui.")) continue;
      expect(isSingleSlot(name)).toBe(false);
    }
    // R190：预览键按后缀单占（通配 * 与空后缀同族）；D-110：回复围栏键按语言词单占
    expect(isSingleSlot("sidebar.right.preview.docx")).toBe(true);
    expect(isSingleSlot("sidebar.right.preview.tar.gz")).toBe(true);
    expect(isSingleSlot("sidebar.right.preview.*")).toBe(true);
    expect(isSingleSlot("sidebar.right.preview.")).toBe(true);
    expect(isSingleSlot("tool.call.view.bash")).toBe(false);
    expect(isSingleSlot("ui.reply-fence.mermaid")).toBe(true);
    expect(isSingleSlot("ui.reply-fence.c++")).toBe(true);
    expect(isSingleSlot("ui.reply-fence.")).toBe(true);
  });

  it("keyed 前缀四类、后缀自由；词表外拒绝（大小写敏感）", () => {
    expect(KEYED_PREFIXES).toEqual([
      "tool.call.view.",
      "sidebar.right.preview.",
      "approval.view.",
      "ui.reply-fence.",
    ]);
    expect(slotAccepted("tool.call.view.bash")).toBe(true);
    expect(slotAccepted("tool.call.view.mcp")).toBe(true);
    expect(slotAccepted("sidebar.right.preview.docx")).toBe(true);
    expect(slotAccepted("approval.view.powershell")).toBe(true);
    expect(slotAccepted("composer.model")).toBe(true);
    expect(slotAccepted("tool.call.view.")).toBe(true); // 前缀本身合法（后缀自由，空后缀由消费侧兜）
    // D-110：回复围栏键按前缀接纳（语言词后缀自由），不向 ui. 泛化
    expect(slotAccepted("ui.reply-fence.mermaid")).toBe(true);
    expect(slotAccepted("ui.reply-fence.json")).toBe(true);
    expect(slotAccepted("ui.reply-fence.c++")).toBe(true);
    expect(slotAccepted("ui.reply-fence.")).toBe(true);
    expect(slotAccepted("ui.bogus")).toBe(false);
    expect(slotAccepted("ui.row-chrome.bogus")).toBe(false);
    expect(slotAccepted("composer.bogus")).toBe(false);
    expect(slotAccepted("Tool.call.view.bash")).toBe(false);
    // D-109：ui.* 逐名认领（零件槽不泛化——ui.tooltip 之类新名须先入册）
    expect(slotAccepted("ui.select")).toBe(true);
    expect(slotAccepted("ui.row-chrome.tool-row")).toBe(true);
    expect(slotAccepted("")).toBe(false);
  });
});
