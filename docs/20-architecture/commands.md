# plugin-commands 设计文档（命令读者件）

> **状态：v1.1（2026-12-15 起草；同日独立盲审 P1×6 / P2×8 / P3×8 修订后落码）**。交互定稿经所有者授权自主裁决（2026-12-15：「你来写文档，按照正确来写……写好，自己审查，好了，进行功能开发」），定稿决策立 D-102。
> 结构参照 = [dsh] / [zcode]（公开仓库，行为 + 结构层取证，出处见 §0；本地克隆路径不进文档，D-047）；Claude Code 行为层对照。
> 关联决策：D-025（CommandService 槽，2026-11-12——**文本展开模型既定不翻案**；本批对其接口形状作修订，见 §4 修订声明与 D-102）、D-092（`/compact` 输入框局部落地）、D-041（命令插件挪 M6）、D-102（交互定稿 + kind 扩展 + 形状修订）。

## §0 参照系对照表（本批触碰面 × 各家做法 + 证据出处，D-066）

| 触碰面    | [dsh]（含证据）                                                                                                                                                                                                                                                                                                                                                                                            | [zcode]（含证据）                                                                                                                                                                                                                                                                                                                              | 本仓采认                                                                                                                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 命令模型  | **服务端 handler**：`CommandDescriptor{definitionId,name,description,input{hint,attachments}}`（`packages/interaction/commands/src/types.ts:57-66`）；执行 = 服务端处理器，会话事件 `command/run`/`command/done` Log-only 对、`args` 由 parseCommand 切分（`types.ts:93-118`）；`commands/change` registry 事件 → 客户端软失效重拉（`types.ts:81-91`、`client/ui-commands/src/client/directory.ts:61-64`） | **文本展开**：`commands/<名>.md` frontmatter（description / argument-hint / allowed-tools / model / skills 安全键集）+ `$ARGUMENTS` 占位（`apps/zcode-cli/packages/adapters/src/commands/index.ts:22-33`）；提交时首词识别 `/^\/([^\s]+)(?:\s+([\s\S]*))?$/` → 展开 → **展开文本直接发送**（`bootstrap/src/custom-command-prompt.ts:6,37-46`） | **文本展开**（D-025 既定）：`expand(name, args) → 待发送文本`，宿主直发——命令 = 人发起的提示词模板，与 `commands/<名>.md` 内容包格式同构。差异登记 §8①                                                         |
| 命令种类  | 两 kind：服务端 handler + **客户端贡献**（`client/ui-commands/src/client/contract.ts:61-127`：action = 裸调用跑客户端回调不提交 / popupSelect = 弹面板选择回填提交；decoration 装饰宿主命令裸调用 :120-127）                                                                                                                                                                                               | 单一（全文本展开）；内置保留名 goal/compact/init/compress/plan，自定义命令不可接管（`bootstrap/src/slash-command-surface.ts:8-31`）                                                                                                                                                                                                            | 两 kind：**prompt**（展开直发）/ **action**（客户端动作立即执行不发送）——`/plugin` 需要 action；[dsh] action kind 同构。登记 §8②                                                                               |
| 目录/来源 | 服务端 registry（内置六命令 `builtin.ts:4-11` + 插件贡献），会话级目录缓存：cold/pending/ready/failed 四态、单飞、epoch 守卫、软硬失效、**会话出生 warm**（`directory.ts:19-147`，:95-98）                                                                                                                                                                                                                 | 多根扫描（优先级排序），同名**先到先得** + `custom_command_duplicate_name` 诊断（`adapters/src/commands/index.ts:61-90`）；名字 `[a-z0-9][a-z0-9_:-]{0,63}`、描述 ≤1024、文件 ≤100KB（:22-24）                                                                                                                                                 | v1 两源：**用户级插件包 `commands/` 槽** + **官方 builtin**（`/plugin`）。同名消解 = 包 id 字典序靠前者赢 + 告警、builtin 压制 + 告警（D-032 / skills.md §2 同款）。独立 `~/.henira/commands/` 目录不设（§8④） |
| 输入主张  | 裸回车 = decoration/popup 本地行为，space / 带参回车 = 服务端执行（`contract.ts:113`「argument claim (space / argued enter)」）；input hint + attachments 主张（`types.ts:20-31`）                                                                                                                                                                                                                         | 提交时展开直发；argument-hint 展示                                                                                                                                                                                                                                                                                                             | **菜单选中 = 回填替换整草稿为 `/名 + 空格` 不直发**（CC 同款）；**点发送 = 首词识别 → REST expand → 展开文本直发**（[zcode] 提交语义 + D-092 同一提交终点替换模式）。§3                                        |
| 菜单形态  | `/` 起手弹候选面板（宿主目录 + 客户端贡献合并，同名 fail loud 不遮蔽 `contract.ts:90-95`）；键盘导航                                                                                                                                                                                                                                                                                                       | App `/` 面板按白名单序展示（`slash-command-surface.ts:3-7`）                                                                                                                                                                                                                                                                                   | `/` 起手弹菜单两区：**命令区** + **技能区**（skills.md §7 既定「菜单技能区随本批」；子智能体区不做，登记 §8⑨）；过滤/键盘 §3                                                                                   |
| 命名      | 小写无斜杠；内置中英文别名（`/压缩`=`/compact`，alias 只选第一方 definition，`builtin.ts:32-49`）                                                                                                                                                                                                                                                                                                          | 提交识别 lowercase（`custom-command-prompt.ts:44`）                                                                                                                                                                                                                                                                                            | kebab-case（与 skills 同款）；查表与过滤大小写折叠；v1 无别名/命名空间（§8⑤）                                                                                                                                  |

