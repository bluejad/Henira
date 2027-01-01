# 插件规范（Plugin Spec）

> 插件机制的**唯一事实**：目录结构、清单、槽位、界面 UI、启停、管理与创建流程。
> 状态：**已定稿**（2026-11-12；2026-12-01 v0.1.0 定稿审——补手动安装章、版本与兼容语义、状态模型对齐代码）——同名覆盖（D-032）与宿主槽位词表（D-033）已收口；实现中发现形状问题按 [interfaces.md](./interfaces.md) 的流程改。
> 依据：D-015（配置面）、D-016（启用与装配）、D-017（格式与来源）、D-018（排期）、D-019（生态兼容）、D-020（技能来源）、D-021（界面 UI 形态）、D-022（替换粒度）、D-024（更新语义）、D-025（命令槽位）、D-026（官方随包技能）、D-027（缝命名）、D-028（UI 宿主门面）、D-029（插件管理面）、D-030（安全基线）、D-031（UI 位置静态申报）、D-032（同名覆盖）、D-033（宿主槽位词表）、D-042（双向事件流）、D-043（官方界面件出口）、D-048（engine 槽位与同 id 替换）、D-049（能力服务化）、D-057（行级挂载点）、D-058（熔断件）、D-059（语言 / 主题资产槽）、D-062（结构性槽与右栏 tab 框架）、D-064（MCP 读者与 useResource）、D-074（提问件）、D-085 / D-086（门面实装）、D-092（压缩入口）、D-096（web 族）、D-104（钩子）、D-105（AI 创建插件工作流）、D-111（放行卡）、D-112（官方件第二来源与可卸化）。
> 设计参照：公开实现的插件机制（dsh / Claude Code / ZCode）——只借鉴机制，零代码复用（D-004）。**格式采用行业标准**（MCP 协议、agentskills.io、生态常见写法），市面上现成的直接可用；**不做导入 / 同步管线**（界面无入口、后台不扫描，D-019 修订 D-017）。
> 包结构（官方插件 27 个——D-099 裁剪后 + M7 `plugin-manager` + D-108 `plugin-attachments`，按族分包：服务件 + 工具件，D-049 / D-058 / D-074 / D-096 / D-099 / D-105 / D-108；另有 9 个界面域包 web-ui + ui-* 与 7 个宿主 / 基础包，全仓 npm 包 43 个 @0.4.0）见 [packages.md](./packages.md)；数据落盘位置见 [data-directory.md](./data-directory.md) §2。**D-112（2026-12-30）起官方件分两层**：壳核心（内圈 6 + 界面件 9，随宿主同号出厂、不可卸）与外圈 21 安装件（npm 第二来源，可卸可装回，见 §6.5）。

---

## 1. 插件的两种形态

| 形态                | 分发方式                                                                 | 谁写                                                                                                       | 能造引擎工具 / 替换官方插件吗                                                                 | 例子                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **引擎 / 界面插件** | npm 包（D-112 起分两层：壳核心随宿主 / 外圈安装件走 npm 第二来源，§6.5） | 官方 27 个（外圈可卸可装回；整包替换已退役，D-112）                                                        | **能**（ToolDefinition 直写；槽级覆盖 = §7.3/§7.4；换官方外圈件 = 卸旧装新，D-112）           | session / llm / tools / approval / loop / breaker（熔断，D-058）/ ask-user（提问，R184 / D-074）/ fs 族（fs / fs-tools / fs-search）/ shell 族（shell / shell-tools）/ web 族（web / web-tools / web-search-deepseek / web-search-tavily，D-096）/ compaction / subagent / 任务族（todo / goal，D-099）/ **attachments**（会话附件存储，D-108）/ skills / mcp / hooks / commands / **web-ui**（官方默认界面套件，D-043） |
| **内容包**          | 包目录（`~/.henira/plugins/<id>/`，flat 一盘一份）                       | **AI 创建或用户手动放入**——安装 = 包目录在盘上（D-017；D-112 起 npm 包名亦可装，§2.1；技能文件另见 D-020） | **带 `engine/` 槽能**（引擎槽走槽级覆盖/换装，D-112；同 id 整包替换官方已退役）；纯素材包不能 | 一组技能、一个 MCP server、几条钩子、带界面或引擎代码的工具件                                                                                                                                                                                                                                                                                                                                                            |

**四个词（盒 / 货 / 通道 / 清单，D-049）**：

- **插件 = 盒子（App）**：可装载的包，管理单位——开关、卸载、数据区都按整包操作；
- **工具 = 货（按钮）**：ToolDefinition 注册进 tools 注册表的一行，模型看见与调用的单位，**永远不是插件**；装载插件 = 把盒里的货摆上货架（注册表全场共享，不分谁的）；
- **服务 = 共享的能力通道**：有名字、有生命周期的对象，**跨包共享的唯一方式**（D-049）——官方件与第三方件注入的是同一个；
- **清单 = 勾盒子的配置表**：出厂清单 / `henira.config.ts` / settings 开关，是配置不是插件（不学 dsh"preset 亦为插件"）。

复用只有两条路：**装插件**（其工具全场可用）或**注入服务**；不存在"单独写个工具再共享"——工具永不独立存在。

- 官方与内容包走**同一条注册路径**，官方无特权（P8）。官方替换两条路并存：开发者 = `henira.config.ts` 显式写清单（不列官方、列自己的）；用户 / AI = 同 id + `engine/` 经确认卡替换（D-048）——**不做静默顶替**（D-016④）。**D-112 修订（2026-12-30）**：整包替换路退役（D-109 `replaces` 通道拆除，见 §7.4 修订行）——换官方外圈件 = 卸旧装新一条路（npm 第二来源，§6.5）；开发者 `henira.config.ts` 显式清单与**槽级覆盖**（§7.3/§7.4 事件盖/服务盖/工具盖/ui.* 零件槽）保留不变；内圈 6 + 界面件 9 = 壳核心，不可停用/卸载/整包替换。
- AI 创建的包 = 素材槽位 + **两个代码口子**：`ui/` 界面模块（D-021）与 `engine/` 引擎模块（D-048）——同为普通 ESM、模块加载、不求值，其余槽位均为纯内容。带 `engine/` 的包用与官方**同一套 API**（defineTool / ServiceDefinition / 挂事件 / 占槽位），P8 同权字面成立。
- **落码状态（2026-11-19 批 C）**：目录发现/清单校验（§2/§3）、engine 装载（jiti + `@henira/*` alias 唯一实例 + 依赖表硬规矩 + `inject` 预检 + `engines` 兼容门）、确认卡 fail-closed（§4 :105）、装配三步（§5，含 config.plugins 基础清单）、UI 装载（import map shim + 版本化 URL + 信号驱动重装）、管理面启停/卸载（§6.4；版本与独立确认端点随 D-112 / D-111 退役）、未知槽告警（§7.2）已落码；MCP 读者（plugin-mcp：stdio / streamable HTTP 连接、工具转接、确认指纹 mcpFingerprint、${credential:名} 宿主注入、stdio 环境清洗）、useResource 数据泵（2s 共享轮询 / 所有权闸 / 失败保旧数据）、管理面 mcp 详情与确认连接已落码（2026-11-19 批 C 收尾，D-064）；项目级插件、运行时文件级 HMR 随后续小批（D-048 同 id 替换官方已随 D-112 退役）。

## 2. 插件目录结构（唯一事实；D-112 批 2 一盘一份）

```
~/.henira/plugins/<id>/          ← 一个插件一个根（id = ASCII 安全段：字母/数字开头，可含 . _ -；
                                    中文 id 挂账见 50-open 批 C ⑤）——包根即插件目录（flat 一盘一份；
                                    同版本内容不可变；换版 = 卸旧装新，见 §6.2）
   ├─ package.json               ← 必需：清单（npm 工程形状，D-105 决定 1——见 §3；plugin.json 不识别；
   │                                version 只住清单——D-112 一盘一份，旧两层 <id>/<version>/ 形状不识别）
   ├─ skills/<名>/SKILL.md       ← 技能槽
   ├─ commands/<名>.md           ← 命令槽
   ├─ hooks/<名>.json            ← 钩子槽
   ├─ mcp/<名>.json              ← MCP 槽
   ├─ agents/<名>.md             ← 子智能体槽
   ├─ ui/main.js                 ← 界面模块（ESM；清单 ui.entry 指定，D-021）
   ├─ engine/main.js             ← 引擎模块（ESM；清单 engine.entry 指定，D-048）；
   │                               标准 Node 包目录——需要依赖时可带 package.json +
   │                               node_modules + pnpm-lock.yaml（AI 自己装，见 §5）
   └─ 其余任意目录/文件          ← 自由区：装载器不碰，谁的内容谁自己用
```

- **开放内容目录**：目录存在即生效，各读者插件认领自己那类；**没人认领的目录装载器永远不碰**——将来新增机制零改格式，新读者认领新目录名即可。
- 项目级 `<项目>/.henira/plugins/` 与用户级同构，同名时项目盖用户级（**v1 后置**：v1 只做用户级；项目级随装配②）；
- 插件持久数据放 `~/.henira/plugins-data/<id>/`，与包目录解耦（升级、卸载默认都不丢数据；D-029）。
- **包目录与 `plugins-data/` 是用户内容，不是凭据存储**：任何文件都不得写 API key / token / 密码；MCP 需要的密钥由宿主从 `config/credentials.json` 注入（D-030）。

### 2.1 安装与卸载（M7 / D-105；D-112 修订）

- **安装入口三路，一份实现**（D-105 决定 2 落码；D-112 扩路；GitHub 拉取批 npm 通道扩收 git 形态）：①设置页「添加插件」（D-112 起收 **npm 包名**——官方 scope `@henira/*` / 第三方名；GitHub 拉取批起同框亦收 **git 地址**——`github:用户/仓库` 简写 / `gitlab:` `bitbucket:` `gist:` 简写 / GitHub 等网页链接 / `git+` 传输 URL / `user/repo` 简写，dsh install-spec 四来源同集；git 形态不接 version，钉版本在 spec 尾带 `#ref`；git 拉取会跑对方仓库的 prepare 脚本——npm 老规矩，dsh pnpm 克隆同层；原「本地目录绝对路径」表单退役，与 npm 门同批切换）；②会话内受控安装工具（`plugin_manager` `action:"install"`，经 pluginAdmin 宿主缝）；③手动放目录（D-017 既有语义，见下）。三路共用同一安装管线（`packages/config-loader/src/install.ts`）：inspect（package.json 解析）→ id 安全段（npm 名剥 scope 换算；git 来源 id 从清单 `name` 按同规则换算——`@henira/<x>` → `<x>` / 非 scoped 原样 / 其他 scoped 拒）→ **壳核心保留字拒装**（内圈 6 + 界面件 id；外圈官方 id 不再保留——装同 id = 换装，D-112）→ **engines.henira 装前预检**（不满足 = `incompatible-version` 拒装回执，dsh 同判；豁免记录显式放行，D-112）→ **符号链接预扫拒装**（fail-closed——`fs.cp` 不 dereference，链接外指会在装载期被读者 deref 读到包外文件，2026-12-22 整体审查 P1 补闸）→ **拷贝**进 `<id>/`（一盘一份，D-112 批 2：暂存 + 同卷改名，非 link——源目录与已装件解耦；`.git` 不进包；npm 来源 = 先拉取到暂存再走同一拷贝管线，npm 只是来源不是运行时依赖挂法；拉取机器对 npm 名与 git 形态统一过字符白名单——spawn 参数 shell 元字符注入面封死）→ **落新删旧**（新包就位后替换同 id 旧包——**先验新后卸旧**次序铁律：全部预检与拷贝通过才动旧目录，D-109 决定 4 次序原则延续，dsh hmr 同款；盘上永远一份一版本，D-112）→ 回执（`application` + `nextStep` 静态码表，§5）。
- **AI 只写自己 workspace，工具搬运安装**（dsh 同款铁律）：模型不手摸 `~/.henira/`——盘外手写每次落盘都要单独审批。管理工具不在场（停用 / 嵌入形态）时：把包目录收尾好，引导用户走设置页「添加插件」。
- **手动放目录仍合法**：用户手动把包拷到 `~/.henira/plugins/<id>/`（目录内直接是 `package.json` 与各槽位目录，一盘一份）= 同一语义（D-017）；发现层每次现场扫描，装完即进管理面读面。手工放置撞已装 id = 拒载 + 告警（人工清场，不自动盖；D-112）。
- **没有 CLI 安装命令 / 市场 / zip 导入**（D-019 边界不变；npm 包名通道 = D-112 兑现 D-105 决定 5 来源缝，市场批立项时以分发形态再判）。
- **卸载 = 删 `plugins/<id>/` 整目录**：设置页或 `plugin_manager` `action:"remove"`；壳核心（内圈 6 + 界面件）拒绝（返回 `"official"`）；外圈官方件可卸（D-112），`plugins-data/<id>/` 默认保留，数据区可单独显式删除（D-029）。停用（`enabled:false`）只影响装配，不删文件。
- **升级 = 卸了重装**（D-112 修订，见 §6.2）：一盘一份一版本（包根即插件目录，版本只住清单）。
- **校验与确认照常**：清单缺失 / 损坏 → 跳过并告警、不挡启动（§3）；带 `engine/` 的包首次生效（及升级）仍过放行卡（D-111）；`enabled` 缺省为启用（§5）。

## 3. 清单 package.json（M7 / D-105 决定 1：npm 工程形状，无双认）

包根清单 = 标准 **package.json**——name / version / description 兼任 id / 版本 / 描述，Henira 专属字段两处：npm `engines` 对象的 `henira` 键（兼容门，dsh `engines.dsh` 同款）+ `"henira"` 键（ui / engine 段）。**plugin.json 形状不识别**（2026-12-22 切换，零兼容读取——在册 plugin.json 包仅历史测试件，全可弃）。

```json
{
  "name": "tomato-timer",
  "version": "1.0.0",
  "description": "右栏倒计时小件：25 分钟，支持开始/暂停/重置。",
  "engines": { "henira": "^0.2" },
  "henira": {
    "ui": { "entry": "ui/main.js", "title": "番茄钟", "slots": ["sidebar.right"] }
  }
}
```

- `name` **必填且必须与目录 id 一致**（ASCII 安全段：字母/数字开头，可含 `. _ -`）；`version` 必填（D-112 一盘一份：版本只住清单——旧「版本目录名一致性」校验随两层形状退役）；
- 解析口径：**缺省救缺失，写错丢整段**；清单缺失 / 损坏 → 跳过该插件并告警，**不挡启动**（坏插件不该让整个软件打不开；真缺关键插件跑不起来，内核报错兜底——"loop 需要槽位 'llm'，没有插件提供它"）；
- `henira.ui` 段（D-021 / D-031）：`entry` 可选（相对包根的 ESM 入口，**缺省 `ui/main.js`**）、`title` 可选（插件列表展示）、`slots` **可选**（声明计划挂载点；取值见 §4 挂载点词表——v1 二十四个（17 布局/行级 + 7 `ui.*` 零件，D-109）＋ 回复围栏缝前缀（`ui.reply-fence.<语言>`，D-110），含结构性 / 区域级 / 输入座位子槽 / 行级 / 零件级；keyed 槽声明写实际要注册的全名，如 `tool.call.view.search`）；**实际挂载仍以 `ctx.registerSlot` 为准**，字段名是 `ui.slots` 不是 `slot`。
- `henira.engine` 段（D-048）：`entry` 可选（相对包根的 ESM 入口，**缺省 `engine/main.js`**）。兼容门 = npm `engines` 对象的 **`engines.henira`** 字符串（如 `{ "engines": { "henira": "^0.2" } }`；dsh `engines.dsh` 同款——npm 语义里 engines 就是运行时需求表，不另造键）；engines 非对象 / henira 值非字符串 → 告警忽略。注入哪些能力服务由**引擎模块导出**声明（`export const inject = [...]`，D-049），manifest 不复写——单一事实源。

