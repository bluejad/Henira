// 工具注册表：注册查重 + 装载期 schema 校验（D-044：非法 schema 即抛——装配层捕获后
// 插件跳过 + 告警，D-029）+ 声明式投影。参数运行期校验用同一份编译产物（ajv，draft-07）。
// 行级覆盖（M8 / D-106 决定 4）：带补丁计划时对目标名走「双挂起」——官方与补丁包对该名
// 的注册都先挂起不落表，宿主 start 完成后 verifyPatches 按验证矩阵一次性裁决（plugins.md §7.3）。

import type { Disposable } from "@henira/kernel";
import type {
  ToolAttribution,
  ToolDefinition,
  ToolFilter,
  ToolPatchOutcome,
  WireToolSchema,
} from "@henira/protocol";
import AjvModule from "ajv";

type ValidateArgs = (args: unknown) => boolean;

// NodeNext 下 CJS 模块的 default 显式解出（ajv 的 d.ts 以 export default 声明，运行时 exports.default 在场）
const Ajv = AjvModule.default;

export class DuplicateToolError extends Error {
  constructor(name: string) {
    super(`tool "${name}" is already registered`);
    this.name = "DuplicateToolError";
  }
}

export class InvalidToolSchemaError extends Error {
  constructor(name: string, cause: string) {
    super(`tool "${name}" has an invalid inputSchema: ${cause}`);
    this.name = "InvalidToolSchemaError";
  }
}

/** 工具盖计划条目（宿主从 prepare.patches.toolPatches 喂入） */
export interface ToolPatchPlanEntry {
  tool: string;
  patcherId: string;
}

/** 补丁计划（toolsPlugin options.toolPatch）：plan = 双挂起目标表；officialIds = 官方件
 *  归因集（官方挂起可回放、第三方撞名即拒）；protectedOwners = 内圈保护集（D-106 决定 2） */
export interface ToolPatchPlan {
  plan: readonly ToolPatchPlanEntry[];
  officialIds: ReadonlySet<string>;
  protectedOwners: ReadonlySet<string>;
}

interface RegisteredTool {
  def: ToolDefinition;
  validate: ValidateArgs;
  /** 注册归属（2026-12-22 管理面 inventory 读面）：装配件 id（withToolOwner 归因）；
   *  内核直注册无归属时缺省 */
  owner?: string;
}

/** 单个被盖工具名的双挂起条目：pending = 两边都挂起；resolved 后转常驻策略
 *  （applied = 只许补丁包落表；其余 = 只许官方侧落表） */
interface PatchEntry {
  patcherId: string;
  status: ToolPatchOutcome["status"] | "pending";
  official?: { def: ToolDefinition; owner: string };
  patcher?: { def: ToolDefinition };
  reason?: string;
}

export class ToolRegistry {
  readonly #tools = new Map<string, RegisteredTool>();
  readonly #ajv = new Ajv({ allErrors: true });
  /** 注册面白名单（M5 批 1，subagent.md §4.1 #8 / §19#5）：在册 = 可见 = 可执行——
   *  被剔工具根本不进注册表，模型不可见、强行调用报 unknown tool（执行侧强制） */
  readonly #allow: ReadonlySet<string> | undefined;
  /** 双挂起表（M8）：键 = 被盖工具名；无补丁计划 = 空 */
  readonly #patches: Map<string, PatchEntry>;
  /** 官方件归因集（官方挂起可回放、第三方撞名即拒） */
  readonly #officialIds: ReadonlySet<string> | undefined;
  /** 内圈保护集（D-106 决定 2） */
  readonly #protectedOwners: ReadonlySet<string> | undefined;