## §1 命令文件格式

`commands/<名>.md`（单层，kebab-case 文件名 stem 即命令名；**不递归**——[zcode]/CC 的子目录命名空间 v1 不做，登记 §8⑤）：

```markdown
---

description: 部署当前服务到 staging # 必填，非空 ≤1024（模型可见的菜单描述）
argument-hint: "[环境] [分支]" # 可选；**引号推荐**——未引号流式序列 `[环境]` 会被 YAML 解析成数组（宽容 join 回展示串），带尾随文本则是非法 YAML 整条解析失败
---

把当前分支部署到 $ARGUMENTS。先跑测试再部署。
```

- 正文 = 提示词模板；`$ARGUMENTS` 占位符（可多处出现，全部替换为用户参数；缺席时替换为空串——**不报错**，模板自己兜底，CC 同款）。args trim 后替换（[zcode] 同款）。
- **校验矩阵（本批随批修订 plugins.md §4 commands 行**——定稿原文仅「frontmatter 有 description；正文非空；$ARGUMENTS 可选」，本稿收紧三处并随批回写）：frontmatter 缺失 / `description` 缺失空白 / >1024 / 文件名 stem 非 kebab-case / 正文空白 → **跳过该命令 + 告警**，其余命令照常；未知 frontmatter keys 透传不解释；文件 >64KB → 跳过 + 告警（[zcode] 100KB 同思路收紧）。命令无 `name` 字段（stem 即名），故无「name 与目录名一致」校验（skills 有 name 字段才有此条）。
- `$ARGUMENTS` 大小写敏感精确匹配（CC 同款）。

## §2 来源与消解

| 源           | 位置                                              | 说明                                                                                                                                                                                  |
| ------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用户级插件包 | `~/.henira/plugins/<id>/<最高版本>/commands/*.md` | v1 唯一内容来源（`$HENIRA_HOME` 可覆盖）；项目级插件装配 ⏸ 挂起（skills 级 2 同款）；**官方随包命令不扫**——v1 官方包无 commands 内容物，重开 = 第一个官方包要带 commands/（登记 §8⑩） |
| 官方 builtin | plugin-commands 代码内置                          | v1 仅 `/plugin`（action）；代码注册非文件扫描                                                                                                                                         |

- **同名消解**：不同插件包同名命令 → 包 id 字典序靠前者赢 + 告警（skills.md §2 同款，D-032 口径）；builtin 与包命令同名 → **builtin 赢 + 告警**（保留名语义，[zcode] 同方向）。
- **发现时机**：会话装配期扫描一次（与 skills 同口径——新装命令下个会话生效，D-016；无 watch，登记 §8③）；服务件常驻内存表，`list()` 不读盘。
- **展示序**：builtin 先、包命令按名字码点序（菜单呈现序，消解语义不变）。
- description 口径差异登记：[zcode] 缺失回退正文首行、超限截断；我们必填 + 跳过（与 skills 校验同款严格口径）。

## §3 输入框交互（定稿，D-102）

**数据源**：`GET /api/sessions/:id/commands` → `{ commands, skills }` 两区一次给齐（命令 = CommandService.list()；技能 = SkillsService.list()，skills.md §7「菜单技能区随本批」）。**命令面是会话级的**：`:id` 是哪个会话就查哪个会话装配的命令件——子会话（agentHost 子 harness）与主问同表（§4，2026-12-16 七次修订）。**拉取时机 = 会话激活即预热**（composer 挂载拉一次缓存——盲审 P1-3：提交路径需要表就绪，不能等菜单第一次打开）；**缓存空结果不缓存、拉取失败不缓存**（盲审 P2-2：未装配会话回空表是「浏览不付装配成本」的真话，但空表缓存会造成挂载后永久死路——每次需要时重拉）；拉取失败 → 两区缺席、菜单显示「无匹配命令」兜底（盲审 P2-3 转正，fetch 失败不弹错）。

