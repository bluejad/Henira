// npm 拉取机器（D-112 批 1 / 决定 1）：spawn npm 拉 tarball + 系统 tar 解包——npm 来源
// 安装的「取包」半程，落盘校验半程归 install.ts（symlink 预扫 / engines 门 / 暂存改名）。
// 选型留档（四家参照 + 三方案对照）：
//   spawn npm（定案）——吃用户 .npmrc（镜像源 / token / 代理），国内镜像刚需免费；
//     dsh 同构选择（spawn pnpm view/add，plugin-manager/src/versions.ts + index.ts:1125）；
//   pacote 排除——npm 内部库依赖链 20+，dsh 未用；
//   手写 packument fetch 排除——绕过 .npmrc 镜像配置 = 倒退。
// tarball 解包用系统 tar（Win10+ 自带 bsdtar / mac/linux 自带）零新依赖——tar 格式变体
// （ustar / pax / GNU）不手写。EXE 形态（无系统 npm）临近时换机器另判（D-112 备注）。
// 安全：spec（npm 名 / git 形态统一）在本文件入口过 SAFE_SPEC 字符白名单——白名单不含
// 任何 shell 元字符，拼接无歧义（npm 名另经 install.ts npmIdOf 的 SAFE_SEG / scope 规则
// 验 id 换算；git 形态字符集放得宽，防线收在 fetch 层统一承担）；npm 等待有超时（挂死不拖宿主）。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/** npm 拉取失败码（回执 reason 前缀 + 测试锁）：机器层四态 + 解包一层 */
export type NpmFetchFailureCode =
  | "npm-not-found"
  | "not-found"
  | "registry-failed"
  | "unsafe-id"
  | "unpack-failed";

/**
 * spec 字符白名单（npm pack 参数统一闸，shell:true 拼接前的注入防线）：npm 名
 * （`@henira/<id>` / 裸名 / 名@version）与 git 形态（`github:u/r`、`https://...` 网页链接、
 * `git+ssh://`、`git@host:path.git`、`user/repo` 简写、`#ref` 片段）的合法字符全集——
 * 空格、引号、`;`、`&`、`|`、`$`、反引号、括号、通配符、反斜杠等一切 shell 元字符
 * 与 npm/git spec 用不上的字符全拒。GitHub 来源规格校验放开（D-112 后续批）靠这道闸
 * 维持「参数内容无 shell 歧义」的封死承诺。
 */
