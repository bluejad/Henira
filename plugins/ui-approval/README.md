# @henira/ui-approval

审批域界面包（拆包批 2，全对齐 dsh 包粒度路线第二批之二）：审批卡外壳/通用卡/队首 keyed 路由、per-tool 预览体、settled 痕迹行。

## 职责

- `approval-card.tsx`：`ApprovalCardShell`（外壳——第三方 keyed 顶替件复用同一 chrome）+ `ApprovalCard`（通用卡：D-087 选项按工具族给精度、拒绝说明独立行）+ `ApprovalQueueCard`（队首单卡路由：`approval.view.<工具名>` keyed 缝、SlotBoundary 崩溃回落官方卡）+ `ApprovalSettledRow`（对话流内 settled 痕迹行：中文决策词 + 参数摘要 + 可展开全文）。键盘模型 D-088/D-089（选中态 + 焦点跟随 + Tab 围栏 + 座位内全局键 + 模块级互斥）；点击即退场（R171 乐观摘卡，settle 失败回滚、404 视为已解决）；
- `approval-preview.tsx`：per-tool 预览体（E6/D-046 挂起自足可渲染）——edit diff / write 全文 / shell 全命令 / search 摘要 / 通用 JSON 回落；校验纪律「宁缺毋滥」，args 超限丢弃经 callId 回查（R202/D-085）；
- `styles/30-approval.css`：审批卡样式。

## 消费面与依赖纪律

- 消费者：`plugin-web-ui`（装配壳注册 keyed 缝）、ui-composer（composer.takeover 接管条目）；本包只依赖 `@henira/ui-foundation`（diff 机器/meta 窄化/toolGlyph/等待审批动词经底座共享——拆包批 2 下沉件断 conversation↔approval 实现环，依赖单向由 `scripts/check-deps.mjs` UI 域包子规则机器锁）；
- 「等待审批」动词的 pending callId 集合 = `PendingApprovalCallIds` context（foundation 出口），Provider 由 conversation 面下发。

## 出口形状

- `@henira/ui-approval` → `dist/index.js`（卡件 + 预览体 + 类型）；
- `@henira/ui-approval/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`，级联位置保序）。

## 文件 ↔ 职责

| 文件                         | 职责                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `src/approval-card.tsx`      | 外壳/通用卡/队首路由/settled 痕迹行（D-087/D-088/D-089/R171/R175/R202）      |
| `src/approval-preview.tsx`   | per-tool 预览体（E6；edit/write/shell/search/JSON 回落）                     |
| `src/styles/30-approval.css` | 审批卡样式                                                                   |
| `src/approval-card.test.tsx` | 卡交互专项（键盘/选项/乐观摘卡/keyed 路由；composer dock 集成测试留 web-ui） |

## 判据 ↔ 测试

| 判据                                                                | 测试                               |
| ------------------------------------------------------------------- | ---------------------------------- |
| 选项按工具族精度（bash 命令/write 路径/其余工具级，R198/D-087）     | `approval-card.test.tsx`           |
| 键盘模型（选中/焦点跟随/Tab 围栏/数字键/座位内全局键，D-088/D-089） | `approval-card.test.tsx`           |
| 点击即退场 + 失败回滚（R171）/ 404 不回滚（R175）                   | dock 集成测试留 web-ui（跨域组合） |
| keyed 顶替件路由与崩溃回落（E6/D-057）                              | `approval-card.test.tsx`           |
| per-tool 预览体 + args 回查（E6/R202）                              | `approval-card.test.tsx`           |
