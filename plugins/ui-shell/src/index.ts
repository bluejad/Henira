// 外壳域界面包出口（拆包批 5，对齐 dsh ui-shell 包粒度）：三栏布局框架（layout 槽官方
// 默认件——列宽/拖宽/持久化 + 中列 header + 滚动条槽探针 + R201 三栏卡片）与右栏 tab
// 框架（sidebar.right 槽官方默认件）。消费面 = plugin-web-ui 装配壳；依赖单向：
// foundation + protocol + ui-conversation（预览体/子代理视图）+ ui-settings（设置弹窗挂点）。

export { LayoutFrame } from "./layout-frame.js";
export { RightPanel } from "./right-panel.js";