export const SAFE_SPEC = /^[A-Za-z0-9@:._~+/#-]+$/;

export class NpmFetchError extends Error {
  code: NpmFetchFailureCode;
  constructor(code: NpmFetchFailureCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** npm pack / tar 都可能慢（大包下载）——单命令硬顶（dsh lookupTimeout/idleTimeout 的量体裁衣） */
const COMMAND_TIMEOUT_MS = 300_000;

interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** spawn 一个命令收全量 stdout（shell 走系统壳——Windows 上 npm 是 .cmd shim 必须
 *  cmd；Unix 拼接串 + shell:false 会把整条命令当单个文件名找，两端都必须 shell）；
 *  超时杀进程不留孤儿（缺省 COMMAND_TIMEOUT_MS，npm view 等轻查询可另配短帽）。
 *  参数拼进命令串（args 数组 + shell:true 的组合是 Node ≥22
 *  DEP0190 弃用形状）；注入面 = 参数内容本身，入口统一过 SAFE_SPEC 白名单
 *  封死——白名单字符不含 shell 元字符，拼接无歧义。 */
function runCommand(
  command: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number },
): Promise<RunResult> {
  const timeoutMs = opts?.timeoutMs ?? COMMAND_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const child = spawn([command, ...args].join(" "), {
      shell: true,
      ...(opts?.cwd !== undefined ? { cwd: opts.cwd } : {}),
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new NpmFetchError("registry-failed", `${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        reject(
          new NpmFetchError(
            "npm-not-found",
            `"${command}" is not available on PATH — installing from npm needs the npm CLI (it ships with Node).`,
          ),
        );
      } else {
        reject(new NpmFetchError("registry-failed", `${command} failed to start: ${err.message}`));
      }
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode });
    });
  });
}

/**
 * 拉一个 npm 包（npm 名或 git 形态 spec）的最新（或指定）版本 tarball 并解到暂存目录。
 * git 形态（github: 简写 / 网页链接 / git URL）原样透传 npm pack——npm pack 对 git 源
 * 会跑对方仓库的 prepare 脚本（npm 老规矩，dsh pnpm 克隆同层），产物同构 tarball。
 * @returns 解包后的实包根目录（`<unpackDir>/package/`，npm tarball 固定前缀）；
 *          调用方负责清理 download/unpack 两层暂存。
 * @throws NpmFetchError（code 见 NpmFetchFailureCode）
 */
export async function fetchNpmPackage(
  name: string,
  destDir: string,
  version?: string,
): Promise<string> {
  const spec = version === undefined ? name : `${name}@${version}`;
  if (!SAFE_SPEC.test(spec)) {
    throw new NpmFetchError(
      "unsafe-id",
      `"${spec}" contains characters that are not allowed in an install source (npm name or git URL).`,
    );
  }
  const downloadDir = path.join(destDir, "download");
  const unpackDir = path.join(destDir, "unpack");
  await fs.mkdir(downloadDir, { recursive: true });
  // ── npm pack：只拉 tarball 不装依赖树（纯拷贝模型不需要 node_modules；--json 好
  //  解析——stdout 末段为 [{"filename": "pkg-1.2.3.tgz", ...}]，进度条走 stderr 不混入）──
  const packed = await runCommand("npm", [
    "pack",
    spec,
    "--pack-destination",
    downloadDir,
    "--json",
  ]);
  if (packed.exitCode !== 0) {
    const noise = `${packed.stderr}\n${packed.stdout}`.trim();
    if (/\bE404\b|Not found|not in the registry/i.test(noise)) {
      throw new NpmFetchError("not-found", `Package ${spec} does not exist on the registry.`);
    }
    throw new NpmFetchError(
      "registry-failed",
      `npm pack failed for ${spec} (exit ${packed.exitCode}): ${noise.slice(-400)}`,
    );
  }
  const tarball = parsePackFilename(packed.stdout);
  if (tarball === undefined) {
    throw new NpmFetchError(
      "registry-failed",
      `npm pack printed no tarball filename — unexpected npm output: ${packed.stdout.trim().slice(-200)}`,
    );
  }
  // ── 系统 tar 解包：tarball 固定顶层 package/ 目录（npm 打包规范），实包根 = unpack/package。
  //  cwd 挂 download 目录走**相对路径**——Windows 上 PATH 里的 GNU tar（Git Bash 等）把
  //  `C:\...` 盘符当远程主机名（"Cannot connect to C: resolve failed"），裸文件名 +
  //  相对 -C 两家 tar（GNU / Windows bsdtar / mac linux）通吃。──
  await fs.mkdir(unpackDir, { recursive: true });
  const untar = await runCommand("tar", ["-xzf", tarball, "-C", "../unpack"], {
    cwd: downloadDir,
  });
  if (untar.exitCode !== 0) {
    throw new NpmFetchError(
      "unpack-failed",
      `tar failed to extract the pack tarball (exit ${untar.exitCode}): ${(untar.stderr || untar.stdout).trim().slice(-400)}`,
    );
  }
  const root = path.join(unpackDir, "package");
  const stat = await fs.stat(root).catch(() => undefined);
  if (stat?.isDirectory() !== true) {
    throw new NpmFetchError(
      "unpack-failed",
      "The pack tarball did not contain a package/ directory.",
    );
  }
  return root;
}

/** npm pack --json 输出里的 tarball 文件名（相对 pack-destination） */
function parsePackFilename(stdout: string): string | undefined {
  const start = stdout.indexOf("[");
  if (start < 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const first = parsed[0] as { filename?: unknown } | undefined;
  return typeof first?.filename === "string" && first.filename !== "" ? first.filename : undefined;
}

/** 查一个 npm 包的 registry latest 版本（D-112 批 4 更新徽章数据源）：spawn npm view。
 *  轻查询用 20s 短帽（与 pack 的 300s 下载帽分开量裁——挂死的 view 不拖更新检查）；
 *  并发与缓存归调用方（宿主 registry 端点），本函数只做单次查询。
 *  @throws NpmFetchError（not-found / registry-failed） */
export async function npmLatestVersion(name: string): Promise<string> {
  const viewed = await runCommand("npm", ["view", name, "version", "--json"], {
    timeoutMs: 20_000,
  });
  if (viewed.exitCode !== 0) {
    const noise = `${viewed.stderr}\n${viewed.stdout}`.trim();
    if (/\bE404\b|Not found|not in the registry/i.test(noise)) {
      throw new NpmFetchError("not-found", `Package ${name} does not exist on the registry.`);
    }
    throw new NpmFetchError(
      "registry-failed",
      `npm view failed for ${name} (exit ${viewed.exitCode}): ${noise.slice(-300)}`,
    );
  }
  // --json = 版本号以 JSON 字符串吐出；容忍旧 npm / 镜像的裸文本输出（semver 形状直收）
  const trimmed = viewed.stdout.trim();
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "string" && parsed !== "") return parsed;
  } catch {
    // 裸文本回落（下方形状闸把关）
  }
  if (/^[0-9][0-9A-Za-z.\-+]*$/.test(trimmed)) return trimmed;
  throw new NpmFetchError(
    "registry-failed",
    `npm view printed no version for ${name}: ${trimmed.slice(-200)}`,
  );
}

/** 暂存目录名前缀（install.ts 的 .staging-* 与 npm 取包暂存共用一层命名约定） */
export function npmStagingDirName(): string {
  return `.staging-${randomUUID()}`;
}
