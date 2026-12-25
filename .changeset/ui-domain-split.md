---

"@henira/ui-foundation": minor
"@henira/ui-attachment": minor
"@henira/ui-approval": minor
"@henira/ui-composer": minor
"@henira/ui-conversation": minor
"@henira/plugin-web-ui": minor
"@henira/web": minor
---

官方界面按域拆包（全对齐 dsh 包粒度路线，批 1–4）：新增 `@henira/ui-foundation` 底座包（批 1——承重缝类型、chain/下拉/弹窗/复制基件、图标收口、行 chrome、locale 字典、样式 token 基座；批 2–3 追加下沉件：diff 纯渲染机器、meta 窄化 helpers、toolGlyph、等待审批动词、subagent-shared）与 `@henira/ui-attachment` 附件域包（输入框附件面/消息图片画廊/全屏图片查看器/预览判定单源）、`@henira/ui-approval` 审批域包（审批卡外壳与 keyed 路由/per-tool 预览体/settled 痕迹行）、`@henira/ui-composer` 输入域包（输入座位六槽/输入面与草稿状态/模型席/权限 chip/命令面/提问卡/排队·任务·目标·子代理 dock）、`@henira/ui-conversation` 对话域包（对话面板——时间线虚拟化/回合/行/思考/折叠组；per-tool 富卡全家 keyed tool.call.view.*；右栏预览体与后缀缝；子代理卡与面板）。`@henira/plugin-web-ui` 域代码迁出、编译期出口形状不变（re-export 断链保护），tokens.css 逐位 `@import` 域包样式（级联位置保序）；域包间以 npm workspace 静态依赖表达装配（依赖单向无环——diff/meta/toolGlyph/subagent-shared 经底座共享断 conversation↔approval 与 composer→conversation 实现环，`scripts/check-deps.mjs` UI 域包子规则机器锁）。dev 直连热更（vite alias）与发布链（exports `./styles/*` + copy-web-tokens 同形）随包接线。
