# @henira/web

## 0.4.1

### Patch Changes

- ff97c42: 插件清单从 2s 轮询改为服务端信号驱动：协议新增 `plugins.changed` 全局 SSE 帧（装 / 卸 / 启停 / 换版 / 选项写入 / 放行成功处发，失败路不发，与 `sessions.changed` 同纪律；server 与 SDK runtime 两宿主同形）；盘上直写（往 `plugins/` 丢包 / 手改 settings.json）由服务端盘上哨兵兜底（有订阅者时本地 stat，采样面 = 清单读面同判据，变了发同一帧）；设置-插件页清单与宿主第三方 UI 件重同步改为「装载一次 + 信号驱动重载」（去抖 250ms + 单飞 + 失败保旧不自动重试），web 源清单改为进页一次 + 本页每次写入后定点重拉；三处浏览器 `setInterval` 退役，浏览器空闲时对插件清单零请求。审查批补两处洞：断线重连时宿主向本地订阅者补发一帧全局信号（volatile 帧断线期间发的永久不补，此前设置页开着断一次线就停在旧清单直到下次变化）；SDK runtime 的插件管理动作此前不发该帧。
- Updated dependencies [ff97c42]
  - @henira/protocol@0.4.1
  - @henira/sdk@0.4.1
  - @henira/ui-foundation@0.4.1
  - @henira/plugin-web-ui@0.4.1

## 0.4.0

### Minor Changes

- 5072db5: 全量可替换机器（顶替语义 v2，D-109）：事件监听器具名 + 事件盖（patches 加 event 种类，官方缝监听器入可盖清单）；跨包盖（补丁目标从官方件放宽到已知槽集合）；`replaces` 整包替换（声明件装载时官方条目整件退位，未声明件撞官方 id 照旧拒装）；心脏改强化确认门（CORE_SLOTS 从拒盖改为强制点名确认卡 + 失败自动回落，plugin-manager 管理件工具仍绝对拒盖）；前端 `ui.*` 零件槽（跨包共用零件起名入册、foundation 官方默认件注册、消费改槽上解析 + 静态兜底）。裁判规则五条前后端一字不差：一位一实现、争盖先到赢第二家整包拒装、自动回落、声明必须兑现。回执双态 applied / restart-required 对齐 dsh 码表精神。
- 37f9e68: 官方界面按域拆包收官（全对齐 dsh 包粒度路线，批 1–5）：新增 `@henira/ui-foundation` 底座包（批 1——承重缝类型、chain/下拉/弹窗/复制基件、图标收口、行 chrome、locale 字典、样式 token 基座；批 2–3 追加下沉件：diff 纯渲染机器、meta 窄化 helpers、toolGlyph、等待审批动词、subagent-shared）与 `@henira/ui-attachment` 附件域包（输入框附件面/消息图片画廊/全屏图片查看器/预览判定单源）、`@henira/ui-approval` 审批域包（审批卡外壳与 keyed 路由/per-tool 预览体/settled 痕迹行）、`@henira/ui-composer` 输入域包（输入座位六槽/输入面与草稿状态/模型席/权限 chip/命令面/提问卡/排队·任务·目标·子代理 dock）、`@henira/ui-conversation` 对话域包（对话面板——时间线虚拟化/回合/行/思考/折叠组；per-tool 富卡全家 keyed tool.call.view.*；右栏预览体与后缀缝；子代理卡与面板）、`@henira/ui-sidebar` 侧栏域包（会话列表六文件/目录弹窗）、`@henira/ui-settings` 设置域包（设置弹窗外壳与五页/模型管理/插件管理面）、`@henira/ui-shell` 外壳域包（三栏布局框架/右栏 tab 框架）。`@henira/plugin-web-ui` 退化为纯装配壳：域代码零残留（module.ts 槽位注册 + 编译期出口汇总 + tokens.css 总 @import），编译期出口形状不变（re-export 断链保护），tokens.css 47 条样式源全部包源化（逐位 `@import` 级联位置保序）；域包间以 npm workspace 静态依赖表达装配（依赖单向无环——diff/meta/toolGlyph/subagent-shared 经底座共享断 conversation↔approval 与 composer→conversation 实现环，`scripts/check-deps.mjs` UI 域包子规则机器锁）。dev 直连热更（vite alias）与发布链（exports `./styles/*` + copy-web-tokens 同形）随包接线；`pnpm gate` 九闸合一收尾闸同批落地。

### Patch Changes

- Updated dependencies [5072db5]
- Updated dependencies [37f9e68]
  - @henira/protocol@0.4.0
  - @henira/sdk@0.4.0
  - @henira/plugin-web-ui@0.4.0
  - @henira/ui-foundation@0.4.0

## 0.3.0

### Patch Changes

- @henira/protocol@0.3.0
- @henira/sdk@0.3.0
- @henira/plugin-web-ui@0.3.0

## 0.2.0

### Minor Changes

- 3c01099: 任务清单（D-099 / docs/20-architecture/todo.md）：新增 `@henira/plugin-todo` 与 `todo_write` 工具——全量重写语义，变更落会话账本 `todo/write` 事件（`ignorable: true`，session 包注册为基础事件），跨回合持久、回合打断不自动收口；模型可见机制 = 新回合重注入权威态 + 催更 cadence（`loop/pre-step` 缝，不落账本，间隔 `plugins."plugin-todo".options.reminderStepInterval` 可配，缺省 24 步）。UI：`tool.call.view.todo_write` 清单卡 + `composer.dock` 任务进度条（胶囊 + 向上弹面板，状态图标走 Phosphor 圆盘族）。出厂清单追加 plugin-todo（官方件 19 → 20）。
- v0.2.0：七个官方插件首次上架 npm——长时目标 goal（自动续跑/终局判定/预算熔断）、子智能体 subagent + subagent-tools、读者四件 skills / hooks / commands（mcp 已随 0.1.0 发布），连同任务清单 todo。fixed 全仓一号随组升版；一并带出 2026-12-18 复审修复批（hooks UPS/Stop 护栏、goal 轮收 chip 六修终款、引擎坏包不砖化等）与队列/权限/压缩各批已合流内容。

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/protocol@0.2.0
  - @henira/plugin-web-ui@0.2.0
  - @henira/sdk@0.2.0

## 0.1.0

### Patch Changes

- @henira/protocol@0.1.0
- @henira/sdk@0.1.0
- @henira/plugin-web-ui@0.1.0
