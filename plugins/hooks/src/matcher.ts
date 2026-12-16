// matcher 三态（dsh HP-matcher.ts:13-65 逐条同构，hooks.md §4.0）：
// 缺省 / '' / '*' = 全匹配；纯 [A-Za-z0-9_|]+ = 字面竖线枚举精确匹配（大小写敏感）；
// 其余 = 非锚定正则；坏正则运行期不匹配不抛（装载期已由 config-loader 拒整文件）。

/** Claude 字面量判别式（dsh HP-matcher.ts:18 同款）：纯词字符 + 竖线 = 枚举精确匹配 */
const CLAUDE_LITERAL = /^[A-Za-z0-9_|]+$/;

export function matchesMatcher(matcher: string | undefined, query: string): boolean {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  if (CLAUDE_LITERAL.test(matcher)) return matcher.split("|").includes(query);
  try {
    return new RegExp(matcher).test(query);
  } catch {
    return false; // 运行期坏正则 = 不匹配（装载期已拒，这里是兜底）
  }
}
