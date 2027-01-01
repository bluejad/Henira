# @henira/server

## 0.4.1

### Patch Changes

- ff97c42: 插件清单从 2s 轮询改为服务端信号驱动：协议新增 `plugins.changed` 全局 SSE 帧（装 / 卸 / 启停 / 换版 / 选项写入 / 放行成功处发，失败路不发，与 `sessions.changed` 同纪律；server 与 SDK runtime 两宿主同形）；盘上直写（往 `plugins/` 丢包 / 手改 settings.json）由服务端盘上哨兵兜底（有订阅者时本地 stat，采样面 = 清单读面同判据，变了发同一帧）；设置-插件页清单与宿主第三方 UI 件重同步改为「装载一次 + 信号驱动重载」（去抖 250ms + 单飞 + 失败保旧不自动重试），web 源清单改为进页一次 + 本页每次写入后定点重拉；三处浏览器 `setInterval` 退役，浏览器空闲时对插件清单零请求。审查批补两处洞：断线重连时宿主向本地订阅者补发一帧全局信号（volatile 帧断线期间发的永久不补，此前设置页开着断一次线就停在旧清单直到下次变化）；SDK runtime 的插件管理动作此前不发该帧。
- Updated dependencies [ff97c42]
  - @henira/protocol@0.4.1
  - @henira/config-loader@0.4.1
  - @henira/plugin-approval@0.4.1
  - @henira/plugin-llm@0.4.1
  - @henira/plugin-loop@0.4.1
  - @henira/plugin-manager@0.4.1
  - @henira/plugin-session@0.4.1
  - @henira/plugin-tools@0.4.1
  - @henira/kernel@0.4.1

## 0.4.0

### Minor Changes

- 5072db5: 全量可替换机器（顶替语义 v2，D-109）：事件监听器具名 + 事件盖（patches 加 event 种类，官方缝监听器入可盖清单）；跨包盖（补丁目标从官方件放宽到已知槽集合）；`replaces` 整包替换（声明件装载时官方条目整件退位，未声明件撞官方 id 照旧拒装）；心脏改强化确认门（CORE_SLOTS 从拒盖改为强制点名确认卡 + 失败自动回落，plugin-manager 管理件工具仍绝对拒盖）；前端 `ui.*` 零件槽（跨包共用零件起名入册、foundation 官方默认件注册、消费改槽上解析 + 静态兜底）。裁判规则五条前后端一字不差：一位一实现、争盖先到赢第二家整包拒装、自动回落、声明必须兑现。回执双态 applied / restart-required 对齐 dsh 码表精神。

### Patch Changes

- Updated dependencies
- Updated dependencies [5072db5]
  - @henira/plugin-session@0.4.0
  - @henira/plugin-skills@0.4.0
  - @henira/kernel@0.4.0
  - @henira/protocol@0.4.0
  - @henira/config-loader@0.4.0
  - @henira/plugin-manager@0.4.0
  - @henira/plugin-loop@0.4.0
  - @henira/plugin-tools@0.4.0
  - @henira/plugin-compaction@0.4.0
  - @henira/plugin-approval@0.4.0
  - @henira/plugin-ask-user@0.4.0
  - @henira/plugin-attachments@0.4.0
  - @henira/plugin-breaker@0.4.0
  - @henira/plugin-commands@0.4.0
  - @henira/plugin-fs@0.4.0
  - @henira/plugin-fs-search@0.4.0
  - @henira/plugin-fs-tools@0.4.0
  - @henira/plugin-goal@0.4.0
  - @henira/plugin-hooks@0.4.0
  - @henira/plugin-llm@0.4.0
  - @henira/plugin-mcp@0.4.0
  - @henira/plugin-shell@0.4.0
  - @henira/plugin-shell-tools@0.4.0
  - @henira/plugin-subagent@0.4.0
  - @henira/plugin-subagent-tools@0.4.0
  - @henira/plugin-todo@0.4.0
  - @henira/plugin-web@0.4.0
  - @henira/plugin-web-search-deepseek@0.4.0
  - @henira/plugin-web-search-tavily@0.4.0
  - @henira/plugin-web-tools@0.4.0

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
