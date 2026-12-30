// 插件目录发现与引擎模块装载（plugins.md §2/§3/§5 落码，批 C）：
// 发现 = 纯文件读（scanPlugins，不执行任何插件代码）；装载 = jiti 执行引擎入口
// （loadEngineModule）——宿主传 alias 把 @henira/kernel / @henira/protocol 指到唯一实例
// （§4 硬规矩的 Node 侧等价物，禁插件自带副本）。
// 失败语义一律「跳过 + 告警，不挡启动」（§3 清单坏 / §4 校验表）；本模块不依赖宿主包。

import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { HOOK_EVENTS, type HookConfig, type HookFeed } from "@henira/protocol";
import { createJiti } from "jiti";
import { parse as parseYaml } from "yaml";
import { defaultPreset, INNER_PRESET_IDS } from "./preset.js";

/** 内圈保留字（D-112 批 2 缩壳）：派生从 defaultPreset 全集缩到内圈 6——外圈官方件
 *  盘上化（npm 第二来源）后与第三方包同权（装同 id = 换装一盘一份），影子拒装与
 *  目录件保留字只对内圈成立（界面件保留字另见 preset.ts CORE_RESERVED_IDS——界面件
 *  不走目录装载，不进本集合）。原全集派生退役留痕：外圈件 npm 拉回后曾被自己的
 *  保留字拒装（换装=撞官方的旧世界语义随外圈搬家一并退役）。 */
export const OFFICIAL_PRESET_IDS: ReadonlySet<string> = new Set(
  defaultPreset.map((entry) => entry.id).filter((id) => INNER_PRESET_IDS.has(id)),
);

/** 安全段：插件 id / 版本目录名 / 入口路径段（data-directory 实测口径，ASCII 起步；
 *  安装口（install.ts）同用——导出复用，禁双源漂移） */
export const SAFE_SEG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 安全事件类型名（D-109 事件盖声明）：缝类型含分段斜杠（loop/pre-step 族）——段规则同
 *  SAFE_SEG、额外放行 "/" */
export const SAFE_EVENT_TYPE = /^[A-Za-z0-9][A-Za-z0-9/._-]*$/;

/** 槽位词表目录（2026-12-23 详情页分段口径）：每个种类背后各有一个读者件（skills/commands/
 *  hooks/mcp/ui/themes/locales/agents/engine）——词表外的目录只有被 `henira.sections` 声明
 *  才进管理面（声明 = 展示权非执行权），未声明 = 静默不装载（§3 同口径） */
export const SLOT_VOCABULARY_DIRS: ReadonlySet<string> = new Set([
  "skills",
  "commands",
  "hooks",
  "mcp",
  "ui",
  "themes",
  "locales",
  "agents",
  "engine",
]);

/** 界面槽行（2026-12-23 行语法）：name = 槽位注册键（开发面地址，管理面行不显——人话
 *  先行）；description = 包作者一句话（界面件行第二行；缺省 = 行单行，≤1024 截断） */
export interface UiSlotEntry {
  name: string;
  description?: string;
}

/** 清单 ui 段（plugins.md §3：entry 缺省 ui/main.js；title/slots 可选——slots 只做展示校验；
 *  slots 元素收字符串或 {name, description} 对象，旧字符串形兼容归一） */
export interface PluginUiManifest {
  entry: string;
  title?: string;
  slots?: UiSlotEntry[];
}

/** 行级覆盖声明（M8 / D-106 决定 1 + D-109 扩 event）：`"henira".patches` 数组归一后形状——
 *  每项一目标（tool = 盖某工具名；service = 盖某具名服务槽；event = 盖某缝上的具名监听，
 *  name = 监听名、type = 缝类型名）；声明必须兑现 */
export interface PluginPatchDecl {
  kind: "tool" | "service" | "event";
  name: string;
  /** event 種类专用：缝类型名（如 "loop/pre-step"） */
  type?: string;
}

/** 补丁状态（plugins.md §7.3 四值 + pending）：pending = 工具盖待运行期核验（双挂起矩阵
 *  在装配 start 完成后裁决）；其余四值见 D-106 决定 3/4 */
export type PluginPatchStatus = "pending" | "applied" | "inert" | "refused" | "failed";

/** 管理面读面的单条补丁行（同 mcp/hooks infos 形状家族） */
export interface PluginPatchInfo {
  kind: "tool" | "service" | "event";
  name: string;
  /** event 種类专用：缝类型名（如 "loop/pre-step"） */
  type?: string;
  /** 心脏标记（D-109 决定 5）：目标 ∈ CORE_SLOTS——确认卡强化点名警示用 */
  core?: boolean;
  status: PluginPatchStatus;
  reason?: string;
}

/** 官方件被覆盖投影（判据②「被覆盖（来源+版本）」数据源）：服务盖 = 装配换位表现算；
 *  工具盖 = 宿主核验台账合并；事件盖/replaces 同理（D-109） */
export interface PluginOverrideInfo {
  byId: string;
  kind: "tool" | "service" | "event" | "package";
  name: string;
}

/** 内圈保护集（D-106 决定 2）：内圈六件（D-105）的贡献点不可盖——管理面/内核面被盖 =
 *  绕审批后门（dsh management-required 同语义）。owner 归因值 = preset 条目 id */
export const PATCH_PROTECTED_PLUGIN_IDS: ReadonlySet<string> = new Set([
  "plugin-session",
  "plugin-llm",
  "plugin-tools",
  "plugin-approval",
  "plugin-loop",
  "plugin-manager",
]);

/** 插件清单（package.json 解析结果，M7 / D-105 决定 1——npm 工程形状；versionDir 为选中
 *  版本目录绝对路径）。name/version/description 兼任 id/版本/描述；Henira 字段：npm engines
 *  对象的 `henira` 键（兼容门，dsh engines.dsh 同款）+ `"henira"` 键（ui / engine / patches 段，
 *  M8 / D-106 决定 1）；
 *  plugin.json 形状不识别（无双认） */
export interface PluginManifest {
  id: string;
  version: string;
  name: string;
  description?: string;
  /** 引擎兼容门（§3 顶层 `engines`，2026-11-19 定名——原 `engine` 与段名撞 key） */
  engines?: string;
  ui?: PluginUiManifest;
  engine?: { entry: string };
  /** 行级覆盖声明（M8 / D-106）：`"henira".patches` 归一形状；空/缺失 = 无补丁 */
  patches?: PluginPatchDecl[];
  /** 整包替换声明（D-109 决定 4）：`"henira".replaces` 归一形状——顶替哪些官方件（id 列表） */
  replaces?: string[];
  /** 词表外目录声明（2026-12-23 自由区裁定）：`"henira".sections`——包作者给人话身份
   *  （标题+描述）的词表外内容目录；声明 = 展示权非执行权（无读者件不装载）；缺失 = 无声明段 */
  sections?: DeclaredSectionDecl[];
  versionDir: string;
  warnings: string[];
}

/** 自定义段声明行（`"henira".sections` 元素）：dir = 版本根目录下的目录名（SAFE_SEG，
 *  撞槽位词表 = 告警忽略）；title = 管理面段标题（人话）；description = 可选说明行 */
export interface DeclaredSectionDecl {
  dir: string;
  title: string;
  description?: string;
}

/** 管理面读面的自定义段（2026-12-23 详情页分段）：标题+描述即全部——目录内容
 *  （文件名/条目）零投影（用户裁：文件名对用户零意义，纯展示行无详情不可点） */
export interface DeclaredSectionInfo {
  dir: string;
  title: string;
  description?: string;
}

export interface PluginDiscovery {
  /** 每 id 一条 = 选中版本（pin ?? 最高合法版本） */
  plugins: PluginManifest[];
  /** 每 id 的全部合法清单版本（管理面版本切换用；compareVersions 降序，选中版本也在内） */
  versions: Record<string, string[]>;
  warnings: string[];
}

/** 版本目录名排序：粗 semver（x.y.z 数字段），解析失败退字典序（版本目录名即版本，D-024） */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] | undefined => {
    const parts = v.split(".");
    const nums: number[] = [];
    for (const part of parts) {
      const m = /^(\d+)/.exec(part);
      if (m === null) return undefined;
      nums.push(Number(m[1]));
    }
    return nums.length > 0 ? nums : undefined;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa === undefined || pb === undefined) return a < b ? -1 : a > b ? 1 : 0;
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

/** 平铺单文件 JSON 读取（scanPlugins 新形状探测用）：文件不在 / 不是 JSON = undefined */
async function readJsonFile(filePath: string): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as unknown;
    return raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** npm 包名 ↔ 插件 id 等价映射（D-112 批 1，单一真源）：官方 npm 发布全 @henira/* scope
 *  （43 包既成事实），盘上 id 是剥 scope 裸名（plugins/<id>/ 目录名 SAFE_SEG）——清单
 *  name 允许 `@henira/<id>` 与 `<id>` 两形（install.ts npm 来源 id 换算同规则共用，
 *  禁双源漂移）。非 @henira 的 scoped 名不匹配（v1 第二来源只收自家 scope 或非 scoped 名） */
export function pluginNameMatchesId(name: string, id: string): boolean {
  return name === id || name === `@henira/${id}`;
}

/** npm 包名 → 插件 id（install.ts npm 来源换算，反向规则同 pluginNameMatchesId）：
 *  `@henira/<x>` → `<x>`（须 SAFE_SEG）；非 scoped 名原样（SAFE_SEG 原样验）；
 *  其他 scoped 名 → undefined（拒装） */
export function npmIdOf(packageName: string): string | undefined {
  const m = /^@henira\/([^/]+)$/.exec(packageName);
  const candidate = m !== null ? (m[1] as string) : packageName;
  return SAFE_SEG.test(candidate) ? candidate : undefined;
}

/** 引擎兼容门（§3 `engines` 形如 "^0.1" / "0.1" / "0.1.x" / "*"）：只支持前缀匹配
 * （项目零 semver 依赖；0.1 期的兼容门按 major.minor 前缀判，够用且可解释） */
export function matchesEngineRange(range: string | undefined, version: string): boolean {
  if (range === undefined || range.trim() === "") return true;
  const cleaned = range.trim().replace(/^[\^~=v]+/, "");
  if (cleaned === "*" || cleaned === "x") return true;
  const want = cleaned
    .split(".")
    .map((part) => (/^\d+$/.test(part) ? Number(part) : undefined))
    .filter((n): n is number => n !== undefined);
  if (want.length === 0) return true; // 无法解析 = 不设门
  const have = version
    .replace(/^v/, "")
    .split(".")
    .map((part) => Number(/^(\d+)/.exec(part)?.[1] ?? "0"));
  return want.every((n, i) => (have[i] ?? 0) === n);
}

