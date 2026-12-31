import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { workspacePackageVersion } from "./workspace-version.js";

describe("workspacePackageVersion（D-112 批 5：dev 行真版本，独立版本制配套）", () => {
  // 锚在一个真实存在的宿主侧文件上——server 对外圈件持 devDeps，node_modules symlink
  // 布局让目录步行能走到包根；不需要 dist 先建（src 就在 checkout 里）
  const serverAnchor = new URL("../../server/src/session-registry.ts", import.meta.url).href;

  const manifestVersion = async (rel: string): Promise<string> => {
    const raw = JSON.parse(
      await fs.readFile(fileURLToPath(new URL(rel, import.meta.url)), "utf8"),
    ) as { version: string };
    return raw.version;
  };

  it("解析 workspace 外圈件：版本 = 包根 package.json 的 version", async () => {
    expect(workspacePackageVersion("@henira/plugin-todo", serverAnchor)).toBe(
      await manifestVersion("../../../plugins/todo/package.json"),
    );
    expect(workspacePackageVersion("@henira/plugin-skills", serverAnchor)).toBe(
      await manifestVersion("../../../plugins/skills/package.json"),
    );
  });

  it("解析失败返回 undefined（生产安装树形状——外圈不随宿主装）", () => {
    expect(workspacePackageVersion("@henira/definitely-not-a-pack", serverAnchor)).toBeUndefined();
  });
});
