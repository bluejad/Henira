// 真 key 逐形态验收（M4 判据②；HENIRA_REAL=1 门控，不进 CI）。与 real.e2e.ts 的分工：
// real.e2e 覆盖 4 个纯文本形态（markdown/代码/表格/长输出），本文件覆盖交互形态——
// 工具卡 / 审批卡 / 提问卡 / 出错回合 / 中断 / 推理块 / 用量面板 / 压缩提示，全部经
// 真 `henira serve` 链路（REST prompt → SSE → 真浏览器截图）。
//
// 设计要点：
// - 逐 prompt 显式携带 modelId / permissionMode / reasoningEffort（loop.send 按次覆盖），
//   不依赖全局 settings 漂移；UI 显示用会话 ui-state 预置。
// - 会话显式绑定：PUT /api/ui-state { lastSessionId }——UI boot 只认这个指针（R113 实锤），
//   不是「最新 updatedAt 必被选中」。
// - 每形态截图落 artifacts/real-shapes/<provider>-<shape>.png，结果汇总 results.json。
// - 模型/工具调用是否听话不作硬断言（验收对象是界面形状）；失败记 note 继续，末尾汇总。
//
// 本机用法（连已起好的 serve）：
//   HENIRA_REAL=1 HENIRA_BASE=http://127.0.0.1:18925 \
//   HENIRA_REAL_PROVIDERS="deepseek,zhipuai-coding-plan,agnes" \
//   HENIRA_REAL_MODEL="deepseek/deepseek-flash,zhipuai-coding-plan/glm-5.4,agnes/agnes-3.0-flash" \
//   npx playwright test src/real-shapes.e2e.ts --reporter=list

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test.skip(process.env.HENIRA_REAL !== "1", "真 key 形态验收：HENIRA_REAL=1 本机运行（不进 CI）");

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ARTIFACTS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "artifacts",
  "real-shapes",
);
const BASE = process.env.HENIRA_BASE ?? "";
const ONLY_PROVIDERS = process.env.HENIRA_REAL_PROVIDERS?.split(",").map((s) => s.trim());
const MODEL_OVERRIDE = new Map<string, string>(
  (process.env.HENIRA_REAL_MODEL ?? "")
    .split(",")
    .filter((s) => s.includes("/"))
    .map((s) => {
      const i = s.indexOf("/");
      return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    }),
);
/** 补拍过滤（本机用）：只跑指定形态，如 "tool,reasoning,usage" */
const SHAPES_ONLY = process.env.HENIRA_SHAPES_ONLY?.split(",").map((s) => s.trim());
const shouldRun = (shape: string): boolean =>
  SHAPES_ONLY === undefined || SHAPES_ONLY.includes(shape);

interface Row {
  kind: string;
  rowId: string;
  rowSeq: number;
  turn?: string;
  status?: string;
  requestId?: string;
  text?: string;
  message?: string;
  code?: string;
  finish?: string;
  state?: string;
  trigger?: string;
  output?: { truncated?: unknown };
  questions?: Array<{ id: string; question: string; options?: Array<{ label: string }> }>;
  name?: string;
}

interface Snap {
  state: { busy: boolean };
  rows?: Row[];
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const base = BASE;
let apiBase = "";

async function api<T>(p: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${apiBase}${p}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  return (await r.json().catch(() => null)) as T;
}

async function snapshot(id: string): Promise<Snap> {
  return api<Snap>(`/api/sessions/${id}/snapshot`);
}

async function rowsMaxSeq(id: string): Promise<number> {
  const snap = await snapshot(id);
  return (snap.rows ?? []).reduce((m, r) => Math.max(m, r.rowSeq), 0);
}

/** 等回合收口：busy=false 且基线后出现新行（避免上一回合残留的 false 被误判）。
 *  另防「prompt 刚投递、回合还没开跑」的假收口：必须先见 busy=true，或已有终态行
 *  （assistant/error）——否则 user 行一到就返回，会把下一形态塞进同一回合（agnes 实测）。 */
async function waitSettled(id: string, afterSeq: number, timeoutMs: number): Promise<Row[]> {
  const deadline = Date.now() + timeoutMs;
  let started = false;
  while (Date.now() < deadline) {
    const snap = await snapshot(id);
    started = started || snap.state.busy;
    const fresh = (snap.rows ?? []).filter((r) => r.rowSeq > afterSeq);
    const terminal = fresh.some((r) => r.kind === "assistant" || r.kind === "error");
    if (!snap.state.busy && fresh.length > 0 && (started || terminal)) {
      await sleep(400); // SSE 增量渲染到位
      return fresh;
    }
    await sleep(400);
  }
  throw new Error(`turn settle timeout (${timeoutMs}ms)`);
}

/** 等挂起卡（审批/提问）；回合已真开跑并结束且无卡 = undefined（模型没调工具，不算验收失败） */
async function waitPending(
  id: string,
  kind: "approval" | "question",
  afterSeq: number,
  timeoutMs: number,
): Promise<Row | undefined> {
  const deadline = Date.now() + timeoutMs;
  let started = false;
  while (Date.now() < deadline) {
    const snap = await snapshot(id);
    started = started || snap.state.busy;
    const pending = (snap.rows ?? []).find(
      (r) => r.kind === kind && r.status === "pending" && r.rowSeq > afterSeq,
    );
    if (pending !== undefined) return pending;
    const fresh = (snap.rows ?? []).filter((r) => r.rowSeq > afterSeq);
    const terminal = fresh.some((r) => r.kind === "assistant" || r.kind === "error");
    if (!snap.state.busy && (started || terminal)) return undefined;
    await sleep(300);
  }
  return undefined;
}

async function shot(page: import("@playwright/test").Page, name: string): Promise<void> {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `${name}.png`) });
}

