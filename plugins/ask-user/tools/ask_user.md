# ask_user

- 归属：`@henira/plugin-ask-user`（R184 / D-074；工具槽 `tools` + 交互槽 `interaction` + 会话审计 `session`；实现：`src/index.ts:42-92` schema、`:104-189` 运行时校验、`:275-312` 结算）
- 权限类：**只读 / 并发安全**（`isConcurrencySafe: true`）——默认放行层直接过、不弹审批卡（否则会先弹审批再提问）；deny 规则仍先于默认层生效

## 用途

执行中把问题抛给用户，**答案即工具结果**。与审批分离：审批是「放行/拒绝」，提问是「要信息」。需要用户偏好、取舍或补充信息才能继续时用它。

一次最多 4 题；客户端**始终**提供自定义输入，不要在 `options` 里自造 Other 选项。纯自由文本题直接省略 `options`。

## 参数

| 参数                                | 类型    | 必填 | 说明                            |
| ----------------------------------- | ------- | ---- | ------------------------------- |
| `questions`                         | array   | ✓    | 1–4 个问题对象                  |
| `questions[].id`                    | string  | ✓    | 题 id，题间唯一                 |
| `questions[].question`              | string  | ✓    | 问题文本（建议以问号结尾）      |
| `questions[].header`                | string  |      | 短标题，≤12 字符（按码点计）    |
| `questions[].options`               | array   |      | 2–4 个选项；省略 = 纯自由文本题 |
| `questions[].options[].label`       | string  | ✓    | 选项文案，题内唯一              |
| `questions[].options[].description` | string  |      | 选项说明                        |
| `questions[].multiSelect`           | boolean |      | 多选                            |

整层 `additionalProperties: false`（未知字段直接拒绝）。

## 输出样例

正常作答（`__meta = { kind: "ask_user", questions, answers }`）：

```
The user answered your questions:
- 排序偏好？ -> 按修改时间, 自定义：先看目录
- 是否清空缓存？ -> (skipped)
```

用户取消 / 回合中止 / 交互服务缺席（`isError: true`，`__meta.cancelled = true`）：

```
The user cancelled the question request. Continue with your best judgment or ask again later.
```

## 截断行为

- `header` 上限 12 码点——**超限整次调用报错**（不静默截断）；
- 自定义答案上限 2000 码点，超限静默截断；空自定义丢弃；
- 无墙钟超时、无自动收口：回合中止或交互服务缺席时才按取消结算；
- 答案归一化：未知题 id 忽略；缺失答案 = `(skipped)`；`selected` 过滤为已声明 label；自由文本题接受任意字符串。

## 错误情形（isError，恒英文）

| 情形               | 文案要点                                                                                                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 参数不是对象       | `ask_user: arguments must be an object`                                                                                                                                 |
| 题数不合法         | `ask_user: questions must contain 1-4 items`                                                                                                                            |
| 题对象 / id / 题干 | `each question must be an object` / `question id must be a non-empty string` / `duplicate question id "<id>"` / `question "<id>" is missing its text`                   |
| header 不合法      | `question "<id>" header must be a non-empty string` / `header exceeds 12 characters`                                                                                    |
| multiSelect 不合法 | `question "<id>" multiSelect must be a boolean`                                                                                                                         |
| options 不合法     | `options must contain 2-4 items` / `option must be an object` / `option label must be non-empty` / `duplicate option "<label>"` / `option description must be a string` |
| 无开回合           | `ask_user: no open turn accepts a question record`（拒绝且不写账本）                                                                                                    |
| 取消/中止          | 用户取消、`signal.aborted`、交互服务缺席或异常 → `cancelled` 结果（isError，回合继续）                                                                                  |

## 语义钉子

- 审计对：`question/asked` 与 `question/settled` 成对落账；重启修复把悬挂请求收口为 `settled{invalidated}`；
- 与审批分离：不弹审批卡（并发安全默认放行）；deny 规则仍可拦；
- 三条取消路径（用户取消 / 回合中止 / 交互服务缺席或异常）统一返回 isError 的 cancelled 结果，绝不挂死回合；
- 提问事件落账前必须有开回合（`turn/start` 或 `step/start`），否则拒绝且不写账本。