### 3.1 版本与兼容

- **`version`**：必填（D-112 一盘一份——版本只住清单，安装口拒装无版本包）；形状约定为 `major.minor.patch`（语义化版本），**当前实现只做字符串校验，不解析 semver**。
- **`engines.henira`（宿主兼容门）**：只支持**前缀匹配**——去掉 `^ ~ = v` 前缀后按 `.` 分段逐段相等；`*` / `x` = 不设门；解析不出数字 = 不设门；`engines.henira` 缺键 = 不设门。例：`"^0.1"` / `"0.1"` / `"0.1.x"` 都匹配 `0.1.x` 宿主；`">=0.2"` 这类比较符**不支持**（会被当作 `0.2` 前缀）。唯一实现 = `packages/config-loader/src/discovery.ts` 的 `matchesEngineRange`。
- **宿主版本** = 装配方包的版本（`@henira/sdk` 或 `@henira/server`，随发布线走）；插件写 `{ "engines": { "henira": "^0.4" } }`（写当时宿主线——henira-doc 模板随线更新，批 5 起六模板归一）。**版本线（D-112 修订）**：壳核心随宿主一条线（同号=批次）；**安装件各自独立版本线**（外圈官方 21 + 市场件 + AI 创建件 + 第三方件，不随宿主整批同号），配套关系 = 本门 + 装前预检（见上条版本版图）。「1.0 后拆组再议」针对壳核心包组，不变。
- 不匹配 → 不装载该包 + 告警（`state: "failed"`，原因「引擎版本不兼容」），其余照常。
- **版本版图两层（D-112，2026-12-30）**：装载期兼容门照旧；**安装件独立版本线**——外圈官方 21 件、市场配套件、AI 创建件、第三方件各自走自己的版本号（不再随宿主整批同号），配套关系由本门 + **装前预检**（安装/升级前先验 `engines.henira`，不满足拒绝）承担，豁免记录显式放行；**壳核心同号制**——cli/server/protocol/sdk/kernel/web/config-loader + 内圈 6 + 界面件 9 随宿主一条版本线（一体出厂一体更新，版本 = 批次）。宿主版本仍 = 装配方包版本（`@henira/sdk` / `@henira/server`）。

## 4. 槽位文件格式

| 槽位     | 文件                                         | 格式                                                                                                                                                                                                                                                                                                                                            | 读者                                                               |
| -------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| skills   | `skills/<名>/SKILL.md`                       | YAML frontmatter（`name` / `description`）+ 正文；对齐 Agent Skills 规范（agentskills.io）                                                                                                                                                                                                                                                      | plugin-skills（另只读扫描 `.agents/skills` 与官方随包，见下）      |
| commands | `commands/<名>.md`                           | frontmatter（`description` / `argument-hint`）+ 正文模板，`$ARGUMENTS` 为参数占位                                                                                                                                                                                                                                                               | plugin-commands（占 `commands` 槽位，D-025）                       |
| hooks    | `hooks/<名>.json`                            | `{ event, matcher?, type: process\|shell, command, args?, timeout?, statusMessage? }`（timeout 单位秒；兼认生态聚合 `hooks.json` 写法——包裹 / 裸事件表两形归一，D-019）。**已落码（hooks 批，2026-12-17）**——设计文档 [hooks.md](./hooks.md)                                                                                                    | plugin-hooks                                                       |
| mcp      | `mcp/<名>.json`                              | 本地：`{ command, args?, env? }`；远程：`{ url, headers?, type? }`（type 只认 streamable-http，缺省即它；"sse" 跳过 + 告警）。env / headers 值支持 `${credential:名}` 引用——宿主从 credentials.json 注入，文件里零密钥。**已落码（D-064）**                                                                                                     | plugin-mcp                                                         |
| locales  | `locales/<lang>.json`                        | 语言字典：顶层 `string → string` 映射，键集 = 官方 zh 词表同键；**缺 key 回落官方 zh**（语言包是内容不是逻辑，不 fail-loud，D-059）                                                                                                                                                                                                             | 官方界面件（web 宿主装配时扫已装插件，D-059；**已落码，M4 批 A**） |
| themes   | `themes/<名>.css`                            | 主题变量组：`.henira-app[data-theme="<名>"]` 一组 CSS 变量（结构同官方 tokens.css）；官方 light / dark 两档永在不可覆盖，第三方方案追加进下拉（D-059）                                                                                                                                                                                          | 官方界面件（同上，D-059；**已落码，M4 批 A**）                     |
| agents   | `agents/<名>.md`                             | frontmatter（`name` / `description` / `tools?` / `model?`）+ 正文 = 系统提示词；**缺 description 不产代理**（description 是委派的唯一依据）                                                                                                                                                                                                     | plugin-subagent                                                    |
| ui       | `ui/main.js`（ESM，`ui.entry` 指定）         | 导出 `apply(ctx)`；`ctx.registerSlot(name, component, { order? })` + `ctx.host`（14 方法，D-028 / D-042）；只依赖 `react` + 同目录相对路径                                                                                                                                                                                                      | 网页宿主                                                           |
| engine   | `engine/main.js`（ESM，`engine.entry` 指定） | 导出引擎插件定义（**与官方同一套 API**：defineTool / ServiceDefinition / 挂事件 / 占槽位，D-048）；依赖四源——Node 内置、`engine/` 自带依赖（package.json + node_modules，AI 用 pnpm 装）、**能力服务（`inject` 声明注入，官方与第三方同权，D-049）**、宿主经 import map 注入的 `@henira/kernel` / `@henira/protocol` **唯一实例**（禁自带副本） | 装配层（config-loader / kernel 装配）                              |

**槽位校验与失败语义（定稿）**：清单与槽位一律「**缺省救缺失、写错丢该项**」——坏一个槽位不拖垮整插件；只有 `package.json` 本身缺失 / 损坏才跳过整个插件。槽位目录不存在 = 没有该槽位，不告警。

| 槽位     | 校验                                                                                                                                                               | 坏了怎么办                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| skills   | `<名>/SKILL.md` 有 YAML frontmatter 的 `name` / `description` + 非空正文；`name` 与目录名一致                                                                      | 跳过该技能 + 告警；其他技能照常                                                                                                                                     |
| commands | `<名>.md` frontmatter 有 `description`（非空 ≤1024）；stem kebab-case；正文非空；`$ARGUMENTS` 可选；文件 ≤64KB                                                     | 跳过该命令 + 告警（`CommandInfo.description` 必填，D-025；收紧三处随 plugin-commands 批回写——定稿原仅「description / 正文 / $ARGUMENTS」，commands.md §1）          |
| hooks    | `event` 在事件白名单七名内；`matcher` 三态（缺省 / `''` / `'*'` 全匹配；纯 `[A-Za-z0-9_                                                                            | ]+` 字面枚举精确；其余非锚定正则）；`type` ∈ process / shell；`command` 非空；`timeout` 为正数（秒）                                                                | **坏 matcher 拒整份文件 + 告警**；其余坏条目跳过该钩子 + 告警；**不执行**（hooks.md §2） |
| mcp      | JSON 合法；`command` 或 `url` 至少一个；env / headers 只写非敏感配置（密钥引用宿主注入，D-030）                                                                    | 跳过该 server + 告警；**不 spawn**                                                                                                                                  |
| locales  | JSON 合法；顶层为 string → string 映射                                                                                                                             | 不采用该字典 + 告警（其他已装语言不受影响）；其他槽位照常                                                                                                           |
| themes   | 文件存在且可读                                                                                                                                                     | 不采用该主题 + 告警；其他槽位照常                                                                                                                                   |
| agents   | frontmatter `name` = 文件名、`description` 必填、`tools` ∈ 已知工具；正文非空                                                                                      | 缺 `description` 不产代理（description 是委派唯一依据）；其他非法 → 跳过 + 告警                                                                                     |
| ui       | `ui.entry` 文件存在；模块可加载并导出 `apply`；`registerSlot` 的挂载点合法                                                                                         | 不挂该 UI + 告警；**其他槽位照常**，插件列表标黄                                                                                                                    |
| engine   | `engine.entry` 文件存在；模块可加载并导出插件定义（可选导出 `inject` 数组）；清单 `engines` 版本字段匹配（兼容门）；依赖表无 `@henira/kernel` / `@henira/protocol` | 不装载该包引擎代码 + 告警；**同 id 替换场景自动回落官方实现**（D-048）；**声明的注入服务无提供者 → 该件不装载 + 告警、其余照常**（装配层预检，D-049）；其余槽位照常 |

**安全规则（D-030，定稿）**：

- **插件目录不是保险箱**：包目录与 `plugins-data/` 内不得出现明文凭据；`mcp/*.json` 的 `env` / `headers` 只放非敏感配置，密钥引用由宿主从 `config/credentials.json` 注入；
- **静态资源隔离**：插件自带的 html / svg / js 以文档形式伺服时带 `CSP: sandbox`（opaque origin）；ESM UI 模块与宿主同源，**不是安全边界**（D-021），不得写入凭据；
- **MCP 定义变更要确认**：新增 / 修改 `mcp/*.json` 会在新会话自动 spawn，宿主在插件管理面首次连接或变更后让用户确认（安装动作本身即确认）；
- **hooks 要明示 + 要确认（明示 D-030；确认闸 2026-12-22 审查批）**：`hooks/*.json` 首次生效或内容变更后须管理面「确认执行」放行（`hooksFingerprint` 指纹记录，D-064 同形）——**未确认 = 明示区照列（事件 + 命令可见）但钩子不馈送、永不执行**（fail-closed）；确认后随回合边界重挂并入。依据：M7 安装口让钩子从「用户手写配置」（dsh 形状）变成「AI 一次审批即可装进来的可分发内容」，参照系 ZCode 对 workspace 钩子默认 `pending_trust` + 声明摘要信任库——暴露面变了闸跟上；拦截类（退出码 2）说明影响面；
- **UI 引擎交互走门面**：`sendPrompt` / `useResource` 等经 `ctx.host`，不直接调宿主内部端点；门面不提供凭据、文件系统任意路径、进程能力。
- **引擎代码经放行卡进门（D-111 §5.1 三闸合一）**：**任何**带 `engine/` 的包首次生效（及每次版本升级）前须用户在**对话放行卡**上点一次确认——卡上只列**清单可读字段**（代码路径 / 依赖 / 盖谁声明 `patches`〔tool/service/event 三类、core 点名心脏槽〕/ hooks 条数与命令摘要 / MCP server 名）；不预列工具名（枚举注册面须先执行引擎代码，「未放行先执行」违背门义）。"作者可信"由用户点头，不由装载器猜。**未确认 = 不装载**（fail-closed，状态 `awaiting-confirm`）；纯内容包零卡；设置页零确认按钮（放行唯一入口 = 对话放行卡）。依赖安装命令（`pnpm install`）本身走既有审批链。

**能力服务与注入（D-049）**：

- 官方插件对外提供的能力**一律是服务，只有一种写法**（单消费者也直接做，不做"先私有后升级"两轨道）；**跨包共享必经服务**——注入声明在引擎模块导出（`export const inject = [...]`），装载器照声明排装载顺序；首批 fs / shell / tasks，其余随各插件设计文档落契约（清单见 [interfaces.md](./interfaces.md) 能力服务表，开放不封顶）；
- **装配层预检**：声明注入的服务在装配结果里没有提供者 → 该引擎件不装载 + 告警（坏插件同款，不挡其他插件）；
- **第三方同权**：AI 创建的插件既可注入官方 / 第三方服务，也可用 ServiceDefinition 提供自己的服务给别人注入（P8 字面）；
- **东西不是服务，通道才是**：工具、UI 组件、技能 / 命令等内容永远不是服务——它们分别经由 tools 注册表、槽位、读者共享。

**钩子执行语义（定稿 · hooks 批 2026-12-17 随 [hooks.md](./hooks.md) v1.2 修订——结构单主 [dsh] hook-protocol，逐条语义见该文档 §0/§3/§4）**：`event` 用**生态标准名**（Claude Code 那套是事实标准；v1 白名单七名 = dsh CC 桥同款：`SessionStart` / `UserPromptSubmit` / `PreToolUse` / `PostToolUse` / `Stop` / `SubagentStart` / `SubagentStop`）；Henira 独有的时刻用 `henira/` 前缀扩展，不占用生态名。**名字是 hook 层的公共词表，触发时机是我们的内部缝**——映射由 plugin-hooks 内部完成，不暴露给插件作者：

| `event`                                    | 触发时机（内部缝）                                        |
| ------------------------------------------ | --------------------------------------------------------- |
| `SessionStart`                             | `session/created`（新缝，emit / detached）                |
| `UserPromptSubmit`                         | `loop/pre-step`（进站步判定 + reject 通道）               |
| `PreToolUse`                               | `tools/pre-execute`（waterfall）                          |
| `PostToolUse`                              | `tools/post-execute`（waterfall）                         |
| `Stop`                                     | `loop/turn-stopping`（bail；Veto 内联续跑）               |
| `SubagentStart`                            | `subagent/start`（emit / detached）                       |
| `SubagentStop`                             | `subagent/settled`（emit / detached）                     |
| `PermissionRequest` / `PostToolUseFailure` | **v1 不接**（dsh CC 桥未接；缝保留 D-027，50-open 挂账④） |
| `henira/…`                                 | 将来 Henira 独有的时刻（清单随实现加）                    |

`PreCompact` 等其余生态名随后按需加入（名字不变）。stdio 灌事件 JSON + 尾换行（CC 方言位）；退出码 0 放行、**2 = 拦截**（stderr 即 reason；stdout 无视——JSON 只在 exit 0 解析，dsh / [zcode] 同）、其他非零一律放行；stdout JSON 双通道决策：顶层 `decision` 只认 approve / block，`hookSpecificOutput.permissionDecision`（allow / deny / ask）覆盖；`hookEventName` 不符丢事件域字段；多钩子**顺序执行、全部跑完后折叠**（最严者胜 deny > ask > allow——dsh 同构，取代旧「首个拦截短路剩余」口径）；**fail-open**——钩子崩溃 / 超时 / 输出非法 → 目标动作照走；`updatedInput` / `continue:false` 记录不兑现（v1）；超时缺省 **600 秒**（条目秒覆盖）；additionalContext 协议层不封顶（注入预算挂账 hooks.md §10.5③）。

**技能披露语义（定稿）**：两级披露——会话初始化只注入目录（名字 + 描述），模型要用时才"激活"、此时才注入全文（带去重与内容缓存）。

**模板变量（定稿）**：`${HENIRA_PLUGIN_ROOT}` = 插件包目录（`plugins/<id>/`）；`${HENIRA_PROJECT_DIR}` = 会话 cwd。

**技能来源（D-020 / D-026 / D-032，定稿）**：技能按五级来源发现（插件包槽位 + 生态标准目录 + 官方随包）——

