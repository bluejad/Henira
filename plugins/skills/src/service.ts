// SkillsService 实现（skills.md §4）：装配期扫描一次缓存；get 会话级缓存命中不读盘
// （会话内不重读 = 与「新装技能下个会话生效」同一纪律；磁盘是事实源，跨会话必取新）。
// 「去重与内容缓存」（plugins.md 技能披露语义定稿）：重复激活同一技能由工具层给简短回执，
// 判据 = registry.loadedHash(name) 在场（get 装载即登记）。

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { SkillDefinition, SkillSummary, SkillsService } from "@henira/protocol";
import { type ScanResult, type SkillRootSpec, scanSkills } from "./discovery.js";
import { splitSkillFile } from "./frontmatter.js";

export class SkillsRegistry implements SkillsService {
  private roots: readonly SkillRootSpec[];
  private readonly warn: (message: string) => void;
  /** 根重解闭包（M7 ⑦ refresh 用）：插件包根在 start 期枚举（每包钉最高版本），新装包
   *  不在旧根里——刷新必须重枚举（commands 同款） */
  private readonly refreshRoots: () => Promise<readonly SkillRootSpec[]>;
  private scanned: ScanResult | undefined;
  /** 首扫 promise 缓存（盲审 P3-5）：并发首调共享同一次扫描，不双份全盘 + 双份告警 */
  private scanning: Promise<ScanResult> | undefined;
  /** 会话级缓存：name → 定义 + 内容 hash（get 装载即登记；工具层据此去重） */
  private readonly loaded = new Map<string, { hash: string; definition: SkillDefinition }>();
  /** 装载失败标记（盲审 P3-4）：目录在册但文件被删 / 无权限——工具层区分 unknown 与 failed */
  private readonly failed = new Set<string>();

  constructor(
    roots: readonly SkillRootSpec[],
    warn: (message: string) => void,
    refreshRoots: () => Promise<readonly SkillRootSpec[]> = async () => this.roots,
  ) {
    this.roots = roots;
    this.warn = warn;
    this.refreshRoots = refreshRoots;
  }

  /** 重新发现（M7 ⑦ 装了就生效轻档，D-105 决定 7）：根重解 + 扫描缓存作废 + 立即重扫
   *  ——目录块每回合 loop/pre-step 重算，下一回合自动带上新技能；会话级内容缓存不清
   *  （已装载技能的去重判据仍为真，新技能不在缓存里照常可 get）。永不 reject（结构性
   *  兜底同 ensureScan） */
  async refresh(): Promise<void> {
    this.roots = await this.refreshRoots();
    this.scanning = undefined;
    this.scanned = undefined;
    await this.ensureScan();
  }

  /** 永不 reject：扫描失败降级为告警 + 上次结果 / 空表（fail-soft，契约口径） */
  async list(): Promise<SkillSummary[]> {
    const { winners } = await this.ensureScan();
    return winners.map(({ content: _content, ...summary }) => summary);
  }

  async get(name: string): Promise<SkillDefinition | undefined> {
    const cached = this.loaded.get(name);
    if (cached !== undefined) return cached.definition;
    const { winners } = await this.ensureScan();
    const summary = winners.find((skill) => skill.name === name);
    if (summary === undefined) return undefined;
    const definition = await this.readDefinition(summary);
    if (definition === undefined) return undefined;
    this.loaded.set(name, { hash: this.hashOf(definition.content), definition });
    return definition;
  }

  /** 压缩互动（skills.md §3，盲审整体审查 P1-1）：技能正文以 tool/result 进账本、是压缩
   *  单元——被摘要替换后清内容缓存，工具层去重不再回执「正文在前文」。宿主在
   *  compaction/applied 后调用；目录块不受影响（I-3 系统消息永不进压缩区间）。 */
  invalidateLoaded(): void {
    this.loaded.clear();
  }

  /** 工具层去重判据：本会话该技能已装载（内容 hash 在场）→ 简短回执，不再贴全文 */
  loadedHash(name: string): string | undefined {
    return this.loaded.get(name)?.hash;
  }

  /** 该技能目录在册但本次装载失败（文件被删 / 无权限）——工具层据此给比 unknown 更真的错误 */
  loadFailed(name: string): boolean {
    return this.failed.has(name);
  }

  hashOf(content: string): string {
    return createHash("sha1").update(content).digest("hex");
  }

  private async ensureScan(): Promise<ScanResult> {
    this.scanning ??= (async (): Promise<ScanResult> => {
      try {
        return await scanSkills(this.roots);
      } catch (err) {
        // scanSkills 内部已逐根兜错——这里是结构性兜底（契约：永不 reject）
        this.warn(`catalog scan failed: ${err instanceof Error ? err.message : String(err)}`);
        return { winners: [], warnings: [] };
      }
    })();
    const result = await this.scanning;
    this.scanned = result;
    for (const warning of result.warnings) this.warn(warning);
    return result;
  }

  private async readDefinition(summary: SkillSummary): Promise<SkillDefinition | undefined> {
    try {
      const split = splitSkillFile(await readFile(summary.path, "utf8"));
      if (split.data === undefined || split.body === "") return undefined;
      return { ...summary, content: split.body };
    } catch (err) {
      this.failed.add(summary.name);
      this.warn(
        `skill "${summary.name}" failed to load: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }
}
