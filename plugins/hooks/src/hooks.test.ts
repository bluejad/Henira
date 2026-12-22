// @vitest-environment node
// 七缝接线集成（真实 spawn，hooks.md §4 逐缝）：PreToolUse deny/短路/matcher 过滤、
// pre-step reject/进站步判定、Stop Veto、SessionStart 注入（detached）、payload 快照、
// 落账对（ignorable）。fake session/config + 真实 shellPlugin（node 作命令载体）。

import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHarness, type ServiceDefinition } from "@henira/kernel";
import { shellPlugin } from "@henira/plugin-shell";
import {
  asHeniraContext,
  type SessionEventInput,
  type SessionService,
  type UserPromptGateValue,
} from "@henira/protocol";
import { describe, expect, it, vi } from "vitest";
import { type HooksPluginOptions, hooksPlugin } from "./index.js";

interface Fixture {
  ctx: ReturnType<typeof asHeniraContext>;
  appended: { type: string; data: Record<string, unknown>; ignorable?: boolean }[];
  cwd: string;
}

async function mount(hooks: HooksPluginOptions["hooks"]): Promise<Fixture> {
  const cwd = await fsp.mkdtemp(path.join(tmpdir(), "henira-hooks-test-"));
  const appended: { type: string; data: Record<string, unknown>; ignorable?: boolean }[] = [];
  const fakeSession = {
    header: () => ({ id: "s-hooks" }),
    directory: cwd,
    append: async (input: SessionEventInput) => {
      appended.push({
        type: input.type,
        data: input.data as Record<string, unknown>,
        ignorable: input.ignorable,
      });
      return { seq: appended.length } as never;
    },
  } as unknown as SessionService;
  const fakeConfig = { cwd, get: async () => undefined };
  // 宿主清洗面模拟（mcp stdio 同款正则口径）：HENIRA_* 剔除——HENIRA_PROJECT_DIR 由读者件注入
  const spawnEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !entry[0].startsWith("HENIRA_"),
    ),
  );
  const harness = createHarness()
    .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
    .use({ name: "config", start: () => fakeConfig } as ServiceDefinition)
    .use(shellPlugin())
    .use(hooksPlugin({ hooks, spawnEnv, warn: () => {} }));
  await harness.start();
  return { ctx: asHeniraContext(harness.context), appended, cwd };
}

