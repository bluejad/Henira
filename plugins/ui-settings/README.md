# @henira/ui-settings

设置域界面包（拆包批 5，全对齐 dsh 包粒度路线第五批之二）：设置弹窗外壳与五页。

## 职责

- `settings-modal.tsx` → 真身 `settings/index.tsx`（R177 拆分 shim 保持出口形状）：左菜单右内容弹窗（D-080 起五页：外观/语言/权限/模型管理/插件）、深链切页（R199）；
- 外观页（主题/文件预览/图片预览开启方式）、语言页、权限页（D-080/D-082：新会话默认档 + 项目选择器 + 项目/全局规则逐条管理——权限规则行经 ui-composer 共享）、模型管理页（models/ 六文件：列表/自定义/连接/选择器，D-064 MCP 详情随插件页）、插件页（批 C 管理面：两级下转/行语法/词表外声明段/数据区）。

## 消费面与依赖纪律

消费者：`plugin-web-ui`（装配壳编译期出口）+ ui-shell（layout-frame 挂 SettingsModal——shell→settings 边，DAG 在案）；依赖 foundation + protocol + ui-composer。

## 出口形状

- `@henira/ui-settings` → `dist/index.js`（SettingsModal + 五页组件）；
- `@henira/ui-settings/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`；含插件页样式 14-plugins.css）。

## 测试

设置弹窗/插件页域内行为测试随包（自 web-ui parts.test 搬入）；跨域组合（权限 chip 深链等）留 web-ui。
