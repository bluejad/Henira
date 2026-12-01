// 本机发布入口（v0.1.0 起）：先构建（含 web 产物复制进 server 包）再 changeset publish。
// 强制 npmjs registry：开发机 .npmrc 可能指向镜像（只读，发布必失败）。
// 真 publish 需要 npm 2FA（passkey）或 granular token；CI 走 .github/workflows/release.yml。
import { spawnSync } from "node:child_process";

const env = { ...process.env, npm_config_registry: "https://registry.npmjs.org/" };

function run(args) {
  const result = spawnSync("pnpm", args, {
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(["build:release"]);
run(["changeset", "publish"]);
