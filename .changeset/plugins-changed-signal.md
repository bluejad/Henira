---

"@henira/protocol": patch
"@henira/server": patch
"@henira/sdk": patch
"@henira/web": patch
"@henira/ui-foundation": patch
"@henira/ui-settings": patch
---

插件清单从 2s 轮询改为服务端信号驱动：协议新增 `plugins.changed` 全局 SSE 帧（装 / 卸 / 启停 / 换版 / 选项写入 / 放行成功处发，失败路不发，与 `sessions.changed` 同纪律；server 与 SDK runtime 两宿主同形）；盘上直写（往 `plugins/` 丢包 / 手改 settings.json）由服务端盘上哨兵兜底（有订阅者时本地 stat，采样面 = 清单读面同判据，变了发同一帧）；设置-插件页清单与宿主第三方 UI 件重同步改为「装载一次 + 信号驱动重载」（去抖 250ms + 单飞 + 失败保旧不自动重试），web 源清单改为进页一次 + 本页每次写入后定点重拉；三处浏览器 `setInterval` 退役，浏览器空闲时对插件清单零请求。审查批补两处洞：断线重连时宿主向本地订阅者补发一帧全局信号（volatile 帧断线期间发的永久不补，此前设置页开着断一次线就停在旧清单直到下次变化）；SDK runtime 的插件管理动作此前不发该帧。
