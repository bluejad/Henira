// 插件 UI 装载 e2e（批 C 真浏览器闭环）：目录发现 → 动态 import + import map 共享 React →
// apply(ctx) 渲染 → 盘上新版本目录经服务端哨兵 + plugins.changed 帧自动重装（不刷新页面）→ 停用消失 →
// 安全模式不装载 → 崩溃件隔离。断言走 data 属性；轮询等待 timeout 放宽。

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockLlm } from "@henira/llm-mock";
import { zh } from "@henira/plugin-web-ui";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, type Page, test } from "@playwright/test";

const ARTIFACTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "artifacts");

async function shot(page: Page, name: string): Promise<void> {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name) });
}

/** 真第三方 UI 件：只用 react（import map → 宿主 shim）+ apply(ctx) 注册 turn.tail */
async function writeUiPlugin(
  dataDir: string,
  id: string,
  version: string,
  text: string,
): Promise<void> {
  const dir = path.join(dataDir, "plugins", id);
  await fs.mkdir(path.join(dir, "ui"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: id, version, henira: { ui: { title: id } } }),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "ui", "main.js"),
    `import React from "react";
import { jsx } from "react/jsx-runtime";

export function apply(ctx) {
  function Tail() {
    const [n] = React.useState(0);
    return jsx("div", { "data-ui-plugin": "${id}", "data-version": "${version}", "data-state": String(n), children: "${text}" });
  }
  return ctx.registerSlot("turn.tail", Tail);
}
`,
    "utf8",
  );
}

/** 渲染即抛错的崩溃件（验证 slot ErrorBoundary 隔离，不白屏） */
async function writeCrashPlugin(dataDir: string): Promise<void> {
  const dir = path.join(dataDir, "plugins", "crash-pack");
  await fs.mkdir(path.join(dir, "ui"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "crash-pack", version: "1.0.0", henira: { ui: { title: "crash" } } }),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "ui", "main.js"),
    `import { jsx } from "react/jsx-runtime";

export function apply(ctx) {
  function Boom() {
    throw new Error("intentional render crash");
  }
  return ctx.registerSlot("turn.tail", Boom);
}
`,
    "utf8",
  );
}

async function startServer(): Promise<{
  server: HeniraServer;
  dataDir: string;
  globalDir: string;
  stop: () => Promise<void>;
}> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-plugins-e2e-"));
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  const server = await createServer({
    dataDir,
    globalDir,
    llm: { name: "llm", start: () => mockLlm([]).service },
    port: 0,
  });
  return {
    server,
    dataDir,
    globalDir,
    stop: async () => {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

test("UI 插件：目录装载渲染 → 盘上直写新版本经哨兵自动重装（不刷新）→ settings 直写停用消失", async ({
  page,
}) => {
  const { server, dataDir, globalDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(server.url);
    const v1 = page.locator('[data-ui-plugin="hello-pack"][data-version="1.0.0"]');
    await expect(v1).toBeVisible({ timeout: 12000 }); // 首次拉清单 + import map 装载
    await shot(page, "01-hello-v1.png");

    // 盘上直写新版本目录（绕过 REST——git pull / 文件管理器丢包的真实路径；版本级不可变）
    // → 服务端盘上哨兵 stat 到 plugins/ 根 mtime 变 → plugins.changed 帧 → 宿主重同步
    // → dispose + 新 URL import，页面不刷新（旧形状 = 浏览器 2s 指纹轮询，已退役）
    await writeUiPlugin(dataDir, "hello-pack", "2.0.0", "HELLO-V2");
    await expect(page.locator('[data-ui-plugin="hello-pack"][data-version="2.0.0"]')).toBeVisible({
      timeout: 12000,
    });
    await expect(v1).toHaveCount(0);
    await shot(page, "02-hello-v2-no-reload.png");

    // settings.json 直写停用（同样绕过 REST）→ 哨兵 → 消失；官方界面照常在
    await fs.writeFile(
      path.join(globalDir, "settings.json"),
      JSON.stringify({
        version: 1,
        model: "mock/mock-1",
        plugins: { "hello-pack": { enabled: false } },
      }),
      "utf8",
    );
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(0, { timeout: 12000 });
    await expect(page.locator(".henira-composer")).toBeVisible();
    await shot(page, "03-disabled.png");
  } finally {
    await stop();
  }
});

test("安全模式不装载第三方 UI 件；双击 Alt 退出后装载", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(`${server.url}/?ui=safe`);
    await expect(page.getByText(zh["app.safeMode"]).first()).toBeVisible();
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(0);
    await shot(page, "04-safe-mode.png");
    // 退出安全模式（双击 Alt）→ 装载
    await page.keyboard.press("Alt");
    await page.keyboard.press("Alt");
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
  } finally {
    await stop();
  }
});