**菜单（`/` 起手）**：

1. **触发（2026-12-16 三次修订：光标处词段触发，任意位置）**：光标所在词段以 `/` 开头且词首（行首，或前一字符为空白）→ 弹菜单；草稿开头只是词段特例。**词边界规则照抄 [dsh] `ui-input-trigger/src/core/detect.ts` `boundaryOk`**：`/` 只在行首 / 空白后 / 标点后打开，词字符后不开（不挨着字）；`//` 双斜杠不开、`:/`（URL scheme）不开——URL 里 `/` 保持普通字符。**对参照系的显式偏离（唯一一处，项目所有者两次拍板）**：[dsh] `parseCommand`（interaction/commands/src/index.ts:126 `^\/`）与 `matchEnter`（ui-commands service `startsWith("/")`）、[zcode] `custom-command-prompt.ts:8`、[opencode] `client-slash-command.ts:5` 的**提交执行均只认消息开头**，[dsh] 行内 `/` 触发仅作插入辅助不执行——本仓按所有者拍板**提交解析随入口一起放宽**（见下方「提交」token 扫描），触发面与提交面保持一致（一致性原则不破）；[dsh] `detect.ts` 的 `leading`/`inline` position 分级随之合并为统一词段触发。词段内继续打字 → 按名**前缀大小写折叠**过滤（名字与 description 都参与匹配）。
2. **两区**：命令区（`/name` — description；action 命令带「回车执行」标记）在上、技能区（`/名` — 描述截断 500，skills 同款）在下；各区空则不渲染该区；两区全空（无匹配）显示「无匹配命令」。**子智能体区不做**（skills.md §7 原句已修订，登记 §8⑨）。
3. **键盘**：↑↓ / Ctrl+N·P 移动高亮（跨区连续）；Enter 选中；Esc / 点外部关闭（草稿不动）；Tab 补全名。
4. **选中行为**（回填 = **以 `/名 + 空格` 替换光标处词段，光标两侧文字保留**——[dsh] `TokenSpan`（popup.ts:26-29）段消费同构，[zcode] mention「保留光标两侧草稿」同款；草稿开头词段 = 整草稿替换的特例，向后兼容。段消费带简化 CAS：菜单打开期间草稿被外部改动 → span 失效自动关菜单，[dsh] draftRev 守卫同构）：
   - prompt 命令 → 回填 `/名 + 空格`（argumentHint 显示在菜单行 detail，不进文本）；
   - action 命令（`/plugin`）→ **回填 `/名 + 空格`**（与 prompt 同口径——「菜单选中不直发」无例外，修订见下）；执行走提交路径：草稿为完整名时再按 Enter / 点发送 → 动作执行（§3 提交 action 分支）；菜单行标「动作」；
   - 技能 → **回填 `/名 + 空格`**（2026-12-16 三次修订，原「提示句回填」撤销——项目所有者拍板「选中显示 `/xxxx`，系统自动识别」。提交层把技能 token 展开为提示句直发，见 §3 提交 2′；模型侧激活通路不变：发出的仍是提示句，菜单不直接调工具）。
