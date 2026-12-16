// 解码钩子进程结局（dsh HP-codec.ts 逐条同构，hooks.md §3.3）：exit 2 = block 且
// stderr trimmed 作 reason；exit 0 且 stdout 以 { 开头才解析 JSON（坏 JSON 宽松按纯
// 文本）；其余退出码 = 非阻断错误。双通道决策：顶层 decision 只认 approve/block，
// hookSpecificOutput.permissionDecision（allow/deny/ask）覆盖；hookEventName 缺失或
// 不符 → 只丢事件域字段（保记录）。updatedInput 解析记录但读者件不兑现（dsh TODO 同步）。

export interface HookOutput {
  /** 原始退出码（spawn 失败 = undefined） */
  exitCode: number | undefined;
  /** trimmed stderr——exit 2 的阻断 reason 来源 */
  stderr: string;
  /** trimmed stdout 原文（非 JSON 时留给诊断） */
  stdout: string;
  continue?: boolean;
  stopReason?: string;
  decision?: "approve" | "allow" | "block" | "deny" | "ask";
  reason?: string;
  hookEventName?: string;
  additionalContext?: string;
  systemMessage?: string;
  /** 解析记录、不兑现（dsh HP-types.ts:131-136 同构；写入方 warn） */
  updatedInput?: Record<string, unknown>;
}

const BLOCKING_EXIT_CODE = 2;

function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}

function bool(obj: Record<string, unknown>, key: string): boolean | undefined {
  const v = obj[key];
  return typeof v === "boolean" ? v : undefined;
}

function obj(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 顶层遗留 decision 只认 approve/block——allow/deny/ask 是 permissionDecision 专属（dsh 同构） */
function topLevelDecisionOf(value: string | undefined): HookOutput["decision"] {
  return value === "approve" || value === "block" ? value : undefined;
}

function permissionDecisionOf(value: string | undefined): HookOutput["decision"] {
  return value === "allow" || value === "deny" || value === "ask" ? value : undefined;
}

function applyStructured(
  output: HookOutput,
  parsed: Record<string, unknown>,
  expectedEventName: string | undefined,
): void {
  const cont = bool(parsed, "continue");
  if (cont !== undefined) output.continue = cont;
  const stopReason = str(parsed, "stopReason");
  if (stopReason !== undefined) output.stopReason = stopReason;
  const sysMsg = str(parsed, "systemMessage");
  if (sysMsg !== undefined) output.systemMessage = sysMsg;

  const topDecision = topLevelDecisionOf(str(parsed, "decision"));
  if (topDecision !== undefined) output.decision = topDecision;
  const topReason = str(parsed, "reason");
  if (topReason !== undefined) output.reason = topReason;

  const hso = obj(parsed.hookSpecificOutput);
  if (hso) {
    const eventName = str(hso, "hookEventName");
    // 判别符恒记录（日志可见畸形块声明了什么）；缺失或不符 → 事件域字段全部丢弃
    if (eventName !== undefined) output.hookEventName = eventName;
    if (expectedEventName !== undefined && eventName !== expectedEventName) return;
    const permission = permissionDecisionOf(str(hso, "permissionDecision"));
    if (permission !== undefined) output.decision = permission;
    const permissionReason = str(hso, "permissionDecisionReason");
    if (permissionReason !== undefined) output.reason = permissionReason;
    const addCtx = str(hso, "additionalContext");
    if (addCtx !== undefined) output.additionalContext = addCtx;
    const updated = obj(hso.updatedInput);
    if (updated !== undefined) output.updatedInput = updated;
  }
}

/** 总函数：畸形 JSON 保持纯文本 stdout，永不抛（dsh HP-codec.ts:59-89 同构） */
export function parseHookOutput(
  exitCode: number | undefined,
  stdout: string,
  stderr: string,
  expectedEventName?: string,
): HookOutput {
  const trimmedErr = stderr.trim();
  const trimmedOut = stdout.trim();
  const output: HookOutput = { exitCode, stderr: trimmedErr, stdout: trimmedOut };

  if (exitCode === BLOCKING_EXIT_CODE) {
    output.decision = "block";
    if (trimmedErr.length > 0) output.reason = trimmedErr;
  }

  if (exitCode === 0 && trimmedOut.startsWith("{")) {
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = obj(JSON.parse(trimmedOut));
    } catch {
      parsed = undefined; // 坏 JSON 宽松：纯文本 stdout 保留
    }
    if (parsed) applyStructured(output, parsed, expectedEventName);
  }

  return output;
}
