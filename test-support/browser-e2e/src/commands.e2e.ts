// 命令菜单真浏览器全链（commands.md §9 判据 5 / D-102）：`/` 起手弹两区（命令 + 技能）→
// 过滤 → 键盘回填 → 补参提交 → REST expand → 展开文本直发；action `/plugin` 开设置插件页；
// Esc 关闭草稿不动。mock 插件包带 commands/ 槽（heniraHome = server dataDir，装配同源）。
// 长效规矩「凡交付界面的里程碑必须有真浏览器 e2e + 截图留档」——截图落 artifacts/。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { mockFinish, mockLlm, mockText, mockUsage } from "@henira/llm-mock";
import { zh } from "@henira/plugin-web-ui";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, test } from "@playwright/test";

const MENU = ".henira-command-menu";

async function startServerWithCommands(): Promise<{
  server: HeniraServer;
  stop: () => Promise<void>;
}> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-e2e-data-"));
  const globalDir = await fs.mkdtemp(path.join(tmpdir(), "henira-commands-e2e-config-"));
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  // mock 插件包：契约正确的 package.json（name = 目录 id）+ 一条 prompt 命令
  const cmdDir = path.join(dataDir, "plugins", "demo", "1.0.0", "commands");
  await fs.mkdir(cmdDir, { recursive: true });
  await fs.writeFile(
    path.join(dataDir, "plugins", "demo", "1.0.0", "package.json"),
    JSON.stringify({ name: "demo", version: "1.0.0", description: "demo commands" }),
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
            mockUsage({ inputTokens: 10, outputTokens: 5 }),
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

test("command menu: two groups, filter, pick fills, submit expands and sends (criteria 5/6/7)", async ({
  page,
}) => {
  const { server, stop } = await startServerWithCommands();
  try {
    await page.goto(server.url);
    const area = page.getByTestId("composer-input");
    await expect(area).toBeVisible({ timeout: 20_000 });

    // `/` 起手 → 菜单两区：命令区（builtin plugin + 包命令 deploy）。
    // 慢机加固（R166 家规同款，CI 51585780934 实锤）：菜单首开依赖 commands 目录首拉
    // （建会话 + 装配 + 扫描），慢机可超默认 10s——短等一次未现身则重 fill 再给足 30s
    await area.fill("/");
    try {
      await expect(page.locator(MENU)).toBeVisible({ timeout: 3_000 });
    } catch {
      await area.fill("/");
      await expect(page.locator(MENU)).toBeVisible({ timeout: 30_000 });
    }
    // 锚定正则：内建 /plugin 行（随包知识技能更名 /henira-doc 后不再共前缀）——模糊
    // getByText 撞 strict mode、exact 又被 action 徽章内嵌破坏（行名 span =
    // "/plugin回车执行"），行级锚定 ^\/plugin(?![-A-Za-z0-9]) 才是唯一内建行；
    // 知识技能行 ^\/henira-doc
    const pluginRow = page
      .locator(MENU)
      .locator(".henira-command-menu-row")
      .filter({
        hasText: /^\/plugin(?![-A-Za-z0-9])/,
      });
    await expect(pluginRow).toBeVisible();
    await expect(
      page
        .locator(MENU)
        .locator(".henira-command-menu-row")
        .filter({ hasText: /^\/deploy/ }),
    ).toBeVisible();
    await expect(
      page
        .locator(MENU)
        .locator(".henira-command-menu-row")
        .filter({ hasText: /^\/henira-doc/ }),
    ).toBeVisible();
    await expect(page.locator(MENU).getByText(zh["commandMenu.commands"] ?? "命令")).toBeVisible();
    await page.screenshot({ path: "artifacts/commands-menu-open.png" });

    // 前缀过滤收窄：/dep → deploy 在、plugin 不在
    await area.fill("/dep");
    await expect(page.locator(MENU).getByText("/deploy")).toBeVisible();
    await expect(
      page
        .locator(MENU)
        .locator(".henira-command-menu-row")
        .filter({ hasText: /^\/plugin/ }),
    ).toHaveCount(0);

    // 部分名 Enter = 选中回填（/deploy + 空格），不开回合
    await area.press("Enter");
    // toHaveText 会 trim 尾空格——「/名 + 空格」回填的尾空格走 textContent 轮询（§3.4 修订断言面）
    await expect.poll(async () => area.evaluate((el) => el.textContent ?? "")).toBe("/deploy ");

    // 补参提交 → REST expand → 展开文本直发（prompt 收展开文本，草稿清空）
    const posts: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/prompt")) {
        posts.push(req.postData() ?? "");
      }
    });
    await area.fill("/deploy staging");
    await area.press("Enter");
    await expect(area).toHaveText("");
    await expect.poll(() => posts.join(" ")).toContain("Deploy the demo service to staging.");
    // 展示/模型面分离（整体审查批锁）：text = 用户原文、modelText = 合成文——两字段分别断言
    const bodies = posts.map((p) => JSON.parse(p) as { text?: string; modelText?: string });
    const lastBody = bodies[bodies.length - 1];
    expect(lastBody?.text).toBe("/deploy staging");
    expect(lastBody?.modelText).toBe("Deploy the demo service to staging.");
    // 界面用户行显示原文（非合成文本）
    await expect(page.getByText("/deploy staging").first()).toBeVisible();
    await expect(page.getByText("mock reply")).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: "artifacts/commands-expanded-turn.png" });
  } finally {
    await stop();
  }
});