5. **鼠标**：点击条目 = 选中该行（prompt 回填 / action 回填 / 技能回填句——与键盘 Enter 的「完整名提交」细化相独立，盲审整体审查 P3-6 措辞对齐实现）。
6. **Enter 语义细化（真浏览器活体实锚）**：草稿已是**完整命令名**（裸名或带参）→ Enter 走提交（prompt 展开直发 / action 立即执行——[dsh] argued-enter 与 D-092 `/compact` 同款）；草稿为**部分名**（如 `/dep`）→ Enter = 选中高亮行回填补全。
7. **面板几何与键盘选中（2026-12-16 项目所有者实测拍板的批后修订，D-102 action 例外撤销）**：菜单面板与输入框**同宽**（左右缘对齐 textarea 盒）；高亮行必须**肉眼可辨**（选中底色强于 hover），长列表键盘移动高亮时**滚动跟随**（scrollIntoView nearest）；action 原定「选中即执行」撤销——项目所有者实测「上下键选择后 Enter 应把 `/xxxx` 填回输入框」，统一回填，执行收敛到提交路径单点。修订原委：箭头键自落码起失效（actionFace 每渲染新身份 → menuItems memo 每渲染重算 → 高亮每渲染重置到第 0 行），e2e 未覆盖箭头路径故全绿假象。
8. **面板观感（2026-12-16 三次修订，项目所有者拍板 + [zcode] `docs/ui/chat-composer-action-menu.md` 同款）**：菜单面板与**输入卡外缘**同宽（`inset-inline: 0`——此前对齐 textarea 文本盒系口径错误，所有者实测「宽度和输入框没对齐」）；面板底色 `--henira-bg` 融入主题（原纯白 `--henira-card-bg` 显突兀，「面板不是主题颜色」）；候选行 `/名` 名字用主题强调色与灰色描述拉开（「`/xxxx` 变色以示区别」）；不做图标（所有者拍板缓做）。
   - **色值语境修正（2026-12-16 五次修订，所有者实测「根本没变色」+ [dsh] 截图参照「看看 dsh /xxxx 在输入框啥样」）**：token 文本染色语境（用户行气泡 + 输入面装饰，§3 提交 2″ / 条 9）原沿用 `--henira-accent`（#111/#e8e6e3）——它在「与灰描述拉开」的菜单行成立，在**深色正文本语境不可辨 = 等于没染色**（实现口径错误，非拍板变更）；改用新 token `--henira-token-tint`（明 `#1f6c9f` / 暗 `#9ecfe8`，系统既有信息蓝对档——[dsh] 同语境用 business-primary 蓝，行为层同构）；`--henira-accent` 的既有消费者（主控钮/开关/菜单候选行）不动。
9. **输入面底座（2026-12-16 四次修订，项目所有者拍板「输入框不能再用 textarea，换 contenteditable；样式保持现状；后面还要做图片/文件上传、批注」）**：输入面 = `contenteditable` 富文本**单层**装饰渲染——`/token` 是文档内**真 inline span**（`.henira-user-token`，形状源与用户行气泡同一函数），选区高亮 / 框选复制 / IME 组合全走浏览器原生，一层渲染（框选叠字与装饰错位从结构上不可能）。**镜像垫层废除**（textarea 透明字 + absolute 垫层系结构性两层：框选时浏览器强制画出选中文字 → 原文与垫层叠加成两层；token 加粗变宽 → 垫层逐字右漂——本条修订动因，所有者实测「框选之后两层叠在一起」）。**文本模型仍是纯字符串**：草稿 / 排队 / 持久化 / `modelText` 合成链零改动；DOM 是输入时真源，提交与菜单回填经 `ComposerInputFace`（getText / getCaret / setCaret / replaceRange）读写——[dsh] 提交/回填读 DOM 真源同构。菜单回填 = 选区 `insertText` 替换（并入浏览器撤销栈）；粘贴只收 `text/plain` 并剥 U+FFFC / 私用区占位（[dsh] runtime.ts:41-47 同构）；IME 组合期 DOM 零重写（组合判定 + 组合结束装饰恢复，[dsh] keymap.ts 组合态跳过同构）；等值回填短路（[dsh] runtime.ts:220 同构）。参照取证：[dsh] 输入面 = Lexical 编辑器 + chip 装饰节点（ComposerContentEditable.tsx:2、chip-node.tsx:119-129、keymap.ts:318-358）——本仓 v1 装饰层手写（无 chip / 引用 / 嵌套格式，Lexical 节点注册表无用武之地；草稿字符串链是既定结构不破）；**chip 化 / 图片 / 文件上传 / 批注批届评估整迁 Lexical**（挂账 50-open，[dsh] runtime / facade / keymap 三层为结构来源）。
   - **换行投影（2026-12-16 六次修订，所有者实测「换行之后输入 token 被吞、token 跳到上一行末尾」）**：浏览器编辑引擎会把换行**物化为 `<br>` 元素**（execCommand `insertText` 的 `\n`、原生编辑归一化），富文本拖放还会物化为块级元素包裹——纯 `textContent` 投影读不到它们 → **换行从草稿里静默丢失**（状态里两行并一行），下一次装饰重建再按丢行的文本重写 DOM = 行被物理合并、token 按 合并后坐标落位 = 「token 跳行」。修正：投影层按 DOM 计换行（`<br>` = 1 个 `\n`、块级子元素边界 = 1 个 `\n`——[dsh] projection.ts 折算 LineBreakNode/段落 gap 为 `\n` 的单层同构），`getText` / 光标换算 / 选区落位全走同一投影；装饰重建统一把换行**物化回 `\n` 文本节点**（`pre-wrap` 渲染，自建节点浏览器不再改写），重建一轮后 DOM 回到纯文本+\n 表示。**用户文本神圣：爱怎么换行怎么换行，token 不动文本。**

