// 输入面底座真浏览器视觉规格（commands.md §3 条 9 四次修订 / §9 判据 12）：contenteditable
// 单层装饰——`/token` 为文档内真 span（主题强调色），框选为浏览器原生（无垫层可叠）。
// 断言走 computed style（教训：classList 假绿不算数——镜像层幽灵 token 事故，2026-12-16）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { mockFinish, mockLlm, mockText, mockUsage } from "@henira/llm-mock";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, test } from "@playwright/test";

async function startServer(): Promise<{ server: HeniraServer; stop: () => Promise<void> }> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-composer-e2e-data-"));
  const globalDir = await fs.mkdtemp(path.join(tmpdir(), "henira-composer-e2e-config-"));
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  const cmdDir = path.join(dataDir, "plugins", "demo", "1.0.0", "commands");
  await fs.mkdir(cmdDir, { recursive: true });
  await fs.writeFile(
    path.join(dataDir, "plugins", "demo", "1.0.0", "plugin.json"),
    JSON.stringify({ id: "demo", version: "1.0.0", name: "demo", description: "demo commands" }),
    "utf8",
  );
  await fs.writeFile(
    path.join(cmdDir, "deploy.md"),
    '---\ndescription: deploy the demo service\nargument-hint: "[env]"\n---\n\nDeploy the demo service to $ARGUMENTS.\n',
    "utf8",
  );
  const server = await createServer({
    dataDir,
    globalDir,
    llm: {
      name: "llm",
      start: () =>
        mockLlm([
          [
            mockText("mock reply"),
            mockUsage({ inputTokens: 1, outputTokens: 1 }),
            mockFinish("stop"),
          ],
        ]).service,
    },
    port: 0,
  });
  return {
    server,
    stop: async () => {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(globalDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

test("composer contenteditable single layer: token span tinted, selection native, no mirror", async ({
  page,
}) => {
  const { server, stop } = await startServer();
  try {
    await page.goto(server.url);
    const area = page.getByTestId("composer-input");
    await expect(area).toBeVisible({ timeout: 20_000 });

    // 单层结构：无 textarea、无镜像垫层（§9 判据 12）
    await expect(page.locator(".henira-composer-card textarea")).toHaveCount(0);
    await expect(page.locator(".henira-composer-mirror")).toHaveCount(0);

    // token = 文档内真 span；computed style 用主题强调色（非普通文字色）
    await area.fill("/deploy staging 好的");
    const token = area.locator("span.henira-user-token");
    await expect(token).toHaveText("/deploy");
    await expect(area).toHaveText("/deploy staging 好的"); // 纯文本投影 = 草稿字符串
    const tinted = await token.evaluate((el) => {
      const self = getComputedStyle(el);
      const host = getComputedStyle(el.parentElement as HTMLElement);
      return self.color !== host.color || self.fontWeight !== host.fontWeight;
    });
    expect(tinted).toBe(true);

    // 无选中态留档：token 蓝色可辨（§3 条 8 五次修订——--henira-token-tint 信息蓝）
    const plain = (await area.boundingBox())!;
    await page.screenshot({
      path: "artifacts/composer-contenteditable-token.png",
      clip: {
        x: plain.x - 12,
        y: plain.y - 12,
        width: plain.width + 24,
        height: plain.height + 24,
      },
    });
    const tokenColor = await token.evaluate((el) => getComputedStyle(el).color);
    const hostColor = await area.evaluate((el) => getComputedStyle(el).color);
    expect(tokenColor).not.toBe(hostColor); // 色 ≠ 正文色（截图配证据——classpath 假绿不算数）

    // 框选（全选）：浏览器原生选区高亮——真 span 文本仍被选区色渲染，无双层
    await area.press("ControlOrMeta+a");
    const box = (await area.boundingBox())!;
    await page.screenshot({
      path: "artifacts/composer-contenteditable-selected.png",
      clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 },
    });
    const selectionText = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(selectionText).toBe("/deploy staging 好的"); // 原生选区即文本本身（一层）

    // 多行草稿：换行后第二行起 token——换行投影不丢行、token 不跳行（§3 条 9 六次修订）
    await area.fill("首行文字\n/dep 第二行");
    const lineToken = area.locator("span.henira-user-token");
    await expect(lineToken).toHaveText("/dep");
    await expect.poll(async () => area.evaluate((el) => el.textContent ?? "")).toContain("\n"); // 重建物化回 \n 文本节点——textContent 即草稿
  } finally {
    await stop();
  }
});
