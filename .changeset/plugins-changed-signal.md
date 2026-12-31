---

"@henira/protocol": patch
"@henira/server": patch
"@henira/web": patch
"@henira/ui-foundation": patch
"@henira/ui-settings": patch
---

插件清单从 2s 轮询改为服务端信号驱动：协议新增 `plugins.changed` 全局 SSE 帧（装 / 卸 / 启停 / 换版 / 选项写入 / 放行成功处发，失败路不发，与 `sessions.changed` 同纪律）；盘上直写（往 `plugins/` 丢包 / 手改 settings.json）由服务端盘上哨兵兜底（有订阅者时本地 stat 元数据，变了发同一帧）；设置-插件页清单与宿主第三方 UI 件重同步改为「装载一次 + 信号驱动重载」（去抖 250ms + 单飞 + 失败保旧不自动重试），web 源清单改为进页一次 + 本页填 key 后定点重拉；三处浏览器 `setInterval` 退役，浏览器空闲时对插件清单零请求。
