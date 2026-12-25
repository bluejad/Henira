// web-ui tokens.css + styles/ → dist（构建脚本尾部；cmd 的 mkdir -p / cp 不可移植，node 直写）。
// R178：conversation/ 子目录按功能分文件——dist 保持同形相对路径（@import 解析）。
// R179：先清 dist/styles 再拷（源文件删除/改名后 dist 不残留旧 CSS）。
// 拆包批 1：基座七件迁 plugins/ui-foundation——同形状拷其 styles/（tokens.css 头部逐位
// 引 foundation 对应件，级联顺序零变化）。
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const PACKAGES = [
  { src: "plugins/web-ui/src", dist: "plugins/web-ui/dist" },
  { src: "plugins/ui-foundation/src", dist: "plugins/ui-foundation/dist" },
  // 拆包批 2：审批/附件域包同形（无 tokens.css——web-ui tokens.css 逐位引其 styles/*）
  { src: "plugins/ui-approval/src", dist: "plugins/ui-approval/dist" },
  { src: "plugins/ui-attachment/src", dist: "plugins/ui-attachment/dist" },
  // 拆包批 3：输入域包同形
  { src: "plugins/ui-composer/src", dist: "plugins/ui-composer/dist" },
  // 拆包批 4：对话域包同形
  { src: "plugins/ui-conversation/src", dist: "plugins/ui-conversation/dist" },
  // 拆包批 5：侧栏/设置/外壳域包同形
  { src: "plugins/ui-sidebar/src", dist: "plugins/ui-sidebar/dist" },
  { src: "plugins/ui-settings/src", dist: "plugins/ui-settings/dist" },
  { src: "plugins/ui-shell/src", dist: "plugins/ui-shell/dist" },
];

function copyStyles(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    if (statSync(source).isDirectory()) {
      copyStyles(source, target);
      continue;
    }
    if (name.endsWith(".css")) copyFileSync(source, target);
  }
}

for (const { src, dist } of PACKAGES) {
  mkdirSync(dist, { recursive: true });
  rmSync(join(dist, "styles"), { recursive: true, force: true });
  // foundation 无 tokens.css（无汇总入口——web-ui tokens.css 逐位引其 styles/*）；有则拷
  if (statSync(join(src, "tokens.css"), { throwIfNoEntry: false }) !== undefined) {
    copyFileSync(`${src}/tokens.css`, `${dist}/tokens.css`);
  }
  // 拆包批 5 后 web-ui 是纯装配壳——src/styles 可整目录不存在（git 不跟踪空目录），守卫跳过
  if (existsSync(join(src, "styles"))) {
    copyStyles(`${src}/styles`, `${dist}/styles`);
  }
}
