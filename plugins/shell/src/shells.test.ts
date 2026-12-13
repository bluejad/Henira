// 可执行探测矩阵（shells.ts）：Windows 必须解析 Git Bash、拒绝 WSL 启动器；
// posix 行为不变。全部用注入 probe，不碰真实文件系统。

import { describe, expect, it } from "vitest";
import { resolveBash, resolvePowershell, type ShellProbe } from "./shells.js";

const WINDOWS_PATHEXT = ".COM;.EXE;.BAT;.CMD";

function probeWith(
  files: readonly string[],
  env: Record<string, string> = {},
  platform: NodeJS.Platform = "win32",
): ShellProbe {
  const present = new Set(files.map((file) => file.toLowerCase()));
  return {
    platform,
    env: { PATH: "", PATHEXT: WINDOWS_PATHEXT, ...env },
    exists: (candidate) => present.has(candidate.toLowerCase()),
  };
}

describe("resolveBash（Windows：Git Bash 解析）", () => {
  it("固定安装位：%ProgramFiles%\\Git", () => {
    const probe = probeWith(
      ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\git-bash.exe"],
      { ProgramFiles: "C:\\Program Files" },
    );
    expect(resolveBash(probe)).toBe("C:\\Program Files\\Git\\bin\\bash.exe");
  });

  it("非标准安装：PATH 里 git.exe 反推安装根（E:\\SoftwareInstall\\Git 形态）", () => {
    const probe = probeWith(
      [
        "E:\\SoftwareInstall\\Git\\cmd\\git.exe",
        "E:\\SoftwareInstall\\Git\\bin\\bash.exe",
        "E:\\SoftwareInstall\\Git\\git-bash.exe",
      ],
      { PATH: "C:\\Windows\\System32;E:\\SoftwareInstall\\Git\\cmd" },
    );
    expect(resolveBash(probe)).toBe("E:\\SoftwareInstall\\Git\\bin\\bash.exe");
  });

  it("WSL 启动器必须被拒：PATH 上只有 System32\\bash.exe → 报错而不是拿去执行", () => {
    const probe = probeWith(["C:\\Windows\\System32\\bash.exe"], {
      PATH: "C:\\Windows\\System32",
    });
    expect(() => resolveBash(probe)).toThrow(/Git Bash was not found/);
    expect(() => resolveBash(probe)).toThrow(/WSL launcher/);
  });

  it("商店存根同样被拒：WindowsApps\\bash.exe", () => {
    const probe = probeWith(["C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe"], {
      PATH: "C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps",
    });
    expect(() => resolveBash(probe)).toThrow(/WSL launcher/);
  });

  it("代理 shim 被挡：只有 bin\\bash.exe、缺 git-bash.exe 的根不认", () => {
    const probe = probeWith(["E:\\shim\\bin\\bash.exe", "E:\\shim\\git.exe"], {
      PATH: "E:\\shim",
    });
    expect(() => resolveBash(probe)).toThrow(/Git Bash was not found/);
  });

  it("MSYS2 / Cygwin 兜底：非系统目录的 bash 照用", () => {
    const probe = probeWith(["D:\\msys64\\usr\\bin\\bash.exe"], {
      PATH: "D:\\msys64\\usr\\bin",
    });
    expect(resolveBash(probe)).toBe("D:\\msys64\\usr\\bin\\bash.exe");
  });

  it("一个都没有：报错文案同时给出两条出路", () => {
    const probe = probeWith([], { PATH: "C:\\Windows" });
    expect(() => resolveBash(probe)).toThrow(/install Git for Windows/);
    expect(() => resolveBash(probe)).toThrow(/powershell/);
  });
});

describe("resolveBash（posix：行为不变）", () => {
  it("PATH 上的 bash 直接用", () => {
    const probe = probeWith(["/usr/bin/bash"], { PATH: "/usr/local/bin:/usr/bin" }, "linux");
    expect(resolveBash(probe)).toBe("/usr/bin/bash");
  });

  it("找不到 → 朴素报错", () => {
    const probe = probeWith([], { PATH: "/usr/bin" }, "darwin");
    expect(() => resolveBash(probe)).toThrow(/bash was not found on PATH/);
  });
});

describe("resolvePowershell", () => {
  it("pwsh 7 优先于 5.1", () => {
    const probe = probeWith(
      ["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"],
      { PATH: "C:\\Program Files\\PowerShell\\7;C:\\Windows\\System32\\WindowsPowerShell\\v1.0" },
    );
    expect(resolvePowershell(probe)).toBe("C:\\Program Files\\PowerShell\\7\\pwsh.exe");
  });

  it("只有 5.1 时回落 powershell.exe", () => {
    const probe = probeWith(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"], {
      PATH: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0",
    });
    expect(resolvePowershell(probe)).toBe(
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
  });
});