**提交（点发送 / Enter 无菜单在开或草稿为完整命令名）**：与消息同一个提交函数（D-092 模式延伸）。**2026-12-16 三次修订：首词识别放宽为全草稿 token 扫描**（触发面 §3.1 同批放宽，一致性原则保持；**判定 = 形状 + 查表两步**：形状 = 独立 `/词` token，查表 = 名字在命令表/技能表——[dsh] 提交端 `directory.resolve` 查表同构，只是 dsh 仅在首词查，本仓随入口放宽为逐 token 查）：
0. **token 定义与判定**：token = `(?<=^|\s)\/([a-z0-9-]+)`（前边界 = 行首或空白，名字小写折叠）。**在表 = 命令/技能（展开替换）；不在表 = 普通文字（原样保留，`/etc/hosts` 不误伤）**。**每个 token 的参数 = 该 token 之后、到下一个识别 token 或行尾的文本**；**同一命令名多次出现只展开第一个**（参数归属防打架）。首词 token 参数 = 余下整段，与旧首词语义逐字节兼容。

1. `/compact` 特判**先于**命令表（现状保持，D-092——它是 client.compact 专用调用不是文本展开，登记 §8⑥）。
2. 查命令表（大小写折叠匹配，[zcode] 同款；**缓存冷且草稿含 `/` 词段 → await 强等待拉取后裁决**——[dsh] ensureReady「directory must be reached」同构，盲审 P1-3；拉取失败按未命中处理）：
   - **prompt 命令** → REST `expand(name, args)` → **展开文本内联替换原 token+参数段，整条消息直发**（三次修订：原「展开文本直接发送」放宽——所有者拍板中间可识别后用户文字需保留语境，[cc] `@文件` 内联替换同构。首词无前缀场景发出的文本与旧语义逐字节一致，向后兼容。`client.prompt`，与普通消息同一条队列/审批链；草稿清空；**发送失败恢复原始命令草稿**而非展开文本，盲审 P3-5；busy 时同消息排队——排队卡显示合成后的整条文本，盲审 P3-6 口径随批）。命令不落独立事件，§8① 差异登记更新为「内联替换」口径。
   - **action 命令** → 立即执行客户端动作并**从消息中剔除该 token 本身**（action 无参数语义，token 后的文字是用户句子的一部分，保留；剔除后剩余文本为空 → 不发送仅执行，盲审 P2-5 排队口径不变；宿主无对应门面 → 该 token 按未命中处理——原样保留当文字）。
   - **action 能力协商**：web-ui 内 name→门面硬表（v1 仅 `plugin → openSettings("plugins")`）；表中无门的 action 命令在菜单与查表两处都过滤不渲染（盲审 P2-5）。
     2′. **技能 token** → 客户端展开为提示句「请使用技能 `<名>` 处理以下任务：\n\n<args>」（args 同参数归属规则）内联替换后随整条直发——模型侧激活通路不变（skills.md §7），提示句组装从「菜单回填时」移到「提交时」，菜单回填统一 `/名 `。
     2″. **展示面 / 模型面分离（三次修订补充，2026-12-16 项目所有者实测拍板「对话中显示原文而非提示句」）**：账本 `user/message.content` = **用户原文**（投影行原样渲染，独立 `/名` token 高亮主题色）；新增 optional `modelText` = 合成文本（derive 模型组装优先生效，缺席 = 用 content，老账本零破坏）。[dsh] 同构：`command/run` Log-only + 原样用户行（ui-commands service），模型面收 handler 注入——展示与模型面分离是 [dsh] 既有形态，本仓以 `modelText` 字段等价实现。server prompt 端点 / sdk client prompt opts 同步加 `modelText` 透传。
3. 无任何识别 token → 照常当消息发（D-092「正文里的 /compact 不是命令」同款语义）。

**子会话输入面同链（2026-12-16 七次修订，项目所有者拍板「子智能体就是一个主问的，两者几乎就是复用」）**：右栏子会话续聊输入面（SubagentSessionView）与主输入框**共用同一命令面实现**（单实现双消费）——同一套词段触发 / 菜单 / 键盘 / 回填 / 提交 token 扫描 / 展示-模型面分离，查表与展开键 = **子会话 id**（runId）。`/compact` 特判同款先于命令表，终点 = 子会话压缩通路（compactSubagent；D-092「压缩只从输入框出去」的子会话形）。合成文本经 `sendSubagentMessage` 第 4 参 `modelText` 透传：运行中插话 → 子 loop `send` 入队；已结算续聊 → 子 activation 开场 user 行——**子账本 user/message.content 同样存原文、modelText 存合成**（子 tab 时间线显示用户原文，与主问同口径）。action 能力协商同表（`plugin → openSettings` 全局门面，子会话不特判）。**排队例外（2026-12-16 整体审查批，拍板修法 A）**：queued 分支并进任务正文的是**原文**（子账本显示面正确——此前误并合成文，子 tab 显示的是展开提示词）；`modelText` 仅在「干净配对」时随 activation 透传——无派发正文且排队首条即命令时；派发正文 / 多条排队叠加的合并场景模型面不替换（token 原样进正文——真实降级，登记于此），显示面不受影响。

