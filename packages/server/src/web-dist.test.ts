// web 产物定位（发布形态）：monorepo 优先、随包 dist/web 回退、双缺席 = 纯 API。
// 发布链：pnpm build:release → vite 出 packages/web/dist-web → copy-web-dist 复制到 server/dist/web。

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { locateWebDist } from "./server.js";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "henira-webdist-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("web 产物定位（发布形态）", () => {
  it("monorepo 布局优先于随包副本", async () => {
    const root = await tempRoot();
    const serverDist = path.join(root, "packages", "server", "dist");
    await mkdir(path.join(root, "packages", "web", "dist-web"), { recursive: true });
    await writeFile(
      path.join(root, "packages", "web", "dist-web", "index.html"),
      "<!doctype html>",
    );
    await mkdir(path.join(serverDist, "web"), { recursive: true });
    await writeFile(path.join(serverDist, "web", "index.html"), "<!doctype html>");

    expect(locateWebDist(serverDist)).toBe(path.join(root, "packages", "web", "dist-web"));
  });

  it("npm 安装形态回退本包 dist/web", async () => {
    const root = await tempRoot();
    const serverDist = path.join(root, "node_modules", "@henira", "server", "dist");
    await mkdir(path.join(serverDist, "web"), { recursive: true });
    await writeFile(path.join(serverDist, "web", "index.html"), "<!doctype html>");

    expect(locateWebDist(serverDist)).toBe(path.join(serverDist, "web"));
  });

  it("两处都缺席 = undefined（纯 API）", async () => {
    const root = await tempRoot();
    expect(locateWebDist(path.join(root, "dist"))).toBeUndefined();
  });
});
