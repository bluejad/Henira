# plugin_manager

- 归属：`@henira/plugin-manager`（能力在宿主 pluginAdmin 缝，M7 / D-105）
- 权限类：**非只读**——每个动作（含 `list`）逐次审批（dsh 同形：只在结果决定下一步时才调用）

## 用途

插件管理动作的会话内入口：列快照 / 装本地目录包 / 启停 / 卸载 / 版本钉。回执 =
`application`（applied / awaiting-confirm / already-installed / failed）+ `nextStep`
静态码表——照它走下一步，不看日志猜。内圈官方件（含本管理件自身）拒动：回执
`[protected]`。

## 铁律

模型只写自己 workspace；安装由本工具搬运（拷贝进 `~/.henira/plugins/<id>/<版本>/`，
非 link）。直接手写 Henira 家目录 = 每次落盘单独审批，别那么干。管理工具不在场时
（停用 / 嵌入形态）：把包目录收尾好，引导用户走设置页「添加插件」。

## 参数

| 参数      | 类型   | 必填        | 说明                                                                 |
| --------- | ------ | ----------- | -------------------------------------------------------------------- |
| `action`  | string | ✓           | `list` / `install` / `enable` / `disable` / `remove` / `set_version` |
| `source`  | string | install     | 包目录绝对路径（包根 = 放 package.json 的那层）                      |
| `id`      | string | 启停/卸/钉  | 插件 id                                                              |
| `version` | string | set_version | 要钉的版本（必须已在盘上）                                           |

## 输出样例

list：

```
3 plugin(s):
- plugin-session@0.2.0 [official] loaded
- commit-helper@1.0.0 [managed] loaded — Draft commit messages
- bad-pack@0.9.0 [managed] failed（package.json 缺失或损坏——跳过该版本） [disabled]
warnings (1):
- bad-pack: package.json 缺失或损坏——跳过该版本
```

install（内容包）：

```
install greeter@1.0.0 → applied
next: Pack installed. Its skills/commands are usable in this session right away; new sessions pick it up automatically.
```

install（引擎件）：

```
install prober@1.0.0 → awaiting-confirm
next: Engine code needs one-time confirmation: open Settings > Plugins, review this pack, and confirm to load it (takes effect at the next turn boundary).
```

失败：

```
install plugin-goal@1.0.0 → failed
reason: [official-collision] "plugin-goal" collides with an official plugin id — official ids are reserved; pick another id for the pack.
```

输出有界：行数（100）与告警（10 条）封顶，超限给截断注记不倾全量。
