// shell 可执行文件探测（D-065 决定 5；2026-12-13 Windows 修订）。
// posix：bash 走 PATH；powershell 探 pwsh 7 → 5.1。
// win32：bash **必须解析 Git Bash**——PATH 上的裸 `bash` 通常是 WSL 启动器
//   （C:\Windows\System32\bash.exe 或 WindowsApps\bash.exe 存根），它不认盘符路径与会话
//   cwd，症状是 node / npx / git 全都找不到。参照 zcode：固定安装位 → PATH 里 git.exe
//   反推安装根（bin\bash.exe + git-bash.exe 双证，防代理 shim）→ 非系统目录 bash 兜底
//   （MSYS2 / Cygwin）；都没有就给可行动报错。dsh 直接 spawn `bash`，Windows 上没做发现。
// 探测结果按 probe 实例进程级缓存（命中与否都缓存；单次探测代价本就低，不做失效）。

import { existsSync } from "node:fs";
import path from "node:path";
import { ShellError } from "./exec.js";

/** 探测输入（测试可注入：不碰真实文件系统、不改平台开关） */
export interface ShellProbe {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists(candidate: string): boolean;
}

/** Windows 系统目录里的 bash = WSL 启动器 / 商店存根，一律不认 */
const WINDOWS_SYSTEM_BASH_MARKERS = [
  "\\windows\\system32\\",
  "\\windows\\syswow64\\",
  "\\windowsapps\\",
];

export const defaultShellProbe: ShellProbe = {
  platform: process.platform,
  env: process.env,
  exists: (candidate) => {
    try {
      return existsSync(candidate);
    } catch {
      return false; // 不可访问：当作不存在
    }
  },
};

const cache = new WeakMap<ShellProbe, Map<string, string | null>>();

function pathImpl(probe: ShellProbe): path.PlatformPath {
  return probe.platform === "win32" ? path.win32 : path.posix;
}

function findOnPath(probe: ShellProbe, name: string): string | null {
  const p = pathImpl(probe);
  const dirs = (probe.env.PATH ?? "").split(p.delimiter).filter((dir) => dir !== "");
  const exts =
    probe.platform === "win32"
      ? (probe.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((ext) => ext !== "")
      : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = p.join(dir, `${name}${ext.toLowerCase()}`);
      if (probe.exists(candidate)) return candidate;
    }
  }
  return null;
}

function resolveOne(probe: ShellProbe, name: string): string | null {
  let table = cache.get(probe);
  if (table === undefined) {
    table = new Map();
    cache.set(probe, table);
  }
  if (!table.has(name)) table.set(name, findOnPath(probe, name));
  return table.get(name) ?? null;
}

function isWindowsSystemBash(candidate: string): boolean {
  const normalized = candidate.replace(/\//g, "\\").toLowerCase();
  return WINDOWS_SYSTEM_BASH_MARKERS.some((marker) => normalized.includes(marker));
}

/**
 * Windows Git Bash 发现：固定安装位 + PATH 里 git 反推安装根。
 * 双证（`bin\bash.exe` 且 `git-bash.exe`）挡掉只带一个 exe 的代理 shim。
 */
function findWindowsGitBash(probe: ShellProbe): string | null {
  const p = path.win32;
  const env = probe.env;
  const roots = new Set<string>();
  const addRoot = (root: string | undefined): void => {
    const value = root?.trim().replace(/[\\/]+$/, "");
    if (value !== undefined && value !== "") roots.add(value);
  };
  // 固定安装位：%ProgramFiles%\Git、%ProgramFiles(x86)%\Git、%LOCALAPPDATA%\Programs\Git
  for (const key of ["ProgramFiles", "ProgramFiles(x86)"]) {
    if (env[key]) addRoot(p.join(env[key] as string, "Git"));
  }
  if (env.LOCALAPPDATA) addRoot(p.join(env.LOCALAPPDATA, "Programs", "Git"));
  // PATH 里每个 git.exe 都可能是「代理或精简安装」：反推两层根，逐个验配套件后再下一个
  for (const dir of (env.PATH ?? "").split(";").filter((entry) => entry !== "")) {
    for (const exe of ["git.exe", "git.cmd", "git.bat"]) {
      if (!probe.exists(p.join(dir, exe))) continue;
      addRoot(p.join(dir, ".."));
      addRoot(p.join(dir, "..", ".."));
    }
  }
  for (const root of roots) {
    const bash = p.join(root, "bin", "bash.exe");
    if (!probe.exists(bash)) continue;
    if (!probe.exists(p.join(root, "git-bash.exe"))) continue;
    return bash;
  }
  return null;
}

/** bash 可执行文件（见文件头解析顺序）；找不到给可行动报错 */
export function resolveBash(probe: ShellProbe = defaultShellProbe): string {
  if (probe.platform !== "win32") {
    const found = resolveOne(probe, "bash");
    if (found === null) throw new ShellError("bash was not found on PATH");
    return found;
  }
  const gitBash = findWindowsGitBash(probe);
  if (gitBash !== null) return gitBash;
  const bare = resolveOne(probe, "bash");
  if (bare !== null && !isWindowsSystemBash(bare)) return bare; // MSYS2 / Cygwin 兜底
  throw new ShellError(
    "Git Bash was not found; install Git for Windows (provides bash.exe) or use the powershell tool. " +
      (bare === null
        ? "No `bash` is on PATH either."
        : `The \`bash\` on PATH (${bare}) is the WSL launcher, which cannot run Windows working directories.`),
  );
}

/** powershell 可执行文件：pwsh 7+ 优先，回落 Windows PowerShell 5.1 */
export function resolvePowershell(probe: ShellProbe = defaultShellProbe): string {
  for (const name of ["pwsh", "powershell"]) {
    const found = resolveOne(probe, name);
    if (found !== null) return found;
  }
  throw new ShellError(
    "neither pwsh nor powershell was found on PATH; install PowerShell or use the bash tool",
  );
}

/** powershell 的 UTF-8 输出包装（5.1 默认控制台代码页会产出乱码） */
export const POWERSHELL_UTF8_PREFIX = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ";
