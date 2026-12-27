// henira-doc 词表镜像对账（D-107）：技能包 references/ui-slots.md 的挂载点表必须与
// 本包词表一字不差——枚举类事实的保鲜闸（人写文档会漂移，测试不会）。正主 =
// slot-vocabulary.ts；同批四处同改（本文件 / plugins.md / interfaces.md / henira-doc 镜像）。

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { KEYED_PREFIXES, REGION_SLOTS } from "./slot-vocabulary.js";

const DOC_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../plugins/skills/skills/henira-doc/references/ui-slots.md",
);

/** 从镜像表逐行抽槽键：第一格反引号包裹（列对齐后的填充空格须容忍——biome 会重排
 *  md 表格，CI 就栽在键后多空格上）；keyed 带占位后缀（`tool.call.view.<工具名>`）
 *  归一为前缀形（截到 `<` 并补点）——与词表的「区域槽 + keyed 前缀」双层对齐 */
function slotKeysFromDoc(markdown: string): Set<string> {
  const keys = new Set<string>();
  for (const line of markdown.split("\n")) {
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    if (match === null) continue;
    const raw = match[1];
    const angle = raw.indexOf("<");
    keys.add(angle === -1 ? raw : `${raw.slice(0, angle).replace(/\.$/, "")}.`);
  }
  return keys;
}

describe("henira-doc 挂载点镜像（D-107 对账）", () => {
  it("镜像表 = 词表全量（21 区域槽 ∪ 4 keyed 前缀；D-109 起 ui.* 零件槽入册，D-110 增回复围栏前缀），双向零差", () => {
    const doc = readFileSync(DOC_PATH, "utf8");
    const mirrored = slotKeysFromDoc(doc);
    const source = new Set<string>([...REGION_SLOTS, ...KEYED_PREFIXES]);
    expect(source.size).toBe(25);
    expect([...mirrored].sort()).toEqual([...source].sort());
  });
});
