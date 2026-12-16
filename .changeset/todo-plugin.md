---

"@henira/plugin-todo": minor
"@henira/protocol": minor
"@henira/plugin-session": minor
"@henira/plugin-web-ui": minor
"@henira/config-loader": minor
"@henira/sdk": minor
"@henira/server": minor
"@henira/web": minor
---

任务清单（D-099 / docs/20-architecture/todo.md）：新增 `@henira/plugin-todo` 与 `todo_write` 工具——全量重写语义，变更落会话账本 `todo/write` 事件（`ignorable: true`，session 包注册为基础事件），跨回合持久、回合打断不自动收口；模型可见机制 = 新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本，间隔 `plugins."plugin-todo".options.reminderStepInterval` 可配，缺省 24 步）。UI：`tool.call.view.todo_write` 清单卡 + `composer.dock` 任务进度条（胶囊 + 向上弹面板，状态图标走 Phosphor 圆盘族）。出厂清单追加 plugin-todo（官方件 19 → 20）。