- 优先级五级（D-032）：**项目 `.agents/skills/` > 项目插件 `skills/` > 用户 `~/.agents/skills/` > 用户插件 `skills/` > 官方随包 `skills/`**（官方最低，D-026）；同名时高层级赢；同层多插件同名按插件 id 字典序，靠前者赢并告警；
- `.agents/skills` 三个"不"：**不创建目录、不复制 / 迁移文件、不登记为插件**（无 `package.json`、无开关）；目录不存在 = 没有，外部技能的开关就是文件本身；
- 形态限 `<name>/SKILL.md` 目录包（agentskills.io），不递归任意层级；发现后与插件技能同走两级披露；
- 官方随包 = 官方 npm 包内的 `skills/`（目录清单由 config-loader 导出；创建技能随 `plugin-skills` 发布，D-026）；
- 不新造 `~/.henira/skills/` 或项目 `.henira/skills/` 根。

**界面 UI 模块契约（D-021 / D-028，定稿）**：

- **形态**：ESM 模块，`export function apply(ctx)`（可返回 cleanup）；宿主以只读静态路由伺服**该插件包目录**（禁路径穿越），网页 `import()` 加载；
- **允许 import**：`react`（import map 指到宿主同一份）、同目录相对路径；第三方实现库必须自带（随模块打包），宿主不解析 `node_modules`；
- **源码随包走**：需要构建的界面件，源码可住在 `ui/src/`（自由区：TS 源文件、package.json、开发用 node_modules、构建配置），AI 写完在原地构建、产物进 `ui/` 根；**宿主只加载 `ui.entry` 产物**，源码与开发依赖不加载、不解析；换版重新安装时源码随包一起拷——源码与产物永远同版本（同版本内容不可变，D-112 修订 D-024），不漂移；分发 / 备份不带 node_modules（开发脚手架，到场要改时 AI `pnpm install` 重装即可）；
- **禁止**：Node API、自带 React、改写应用根节点 / `document.body`、读别的插件的 DOM / 样式；
- **ctx 门面**：`registerSlot(name, component, { order? }) → disposer` ＋ `replaceSlot(name, component) → disposer`（顶替官方默认件 / 自家重入；同 key 已有**其他第三方件**才报错不装载 ＋ 告警——占用语义见下；**single 槽**（R183：`composer.bar` / `composer.model`；R190：`sidebar.right.preview.*` 全族）`registerSlot` 也走认领/顶替，同一时刻一位占用、卸载回落前件）＋ `registerChainSlot(name, entry, { priority? }) → disposer` / `replaceChainSlot(name, id, entry) → disposer`（R182 chain 槽：entry = `id + priority + select(owner) + Component`；priority 升序、select 首个非 null 当选；官方条目在位时第三方 `registerChainSlot` 报错、须用 `replaceChainSlot`（比 `replaceSlot` 对官方在位的宽容语义更严）；卸载按登记回落）＋ **`host: PluginUiHost`**（14 方法，见下）；样式 / 监听 / 定时器在 `apply` 内注册，随页面卸载撤销；
- **挂载点 v1 十七个 ＋ 零件槽七个 ＋ 回复围栏缝（D-057 行级四缝 2026-11-17 ＋ D-062 结构性 / 右栏 tab / 词表正名 2026-11-18 ＋ E6 审批卡缝 2026-11-21 ＋ R182 输入座位 / chain 2026-11-22 ＋ R183 输入座位四席 2026-11-22 ＋ D-109 `ui.*` 零件槽七名 2026-12-27 ＋ D-110 回复围栏缝 2026-12-27）**：
  - **结构性一个**：`layout`——**整页框架槽**；官方框架件（左中右框架本体）默认占用；区域件各自独立注册，框架渲染时从登记簿读取（**无「同一注册声明子槽」机制**——`registerSlot` opts 只有 `order`）；`replaceSlot("layout")` = **整页重排**（官方区域件仍在登记簿、新框架可继续读取；安全模式回落官方框架）；
  - **区域级四个**：`sidebar`（左栏）· `conversation`（中柱）· `composer`（**输入座位**——R182 起 = ComposerDock，chain 接管路由；官方默认件见输入座位子槽）· `sidebar.right`（右栏；官方默认件 = tab 框架，见下行）；D-062 起三名正名与宿主代码一致（原 D-033 名 `session.top` / `composer.above` / `sidebar.right` 作废——按文档写插件从"静默忽略"变"直接生效"）；
  - **输入座位子槽六个（R182 两名 ＋ R183 四席）**：`composer.bar`（**常驻输入栏**，single；官方默认件 = Composer，chain fallback——接管时保持挂载、`display:none`，草稿/DOM 态不丢）· `composer.takeover`（**接管 chain**；条目 = 提问（priority 5，R184）/ 审批（priority 10）；`select(owner)` 首个非 null 当选，消费件负责 fallback 挂载与 overlay 隐藏）· `composer.model`（**模型席**，single——模型 + 思考档同一席，官方默认件 = ModelSeat；第三方 `replaceSlot` 顶替）· `composer.left` / `composer.right`（**工具排左 / 右追加位**，list——官方空，只给插件加按钮；左在模型席之后、右在发送钮之前）· `composer.dock`（**输入卡外通栏条目**，list——官方默认件 = QueueDock 排队面板，审批接管时仍可见）；全部座位件经 `ctx.composer`（ComposerApi）共享草稿 / 焦点 / 按次模型绑定 / 审批与提问回调；`replaceSlot("composer")` = 换整个输入座位（含接管路由），`replaceSlot("composer.bar")` = 只换常驻输入栏；
  - **行级六个**：`tool.call.view.<工具名>`（**工具卡自定义渲染**，按工具名 keyed——插件给自家工具定制卡片、或顶替官方工具卡。E5 起官方 per-tool 卡（终端/diff/新建/读取/搜索/MCP）自己也经 `webUiModule` 走本缝注册——官方 keyed 注册示范；MCP 工具动态名走 `tool.call.view.mcp` 总缝前缀路由）· `approval.view.<工具名>`（**审批卡自定义渲染**，E6——官方 per-tool 审批卡八键（edit/write diff 预览、bash/powershell 命令行、read/glob/grep 路径摘要、mcp/未知工具 JSON 预览）同经 `webUiModule` 注册进缝；数据源 = 审批载荷 args 全文（D-046）；插件 replaceSlot 顶替、卸载回落通用卡）· `conversation.images`（**消息图片画廊**，list 追加位；**D-108 批 3 落码：官方画廊件已注册为默认件**——消费在用户消息附件行（媒体缩略块经槽显示），件形状 `{ctx, attachments}`、消费取第一件，第三方 replaceSlot 顶替、卸载 / 槽缺席回落内置体；dsh `conversation.chat.user.images` 同缝先例）· `turn.tail`（**回合尾追加位**——回合结束后追加呈现块：交付卡 / 富结果卡；追加不改写回复正文）· `sidebar.right.tab`（**右栏 tab 追加位**——一件 = 一个 tab 面板，加号 / 下拉列已注册面板；官方 tab 与插件 tab 并存）· `sidebar.right.preview.<后缀>`（**侧栏文件预览实现**，按后缀 keyed——docx / pptx / pdf / 表格 / 视频 / 图片等富预览由此扩；文件预览 tab 的 body 实现缝；R190 起渲染挂点已接通：官方兜底体注册在通配 `*`，插件按后缀（含 `tar.gz` 复合）注册或 `replaceSlot` 顶替，卸载 / 停用 / 安全模式 / 渲染崩溃回落官方；预览键全族 single 占用；件形状 `PreviewView` = `{ctx,target({path,rowId}),ext,row?,read()}`，`read()` = 会话 + 路径的 workspace 文件读取——行翻页出窗后仍可读）；
  - **槽位词表按宿主定义**（D-033）：行级四条 `turn.tail` / `conversation.images` / `tool.call.view.*` / `approval.view.*`（E6）是 web 系共享核心；`layout`、区域四名、输入座位子槽六名（`composer.bar` / `composer.takeover` / `composer.model` / `composer.left` / `composer.right` / `composer.dock`）与两个 `sidebar.right.*`（tab / preview）属桌面 web 宿主词表；`ui.*` 零件槽七名（D-109）同属桌面 web 宿主词表（web 系宿主共享核心的候选面，随真实多宿主出现再定归属）；
  - **零件槽七个（D-109 批 2，2026-12-27 生效）**：`ui.select`（统一下拉）· `ui.confirm-dialog`（确认弹窗）· `ui.diff-rows`（diff 行渲染）· `ui.row-chrome.tool-row`（工具行 chrome）· `ui.row-chrome.disclosure`（扁平折叠行）· `ui.copy-button`（复制钮）· `ui.status-glyph`（子代理状态盘）——跨包共用零件逐一起名入册，**一名字一通道**（换 `ui.select` = 全产品共用下拉齐变；私有实现不随换）；全部 **part 语义**（= single：官方默认件在位可顶替、卸载回落、第二家第三方冲突 D-022；一位一实现）；官方默认件住 `@henira/ui-foundation` 名册 module（`UI_PART_SLOTS` / `foundationParts` / `foundationModule`——槽名字面量唯一真源，宿主词表从此导入认领），`webUiModule` 插件通道与宿主安全模式**双通道同灌**；替换件纯呈现吃同名 `…Part` props 契约（dsh ui-slots inject 面 + Labels 同形状），消费 = 槽上一次解析 + 静态默认件兜底（`slotPart` 助手；槽缺席 = 旧宿主/未注册通道，零行为变化）；**不入册**（规则 1「包内私有 glue 不入册」）：DetailPane / Pill（单消费域件）与纯函数 glue（icons / toolGlyph / tool-meta / makeT / useDismiss）——静态 import 不变，将来有跨包需求再逐名入册；
  - **回复围栏缝一个（D-110，2026-12-27）**：`ui.reply-fence.<语言>`（**回复正文代码围栏自定义渲染**，按语言词 keyed——AI 回复里某类代码块（mermaid / 插件自家标记等）由认领插件接管呈现：渲染 `children`（= 官方代码块）= 包层不顶替，不渲染 = 整块顶替（画成图 / 活界面，dsh-genui 同款）；无认领 / 停用 / 卸载 / 认领件崩溃（SlotBoundary 隔离）= 官方代码块照画——**结构性回落，本缝无静态默认件**；件形状 `ReplyFencePart` = `{lang（小写原文，不做高亮别名折叠）, code, streaming（文档级）, meta（信息串尾巴）, t, children}`（dsh 围栏层契约同形状）；同语言一位认领（single 族，第二家冲突 D-022）；语言键走 keyed 前缀动态入表、不向 `ui.` 前缀泛化）；
  - **落码状态**：行级三条已生效（M4 批 A——`tool.call.view.` / `conversation.images` / `turn.tail` 宿主已接受、对话流已消费）；**E6 审批卡缝已生效（2026-11-21）**：`approval.view.` 宿主已接受、composer dock 已消费（官方八键注册进缝）；**R182 输入座位 / chain 已生效（2026-11-22）**：`composer` = ComposerDock（chain 接管路由）· `composer.bar` 常驻输入栏（single fallback）· `composer.takeover` 接管 chain（审批官方条目注册进缝；fallback 保持挂载 display:none）· 宿主 chain 登记簿 `registerChainSlot` / `replaceChainSlot` 与 `WebPartContext.chains` 生效；**R183 输入座位四席已生效（2026-11-22）**：`composer.model`（single，官方 ModelSeat）· `composer.left` / `composer.right`（list，官方空）· `composer.dock`（list，官方 QueueDock——排队面板移出 bar，审批接管时仍可见）· 登记簿 single 语义（`registerSlot` 认领/卸载回落）· `WebPartContext.composer`（ComposerApi）生效；**R184 提问已生效（2026-11-23）**：`ask_user` 专用工具（`plugin-ask-user`）· `composer.takeover` 官方条目第二条 `question`（priority 5 压过审批；提问卡经 `replaceChainSlot` 可换）· `tool.call.view.ask_user` 痕迹卡官方注册进缝 · ComposerApi 提问面；**三栏骨架批已生效（2026-11-18，先行于批 C，D-063 先例）**：`layout` 槽（官方框架件占槽 + 同一注册声明子槽，宿主 root 只挂 layout）· `sidebar.right` 区域槽（官方默认件 = tab 框架：⌄ 已开面板清单 + tab 条横滚 + ＋ 空白面板展位 + ⤢ 最大化；`rightPanel{open,active,tabs}` 进 ui-state 按会话持久化；**R194（2026-11-23）**：收起 = 整列不渲染（窄轨退场），收起钮在 tab 条右端、重开钮在中列 header——重开必须带既有 tabs/active 总账）· `sidebar.right.tab` 追加位（宿主接受、框架消费——注册件各成一 tab，标签暂取件名）；**R188 预览 tab（2026-11-23）**：右栏 tab 新增官方内置 kind `preview-file` / `preview-image`（`ctx.preview.open` 按 `settings.ui.preview` 路由；文件 tab 只存 rowId/path，正文由行数据现场解析）；**R190 预览缝已生效（2026-11-23）**：`sidebar.right.preview.<后缀>` 渲染挂点接通——官方内置预览体（同一 `PreviewBody`）显式注册在通配键 `sidebar.right.preview.*`（与第三方同一条 `webUiModule` 注册路径），解析 = 最长后缀（复合后缀支持）→ `*` → 代码兜底；预览键全族 single 占用；件形状 `PreviewView` = `{ctx,target,ext,row?,read()}`；`read()` 走工作区文件读取 `GET /api/sessions/:id/file`（会话 + 路径，cwd 围栏 + realpath；文本 1 MiB 截断 / 二进制 base64）——行在窗 = 行快照、行出窗 = 当前磁盘文本；批 C 余项（第三方 UI 装载通道 / 插件管理面 / useResource / listPlugins / D-048 确认卡）不变；**D-108 消息图片画廊已生效（2026-12-24）**：`conversation.images` 官方画廊件注册为默认件（module.ts 插件通道 + host.ts 安全模式双通道同灌）——消费点 = 用户消息附件行（媒体缩略块经槽显示；原 assistant 行消费无附件数据、缝零注册零数据为假缝，随批搬正），件形状 `ConversationImagesView` = `{ctx, attachments}`，消费取第一件，第三方 `replaceSlot` 顶替、卸载 / 槽缺席回落内置体；预览桥同批：`read()` 对 `attachments/<id>/` 前缀路由 `GET /api/sessions/:id/attachments/:id/content`（workspace 读撞 cwd 围栏）；**D-109 零件槽已生效（2026-12-27）**：`ui.*` 七名宿主词表接受（字面量从 foundation 名册 `UI_PART_SLOTS` 导入——全部 single）+ `foundationModule` 双通道注册（webUiModule 插件通道 + host.ts 安全模式）+ 官方消费点全走槽上解析（settings 下拉/版本切换/确认弹窗、composer 思考档/goal 确认/状态盘、conversation 工具行 chrome 十一件/copy-button 四处/ask-user 折叠行/子代理状态盘/审批卡折叠行/diff 行渲染四处、宿主 markdown 代码块复制钮经 mdOpts.parts 注入槽表）——真包活体=replaceSlot 换 `ui.select` 全产品下拉齐变 + 换 `ui.row-chrome.tool-row` 工具行 chrome 全族换装 + 停用回落官方；
