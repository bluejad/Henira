# skill 工具

按名字加载一个技能的完整指令（skills.md §3 激活；dsh `tool-skill` 同构）。

## 用途

会话首回合注入的技能目录（`<available_skills>`）只带名字与描述；模型判定任务命中某个技能时，先调本工具取全文，再照指令行动。工具描述即此纪律（与目录注入的指引句同一口径）。

## 参数

| 参数   | 类型   | 必填 | 说明                                         |
| ------ | ------ | ---- | -------------------------------------------- |
| `name` | string | 是   | 目录里的精确技能名（kebab-case；大小写敏感） |

## 输出

- 命中：`<skill_content name="…">` 壳——`<skill_resources>`（资源基目录提示，相对路径照基目录解析、按需加载）+ `<skill_instructions>`（正文，verbatim 信任嵌入，dsh 同款；名字 / 路径转义防破壳）。
- 本会话已加载过同一技能：简短回执（`already loaded in this session`），不重复贴全文（plugins.md「去重与内容缓存」披露语义定稿）。

## 截断行为

无截断（全文返回；技能正文由作者自控篇幅）。目录侧的 500 码点描述截断发生在注入的目录块上，与本工具无关。

## 权限类

只读（读技能文件 + 内存缓存），`isConcurrencySafe: true`——默认放行层自动通过（D-039），ask 模式不弹卡。

## 错误情形

| 情形                                                      | 行为                                                                                                                             |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 名字缺失 / 空串                                           | `[input] name must be a non-empty skill name from the catalog`                                                                   |
| 未知名（不在消解后目录）                                  | `[error] unknown skill "…" — use an exact name from the available skills list`                                                   |
| 目录在册但装载失败（文件被删 / 无权限）                   | `[error] skill "…" failed to load — its files may have been removed or are unreadable; a warning was logged`（与未知名两态区分） |
| 工种白名单外（子代理会话，`header.subagent.skills` 在场） | `[error] Skill "…" is not allowed for this agent kind — available skills: …`（skills.md §7 强制位；不依赖目录注入在场）          |

## 子代理

`skill` 工具进子工具面（可调；工种声明 `skills` 白名单时注册面自动并入本工具，subagent.md §6.2）；子会话不新增注入目录——父代理按名指引时子代理可照调（skills.md §8④）。**工种白名单例外**：`header.subagent.skills` 在场 → 注入裁剪版目录（独立 key `skills/catalog.subagent`，仅清单内 + 子代理引导句）+ 清单外调用被拒。

## 参考实现出处

[dsh] `packages/skill/tool-skill/src/index.ts:93-98`（工具定义）、`packages/skill/skill/src/index.ts:173-186`（`<skill_content>` 渲染）与 `:219-231`（转义）；本仓实装 `plugins/skills/src/tool.ts`。
