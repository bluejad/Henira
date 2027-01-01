---
"@henira/sdk": patch
"@henira/plugin-hooks": patch
"@henira/plugin-loop": patch
"@henira/protocol": patch
---

SDK 回合边界重挂机补齐 + hooks 附加上下文注入预算双帽（M7 ⑦ 两缝销账）。

**SDK 重挂机**（server 同构 port）：SDK 嵌入运行时此前无重挂机——装/停用/卸载/放行插件只在**新开会话**生效，与 server 宿主行为不一致。本批补齐：`buildRuntimeHarness` 初挂/重挂共用一份构建（D-048 回落循环随行）、回合生命周期 onAppend 触发（turn/start 置位、turn/end 兑现）、三闸（无在飞回合 / 队列空冲完再挂 / 不重入）、拆后建（dispose 释放 session.lock）；管理动作四路挂旗同构（带 hooks/mcp 槽的安装 / 启停 / 卸载 / 放行卡批准）。安装回执键从 `appliedContentRestart` 等三个 `*Restart` 键改回无后缀键——「回合边界重建」句自此对两宿主同真；`*Restart` 三键保留不删（协议形状零破坏），不再有生产写入方。

**注入预算双帽**：钩子附加上下文此前零上限直进模型上下文，一条坏钩子可毒爆回合。单条 10K 截断（hooks merge 层，超帽尾注 `…[truncated]`）+ 回合合计 24K 截断（loop 进站注入点，超帽尾注 `…[hook context budget exceeded]`）——参照 CC 单条 10K / ZCode 回合 24K 同值；gate 是开放 waterfall，非 hooks 来源的灌值也在 loop 帽内。

零契约破坏——Patch（版本纪律：minor 只给真破坏）。
