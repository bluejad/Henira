# @henira/server

## 0.3.0

### Patch Changes

- @henira/config-loader@0.3.0
- @henira/kernel@0.3.0
- @henira/protocol@0.3.0
- @henira/plugin-approval@0.3.0
- @henira/plugin-ask-user@0.3.0
- @henira/plugin-breaker@0.3.0
- @henira/plugin-commands@0.3.0
- @henira/plugin-compaction@0.3.0
- @henira/plugin-fs@0.3.0
- @henira/plugin-fs-search@0.3.0
- @henira/plugin-fs-tools@0.3.0
- @henira/plugin-goal@0.3.0
- @henira/plugin-hooks@0.3.0
- @henira/plugin-llm@0.3.0
- @henira/plugin-loop@0.3.0
- @henira/plugin-mcp@0.3.0
- @henira/plugin-manager@0.3.0
- @henira/plugin-session@0.3.0
- @henira/plugin-shell@0.3.0
- @henira/plugin-shell-tools@0.3.0
- @henira/plugin-skills@0.3.0
- @henira/plugin-subagent@0.3.0
- @henira/plugin-subagent-tools@0.3.0
- @henira/plugin-todo@0.3.0
- @henira/plugin-tools@0.3.0
- @henira/plugin-web@0.3.0
- @henira/plugin-web-search-deepseek@0.3.0
- @henira/plugin-web-search-tavily@0.3.0
- @henira/plugin-web-tools@0.3.0

## 0.2.0

### Minor Changes

- 3c01099: 任务清单（D-099 / docs/20-architecture/todo.md）：新增 `@henira/plugin-todo` 与 `todo_write` 工具——全量重写语义，变更落会话账本 `todo/write` 事件（`ignorable: true`，session 包注册为基础事件），跨回合持久、回合打断不自动收口；模型可见机制 = 新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本，间隔 `plugins."plugin-todo".options.reminderStepInterval` 可配，缺省 24 步）。UI：`tool.call.view.todo_write` 清单卡 + `composer.dock` 任务进度条（胶囊 + 向上弹面板，状态图标走 Phosphor 圆盘族）。出厂清单追加 plugin-todo（官方件 19 → 20）。
- v0.2.0：七个官方插件首次上架 npm——长时目标 goal（自动续跑/终局判定/预算熔断）、子智能体 subagent + subagent-tools、读者四件 skills / hooks / commands（mcp 已随 0.1.0 发布），连同任务清单 todo。fixed 全仓一号随组升版；一并带出 2026-12-18 复审修复批（hooks UPS/Stop 护栏、goal 轮收 chip 六修终款、引擎坏包不砖化等）与队列/权限/压缩各批已合流内容。

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/plugin-todo@0.2.0
  - @henira/protocol@0.2.0
  - @henira/plugin-session@0.2.0
  - @henira/config-loader@0.2.0
  - @henira/plugin-goal@0.2.0
  - @henira/plugin-subagent@0.2.0
  - @henira/plugin-subagent-tools@0.2.0
  - @henira/plugin-skills@0.2.0
  - @henira/plugin-hooks@0.2.0
  - @henira/plugin-commands@0.2.0
  - @henira/plugin-approval@0.2.0
  - @henira/plugin-ask-user@0.2.0
  - @henira/plugin-breaker@0.2.0
  - @henira/plugin-compaction@0.2.0
  - @henira/plugin-fs@0.2.0
  - @henira/plugin-fs-search@0.2.0
  - @henira/plugin-fs-tools@0.2.0
  - @henira/plugin-llm@0.2.0
  - @henira/plugin-loop@0.2.0
  - @henira/plugin-mcp@0.2.0
  - @henira/plugin-shell@0.2.0
  - @henira/plugin-shell-tools@0.2.0
  - @henira/plugin-tools@0.2.0
  - @henira/plugin-web@0.2.0
  - @henira/plugin-web-search-deepseek@0.2.0
  - @henira/plugin-web-search-tavily@0.2.0
  - @henira/plugin-web-tools@0.2.0
  - @henira/kernel@0.2.0

## 0.1.0

### Patch Changes

- @henira/config-loader@0.1.0
- @henira/kernel@0.1.0
- @henira/protocol@0.1.0
- @henira/plugin-approval@0.1.0
- @henira/plugin-ask-user@0.1.0
- @henira/plugin-breaker@0.1.0
- @henira/plugin-compaction@0.1.0
- @henira/plugin-fs@0.1.0
- @henira/plugin-fs-search@0.1.0
- @henira/plugin-fs-tools@0.1.0
- @henira/plugin-llm@0.1.0
- @henira/plugin-loop@0.1.0
- @henira/plugin-mcp@0.1.0
- @henira/plugin-session@0.1.0
- @henira/plugin-shell@0.1.0
- @henira/plugin-shell-tools@0.1.0
- @henira/plugin-tools@0.1.0
- @henira/plugin-web@0.1.0
- @henira/plugin-web-search-deepseek@0.1.0
- @henira/plugin-web-search-tavily@0.1.0
- @henira/plugin-web-tools@0.1.0
