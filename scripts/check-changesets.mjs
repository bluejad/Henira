#!/usr/bin/env node

// D-112 决定 10：changeset 闸——PR 动了公开发布包必须挂 changeset。
// 同号制时代漏挂的内容仍随整批发出；独立版本制下漏挂 = 那个包这次真不发
// （0.4.0 漏挂两包实锚）。只读 git diff 与 .changeset/，零依赖零网络。
// 用法：node scripts/check-changesets.mjs <base-ref>（CI 传 origin/<base_branch>）

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2];

if (base === undefined || !/^[\w./-]+$/.test(base)) {
  console.error("usage: node scripts/check-changesets.mjs <base-ref>（如 origin/main）");
  process.exit(2);
}

const changed = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], {
  cwd: repoRoot,
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .filter(Boolean);

// 变更路径 → 归属包（plugins/<dir>/ 或 packages/<dir>/ 顶层）；private 包豁免
// （test-support / examples 不在匹配面）；docs / .github / scripts / 根文件不拦
const touched = new Map(); // dir -> { name, private }
for (const file of changed) {
  const m = file.match(/^(plugins|packages)\/([^/]+)\//);
  if (!m) continue;
  const dir = m[2];
  if (touched.has(dir)) continue;
  const manifest = path.join(repoRoot, m[1], dir, "package.json");
  if (!existsSync(manifest)) continue;
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  touched.set(dir, { name: pkg.name, private: pkg.private === true });
}

const publicTouched = [...touched.values()].filter((p) => !p.private).map((p) => p.name);
if (publicTouched.length === 0) {
  console.log(`changeset gate: ${changed.length} files changed, no public package touched — pass`);
  process.exit(0);
}

// pending changeset 覆盖面：*.md frontmatter 里 `"@name": bump` 行
const changesetDir = path.join(repoRoot, ".changeset");
const covered = new Set();
for (const entry of readdirSync(changesetDir)) {
  if (!entry.endsWith(".md")) continue;
  const text = readFileSync(path.join(changesetDir, entry), "utf8");
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) continue;
  for (const line of fm[1].split("\n")) {
    const hit = line.match(/^\s*"([^"]+)"\s*:\s*(?:patch|minor|major)\s*$/);
    if (hit) covered.add(hit[1]);
  }
}

const missing = publicTouched.filter((name) => !covered.has(name));
if (missing.length > 0) {
  console.error("changeset gate: 这些包动了但没挂 changeset（独立版本制下=真漏发）：");
  for (const name of missing) console.error(`  - ${name}`);
  console.error("补一个 .changeset/*.md（frontmatter 列出包名与 bump 档）再提交。");
  process.exit(1);
}
console.log(`changeset gate: ${publicTouched.length} public packages touched, all covered — pass`);
