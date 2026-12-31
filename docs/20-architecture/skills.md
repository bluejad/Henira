# plugin-skills 设计文档（技能读者件）

> **状态：v1.2 已批（v1.1 2026-12-15 所有者批准；v1.2 白名单裁剪语义 2026-12-15 所有者追认批准，随批立 D-101）**。批准后落码（批 1/2/3）。
> 结构主参考 = [dsh]（插件体系唯一结构来源，AGENTS D-066）；ZCode / OpenCode 行为层补盲；Claude Code 行为层对照（agentskills.io 标准出处，不引源码路径）。
> 生态兼容拍板（D-019）：格式采用行业标准 agentskills.io，市面现成技能直接可用；来源五级与同名消解已拍板（D-020 / D-026 / D-032）；skills 服务契约随本批定稿（D-049）。
> **v1.1 修订记（评审批）**：§2 同级多包消解改齐 D-032 / plugins.md §7.1（包 id 字典序 + 告警，原文「注册序」作废）；§1 格式校验从 plugins.md §4 定稿（name 必填 + 与目录名一致 + 非空正文，原文「缺省回退 + 不一致告警不拒」作废——宽容口径登记重开条件）；激活补「去重与内容缓存」（对齐 plugins.md 技能披露语义定稿）；补压缩互动（compaction/applied 补写 + 旧会话缺席补写，D-100 例外允许位）；补大小写折叠、扁平形态适用范围（.agents 根限目录包）、fork 继承口径、工种 preset `skills` 字段转正挂账；全部引用锚勘误。
> **v1.2 修订记（2026-12-15，批 3；同日独立盲审 P1×2 / P2×6 / P3×5 修订后放行）**：工种 `skills` 白名单裁剪语义定稿落码（§7，D-101）——裁剪版目录注入（知情位）+ skill 工具执行校验（强制位）；§4 子代理口径补白名单分支；§8④⑦、§9.8/11、§10 批次同步。盲审修订：裁剪块改独立 key `skills/catalog.subagent`（fork 前缀里的父全量块不再压制写入与补写——原「已知取舍」的前提在 fork+白名单路径不成立）；文档口径区分 fork 子代理（受白名单约束）与侧问/纯 fork 复制（不受影响）；补「过滤后空清单不注入」字面口径。

---

## §0 参照系对照表（本批触碰面 × 各家做法，D-066）

| 触碰面                          | dsh（结构主参考）                                                                                                                                                                                                                    | ZCode（行为补盲）                                                                                                      | OpenCode                                                     | 采认                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 技能注册表（多源合并/同名消解） | `packages/skill/skill/src/index.ts`：provider 注册表 + 分层（scope layer）合并，最近层整名顶替远层，层内 rank→注册序→局部序（:559-568, :810-814）；被顶替 warn（:578）                                                               | `packages/services/src/skills/`（skillsService 三文件）                                                                | 未取证到技能目录机制（其命令系统另批对照）——**参照系无此物** | 五级静态优先级替 dsh 动态 scope 层（我们分层是文件系统级且 D-032 已拍板）；整名顶替 + warn 同 dsh；**同级多包消解从 plugins.md §7.1 定稿（包 id 字典序 + 告警）** |
| 来源优先级                      | rank 低者胜：项目 dsh 专根 100 / 项目 .agents 200 / 自定义根 300 / 用户 dsh 根 400 / 用户 .agents 500 / bundled 600（`skill-filesystem/src/index.ts:36-41`）                                                                         | 目录 walk 只认目录包 `SKILL.md`（`skillDiscoveryWalk.ts:26,62`），无扁平形态                                           | —                                                            | D-032 五级映射 rank 100–500（见 §2）                                                                                                                              |
| 技能格式                        | YAML frontmatter：name / description / whenToUse / invocation 双通道（`skill/src/index.ts:60-77`）；名字 kebab-case `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`（:24）；目录包与扁平 markdown 双形态（`skill-filesystem` 头注 :4-6）              | frontmatter 解析；**名字回退目录名**（`skillsService.ts:88-94`）；描述上限 1024（`skillsService.ts:53`）；只发现目录包 | —                                                            | SKILL.md + frontmatter；**校验从 plugins.md §4 定稿**（name 必填 + 与目录名一致 + 非空正文，见 §1）；其余 frontmatter keys 进 metadata 不解释                     |
| 目录注入（模型可见清单）        | `tool-skill/src/index.ts`：会话目录是一条**记账消息**（`SkillCatalogSource` kind='skill-catalog' form='catalog' 带 entries，:36-51），目录描述渲染截断 500（:29），目录与工具同生命周期（:78-83）                                    | —                                                                                                                      | —                                                            | 同构：目录记账 + 500 截断；载体改 system/message（§3 差异登记①）                                                                                                  |
| 模型激活                        | `skill` 工具按需加载全文（`tool-skill/src/index.ts:93-98`），输出 `<skill_content>` 壳（资源基目录提示 + instructions，`skill/src/index.ts:173-186`；**正文 verbatim 信任嵌入** :165-169），名字/描述/资源提示转义防破壳（:219-231） | —                                                                                                                      | —                                                            | 同构照搬（正文 verbatim 属信任边界内，§6）                                                                                                                        |
| 容错                            | provider.list 抛错 → warn skip 不拖垮其他源（`skill/src/index.ts:607-611`）；不完整发现不缓存（:613-614）                                                                                                                            | 同向                                                                                                                   | —                                                            | 照搬（静态单次扫描版）                                                                                                                                            |
| 目录变更监听                    | chokidar watch + provider.invalidate + `skills/change` 事件（`skill-filesystem/src/index.ts:16-17`、`skill/src/index.ts:291-300`）                                                                                                   | —                                                                                                                      | —                                                            | **v1 不做**（差异登记②）：对齐「插件对新会话立即生效、运行中不变」纪律（D-016）                                                                                   |
| 远程 provider                   | SkillProvider 接口支持远程源（`skill/src/index.ts:249-270`）                                                                                                                                                                         | —                                                                                                                      | —                                                            | v1 不做（差异登记③；本地五级已覆盖）                                                                                                                              |

