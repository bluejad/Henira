// 发布演练：把 26 个可发布包打成 tarball（pnpm pack 会把 workspace:* 换成实际版本）。
// 产物落 artifacts/packs（gitignore），供干净目录安装冒烟；不做任何网络写操作。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const OUT = join(ROOT, "artifacts", "packs");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const dirs = [];
for (const group of ["packages", "plugins"]) {
  for (const name of readdirSync(join(ROOT, group))) {
    const dir = join(ROOT, group, name);
    const manifest = join(dir, "package.json");
    if (!statSync(dir).isDirectory() || !existsSync(manifest)) continue;
    if (JSON.parse(readFileSync(manifest, "utf8")).private === true) continue;
    dirs.push(dir);
  }
}

let failed = 0;
for (const dir of dirs) {
  const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
  const result = spawnSync("pnpm", ["pack", "--pack-destination", OUT], {
    cwd: dir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    failed += 1;
    console.error(`[pack-all] 失败：${name}`);
  }
}
if (failed > 0) process.exit(1);
console.log(`[pack-all] ${dirs.length} 个 tarball → ${OUT}`);
