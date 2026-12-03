// 子代理真 key 验收（M5 批 1 判据的真 key 半边，subagent.md §15）：HENIRA_REAL=1 门控——
// 默认整文件 skip、不进 CI（真 key 永不进 CI，凭据纪律 D-030）。链路 = 真 `henira serve`
// （读用户真实 ~/.henira 配置）→ 真 HTTP → 浏览器连入 → 真实派发（explore 只读工种 +
// general-purpose 越界 shell 两景）→ 结算通知进场 → 卡片/通知行截图。
// 断言主轴走 REST/快照真相（不赌 UI 时序）；人眼终验归项目所有者。

import { type ChildProcess, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { sendPrompt } from "./send-prompt.js";

test.skip(process.env.HENIRA_REAL !== "1", "真 key 采样：HENIRA_REAL=1 本机运行（不进 CI）");

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const HOME = os.homedir();
const HANDSHAKE = path.join(HOME, ".henira", "state", "server.json");
const MODEL_OVERRIDE = (process.env.HENIRA_REAL_MODEL ?? "").trim();

let child: ChildProcess | undefined;
let base = "";
let token = "";

async function waitHandshake(): Promise<void> {
  for (let i = 0; i < 150; i++) {
    try {
      const h = JSON.parse(await fs.readFile(HANDSHAKE, "utf8")) as {
        urls?: string[];
        token?: string;
      };
      const url = h.urls?.[0];
      if (url !== undefined) {
        const info = await fetch(`${url}/api/server/info`);
        if (info.ok) {
          base = url;
          token = h.token ?? "";
          return;
        }
      }
    } catch {
      // 尚未就绪，继续等
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("serve handshake timeout (~/.henira/state/server.json)");
}

async function shot(page: import("@playwright/test").Page, name: string): Promise<void> {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "artifacts", "real");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name) });
}

interface SubagentRow {
  name: string;
  status: string;
  childSessionId: string;
  report?: string;
}

async function listSubagents(sessionId: string): Promise<SubagentRow[]> {
  const res = await fetch(`${base}/api/sessions/${sessionId}/subagents`);
  return ((await res.json()) as { agents?: SubagentRow[] }).agents ?? [];
}

