#!/usr/bin/env node
// 九闸合一收尾闸（2026-12-25 批 3 起）：本地收尾只许跑 `pnpm gate`——一条命令按 CI verify
// 同款顺序整跑全部门禁，从机制上消灭「闸后编辑只重跑觉得受影响的几条」（同一失误家族连犯
// 三次：5ec7073 import 序 → 批 1 CI 红 → 批 2 CI 红，坑册 gates-run-standalone-no-pipes）。
// 顺序 = CI .github workflow verify job 全清单：fmt → lint → typecheck → build → test →
// bundle → check:deps → check:docs → check:ui-locale（e2e 交 CI 真跑）。
// 任一闸非零退出立即停并报哪条红——lint 的裁决看「Found N errors」计数行（警告债不算红）。

import { spawnSync } from "node:child_process";

const GATES = [
  ["fmt", "pnpm fmt"],
  ["lint", "pnpm lint"],
  ["typecheck", "pnpm typecheck"],
  ["build", "pnpm build"],
  ["test", "pnpm test"],
  ["bundle", "pnpm --filter @henira/web bundle"],
  ["check:deps", "pnpm check:deps"],
  ["check:docs", "pnpm check:docs"],
  ["check:ui-locale", "pnpm check:ui-locale"],
];

for (const [name, command] of GATES) {
  console.log(`\n=== gate: ${name} ===`);
  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`\n✗ gate FAILED: ${name}（exit ${result.status}）——修完重跑 pnpm gate`);
    process.exit(result.status ?? 1);
  }
}
console.log(
  "\n✓ 九闸全绿（fmt/lint/typecheck/build/test/bundle/check:deps/check:docs/check:ui-locale）——可提交。",
);
