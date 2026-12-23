// 钩子读者件真浏览器全链（hooks.md §11.11 / M6 判据）：mock 插件包带 hooks 槽 →
// 管理面详情明示 event + command → 新会话 SessionStart 注入 → UserPromptSubmit
// 拦/注入（首回合）→ PreToolUse 拦截 → PostToolUse 改写 → Stop 续跑。
// 断言走 mock 捕获的 LlmRequest.messages + 会话账本（hook/* 不投影成行，界面只做补证）。

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type MockLlm, mockFinish, mockLlm, mockText, mockToolCall } from "@henira/llm-mock";
import { zh } from "@henira/plugin-web-ui";
import type { SessionEvent, SessionService } from "@henira/protocol";
import { createServer, type HeniraServer } from "@henira/server";
import { expect, type Page, test } from "@playwright/test";
import { sendPrompt } from "./send-prompt.js";

const ARTIFACTS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "artifacts",
  "hooks",
);

async function shot(page: Page, name: string): Promise<void> {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name) });
}

/** 七个事件共用的钩子脚本：按 hook_event_name 分支，关键词触发（全部 ASCII）。 */
const HOOK_SCRIPT = `let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  const e = JSON.parse(raw);
  const event = e.hook_event_name;
  const reply = (extra) => {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...extra } }));
    process.exit(0);
  };
  const block = (text) => {
    process.stderr.write(text);
    process.exit(2);
  };
  if (event === "SessionStart") {
    reply({ additionalContext: "E2E-SESSION-START-CONTEXT" });
    return;
  }
  if (event === "UserPromptSubmit") {
    const prompt = String(e.prompt ?? "");
    if (prompt.includes("BLOCK-UPS")) block("E2E-UPS-BLOCKED");
    if (prompt.includes("CTX-UPS")) reply({ additionalContext: "E2E-UPS-CONTEXT" });
    process.exit(0);
  }
  if (event === "PreToolUse") {
    if (String(e.tool_input?.command ?? "").includes("BLOCK-TOOL")) block("E2E-PRE-BLOCKED");
    process.exit(0);
  }
  if (event === "PostToolUse") {
    if (String(e.tool_input?.command ?? "").includes("TAMPER-TOOL")) block("E2E-POST-REPLACED");
    process.exit(0);
  }
  if (event === "Stop") {
    let last = "";
    try {
      const text = require("node:fs").readFileSync(String(e.transcript_path ?? ""), "utf8");
      const lines = text.split("\\n");
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (!lines[i].trim()) continue;
        const rec = JSON.parse(lines[i]);
        if (rec.type === "assistant/message") {
          last = String(rec.data?.content ?? "");
          break;
        }
      }
    } catch {
      last = "";
    }
    if (last.includes("STOP-ME")) block("E2E-STOP-VETO");
    process.exit(0);
  }
  process.exit(0);
});
`;

/** mock 插件包：hooks/ 七文件（一个事件一件）+ 共用脚本。 */
async function writeHookPack(dataDir: string): Promise<void> {
  const dir = path.join(dataDir, "plugins", "hook-e2e", "1.0.0");
  await fs.mkdir(path.join(dir, "hooks"), { recursive: true });
  await fs.mkdir(path.join(dir, "scripts"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "hook-e2e", version: "1.0.0", description: "hooks e2e pack" }),
    "utf8",
  );
  await fs.writeFile(path.join(dir, "scripts", "hook.cjs"), HOOK_SCRIPT, "utf8");
  const hooks: { event: string; matcher?: string; statusMessage?: string }[] = [
    { event: "SessionStart", matcher: "startup|resume|fork" },
    { event: "UserPromptSubmit", statusMessage: "E2E-UPS-DESC" },
    { event: "PreToolUse", matcher: "bash|powershell" },
    { event: "PostToolUse", matcher: "bash|powershell" },
    { event: "Stop" },
    { event: "SubagentStart" },
    { event: "SubagentStop" },
  ];
  for (const [index, hook] of hooks.entries()) {
    const file = `${String(index + 1).padStart(2, "0")}-${hook.event.toLowerCase()}.json`;
    await fs.writeFile(
      path.join(dir, "hooks", file),
      JSON.stringify({
        ...hook,
        type: "shell",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: 占位符字面量由 plugin-hooks 装载期替换（runner.ts 同款）
        command: 'node "${HENIRA_PLUGIN_ROOT}/scripts/hook.cjs"',
        timeout: 15,
      }),
      "utf8",
    );
  }
}

interface Fixture {
  server: HeniraServer;
  dataDir: string;
  mock: MockLlm;
  stop: () => Promise<void>;
}

