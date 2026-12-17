// 排队胶囊 → 面板的共用操作（2026-12-14 改版：原常驻排队卡改为胶囊 + 点击展开）。
// 默认收起：入队后断言条目行 / 徽章 / 行操作之前，先等胶囊出现并点开。
// 用例末尾「面板退场」的断言仍用 list locator 的 toHaveCount(0)——队列清空即整个胶囊消失。

import { zh } from "@henira/plugin-web-ui";
import { expect, type Locator, type Page } from "@playwright/test";

/** 展开排队面板并返回其中的条目列表（role=list）。调用前胶囊必须已在（有可见队列条目 + 活跃态）。 */
export async function openQueuePanel(page: Page): Promise<Locator> {
  const pill = page.locator(".henira-queue-pill");
  await expect(pill).toBeVisible();
  if ((await pill.getAttribute("aria-expanded")) !== "true") {
    await pill.click();
  }
  const panel = page.getByRole("list", { name: zh["composer.queue.title"] });
  await expect(panel).toBeVisible();
  return panel;
}