  constructor(allow?: readonly string[], patch?: ToolPatchPlan) {
    this.#allow = allow === undefined ? undefined : new Set(allow);
    this.#patches = new Map(
      (patch?.plan ?? []).map((entry) => [
        entry.tool,
        { patcherId: entry.patcherId, status: "pending" as const },
      ]),
    );
    this.#officialIds = patch?.officialIds;
    this.#protectedOwners = patch?.protectedOwners;
  }

  /** 编译 + 落表（绕过双挂起的直接落表路径）；owner = 注册归属（inventory 读面用） */
  #land(def: ToolDefinition, owner?: string): Disposable {
    if (this.#tools.has(def.name)) throw new DuplicateToolError(def.name);
    if (this.#allow !== undefined && !this.#allow.has(def.name)) {
      return () => {}; // 白名单外：静默不注册（子 harness 工具面裁剪的机制本体）
    }
    let validate: ValidateArgs;
    try {
      // 装载期校验 = 编译期校验：schema 非法在这里就炸（调用方是装配层）
      validate = this.#ajv.compile(def.inputSchema) as ValidateArgs;
    } catch (err) {
      throw new InvalidToolSchemaError(def.name, err instanceof Error ? err.message : String(err));
    }
    this.#tools.set(def.name, { def, validate, ...(owner !== undefined ? { owner } : {}) });
    return () => {
      this.#tools.delete(def.name);
    };
  }

  /** #land 的不抛形（M8 裁决期专用）：挂起注册绕过了装载期 schema 校验，坏 def 只能在
   *  裁决期暴露——返回错误不抛，让单条坏补丁转 failed 回放官方，不连坐整个矩阵 */
  #tryLand(def: ToolDefinition, owner?: string): Error | undefined {
    try {
      this.#land(def, owner);
      return undefined;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  register(def: ToolDefinition, attribution?: ToolAttribution): Disposable {
    const entry = this.#patches.get(def.name);
    if (entry === undefined) return this.#land(def, attribution?.owner);
    const owner = attribution?.owner;
    const isPatcher = owner === entry.patcherId;
    // 已裁决条目转常驻策略：applied 只许补丁包（重）落表；其余只许官方侧落表
    if (entry.status !== "pending") {
      if (entry.status === "applied") {
        if (!isPatcher) return () => {}; // 被盖后官方/第三方的注册静默吞掉（重连场景如 mcp）
        this.#tools.delete(def.name);
        return this.#land(def, owner);
      }
      if (isPatcher) return () => {}; // patch ≠ add：inert/failed/refused 下补丁包注册永不落表
      return this.#land(def, owner);
    }
    // —— pending：双挂起裁决 ——
    if (isPatcher) {
      entry.patcher = { def }; // 挂起不落表（补丁包不抢跑，与注册序无关）
      return () => {};
    }
    if (owner !== undefined && this.#protectedOwners?.has(owner)) {
      // 内圈保护（D-106 决定 2）：目标属内圈件——补丁拒盖，官方工具照常落表
      entry.status = "refused";
      entry.reason = `目标属内圈件（${owner}）——拒盖（D-106 决定 2）`;
      return this.#land(def, owner);
    }
    if (owner !== undefined && this.#officialIds?.has(owner)) {
      if (entry.official !== undefined) {
        // 两个官方件抢同一名：今天就是 DuplicateToolError（装配期抛错），保形
        throw new DuplicateToolError(def.name);
      }
      entry.official = { def, owner }; // 官方挂起不落表（不抛冲突、可回放）
      return () => {};
    }
    // 第三方（非官方非补丁包）：撞被盖名 = §7.1 同名语义——立即抛（D-048 回落循环收场）
    throw new DuplicateToolError(def.name);
  }

  /** 双挂起核验（宿主 harness.start() 后调用一次；D-106 决定 4 验证矩阵） */
  verifyPatches(): ToolPatchOutcome[] {
    const outcomes: ToolPatchOutcome[] = [];
    for (const [tool, entry] of this.#patches) {
      if (entry.status !== "pending") {
        outcomes.push({
          tool,
          patcherId: entry.patcherId,
          status: entry.status,
          ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
        });
        continue;
      }
      const base = { tool, patcherId: entry.patcherId };
      if (entry.official !== undefined && entry.patcher !== undefined) {
        const err = this.#tryLand(entry.patcher.def, entry.patcherId); // 官方挂起丢弃，注册表 = 补丁实现
        if (err !== undefined) {
          // 补丁实现上不了表（schema 非法等，D-044 精神：坏 def 不进注册表）——
          // 回放官方防「盖空」；官方回放再炸则该名如实空缺（两件都坏 = 装配错误，告警面见 reason）
          const officialErr = this.#tryLand(entry.official.def, entry.official.owner);
          entry.status = "failed";
          entry.reason =
            officialErr !== undefined
              ? `补丁实现装载失败（${err.message}），官方回放亦失败——该名空缺`
              : `补丁实现装载失败——官方实现回放：${err.message}`;
          outcomes.push({ ...base, status: "failed", reason: entry.reason });
          continue;
        }
        entry.status = "applied";
        outcomes.push({ ...base, status: "applied", officialOwner: entry.official.owner });
        continue;
      }
      if (entry.official !== undefined) {
        const err = this.#tryLand(entry.official.def, entry.official.owner); // 补丁包没兑现——回放官方（防「盖空」）
        entry.status = "failed";
        entry.reason =
          err !== undefined
            ? `声明未兑现：补丁包未注册该工具，官方回放亦失败——该名空缺`
            : "声明未兑现：补丁包未注册该工具——官方实现回放";
        outcomes.push({ ...base, status: "failed", reason: entry.reason });
        continue;
      }
      if (entry.patcher !== undefined) {
        // patch ≠ add：官方从未供货（被服务盖拉下/目标本非官方工具）——补丁注册一并丢弃
        entry.status = "inert";
        entry.reason = "盖不到：官方无此工具——补丁不生效（patch ≠ add）";
        outcomes.push({ ...base, status: "inert", reason: entry.reason });
        continue;
      }
      entry.status = "failed";
      entry.reason = "声明未兑现：官方与补丁包均未注册该工具";
      outcomes.push({ ...base, status: "failed", reason: entry.reason });
    }
    return outcomes;
  }

  resolve(name: string): RegisteredTool | undefined {
    return this.#tools.get(name);
  }

  /** 管理面读面（2026-12-22 插件详情页引擎段）：已落表工具按注册归属列，名字码点序；
   *  description = 定义里给模型看的那段（2026-12-23 行语法：工具行 = 名/描述两行）。
   *  只读现场，不执行工具 */
  inventory(): Array<{ name: string; owner?: string; description?: string }> {
    return [...this.#tools.values()]
      .map((t) => ({
        name: t.def.name,
        ...(t.owner !== undefined ? { owner: t.owner } : {}),
        ...(t.def.description !== undefined && t.def.description !== ""
          ? { description: t.def.description }
          : {}),
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  project(filter?: ToolFilter): WireToolSchema[] {
    const all = [...this.#tools.values()].map((t) => ({
      name: t.def.name,
      description: t.def.description,
      inputSchema: t.def.inputSchema,
    }));
    if (filter?.include) return all.filter((t) => filter.include?.includes(t.name));
    if (filter?.exclude) return all.filter((t) => !filter.exclude?.includes(t.name));
    return all;
  }
}

export function defineTool(def: ToolDefinition): ToolDefinition {
  return def;
}
