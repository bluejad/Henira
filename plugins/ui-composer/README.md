# @henira/ui-composer

输入域界面包（拆包批 3，全对齐 dsh 包粒度路线第三批；dsh ui-chat 同域角色）：输入座位六槽、输入面与草稿状态、模型席、权限 chip、命令面/菜单、slash token、余量圆环、提问卡、四个 dock。

## 职责

- **输入座位**（R182/R183）：`ComposerDock` 占 composer 主槽（chain 接管路由：`composer.takeover` 条目 elect 首个命中者接管、fallback `composer.bar` 保持挂载 display:none——草稿/DOM 态不丢）；子槽 `composer.model`（模型席）/ `composer.dock`（排队/任务/目标/子代理 dock 列表）/ `composer.left` / `composer.right`（插件追加位）。`ComposerApi`（composer-state 唯一真源）以 `{...ctx, composer}` 注入全部座位件——座位件不私存状态；
- **输入面**（composer-input / §3 条 9）：contenteditable 富文本 + slash token 高亮（与气泡同函数，杜绝两处口径漂移）+ 粘贴/拖拽附件入口挂点；
- **草稿状态**（composer-state）：草稿/按次绑定/提交/排队/插话 + 附件草稿生命周期（上传态在座位共享）+ `/compact` 手动压缩意图识别（D-092：只把命令交给输入框桥，不直发）；
- **命令面**（command-face/command-menu）：`/` 词表提交扫描与展开（composeExpandedMessage）、命令菜单（键盘导航/Esc 收/词表外声明段纯展示）；
- **权限 chip**（permission-menu/permission-rule，D-080/D-082）：模式菜单（ask/full）+ 本会话允许面板（逐条撤销）+ 规则行摘要（设置页共用）；
- **模型席**（model-seat/model-select）：模型 + 思考档选择（数据驱动档位、按次绑定 R183/R147）；
- **余量圆环**（context-usage，D-091/D-092）：圆环 + 面板，「压缩」只把 `/compact` 交给输入框；
- **提问卡**（question-card，R184/R192）：ask_user 挂起卡（单选/多选/自定义/分页/取消，composer.takeover chain 条目）；
- **四 dock**：QueueDock/QueuePanel（排队卡 E1）、TodoDock（任务进度条 D-099）、GoalDock（目标胶囊 goal.md §8）、SubagentDock（子智能体入口胶囊）；
- **todo-meta/todo-status**：清单 meta 窄化与状态词/图标映射（todo 工具卡经 foundation 纪律共用——消费方 ui-conversation）。

## 消费面与依赖纪律

- 消费者：`plugin-web-ui`（装配壳注册 + 编译期出口）、ui-conversation（批 4：行内 formatTokens/tokenSpans/命令面复用/提问卡答案渲染）、ui-settings（批 5：PermissionRuleLine/ModelSelect）；
- 依赖单向：`@henira/ui-foundation` + protocol + `@henira/ui-attachment`（附件面）+ `@henira/ui-approval`（composer.takeover 审批接管条目）——审批预览体的 diff/meta 原语经 foundation 共享（批 2 下沉件），本包不依赖任何 conversation 侧件（subagent-shared 已下沉 foundation）。

## 出口形状

- `@henira/ui-composer` → `dist/index.js`（座位件 + dock + 命令面 + 状态运行时 + 类型）；
- `@henira/ui-composer/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`，级联位置保序）。

## 文件 ↔ 职责

| 文件                                          | 职责                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `composer-dock.tsx`                           | 输入座位主槽 + chain 接管路由 + 乐观已答集合（R182/R183/R184）                       |
| `composer-state.ts`                           | ComposerApi 运行时（草稿/提交/排队/压缩意图/附件草稿）                               |
| `composer.tsx` / `composer-input.tsx`         | 输入栏组合 / contenteditable 输入面（token 高亮、三态占位）                          |
| `model-seat.tsx` / `model-select.tsx`         | 模型席 / 模型下拉（数据驱动档位）                                                    |
| `permission-menu.tsx` / `permission-rule.tsx` | 权限 chip 与规则行（D-080/D-082）                                                    |
| `command-face.ts` / `command-menu.tsx`        | `/` 提交扫描与展开 / 命令菜单（D-102）                                               |
| `slash-tokens.ts`                             | slash token 形状判定单源（输入面与气泡同函数）                                       |
| `context-usage.tsx`                           | 余量圆环 + 面板（D-091/D-092）                                                       |
| `question-card.tsx`                           | 提问卡（ask_user 挂起面）                                                            |
| `queue-dock/queue-panel`                      | 排队 dock 与队列卡（E1）                                                             |
| `todo-dock/todo-meta/todo-status`             | 任务进度条与 meta/状态映射（D-099）                                                  |
| `goal-dock.tsx`                               | 目标胶囊 + 面板（goal.md §8 v1.5）                                                   |
| `subagent-dock.tsx`                           | 子智能体入口胶囊（只读入口，2026-12-14 用户拍板）                                    |
| `styles/*.css`                                | 输入域十件样式（shell/model/queue/pill/todo/context/question/trace/menu/permission） |

## 测试

- 包内：`slash-tokens.test.ts`（token 形状单源专项）+ `composer.test.tsx`（座位/命令/提问/dock 域内行为，自 parts.test 按 describe 归属搬入）；
- 跨域组合留 web-ui：审批 dock 集成（ApprovalCard 接管/退场/404）、附件草稿持久化整座用例随壳退化批再走。
