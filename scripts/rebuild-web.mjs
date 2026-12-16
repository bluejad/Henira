// web 界面改动生效一条龙（教训：tsc 编 web-ui dist、copy-web-tokens 拷 styles、
// web bundle 打宿主壳——三步缺一浏览器就跑旧产物；skills/commands 两批反复踩）。
// 用法：node scripts/rebuild-web.mjs
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 仓库根 = 本脚本位置的上两级（scripts/ 直住根下）——不写死机器路径
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`rebuild-web: step failed (${cmd} ${args.join(" ")} in ${cwd})`);
    process.exit(r.status ?? 1);
  }
}

run("pnpm", ["exec", "tsc", "-b"], repoRoot);
run("node", ["scripts/copy-web-tokens.mjs"], repoRoot);
run("pnpm", ["bundle"], path.join(repoRoot, "packages", "web"));
console.log("rebuild-web: done (typecheck → styles copy → web bundle)");