test("崩溃件隔离：该件退出渲染，官方界面与其他件照常", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await writeCrashPlugin(dataDir);
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
    // 崩溃件被 ErrorBoundary 隔离：不白屏，官方输入框在场
    await expect(page.locator(".henira-composer")).toBeVisible();
    await shot(page, "05-crash-isolated.png");
  } finally {
    await stop();
  }
});

test("管理面：设置 → 插件页 → 停用 → 插件从界面消失", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
    // 侧栏设置按钮 → 插件分区
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    await shot(page, "06-admin-plugins.png");
    // 停用开关 → REST → plugins.changed 帧 → 宿主重同步，插件从 turn.tail 消失
    await row.locator('button[role="switch"]').click();
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(0, { timeout: 12000 });
    await shot(page, "07-admin-disabled.png");
  } finally {
    await stop();
  }
});

test("插件清单零轮询（2026-12-31 轮询修复批）：空闲窗口零 plugins/sources 请求；启停动作恰一次清单重拉", async ({
  page,
}) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    // 网络面板计数：只记插件清单与 web 源两类 GET（旧形状每 2s 各一条）
    const pluginListGets: number[] = [];
    const sourceGets: number[] = [];
    page.on("request", (req) => {
      const u = new URL(req.url());
      if (req.method() !== "GET") return;
      if (u.pathname === "/api/plugins") pluginListGets.push(Date.now());
      if (u.pathname === "/api/web/sources") sourceGets.push(Date.now());
    });
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // 空闲 6s：设置页开着、宿主在线——旧形状此窗口各 ≥3 条；新形状零条
    const idleStart = pluginListGets.length + sourceGets.length;
    await page.waitForTimeout(6000);
    expect(pluginListGets.length + sourceGets.length).toBe(idleStart);
    // 启停动作（REST）→ plugins.changed 帧 → 去抖后恰一次重拉（页面 + 宿主共享同一次帧，
    // 两处各拉一次；不会按帧数成倍）
    await row.locator('button[role="switch"]').click();
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(0, { timeout: 12000 });
    await page.waitForTimeout(1500); // 去抖落定 + 在飞单飞收口
    const afterAction = pluginListGets.length + sourceGets.length;
    expect(afterAction - idleStart).toBeGreaterThanOrEqual(1);
    expect(afterAction - idleStart).toBeLessThanOrEqual(4);
    // 动作后再空闲 5s：不回落轮询
    await page.waitForTimeout(5000);
    expect(pluginListGets.length + sourceGets.length).toBe(afterAction);
    await shot(page, "14-zero-polling.png");
  } finally {
    await stop();
  }
});

