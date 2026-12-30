// 命令发现（commands.md §1–§2）：用户级插件包 `commands/<名>.md` 扫描 + 校验 + 消解。
// 与 plugin-skills discovery 同族同口径（五级来源的命令版 v1 只有级 4；格式校验/消解/容错
// 一致）——两包各自私有实现不互相 import（P8 读者可换，共享工具函数会造耦合；
// frontmatter 切分与版本目录挑选为 skills 同款复制的注释指认，非双源漂移面：格式定稿
// 分住 plugins.md §4 两行）。

import { promises as fs } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

/** stem kebab-case（skills SKILL_NAME 同款复制） */
const COMMAND_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_DESCRIPTION_LENGTH = 1024;
/** 64KB 按 **UTF-8 字节**计（盲审 P2-3：UTF-16 length 会让 4 万汉字 ~120KB 放行） */
const MAX_COMMAND_BYTES = 64 * 1024;

/** 一个待扫描命令根（v1 只有用户级插件包一级） */
export interface CommandRootSpec {
  /** 插件包 id（消解键 + source 字段） */
  packId: string;
  dir: string;
}

/** 扫描产出：消解前的一条已装载命令（含模板正文——扫描即读，expand 按需用） */
export interface LoadedCommand {
  name: string;
  description: string;
  argumentHint?: string;
  packId: string;
  path: string;
  content: string;
}

export interface CommandScanResult {
  commands: LoadedCommand[];
  warnings: string[];
}

interface RawFrontmatter {
  description?: unknown;
  [key: string]: unknown;
}

/** frontmatter 切分（skills splitSkillFile 同款复制，**含 BOM 剥离**——Windows 记事本 /
 *  PowerShell 默认产 UTF-8 BOM，不剥会被判「frontmatter 缺失」整条跳过，盲审 P2-4）：
 *  `---\n…\n---` 剥离，body 原样 */
