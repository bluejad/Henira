// 附件全链 e2e（D-108 批 4，attachment.md §3 测试清单的离线段）：+ 钮菜单真 UI 上传 →
// 输入卡附件行卡片（uploading→ready）→ 发送（句柄文本进账本）→ 消息附件行（缩略块直链 +
// 文件胶囊）→ 点文件胶囊右栏预览（attachments/ 前缀走内容端点桥，不撞 cwd 围栏）→
// reload 回放（缩略图从 attachments/ 重新水合）→ 草稿 ✕ 删除对称（盘上副本同步消失）。
// 持久化段（2026-12-25 补齐批）：草稿附件随 uiState 落盘，刷新后回显。
// 服务端 = 进程内真 server + mock LLM（单轮文本收尾）；粘贴 / 拖拽留人工活体（attachment.md §4 判据 1）。
// 选择器取 zh 字典。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockFinish, mockLlm, mockText, mockUsage } from "@henira/llm-mock";
import { zh } from "@henira/plugin-web-ui";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, type Page, test } from "@playwright/test";
import { sendPrompt } from "./send-prompt.js";

const ARTIFACTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "artifacts");

async function shot(page: Page, name: string): Promise<void> {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name) });
}

/** 任一 ui-state.json 已带上 draftAttachments（持久化段前置等待——防抖 500ms 未落盘就
 *  reload 会假红；落盘判据读盘不走 UI） */
async function uiStateHasDraftAttachments(dataDir: string): Promise<boolean> {
  const root = path.join(dataDir, "projects");
  let hit = false;
  async function walk(dir: string): Promise<void> {
    if (hit) return;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === "ui-state.json") {
        const raw = await fs.readFile(full, "utf8");
        if (raw.includes("draftAttachments")) hit = true;
        return;
      }
      if (entry.isDirectory()) await walk(full);
    }
  }
  await walk(root);
  return hit;
}

/** 会话目录的 attachments/ 全量 id 集（删除对称断言用：✕ 后少一个） */
async function attachmentIds(dataDir: string): Promise<string[]> {
  const root = path.join(dataDir, "projects");
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.name === "attachments" && entry.isDirectory()) {
        out.push(...(await fs.readdir(full)));
        return;
      }
      if (entry.isDirectory()) await walk(full);
    }
  }
  await walk(root);
  return out.sort();
}