test("插件清单断线自愈（2027-01-01 审查批）：设置页开着断线 → 断线期间盘上丢包 → 重连后清单自动补齐（不刷新）", async ({
  page,
  context,
}) => {
  const { server, dataDir, stop } = await startServer();
  // 页内给 /api/events 的 fetch 套一层，攥住每条事件连接的 AbortController——测试从页面内掐断
  // 当前 SSE（= 连接被重置，休眠唤醒 / serve 重启的真实形状：旧连接必死）。只用
  // context.setOffline 不够：Chrome 的离线仿真对已建立的流是黑洞悬挂不报错，客户端要等
  // 30s 字节看门狗才发现（探针实锚：离线 10s 零次重连请求）
  await page.addInitScript(() => {
    const orig = window.fetch.bind(window);
    const controllers: AbortController[] = [];
    (window as unknown as { __eventsControllers: AbortController[] }).__eventsControllers =
      controllers;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const target =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const signal = init?.signal;
      if (target.includes("/api/events") && signal != null) {
        const ctl = new AbortController();
        signal.addEventListener("abort", () => ctl.abort(signal.reason), { once: true });
        controllers.push(ctl);
        return orig(input, { ...init, signal: ctl.signal });
      }
      return orig(input, init);
    };
  });
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    await expect(page.locator('[data-plugin-id="hello-pack"]')).toBeVisible({ timeout: 8000 });
    // 断线：离线拦住重连 + 掐断当前 SSE——客户端报错退避重连；服务端订阅者归零、哨兵随之停
    await context.setOffline(true);
    await page.evaluate(() => {
      (window as unknown as { __eventsControllers: AbortController[] }).__eventsControllers
        .at(-1)
        ?.abort();
    });
    // 断线期间往盘上丢一个新包（git pull / 文件管理器的真实路径）：此刻既无 REST 帧（没走
    // REST）也无哨兵帧（没人订阅）——这一帧谁都不会发，全局信号帧又是 volatile 不补发。
    // 审查批前的形状：设置页就此停在旧清单直到下一次插件变化；现在靠宿主重连补发那一帧
    await writeUiPlugin(dataDir, "late-pack", "1.0.0", "LATE-V1");
    await page.waitForTimeout(2600); // 越过一个哨兵周期：断线窗口里清单确实停在旧状态
    await expect(page.locator('[data-plugin-id="late-pack"]')).toHaveCount(0);
    await context.setOffline(false);
    // 重连 → connected → 宿主向本地订阅者补发 plugins.changed → 设置页去抖重载 → 新包上列表
    await expect(page.locator('[data-plugin-id="late-pack"]')).toBeVisible({ timeout: 20000 });
    // 宿主自己那条消费路同样在重连后重同步：新 UI 件装载（页面没刷新——hello-pack 旧件还在）
    await expect(page.locator('[data-ui-plugin="late-pack"]')).toBeVisible({ timeout: 12000 });
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(1);
    await shot(page, "15-reconnect-resync.png");
  } finally {
    await context.setOffline(false);
    await stop();
  }
});

test("管理面：点行空白处下钻 + 点开关留列表（整行命中面回归锁，2026-12-23）", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toBeVisible({ timeout: 12000 });
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // 整行命中面（f2839e0 曾缩回箭头一圈，jsdom 测不出）：点行左缘空白处 → 下钻
    await row.click({ position: { x: 24, y: 24 } });
    const detail = page.locator('[data-plugin-detail="hello-pack"]');
    await expect(detail).toBeVisible({ timeout: 8000 });
    await detail.getByRole("button", { name: zh["settings.plugins.detailBack"] }).click();
    await expect(row).toBeVisible({ timeout: 8000 });
    // 点开关 → 留在列表不误下钻，且插件确实停用（宿主轮询后从界面消失）
    await row.locator('button[role="switch"]').click();
    await expect(detail).toHaveCount(0);
    await expect(page.locator('[data-ui-plugin="hello-pack"]')).toHaveCount(0, { timeout: 12000 });
  } finally {
    await stop();
  }
});

test("管理面：返回列表回到点进去的位置（两支常驻滚动保留，2026-12-23）", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    // 造一排包把列表撑到可滚
    for (let i = 0; i < 30; i += 1) {
      await writeUiPlugin(dataDir, `filler-pack-${i}`, "1.0.0", `FILLER-${i}`);
    }
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await page.goto(server.url);
    await expect(page.locator('[data-ui-plugin="filler-pack-0"]')).toBeVisible({ timeout: 12000 });
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const listPane = page.locator(".henira-plugin-list-pane");
    await expect(listPane).toBeVisible({ timeout: 8000 });
    // 等列表行本身进 DOM（设置页清单异步拉取，UI 件可见≠行已渲染）
    await expect(page.locator('[data-plugin-id="filler-pack-0"]')).toBeVisible({ timeout: 8000 });
    // 列表滚到 400，取视口内完整可见的行来点（行已全可见，playwright 不会再自动滚动）
    await listPane.evaluate((el) => {
      el.scrollTop = 400;
    });
    const visibleId = await page.evaluate(() => {
      const pane = document.querySelector(".henira-plugin-list-pane");
      if (pane === null) return null;
      const paneRect = pane.getBoundingClientRect();
      for (const rowEl of Array.from(pane.querySelectorAll("[data-plugin-id]"))) {
        const r = rowEl.getBoundingClientRect();
        if (r.top >= paneRect.top && r.bottom <= paneRect.bottom && r.height > 0) {
          return rowEl.getAttribute("data-plugin-id");
        }
      }
      return null;
    });
    expect(visibleId).not.toBeNull();
    expect(visibleId).not.toBeNull();
    const row = page.locator(`[data-plugin-id="${visibleId}"]`);
    await row.click({ position: { x: 24, y: 24 } });
    const detail = page.locator(`[data-plugin-detail="${visibleId}"]`);
    await expect(detail).toBeVisible({ timeout: 8000 });
    // 返回 → 列表 pane 滚动位置原样保留（不强制跳顶；display:none 期间 Chrome 保值）
    await detail.getByRole("button", { name: zh["settings.plugins.detailBack"] }).click();
    await expect(row).toBeVisible({ timeout: 8000 });
    expect(await listPane.evaluate((el) => el.scrollTop)).toBe(400);
  } finally {
    await stop();
  }
});

