// 设置域界面包出口（拆包批 5，对齐 dsh ui-settings 包粒度）：设置弹窗外壳（左菜单右
// 内容，D-080 起五页）与各页。消费面 = plugin-web-ui 装配壳 + ui-shell（layout-frame
// 挂 SettingsModal）；依赖单向：foundation + protocol + ui-composer（权限规则行/模型席）。
// SettingsModal 真身住 ./settings/index.tsx（R177 拆分；settings-modal.tsx 为既有出口
// 形状的 shim，随包走）。

export { AppearancePage } from "./settings/appearance.js";
export { LocalePage } from "./settings/locale.js";
export { ModelsPage } from "./settings/models.js";
export { PermissionPage } from "./settings/permission.js";
export { PluginsPage } from "./settings/plugins.js";
export { SettingsModal } from "./settings-modal.js";
