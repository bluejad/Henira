// @vitest-environment node
// matcher 三态逐条（hooks.md §4.0 / dsh HP-matcher.ts:13-65 同构）：
// 哨兵全匹配、字面竖线枚举精确、非锚定正则、大小写敏感、运行期坏正则不匹配。

import { describe, expect, it } from "vitest";
import { matchesMatcher } from "./matcher.js";

describe("matcher 三态", () => {
  it("哨兵：absent / '' / '*' 全匹配", () => {
    expect(matchesMatcher(undefined, "Bash")).toBe(true);
    expect(matchesMatcher("", "Bash")).toBe(true);
    expect(matchesMatcher("*", "任意 subject")).toBe(true);
  });

  it("字面枚举：竖线分隔精确匹配（大小写敏感）", () => {
    expect(matchesMatcher("Bash|Write", "Write")).toBe(true);
    expect(matchesMatcher("Bash|Write", "Bash")).toBe(true);
    expect(matchesMatcher("Bash|Write", "Edit")).toBe(false);
    expect(matchesMatcher("Bash", "bash")).toBe(false); // 大小写敏感
    expect(matchesMatcher("Bash", "BashTool")).toBe(false); // 精确匹配非子串
  });

  it("正则：非锚定（子串命中）、大小写敏感", () => {
    expect(matchesMatcher("^Write", "WriteFile")).toBe(true); // 非锚定
    expect(matchesMatcher("F.le", "WriteFile")).toBe(true); // 含正则元字符 → 正则分支子串命中
    expect(matchesMatcher("^Write$", "WriteFile")).toBe(false); // 锚定由正则自己表达
    expect(matchesMatcher("f.le", "WriteFile")).toBe(false); // 正则大小写敏感
  });

  it("运行期坏正则 = 不匹配不抛（装载期已拒，这里是兜底）", () => {
    expect(matchesMatcher("(", "Bash")).toBe(false);
    expect(matchesMatcher("*[", "Bash")).toBe(false);
  });
});