test("管理面：版本只读（D-112 版本钉退役锁）+ 数据区占用/删除", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    await writeUiPlugin(dataDir, "hello-pack", "2.0.0", "HELLO-V2");
    // 数据区：两文件共 7 字节（管理面显示占用，删除为独立动作）
    const pluginData = path.join(dataDir, "plugins-data", "hello-pack");
    await fs.mkdir(path.join(pluginData, "sub"), { recursive: true });
    await fs.writeFile(path.join(pluginData, "a.txt"), "12345", "utf8");
    await fs.writeFile(path.join(pluginData, "sub", "b.txt"), "12", "utf8");

    await page.goto(server.url);
    // 缺省 = 最高版本（旧形状存量双版本可读；D-112 起新装一律 flat 一盘一份）
    await expect(page.locator('[data-ui-plugin="hello-pack"][data-version="2.0.0"]')).toBeVisible({
      timeout: 12000,
    });
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // 版本钉退役（D-112）：多版本存量也只读展示——下拉不再存在（复活照样抓）
    await expect(row.locator(".henira-plugin-version .henira-select-trigger")).toHaveCount(0);
    await expect(row.getByText("v2.0.0")).toBeVisible({ timeout: 8000 });
    await shot(page, "09-admin-version-readonly.png");
    // 下钻详情 → 数据区占用可见
    await row.click({ position: { x: 24, y: 24 } }); // 点行下钻（2026-12-23 去可视箭头：整行命中面）
    const detail = page.locator('[data-plugin-detail="hello-pack"]');
    await expect(detail.getByText(/2 个文件/)).toBeVisible({ timeout: 8000 });
    await shot(page, "08-admin-version-data.png");

    // 删除数据 → 界面内确认弹窗（非浏览器原生 dialog）→ API 查 exists=false
    await detail.getByRole("button", { name: zh["settings.plugins.dataDelete"] }).click();
    const dataConfirm = page.getByRole("dialog", {
      name: zh["settings.plugins.dataDeleteTitle"],
    });
    await expect(dataConfirm).toBeVisible();
    await expect(dataConfirm).toContainText(zh["settings.plugins.dataDeleteConfirm"]);
    await shot(page, "09b-admin-data-delete-confirm.png");
    await dataConfirm.getByRole("button", { name: zh["settings.plugins.dataDelete"] }).click();
    await expect(dataConfirm).toHaveCount(0);
    await expect
      .poll(
        async () => {
          const info = (await (
            await fetch(`${server.url}/api/plugins/hello-pack/data`)
          ).json()) as { exists: boolean };
          return info.exists;
        },
        { timeout: 8000 },
      )
      .toBe(false);
    // 磁盘真值：数据区目录本身也已被删（API exists 就来自这次 stat）
    await expect
      .poll(async () => {
        try {
          await fs.stat(pluginData);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
    await shot(page, "10-admin-data-deleted.png");
  } finally {
    await stop();
  }
});

test("管理面：卸载默认保留数据区（D-029）", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    const pluginData = path.join(dataDir, "plugins-data", "hello-pack");
    await fs.mkdir(pluginData, { recursive: true });
    await fs.writeFile(path.join(pluginData, "state.json"), "{}", "utf8");

    await page.goto(server.url);
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // 卸载住详情页（2026-12-22 两级下转）：先下钻
    await row.click({ position: { x: 24, y: 24 } }); // 点行下钻（2026-12-23 去可视箭头：整行命中面）
    const detail = page.locator('[data-plugin-detail="hello-pack"]');
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
    const removeConfirm = page.getByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    await expect(removeConfirm).toBeVisible();
    await expect(removeConfirm).toContainText(zh["settings.plugins.removeConfirm"]);
    await expect(removeConfirm.getByRole("checkbox")).not.toBeChecked(); // 默认保留数据区
    await expect(removeConfirm).toContainText(zh["settings.plugins.removeKeepDataHint"]);
    await expect(removeConfirm).toContainText("1 个文件");
    await shot(page, "10b-admin-uninstall-confirm.png");
    await removeConfirm.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
    await expect(row).toHaveCount(0, { timeout: 8000 });
    // 卸载只删版本目录；数据区仍在
    const info = (await (await fetch(`${server.url}/api/plugins/hello-pack/data`)).json()) as {
      exists: boolean;
    };
    expect(info.exists).toBe(true);
    // 显式删数据（独立动作）
    const removed = await fetch(`${server.url}/api/plugins/hello-pack/data`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    await shot(page, "11-admin-uninstall-keep-data.png");
  } finally {
    await stop();
  }
});

