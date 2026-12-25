// 侧栏域界面包出口（拆包批 5，对齐 dsh ui-sidebar 包粒度）：会话列表（sidebar 槽官方
// 默认件——分组/行/时间/右键菜单/删除确认）与目录弹窗。消费面 = plugin-web-ui 装配壳；
// 依赖单向：foundation + protocol（零兄弟域依赖）。

export { DirectoryDialog } from "./directory-dialog.js";
export { SessionList } from "./session-list.js";
