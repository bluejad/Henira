// MCP 读者 e2e（C5 真浏览器闭环，D-064；D-111 改写）：带 mcp 槽的纯内容包 + UI 件
// useResource 面板——未确认 = 面板 failed（确认前工具/泵不达）→ **设置页确认钮已退役
// （放行唯一入口=对话放行卡）**：模型 confirm → 对话卡允许 → 回合边界重挂 → 本会话
// 2s 泵 live 数据上屏。断言走 data 属性；轮询等待 timeout 放宽。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockFinish, mockLlm, mockText, mockToolCall, mockUsage } from "@henira/llm-mock";
import { zh } from "@henira/plugin-web-ui";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, type Page, test } from "@playwright/test";

const USAGE = { inputTokens: 7, outputTokens: 3 };

const ARTIFACTS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "artifacts",
  "C5-mcp",
);

async function shot(page: Page, name: string): Promise<void> {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name) });
}

/** MCP stdio 桩（手写 JSON-RPC——initialize / tools/list / tools/call echo） */
const MCP_STUB = `let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  let idx;
  while ((idx = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (line === "") continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "e", version: "1" } } }) + "\\n");
    } else if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] } }) + "\\n");
    } else if (msg.method === "tools/call") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ echo: msg.params.arguments?.text ?? null, at: 1 }) }] } }) + "\\n");
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

/** echo-mcp 包：mcp 槽（stdio 桩）+ UI 件（turn.tail 面板调 host.useResource——所有权闸
 *  绑定本插件 id） */
async function writeMcpUiPack(dataDir: string): Promise<void> {
  const dir = path.join(dataDir, "plugins", "echo-mcp", "1.0.0");
  await fs.mkdir(path.join(dir, "mcp"), { recursive: true });
  await fs.mkdir(path.join(dir, "ui"), { recursive: true });
  await fs.writeFile(path.join(dir, "stub.js"), MCP_STUB, "utf8");
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "echo-mcp", version: "1.0.0", henira: { ui: { title: "echo-mcp" } } }),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "mcp", "echo.json"),
    JSON.stringify({
      command: process.execPath,
      args: [path.join(dir, "stub.js")],
      description: "E2E-MCP-DESC",
    }),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "ui", "main.js"),
    `import { jsx } from "react/jsx-runtime";