- **keyed 词表按前缀识别（D-057）**：`tool.call.view.` / `approval.view.`（E6）/ `sidebar.right.preview.` / `ui.reply-fence.`（D-110——后缀 = 围栏语言词，全族 single 占用）前缀合法、后缀自由（工具名 / 扩展名 / 语言词——含插件自家工具名与标记名）；`sidebar.right.tab` / `turn.tail` 是追加位非 keyed（`registerSlot` 多件共存，`order` 排序）；**`composer.takeover` 是 chain 槽**（条目按 `id` 顶替，`priority` 升序选举，不走 keyed 前缀）；**`composer.bar` / `composer.model` 是 single 子槽**（`registerSlot` 认领/顶替、卸载回落，同一时刻一位占用）；`composer.left` / `composer.right` / `composer.dock` 是 list 追加位（`order` 排序）；**词表外（含别的宿主名）一律告警并丢弃**（现无「别的宿主词表静默忽略」两级区分）；
- **区域替换（D-043）**：`replaceSlot(name, component)` 替换该区域的官方默认件；同区冲突报错（D-022 同款）；没装东西的框**收起**（不渲染不占宽，不留空白）；装法可自定义（件挂哪个槽可配置）；`layout` 槽替换 = 整页重排（风险标注见挂载点词表块）；
- **keyed 槽占用语义（D-057 / R190）**：官方内置件默认占用（工具卡 / 审批卡各有官方默认实现——E5 起工具卡官方默认实现 = per-tool 卡真实注册进缝、E6 起审批卡同款八键注册，均非代码级 fallback；**预览缝 R190 起同款**：官方预览体显式注册在通配键 `sidebar.right.preview.*`，解析 = 文件名最长后缀匹配（`tar.gz` > `gz`）→ `*` → 代码内最终兜底；图片无扩展名只落 `*`）；插件 `replaceSlot` 顶替，卸载 / 停用自动回落官方；同 key 第二家顶替 → 报错不装载 ＋ 告警（与 D-022 唯一占用、D-048 回落官方同语义）；**预览键全族 single 占用（R190）**——`registerSlot` 与 `replaceSlot` 都走认领/卸载回落，一个后缀一位实现，第二家第三方冲突（消灭 keyed 追加 `[0]` 赢的静默歧义）；**注册口归一（R191）**——预览键先归一再进登记簿（后缀小写、去前导点、空后缀归并为 `*`）：`MD`/`.md`/`..md` 落同一规范键当场报冲突、空后缀与 `*` 同键（官方在位 = 顶替语义），占用判据与解析键空间一致；件渲染崩溃由 SlotBoundary 隔离并回落官方体；`conversation.images` 同理可顶替；`turn.tail` 纯追加（`registerSlot` 多件共存，`order` 排序）；**安全模式**（双击 Alt / `?ui=safe`）不装载第三方件；官方默认件同形注册进行级缝（`defaultParts` + `defaultToolViews` + `defaultApprovalViews` + `defaultPreviewViews` + `composer.bar` + `defaultComposerSeats` + `defaultChainEntries` + D-109 `foundationModule`（`ui.*` 零件七名）——不是「缝收起」）；`sidebar.right` 官方默认件 = tab 框架（ZCode 式 tab 条 + 加号 / 下拉列已注册面板——dsh tab 注册制 extension 优先 builtin 行为层，v1 简化：插件 tab 追加共存，preview 的 keyed 顶替缝同一语义）；顶替 `sidebar.right` 本体 = 整条右栏替换（tab 框架一并换）；
- **标准件出口（D-043）**：官方界面件（**整页框架件** / 会话列表 / 对话面板 / 输入框 / 审批卡…）经宿主标准件出口（import map，与 react 同口子）供插件 import——同一份同版本件，插件间禁止私拉直连；件与**会话上下文**一起给（承重缝，M3 定稿）；插件可 import 官方件复用（站在官方件上写自己的），不强制从零造；
- **官方界面 = 真插件（D-043）**：`plugin-web-ui` 一个包装下整页框架（`layout` 槽）与各件、各占各槽；与社区插件同一条注册路径；内圈 UI 槽位**不给关、不提供版本钉**（D-016 机制，装配层规则）；三级后手 = 槽位级自动回退 → 双击 Alt 安全模式 → URL `?ui=safe` 兜底；
- **位置申报（D-031 / D-033 / R202）**：`ui.slots` 可选；宿主装载 UI 模块后把 manifest 声明与实际注册双向比对——未知挂载点丢弃并告警、声明了没注册（死声明）/ 注册了没声明（漏声明）告警，**只告警不阻断**；运行时 `registerSlot` 仍是唯一权威（D-085）；
- **错误与隔离**：未知挂载点 / 重名 / 模块加载失败 → **不挂该 UI 并告警**，其他槽位与宿主照常；插件列表标黄；`ui.slots` 与实际注册不一致 → 告警但不阻断（D-031）；
- **安全口径**：同源同权限，**不是安全边界**；门面不提供凭据、文件、进程能力；插件来源仍限"用户自己装的 / AI 创建的"；**不求值源码**（无 `new Function` / eval）。

**UI 宿主门面 14 方法（D-028 12 个 ＋ D-042 subscribe ＋ R190 readWorkspaceFile；另含可选 `tokenizeCode?`，不计入这 14 个）**：

| 组       | 方法                          | 语义                                                                                                                                                                                                                                                                                |
| -------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **对话** | `sendPrompt(text)`            | 把一句话作为用户提问送进中柱（与手打同一条路），返回 `{ messageId, sessionId }`；`messageId` 为 null = 未排队、直接开跑（发送失败走 Promise reject）                                                                                                                                |
|          | `subscribe(filter, cb)`       | 订阅本会话行帧流（含流式增量）；`filter = { sessionId?, types?: Row.kind[], turnId? }`；**R202 完整落码**：types 只看行帧、turnId 过滤行帧与 state.updated；每订阅者一条有界队列（cap 256，满则先同步冲刷）/ 16ms 攒批 / 连续 delta 合并 / 结构·状态·快照帧必达（D-042 细则见下节） |
|          | `onTurnFinished(cb)`          | **R202 语义升级 / R203 排队回执**：只认当前会话 + 自己成功 `sendPrompt` 发起的回合；busy→false 触发一次，按下方终局映射投递；`sendPrompt` reject → `submit_failed`；排队条目经账本 `user/message.queueId` 回声对回（D-086）；返回 `Disposable`                                      |
|          | `prefill({ text })`           | 把引导语回填输入框，不发送；**D-092 接线**（草稿为空才回填并聚焦，已有草稿不覆盖；首个消费者 = 手动压缩入口交 `/compact`）；`chip` 参数与技能 chip 行为仍未落码                                                                                                                     |
|          | `renderMarkdown(text, opts?)` | 返回宿主同款、已消毒的 Markdown 元素；`opts = { streaming? }`；代码高亮自动（shiki），无 `highlight` 选项                                                                                                                                                                           |
| **数据** | `useResource(address)`        | 订阅实时数据，返回 `{ status: 'loading' \| 'live' \| 'failed', data?, text?, error?, updatedAt? }`；React hook 语义，仅 render 期调用（同地址共享 2s 泵、失败保旧）                                                                                                                 |
|          | `listPlugins({ category? })`  | **M3 实装**：只返回启用插件（`enabled` 恒 true），`category` / `filter` 未接，结果无 `category` / `broken` / `slotKinds`                                                                                                                                                            |
|          | `listDir(path)`               | 列目录（只限会话工作区内；隐藏项不返）                                                                                                                                                                                                                                              |
|          | `readWorkspaceFile(path)`     | 读工作区文件（R190；cwd 围栏 + realpath；文本 1 MiB 截断 / 二进制 base64——预览缝 `read()` 的宿主实现）                                                                                                                                                                              |
|          | `listSessionsByCwd(cwd)`      | **R202**：cwd 过滤 + 保留 `title` + 按 `updatedAt` 降序                                                                                                                                                                                                                             |
| **宿主** | `getSession()`                | `{ sessionId, cwd }`；无会话时皆 null                                                                                                                                                                                                                                               |
|          | `openInExplorer(path)`        | 资源管理器定位；仅桌面宿主可用，其他宿主返回 `false`（web 恒 false）                                                                                                                                                                                                                |
|          | `openPlugin(id, view?)`       | **M3 空实现**（打开另一插件的挂载面未落码）                                                                                                                                                                                                                                         |
|          | `getInitialView()`            | **M3 恒 undefined**（`view` 暂存 / 读后即焚 / 按插件隔离未落码）                                                                                                                                                                                                                    |

**双向事件流（D-042 修订 D-028 单向阀）**：

- UI 模块 → 中柱仍只有 `sendPrompt` 一条路（发起单口，避免双写）；
- AI → UI 模块开放**订阅**：`host.subscribe(filter, cb)` 收**本会话**行帧流（含流式增量）；`filter = { sessionId?, types?: Row["kind"][], turnId? }`——`types` 白名单只看行帧（snapshot 行同滤；`state.updated` 不受影响），`turnId` 过滤行帧且 `state.updated` 仅在 `lastTurnId` 匹配时投递；`sessions.changed` 只投给不带 sessionId / turnId 的订阅者；**不订阅不收**（订阅是显式 opt-in）；
- **背压（R202 落码）**：每订阅者一条有界队列（cap 256，满则先同步冲刷）；16ms 攒批；连续 `row.delta` 同 rowId+field 合并；结构 / 状态 / 快照帧必达（增量可并、终局必达）；订阅回调抛错只记日志，不拖死消费循环；
- `onTurnFinished` 保留为自己发起回合的便捷终局回执：只认当前会话、只投自己 `sendPrompt` 发起的回合；排队条目经账本 `user/message.queueId` 回声对回（D-086；删除 / 升格插话 / promote 的条目不投，重启前入队、断线重连前发起的也不补投）；
- **模型不知道 UI 模块存在**不变——订阅是宿主推给呈现层，事件不回注模型上下文；"UI 不是第二个对话窗口"的边界由**输入单口**守住。

**`useResource` 数据泵（D-028）**：

- 地址格式 `henira-data://<pluginId>/<mcpServer>/<tool>?args=<URL 编码 JSON>`；`pluginId` 必须是当前插件目录名；
- 只允许调用**同一插件 `mcp/` 里声明过的 server**（所有权闸，越权 403）；
- 宿主 2 秒共享轮询：同地址多 UI 共用一份泵、引用计数、末订阅者退订；
- 单次 30 秒超时、结果 200 × 1024 字符截断；失败保留上次数据（`status:'failed'` 但 `data` 还在）；
- `data` = 工具返回文本的 JSON 解析结果；解析失败时 `text` 保留原文。

**终局映射（D-028）**：

| 回合结束                   | `onTurnFinished` 投递                    |
| -------------------------- | ---------------------------------------- |
| 正常完成                   | `{ ok: true, text }`                     |
| 用户中断                   | `{ ok: false, reason: 'interrupted' }`   |
| 错误（模型 / 工具 / 网络） | `{ ok: false, reason: 'error' }`         |
| 提交失败 / 未进入回合      | `{ ok: false, reason: 'submit_failed' }` |

**更新生效（D-024 / D-028，2026-11-19 升级）**：UI 模块按**版本化 URL**（`ui/main.js?v=<version>`）装载——同版本内容不可变（D-024 保留），URL 即版本。停用 / 启用 / 换版（卸旧装新）= dispose 旧件 + `import` 新 URL + 重渲，**页面内生效、无需整页刷新**；宿主对第三方 UI 件的**重同步由 `plugins.changed` 信号帧驱动**（2026-12-31 轮询修复批：服务端在各管理动作成功处发全局帧，宿主去抖 250ms + 单飞拉清单比对 `fingerprint`；connected 帧也触发一次补齐断线期间错过的事件——此前为 2s 指纹轮询，已退役），目录出现新版本即自动重装。运行中会话的引擎件不变（新会话生效，§5）；不做文件级 HMR（同版本内容不可变）。版本钉已退役（D-112 批 1）：`settings.json plugins.<id>.version` 读侧忽略。

**生态兼容（D-019，定稿）**：格式采用行业标准，市面上现成的东西放进目录即可用——

- SKILL.md 对齐 Agent Skills 规范（agentskills.io）；
- MCP 走标准协议（stdio / HTTP / SSE）：npm 上现成的 server，在 `mcp/` 里填一行定义即接；
- 钩子读者兼认生态聚合 `hooks.json` 写法（一文件装多个钩子）；
- 模板变量兼认 `${CLAUDE_PLUGIN_ROOT}` / `${ZCODE_PLUGIN_ROOT}`（等同 `${HENIRA_PLUGIN_ROOT}`）与 `${CLAUDE_PROJECT_DIR}` 等（等同 `${HENIRA_PROJECT_DIR}`）；其余品牌前缀变量不做兼容（2026-11-12 明确）；
- **不做**：界面导入入口、后台扫描别家目录规整进插件体系；市场货架与 zip 暂存安装机器不建（D-019）。

## 5. 启停与生效粒度（D-016）

- 开关存 `~/.henira/config/settings.json` 的 `plugins.<id>.enabled`：**缺 key = 启用**，显式 `false` 才停用（形状见 [data-directory.md](./data-directory.md) §2.3）；
- **装配三步**（每次装配执行）：① 基础清单（项目 `henira.config.ts` 写了 `plugins` 听它的，否则出厂清单）② 加已装目录的插件（同 id 不重复算，同名项目盖用户级；**v1 只扫用户级 `~/.henira/plugins/`，项目级随装配②**）③ 去掉 `enabled: false` 的；
- **装了就生效（D-016 原话兑现；D-105 决定 7，2026-12-22 落码；「新会话生效」v1 妥协作废）**——三档：
  - **内容槽即时可见（两条安装口同权）**：技能 / 命令装完（安装回执非 `failed`）即刷读者件（`SkillsService` / `CommandService` 可选 `refresh()`：根重解 + 重扫）——会话内工具面经 `refreshContent` 刷本会话，设置页 / REST 面由宿主遍历在订**顶层**会话广播 `refresh()`（子会话不刷，同 `#markRemountPending` 口径；槽缺席 / 刷新失败不挡回执）——技能目录块每回合 `loop/pre-step` 重算、下一回合自动带上；命令面在下次 `/` 起手（或作用域激活）重拉可见；模型当回合即可 `skill` 加载新技能；
  - **装配态槽位随安装挂重挂（2026-12-22 整体审查补齐）**：非 engine 包带 `hooks/` 或 `mcp/` 槽时，`applied` 安装成功即 `#markRemountPending()`——这两类槽住装配（hooks 馈送 / MCP 声明），`refresh()` 送不到，唯一连接时机 = 装配重建（重挂并入前各受自己的确认闸：hooks 指纹 / MCP 指纹；`already-installed` 无变更不挂、引擎件 `awaiting-confirm` 走确认路自有重挂）；
  - **引擎件回合边界重挂**：放行卡放行 / 启停 / 卸载 / **选项写入**（2026-12-22 审查批——与 dsh HMR 配置活体刷新对齐）/ hooks·MCP 随包放行后，受影响的运行中会话在下一 `turn/end`（回合收口 = 无在飞工具调用，悬空引用异议以此接掉）**整体重建插件装配**——单会话软重启：会话账本 / 投影 / 身份零接触（`#buildHarness` 复用同一 onAppend 路由；session/created 不重发——SessionStart 钩子每会话生命周期一次）；**拆后建**（session.lock 排他写锁）；启动三闸 = 无在飞回合 + 队列空（冲完再挂）+ 不重入；构建内含 D-048 回落循环（目录件 start 抛错件级剔除重试）；重挂前置 = 管理动作成功点 `#markRemountPending()`（子会话不标——下轮 activation 本就新装配）；**两宿主同权（2027-01 SDK 缝批）**：SDK 嵌入运行时补齐同一台重挂机（`buildRuntimeHarness` 初挂/重挂一份构建 + `markRemountPending` 四动作同构 + 回执键改回无后缀——`*Restart` 三键退役留协议），server / SDK 行为一致不再有「新开会话才生效」的宿主差；
  - **回落走同一通路**：卸载 / 停用 / 崩溃同样重挂、回落官方实现、存量会话不断服（D-048 回落语义搬上活体）；
