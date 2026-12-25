// diff 纯渲染机器专项（拆包批 2 从 web-ui tool-cards.test「buildDiffRows（jsdiff 包装）」
// 随机器下沉搬入；卡级行为测试留 web-ui）。
import { describe, expect, it } from "vitest";
import { buildDiffRows } from "./diff.js";

describe("buildDiffRows（jsdiff 包装；拆包批 2 随 foundation）", () => {
  it("行级 diff：+/- 计数与行号窗口", () => {
    const r = buildDiffRows("alpha\nbeta\ngamma\ndelta", "alpha\nBETA\ngamma\ndelta");
    expect(r).not.toBeNull();
    expect(r?.added).toBe(1);
    expect(r?.removed).toBe(1);
    expect(r?.rows.some((row) => row.kind === "context")).toBe(true);
    expect(r?.rows.some((row) => row.kind === "add" && row.newLine === 2)).toBe(true);
    expect(r?.rows.some((row) => row.kind === "del" && row.oldLine === 2)).toBe(true);
  });

  it("多 hunk：行号按各自 hunk.oldStart/newStart 重置（审查 F2 回归）", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line${i + 1}`);
    const mod = [...lines];
    mod[1] = "B2";
    mod[16] = "B17";
    const r = buildDiffRows(lines.join("\n"), mod.join("\n"));
    expect(r).not.toBeNull();
    expect(r?.rows.filter((row) => row.kind === "del").map((d) => d.oldLine)).toEqual([2, 17]);
    expect(r?.rows.filter((row) => row.kind === "add").map((a) => a.newLine)).toEqual([2, 17]);
  });

  it("相同文本 = null；超 maxEditLength（v9 返回 undefined）= 自构整体替换", () => {
    expect(buildDiffRows("same", "same")).toBeNull();
    const r = buildDiffRows("x".repeat(5000), "y".repeat(5000));
    expect(r).not.toBeNull();
    expect(r?.added).toBe(1);
    expect(r?.removed).toBe(1);
    expect(r?.truncated).toBeUndefined();
  });

  it("自构整体替换超千行 → 截断（±N 计数仍算全量，审查 F6）", () => {
    const bigOld = Array.from({ length: 1200 }, () => "xxxxx").join("\n");
    const bigNew = Array.from({ length: 1200 }, () => "yyyyy").join("\n");
    const r = buildDiffRows(bigOld, bigNew);
    expect(r?.truncated).toBe(true);
    expect(r?.rows.length).toBe(1000);
    expect(r?.added).toBe(1200);
    expect(r?.removed).toBe(1200);
  });
});
