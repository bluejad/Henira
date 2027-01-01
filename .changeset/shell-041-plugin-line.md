---
---

"@henira/cli": patch
"@henira/server": patch
"@henira/sdk": patch
"@henira/web": patch
"@henira/kernel": patch
"@henira/protocol": patch
"@henira/config-loader": patch
"@henira/plugin-session": patch
"@henira/plugin-tools": patch
"@henira/plugin-llm": patch
"@henira/plugin-approval": patch
"@henira/plugin-loop": patch
"@henira/plugin-manager": patch
"@henira/plugin-web-ui": patch
"@henira/ui-foundation": patch
"@henira/ui-settings": patch
"@henira/ui-shell": patch
"@henira/ui-sidebar": patch
"@henira/ui-composer": patch
"@henira/ui-conversation": patch
"@henira/ui-approval": patch
"@henira/ui-attachment": patch
---

插件线整批落地面（零契约破坏，按版本纪律走 patch，engines.henira 保持 ^0.4）：官方件 npm 第二来源（可卸可装回）、设置-插件页三组分组与单件更新流、放行卡（D-111：引擎/钩子/MCP 三闸合一）、全量替换总机退役（D-109）、engines.henira 装前版本门（incompatible-version 拒装，engineWaiver 豁免）；插件清单轮询退役改服务端信号驱动（`plugins.changed` 全局 SSE 帧 + 盘上哨兵兜底，浏览器空闲零请求）。