## §4 服务契约（CommandService，protocol；SlotMap 扩 `commands` 槽）

> **对 interfaces.md 定稿小节的修订声明（盲审 P1-4）**：定稿原文 `list(): Promise<CommandInfo[]>` / `expand(name, args): Promise<string>` / `CommandInfo{name,description,argumentHint?,source}`——本批改为同步 `list()`（装配期扫描内存缓存，skills `list()` 同款永不 reject）与 `expand → string | undefined`（未知名/action → undefined，skills `get()` undefined 同形）；`CommandInfo` 加 `kind`（action 支持，§5）、去 `path`（服务端绝对路径对客户端无消费者，盲审 P3-3）。interfaces.md protocol 段 CommandService 小节随批改写；D-025 补「后续修订」指向 D-102。

```ts
interface CommandInfo {
  name: string; // kebab-case（消解后赢家名；不含斜杠）
  description: string; // frontmatter 原文（≤1024）
  argumentHint?: string; // frontmatter argument-hint 透传
  kind: "prompt" | "action"; // prompt = 文本展开直发；action = 客户端动作
  source: string; // 来源：builtin 或 插件包 id（消解赢家所在包）
}
interface CommandService {
  /** 消解后清单（builtin 先、包命令名字码点序）；装配期扫描一次后内存缓存；永不 reject */
  list(): CommandInfo[];
  /** 文本展开：$ARGUMENTS 全部替换为 args（trim 后；可空）；未知命令 / action 命令 → undefined */
  expand(name: string, args: string): string | undefined;
}
```

- **REST**：`GET /api/sessions/:id/commands?subagent=<runId>` → `{ commands, skills, partial? }`（两区一次给齐）；`POST /api/sessions/:id/commands/expand` `{ name, args }` → `{ text }`（未知命令 / action → 404 `unknown command`；件缺席 → 404 `commands unavailable`——分型给排障，整体审查 P3-2）——**展开通路**（盲审 P1-2）。**会话键解析含子会话（2026-12-16 七次修订，同日整体审查补两刀）**：①**父 hint 优先**：子会话客户端知道父 id（视图 ctx.sessionId），经 `?subagent=<runId>` 把父和子一起带上——服务端先验「该父名下确有此子账本」（stat 一次）再取父装配——**fork 复制同 runId 到多父时各是各，歧义从请求形状上消失**（「一把钥匙配两把锁」的整体审查结论；缺 hint 的调用方走②③）。②无 hint 通用链：顶层在册 → 子会话在订（childEntry）→ 子账本路径找父——同 runId 多父（fork 复制）时**已挂载者赢、多个已挂载取最近装配**（createdAt 最新；命令表用户级同源，分歧只在技能区 cwd），全部未挂载 → undefined。③**直读兜底**（存在性闸：仅限真实存在但未装配的会话，未知 id 空表 / expand 404）：用户级读者直读，表同源同真零装配——技能区 cwd 相关缺席，响应带 `partial: true`，客户端不得当完整快照缓存死。expand 同解析，**不走 attach**（子 id 误挂顶层是结构性污染）。GET 只读在册，不触发装配（P1-1 口径不变）。
- **SDK facade**：`commands(sessionId)` / `expandCommand(sessionId, name, args)`。web 宿主 `client.commands(sessionId)` 预拉缓存。
- **子 harness（2026-12-16 七次修订，原文废止）**：~~plugin-commands 服务件自查 `header.subagent` 在场 → 恒空表~~。**废止原因**：该条的前提是「子代理无人发起命令面」——续聊输入面（subagent.md 子会话视图节）落地后这个前提不再成立，人就是对着子输入框打字；空表从「真话」变成自设死路。新口径：**子会话与主问同表同链**（§3 七次修订）——服务件删 `header.subagent` 自查（`inject: ["session"]` 随之删除：命令源 = 用户级插件包目录，与会话身份无关）；子会话条目走共享装配（session-registry 共享 mount 路），天然拿到同一张表。REST 键解析见上行。

