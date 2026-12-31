import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * dev 态内置可达行的真版本（D-112 批 5，独立版本制配套）：外圈件 dev 行不再借宿主号
 * ——从 `fromUrl`（调用宿主自己的模块 URL）所在目录向上走 node_modules 找 `npmName`
 * 的包，读其 package.json 的 `version`。
 *
 * 刻意不用 require.resolve / import.meta.resolve：外圈件 exports 只声明 `import`
 * 条件时 require 解析会炸，import.meta.resolve 又锚在 config-loader 自己（宿主才
 * 有外圈 devDeps）——目录步行等价于 Node 的解析链，pnpm symlink 布局天然支持。
 *
 * 生产安装树外圈件不随宿主装（devDeps）：步行到根找不到 = undefined，调用方回落
 * 宿主号。宿主号在外圈行上本就是失真值（批 2 审查 P3②），回落只兜「嵌入者把外圈
 * 包当依赖装了但目录形状异常」的边角。
 */
const versionCache = new Map<string, string | undefined>();

export function workspacePackageVersion(npmName: string, fromUrl: string): string | undefined {
  const key = `${fromUrl}\n${npmName}`;
  if (versionCache.has(key)) return versionCache.get(key);
  let version: string | undefined;
  try {
    let dir = path.dirname(fileURLToPath(fromUrl));
    for (;;) {
      const manifest = path.join(dir, "node_modules", npmName, "package.json");
      if (existsSync(manifest)) {
        const raw = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
        if (typeof raw.version === "string" && raw.version !== "") version = raw.version;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // fromUrl 不是 file: URL 等边角——按未解析处理
  }
  versionCache.set(key, version);
  return version;
}