---

## §1 格式（agentskills.io 兼容，D-019；校验从 plugins.md §4 定稿）

- **载体**：`SKILL.md` = YAML frontmatter + Markdown 正文。两种发现形态并存，**适用范围不同**：
  - **目录包**（标准）：`<技能名>/SKILL.md`——全部来源根可用（含 `.agents` 根，plugins.md「形态限 `<name>/SKILL.md` 目录包，不递归」定稿对齐）；
  - **扁平**（便利）：`<名字>.md` 单文件——**仅**插件包 `skills/` 槽与官方随包 `skills/`（我们自己的槽）；`.agents` 根不收扁平；
  - 同名两态并存：目录包优先（比较大小写折叠，plugins.md §7.1 定稿「同名比较不区分大小写」同口径）。
- **frontmatter 校验（plugins.md §4 定稿口径，逐条）**：
  - `name`：**必填**，kebab-case（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`），**与所在目录名（目录包）一致**——违反任一 → 该技能跳过 + 告警（「缺省救缺失、写错丢该项」定稿语义）；
  - `description`：**必填非空**，≤1024 字符（ZCode 同值），超限 → 跳过 + 告警；
  - **正文非空**（frontmatter 剥除后）——空正文 → 跳过 + 告警；
  - `whenToUse`：识别并透传目录（dsh 扩展字段，生态兼容）；
  - **其余 keys 一律进 `metadata` 原样透传、不解释**——市面现成技能不改一字可装载（M6 判据的兼容口径；名字与描述满足上面三条即可）。
- **目录渲染描述截断 500 字符**（dsh 同值；frontmatter 校验上限 1024 与渲染上限 500 是两道闸）。
- **资源基目录**：目录包 = 技能所在目录；扁平 = `.md` 文件所在目录。
- **重开条件（登记）**：市面 agentskills.io 技能出现 `name` ≠ 目录名被跳过的真实摩擦（生态采纳面扩大）→ 届时修订 plugins.md §4 该行为宽容口径（dsh 候选校验不查目录名一致；ZCode 回退目录名——两家都有宽容先例可引）。

## §2 来源与消解（D-032 / D-020 已拍板，本节落 rank）

| 级  | 来源根                                                              | rank（低者胜） | v1 生效                                                                                            |
| --- | ------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| 1   | 项目 `.agents/skills/`                                              | 100            | ✅                                                                                                 |
| 2   | 项目插件包 `skills/`（项目级 `.henira/plugins/`）                   | 200            | ⏸ 随项目级插件装配后置生效（data-directory「装配三步」：v1 只扫用户级，项目级随装配②）——来源位保留 |
| 3   | 用户 `~/.agents/skills/`                                            | 300            | ✅                                                                                                 |
| 4   | 用户插件包 `~/.henira/plugins/<id>/skills/`（flat 一盘一份，D-112） | 400            | ✅                                                                                                 |
| 5   | 官方随包 `skills/`（npm 包内，config-loader 导出清单，D-026）       | 500            | ✅                                                                                                 |

- **跨级同名消解**：整名顶替——高优先级来源的同名技能直接覆盖低级，被顶替者 **warn 告警**（`skill "x" from <来源> ignored because a higher-priority skill already exists`，dsh 同款句形）。
- **同级多包同名**（级 4 多个用户插件包；级 2 未来同）：**按包 id 字典序，靠前者赢，并告警**（plugins.md §7.1 定稿原文口径，D-032）。
- **同名比较大小写折叠**（plugins.md §7.1 定稿：与 Windows 文件系统一致）；`skill` 工具参数匹配用精确 kebab-case 名（消解后的赢家名）。
- **外部 `.agents` 根只读**（D-020）：不创建 / 不复制 / 不登记（三不）；目录不存在 = 没有；harness 不写它。AI 经创建技能**以文件操作写入**用户级根是用户侧行为，与本只读口径不冲突。
- **扫描容错**：单根不可读 / 单文件解析失败 → warn 跳过，不拖垮其余来源（dsh / ZCode 同款）；扫描**每会话装配期一次**，不监听文件变化（差异登记②）。

## §3 目录注入与激活

- **目录注入**：会话首回合注入一次 `system/message`，`key="skills/catalog"`（一次性常驻系统块，session.md §4「首个 LLM 请求之前写定的一次性块」允许位——与 `loop/base`、`todo/policy`、`goal/policy` 同槽；**时机 = `loop/pre-step` waterfall 内 await**——活体实锚（2026-12-15，OpenCode Go 429 回合）：turn/start fire-and-forget + 磁盘扫描慢，目录块曾落在 `request/header`（seq 7）之后 seq 8，首回合请求看不到目录；await 后 append 先于请求组装，todo P1 记账同构）；内容 = `<available_skills>` 清单（每条：名字 + 截断 500 的描述 + whenToUse）+ 一句指引（「任务命中目录中技能时，先调 skill 工具读全文再行动」）。**续聊 / 重启不重复注入**（key 一次性）。
- **压缩互动（D-100 例外允许位，todo / goal 同款）**：监听 `compaction/applied` 三件事——①**失效内容缓存**（盲审整体审查 P1-1：技能正文以 tool/result 进账本、是压缩单元，被摘要替换后去重缓存不清 = 再激活被回执「正文在前文」而前文已不在，该技能本会话永久取不回）；②目录块在场性重扫；③缺席补写一次（旧会话 resume 缺席补写同路复用）。**因果真话（盲审整体审查 P2-2 更正）**：压缩选择器 I-3 规则「系统消息永不进区间」——**现行压缩不会吞 keyed 目录块**，②③为防御性保险 + resume 补写，不是主要因果；两次写入都是一次性前缀代价，登记在案。
- **激活**：`skill` 工具（plugin-skills 工具件注册，进 defaultPreset）：参数 `{ name }`（精确 kebab 名）；输出 = `<skill_content name="…">` 壳（`<skill_resources>` 基目录提示 + `<skill_instructions>` 正文，dsh 同款；名字 / 描述 / 资源提示转义，**正文 verbatim 信任嵌入**，§6）；未知名 / 装载失败 / 白名单外 → 工具错误结果（不抛穿）。
- **去重与内容缓存**（plugins.md「技能披露语义」定稿原文对齐）：会话级按 name 缓存已加载定义；同会话重复激活同一技能 → 工具回执**简短回执**（「已在本会话加载，见前文」，不重复贴全文）。缓存命中不读盘（get 契约）——会话内不重读与「新装技能下个会话生效」同一纪律；缓存是会话内存态，不落账本；**压缩后失效重读**（上句），跨会话必取新。
- **目录与工具的发布判据**：目录只在 `skill` 工具在册时发布（dsh 同款；D-049 两级替换下若单换工具件，只要换上者仍提供 skill 工具即成立——判据以「skill 工具在册」计，不以「同包」计）。
- **记账口径**：目录块与工具结果都是账本事件（system/message、tool/result），无独立旁挂文件（P1 账本即事实源）。
- **资源行为（验收面，D-066）**：目录注入 = 每会话常驻 1 条（防御性补写为上限 +1）；装配期扫描恰 1 次——**每个会话装配含子代理 spawn 各自一次**（子代理密集工作流 IO 随 spawn 数线性，口径内）；**无后台定时器、无文件监听器**；`skill` 工具调用 = 模型按需（读盘次数随激活，缓存命中不读盘；压缩后失效重读一次）。

## §4 服务契约（SkillsService，protocol；SlotMap 扩 `skills` 槽）

```ts
interface SkillSummary {
  name: string; // kebab-case（消解后赢家名；与目录名一致——plugins.md §4 定稿）
  description: string; // frontmatter 原文（≤1024）
  whenToUse?: string;
  source: "project-agents" | "project-plugin" | "user-agents" | "user-plugin" | "bundled";
  path: string; // SKILL.md / 扁平 md 绝对路径（资源基目录）
  metadata?: Readonly<Record<string, unknown>>; // 其余 frontmatter keys 透传
}
interface SkillDefinition extends SkillSummary {
  content: string;
} // 正文（frontmatter 剥除）