interface RawManifest {
  name?: unknown;
  version?: unknown;
  description?: unknown;
  /** npm engines 对象（运行时需求表，npm 标准形状）：兼容门取 `.henira` 字符串 */
  engines?: unknown;
  /** Henira 专属段：ui / engine（M8 行级覆盖的补丁声明将来同住此键） */
  henira?: unknown;
}

/** 单版本目录清单解析：缺省救缺失、写错丢整段（§3）；返回 undefined = 跳过该版本。
 *  npm 工程形状（D-105 决定 1）：package.json 唯一清单，plugin.json 不识别（无双认） */
async function readManifest(
  id: string,
  version: string,
  versionDir: string,
  warnings: string[],
): Promise<PluginManifest | undefined> {
  const prefix = `${id}@${version}`;
  let raw: RawManifest;
  try {
    raw = JSON.parse(await fs.readFile(path.join(versionDir, "package.json"), "utf8"));
  } catch {
    warnings.push(`${prefix}: package.json 缺失或损坏——跳过该版本`);
    return undefined;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    warnings.push(`${prefix}: package.json 不是对象——跳过该版本`);
    return undefined;
  }
  if (typeof raw.name !== "string" || raw.name === "") {
    warnings.push(`${prefix}: 清单缺少 name（必填）——跳过该版本`);
    return undefined;
  }
  if (!pluginNameMatchesId(raw.name, id)) {
    warnings.push(`${prefix}: name "${raw.name}" 与目录名不一致——跳过该版本`);
    return undefined;
  }
  if (raw.version !== undefined && raw.version !== version) {
    warnings.push(`${prefix}: version "${String(raw.version)}" 与版本目录名不一致——跳过该版本`);
    return undefined;
  }
  const local: string[] = [];
  const manifest: PluginManifest = {
    id,
    version,
    name: raw.name,
    versionDir,
    warnings: [],
  };
  if (typeof raw.description === "string") manifest.description = raw.description;
  if (raw.engines !== undefined) {
    if (raw.engines !== null && typeof raw.engines === "object" && !Array.isArray(raw.engines)) {
      const gate = (raw.engines as Record<string, unknown>).henira;
      if (typeof gate === "string") manifest.engines = gate;
      else if (gate !== undefined) local.push("engines.henira 不是字符串——忽略该门");
    } else {
      local.push('engines 不是对象（应为 { henira: "^x.y" }）——忽略');
    }
  }
  if (raw.henira !== undefined) {
    const henira = raw.henira as Record<string, unknown>;
    if (henira === null || typeof henira !== "object" || Array.isArray(henira)) {
      local.push("henira 段类型错误——忽略该段");
    } else {
      if (henira.ui !== undefined) {
        const ui = henira.ui as Record<string, unknown>;
        if (ui === null || typeof ui !== "object") {
          local.push("henira.ui 段类型错误——忽略该段");
        } else {
          const entry = typeof ui.entry === "string" && ui.entry !== "" ? ui.entry : "ui/main.js";
          const parsed: PluginUiManifest = { entry };
          if (typeof ui.title === "string") parsed.title = ui.title;
          if (Array.isArray(ui.slots)) {
            const slots: UiSlotEntry[] = [];
            for (const item of ui.slots) {
              if (typeof item === "string" && item !== "") {
                slots.push({ name: item }); // 旧字符串形兼容
              } else if (
                item !== null &&
                typeof item === "object" &&
                typeof (item as { name?: unknown }).name === "string" &&
                (item as { name: string }).name !== ""
              ) {
                const { name, description } = item as { name: string; description?: unknown };
                const desc =
                  typeof description === "string" && description.trim() !== ""
                    ? description.trim().slice(0, 1024)
                    : undefined;
                slots.push(desc !== undefined ? { name, description: desc } : { name });
              }
            }
            if (slots.length > 0) parsed.slots = slots;
            if (slots.length !== ui.slots.length) local.push("henira.ui.slots 含非法项——已忽略");
          } else if (ui.slots !== undefined) {
            local.push("henira.ui.slots 不是数组——忽略该字段");
          }
          manifest.ui = parsed;
        }
      }
      if (henira.engine !== undefined) {
        const eng = henira.engine as Record<string, unknown>;
        if (eng === null || typeof eng !== "object") {
          local.push("henira.engine 段类型错误——忽略该段");
        } else {
          const entry =
            typeof eng.entry === "string" && eng.entry !== "" ? eng.entry : "engine/main.js";
          manifest.engine = { entry };
        }
      }
      if (henira.patches !== undefined) {
        // 行级覆盖声明（M8 / D-106 决定 1 + D-109 扩 event）：数组、每项恰好一类目标
        // （tool / service / event+name 三选一）；坏项丢弃不挡整包（§3「写错丢整段」粒度
        // 落在条上），全坏 = 无补丁
        if (!Array.isArray(henira.patches)) {
          local.push("henira.patches 不是数组——忽略该段");
        } else {
          const decls: PluginPatchDecl[] = [];
          henira.patches.forEach((item, index) => {
            if (item === null || typeof item !== "object" || Array.isArray(item)) {
              local.push(`henira.patches[${index}] 不是对象——忽略该条`);
              return;
            }
            const row = item as Record<string, unknown>;
            const tool = row.tool;
            const service = row.service;
            const event = row.event;
            const eventName = row.name;
            const toolOk = typeof tool === "string" && tool !== "" && SAFE_SEG.test(tool);
            const serviceOk =
              typeof service === "string" && service !== "" && SAFE_SEG.test(service);
            const eventOk =
              typeof event === "string" && event !== "" && SAFE_EVENT_TYPE.test(event);
            const eventNameOk =
              typeof eventName === "string" && eventName !== "" && SAFE_SEG.test(eventName);
            const declared = [toolOk, serviceOk, eventOk && eventNameOk].filter(Boolean).length;
            if (declared > 1) {
              local.push(`henira.patches[${index}] 同时声明多类目标——忽略该条`);
              return;
            }
            if (toolOk) {
              decls.push({ kind: "tool", name: tool as string });
              return;
            }
            if (serviceOk) {
              decls.push({ kind: "service", name: service as string });
              return;
            }
            if (eventOk && eventNameOk) {
              decls.push({
                kind: "event",
                name: eventName as string,
                type: event as string,
              });
              return;
            }
            local.push(`henira.patches[${index}] 缺 tool/service/event 或名字非法——忽略该条`);
          });
          if (decls.length > 0) manifest.patches = decls;
        }
      }
      if (henira.replaces !== undefined) {
        // 整包替换声明（D-109 决定 4）：官方 id 数组；坏项剔除、全坏/缺失 = 无声明
        // （撞官方 id 照旧拒装）。目标合法性（在官方清单内 / 非管理件）在裁决段管
        if (!Array.isArray(henira.replaces)) {
          local.push("henira.replaces 不是数组——忽略该段");
        } else {
          const targets = henira.replaces.filter(
            (item): item is string => typeof item === "string" && SAFE_SEG.test(item),
          );
          const dropped = henira.replaces.length - targets.length;
          if (dropped > 0) local.push(`henira.replaces 有 ${dropped} 项非法——忽略该项`);
          if (targets.length > 0) manifest.replaces = targets;
        }
      }
      if (henira.sections !== undefined) {
        // 词表外目录声明（2026-12-23 自由区裁定）：每项 dir+title（description 可选）；
        // 坏项丢弃不挡整包；撞槽位词表的目录在此拒收（词表目录有自己的读者件与段）
        if (!Array.isArray(henira.sections)) {
          local.push("henira.sections 不是数组——忽略该段");
        } else {
          const decls: DeclaredSectionDecl[] = [];
          henira.sections.forEach((item, index) => {
            if (item === null || typeof item !== "object" || Array.isArray(item)) {
              local.push(`henira.sections[${index}] 不是对象——忽略该条`);
              return;
            }
            const row = item as Record<string, unknown>;
            const dir = row.dir;
            const title = row.title;
            if (typeof dir !== "string" || dir === "" || !SAFE_SEG.test(dir)) {
              local.push(`henira.sections[${index}] dir 缺失或非法——忽略该条`);
              return;
            }
            if (SLOT_VOCABULARY_DIRS.has(dir)) {
              local.push(`henira.sections[${index}] dir "${dir}" 是槽位词表目录——忽略该条`);
              return;
            }
            if (typeof title !== "string" || title.trim() === "") {
              local.push(`henira.sections[${index}] title 缺失——忽略该条`);
              return;
            }
            const description =
              typeof row.description === "string" && row.description.trim() !== ""
                ? row.description.trim()
                : undefined;
            decls.push({
              dir,
              title: title.trim(),
              ...(description !== undefined ? { description } : {}),
            });
          });
          if (decls.length > 0) manifest.sections = decls;
        }
      }
    }
  }
  manifest.warnings = local;
  warnings.push(...local.map((w) => `${prefix}: ${w}`));
  return manifest;
}

/**
 * 扫插件根（`~/.henira/plugins`）：每个 id 选一个版本（settings pin ?? 最高合法版本）。
 * 目录不存在 = 没有插件；坏一个不挡其他（§3 :66）。
 */
