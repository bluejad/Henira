// plugin-shell-tools：bash / powershell 工具件（interfaces.md §shell / D-065）。
// 纯适配器：能力全部在 shell 服务（D-049）；本件只做 ToolDefinition 形状与结果格式化。
// 非零退出码不是 isError（[exit code: N] 计入内容）；每流截断注记；审批走既有判定链
// （灾难硬拒清单已覆盖 Windows 命令；commandPrefix / commandContains 规则天然适配）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type FsGate,
  type ShellService,
  type ToolContext,
  type ToolDefinition,
} from "@henira/protocol";

function gateFor(ctx: ToolContext, tool: string, args: unknown): FsGate {
  return {
    tool,
    args,
    signal: ctx.signal,
    requestPermission: ctx.requestPermission,
  };
}

/** sleep 硬闸阈值（2026-12-03，例外取 [zcode] validateInput 同形，阈值同款 25s） */
export const FOREGROUND_SLEEP_BLOCK_SECONDS = 25;

/** sleep 硬闸（例外取 [zcode]）：独立/打头的 `sleep N` 且 N ≥ 25 秒直接拒——审批之前就拦。
 *  活体教训：wait_agent 收走后 GLM 改跑 `sleep 45`/`sleep 60` 守夜，工具描述里的纪律句
 *  劝不住；[zcode] 的答案是墙不是劝。只拦打头（standalone / 链首）——链中的短 sleep 不误伤。
 *  返回被拦的秒数；不匹配返回 null */
export function blockedForegroundSleep(command: string): number | null {
  const m = /^\s*sleep\s+(\d+)(?:\s|$|;|&|\|)/.exec(command);
  if (m === null) return null;
  const seconds = Number(m[1]);
  return seconds >= FOREGROUND_SLEEP_BLOCK_SECONDS ? seconds : null;
}

/** 结果渲染：stdout → [stderr] 分节 → [exit code] / [timed out]（dsh render 语义同形） */
export function formatShellRun(r: {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  signal?: string;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
}): string {
  const parts: string[] = [];
  let stdout = r.stdout.replace(/\r\n/g, "\n");
  let stderr = r.stderr.replace(/\r\n/g, "\n");
  if (r.stdoutTruncated === true) stdout = `(output truncated — kept last 20KB)\n${stdout}`;
  if (stdout !== "") parts.push(stdout);
  if (stderr !== "") {
    if (r.stderrTruncated === true) stderr = `(output truncated — kept last 20KB)\n${stderr}`;
    parts.push(`[stderr]\n${stderr}`);
  }
  if (r.timedOut === true) parts.push(`[timed out after ${r.durationMs}ms]`);
  if (r.exitCode === null) {
    if (r.timedOut !== true) parts.push(`[killed by signal: ${r.signal ?? "unknown"}]`);
  } else if (r.exitCode !== 0) {
    parts.push(`[exit code: ${r.exitCode}]`);
  }
  if (parts.length === 0) return "(no output; exit code 0)";
  return parts.join("\n");
}

function makeShellTool(name: "bash" | "powershell", shell: ShellService): ToolDefinition {
  const displayName = name === "bash" ? "bash" : "PowerShell";
  return {
    description:
      `Run a ${displayName} command in a fresh shell (shell state does not persist between calls). ` +
      "Use this for builds, git, package managers, and other terminal tasks. " +
      "The command runs in the session cwd; output is capped (last 20KB per stream). " +
      "Destructive system commands are hard-blocked; most commands require approval unless a permission rule allows them. " +
      "A foreground `sleep` of 25 seconds or more is rejected — do not keep vigil with sleeps; " +
      "when waiting on subagents, end your turn (their reports arrive as notices). " +
      "timeout is clamped to at most 600000ms; a timed-out command is killed (process tree) and partial output is returned.",
    name,
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: `The ${displayName} command to run` },
        timeout: {
          type: "integer",
          description: "Optional timeout in ms (default 120000, max 600000)",
        },
      },
      required: ["command"],
    },
    execute: async (args, ctx) => {
      // sleep 硬闸（[zcode] validateInput 同位）：审批之前就拒，错误文案顺手教纪律
      const command = String(args.command);
      const blocked = blockedForegroundSleep(command);
      if (blocked !== null) {
        return {
          content:
            `[input] foreground \`sleep ${blocked}\` is blocked (≥ ${FOREGROUND_SLEEP_BLOCK_SECONDS}s). ` +
            "Do not keep vigil with sleeps: if you are waiting on subagents, end your turn — " +
            "their final reports arrive as notices and open a new turn; if you are waiting on a " +
            "background command, rely on its completion notice.",
          isError: true,
        };
      }
      const r = await shell.run(
        {
          command: String(args.command),
          shell: name,
          timeout: typeof args.timeout === "number" ? args.timeout : undefined,
        },
        gateFor(ctx, name, args),
      );
      // 带外元数据（P4 通道）：stdout/stderr 分字段供终端卡分色；content 文本一字不改（模型可见面零变化）
      return {
        content: formatShellRun(r),
        __meta: {
          kind: "shell",
          exitCode: r.exitCode,
          stdout: r.stdout,
          stderr: r.stderr,
          ...(r.timedOut !== undefined ? { timedOut: r.timedOut } : {}),
          ...(r.signal !== undefined ? { signal: r.signal } : {}),
          ...(r.stdoutTruncated !== undefined ? { stdoutTruncated: r.stdoutTruncated } : {}),
          ...(r.stderrTruncated !== undefined ? { stderrTruncated: r.stderrTruncated } : {}),
        },
      };
    },
  };
}

/** 官方 bash / powershell 工具件（不占槽位；inject tools + shell——D-049 工具件形状） */
export function shellToolsPlugin(): ServiceDefinition {
  return {
    inject: ["tools", "shell"],
    start(ctx) {
      const cx = asHeniraContext(ctx);
      const shell = cx.get("shell");
      const tools = cx.get("tools");
      tools.register(makeShellTool("bash", shell));
      tools.register(makeShellTool("powershell", shell));
    },
  };
}
