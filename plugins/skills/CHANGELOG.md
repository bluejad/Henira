# @henira/plugin-skills

## 0.4.0

### Patch Changes

- D-111 定向审查批补挂（87cd723 两包漏账）：plugin-session = 回合闸孤儿答复放行（账内挂起 asked 在案的 decided/settled 落账）+ 配对收紧（decided↔approvals、settled↔questions 各归其位，跨表 requestId 拒收）；plugin-skills = henira-doc 四处旧世界指引改真话（「去 Settings > Plugins 一键确认」→ 对话放行卡入口——设置页确认钮已退役；checklist 两处 + workflow + engine-swap 模板 README）。
- Updated dependencies [5072db5]
  - @henira/protocol@0.4.0

## 0.3.0

### Patch Changes

- @henira/protocol@0.3.0

## 0.2.0

### Minor Changes

- v0.2.0：七个官方插件首次上架 npm——长时目标 goal（自动续跑/终局判定/预算熔断）、子智能体 subagent + subagent-tools、读者四件 skills / hooks / commands（mcp 已随 0.1.0 发布），连同任务清单 todo。fixed 全仓一号随组升版；一并带出 2026-12-18 复审修复批（hooks UPS/Stop 护栏、goal 轮收 chip 六修终款、引擎坏包不砖化等）与队列/权限/压缩各批已合流内容。

### Patch Changes

- Updated dependencies [3c01099]
- Updated dependencies
  - @henira/protocol@0.2.0