export async function scanPlugins(pluginRoot: string): Promise<PluginDiscovery> {
  const warnings: string[] = [];
  const plugins: PluginManifest[] = [];
  const versionsByPlugin: Record<string, string[]> = {};
  let ids: string[] = [];
  try {
    ids = (await fs.readdir(pluginRoot)).sort();
  } catch {
    return { plugins, versions: versionsByPlugin, warnings }; // 无插件根 = 空
  }
  for (const id of ids) {
    if (id.startsWith(".")) continue; // 安装暂存（.staging-*）等内部目录——静默跳过不告警
    if (!SAFE_SEG.test(id)) {
      warnings.push(`${id}: 插件 id 非法字符——跳过`);
      continue;
    }
    const idDir = path.join(pluginRoot, id);
    // ── 新形状（D-112 一盘一份）：<id>/package.json 在 = 平铺单版本（版本只住清单，
    //  目录名不带版本层）。npm 第二来源一律落此形状；旧形状存量照常可读（下分支），
    //  该 id 目录下次换装时自然收敛（install.ts 落新删旧）。──
    const flatRaw = await readJsonFile(path.join(idDir, "package.json"));
    if (flatRaw !== undefined) {
      const flatVersion =
        typeof (flatRaw as { version?: unknown }).version === "string"
          ? ((flatRaw as { version: string }).version as string)
          : undefined;
      if (flatVersion === undefined || !SAFE_SEG.test(flatVersion)) {
        warnings.push(`${id}: 平铺清单缺 version 或版本名非法——跳过`);
        continue;
      }
      const parsed = await readManifest(id, flatVersion, idDir, warnings);
      if (parsed !== undefined) {
        plugins.push(parsed);
        versionsByPlugin[id] = [flatVersion];
      }
      continue; // package.json 在 = flat 形状定案——不再尝试旧形状分支
    }
    // ── 旧形状（存量兼容）：<id>/<version>/ 多版本目录全扫，最高版本当选。
    //  版本钉已退役（D-112：换版本 = 卸载重装，一 id 一份一版本）——settings 里的
    //  version 字段读取忽略，旧形状存量回落最高版本。──
    let versions: string[] = [];
    try {
      versions = (await fs.readdir(idDir)).filter((v) => SAFE_SEG.test(v));
    } catch {
      continue; // 不是目录 / 读不了
    }
    if (versions.length === 0) continue;
    // 全版本解析（合法清单才参与选择）：选中版本以外的问题版本也进告警（管理面可见）
    const candidates = new Map<string, PluginManifest>();
    for (const version of versions) {
      const parsed = await readManifest(id, version, path.join(idDir, version), warnings);
      if (parsed !== undefined) candidates.set(version, parsed);
    }
    if (candidates.size === 0) continue;
    // 管理面读面：旧形状存量的全部合法版本仍列（排序降序 = 最新在前）；flat 形状单版本
    versionsByPlugin[id] = [...candidates.keys()].sort(compareVersions).reverse();
    const sorted = [...candidates.keys()].sort(compareVersions);
    plugins.push(candidates.get(sorted[sorted.length - 1] as string) as PluginManifest);
  }
  return { plugins, versions: versionsByPlugin, warnings };
}

export interface EngineModuleLoad {
  entryPath: string;
  /** 插件定义（ServiceDefinition 形状，宿主转型；形状错 = error） */
  definition?: unknown;
  /** 模块级 `export const inject`（§3 :68——manifest 不复写，单一事实源） */
  inject: string[];
  error?: string;
}

/** 模块缓存：版本目录不可变（D-024）→ 同一入口路径的装载结果可安全复用（跨会话/跨 prepare） */
const moduleCache = new Map<string, EngineModuleLoad>();

/** 违规依赖检查（§4 硬规矩）：engine/ 的标准 Node 包目录里不得出现 @henira/* 依赖 */
async function hasForbiddenDependency(engineDir: string): Promise<string | undefined> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await fs.readFile(path.join(engineDir, "package.json"), "utf8"));
  } catch {
    return undefined; // 零依赖单文件 = 合法
  }
  for (const field of ["dependencies", "peerDependencies", "devDependencies"] as const) {
    const deps = raw[field];
    if (deps === null || typeof deps !== "object") continue;
    for (const name of Object.keys(deps)) {
      if (name === "@henira/kernel" || name === "@henira/protocol" || name.startsWith("@henira/")) {
        return `${field} 含 ${name}——内核实例禁自带副本（硬规矩）`;
      }
    }
  }
  return undefined;
}

/**
 * 装载引擎入口（§4 engine 行）：jiti 执行 `engine.entry`（缺省 engine/main.js），
 * `alias` 由宿主提供（@henira/kernel / @henira/protocol → 宿主唯一实例路径）。
 * 任何失败 = error（调用方跳过该件 + 告警，不挡启动）。
 */