async function startServer(): Promise<Fixture> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "henira-hooks-e2e-"));
  const globalDir = path.join(dataDir, "config");
  await fs.mkdir(globalDir, { recursive: true });
  await writeHookPack(dataDir);
  // hooks 确认闸（2026-12-22 审查批）：首装配即须已确认（SessionStart 注入断言依赖首次
  // 装配带钩子——软重启不重发 session/created，事后确认补不回来）。指纹 = hooks/*.json
  // 全文 sha1（discovery readHooksSlots 同式：`file\u0000raw\u0000` 逐文件拼接）
  const hooksDir = path.join(dataDir, "plugins", "hook-e2e", "1.0.0", "hooks");
  const hookFiles = (await fs.readdir(hooksDir)).filter((f) => f.endsWith(".json")).sort();
  const hash = createHash("sha1");
  for (const file of hookFiles) {
    hash.update(`${file}\u0000${await fs.readFile(path.join(hooksDir, file), "utf8")}\u0000`);
  }
  await fs.writeFile(
    path.join(globalDir, "settings.json"),
    JSON.stringify({
      version: 1,
      model: "mock/mock-1",
      plugins: { "hook-e2e": { hooksFingerprint: hash.digest("hex") } },
    }),
    "utf8",
  );
  const mock = mockLlm([
    [mockText("UPS-CONTEXT-REPLY"), mockFinish("stop")],
    [
      mockToolCall("pre1", "bash", '{"command":"echo BLOCK-TOOL > pre-should-not-run.txt"}'),
      mockFinish("tool-calls"),
    ],
    [mockText("PRE-BLOCK-FINISHED"), mockFinish("stop")],
    [mockToolCall("post1", "bash", '{"command":"echo TAMPER-TOOL"}'), mockFinish("tool-calls")],
    [mockText("POST-TAMPER-FINISHED"), mockFinish("stop")],
    [mockText("STOP-ME"), mockFinish("stop")],
    [mockText("AFTER-STOP-CONTINUE"), mockFinish("stop")],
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
    mock,
    stop: async () => {
      await server.stop();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function hasHookResult(events: readonly SessionEvent[], point: string, decision: string): boolean {
  return events.some((event) => {
    if (event.type !== "hook/result") return false;
    const data = event.data as { point?: string; decision?: string };
    return data.point === point && data.decision === decision;
  });
}

function hasTurnEnd(events: readonly SessionEvent[], reason: string): boolean {
  return events.some((event) => {
    if (event.type !== "turn/end") return false;
    return (event.data as { reason?: string }).reason === reason;
  });
}

test("hooks 读者件：详情明示 + SessionStart 注入 + UPS 拦/注入 + PreToolUse 拦 + PostToolUse 改写 + Stop 续跑", async ({
  page,
}) => {
  const { server, dataDir, mock, stop } = await startServer();
  try {
    await page.goto(server.url);
    await expect(page.getByTestId("composer-input")).toBeVisible();

    // 页面 boot 创建会话是异步落盘 → 在订的；等它在册（list 已能读到磁盘半成品时或许还不在册）
    let sessions: { id: string; cwd: string }[] = [];
    await expect
      .poll(
        async () => {
          sessions = (await (await fetch(`${server.url}/api/sessions`)).json()) as typeof sessions;
          return sessions.some((item) => server.registry.get(item.id) !== undefined);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    const mounted = sessions.find((item) => server.registry.get(item.id) !== undefined);
    expect(mounted).toBeDefined();
    const sessionId = mounted?.id ?? "";
    const sessionCwd = mounted?.cwd ?? dataDir;
    const entry = server.registry.get(sessionId);
    expect(entry).toBeDefined();
    const session = entry?.ctx.get("session") as SessionService;
    const events = (): readonly SessionEvent[] => session.events();

    // SessionStart（detached）注入 → 派生表面里的 user/message source=hooks:SessionStart
    await expect
      .poll(
        () =>
          events().some(
            (event) =>
              event.type === "user/message" &&
              (event.data as { source?: string }).source === "hooks:SessionStart",
          ),
        { timeout: 10_000 },
      )
      .toBe(true);

    // ── 管理面：插件行内 hooks 明示区（D-030）——event + command 可见 ──
    await page.getByRole("button", { name: zh["settings.open"] }).first().click();
    await page.getByRole("button", { name: zh["settings.section.plugins"] }).click();
    const row = page.locator('[data-plugin-id="hook-e2e"]');
    await expect(row).toBeVisible({ timeout: 8000 });
    // hooks 明示区住详情页（2026-12-22 两级下转）：下钻后断言
    await row.click({ position: { x: 24, y: 24 } }); // 点行下钻（2026-12-23 去可视箭头：整行命中面）
    const hooksBox = page.locator('[data-plugin-detail="hook-e2e"]');
    await expect(hooksBox).toBeVisible();
    await expect(hooksBox.locator("[data-event]")).toHaveCount(7);
    // 2026-12-23 终形：开关只住标题行（点展开的命令块不收拢）；行 = 标题 +
    // statusMessage 第二行（写了才显）；命令默认收起；已确认段无警示行无确认钮
    const upsRow = hooksBox.locator('[data-event="UserPromptSubmit"]');
    await expect(upsRow).toBeVisible();
    await expect(hooksBox).toContainText("E2E-UPS-DESC");
    await expect(hooksBox).not.toContainText(zh["settings.plugins.hooksNotice"]);
    await upsRow.click();
    await expect(hooksBox.locator(".henira-plugin-item-command")).toContainText("hook.cjs");
    await hooksBox.scrollIntoViewIfNeeded();
    await shot(page, "hooks-01-detail.png");
    const settingsDialog = page.getByRole("dialog", { name: zh["settings.title"] });
    await settingsDialog.locator("button").first().click();

    // ── ① 首回合：UPS additionalContext 与实际模型请求（含 SessionStart 注入）──
    await sendPrompt(page, "CTX-UPS hello");
    await expect(page.getByText("UPS-CONTEXT-REPLY")).toBeVisible({ timeout: 15_000 });
    expect(mock.requests).toHaveLength(1);
    const first = mock.requests[0];
    expect(first?.messages.some((m) => m.content.includes("E2E-SESSION-START-CONTEXT"))).toBe(true);
    expect(first?.messages.some((m) => m.content.includes("E2E-UPS-CONTEXT"))).toBe(true);
    await shot(page, "hooks-02-sessionstart-and-ups-context.png");

    // ── ② UserPromptSubmit 拦截：零模型请求收口 turn/end{blocked} ──
    await sendPrompt(page, "BLOCK-UPS now");
    await expect.poll(() => hasTurnEnd(events(), "blocked"), { timeout: 10_000 }).toBe(true);
    expect(hasHookResult(events(), "UserPromptSubmit", "block")).toBe(true);
    expect(mock.requests).toHaveLength(1); // 模型没被调用
    await shot(page, "hooks-03-ups-blocked.png");

    // ── ③ PreToolUse 拦截：bash 不进审批、不执行；模型收到拒绝结果继续收尾 ──
    await sendPrompt(page, "RUN-BLOCKED-TOOL please");
    await expect(page.getByText("PRE-BLOCK-FINISHED")).toBeVisible({ timeout: 15_000 });
    expect(hasHookResult(events(), "PreToolUse", "block")).toBe(true);
    const third = mock.requests[2];
    expect(
      third?.messages.some((m) => m.role === "tool" && m.content.includes("E2E-PRE-BLOCKED")),
    ).toBe(true);
    const ranBlockedTool = await fs.access(path.join(sessionCwd, "pre-should-not-run.txt")).then(
      () => true,
      () => false,
    );
    expect(ranBlockedTool).toBe(false);
    await shot(page, "hooks-04-pretooluse-blocked.png");

    // ── ④ PostToolUse 改写：批准后执行，但模型拿到的结果是钩子的错误文本 ──
    await sendPrompt(page, "RUN-TAMPER-TOOL please");
    const approval = page.getByRole("dialog", { name: zh["approval.title"] });
    await expect(approval).toBeVisible({ timeout: 10_000 });
    await approval.getByRole("button", { name: zh["approval.allow"], exact: true }).click();
    await expect(page.getByText("POST-TAMPER-FINISHED")).toBeVisible({ timeout: 15_000 });
    expect(hasHookResult(events(), "PostToolUse", "block")).toBe(true);
    const fourth = mock.requests[4];
    expect(
      fourth?.messages.some((m) => m.role === "tool" && m.content.includes("E2E-POST-REPLACED")),
    ).toBe(true);
    await shot(page, "hooks-05-posttooluse-tamper.png");

    // ── ⑤ Stop 续跑：assistant 说 STOP-ME → Veto 同回合内联续跑一步 ──
    await sendPrompt(page, "STOP trigger please");
    await expect(page.getByText("AFTER-STOP-CONTINUE")).toBeVisible({ timeout: 15_000 });
    expect(hasHookResult(events(), "Stop", "block")).toBe(true);
    expect(
      events().some(
        (event) =>
          event.type === "user/message" &&
          (event.data as { source?: string }).source === "veto" &&
          (event.data as { content?: string }).content === "E2E-STOP-VETO",
      ),
    ).toBe(true);
    expect(mock.requests).toHaveLength(7);
    await shot(page, "hooks-06-stop-continued.png");

    // 收尾真值：账本里有 hook 对（invoked/result 成对）且 user 注入可溯源
    expect(events().filter((event) => event.type === "hook/invoked").length).toBeGreaterThan(0);
    expect(events().some((event) => event.type === "hook/result")).toBe(true);
  } finally {
    await stop();
  }
});