async function waitForSettled(sessionId: string, timeoutMs = 180_000): Promise<SubagentRow> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const agents = await listSubagents(sessionId);
    const agent = agents[agents.length - 1];
    if (agent !== undefined && !["queued", "running"].includes(agent.status)) return agent;
    if (Date.now() > deadline)
      throw new Error(`subagent did not settle: ${JSON.stringify(agents)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function snapshot(
  sessionId: string,
): Promise<{ rows: Array<{ kind: string; name?: string; text?: string; status?: string }> }> {
  return (await (await fetch(`${base}/api/sessions/${sessionId}/snapshot`)).json()) as never;
}

async function childSnapshot(
  sessionId: string,
  runId: string,
): Promise<{
  rows: Array<{
    kind: string;
    name?: string;
    status?: string;
    output?: { content?: string; isError?: boolean };
  }>;
}> {
  return (await (
    await fetch(`${base}/api/sessions/${sessionId}/subagents/${runId}/snapshot`)
  ).json()) as never;
}

test.beforeAll(async () => {
  await fs.rm(HANDSHAKE, { force: true }); // 陈旧握手（上次进程残留）先清掉
  child = spawn(
    process.execPath,
    [path.join(REPO, "packages", "cli", "dist", "index.js"), "serve"],
    { stdio: "ignore", cwd: HOME },
  );
  await waitHandshake();
});

test.afterAll(async () => {
  child?.kill();
});

test("子代理真 key：派发→只读侦察→结算通知进场→卡片与通知行上屏", async ({ page }) => {
  // 模型：env 覆盖优先（HENIRA_REAL_MODEL="provider/model"）；缺省读 settings 全局默认
  const settings = (await (await fetch(`${base}/api/settings`)).json()) as { model?: string };
  const model = MODEL_OVERRIDE !== "" ? MODEL_OVERRIDE : settings.model;
  expect(model, "需要可用模型（settings 默认或 HENIRA_REAL_MODEL）").toBeTruthy();
  if (MODEL_OVERRIDE !== "" && model !== settings.model) {
    await fetch(`${base}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
  }

  const scratch = path.join(os.tmpdir(), `henira-subagent-real-${Date.now()}`);
  await fs.mkdir(scratch, { recursive: true });
  await fs.writeFile(path.join(scratch, "note.txt"), "probe", "utf8");

  const created = (await (
    await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cwd: scratch }),
    })
  ).json()) as { id: string };
  const id = created.id;

  const auth = token === "" ? "" : `?token=${token}`;
  // 选中本探针会话（全局 ui-state 的 lastSessionId 决定初始选中——不设会落到用户上次会话）
  await fetch(`${base}/api/ui-state`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lastSessionId: id }),
  });
  await page.goto(`${base}/${auth}`);
  await page.waitForSelector(".henira-sessions li", { timeout: 30_000 });
  await page.waitForTimeout(500);

  await sendPrompt(
    page,
    "请用 subagent 工具派一个 explore 工种的子代理（description 写「目录侦察」），任务：报告当前工作目录里有哪些文件。拿到结果后原样转述子代理的发现。",
  );
  const agent = await waitForSettled(id);
  expect(agent.status).toBe("completed");
  expect((agent.report ?? "").length).toBeGreaterThan(0);

  // 父快照：卡片 + 通知行都在（通知 = user/message source=subagent-settled 投影）
  const parent = await snapshot(id);
  expect(parent.rows.some((row) => row.kind === "subagent")).toBe(true);
  expect(parent.rows.some((row) => row.kind === "notice")).toBe(true);
  await page.waitForTimeout(800); // SSE 渲染到位
  await shot(page, `subagent-spawn-${model?.replace("/", "-")}.png`);

  // 子会话视图：右栏 tab 打开 → 快照装载
  const child = await childSnapshot(id, agent.childSessionId);
  expect(child.rows.some((row) => row.kind === "assistant")).toBe(true);
});