// fixme（e2e 环境缺口，非产物缺陷——2026-12-16 所有者活体验证中段词段触发与展开全部
// 正常）：合成键盘打不出「真人 CJK 输入 + 光标移动」路径——fill/insertText/type(+delay)
// 三种合成输入菜单均不弹（疑与合成输入在 contenteditable 装饰层的光标/组合语义差异有
// 关）；jsdom 锁（activeSlashSegment 直喂 caret）全绿。断言已备好，待找到能复现真人输
// 入的合成方式后去 fixme 转正。
test.fixme("inline slash segment mid-text: menu opens, expands in place, faces split (criteria 5/6)", async ({
  page,
}) => {
  const { server, stop } = await startServerWithCommands();
  try {
    await page.goto(server.url);
    const area = page.getByTestId("composer-input");
    await expect(area).toBeVisible({ timeout: 20_000 });
    const posts: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/prompt")) {
        posts.push(req.postData() ?? "");
      }
    });
    // 词段触发（三次修订）：命令不在草稿开头也弹菜单——insertText 逐字入（fill 后光标
    // 不在词段尾，词段探测依光标——活体差异）
    await area.click();
    await page.keyboard.type("帮我 /deploy staging", { delay: 120 });
    await expect(page.locator(MENU)).toBeVisible();
    await expect(page.locator(MENU).getByText("/deploy")).toBeVisible();
    await area.press("Enter"); // 完整名+参数 = 放行提交
    await expect(area).toHaveText("");
    // 分面：text = 原文整句（含前缀），modelText = 内联展开合成
    await expect
      .poll(() =>
        posts
          .map((p) => {
            const body = JSON.parse(p) as { text?: string; modelText?: string };
            return `${body.text ?? ""}\u241e${body.modelText ?? ""}`;
          })
          .join("\n"),
      )
      .toContain("帮我 /deploy staging\u241eDeploy the demo service to staging.");
    await expect(page.getByText("帮我 /deploy staging").first()).toBeVisible();
    await expect(page.getByText("mock reply")).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: "artifacts/commands-inline-expand.png" });
  } finally {
    await stop();
  }
});

test("action command /plugin opens settings plugins section; Esc keeps draft (criteria 7/11)", async ({
  page,
}) => {
  const { server, stop } = await startServerWithCommands();
  try {
    await page.goto(server.url);
    const area = page.getByTestId("composer-input");
    await expect(area).toBeVisible({ timeout: 20_000 });

    // Esc 关闭：草稿一字不动（盲审 P1-2 回归——原实现清掉整条草稿）
    await area.fill("/dep");
    await expect(page.locator(MENU)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(MENU)).toHaveCount(0);
    await expect(area).toHaveText("/dep");
    // 输入变化 = 新起手意图：重新敲命令菜单要能再弹（否决位复位）
    await area.fill("");
    await area.fill("/dep");
    await expect(page.locator(MENU)).toBeVisible();

    // /plugin（action）：菜单行标「回车执行」，Enter → 设置弹窗开在插件页（不发送）
    await area.fill("/plugin");
    // 草稿 "/plugin" 时内建行与 /henira-doc 技能行同屏（commands 区在前、highlight 首行
    // = 内建，Enter 语义不变；更名后两者不再共前缀）；断言只锁内建行在场（锚定正则同上）
    await expect(
      page
        .locator(MENU)
        .locator(".henira-command-menu-row")
        .filter({ hasText: /^\/plugin(?![-A-Za-z0-9])/ }),
    ).toBeVisible();
    await area.press("Enter");
    await expect(page.locator(".henira-overlay")).toBeVisible({ timeout: 10_000 });
    await expect(
      page
        .locator(".henira-overlay")
        .getByRole("heading", { name: zh["settings.plugins.pageTitle"] ?? "插件" }),
    ).toBeVisible(); // f3fad65 起页面含「创建插件/内置插件」等多处含「插件」字样——断言收 Heading
    await expect(area).toHaveText(""); // action 执行后草稿清空、无回合
  } finally {
    await stop();
  }
});
