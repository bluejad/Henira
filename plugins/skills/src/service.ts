// SkillsService 实现（skills.md §4）：装配期扫描一次缓存；get 会话级缓存命中不读盘
// （会话内不重读 = 与「新装技能下个会话生效」同一纪律；磁盘是事实源，跨会话必取新）。
// 「去重与内容缓存」（plugins.md 技能披露语义定稿）：重复激活同一技能由工具层给简短回执，
// 判据 = registry.loadedHash(name) 在场（get 装载即登记）。

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { SkillDefinition, SkillSummary, SkillsService } from "@henira/protocol";
import { scanSkills, type ScanResult, type SkillRootSpec } from "./discovery.js";
import { splitSkillFile } from "./frontmatter.js";

export class SkillsRegistry implements SkillsService {
  private readonly roots: readonly SkillRootSpec[];
  private readonly warn: (message: string) => void;
  private scanned: ScanResult | undefined;
  /** 会话级缓存：name → 定义 + 内容 hash（get 装载即登记；工具层据此去重） */
  private readonly loaded = new Map<string, { hash: string; definition: SkillDefinition }>();

  constructor(roots: readonly SkillRootSpec[], warn: (message: string) => void) {
    this.roots = roots;
    this.warn = warn;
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

  /** 工具层去重判据：本会话该技能已装载（内容 hash 在场）→ 简短回执，不再贴全文 */
  loadedHash(name: string): string | undefined {
    return this.loaded.get(name)?.hash;
  }

  hashOf(content: string): string {
    return createHash("sha1").update(content).digest("hex");
  }

  private async ensureScan(): Promise<ScanResult> {
    if (this.scanned !== undefined) return this.scanned;
    try {
      this.scanned = await scanSkills(this.roots);
    } catch (err) {
      // scanSkills 内部已逐根兜错——这里是结构性兜底（契约：永不 reject）
      this.warn(`catalog scan failed: ${err instanceof Error ? err.message : String(err)}`);
      this.scanned = { winners: [], warnings: [] };
    }
    for (const warning of this.scanned.warnings) this.warn(warning);
    return this.scanned;
  }

  private async readDefinition(summary: SkillSummary): Promise<SkillDefinition | undefined> {
    try {
      const split = splitSkillFile(await readFile(summary.path, "utf8"));
      if (split.data === undefined || split.body === "") return undefined;
      return { ...summary, content: split.body };
    } catch (err) {
      this.warn(
        `skill "${summary.name}" failed to load: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }
}
