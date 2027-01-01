# @henira/cli

## 0.4.1

### Patch Changes

- Updated dependencies [ff97c42]
  - @henira/protocol@0.4.1
  - @henira/server@0.4.1
  - @henira/sdk@0.4.1
  - @henira/config-loader@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [5072db5]
  - @henira/protocol@0.4.0
  - @henira/config-loader@0.4.0
  - @henira/server@0.4.0
  - @henira/sdk@0.4.0

## 0.3.0

### Minor Changes

- 插件工作流整波（M7 + M8 + 设置-插件页重设计 + henira-doc）：

  - **M7 AI 创建插件工作流**：新官方件 `@henira/plugin-manager`（会话内安装/启停/换版/卸载工具面）+ 服务端安装口（设置页「添加插件」与会话内工具同源）、包清单 npm 工程化、运行中会话回合边界重挂（装了就生效）、hooks 指纹确认闸与 MCP 确认闸（fail-closed，确认前不馈送/不连接）。
  - **M8 行级覆盖**：`"henira".patches` 声明盖官方工具/服务槽——装配前争盖裁决、双挂起验证矩阵、官方实现无痕回落；管理面「被覆盖」徽章与回执 overrides 清单。
  - **设置-插件页重设计**：行语法（标题+描述+点开详情）、按包目录二级下转、词表外声明段（`"henira".sections` 纯展示）、界面件/技能/命令/钩子/MCP 清单三层接线。
  - **henira-doc 产品知识技能包**（取代 plugin-creator）：答产品事实 + 创建插件四合一入口，17 挂载点词表、交付工作流、包格式与自检清单、三类可跑模板，词表镜像 vitest 对账闸。
  - 修复：invalid 工具调用照发事件（不再静默吞掉导致回合无痕收尾）。

  **迁移（0.2.x → 0.3.0）**：① 插件清单从 `plugin.json` 换成 `package.json`（`name`/`version`/`description` + 顶层 `engines.henira` + `"henira"` 键；旧 plugin.json 包需手工搬一次，官方保留字与内圈保护不变）。② 兼容门按 major.minor 前缀判——宿主升 0.3.0 后，已装包 `engines.henira` 需写 `"^0.3"`（旧 "^0.2" 会报「引擎版本不兼容」）。③`plugin-creator` 技能更名为 `henira-doc`（加载入口与任务表同步更名）。

### Patch Changes

- @henira/config-loader@0.3.0
- @henira/protocol@0.3.0
- @henira/sdk@0.3.0
- @henira/server@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/protocol@0.2.0
  - @henira/config-loader@0.2.0
  - @henira/sdk@0.2.0
  - @henira/server@0.2.0

## 0.1.0

### Minor Changes

- v0.1.0 首发：内核 / protocol / 双形态 SDK / HTTP+SSE 宿主 / cli / web 界面 + 19 个官方插件包。全仓固定同一版本线（fixed `@henira/*`），官方插件 `engines` 写 `^0.1`。

### Patch Changes

- @henira/config-loader@0.1.0
- @henira/protocol@0.1.0
- @henira/sdk@0.1.0
- @henira/server@0.1.0
