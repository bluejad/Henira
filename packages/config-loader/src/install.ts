// 安装口（M7 / D-105 决定 2+5）：本地目录 → 版本目录的**拷贝**管线（拷贝非 link——D-024
// 版本级不可变，源目录与已装件解耦）。纯 fs 模块不依赖宿主；REST 与会话内工具两消费者
// 共用本实现（一操作两调用者）。来源缝 v1 只收本地目录（PluginSource 判别联合给远程
// 来源留位，市场批立项时以分发形态重判）。
// 流程（dsh inspect→门→落盘→回执 同形，pnpm 机器量体裁衣不跟）：
//   inspect（package.json 解析）→ id 安全段 / 官方保留字拒装 → 同版本在盘判同异 →
//   符号链接预扫拒装（fail-closed）→ 暂存拷贝 + 同卷改名（失败不落半包）→
//   回执（application + nextStep 静态码表）

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PLUGIN_NEXT_STEP, type PluginChangeReceipt } from "@henira/protocol";
import { SAFE_SEG } from "./discovery.js";

/** 安装来源（判别联合——v1 只有本地目录；registry / zip / 市场来源随市场批按分发形态入场） */
export type PluginSource = { kind: "local-directory"; path: string };

/** 失败码（回执 reason 前缀 + 告警面同文；静态可枚举——工具码表与测试锁它） */
export type InstallFailureCode =
  | "unsupported-source"
  | "invalid-manifest"
  | "unsafe-id"
  | "unsafe-symlink"
  | "official-collision"
  | "version-conflict"
  | "copy-failed";

function failed(code: InstallFailureCode, reason: string): PluginChangeReceipt {
  return { application: "failed", reason: `[${code}] ${reason}` };
}

/** 源树符号链接预扫（2026-12-22 整体审查 P1，fail-closed）：拷贝语义 = 纯文件包——
 *  fs.cp 默认不 dereference，链接会原样装进版本目录，装载期读者 deref 即读到**包外**
 *  文件（技能正文/引擎入口外指 = 数据外泄通道）；版本目录不可变（D-024）也容不下
 *  「链接指着源目录」的活引用。拒装让作者换真文件。返回首个链接的包内相对路径。 */