- **MCP 槽例外收窄**：插件启用 ≠ MCP 自动连接；首次连接或 `mcp/*.json` 变更需在管理面确认（D-030，✓ 已落码 D-064——指纹存 `settings.plugins.<id>.mcpFingerprint`，不符 = 不 spawn、工具不进注册表；确认后随回合边界重挂自动连接），确认前该 server 的工具不进注册表；
- 内圈 6 件（session / llm / tools / approval / loop / **plugin-manager**，D-105 决定 2——管理件自保护：不可被自己停用 / 卸载）与界面件 9 件（web-ui + ui-*）同属**壳核心**（D-112）：不可停用 / 卸载 / 整包替换——关了跑不起来 / 界面永不缺席；
- 换官方件的现行路（D-112）：外圈 21 件 = 卸旧装新（npm 第二来源，§6.5）；槽级覆盖走 §7.4（事件盖 / 跨包盖 / ui.* 零件槽）；开发者自定装配清单仍可写 `henira.config.ts`。
- **替换粒度 = 整份清单**（D-022）：想改默认清单用 TS 表达式（`defaultPreset.filter / map / [...spread]`，范例见 [interfaces.md](./interfaces.md) §config-loader）；不设按 id 的补丁语法；同一槽位两个插件 = 内核报错，不静默后者赢。
- **用户包替换官方插件（D-048）**：**确认卡范围 = 任何带 `engine/` 的包首次生效（及版本升级）都弹卡**（2026-11-19 统一，见 §4 安全规则）；本段描述同 id 替换官方的**额外**语义——包 id 与官方插件相同且带 `engine/` → 卡上写明替换谁（**版本升级重弹**、同版本只一次，确认记录存 `settings.json plugins.<id>.confirmedVersion`）；确认才装载，拒绝则官方照常；生效后管理面显示"已被用户插件替换（来源 + 版本）"（显示随替换小批落码，见状态模型注）。优先级 = 项目插件 > 用户插件 > 官方 npm。装载失败 / 运行崩溃 → 标损坏 + 告警 + **自动回落官方实现**；关掉 / 删掉用户包，官方自动回来。官方插件包（含内圈 6 件，D-105）同一套规则，无特例——一般情况下没人去换，但要能换（同 id 整包替换的行级覆盖承接见 §7.1 注）。同 id 纯内容包（无 `engine/`）不构成替换（D-032 照旧）；不同 id 注册与已启用插件同名工具 → 报错不装载、提示先关官方。**替换粒度两级（D-049）**：换工具件（只换一盒工具）或换服务件（整个换能力实现、注入它的工具件全体跟着换），同一套确认卡与回落；
  > **D-112 修订（2026-12-31 批 3，翻案留痕）**：同 id 整包替换通道已连根退役——内圈 6 同 id 一律拒装、外圈 id 换装 = npm 卸旧装新走确认卡（§6.5）；本段为 D-048 历史设计记录，现行生效部分 = 确认卡范围 / 装载失败回落 / 优先级与同名工具拒装语义。
- **服务件的开关与失效（D-049）**：关掉 / 换掉一个服务件，注入它的工具件自动不装载并告警（如关掉 fs 服务 → fs-tools / fs-search 全体缺席，模型少一组工具，系统照跑）；同 id 服务件替换走 D-048 确认卡，实现全体跟着换；
- **引擎代码依赖（D-048）**：`engine/` = 标准 Node 包目录，零依赖单文件，或有依赖 `package.json` + `node_modules` 皆合法；安装 = AI 经 shell 工具跑 `pnpm install`（走既有审批链，用户看得见命令），装载器零安装机器；`pnpm-lock.yaml` 随 `engine/` 走。**分发 / 备份不带 node_modules**——它是可再生的运行件而非数据（package.json + lockfile 照单重建），且原生二进制跨平台拷贝会坏；到场由 AI 照 lockfile 重装一次即复原，缺依赖装载失败 = 标损坏 + 告警 + 同 id 替换场景自动回落官方（四闸既有规则），AI 即安装器。**硬规矩：`@henira/kernel` / `@henira/protocol` 不进依赖表**——一个 harness 只能有一个内核实例，自带副本必炸；宿主经 import map 注入唯一实例（与 `ui/` 的 react、D-043 官方界面件出口同一口子）。

**插件状态模型（2026-11-19 定稿；2026-12-01 对齐代码；D-112 批 4 补壳核心/来源/包根〔versionDir〕字段——`GET /api/plugins` 返回 `PluginState`，实现见 `packages/config-loader/src/discovery.ts`）**：

| 字段         | 取值                        | 含义 / 进入条件                                                                                                                 |
| ------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `source`     | `official` / `managed`      | 来源：官方件（壳核心静态行 + 盘上外圈官方件）/ 用户目录件（管理面按 locked + source 三组分组）                                  |
| `locked`     | `true`？                    | 壳核心锁（D-112 批 4）：内圈 6 与界面件 9 的锁定行恒 true——不可停用 / 卸载；盘上行无此字段（同 id 撞内圈/界面件拒装）           |
| `origin`     | `npm` / `ai`？              | 安装来源章（D-112 批 4）：settings.plugins.<id>.origin 合并；缺省 = 手工放目录（读面显示「本地」）                              |
| `versionDir` | string?                     | 盘上包根（= `plugins/<id>/`，D-112 一盘一份单一真源；壳核心静态行无盘上目录不落键）                                             |
| `forms`      | `engine` / `ui` / `content` | 包内形态（可多个）                                                                                                              |
| `enabled`    | boolean                     | `settings.plugins.<id>.enabled` 缺 key 或 true；**只是保存的选择，不表示加载成功**                                              |
| `state`      | `loaded`                    | 本会话装配成功（引擎件 `.use()` / UI 模块 `apply()`）                                                                           |
|              | `disabled`                  | `enabled:false`，未参与装配                                                                                                     |
|              | `awaiting-confirm`          | 带 `engine/` 且 `confirmedVersion` ≠ 当前版本（D-111 放行卡）                                                                   |
|              | `failed`                    | 装载失败；`reason` ∈ 清单坏 / 入口坏 / 依赖缺 / inject 无提供者 / 版本不符 / 同槽冲突 / 运行崩溃——**跳过该件 + 告警，其余照常** |
| `reason`     | string?                     | 仅 `failed` 时的可读原因                                                                                                        |

- **包目录在盘上（installed）不是 API 状态**：目录存在且清单合法才进入 `PluginState`；坏清单只出现在告警里。
- 详情读面字段随快照一并给：`ui?` / `mcp?` / `mcpFingerprint?` / `hooks?` / `hooksFingerprint?` / `skills?` / `commands?` / `themes?` / `locales?` / `sections?` / `patches?` / `overridden?` / `tools?` / `services?` / `inject` / `warnings`（形状见 `discovery.ts`）。
- **`replaced`（用户包顶替官方）已随 D-112 批 3 连根退役**（D-109 整包替换通道拆除——外圈换装走 npm 卸旧装新，槽级覆盖走 `patches` 读面）。

**enabled ≠ loaded**：开关只记"想不想用"，管理面另列装载状态与失败原因；停用不影响已装文件（卸载才是删目录）。

### 5.1 放行卡：三闸合一，对话单点确认（D-111，2026-12-29 定稿即落码；批 1 `3aa8f62` CI 绿；批 2 `023f8af` 推 main；**活体六幕全过（2026-12-29 真浏览器真模型）**，活体抓真 bug 两已修：主动挂卡 asked 缺 callId 静默死、decided 回合闸拒孤儿答复——store 闸认账内挂起 asked 放行 + 行为锁；2026-12-30 定向审查批：批旧放新防线 release(id, expected) + 主动卡答案链/扫描路告警 + henira-doc 四处旧世界指引改真话）

**现状痛点**：引擎代码（`confirmedVersion` 版本指纹）、钩子（`hooksFingerprint` 内容指纹）、MCP（`mcpFingerprint` 内容指纹）三道确认各自独立、全部挤在设置页——一个全功能插件最多三处三点击，且确认按钮给不懂代码的用户提供不了真实知情。dsh 对照（tools.ts:89/:106-111）：单层信任门——`plugin_manager` 每动作逐次审批、装/升级即生效、版本升级重问、无装载期二次门。

**用户裁决链（2026-12-29 三轮，逐字入档）**：①点击次数与 dsh 对齐（每次安装/升级只问一次）；②设置页「确认并启用」按钮砍掉——「用户看到这个并点启用也没啥作用，用户也不懂」，知情发生在对话里（AI 能用人话讲清插件干嘛），确认就在对话里；③拒绝后插件躺着不可用，复活=跟 AI 说一声；④日常启停开关保留不动（本节改的只是代码放行门）；⑤纯界面包零弹卡照旧。

**决定**：

1. **一张放行卡承载三闸**。卡上人话清单：引擎段=**清单可读字段**（代码路径 / 依赖 / 盖谁声明 `patches`——tool/service/event 三类、core 点名心脏槽；原 `replaces` 声明已随 D-112 批 3 退役。**不预列工具名**：枚举注册面须先执行引擎代码，「未放行先执行」违背门义；工具名放行后管理面可见）、钩子几条（事件 + 命令摘要，文件可读）、MCP 几个 server（名 + 工具数，文件可读）、来源（workspace AI 自建 / 本地目录）；升级场景加 from→to 变化对照。一次确认同时写三份放行记录（`confirmedVersion` + `hooksFingerprint` + `mcpFingerprint`，存储形状不动，读取逻辑不动）。装载期任一指纹不符 → 整包 `awaiting-confirm`（现状 fail-closed 语义不变：引擎不装载、钩子不馈、MCP 不连、内容件可见）。**批旧放新防线**（2026-12-30 审查批）：放行落账前现扫重算预览与卡上所见比对（`release(id, expected)`），不符 = fail-closed 不写放行记录、decided 按 `unavailable` 落账——卡挂起期间包被升级时「批的是卡上旧内容、放行的是盘上新代码」的跨时刻漂移不可达，新版本下一回合按新 id@version 重弹新内容卡。
2. **卡的实现 = 骑 approval 交互，协议零新面**（2026-12-29 对码定稿）：工具内 `interaction.ask({kind:"approval", toolName:"plugin_manager", args:{action:"release", pack:<预览载荷>}})` + 先落 `approval/asked` 账本行（ask_user 的 append→ask→settled 同款 pattern）——交互 union / 账本行 / 徽标计数 / 键盘 Enter-Esc / 断线恢复 / 审计**全部现成**；UI 仍是审批卡，批 2 给 approval-preview 加 `action:"release"` 专用渲染（E6「args 完整透传、预览窄化归 UI」的既有扩展点）。键盘 Enter=确认放行、Esc=拒绝保持待确认。触发器两种：**安装/升级拷贝完成后工具内自动弹**（`installFromDirectory` 成功 → 放行预览非空 → 卡挂起等答案，install 工具的结果在答案后返回）；**awaiting 包上模型 `action:"confirm"` 弹**（见 4）。**与权限模式无关**——full 模式也弹（它是唯一的门；对 dsh 的一处有意偏离：dsh 全自动模式下 plugin_manager 静默，理由=我们砍掉了设置页按钮后此卡是唯一人类放行点）。
3. **安装动作免薄审批 = `approval/request` 缝监听器**：`plugin_manager` 工具分类与动作面**零改动**（`isConcurrencySafe` 是全工具粒度，动它会连坐 enable/disable/remove 的逐次审批）——由官方缝监听器对 `action:"install"` 返回 allow（政策位声明：拷贝无执行无副作用面，真门=放行卡），判定链 seam allow → 免答卡直接执行。ask 模式下用户全程只见一张卡，点击数=dsh。
4. **模型 `action:"confirm"`（新）**：对盘上 awaiting 包发起放行。**模型无权静默放行**——confirm 动作同样经缝监听器免薄审批、工具内必弹放行卡（一次点击）。「用户明说启用」的落地形态=用户在对话里说「启用 X」→ 模型调 confirm → 卡弹出 → 用户点一下。防注入：任何模型发起的放行都必须经过这张卡，无一例外。
5. **漂移主动可见**：无人问询的变更（指纹不符 / 手动放目录 / 钉版本切到未放行版）→ 包 awaiting，**下一次受影响会话回合开头主动弹一次放行卡**（loop pre-step 挂起，每段 awaiting 幕账本去重，不重复骚扰）；用户不点就保持不可用（裁决③「大不了插件用不了」）。
6. **设置页砍全部确认按钮，REST 三端点直接退役**：列表行与详情页的「确认并启用」、hooks/MCP 分项确认按钮全删；保留「待确认」徽标 + 状态行人话（「代码等着确认——在对话里跟 AI 说一声，或重新安装」）。`/confirm` `/confirm-mcp` `/confirm-hooks` 三端点退役（SDK 零消费者已核；**不设合并新端点**——设置页无按钮后 REST 面无消费者，放行唯一入口=对话卡，无消费者的端点不出生）。开关拨到开 ≠ 放行（开关只记 enabled，awaiting 包开着也不跑——状态行解释，防开关变相成为不懂的确认钮）。
7. **迁移与继承**：已放行插件三份记录原样有效、重启无卡；现存 awaiting 包（如 memory-anchor 1.1.0）在新机制下走同一张卡。生效时机照 §5 回合边界重挂不动。

**判据（活体六幕）**：①新装带引擎+钩子+MCP 的包：对话一张卡一次点击 → 三闸全开；②拒绝 → 包 awaiting 不可用、设置页无按钮，AI confirm → 卡再弹 → 放行；③升级换版 → 卡重弹列变化；④无人问询改文件 → awaiting + 下回合开头主动弹卡；⑤纯界面包全程零卡；⑥已放行老包重启无卡。

**批拆分**：批 1 宿主语义（release 预览 API + 放行卡交互 kind + install 工具改分类 + confirm 动作 + 端点合并 + 回合开头待放行弹卡 + 单测）；批 2 前端与收尾（放行卡 UI 渲染 + 设置页砍钮/状态行 + locale 词条 + 文档回写 + 活体六幕 + gate/CI）。

**非目标**：市场 / 签名 / 沙箱边界不动；不做「永久信任此发布者」；不改启用开关语义；不改 henira-doc 教学（安装流程对模型侧无变化，`nextStep` 静态码表照旧）。

## 6. AI 创建、更新与管理

### 6.1 创建（M7 / D-105）