/** 完成轮默认折叠（过程/工具/推理都收在「已工作」里）——截图工具卡/推理块前先展开最后一轮 */
async function expandLastTurn(page: import("@playwright/test").Page): Promise<boolean> {
  const headers = page.getByRole("button", { name: /已处理|已工作/ });
  const count = await headers.count();
  if (count === 0) return false;
  await headers
    .nth(count - 1)
    .click()
    .catch(() => {});
  await page.waitForTimeout(300);
  return true;
}

/** 发一条 prompt（显式按次覆盖）并等回合收口 */
async function runPrompt(
  page: import("@playwright/test").Page,
  id: string,
  modelId: string,
  text: string,
  opts: { permissionMode?: "ask" | "full"; reasoningEffort?: string } = {},
): Promise<Row[]> {
  const after = await rowsMaxSeq(id);
  await api(`/api/sessions/${id}/prompt`, {
    method: "POST",
    body: JSON.stringify({
      text,
      modelId,
      permissionMode: opts.permissionMode ?? "full",
      reasoningEffort: opts.reasoningEffort,
    }),
  });
  const fresh = await waitSettled(id, after, 300_000);
  await page.waitForTimeout(300);
  return fresh;
}

const PROMPTS = {
  plain: "只回复四个字：连接成功",
  markdown:
    "用 markdown 写一段自我介绍：必须包含一个二级标题、一处粗体、一个无序列表（三项）、一个链接。",
  code: "用 markdown 代码块（python）写一个快排，代码块前后各写一句说明。",
  table: "用 markdown 表格列出三种排序算法和它们的平均时间复杂度，表格含表头。",
  reasoning: "请先认真推理再回答：9.11 和 9.9 哪个大？给出两步理由，最后给结论。",
  tool: "请用 bash 工具运行 `echo acceptance-tool-ok`，然后一句话告诉我输出。",
  truncation:
    "请用 powershell 工具运行 `[string]::new('A', 60000)`，然后一句话说明输出是否被截断。",
  approval: "请用 bash 工具运行 `echo acceptance-approval-ok`，然后一句话告诉我输出。",
  question:
    "请调用 ask_user 工具问我一个问题：你更喜欢哪种排序？给出两个选项：快速排序、归并排序。等我回答后，用一句话复述我的选择。",
  interrupt: "从 1 数到 5000，每行一个数字，不要省略，不要加任何说明文字。",
  long: "从 1 数到 1500，每行一个数字，不要省略，不要加任何说明文字。",
};

interface Result {
  provider: string;
  shape: string;
  ok: boolean;
  note?: string;
}

const results: Result[] = [];

function record(provider: string, shape: string, ok: boolean, note?: string): void {
  results.push({ provider, shape, ok, ...(note === undefined ? {} : { note }) });
  console.log(
    `  ${ok ? "ok  " : "MISS"} ${provider}/${shape}${note === undefined ? "" : " — " + note}`,
  );
}

/** 从行里找工具调用/错误/完成原因，给结果一条人话备注 */
function summarize(fresh: Row[]): string {
  const err = fresh.find((r) => r.kind === "error");
  if (err !== undefined) return `error: ${String(err.message ?? "").slice(0, 60)}`;
  const tools = fresh.filter((r) => r.kind === "tool");
  const assist = fresh.filter((r) => r.kind === "assistant");
  const finish = assist.map((r) => r.finish).filter((f): f is string => typeof f === "string");
  const parts: string[] = [];
  if (tools.length > 0) parts.push(`tools=${tools.map((t) => t.name ?? "?").join(",")}`);
  if (finish.length > 0) parts.push(`finish=${[...new Set(finish)].join(",")}`);
  return parts.join(" ");
}