export function apply(ctx) {
  const address = "henira-data://echo-mcp/echo/echo?args=" + encodeURIComponent(JSON.stringify({ text: "browser" }));
  function PumpPanel() {
    const snap = ctx.host.useResource(address);
    return jsx("div", {
      "data-pump-state": snap.status,
      "data-pump-text": snap.text ?? "",
      "data-pump-error": snap.error ?? "",
      children: snap.status === "live" ? "PUMP-LIVE" : snap.status.toUpperCase(),
    });
  }
  return ctx.registerSlot("turn.tail", PumpPanel);
}
`,
    "utf8",
  );
}

async function startServer(): Promise<{
  server: HeniraServer;
  dataDir: string;
  stop: () => Promise<void>;
}> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-mcp-e2e-"));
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
    llm: {
      name: "llm",
      start: () =>
        mockLlm([
          // D-111：确认动作走对话放行卡（模型 confirm → 卡 → 用户允许）
          [
            mockToolCall("mc1", "plugin_manager", '{"action":"confirm","id":"echo-mcp"}'),
            mockUsage(USAGE),
            mockFinish("tool-calls"),
          ],
          [mockText("mcp confirm flow complete"), mockUsage(USAGE), mockFinish("stop")],
        ]).service,
    },
    port: 0,
  });
  return {
    server,
    dataDir,
    stop: async () => {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

test("MCP 全链：未确认泵 failed → 对话放行卡确认 → 回合边界重挂本会话泵 live（真 stdio server）", async ({
  page,
}) => {
  const { server, dataDir, stop } = await startServer();
  try {
    await writeMcpUiPack(dataDir);
    await page.goto(server.url);
    // 第三方 UI 件装载（批 C 通道）；泵首拉 → 未确认 = 不连接 → failed 快照
    const panel = page.locator("[data-pump-state]");
    await expect(panel).toBeVisible({ timeout: 12000 });
    await expect(panel).toHaveAttribute("data-pump-state", "failed", { timeout: 10000 });
    await shot(page, "01-pump-failed-unconfirmed.png");

    // 管理面：插件页 → echo-mcp 行 → MCP 分区可见（名/待确认徽章；确认钮已退役）
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="echo-mcp"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // MCP 明示住详情页（2026-12-22 两级下转；D-111 后 = 警示行真话无确认钮）：下钻后断言
    await row.click({ position: { x: 24, y: 24 } }); // 点行下钻（2026-12-23 去可视箭头：整行命中面）
    const detail = page.locator('[data-plugin-detail="echo-mcp"]');
    await expect(detail).toBeVisible();
    // 2026-12-23 终形 + D-111：待确认 = 警示行（真话：指路对话放行卡）；MCP 行语法 =
    // 一行服务名 + description 第二行（写了才显）、点标题行展开整宽 JSON 块（块形=钩子
    // 命令框同款，点块本身不收拢）
    await expect(detail).toContainText(zh["settings.plugins.mcpNotice"]);
    const mcpRow = detail.locator('[data-server="echo"]');
    await expect(mcpRow).toBeVisible();
    await expect(detail).toContainText("E2E-MCP-DESC");
    await expect(mcpRow).toHaveAttribute("aria-expanded", "false");
    await mcpRow.click();
    await expect(mcpRow).toHaveAttribute("aria-expanded", "true");
    await expect(detail.locator(".henira-plugin-item-command")).toContainText("echo");
    await shot(page, "02-plugins-page-awaiting.png");
    // D-111 改约：设置页确认钮退役（放行唯一入口=对话放行卡）——退役回归锁
    const confirmButton = detail
      .locator("button")
      .filter({ hasText: zh["settings.plugins.mcpConfirm"] });
    await expect(confirmButton).toHaveCount(0);
    // 关设置弹窗（对话框头部首个按钮 = 关闭钮；aria-label 三处同名「设置」须用 dialog 作用域）
    const dialog = page.getByRole("dialog", { name: zh["settings.title"] });
    await dialog.locator("button").first().click();

    // 对话放行卡：模型 confirm（mock 轮 1）→ 卡弹 → 允许 → 确认 → 完成文本；
    // 回合边界重挂（D-105 装了就生效）→ 本会话 MCP 连接建立
    const input = page.getByTestId("composer-input");
    await expect(input).toBeVisible();
    await input.fill("enable the echo mcp server");
    await input.press("Enter");
    const card = page.getByRole("dialog", { name: zh["approval.title"] });
    await expect(card).toBeVisible({ timeout: 10000 });
    // 放行卡人话清单：外部服务段点名 echo；只有允许/拒绝两档（无 scope 档——D-111）
    await expect(card).toContainText(zh["approval.release.mcp"]);
    await expect(card).toContainText(zh["approval.release.pack"]);
    await expect(card.getByRole("button", { name: zh["approval.sessionAllow"] })).toHaveCount(0);
    await shot(page, "03-release-card.png");
    await card.getByRole("button", { name: zh["approval.allow"], exact: true }).click();
    const cardConfirm = card.getByRole("button", { name: zh["approval.confirm"] });
    if ((await cardConfirm.count()) > 0) await cardConfirm.click();
    await expect(page.getByText("mcp confirm flow complete")).toBeVisible({ timeout: 15000 });
    await shot(page, "04-confirmed.png");
    // 泵 live：回合边界重挂后本会话装配带 MCP 连接（D-105 装了就生效）——同会话 2s 泵轮询
    const deadline = Date.now() + 25000;
    let state = "";
    let errorText = "";
    while (Date.now() < deadline) {
      state =
        (await page.locator("[data-pump-state]").first().getAttribute("data-pump-state")) ?? "";
      errorText =
        (await page.locator("[data-pump-state]").first().getAttribute("data-pump-error")) ?? "";
      if (state === "live") break;
      await page.waitForTimeout(300);
    }
    if (state !== "live") {
      // 失败诊断：逐会话资源直打（分辨「没切会话」vs「新会话拿空 servers」）
      const sessions = (await (await fetch(`${server.url}/api/sessions`)).json()) as {
        id: string;
        updatedAt: number;
      }[];
      const lines: string[] = [];
      for (const s of sessions) {
        const r = await fetch(`${server.url}/api/sessions/${s.id}/resource`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            pluginId: "echo-mcp",
            address:
              "henira-data://echo-mcp/echo/echo?args=" +
              encodeURIComponent(JSON.stringify({ text: "probe" })),
          }),
        });
        lines.push(`${s.id} -> ${r.status} ${JSON.stringify(await r.json())}`);
      }
      throw new Error(
        "pump did not go live (state=" +
          state +
          ", error=" +
          errorText +
          ")\nsessions:\n" +
          lines.join("\n"),
      );
    }
    const text =
      (await page.locator("[data-pump-state]").first().getAttribute("data-pump-text")) ?? "{}";
    expect(JSON.parse(text)).toEqual({ echo: "browser", at: 1 });
    await shot(page, "05-pump-live.png");
  } finally {
    await stop();
  }
});