async function startServer(): Promise<{
  server: HeniraServer;
  dataDir: string;
  stop: () => Promise<void>;
}> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-attach-e2e-"));
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({ version: 1, model: "mock/mock-1" }),
    "utf8",
  );
  const mock = mockLlm([
    [
      mockText("attachments flow complete"),
      mockUsage({ inputTokens: 1, outputTokens: 1 }),
      mockFinish("stop"),
    ],
  ]);
  const server = await createServer({
    dataDir,
    globalDir,
    llm: { name: "llm", start: () => mock.service },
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

test("attachments flow: upload via + menu → composer rail → send → message row → preview → reload → draft discard", async ({
  page,
}) => {
  const { server, dataDir, stop } = await startServer();
  try {
    // 素材：一张真 1×1 PNG（灯箱 <img> 要可解码——纯 magic 头解码失败=零尺寸=hidden）
    // + 一个文本文件（预览桥取文本）
    const pngPath = path.join(dataDir, "fix.png");
    await fs.writeFile(
      pngPath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const txtPath = path.join(dataDir, "notes.txt");
    await fs.writeFile(txtPath, "attachment body text", "utf8");

    await page.goto(server.url);
    await expect(page.getByTestId("composer-input")).toBeVisible({ timeout: 30_000 });

    // + 钮上拉菜单 → 「文件…」→ 隐藏 multiple input 喂两文件
    await page.getByRole("button", { name: zh["composer.attach.add"] }).click();
    await page.getByRole("menuitem", { name: zh["composer.attach.menuFile"], exact: true }).click();
    const picker = page.locator('input[type="file"][multiple]');
    await picker.setInputFiles([pngPath, txtPath]);

    // 附件行两卡就位（ready 态——XHR 上传到真端点落盘）
    const rail = page.getByTestId("attach-rail");
    await expect(rail).toBeVisible({ timeout: 20_000 });
    await expect(rail.locator(".henira-attach-thumb")).toHaveCount(1);
    await expect(rail.locator(".henira-attach-pill")).toHaveCount(1);
    await expect(rail.locator(".henira-attach-state")).toHaveCount(0); // uploading 条已退场

    // 草稿媒体缩略块点击开全屏查看器（滚轮缩放——scale 变化断言；Esc 关）
    await rail.locator(".henira-attach-thumb").click();
    const viewerImg = page.locator(".henira-img-viewer img");
    await expect(viewerImg).toBeVisible();
    await page.mouse.move(640, 400);
    // computed transform 序列化成 matrix(...)抓不到 scale——读内联 style（React 写入的原样）
    const scaleOf = (): Promise<string> =>
      page
        .locator(".henira-img-viewer-surface")
        .evaluate((el) => /scale\(([\d.]+)\)/.exec(el.style.transform)?.[1] ?? "?");
    const scaleBefore = await scaleOf();
    await page.mouse.wheel(0, -240);
    await expect.poll(scaleOf, { timeout: 5_000 }).not.toBe(scaleBefore); // 滚轮缩放生效（向上=放大）
    await page.keyboard.press("Escape");
    await expect(page.locator(".henira-img-viewer")).toHaveCount(0);

    // 持久化（2026-12-25 补齐批「文字记住了附件也要记住」）：刷新后草稿附件按
    // uiState.draftAttachments 回显（盘上副本本来就在——恢复的是显示条目）
    await expect
      .poll(async () => uiStateHasDraftAttachments(dataDir), { timeout: 10_000 })
      .toBe(true);
    await page.reload();
    await expect(page.getByTestId("composer-input")).toBeVisible({ timeout: 30_000 });
    await expect(rail.locator(".henira-attach-thumb")).toHaveCount(1);
    await expect(rail.locator(".henira-attach-pill")).toHaveCount(1);
    await expect(rail.locator(".henira-attach-pill")).toContainText("notes.txt");

    // 草稿删除对称（判据 3 前半）：先备一个第三文件，✕ 后盘上少一个 id
    await page.getByRole("button", { name: zh["composer.attach.add"] }).click();
    await page.getByRole("menuitem", { name: zh["composer.attach.menuFile"], exact: true }).click();
    const draftPath = path.join(dataDir, "draft.txt");
    await fs.writeFile(draftPath, "to be discarded", "utf8");
    await picker.setInputFiles([draftPath]);
    await expect(rail.locator(".henira-attach-pill")).toHaveCount(2, { timeout: 20_000 });
    const beforeDiscard = await attachmentIds(dataDir);
    expect(beforeDiscard.length).toBe(3);
    await rail.locator(".henira-attach-pill").last().locator(".henira-attach-remove").click();
    await expect(rail.locator(".henira-attach-pill")).toHaveCount(1);
    // ✕ 后 UI 计数同步落、DELETE XHR 异步在途——盘上断言用 poll（审查批加固：直读有竞态）
    await expect
      .poll(async () => (await attachmentIds(dataDir)).length, { timeout: 10_000 })
      .toBe(2);

    // 发送（先传后发——rail 引用随 prompt 透传）→ mock 回合收尾
    await sendPrompt(page, "check my attachments");
    await expect(page.getByText("attachments flow complete")).toBeVisible({ timeout: 20_000 });

    // 消息附件行（dsh 拓扑：气泡外上方）：单图 singleFit 大图（长边 ≤240）、文件胶囊带 KB 元信息
    const row = page.locator(".henira-msg-attach");
    await expect(row.first()).toBeVisible();
    const thumb = page.locator(".henira-msg-attach-thumb");
    await expect(thumb).toHaveCount(1);
    // 单图 = <img> 直链（singleFit 尺寸内联在按钮 style 上）
    const thumbImg = thumb.locator("img");
    await expect(thumbImg).toHaveCount(1);
    await expect(thumbImg).toHaveAttribute("src", /attachments\/[^/]+\/content/);
    // singleFit 回归锁：不超原尺寸放大（夹具真 1×1 PNG → singleFit 内联 1px；
    // getBoundingClientRect 会把 1px 边框算成 2-3px，断言内联 style 才是精确值）
    await expect
      .poll(
        async () => {
          return thumb.evaluate((el) => {
            const img = el.querySelector("img");
            return img !== null && img.naturalWidth > 0 ? el.style.width : "pending";
          });
        },
        { timeout: 10_000 },
      )
      .toBe("1px");
    // 基线干扰回归锁（白块事故 2026-12-25）：thumb 是 <button>——前缀必须压过基线
    expect(
      await thumb.evaluate((el) => {
        const cs = getComputedStyle(el);
        return `${cs.paddingTop}/${cs.backgroundColor !== "rgba(0, 0, 0, 0)" ? "bg" : "transparent"}`;
      }),
    ).toBe("0px/bg");
    const pill = page.locator(".henira-msg-attach-pill");
    await expect(pill).toHaveCount(1);
    await expect(pill).toContainText("notes.txt");
    await shot(page, "01-attachments-message-row.png");
    // 消息缩略块点击全屏查看器（发送后归消息——无删除钮，点图全屏可缩放）
    await thumb.click();
    await expect(page.locator(".henira-img-viewer img")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".henira-img-viewer")).toHaveCount(0);

    // 点文件胶囊 → 右栏预览 tab：附件桥（内容端点文本，不撞 cwd 围栏）
    await pill.click();
    await expect(page.locator(".henira-right-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".henira-right-preview .henira-preview-text")).toHaveText(
      "attachment body text",
      { timeout: 10_000 },
    );
    await shot(page, "02-attachments-preview.png");

    // 重启回放（判据 2 离线版）：刷新重建快照，消息附件行仍在、缩略图重新水合
    await page.reload();
    await expect(page.getByText("attachments flow complete")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".henira-msg-attach-thumb")).toHaveCount(1);
    await expect(page.locator(".henira-msg-attach-thumb img")).toHaveAttribute(
      "src",
      /attachments\/[^/]+\/content/,
    );
    await expect(page.locator(".henira-msg-attach-pill")).toHaveCount(1);

    // 发送后无删除入口（判据 3 后半）：消息行胶囊上没有 ✕
    await expect(page.locator(".henira-msg-attach-pill .henira-attach-remove")).toHaveCount(0);

    // 文件夹胶囊点击（2026-12-25 补齐批「点了要反应」）：UI 无文件夹草稿注入路（IAB/Playwright
    // 都造不出 webkitRelativePath），走真 REST 全链——admit 文件夹 → prompt 带 ref（confirm
    // 进账本）→ 消息行文件夹胶囊 → 点击右栏「暂不支持预览」（预览桥 folder 分支）。
    // mock 只编排了一轮——第二轮 prompt 的模型回复不参与断言（失败也不影响用户行落账）。
    const sessionId = await page.evaluate(async () => {
      const list = (await (await fetch("/api/sessions")).json()) as Array<{ id: string }>;
      return list[0].id;
    });
    const folder = (await page.evaluate(async (sid) => {
      const fd = new FormData();
      fd.append("folder", "live-pkg");
      fd.append("a.txt", new File(["pkg-a"], "a.txt", { type: "text/plain" }));
      fd.append("sub/b.txt", new File(["pkg-b"], "b.txt", { type: "text/plain" }));
      const res = await fetch(`/api/sessions/${sid}/attachments`, { method: "POST", body: fd });
      return res.json() as Promise<{ path: string; name: string; files: number }>;
    }, sessionId)) as { path: string; name: string; files: number };
    expect(folder.files).toBe(2);
    await page.evaluate(
      async ({ sid, ref }) => {
        await fetch(`/api/sessions/${sid}/prompt`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "文件夹胶囊点击", attachments: [ref] }),
        });
      },
      { sid: sessionId, ref: { path: folder.path, name: folder.name } },
    );
    const folderPill = page.locator(".henira-msg-attach-pill", { hasText: "live-pkg" });
    await expect(folderPill).toHaveCount(1, { timeout: 20_000 });
    await expect(folderPill).toContainText("2 个文件");
    await folderPill.click();
    await expect(page.locator(".henira-right-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".henira-right-preview")).toContainText(zh["preview.unsupported"]);
    await shot(page, "03-attachments-folder-unsupported.png");
  } finally {
    await stop();
  }
});