- **AI 只写 workspace，安装口搬运**（dsh 同款铁律）：AI 在 workspace 造 npm 形状包（§3），`plugin_manager` 工具 `action:"install"` 一次审批完成拷贝安装（§2.1）；用户手动放目录仍合法（D-017）。落盘后按 §5 装了就生效（内容槽即时可见；引擎件确认卡放行后回合边界重挂）；
- 内容包 = 素材槽位 + 可选代码槽（`ui/` 界面模块、`engine/` 引擎模块，见 §4）；带 `engine/` 时首次生效前管理面弹确认卡（D-048）；
- 创建载体 = 本文档（规范）+ **henira-doc 产品知识技能**（随 `plugin-skills` 包以随包技能发布，D-026 / D-105 决定 4 / D-107 合一并扩面）：**henira-doc**（一个入口两件事——答 Henira 本身的产品事实（挂载点词表等知识侧）+ 教造整包 npm 形状（创建侧：薄入口按任务分篇 + 一页纸交付工作流 + 整包可拷模板；装完的包即首个预览、禁先做 mock 壳））与 **skill-creator**（瘦身：只教造单个 SKILL.md，裸放 `.agents/skills` 或包内槽）；
- 设置页不提供市场 / zip / 外部目录导入入口（D-019）；也没有 `henira plugin add` 安装命令——安装 = 设置页「添加插件」/ 会话内工具 / 手动放目录（§2.1）。

### 6.2 更新

- **换版本 = 卸载删了重装**（D-112 修订，D-024「多版本共存可回滚」翻案留痕见其修订行）：一盘一份一版本——装新版本前先删旧版本目录（装新删旧，dsh 同款）；同版本重装内容一致 = `already-installed`（无变更）、异内容 = `[version-conflict]` 拒绝（版本级不可变 D-024 保留）；回滚 = 重装旧版本号；
- 官方外圈件更新 = 更新检查逐包看 npm 上有没有挂新版本且 `engines.henira` 兼容当前宿主——**只有真改了的件亮更新**（独立版本制，D-112）；AI 发起走放行卡，设置页手点免卡；
- `settings.json plugins.<id>.version` 版本钉已退役（D-112 决定 6 / 批 1 落码：REST `PUT :id/version` 删、设置页版本下拉退役为只读、读侧忽略该字段）；
- 生效照 §5 装了就生效：内容槽装完即时可见；引擎件放行卡放行（版本升级重弹卡）后回合边界重挂；UI 模块按版本化 URL 免刷新重装（见 §4"更新生效"）。

### 6.3 创建技能的内容要求（D-105 决定 4：组织方法论八条，2026-12-22 落码进双技能）

创建技能不是字段表，组织照 **渐进披露**（dsh-doc 全 18 篇亲读提炼——学原则不抄结构）：

- **薄入口**：frontmatter 触发条件 + 读 / 写两态显式声明（加载不授权改文件）+「任务 → 读哪篇」表——按需读单篇不全文加载；
- **一页纸交付工作流**：最小可跑版先行；**装完的包本身即首个预览（禁先做 mock 壳 / 预览页 / 截图脚本——mock 页截图不是验证）**；安装回执定生死不看日志猜；修到能用即收工禁投机变体；交付报告三件套（位置 / 验证状态 / 每次省略的解释）；
- **降级路成文**：管理工具不在场 → 收尾包目录引导走设置页「添加插件」，不许改配置挣工具；
- **模板 = 整包可拷的最小可跑件**（拷 workspace 改、禁原地装，部件配省略路径教法）；
- **禁令必配替代路**成对出现；**排查知识住 henira-doc 排查篇（checklist）**（不设第三修复技能——dsh 造 / 修分设的前提是其 semver 升级机器，我们没有）；
- **三档澄清**（保留）：强信号直接映射（零提问）；偏好型歧义合成一问问全；私有参数（服务器地址 / token）必问，不许编占位；
- **安全告知**：创建 hooks / mcp 时说明事件、命令、连接目标与权限（D-030）；引擎件交代（D-048）与优先 `inject` 官方服务（D-049）条款保留，随 pack-format / checklist 篇落。

### 6.4 插件管理面（D-029）

- **「添加插件」按钮（M7 / D-105 决定 2——D-029「不设安装按钮」翻案留痕；D-112 改口）**：行内表单收 **npm 包名或 GitHub 地址**（npm 名 `@henira/*` / 第三方名；GitHub 拉取批起同框亦收 `github:用户/仓库` 简写与 GitHub 网页链接——同框同通道，Git 源装默认分支、`#ref` 钉版本；原「本地目录绝对路径」表单退役，与 npm 门同批切换——先开新门再拆旧门）→ 安装管线（§2.1，含 engines 预检与装新删旧）→ 回执 `application` 分支显示；与 **plugin_manager 会话内工具**共用同一安装实现（宿主 pluginAdmin 缝 / config-loader install.ts 一份操作两个调用面——存量 plugins REST 亦同源）；市场 / zip / 外部目录导入不做（D-019 边界不变）；
- **列表三组分组（D-112，2026-12-30 用户裁定）**：①**壳核心组**——内圈 6（session/llm/tools/approval/loop/plugin-manager）+ 界面件 9（web-ui + ui-*），卡片照画、信息照给（名称/版本/描述/贡献点），**灰锁只读**：开关锁死、无卸载钮（不可停用/卸载/删；内圈 6 现状锁的延续 + 界面件从隐身改显示=对 dsh HIDDEN 的有意偏离，理由=可见性）；②**官方自带功能件组**——外圈 21 件，可停用可卸载，带单件更新徽章（独立版本制下只亮真改了的件，D-112）；③**用户安装件组**——AI 创建 / 本地放置 / 将来市场下载，每行带来源小标，按安装时间排序；app 本体包（cli/server 等宿主件）不是插件，不在任何组显示；
- **列表 / 详情**：id、名称、版本、启用状态、**装载状态（`loaded` / `failed{原因}` / `awaiting-confirm`，见 §5 状态模型）**、槽位/贡献点清单、失败原因；hooks 的 `event` / 命令、mcp 的连接目标必须在详情可见；坏插件不挡启动，但列表可见告警；
- **启用 / 停用**：`settings.json plugins.<id>.enabled`（缺 key = 启用）；
- **版本**：显示当前生效版本（一盘一份一版本，D-112；「多版本切换」随多版本目录收敛退役，换版本 = 卸了重装，§6.2）；
- **卸载**：删除 `plugins/<id>/`；**壳核心拒绝（返回 `"official"`），外圈官方件与用户件可卸**（D-112）；默认保留 `plugins-data/<id>/`，显式勾选才删；
- **数据区**：显示占用，可单独删除；删除需二次确认；
- **边界**：只操作 `~/.henira/plugins/` 与 `~/.henira/plugins-data/`（项目级同理），拒绝路径穿越；不做市场 / 导入（D-019；npm 包名通道 = D-112，非导入）。
- **放行卡与"被覆盖"显示（D-111 / D-106）**：AI 发起的安装/升级/卸载/换装过对话放行卡（卡上预览 vs 盘上现扫比对，用户设置页亲手操作免卡，D-112）；带 `engine/` 的包首次生效（及版本升级）必经卡；官方件被槽级补丁覆盖后显示「**被覆盖（来源 + 版本）**」（D-106 双向可见）——整包「已被替换」显示随 replaces 通道退役（D-112）。
- **创建入口（M6 skills 批，skills.md §5）**：管理面「创建插件」按钮 = **prefill 引导**（把「帮我创建一个插件，需求是：」回填输入框、关设置弹窗，发送由用户点——D-092 口径，非安装器 / 非直发）；创建知识住 `henira-doc`（整包+产品知识，D-107 合一）与 `skill-creator`（单技能），D-105 决定 4 / D-107；

### 6.5 官方件第二来源与壳核心（D-112，2026-12-30 定稿）

官方件 + 界面件分两层（官方 27 件 = 内圈 6 + 外圈 21；界面件 9 同属壳核心），「不可卸」的理由从此只有一条：**管理需要/自指**（卸了它 = 断了管理别的插件的手），不再有「卸了装不回来」。

**两层版图**：

| 层               | 件                                                                                                                                        | 住址                                  | 待遇                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------- |
| 壳核心（随宿主） | 内圈 6：session / llm / tools / approval / loop / plugin-manager                                                                          | node_modules（app 依赖，随壳同号）    | 不可停用 / 不可卸载 / 不可整包替换              |
| 壳核心（随宿主） | 界面件 9：web-ui + ui-foundation / attachment / composer / conversation / approval / settings / shell / sidebar                           | node_modules（随壳同号）              | 不进装配开关面；管理页**显示+锁定**（D-112 起） |
| 外圈安装件       | 21 件：fs 族 5 / web 族 4 / breaker / ask-user / compaction / mcp / subagent 族 2 / todo / goal / skills / commands / hooks / attachments | `~/.henira/plugins/<id>/`（唯一住址） | 可停用、**可卸载、可装回**（npm 第二来源）      |

**生命周期**（外圈安装件，全走 §2.1 安装管线）：

- **装**：npm 包名或 GitHub 地址 → 拉取 → engines 预检 → 拷贝进包目录（`plugins/<id>/`）→ 放行卡（AI 发起）/ 直接生效（用户手点）；
- **卸**：删 `plugins/<id>/` 整目录（真删代码），`plugins-data/<id>/` 保留；**想回来 = 从 npm 重装**（官方重装路径全走 `@henira/*` scope，scope 所有权 + 账号 2FA = 现阶段防伪，签名后议）；
- **换**：装同 id 新版本 = 先卸旧再装新（装新删旧，盘上永远一份）；换第三方实现同 id = 同一条路；
- **恢复默认**：一条命令按预设裸名清单重装外圈件（解析当时最新兼容版，不钉版本号——dsh PROFILE_TEMPLATES 同形状）；
- **首次启动**：宿主不再随带外圈件（cli 依赖清单除名）——按预设裸名清单拉件；缺件降级启动（app 能开、逐件告警点名、对应功能缺席不崩）；
- **门**：AI 发起的装/卸/换装过对话放行卡（§5.1，D-111 防线照旧）；npm 来源官方包不写免卡特例。
- **变更通知（2026-12-31 轮询修复批）**：装 / 卸 / 换 / 启停 / 选项写入 / 放行成功处发 `plugins.changed` 全局信号帧（SSE `/api/events`，与 `sessions.changed` 同纪律——无载荷、专用扇出方法、失败路不发；server registry 与 SDK runtime 两宿主同形，2027-01-01 审查批补齐 SDK 侧——此前只有 server 发，界面跑在 SDK runtime 上时设置页永不跟手）；**盘上直写**（git pull / 文件管理器往 `plugins/` 丢包、手改 `settings.json`——绕过 REST 的真实路径）由服务端**盘上哨兵**兜底：有 SSE 订阅者时每 2s 本地 stat（dsh client-hmr 同形，零网络不读内容），**采样面 = 清单读面同判据**——可见目录（点开头的安装暂存不算）里有 `package.json` 的插件位 + `settings.json`，顺着链接读；变了才发同一帧（审查批前记根目录 mtime、按目录项类型筛：安装暂存的增删每次安装白报好几帧、链接进来的插件目录换版本漏帧）；宿主自己改盘（REST 路径）时哨兵重记基线不重复发；消费者（设置-插件页清单、宿主第三方 UI 件重同步）按「装载一次 + 信号驱动重载」消费，去抖 250ms + 单飞 + 失败保旧不自动重试；**重连补发**（审查批）：全局信号帧 volatile 断线不补、`connected` 又不投递给订阅者——宿主在重连那一刻向本地订阅者补发两种全局信号各一帧，消费者不必各自处理重连（interfaces.md「全局信号帧的重连补发」）。此前三处 2s 轮询（宿主指纹轮询常驻 + 设置页清单 / web 源各一）退役；web 源清单改为进页一次 + 本页每次写入后定点重拉。
- **发版（发版链，D-112 批 5 落机器，2026-12-31）**：changeset fixed 组 = 壳（宿主 7 + 内圈 6 + 界面件 9，22 包同号——engines 门对比的宿主号 = server/sdk 包版本，必须同号漂移）；外圈 21 各自挂 changeset 独立走版（「改了哪个发哪个」）；CI changeset 闸拦「动公开发布包不挂 changeset」的 PR（独立版本制下漏挂 = 真漏发，scripts/check-changesets.mjs）；外圈件与 henira-doc 模板声明 `engines.henira`（现 ^0.4，随宿主版本线走——0.5.0 ritual 与壳版本号同提交翻 ^0.5）。

**设计依据**：外圈件不可卸曾是「没有第二来源」逼出的物理妥协，不是设计判断——npm 通道一开，约束自消失；「同 id 两份并存」状态空间整体删除（D-109 replaces 机器退役），双行怪状 bug 族与批旧放新漂移温床连根拔；复杂度净减（拆整包替换机器 > 加 npm 安装）。有意偏离 dsh 三处见 D-112（界面件不隐身 / 版本制两层 / 信任门更厚）。

## 7. 同名覆盖与宿主槽位（定稿）

### 7.1 同名覆盖（D-032）

统一链（所有具名内容）：

1. **项目独立定义**（项目 `.agents/skills`、项目 `.henira/agents`）
2. **项目插件槽位**（项目 `.henira/plugins/*`）
3. **用户独立定义**（`~/.agents/skills`、`~/.henira/agents`）
4. **用户插件槽位**（`~/.henira/plugins/*`）
5. **官方随包**（官方 npm 包内的 skills / commands / agents）

| 类别     | 顺序                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 技能     | 项目 `.agents` > 项目插件 > 用户 `.agents` > 用户插件 > 官方随包                                                                                                                                                          |
| 命令     | 项目插件 > 用户插件 > 官方随包（没有独立命令根）                                                                                                                                                                          |
| 子智能体 | 项目 `.henira/agents` > 项目插件 > 用户 `~/.henira/agents` > 用户插件 > 官方随包                                                                                                                                          |
| 同名插件 | 项目内容包 > 用户内容包；**壳核心 15 个 id（内圈 6 + 界面件 9）保留**——装同 id 拒装（[official-collision]）；外圈官方 id 不保留——盘上同 id = 换装（一盘一份，npm 卸旧装新 §6.5）；整包替换通道与多版本目录已随 D-112 退役 |

- **同层多插件同名**：按插件 id 字典序，靠前者赢，并告警；要覆盖就改 id / 名字；
- **项目级状态（v0.1.0）**：上表是完整设计目标；**v1 只扫用户级 `~/.henira/plugins/`**，项目级插件随装配②落地（§2），落地前项目层不参与装配；
- 同名比较**不区分大小写**（与 Windows 文件系统一致）。

### 7.2 宿主槽位词表（D-033）