## §5 `/plugin` 官方 action 命令

- 注册：plugin-commands 代码内置 `CommandInfo { name: "plugin", kind: "action", description: 打开插件管理, source: "builtin" }`。
- 执行映射：**web-ui 内 name→门面硬表**（v1 仅 `plugin → host.openSettings("plugins")`，types.ts :479 / :532——跨包约定住 web-ui，将来 action 插件贡献（§8②）扩展时升级为协议面）；其他宿主无 openSettings 门面 → 该 action 命令在菜单与查表两处过滤不渲染；直敲 `/plugin` 而无门面 → 按未命中当消息发（盲审 P2-5）。
- 菜单行带「动作」标记；执行住提交路径单点：草稿完整名 `/plugin` + Enter / 点发送 → 动作执行（菜单选中只回填，§3.4/§3.7）。

## §6 安全口径

- 命令正文 = 模型可见提示词模板 = **提示注入面**；v1 信任边界与 skills 同向：来源全部本地可信（用户插件包 + builtin），无远程源；`expand` 后文本 verbatim 发送，无转义（不是壳渲染，是纯文本提示）。
- **菜单渲染转义**：命令名 / description / argumentHint 进菜单 DOM 一律文本节点（React 默认转义），不 `dangerouslySetInnerHTML`。
- 命令不做工具授权（allowed-tools v1 不设——登记 §8⑦）；展开文本走普通消息审批链，无特权。

## §7 管理面

- v1 管理面**不加**命令列表页（与技能同款：管理面管插件不管内容物；挂账同 skills.md §7）。

## §8 差异登记（对照 [dsh] / [zcode] / CC，诚实账）

1. **文本展开模型 vs [dsh] 服务端 handler 模型**：展开面形态差异——[dsh] 命令执行在服务端（command.execute + 事件对）；我们展开在服务件、发送在客户端（POST expand → client.prompt），**`command/run` 事件不设**——展开文本就是 user/message，模型面与账本无命令痕迹（重开条件：出现「命令执行审计」的真需求）。
2. **action kind 自主设计**：[dsh] 客户端贡献是客户端进程内注册；我们 v1 的 action 只有官方 builtin（`/plugin`），插件贡献 action v1 不设（重开条件：出现插件要「纯客户端动作命令」的真需求——涉客户端贡献面协议，独立批）。
3. **无 watch / 无失效事件**：新装命令下个会话生效（D-016 对齐）；[dsh] 有 `commands/change` 软失效 + 会话级目录缓存四态。
4. **独立命令目录不设**：CC `~/.claude/commands/`、[zcode] 多根扫描不做——命令只能住插件包 `commands/` 槽（「一切皆插件包」哲学）；重开条件：用户侧出现「不打包就要命令」的真需求。
5. **无别名 / 无命名空间**：v1 名字 = 单层 kebab-case（文件名 stem）；中英别名（[dsh] `/压缩`）、冒号命名空间（[zcode]/CC 子目录）都不做。
6. **`/compact` 不迁**：D-092 手动压缩入口保持 client.compact() 专用调用（它不是文本展开——压缩是引擎动作），首词特判先于命令表。
7. **allowed-tools / model frontmatter 不设**：[zcode]/CC 的命令级工具授权与模型指定不进口（v1 命令无执行体，授权无附着点；重开条件 = action 插件贡献落码时一并议）。
8. **argumentHint 仅展示**：不校验参数（§1）。
9. **子智能体菜单区不做**：skills.md §7 原句「命令 / 技能 / 子智能体合并菜单」修订为「命令 / 技能合并菜单」——子智能体区牵 plugin-subagent 投影面，随其批（重开条件：plugin-subagent 菜单贡献落码时）。
10. **官方随包命令不扫**：plugins.md §4 命令链定稿含官方随包级——v1 官方包无 commands 内容物，读者暂不扫（重开 = 第一个官方包要带 commands/）。
11. **busy 排队卡显示展开文本**：prompt 命令忙时排队，queue.json 存展开后的文本，排队卡即显示它（非命令形；[zcode] 排队卡显命令形、D-092 compact 显 `/compact` 行——差异登记）。
12. **输入面装饰层 vs [dsh] Lexical**：[dsh] composer = Lexical 富编辑器（chip 原子节点 + claim + quote + U+FFFC 占位双投影坐标系，runtime / facade / keymap 三层）；我们 v1 = 手写装饰层（纯文本字符串模型 + `/token` 形状染色 span）——无 chip / 无引用，触发扫描直接吃字符串偏移，无双投影坐标换算；程序化撤销合并 / 组合态守卫取行为层同构、不引节点注册表。重开条件 = chip 化 / 附件 / 批注任一真需求进场（届时评估整迁 Lexical，§3 条 9）。

