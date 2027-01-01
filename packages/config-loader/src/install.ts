// 安装口（M7 / D-105 决定 2+5；D-112 批 1 重构）：来源 → `plugins/<id>/` 的**拷贝**管线
// （拷贝非 link——D-024 版本级不可变，源目录与已装件解耦）。纯 fs 模块不依赖宿主；
// REST 与会话内工具两消费者共用本实现（一操作两调用者）。
// 来源缝（D-112 决定 7 三路之二）：local-directory（AI 直写 / 手工放）+ npm-package
// （第二来源，npm 名或 git 形态——github: 简写 / GitHub 网页链接 / git URL 透传 npm pack，
// id 从清单 name 换算）。zip / 市场来源随市场批按分发形态重判。
// 盘上形状（D-112 决定 4/6）：**一盘一份**——`<pluginRoot>/<id>/` 平铺单版本（版本只住
// 清单），换装 = 装同 id（**落新删旧**：预检与拷贝全过、新目录就绪后才动旧目录——
// rename 落位失败当场回滚，旧包回位，「先验新后卸旧」铁律的盘上兑现）。旧多版本目录
// `<id>/<version>/` 存量照常可读（discovery 双形状），该 id 下次换装自然收敛，不写迁移器。
// 流程（dsh inspect→门→落盘→回执 同形，pnpm 机器量体裁衣不跟）：
//   来源半程（npm = npm pack 拉 tarball + tar 解包；local = 直用）→
//   inspect（package.json 解析）→ id 判定（npm 名剥 scope 换算 / local 取清单 name）→
//   engines.henira 装前预检（豁免集内跳过——dsh incompatible-version 同判）→
//   id 安全段 / 官方保留字拒装 → 盘上探测（flat / versioned）→ 同版本判同异 →
//   符号链接预扫拒装（fail-closed）→ 新包就绪（local 暂存拷贝 / npm 零二次拷贝直用）→
//   落新删旧（trash 换装次序）→ 回执（application + nextStep 静态码表）

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PLUGIN_NEXT_STEP, type PluginChangeReceipt } from "@henira/protocol";
import { matchesEngineRange, npmIdOf, SAFE_SEG } from "./discovery.js";
import { fetchNpmPackage, NpmFetchError, npmStagingDirName, SAFE_SPEC } from "./npm-fetch.js";

/** 安装来源（判别联合，D-112 决定 7）：local-directory = AI 直写 / 手工放目录；
 *  npm-package = 第二来源拉取（name 收 npm 包名或 git 形态地址；version 缺省 = registry
 *  latest，git 形态不接 version——钉版本在 spec 里带 #ref） */
export type PluginSource =
  | { kind: "local-directory"; path: string }
  | { kind: "npm-package"; name: string; version?: string };

/**
 * git 形态 spec 判定（GitHub 拉取批）：npm pack 原生吃 git 源（实测），判定交给 npm——
 * 这里只负责分流（version 拒 / id 从清单 name 取 / 白名单两道闸同守）。
 *  - 含 `://`：https / git+https / git+ssh 网页或传输链接
 *  - `git+` / `git@` 前缀：npm git 传输协议形
 *  - `github:` / `gitlab:` / `bitbucket:` / `gist:` 前缀（dsh install-spec GIT_SHORTHAND 同集）
 *  - `.git` 结尾：URL 缩写形
 *  - 含 `/` 且不以 `@` 开头：`user/repo` 简写（npm 当 github 处理；npm 名含 `/` 只有 scoped 形）
 *  npm: 前缀不收（表单/工具直接填包名，无此需求；生僻形走 git 分支失败回执人话可读）。
 */
function isGitSpec(spec: string): boolean {
  return (
    spec.includes("://") ||
    spec.startsWith("git+") ||
    spec.startsWith("git@") ||
    /^(github|gitlab|bitbucket|gist):/.test(spec) ||
    spec.endsWith(".git") ||
    (spec.includes("/") && !spec.startsWith("@"))
  );
}

