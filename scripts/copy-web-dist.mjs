// web 静态产物 → server 包内（发布形态）：packages/web/dist-web → packages/server/dist/web。
// 发布链：pnpm build（tsc 出 dist）→ pnpm --filter @henira/web bundle（vite 出 dist-web）→ 本脚本。
// 运行时定位见 packages/server/src/server.ts locateWebDist（monorepo 优先，本包 dist/web 回退）。
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const SRC = join("packages", "web", "dist-web");
const DEST = join("packages", "server", "dist", "web");

if (!existsSync(join(SRC, "index.html"))) {
  console.error(`[copy-web-dist] 缺少 ${SRC}/index.html——先跑 pnpm --filter @henira/web bundle`);
  process.exit(1);
}

rmSync(DEST, { recursive: true, force: true });
cpSync(SRC, DEST, { recursive: true });
console.log(`[copy-web-dist] ${SRC} → ${DEST}`);