test("管理面：卸载勾选「同时删除数据区」→ 数据区随包清掉", async ({ page }) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeUiPlugin(dataDir, "hello-pack", "1.0.0", "HELLO-V1");
    const pluginData = path.join(dataDir, "plugins-data", "hello-pack");
    await fs.mkdir(pluginData, { recursive: true });
    await fs.writeFile(path.join(pluginData, "state.json"), "{}", "utf8");

    await page.goto(server.url);
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hello-pack"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // 卸载住详情页（2026-12-22 两级下转）：先下钻
    await row.click({ position: { x: 24, y: 24 } }); // 点行下钻（2026-12-23 去可视箭头：整行命中面）
    const detail = page.locator('[data-plugin-detail="hello-pack"]');
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
    const removeConfirm = page.getByRole("dialog", {
      name: zh["settings.plugins.removeTitle"],
    });
    await expect(removeConfirm).toBeVisible();
    const deleteDataCheckbox = removeConfirm.getByRole("checkbox");
    await expect(deleteDataCheckbox).toBeVisible();
    await expect(deleteDataCheckbox).not.toBeChecked();
    await deleteDataCheckbox.check();
    await expect(deleteDataCheckbox).toBeChecked();
    await shot(page, "10c-admin-uninstall-delete-data.png");
    await removeConfirm.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
    await expect(row).toHaveCount(0, { timeout: 8000 });
    await expect
      .poll(
        async () => {
          const info = (await (
            await fetch(`${server.url}/api/plugins/hello-pack/data`)
          ).json()) as { exists: boolean };
          return info.exists;
        },
        { timeout: 8000 },
      )
      .toBe(false);
    // 磁盘真值：数据区目录与插件目录都已不在
    await expect
      .poll(async () => {
        try {
          await fs.stat(pluginData);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
    await expect
      .poll(async () => {
        try {
          await fs.stat(path.join(dataDir, "plugins", "hello-pack"));
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
  } finally {
    await stop();
  }
});

/** 界面资产包（2026-12-23 详情页分段回归锁）：ui.title 单槽界面件 + 主题（首注释描述）+ 语言 */
async function writeAssetPack(dataDir: string): Promise<void> {
  const dir = path.join(dataDir, "plugins", "asset-e2e");
  await fs.mkdir(path.join(dir, "ui"), { recursive: true });
  await fs.mkdir(path.join(dir, "themes"), { recursive: true });
  await fs.mkdir(path.join(dir, "locales"), { recursive: true });
  await fs.mkdir(path.join(dir, "prompts"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "asset-e2e",
      version: "1.0.0",
      henira: {
        ui: {
          entry: "ui/main.js",
          title: "E2E-UI-TITLE",
          slots: [{ name: "sidebar.right.tab", description: "E2E-SLOT-DESC 右栏计时 tab" }],
        },
        sections: [{ dir: "prompts", title: "E2E-SECTION-TITLE", description: "E2E-SECTION-DESC" }],
      },
    }),
    "utf8",
  );
  await fs.writeFile(path.join(dir, "prompts", "meeting.md"), "# meeting opener\n", "utf8");
  await fs.writeFile(
    path.join(dir, "ui", "main.js"),
    "export function apply() {\n  return () => {};\n}\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "themes", "ocean.css"),
    '/* E2E-THEME-DESC：深海蓝绿档。结构同官方 tokens。 */\n.henira-app[data-theme="ocean"] { --henira-bg: #0e1c24; }\n',
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "locales", "zh-Hant.json"),
    JSON.stringify({ "app.title": "Henira" }),
    "utf8",
  );
}

test("管理面详情：界面件行=ui.title 人话先行 + 主题/语言段（2026-12-23 行语法）", async ({
  page,
}) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeAssetPack(dataDir);
    await page.goto(server.url);
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="asset-e2e"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    await row.click({ position: { x: 24, y: 24 } });
    const detail = page.locator('[data-plugin-detail="asset-e2e"]');
    await expect(detail).toBeVisible();
    // 界面件行（终形）：第一行人话名、第二行包作者描述；槽位键=开发面地址不上行
    const uiRow = detail.locator('[data-slot="sidebar.right.tab"]');
    await expect(uiRow).toBeVisible();
    await expect(uiRow).toContainText("E2E-UI-TITLE");
    await expect(uiRow).toContainText("E2E-SLOT-DESC");
    await expect(uiRow).not.toContainText("sidebar.right.tab");
    // 主题段：stem + CSS 首注释首句（到第一个句号）
    const themeRow = detail.locator('[data-theme-name="ocean"]');
    await expect(themeRow).toBeVisible();
    await expect(themeRow).toContainText("E2E-THEME-DESC：深海蓝绿档");
    // 语言段：Intl.DisplayNames 人话名（简体 UI 口径）+ 标记 mono
    const langRow = detail.locator('[data-lang="zh-Hant"]');
    await expect(langRow).toBeVisible();
    await expect(langRow).toContainText("繁体中文");
    await expect(langRow).toContainText("zh-Hant");
    // 词表外声明段（用户裁：文件名零意义）：标题+描述即全部，无详情不可点
    const sectionRow = detail.locator('[data-section-dir="prompts"]');
    await expect(sectionRow).toContainText("E2E-SECTION-TITLE");
    await expect(sectionRow).toContainText("E2E-SECTION-DESC");
    await expect(sectionRow).not.toContainText("meeting.md");
    await expect(sectionRow.locator(".henira-plugin-click-row")).toHaveCount(0);
  } finally {
    await stop();
  }
});

