# @henira/plugin-session

## 0.4.1

### Patch Changes

- Updated dependencies [ff97c42]
  - @henira/protocol@0.4.1

## 0.4.0

### Patch Changes

- D-111 定向审查批补挂（87cd723 两包漏账）：plugin-session = 回合闸孤儿答复放行（账内挂起 asked 在案的 decided/settled 落账）+ 配对收紧（decided↔approvals、settled↔questions 各归其位，跨表 requestId 拒收）；plugin-skills = henira-doc 四处旧世界指引改真话（「去 Settings > Plugins 一键确认」→ 对话放行卡入口——设置页确认钮已退役；checklist 两处 + workflow + engine-swap 模板 README）。
- Updated dependencies [5072db5]
  - @henira/protocol@0.4.0

## 0.3.0

### Patch Changes

- @henira/protocol@0.3.0

## 0.2.0

### Minor Changes

- 3c01099: 任务清单（D-099 / docs/20-architecture/todo.md）：新增 `@henira/plugin-todo` 与 `todo_write` 工具——全量重写语义，变更落会话账本 `todo/write` 事件（`ignorable: true`，session 包注册为基础事件），跨回合持久、回合打断不自动收口；模型可见机制 = 新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本，间隔 `plugins."plugin-todo".options.reminderStepInterval` 可配，缺省 24 步）。UI：`tool.call.view.todo_write` 清单卡 + `composer.dock` 任务进度条（胶囊 + 向上弹面板，状态图标走 Phosphor 圆盘族）。出厂清单追加 plugin-todo（官方件 19 → 20）。

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/protocol@0.2.0

## 0.1.0

### Patch Changes

- @henira/protocol@0.1.0
