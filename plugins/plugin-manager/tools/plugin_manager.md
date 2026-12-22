# plugin_manager

- 归属：`@henira/plugin-manager`（能力在宿主 pluginAdmin 缝，M7 / D-105）
- 权限类：**非只读**——每个动作（含 `list`）逐次审批（dsh 同形：只在结果决定下一步时才调用）

## 用途

检视已装插件：id、版本、来源（official=出厂清单 / managed=目录包）、生命周期状态
（loaded / disabled / failed / awaiting-confirm）与装配告警。插件管理与安装动作的会话内
入口随 M7 批次逐步扩入本工具（安装口两消费者之一；另一消费者 = 设置页「添加插件」）。

## 参数

| 参数     | 类型   | 必填 | 说明                   |
| -------- | ------ | ---- | ---------------------- |
| `action` | string | ✓    | 管理动作；v1 仅 `list` |

## 输出样例

```
3 plugin(s):
- plugin-session@0.2.0 [official] loaded
- commit-helper@1.0.0 [managed] loaded — Draft commit messages
- bad-pack@0.9.0 [managed] failed（name "bad-pack2" 与目录名不一致——跳过该版本） [disabled]
warnings (1):
- bad-pack: name "bad-pack2" 与目录名不一致——跳过该版本
```

输出有界：行数（100）与告警（10 条）封顶，超限给截断注记不倾全量。