export async function loadEngineModule(input: {
  versionDir: string;
  entry: string;
  alias: Record<string, string>;
}): Promise<EngineModuleLoad> {
  const { versionDir, entry, alias } = input;
  const entryPath = path.resolve(versionDir, entry);
  const root = path.resolve(versionDir);
  if (!entryPath.startsWith(root + path.sep)) {
    return { entryPath, inject: [], error: "入口路径越出版本目录" };
  }
  const cached = moduleCache.get(entryPath);
  if (cached !== undefined) return cached;
  if (!existsSync(entryPath)) {
    return { entryPath, inject: [], error: `入口不存在：${entry}` };
  }
  const forbidden = await hasForbiddenDependency(path.join(versionDir, "engine"));
  if (forbidden !== undefined) {
    return { entryPath, inject: [], error: forbidden };
  }
  let result: EngineModuleLoad;
  try {
    const jiti = createJiti(import.meta.url, { alias, interopDefault: true });
    const mod = (await jiti.import(entryPath)) as Record<string, unknown>;
    const candidate =
      mod.default !== undefined && typeof mod.default === "object"
        ? (mod.default as Record<string, unknown>)
        : typeof mod.plugin === "object" && mod.plugin !== null
          ? (mod.plugin as Record<string, unknown>)
          : typeof mod.start === "function"
            ? mod
            : undefined;
    if (candidate === undefined || typeof candidate.start !== "function") {
      result = { entryPath, inject: [], error: "模块未导出插件定义（需 start 函数）" };
    } else {
      const declared = Array.isArray(mod.inject)
        ? mod.inject
        : Array.isArray((candidate as { inject?: unknown }).inject)
          ? ((candidate as { inject: unknown[] }).inject as unknown[])
          : [];
      const inject = declared.filter((s): s is string => typeof s === "string" && s !== "");
      result = { entryPath, definition: candidate, inject };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result = { entryPath, inject: [], error: `装载失败：${message}` };
  }
  if (result.error === undefined) moduleCache.set(entryPath, result); // 成功才缓存（缺依赖重装后可重试）
  return result;
}

/** 工具注册归属包装（M8 / D-106 决定 2，kernel start 归因的血统——harness 每件 start 的
 *  ctx 已绑 owner，本包装只是把它带进工具注册）：包住定义的 start，经 ctx 取 "tools" 槽时
 *  返回归属代理——register 自带 { owner: id }，工具盖双挂起的归属判据与内圈保护集判定
 *  由此供货。其余槽位原样透传；定义不具 start 形状时原样返回。宿主官方件同用（server /
 *  sdk 装配 loop 各自包一层），ctx 每次现场包（definition 共享缓存不污染）。 */
export function withToolOwner(id: string, definition: unknown): unknown {
  const def = definition as { start?: unknown } | undefined | null;
  if (def === undefined || def === null || typeof def.start !== "function") return definition;
  const raw = def.start as (ctx: unknown) => unknown;
  return {
    ...(def as Record<string, unknown>),
    start: (ctx: unknown) => raw(withToolOwnerCtx(ctx, id)),
  };
}

/** 官方外圈包的宿主分派装载（D-112 批 2 宿主双态）：jiti + alias——盘上包的 `@henira/*`
 *  与三方依赖解析唯一通道（npm 纯拷贝模型盘上无 node_modules，alias 是 §4 硬规矩的
 *  Node 侧等价物）。只供**宿主耦合外圈件**（mcp/hooks/subagent/goal 四件——工厂需宿主
 *  入参，不能走 loadEngineModule 无参直构通道）取工厂用；15 直构件走装配层通用通道。
 *  jiti 实例与装载结果模块级缓存（alias 进程内恒定；包目录 D-024 不可变，二次 import
 *  不重复执行模块副作用）。 */
const shipModuleCache = new Map<string, Promise<unknown>>();

export function loadShipModule(entryPath: string, alias: Record<string, string>): Promise<unknown> {
  let cached = shipModuleCache.get(entryPath);
  if (cached === undefined) {
    const jiti = createJiti(import.meta.url, { alias, interopDefault: true });
    cached = jiti.import(entryPath);
    shipModuleCache.set(entryPath, cached);
  }
  return cached;
}

function withToolOwnerCtx(ctx: unknown, id: string): unknown {
  const base = ctx as {
    get: (slot: string) => unknown;
    events: unknown;
    effect: (fn: () => unknown) => unknown;
  };
  let attributed: unknown;
  const get = (slot: string): unknown => {
    if (slot !== "tools") return base.get(slot);
    // 归属代理按 ctx 实例缓存一次（同件多次 get("tools") 共享同一代理，身份稳定）
    if (attributed !== undefined) return attributed;
    const tools = base.get("tools") as Record<string, unknown>;
    attributed = new Proxy(tools, {
      get(target, prop) {
        if (prop === "register") {
          return (def2: unknown, ..._rest: unknown[]) =>
            (target.register as (...args: unknown[]) => unknown)(def2, { owner: id });
        }
        return (target as Record<string | symbol, unknown>)[prop as string];
      },
    });
    return attributed;
  };
  return { ...base, get };
}

/** 内圈槽位（官方五件 + 宿主两件 + mcp 读者，D-064）：注入预检的提供者基座（§4 :96，装配层预检）。
 *  D-109 起导出：心脏过闸的 core 标记判据 + 宿主事件盖计划的 officialIds 基座（运行时
 *  owner = 槽名，内核 claims 的官方侧归属按槽名判） */
export const CORE_SLOTS = [
  "session",
  "tools",
  "llm",
  "approval",
  "loop",
  "interaction",
  "config",
  "mcp",
] as const;

/** settings.plugins.<id> 形状（data-directory §2.3；confirmedVersion = 引擎确认卡记录，批 C；
 *  mcpFingerprint = MCP 变更确认记录，D-030/D-064——指纹不符 = 不 spawn；
 *  hooksFingerprint = hooks 变更确认记录，2026-12-22 审查批——指纹不符 = 不馈送，同口径） */
export interface PluginSettingsEntry {
  enabled?: boolean;
  /** 退役中（D-112：版本钉收敛——换版本 = 卸载重装一 id 一份）：字段保留读侧忽略
   *  （存量 settings.json 无害死字段），scanPlugins / preparePlugins 不再消费 */
  version?: string;
  /** engines.henira 装前预检豁免（D-112 批 1）：true = 该 id 安装口与装载门跳过引擎
   *  兼容判——用户在设置层的主动决定（工具面无豁免参数，AI 撞门报给用户，门不退） */
  engineWaiver?: boolean;
  confirmedVersion?: string;
  mcpFingerprint?: string;
  hooksFingerprint?: string;
  options?: Record<string, unknown>;
}

/** 管理面可见的单个 MCP server 声明（§6.4 详情；D-030 确认态随指纹） */
export interface McpSlotInfo {
  name: string;
  /** command+args 或 url 的展示串（原始值，未展开模板变量——密钥引用永不展开进读面） */
  target: string;
  confirmed: boolean;
  /** 结构字段（2026-12-23 详情页 MCP 区亮 JSON 原文）：stdio = command/args，remote = url；
   *  增量可选，旧客户端只读 target 不受影响（读面兼容） */
  kind?: "stdio" | "remote";
  command?: string;
  args?: string[];
  url?: string;
  /** 包作者一句话描述（2026-12-23 行语法：详情行第二行；缺省 = 行单行，不硬凑） */
  description?: string;
}

/** 单个 MCP server 声明（§4 mcp 槽，D-064）：本模块只读文件——模板变量与 `${credential:}` 展开
 *  由宿主在喂工厂前做（展开值只进内存，永不回读面 / 日志） */
export interface McpServerDecl {
  pluginId: string;
  server: string;
  kind: "stdio" | "remote";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  versionDir: string;
}

/** hooks 槽摘要（详情明示区数据源，D-030——hooks 批 2026-12-17）：command 展示原文
 *  （明示口径：event + 命令可见；模板替换由读者件做，此处原样）；confirmed = 指纹确认态
 *  （2026-12-22 审查批：未确认 = 明示但不执行，与 MCP server 确认态同形） */
export interface HookSlotInfo {
  event: string;
  matcher?: string;
  type: "shell" | "process";
  command: string;
  statusMessage?: string;
  confirmed: boolean;
}

/** 装载期归一前的松散条目（聚合 hooks.json / 扁平单钩子共用） */
interface RawHookEntry {
  event: unknown;
  matcher?: string;
  type: unknown;
  command: unknown;
  args?: unknown;
  timeout?: unknown;
  statusMessage?: unknown;
}

/** 管理面 / GET /api/plugins 的每插件状态（plugins.md §5 状态模型） */
export interface PluginState {
  id: string;
  version: string;
  /** 已装合法版本（compareVersions 降序；official = 空数组——无版本目录、不可钉版） */
  versions: string[];
  name: string;
  description?: string;
  /** 来源（R188 审查 P2）：official = defaultPreset 官方件（含外圈 fs/shell/breaker/ask-user/mcp），
   *  managed = 用户目录件。管理面分段/卸载可见性用它，不再硬编码 id 表 */
  source: "official" | "managed";
  forms: Array<"engine" | "ui" | "content">;
  enabled: boolean;
  state: "loaded" | "disabled" | "failed" | "awaiting-confirm";
  reason?: string;
  ui?: PluginUiManifest;
  mcp?: McpSlotInfo[];
  /** 当前 mcp 槽指纹（对话放行卡批准时写回 settings 用；无 mcp 槽 = 缺省） */
  mcpFingerprint?: string;
  /** hooks 槽摘要（详情明示区数据源，D-030——hooks 批 2026-12-17） */
  hooks?: HookSlotInfo[];
  /** 内容槽清单（技能 / 命令；2026-12-22 插件详情页分段数据源——display-grade 投影，
   *  读者件才是装载权威，见 readContentInventory） */
  skills?: ContentInventoryEntry[];
  commands?: ContentInventoryEntry[];
  /** 界面资产清单（2026-12-23 详情页分段数据源；读者 = ui-assets 扫描 + 资产端点——
   *  列出的 = 会生效的；主题描述 = CSS 首注释约定，无注释 = 行单行） */
  themes?: ThemeInventoryEntry[];
  locales?: string[];
  /** 词表外目录声明段（2026-12-23 自由区裁定）：声明了才显示——标题/描述来自
   *  `henira.sections`，files = 顶层文件名；无读者件不装载（展示权非执行权） */
  sections?: DeclaredSectionInfo[];
  /** 当前 hooks 槽指纹（对话放行卡批准时写回 settings 用；无 hooks 槽 = 缺省；
   *  2026-12-22 审查批，与 mcpFingerprint 同形） */
  hooksFingerprint?: string;
  /** 行级覆盖声明与状态（M8 / D-106；补丁包侧读面——工具盖 pending 待运行期核验后由
   *  宿主台账合并覆盖） */
  patches?: PluginPatchInfo[];
  /** 整包替换声明（D-109 决定 4；声明方读面——确认卡点名 + 管理面「我替换了谁」） */
  replaces?: string[];
  /** 替换目标含心脏槽官方件（D-109 决定 5；2026-12-26 审查 P1）——确认卡强化点名
   *  「系统核心件」判据，与 patches 的 core 标记同一把尺（CORE_SLOTS） */
  replacesCore?: boolean;
  /** 本件被覆盖的贡献点（官方件侧读面，判据②「被覆盖（来源+版本）」；服务盖 = 换位表
   *  现算、工具盖 = 宿主核验台账合并——prepare 只填服务盖，工具盖由宿主补） */
  overridden?: PluginOverrideInfo[];
  /** 现场工具清单（2026-12-22 详情页引擎段；server 合并——装配会话注册表按归属归并，
   *  工具是运行期事实，prepare 不填；无现场会话 / SDK 内嵌运行时缺省 = 小节缺省）。
   *  name + description（2026-12-23 行语法：工具行 = 名/描述两行；旧读面 string[] 兼容） */
  tools?: Array<{ name: string; description?: string }>;
  /** 服务槽（2026-12-22 详情页引擎段；server 合并——官方件 = 提供的具名槽 #officialSlotByEntry，
   *  managed = 换位表顶替的槽；prepare 不填） */
  services?: string[];
  inject: string[];
  warnings: string[];
}

/** 行级覆盖计划（M8 / D-106 + D-109）：prepare 现算、宿主消费——serviceSubstitutions 由
 *  宿主在官方清单装配时跳过被盖官方件（整件退位，§7.3）；toolPatches 喂 toolsPlugin 双挂起表；
 *  eventPatches 喂 createHarness listeners 计划（start 后 verifyEventClaims 核验）；
 *  replacesTargets 由宿主 preset 装配按条目跳（整包退位），槽名兑现宿主装配点校验 */
export interface PreparePatches {
  serviceSubstitutions: Array<{ slot: string; patcherId: string }>;
  toolPatches: Array<{ tool: string; patcherId: string }>;
  eventPatches: Array<{ type: string; name: string; patcherId: string; owner: string }>;
  replacesTargets: Array<{ officialId: string; patcherId: string }>;
}

export interface PrepareResult {
  /** 每个发现到的插件（含未装载——管理面要显示状态与原因） */
  states: PluginState[];
  /** 可装配的引擎件定义（宿主转型 ServiceDefinition 后 use；已经 withToolOwner 归因包装） */
  definitions: Array<{ id: string; definition: unknown; inject: string[] }>;
  /** 已确认且可连接的 MCP server 声明（宿主喂 plugin-mcp 工厂；D-064） */
  mcpServers: McpServerDecl[];
  /** hooks 馈送（宿主喂 plugin-hooks 工厂；command 原文、模板替换由读者件做） */
  hooks: HookFeed[];
  /** 行级覆盖计划（M8 / D-106；无补丁声明包在订 = undefined） */
  patches?: PreparePatches;
  warnings: string[];
}

/** 字符串映射（env / headers）：非对象或含非字符串值 = undefined（调用方跳过该 server + 告警） */
function stringMap(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v !== "string") return undefined;
    out[k] = v;
  }
  return out;
}

/**
 * mcp 槽扫描（§4 mcp 行 + D-030/D-064）：读 `<versionDir>/mcp/*.json`，坏一个跳过该 server +
 * 告警，不挡其他；指纹 = 目录内全部文件内容 sha1（任何变更即需重新确认）。
 * 声明里保留原始值——模板变量 / `${credential:}` 展开由宿主做。
 */
