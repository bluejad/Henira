# @henira/config-loader

## 0.4.1

### Patch Changes

- Updated dependencies [ff97c42]
  - @henira/protocol@0.4.1

## 0.4.0

### Minor Changes

- 5072db5: 全量可替换机器（顶替语义 v2，D-109）：事件监听器具名 + 事件盖（patches 加 event 种类，官方缝监听器入可盖清单）；跨包盖（补丁目标从官方件放宽到已知槽集合）；`replaces` 整包替换（声明件装载时官方条目整件退位，未声明件撞官方 id 照旧拒装）；心脏改强化确认门（CORE_SLOTS 从拒盖改为强制点名确认卡 + 失败自动回落，plugin-manager 管理件工具仍绝对拒盖）；前端 `ui.*` 零件槽（跨包共用零件起名入册、foundation 官方默认件注册、消费改槽上解析 + 静态兜底）。裁判规则五条前后端一字不差：一位一实现、争盖先到赢第二家整包拒装、自动回落、声明必须兑现。回执双态 applied / restart-required 对齐 dsh 码表精神。

### Patch Changes

- Updated dependencies [5072db5]
  - @henira/protocol@0.4.0

## 0.3.0

### Patch Changes

- @henira/protocol@0.3.0

## 0.2.0

### Minor Changes

- 3c01099: 任务清单（D-099 / docs/20-architecture/todo.md）：新增 `@henira/plugin-todo` 与 `todo_write` 工具——全量重写语义，变更落会话账本 `todo/write` 事件（`ignorable: true`，session 包注册为基础事件），跨回合持久、回合打断不自动收口；模型可见机制 = 新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本，间隔 `plugins."plugin-todo".options.reminderStepInterval` 可配，缺省 24 步）。UI：`tool.call.view.todo_write` 清单卡 + `composer.dock` 任务进度条（胶囊 + 向上弹面板，状态图标走 Phosphor 圆盘族）。出厂清单追加 plugin-todo（官方件 19 → 20）。
- v0.2.0：七个官方插件首次上架 npm——长时目标 goal（自动续跑/终局判定/预算熔断）、子智能体 subagent + subagent-tools、读者四件 skills / hooks / commands（mcp 已随 0.1.0 发布），连同任务清单 todo。fixed 全仓一号随组升版；一并带出 2026-12-18 复审修复批（hooks UPS/Stop 护栏、goal 轮收 chip 六修终款、引擎坏包不砖化等）与队列/权限/压缩各批已合流内容。

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/protocol@0.2.0

## 0.1.0

### Patch Changes

- @henira/protocol@0.1.0
