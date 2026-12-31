# plugin_manager

- 归属：`@henira/plugin-manager`（能力在宿主 pluginAdmin 缝，M7 / D-105；D-111 放行卡；D-112 批 1 npm 来源）
- 权限类：**非只读**——`enable` / `disable` / `remove` 逐次审批（未标 isConcurrencySafe，dsh 同形：只在结果决定下一步时才调用）；`install` / `confirm` / `restore-defaults` 经 `approval/request` 缝监听器免薄审批——真门 = 工具内**对话放行卡**（D-111 §5.1：install 成功后 `releasePreview` 非空自动弹卡；`confirm` 为 awaiting 包主动弹卡；模型无权静默放行；纯内容包 / 已全放行零卡）

## 用途

插件管理动作的会话内入口：列快照 / 装包（npm 包名或本地目录）/ 确认（为待放行包重弹放行卡）/ 启停 / 卸载 / 恢复默认（外圈 21 件装缺件）。回执 =
`application`（applied / awaiting-confirm / already-installed / failed）+ `nextStep`
静态码表（protocol `PLUGIN_NEXT_STEP` 八键，含 SDK 真话变体 `*Restart`）——照它走下一步，不看日志猜。失败 reason 带类因码（与 `failureCode` 同文，如 `[official-collision]` / `[version-conflict]` / `[incompatible-version]`）；内圈官方件（含本管理件自身）拒动：回执
`[protected]`。

## 铁律

模型只写自己 workspace；安装由本工具搬运（拷贝进 `~/.henira/plugins/<id>/`——一盘一份
flat，同版本内容不可变，换版 = 装同 id 新版本、先验新后卸旧，非 link）。直接手写 Henira 家目录 = 每次落盘单独审批，别那么干。管理工具不在场时
（停用 / 嵌入形态）：把包目录收尾好，引导用户走设置页「添加插件」。

## 参数

| 参数      | 类型   | 必填                  | 说明                                                                                  |
| --------- | ------ | --------------------- | ------------------------------------------------------------------------------------- |
| `action`  | string | ✓                     | `list` / `install` / `confirm` / `enable` / `disable` / `remove` / `restore-defaults` |
| `name`    | string | install（npm 路）     | npm 包名（`@henira/<id>` 或普通第三方名；与 `source` 恰一）                           |
| `source`  | string | install（本地路）     | 包目录绝对路径（包根 = 放 package.json 的那层；与 `name` 恰一）                       |
| `version` | string | 否                    | npm 路要装的精确版本（缺省 latest）                                                   |
| `id`      | string | confirm / 启停 / 卸载 | 插件 id                                                                               |

## 输出样例

list：

```
3 plugin(s):
- plugin-session@0.4.0 [official] loaded
- commit-helper@1.0.0 [managed] loaded — Draft commit messages
- bad-pack@0.9.0 [managed] failed（package.json 缺失或损坏——跳过该版本） [disabled]
warnings (1):
- bad-pack: package.json 缺失或损坏——跳过该版本
```

install（内容包）：

```
install greeter@1.0.0 → applied
next: Pack installed. Its skills/commands are usable in this session right away; hooks and MCP declarations go live in running sessions at the next turn boundary once the user approves the release card; new sessions pick everything up automatically.
```

install（引擎件，放行卡批准）：

```
install prober@1.0.0 → applied
next: Change applied. Running sessions rebuild their plugin assembly at the next turn boundary; new sessions pick it up automatically.
```

install（引擎件，放行卡被拒 / 取消）：

```
install prober@1.0.0 → awaiting-confirm
next: The user has not approved this pack's code, so it stays unloaded. Tell them they can ask you to enable it later (calling this action again raises the release card) or install the pack again.
```

restore-defaults：

```
restore-defaults → installed 2, skipped 19 (already on disk), failed 0
installed: plugin-shell, plugin-fs
```

失败：

```
install plugin-session@1.0.0 → failed
reason: [official-collision] "plugin-session" collides with an official plugin id — official ids are reserved; pick another id for the pack.
```

输出有界：行数（100）与告警（10 条）封顶，超限给截断注记不倾全量。