async function firstSymlink(dir: string): Promise<string | undefined> {
  const walk = async (current: string, prefix: string): Promise<string | undefined> => {
    const dirents = await fs.readdir(current, { withFileTypes: true });
    for (const dirent of dirents) {
      const rel = prefix === "" ? dirent.name : `${prefix}/${dirent.name}`;
      if (dirent.isSymbolicLink()) return rel;
      if (dirent.isDirectory()) {
        const found = await walk(path.join(current, dirent.name), rel);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return walk(dir, "");
}

/** 包内目录树对照（同版本在盘判同异的最小判据）：同相对文件集合 + 逐文件字节相等；
 *  任一侧出现符号链接 = 判异（保守——拷贝语义下链接包不该出现，宁可让用户换版本号） */
async function treeMatches(a: string, b: string): Promise<boolean> {
  const walk = async (dir: string): Promise<Map<string, "file" | "link">> => {
    const out = new Map<string, "file" | "link">();
    const walkInner = async (current: string, prefix: string): Promise<void> => {
      const dirents = await fs.readdir(current, { withFileTypes: true });
      for (const dirent of dirents) {
        const rel = prefix === "" ? dirent.name : `${prefix}/${dirent.name}`;
        if (dirent.isSymbolicLink()) {
          out.set(rel, "link");
          continue;
        }
        if (dirent.isDirectory()) {
          await walkInner(path.join(current, dirent.name), rel);
          continue;
        }
        if (dirent.isFile()) out.set(rel, "file");
      }
    };
    await walkInner(dir, "");
    return out;
  };
  const [filesA, filesB] = await Promise.all([walk(a), walk(b)]);
  if (filesA.size !== filesB.size) return false;
  for (const [rel, kind] of filesA) {
    if (filesB.get(rel) !== kind) return false;
    if (kind !== "file") return false; // 有链接即判异（保守）
    const [ca, cb] = await Promise.all([
      fs.readFile(path.join(a, ...rel.split("/"))),
      fs.readFile(path.join(b, ...rel.split("/"))),
    ]);
    if (!ca.equals(cb)) return false;
  }
  return true;
}

/**
 * 安装一个本地目录包（M7 ③）：拷贝进 `<pluginRoot>/<id>/<version>/`，暂存 + 同卷改名
 * （失败清理暂存，不落半包）；回执权威（application / nextStep 静态码表）。settings 零
 * 改动——发现层每次现场扫描，装完即进管理面读面。
 */
export async function installPlugin(input: {
  source: PluginSource;
  pluginRoot: string;
  officialIds: ReadonlySet<string>;
}): Promise<PluginChangeReceipt> {
  if (input.source.kind !== "local-directory") {
    return failed(
      "unsupported-source",
      "Only local directory sources are supported in v1 (remote sources arrive with the market batch).",
    );
  }
  const sourceDir = path.resolve(input.source.path);
  // ── inspect：package.json 必须在源根（npm 工程形状；无版本 = 安装不了，装时必填比装载严）──
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await fs.readFile(path.join(sourceDir, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return failed(
      "invalid-manifest",
      `No readable package.json at the source root (${sourceDir}) — a pack is an npm-shaped directory with package.json at its root.`,
    );
  }
  const name = typeof raw.name === "string" ? raw.name : "";
  if (name === "" || !SAFE_SEG.test(name)) {
    return failed(
      "invalid-manifest",
      'package.json has no usable "name" — the pack id must be non-empty and contain only letters, digits, dot, dash, underscore.',
    );
  }
  const version = typeof raw.version === "string" ? raw.version : "";
  if (version === "" || !SAFE_SEG.test(version)) {
    return failed(
      "invalid-manifest",
      'package.json has no usable "version" — install copies the pack into <id>/<version>/, so a version directory name is required.',
    );
  }
  const henira =
    raw.henira !== null && typeof raw.henira === "object" && !Array.isArray(raw.henira)
      ? (raw.henira as Record<string, unknown>)
      : undefined;
  const hasEngine = henira?.engine !== undefined;
  // 盖谁清单（M8 / D-106 决定 5）：patches 声明现读进回执（"tool:web_fetch" 形）——模型与
  // 确认卡同源；坏项就地跳过（解析宽容口径与 discovery readManifest 同精神，两处独立读）
  // 口径与 readManifest 归一对齐（2026-12-22 审查 P3：SAFE_SEG + 双声明拒）——确认卡
  // 承诺的盖谁清单必须与装配解析认得的条目一致，否则装后坏条无声蒸发
  const overrides = Array.isArray(henira?.patches)
    ? (henira.patches as unknown[])
        .map((item) => {
          if (item === null || typeof item !== "object" || Array.isArray(item)) return undefined;
          const row = item as Record<string, unknown>;
          const toolOk = typeof row.tool === "string" && row.tool !== "" && SAFE_SEG.test(row.tool);
          const serviceOk =
            typeof row.service === "string" && row.service !== "" && SAFE_SEG.test(row.service);
          if (toolOk && serviceOk) return undefined; // 双声明拒——readManifest 同条丢弃
          if (toolOk) return `tool:${row.tool}`;
          if (serviceOk) return `service:${row.service}`;
          return undefined;
        })
        .filter((v): v is string => v !== undefined)
    : [];
  // ── 官方保留字拒装（同 preparePlugins P1 口径：官方工厂已由 preset 装配，影子包拒装）──
  if (input.officialIds.has(name)) {
    return failed(
      "official-collision",
      `"${name}" collides with an official plugin id — official ids are reserved; pick another id for the pack.`,
    );
  }
  // ── 同版本在盘：内容一致 = already-installed（无变更）；不一致 = 拒（版本目录不可变 D-024）──
  const target = path.join(input.pluginRoot, name, version);
  const exists = await fs
    .stat(target)
    .then((s) => s.isDirectory())
    .catch(() => false);
  if (exists) {
    if (await treeMatches(sourceDir, target)) {
      return {
        id: name,
        version,
        application: "already-installed",
        nextStep: PLUGIN_NEXT_STEP.alreadyInstalled,
      };
    }
    return failed(
      "version-conflict",
      `Version ${version} of "${name}" is already installed with different content — version directories are immutable; bump the version to install the change.`,
    );
  }
  // ── 符号链接拒装（fail-closed，见 firstSymlink）；拷贝 filter 再拦一道（预扫与拷贝
  //  之间的竞窗——预扫过后源树被并发改出链接时 cp 当场失败，暂存由下方 catch 清理）──
  const symlinkAt = await firstSymlink(sourceDir);
  if (symlinkAt !== undefined) {
    return failed(
      "unsafe-symlink",
      `"${symlinkAt}" is a symbolic link — packs install as plain copied files; links can point outside the pack, so replace it with a real file.`,
    );
  }
  // ── 暂存拷贝 + 同卷改名：失败不落半包（target 出现 = 全部文件已在盘）──
  const staging = path.join(input.pluginRoot, `.staging-${randomUUID()}`);
  try {
    await fs.mkdir(path.dirname(target), { recursive: true }); // rename 要求目标父目录在册
    await fs.cp(sourceDir, staging, {
      recursive: true,
      filter: async (src) => {
        if (path.basename(src) === ".git") return false; // 源工作区常带版本库——历史不进包
        const st = await fs.lstat(src);
        if (st.isSymbolicLink()) throw new Error("[unsafe-symlink] appeared during copy");
        return true;
      },
    });
    await fs.rename(staging, target);
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith("[unsafe-symlink]")) {
      return failed(
        "unsafe-symlink",
        "The pack gained a symbolic link between inspection and copy — packs install as plain copied files; replace links with real files.",
      );
    }
    return failed("copy-failed", `Copy failed: ${message}`);
  }
  return {
    id: name,
    version,
    application: hasEngine ? "awaiting-confirm" : "applied",
    nextStep: hasEngine ? PLUGIN_NEXT_STEP.awaitingConfirm : PLUGIN_NEXT_STEP.appliedContent,
    ...(overrides.length > 0 ? { overrides } : {}),
  };
}