/** 失败码（回执 reason 前缀 + 告警面同文；静态可枚举——工具码表与测试锁它）。
 *  npm 五态随 D-112 批 1 加入（npm-fetch.ts NpmFetchFailureCode 同名透传）。 */
export type InstallFailureCode =
  | "unsupported-source"
  | "invalid-manifest"
  | "unsafe-id"
  | "unsafe-symlink"
  | "official-collision"
  | "version-conflict"
  | "incompatible-version"
  | "npm-not-found"
  | "not-found"
  | "registry-failed"
  | "unpack-failed"
  | "copy-failed";

function failed(code: InstallFailureCode, reason: string): PluginChangeReceipt {
  // failureCode 与 reason 前缀同文（D-112 批 4）：UI 据静态码分支（incompatible-version
  // → 出 engineWaiver 豁免入口），不解析人话串
  return { application: "failed", reason: `[${code}] ${reason}`, failureCode: code };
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

/** 盘上现状探测（一盘一份，D-112 批 2 形状定案）：flat = `<id>/package.json` 在
 *  （单版本，版本读清单）。undefined = id 目录不在 / 旧形状存量 / 空壳无包——
 *  **旧两层 `<id>/<version>/` 兼容已砍**（2026-12-31 批 2）：旧形状目录判 undefined =
 *  空壳，恢复默认/手装换装顶掉（收敛进 flat）。
 *  导出复用：restore-defaults 缺件判据同尺（目录在 ≠ 包在——空壳可被恢复默认换装顶掉，
 *  2026-12-30 批 1 审查 P2 归一，server 与 SDK 两宿主共用）。 */
export type InstalledOnDisk = { shape: "flat"; dir: string; version: string };

export async function detectInstalled(
  pluginRoot: string,
  id: string,
): Promise<InstalledOnDisk | undefined> {
  const dir = path.join(pluginRoot, id);
  const flatRaw = await fs
    .readFile(path.join(dir, "package.json"), "utf8")
    .then((text) => JSON.parse(text) as Record<string, unknown>)
    .catch(() => undefined);
  if (flatRaw !== undefined && typeof flatRaw === "object") {
    const version = typeof flatRaw.version === "string" ? flatRaw.version : "";
    if (version === "" || !SAFE_SEG.test(version)) return undefined; // 清单坏 = 视作空壳，换装顶掉
    return { shape: "flat", dir, version };
  }
  return undefined;
}

/**
 * 落新删旧的落位段（D-112 换装次序）：preparedDir（与 pluginRoot 同卷的新包就绪目录）
 * → target。target 在场 = 换装：旧目录先挪 trash（改名瞬时完成，旧包始终完整）→
 * prepared rename → target → 删 trash；**中段 rename 失败当场回滚**（trash 改名回
 * target——旧包回位，新包留 prepared 由调用方清理）。rename 同卷恒瞬时，不存在拷贝窗。
 */
async function placeNew(preparedDir: string, target: string, trashDir: string): Promise<void> {
  const exists = await fs
    .stat(target)
    .then((s) => s.isDirectory())
    .catch(() => false);
  if (!exists) {
    await fs.rename(preparedDir, target);
    return;
  }
  await fs.rename(target, trashDir);
  try {
    await fs.rename(preparedDir, target);
  } catch (err) {
    // 回滚：旧包回位（先验新后卸旧——动旧目录之后新包没落位 = 全链还原）
    await fs.rename(trashDir, target).catch(() => undefined);
    throw err;
  }
  await fs.rm(trashDir, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * 安装一个包（M7 ③ / D-112 一盘一份）：落进 `<pluginRoot>/<id>/`（版本只住清单），
 * 同 id 再装 = 换装（落新删旧）；暂存 + 同卷改名（失败不落半包）；回执权威
 * （application / nextStep 静态码表）。settings 零改动——发现层每次现场扫描，装完即进
 * 管理面读面。engines 门在装前（不兼容不入盘；豁免集 = 宿主从 settings 收集传入）。
 */
export interface InstallPluginInput {
  source: PluginSource;
  pluginRoot: string;
  officialIds: ReadonlySet<string>;
  hostVersion: string;
  /** engines 预检豁免集（settings.plugins.<id>.engineWaiver 为 true 的 id；工具面不提供
   *  豁免参数——AI 撞门报给用户，豁免是用户在设置层的主动决定，D-112 决定 9 门不退） */
  engineWaivedIds?: ReadonlySet<string>;
}

/** 安装暂存与 trash 残留清理（2026-12-30 批 1 审查 P2）：进程死亡可落在任何两步之间——
 *  `.staging-<uuid>`（npm 取包 / local 暂存拷贝）与 `.trash-<uuid>`（换装旧包）就此残留
 *  且无主。按 mtime 粗判：超 1 小时 = 中断残留（正常安装生命周期 ≤ npm/tar 双 300s 超时
 *  上限，阈值与在途安装零交集——并发安装不会误删别人的暂存）。每次安装开跑顺手清一次；
 *  trash 恢复不做（目录名无 id 无法归因），丢了的重装路已有（restore-defaults / 手动再装）。 */
export async function cleanupStaleInstallArtifacts(pluginRoot: string): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(pluginRoot, { withFileTypes: true });
  } catch {
    return; // 无插件根 / 读不了 = 无残留
  }
  const staleCutoff = Date.now() - 60 * 60 * 1000;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith(".staging-") && !entry.name.startsWith(".trash-")) continue;
    const dir = path.join(pluginRoot, entry.name);
    const stat = await fs.stat(dir).catch(() => undefined);
    if (stat === undefined || stat.mtimeMs > staleCutoff) continue;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function installPlugin(input: InstallPluginInput): Promise<PluginChangeReceipt> {
  await cleanupStaleInstallArtifacts(input.pluginRoot); // 中断残留顺手清（见上注释）
  // ── 来源半程：npm = 拉包解包（npm 名先换算 id；git 形态 id 后置到清单 name——spawn
  //  参数注入面由 npm-fetch SAFE_SPEC 白名单统一封死）；local = 直接用源目录。
  //  npm 暂存（download/unpack）与 local 暂存拷贝分头清理。──
  let sourceDir: string;
  let id: string;
  let npmStaging: string | undefined;
  if (input.source.kind === "npm-package") {
    const spec = input.source.name;
    if (isGitSpec(spec)) {
      // git 形态（github: 简写 / 网页链接 / git URL）：不接 version（钉版本走 spec 内
      // #ref）；id 从解包后清单 name 取（inspect 段判定，local 同路）；白名单两道闸
      //（此处先拒给好回执，npm-fetch 入口统一再拦一道）
      if (input.source.version !== undefined) {
        return failed(
          "unsupported-source",
          `Git sources don't take a version — pin a branch or tag inside the spec instead (e.g. ${spec}#main).`,
        );
      }
      if (!SAFE_SPEC.test(spec)) {
        return failed(
          "unsafe-id",
          `"${spec}" contains characters that are not allowed in a git source.`,
        );
      }
      id = "";
    } else {
      const npmResolved = npmIdOf(spec);
      if (npmResolved === undefined) {
        return failed(
          "unsafe-id",
          `"${spec}" is not a usable package name — Henira installs from the @henira scope, plain non-scoped names, or git sources (github: shorthand / GitHub URLs).`,
        );
      }
      id = npmResolved;
    }
    npmStaging = path.join(input.pluginRoot, npmStagingDirName());
    try {
      sourceDir = await fetchNpmPackage(spec, npmStaging, input.source.version);
    } catch (err) {
      await fs.rm(npmStaging, { recursive: true, force: true }).catch(() => undefined);
      if (err instanceof NpmFetchError) return failed(err.code, err.message);
      return failed("registry-failed", err instanceof Error ? err.message : String(err));
    }
  } else if (input.source.kind === "local-directory") {
    sourceDir = path.resolve(input.source.path);
    id = ""; // local 来源 id 取清单 name（inspect 段判定）
  } else {
    return failed(
      "unsupported-source",
      "Only local directory and npm package sources are supported (zip / market sources arrive with the market batch).",
    );
  }
  // ── 落位半程（inspect → 门 → 判定 → 落位，抽 installFromSourceDir）：npm 暂存清理
  //  在 finally 单点化——主体任一失败路径（清单坏 / engines 门 / 官方撞名 / 同版本异
  //  内容 / 符号链接）都不留 .staging-<uuid> 垃圾（2026-12-30 批 1 审查 P2）──
  try {
    return await installFromSourceDir(input, sourceDir, id);
  } finally {
    if (npmStaging !== undefined) {
      await fs.rm(npmStaging, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** 落位半程（installPlugin 的 inspect → 门 → 判定 → 落位主体，抽函数只为 npm 暂存
 *  finally 清理单点化）：sourceDir = 实包根（npm = unpack/package；local = 源目录直用）；
 *  id = npm 来源已换算（npmIdOf），local 来源 = 清单 name（inspect 段判定，传入占位 ""）。 */
async function installFromSourceDir(
  input: InstallPluginInput,
  sourceDir: string,
  id: string,
): Promise<PluginChangeReceipt> {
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
      `No readable package.json at the pack root (${sourceDir}) — a pack is an npm-shaped directory with package.json at its root.`,
    );
  }
  const name = typeof raw.name === "string" ? raw.name : "";
  const version = typeof raw.version === "string" ? raw.version : "";
  if (input.source.kind === "local-directory") {
    if (name === "" || !SAFE_SEG.test(name)) {
      return failed(
        "invalid-manifest",
        'package.json has no usable "name" — the pack id must be non-empty and contain only letters, digits, dot, dash, underscore.',
      );
    }
    id = name;
  } else if (input.source.kind === "npm-package" && isGitSpec(input.source.name)) {
    // git 来源：spec 不是包名，清单 name 即身份来源——npmIdOf 同规则换算盘上 id
    //（@henira/<x> → <x>；非 scoped 原样；其他 scoped 拒装），与 npm 来源单一真源
    const manifestId = npmIdOf(name);
    if (name === "" || manifestId === undefined) {
      return failed(
        "invalid-manifest",
        `package.json says name "${name}" — a git-sourced pack must carry a usable non-scoped id (or an @henira-scoped one) in its manifest.`,
      );
    }
    id = manifestId;
  } else if (name === "" || name !== input.source.name) {
    // npm 来源 id = npm 名剥 scope（URL 参数作准——镜像投毒改清单 name 也进不了
    // 别的 id）；清单 name 与 npm 名不一致 = 包异常，拒装
    return failed(
      "invalid-manifest",
      `Package manifest says name "${name}" but the requested package is "${input.source.name}" — refusing a mismatched pack.`,
    );
  }
  if (version === "" || !SAFE_SEG.test(version)) {
    return failed(
      "invalid-manifest",
      'package.json has no usable "version" — the version is recorded in the manifest on disk, so a version is required.',
    );
  }
  const henira =
    raw.henira !== null && typeof raw.henira === "object" && !Array.isArray(raw.henira)
      ? (raw.henira as Record<string, unknown>)
      : undefined;
  const hasEngine = henira?.engine !== undefined;
  const gate =
    typeof raw.engines === "object" && raw.engines !== null && !Array.isArray(raw.engines)
      ? (raw.engines as Record<string, unknown>).henira
      : undefined;
  // ── engines.henira 装前预检（D-112 决定 5，dsh incompatible-version 同判）：门在
  //  装前——不兼容的包不入盘（装载期门照旧兜底双保险）；豁免集内跳过（用户在设置层
  //  主动豁免，AI 工具面无豁免参数）──
  const gateRange = typeof gate === "string" ? gate : undefined;
  if (
    gateRange !== undefined &&
    !matchesEngineRange(gateRange, input.hostVersion) &&
    input.engineWaivedIds?.has(id) !== true
  ) {
    return failed(
      "incompatible-version",
      `Pack requires Henira ${gateRange} but this host is ${input.hostVersion} — install a compatible version, or waive the check for "${id}" in settings if you know what you are doing.`,
    );
  }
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
  // ── 官方保留字拒装（同 preparePlugins P1 口径：官方工厂已由 preset 装配，影子包拒装；
  //  D-112 批 3 起外圈段随出厂除名放行 npm 来源——本参数语义届时缩壳核心段）──
  if (input.officialIds.has(id)) {
    return failed(
      "official-collision",
      `"${id}" collides with an official plugin id — official ids are reserved; pick another id for the pack.`,
    );
  }
  // ── 盘上探测 + 同版本判同异（一盘一份：同 id 同版本同内容 = 无变更；同版本异内容
  //  拒——版本号是内容身份，换内容 bump 版本；异版本 = 换装。旧形状存量判空壳直顶）──
  const target = path.join(input.pluginRoot, id);
  const onDisk = await detectInstalled(input.pluginRoot, id);
  const installedSameVersion =
    onDisk?.shape === "flat" && onDisk.version === version ? onDisk.dir : undefined;
  if (installedSameVersion !== undefined) {
    const same = await treeMatches(sourceDir, installedSameVersion);
    if (!same) {
      return failed(
        "version-conflict",
        `Version ${version} of "${id}" is already installed with different content — version numbers are content identity; bump the version to install the change.`,
      );
    }
    return {
      id,
      version,
      application: "already-installed",
      nextStep: PLUGIN_NEXT_STEP.alreadyInstalled,
    };
  }
  // ── 符号链接拒装（fail-closed，见 firstSymlink）；rename 链与拷贝 filter 再拦一道
  //  （预扫与落位之间的竞窗——预扫过后源树被并发改出链接时 cp 当场失败，暂存由
  //  下方 catch 清理）──
  const symlinkAt = await firstSymlink(sourceDir);
  if (symlinkAt !== undefined) {
    return failed(
      "unsafe-symlink",
      `"${symlinkAt}" is a symbolic link — packs install as plain copied files; links can point outside the pack, so replace it with a real file.`,
    );
  }
  // ── 新包就绪：npm 来源 = 解包目录直用（同卷 rename，零二次拷贝）；local 来源 =
  //  暂存拷贝（filter 拦 .git 与竞窗链接，失败不落半包）──
  let prepared: string;
  if (input.source.kind === "npm-package") {
    prepared = sourceDir; // unpack/package，已在 pluginRoot 下暂存区（同卷）
  } else {
    prepared = path.join(input.pluginRoot, `.staging-${randomUUID()}`);
    try {
      await fs.mkdir(path.dirname(prepared), { recursive: true });
      await fs.cp(sourceDir, prepared, {
        recursive: true,
        filter: async (src) => {
          if (path.basename(src) === ".git") return false; // 源工作区常带版本库——历史不进包
          const st = await fs.lstat(src);
          if (st.isSymbolicLink()) throw new Error("[unsafe-symlink] appeared during copy");
          return true;
        },
      });
    } catch (err) {
      await fs.rm(prepared, { recursive: true, force: true }).catch(() => undefined);
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith("[unsafe-symlink]")) {
        return failed(
          "unsafe-symlink",
          "The pack gained a symbolic link between inspection and copy — packs install as plain copied files; replace links with real files.",
        );
      }
      return failed("copy-failed", `Copy failed: ${message}`);
    }
  }
  // ── 落新删旧（换装次序见 placeNew）：target 在场即换装（旧形状存量一并退役）──
  try {
    await placeNew(prepared, target, path.join(input.pluginRoot, `.trash-${randomUUID()}`));
  } catch (err) {
    await fs.rm(prepared, { recursive: true, force: true }).catch(() => undefined);
    // npm 暂存归外层 installPlugin 的 finally 统一清（staging 清理单点化）
    return failed(
      "copy-failed",
      `Place failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return {
    id,
    version,
    application: hasEngine ? "awaiting-confirm" : "applied",
    nextStep: hasEngine ? PLUGIN_NEXT_STEP.awaitingConfirm : PLUGIN_NEXT_STEP.appliedContent,
    ...(overrides.length > 0 ? { overrides } : {}),
  };
}
