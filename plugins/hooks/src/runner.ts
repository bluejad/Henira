// 命令钩子执行（dsh HP-runner.ts:67-105 同构，hooks.md §3）：经 shell 服务同机执行
// （进程树取消 / 超时机器）；stdin = payload JSON + \n（CC 方言位）；env = 宿主清洗
// 父环境（spawnEnv）+ HENIRA_PROJECT_DIR（hooks 属 MCP 场景——无逐次审批，§3.2）；
// spawn 级失败 → exitCode undefined 非阻断，runHook 永不抛。模板变量替换（D-047
// 认读清单）：${HENIRA_PLUGIN_ROOT} 装配期（parseConfig）、${HENIRA_PROJECT_DIR} 每次执行。

import type { HookConfig, ShellService } from "@henira/protocol";
import { type HookOutput, parseHookOutput } from "./codec.js";

/** 参考默认单钩超时（CC / Codex 同一参考值，dsh HP-runner.ts:20） */
export const DEFAULT_HOOK_TIMEOUT_MS = 600_000;

export interface RunHookOptions {
  /** 写入 stdin 的 JSON 载荷对象（桥构造；尾部 \n 由本模块补——bash read -r 教训） */
  payload: unknown;
  /** 会话工作目录（HENIRA_PROJECT_DIR + shell 缺省 cwd） */
  cwd: string;
  /** 宿主清洗后的父环境（mcp stdio 同款正则，session-registry scrubSpawnEnv 产出） */
  parentEnv: Record<string, string>;
  signal: AbortSignal;
  expectedEventName?: string;
}

export interface RunHookResult {
  output: HookOutput;
  durationMs: number;
}

/** 生态模板变量字面量（"$"+"{…}" 组装——字符串是占位符不是插值，规避 noTemplateCurlyInString） */
export function hookToken(name: string): string {
  // biome-ignore lint/style/useTemplate: 占位符字面量不能写成插值（两条规则互斥）
  return "$" + "{" + name + "}";
}

/** 生态模板变量认读（D-047 / D-019）：HENIRA_ 为主名、CLAUDE_/ZCODE_ 生态别名同认 */
export function substitutePluginRoot(command: string, pluginRoot: string | undefined): string {
  if (pluginRoot === undefined) return command;
  let out = command;
  for (const name of ["HENIRA_PLUGIN_ROOT", "CLAUDE_PLUGIN_ROOT", "ZCODE_PLUGIN_ROOT"]) {
    out = out.split(hookToken(name)).join(pluginRoot);
  }
  return out;
}

export function substituteProjectDir(command: string, cwd: string): string {
  let out = command;
  for (const name of ["HENIRA_PROJECT_DIR", "CLAUDE_PROJECT_DIR"]) {
    out = out.split(hookToken(name)).join(cwd);
  }
  return out;
}

export async function runHook(
  shell: ShellService,
  hook: HookConfig,
  options: RunHookOptions,
  now: () => number,
): Promise<RunHookResult> {
  const started = now();
  const timeoutMs =
    hook.timeout !== undefined && hook.timeout > 0 ? hook.timeout * 1000 : DEFAULT_HOOK_TIMEOUT_MS;
  const command = substituteProjectDir(hook.command, options.cwd);
  const stdin = `${JSON.stringify(options.payload)}\n`;
  // explicit = 不并父环境——parentEnv 即宿主清洗后的全量意图（shell 契约 envMode）
  const env = { ...options.parentEnv, HENIRA_PROJECT_DIR: options.cwd };
  const gate = {
    tool: "plugin-hooks",
    signal: options.signal,
    requestPermission: async () => ({ decision: "allowed-once" as const }),
  };
  const spec =
    hook.type === "process"
      ? {
          command,
          shell: "bash" as const,
          argv: {
            file: command,
            args: (hook.args ?? []).map((a) => substituteProjectDir(a, options.cwd)),
          },
          env,
          envMode: "explicit" as const,
          stdin,
          timeout: timeoutMs,
        }
      : {
          command,
          shell: "bash" as const,
          env,
          envMode: "explicit" as const,
          stdin,
          timeout: timeoutMs,
        };
  try {
    const result = await shell.run(spec, gate);
    const exitCode = result.exitCode ?? undefined;
    return {
      output: parseHookOutput(exitCode, result.stdout, result.stderr, options.expectedEventName),
      durationMs: now() - started,
    };
  } catch (error: unknown) {
    // 基础设施故障（cwd 不可用 / shell 缺失）= 无退出码的非阻断错误，回合照走（dsh 同构）
    const message = error instanceof Error ? error.message : String(error);
    return {
      output: parseHookOutput(undefined, "", message, options.expectedEventName),
      durationMs: now() - started,
    };
  }
}