- **v1 十七个 ＋ 零件槽七个（D-057 行级四缝 ＋ D-062 结构性 / 右栏 tab / 词表正名，2026-11-18 ＋ E6 审批卡缝，2026-11-21 ＋ R182 输入座位 / chain，2026-11-22 ＋ R183 输入座位四席，2026-11-22 ＋ D-109 零件槽七名，2026-12-27）**：结构性一个 `layout`（整页框架槽——官方框架件默认占用并在同一注册里声明子槽，`replaceSlot` = 整页重排，风险标注见 §4）＋ 区域级四个 `sidebar`（左栏）/ `conversation`（中柱）/ `composer`（**输入座位**——官方默认件 ComposerDock，chain 接管路由）/ `sidebar.right`（右栏，官方默认件 = tab 框架）＋ 输入座位子槽六个 `composer.bar`（常驻输入栏 single，chain fallback，接管时保持挂载 display:none）/ `composer.takeover`（**接管 chain**，条目 = 提问（priority 5，R184）/ 审批（priority 10）；priority 升序、select 首个非 null 当选）/ `composer.model`（模型 + 思考席 single，官方 ModelSeat）/ `composer.left`（工具排左追加位 list，官方空）/ `composer.right`（工具排右追加位 list，官方空）/ `composer.dock`（输入卡外通栏条目 list，官方 QueueDock——审批接管时仍可见）＋ 行级六个 `tool.call.view.<工具名>` / `approval.view.<工具名>`（审批卡 keyed，E6）/ `conversation.images` / `turn.tail` / `sidebar.right.tab`（右栏 tab 追加位）/ `sidebar.right.preview.<扩展名>`（语义见 §4 挂载点词表）＋ **零件槽七个 `ui.*`（D-109）**：`ui.select` / `ui.confirm-dialog` / `ui.diff-rows` / `ui.row-chrome.tool-row` / `ui.row-chrome.disclosure` / `ui.copy-button` / `ui.status-glyph`——跨包共用零件逐一起名入册，part 语义（= single），官方默认件住 `@henira/ui-foundation` 名册 module 双通道同灌，消费 = 槽上一次解析 + 静态默认件兜底（详见 §4 零件槽条目与 §7.4）；**`composer.takeover` 是槽库第一个 chain kind 消费者**（select/priority/fallback/overlay；官方条目同走公共注册路径，第三方 `replaceChainSlot` 顶替、卸载回落）；**R183 起登记簿有 single 语义**（`composer.bar` / `composer.model`：`registerSlot` 认领/顶替、卸载回落前件、第二家第三方冲突）；**R190 起预览键全族 single**（`sidebar.right.preview.*`——一个后缀一位实现，通配 `*` 也占一位；官方兜底体注册在 `*`）；**D-109 起 `ui.*` 零件槽全族 single**（字面量真源 = foundation 名册 `UI_PART_SLOTS`，宿主词表导入认领、逐名生效不按前缀泛化）；
- **共享核心四条**：`turn.tail`、`conversation.images`、`tool.call.view.*`、`approval.view.*`（E6——审批卡按工具名 keyed，dock 语义宿主无关）在所有 web 系宿主（桌面 / 手机网页 / 云网页）语义一致；
- **桌面 web 宿主词表十三个**：`layout`、四个区域级、输入座位子槽六名（`composer.bar` / `composer.takeover` / `composer.model` / `composer.left` / `composer.right` / `composer.dock`）、两个 `sidebar.right.*`（tab / preview）仅桌面 Web；移动端单栏没有多栏框架与右侧栏，不得硬造等价物；
- **移动端词表等移动 UI 设计时再定**：可复用共享核心，具体名字（如 `mobile.sheet` / `mobile.drawer`）按真实布局定；
- **桌面扩展按需加**：`titlebar` / `session.bottom` 等只在真实插件需要时逐个加；每次都是 Web 宿主的 UI 改动，不动内核；结构性槽逐个拍板入表、不预造矩阵（D-033 第 1 条修订随 D-062）；
- **未知槽位**：属于别的宿主词表的槽位 → 静默忽略；完全未知 → 告警并忽略；插件继续加载。
- **官方界面件槽名 = 词表名（D-062 收敛）**：M3 落码即以宿主三名（`sidebar` / `conversation` / `composer`）为官方件槽名，D-062 起文档词表与宿主接受集同源——D-043 原"槽名随 M3 定、两套并存"条款就此收敛为一套。

### 7.3 行级覆盖（D-106，M8）

> **2026-12-25 D-109 扩面**：事件盖 / 跨包盖（用户包盖用户包）/ 心脏过闸（内圈拒盖撤销）/ `replaces` 整包替换 / 前端 `ui.*` 零件槽全部开放，见 **§7.4**；本节可盖清单表中「❌ 拒盖 / v1 不做 / v1 不开」各行的现行语义以 §7.4 为准（本节原文保留作 D-106 v1 历史）。

**落码状态（2026-12-22，cfb2f68）**：声明解析（`"henira".patches` 归一校验）、服务盖换位表（含内圈拒盖/声明兑现检查/两家争盖第二家 failed 剔装载）、工具盖双挂起（ToolRegistry 补丁表 + verifyPatches 核验矩阵 + withToolOwner 注册归属 + 内圈保护拒盖）、宿主两侧（server/sdk）换位跳装载 + 核验台账、读面（`PluginState.patches`/`overridden` + 设置页补丁区与被覆盖徽章）、回执 `overrides` 盖谁清单——全链落码并真 key 活体验收（roadmap M8 判据②③销账）；**落码后整体审查修复批（2026-12-22 同日）**：裁决期逐条兜错（坏 schema 转 failed 回放官方，不连坐矩阵/不静默丢工具）、两家争盖扩到工具盖（装配前裁决，工具侧不再靠计划覆盖+第三方坠机收场）、整包拒装回收已入表条目（换位表悬挂连坐注入方）、回执盖谁清单与解析口径对齐（SAFE_SEG+双声明拒）——修复内容已并入上文相应段落；config-only 变体、事件盖、用户包盖用户包按本节 v1 边界未做。

「行」= **贡献点行**（一个工具、一个服务槽），不是源码行。整包替换通道已随 D-112 批 3 退役（壳核心 15 个 id 保留拒装、外圈同 id 换装走 §6.5）；行级覆盖走**异 id 包按名点名**：官方某工具/服务归我供，官方那一路退位；卸载后官方回位。参照 dsh 补丁机器方法论（声明式数据、宿主装配时套用、目标缺失警告不炸、盖谁投影、保护集），**不抄其写前清理机器**——前提不同构：dsh 补丁行攒在用户共有档案文件（cordis.patch.yml）会留垃圾行，本仓补丁声明只住包内版本目录（D-024 不可变），删包 = 删补丁，settings 卸载已全键清，**无痕回落是结构性的，重算 = 重挂本身**。

**声明形状**（package.json `"henira"` 键，D-105 预留缝兑现）：

```jsonc
{
  "henira": {
    "engine": { "entry": "engine/main.js" },
    "patches": [{ "tool": "web_fetch" }, { "service": "goal" }]
  }
}
```

- 每项一目标二选一 `{ tool: 名 }` / `{ service: 槽名 }`；v1 不做 config-only 变体（改官方配置已有 `setPluginOptions` + 重挂，M7 审查批落）；
- **声明必须兑现**：`{service:"goal"}` → 本包 ServiceDefinition.name 必须 = "goal"；`{tool:"web_fetch"}` → 本包启动后必须真注册该名工具；不符 = failed + 告警（不许光说不练占官方退位）；
- 校验链复用现成：清单校验（§3）→ 引擎门（engines.henira）→ 确认卡门（confirmedVersion）→ 才轮到补丁解析。

**可盖清单**：

| 目标                                                                         | v1          | 机制                                                                                                                                           |
| ---------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 外圈官方件的工具                                                             | ✅          | 注册表双挂起（下）                                                                                                                             |
| 外圈官方件的具名服务槽（goal/web 等；todo 是匿名工具件无槽，其工具走工具盖） | ✅          | 装配层换位表（下）                                                                                                                             |
| 内圈八槽（CORE_SLOTS）+ plugin-manager 工具                                  | ❌ 拒盖     | 管理面/内核面被盖 = 绕审批后门（dsh `management-required` 同语义）；**保护按注册归属**（内核 start 归因 owner 概念扩到工具注册），不养静态名单 |
| skills / commands / agents                                                   | 不进本机器  | 照走 §7.1 同名链                                                                                                                               |
| hooks / mcp                                                                  | 不进本机器  | 各有指纹确认闸（包外执行体，另一套信任模型）                                                                                                   |
| 事件                                                                         | **v1 不做** | 监听器无名不可指认；补法 = 内核监听器具名，登记将来缝                                                                                          |
| 官方配置（options）                                                          | 不进本机器  | `setPluginOptions` 已覆盖                                                                                                                      |
| 用户包盖用户包                                                               | v1 不开     | 只盖官方；留缝                                                                                                                                 |

**应用机器**：

- **服务盖**：装配层换位表 `{槽名, 官方定义, 补丁包}`——官方定义从装配清单剔除、补丁包顶上，inject 预检在替换后集合上跑；补丁包 start 抛错走 D-048 回落循环（会话装配剔除重建，session-registry:1356-1389）时**换位表同时撤销**（官方定义复位）。**整件退位语义**：剔除 = 该官方件整个退场——名下工具、事件监听随 start 不再运行一起消失（D-049 换服务件语义同源），服务补丁包自带全部能力补位；**不是「只换服务保留工具」**。
- **工具盖**（**双挂起**，防「盖空」也防「走私」）：官方与补丁包对目标名的注册**都先挂起不落表**（官方被盖不抛 `DuplicateToolError`、补丁包不抢跑，两方向注册序都成立）；启动完核验按验证矩阵裁决——
  - 官方注册了 + 补丁包注册了 → `applied`：补丁包实现落表，官方挂起丢弃；
  - 官方注册了 + 补丁包没注册 → `failed`（声明未兑现）：**回放官方注册**（补丁包忘注册不许让工具凭空消失）；
  - 官方没注册 + 补丁包注册了 → `inert`：**patch ≠ add**——补丁包注册一并丢弃、工具缺席 + 告警「盖不到」（与装补丁前世界一致，零行为变化；官方没注册的两种原因 = 该件被服务盖拉下、或目标本非官方工具）；
  - 双方都没注册 → `failed`（声明未兑现）+ 告警；
  - **裁决期落表失败**（挂起注册绕过装载期 schema 校验——坏 def 只能在核验落表时暴露，2026-12-22 审查 P1 补格）→ `failed` + 回放官方 + 告警带原因；逐条兜错，单条坏补丁不中断矩阵、不连坐其他目标；官方回放再炸则该名如实空缺（合并 reason，不假成功）；
  - 核验落表撞第三方同名词（极端：无关包恰注册了目标名）→ patch `failed` + 回放官方注册 + 告警点名第三方（v1 接受粗糙）。

**覆盖裁决与失败语义**：

- 两包争盖同一点（服务盖与工具盖同规，装配前裁决，先到 = id 字典序先）→ 第二家整包 failed + 告警「目标已被 xxx 盖」；**整包拒装时本包已入表条目同步回收**（换位表/工具计划/claims 全撤、早前 applied/pending 状态转 failed——悬挂条目会让官方件被退位而补丁包缺席，槽位运行期空缺连坐注入方，2026-12-22 审查 P2 补）；同包重复声明同一点幂等跳过（不产生重复投影行）；不做逐键 last-wins 叠加——盖的是整个贡献点，叠加语义说不清；各盖不同点互不干扰；
- 目标不存在 → 补丁 **inert** + 告警、官方照供（dsh warn+skip 同语义，fail-open 归官方——官方是基线供货方；工具盖的具体行为 = 上方验证矩阵第三格 **patch ≠ add**）；
- 三方交互（v1 边界）：A 包服务盖拉下官方件、B 包工具盖该件名下工具 → B 按验证矩阵第三格转 inert（A 顶替件若注册同名工具可正常落表，不与已抑制的 B 冲突）；
- 补丁状态四值进装配读面（同 mcp/hooks infos 形状）：`applied` / `inert`（官方无此目标）/ `refused`（内圈拒盖）/ `failed`（声明未兑现）。

**确认与回执**：

- 补丁包 = 引擎件 → 走 confirmedVersion 卡门（版本升级重弹，现成）；卡上加**盖谁清单**段：「本包声明覆盖官方 N 处：工具 web_fetch（@henira/web-tools）、服务 goal（@henira/plugin-goal）。放行后官方实现退位；卸载本包自动回落官方。」清单从 patches 声明现读，含拒盖/inert 标记；
- **不设新指纹闸**：补丁实现住包内，同版本异内容安装口已拒（内容变更必须升版本），confirmedVersion 门天然罩住；
- `PluginChangeReceipt` 加可选 `overrides?: string[]`（盖谁清单）；nextStep 码表不添新键（复用 awaitingConfirm / appliedChange 两句）；SDK 嵌入运行时走 `appliedChangeRestart` 真话变体（补丁是装配重算段，只在重挂/新会话生效）；
- **管理面双向可见**：补丁包详情列补丁状态表；官方件行显示「被 `<包id>@<版本>` 盖了 `<目标>`」（来源+版本）。

**回落语义**（四条路，全部结构性成立）：①卸载（删包目录 + 清 settings.plugins.`<id>` + 回合边界重挂，removePlugin 现成）；②停用（整件不装载 → 官方回位）；③装载失败/版本不兼容（现在就 failed 跳过，官方从未退位）；④start 抛错（D-048 回落循环 + 换位表撤销/挂起注册回放）。

### 7.4 全量可替换（D-109，顶替语义 v2）

> **D-112 修订（2026-12-30，翻案留痕）**：本节 **「replaces 整包替换」小节退役**——外圈官方件改 npm 第二来源可卸（换 = 卸旧装新一条路，§6.5），mount 座位台账与设置页双行双开关随之拆除，官方 id 保留字拒装外圈段退役；**心脏过闸语义保留**并归槽级覆盖（服务盖/事件盖瞄 CORE_SLOTS 仍走强化确认卡）；**事件盖 / 跨包盖 / 前端 `ui.*` 零件槽 / 裁判规则五条全部保留有效**。**2026-12-31 批 3 落码**：replaces 通道 / mount 座位台账 / 设置页双行双开关全拆（D-112），槽级过闸照旧（心脏槽级补丁回归锁 + replaces 退役锁入仓）。本节其余内容为历史设计记录与在役机器的落码状态。

**落码状态**：批 1（后端语义，2026-12-26）见下方「落码状态（2026-12-26，批 1）」行；批 2（前端零件，2026-12-27）见本节末「落码状态（2026-12-27，批 2）」行——体例照 §7.3。

**裁判规则五条**（前后端一字不差，全文见 D-109 决定 1）：

| #   | 规则         | 一句话                                                                                                   |
| --- | ------------ | -------------------------------------------------------------------------------------------------------- |
| 1   | 可换面       | 跨边界契约件皆可换：后端服务槽 / 工具名 / 具名事件监听，前端 17 槽 + `ui.*` 零件槽；包内私有 glue 不入册 |
| 2   | 一位一实现   | 同名字同一时刻至多一个有效实现；争盖先到赢、第二家整包 failed 剔装载                                     |
| 3   | 谁可盖谁     | 官方、用户包、心脏皆可被盖；唯一绝对拒盖 = plugin-manager 管理件工具（管理面自保护）                     |
| 4   | 自动回落     | 盖者停用/卸载/崩溃/装载失败 → 官方（或前件）回位（换位表撤销 / claims.previous，全现成）                 |
| 5   | 声明必须兑现 | 服务 = 同名定义、事件 = 同名监听、工具 = 同名注册；不兑现 = failed + 官方照供                            |

**事件盖**：kernel 事件监听器具名（四注册器加 `opts.name`；同 `(type, name)` 后来者压制先到者、登记 previous、dispose 回落）。官方缝监听器入可盖清单：`loop/pre-step`、`loop/user-prompt-gate`、`loop/turn-stopping`、`tools/pre-execute`、`tools/post-execute`。补丁声明 `{ kind: "event", type, name }`——装载层 claims 裁决 + 运行期并入工具盖双挂起核验管线。

**跨包盖**：补丁目标从官方件放宽到已知槽集合（官方 + 已装载用户件）；争盖、整包回收、投影、回执全复用 §7.3 机器。

> **已退役（D-112 批 3 落码 2026-12-31）**：下段为历史设计记录——现行语义 = 同 id 撞内圈一律拒装（声明不再是逃生口）、撞外圈 = npm 换装走确认卡（§6.5）。