function splitCommandFile(raw: string): { data: RawFrontmatter | undefined; body: string } {
  const source = raw.replace(/^\uFEFF/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (match === null) return { data: undefined, body: source.trim() };
  let data: RawFrontmatter | undefined;
  try {
    const parsed = parseYaml(match[1]) as unknown;
    if (parsed !== null && typeof parsed === "object") data = parsed as RawFrontmatter;
  } catch {
    data = undefined; // 坏 YAML → 校验矩阵「frontmatter 缺失」分支（告警文案区分见下）
  }
  return { data, body: source.slice(match[0].length).trim() };
}

/** argument-hint 宽容标量化：YAML 流式序列 `argument-hint: [env] [分支]` 会被解析成
 *  数组（未引号写法的常见意外）——join 回展示串；其他标量 String 化；对象/空忽略 */
function scalarHint(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (Array.isArray(value)) {
    const joined = value
      .filter((item) => typeof item === "string")
      .map((item) => item.trim())
      .join(" ");
    return joined !== "" ? joined : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

/** 包目录下的版本目录取最高版本（skills pickLatestVersion 同款复制） */
async function pickLatestVersion(packDir: string): Promise<string | undefined> {
  let names: string[];
  try {
    names = (await fs.readdir(packDir, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name);
  } catch {
    return undefined;
  }
  const numeric = names
    .map((name) => ({ name, segments: name.split(".").map((part) => Number(part)) }))
    .filter(
      ({ segments }) => segments.length > 0 && segments.every((n) => Number.isInteger(n) && n >= 0),
    );
  if (numeric.length === 0) return undefined;
  numeric.sort((a, b) => {
    const len = Math.max(a.segments.length, b.segments.length);
    for (let i = 0; i < len; i += 1) {
      const av = a.segments[i] ?? 0;
      const bv = b.segments[i] ?? 0;
      if (av !== bv) return av - bv;
    }
    return 0;
  });
  return numeric[numeric.length - 1]?.name;
}

/** 用户级插件包命令根（commands.md §2；D-112 双形状：flat = `plugins/<id>/commands/`
 *  优先——一盘一份包根直下即槽；旧形状存量 = `plugins/<id>/<最高版本>/commands/`）；
 *  目录不存在 = 无来源（静默）；读失败（权限等）≠ 没有——告警按空处理（skills 同款） */
export async function resolveCommandRoots(
  heniraHome: string,
  warn: (message: string) => void,
): Promise<CommandRootSpec[]> {
  const packsDir = path.join(heniraHome, "plugins");
  let packIds: string[] = [];
  try {
    packIds = (await fs.readdir(packsDir, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name)
      .sort((a, b) => (a < b ? -1 : 1));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      warn(`plugins root "${packsDir}" unreadable, treated as empty: ${String(err)}`);
    }
    return [];
  }
  const roots: CommandRootSpec[] = [];
  for (const packId of packIds) {
    const packDir = path.join(packsDir, packId);
    // flat 优先（D-112）：包根直下 commands/ 在 = 一盘一份形状
    const flatSlot = path.join(packDir, "commands");
    const flatIsDir = await fs
      .stat(flatSlot)
      .then((s) => s.isDirectory())
      .catch(() => false);
    if (flatIsDir) {
      roots.push({ packId, dir: flatSlot });
      continue;
    }
    const version = await pickLatestVersion(packDir);
    if (version === undefined) continue;
    roots.push({ packId, dir: path.join(packDir, version, "commands") });
  }
  return roots;
}

/** 扫一个根：`<名>.md` 单层不递归（commands.md §1）。校验矩阵逐条跳过 + 告警 */
async function scanRoot(spec: CommandRootSpec, warnings: string[]): Promise<LoadedCommand[]> {
  const dirents = await fs
    .readdir(spec.dir, { withFileTypes: true })
    .catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return []; // 包无 commands/ 槽 = 无命令，不告警
      throw err;
    });
  const out: LoadedCommand[] = [];
  for (const dirent of dirents) {
    if (!dirent.isFile() || !dirent.name.toLowerCase().endsWith(".md")) continue;
    const stem = dirent.name.slice(0, -3); // 去 ".md"
    const file = path.join(spec.dir, dirent.name);
    try {
      const raw = await fs.readFile(file, "utf8");
      if (Buffer.byteLength(raw, "utf8") > MAX_COMMAND_BYTES) {
        warnings.push(
          `command "${stem}" from ${spec.packId} skipped: file exceeds 64KB (utf8 bytes)`,
        );
        continue;
      }
      const { data, body } = splitCommandFile(raw);
      if (data === undefined) {
        // 两种成因分开说（盲审 P3-4：告警文案误导排查方向）——BOM 已剥，到这仍是
        // 无块 = 真没写；YAML 解析失败同样落到 data undefined，用 marker 区分
        warnings.push(
          `command "${stem}" from ${spec.packId} skipped: missing or invalid frontmatter block (--- … --- with valid YAML)`,
        );
        continue;
      }
      if (typeof data.description !== "string" || data.description.trim() === "") {
        warnings.push(
          `command "${stem}" from ${spec.packId} skipped: missing required "description"`,
        );
        continue;
      }
      const description = data.description.trim();
      if ([...description].length > MAX_DESCRIPTION_LENGTH) {
        warnings.push(
          `command "${stem}" from ${spec.packId} skipped: description exceeds ${MAX_DESCRIPTION_LENGTH} chars`,
        );
        continue;
      }
      if (!COMMAND_NAME.test(stem)) {
        warnings.push(`command "${stem}" from ${spec.packId} skipped: name is not kebab-case`);
        continue;
      }
      if (body === "") {
        warnings.push(`command "${stem}" from ${spec.packId} skipped: empty body`);
        continue;
      }
      const argumentHint = scalarHint(data["argument-hint"]);
      out.push({
        name: stem,
        description,
        ...(argumentHint !== undefined ? { argumentHint } : {}),
        packId: spec.packId,
        path: file,
        content: body,
      });
    } catch (err) {
      warnings.push(
        `command file "${file}" failed to load: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return out;
}

/** 扫描全部根 → 校验 → 消解。永不 reject（单根 / 单文件失败降级告警，commands.md §4 契约）。
 *  消解：同名大小写折叠，包 id 字典序靠前者赢（skills.md §2 同款，D-032） */
export async function scanCommands(roots: readonly CommandRootSpec[]): Promise<CommandScanResult> {
  const warnings: string[] = [];
  const loaded: { command: LoadedCommand; order: number }[] = [];
  let order = 0;
  for (const spec of roots) {
    try {
      for (const command of await scanRoot(spec, warnings)) {
        loaded.push({ command, order });
        order += 1;
      }
    } catch (err) {
      warnings.push(
        `command source "${spec.packId}" (${spec.dir}) skipped: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  // roots 本身按包 id 字典序构造（resolveCommandRoots sort）——同根内发现序即平局键
  const byKey = new Map<string, LoadedCommand>();
  for (const entry of loaded) {
    const key = entry.command.name.toLowerCase();
    const existing = byKey.get(key);
    if (existing !== undefined) {
      const loser =
        entry.command.packId > existing.packId || entry.command.packId === existing.packId
          ? entry.command
          : existing;
      warnings.push(
        `command "${loser.name}" from ${loser.packId} ignored because a higher-priority command already exists`,
      );
      if (loser !== entry.command) byKey.set(key, entry.command);
      continue;
    }
    byKey.set(key, entry.command);
  }
  const commands = [...byKey.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return { commands, warnings };
}
