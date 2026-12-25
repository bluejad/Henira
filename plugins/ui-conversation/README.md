# @henira/ui-conversation

对话域界面包（拆包批 4，全对齐 dsh 包粒度路线第四批；dsh ui-conversation + ui-tool 双域同构）：对话面板、per-tool 富卡全家、工具行与图标、右栏预览体与后缀缝、子代理卡与面板。

## 职责

- **对话面板**（conversation/）：时间线（timeline——`@tanstack/react-virtual` 虚拟化 + 分页）、回合块（turn）、行分发（rows——user 气泡 / assistant / 工具行 / 压缩行 / 错误行）、思考视图（reasoning——展开跟底）、折叠组（turn-items/turn-units 纯函数：类别白名单+连续段成组，ZCode 同构）、空态、消息操作栏（actions——复制/分支）、`/token` 染色（气泡与输入面同函数，经 ui-composer slash-tokens）；
- **per-tool 富卡**（tool-cards/，E5/D-057）：terminal/read/write/edit/glob/grep/mcp/ask-user/web-fetch/web-search/goal/todo/subagent-control 十六文件按卡分文件；官方自己走 keyed 注册（`tool.call.view.<工具名>`，module.ts 表），插件 replaceSlot 顶替、卸载回落；diff 渲染原语住 foundation（批 2 下沉），卡级件（EditCard/EditPreviewBody）在本包；
- **工具行与图标**（tool-icons）：toolGlyph（foundation）/categoryGlyph（本包——依赖 turn-items 的 WorkCategory）；
- **右栏预览**（preview/preview-slot，D-076/R190）：预览体（workspace 读 / 附件直链桥经 ui-attachment 判定单源）+ 后缀缝（`sidebar.right.preview.<后缀>` keyed + 通配兜底）；
- **子代理**（subagent/subagent-dispatch）：派发卡（折面描述/工种/箭头，展开调用结果+任务内容）、面板行（十四修行形）、子会话视图（续聊复用 ui-composer 输入面）；共享件（状态盘/开子会话）住 foundation（批 3 下沉）。

## 消费面与依赖纪律

- 消费者：`plugin-web-ui`（装配壳注册 + 编译期出口）；本包依赖 `@henira/ui-foundation` + protocol + `@henira/ui-composer`（formatTokens/tokenSpans/命令面/输入面）+ `@henira/ui-attachment`（附件判定/画廊）——依赖单向，无反向边（`scripts/check-deps.mjs` UI 域包子规则机器锁）。

## 出口形状

- `@henira/ui-conversation` → `dist/index.js`（面板 + 卡全家 + 预览 + 类型）；
- `@henira/ui-conversation/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`，级联位置保序）。

## 文件 ↔ 职责

| 文件                                  | 职责                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `src/conversation/`                   | 面板 15 文件（index/timeline/turn/rows/reasoning/actions/…）                                  |
| `src/tool-cards/`                     | per-tool 卡 16 文件 + index 出口 + diff 卡级 shim                                             |
| `src/tool-icons.tsx`                  | categoryGlyph + toolGlyph re-export                                                           |
| `src/preview.tsx` / `preview-slot.ts` | 预览体 / 后缀缝解析（R190 keyed+通配）                                                        |
| `src/styles/`                         | 对话域十件样式（shell/motion/markdown/actions/rows/todo-card/turn/compaction/empty/subagent） |
| `*.test.ts(x)`                        | turn-items/turn-units/token 形状/preview-slot/tool-cards 行为专项                             |

## 测试

- 包内随文件搬入：`turn-items.test.ts` / `turn-units.test.ts` / `preview-slot.test.ts` / `tool-cards.test.tsx`（per-tool 卡行为）；
- 跨域组合留 web-ui parts.test：长会话渲染/生命感/行级挂载点/预览缝/附件面等（渲染 Conversation/PreviewBody 的组合用例）。