**replaces 整包替换**：清单 `"henira".replaces: ["<官方id>"]` → 官方 preset 对应条目整件退位、声明件顶上；未声明件撞官方 id 照旧拒装；两家争替同一官方 = 先到赢。次序 = **先验新后卸旧**（确认卡门 + 装载失败 failed 官方照供；dsh hmr 同款次序的同构实现）。

**心脏过闸**：CORE_SLOTS 八槽可盖，但**强制强化确认卡**（点名警示系统核心件）；启动失败自动回落官方 + 坏包 failed 带原因。plugin-manager 管理件工具仍绝对拒盖（管理面自保护，唯一保留）。**同一把尺**（2026-12-26 审查 P1；replaces 写法已随 D-112 批 3 退役，槽级只剩声明路）：service 盖（`patches:[{service}]`）瞄心脏槽走强化闸——目标 ∈ CORE_SLOTS 时声明行带 `core` 点名（确认卡/详情页同一徽章）；mount 层内圈槽预检对服务盖换位表在案豁免（预检照拒 = 官方退位+补丁缺席两头落空），盖者槽名由装配点校验兜底（fail-closed：官方照供 + 本包 failed）。

**落码状态（2026-12-26，批 1）**：事件盖（kernel 四注册器加 `opts.name`、同 `(type, name)` 后来者压制先到者并登记 previous 回落、claims 四格核验 applied / inert / failed）、跨包盖（`officialSlots` 门槛退役——官方或他件供货即可盖、自供排除）、`replaces` 整包替换（声明装载记账 / 无声明撞官方 id 拒装保形 / 管理件不可被替 / 宿主槽名兑现校验 fail-closed）、心脏过闸（CORE_SLOTS 强化确认卡点名 `core:true`、启动失败自动回落官方＋坏包 failed 带原因、plugin-manager 管理件仍绝对拒盖）、八官方包缝监听器起名、宿主投影/回执/设置页 event/package/core 三类行——kernel 45 + loader 131 锁测全绿；活体三幕真包（事件盖行为级标记经模型复述、心脏过闸 applied＋停用回位、replaces 停用官方回位）＋定向审查修复批（replaces 瞄核心槽三层断裂全修：mount 预检豁免扩 `replacesTargets` / discovery `state.replacesCore` 心脏标记 / 宿主校验错报分型）。批 1 提交链 07552c2 → 1f10341 → 039be38 全 CI 绿。

**前端 `ui.*` 零件槽（批 2 落名册）**：跨包共用零件逐一起名入词表（`ui.select` / `ui.confirm-dialog` / `ui.diff-rows` / `ui.row-chrome.*` 等，四处同改）；foundation 官方默认件 module 注册、全部 single 语义（claimSlot：官方在位可顶替、卸载回落）；消费 = 槽上一次解析 + 静态默认件兜底，组件纯呈现吃 props（dsh ui-slots inject 面 + Labels 同形状）。**一名字一通道**：换 `ui.select` = 全产品共用下拉齐变；私有实现不随换。ui 整包替换 = replaceSlot 组合，不加新宿主语义。
**落码状态（2026-12-27，批 2）**：名册七名定案（`ui.select` / `ui.confirm-dialog` / `ui.diff-rows` / `ui.row-chrome.tool-row` / `ui.row-chrome.disclosure` / `ui.copy-button` / `ui.status-glyph`；单消费域件 DetailPane / Pill 与纯函数 glue 不入册）——字面量真源 = `@henira/ui-foundation` `UI_PART_SLOTS`（宿主词表导入认领，四处同改：本名册 / plugins.md §7.2 / interfaces.md / henira-doc 镜像，slot-doc-sync + 词表测试双闸锁漂移）；`foundationModule` 官方默认件注册（插件通道 + 安全模式双通道同灌，全部 single）；`slotPart` 消费助手（槽上一次解析 + 静态默认件兜底）落地全部官方消费点——下拉五处 / 确认弹窗两件 / 思考档 / 工具行 chrome 十一处 / 折叠行两件 / copy-button 四处 / diff-rows 四处 / 状态盘三处 / 宿主 markdown 代码块复制钮（mdOpts.parts 注入槽表）；锁测四组：名册↔槽名↔默认件三方对账、真词表 single 顶替/回落/第二家冲突/未入册不泛化、slotPart 契约、doc 镜像 24 键零差。

### 7.5 回复区围栏渲染缝（D-110，设计）

**设计状态**：定稿待落码（2026-12-27，项目所有者拍板「按 dsh 的做」）。dsh 行为层参照（全亲读）：官方缝 `conversation.chat.markdown.fence`——client/ui-chat contract/slots.ts:442（kind `hoc`、scope `session`、按围栏语言词分发）＋官方自用先吃狗粮 register.ts（math / diff / patch 三键）＋消费点 ChatView.tsx:128（children = 官方代码块兜底，未认领语言照画代码块）＋层契约 MarkdownDelegateFenceInfo（ui-primitives MarkdownDelegate.tsx:21-32：lang / code / streaming / meta）＋套层语义 HocShare（ui-slots index.ts:377：children 渲染与否 = 包层 / 顶替）＋hoc 崩溃不退位（renderer.ts:168）；第三方 dsh-genui 消费同一 API（native-fence.tsx:361-366，能力探测注册 `dsh-ui` / `svg` 键，无缝宿主落 DOM 观察兜底）。两批落码：批 1 宿主缝 → 批 2 知识侧 + 真包活体；判据随批入 roadmap。

**缝形状**：词表 keyed 前缀 **`ui.reply-fence.`**（后缀 = 围栏语言词）——回复正文每个代码围栏按语言标记分发认领：

| 场景                          | 渲染                                               |
| ----------------------------- | -------------------------------------------------- |
| 无认领 / 包停用 / 卸载 / 崩溃 | 官方代码块照画（children 兜底，结构性回落）        |
| 有认领 + 件渲染 children      | 包一层不顶替（默认块还在，外面加壳，如加导出按钮） |
| 有认领 + 件不渲染 children    | 整块顶替（画成图 / 活界面，dsh-genui 同款）        |

**认领件契约**（props，照七零件「纯呈现吃 props」先例）：

| 字段        | 含义                                                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lang`      | 围栏语言词，小写原文（不做高亮侧 LANG_ALIASES 折叠）                                                                                                                                                                                             |
| `code`      | 围栏体（不含收尾换行，dsh MarkdownDelegateFenceInfo 同款）                                                                                                                                                                                       |
| `streaming` | 文档级流式布尔（现 renderMarkdown 同粒度；dsh 同为文档级）                                                                                                                                                                                       |
| `meta`      | 信息串语言词后的尾巴（现管线未透传，批 1 顺带补；缺席 = 空串）                                                                                                                                                                                   |
| `ctx`       | 宿主零件上下文（WebPartContext）——**动作回传通道**：`ctx.client.prompt(ctx.sessionId, 文本)`（四态回执；genui `[genui-action]` 同职能）；locale 座位 = `ctx.t`；会话语义 = 当前选中会话（缺 ctx 场景——嵌入方/测试/首帧前——认领不生效回落官方块） |
| `children`  | 官方默认块——渲染与否 = 包层 / 顶替（dsh HocShare 语义以 props 契约承载，不新增槽种类）                                                                                                                                                           |

**裁判规则四条**（全部复用现成机器）：

| #   | 规则           | 一句话                                                                                                                                                                                                                         |
| --- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 认领单位       | 语言标记——清单 `henira.ui.slots: [{ name: "ui.reply-fence.<lang>" }]` + `registerSlot` 同名注册（audit 双向比对照旧）                                                                                                          |
| 2   | 一位一实现     | 同后缀至多一位；第二家冲突拒装（`isSingleSlot` 扩 `ui.reply-fence.` 前缀族，D-022 同判）——收容 = mount 失败路既有整批撤出（host.ts:462-466 `releaseOwner`，R186 P3⑨：同包 UI 面全回滚 + 「UI load failed」告警，其余槽位照常） |
| 3   | 自动回落       | parts Map 缺名 = 默认块照画——卸载 / 停用 / 崩溃零成本回落；**本缝无静态默认件**（与七零件「静态默认件兜底」的差别记录在案）                                                                                                    |
| 4   | 官方在位可顶替 | v1 官方零内置件（纯开放键；dsh 官方 math/diff 自用位我们暂无对应物）；官方将来占某键照走 single 顶替                                                                                                                           |

**渲染点改造（批 1）**：`packages/web/src/markdown.ts` CodeBlock（:270-335）解析 lang 后查 `opts.parts?.get("ui.reply-fence." + lang)?.[0]`——mdOpts.parts 直通槽登记簿只读视图（host.ts:623-626 → :287 `registry.slots`，registerSlot 任意名直进同一 Map，slot-registry.ts:56/:152），Map 动态键原生支持，零新机器；**两臂共用分发点**——settled 臂 markdownNode（:544）与流式臂（streaming-markdown.tsx）同走 markdownChildren（:472）→ components.pre CodeBlock（:491），单分发点两臂都吃到；**流式臂 opts 透传补丁（审查自纠）**：IncrementalMarkdown 此前重建 opts 只带 t/onImageClick/reveal、parts/ctx 半路丢失（流式期认领不生效 + D-109 复制钮零件表流式臂缺席的潜伏缺口）——批 1 补 parts/ctx 双向透传（streamingMarkdownNode → IncrementalMarkdown → 冻结 opts + 尾臂 tailOpts），流式期认领件拿到 `streaming=true`（已知取舍：冻结元素随 text/t 增量重建，中途换装等下一增量或 settle 生效）；词表入 `KEYED_PREFIXES` + `isSingleSlot` 前缀族（slot-vocabulary.ts）；四处同改批 1 内做齐（slot-vocabulary.ts / plugins.md §7.2 词表 / interfaces.md slotKinds / henira-doc 镜像——slot-doc-sync 锁漂移，词表加键必须同批带镜像）。

**配套三件（宿主零新增）**：①**指导文档** = 插件 `skills/`（现有形态——教 AI 写哪个围栏标记 + 组件词汇白名单 + 使用分寸，dsh-genui SKILL.md 同职能）；②**动作回传** = 认领件经 `props.ctx.client.prompt(ctx.sessionId, 文本)`（门面现成，四态回执）——本地交互（排序 / 判卷 / 拖滑块）插件件自己完成零往返，须模型参与的动作才发消息，消息形状约定带 `[界面动作]` 前缀标记（教学侧成文，宿主不强制）；③**安全门** = 照现有 ui 声明链（audit 双向比对 + 确认卡覆盖段点名），无新增门类。

**教学侧（批 2）**：henira-doc 挂载点知识 + plugin-creator 模板加 `reply-fence-pack`（照 ui-swap-pack 体例）——「AI 创建插件」第 17 种可建形态（认领声明 + 指导 skill + 渲染件三件套，人话命令即可建）。

**验收判据（随批落 roadmap）**：

- 批 1：①真词表锁测——认领生效 / 第二家冲突拒装 / 卸载回落 / 未认领语言零影响；②渲染点四态——顶替 / 包层 / 未命中默认 / streaming 传参；③词表四处镜像零差 + gate 九闸绿。
- 批 2：④真包活体——AI 人话建 mermaid→图 渲染包（真 key）→ 真浏览器：mermaid 块变图、停用包回代码块、确认卡覆盖段点名；⑤教学侧落册 + slot-doc-sync 绿。

**取舍与非目标**：同语言多层嵌套不引（dsh `hoc` 槽种类零先例，keyed 一位语义够用；出现「两个包都要包同一语言」的真实需求再升）；通配 `*` 认领不做（dsh 亦无）；官方不做流式部分解析件（genui 的流式骨架是插件侧行为，宿主只透传 streaming 布尔）。

**落码状态（2026-12-27，批 1）**：`ui.reply-fence.` 前缀入词表（KEYED_PREFIXES + isSingleSlot 族）；CodeBlock 按语言分发（`parts.get("ui.reply-fence."+lang)`，children 走 createElement 第三参）+ SlotBoundary 崩溃隔离回落官方块 + `remarkFenceMeta` 透传（mdast `code.meta` → hProperties `data-meta`，已有 data 合并不覆盖）+ 契约 `ReplyFencePart`/`ReplyFenceProps` 出 `@henira/ui-foundation` 入 `SlotPart` 联合 + **契约补丁（审查自纠）：`ctx`（WebPartContext）入契约——动作回传通道 `ctx.client.prompt(ctx.sessionId, 文本)`；宿主 render() 的零件 ctx 提升为 `partCtx` 快照注入 mdOpts；缺 ctx = 认领不生效回落官方块（嵌入方/测试/首帧前）** + **流式臂透传补丁（审查自纠）：IncrementalMarkdown 补 parts/ctx 透传（原重建 opts 半路丢失——流式期认领不生效；顺带修 D-109 复制钮零件表流式臂缺席的潜伏缺口）** + 四处同改（本文件 §7.2 / interfaces.md 词表段「正文不可插」边界 D-110 修订 / henira-doc ui-slots 镜像 25 键 / slot-vocabulary.ts）+ markdown 测试八例（顶替含 ctx.sessionId/包层/未命中/ctx 缺席回落/别名不折叠/meta 透传/streaming/崩溃隔离）+ 流式臂测试一例（未闭合围栏接管 + streaming=true 到件）+ 登记簿真词表四例（认领/同语言冲突另语言并存/卸载回落/不泛化）——gate 九闸全绿。

**落码状态（2026-12-27/28，批 2 全销）**：教学侧入 henira-doc（SKILL.md 模板表行 / ui-slots.md「Reply-fence slots」节 + How to choose 围栏路 / checklist.md 交付单行 / `templates/reply-fence-pack` 三件）；**真包活体四包全 loaded 零警告**（GLM-5.3-Flash 真 key 四会话并行自建：json-download 包层下载钮真落盘 / quiz-inline 判卷 + `[界面动作]` 动作回传闭环真进对话流 / reply-progress 进度卡 + 停用回代码块 + 复用回归 / mermaid-flow 真图形 + 源码折叠条 + 按语言隔离）+ 同语言 clone 冲突浏览器侧 D-022 整批回滚 + 历史行自愈（认领件修复后旧围栏行 reload 全部重渲染）；批后审查修两包瑕（mermaid-flow `process is not defined` / reply-progress 空解析隐形→JSON 行容忍 + children 兜底）。截图七张 `D:\henira-plugin-survey-1227\fence-*.png`。判据全销见 roadmap D-110。

## 8. 与官方插件的关系

- 官方件 27 个 engine 包（内圈 6 + 外圈 21）+ 界面件 9 个（web-ui + ui-*）**全是 npm 包**（按族分包；清单见 [packages.md](./packages.md)）；**D-112 起两层**：壳核心（内圈 6 + 界面件 9）随宿主出厂住 node_modules，外圈 21 件住 `~/.henira/plugins/<id>/` 走 npm 第二来源（可卸可装回，§6.5）；官方包内的 `skills/` / `commands/` / `agents/` 作为**随包内容**被对应读者扫到（最低优先级，D-026 / D-032）；plugin-manager 是管理件（内圈第六件，自保护见 §5）——壳核心 15 个 id 保留字拒装（`CORE_RESERVED_IDS` 单源）；
- 读者插件（skills / mcp / hooks / commands）按本规范认领槽位目录；将来替换某个读者，也按同一规范认领——**格式稳定，读者可换**（P8）；
- 读者互相独立：一个包可以同时带四类槽位，也可以只带一类（"有啥放啥、各放任意多个"）。
