// models.dev 快照 → config-loader/dist（构建脚本中段）。
// 原为 `cp`——Windows 无 cp，`&&` 链在它这一环断掉，后面的 copy-web-tokens.mjs 静默不跑
// → plugins/web-ui/dist/styles 停在上一次成功构建的旧 CSS，vite bundle 照常出产物，
// 浏览器拿到「新组件 + 旧样式」（2026-12-14 goal 条实拍「素框灰方块」的真因）。
// node 直写，跨平台（copy-web-tokens.mjs / copy-web-dist.mjs 同款约定）。
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const SRC = join("packages", "config-loader", "src", "models-dev-snapshot.json");
const DEST = join("packages", "config-loader", "dist", "models-dev-snapshot.json");

if (!existsSync(SRC)) {
  console.error(`[copy-models-snapshot] 缺少 ${SRC}`);
  process.exit(1);
}
mkdirSync(dirname(DEST), { recursive: true });
copyFileSync(SRC, DEST);
console.log(`[copy-models-snapshot] ${SRC} → ${DEST}`);