## §9 判据（验收清单）

1. 格式校验（§1 矩阵逐条）：frontmatter 缺失 / description 缺失空白超限 / stem 非 kebab / 正文空白 / 超 64KB → 跳过 + 告警，其余照常（测试）。
2. 来源与消解：用户级插件包发现；同名包命令包 id 字典序决胜 + 告警；builtin 压制同名 + 告警；list 序 = builtin 先 + 码点序（测试）。
3. expand：`$ARGUMENTS` 单处 / 多处替换；args trim、空替换为空串；未知命令 / action → undefined（测试）。
4. REST：`GET .../commands` 返回 commands + skills 两区；未装配会话回空表；**子会话（childEntry 在订）与主问同表**、已结算子会话回落父装配同表；`POST .../expand` 未知 / action → 404、子会话 id 可展开且不触发顶层误挂载（测试）。
5. 菜单：`/` 起手弹出、前缀大小写折叠过滤（名 + description）、↑↓/Enter/Esc/Tab 键盘、两区呈现、空区不渲染、**真浏览器 e2e + 截图**（凡交付界面的里程碑必须有真浏览器 e2e + 截图留档——长效规矩）。
6. 提交语义：prompt 命令 REST expand → 展开文本直发（`client.prompt` 收展开文本，草稿清空；发送失败恢复原始命令草稿）；action 立即执行不发送（`openSettings("plugins")`）；`/compact` 特判先于命令表；正文 `/xxx` 不是命令照常发；忙时 prompt 同消息排队（测试）。
7. 菜单选中：prompt / action 回填 `/名 + 空格`（整草稿替换）、技能回填提示句；action 执行只走提交路径（完整名 + Enter / 点发送）；↑↓ 移动高亮且高亮可辨、面板与输入框同宽（§3.7 修订，测试）。
8. 子会话命令面同链（§3 七次修订 / §4）：plugin-commands 无 `header.subagent` 自查（服务件装配无关）；子会话输入面 `/命令` 菜单弹、提交走子会话 id 查表 expand、合成文本随 `sendSubagentMessage` modelText 进子账本（原文展示/合成入模，测试）；`/compact` 在子输入面 = 子会话压缩（测试）。
9. mock 包冒烟（M6 判据）：mock 插件包带 `commands/` 槽 → 装配 → REST 可见 → 展开直发全链（测试 + 活体）。
10. 拉取失败降级：fetch 失败 → 菜单两区缺席、显示「无匹配命令」，提交按未命中当消息发（盲审 P2-3 转正，测试）。
11. action 能力协商：无 openSettings 门面 → action 行不渲染、直敲 `/plugin` 按消息发（盲审 P2-5，测试）。
12. 输入面单层（§3 条 9）：无 textarea / 无镜像垫层；`/token` 为文档内真 span（`.henira-user-token`，与气泡同一形状源）；IME 组合期 DOM 零重写、组合结束装饰恢复；Shift+Enter = 文本 `\n`；粘贴收纯文本且剥占位符；菜单回填经选区替换（jsdom 回落手拼同断言）；外部草稿回填（恢复 / 清空）整稿落 DOM（测试：结构断言 + jsdom 行为锁；真浏览器面沿用 §9.5 e2e，`fill`/`toHaveValue` 对 contenteditable 同形）。

## §10 批次

- **批 1（本批）**：protocol（CommandService / CommandInfo + SlotMap `commands` + **interfaces.md protocol 段 CommandService 小节随批改写**（P1-4 修订声明））→ **server session-registry case "plugin-commands"**（对照 plugin-skills :651 先例——缺 case 走 default 静默跳过 = 假绿）→ **config-loader preset 条目** → **/api/plugins 计数测试更新** → **plugins.md §4 commands 行修订回写**（P1-5）→ plugin-commands 服务件（发现 / 消解 / expand / builtin `/plugin` / 子 harness 自查空表）→ REST（commands + expand 两端点）+ facade（commands / expandCommand）→ web-ui（菜单组件 / 提交首词扩展 / action 硬表 / 技能区 / locale）→ **INDEX.md 加行** → **50-open.md :15 销账** → **skills.md :90/:110 引用同步** → **D-102 立**。TDD，门禁全绿，真 key + 真浏览器活体。

## §11 Open questions

无（盲审 P2-3 转正：拉取失败 → 两区缺席、「无匹配命令」兜底、提交按未命中——已入 §3/§9.10 正文）。
