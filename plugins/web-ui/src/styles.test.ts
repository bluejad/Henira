// 样式 token 引用回归锁（2026-12-16）：commands 菜单高亮用了不存在的 --henira-fg（真名
// --henira-text）→ color-mix 计算期非法 → background 回退透明 → 选中态肉眼不可见
// （用户实测「上下键没生效」；class/aria 都在动 = 假绿活体）。此后：CSS 中不带 fallback 的
// var(--henira-*) 引用必须能在样式表里找到定义；运行时设置/遗留带兜底的引用不受此锁约束。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const stylesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "styles");
// 拆包批 1：token 定义（01-tokens 等）迁 @henira/ui-foundation——锁跨包扫描两处 styles
//（定义集含 foundation，引用查全域；拆包期 arrangement，壳退化批再定锁最终归属）
const foundationStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-foundation/src/styles",
);
// 拆包批 2：审批/附件域样式迁各自域包——引用面随迁，定义集仍含 foundation
const approvalStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-approval/src/styles",
);
const attachmentStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-attachment/src/styles",
);
// 拆包批 3：输入域样式迁 ui-composer——引用面随迁，定义集仍含 foundation
const composerStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-composer/src/styles",
);
// 拆包批 4：对话域样式迁 ui-conversation
const conversationStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-conversation/src/styles",
);
// 拆包批 5：侧栏/设置/外壳域样式随包
const sidebarStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-sidebar/src/styles",
);
const settingsStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-settings/src/styles",
);
const shellStylesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../ui-shell/src/styles",
);

function walk(dir: string): string[] {
  // 拆包批 5 后 web-ui 是纯装配壳——src/styles 可整目录不存在（git 不跟踪空目录，CI
  // checkout 无此目录）；缺目录贡献零文件，锁照常跑全域
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".css") ? [p] : [];
  });
}

describe("styles token", () => {
  it("无 fallback 的 var(--henira-*) 引用都有定义（幽灵 token 回归锁）", () => {
    const files = [
      ...walk(stylesDir),
      ...walk(foundationStylesDir),
      ...walk(approvalStylesDir),
      ...walk(attachmentStylesDir),
      ...walk(composerStylesDir),
      ...walk(conversationStylesDir),
      ...walk(sidebarStylesDir),
      ...walk(settingsStylesDir),
      ...walk(shellStylesDir),
    ];
    const defined = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/(--henira-[a-z0-9-]+)\s*:/g))
        defined.add(m[1] ?? "");
    }
    const missing: string[] = [];
    // 存量旧 token（55-subagent.css 的旧账，多在 fallback 位）——白名单隔离，新增不得入表
    const legacy = new Set(["--henira-text-dim", "--henira-danger"]);
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/var\(\s*(--henira-[a-z0-9-]+)\s*\)/g)) {
        const name = m[1] ?? "";
        if (!defined.has(name) && !legacy.has(name))
          missing.push(`${path.relative(stylesDir, f)}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
