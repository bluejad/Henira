# @henira/plugin-manager

插件管理件（M7，D-105 决定 2；D-111 放行卡；D-112 批 1 npm 来源）：会话内受控管理工具面——`plugin_manager` 工具（动作面 = `list` / `install` / `confirm` / `enable` / `disable` / `remove` / `restore-defaults`）。占无名槽（不提供服务），`inject ["tools", "pluginAdmin"]`——**能力全部住宿主 `pluginAdmin` 缝**（server registry / sdk runtime 同一实现伺候 REST 与工具两调用方，user-actions 方法论「一操作两调用者」）；本件只做工具形状与输出（D-049 工具件形状，fs-tools 同款纯适配器）。

- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) protocol 段 pluginAdmin 小节
- 设计文档：[plugins.md](../../docs/20-architecture/plugins.md) §5–§6 / [D-105](../../docs/10-decisions.md)
- 参照：[dsh] boot/plugin-manager（一脑多脸组织 / 逐次审批 / application+nextStep 静态码表）——组织形状学它，pnpm/registry 机器不跟（D-105 决定 5）

## 装配与自保护

- 官方 preset 条目（`plugin-manager`，内圈第六件）：不给关、不可卸载（`OFFICIAL_PLUGIN_IDS` = `INNER_PRESET_IDS`，D-112 起单源住 config-loader；D-105「管理件不可被自己停用/卸载」）；壳核心 15 个 id（内圈 6 + 界面件 9）安装口保留字拒装（`CORE_RESERVED_IDS`；外圈官方 id 不保留——同 id 换装）。
- 子 harness 不装配（`#baseDefinitions` child 排除——子代理不管理插件，§14 结构锁同款）。

## 权限与输出

- 非只读工具（未标 `isConcurrencySafe`）：`enable` / `disable` / `remove` 逐次审批（dsh 同形）；`install` / `confirm` / `restore-defaults` 经 `approval/request` 缝监听器免薄审批——真门 = 工具内对话放行卡（D-111 §5.1：install 成功后 releasePreview 非空自动弹卡、confirm 为 awaiting 包主动弹卡；模型无权静默放行；纯内容包零卡）。
- 输出有界：行数（100）/ 告警（10 条）封顶，超限给截断注记；回执形状
  （`application` + `nextStep` 静态码表八键 / failed 带 `failureCode`）住 protocol
  （`PluginChangeReceipt` / `PluginAdminRow` 投影选集）。

## 文件 ↔ 设计

| 文件       | 职责                                         | 设计出处            |
| ---------- | -------------------------------------------- | ------------------- |
| index.ts   | 装配：inject pluginAdmin + tools，注册工具面 | D-105 决定 2        |
| tool.ts    | `plugin_manager` 工具定义 + 快照渲染（有界） | D-105 决定 3        |
| tools/*.md | 工具说明（权限类 / 参数 / 输出样例）         | interfaces 工具词表 |

## 测试 ↔ 判据

判据 ↔ 测试只列覆盖点、不写死例数（AGENTS.md 立规）：

- 装配：`plugin_manager` 注册在册且非只读（判定链不自动放行）；`list` 经 pluginAdmin 缝回
  快照（行形状 / 告警段 / 有界截断）；未知动作 schema enum 先拦 + 直调守卫兜底（拒执行不抛穿）。
- 自保护（server 侧）：`plugin-manager` 快照在列 source official；启停 / 卸载两拒；
  同 id 目录影子包拒装（failed + 告警上快照）。