async function readMcpSlots(input: {
  manifest: PluginManifest;
  fingerprintConfirmed?: string;
  warnings: string[];
}): Promise<{ infos: McpSlotInfo[]; decls: McpServerDecl[]; fingerprint: string }> {
  const { manifest, warnings } = input;
  const mcpDir = path.join(manifest.versionDir, "mcp");
  let files: string[] = [];
  try {
    files = (await fs.readdir(mcpDir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return { infos: [], decls: [], fingerprint: "" }; // 无 mcp 槽 = 没有该槽位，不告警（§3）
  }
  const prefix0 = `${manifest.id}@${manifest.version}`;
  const entries: Array<{ server: string; raw: string }> = [];
  const hash = createHash("sha1");
  for (const file of files) {
    const server = file.slice(0, -".json".length);
    if (!SAFE_SEG.test(server)) {
      warnings.push(`${prefix0}/${server}: server 名含非法字符——跳过`);
      continue;
    }
    const raw = await fs.readFile(path.join(mcpDir, file), "utf8").catch(() => undefined);
    if (raw === undefined) {
      warnings.push(`${prefix0}/${server}: 声明读取失败——跳过`);
      continue;
    }
    entries.push({ server, raw });
    hash.update(`${server}\u0000${raw}\u0000`);
  }
  const fingerprint = hash.digest("hex");
  const confirmed = input.fingerprintConfirmed === fingerprint;
  const infos: McpSlotInfo[] = [];
  const decls: McpServerDecl[] = [];
  for (const { server, raw } of entries) {
    const prefix = `${prefix0}/${server}`;
    let cfg: unknown;
    try {
      cfg = JSON.parse(raw);
    } catch {
      warnings.push(`${prefix}: JSON 损坏——跳过该 server`);
      continue;
    }
    if (cfg === null || typeof cfg !== "object" || Array.isArray(cfg)) {
      warnings.push(`${prefix}: 声明不是对象——跳过该 server`);
      continue;
    }
    const c = cfg as Record<string, unknown>;
    if (c.type === "sse") {
      warnings.push(`${prefix}: type "sse" 暂不支持——跳过该 server（挂账）`);
      continue;
    }
    const description =
      typeof c.description === "string" && c.description.trim() !== "" ? c.description : undefined;
    if (typeof c.command === "string" && c.command !== "") {
      const env = stringMap(c.env);
      if (c.env !== undefined && env === undefined) {
        warnings.push(`${prefix}: env 含非字符串值——跳过该 server`);
        continue;
      }
      const args = Array.isArray(c.args)
        ? c.args.filter((a): a is string => typeof a === "string")
        : [];
      if (Array.isArray(c.args) && args.length !== c.args.length) {
        warnings.push(`${prefix}: args 含非字符串项——已忽略非法项`);
      }
      if (confirmed) {
        // 确认门（D-030 fail-closed）：指纹不符 = 只进读面、不进连接声明
        decls.push({
          pluginId: manifest.id,
          server,
          kind: "stdio",
          command: c.command,
          args,
          env,
          versionDir: manifest.versionDir,
        });
      }
      infos.push({
        name: server,
        target: [c.command, ...args].join(" "),
        confirmed,
        kind: "stdio",
        command: c.command,
        args,
        ...(description !== undefined ? { description } : {}),
      });
    } else if (typeof c.url === "string" && c.url !== "") {
      const headers = stringMap(c.headers);
      if (c.headers !== undefined && headers === undefined) {
        warnings.push(`${prefix}: headers 含非字符串值——跳过该 server`);
        continue;
      }
      if (confirmed) {
        decls.push({
          pluginId: manifest.id,
          server,
          kind: "remote",
          url: c.url,
          headers,
          versionDir: manifest.versionDir,
        });
      }
      infos.push({
        name: server,
        target: c.url,
        confirmed,
        kind: "remote",
        url: c.url,
        ...(description !== undefined ? { description } : {}),
      });
    } else {
      warnings.push(`${prefix}: command 与 url 至少需要一个——跳过该 server`);
    }
  }
  return { infos, decls, fingerprint };
}

/**
 * hooks 槽扫描（hooks.md §2，hooks 批 2026-12-17；确认闸 2026-12-22 审查批）：读
 * `<versionDir>/hooks/*.json`。三形状都收（dsh CC-c:81-84 同构）：扁平单钩子 / 聚合包裹
 * `{hooks:{事件:[{matcher,hooks:[…]}]}}` / 聚合裸事件表；归一 = matcher 逐条继承、多 hooks
 * 拆条、type command↔shell 同义。校验矩阵：白名单外事件 / 坏 type / 空 command / 非正数
 * timeout → 跳过该条 + 告警；坏 matcher（三态判别下非法正则）→ **拒整份文件** + 告警
 * （dsh CC-c:112-113 同构、粒度=文件）；无 hooks 槽 = 静默（§3）。
 * **确认闸（fail-closed，D-064 同形）**：指纹 = 目录内全部文件内容 sha1（任何变更即需重新
 * 确认）——指纹不符 = 明示区照列（confirmed:false）但**钩子不馈送**（shell 命令永不执行），
 * 管理面「确认执行」写回 settings 后随回合边界重挂生效。依据：M7 安装口让钩子从「用户手写
 * 配置」（dsh 形状）变成「AI 一次审批即可装进来的可分发内容」，而参照系里 ZCode 对 workspace
 * 钩子默认 pending_trust + 声明摘要信任库（workspace-hook-trust-cli.ts）——暴露面变了闸跟上。
 */
async function readHooksSlots(input: {
  manifest: PluginManifest;
  fingerprintConfirmed?: string;
  warnings: string[];
}): Promise<{ infos: HookSlotInfo[]; hooks: HookConfig[]; fingerprint: string }> {
  const { manifest, warnings } = input;
  const hooksDir = path.join(manifest.versionDir, "hooks");
  let files: string[] = [];
  try {
    files = (await fs.readdir(hooksDir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return { infos: [], hooks: [], fingerprint: "" }; // 无 hooks 槽 = 没有该槽位，不告警（§3）
  }
  const prefix0 = `${manifest.id}@${manifest.version}`;
  // 第一遍：读全文算指纹（读成功的文件全计入——部分损坏也进指纹，修复后再确认）
  const raws: Array<{ file: string; raw: string }> = [];
  const hash = createHash("sha1");
  for (const file of files) {
    const raw = await fs.readFile(path.join(hooksDir, file), "utf8").catch(() => undefined);
    if (raw === undefined) {
      warnings.push(`${prefix0}/${file}: 读取失败——跳过该文件`);
      continue;
    }
    raws.push({ file, raw });
    hash.update(`${file}\u0000${raw}\u0000`);
  }
  const fingerprint = hash.digest("hex");
  const confirmed = raws.length > 0 && input.fingerprintConfirmed === fingerprint;
  const infos: HookSlotInfo[] = [];
  const hooks: HookConfig[] = [];
  // matcher 三态判别（dsh HP-matcher.ts:37-44 matcherDiagnostic 同构）：字面集恒合法，
  // 其余必须能编译为正则
  const matcherError = (matcher: string | undefined): string | undefined => {
    if (matcher === undefined || matcher === "" || matcher === "*") return undefined;
    if (/^[A-Za-z0-9_|]+$/.test(matcher)) return undefined;
    try {
      new RegExp(matcher);
      return undefined;
    } catch {
      return `非法 matcher 正则 ${JSON.stringify(matcher)}`;
    }
  };
  for (const { file, raw } of raws) {
    const prefix = `${prefix0}/${file}`;
    let cfg: unknown;
    try {
      cfg = JSON.parse(raw);
    } catch {
      warnings.push(`${prefix}: JSON 损坏——跳过该文件`);
      continue;
    }
    if (cfg === null || typeof cfg !== "object" || Array.isArray(cfg)) {
      warnings.push(`${prefix}: 不是对象——跳过该文件`);
      continue;
    }
    const obj = cfg as Record<string, unknown>;
    // 形状识别：{hooks:{…}} 包裹 → 聚合；有 event 键 → 扁平单钩子；否则按裸事件表试
    const aggregate =
      obj.hooks !== undefined &&
      obj.hooks !== null &&
      typeof obj.hooks === "object" &&
      !Array.isArray(obj.hooks)
        ? (obj.hooks as Record<string, unknown>)
        : undefined;
    const flat = typeof obj.event === "string";
    const entries: Array<{ entry: RawHookEntry; where: string }> = [];
    if (aggregate !== undefined) {
      for (const [event, groupsRaw] of Object.entries(aggregate)) {
        if (!Array.isArray(groupsRaw)) {
          warnings.push(`${prefix}/${event}: 聚合组不是数组——跳过`);
          continue;
        }
        for (const group of groupsRaw) {
          if (group === null || typeof group !== "object" || Array.isArray(group)) {
            warnings.push(`${prefix}/${event}: matcher 组不是对象——跳过`);
            continue;
          }
          const g = group as { matcher?: unknown; hooks?: unknown };
          if (!Array.isArray(g.hooks)) {
            warnings.push(`${prefix}/${event}: 组无 hooks 数组——跳过`);
            continue;
          }
          for (const hook of g.hooks) {
            if (hook === null || typeof hook !== "object" || Array.isArray(hook)) {
              warnings.push(`${prefix}/${event}: 钩子条目不是对象——跳过`);
              continue;
            }
            const h = hook as Record<string, unknown>;
            entries.push({
              entry: {
                event,
                matcher: typeof g.matcher === "string" ? g.matcher : undefined,
                type: h.type,
                command: h.command,
                args: h.args,
                timeout: h.timeout,
                statusMessage: h.statusMessage,
              },
              where: `${prefix}/${event}`,
            });
          }
        }
      }
    } else if (flat) {
      entries.push({
        entry: {
          event: obj.event,
          matcher: typeof obj.matcher === "string" ? obj.matcher : undefined,
          type: obj.type,
          command: obj.command,
          args: obj.args,
          timeout: obj.timeout,
          statusMessage: obj.statusMessage,
        },
        where: prefix,
      });
    } else {
      for (const [event, groupsRaw] of Object.entries(obj)) {
        if (!Array.isArray(groupsRaw)) {
          warnings.push(`${prefix}: 既非扁平单钩子也非聚合形状——跳过该文件`);
          break;
        }
        for (const group of groupsRaw) {
          if (group === null || typeof group !== "object" || Array.isArray(group)) {
            warnings.push(`${prefix}/${event}: matcher 组不是对象——跳过`);
            continue;
          }
          const g = group as { matcher?: unknown; hooks?: unknown };
          if (!Array.isArray(g.hooks)) {
            warnings.push(`${prefix}/${event}: 组无 hooks 数组——跳过`);
            continue;
          }
          for (const hook of g.hooks) {
            if (hook === null || typeof hook !== "object" || Array.isArray(hook)) {
              warnings.push(`${prefix}/${event}: 钩子条目不是对象——跳过`);
              continue;
            }
            const h = hook as Record<string, unknown>;
            entries.push({
              entry: {
                event,
                matcher: typeof g.matcher === "string" ? g.matcher : undefined,
                type: h.type,
                command: h.command,
                args: h.args,
                timeout: h.timeout,
                statusMessage: h.statusMessage,
              },
              where: `${prefix}/${event}`,
            });
          }
        }
      }
    }
    const hooksBefore = hooks.length;
    const infosBefore = infos.length;
    let fileRejected = false;
    for (const { entry, where } of entries) {
      if (fileRejected) break;
      if (!HOOK_EVENTS.includes(entry.event as (typeof HOOK_EVENTS)[number])) {
        warnings.push(`${where}: 事件 "${entry.event}" 不在白名单——跳过该条`);
        continue;
      }
      const matcherFailure = matcherError(entry.matcher);
      if (matcherFailure !== undefined) {
        warnings.push(`${where}: ${matcherFailure}——拒整份文件`);
        fileRejected = true;
        break;
      }
      // 聚合兼容：type "command" ↔ "shell" 同义归一（dsh 两桥只跑 command）
      const type = entry.type === "command" ? "shell" : entry.type;
      if (type !== "shell" && type !== "process") {
        warnings.push(`${where}: type "${String(entry.type)}" 不支持（v1 只跑命令型）——跳过该条`);
        continue;
      }
      if (typeof entry.command !== "string" || entry.command.trim() === "") {
        warnings.push(`${where}: command 缺失或空白——跳过该条`);
        continue;
      }
      if (
        entry.timeout !== undefined &&
        (typeof entry.timeout !== "number" || !Number.isFinite(entry.timeout) || entry.timeout <= 0)
      ) {
        warnings.push(`${where}: timeout 必须是正数（秒）——跳过该条`);
        continue;
      }
      const args = Array.isArray(entry.args)
        ? entry.args.filter((a): a is string => typeof a === "string")
        : undefined;
      if (Array.isArray(entry.args) && args !== undefined && args.length !== entry.args.length) {
        warnings.push(`${where}: args 含非字符串项——已忽略非法项`);
      }
      const matcher = entry.matcher;
      const hook: HookConfig = {
        event: entry.event as HookConfig["event"],
        type,
        command: entry.command,
        ...(matcher !== undefined && matcher !== "" ? { matcher } : {}),
        ...(args !== undefined && args.length > 0 ? { args } : {}),
        ...(typeof entry.timeout === "number" ? { timeout: entry.timeout } : {}),
        ...(typeof entry.statusMessage === "string" && entry.statusMessage !== ""
          ? { statusMessage: entry.statusMessage }
          : {}),
      };
      hooks.push(hook);
      infos.push({
        event: hook.event,
        ...(hook.matcher !== undefined ? { matcher: hook.matcher } : {}),
        type: hook.type,
        command: hook.command,
        ...(hook.statusMessage !== undefined ? { statusMessage: hook.statusMessage } : {}),
        confirmed,
      });
    }
    if (fileRejected) {
      // 整文件拒绝：撤回本文件已收集条目（dsh 拒整配置零注册的文件粒度同构）
      hooks.length = hooksBefore;
      infos.length = infosBefore;
    }
  }
  // 确认闸（fail-closed）：未确认 = 明示照列、馈送为空（钩子永不执行）；确认写回后随
  // 回合边界重挂生效——与 MCP「指纹不符不 spawn」同口径
  return { infos, hooks: confirmed ? hooks : [], fingerprint };
}

/** ── 内容槽清单（技能 / 命令；2026-12-22 插件详情页分段数据源）──
 *  display-grade：校验口径镜像 plugin-skills / plugin-commands 读者（skills.md §1 /
 *  commands.md §1——name kebab 且与目录名 / 文件 stem 一致、description 非空 ≤1024、正文
 *  非空、命令 ≤64KB UTF-8；插件包 skills/ 槽扁平形态同收）——不合格项不列。零告警：
 *  读者件才是装载权威，本清单 = 「会装载的那批」的投影，坏项在读者侧照旧告警，两边账实
 *  一致（列出的 = 会生效的）。config-loader 在读者层之下不 import 读者包——frontmatter
 *  切分同口径复制（含 BOM 剥离）。 */
export interface ContentInventoryEntry {
  name: string;
  description: string;
}

/** 主题槽清单行（2026-12-23 详情页分段）：name = 文件名去 .css（data-theme 值 = 装载键）；
 *  description = CSS 首块注释首句（约定：主题文件头一句话自述——无注释 = 缺省，行单行） */
export interface ThemeInventoryEntry {
  name: string;
  description?: string;
}

const INVENTORY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INVENTORY_MAX_DESCRIPTION = 1024;
const INVENTORY_MAX_COMMAND_BYTES = 64 * 1024;

/** frontmatter 切分（skills splitSkillFile / commands splitCommandFile 同口径复制，含
 *  BOM 剥离——Windows 记事本 / PowerShell 默认产 UTF-8 BOM）；坏 YAML = 无 frontmatter */
function splitInventoryFrontmatter(
  raw: string,
): { data: Record<string, unknown>; body: string } | undefined {
  const source = raw.replace(/^\uFEFF/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (match === null) return undefined;
  let data: unknown;
  try {
    data = parseYaml(match[1]);
  } catch {
    return undefined;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return undefined;
  return { data: data as Record<string, unknown>, body: source.slice(match[0].length).trim() };
}

/** 收一条：name kebab 且与 expectedName 一致（大小写折叠，Windows 同口径）+ description
 *  非空 ≤1024 + 正文非空；任一不过 = 不列（undefined）。frontmatterName：技能 frontmatter
 *  必带 name 且与 expectedName 一致（skills.md §1）；命令 frontmatter 无 name 键——名字即
 *  文件 stem（commands.md §1） */
function inventoryEntry(
  expectedName: string,
  raw: string,
  frontmatterName: boolean,
): ContentInventoryEntry | undefined {
  if (INVENTORY_NAME.test(expectedName) !== true) return undefined;
  const split = splitInventoryFrontmatter(raw);
  if (split === undefined) return undefined;
  const { data, body } = split;
  let name = expectedName;
  if (frontmatterName) {
    if (typeof data.name !== "string" || data.name.toLowerCase() !== expectedName.toLowerCase()) {
      return undefined;
    }
    name = data.name;
  }
  const description = data.description;
  if (typeof description !== "string" || description.trim() === "") return undefined;
  if (description.length > INVENTORY_MAX_DESCRIPTION) return undefined;
  if (body === "") return undefined;
  return { name, description };
}

async function readContentInventory(manifest: { versionDir: string }): Promise<{
  skills: ContentInventoryEntry[];
  commands: ContentInventoryEntry[];
}> {
  const skills: ContentInventoryEntry[] = [];
  const commands: ContentInventoryEntry[] = [];
  // 技能槽：目录包 `<名>/SKILL.md` + 扁平 `<名>.md`（插件包根 allowFlat，skills.md §2）
  const skillsDir = path.join(manifest.versionDir, "skills");
  let dirents: import("node:fs").Dirent[] = [];
  try {
    dirents = await fs.readdir(skillsDir, { withFileTypes: true });
  } catch {
    dirents = []; // 无该槽 = 没有该槽位，不告警（§3 槽位口径，mcp/hooks 同款）
  }
  for (const dirent of dirents) {
    if (dirent.isDirectory()) {
      try {
        const raw = await fs.readFile(path.join(skillsDir, dirent.name, "SKILL.md"), "utf8");
        const entry = inventoryEntry(dirent.name, raw, true);
        if (entry !== undefined) skills.push(entry);
      } catch {
        // 无 SKILL.md / 不可读 = 该目录包不成立，读者侧同判——跳过
      }
      continue;
    }
    if (dirent.isFile() && dirent.name.toLowerCase().endsWith(".md")) {
      const stem = dirent.name.slice(0, -3);
      try {
        const raw = await fs.readFile(path.join(skillsDir, dirent.name), "utf8");
        const entry = inventoryEntry(stem, raw, true);
        if (entry !== undefined) skills.push(entry);
      } catch {
        // 不可读 = 跳过（读者侧同判）
      }
    }
  }
  // 命令槽：扁平 `<名>.md`（commands.md §1）
  const commandsDir = path.join(manifest.versionDir, "commands");
  let commandFiles: import("node:fs").Dirent[] = [];
  try {
    commandFiles = await fs.readdir(commandsDir, { withFileTypes: true });
  } catch {
    commandFiles = [];
  }
  for (const dirent of commandFiles) {
    if (!dirent.isFile() || dirent.name.toLowerCase().endsWith(".md") !== true) continue;
    const stem = dirent.name.slice(0, -3);
    try {
      const raw = await fs.readFile(path.join(commandsDir, dirent.name), "utf8");
      if (Buffer.byteLength(raw, "utf8") > INVENTORY_MAX_COMMAND_BYTES) continue;
      const entry = inventoryEntry(stem, raw, false);
      if (entry !== undefined) commands.push(entry);
    } catch {
      // 不可读 = 跳过（读者侧同判）
    }
  }
  skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  commands.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { skills, commands };
}

/** 声明段投影（2026-12-23 自由区裁定）：逐声明读版本根下对应目录的顶层文件名——
 *  目录不存在 = 声明未兑现（告警忽略该段，D-106「声明必须兑现」同精神）；坏名跳过；
 *  内容不投影（无读者件无语义，行 = 文件名） */
async function readDeclaredSections(manifest: {
  id: string;
  version: string;
  versionDir: string;
  sections?: DeclaredSectionDecl[];
}): Promise<{ sections: DeclaredSectionInfo[]; warnings: string[] }> {
  const out: DeclaredSectionInfo[] = [];
  const warnings: string[] = [];
  const prefix = `${manifest.id}@${manifest.version}`;
  for (const decl of manifest.sections ?? []) {
    const dirPath = path.join(manifest.versionDir, decl.dir);
    // 只验存在性（目录不存在=声明落空告警忽略）——内容不读（标题+描述即全部展示）
    try {
      const stat = await fs.stat(dirPath);
      if (!stat.isDirectory()) throw new Error("not a directory");
    } catch {
      warnings.push(`${prefix}/${decl.dir}: 声明目录不存在——忽略该段`);
      continue;
    }
    out.push({
      dir: decl.dir,
      title: decl.title,
      ...(decl.description !== undefined ? { description: decl.description } : {}),
    });
  }
  return { sections: out, warnings };
}

/** CSS 首块注释首句 → 主题自述（约定格式，2026-12-23）：只读文件头 4KB；无首注释 /
 *  空句子 = 缺省。截 200 字符（展示串，非模型面——远小于技能描述 1024 上限） */
function themeDescription(head: string): string | undefined {
  const match = /\/\*([\s\S]*?)\*\//.exec(head);
  if (match === null) return undefined;
  const firstSentence = match[1].split("。")[0]?.trim() ?? "";
  if (firstSentence === "") return undefined;
  return firstSentence.length > 200 ? `${firstSentence.slice(0, 200)}…` : firstSentence;
}

/** 界面资产清单（2026-12-23 详情页分段）：themes/*.css + locales/*.json 文件名投影——
 *  读者 = scanUiAssets / 资产端点（ui-assets.ts），此处只读文件名与主题首注释，镜像其
 *  「列出的 = 会生效的」口径（SAFE_SEG 同款守门，坏名跳过零告警） */
async function readUiAssetInventory(manifest: { versionDir: string }): Promise<{
  themes: ThemeInventoryEntry[];
  locales: string[];
}> {
  const themes: ThemeInventoryEntry[] = [];
  const locales: string[] = [];
  const themesDir = path.join(manifest.versionDir, "themes");
  let themeFiles: string[] = [];
  try {
    themeFiles = (await fs.readdir(themesDir)).filter((f) => f.endsWith(".css")).sort();
  } catch {
    themeFiles = []; // 无该槽 = 没有该槽位，不告警（§3）
  }
  for (const file of themeFiles) {
    const name = file.slice(0, -".css".length);
    if (!SAFE_SEG.test(name)) continue;
    let description: string | undefined;
    try {
      const handle = await fs.open(path.join(themesDir, file), "r");
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
        description = themeDescription(
          buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, ""),
        );
      } finally {
        await handle.close();
      }
    } catch {
      description = undefined; // 不可读 = 有名无描述，行单行
    }
    themes.push(description !== undefined ? { name, description } : { name });
  }
  const localesDir = path.join(manifest.versionDir, "locales");
  let localeFiles: string[] = [];
  try {
    localeFiles = (await fs.readdir(localesDir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    localeFiles = [];
  }
  for (const file of localeFiles) {
    const lang = file.slice(0, -".json".length);
    if (!SAFE_SEG.test(lang)) continue;
    locales.push(lang);
  }
  return { themes, locales };
}

/**
 * 装配前置（§5 装配三步的②+③ + 确认门 + 预检；宿主每次会话装配调用）：
 * 扫描 → settings 过滤（缺省启用）→ engines 兼容门 → 确认门（fail-closed）→
 * 引擎装载 → inject 预检（缺提供者 = 不装载 + 告警）→ mcp 槽扫描（D-064）。
 * 纯配置函数：不依赖任何宿主包；`engineAlias` 由宿主传（@henira/* → 唯一实例路径）。
 */
export async function preparePlugins(opts: {
  pluginRoot: string;
  settings?: { plugins?: Record<string, PluginSettingsEntry> };
  engineAlias: Record<string, string>;
  hostVersion: string;
  /** 宿主官方件的具名服务槽全集（builtin 定义的 name 集，M8 / D-106）——D-109 跨包盖后
   *  仍是目标判据的官方侧一半（官方供货 ∪ 心脏 ∪ 另一装载件供货 = 可盖）；缺省 = 只看
   *  心脏与他件 */
  officialSlots?: ReadonlySet<string>;
  /** 官方件 id → 槽名映射（D-109 决定 5；2026-12-26 审查 P1）——replaces 目标是否心脏
   *  槽官方件（state.replacesCore 强化点名）判据；缺省 = 不标 core */
  officialSlotsByEntry?: ReadonlyMap<string, string | undefined>;
}): Promise<PrepareResult> {
  const discovery = await scanPlugins(opts.pluginRoot);
  const warnings = [...discovery.warnings];
  const states: PluginState[] = [];
  const loaded: Array<{ id: string; definition: unknown; inject: string[]; name?: string }> = [];
  const mcpPending: Array<{ pluginId: string; decls: McpServerDecl[] }> = [];
  const hooksPending: HookFeed[] = [];
  // 整包替换裁决账（D-109 决定 4）：官方 id → 先到声明方（两家争替 = 第二家整包 failed）
  const replacesClaims = new Map<string, string>();
  const replacesTargets: Array<{ officialId: string; patcherId: string }> = [];
  for (const manifest of discovery.plugins) {
    const pref = opts.settings?.plugins?.[manifest.id];
    const enabled = pref?.enabled !== false;
    const forms: PluginState["forms"] = [];
    if (manifest.engine !== undefined) forms.push("engine");
    if (manifest.ui !== undefined) forms.push("ui");
    if (forms.length === 0) forms.push("content");
    const state: PluginState = {
      id: manifest.id,
      version: manifest.version,
      versions: discovery.versions[manifest.id] ?? [],
      name: manifest.name,
      source: "managed",
      forms,
      enabled,
      state: "loaded",
      inject: [],
      warnings: manifest.warnings,
    };
    if (manifest.description !== undefined) state.description = manifest.description;
    if (manifest.ui !== undefined) state.ui = manifest.ui;
    warnings.push(...manifest.warnings.map((w) => `${manifest.id}@${manifest.version}: ${w}`));
    // mcp 槽（读面与声明；D-064）：声明只在「启用且引擎语义通过」时收集——插件整体
    // disabled / awaiting-confirm / failed 时 MCP 一并不连接（fail-closed）
    const mcp = await readMcpSlots({
      manifest,
      fingerprintConfirmed: pref?.mcpFingerprint,
      warnings,
    });
    if (mcp.infos.length > 0) {
      state.mcp = mcp.infos;
      state.mcpFingerprint = mcp.fingerprint;
    }
    // hooks 槽（读面与馈送；hooks.md §2 + 2026-12-22 审查批确认闸）：馈送只在「启用且引擎
    // 语义通过且指纹已确认」时产出——插件 disabled / awaiting-confirm / failed 时钩子一不
    // 装载，指纹不符时明示照列但不馈送（fail-closed，mcp「不符不 spawn」同口径）
    const hookSlots = await readHooksSlots({
      manifest,
      fingerprintConfirmed: pref?.hooksFingerprint,
      warnings,
    });
    if (hookSlots.infos.length > 0) {
      state.hooks = hookSlots.infos;
      state.hooksFingerprint = hookSlots.fingerprint;
    }
    // 内容槽清单（2026-12-22 插件详情页）：技能/命令 display-grade 投影——disabled 件也列
    // （管理面看「包里有什么」不问开关；hooks/mcp infos 同位同款）
    const inventory = await readContentInventory(manifest);
    if (inventory.skills.length > 0) state.skills = inventory.skills;
    if (inventory.commands.length > 0) state.commands = inventory.commands;
    // 界面资产清单（2026-12-23 详情页分段）：主题/语言 display-grade 投影——disabled 件也列
    const uiAssets = await readUiAssetInventory(manifest);
    if (uiAssets.themes.length > 0) state.themes = uiAssets.themes;
    if (uiAssets.locales.length > 0) state.locales = uiAssets.locales;
    // 词表外目录声明段（2026-12-23 自由区裁定）：声明了才显示；声明未兑现 = 告警忽略
    const declared = await readDeclaredSections(manifest);
    if (declared.sections.length > 0) state.sections = declared.sections;
    warnings.push(...declared.warnings);
    let slotsAllowed = enabled;
    if (!enabled) {
      state.state = "disabled";
      states.push(state);
      continue;
    }
    // 同官方 id 拒装（P1，2026-12-21 活体实锚）：目录件与出厂清单同 id 时，官方工厂已由
    // preset 环节装配，影子引擎再挂载 = kernel use() 期同名槽冲突（外圈命名槽直接 500
    // 砖化新会话——D-048 回落循环只救 start() 不救 use()；goal 影子包实锚）或无声共存
    // （todo 等无名件）。整件 fail-closed（state failed + 告警，hooks/mcp 不馈送），官方
    // 实现继续供货；mount 层 §7.1 内圈槽预检兜底不动。
    if (OFFICIAL_PRESET_IDS.has(manifest.id)) {
      // 同官方 id（P1，2026-12-21 活体实锚）：无 replaces 声明 = 照旧整件拒装；**有
      // replaces 声明 = D-109 决定 4 整包替换**——目标逐个裁决（须在官方清单内且非
      // 管理件），先到赢、第二家整包 failed；官方条目退位发生在宿主 preset 装配
      // （replacesTargets 按条目跳），槽名兑现（本包定义 name = 官方件槽名）由宿主
      // 装配点校验——失配 = 官方照供 + 本包 failed（fail-closed）
      if (manifest.replaces === undefined || manifest.replaces.length === 0) {
        state.state = "failed";
        state.reason =
          "同 id 撞官方插件——拒装（官方实现继续供货；卸载该目录包、换 id，或用 henira.replaces 声明整包替换）";
        warnings.push(`${manifest.id}: ${state.reason}`);
        states.push(state);
        continue;
      }
      const invalidTargets = manifest.replaces.filter(
        (target) => !OFFICIAL_PRESET_IDS.has(target) || target === "plugin-manager",
      );
      if (invalidTargets.length > 0) {
        state.state = "failed";
        state.reason = `replaces 目标非法：${invalidTargets.join(", ")}（须为官方件 id；plugin-manager 管理件不可被替）`;
        warnings.push(`${manifest.id}: ${state.reason}`);
        states.push(state);
        continue;
      }
      const contested = manifest.replaces.find((target) => {
        const prior = replacesClaims.get(target);
        return prior !== undefined && prior !== manifest.id;
      });
      if (contested !== undefined) {
        const prior = replacesClaims.get(contested) ?? "?";
        state.state = "failed";
        state.reason = `replaces 目标 "${contested}" 已被 ${prior} 声明替换——整包拒装（先到赢）`;
        warnings.push(`${manifest.id}: ${state.reason}`);
        states.push(state);
        continue;
      }
      // 裁决通过：记账 + 记声明（确认卡与管理面读面），本包照常走引擎门装载。
      // 心脏过闸（D-109 决定 5；2026-12-26 审查 P1）：目标官方件的槽名 ∈ CORE_SLOTS =
      // 强化确认点名（state.replacesCore）——与 service 盖路径（patches core 标记）同一把尺，
      // 同一意图两种声明写法必须同一闸
      state.replaces = manifest.replaces;
      for (const target of manifest.replaces) {
        replacesClaims.set(target, manifest.id);
        replacesTargets.push({ officialId: target, patcherId: manifest.id });
        const officialSlot = opts.officialSlotsByEntry?.get(target);
        if (
          officialSlot !== undefined &&
          CORE_SLOTS.includes(officialSlot as (typeof CORE_SLOTS)[number])
        ) {
          state.replacesCore = true;
        }
      }
    }
    if (manifest.engine !== undefined) {
      if (!matchesEngineRange(manifest.engines, opts.hostVersion) && pref?.engineWaiver !== true) {
        state.state = "failed";
        state.reason = `引擎版本不兼容（requires ${String(manifest.engines)}，host ${opts.hostVersion}${pref?.engineWaiver ? "" : "；设置层 engineWaiver 可豁免"}）`;
        warnings.push(`${manifest.id}: ${state.reason}——跳过`);
        slotsAllowed = false;
      } else if (pref?.confirmedVersion !== manifest.version) {
        state.state = "awaiting-confirm";
        state.reason = "待确认卡放行（引擎代码首次生效 / 版本升级）";
        slotsAllowed = false;
      } else {
        const load = await loadEngineModule({
          versionDir: manifest.versionDir,
          entry: manifest.engine.entry,
          alias: opts.engineAlias,
        });
        if (load.error !== undefined || load.definition === undefined) {
          state.state = "failed";
          state.reason = load.error ?? "装载失败";
          warnings.push(`${manifest.id}: ${state.reason}——跳过`);
          slotsAllowed = false;
        } else {
          state.inject = load.inject;
          loaded.push({
            id: manifest.id,
            definition: load.definition,
            inject: load.inject,
            name: (load.definition as { name?: string }).name,
          });
        }
      }
    }
    if (slotsAllowed && mcp.decls.length > 0)
      mcpPending.push({ pluginId: manifest.id, decls: mcp.decls });
    if (slotsAllowed && hookSlots.hooks.length > 0)
      hooksPending.push({
        pluginId: manifest.id,
        pluginRoot: manifest.versionDir,
        hooks: hookSlots.hooks,
      });
    states.push(state);
  }
  // 行级覆盖解析（M8 / D-106 决定 1–3）：只对 loaded 件生效（停用/待确认/失败件补丁整体
  // inert——官方照供）；服务盖与工具盖都在装配前裁决两家争盖（先到赢，第二家整包 failed
  // 剔出装载，坏包已入表条目整包回收）；工具盖存活条目进计划 pending（运行期双挂起核验
  // 裁决，D-106 决定 4）
  const serviceSubstitutions: Array<{ slot: string; patcherId: string }> = [];
  const toolPatches: Array<{ tool: string; patcherId: string }> = [];
  const serviceClaims = new Map<string, string>(); // 槽名 → 先到补丁包 id（两家争盖裁决）
  const toolClaims = new Map<string, string>(); // 工具名 → 先到补丁包 id（同上，2026-12-22 审查 P2 补齐）
  const eventClaims = new Map<string, string>(); // "type\u0000name" → 先到补丁包 id（D-109 事件盖）
  const eventPatches: Array<{
    type: string;
    name: string;
    patcherId: string;
    owner: string;
  }> = [];
  for (const manifest of discovery.plugins) {
    const decls = manifest.patches;
    if (decls === undefined || decls.length === 0) continue;
    const state = states.find((s) => s.id === manifest.id);
    if (state === undefined) continue;
    const loadedItem = loaded.find((item) => item.id === manifest.id);
    const infos: PluginPatchInfo[] = [];
    let packFailed = false;
    let failReason = "";
    for (const decl of decls) {
      if (state.state !== "loaded" || loadedItem === undefined || packFailed) {
        infos.push({
          kind: decl.kind,
          name: decl.name,
          status: "inert",
          reason: packFailed
            ? "本包补丁被否——目标已被其他包盖"
            : "插件未生效（停用/待确认/失败）——官方照供",
        });
        continue;
      }
      if (decl.kind === "service") {
        // 心脏过闸（D-109 决定 5）：CORE_SLOTS 不再拒盖——照常换位 + core 标记
        // （强化确认卡点名警示用）；防砖化真防线 = 确认卡 + 装载失败回落（既有）
        const core = CORE_SLOTS.includes(decl.name as (typeof CORE_SLOTS)[number]);
        if (loadedItem.name !== decl.name) {
          infos.push({
            kind: "service",
            name: decl.name,
            status: "failed",
            reason: `声明未兑现：本包 ServiceDefinition.name 为 ${loadedItem.name ?? "(匿名)"}，非 "${decl.name}"`,
          });
          continue;
        }
        // 跨包盖目标判据（D-109 决定 3）：目标由「官方（含心脏 CORE_SLOTS / 宿主 officialSlots）
        // 或另一装载件」供货才算盖——自己供货自己的槽 = 普通提供不是补丁（patch ≠ add，
        // 声明兑现恒等式 target == 自身 name 决定了自供场景必须排除）
        const targetProvided =
          core ||
          opts.officialSlots?.has(decl.name) === true ||
          loaded.some((item) => item.name === decl.name && item.id !== manifest.id);
        if (!targetProvided) {
          infos.push({
            kind: "service",
            name: decl.name,
            status: "inert",
            reason: "无此服务槽（官方与他件均未供货）——补丁不生效（patch ≠ add）",
          });
          continue;
        }
        const prior = serviceClaims.get(decl.name);
        if (prior !== undefined && prior !== manifest.id) {
          // 两家争盖同一点（D-106 决定 3）：第二家整包 failed + 剔出装载
          packFailed = true;
          failReason = `补丁目标 "${decl.name}" 已被 ${prior} 盖——整包拒装`;
          infos.push({
            kind: "service",
            name: decl.name,
            status: "failed",
            reason: `目标已被 ${prior} 盖`,
          });
          continue;
        }
        if (prior === manifest.id) {
          // 同包重复声明同一点：幂等跳过（重复换位条目会让「被覆盖」投影行翻倍）
          infos.push({
            kind: "service",
            name: decl.name,
            status: "inert",
            reason: "重复声明同一点——忽略",
          });
          continue;
        }
        serviceClaims.set(decl.name, manifest.id);
        serviceSubstitutions.push({ slot: decl.name, patcherId: manifest.id });
        infos.push({
          kind: "service",
          name: decl.name,
          status: "applied",
          ...(core ? { core: true } : {}),
        });
        continue;
      }
      if (decl.kind === "event") {
        // 事件盖（D-109 决定 2）：声明 = 缝类型 + 监听名；**本包引擎定义必须具名**——
        // kernel 运行时 owner = ServiceDefinition.name（claims 按名指认后继），匿名定义
        // 无法被 claims 寻址（声明未兑现家族）。运行期核验在宿主（verifyEventClaims）
        if (loadedItem.name === undefined) {
          infos.push({
            kind: "event",
            name: decl.name,
            type: decl.type ?? "",
            status: "failed",
            reason: "声明未兑现：事件盖要求本包引擎定义具名（ServiceDefinition.name）",
          });
          continue;
        }
        const declType = decl.type ?? "";
        const eventKey = `${declType}\u0000${decl.name}`;
        const priorEvent = eventClaims.get(eventKey);
        if (priorEvent !== undefined && priorEvent !== manifest.id) {
          packFailed = true;
          failReason = `补丁目标 "${declType}/${decl.name}" 已被 ${priorEvent} 盖——整包拒装`;
          infos.push({
            kind: "event",
            name: decl.name,
            type: declType,
            status: "failed",
            reason: `目标已被 ${priorEvent} 盖`,
          });
          continue;
        }
        if (priorEvent === manifest.id) {
          infos.push({
            kind: "event",
            name: decl.name,
            type: declType,
            status: "inert",
            reason: "重复声明同一点——忽略",
          });
          continue;
        }
        eventClaims.set(eventKey, manifest.id);
        eventPatches.push({
          type: declType,
          name: decl.name,
          patcherId: manifest.id,
          owner: loadedItem.name,
        });
        infos.push({ kind: "event", name: decl.name, type: declType, status: "pending" });
        continue;
      }
      const priorTool = toolClaims.get(decl.name);
      if (priorTool !== undefined && priorTool !== manifest.id) {
        // 两家争盖同一名工具（D-106 决定 3 与服务盖同规）：第二家整包 failed + 剔出装载
        packFailed = true;
        failReason = `补丁目标 "${decl.name}" 已被 ${priorTool} 盖——整包拒装`;
        infos.push({
          kind: "tool",
          name: decl.name,
          status: "failed",
          reason: `目标已被 ${priorTool} 盖`,
        });
        continue;
      }
      if (priorTool === manifest.id) {
        // 同包重复声明同一点：幂等跳过（双挂起计划重复条目会被 Map 覆盖，读面行翻倍）
        infos.push({
          kind: "tool",
          name: decl.name,
          status: "inert",
          reason: "重复声明同一点——忽略",
        });
        continue;
      }
      toolClaims.set(decl.name, manifest.id);
      toolPatches.push({ tool: decl.name, patcherId: manifest.id });
      infos.push({ kind: "tool", name: decl.name, status: "pending" });
    }
    state.patches = infos;
    if (packFailed && loadedItem !== undefined) {
      // 整包回收已入表条目（2026-12-22 审查 P2）：悬挂的换位/工具条目 = 官方件被退位而
      // 补丁包缺席，槽位运行期空缺连坐注入方——回收后官方照供；早前 infos 同步转 failed
      for (let i = serviceSubstitutions.length - 1; i >= 0; i--) {
        if (serviceSubstitutions[i].patcherId !== manifest.id) continue;
        serviceClaims.delete(serviceSubstitutions[i].slot);
        serviceSubstitutions.splice(i, 1);
      }
      for (let i = toolPatches.length - 1; i >= 0; i--) {
        if (toolPatches[i].patcherId !== manifest.id) continue;
        toolClaims.delete(toolPatches[i].tool);
        toolPatches.splice(i, 1);
      }
      for (let i = eventPatches.length - 1; i >= 0; i--) {
        if (eventPatches[i].patcherId !== manifest.id) continue;
        eventClaims.delete(`${eventPatches[i].type}\u0000${eventPatches[i].name}`);
        eventPatches.splice(i, 1);
      }
      for (let i = replacesTargets.length - 1; i >= 0; i--) {
        if (replacesTargets[i].patcherId !== manifest.id) continue;
        replacesClaims.delete(replacesTargets[i].officialId);
        replacesTargets.splice(i, 1);
      }
      for (const info of infos) {
        if (info.status === "applied" || info.status === "pending") {
          info.status = "failed";
          info.reason = failReason;
        }
      }
      state.state = "failed";
      state.reason = failReason;
      const index = loaded.indexOf(loadedItem);
      if (index >= 0) loaded.splice(index, 1);
      warnings.push(`${manifest.id}: ${failReason}`);
    }
  }
  // inject 预检（§4 :96）：提供者 = 内圈槽 + 官方槽全集 + 本批装载件的槽名；缺提供者 =
  // 不装载 + 告警。服务盖换位槽计入提供者（官方件被整件退位后由补丁包供货，注入方不得
  // 被误杀）。官方槽全集并入（2026-12-26 审查 P2.3）：与跨包盖 targetProvided 判据同一把
  // 尺（D-109 决定 3）——官方供货的槽「能盖也能注入」，双层兜底在 mount（槽真缺席 =
  // kernel 注入失败引擎回落，fail-closed 不变）
  const providers = new Set<string>(CORE_SLOTS);
  for (const slot of opts.officialSlots ?? []) providers.add(slot);
  for (const item of loaded) if (item.name !== undefined) providers.add(item.name);
  for (const sub of serviceSubstitutions) providers.add(sub.slot);
  const definitions: PrepareResult["definitions"] = [];
  for (const item of loaded) {
    const missing = item.inject.filter((slot) => !providers.has(slot));
    if (missing.length > 0) {
      const state = states.find((s) => s.id === item.id);
      if (state !== undefined) {
        state.state = "failed";
        state.reason = `注入的服务无提供者：${missing.join(", ")}`;
      }
      warnings.push(`${item.id}: ${state?.reason ?? "注入预检失败"}——跳过`);
      continue;
    }
    definitions.push({
      id: item.id,
      definition: withToolOwner(item.id, item.definition),
      inject: item.inject,
    });
  }
  // mcp server 名去重（D-032 同层：id 字典序赢 + 告警；discovery.plugins 已按 id 排序）
  const mcpServers: McpServerDecl[] = [];
  const seenServers = new Set<string>();
  for (const { decls } of mcpPending) {
    for (const decl of decls) {
      if (seenServers.has(decl.server)) {
        warnings.push(
          `${decl.pluginId}/${decl.server}: server 名已被其他插件占用——跳过（同名先到先得）`,
        );
        continue;
      }
      seenServers.add(decl.server);
      mcpServers.push(decl);
    }
  }
  const patches: PreparePatches | undefined =
    serviceSubstitutions.length > 0 ||
    toolPatches.length > 0 ||
    eventPatches.length > 0 ||
    replacesTargets.length > 0
      ? { serviceSubstitutions, toolPatches, eventPatches, replacesTargets }
      : undefined;
  return {
    states,
    definitions,
    mcpServers,
    hooks: hooksPending,
    ...(patches !== undefined ? { patches } : {}),
    warnings,
  };
}
