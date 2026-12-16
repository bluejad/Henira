# @henira/plugin-skills

技能读者件（M6，skills.md v1.2）：五级来源发现 agentskills.io 兼容的 `SKILL.md` 技能 → 会话首回合注入目录（`system/message key="skills/catalog"`；子代理工种白名单分支用独立 key `skills/catalog.subagent`）→ 模型经 `skill` 工具按需加载全文。占 `skills` 槽（服务件 + 工具件同包两件，D-049）。

- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) skills 段（`SkillsService`）
- 设计文档：[skills.md](../../docs/20-architecture/skills.md)（格式 / 来源 / 消解 / 注入 / 激活 / 差异登记）
- 结构主参考：[dsh] 三件套（skill 注册表 / skill-filesystem / tool-skill）

## 来源五级（rank 低者胜，D-032）

| 级  | 根                                                                   | rank | v1                                                          |
| --- | -------------------------------------------------------------------- | ---- | ----------------------------------------------------------- |
| 1   | `<项目 cwd>/.agents/skills/`                                         | 100  | ✅（只读三不：不创建 / 不复制 / 不登记，D-020；只收目录包） |
| 2   | 项目插件包 `skills/`                                                 | 200  | ⏸ 随项目级插件装配后置                                      |
| 3   | `~/.agents/skills/`（`$HENIRA_AGENTS_HOME` 可覆盖）                  | 300  | ✅（只收目录包）                                            |
| 4   | `~/.henira/plugins/<id>/<最高版本>/skills/`（`$HENIRA_HOME` 可覆盖） | 400  | ✅（目录包 + 扁平 `<名>.md`；同级多包按包 id 字典序消解）   |
| 5   | 官方随包 `skills/`（本包内）                                         | 500  | ✅（目录包 + 扁平）                                         |

校验（plugins.md §4 定稿）：frontmatter `name` 必填 kebab-case 且与目录名 / 文件名 stem 一致、`description` 非空 ≤1024、正文非空——违反跳过 + 告警；其余 frontmatter keys 进 `metadata` 透传（agentskills.io 兼容）。

## 文件 ↔ 设计

| 文件           | 职责                                                                                                                                                 | 设计出处                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| frontmatter.ts | SKILL.md 切分 + YAML 解析                                                                                                                            | skills.md §1            |
| discovery.ts   | 来源根落位 / 目录包+扁平发现 / 校验 / 同名消解（大小写折叠、包 id 字典序）                                                                           | skills.md §1–§2         |
| service.ts     | SkillsService 实现（装配期单次扫描缓存 + get 按需读盘 + 会话级内容缓存 + invalidateLoaded 压缩失效）                                                 | skills.md §4 / §3       |
| catalog.ts     | 目录渲染（500 截断 + XML 转义 + 换行折断）+ 缺席补写（首回合 / 压缩防御补写 / 旧会话 resume）；子代理裁剪块独立 key                                  | skills.md §3 / §7       |
| tool.ts        | `skill` 工具（`<skill_content>` 壳 + 转义 + 会话级去重回执 + 工种白名单校验 + 装载失败两态）                                                         | skills.md §3 / §7       |
| index.ts       | 装配：占 skills 槽、注册工具（子代理按 header 白名单裁剪）、目录注入三分支（自主全量 / 白名单裁剪 / 派生不新增）、compaction/applied 失效缓存 + 补写 | skills.md §3 / §7 / §8④ |

## 工种技能白名单（skills.md §7 定稿，D-101）

子代理工种 frontmatter `skills: string[]`（缺省不裁剪）：子会话注入裁剪版目录（独立 key + 子代理引导句；过滤后空清单不注入）+ `skill` 工具清单外拒绝 + 子工具面自动并入 `skill`。流动链 `AgentKind.skills` → `AgentHostCreateInput.skills` → `header.subagent.skills` 见 interfaces.md subagent 段 #30。

## 测试 ↔ 判据

| 测试                         | 锁什么                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| discovery.test.ts            | 跨级整名顶替 + 告警 / 同级包 id 字典序 + 告警 / 大小写折叠 / 版本目录取最高 / 校验矩阵逐条跳过 / 两态发现与适用范围 / metadata 透传 / 坏 YAML 不拖垮 / `.agents` 只读三不（判据 1–3 / 6 / 9）                                                                                                                                                                                                           |
| plugin.test.ts               | 目录注入恰一次 + 空清单不注入 + 子会话不新增注入 + 压缩互动（失效内容缓存 → 再激活全文重发；缺席补写）/ skill 工具（未知名与装载失败两态错误、`<skill_content>` 壳、会话级去重回执、白名单内放行 / 外拒绝 / 空数组全拒、无白名单不裁）/ 白名单裁剪注入（独立 key + 子代理引导句 + fork 不被父块压制 + 压缩补写仍裁剪）/ 目录转义换行折断 / 500 截断 / 坏根+好根组合 / list 永不 reject（判据 4–8 / 11） |
| subagent agents.test.ts      | skills frontmatter 解析（双形态 + 非法诊断）（判据 11）                                                                                                                                                                                                                                                                                                                                                 |
| subagent service.test.ts     | dispatch 透传 `AgentHostCreateInput.skills` + 显式工具面自动并入 `skill`（判据 11）                                                                                                                                                                                                                                                                                                                     |
| server subagent.test.ts 景 E | 宿主写子账本 header `subagent.skills` 端到端（判据 11）                                                                                                                                                                                                                                                                                                                                                 |

## Options

`skillsPlugin(options)`：`agentsHome` / `heniraHome` / `bundledDir` / `projectRoot`（缺省见 index.ts；env `HENIRA_HOME` / `HENIRA_AGENTS_HOME` / `HENIRA_BUNDLED_SKILL_DIR` 可覆盖）。settings 无本件配置项（来源根是部署级，不是用户配置面）。
