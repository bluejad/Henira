// skills 槽位契约（skills.md §4，v1.1 待批后定稿；M6 随 plugin-skills 落码进 SlotMap）。
// 技能 = 纯指令内容（agentskills.io 兼容 SKILL.md），不提供工具 / 服务 / 凭据；
// 结构同构 [dsh] 三件套（注册表 / 文件发现 / skill 工具），分层按本仓五级来源裁剪（D-032）。

/** 来源五级（D-032 顺序；rank 低者胜：100/200/300/400/500——实现细节不进契约，来源词表进） */
export type SkillSource =
  | "project-agents"
  | "project-plugin"
  | "user-agents"
  | "user-plugin"
  | "bundled";

/** 赢家摘要（同名消解后；目录 / 工具共同可见面） */
export interface SkillSummary {
  /** kebab-case，与所在目录名一致（plugins.md §4 定稿校验） */
  name: string;
  /** frontmatter 原文，非空 ≤1024（超限跳过 + 告警）；目录渲染另截 500 */
  description: string;
  /** dsh 扩展字段，透传目录 */
  whenToUse?: string;
  /** 来源级（消解赢家的来源） */
  source: SkillSource;
  /** SKILL.md / 扁平 md 绝对路径（资源基目录的锚） */
  path: string;
  /** 其余 frontmatter keys 原样透传不解释（agentskills.io 兼容） */
  metadata?: Readonly<Record<string, unknown>>;
}

/** 全量定义（按需加载；正文 = frontmatter 剥除后，verbatim 信任嵌入——dsh 同款） */
export interface SkillDefinition extends SkillSummary {
  content: string;
}

/** skills 槽（plugin-skills 提供；服务件 + 工具件同包两件，D-049 服务化拆分） */
export interface SkillsService {
  /** 赢家清单（同名高优先级整名顶替后），名字码点序；每会话装配期扫描一次后缓存；
   *  **永不 reject**——单根失败降级为告警 + 空缺（fail-soft，容错口径 skills.md §2） */
  list(): Promise<SkillSummary[]>;
  /** 按需加载全文（会话级缓存命中不读盘）；未知名 / 来源根消失 / 装载失败 → undefined
   *  （调用方兜错误结果；无 signal 参数——v1 无取消需求，差异登记 skills.md §8⑤） */
  get(name: string): Promise<SkillDefinition | undefined>;
  /** 清空会话级内容缓存（skills.md §3 压缩互动）：技能正文以 tool/result 进账本、
   *  是压缩单元——被压缩摘要替换后若不清缓存，工具层去重会回执「正文在前文」而前文
   *  已不在 = 该技能本会话永久取不回。宿主在 compaction/applied 后调用。 */
  invalidateLoaded(): void;
  /** 工具层去重判据（只读）：本会话该技能已装载（内容 hash 在场）→ 简短回执不再贴全文 */
  loadedHash(name: string): string | undefined;
  /** 重新发现技能源（M7 ⑦ 装了就生效轻档）：根重解 + 重扫清缓存——目录块每回合
   *  loop/pre-step 重算，刷新后下一回合目录自动带上新技能；可选（同 commands） */
  refresh?(): Promise<void>;
}