describe("plugin-hooks 七缝接线（真实 spawn）", () => {
  it("PreToolUse：exit 2 → 短路下游 verdict deny + stderr 作 reason + 落账对（ignorable）", {
    timeout: 20_000,
  }, async () => {
    const { ctx, appended } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "PreToolUse",
            type: "shell",
            command: `node -e "console.error('blocked: danger'); process.exit(2)"`,
          },
        ],
      },
    ]);
    const result = await ctx.events.waterfall<Record<string, unknown>>("tools/pre-execute", {
      tool: "Bash",
      args: { command: "x" },
      verdict: "allow",
      turn: "t1",
      signal: new AbortController().signal,
      callId: "c1",
    });
    expect(result.verdict).toBe("deny");
    expect(result.by).toBe("plugin-hooks");
    expect(result.reason).toBe("blocked: danger");

    const invoked = appended.find((a) => a.type === "hook/invoked");
    const result2 = appended.find((a) => a.type === "hook/result");
    expect(invoked).toMatchObject({ ignorable: true });
    expect(invoked?.data).toMatchObject({ turn: "t1", point: "PreToolUse", handlerId: "p1:0" });
    expect(result2?.data).toMatchObject({
      turn: "t1",
      point: "PreToolUse",
      handlerId: "p1:0",
      decision: "block", // 落账记解析值（dsh HP-events.ts:99 同构）；折叠 deny 在缝决策层
      exitCode: 2,
    });
    expect(String(result2?.data.stderrSummary)).toContain("blocked");
  });

  it("PreToolUse：matcher 不命中 → 不执行、next 透传（verdict 原值）", {
    timeout: 20_000,
  }, async () => {
    const { ctx, appended } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "PreToolUse",
            matcher: "^Write$",
            type: "shell",
            command: `node -e "process.exit(2)"`,
          },
        ],
      },
    ]);
    const result = await ctx.events.waterfall<Record<string, unknown>>("tools/pre-execute", {
      tool: "Bash",
      args: {},
      verdict: "allow",
      turn: "t1",
      signal: new AbortController().signal,
    });
    expect(result.verdict).toBe("allow");
    expect(appended).toHaveLength(0); // 无 invoked/result——钩子没跑
  });

  it("PreToolUse：permissionDecision deny（JSON stdout，exit 0）→ deny", {
    timeout: 20_000,
  }, async () => {
    const { ctx } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "PreToolUse",
            type: "shell",
            command: `node -e "console.log('{\\"hookSpecificOutput\\":{\\"hookEventName\\":\\"PreToolUse\\",\\"permissionDecision\\":\\"deny\\",\\"permissionDecisionReason\\":\\"guarded\\"}}')"`,
          },
        ],
      },
    ]);
    const result = await ctx.events.waterfall<Record<string, unknown>>("tools/pre-execute", {
      tool: "Write",
      args: {},
      verdict: "allow",
      turn: "t1",
      signal: new AbortController().signal,
    });
    expect(result.verdict).toBe("deny");
    expect(result.reason).toBe("guarded");
  });

  it("PreToolUse：payload 快照——stdin 逐字断言（session_id/transcript_path/tool_name/tool_input/tool_use_id/cwd/尾换行）", {
    timeout: 20_000,
  }, async () => {
    const { ctx, cwd } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "PreToolUse",
            type: "shell",
            command: `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>require('node:fs').writeFileSync('payload.json',d))"`,
          },
        ],
      },
    ]);
    await ctx.events.waterfall<Record<string, unknown>>("tools/pre-execute", {
      tool: "Bash",
      args: { command: "ls" },
      verdict: "allow",
      turn: "t1",
      signal: new AbortController().signal,
      callId: "c9",
    });
    const raw = await fsp.readFile(path.join(cwd, "payload.json"), "utf8");
    expect(raw.endsWith("\n")).toBe(true); // CC 方言尾换行
    const payload = JSON.parse(raw) as Record<string, unknown>;
    expect(payload).toMatchObject({
      session_id: "s-hooks",
      transcript_path: path.join(cwd, "session.v1.jsonl"),
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_use_id: "c9",
      cwd,
    });
  });

  it("UserPromptSubmit：deny → blocked 置位（gate 落账前语义，P2-A）；放行 → 原值透传", {
    timeout: 20_000,
  }, async () => {
    const { ctx } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "UserPromptSubmit",
            type: "shell",
            command: `node -e "console.error('no'); process.exit(2)"`,
          },
        ],
      },
    ]);
    const gate: UserPromptGateValue = {
      turn: "t1",
      prompt: "hello",
      signal: new AbortController().signal,
    };
    const blocked = await ctx.events.waterfall<typeof gate>("loop/user-prompt-gate", gate);
    expect(blocked.blocked).toBeDefined();

    // 放行件（exit 0 无输出）：gate 原值透传，无 blocked / 无 additionalContext
    const { ctx: ctx2 } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [{ event: "UserPromptSubmit", type: "shell", command: `node -e "process.exit(0)"` }],
      },
    ]);
    const passed = await ctx2.events.waterfall<typeof gate>("loop/user-prompt-gate", {
      ...gate,
      turn: "t2",
    });
    expect(passed.blocked).toBeUndefined();
    expect(passed.additionalContext).toBeUndefined();
  });

  it("UserPromptSubmit：additionalContext → gate 携带（注入职责移交 loop；hook 审计行仍落）", {
    timeout: 20_000,
  }, async () => {
    const { ctx, appended } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "UserPromptSubmit",
            type: "shell",
            command: `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const p=JSON.parse(d).prompt;if(p==='hello')console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:'ups-ctx'}}))})"`,
          },
        ],
      },
    ]);
    const gated = await ctx.events.waterfall<UserPromptGateValue>("loop/user-prompt-gate", {
      turn: "t1",
      prompt: "hello",
      signal: new AbortController().signal,
    });
    expect(gated.blocked).toBeUndefined();
    expect(gated.additionalContext).toEqual(["ups-ctx"]);
    expect(appended.find((a) => a.type === "hook/invoked")?.data).toMatchObject({
      point: "UserPromptSubmit",
      turn: "t1",
    });
  });

  it("Stop：exit 2 → bail Veto（resume.prompt 同 reason）；exit 0 → undefined", {
    timeout: 20_000,
  }, async () => {
    const denyHooks: HooksPluginOptions["hooks"] = [
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [{ event: "Stop", type: "shell", command: `node -e "process.exit(2)"` }],
      },
    ];
    const { ctx } = await mount(denyHooks);
    const veto = await ctx.events.bail("loop/turn-stopping", {
      turn: "t1",
      reason: "completed",
      signal: new AbortController().signal,
    });
    expect(veto).toMatchObject({ by: "plugin-hooks" });
    expect(String((veto as { reason?: string }).reason)).toContain("blocked by Stop hook");

    const okHooks: HooksPluginOptions["hooks"] = [
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [{ event: "Stop", type: "shell", command: 'node -e ""' }],
      },
    ];
    const fixture2 = await mount(okHooks);
    const none = await fixture2.ctx.events.bail("loop/turn-stopping", {
      turn: "t1",
      reason: "completed",
      signal: new AbortController().signal,
    });
    expect(none).toBeUndefined();
  });

  it("Stop 护栏（P3 复审）：续跑回合一 stop_hook_active=true；同回合连续 5 次到帽强制收口（HOOK_STOP_CAP error 行）；新回合重计", {
    timeout: 30_000,
  }, async () => {
    // 钩子把收到的 stop_hook_active 写进 reason——旗的传递直接可断言
    const { ctx, appended } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "Stop",
            type: "shell",
            command:
              `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{` +
              `const p=JSON.parse(d);console.log(JSON.stringify({decision:'block',` +
              `reason:p.stop_hook_active?'active':'fresh'}))})"`,
          },
        ],
      },
    ]);
    const stopping = () =>
      ctx.events.bail("loop/turn-stopping", {
        turn: "t1",
        reason: "completed",
        signal: new AbortController().signal,
      });
    // 第 1 拦：旗 false；veto 续跑不开新回合 → 第 2 拦起旗 true
    expect(String(((await stopping()) as { reason: string }).reason)).toContain("fresh");
    expect(String(((await stopping()) as { reason: string }).reason)).toContain("active");
    // 连续到帽（cap=5）：第 2..5 拦各续一次，第 6 拦不再续 → undefined + HOOK_STOP_CAP error 行
    for (let i = 0; i < 3; i += 1) {
      expect(await stopping()).toMatchObject({ by: "plugin-hooks" });
    }
    expect(await stopping()).toBeUndefined();
    expect(appended.find((a) => a.type === "error")?.data).toMatchObject({
      code: "HOOK_STOP_CAP",
    });
    // 新回合（turn/start）= 重计帽
    ctx.events.emit("turn/start", { turn: "t2" });
    expect(await stopping()).toMatchObject({ by: "plugin-hooks" });
  });

  it("SessionStart：additionalContext → 注入会话开场（追加式 user/message source=hooks:*，回合外不落 hook/*）", {
    timeout: 20_000,
  }, async () => {
    const { ctx, appended } = await mount([
      {
        pluginId: "p1",
        pluginRoot: "/plugins/p1/1.0",
        hooks: [
          {
            event: "SessionStart",
            type: "shell",
            command: `node -e "console.log('{\\"hookSpecificOutput\\":{\\"hookEventName\\":\\"SessionStart\\",\\"additionalContext\\":\\"ctx-from-hook\\"}}')"`,
          },
        ],
      },
    ]);
    ctx.events.emit("session/created", { sessionId: "s-hooks", source: "startup" });
    await vi.waitFor(
      () => {
        const injected = appended.find((a) => a.type === "user/message");
        expect(injected).toBeDefined();
      },
      { timeout: 10_000, interval: 100 },
    );
    const injected = appended.find((a) => a.type === "user/message");
    expect(injected?.data).toMatchObject({
      turn: "spawn",
      step: 0,
      content: "ctx-from-hook",
      source: "hooks:SessionStart",
    });
    expect(appended.some((a) => a.type === "hook/invoked")).toBe(false); // 回合外不落账
    expect(appended.some((a) => a.type === "hook/result")).toBe(false);
  });

  it("env 清洗面：spawnEnv 即钩子全量环境（explicit）——父侧标记不透、HENIRA_PROJECT_DIR 注入", {
    timeout: 20_000,
  }, async () => {
    process.env.HENIRA_HOOKS_TEST_MARKER = "from-parent";
    try {
      const { ctx, cwd } = await mount([
        {
          pluginId: "p1",
          pluginRoot: "/plugins/p1/1.0",
          hooks: [
            {
              event: "PreToolUse",
              type: "shell",
              command: `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>require('node:fs').writeFileSync('env.json',JSON.stringify({marker:process.env.HENIRA_HOOKS_TEST_MARKER===undefined,pd:process.env.HENIRA_PROJECT_DIR})))"`,
            },
          ],
        },
      ]);
      await ctx.events.waterfall<Record<string, unknown>>("tools/pre-execute", {
        tool: "Bash",
        args: {},
        verdict: "allow",
        turn: "t1",
        signal: new AbortController().signal,
      });
      const env = JSON.parse(await fsp.readFile(path.join(cwd, "env.json"), "utf8")) as {
        marker: boolean;
        pd: string;
      };
      expect(env.marker).toBe(true); // 测试进程父变量不透（spawnEnv 由宿主清洗面给定）
      expect(env.pd).toBe(cwd);
    } finally {
      delete process.env.HENIRA_HOOKS_TEST_MARKER;
    }
  });

  it("detached：dispose 杀仍在跑的 SessionStart 钩子进程 + drain 排空（§11.9，dsh bridge.spec process.kill 同构）", {
    timeout: 20_000,
  }, async () => {
    const cwd = await fsp.mkdtemp(path.join(tmpdir(), "henira-hooks-test-"));
    const fakeSession = {
      header: () => ({ id: "s-hooks" }),
      directory: cwd,
      append: async (_input: SessionEventInput) => ({ seq: 1 }) as never,
    } as unknown as SessionService;
    const fakeConfig = { cwd, get: async () => undefined };
    const spawnEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          entry[1] !== undefined && !entry[0].startsWith("HENIRA_"),
      ),
    );
    const harness = createHarness()
      .use({ name: "session", start: () => fakeSession } as ServiceDefinition)
      .use({ name: "config", start: () => fakeConfig } as ServiceDefinition)
      .use(shellPlugin())
      .use(
        hooksPlugin({
          hooks: [
            {
              pluginId: "p1",
              pluginRoot: "/plugins/p1/1.0",
              hooks: [
                {
                  event: "SessionStart",
                  type: "shell",
                  command: `node -e "require('node:fs').writeFileSync('pid.txt', String(process.pid)); setTimeout(()=>{}, 60000)"`,
                },
              ],
            },
          ],
          spawnEnv,
          warn: () => {},
        }),
      );
    await harness.start();
    const ctx = asHeniraContext(harness.context);
    ctx.events.emit("session/created", { sessionId: "s-hooks", source: "startup" });
    const pidPath = path.join(cwd, "pid.txt");
    await vi.waitFor(
      async () => {
        await fsp.access(pidPath); // 进程写出 pid 文件 = 已启动
      },
      { timeout: 10_000, interval: 100 },
    );
    const pid = Number(await fsp.readFile(pidPath, "utf8"));
    expect(() => process.kill(pid, 0)).not.toThrow(); // 钩子进程在跑（60s 长驻）
    // dispose → detached drain：abort 同步触发杀树；kernel unwind 不 await 异步
    // disposer——taskkill 落地有毫秒级延迟，轮询等进程死透（§11.9；dsh bridge.spec
    // process.kill 同构，dsh 的 cordis 会 await disposer 而本仓 kernel 语义为同步撤销）
    await harness.dispose();
    await vi.waitFor(
      () => {
        expect(() => process.kill(pid, 0)).toThrow();
      },
      { timeout: 10_000, interval: 100 },
    );
  });
});