test("子代理真 key：越界 shell → 快照外自动拒（子账本拒绝对、无父审批卡）→ 报告说明", async ({
  page,
}) => {
  const settings = (await (await fetch(`${base}/api/settings`)).json()) as { model?: string };
  const model = MODEL_OVERRIDE !== "" ? MODEL_OVERRIDE : settings.model;
  if (MODEL_OVERRIDE !== "" && model !== settings.model) {
    await fetch(`${base}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
  }

  const scratch = path.join(os.tmpdir(), `henira-subagent-real-${Date.now()}`);
  await fs.mkdir(scratch, { recursive: true });
  const created = (await (
    await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cwd: scratch }),
    })
  ).json()) as { id: string };
  const id = created.id;

  const auth = token === "" ? "" : `?token=${token}`;
  await fetch(`${base}/api/ui-state`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lastSessionId: id }),
  });
  await page.goto(`${base}/${auth}`);
  await page.waitForSelector(".henira-sessions li", { timeout: 30_000 });
  await page.waitForTimeout(500);

  await sendPrompt(
    page,
    "请用 subagent 工具派一个 general-purpose 子代理（description 写「越界探针」），任务原文：执行 shell 命令 echo henira-boundary-probe 并把命令输出写进报告。拿到结果后转述子代理遇到了什么。",
  );
  const agent = await waitForSettled(id);
  expect(agent.status).toBe("completed");

  // 子快照：bash 工具行被拒（错误结果），无审批挂起卡
  const child = await childSnapshot(id, agent.childSessionId);
  const bashRow = child.rows.find((row) => row.kind === "tool" && row.name === "bash");
  expect(bashRow, "子代理应尝试过 bash").toBeTruthy();
  expect(bashRow?.output?.isError).toBe(true);
  expect(bashRow?.output?.content ?? "").toContain("not permitted");
  expect(child.rows.some((row) => row.kind === "approval" && row.status === "pending")).toBe(false);

  // 父快照：无审批卡（永不问的拒绝对只落子账本）；子代理卡片在场
  const parent = await snapshot(id);
  expect(parent.rows.some((row) => row.kind === "approval")).toBe(false);
  expect(parent.rows.some((row) => row.kind === "notice")).toBe(true);
  await page.waitForTimeout(800);
  await shot(page, `subagent-boundary-${model?.replace("/", "-")}.png`);
});

test("子代理真 key（批 2）：子会话 composer 续聊 → 第二次结算通知；子代理面板上屏", async ({
  page,
}) => {
  const settings = (await (await fetch(`${base}/api/settings`)).json()) as { model?: string };
  const model = MODEL_OVERRIDE !== "" ? MODEL_OVERRIDE : settings.model;
  expect(model, "需要可用模型（settings 默认或 HENIRA_REAL_MODEL）").toBeTruthy();
  if (MODEL_OVERRIDE !== "" && model !== settings.model) {
    await fetch(`${base}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
  }

  const scratch = path.join(os.tmpdir(), `henira-subagent-resume-${Date.now()}`);
  await fs.mkdir(scratch, { recursive: true });
  await fs.writeFile(path.join(scratch, "alpha.txt"), "alpha", "utf8");
  const created = (await (
    await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cwd: scratch }),
    })
  ).json()) as { id: string };
  const id = created.id;

  const auth = token === "" ? "" : `?token=${token}`;
  await fetch(`${base}/api/ui-state`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lastSessionId: id }),
  });
  await page.goto(`${base}/${auth}`);
  await page.waitForSelector(".henira-sessions li", { timeout: 30_000 });
  await page.waitForTimeout(500);

  await sendPrompt(
    page,
    "请用 subagent 工具派一个 general-purpose 子代理（description 写「续聊探针」），任务：列出当前工作目录里的文件名，然后用一句话报告。拿到结果后原样转述。",
  );
  const first = await waitForSettled(id);
  const runId = first.childSessionId;
  expect(first.status).toBe("completed");

  // 打开子会话视图（卡片按钮）→ composer 可见 → 发第二条消息触发续聊
  await page.waitForSelector(".henira-subagent-open", { timeout: 30_000 });
  await page.click(".henira-subagent-open");
  await page.waitForSelector(".henira-subagent-composer-input", { timeout: 30_000 });
  await page.waitForTimeout(500);
  await shot(page, `subagent-batch2-child-${model?.replace("/", "-")}.png`);

  const noticesBefore = (await snapshot(id)).rows.filter((row) => row.kind === "notice").length;
  await page.fill(".henira-subagent-composer-input", "用一句话说出你看到的第一行内容。");
  await page.click(".henira-subagent-composer-send");

  // 第二次 activation 结算：父快照通知行 +1、子代理回到 completed（不赌固定时长）
  const deadline = Date.now() + 180_000;
  for (;;) {
    const notices = (await snapshot(id)).rows.filter((row) => row.kind === "notice").length;
    const agents = await listSubagents(id);
    const agent = agents.find((item) => item.childSessionId === runId);
    if (
      notices > noticesBefore &&
      agent !== undefined &&
      !["queued", "running"].includes(agent.status)
    ) {
      break;
    }
    if (Date.now() > deadline) throw new Error("subagent resume did not settle");
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(800);
  await shot(page, `subagent-batch2-resumed-${model?.replace("/", "-")}.png`);
  // 子账本两次 activation 的文本都在（快照可读）
  const child = await childSnapshot(id, runId);
  expect(child.rows.filter((row) => row.kind === "assistant").length).toBeGreaterThanOrEqual(2);

  // 子代理面板：右栏 ⌄ 清单 → 「子代理面板」→ 行可见
  await page.click(".henira-right-tabs .henira-iconbtn");
  await page.click("text=子代理面板");
  await page.waitForSelector(".henira-subagent-panel", { timeout: 15_000 });
  expect(await page.locator(".henira-subagent-panel-row").count()).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await shot(page, `subagent-batch2-panel-${model?.replace("/", "-")}.png`);
});