interface SkillsService {
  /** 赢家清单（同名消解后），名字码点序。**永不 reject**——单根失败降级为告警 + 空缺。 */
  list(): Promise<SkillSummary[]>;
  /** 按需加载全文（会话级缓存命中不读盘）；未知名 / 来源根消失 / 装载失败 → undefined（调用方兜错误结果）。 */
  get(name: string): Promise<SkillDefinition | undefined>;
}
```

- 槽名 `skills`，plugin-skills 提供（服务件 + 工具件同包两件，D-049 服务化拆分）；`inject: ["session", "tools"]`（header 定 cwd 与子会话身份；扫描直用 `node:fs`，引擎插件读本地文件与 session/loop 同权限，无围栏概念）。
- **谁和谁必须一致（D-013③ 自答）**：服务件 ↔ 工具件（同包两件共享摘要/定义形状）；具名未来消费者 = plugin-commands（菜单技能区，**已随其批兑现**——GET /api/sessions/:id/commands 的 skills 区即首个 REST 投影，2026-12-15）、管理面（技能列表，挂账）。~~v1 无 REST / server-sdk 面~~（已随 plugin-commands 批开REST 投影——服务只读投影，无写面）。对比：todo 无跨包消费者故**不设服务**（interfaces todo 段先例）——skills 设服务是因为目录注入与激活天然跨件（服务件产、工具件与 loop 消费），且 plugin-commands 是已排期的具名消费者。
- `get()` 不带 signal 参数（v1 无取消需求；dsh provider.get 带 signal 是其远程 provider 形态所需——差异登记⑤的一部分）。
- `skills/changed` 事件 v1 **不设**（无 watch，差异登记②）；重开条件 = 出现「运行中刷新目录」的真需求。
- 子代理（v1 口径）：`skill` 工具**进子工具面**（可调）；子会话**不新增注入**目录（fork 子会话随父账本前缀继承的目录块在场属 fork 复制语义，不算注入——§9.8 断言按「不新增」写）；差异登记④。**工种白名单例外（§7 定稿）**：`header.subagent.skills` 在场 → 注入**裁剪版目录**（仅清单内技能）+ 工具执行校验清单外拒绝。

## §5 创建技能（`skill-creator`，D-026；整包+产品知识载体 = `henira-doc`，D-107）

- 随 plugin-skills 包 `skills/skill-creator/SKILL.md` 发布（第五级来源天然生效），**不是独立插件包、不带 engine/**（前议已定）。整包创建与产品事实知识（挂载点词表等）住同包 `skills/henira-doc/`（D-107，原 plugin-creator 并入扩面）。
- 内容要求按 [plugins.md](./plugins.md) §6.3 框架 + 本批具体化：教 AI ①读《插件规范》定包形态（纯素材 vs 带 `engine/`）；②SKILL.md 格式与 frontmatter 规矩（§1，含 name 与目录名一致）；③落点建议（用户 `~/.agents/skills/` 目录包形态，或内容包 `skills/`，含同版本内容不可变纪律）；④对话放行卡（D-111）/ 卸载保留 `plugins-data/` 的行为预告；⑤写完自验（新会话目录可见）。
- 用户入口三件（前议拍板）：对话直说（基线，技能目录注入后自然工作）→ 管理面「创建插件」按钮 + `prefill`（批 2 尾巴，自然语言版）→ `/plugin` 命令（plugin-commands 批落命令系统后一行注册）。

## §6 安全口径

- 技能正文 = 模型可见指令 = **提示注入面**；v1 信任边界 = 五级来源全部本地可信（用户装 / AI 建 / 官方随包），无远程源（差异登记③）。**正文 verbatim 嵌入**输出壳（dsh 同款：技能是受信本地内容），转义只覆盖名字 / 描述 / 资源提示——**用户输入永不进壳内**（dsh 同口径）。
- 目录与工具输出的名字 / 描述 / 资源提示一律 XML 转义（dsh `escapeText` 同款），provider 元数据不得破 `<skill_content>` 壳。
- 技能**不提供**任何工具 / 服务 / 凭据——它是纯指令内容；带行为的扩展走 `engine/`（另一条确认卡通道）。

## §7 管理面与菜单

- 管理面 v1 **不加**技能列表页（管理面管插件不管内容物；挂账，重开条件 = 用户侧出现「看装了哪些技能」的真需求）。**活体发现（2026-12-15，skill-creator 端到端）**：AI 建的 git-commit-helper 包未进 `/api/plugins` 与管理面——当时归因「纯内容包不进装载列表」，**整体盲审（P1-2）修正归因**：SKILL.md 样例曾教 `"name": "My Pack"` ≠ 目录 id，而装载器硬闸 `name !== id → 整版本跳过`——主因是样例教错（已修 SKILL.md：样例 name = id、自检补核对项），纯内容包是否可见待重验后定论（skills 槽独立扫描不经清单，技能照常工作 = 半坏自检盲区，正是本次修正的根源）；管理面内容包可见性与确认卡仍挂账，重开时一并设计（列表 / 详情 / 卸载 = 删目录语义）+ 先补 config-loader 装载过滤的 file:line 取证。
- `/` 菜单技能区 → ✅ 随 plugin-commands 批兑现（命令 / 技能**两区**合并菜单——子智能体区不做随其批，commands.md §8⑨；交互定稿 D-102）。
- 工种 preset 的 `skills: []` 字段（subagent.md §6.2）→ **裁剪语义定稿（2026-12-15，批 3）**：
  - **缺省（未声明）**：维持 v1 口径——子会话不新增注入目录（父目录块随走），`skill` 工具不裁剪。
  - **声明（含空数组）**：该工种子会话技能面 = 清单，两道独立强制——①**知情位（目录）**：子会话注入裁剪版目录（仅清单内技能、按消解后赢家集过滤，子代理版引导句声明「仅可加载以下技能」；**裁剪块用独立 key `skills/catalog.subagent`**——fork 子代理的账本前缀带着父的全量目录块，若复用主 key 则在场检查被父块满足、裁剪块永不写入（盲审 P1-1 实锚），独立 key 后两块并存、「子块在后更具体、模型按子块执行」成立——账本前缀不可删，追加覆盖是唯一手段；**过滤后空清单不注入**（空目录无意义），强制位仍在工具执行不受影响）；②**强制位（工具）**：`skill` 工具执行校验 `header.subagent.skills`，清单外名字一律拒绝（错误结果不抛穿；不依赖注入在场——注入缺席不破强制）。
  - 匹配用**精确 kebab-case 名**（消解后赢家名，§3 同款）；**fork 子代理（subagent_fork，`header.subagent` 与 `header.parentSession` 同时在场）受工种白名单约束**；侧问 / 纯 fork 复制（仅 `parentSession` 在场、无 `subagent` 块）无工种概念、不受影响。
  - 流动链（跨件协调落点全在既有公共路径，无特权 API）：agents.ts 解析进 `AgentKind.skills` → dispatch 构造 `AgentHostCreateInput.skills`（解析终值，`tools.allow` 同哲学）→ 宿主写子会话 `header.subagent.skills`（续聊沿用，不从历史 tool call 重新推导）→ plugin-skills 双消费（注入过滤 + 工具校验）。**白名单在场时子工具面自动并入 `skill` 工具**（盲审整体审查 P2-3：否则注入目录却调不到工具 = unknown tool；父工具面无 skill——宿主未装 plugin-skills——则无从并入）。`header.subagent.skills` 非数组（手改账本畸形数据）静默按无白名单处理——契约内不可达（宿主唯一写入点恒写数组），fail-open 取舍登记：宁可多给知情也不因脏数据瘫痪工具。

## §8 差异登记（对照 dsh，诚实账）

1. **目录载体**：dsh 用独立 catalog 消息 + MessageSourceMap；我们用 `system/message key="skills/catalog"`（账本词汇只有 session 事件词表，机制零新增，D-044 口径）。
2. **无 watch / 无 invalidate / 无 `skills/changed`**：新装 / 改技能下个会话生效（D-016 纪律对齐）。dsh 有 chokidar + 事件。重开条件：出现运行中刷新的真需求。
3. **无远程 provider**：SkillProvider 的远程源形态不进口，v1 只有本地五级（`get()` 亦无 signal 参数——无取消需求）。
4. **派生会话（fork / 侧问 / 子代理）不新增注入目录**（dsh scope 层可按 agent 裁量；我们 v1 派生会话继承父账本前缀——父目录块随走即继承，本会话不再注入，工具可用；落码判据 = `header.subagent` 或 `header.parentSession` 在场即派生）。**例外（§7 定稿，2026-12-15）**：子代理工种声明 `skills` 白名单时注入裁剪版目录——dsh 按作用域过滤清单本体，我们把过滤放在注入侧追加一份裁剪块（账本前缀不可删的结构差异所致），强制位在工具执行。
5. **无 `excludedSkills` / `modelInvocable / userInvocable` 双通道 / signal**：dsh 的调用策略双通道、排除表与取消参数不进口（v1 无消费者）；frontmatter 里出现这些 keys 进 metadata 透传不解释。
6. **静态五级替动态 scope 层**：dsh 的层是运行时 agent 作用域链；我们的「层」是文件系统来源级（D-032 拍板），消解语义同为整名顶替；同级多包从 plugins.md §7.1（id 字典序）。
7. **工种 `skills` 字段转正**：subagent.md 工种 frontmatter 预留的 `skills: []` 转正为工种级技能白名单（§7）——dsh 无此物（其 scope 层承担同类职责），属结合部自主设计（D-101），验收加倍（D-066）。批 1 兑现「字段识别」半边；裁剪语义 2026-12-15 定稿落码（§7 / §9.11）。

## §9 判据（验收清单，对齐 roadmap M6 判据「技能目录注入且可激活」）

1. 五级来源发现 + 跨级同名整名顶替 + 被顶替告警可见；同级多包 id 字典序决胜 + 告警；同名比较大小写折叠（测试）。
2. 格式校验（plugins.md §4 定稿逐条）：description 缺失 / 空白 / >1024、name 缺失 / 非 kebab / 与目录名不一致、正文空白 → 该技能跳过 + 告警，其余技能照常（测试）。
3. agentskills.io 兼容：含额外 frontmatter keys 的市面现成 SKILL.md 不改一字可装载、metadata 透传；两态发现（目录包 / 扁平）+ 同名目录包优先 + 扁平仅插件包与随包根生效（测试）。
4. 目录注入：首回合恰一次 `system/message key="skills/catalog"`、续聊 / 重启不重复、描述 500 截断、指引句在场；目录块 XML 转义 + 换行折断（§6，盲审 P2-1 补）；压缩互动 = **失效内容缓存 + 目录块缺席补写**（因果真话：I-3 下现行压缩不吞 keyed 块，补写为防御性保险——真实可达场景 resume 缺席补写恰一次，判据锁在 resume 补写；盲审 P2-2 更正）（测试）。
5. `skill` 工具：按需读全文、`<skill_content>` 壳结构 + 名字/描述/资源提示转义（正文 verbatim）、未知名 / 装载失败错误结果不抛穿（两态区分，盲审 P3-4）、会话级去重缓存（重复激活 → 简短回执；**跨会话必取新**——盲审 P2-6 更正：原「内容变更 → 重新全文」与 §3 会话内不重读矛盾且不可观测，删除）；压缩后失效重读（盲审 P1-1：compaction/applied → 再激活全文重发）（测试）。
6. 容错：单根失败不拖垮其余来源；`list()` 永不 reject（测试）。
7. 创建技能 `skill-creator` 随包在册、可经 skill 工具激活（测试）。
8. 子代理：skill 工具可用、fork 子会话**不新增**目录注入（父块随前缀在场属继承；工种白名单分支见 11）（口径锁，测试）。
9. 只读三不：`.agents` 根发现路径无写操作（不创建 / 不复制 / 不登记）（代码审 + 测试）。符号链接条目静默忽略（dirent 类型判定不认 symlink——指向仓外的天然进不来，安全面正向；仓内合法 symlink 无告警无声消失，登记差异不告警）、`~/.henira/plugins` 读失败（非 ENOENT）告警按空处理、旧两层版本层（D-112 已退役）不识别——三条登记（盲审整体审查 P3-1/2/3）。
10. 资源行为：装配期扫描恰 1 次、无后台定时器 / 无文件监听器（测试 + 代码审——AGENTS 资源行为属验收面）。
11. 工种 `skills` 白名单（§7 定稿）：frontmatter 解析（数组 / 逗号空格字符串双形态，tools 同款；非法类型诊断忽略）进 `AgentKind`（测试）；dispatch 透传 → 子会话 `header.subagent.skills`（**宿主写入端到端**：dispatch 后读子账本首行断言——盲审 P2-1 补，测试）；子代理带白名单 → 注入裁剪版目录（独立 key `skills/catalog.subagent`、仅清单内 + 子代理引导句）、无白名单维持不新增注入、侧问 / 纯 fork 复制（仅 parentSession）不注入、**fork 子代理带白名单裁剪块照常写入**（盲审 P1-1 回归锁，测试）；压缩吞裁剪块 → 同 key 补写仍裁剪清单 + 子代理引导句（盲审 P2-2 补，测试）；skill 工具——清单内放行、清单外拒绝（错误结果不抛穿）、空数组全拒、无白名单不裁（测试）。

## §10 批次

- **批 1（主体）**：protocol 契约（SkillSummary / SkillDefinition / SkillsService + SlotMap 扩槽）→ plugin-skills 服务件（发现 / 消解 / 校验 / 会话级缓存）→ 目录注入接线（loop/pre-step 首步判据 + compaction/applied 补写 + 缺席补写）→ `skill` 工具件 → 工种 `skills` 字段转正（subagent 侧小改）→ preset / README / 测试。TDD，门禁全绿，e2e + 真 key 活体（装一个 agentskills.io 现成技能真跑）。随批文档修订痕：plugins.md §4 无需改（本稿从定稿）；session.md §4 允许位例举补「技能目录」（批准同批）；subagent.md 工种字段注记转正回写。
- **批 2（尾巴）**：`skill-creator` 创建技能内容 + 管理面「创建插件」prefill 按钮（自然语言版）。
- **批 3（白名单裁剪）**：工种 `skills` 白名单裁剪语义定稿落码（§7）——`AgentKind.skills` 解析 → dispatch 透传 → 子会话 header → plugin-skills 双消费（裁剪版目录注入 + skill 工具执行校验）。TDD，门禁全绿。
- **批 3 评审修（同日）**：独立盲审 P1×2 / P2×6 / P3×5，所有者追认 v1.2 后修复——P1-1 裁剪块独立 key（fork+白名单知情位静默失效，+2 测试回归锁）、P1-2 状态行（本条）、P2-1 宿主 header 写入端到端测试（server 景 E）、P2-2 压缩补写裁剪清单测试、P2-3/4 文档口径、P2-6 ADR D-101；P2-5（commit message 本机路径已推送无法改写）以本行仓内记录替代：活体关键证据 = 会话 A 目录注入 seq7 < 首请求 seq8、skill 工具调用 seq20、32 工具调用建包、scanSkills 自检 0 告警；会话 C catalog 含 git-commit-helper、skill_content 全文壳返回（seq19）。账本与建包产物留档于仓库外（作者工作区），重开挂账时以本段 seq 证据为仓内对证锚。
- **不做**（挂账/他批）：~~`/plugin` 命令、菜单技能区~~（✅ 随 plugin-commands 批兑现，commands.md / D-102）、watch / skills/changed、远程源、管理面技能列表。（原挂账「子代理新增目录注入」已随批 3 白名单分支兑现——仅清单内裁剪注入，无白名单仍不新增注入。）
