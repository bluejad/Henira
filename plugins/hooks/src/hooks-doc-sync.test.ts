// henira-doc 教学文对账（2026-12-24 真验收教学缺口）：pack-format.md 的钩子事件白名单
// 必须与 protocol HOOK_EVENTS 一字不差——枚举类事实的保鲜闸（同 slot-doc-sync 形状）。
// 铁律：本测试解析仓内 md，vitest 必须在 pnpm fmt 之后跑（biome 会重排 md）。

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_EVENTS } from "@henira/protocol";
import { describe, expect, it } from "vitest";

const DOC_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../skills/skills/henira-doc/references/pack-format.md",
);

/** 从白名单行抽事件名：该行只含反引号包裹的事件名（canonical 指针另起一行，不进正则） */
function eventsFromDoc(markdown: string): Set<string> {
  const line = markdown.split("\n").find((l) => l.includes("Events (whitelist):"));
  if (line === undefined) return new Set();
  return new Set([...line.matchAll(/`([A-Za-z]+)`/g)].map((m) => m[1]));
}

describe("henira-doc 钩子事件白名单镜像（对账）", () => {
  it("pack-format 白名单行 = HOOK_EVENTS 全量，双向零差", () => {
    const doc = readFileSync(DOC_PATH, "utf8");
    const mirrored = eventsFromDoc(doc);
    const source = new Set<string>(HOOK_EVENTS);
    expect(source.size).toBe(7);
    expect([...mirrored].sort()).toEqual([...source].sort());
  });
});