test("三家真 provider 经 serve 链路逐形态验收（交互形态）", async ({ page }) => {
  test.setTimeout(1_800_000);

  if (base === "") {
    throw new Error("本文件需 HENIRA_BASE 指向已起的 henira serve（避免二次拉起/端口竞态）");
  }
  apiBase = base;

  const catalog = await api<{
    providers: Record<string, { models?: Array<{ id: string }> }>;
  }>("/api/models");
  const providers = Object.keys(catalog.providers).filter(
    (p) => ONLY_PROVIDERS === undefined || ONLY_PROVIDERS.includes(p),
  );
  expect(providers.length).toBeGreaterThan(0);

  for (const provider of providers) {
    const model =
      MODEL_OVERRIDE.get(provider) ??
      catalog.providers[provider].models?.find((m) => /flash|chat|v4|glm-5|agnes-3/i.test(m.id))
        ?.id ??
      catalog.providers[provider].models?.[0]?.id;
    expect(model, `no model for ${provider}`).toBeTruthy();
    const modelId = `${provider}/${model}`;
    console.log(`\n== ${provider} (${modelId}) ==`);

    // 独立会话：cwd = 仓库根（工具能读真实文件）；ui-state 预置模型/思考档/权限
    const created = await api<{ id: string }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd: REPO }),
    });
    const id = created.id;
    await api(`/api/sessions/${id}/ui-state`, {
      method: "PUT",
      body: JSON.stringify({ model: modelId, reasoningEffort: "high", permissionMode: "ask" }),
    });
    await api("/api/ui-state", {
      method: "PUT",
      body: JSON.stringify({ lastSessionId: id }),
    });
    await page.goto(base);
    await page.waitForSelector(".henira-sessions li", { timeout: 30_000 });
    await page.waitForTimeout(800);

    try {
      // 1) 普通回答（UI 真发路径）
      if (shouldRun("plain")) {
        const area = page.getByTestId("composer-input");
        await area.fill(PROMPTS.plain);
        await area.press("Enter");
        const after = 0;
        const fresh = await waitSettled(id, after, 120_000);
        await shot(page, `${provider}-plain`);
        const ok = fresh.some((r) => r.kind === "assistant" && (r.text ?? "").includes("连接成功"));
        record(provider, "plain", ok, summarize(fresh));
      }

      // 2) markdown / 3) 代码块 / 4) 表格
      for (const [shape, text] of [
        ["markdown", PROMPTS.markdown],
        ["code", PROMPTS.code],
        ["table", PROMPTS.table],
      ] as const) {
        if (!shouldRun(shape)) continue;
        const fresh = await runPrompt(page, id, modelId, text);
        await shot(page, `${provider}-${shape}`);
        record(
          provider,
          shape,
          fresh.some((r) => r.kind === "assistant"),
          summarize(fresh),
        );
      }

      // 5) 推理块：high 档；完成轮折叠 → 先展开「已工作」，再展开思考体
      if (shouldRun("reasoning")) {
        const fresh = await runPrompt(page, id, modelId, PROMPTS.reasoning, {
          reasoningEffort: "high",
        });
        await shot(page, `${provider}-reasoning`);
        await expandLastTurn(page);
        const trigger = page.locator(".henira-reasoning-trigger").last();
        const visible = await trigger.isVisible().catch(() => false);
        if (visible) {
          await trigger.click().catch(() => {});
          await page.waitForTimeout(300);
          await shot(page, `${provider}-reasoning-open`);
        }
        record(provider, "reasoning", visible, visible ? summarize(fresh) : "no reasoning block");
      }

      // 6) 工具卡：full 模式直接跑；完成轮折叠 → 展开后截图
      if (shouldRun("tool")) {
        const fresh = await runPrompt(page, id, modelId, PROMPTS.tool);
        await expandLastTurn(page);
        await shot(page, `${provider}-tool`);
        const tool = fresh.find((r) => r.kind === "tool");
        record(provider, "tool", tool !== undefined, summarize(fresh));
      }

      // 6b) 工具输出截断（>50KB → 尾注 + spill）：真 provider 造 60K 字符输出
      if (shouldRun("truncation")) {
        const fresh = await runPrompt(page, id, modelId, PROMPTS.truncation);
        await expandLastTurn(page);
        const toolRow = page
          .locator('[role="button"][aria-expanded="false"]')
          .filter({ hasText: /60000|powershell/i })
          .last();
        if ((await toolRow.count()) > 0) {
          await toolRow.click().catch(() => {});
          await page.waitForTimeout(300);
        }
        await shot(page, `${provider}-truncation`);
        const tool = fresh.find((r) => r.kind === "tool" && r.output?.truncated !== undefined);
        record(
          provider,
          "truncation",
          tool !== undefined,
          tool !== undefined ? "output.truncated present" : summarize(fresh),
        );
      }

      // 7) 审批卡：ask 模式挂起 → 截图 → 允许 → 收口
      if (shouldRun("approval")) {
        const after = await rowsMaxSeq(id);
        await api(`/api/sessions/${id}/prompt`, {
          method: "POST",
          body: JSON.stringify({
            text: PROMPTS.approval,
            modelId,
            permissionMode: "ask",
          }),
        });
        const card = await waitPending(id, "approval", after, 90_000);
        if (card?.requestId !== undefined) {
          await page.waitForTimeout(400);
          await shot(page, `${provider}-approval`);
          await api(`/api/sessions/${id}/approvals/${card.requestId}`, {
            method: "POST",
            body: JSON.stringify({ decision: "allowed-once" }),
          });
          const fresh = await waitSettled(id, after, 180_000);
          await shot(page, `${provider}-approval-resolved`);
          record(provider, "approval", true, summarize(fresh));
        } else {
          const fresh = await waitSettled(id, after, 30_000).catch(() => []);
          record(provider, "approval", false, `no approval card; ${summarize(fresh)}`);
        }
      }

      // 8) 提问卡：挂起 → 截图 → 作答 → 收口
      if (shouldRun("question")) {
        const after = await rowsMaxSeq(id);
        await api(`/api/sessions/${id}/prompt`, {
          method: "POST",
          body: JSON.stringify({ text: PROMPTS.question, modelId, permissionMode: "full" }),
        });
        const card = await waitPending(id, "question", after, 90_000);
        const q = card?.questions?.[0];
        if (card?.requestId !== undefined && q !== undefined) {
          await page.waitForTimeout(400);
          await shot(page, `${provider}-question`);
          const selected = q.options?.[0]?.label !== undefined ? [q.options[0].label] : [];
          await api(`/api/sessions/${id}/questions/${card.requestId}`, {
            method: "POST",
            body: JSON.stringify({ answers: [{ id: q.id, selected }] }),
          });
          const fresh = await waitSettled(id, after, 180_000);
          await shot(page, `${provider}-question-resolved`);
          record(provider, "question", true, summarize(fresh));
        } else {
          const fresh = await waitSettled(id, after, 30_000).catch(() => []);
          record(provider, "question", false, `no question card; ${summarize(fresh)}`);
        }
      }

      // 9) 中断：跑起来 3 秒后按停
      if (shouldRun("interrupt")) {
        const after = await rowsMaxSeq(id);
        await api(`/api/sessions/${id}/prompt`, {
          method: "POST",
          body: JSON.stringify({ text: PROMPTS.interrupt, modelId, permissionMode: "full" }),
        });
        // 等真正开跑（busy=true）再掐，避免 prompt 尚未进循环
        let started = false;
        for (let i = 0; i < 60; i++) {
          const snap = await snapshot(id);
          if (snap.state.busy) {
            started = true;
            break;
          }
          await sleep(200);
        }
        await page.waitForTimeout(3000);
        await api(`/api/sessions/${id}/interrupt`, { method: "POST" });
        const fresh = await waitSettled(id, after, 120_000);
        // 长流会把「已停止」回合头顶出视口——先滚到它再截（数字/长文都适用）
        await page
          .getByRole("button", { name: /已停止|已处理|已工作/ })
          .last()
          .scrollIntoViewIfNeeded()
          .catch(() => {});
        await page.waitForTimeout(250);
        await shot(page, `${provider}-interrupt`);
        record(provider, "interrupt", started, summarize(fresh));
      }

      // 10) 长输出（是否触顶看模型 maxOutputTokens）→ 11) 用量面板
      if (shouldRun("long")) {
        const fresh = await runPrompt(page, id, modelId, PROMPTS.long);
        await shot(page, `${provider}-long`);
        record(
          provider,
          "long",
          fresh.some((r) => r.kind === "assistant"),
          summarize(fresh),
        );
      }
      if (shouldRun("usage")) {
        const entry = page.locator(".henira-context-entry");
        if ((await entry.count()) > 0) {
          // 悬停即开（onMouseEnter）；点击会先 hover 开、再 onClick 关——不要再点
          await entry.hover();
          await page.waitForTimeout(400);
          await shot(page, `${provider}-usage`);
          record(provider, "usage", true);
          await page.mouse.move(10, 10).catch(() => {});
        } else {
          record(provider, "usage", false, "context usage button absent");
        }
      }

      // 12) 手动压缩（需要可压的头部：尾部保留 15.4K + 头部 ≥6.4K token；不够会走
      // digest/skipped——skipped 不投影成行，截图里什么都没有。补拍时先造一条大输入回合）
      if (shouldRun("compaction")) {
        if (SHAPES_ONLY !== undefined) {
          // 区间选择：尾部从最新单元往前收，**最新单元整段保留**——只有「大回合后面还跟着
          // 一个 ≥retain 的更新回合」时，大回合才落进可压头部。1M 窗口：headMin 50K /
          // retain 32K；第一回合 ~120K 字（CJK ≈1 token/字）、第二回合 ~42K 字。
          const filler = "验收填充材料：这是一段用于触发压缩的历史内容。".repeat(5200);
          await runPrompt(page, id, modelId, `只回复 OK，不要调用任何工具。材料如下：\n${filler}`);
          const tail = "尾部保留材料：这是最新一回合的内容，必须整段留在表面。".repeat(1800);
          await runPrompt(page, id, modelId, `只回复 OK，不要调用任何工具。材料如下：\n${tail}`);
        }
        const after = await rowsMaxSeq(id);
        const resp = await api<{ state?: string; reason?: string }>(`/api/sessions/${id}/compact`, {
          method: "POST",
          body: JSON.stringify({ instructions: "保留验收结论与工具结果要点" }),
        });
        let row: Row | undefined;
        for (let i = 0; i < 600; i++) {
          const snap = await snapshot(id);
          row = (snap.rows ?? []).find((r) => r.kind === "compaction" && r.rowSeq > after);
          // running 只是开始（摘要请求在途）——等 completed/failed 再截图，拿最终形状
          if (row !== undefined && row.state !== "running") break;
          await sleep(400);
        }
        await page.waitForTimeout(400);
        await shot(page, `${provider}-compaction`);
        record(
          provider,
          "compaction",
          row !== undefined,
          row !== undefined
            ? `state=${row.state ?? ""} trigger=${row.trigger ?? ""}`
            : `resp=${JSON.stringify(resp)}`,
        );
      }
    } finally {
      // 清理会话（截图留档；会话列表不背验收垃圾）
      await api(`/api/sessions/${id}`, { method: "DELETE" }).catch(() => {});
    }
  }

  // 13) 出错回合：自定义厂商指向死端口（一次，不绑 provider）
  if (shouldRun("error")) {
    console.log("\n== error turn (custom dead provider) ==");
    const created = await api<{ id: string }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd: REPO }),
    });
    const id = created.id;
    await api(`/api/sessions/${id}/ui-state`, {
      method: "PUT",
      body: JSON.stringify({ model: "deepseek/deepseek-flash", permissionMode: "full" }),
    });
    await api("/api/ui-state", { method: "PUT", body: JSON.stringify({ lastSessionId: id }) });
    const broken = await api<{ id?: string }>("/api/providers/custom", {
      method: "POST",
      body: JSON.stringify({
        label: "Acceptance Broken",
        baseUrl: "http://127.0.0.1:9/v1",
        key: "sk-acceptance-invalid",
        models: [{ model: "broken-1" }],
      }),
    });
    try {
      await page.goto(base);
      await page.waitForSelector(".henira-sessions li", { timeout: 30_000 });
      await page.waitForTimeout(600);
      const after = await rowsMaxSeq(id);
      await api(`/api/sessions/${id}/prompt`, {
        method: "POST",
        body: JSON.stringify({
          text: "只回复两个字：好的",
          modelId: `${broken.id ?? "missing"}/broken-1`,
          permissionMode: "full",
        }),
      });
      const fresh = await waitSettled(id, after, 120_000);
      await shot(page, "all-error");
      record(
        "all",
        "error",
        fresh.some((r) => r.kind === "error"),
        summarize(fresh),
      );
    } finally {
      if (broken.id !== undefined) {
        await api(`/api/providers/${broken.id}`, { method: "DELETE" }).catch(() => {});
      }
      await api(`/api/sessions/${id}`, { method: "DELETE" }).catch(() => {});
    }
  }

  await fs.mkdir(ARTIFACTS, { recursive: true });
  await fs.writeFile(path.join(ARTIFACTS, "results.json"), JSON.stringify(results, null, 2));
  const missing = results.filter((r) => !r.ok);
  console.log(`\nshapes: ${results.length - missing.length}/${results.length} captured`);
  if (missing.length > 0) console.log("missing:", JSON.stringify(missing));
});
