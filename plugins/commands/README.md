# @henira/plugin-commands

命令读者件（M6，commands.md v1.1 / D-102）：扫描已装插件包的 `commands/<名>.md`（文本展开模型，D-025）→ 占 `commands` 槽（`list()` 菜单清单 / `expand()` 占位替换）→ 输入框 `/` 菜单（命令区 + 技能区）与提交全草稿 token 扫描展开（词段触发、展示/模型面分离——commands.md §3 三次/七次修订现行口径）。builtin `/plugin`（action）代码内置。

- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) protocol 段 CommandService 小节（D-102 修订后形状）
- 设计文档：[commands.md](../../docs/20-architecture/commands.md)（格式 / 来源消解 / 交互定稿 / 展开通路 / 差异登记）
- 参照：[dsh] interaction/commands + ui-commands（命令面 / 菜单 / 目录缓存）、[zcode] adapters/commands（文本展开 / 保留名）——模型采 [zcode]/CC 文本展开，菜单形采 [dsh]

## 来源与消解（commands.md §2）

| 源           | 位置                                                                       | 说明                                           |
| ------------ | -------------------------------------------------------------------------- | ---------------------------------------------- |
| 用户级插件包 | `~/.henira/plugins/<id>/<最高版本>/commands/*.md`（`$HENIRA_HOME` 可覆盖） | v1 唯一内容来源；官方随包不扫（§8⑩）；项目级 ⏸ |
| 官方 builtin | 代码内置 `/plugin`（action：打开插件管理）                                 | 压制同名包命令 + 告警                          |

同名消解 = 包 id 字典序靠前者赢 + 告警（D-032 / skills.md §2 同款）；大小写折叠比较。

## 格式校验（plugins.md §4 命令槽行，本批收紧）

frontmatter `description` 必填非空 ≤1024；stem kebab-case；正文非空；文件 ≤64KB——违反跳过 + 告警；`argument-hint` 可选透传（YAML 未引号流式序列宽容 join）；未知 keys 透传；`$ARGUMENTS` 大小写敏感全量替换（args trim、缺席替换空串）。

## 文件 ↔ 设计

| 文件         | 职责                                                                                                                                                              | 设计出处          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| discovery.ts | 用户级插件包 commands/ 根落位 / 校验矩阵 / 同名消解（大小写折叠、包 id 字典序）                                                                                   | commands.md §1–§2 |
| service.ts   | CommandsRegistry（builtin `/plugin` + 装配期单次扫描缓存 + list/expand）                                                                                          | commands.md §4–§5 |
| index.ts     | 装配：占 commands 槽；**与会话身份无关**（2026-12-16 七次修订：原「header.subagent 自查恒空表」废止——前提被续聊输入面推翻，子会话与主问同表同链，commands.md §4） | commands.md §4    |

## 测试 ↔ 判据

| 测试                  | 锁什么                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| discovery.test.ts     | 校验矩阵逐条跳过 + 告警 / 同名包 id 字典序消解 + 告警 / 版本目录取最高 / expand 多处替换 + trim + 空 args + 未知 undefined / builtin 压制同名 + 告警 / list 序（判据 1–3）                                                                                                |
| plugin.test.ts        | 主会话 list（builtin 先 + 包命令 + argumentHint 透传）/ expand 命中 / 子会话与主问同表——无 session 依赖照常给表（判据 8，七次修订）/ 坏根永不 reject                                                                                                                      |
| server server.test.ts | `/api/plugins` 计数与 id 清单 / `GET .../commands` 两区 / `POST .../expand` 命中与 404（未知 + action）（判据 4 / 9 mock 冒烟）                                                                                                                                           |
| web-ui parts.test.tsx | 菜单两区 + 词段前缀过滤 / 选中回填三态（prompt/action/技能统一回填 `/名 `）/ 提交 token 扫描展开（modelText 分面）+ 失败恢复原始草稿 / `/compact` 特判先于命令表 / 旧宿主与无门面降级 / 拉取失败兜底 / 子会话续聊命令面（runId 查表 + consumed 复位，判据 5–8 / 10 / 11） |

## Options

`commandsPlugin(options)`：`heniraHome`（缺省 `$HENIRA_HOME` 或 `~/.henira`；server 装配传宿主数据根）。settings 无本件配置项（来源根是部署级）。