/** npm pack 对本地目录打包（真 tarball 产出——npm fixture 的包体来源；install.test 同款）。
 *  Windows 上 .cmd shim 必须走 shell（Node ≥18.20 对 .cmd 直接 spawn 抛 EINVAL） */
async function npmPack(dir: string, dest: string): Promise<string> {
  await fs.mkdir(dest, { recursive: true });
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn("npm", ["pack", dir, "--pack-destination", dest, "--json"], {
      shell: process.platform === "win32",
    });
    let stdout = "";
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(`npm pack exit ${code}`)),
    );
  });
  const parsed = JSON.parse(out.slice(out.indexOf("["))) as { filename: string }[];
  return path.join(dest, parsed[0]!.filename);
}

test("npm 通道全链（D-112 批 5）：本地 registry fixture 真装 @henira 包 → 行 npm 来源 + 盘上落位 → 卸载真删", async ({
  page,
}) => {
  // 两次真 npm spawn（打 fixture 包 + 表单安装）——Windows .cmd shell 起跳就数秒，
  // 缺省 30s 全局超时不够
  test.setTimeout(120_000);
  // fixture registry：真 npm pack / 真 tar，零出网（install.test 同款形状，浏览器面全链）；
  // npm spawn 经 npm_config_registry 环境变量吃 registry（npm 官方环境配置通道）
  const oldRegistry = process.env.npm_config_registry;
  let registry: Server | undefined;
  let registryUrl = "";
  let fixtureDir = "";
  try {
    fixtureDir = await fs.mkdtemp(path.join(tmpdir(), "henira-e2e-registry-"));
    const packSrc = path.join(fixtureDir, "pack-src");
    await fs.mkdir(path.join(packSrc, "skills", "greet"), { recursive: true });
    await fs.writeFile(
      path.join(packSrc, "package.json"),
      JSON.stringify({
        name: "@henira/plugin-e2e-fixture",
        version: "1.0.0",
        description: "e2e fixture pack",
        engines: { henira: "^0.4" },
      }),
      "utf8",
    );
    await fs.writeFile(
      path.join(packSrc, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greet\n---\n\nHi from npm\n",
      "utf8",
    );
    const tarball = await fs.readFile(await npmPack(packSrc, path.join(fixtureDir, "tarball")));
    const registryServer = createHttpServer((req, res) => {
      const bare = ((req.url ?? "").split("?")[0] as string).replace(/^\/@henira%2f/, "/@henira/");
      if (bare === "/@henira/plugin-e2e-fixture") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            name: "@henira/plugin-e2e-fixture",
            "dist-tags": { latest: "1.0.0" },
            versions: {
              "1.0.0": {
                name: "@henira/plugin-e2e-fixture",
                version: "1.0.0",
                dist: { tarball: `${registryUrl}/e2e-fixture-1.0.0.tgz` },
              },
            },
          }),
        );
        return;
      }
      if (bare === "/e2e-fixture-1.0.0.tgz") {
        res.writeHead(200, { "content-type": "application/x-tar" });
        res.end(tarball);
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found", code: "E404" }));
    });
    await new Promise<void>((resolve) => registryServer.listen(0, "127.0.0.1", resolve));
    const addr = registryServer.address();
    if (addr === null || typeof addr === "string") throw new Error("no port");
    registryUrl = `http://127.0.0.1:${addr.port}`;
    process.env.npm_config_registry = registryUrl;

    const { server, dataDir, stop } = await startServer();
    try {
      await page.goto(server.url);
      await page.getByRole("button", { name: zh["settings.open"] }).first().click();
      await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
      // 表单收 npm 包名（D-112 批 2 形状）→ 安装走真 spawn npm（fixture registry）
      await page.getByRole("button", { name: zh["settings.plugins.addPack"] }).click();
      const input = page.locator(".henira-plugins-install-input");
      await expect(input).toBeVisible();
      await input.fill("@henira/plugin-e2e-fixture");
      await page.getByRole("button", { name: zh["settings.plugins.addPackGo"] }).click();
      await expect(
        page.getByRole("status").filter({ hasText: zh["settings.plugins.addPackOk"] }),
      ).toBeVisible({ timeout: 30000 });
      const row = page.locator('[data-plugin-id="plugin-e2e-fixture"]');
      await expect(row).toBeVisible({ timeout: 8000 });
      await expect(row.locator(".henira-plugin-origin")).toHaveText("npm");
      await expect(row.getByText("v1.0.0")).toBeVisible();
      await shot(page, "12-npm-install-row.png");
      // 盘上真值：flat 落位 plugins/<id>/，skills/ 随包走
      expect(
        await fs.readFile(
          path.join(dataDir, "plugins", "plugin-e2e-fixture", "skills", "greet", "SKILL.md"),
          "utf8",
        ),
      ).toContain("Hi from npm");
      // 卸载全链：详情 → 确认弹窗 → 盘上真删（回落缺件，行消失）
      await row.click({ position: { x: 24, y: 24 } });
      const detail = page.locator('[data-plugin-detail="plugin-e2e-fixture"]');
      await expect(detail).toBeVisible();
      await detail.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
      const removeConfirm = page.getByRole("dialog", { name: zh["settings.plugins.removeTitle"] });
      await expect(removeConfirm).toBeVisible();
      await removeConfirm.getByRole("button", { name: zh["settings.plugins.remove"] }).click();
      await expect(row).toHaveCount(0, { timeout: 8000 });
      await expect
        .poll(async () => {
          try {
            await fs.stat(path.join(dataDir, "plugins", "plugin-e2e-fixture"));
            return true;
          } catch {
            return false;
          }
        })
        .toBe(false);
      await shot(page, "13-npm-uninstalled.png");
    } finally {
      await stop();
    }
  } finally {
    if (oldRegistry === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = oldRegistry;
    registry?.close();
    await fs.rm(fixtureDir, { recursive: true, force: true }).catch(() => {});
  }
});
