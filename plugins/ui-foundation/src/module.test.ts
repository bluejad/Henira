// `ui.*` 零件槽名册锁（D-109 批 2）：名册键 ↔ 槽名数组 ↔ 官方默认件三方一致——
// 加槽只许改 module.ts 一处（宿主词表认领由 web 词表测试锁定、文档镜像由 slot-doc-sync
// 测试锁定；本测试锁「名册自身不漂移」+ 消费机器契约）。

import { describe, expect, it } from "vitest";
import { foundationParts, UI_PART_SLOTS } from "./module.js";
import { slotPart } from "./slot-part.js";

describe("ui.* 零件槽名册（D-109）", () => {
  it("名册键 = 槽名数组（双向零差），每槽官方默认件在位且名带 ui. 前缀", () => {
    expect(Object.keys(foundationParts).sort()).toEqual([...UI_PART_SLOTS].sort());
    for (const name of UI_PART_SLOTS) {
      expect(typeof foundationParts[name]).toBe("function");
    }
    expect(UI_PART_SLOTS.every((name) => name.startsWith("ui."))).toBe(true);
    expect(UI_PART_SLOTS).toHaveLength(7);
  });

  it("slotPart：槽在位取在位件（single 首位）、缺位回静态默认件（消费机器契约）", () => {
    const official = () => null;
    const replaced = () => null;
    const slots = new Map([["ui.select", [replaced]]]);
    expect(slotPart({ slots }, "ui.select", official)).toBe(replaced);
    expect(slotPart({ slots: new Map() }, "ui.select", official)).toBe(official);
    // 第二位永不取（single 槽至多一位；防御 list 语义误用不破坏消费面）
    const two = new Map([["ui.select", [replaced, official]]]);
    expect(slotPart({ slots: two }, "ui.select", official)).toBe(replaced);
  });
});
