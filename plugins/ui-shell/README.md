# @henira/ui-shell

外壳域界面包（拆包批 5，全对齐 dsh 包粒度路线第五批之三）：三栏布局框架与右栏 tab 框架。

## 职责

- `layout-frame.tsx`（layout 槽官方默认件，D-062/D-083/D-084）：列宽/拖宽/持久化 + 中列 header + 滚动条槽探针（`--henira-scroll-gutter` 实测）+ R201 三栏卡片类名 + 设置弹窗挂点（shell→settings）+ R194 左栏 footer/收起 + 右栏收起去窄轨；
- `right-panel.tsx`（sidebar.right 槽官方默认件，D-062/R188/R194）：tab 条 + ＋/下拉 + 关闭/收起/最大化；预览 tab 与插件 tab 并存；最大化几何归一（R196）。

## 消费面与依赖纪律

消费者：`plugin-web-ui`（装配壳注册 layout / sidebar.right 槽）；依赖 foundation + protocol + ui-conversation（预览体/子代理视图——shell→conversation DAG 边）+ ui-settings（设置弹窗——shell→settings DAG 边）。

## 出口形状

- `@henira/ui-shell` → `dist/index.js`（LayoutFrame + RightPanel）；
- `@henira/ui-shell/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`；header/pane-card/right-panel/settings-shell/new-session 五件）。

## 测试

官方框架件/右栏 tab 域内行为测试随包（自 web-ui parts.test 搬入）；宿主零界面 JSX 载体的跨域组合留 web-ui。
