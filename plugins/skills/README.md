# @henira/plugin-skills

技能读者件（M6，skills.md v1.1）：五级来源发现 agentskills.io 兼容的 `SKILL.md` 技能 → 会话首回合注入目录（`system/message key="skills/catalog"`）→ 模型经 `skill` 工具按需加载全文。占 `skills` 槽（服务件 + 工具件同包两件，D-049）。

- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) skills 段（`SkillsService`）
- 设计文档：[skills.md](../../docs/20-architecture/skills.md)（格式 / 来源 / 消解 / 注入 / 激活 / 差异登记）
- 结构主参考：[dsh] 三件套（skill 注册表 / skill-filesystem / tool-skill）

## 来源五级（rank 低者胜，D-032）

| 级 | 根 | rank | v1 |
|---|---|---|---|
| 1 | `<项目 cwd>/.agents/skills/` | 100 | ✅（只读三不：不创建 / 不复制 / 不登记，D-020；只收目录包） |
| 2 | 项目插件包 `skills/` | 200 | ⏸ 随项目级插件装配后置 |
| 3 | `~/.agents/skills/`（`$HENIRA_AGENTS_HOME` 可覆盖） | 300 | ✅（只收目录包） |
| 4 | `~/.henira/plugins/<id>/<最高版本>/skills/`（`$HENIRA_HOME` 可覆盖） | 400 | ✅（目录包 + 扁平 `<名>.md`；同级多包按包 id 字典序消解） |
| 5 | 官方随包 `skills/`（本包内） | 500 | ✅（目录包 + 扁平） |

校验（plugins.md §4 定稿）：frontmatter `name` 必填 kebab-case 且与目录名 / 文件名 stem 一致、`description` 非空 ≤1024、正文非空——违反跳过 + 告警；其余 frontmatter keys 进 `metadata` 透传（agentskills.io 兼容）。

## 文件 ↔ 设计

| 文件 | 职责 | 设计出处 |
| --- | --- | --- |
| frontmatter.ts | SKILL.md 切分 + YAML 解析 | skills.md §1 |
| discovery.ts | 来源根落位 / 目录包+扁平发现 / 校验 / 同名消解（大小写折叠、包 id 字典序） | skills.md §1–§2 |
| service.ts | SkillsService 实现（装配期单次扫描缓存 + get 按需读盘 + 会话级内容缓存） | skills.md §4 |
| catalog.ts | 目录渲染（500 截断）+ 缺席补写（首回合 / 压缩吞块 / 旧会话 resume） | skills.md §3 |
| tool.ts | `skill` 工具（`<skill_content>` 壳 + 转义 + 会话级去重回执） | skills.md §3 |
| index.ts | 装配：占 skills 槽、注册工具、turn/start 注入 + compaction/applied 补写、子会话跳过注入 | skills.md §3 / §8④ |

## 测试 ↔ 判据

| 测试 | 锁什么 |
| --- | --- |
| discovery.test.ts | 跨级整名顶替 + 告警 / 同级包 id 字典序 + 告警 / 大小写折叠 / 版本目录取最高 / 校验矩阵逐条跳过 / 两态发现与适用范围 / metadata 透传 / 坏 YAML 不拖垮 / `.agents` 只读三不（判据 1–3 / 6 / 9） |
| plugin.test.ts | 目录注入恰一次 + 空清单不注入 + 子会话不新增注入 + 压缩吞块补写恰一次 / skill 工具（未知名错误、`<skill_content>` 壳、会话级去重回执）/ list 永不 reject（判据 4–8） |

## Options

`skillsPlugin(options)`：`agentsHome` / `heniraHome` / `bundledDir` / `projectRoot`（缺省见 index.ts；env `HENIRA_HOME` / `HENIRA_AGENTS_HOME` / `HENIRA_BUNDLED_SKILL_DIR` 可覆盖）。settings 无本件配置项（来源根是部署级，不是用户配置面）。
