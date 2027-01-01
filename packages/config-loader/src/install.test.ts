// 安装口（M7 ③ / D-105 决定 2；D-112 批 1 重构）：inspect 拒装矩阵 / 拷贝语义 /
// 一盘一份（换装 = 落新删旧只留一份 / 同版本判同异）/ 旧形状 versioned 存量迁移收敛 /
// engines.henira 装前预检与豁免 / npm 来源全链（本地 registry fixture 回放——真 npm 真
// tar 零出网）/ npm 名验证。盘上形状 = `plugins/<id>/` 平铺（版本只住清单）。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installPlugin, type PluginSource } from "./install.js";
import { fetchNpmPackage } from "./npm-fetch.js";

async function makeDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(tmpdir(), prefix));
}

/** 造一个源包目录：package.json + 任意附加文件 */
async function makePack(
  root: string,
  manifest: Record<string, unknown>,
  files: Record<string, string> = {},
): Promise<string> {
  const dir = path.join(root, `src-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(manifest), "utf8");
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
  return dir;
}

const OFFICIAL = new Set(["plugin-goal", "plugin-session"]);
const HOST_VERSION = "0.4.0";

async function install(source: PluginSource, pluginRoot: string, waived?: ReadonlySet<string>) {
  return installPlugin({
    source,
    pluginRoot,
    officialIds: OFFICIAL,
    hostVersion: HOST_VERSION,
    engineWaivedIds: waived,
  });
}

/** npm pack 对本地目录打包（真 tarball 产出——npm 来源测试的包体来源）。
 *  Windows 上 .cmd shim 必须走 shell（Node ≥18.20 对 .cmd 直接 spawn 抛 EINVAL） */
async function packLocal(dir: string, dest: string): Promise<string> {
  await fs.mkdir(dest, { recursive: true });
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn("npm", ["pack", dir, "--pack-destination", dest, "--json"], {
      shell: process.platform === "win32",
    });
    let stdout = "";
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(`npm pack exit ${code}`)),
    );
  });
  const parsed = JSON.parse(out.slice(out.indexOf("["))) as { filename: string }[];
  return path.join(dest, parsed[0]!.filename);
}

describe("installPlugin（安装口 · D-112 一盘一份）", () => {
  it("内容包 → applied 平铺落位（skills/ 等槽随包走；版本只住清单；nextStep 静态句）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(
      work,
      { name: "greeter", version: "1.0.0", description: "greet" },
      { "skills/greet/SKILL.md": "---\nname: greet\ndescription: Greet\n---\n\nHi\n" },
    );
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("applied");
    expect(receipt).toMatchObject({ id: "greeter", version: "1.0.0" });
    expect(receipt.nextStep).toContain("usable in this session");
    // 平铺形状：<id>/ 直下就是包根（无版本目录层）
    const copied = await fs.readFile(
      path.join(pluginRoot, "greeter", "skills", "greet", "SKILL.md"),
      "utf8",
    );
    expect(copied).toContain("Hi");
    expect(
      JSON.parse(await fs.readFile(path.join(pluginRoot, "greeter", "package.json"), "utf8")),
    ).toMatchObject({ version: "1.0.0" });
    // 已装件与源目录解耦（拷贝语义——改源不碰已装件）
    await fs.writeFile(path.join(src, "skills", "greet", "SKILL.md"), "changed\n", "utf8");
    expect(
      await fs.readFile(path.join(pluginRoot, "greeter", "skills", "greet", "SKILL.md"), "utf8"),
    ).toContain("Hi");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("引擎件 → awaiting-confirm（henira.engine 在场即确认卡语义）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(work, {
      name: "prober",
      version: "2.0.0",
      henira: { engine: {} },
    });
    const receipt = await install(
      { kind: "local-directory", path: src },
      path.join(work, "plugins"),
    );
    expect(receipt.application).toBe("awaiting-confirm");
    expect(receipt.nextStep).toContain("release card"); // D-111：放行走对话卡，不再指设置页
    await fs.rm(work, { recursive: true, force: true });
  });

  it("inspect 拒装矩阵：无清单 / 坏 JSON / 缺 name / 缺 version / 非法 id", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const noManifest = path.join(work, "empty");
    await fs.mkdir(noManifest, { recursive: true });
    expect(
      (await install({ kind: "local-directory", path: noManifest }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const badJson = path.join(work, "bad");
    await fs.mkdir(badJson, { recursive: true });
    await fs.writeFile(path.join(badJson, "package.json"), "{", "utf8");
    expect(
      (await install({ kind: "local-directory", path: badJson }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const noName = await makePack(work, { version: "1.0.0" });
    expect((await install({ kind: "local-directory", path: noName }, pluginRoot)).reason).toContain(
      "[invalid-manifest]",
    );
    const noVersion = await makePack(work, { name: "nov" });
    expect(
      (await install({ kind: "local-directory", path: noVersion }, pluginRoot)).reason,
    ).toContain("[invalid-manifest]");
    const badId = await makePack(work, { name: "../escape", version: "1.0.0" });
    expect((await install({ kind: "local-directory", path: badId }, pluginRoot)).reason).toContain(
      "[invalid-manifest]",
    );
    await fs.rm(work, { recursive: true, force: true });
  });

  it("官方保留字拒装（official-collision）+ 非支持来源拒（unsupported-source）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const shadow = await makePack(work, { name: "plugin-goal", version: "1.0.0" });
    const receipt = await install({ kind: "local-directory", path: shadow }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[official-collision]");
    const future = await install(
      { kind: "registry", specifier: "@scope/pack" } as unknown as PluginSource,
      pluginRoot,
    );
    expect(future.reason).toContain("[unsupported-source]");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("同版本在盘：内容一致 already-installed；异内容 version-conflict（版本号 = 内容身份）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const src = await makePack(work, { name: "twin", version: "1.0.0" }, { "skills/a.md": "same" });
    expect((await install({ kind: "local-directory", path: src }, pluginRoot)).application).toBe(
      "applied",
    );
    const again = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(again.application).toBe("already-installed");
    expect(again.nextStep).toContain("nothing was changed");
    await fs.writeFile(path.join(src, "skills", "a.md"), "different", "utf8");
    const conflict = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(conflict.application).toBe("failed");
    expect(conflict.reason).toContain("[version-conflict]");
    // 已装内容未被冲突安装污染
    expect(await fs.readFile(path.join(pluginRoot, "twin", "skills", "a.md"), "utf8")).toBe("same");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("换装 = 落新删旧（盘上永远一份）：装 2.0 后 1.0 目录不存在", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const v1 = await makePack(work, { name: "iter", version: "1.0.0" }, { "skills/a.md": "v1" });
    expect((await install({ kind: "local-directory", path: v1 }, pluginRoot)).application).toBe(
      "applied",
    );
    const v2 = await makePack(work, { name: "iter", version: "2.0.0" }, { "skills/a.md": "v2" });
    const receipt = await install({ kind: "local-directory", path: v2 }, pluginRoot);
    expect(receipt.application).toBe("applied");
    expect(receipt).toMatchObject({ id: "iter", version: "2.0.0" });
    // 一盘一份：2.0 平铺在位，1.0 不留残骸；暂存与 trash 不残留
    expect(await fs.readFile(path.join(pluginRoot, "iter", "skills", "a.md"), "utf8")).toBe("v2");
    expect(
      await fs.access(path.join(pluginRoot, "iter", "1.0.0")).then(
        () => "present",
        () => "absent",
      ),
    ).toBe("absent");
    expect(
      (await fs.readdir(pluginRoot)).filter(
        (x) => x.startsWith(".staging") || x.startsWith(".trash"),
      ),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it(".git 不进包 + 源不存在拒装（invalid-manifest）+ 失败不落半包", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const withGit = await makePack(work, { name: "gitpack", version: "1.0.0" });
    await fs.mkdir(path.join(withGit, ".git"), { recursive: true });
    await fs.writeFile(path.join(withGit, ".git", "HEAD"), "ref", "utf8");
    await install({ kind: "local-directory", path: withGit }, pluginRoot);
    await expect(fs.access(path.join(pluginRoot, "gitpack", ".git"))).rejects.toThrow();
    // 源不存在 = inspect 拒（invalid-manifest）；安装暂存不残留
    const ghost = path.join(work, "ghost-src");
    const receipt = await install({ kind: "local-directory", path: ghost }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[invalid-manifest]");
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("旧形状 versioned 存量：兼容砍除后判空壳——安装直顶（flat 落位收敛，2026-12-31 批 2）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    // 手造旧形状：plugins/legacy/1.0.0/{package.json,skills/a.md}——砍兼容后 detectInstalled
    // 判 undefined（空壳），安装不再走「形状迁移 already-installed」而是直接换装顶掉
    const legacy = path.join(pluginRoot, "legacy", "1.0.0");
    await fs.mkdir(path.join(legacy, "skills"), { recursive: true });
    await fs.writeFile(
      path.join(legacy, "package.json"),
      JSON.stringify({ name: "legacy", version: "1.0.0" }),
      "utf8",
    );
    await fs.writeFile(path.join(legacy, "skills", "a.md"), "same", "utf8");
    const src = await makePack(
      work,
      { name: "legacy", version: "1.0.0" },
      { "skills/a.md": "same" },
    );
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("applied"); // 空壳直顶（不再 already-installed）
    // 形状已收敛：平铺在位、1.0.0 版本层消失
    expect(await fs.readFile(path.join(pluginRoot, "legacy", "skills", "a.md"), "utf8")).toBe(
      "same",
    );
    await expect(fs.access(path.join(pluginRoot, "legacy", "1.0.0"))).rejects.toThrow();
    await fs.rm(work, { recursive: true, force: true });
  });

  it("旧形状 versioned 存量：异版本装 = 换装（整个旧形状目录退役，多版本全删）", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    for (const v of ["0.9.0", "1.0.0"]) {
      const dir = path.join(pluginRoot, "vintage", v);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, "package.json"),
        JSON.stringify({ name: "vintage", version: v }),
        "utf8",
      );
    }
    const src = await makePack(
      work,
      { name: "vintage", version: "2.0.0" },
      { "skills/b.md": "new" },
    );
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("applied");
    expect(await fs.readFile(path.join(pluginRoot, "vintage", "skills", "b.md"), "utf8")).toBe(
      "new",
    );
    const remaining = await fs.readdir(path.join(pluginRoot, "vintage"));
    expect(remaining).toEqual(expect.arrayContaining(["package.json", "skills"]));
    expect(remaining).not.toContain("0.9.0");
    expect(remaining).not.toContain("1.0.0");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("engines.henira 装前预检：不匹配拒装不入盘（incompatible-version）；豁免集内放行", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const gated = await makePack(work, {
      name: "gated",
      version: "1.0.0",
      engines: { henira: "^9.9" },
    });
    const rejected = await install({ kind: "local-directory", path: gated }, pluginRoot);
    expect(rejected.application).toBe("failed");
    expect(rejected.reason).toContain("[incompatible-version]");
    // failureCode 静态码随回执（D-112 批 4）：UI 据此出豁免入口，不解析人话串
    expect(rejected.failureCode).toBe("incompatible-version");
    // 拒装不入盘
    await expect(fs.access(path.join(pluginRoot, "gated"))).rejects.toThrow();
    // 豁免集内 = 用户设置层主动豁免 → 放行落位
    const waived = await install(
      { kind: "local-directory", path: gated },
      pluginRoot,
      new Set(["gated"]),
    );
    expect(waived.application).toBe("applied");
    // 兼容门不受豁免影响（匹配时正常装）
    const fine = await makePack(work, {
      name: "fine",
      version: "1.0.0",
      engines: { henira: "^0.4" },
    });
    expect((await install({ kind: "local-directory", path: fine }, pluginRoot)).application).toBe(
      "applied",
    );
    await fs.rm(work, { recursive: true, force: true });
  });

  it("符号链接拒装（unsafe-symlink fail-closed）——链接外指不 deref、暂存不残留", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(
      work,
      { name: "linked", version: "1.0.0" },
      { "skills/a.md": "real file" },
    );
    // 本机无 symlink 权限（Windows EPERM）= 跳过断言；CI Linux 实跑（2026-12-22 整体审查 P1）
    let linked = false;
    try {
      await fs.writeFile(path.join(work, "outside.txt"), "secret", "utf8");
      await fs.symlink(path.join(work, "outside.txt"), path.join(src, "leak.txt"), "file");
      linked = true;
    } catch {
      // 权限缺席：用例不可构造，提前收尾（fail-closed 行为由 CI 实锚）
    }
    if (!linked) {
      await fs.rm(work, { recursive: true, force: true });
      return;
    }
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[unsafe-symlink]");
    expect(receipt.reason).toContain("leak.txt");
    // 拒装不落半包：id 目录与暂存都不残留
    await expect(fs.access(path.join(pluginRoot, "linked"))).rejects.toThrow();
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("npm 名验证：非 @henira scoped 名拒（unsafe-id）——spawn 前封死注入面", async () => {
    const work = await makeDir("henira-install-");
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "npm-package", name: "@evil/pack" }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[unsafe-id]");
    await fs.rm(work, { recursive: true, force: true });
  });

  // 2026-12-22 落码审查 P3：回执盖谁清单与 readManifest 归一同口径（SAFE_SEG + 双声明拒）——
  // 确认卡承诺的条目必须与装配解析认得的一致，坏名不得「卡上照列、装后蒸发」
  it("回执盖谁清单：好条照列；坏名 / 双声明条目不进清单（口径同 readManifest）", async () => {
    const work = await makeDir("henira-install-");
    const src = await makePack(work, {
      name: "patcher",
      version: "1.0.0",
      henira: {
        engine: {},
        patches: [
          { tool: "read" }, // 好
          { service: "web" }, // 好
          { tool: "../evil" }, // 名字非法（SAFE_SEG 不过）
          { tool: "x", service: "y" }, // 双声明拒
          { tool: 42 }, // 非字符串
          "nope", // 非对象
        ],
      },
    });
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "local-directory", path: src }, pluginRoot);
    expect(receipt.application).toBe("awaiting-confirm"); // 引擎件走确认门
    expect(receipt.overrides).toEqual(["tool:read", "service:web"]);
    await fs.rm(work, { recursive: true, force: true });
  });
});

describe("git 形态来源（GitHub 拉取批）：判定分流 + 注入白名单（全在拉取前拒，零网络）", () => {
  it("git 形态 + version → unsupported-source 拒（钉版本走 spec 内 #ref；判定四分支各锁一形）", async () => {
    const root = await makeDir("henira-git-ver-");
    try {
      for (const spec of [
        "github:user/repo", // github: 简写
        "https://github.com/user/repo", // 网页链接（:// ）
        "user/repo", // user/repo 简写（含 / 非 @ 开头）
        "git@github.com:user/repo.git", // git@ 传输形
      ]) {
        const receipt = await install({ kind: "npm-package", name: spec, version: "1.2.3" }, root);
        expect(receipt.application, spec).toBe("failed");
        expect(receipt.reason, spec).toContain("[unsupported-source]");
        expect(receipt.reason, spec).toContain("#main");
      }
      // 目录不被误落（拒绝发生在拉取之前）
      const entries = await fs.readdir(root);
      expect(entries.filter((n) => n.startsWith(".staging-"))).toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("git 形态 shell 元字符注入 → unsafe-id 拒（SAFE_SPEC 白名单双闸：install 层先拒）", async () => {
    const root = await makeDir("henira-git-inject-");
    try {
      for (const spec of [
        "github:user/repo; rm -rf /", // 命令拼接
        "github:user/repo && calc", // && 链
        "github:$(whoami)/repo", // $() 展开
        "github:user/repo `id`", // 反引号
        "github:a b/repo", // 空格
        "github:user/repo|tee x", // 管道
      ]) {
        const receipt = await install({ kind: "npm-package", name: spec }, root);
        expect(receipt.application, spec).toBe("failed");
        expect(receipt.reason, spec).toContain("[unsafe-id]");
      }
      // npm 名与合法 git 形态不误伤：npm 名带 version 走 npm 路不进 git 分支（同 version
      // 参数存在）；@henira 名与含 :// 的合法 URL 字符集均过白名单——此处只锁误拒面缺席
      //（拉包成功路径归本地 registry fixture 全链测试）
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("fetchNpmPackage 入口白名单统一闸：非法字符 spawn 前即拒（unsafe-id，零 spawn）", async () => {
    const work = await makeDir("henira-spec-gate-");
    try {
      await expect(fetchNpmPackage("github:user/repo; shutdown", work)).rejects.toMatchObject({
        code: "unsafe-id",
      });
      // 暂存层未建（校验在 mkdir 之前——零副作用）
      expect(await fs.readdir(work)).toEqual([]);
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  });
});

describe("npm 来源全链（本地 registry fixture——真 npm pack / 真 tar，零出网）", () => {
  let server: Server | undefined;
  let registryUrl: string;
  let fixtureDir: string;
  let tarballPath: string;
  const PACK_NAME = "@henira/plugin-demo";
  const GATED_NAME = "@henira/plugin-gated";
  const oldRegistry = process.env.npm_config_registry;

  beforeAll(async () => {
    fixtureDir = await makeDir("henira-npm-registry-");
    // fixture 包：scoped 官方形状（清单 name = @henira/plugin-demo → 盘上 id = plugin-demo）
    const src = await makePack(
      fixtureDir,
      { name: PACK_NAME, version: "1.0.0", description: "demo pack" },
      { "skills/demo.md": "from npm" },
    );
    tarballPath = await packLocal(src, path.join(fixtureDir, "tarball"));
    const tarball = await fs.readFile(tarballPath);
    // 带引擎门的包（engines.henira = "9.9.9"）：拉包成功后撞装前预检——失败路径暂存清理的锁
    const gatedSrc = await makePack(
      fixtureDir,
      { name: GATED_NAME, version: "1.0.0", engines: { henira: "9.9.9" } },
      { "skills/gated.md": "gated" },
    );
    const gatedTarball = await fs.readFile(
      await packLocal(gatedSrc, path.join(fixtureDir, "tarball")),
    );
    const tarballs = new Map<string, Buffer>([
      ["/demo-1.0.0.tgz", tarball],
      ["/gated-1.0.0.tgz", gatedTarball],
    ]);
    // packument 现场构造（registryUrl 在 listen(0) 随机端口后才确定——回调内闭包取现值）
    const packumentPaths = new Map<string, [name: string, tarball: string]>([
      ["/@henira/plugin-demo", [PACK_NAME, "/demo-1.0.0.tgz"]],
      ["/@henira/plugin-gated", [GATED_NAME, "/gated-1.0.0.tgz"]],
    ]);
    const packumentFor = (name: string, tarballUrl: string): string =>
      JSON.stringify({
        name,
        "dist-tags": { latest: "1.0.0" },
        versions: {
          "1.0.0": { name, version: "1.0.0", dist: { tarball: `${registryUrl}${tarballUrl}` } },
        },
      });
    server = createServer((req, res) => {
      const bare = ((req.url ?? "").split("?")[0] as string).replace(/^\/@henira%2f/, "/@henira/");
      const entry = packumentPaths.get(bare);
      if (entry !== undefined) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(packumentFor(entry[0], entry[1]));
        return;
      }
      const data = tarballs.get(bare);
      if (data !== undefined) {
        res.writeHead(200, { "content-type": "application/x-tar" });
        res.end(data);
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found", code: "E404" }));
    });
    const srv = server as Server;
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const addr = srv.address();
    if (addr === null || typeof addr === "string") throw new Error("no port");
    registryUrl = `http://127.0.0.1:${addr.port}`;
    // npm spawn 经环境变量吃 registry（npm_config_* 是 npm 官方环境配置通道）
    process.env.npm_config_registry = registryUrl;
    // 两次真 npm pack spawn（Windows .cmd shell 起跳就数秒）——满套并发负载下缺省
    // 20s 钩子帽不够（2026-12-31 九闸实锚），放宽到 60s
  }, 60_000);

  afterAll(async () => {
    if (oldRegistry === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = oldRegistry;
    server?.close();
    await fs.rm(fixtureDir, { recursive: true, force: true });
  });

  it("fetchNpmPackage：registry 拉取 → tar 解包 → 实包根（package/ 前缀剥离）", async () => {
    const work = await makeDir("henira-npm-fetch-");
    const root = await fetchNpmPackage(PACK_NAME, work);
    const manifest = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
    expect(manifest).toMatchObject({ name: PACK_NAME, version: "1.0.0" });
    expect(await fs.readFile(path.join(root, "skills", "demo.md"), "utf8")).toContain("from npm");
    await fs.rm(work, { recursive: true, force: true });
  });

  it("installPlugin npm 来源：@henira/<id> 剥 scope 落位 plugins/<id>/（scoped 清单名等价可读）", async () => {
    const work = await makeDir("henira-npm-install-");
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "npm-package", name: PACK_NAME }, pluginRoot);
    expect(receipt.application).toBe("applied");
    expect(receipt).toMatchObject({ id: "plugin-demo", version: "1.0.0" });
    expect(
      await fs.readFile(path.join(pluginRoot, "plugin-demo", "skills", "demo.md"), "utf8"),
    ).toContain("from npm");
    // npm 暂存（download/unpack）不残留
    expect((await fs.readdir(pluginRoot)).filter((x) => x.startsWith(".staging"))).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("npm 来源 not-found：registry 404 → not-found 拒装（零落盘零暂存）", async () => {
    const work = await makeDir("henira-npm-404-");
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install(
      { kind: "npm-package", name: "@henira/plugin-missing" },
      pluginRoot,
    );
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[not-found]");
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("npm 失败路径暂存清理（2026-12-30 审查 P2）：拉包成功后撞 engines 门拒装 → .staging- 不残留", async () => {
    const work = await makeDir("henira-npm-gate-");
    const pluginRoot = path.join(work, "plugins");
    const receipt = await install({ kind: "npm-package", name: GATED_NAME }, pluginRoot);
    expect(receipt.application).toBe("failed");
    expect(receipt.reason).toContain("[incompatible-version]");
    // 拉包成功（tarball + 解包已落暂存）后才撞门——finally 单点化必须把暂存清干净
    expect(
      (await fs.readdir(pluginRoot).catch(() => [])).filter((x) => x.startsWith(".staging")),
    ).toEqual([]);
    await fs.rm(work, { recursive: true, force: true });
  });

  it("中断残留顺手清（2026-12-30 审查 P2）：installPlugin 开跑清超 1h 的 .staging-/.trash-，新鲜目录不动", async () => {
    const work = await makeDir("henira-stale-");
    const pluginRoot = path.join(work, "plugins");
    await fs.mkdir(pluginRoot, { recursive: true });
    const staleStaging = path.join(pluginRoot, ".staging-old");
    const staleTrash = path.join(pluginRoot, ".trash-old");
    const freshStaging = path.join(pluginRoot, ".staging-fresh");
    for (const dir of [staleStaging, staleTrash, freshStaging]) {
      await fs.mkdir(path.join(dir, "inner"), { recursive: true });
      await fs.writeFile(path.join(dir, "inner", "f.txt"), "data", "utf8");
    }
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await fs.utimes(staleStaging, twoHoursAgo, twoHoursAgo);
    await fs.utimes(staleTrash, twoHoursAgo, twoHoursAgo);
    // 正常安装照常成功；在途安装的新鲜暂存（mtime 阈值内）不被误删
    const receipt = await install({ kind: "npm-package", name: PACK_NAME }, pluginRoot);
    expect(receipt.application).toBe("applied");
    const left = (await fs.readdir(pluginRoot)).sort();
    expect(left).toEqual([".staging-fresh", "plugin-demo"]);
    await fs.rm(work, { recursive: true, force: true });
  });
});
