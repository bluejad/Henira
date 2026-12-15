// web 界面改动生效一条龙（教训：tsc 编 web-ui dist、copy-web-tokens 拷 styles、
// web bundle 打宿主壳——三步缺一浏览器就跑旧产物；skills/commands 两批反复踩）。
// 用法：node scripts/rebuild-web.mjs
import { spawnSync } from "node:child_process";

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`rebuild-web: step failed (${cmd} ${args.join(" ")} in ${cwd})`);
    process.exit(r.status ?? 1);
  }
}

run("pnpm", ["exec", "tsc", "-b"], "D:/BlueCode/Reins");
run("node", ["scripts/copy-web-tokens.mjs"], "D:/BlueCode/Reins");
run("pnpm", ["bundle"], "D:/BlueCode/Reins/packages/web");
console.log("rebuild-web: done (typecheck → styles copy → web bundle)");
