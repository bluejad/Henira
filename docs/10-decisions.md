# 决策记录（ADR）

> **只追加，不改写。** 推翻旧决策时新增一条，并在新条目里链接被推翻的条号。
> 每条含：状态、日期、决定、理由。日期格式 YYYY-MM-DD。

---

## D-001 项目名：Reins

- **状态**：已定 · 2026-11-11
- **决定**：项目名 **Reins**（缰绳）；npm scope `@reins/*`；CLI 命令 `reins`。
- **理由**：缰绳是"驾驭"的本义词，贴合"内核驾驭语义 + 治理"定位；短、易读、重名少。

## D-002 代码仓库位置

- **状态**：已定 · 2026-11-11
- **决定**：仓库 = 本仓库（当前工作区）。目录名与项目名**无需同步**，不影响任何设计；公开发布时仓库名用项目名 Reins。
- **理由**：讨论与实施在同一目录进行，避免反复切换；目录名是本地习惯，不进任何公开制品。

## D-003 技术栈

- **状态**：已定 · 2026-11-11
- **决定**：TypeScript + **Node.js ≥ 20**，ESM；包管理 **pnpm workspaces**。
- **理由**：作者最熟悉的技术路线；Node 优先、兼容 Bun；开源用户基数最大、部署最广。

## D-004 实现独立：零代码复用，借鉴仅限公开来源

- **状态**：已定 · 2026-11-11（2026-11-14 表述修订，见 D-047）
- **决定**：**所有实现从零写，不复用任何现成代码与资产**；借鉴仅限**公开仓库与公开资料**（dsh / ZCode / OpenCode 等公开仓库，file:line 均可公开对证；闭源产品如 Claude Code 仅行为层参考）。工程教训以无主语的设计理由落笔——公开文档中的一切引用均可公开对证。
- **理由**：避免知识产权与品牌纠缠；公开来源可审计、可引用，项目身份干净。这是本项目的硬约束。

## D-005 架构哲学：内核最小化，插件即一切

- **状态**：已定 · 2026-11-11
- **决定**："必须做的"进内核——kernel / protocol / session / llm / tools / approval / loop 七个核心包；其余能力一律插件化（官方插件与社区插件同权）。细则见 [20-architecture/principles.md](./20-architecture/principles.md) P7/P8。
- **理由**：项目所有者的明确表述："需要我们必须要做的我们做，能插件实现的，我们或者其他人可以使用插件去处理。目的不是占生态位，而是做自己的。"
- **后续修订**：D-010 将其中五个语义包（session / llm / tools / approval / loop）改列官方语义插件（进 `plugins/`），内核只留 kernel / protocol；目录布局见 D-012③。

## D-006 v1 首发范围

- **状态**：已定 · 2026-11-11
- **决定**：**SDK + CLI + Web UI** 一次性首发；TUI 不在 v1。
- **理由**：框架需要真实宿主自证可用；Web UI 同时演示审批（挂起/重放）等交互语义。
- **后续修订**：D-018 将 CLI 移出 v1（SDK + Web 不变，黑窗口聊天发布后启做）。

## D-007 LLM 层策略：自定契约 + AI SDK 默认适配

- **状态**：已定 · 2026-11-11
- **决定**：自定义 `StreamEvent` 契约（封闭判别联合 + 不变量写进接口注释）；默认适配器基于 **Vercel AI SDK 的 provider 层**（`streamText` + `stopWhen: stepCountIs(1)`，循环归我们自己的 loop 管）；接口缝保留，可随时换自写适配器。
- **理由**：40+ provider 免费获得；契约自持，不被 AI SDK 的上层抽象绑架。风险对策：只依赖其 provider 层并锁 minor 版本。
- **后续修订**：D-040 钉死不自研、不自建厂商表，并定模型参数字典 = models.dev（配置层同步）。

## D-008 许可证：MIT

- **状态**：已定 · 2026-11-11 · 2026-11-15 项目所有者改定 MIT
- **决定**：MIT。
- **理由**：个人开源项目主流默认、单文件零仪式；Apache-2.0 的专利条款与 NOTICE 仪式对公司背景项目才有分量。依赖不受影响（AI SDK 为 Apache-2.0，MIT 项目装载合规，第三方声明带对方许可文本即可）。

## D-009 文档体系

- **状态**：已定 · 2026-11-11
- **决定**：`docs/` 目录 + `INDEX.md` 总索引；文件名英文 slug、**内容中文先行**（开源发布时补英文版）；架构文件分 principles / packages / session / tools-approval / loop / interfaces 六份。
- **理由**：讨论与实施同目录进行，文档先行；总索引保证任何文件都可从入口两跳到达。

## D-010 架构形态：机制内核 + 一切皆插件（含官方语义包）

- **状态**：已定 · 2026-11-11
- **决定**：内核只保留**机制层**——kernel（服务槽位、依赖装配、事件总线、可逆卸载）与 protocol（槽位接口、事件词表、DTO）。会话 / 模型适配 / 工具管线 / 审批 / agent 循环全部是**官方语义插件**，与社区插件走同一条注册路径、同权、无特权 API；**任何官方插件（包括 loop 与 approval）都可以被第三方实现整包替换**。
- **理由**：项目所有者明确选择 dsh 式"一切可换"——与 D-005 哲学（"能插件实现的就插件处理"）完全自洽，字面上无例外；生态上限高（社区可换 loop / 审批 / 存储后端），框架从"产品"升格为"平台"。
- **被放弃的方案**（防止重议）：**"语义内核 + 只增不改"**——五件语义锁进内核，插件只能增不能换。放弃理由：① 换语义的自由是平台价值的核心，锁死即失去；② 治理关切不需要宪法级锁死也可达成——官方默认实现 + 预设默认装载 + 文档责任声明；③ dsh 生态证明"配置级替换"形态可行。
- **配套取舍**：**不做 conformance 守护套件**（YAGNI——开源软件用户自主下载自主组装，责任本属组装者；dsh 亦不做；"劣质插件砸牌子"是为不存在的生态预支焦虑）。守护降为三件轻的事：官方默认实现安全且为预设默认；文档声明"预设是安全默认，换件自担"；Decision 词表留在 protocol（契约类型仍在，无强制测试）。第三方语义插件生态真正出现后再评估是否补套件。

## D-011 装配机制：TS API（开发者）+ reins.config.ts（最终用户），无 YAML patch

- **状态**：已定 · 2026-11-11
- **决定**：
  1. 开发者装配面 = TS API：`createHarness().use(sessionPlugin).use(loopPlugin)…`；
  2. 最终用户装配面 = 项目根目录 `reins.config.ts`（`defineConfig` 声明插件清单与模型配置），官方 CLI / Web 启动时读取并翻译成 TS API 调用；读取器为独立小包 `@reins/config-loader`（宿主层共享，不进 kernel）；
  3. **不造 YAML patch 机器**（解析器 / row-id 寻址 / 分层合并 / 表达式 loader / 校验器）。
- **理由**：YAML 各短板的解法（校验器、表达式语言、schema 报错）全部是**必须前置购置**的机器零件，dsh 由 350 包生态与 4 profile 产品矩阵分摊成本，Reins v1 无此分摊——零件全造、产品不多一个功能；TS 的短板（跨语言、热改、多 profile）的解法全部**可以后置分期**。判断标准：**为已存在的需求造机器，不为想象中的需求造机器**。AI 时代附加理由：TS 装配有 tsc 机械反馈闭环，AI 改配置可验证；YAML 只能运行时炸了才知道。
- **重开条件（后门）**：当且仅当出现 ① 跨语言 SDK 共享装配、② 多 profile 产品线、③ 运行中热改配置 三者之一时，在 TS API **之上**加 patch 翻译层（读配置 → 调 TS API），不推翻任何既有物。

## D-012 落地细节四条

- **状态**：已定 · 2026-11-11
- ① **事件模式定为 4 种**：`emit` / `serial` / `waterfall` / **`bail`**（顺序执行，listener 返回反对即停，总线返回反对者与理由——供"回合将结束"等否决场景：熔断续跑、排队消费）。不用"serial 约定返回值"方案：隐式契约易静默失效。
- ② **槽位接口归 protocol**（LoopService / ApprovalService / SessionService 等接口定义与事件词表同层）；kernel 保持纯机制，不知道任何具体业务接口。
- ③ **目录布局**：`packages/` 只放 kernel、protocol 与宿主（config-loader / server / sdk / cli / web）；**全部官方插件进 `plugins/`**（语义 5：session / llm / tools / approval / loop；能力 5：fs / shell / fetch / compaction / subagent）——位置即文档，宣告"无特权路径"。
- ④ **凭据硬拒等安全默认清单由官方 approval 插件承担**（kernel 纯机制不承载业务策略），官方预设默认装载之。
- **后续修订**：D-035 在第 ③ 条宿主层清单中增补 `desktop`（Electron 薄壳宿主，中远期）。

## D-013 可替换性自检：补两个槽位、立两条规则、处置 bail

- **状态**：已定 · 2026-11-11
- **背景**：三路实证（dsh 等公开仓库源码 + 成熟实现的运行形态）后，对 D-010/D-012 做一次"可替换性自检"。自检方法只有一句：**对每个官方插件问"第三方只用 kernel + protocol，能不能重写它？"**
- **自检结论**：
  - 理念成立——dsh 源码里 session / agent-loop / tools / approval 全是普通 package，内核只有机制，无特权 core；"一切可换"是能跑的结构，不是口号。
  - 当前设计有三处使"同权"名不副实：审批没有把问题送到用户面前的公共通道；模型/审批没有公共配置面；protocol 缺最小化约束。另外 `bail` 当时的理由抄自对 dsh 的误读（dsh 实际用 serial + inbox 注入），需要重新给理由或删除。
- **决定**：
  1. **新增 `InteractionService` 槽位**（protocol）：把"把审批/提问送到用户面前并等待答复"从 approval 插件剥离为宿主能力。approval 只做判定链与 fail-closed；弹卡、收答、断线重放由 `InteractionService` 承担，CLI / Web / 测试各自实现。缺失实现 = 无回答者 = `unavailable`（fail-closed 不变）。
  2. **新增 `ConfigService` 槽位**（protocol）：模型能力字段、凭据、插件自有配置段的只读访问面，由宿主（config-loader / CLI / Web）实现。llm 与 approval **不得直接读环境变量或文件**；凭据值不得进入事件、日志、模型上下文。
  3. **protocol 最小化规则**：protocol 只放"两个插件必须达成一致的东西"——槽位接口、事件信封与词表、跨插件 DTO；不放便利类型、不放单插件内部类型、不放产品概念。新增 protocol 类型先回答"谁和谁必须一致？"，答不出就不进。防止"唯一不可换层"膨胀成新巨石。
  4. **替换者责任清单 6 条**写入 principles.md **P8**：替换官方语义插件者必须自行保证这些语义。清单是"安全默认"的实质内容，不是建议；仍不做 conformance 套件（D-010 配套取舍不变）。
  5. **`bail` 保留，但换理由**：真实用户是**官方熔断插件**——在 `loop/turn-stopping` 否决回合结束并注入续跑提示。这是我们自己的需求（P6），不是对齐 dsh；dsh 的 serial + 持久化 inbox 注入实现我们不采用（不引入持久化 inbox 投影）。
- **理由**：可替换性不是文档声明，而是"第三方能只靠公开契约重写"这一可检验属性。缺 Interaction / Config 两个槽位时，第三方换 approval 或 llm 只能走宿主私有通道，"同权"当场破功；没有 protocol 最小化规则时，唯一不可换层会随每个插件需求膨胀，最终无人能换。
- **被放弃的方案**：**删除 bail 降为 3 模式**——放弃理由：熔断是 v1 官方插件的真实需求，删除后只能把熔断硬编码进 loop，直接违反 D-010（语义责任应在插件）。
- **备注**：本次只补可替换性缺口，不改数据模型与事件词表；实证结论另议。

## D-014 运行数据目录：两层结构 + 项目 key + 检查点平行树

- **状态**：已定 · 2026-11-11
- **决定**：
  1. **两层结构**：全局 `~/.reins/`（`REINS_HOME` 可覆盖）放配置、工作区注册表、**所有项目的运行数据**、插件、全局记忆/代理、状态、日志、缓存；项目内 `<repo>/.reins/` **只放本项目的定义**（项目级 agents / plugins / plugins-data），随仓库走、可提交 git。**会话数据不放项目内**。
  2. **项目目录 key = `--<slug60>-<hash8>--`**：slug 可读、截断 60 字符；hash8 平台感知（Windows 先转小写，POSIX 保留大小写）；唯一性由 `projects.json` 的 `id`（`sha256(canonical cwd)` 前 16 位）保证，目录名只给人看、查找不靠它。解决分隔符/连字符碰撞、大小写碰撞、超长路径三个问题。
  3. **`projects.json` 常驻全局根**，是权威工作区列表，并能从 `projects/<key>/sessions/*` 的 `cwd` 自愈；项目目录内不再放 `project.json`（与注册表和会话头重复）。
  4. **检查点保持平行树** `checkpoints/<key>/`：内容寻址、跨会话去重、可单独 GC / 备份；删除项目时用一条命令同时删 `projects/<key>` 与 `checkpoints/<key>`。
  5. **可变性分层**：会话日志只追加；`meta.json` 可改（原子重写）；`state/` 常变；`cache/` 可随时删；凭据独立 `config/credentials.json`（0600），不进事件 / meta / 日志 / 模型上下文。
- **理由**：公开实现的存储层对照（Claude Code 的 per-cwd 项目目录、OpenCode 全局 + 项目分家、dsh 会话存储）+ 命名碰撞与长度分析。核心判断：运行数据与项目定义生命周期不同，必须分家；能改的东西不进只追加的文件。
- **被放弃的方案**：① **纯 slug**——分隔符/连字符与大小写会静默撞目录，两个项目的会话混在一起；② **slug + hash 不截断**——碰撞解决了，超长路径仍在；③ **检查点合并进项目目录**——失去独立 GC 与单独备份能力；④ **项目内 `project.json`**——与 `projects.json` 和会话头重复，只会漂移。
- **备注**：完整目录树、写者/生命周期表、删除语义见 [20-architecture/data-directory.md](./20-architecture/data-directory.md)。

## D-015 配置面：两文件 + 默认预设归 config-loader

- **状态**：已定 · 2026-11-12
- **决定**：
  1. **官方默认预设从 `@reins/config-loader` 导出**（`defaultPreset`）：无 `reins.config.ts` 时即用它；想基于默认改 = TS 里 import 后 spread，**不设 add/remove 补丁语法**（与 D-011"无 YAML patch"同源：TS 代码本身就是补丁机制）。
  2. **配置两文件、各司其职**：
     - 全局 `~/.reins/config/settings.json`——**界面上点出来的**，程序写、不进 git：`model`（默认模型）、`plugins`（`<id>: { enabled?, version?, options? }`，缺 key = 启用 + 最高版本 + 默认参数）、`ui`（主题等界面偏好）；
     - 项目 `reins.config.ts`——**开发者手写**，进 git，普通用户不碰：`model` / `plugins`（基础清单）/ `options`（本项目插件参数）。
  3. `ReinsConfig` 三字段定稿（model / plugins / options），同一项两边都写时**听项目的**（与"项目级覆盖用户级"同规）。
- **理由**：界面上点出来的设置必须程序原子写，手写代码文件程序改不了——所以"界面面"必须落 JSON；而"官方与社区同权"的清单必须有单一出口，放 config-loader 使宿主永不抄错。权限、密钥继续留在各自文件（permissions.json / credentials.json），`reins.config.ts` 进 git 故不得含机器私有数据。
- **修订**：D-011 中"最终用户装配面 = reins.config.ts"的表述收窄为"开发者装配面"；最终用户面 = 界面 + settings.json（本条 D-015）。

## D-016 插件启用与装配：装了就生效 + settings.json 开关

- **状态**：已定 · 2026-11-12
- **决定**：
  1. 插件放进已装目录（`~/.reins/plugins/` 或项目 `.reins/plugins/`）即生效，不要求写进任何清单；
  2. **装配三步**（每个新会话执行）：①基础清单 = 项目 `reins.config.ts` 写了 `plugins` 听它的，否则官方默认预设；②加上已装目录里的插件（同 id 不重复算，同名项目盖用户级）；③去掉 settings.json 里 `enabled: false` 的；
  3. 开关**对新会话立即生效**（不重启服务）；运行中的会话不变，关掉重开才变——内核规则"start 后不可加减插件"决定的最小粒度；
  4. **官方替换 = 显式写清单**（reins.config.ts 不列官方、列自己的）；不做"扔目录自动顶替"；settings.json 开关只能关、不能换；
  5. 内圈 5 槽位（session / llm / tools / approval / loop）不提供开关。
- **理由**："装了即用 + 界面开关"是经过大规模插件量验证的用户模型；有市场（AI 创建入口）却要求装完手改代码文件，入口等于白设。"自动顶替"被否：装载器隐规则使引擎部件可被静默换掉，排查多一层魔法；内核同槽位报错 + 开关过滤已足够。
- **理由（生效粒度）**：装配一次性发生、服务对象被他人持有，半路拔插件等于悬空引用；"请求级生效"依赖"插件从不进引擎"的架构（读者类焊死在宿主侧），Reins 的插件真装进引擎，粒度天然是"会话"。
- **后续修订**：D-030 为 MCP 槽增加"首次连接 / 定义变更需管理面确认"的例外——插件启用状态不变，但 MCP server 不自动连接、工具不自动进注册表；**D-043** 将"不给关"装配机制延伸到官方界面件 `plugin-web-ui`（不给关、不提供版本钉）；**D-048** 将第 4 条"不做目录自动顶替"收窄为"不做**静默**顶替"——同 id 且带 `engine/` 引擎槽的用户包，经确认卡显式确认后可替换官方插件。
- **后续修订（2026-12-22）**：**D-105** 第 3 条「运行中的会话不变，关掉重开才变」与生效粒度理由（半路拔插件 = 悬空引用）修订——兑现标题「装了就生效」原意（「新会话生效」为 v1 装配妥协，作废）：装配改「轮询准备 + **回合边界重挂**」，不在模型回合中处置（回合边界无在飞工具调用，即无悬空引用）；重挂 = **受影响会话 harness 整体重建**（单会话软重启，账本回放复用），内核 D-011 静态装配契约不动——第 3 条旧理由「start 后不可加减插件」在 kernel 层仍为真，本修订不推翻它、绕开它；内容槽即时可见，引擎件确认卡放行后重挂，卸载/崩溃活体回落官方（D-048 回落语义搬上活体）。

## D-017 插件格式与来源：开放目录 + 无第三方 + AI 创建

- **状态**：已定 · 2026-11-12
- **决定**：
  1. **版本目录 = 清单 + `index.js` + 开放内容目录**：`plugin.json`（name 必填 = 目录名；缺省救缺失、写错丢整段；坏清单跳过并告警）；`index.js` 为约定代码入口（纯内容包可无）；内容目录开放集合——skills / commands / hooks / mcp / agents / ui 存在即生效，各读者插件认领自己那类，**没人认领的目录装载器永远不碰**；自由区（assets / docs / 构建产物）归插件自用。
  2. **依赖 = 发布时单文件打包**（esbuild 套路）；不做 node_modules 随目录、不禁第三方库。
  3. **不做第三方分发、不做生态兼容**：无市场（marketplaces / markets.json 不建）、无外部工具同步、不认别家格式（`.mcp.json` / 聚合 hooks.json / `${CLAUDE_PLUGIN_ROOT}` 类变量 / agentskills.io 字段对齐 / codex-toml）。安装/暂存/zip 管线不做。
  4. **唯一用户侧来源 = AI 自己创建**：AI 照《插件规范》（plugins.md）用文件工具写 `~/.reins/plugins/<id>/<版本>/`，纯内容包（槽位 + ui，无 index.js），**新会话生效**；产品自带能力走 npm（官方 15 个）。
  5. 术语定名**"界面 UI"**（不用"面板/panel"）：插件可携带网页宿主渲染的界面，挂载点由网页界面边界（M4 前置）定。
- **理由**：目标用户的插件只有两个来源——产品自带与 AI 现场创建；市场、同步、兼容层的全部复杂度服务的是不存在的第三方生态。"开放目录 + 读者认领"使新增机制零改格式；单文件打包把审查面收敛到一个文件（esbuild 打包工具链的通行做法）。
- **备注**：插件机制全文见 [20-architecture/plugins.md](./20-architecture/plugins.md)；同名覆盖统一口径与 AI 更新语义在该文档待定项中收口。
- **修订**：第 3 点"不做生态兼容"被 **D-019** 收窄；第 4 点"纯内容包"被 **D-021** 补充（`ui/` 可带界面模块）；"唯一用户侧来源"被 **D-020** 收窄为"**插件**的唯一用户侧来源"；官方插件总数 15 → 16 见 **D-043**（增官方界面包 `plugin-web-ui`）；第 2 点"依赖单文件打包、不做 node_modules 随目录"与第 4 点"`ui/` 是唯一代码口子"被 **D-048** 修订——新增 `engine/` 引擎代码槽位（标准 Node 包目录，可带 package.json + node_modules，AI 自己 `pnpm install` 走审批链）。
- **后续修订**：**D-105** 包清单从自造 plugin.json 改为标准 **package.json**（name/version/description 兼任 id/版本/描述，Henira 字段住 `"henira"` 键，**无双认**——plugin.json 形状作废）；「安装 = 版本目录在盘上」正式化为「安装口」（服务端口两消费者，见 D-105 第 2 条）。

## D-018 排期甲：官方插件 15 个全进 M4；里程碑调整

- **状态**：已定 · 2026-11-12
- **决定**：
  1. 官方插件 **11 → 15**：+ `plugin-skills`（技能读者）/ `plugin-mcp`（MCP 读者）/ `plugin-hooks`（钩子读者）/ `plugin-commands`（命令收集），全部排进 **M4（v0.1 首发）**；界面 UI 是网页宿主扩展点，不占插件名额；
  2. **"网页界面 v1 边界"升级为 M4 前置**（界面 UI 挂载点、命令进输入框、设置页范围）；定稿前 M4 的 UI 与命令部分不动工；
  3. **黑窗口聊天（cli 包）移出当前里程碑，推迟到发布后**（启动服务的命令保留）；M3 多客户端演示改用两个网页。
- **理由**：技能 / MCP / 钩子 / 命令是目标用户（AI 创建插件、日常使用）的 day-1 价值，v0.1 缺它们等于缺"可用"；无生态兼容负担后四个读者实现量可控。
- **修订**：D-006"SDK + CLI + Web UI 一次性首发"中 **CLI 移出 v1**（SDK + Web 不变，黑窗口发布后启做）；D-012③ 宿主列表中 cli 相应标注发布后。
- **备注**：里程碑判据更新见 [40-roadmap.md](./40-roadmap.md) M3/M4。
- **后续修订**：D-035 / D-036 在发布后 backlog 增补两项——桌面 Electron 宿主（A1）与 `examples/cloud` 云端部署样例；`reins serve` 保留不变。
- **后续修订**：**D-041** 将第 1 条改为分三批随版本发布——M4 首发批（引擎 5＋fs＋shell）/ M5（fetch / compaction / subagent / tasks）/ M6（读者 4）；第 2、3 条不变。

## D-019 生态兼容澄清：不做导入管线，格式采用行业标准（修订 D-017）

- **状态**：已定 · 2026-11-12
- **背景**：D-017 里"不做第三方、不做生态兼容"收得过紧，不是项目所有者的本意。澄清（经复述确认）：**界面不提供导入入口、后台也不扫描别家目录规整成我们的插件；但我们的格式采用市面上的通用标准，市面上现成的 MCP server、标准 skill、生态常见写法拿来就能用。**类比：不做搬运工，插座是标准插座。
- **决定**：
  1. **仍然不做**：外部工具同步管线（多来源导入）、UI 导入入口、市场货架机器（github / git / 本地货架 + zip 暂存安装）——"用市面上的东西" = 把标准格式的东西放进插件目录，不需要上架/搬运机器。
  2. **格式兼容（要）**：SKILL.md 对齐 Agent Skills 规范（agentskills.io）；MCP 走标准协议（stdio / HTTP / SSE，plugin-mcp 本来如此）；钩子读者兼认生态聚合 `hooks.json` 写法；模板变量兼认 `${CLAUDE_PLUGIN_ROOT}` / `${ZCODE_PLUGIN_ROOT}`（= REINS_PLUGIN_ROOT）与 `${CLAUDE_PROJECT_DIR}` 等（= REINS_PROJECT_DIR）。
  3. MCP 基础已在 M4（plugin-mcp）；ACP 等其余协议接入放发布后 backlog。
- **理由**："市面上现成的东西拿来就能用"靠**格式即标准**达成，不靠搬运管线；搬运 / 上架机器的全部复杂度服务的是我们不提供的第三方分发与导入。
- **修订**：D-017 第 3 点"不做生态兼容"收窄为"不做导入 / 同步管线与市场机器"；其余（版本目录格式、单文件打包、AI 创建）不变。
- **后续修订**：**D-105** 「不做市场」改「**暂缓**」——市场批立项时以分发形态定方案（npm 仓库分发则插件家届时 npm 化；索引+目录包下载则维持纯目录书架）；导入 / 同步管线与 zip 暂存禁令不变。

## D-020 技能来源补口：只读扫描 `.agents/skills`（修订 D-017 第 4 点边界）

- **状态**：已定 · 2026-11-12
- **决定**：
  1. 技能读者除已装插件包的 `skills/` 外，**只读**扫描两个外部目录：项目 `<repo>/.agents/skills/` 与用户 `~/.agents/skills/`；形态限 agentskills.io 标准目录包 `<name>/SKILL.md`（不递归任意层级）；
  2. **优先级四级**：项目插件 `skills/` > 项目 `.agents/skills` > 用户插件 `skills/` > 用户 `~/.agents/skills`；同名时高层级赢；
  3. **只读三不**：不创建目录、不复制 / 迁移文件、不登记为插件（不进 `~/.reins/plugins/`、无 `plugin.json`、无开关）；目录不存在 = 没有；外部技能的"开关"就是文件本身；
  4. **不新造** `~/.reins/skills/` 与项目 `.reins/skills/` 根。
- **理由**：D-019 承诺"市面现成 skill 直接可用"，而市面 skill 的标准落点就是 `.agents/skills`（dsh 按 rank 200 / 500 读它，ZCode 亦用同一目录）；只读扫描是兑现承诺的最小改动。不新造自家根：多一套根 = 多一套冲突裁决与启停语义（无消费者的目录只会制造歧义）。
- **修订**：D-017 第 4 点"唯一用户侧来源 = AI 创建"收窄为"**插件**的唯一用户侧来源"；技能文件可来自标准外部目录（只读）。D-019"格式即标准"因此落到技能这一类上。
- **后续修订**：D-032 将技能优先级调整为 **项目 `.agents` > 项目插件 > 用户 `.agents` > 用户插件 > 官方随包**（同层显式文件优先）；本 ADR 的其余内容不变。
- **备注**：格式与优先级全文见 [plugins.md](./20-architecture/plugins.md) §4；数据目录视角见 [data-directory.md](./20-architecture/data-directory.md) §1 外部只读说明。

## D-021 界面 UI 形态：ESM 模块 + 类型化挂载点（不 eval）

- **状态**：已定 · 2026-11-12
- **决定**：
  1. 插件界面 = `<version>/ui/` 下的 **ESM 模块**（清单 `ui.entry` 指定，缺省 `ui/main.js`），导出 `apply(ctx)`；宿主以只读静态路由伺服**该插件的版本目录**（禁路径穿越），网页用 `import()` 加载；
  2. 模块只依赖两类东西：`react`（import map 指到宿主同一份）与同目录相对路径文件；第三方实现库必须自带（随模块打包），宿主不解析 `node_modules`；**禁止** Node API、自带 React、改写应用根节点 / `document.body`、读别的插件的 DOM / 样式；
  3. 宿主门面 v1 只有一个方法：`ctx.registerSlot(name, component, { order? }) → disposer`；插件的样式、监听、定时器全部在 `apply` 内注册、随页面卸载撤销；
  4. v1 挂载点三个：`session.top`（会话页顶部）、`composer.above`（输入框上方）、`sidebar.right`（右侧栏）；名字以 web 实现为准，数量与位置不变；
  5. **不求值源码**：不用 `new Function` / eval / 字符串执行；模块是普通 ESM，加载或渲染失败 = 该插件标损坏并告警，不影响其他插件与宿主；
  6. 安全口径：**同源同权限，不是安全边界**；门面不提供凭据、文件、进程能力；插件来源仍限"用户自己装的 / AI 创建的"。
- **理由**：祖宗（dsh）的 UI 扩展就是"模块 + 类型化 slot"——`dsh.client` 声明 + `lib/client.js` / AI 模板的 `client.js`，经模块装载器物化、`ctx.slots.register` 注册，源码即产物、无构建、无 eval；`new Function` 求值路线则被实践验证为"明确非安全边界"且表达力受限。模块路线保留"AI 直接写、无构建"，同时去掉求值面与门面方法集的维护账。纯声明式表达力不够（倒计时这类有行为的小件做不出来），不取。
- **修订**：D-017 第 4 点"纯内容包（槽位 + ui，无 index.js）"补充边界：**`ui/` 是唯一可带代码的口子**（界面模块，非引擎代码）；其余槽位仍为纯内容。
- **备注**：网页界面 v1 边界余项（命令进输入框、设置页范围）仍在 [50-open.md](./50-open.md) 🟡；契约全文见 [plugins.md](./20-architecture/plugins.md) §4。
- **后续修订**：D-028 把宿主门面从 1 个方法扩为 12 个（`ctx.host`）；D-030 补插件安全基线；D-031 增加可选 `ui.slots` 静态声明（运行时仍为准）。ESM / 不 eval / 三挂载点不变；**D-043** 延伸为槽位模型（增 `replaceSlot` 替换官方默认件）并立宿主标准件出口（import map 与 react 同口子）；**D-048** 新增 `engine/` 引擎代码槽位——"`ui/` 是唯一可带代码的口子"自此不再成立，模块加载 / 不 eval 的规矩对 `engine/` 同样适用。

## D-022 替换粒度：整份清单 + TS 表达式，不设补丁层

- **状态**：已定 · 2026-11-12
- **决定**：
  1. 插件清单只有"整份"一种形态（`cfg.plugins ?? defaultPreset`）；**不加**按 id 覆盖 / 新增行的 patch 语法，也不引入分层 patch 文件；
  2. 常见改法用 TS 表达式：`defaultPreset.filter(...)`（换 / 删）、`[...defaultPreset, mine]`（加）、`defaultPreset.map(...)`（整只替换）；三种写法进 [interfaces.md](./20-architecture/interfaces.md) §config-loader 作范例；
  3. 同一槽位两个插件 = 内核 `use()` 立即报错（D-016 已有），不做"后者静默赢"。
- **理由**：祖宗的 patch 层（bundle → profile → home → `--patch`，按 id 整段替换 + insert）是给 **YAML** 用的——YAML 表达不了 `filter` / `map`，才需要补丁小语言；我们的配置是 TS，补丁能力本来就有。再加 DSL = 两套语义漂移 + 维护税（dsh 为"insert 的行也要能被后续 patch 改"专门修过一次，见其 `vendor/README.md` 本地修改第 11 条）。
- **重开条件**：出现非 TS 配置宿主（桌面端 JSON、跨语言 SDK 共享装配）时，在 TS API 之上加翻译层（同 D-011 后门），不推翻既有物。

## D-023 内核：继续自研微内核，不 vendor cordis

- **状态**：已定 · 2026-11-12
- **决定**：
  1. `kernel` 维持自研（四模式 + 槽位 + `inject` + `effect`，P7 体量目标 < 1000 行），**不 vendor cordis**；
  2. M1 增加"**语义钉子**"测试清单——照 dsh 对 cordis 的 22 条本地补丁中与内核相关的边界写：重入卸载、setup 内注册、pending 时新增 `inject`、waterfall 否决、unloading 时拒绝注册；
  3. **M2 收尾设决策闸门**：若 ① 内核 bug 拖慢引擎闭环，或 ② 出现"会话内热加插件 / 配置热重载"的真实需求，再评估 vendor cordis core（MIT，可换）；否则维持自研。
- **理由**：cordis 的价值大半在 loader / HMR / YAML 配置树——我们 D-011 / D-015 明确不要，vendoring 后要替换掉 loader，剩下的 core 不大；dsh 为这套 vendor 维护 22 条补丁，说明"用别人的也要跟着踩"，而我们的四模式语义已按 cordis 对齐（D-012），换不来产品能力，只换来与 dsh 同形。M1 把上游踩过的坑当测试清单，是零成本拿走它的经验。
- **备注**：研究存档 [30-research/deepseek-harness.md](./30-research/deepseek-harness.md) 增补"插件机制谱系"一节（dsh 2026-09-16 已退役模型侧动态 `define/run`）。

## D-024 插件更新语义：写新版本目录（结掉 plugins §6 待定）

- **状态**：已定 · 2026-11-12
- **决定**：已装插件更新 = **写新的版本目录**（版本号自增），不覆盖旧版本；`settings.json` 的 `plugins.<id>.version` 可钉版本，缺省取最高版本；旧版本保留、可回滚。AI 创建与更新走同一套规则。
- **理由**：与 D-017"版本级不可变"自洽；覆盖同一版本会让钉版本、回滚、内容缓存全部失真。"单版本目录覆盖写"的实践是不够好的妥协，不搬。
- **备注**：plugins.md §2 / §6；data-directory.md §2 / §5。

## D-025 新增 `commands` 槽位（protocol）

- **状态**：已定 · 2026-11-12
- **背景**：D-018 把 `plugin-commands` 排进 M4，但 protocol 里没有命令投递通道——"经宿主喂给输入框"没有接口，该插件无法按 P8 同权实现。
- **决定**：protocol 新增 `CommandService` 槽位，由官方 `plugin-commands` 实现并占用：
  - `list(): Promise<CommandInfo[]>`（`name` / `description` / `argumentHint?` / `source`）；
  - `expand(name, args): Promise<string>`（替换 `$ARGUMENTS`，返回待发送文本）。
    宿主（web / server）消费：把展开后的文本放进输入框（是否直接发送由宿主决定）；命令收集范围 = 本会话可见的已装插件 `commands/`。
- **理由**：命令是"人发起、不经模型轮次"的能力（dsh 的 `CommandDefinition` 同理），不是工具；放进一个槽位保持"官方插件同权"，避免宿主直接扫目录绕过 P8。新增槽位按 packages.md 规则 6 立 ADR。
- **备注**：interfaces.md `SlotMap` / `CommandService`；packages.md `plugin-commands` 与"槽位实现归属"；plugins.md §4。

## D-026 官方随包技能：创建技能有家（修订 D-020）

- **状态**：已定 · 2026-11-12
- **背景**：D-017 说创建载体 = 《插件规范》+ 官方创建技能，但 15 个官方包里没有承载它的包；技能读者只扫已装版本目录与 `.agents/skills`，官方 npm 包不在扫描范围。
- **决定**：技能来源增加第五级 **官方随包技能**——官方 npm 包内的 `skills/` 目录（**最低优先级**；由 config-loader 导出随包技能目录清单，plugin-skills 按清单扫）；创建技能随 `plugin-skills` 包发布。
- **理由**：创建技能是产品自带内容，既不该进用户版本目录，也不该让用户手放到 `.agents`；dsh 的 bundled skill 也是这个位置与优先级。最低优先级保证项目 / 用户内容永远能覆盖它。
- **修订**：D-020 的四级优先级扩为五级：项目插件 > 项目 `.agents/skills` > 用户插件 > 用户 `~/.agents/skills` > 官方随包。
- **后续修订**：D-032 对调前两级与中间两级，最终顺序为 **项目 `.agents` > 项目插件 > 用户 `.agents` > 用户插件 > 官方随包**；"官方最低"不变。
- **备注**：plugins.md §4 / §6 / §7；packages.md `plugin-skills`。

## D-027 事件缝命名统一：`tools/*` + `approval/request`

- **状态**：已定 · 2026-11-12
- **背景**：同一组缝在 loop.md（`loop/pre-execute`）、tools-approval.md（裸 `pre-execute`）、plugins.md（`tools/pre-execute`）三处三个名字，钩子映射无法写清。
- **决定**：
  1. 工具管线缝归 plugin-tools：`tools/pre-execute`（waterfall，allow / deny / ask）、`tools/post-execute`（waterfall）；
  2. loop 自己的缝：`loop/pre-step`、`loop/request`、`loop/turn-stopping`；
  3. 审批钩子缝：`approval/request`（waterfall）——规则链全未命中、交给宿主 answerer **之前**；监听者可返回 allow / deny / ask / undefined（ask = 照常弹卡）。凭据硬拒与 deny 规则仍在它之前，**钩子不能放行凭据**；
  4. 钩子读者把生态事件映射到这些缝（plugins.md §4 表）：`PreToolUse` → `tools/pre-execute`，`PermissionRequest` → `approval/request`，`PostToolUse` / `PostToolUseFailure` → `tools/post-execute`（失败分支）。
- **理由**：缝的归属跟实现走（管线是 tools 插件），名字才能稳定；loop.md 原表把工具缝记在 loop 名下只是叙述视角，改掉不影响语义。
- **备注**：loop.md §4、tools-approval.md §2 / §3、plugins.md §4、principles.md P4。

## D-028 插件 UI 宿主门面：12 方法（C 档）

- **状态**：已定 · 2026-11-12
- **背景**：D-021 只定了「ESM 模块 + `ctx.registerSlot` + v1 三个挂载点」，插件 UI 只能展示。对照已实现的大规模插件平台形态（多挂载点 × 多形态、host 门面 12 方法），确认「能看不能动」的界面做不了带界面的工具小件。用户选择 C 档：全套 12 方法。
- **决定**：
  1. UI 模块 `apply(ctx)` 的 `ctx` 增加 **`host: PluginUiHost`**，12 个方法分三组：
     - **对话**：`sendPrompt(text)` → 回执 `{ messageId, sessionId }`（`messageId` 为 null = 发送失败）；`onTurnFinished(receipt, cb)` → 恰一次，四终局 `ok / interrupted / error / submit_failed`；`prefill({ chip?, text })`；`renderMarkdown(text, opts?)`；
     - **数据**：`useResource(address)` → 三态快照（loading / live / failed；失败保留上次数据）；`listPlugins({ category? })`；`listDir(path)`（只限会话工作区）；`listSessionsByCwd(cwd)`；
     - **宿主**：`getSession()`；`openInExplorer(path)`（仅桌面宿主，其他宿主返回 false）；`openPlugin(id, view?)`；`getInitialView()`（本次 view 读后即焚、按插件隔离）。
  2. **单向阀**：UI 模块 → 中柱只有 `sendPrompt` 一条路；AI → UI 模块没有事件流；模型不知道 UI 模块存在。`onTurnFinished` 只收该模块自己发起那一轮的终稿，不订阅全局回合事件。
  3. `useResource` 地址格式 `henira-data://<pluginId>/<mcpServer>/<tool>?args=<URL 编码 JSON>`；宿主 2 秒共享轮询（同地址共用、引用计数、末订阅者退订）；30 秒超时、结果 200 × 1024 字符截断；只允许调用**同一插件 `mcp/` 里声明过的 server**（越权 403）；失败保留旧数据。
  4. `onTurnFinished` 的四终局与 loop 的 `turn/end.reason` 映射：正常完成 → `ok`；用户中断 → `interrupted`；错误 → `error`；提交失败 / 未进入回合 → `submit_failed`（映射表写在 plugins.md §4）。
  5. 门面只存在于 **web 系宿主**（web / Electron / 云端网页 / 手机网页）；TUI 与 headless 没有插件 UI，不实现该门面。
  6. **不求值**：UI 模块仍是 ESM 模块加载（D-021），不引入 `new Function`。
- **理由**：没有门面的 UI 只能做展示件；带界面插件的实际需求是「发问 + 落定 + 取数 + 插件互开」。单向阀保留「UI 不是第二个对话窗口」的边界（dsh 的 receipt ≠ result 教训）。
- **不采用**：`new Function` 求值、7×5 矩阵作为 v1 契约（v1 仍三个挂载点，扩展另议）、多家生态导入（D-019）。
- **备注**：interfaces.md `PluginUiHost`；plugins.md §4；packages.md `web`；40-roadmap.md M4。
- **后续修订**：**D-042** 将第 2 条单向阀改为双向事件流（订阅 opt-in、增量可并、终局必达、输入仍单口）；**D-043** 延伸槽位模型（界面全插件化），12 方法门面结构不变。

## D-029 插件管理面：列表 / 详情 / 版本 / 卸载 / 数据区

- **状态**：已定 · 2026-11-12
- **背景**：AI 创建插件后，用户需要「看见装了什么、坏在哪、怎么切版本、怎么删」。用户选择管理面含安装 / 卸载 / 数据区；但 D-019 已定不做导入 / 同步管线与市场 / zip 暂存安装，必须先把「安装」的口径定死。
- **决定**：
  1. **安装 = AI 创建版本目录**（D-017）；设置页**不提供**从市场 / zip / 外部目录导入的入口，也不建后台扫描同步管线（D-019 不变）；
  2. **列表 / 详情**：插件 id、名称、版本、启用状态、槽位清单（skills / commands / hooks / mcp / agents / ui）、损坏原因；坏插件不挡启动，但列表必须可见告警；
  3. **版本**：列出已装版本、当前生效版本；`settings.json plugins.<id>.version` 钉版本（D-024）；切版本只影响新会话；
  4. **卸载**：删除 `~/.reins/plugins/<id>/`；默认**保留** `plugins-data/<id>/`，显式勾选才删除；删除前列出影响面，只影响新会话；
  5. **数据区**：显示 `plugins-data/<id>/` 占用，可单独删除；删除需二次确认；
  6. **边界**：只操作 `~/.reins/plugins/` 与 `~/.reins/plugins-data/`（项目级同理），拒绝路径穿越；不做注册表安装、不做市场。
- **理由**：管理面是「AI 能造」的必要配套——造出来看不见、坏了不知道为什么、删不干净，用户不敢用。安装口径必须与 D-017 / D-019 自洽，不能借「管理面」把导入管线放回来。
- **备注**：plugins.md §6；data-directory.md §2 / §5 / §7；packages.md `web` / `server`；40-roadmap.md M4。用户确认（2026-11-12）：管理面不设"安装"按钮，安装 = AI 创建版本目录。
- **后续修订**：**D-048** 管理面补两件事：带 `engine/` 的包首次生效前弹确认卡（写明替换谁、代码路径、依赖数；版本升级重弹，同版本只一次）；插件行显示"已被用户插件替换（来源 + 版本）"。
- **后续修订**：**D-105** 管理面增「**添加插件**」本地目录入口，与会话内受控安装工具共用同一服务端口——原「不设安装按钮」翻案（架子一份两用）；市场 / zip 导入仍不做（D-019 边界不变）；管理服务收拢进官方件 `plugin-manager`（存量 plugins REST 改薄壳转发）。

## D-030 插件安全基线：凭据不进插件文件、静态资源 sandbox、MCP / hook 明示

- **状态**：已定 · 2026-11-12
- **背景**：同类平台的真实缺口：若插件 MCP 配置落在「只读放行」范围里，模型可以直接读、不弹窗；API key 若写进 `env` / `headers` 就泄进模型上下文。Reins 的凭据铁律是「只在 `config/credentials.json`」，但插件文件没有写死禁令。
- **决定**：
  1. **凭据不进插件目录**：`plugins/<id>/<version>/` 与 `plugins-data/<id>/` 的任何文件都不得写 API key / token / 密码；`mcp/*.json` 的 `env` / `headers` 只放非敏感配置。加载器对敏感键名（key / token / secret / password 等）做检查，命中则拒绝该 MCP server 并告警；
  2. **MCP 需要的密钥由宿主注入**：来源 `config/credentials.json`，不进插件文件、不进事件 / 日志 / 模型上下文。插件文件只写引用名，具体引用语法随 plugin-mcp 实现定；规范先禁止明文；
  3. **静态资源隔离**：插件自带的 html / svg / js 等以文档形式伺服时，必须带 `CSP: sandbox`（opaque origin）；ESM UI 模块与宿主同源，**不是安全边界**（D-021），不得写入凭据；
  4. **MCP 定义变更要确认**：新增 / 修改 `mcp/*.json` 会导致自动 spawn，宿主在插件管理面首次连接或变更后必须让用户确认（安装动作本身即确认）；
  5. **hooks 要明示**：创建 / 启用 hook 时，宿主必须展示 event 与将执行的命令；拦截类（退出码 2）要说明影响面。
- **理由**：这四条都是同类平台实际暴露过的缺口；插件越强，越要把「作者可信」与「凭据不可见」写死。UI 不是沙箱这一点 D-021 已定，本 ADR 补的是「插件文件不是保险箱」。
- **备注**：plugins.md §4 安全规则 / §6.4 管理面；data-directory.md §8。

## D-031 UI 位置静态申报：可选 `ui.slots` + 运行时权威

- **状态**：已定 · 2026-11-12
- **背景**：D-021 定的是"清单不带 slot，挂载点由模块运行时注册"——不申报位置，插件页无法提前展示，AI 自测也没有静态目标。用户选择按建议实施。
- **决定**：
  1. `plugin.json` 的 `ui` 段增加**可选** `slots?: string[]`：声明该 UI 模块计划挂载的位置（v1 取值 `session.top` / `composer.above` / `sidebar.right`；宿主扩展后按各宿主自己的词表校验）；
  2. **运行时 `ctx.registerSlot` 仍是唯一权威**：实际挂哪由模块运行结果决定；`ui.slots` 只作插件页展示、加载前校验、AI 自测提示；
  3. **只在 `ui.slots` 存在时校验**：声明了但没注册 → 告警（死声明）；注册了但没声明 → 告警（漏声明）；声明了未知挂载点 → 丢弃该条并告警；`ui.slots` 不是数组 / 类型错 → 忽略该字段（保留 `entry` / `title`）并告警；插件照常加载，不阻断；
  4. 不写 `ui.slots` 完全合法，行为与 D-021 相同；
  5. 字段名是 `ui.slots`（不是 `slot`）；一个 UI 模块可声明多个挂载点，同一组件可挂多处，由 `registerSlot` 决定。
- **理由**：可选声明 + 运行时权威，兼顾可发现性与单一真源；强制静态（C）会让 AI 先猜位置并制造两套真源，纯运行时（A）则插件页 / AI 自测没有静态目标。
- **备注**：plugins.md §3 / §4；50-open 勾掉 UI 位置项；D-021 加后续修订指针。
- **后续修订**：D-033 区分"属于别的宿主词表"（静默忽略）与"完全未知"（告警并忽略）；**2026-11-24 R202 / D-085** 静态申报校验落码——宿主装载 UI 模块后把 manifest `ui.slots` 与实际注册双向比对（未知挂载点丢弃并告警、死声明/漏声明告警），只告警不阻断。

## D-032 同名覆盖统一口径：作用域优先 + 显式文件优先

- **状态**：已定 · 2026-11-12
- **背景**：同名覆盖各家口径不一（有的按项目赢、有的按作者赢）；Reins 一直挂着"同名覆盖统一口径"待定。用户同意按"用户自己写的文件应该盖过插件打包内容"收口。
- **决定**：所有具名内容一条链——
  1. **项目独立定义**（项目 `.agents/skills`、项目 `.reins/agents`）
  2. **项目插件槽位**（项目 `.reins/plugins/*` 的 skills / commands / agents）
  3. **用户独立定义**（`~/.agents/skills`、`~/.reins/agents`）
  4. **用户插件槽位**（`~/.reins/plugins/*`）
  5. **官方随包**（官方 npm 包内的 skills / commands / agents）

  落到各类：
  - **技能**：项目 `.agents` > 项目插件 > 用户 `.agents` > 用户插件 > 官方随包；
  - **命令**：项目插件 > 用户插件 > 官方随包（没有独立命令根）；
  - **子智能体**：项目 `.reins/agents` > 项目插件 > 用户 `~/.reins/agents` > 用户插件 > 官方随包；
  - **同名插件**：项目内容包 > 用户内容包；内容包 id 与官方插件 id 相同 → **跳过内容包并告警**（官方 id 保留）；同 id 多版本仍按 D-024（钉版本 / 最高版本）。

  **同层多插件同名**：按插件 id 字典序，靠前者赢，并告警；要覆盖就改 id / 名字。同名比较不区分大小写（Windows 文件系统一致）。
- **理由**：作用域优先保证项目盖用户；同层显式文件优先保证"我写的文件不被插件静默盖掉"；插件 id 字典序给出确定性，避免目录扫描顺序造成跨平台差异。
- **修订**：D-020 / D-026 的技能五级顺序对调为 **项目 `.agents` > 项目插件 > 用户 `.agents` > 用户插件 > 官方随包**（前两级、中间两级互换）；D-026 的"官方最低"不变。
- **后续修订**：**D-048** 补同名插件的引擎层语义——同 id 且带 `engine/` 的用户包经确认卡显式确认后**替换官方插件**（优先级：项目 > 用户 > 官方 npm）；本条"跳过内容包并告警"仅适用纯内容包（无 `engine/`）。
- **备注**：plugins.md §4 技能来源 / §7.1；50-open 勾掉同名覆盖项。

## D-033 宿主槽位词表：按宿主定义、按需扩展，不做 7×5

- **状态**：已定 · 2026-11-12
- **背景**：v1 只有三个挂载点；移动端单栏没有 `sidebar.right`，不能照搬桌面；7×5 那类大矩阵是产品级界面的产物，不是框架必须先造的。
- **决定**：
  1. **v1 桌面 Web 保持三个**：`session.top` / `composer.above` / `sidebar.right`；不做大矩阵承诺；
  2. **槽位词表按宿主定义**：每个宿主声明自己认识的槽位；`ui.slots` 与 `ctx.registerSlot` 都按**当前宿主**的词表校验；
  3. **共享核心两个**：`session.top`、`composer.above` 在所有 web 系宿主（桌面 / 手机网页 / Electron / 云网页）语义一致；`sidebar.right` 仅桌面 Web；
  4. **移动端词表等移动 UI 设计时再定**：可复用共享核心；不得复用 `sidebar.right`；具体名字（如 `mobile.sheet` / `mobile.drawer`）到那时按真实布局定；
  5. **桌面扩展按需加**：`sidebar.left` / `session.bottom` / `titlebar` 等只在真实插件需要时逐个加；每次都是 Web 宿主的 UI 改动，不动内核；
  6. **未知槽位处理**：属于别的宿主词表的槽位 → 静默忽略；完全未知的槽位 → 告警并忽略；插件继续加载，不阻断。
- **理由**：槽位是宿主 UI 的产物，不是内核概念；宿主不同，词表就该不同。按需扩展避免为不存在的插件造 35 个位置，也避免移动端硬套桌面。
- **备注**：plugins.md §4 挂载点 / §7.2；D-031（`ui.slots` 按宿主词表校验）；D-028（门面只 web 系宿主）。
- **后续修订**：**D-057**（2026-11-17）行级四缝入词表（3→7）；**D-062**（2026-11-18）区域三名正名为宿主代码三名 `sidebar` / `conversation` / `composer`（原 session.top / composer.above / sidebar.right 作废——三名从未在宿主实现，按文档写插件会被静默忽略，两张皮病根除）＋ 结构性槽 `layout` 与右栏 tab 框架入词表（7→10）；第 1 条"不做大矩阵承诺"修订为"结构性槽逐个拍板入表、不预造矩阵"；第 3 条共享核心改为行级三条。

## D-034 宿主形态总口径：一引擎多宿主，三拓扑

- **状态**：已定 · 2026-11-13
- **背景**：对照 dsh（多 profile：web 有服务、headless 无服务）与同类"一切形态皆客户端、headless 也起服务"的单一拓扑实现，确认 Reins 归属。项目所有者确认理解后拍板：Reins ①③并存。
- **决定**：
  1. **引擎（kernel + 插件）是库**：不知道 HTTP、不画界面、不占端口；宿主装配引擎并决定其位置；**server 是宿主之一，不是必经层**；
  2. **三拓扑**：①一对多（多客户端连一个 server）、②一对一（私有 server，①的退化用法，不单列）、③零服务（进程内嵌：无 server、无端口、无 HTTP）；
  3. **归属**：Web ①、桌面 ①（D-035）、headless 与 sdk 进程内嵌 ③、云端 ①远程（D-036）；TUI / npm / 移动端待定（50-open 🟢）；
  4. **CLI 是命令入口不是界面**（黑窗口聊天发布后，D-018）；`reins serve` 是①的服务端半边；
  5. **宿主契约四条**：配置注入（ConfigService）/ InteractionService 实现 / 事件消费 / 输入投递（hosts.md §3）。
- **理由**：库优先使 headless / SDK / 脚本零成本（不用先起服务）；①③用同一份引擎代码，只是住处不同。"一份协议多形态"保留（①系全说 server 协议），去掉的是"必须起服务"的强制。
- **备注**：[hosts.md](./20-architecture/hosts.md)；与 D-010 / D-012③ 互补（那两条定引擎形态，本条定宿主形态）。

## D-035 桌面宿主＝A1；server 升正式宿主；回环三件套

- **状态**：已定 · 2026-11-13
- **背景**：桌面三路——A1（utilityProcess 起 server 子进程 + 窗口加载回环地址）、A2（引擎进主进程 + IPC）、A3（主进程内嵌 + 进程内回环 server）。三路的界面适配相同，差别在进程摆放与通信层。
- **决定**：
  1. **A1**：Electron 主进程以 utilityProcess（受管子进程，退出自动回收）拉起 server 包——与 `reins serve` 同一份代码；窗口加载 `http://127.0.0.1:<随机端口>`，同源伺服 web 构建，**界面与 server 零改动**；server.json 握手、防双开（后启实例读到 server 已活 → 只开新窗口）；
  2. **server 由"示例级"升"正式宿主"**（packages.md 同步改）；`desktop` 包列入宿主层（中远期，薄壳：托盘 / 自动更新 / 防双开，不实现引擎 / 协议 / 界面）；
  3. **回环三件套**（server 诞生日起生效，M3）：默认只绑 `127.0.0.1`（公网 / 局域网开放 = 显式配置）；随机端口；Host / Origin 头校验 + 可选 token 位；
  4. **排期中远期，不阻塞 M1–M4**：`reins serve` + 浏览器 M3 即可用，桌面只是它的壳。
- **理由**：崩溃隔离（引擎死 = 子进程死，窗口活着可提示重启）；主进程保持轻（utilityProcess 的设计目的）；`reins serve` 反正保留，"server 作为独立进程"的代码路径已存在，A3 实际省不下东西。A2 被弃：web 界面永久双轨（HTTP+SSE 与 IPC 两套通信实现）。
- **重开条件**：禁止本机监听端口的部署硬约束 → A2；强制单进程 → A3。
- **修订**：D-012③ 宿主层清单增补 `desktop`；D-018 发布后 backlog 增补桌面宿主与 `examples/cloud`。
- **备注**：[hosts.md](./20-architecture/hosts.md) §4；packages.md `server` / `desktop`；40-roadmap.md M3 判据与 backlog。

## D-036 云端＝分层丙案：不立 cloud 宿主包

- **状态**：已定 · 2026-11-13
- **背景**：云端比本地差四样——验钥匙（鉴权）、归属（多用户）、容器生灭（编排）、HTTPS。三案：甲全进 server 包、乙独立 `@reins/cloud` 宿主包、丙分层各归其位。项目所有者选丙。
- **决定**：
  1. **丙（分层）**：token 验证与会话 user 字段进 server / protocol；容器编排 = `examples/cloud` 部署样例（docker-compose），**不进任何代码包**；HTTPS 靠前置代理（nginx / Caddy）；账号 / 计费等商业化机器在开源仓库外；
  2. **不立 `@reins/cloud` 宿主包**——一份协议本地云端通吃；重开条件：云端真出现与本地不同的协议需求（换流式通道 / 计费接口）再立包；
  3. **云容器本身即沙箱**：云端不需要沙箱插件；本地沙箱插件（packages.md 外圈）与云不共用机制，设计另议（50-open 🟢）；
  4. 默认仍只绑回环（D-035 三件套）；对公网开放是自托管 / 云端部署时的显式配置。
- **理由**：真正要写的只有 token 与 user 字段且都很小；容器生灭是运维不是功能代码；乙在"宿主互不依赖"规则下还得先抽公共 HTTP 库（预交税）；分层方案一个 `createClient({ baseUrl, token })` 通吃，一人一容器一进程，撑不起常驻包。
- **备注**：[hosts.md](./20-architecture/hosts.md) §5；packages.md `examples/cloud`；40-roadmap.md backlog。

## D-037 npm 形态：sdk 纯 TS + web 可嵌入；headless 为 cli 子命令

- **状态**：已定 · 2026-11-13
- **背景**：四个遗留形态项中，只有 npm 拆包"现在不定会返工"——它决定 M3 的 web 包怎么搭骨架。三案：a) `@reins/sdk` 单包全含（核心 + UI 混装）；b) `@reins/sdk` + `@reins/sdk/web` 子路径；c) 不造新形态——sdk 保持纯 TS，web 做成"可嵌入"（构造时注入 client），npm 用户两包组合。项目所有者选 c。
- **决定**：
  1. `@reins/sdk` **纯 TS**：进程内嵌 runtime + 远程 client 双形态不变，**零 React / 零界面依赖**——跑脚本、嵌后端的用户不被界面依赖纠缠；
  2. `@reins/web` 保持独立包，并**可嵌入**：界面组件以 `createWebApp(client)` 类形式暴露，client 从外部注入（本地 HTTP+SSE client 或 sdk 远程 client 皆可）；web 自身的宿主用法 = "注入默认 client"的特例；
  3. **不造 `@reins/sdk/web` 子路径、不把 UI 搬进 sdk**；想要界面的 npm 用户 = `@reins/sdk` + `@reins/web` 两包组合；
  4. **headless 用户入口 = cli 子命令 `reins run`**（进程内嵌③），不立独立 `@reins/headless` 包；M2 起由 examples/mock 直接覆盖验证，入口时点随 cli，不因本决定新增排期；
  5. **生效时点：建 web 包之前（M3）**——先做成纯应用宿主、回头改造成可嵌入是真实返工，这正是本条必须在现在定稿的原因。
- **理由**：不新增任何包或形态（packages.md 早已如此），只给 web 加一条设计约束；"核心 + UI 先混装、二期再拆"是同类实践里被验证为不舒服的终点，我们没有必要先混后拆；a 案让 SDK 用户被迫背 React；b 案把两份职责塞进一个包。
- **修订**：D-034 第 3 条归属中 npm 项由本条定稿（TUI / 移动端仍为待定）。
- **备注**：hosts.md §2 / §6；packages.md `sdk` / `web` / `cli` 行；40-roadmap.md M3 内容；50-open npm 项勾掉。

## D-038 web 升正式宿主（与 server 同级）

- **状态**：已定 · 2026-11-13
- **背景**：D-035 只把 server 从"示例级"升为正式宿主，web 的"宿主示例"标签保留。全文档通读发现张力：desktop 整只复用 web（界面零改动），云端 / 手机将来同用一套界面——载重墙标"示例"名不副实。项目所有者拍板：web 也升正式宿主。
- **决定**：`@reins/web` 升**正式宿主**（与 server 同级）；00-vision 与 packages.md 的"宿主示例"表述移除。负面清单原意不变——框架不做成最终用户产品，宿主是自举狗粮；"正式"指它是所有 web 系宿主（web / desktop / 云网页 / 手机网页）的界面本体，不是可随意改动的演示代码。
- **理由**：桌面（D-035）、云端（D-036）、移动端（hosts.md §6 倾向）全部复用这份界面；"示例"标签会误导贡献者低估它的地位与改动成本。
- **备注**：hosts.md §3 / §4；packages.md `web`；00-vision。

## D-039 审批判定链补默认放行层、灾难硬拒与子智能体审批规则

- **状态**：已定 · 2026-11-13；**第 4 条 2026-12-03 v1.4 改判**（子智能体一律不问，所有者拍板——见下「修订」与 [subagent.md](./20-architecture/subagent.md) §3.9 / §8；落码 M5 批 1）
- **背景**：判定链原止于"无规则命中 → 宿主 answerer"，缺"哪些工具不用问就能用"的默认层——照旧文档连读文件都要弹卡，headless 首跑什么都干不了。各家公开实现（ZCode / Claude Code / OpenCode）全部有此层。
- **决定**：
  1. **默认放行层**：无规则命中时 `isConcurrencySafe: true`（只读标记）自动放行、照常落 `approval/decided` 审计；web_fetch 类只读工具因此免问；`deny` 压倒一切（链首）；headless 开箱可跑只读任务，写类靠 `permissions.json` 规则；
  2. **灾难操作硬拒**：灾难性命令（`rm -rf /`、格式化、`dd`、shutdown 等）与凭据同列链外，任何规则、任何标记都放不了行；清单由官方 approval 插件承担，官方 shell 工具执行前内置检查；
  3. **路径围栏在工具内部**：默认层只看工具标记；工作区内直接执行、区外调 `requestPermission`、凭据与灾难仍硬拒；
  4. **子智能体审批**：~~前台问（经父会话 UI、`origin` 标注来源）/ 后台永不问（fail-closed 拒、写进报告）/ 两种都继承父会话规则；不采用 dsh"钉死 never + 工具面收紧"案~~
     - **修订（2026-12-03，v1.4 所有者拍板）**：子智能体一律不问——提示注入高危上下文不得向用户发起交互。每次 activation 起点做权限快照（PromptOptions = 父会话当前记忆；父会话级允许集以 `source:'delegation'` 种入子账本），快照之内放行、快照之外一律拒、永不问；审批插件以「永不问」装配（不接 interaction 槽），边界直接落 `approval/decided{decision:'rejected', reason:'subagent-no-ask'}`；`ask_user` 从子工具面结构性剔除。改判记录与回头条件见 [subagent.md](./20-architecture/subagent.md) §3.9 / §17（内核沙箱落地后"拒了重派"摩擦仍真实存在且用户要求时再加回转发——账本只加事件，纯增量）。
- **理由**：主流一致——读类免问 + deny 压倒一切 + 灾难硬拦（ZCode `service.ts:565-576`；Claude Code 同构）；子智能体"前台问 / 后台拒"取 Claude Code 分法（后台子智能体自动拒），各家多取前台问。
- **修订**：principles.md P5 补"灾难操作与凭据同列链外"；D-027 的 `approval/request` 缝表述更新为"规则链（含默认放行层）未命中后"。
- **备注**：[tools-approval.md](./20-architecture/tools-approval.md) §3 / §3.2；principles.md P5；40-roadmap.md M2 判据。
- **后续修订**：**D-049** 将第 3 条"路径围栏在工具内部"的归属改写为"**围栏跟着能力走**"——围栏住进 fs 能力服务，注入该服务的工具件皆受围栏；判定链、默认放行层与灾难硬拒语义不变。

## D-040 模型接入钉死 AI SDK；模型参数字典 = models.dev（配置层）

- **状态**：已定 · 2026-11-13
- **背景**：D-007 定了默认适配器基于 AI SDK，但"永不自研"与模型能力参数（contextWindow / 输出上限 / 价格）的来源没钉死——此前只说"配置解析的产物"。两家开源实证：ZCode 用 AI SDK 但已让 models.dev 退役、改打包自带 JSON（`models-dev-catalog-source.md:5` 禁止再引入）；OpenCode 自研 HTTP 直连为主、models.dev 字典活着（运行时拉镜像 + 缓存 + 快照兜底，`models-dev.ts:507-516`）。项目所有者拍板："直接 AI SDK 和 models.dev 这两个就好了……不自己去搞。"
- **决定**：
  1. **接模型 = Vercel AI SDK provider 层，不自研、不自建直连**（D-007 钉死）；plugin-llm 只做薄适配（P3 契约 + 边缘怪癖垫片）；
  2. **模型参数字典 = models.dev**，同步归**配置层**（config-loader）：运行时拉取 + 缓存 + 快照兜底（断网可用），机制照 OpenCode 双通道；**引擎零网络、零厂商表**（P9-4 不变，且连自维护表都省了）；
  3. **配置入口不动**：`models.json` 注册模型 + `settings.json` 选默认；字典只**预填**能力参数，用户手写**覆盖**字典（用户配置 > 字典）。
- **理由**：AI SDK 省协议自研税（40+ provider 现成）；models.dev 省厂商表维护税且让模型清单开箱可选；手写模型层"每接一家硬编码一处"的坑（P9-4 来源）由"字典 + 配置解析"双保险堵死。ZCode 退役 models.dev 是想要离线确定性与受控 revision——我们的快照兜底同样满足。
- **修订**：D-007 补"不自研"表述；principles.md P3 补字典来源；data-directory.md §2 / §8 补 models.json 字段来源。
- **备注**：packages.md `config-loader` 行；50-open 归档。

## D-041 官方插件分三批随版本发布（修订 D-018）

- **状态**：已定 · 2026-11-13
- **背景**：D-018 定"15 个全进 M4（v0.1 首发）"，设计评价已点名 M4 挤压风险；项目所有者重开："官方的也能慢慢补。"复查安全承诺："官方默认 = 安全默认"说的是**预装的保证安全**，没预装 = 暂时没这个能力 ≠ 不安全；真正不能延的只有内圈引擎 5（D-016，缺一系统不转）。
- **决定**：15 个官方插件分三批随版本发布，**清单不变**（P8"官方 15 个"仍是官方集合定义，批次只管发布时点）——
  1. **首发批（M4，v0.1.0）**：引擎 5（session / llm / tools / approval / loop）＋ fs ＋ shell ＋《插件规范》/ 插件管理面 / changesets——架子即能跑：对话落盘回放 fork、读写文件、跑命令、审批卡、插件启停；
  2. **二批（M5）**：fetch / compaction / subagent / tasks（三条设计文档 50-open 🟡 随批定稿）；compaction 缺口的过渡 = 长对话新开会话；
  3. **三批（M6）**：读者 4（skills / mcp / hooks / commands）；AI 创建插件 / 技能工作流随之发布（创建技能随 plugin-skills，D-026）。
- **理由**：外圈添加是纯加法（新增插件包 + 官方预设一行 `.use()`，packages.md 插件两圈）；M4 剪到 7 个插件后首发压力减半；黑窗口聊天发布后、网页界面边界 M4 前置两条（D-018 第 2、3 条）不变。
- **修订**：D-018 第 1 条被本条取代；roadmap M4 拆为 M4–M6；50-open 🟡 三条设计文档排期 M4→M5，"命令进输入框"挪 M6 前置。
- **备注**：40-roadmap.md M4 / M5 / M6；principles.md P8 不动；packages.md 无排期标注、不动。
- **后续修订**：**D-043** 增官方第 16 个插件 `plugin-web-ui`（界面 1，M3 随 web 诞生，不占三批名额）；本条三批名单与时点不变。**D-049** 能力服务化按族拆包——计数 16→21：首发批 7→10（引擎 5＋fs 族 3＋shell 族 2）、二批 4→6（＋任务族 3、－原 tasks 1），名单与时点仍不变。**D-058** 熔断插件进首发批（2026-11-17）——计数 21→22、首发批 10→11（＋熔断 1），二批三批名单与时点仍不变。**D-074** 提问件 `plugin-ask-user` 落码（2026-11-23，R184）——计数 22→23、首发批 11→12（＋提问 1），二批三批名单与时点仍不变。

## D-042 插件界面开放双向事件流（修订 D-028 单向阀）

- **状态**：已定 · 2026-11-13
- **背景**：D-028 定单向阀是防"UI 变成第二个对话窗口"；用户重开并拍板"必须要双向"——组合形态（插件承载对话面板、产品内嵌输入框、插件内直接对话）全靠流供血，没有流这些形态都是摆设。50-open 🟡"UI 门面交互方向"就此结案。
- **决定**：
  1. 门面新增**事件订阅** `subscribe(filter, cb) → Disposable`：UI 模块可收**本会话**引擎事件（含流式增量）；过滤三轴——当前会话（固定）、事件类型白名单、可选 turnId；**不订阅不收**（默认行为同原单向阀，订阅是显式 opt-in）；
  2. **背压**：每个订阅者一条**有界队列**（与 server SSE 同款语义）；队满时**增量类可丢可并**（text-delta 等按 16ms 攒批合并，P6 同款），**终局类必达**（tool-call 终态 / approval / turn-end——挤掉最老的增量也不挤终局）；
  3. **输入仍单口**：发起对话只有 `sendPrompt` 一条路（避免双写）；`onTurnFinished` 保留为自己发起回合的便捷终局回执；
  4. **模型不知道 UI 存在**不变：订阅是宿主推给呈现层，事件不回注模型上下文；
  5. 其余 12 个方法与门面结构不变。
- **理由**："增量可丢可并、终局必达"是"实时渲染不炸内存"与"审批 / 结束绝不丢"的最小组合；类型白名单让插件只收自己关心的；输入单口保住"UI 不是第二个对话窗口"的边界（dsh receipt ≠ result 教训仍在）。
- **修订**：D-028 第 2 条"单向阀"被本条取代；plugins.md §4 单向阀段改双向；roadmap M4 UI 门面判据随改。
- **备注**：interfaces.md `PluginUiHost.subscribe` 形状（M3 随门面定稿）；50-open 归档。

## D-043 界面全插件化：官方界面是真插件 + 槽位装法 + 标准件出口 + 三级后手

- **状态**：已定 · 2026-11-13
- **背景**：npm 嵌入要求界面可拆件（完全体 / 只中间 / 只输入框）；插件要能承载对话界面（件进插件、插件内组合、插件即产品）；项目所有者立"**界面一切皆插件**"原则并逐条确认成型。D-021 只定"插件挂进宿主三个槽位"，宿主界面本身不可换；官方默认界面曾拟住 web 包（保守方案），被项目所有者纠正为真插件。
- **决定**：
  1. **官方默认界面 = 真插件**：新增官方界面包 `plugin-web-ui`（**官方第 16 个插件**，M3 随 web 诞生，不占 D-041 三批名额）——布局与各件（会话列表 / 对话面板 / 输入框 / 审批卡……）各占各槽；与社区插件同一条注册路径，无特例（P8 狗粮）；
  2. **槽位模型**：宿主 = 框（左中右；词表按宿主，D-033）+ 默认装法；**无"布局槽"**；区域槽动词两个——append（现 `registerSlot`）与 replace（`replaceSlot` 显式替换该区默认件）；同区冲突 = 报错（D-022 同款）；**没装东西的框收起**（不渲染不占宽，不留空白）；装法可自定义（件挂哪个槽可配置）；
  3. **内圈 UI 槽位不给关、不提供版本钉**（D-016 机制照搬，装配层规则）：官方默认组合永不缺席；settings 手改 `enabled:false` / `version` 对官方界面件无效；
  4. **插件用件 = 宿主标准件出口**：官方界面件经 import map 暴露（与 react 同口子，D-021 第 2 条延伸）；插件 import 的是宿主出口的**同一份同版本件**；插件之间禁止私拉直连（与引擎侧"插件互不 import、经槽位互消费"对称，packages.md 依赖规则 2）；
  5. **上下文注入是承重缝**：件 + 会话上下文一起给（连着哪个会话、往哪发、流式增量从哪来）；插件装载通道与 npm 组件出口同约定，形状 M3 定稿；
  6. **三级后手**：①槽位级错误兜底（ErrorBoundary）——某槽插件崩仅该槽回退官方默认件 + 告警横幅；②双击 Alt 进安全模式（快捷键挂宿主最外层监听，插件压不住）；③URL `?ui=safe` 兜底。安全模式 = 只载官方默认组合、跳过一切非官方界面插件；临时态不改任何设置；
  7. **npm 嵌入 = 同一零件库的编译期出口**：`@reins/web` 暴露组件，`createWebApp(client, { layout })` 支持挑件（完全体 / 只中间 / 只输入框……）；零件与规矩全部引本条与 D-042，不另起设计；
  8. **M3 组织约束（首发生效）**：web 界面自第一行代码起按"可拆组件 + 槽位组合"组织，默认组合只是一种排列。
- **理由**：一个机制两用（嵌入挑件与插件重画同一台机器）；VS Code 全贡献点先例证明超大生态可行；P8 无特例、官方界面自己吃狗粮（无特权 API 被最重消费者验证）；宿主薄壳化与 D-035 / D-036 一条线。
- **修订**：P8 官方插件 15→16（语义 5 / 能力 6 / 读者 4 / **界面 1**）；D-021 三挂载点延伸为槽位模型（append + replace，挂载点词表 D-033 不变）；interfaces.md `defaultPreset` 注释 15 条 → 16 条（web-ui 为 id-only 条目）。
- **备注**：packages.md（plugins/ 增 `web-ui`、依赖方向 16、两圈补界面套件行、职责表 +1）；interfaces.md web 段（挑件参数概要）、`PluginUiHost`（`replaceSlot` / `subscribe` / 标准件出口）；plugins.md §4 / §5；roadmap M3（内容 + 判据 + 组织约束）、M4 前置；50-open 归档。
- **后续修订**：**D-062**（2026-11-18）立**结构性 `layout` 整页框架槽**（官方框架件占槽、同一注册声明子槽，`replaceSlot("layout")` = 整页重排）——本条第 2 点"无'布局槽'"随之修订；区域槽正名 `sidebar` / `conversation` / `composer`（D-033 后续修订同笔）；"宿主 = 框 + 默认装法"升级为"宿主 = 占 layout 槽的官方框架件 + 默认装法"。

## D-044 工具参数声明单一格式：ToolDefinition 只收裸 JSON Schema

- **状态**：已定 · 2026-11-14
- **背景**：50-open 🟡"工具 schema 形态：zod vs 自有 JSON Schema"。多仓取证（2026-11-14）：**模型出口各家全部是 JSON Schema**（模型线协议决定的，没得选）；分歧只在书写层——OpenCode 用 Effect Schema（`read-filesystem.ts:25`），**dsh / ZCode 直写 JSON Schema**（dsh `tool-bash/src/index.ts:370`、ZCode 插件宿主原样透传 `viewServer.ts:9`）；Claude Code 对外来 MCP 工具收裸 JSON Schema（公开接口行为）。项目所有者否决双形状方案："怕 AI 写着写着造成混乱，乱用。"
- **决定**：
  1. **ToolDefinition 参数声明只收裸 JSON Schema 一种形状**——模型请求投影、MCP tools/list 转发（三批 plugin-mcp）、AI 创建内容包用同一格式，零转换；
  2. **zod 从协议退场**（原草案 `inputSchema: ZodSchema<A>` 作废）；官方 TS 插件**直写** JSON Schema（dsh 同款），**不建**官方内部转换糖（zod→JSON Schema 助手）——官方源码是 AI 创建插件的模仿素材，样板必须只有一种笔；
  3. 官方工具 `execute` 入参**不靠 schema 推导 TS 类型**：松散 args + 引擎校验 + 工具测试钉行为（"参数不合规拒执行"运行期兜底）；
  4. **装载期校验**工具 schema 合法性（可解析、object 形状）——非法 → 该插件**跳过 + 告警**（接 D-029 管理面"坏插件告警可见"）。
- **理由**："直写 = 两处手抄"只在工具函数要强 TS 类型时成立——放弃推导就只有一份手写、没有漂移面（P9-5 不破）；AI 创建插件是唯一用户侧来源（D-017 / D-029），协议里只有一种形状 = AI 没得选，纯内容包也不会多出 import zod 的装机风险；选 schema 库的两家共性是"自家 TS 工具 + 要类型推导"，与我们"样板纯度压倒 DX"的取向相反。
- **修订**：tools-approval.md §1 `ToolDefinition` 形状改 JSON Schema；interfaces.md `tools / approval` 段随改；50-open 🟡 本项结案。
- **备注**：MCP 工具天然裸 schema 直通；D-007 AI SDK `tool()` 经 `jsonSchema()` 包装吃裸 schema，零成本。**连带确认**：session.md §3 事件注册表（`SessionEventRegistry`）维持 ZodSchema——zod 本就是 kernel / protocol 唯一的运行时依赖（依赖规则 1），注册事件 schema 的全是进程内引擎插件（含 AI 的 `engine/` 件，经 import map 已带 zod），D-044 治的"外部生产者被迫 import zod"（MCP server、纯内容包）在这里不存在；M1 protocol 定稿照此执行，不另立待办。**后续修订（D-051，2026-11-16）**：事件注册表不维持 ZodSchema——改最小 duck 接口（protocol 零依赖，zod 退到 session 包实现侧），本段"连带确认"作废。

## D-045 回合队列与步数上限：忙时投递唯一化 + 条目"立即发送"插话 + 上限默认不设

- **状态**：已定 · 2026-11-14
- **背景**：50-open 🟡 两项——"steer（回合内插队）v1 是否开放"与"loop step / token 上限默认值"。多仓取证（2026-11-14）：插话 dsh 双通道（`mode:'queue'|'steer'` + Enter 可配，`contract/session.ts:34`）、OpenCode 默认插队（`session/command.ts:34`）、Claude Code（行为层）回合内 tool-result 边界把插话 drain 成附件、ZCode `turn.steerQueued / steerDrained` 事件对（`zcode-protocol/index.ts:1551-1552`）。步数上限：OpenCode（`config/agent.ts:34`）与 Claude Code（行为层）均**机制可选、默认不设**；dsh / ZCode 无；**各家均无回合 token 硬顶**（上下文规模全归压缩）。
- **决定**（项目所有者逐条拍板）：
  1. **忙时投递只有一条路：进队列**——无第二种投递语义、**无设置项**（dsh 双通道与 Enter 设置不采）；闲时发送直接开新回合；回合结束后队列头部依次自动开新回合；
  2. **队列条目"立即发送"按钮 = 插话**：该条在**下一个 step 边界**进场（工具结果落定后、下一次模型请求前），**不打断正在执行的工具**（dsh `runtime-types.ts:225-231`、ZCode 主流式，Claude Code 行为层同构；中断式不采——避免用户消息插进工具执行半途，账本时间线难看）；
  3. 插话照记日志：落 `user/message`、按同轮时间线显示；**不新增事件类型**——队列状态不进事件账本（P9-1）；
  4. **排队按会话持久化**：会话目录新增 `queue.json`，tmp+rename 原子重写；重启 / server 重连读回恢复；条目进场时落账并从文件移除；
  5. **步数上限：机制保留为可选配置、默认不设**——主循环默认不设、子智能体默认也不设（dsh 干净路线；子智能体规模由并发上限 8 / 嵌套深度 1 框住，取证见 50-open 归档）；**token 硬顶不做**，上下文规模归压缩预算（窗口 × 0.8，compaction 二批）；
  6. 兜底栈不变：死循环熔断（官方插件，`loop/turn-stopping` bail 缝）+ 压缩预算 + 用户随时打断。熔断存在"被穿插动作规避"的残余风险（步数上限是最后一道闸）——我们接受该残余风险（主流一致），真需要保险丝的用户经配置自开。
- **理由**：用户消息一个字都不能丢 → 持久化必须（dsh 持久化 inbox 同向，项目所有者拍板"必须落"）；"立即发送"把"要不要插话"的决策推迟到条目级点击，默认路径只剩排队一种，机制面最小；插话选 step 边界 = 主流式且与中断纪律五点（loop.md §2）天然咬合。
- **修订**：loop.md §1 inbox 语义改写、§4 待定框落笔；data-directory.md 会话目录增 `queue.json`；session.md 头部"仍未定"清单随改；roadmap M2 判据增队列 / 插话测试项；50-open 🟡 两项结案。
- **备注**："立即发送"按钮属界面 UI（M3 / M4），机制缝本条已定；插话按同轮时间线显示参考 ZCode 事件对（归属用 turn 内 seq 即可，无需新事件）。

## D-046 审批卡载荷：PermissionRequest 带 args 全文，显示折叠归界面 UI

- **状态**：已定 · 2026-11-14
- **背景**：50-open 🟡"PermissionRequest 形状：args 全文 vs 摘要 + 路径提取"。取证（2026-11-14）：Claude Code（行为层）权限回调收全 input、拒绝审计存原文；dsh 反例不带 args（`user-approval/types.ts:63-76`，只给 toolName + callId 指回调用记录）；OpenCode 由各工具自选 metadata（`permission.ts:219-223`）；**引擎层造摘要：没有一家做**——摘要是对原文的转述，写错 = 骗用户批准。
- **决定**（项目所有者拍板"args 全文"）：
  1. **PermissionRequest 载荷 = `{ tool, args（完整原样）, reason? }`**——引擎一字不加工；判定链、审计事件对、重连重放用同一份全文；
  2. **显示归界面 UI**：折叠 / 展开 / 高亮是**展示裁剪**，不是转述——卡上可以只露"写入 bar.ts（约 2000 行）+ 头部预览 + 展开按钮"，数据全文永远在载荷里；
  3. **挂起请求自足可渲染**（args 在载荷里）：断线重连、多窗口重放同一张卡（P5 既有设计）；
  4. `displayReason`（dsh `user-approval/types.ts:72`，仅展示不入审计）**不进 v1 载荷**——M2 落码时按卡片可读性再定是否补可选字段。
- **理由**：D-039 判定链在工具围栏内部执行，围栏本就持有完整 args，带全文零成本；"审计用全文 + 眼睛看裁剪"两不误；折叠错了顶多少看见几行，数据没丢。
- **修订**：tools-approval.md §3 待定框落笔（新增 §3.3）；session.md 头部"仍未定"清单随改；50-open 🟡 本项结案。
- **备注**：审计事件对（`approval/asked` / `approval/decided`）照记全文；D-013① 归属不变（挂起表归 InteractionService）。
- **后续修订**：**落码归位（E6，2026-11-21）**——实现初版把 `approval/asked` 落成 12 位 digest（偏离本条「照记全文」备注，当时引 D-030；经核凭据经架构保证不进 args、`tool/call.arguments` 全文进账本已是既有实践），E6 批对齐：`approval/asked` 补 `args` 全文 + `reason`，`ApprovalRow` 同步携带（「挂起自足可渲染」落地）；digest 保留作关联指纹。

## D-047 开源卫生：一切引用可公开对证

- **状态**：已定 · 2026-11-14
- **背景**：Reins 要开源。开源仓库的第一条卫生要求：引用必须可公开对证。为此对全文档做了一次出处规范化——出处统一为公开仓库实名 + file:line、实证数字无主语化——并把今后的落笔规则写死。
- **决定**：
  1. **来源标签封闭词表**：只用公开仓库实名（`[dsh]` / `[zcode]` / `[opencode]`）与 `[用户]`；闭源产品（如 Claude Code）仅行为层参考、不设标签；不引入其他任何来源标识。词表唯一出处为 [principles.md](./20-architecture/principles.md) 顶部「来源标注」，检查脚本直接引用该处，不另立副本；
  2. **教训三分类落笔**：有公开锚点的挂公开仓库 + file:line；属通用工程真理的写成无主语设计理由；公开仓查不到的降级为"我们的设计判断"，**不编造归属**；
  3. **一切 file:line 引用均指向公开仓库**；实证数字一律无主语化或删除；
  4. **借鉴主渠道 = 公开仓库**（dsh / ZCode / OpenCode）：每插件落码前翻公开源码抄结构；闭源产品（如 Claude Code）仅行为层参考、不引源码路径；
  5. **本次出处规范化为一次性机械替换**（仅限出处标识、行号引用、实证数字），**不改动任何决策语义**；今后同类调整按只追加规则新增 ADR 记录，不援引本条例外。
- **理由**：思想不受版权保护、教训可以无主语成立；公开仓库可审计、可引用——引用统一可公开对证，项目身份干净。
- **备注**：全文档出处已统一为公开锚点（00-vision / INDEX / principles / 全部 ADR / 架构文件）；调研存档见 30-research（公开仓库调研两份）。

## D-048 AI 创建插件开放引擎代码：engine/ 槽位、同 id 显式替换、放开依赖

- **状态**：已定 · 2026-11-15
- **背景**：D-010 承诺"任何官方插件（包括 loop 与 approval）可被整包替换"，但引擎级替换的既有路径只有"会写 TS 的开发者写独立包 + `reins.config.ts` 显式清单"（D-016④）——装好软件的终端用户让 AI 换掉内置 bash 无路可走（内容包无代码，D-017；MCP 转接是功能级替代，不是替换）。dsh 现役实证了更开的路线：AI 写真实代码组合包、`plugin_manager` 的 `install_bundle` 经 pnpm 装进 profile、patch 按 id 覆盖内置行，信任靠闸不靠进程隔离——每次操作审批升权（dsh `tools.ts:39-43`）、构建脚本单独批准（`README.zh.md:64`）、peer 兼容门 + `acceptRisk` 豁免（`:69-71`）、装前 `inspect` 预览（`:48`）、失败回滚（`:104`）。项目所有者拍板："AI 写的肯定要能进入引擎"；16 个官方插件（含内圈 5）全部可换——"一般情况下没人去换的，但是要能替换"。
- **决定**：
  1. **版本目录新增 `engine/` 槽位**（与 skills / commands / hooks / mcp / agents / ui 平级）：AI 创建的插件可带引擎代码——缺省入口 `engine/main.js`，清单可选 `engine.entry`（对称 `ui.entry`）；`engine/` 是标准 Node 包目录（可选 `package.json` + `node_modules`）；装载与 `ui/` 同构（宿主 `import()` 加载，不 eval，D-021 规矩照搬）；认领者 = 装配层（config-loader / kernel 装配）；**AI 写引擎代码用与官方同一套 API**（defineTool / ServiceDefinition / 挂事件 / 占槽位）——P8 同权字面成立。原"index.js 保留的代码入口"占位行作废；
  2. **依赖放开**：`engine/` 零依赖单文件，或有依赖 `package.json` + `node_modules` 皆合法；**安装 = AI 自己经 shell 工具跑 `pnpm install`**（走既有审批链，用户看得见命令），装载器零安装机器；`pnpm-lock.yaml` 留在 `engine/`（换机可复现重装）。**唯一硬规矩：`@reins/kernel` 与 `@reins/protocol` 不得进依赖表**——一个 harness 只能有一个内核实例，插件自带副本必炸；宿主经 import map 注入唯一实例（与 `ui/` 模块的 react、D-043 官方界面件出口同一口子）；
  3. **替换 = 同 id + `engine/` + 确认卡（显式，非静默）**：用户包 id 与官方插件相同且带 `engine/` → 新会话装配时弹确认卡（写明替换谁、代码路径、依赖数），确认才装载、拒绝则官方照常；**确认卡版本升级重弹**（代码变了重新确认），同版本只弹一次；生效后管理面显示"已被用户插件替换（来源 + 版本）"；优先级 = 项目插件 > 用户插件 > 官方 npm（D-032 精神从素材层延伸到引擎层）；
  4. **兜底永远在**：用户件装载失败 / 崩溃 → 标损坏 + 告警 + **自动回落官方实现**（D-043"官方默认组合永不缺席"同精神）；关掉 / 删掉用户包 → 官方自动回来；16 个官方插件（**含内圈 5**）适用同一套规则，无特例；
  5. **兼容门**：`plugin.json` 可选顶层 `engine` 字段（如 `"engine": "^0.1"`），装载时校验，不符 → 跳过 + 告警，不阻断其他插件；
  6. **边界**：同 id **纯内容包**（无 `engine/`）不构成引擎替换（没有可换之物，D-032 素材层照旧）；不同 id 的包注册与已启用插件同名工具 → 报错、该包不装载、提示先关官方。
- **理由**："一切可换"的承诺必须对全部用户成立，只对会写代码的人成立等于没承诺；dsh 用现役产品验证了"AI 写引擎代码 + 审批闸管信任"可行；D-016 当年否决的是"静默顶替"的魔法机制，不是"用户想换"的需求——显式确认把两者接通。信任靠闸（确认卡 + 审批链 + 兼容门 + 回落）不靠隔离。
- **修订**：D-016 第 4 条"不做目录自动顶替"收窄为"不做**静默**顶替"（同 id 且带 `engine/` 经确认卡可替换，本条）；D-017 第 2 点"不做 node_modules 随目录"与第 4 点"纯内容包 / `ui/` 唯一代码口子"由本条修订（`engine/` 为第二个代码口子、可带依赖）；D-032 同名插件条款补"带 `engine/` 经确认替换官方"；D-029 管理面补确认卡与"已被替换"显示。
- **备注**：[plugins.md](./20-architecture/plugins.md) §1 / §2 / §3 / §4 / §5 / §6 / §7.1；[data-directory.md](./20-architecture/data-directory.md) §2 / §5；50-open 归档。
- **后续修订**：**D-049** 能力服务化——"与官方同一套 API"落实为 defineTool + ServiceDefinition + **注入能力服务**（官方与第三方同权）；替换语义增**两级粒度**（换工具件 / 换服务件，同一套确认卡与回落官方）；官方件计数 16→21 见 D-049。**2026-11-19 批 C 前修订**：第 5 条兼容门字段名 `engine` → **`engines`**（原名与 §3 的 `engine` 段对象撞 JSON key）；第 3 条确认卡范围从"同 id 替换官方"扩为**任何带 `engine/` 的包首次生效及版本升级都弹卡**（新 id 的引擎件 = 任意 Node 代码执行，无卡即无门；同 id 替换场景卡上额外写明替换对象）；确认记录落 `settings.json plugins.<id>.confirmedVersion`，**未确认不装载**（fail-closed）。
- **后续修订**：**D-105** 清单形状随包格式修订（plugin.json → package.json，`engine` / `engines` 段与槽位声明移 `"henira"` 键）；第 3 条「同 id 显式替换」以官方 id 保留字拒装过渡（d72ddb5，P1 修复），真替换语义由 **M8 行级覆盖**承接（按名字盖行，不整包顶替）。

## D-049 能力服务化：能力一律服务、按族拆包

- **状态**：已定 · 2026-11-15
- **背景**：D-048 开放第三方引擎代码后，"AI 写的工具如何复用官方能力"成为真实需求；现行"路径围栏在工具内部"（D-039）让每个工具包自带实现，第三方只剩抄代码或裸写 Node 两条劣路。dsh 全库取证（2026-11-15）：约 **60 个服务**构成其骨架——`packages/fs/` 下契约（fs）/ 本地实现（fs-local）/ 只读策略（fs-observation-policy）/ 围栏（fs-sandbox）/ 三个工具包（tool-fs、tool-fs-search、tool-str-replace-editor）各居其位，工具包 `inject = ['tools', 'fs', …]`、头注释自陈 "never a concrete provider"（`tool-fs/src/index.ts:23`）；shell 同构（契约 + local / sandbox 实现 + 四个工具包，tool-bash 注入 `shell` / `shellEnv`）；连单消费者的 compaction 也是服务（消费者 command-compact 在另一个包）；todo 工具注入 `sessionProjections`（任务状态 = 会话日志投影，与我们"日志是事实源、对不上按日志重建"同构）。项目所有者拍板："直接搞成服务啊，为啥又要搞两种"——单消费者也直接服务化，不做两轨道。
- **决定**：
  1. **官方插件对外提供的能力一律为服务，只有一种写法**（单消费者亦然，不做"先包内私有、后升级"两轨道）；"包内私有"仅指包内部普通辅助代码，不构成第二种共享机制。**东西不是服务，拿东西的通道才是服务**——工具 = 注册表里的行、UI 组件 = 挂槽的件、内容 = 被读者读的素材，三者永远不是服务；
  2. **跨包共享必经服务**：消费者在引擎模块导出声明注入（`export const inject = [...]`，dsh 同姿势），manifest 不复写（单一事实源）；**装配层预检**——声明注入的服务在装配结果里无提供者 → 该引擎件不装载 + 告警（坏插件同款：不挡其他插件）；kernel `start()` 的 inject 静态检查仍是最后防线；
  3. **服务清单开放不封顶，第三方同权**：官方清单随各插件设计文档增长；AI 创建的插件同权消费与提供服务（D-048 API 集 ServiceDefinition 已含）；新增**能力服务槽位接口** = 该插件设计文档的一部分（本条授权，不逐个立 ADR），内核承重槽位 / 核心包照旧须 ADR；
  4. **首批 fs / shell / tasks**（契约小节 M4 / M5 落码前在 interfaces.md 定稿——活文件规矩）；排队：subagent（M5）、fetch（M5）、skills（M6）、commands（D-025 已是服务）、workingDirectory（升服务，随 fs 批议）；compaction / memory / checkpoint 依同一规矩在其设计文档批次落；mcp 管理器包内私有（工具走注册表即可）、hooks 的共享机制本就是事件缝（挂缝），不需服务化；
  5. **围栏跟着能力走**：路径围栏住进 fs 能力服务，注入者皆受围栏（修订 D-039 第 3 条的表述——当年争的是"围栏放哪"不是"能力归谁"，本条把围栏归入能力层）；只读 / 沙箱类策略将来包在服务外层即可全体生效；
  6. **替换两级粒度**：换工具件（只换一盒工具）或换服务件（整个换能力实现、注入它的工具件全体跟着换），同一套 D-048 确认卡与回落；**内圈 5 不变**——fs / shell / tasks 是普通可换可关官方件提供的服务，关掉服务件 = 注入它的工具件不装载 + 告警；
  7. **界面挂点 = 界面侧服务**：UI 门面方法是其调用形状（语义统一，不推翻 13 方法）；theme / shortcuts 等界面词表 M3 界面批对齐公开实现清单逐个定；
  8. **按族拆包**（包的自然边界 = 共享同一套配置与实现辅助的一家人，dsh 判据同款）：fs 留名瘦身为**服务件**，read / write / edit 拆为 `plugin-fs-tools`、glob / grep 拆为 `plugin-fs-search`；shell 拆服务件 + `plugin-shell-tools`；tasks 拆任务服务件 + `plugin-plan` + `plugin-todo`（对齐 dsh todo / plan 独立；当年"计划任务合一个插件"的理由——共用"一条主线"状态——由任务服务承接，顾虑消解）；**官方件 16 → 21**（语义 5 + 能力 11 + 读者 4 + 界面 1），全部计数复写点同步；
  9. **装配清单是配置不是插件**：出厂清单 / `reins.config.ts` / settings 开关是挑插件的表，不做 dsh"preset 亦为插件"的形状。
- **理由**：开放性是产品本身——能力不做服务，第三方复用只剩抄代码或裸写两条劣路；dsh 用约 60 个服务的现役结构证明"能力 = 服务、工具 = 消费者"成熟可行；服务化顺手解决四件旧事：**写者席位**（任务服务 = `plans/` `tasks/` 唯一写者）、**替换粒度**（两级）、**P8 同权**（官方工具件自己也只是服务消费者，"同一套 API"字面成立）、**策略一刀切**（只读 / 沙箱包服务外层全体生效）。
- **修订**：D-039 第 3 条围栏表述（围栏跟着能力走）；D-048"同一套 API"与替换两级粒度；D-041 批次计数（首发 7→10、二批 4→6，名单与时点不变）；50-open"计划与任务是一个插件"归档行补注记。
- **备注**：[plugins.md](./20-architecture/plugins.md) §1 / §3 / §4 / §5 / §6.3 / §8；[interfaces.md](./20-architecture/interfaces.md) 能力服务小节；[packages.md](./20-architecture/packages.md)（按族重组树 / 两圈 / 职责表 / 依赖方向 / 依赖规则）；[data-directory.md](./20-architecture/data-directory.md) §2.2 / §5；40-roadmap.md M3–M6；principles.md P8；50-open 归档。

## D-050 文案语言：界面多语言架子先行，引擎消息定英文

- **状态**：已定 · 2026-11-15
- **决定**：
  1. **界面文案多语言，架子先行**：用户可见文案从 M3 第一行界面代码起走 locale 词表（组件按键查字典取文案，不写死在组件里）；**首发唯一语言 = 中文**（字典只有 `zh` 一份）；追加语言 = **新增一份字典文件，不动机器**——架子是多语言的，内容是单语的。判据可机器验：界面代码里 grep 不到写死的裸文案。
  2. **引擎消息定英文、永不本地化**：引擎与插件吐出的错误消息、日志文本用**英文**书写——它们进日志、issue 报告、模型上下文，要求稳定、可搜、可比对；技术错误翻译易失真；现代模型的理解不依赖 locale。UI 只本地化"包装句"（"出错了""已拒绝"等界面框架字，在词表里），错误细节**原文展示**（VS Code 同款：中文的"出错了"＋英文的技术细节）。
- **理由**：分界线在受众。界面文案的受众是最终用户 → 多语言是产品承诺的一部分；引擎消息的受众是模型与开发者 → 稳定性压倒本地化。架子先行成本 ≈ 0（字符串抽取从第一天做），写死中文后补 = 全界面返工；翻译内容按需追加，不预付。
- **边界**：docs/ 正文仍中文先行（D-009），README 双语照 M0 / M4 排期（本 ADR 不管仓库文档翻译）；模型对话语言由用户输入决定，与 locale 无关，不在本条范围。
- **备注**：40-roadmap.md M3（内容 + 判据）；文案词表的具体形状（字典文件放哪、切换入口）随 M3 界面批定稿。

## D-051 事件注册表校验器：最小 duck 接口，zod 退到实现侧

- **状态**：已定 · 2026-11-16 · 修订 D-044 备注"连带确认"段（项目所有者在 M1 protocol 定稿时重拍）
- **决定**：`SessionEventRegistry` 的校验器用**最小 duck 接口**——protocol 只定义"会 safeParse 的校验器"结构，不认任何 schema 库：

  ```ts
  interface EventValidator {
    safeParse(data: unknown):
      | { success: true; data: unknown }
      | { success: false; error: unknown };
  }
  ```

  官方 15 个事件变体由 `session` 包用 zod 实现并注册（zod 是实现细节，不进协议词汇）；插件可用 zod / valibot / 手写校验器，结构满足即可。工具参数声明仍按 D-044 收裸 JSON Schema，不受本条影响。
- **理由**：事件注册表只做 append 校验与派生清单，不面向模型投影 / MCP——D-044 的"同形零转换"理由在事件层不成立，取证三家无一在事件载荷上用 JSON Schema；唯一在读写两边界做全量校验的 [opencode] 用的是 Effect Schema（zod 类库，`packages/core/src/bus.ts:328,619`）。protocol 是每个插件的公共依赖：零依赖 + "只认形状不认牌子"与 D-012② / D-013③ 最小化同向，schema 库升级不再牵动协议 API 面；原"连带确认"的论据（进程内引擎插件经 import map 已带 zod）在 duck 接口下不再必要——插件根本不必带 zod。
- **备注**：
  - [dsh] 明确拒绝过运行时事件名注册并记录理由（`packages/core/session/src/known-event-types.ts:15-20`：注册"不区分省略安全性、会让读取依赖插件组成"）——但其插件与内核同仓编译，TS 声明合并即可扩展；我们的插件运行时装载（D-048 `engine/`），运行时注册是架构等价物。读取依赖插件组成的担忧由读侧 fail-closed 规则堵死：未知类型 ignorable:true 恒跳过、否则恒拒（[dsh] `packages/session/session-persistence/src/storage-contract.ts:74-80`，与 [session.md](./20-architecture/session.md) §3 同构）——同一份日志的读出与插件组成无关。
  - 派生清单照旧全部从注册表派生（P9-5）。落点：interfaces.md protocol 段、principles P3 / P9-5、packages.md 依赖规则、session.md §3。

## D-052 文档粒度：包 README 随包诞生，提交自带文档

- **状态**：已定 · 2026-11-16 · 修订 AGENTS.md「文档粒度」表「包」行
- **背景**：M2 引擎闭环落了 10 个包与仓库最早出生的两个工具（examples 的 echo / list-cwd 演示工具），包 README 一个没有、工具 md 一个没有——AGENTS.md 粒度表「包」行的时点写的是"M4 起（npm 硬要求）"，把欠账合法化了；工具行规矩虽对（随包诞生）却没有机械闸，计划交付物漏排即漏写。对照：[dsh] 每包 README 是铁律（全部包无一缺席，包 README = 每包的事实卡）。项目所有者拍板：改规矩 + 当轮补齐欠账。
- **决定**：
  1. **包 README 时点 M4 → 随包诞生**：每个 workspace 包（packages / plugins / examples）自带 README.md，内容四件——职责一句话 / 槽位与契约出处（→ interfaces 小节）/ 文件 ↔ 设计映射 / 判据 ↔ 测试映射；npm 硬要求只是下限，不许欠账；
  2. **提交自带文档**：新包提交含 README，新工具提交含 `tools/<名字>.md`；修改先改 md 再改码——AGENTS.md 总纪律"四层贯穿"扩为五层（功能 / 包 / 工具 / 接口 / 决策）；
  3. **机械闸**：`pnpm check:docs`（CI 同跑）——每个包目录必须有 README.md；src 里声明的每个工具（inputSchema 邻域识别）必须有同名 `tools/<名字>.md`。条文靠自觉，闸门靠 CI——工具 md 欠账的根因就是"有规矩没闸门"。
- **理由**：文档是下一个写码 AI 的入口；欠账随里程碑只增不减，随包诞生是唯一不欠的时点。识别口径取邻域（工具对象的 name 与 inputSchema 相邻，ServiceDefinition 的槽位名远离 inputSchema）——闸门是兜底不是穷举，新形状照旧随包写 md。
- **备注**：AGENTS.md（总纪律 / 文档粒度表 / 命令表）；scripts/check-docs.mjs；M2 欠账当轮补齐（10 份包 README + echo / list-cwd 两个工具 md）。
- **后续修订**：决定 1 的根清单随 **test-support/ 根**加入扩为四根（packages / plugins / examples / test-support，2026-11-16 划位）——测试支撑件（llm-mock 起）住专属根、整根不进发布集；README 与工具 md 闸门（check:docs）与依赖闸门（check:deps）同扫四根。

## D-053 品牌更名：Reins → Henira，npm scope 定案 `@henira`

- **状态**：已定 · 2026-11-16 · 首次公开发布（GitHub push）前的品牌总决
- **背景**：推送前占名普查发现 npm scope `@reins` 已被占（prc5 的 17 个 React 工具包，约 2 年未动）——品牌与发布 scope 只能二选一：改 scope 保品牌（`@reins-harness`，永久疙瘩）或整体换名。项目所有者拍板：**整体换名，造一个独一无二、词根有意义的新词**（"用的人多了就自然顺"，Kubernetes 同款路线）。两轮 16 词普查后 Henira 全绿胜出。
- **决定**：
  1. **品牌整体更名 Reins → Henira**，词源 = 古希腊语 ἡνία"缰绳/马勒"（三源验源），与 Kubernetes（希腊语 κυβερνήτης"舵手"）同族同构：舵手驭船，驭手（ἡνίοχος）驭马——README 第一行的话术。
  2. **改名清单**（全库机械扫换，单条提交）：npm scope `@reins/*` → `@henira/*`；类型 API `ReinsContext` / `asReinsContext` / `ReinsConfigService` → `HeniraContext` / `asHeniraContext` / `HeniraConfigService`；环境变量 `REINS_*` → `HENIRA_*`（模板变量认读清单同步为认 `${HENIRA_PLUGIN_ROOT}` / `${HENIRA_PROJECT_DIR}`）；钩子自有前缀 `reins/` → `henira/`；运行数据根 `~/.reins` / 项目 `.reins/` → `~/.henira` / `.henira/`；配置文件 `reins.config.ts` → `henira.config.ts`；系统提示身份行 "You are Reins" → "You are Henira"；内核日志前缀 `[reins:kernel]` → `[henira:kernel]`。**本条目之前的旧条目（含 `@reins/*`、`reins.config.ts` 等旧写法）为历史记录，一字不改**（append-only）。
  3. **防混闸**：`check:deps` 尾部新增"品牌单一性检查"——除本文件历史条目外，任何入库文件出现 `reins`（任意大小写）即红；CI 同跑。旧品牌写法从此在活代码 / 活文档里不可能复活。
  4. **普查存档（2026-11-16，两轮 16 词；取证面 = npm 散包 / scope / 全文提及、GitHub 工具类目、PyPI / Docker Hub / Homebrew / 域名 RDAP）**：
     - 词典词全灭：Bridle / Rein / Tack（npm 用户名占位）、Snaffle（散包被活跃终端工具占）、bridon（活跃包连带 `@bridon`）、volte（死包占散包名）、farrier（**被活跃 coding-agent harness 工具占**，关键词 claude-code / ai-agents——马具隐喻词典已被同行挖空的铁证）、rienda（西语"缰绳"，GitHub 有同名 Go agent harness 仓）、arnes（西语"马具"，活跃 npm agent 工具 + 多个西语 agent 仓）、lorum（2026-09 被占）、freno（**github/freno 733★ 官方节流服务**）、manege（manage 拼错噪音 4387，可发现性死）、brido（Docker Hub 被占 + 任天堂 Birdo 一字邻 + 1989 年巴基斯坦品牌）、peiran（.dev 2025-10 被注册 + 常见中国人名，非造词）；
     - **Henira 全绿**：npm 散包 / scope / 全文提及零；PyPI、Docker Hub、Homebrew 全空；GitHub 工具类目零撞名（全站仅 2 处无关用户名字母子串）；henira.dev / henira.io 未注册；通用网络仅软件类目之外的小时尚品牌与内容创作者。已知代价：英语读者一眼可能误读为 hernia（搜索引擎不窜，口头一次性纠正成本）。
- **理由**：①类目隐喻词典（英语马具族 + 西语 arnés / rienda + farrier 这类冷词）已被全球同行挖空——Reins 撞名不是名字不幸，是正中类目靶心的副产品，造词是唯一空白区；②造词的 scope 即品牌（`@henira`），"scope 与品牌分叉"和"新旧 scope 混用"两个风险从结构上消失；③词根有魂：缰绳 = 驾驭 AI agent 的本义，与 Kubernetes 的希腊舵手互为镜像，公开话术一行讲完。
- **备注**：scripts/check-deps.mjs（品牌单一性检查）。**发布占坑账（2026-11-16 状态）**：npm 账号 `bluejade` 已注册（邮箱 `bluejad@qq.com`，QQ 英文别名——地址本身不编码 QQ 号，过 D-047 同款拟名测试）；npm org `henira` **已注册**（免费计划，scope 落袋）；Docker Hub 账号 `henira` **已注册并验证**（2026-11-16，`henira/` 命名空间落袋）；npm 账号 2FA——暂缓，项目所有者拍板，**M4 发布前必开**（npm 2027-01 起发布强制，已列入 [40-roadmap.md](./40-roadmap.md) M4 前置）；henira.dev 域名暂缓购买（购买时尽快注册）；henira.com 不追。作者邮箱卫生（QQ 邮箱 → GitHub noreply 历史重写）属贡献者身份管理，非项目决策，不另立 ADR。

## D-054 代码组织判据：行数条文废止，职责划界替位

- **状态**：已定 · 2026-11-16 · 修订 AGENTS.md「代码组织」首条（旧条文首见于 M0 骨架期 AGENTS.md，未立过 ADR，本条为其唯一修订记录）
- **背景**：全库审计（2026-11-16）按旧条文"文件 ≤ 200 行 / 函数 ≤ 50 行 / 嵌套 ≤ 3 层"清点出 3 个 src 文件与 9 个测试文件超限。复核发现条文自身缺陷：①不区分 src 与测试——行为矩阵测试天然长，9 个测试文件天天"违规"，与现实打架的规矩养不成公信力；②没有"想完可不拆"的出口——单职责的长文件（如 session/store.ts，一个类、方法皆小）在条文下只能记为欠账，而拆开反而更糟；③行数是职责的坏代理——250 行单职责文件与 150 行混三件事文件都真实存在。项目所有者拍板：**拆分依据从来只能是职责，行数不进条文**；"行数留作私下自查线索"的折中方案也被否——本轮审计中行数先入为主，把 turn.ts 误记为"尺寸欠账"，真实依据（回合骨架与单步执行两件事挤一文件）是读代码读出来的，与 314 这个数无关——锚定效应当场实证。
- **决定**：
  1. **条文替换**：AGENTS.md「代码组织」首条改为"文件与函数按职责划界，不按行数：一个文件 = 一个用文件名说得清的职责；两类变化原因或两类知识挤进同一文件才拆（D-054）"。数字代理（文件行数 / 函数行数 / 嵌套层数）全部清除。
  2. **行数彻底出局**：不进条文、不做闸门、不作审计清点项。"单一职责"与"每包文件布局随 interfaces.md 小节定稿"是仅有的两条布局判据；机械自查的唯一替代 = 文件名能否一句话说清内容（读文件头顺手即查）。
  3. **审计判词重排**：旧条文下的"尺寸欠账"群（turn.ts / store.ts / harness.ts / deriveMessages / approval requestPermission 等）中，仅**职责混装**者留存为发现（turn.ts 一个）；其余按新判据不是问题。测试文件不受任何行数判据约束，判据 = 一文件一行为矩阵、矩阵拆了才算坏。
- **理由**：按行数拆会拆出错的边界——一个 300 行单职责文件好过四个 50 行碎片：跳转与状态追捕成本高于滚动成本。错误边界引入的间接层是永久税，长文件只是滚动税。布局已有契约管（interfaces.md），职责已有条文管（单一职责），行数闸是叠加其上的粗糙代理，且对 AI 码工产生锚定伤害（先见数字后凑理由）。
- **备注**：AGENTS.md「代码组织」首条。本轮审计（2026-11-16）报告的判词按本条重排；修码类发现（引擎文案英文 / durationMs 假值 / 死导出 / 测试竞态等）不受影响照旧成立。
- **后续修订**：principles.md P7「体量目标 < 1000 行」为本条漏网残留——kernel 体量边界改由机制面清单封顶（清单外按需增、立 ADR 再加），行数目标清除（2026-11-17）。

## D-055 投影器与 ServerEvent 行词表落 `@henira/protocol`（追认）

- **状态**：已定 · 2026-11-17 · 追认（迁移在 M3 落码期执行，本条同日补记）
- **背景**：M3 渲染架构定案（行模型核心与 ZCode 同构）后，投影器最初规划为"server 包内部模块"（interfaces.md 初稿原文如此）。落码时发现 sdk 双形态的进程内形态（createRuntime）需要同一套事件→行组装逻辑——行为一致测试锁定（D-037）的结构前提是组装逻辑只有一份。若投影器住 server，sdk→server 直依违反宿主互不依赖规则（packages.md 规则 3；仅有的两个例外是 cli→server 与 web→plugin-web-ui 件出口）；双方唯一可依的公共层是 protocol。迁移随 M3 提交执行，但只改了 packages.md / interfaces.md 正文与两包 README，未立 ADR——2026-11-17 项目所有者问"文档是否和代码一致"，逐段核对暴露三处偏差，同批发现此结构性搬迁无 ADR 轨迹，追认补记。
- **决定**：
  1. **projection.ts**（ingest / applyStreamDelta / snapshot / rebuildProjection）与 **server-events.ts**（5 行类型 / 封闭增量 4 操作 / ServerFrame 帧信封）住 `@henira/protocol`，测试 projection.test.ts 同包；消费方 = server（宿主①）与 sdk（createRuntime③）。
  2. **protocol 职责表述随之扩准**："契约" = 槽位接口 + 事件信封与词表 + 跨插件 DTO + **事件→行投影纯函数**。投影器零 IO / 零 Node API，运行时零依赖不变（packages.md 规则 1）。protocol 最小化规则（D-013③"谁和谁必须一致？"）在此的答案：server 与 sdk（及未来一切宿主 / 嵌入方）必须对"账本→UI 行"的组装一致——一行两处实现必然漂移，与 P9-5 禁两处手抄同源。
  3. **不变式**：投影器不得引入环境依赖（时间 / 随机 / IO）；行构造与增量产出的唯一入口在 protocol，宿主只消费——fanout 只编发 seq，registry 只喂数据，都不自建行。
- **理由**：行为一致是 sdk 双形态的产品承诺，组装逻辑唯一实现处是它的结构前提。把投影器当"契约的可执行规格"而非"逻辑破例"，protocol 的纯度表述才站得住——packages.md protocol 行"不含执行逻辑"的边界据此以"投影纯函数除外"理解；若未来出现第二种需要环境依赖的共享能力，再议拆包，不预建。
- **备注**：同日一致性核对入库 f16ca31（UserRow.source 开放词表 / 回环三件套删 cookie 换发半句 / 投影器住址表述 / protocol–server 两 README 文件表迁移漏登记补齐）。本条同时是"结构性搬迁必须立 ADR"的追认实例——后续迁移类改动拍板即记，不留正文痕迹。

## D-056 里程碑收尾反向核对闸：文档定稿段落逐段对代码

- **状态**：已定 · 2026-11-17 · 修订 AGENTS.md「裁决与验收」段（新增一条）
- **背景**：M3 收尾做了正向核对（判据→具名测试逐条映射）但没做反向核对（文档→代码）。2026-11-17 项目所有者一句"文档是否和代码一致"触发逐段核对，暴露四处漂移：UserRow.source 文档封闭枚举 / 代码开放 string；回环三件套文档写 cookie 换发 / 代码未做；投影器住址文档写 server / 实际已迁 protocol（无 ADR，见 D-055）；protocol–server 两包 README 文件表漏登记迁入迁出文件。共同成因：判据闸只验"判据被测试满足"，不验"文档表述与代码相符"——文档演化落后于代码没有防线，靠人随机发问才暴露。
- **决定**：里程碑收尾固定步骤增一条**反向核对**——对当里程碑定稿的 interfaces.md 小节（或功能设计文档）逐段对代码：类型字段 / 端点面 / 住址表述 / README 文件表逐项相符；发现偏差即改（文档落后改文档、代码越界改码），重要偏差立 ADR 或随收尾批记录。不引入新工具，这是评审闸的人工步骤——check:docs 查"存在与链接"不查语义，本闸补语义层。
- **理由**：文档是下一个写码 AI 的入口（D-052 同源理由），入口失真比没有入口更贵。正向核对证明"产品对了"，反向核对证明"说明书与产品一致"——两者不可互替。
- **备注**：AGENTS.md「裁决与验收」段。M3 的反向核对已按本条于 2026-11-17 补做（f16ca31）。

## D-057 行级挂载点进 v1 词表：工具卡 / 图片画廊 / 回合尾 / 侧栏预览

- **状态**：已定 · 2026-11-17 · 扩定 plugins.md §4 挂载点词表与 interfaces.md web 段（D-033 / D-043 之上叠加，机制不变）
- **背景**：M3 后界面挂载点只有区域级三个（D-033 v1 词表），对话流内部零挂载点——工具卡渲染、消息图片、回合尾呈现、文件预览全是官方实现硬编码，插件不可插。2026-11-17 项目所有者提出"工具输出按类型挂 UI、最终回复富结果呈现（网页内容 / 表格 / 图片 / docx / pptx）是否该有挂载点"。取证 dsh：整套 web UI 走 keyed slot 注册（自身界面就是内置插件，同一注册路径）；工具卡按工具名分发，55+ 内置工具卡即内置件注册、外部插件同名顶替；消息图片画廊本身是插件位（无注册则不渲染）；回合尾扩展位承载交付卡 / 富结果呈现；侧栏文件预览按扩展名分发且插件实现排官方之前；markdown 正文本体不可插（内置固定渲染）。结构对照：双方"官方界面 = 真插件"同构（D-043 ↔ dsh shipped-UI），差异只在 dsh 做穿了行级、Henira 只做穿了区域级。
- **决定**：
  1. v1 词表 3 → 7：新增行级四——`tool.call.view.<工具名>`（keyed 工具卡）· `conversation.images`（图片画廊单槽）· `turn.tail`（回合尾追加位）· `sidebar.right.preview.<扩展名>`（keyed 侧栏文件预览）。词表开放集合不变（D-033），keyed 词表按前缀识别（前缀合法、后缀自由）。
  2. **keyed 槽占用语义**：官方内置件默认占用；插件 `replaceSlot` 顶替，卸载 / 停用自动回落官方；同 key 第二家 → 报错不装载 + 告警（与 D-022 唯一占用、D-048 回落官方同语义，无新规则）；安全模式（双击 Alt / `?ui=safe`）行级缝全部收起回落默认渲染（defaultParts 编译期出口占位）。
  3. **`turn.tail` 是追加位**：`registerSlot` 多件共存按 `order` 排序——最终回复的富结果呈现（交付卡 / 网页 / 表格 / 文档卡）挂此处，追加不改写回复正文。
  4. **markdown 正文本体不可插**：`renderMarkdown` 保持宿主门面方法，正文渲染永远是官方实现——可插的是容器（工具卡 / 画廊 / 回合尾 / 预览）不是内容（dsh 同款边界）。
  5. **`chat.node` 式整行替换不进 v1**：插件能整体换掉任意消息行渲染就绕过宿主渲染管线，与界面统一视觉系统冲突；将来有真需求再议（词表开放集合，届时加 key 不改机制）。
- **理由**：机制零破坏——行类型词表（protocol）与宿主门面 13 方法全不动，纯渲染侧扩展；占用语义全部复用现成规则（replaceSlot / D-048 回落 / 安全模式收起），唯一新形状是 keyed 前缀识别。富结果取追加位而非正文替换，与"UI 不是第二个对话窗口"的输入单口纪律（D-042）同向：插件呈现结果，不改写模型的话。
- **备注**：plugins.md §4（挂载点词表 / keyed 前缀识别 / keyed 占用语义 / ui.slots 取值）＋ §7.2（宿主槽位词表七个 / 共享核心五个）、interfaces.md web 段与 UiModuleContext。落码随 M4 界面优化轮（四缝的官方默认件 + 缝位接线），此前行级缝不生效。
- **后续修订**：**E6（2026-11-21）增 `approval.view.<工具名>` 审批卡缝**——词表 v1 7 → 11 的最新一步（D-062 结构性 8/9/10 之后）；官方 per-tool 审批卡八键注册进缝，插件 `replaceSlot` 顶替、卸载回落通用卡（R163 slot-registry 顶替语义直接复用）；占用语义与第 2 点同款零新规则。

## D-058 熔断插件进首发批：v0.1.0 默认装配死循环兜底

- **状态**：已定 · 2026-11-17 · 修订 D-041 批次表（首发批 10→11，官方件 21→22，二批三批不变）；50-open 🟡 销账。**✓ 已落码（2026-11-20，D-065 批）**——双机制（回合内提醒 user/message{source:"breaker"} + 回合尾 bail 否决注入续跑提示）、阈值默认 50/3/2 且 settings 可配、进 defaultPreset
- **背景**：D-045 定回合步数上限**默认不设**、死循环全靠熔断兜底；D-013⑤ 定熔断 = 官方插件走 `loop/turn-stopping`（bail）缝（principles.md P7：bail 的真实用户就是官方熔断插件）。但官方件清单与三批排期均无此件（2026-11-17 架构评判抓出）——bail 缝语义 M1 起有测试锁定，生产消费者却缺位：v0.1.0 默认装配的死循环保护为空，模型抽风无限重试 / 连烧 token 时无兜底。50-open 🟡 挂"批次归属 M4 前拍板"，2026-11-17 项目所有者拍板：按建议进首发批。
- **决定**：
  1. **首发批第 11 件**：`@henira/plugin-breaker`（熔断件），与引擎五件同批、进 defaultPreset——v0.1.0 默认装配自带死循环兜底；熔断阈值**默认必设**（D-045 步上限不设 ≠ 熔断不设——兜底件本身就是那条兜底），数值随 M4 落码定、settings 可配。
  2. **实现缝**：回合步数 / 同形工具调用重复检测，超限经 `loop/turn-stopping`（bail）否决回合结束并注入续跑提示（D-013⑤ 语义的首个生产消费者）；熔断发生进对话流一行可见（P2 失败可见）。
  3. **边界**：不做审批策略（approval 的事）、不做用户中断（中断纪律的事）。
- **理由**：①发布安全面——v0.1.0 公开发布，用户第一次用就撞上模型死循环烧 token 而无兜底是口碑风险，兜底属于安全默认（D-010"官方默认 = 安全默认"的组成部分）；②件小——bail 缝语义已锁定，熔断件只是首个生产消费者（检测逻辑 + bail 否决 + 事件行），工作量小；③不动结构——首发批 10 是"引擎 5 ＋ fs 族 3 ＋ shell 族 2"的结构数，加熔断是第 11 件；二批三批名单与时点不变。
- **备注**：D-041 后续修订、roadmap M4 内容行与 M6 判据计数、packages.md 树 / 两圈 / 职责表 / 计数、principles.md P8 计数（守护 1）、plugins.md 计数三处、interfaces.md defaultPreset 注释、50-open 归档与 serial 条 bail 注记——同批修订。

## D-059 语言包与主题包：界面资产纯内容槽位（设计定稿，落码随需）

- **状态**：已定（设计） · 2026-11-17 · 增 plugins.md §4 两槽位（locales / themes）；**落码随需——不进任何里程碑判据、不占 D-041 批次名额**
- **背景**：界面扩展面经 D-057 落到七个位置挂载点，全是"往界面上挂东西"，没有"换界面自身资产"的缝——多语言（D-050 词表化自第一行做了，设置浮层语言下拉已留但 disabled，只有官方 zh）与主题（tokens.css 变量组机制 = 换 `data-theme` 即换变量组，实装只有官方明 / 暗两档）都没有第三方注册路径：今天 AI 做一个日语语言包或第三套主题，无处生效。项目所有者提出"AI 做个其它语言插件，插件管理里安装就能切换语言；主题同样意思"——2026-11-17 拍板按纯内容槽位设计定稿，实现等需要时再做。
- **决定**：
  1. **两个新内容槽位**（与 skills / commands 同级的纯素材槽，无代码）：`locales/<lang>.json`（语言字典，顶层 string→string 映射，键集 = 官方 zh 词表同键）· `themes/<名>.css`（主题变量组，`.henira-app[data-theme="<名>"]` 一组 CSS 变量，结构同官方 tokens.css）；
  2. **读者 = 官方界面件**（唯一消费者）：web 宿主装配时扫已装插件的这两目录，设置浮层语言 / 主题下拉列"官方默认 + 已装项"；同一语言 / 主题 id 多包同层 → 按插件 id 字典序靠前者赢 + 告警（§7.1 同款口径），跨层 项目 > 用户（D-032 口径照旧）；
  3. **降级语义**：语言字典缺 key **回落官方 zh**——语言包是内容不是逻辑，缺翻译降级显示中文，不 fail-loud 崩界面（与 `t(key)` 缺 key fail-loud 的分界：那条管代码漏键，这条管第三方字典不全）；主题**官方 light / dark 两档永在、不可覆盖**（总得有回落），第三方方案只是追加进下拉；
  4. **settings 形状加法**：`ui.theme` 从 `"light" | "dark"` 扩为任意已装主题 id、`ui.locale` 从缺省 zh 扩为已装语言 id（字符串位，默认值不变 zh / light）；**安全模式**（双击 Alt / `?ui=safe`）回落官方默认组合——插件语言与主题全部收起（defaultParts 同款口径）；
  5. **边界不变**：引擎消息永英文、永不本地化（D-050 第 2 款）；判据⑥ check:ui-locale 不变（代码剥离注释后零 CJK、字典文件是唯一允许地——第三方语言包是内容，不在闸的扫描范围）；纯内容包无 `engine/` 不弹确认卡、不构成替换（D-032 / D-048 照旧）；资产经宿主静态路由伺服（与 `ui/` 同一套：只读版本目录、禁路径穿越，D-030）。
- **理由**：AI 创建 = 安装（D-029）与"做个语言包插件装上就能切换"天然同构；纯内容槽是最短路径——语言包就是一个 JSON、主题包就是一段 CSS，零代码、零确认卡，也没有"资产里藏可执行代码"的面（对照 dsh 动态 UI 包 `new Function` 闭包求值，我们不采用那套）；机制底子全是现成的（词表化 D-050 / 变量组主题 / 嵌入方零样式依赖），缺的只是注册缝，落码是纯加法（读者扫描 + 下拉接线 + settings 形状扩展），不碰行模型、协议词表、13 方法门面。
- **备注**：plugins.md §4 槽位表与校验表两行、interfaces.md web 段视觉语言资产缝条。**落码随需**：触发 = 真实多语言 / 第三方主题需求出现，或生态需要一个低门槛示范品类时；落码前这两个槽位合法但不被读取（AI 创建无害、暂无效果）；落码时 settings 形状扩展同步进 data-directory.md §2.3；不进 roadmap 判据。
- **后续修订**：**已落码**（M4 批 A，2026-11-17）：scanUiAssets 住 config-loader（server + sdk 共用）、`GET /api/ui-assets` 清单与资产伺服两端点、设置浮层主题 / 语言下拉接已装包、makeT 缺 key 回落官方 zh、安全模式回落官方默认；data-directory §2.3 settings 形状已随步。

## D-060 目录登记与全局目录浏览：侧栏「目录」区的数据底盘与信任边界

- **状态**：已定 · 2026-11-18 · data-directory §4 projects.json 首落地；50-open 无挂账
- **背景**：用户拍板侧栏三件（2026-11-18）：①目录上方放「所有登记目录」，悬浮区头出「新增目录」，选目录走服务端目录树（浏览器可拿完整路径）；②悬浮目录行出 ＋ 新建会话；③右键目录/会话起码可删。取证底账：ZCode「项目」区（hover 显隐 / 右键非模态菜单 / 软删）与服务端目录区（目录树弹窗 / 确认弹窗+busy 守卫 / session.create 自动登记）。实现底盘缺口：server 零 DELETE 路由、projects.json 文档定稿未落地、全局目录浏览无端点。
- **决定**：
  1. **登记表 = data-directory §4 projects.json**（形状照文档定稿，一字不改）：`DirRegistry` 住 plugin-session（账本域共享知识——server 与 sdk 双宿主消费，规则 3 禁宿主互依的正确解是下沉引擎层，不在两宿主各复制一份 projectKey）；**可自愈**：list 时扫账本会话头复活缺失条目；`session.create {cwd}` 成功即自动 upsert；
  2. **全局目录浏览端点 `GET /api/dirs/browse?path=`**：一层 readdir、隐藏项不返、只回目录、`__drives__` = win32 盘符枚举。**信任边界 = 回环三件套**（只绑 127.0.0.1 + Host/Origin 校验 + 可选 token，D-035 判据⑤在所有 /api/* 之上已生效）：本机信任模型下给浏览器补「选目录拿完整路径」的能力——浏览器 File System Access API 拿不到绝对路径，服务端代列是唯一通路；实现住 plugin-session `browseDirectories` 共享函数，双宿主同语义；
  3. **删除语义双轨**：`DELETE /api/sessions/:id` busy → **409 + `session_busy`**（单资源硬拒）；`DELETE /api/dirs/:id` busy → **200 + `{ok:false, blocked:[busySessionIds]}`**（批操作语义响应，不抛 4xx）。删目录 = projects/&lt;key&gt;/ + checkpoints/&lt;key&gt;/ + 登记条目三处同删（data-directory §7），**盘上工作目录本身不动**；key 只从登记条目取 + registry 形态闸兜底（杜绝任意路径删除）；删会话 = 账本目录整棵（§7 已定稿语义）；
  4. **web 侧 feature-detect**：`HeniraClientLike` 加五个可选方法（listDirs/addDir/deleteDir/browseDirs/deleteSession），宿主**五方法齐备才渲染目录区交互**，缺任一退化纯 cwd 分组（模型选择器三可选先例同款——不做半可用状态）；
  5. **确认弹窗不学 ZCode 两击原位确认**：我们是硬删（fs.rmSync 不可恢复），ZCode 软删才敢无弹窗——删除一律模态确认，目录删额外列明删除范围 + busy 红框禁用。
- **理由**：文档先行——data-directory §4/§7 一年前就把形状和删除语义定稿了，本批是兑现不是新设计；下沉 plugin-session 让 runtime 形态零复制拿到同语义（facade.test 双形态一致套件锁定）；信任边界沿用回环三件套不新增防线——全局 readdir 的暴露面是目录名列表（无文件内容），在只绑回环 + token 的既有模型内可接受；若将来对公网开放（显式配置才可能），browse 端点应随部署面重审。
- **备注**：interfaces.md server 段 REST 面（四个新端点 + DELETE 方法入面）、sdk 段门面方法表（14→19）、web 段侧栏目录区形态条；data-directory.md §4 标注已落地；测试：server.test 五用例 + facade.test 双形态两用例 + parts.test 五用例。ZCode 有而不做（范围控制，随批记）：重命名/置顶/归档/拖拽排序/搜索/视图筛选/⋯按钮/「查看文件」。
- **后续（2026-11-18 删除 500 修复）**：用户实测删目录偶发 `DELETE /api/dirs/:id — 500`。**真根因（用户二次实测曝光）：`removeProject` 形态闸正则 `[A-Za-z0-9._-]` 只认 ASCII，而 projectKey 的 slug 本就保留 CJK 目录名——中文目录 key 全被判「非法」必 500**（英文目录一直能删，「有时候删不掉」的真相；修复 = 闸的本义是路径安全（key 进 path.join），拦路径分隔符/NUL 即可：`/^--[^\0/\\]{1,120}-[0-9a-f]{8}--$/`，CJK 合法；回归测试用中文 mkdtemp 前缀全链路锁死）。修复过程中顺带排掉三枚真实隐雷：①`DirRegistry` 读写零互斥 + 固定 `.tmp` 名——并发写者（双击重删 / 删除撞侧栏 list 自愈回写 / 撞建会话自动登记）第二个 rename 撞 ENOENT → **写互斥 promise chain + 唯一 tmp（pid+时间戳）+ rename EPERM 退避**；reconcile 扫盘（全树逐会话头读）挪到锁外，锁内重读合并防丢更新；②`fs.rm` 无重试——Windows 目录被进程占用（另一 serve/CLI 钉着该树）EBUSY 偶发 → **rm `maxRetries:5, retryDelay:100`**（测试用子进程 CWD 钉树确定性复现——Node 自身句柄带 FILE_SHARE_DELETE 拦不住删除，OpenHandle 模拟不成立）；③路由无 try/catch → 裸 500 无形状 → **删除两端点失败返 500 `{error:"delete failed", detail}` + serve 终端打印堆栈**，sdk client 抛错消息带 detail（UI「删除失败：」直接显示真实原因——正是这个 detail 让真根因一眼曝光）；附带 `registry.create` cwd resolve（未归一拼写使会话树 key 与登记 key 分叉——漏 dispose 或树漏删被 reconcile 复活的隐雷）。教训两条：Node 对 Node 的文件句柄全带 share-delete，「句柄占用」类排除先验证句柄来源，别拿自家进程模拟他者占用；**复现环境必须贴近用户真实输入形状——用户目录全中文名，取证脚本用英文临时路径就把唯一真根因完美避开**（错误体 detail 早一点上，root cause 早一轮落网）。

## D-061 长会话渲染：行翻页 + 虚拟滚动（三家取证与取舍）

- **状态**：已定 · 2026-11-18 · 批 A'（界面批收尾补课）；50-open 性能实测条保持挂账
- **背景**：用户问「中间对话是否像 ZCode 分页拉取」→ 取证发现我们快照全量 + DOM 全量直通（几百轮会话首屏大、DOM 节点多、每帧全表重渲）。用户拍板「不要 demo 玩具思路——参照物做了什么就做什么」。取证底账：**ZCode**（docs/ui/chat-virtual-scroll.md 两份设计文档 + 实测数字：30 轮 20 次更新 row 执行 440→20、千轮搜索长任务 775→78ms；ConversationTimeline.tsx 2268 行——虚拟单位=轮、行高缓存 LRU 4000、bottom-lock 状态机、四源滚动意图、搜索定位协调）；**dsh**（SessionPageRequest `beforeSeq`+`maxMessages:50`+`turnWindow`，session-controller/src/history.ts:1「Cold Session history pagination」；主对话不虚拟化——每页 50 条够轻的场景赌注；TurnNavigator 固定行高虚拟化）；**两家同构处**：数据分页完全一个形状（游标=账本事件 seq、页 50-60 行、按轮边界切页、前插防跳顶）——账本事件溯源架构的自然推论。
- **决定**：
  1. **数据分页全抄（三家同构形状）**：行盖 `rowSeq` = 产生它的账本事件 seq（ingest 单点盖章；流式行取已见最大 seq）；快照窗口化尾窗 60（`hasOlder`/`totalRows` 随快照下发）；`GET /api/sessions/:id/rows?before=&limit=`（before=rowSeq 排他、服务端钳 200、页首向前补齐到轮边界——页不切轮）；`totalRows` 客户端自持（delta 追加自增、前插不变）、`hasOlder` 派生 `totalRows > rows.length`——快照帧只在连接时发，跨过窗口边界无帧通知，派生化让 hasOlder 永不过期（真浏览器抓的时序缺口）；
  2. **对话虚拟滚动做轻量版**：tanstack react-virtual（ZCode 同款 ^3.13）+ 虚拟单位=轮（turn 相同行不拆散）+ measureElement 动态测高（estimateSize 一屏兜底）+ overscan 2 + sessionId 作内层 React key（会话切换重挂换测高缓存）；**砍掉 ZCode 复杂度大头**——搜索定位协调（v1 无搜索）、四源滚动意图+TTL（wheel/touch/方向键 capture 解除 + 贴底 48px 恢复 + 回底按钮够用）、多 pane 滚动记忆键、手机布局、编辑重发交接、history/tail 分区缓存（挂账实测）；
  3. **bottom-follow 简版**：解除只由明确上滚手势触发（capture 阶段先于 scroll——程序化写入永不误解除），恢复只看落点距底 48px；dsh 显式「加载更早」按钮不取（滚动自动触发）；
  4. **行引用不可变契约**（store）：未变行同一引用、变化行新对象（row.delta 不再原地 mutate）——RowView/SessionRow memo 的前提；**memo 比较函数必须拆稳定子集**（row + t + host + slots）——ctx 本体每渲染都是新对象（`<Part {...ctxValue}/>` spread），比 ctx 本体 = 永不命中 = memo 纯摆设（测试抓到的真 bug）；
  5. **侧栏不虚拟化**（范围控制非缩水）：折叠组天然不渲染子行（ZCode 折叠组同行为），会话行 memo 化；ZCode 侧栏阈值虚拟化（>80 行）挂账——触发信号 = 实测卡顿或几百会话场景；
  6. **jsdom 降级**：无 ResizeObserver → 全量渲染路径——组件测试不依赖布局（22 用例零改动）；真浏览器行为由 e2e 用例④锁定；
  7. **React 19 onScroll 委托失效**（真浏览器实证，jsdom fireEvent 直走事件系统测不出——第三次实证「jsdom 不替代」）：滚动裁决改原生 `addEventListener("scroll", {capture, passive})` + ref 转发最新闭包。
- **理由**：分页形状三家一致是架构必然，照抄零争议；虚拟化分歧是场景赌注（ZCode 桌面千轮+搜索+多 pane vs dsh web 短会话）——我们渲染器重（shiki）且视觉参照 ZCode，虚拟化必做；但 2268 行的复杂度大头是搜索协调等我们无的功能，全抄=死重。**工程过程教训**：web-ui 改动必须 `pnpm build`（tsc 出 dist）再 bundle 再 e2e——web 包从 web-ui 的 **dist** 消费，漏 build 则 bundle 吃旧代码（三轮诊断白跑的根因，坑册既有条目「web 包 vitest 消费 web-ui dist」的 bundle 版）。
- **备注**：interfaces.md（REST /rows、SessionSnapshot 窗口字段、Row.rowSeq、facade sessionRows 19→20、web 段虚拟滚动形态条）；docs/20-architecture/render-performance.md 新增（渲染边界与更新隔离契约，照 ZCode 文档先例自家写法）；e2e 用例④（64 行会话：尾窗/虚拟化挂载块<10/滚轮翻页 index0 变回合 0/阅读位置稳定/回底按钮）+ 截图 09-12；测试 store 四用例 + facade 双形态 + parts 三用例。不做随批记：会话内搜索定位/四源意图+TTL/多 pane 记忆/手机布局/编辑重发交接/history-tail 分区缓存/JSONL 倒序窗口读（磁盘翻页暂全读重建）。

## D-062 界面挂载点词表 v2：整页框架槽 + 右栏 tab 框架 + 词表名统一

- **状态**：已定 · 2026-11-18 · 文档先行；**UI 侧子项已先行落码（2026-11-18 三栏骨架批，D-063 先例）**——Shell 拆解为占 `layout` 槽的官方框架件（宿主零界面 JSX，root 只挂 layout；同一注册声明子槽）＋ 右栏 tab 框架官方默认件（⌄+tabs+＋空白面板展位+⤢；`rightPanel{open,active,tabs}` 进 ui-state 按会话持久化，D-063 留位接线）＋ REGION_SLOTS 扩容（layout / sidebar.right / sidebar.right.tab；sidebar.right.tab 注册件各成一 tab）；批 C 余项不变（第三方 UI 装载通道 / import map / 插件管理面 / useResource / listPlugins / D-048 确认卡）；**批 C 前其余新槽合法但不被读取（D-059 先例）**
- **背景**：项目所有者对照 dsh 拍板完整愿景："整个页面是插件挂载点、可以完全重新布局；左侧目录列表 / 对话 / 输入框 / 工具卡 / 思考块全是官方写的默认插件；官方组件方法留口子供插件直接引用复用；后端引擎方法同规则可替换；AI 照创建技能写插件即完成新增替换——语义是替换不是修改"。取证核验（行为 / 结构层，零代码复用，D-004 / D-047）：dsh 客户端槽目录 94 槽，页面树全槽化——`root` 槽（shell 唯一直接渲染槽）占用者 ui-layout 的 AppFrame，在占槽的同一 register() 里声明左栏 / 对话 / 右栏 / 浮层子槽（声明 = 独占渲染权）；53 个 `ui-*` 包全是普通插件（布局 / 左栏 / 右栏 / 对话 / 每页设置 / 插件管理页各自成包，同一条注册路径）；右栏 tab 注册制（glob 地址识别 + extension 优先于 builtin 优先于 fallback 三档优先级，extension 接管 builtin、卸载回落）；插件 `require('react')` 走浏览器模块表拿宿主同一份（官方件同口子）；AI 写插件载体 = 官方创建技能（触发条件含"任何视觉物 / 插件请求"，references 分篇 + 模板 + 安装工具 + "装好的插件即第一个预览"验收）。对照自检抓出三缺口：①**词表两张皮**——宿主代码区域槽名（sidebar / conversation / composer，host REGION_SLOTS + web-ui defaultParts）与文档词表名（session.top / composer.above / sidebar.right，D-033 / D-057 落档名）不一致，文档三名在宿主接受集一个都不存在，按文档写插件全部被静默忽略（D-033 未知名处置）；②**整页布局从未成为槽**（web Shell 三栏硬编码，`layout` 选项是 full / center / composer 三值枚举；D-043 只定了"官方件各占各槽"，框架本体没占槽）；③**右栏 tab 框架只有半句**（有 `sidebar.right` 槽名与 `preview.<扩展名>` keyed 缝，无 tab 注册 / 加号下拉 / 优先级语义；web 宿主连右栏区域都未渲染）。另：愿景八成本已在文档（D-043 官方界面 = 真插件 + 标准件出口 / D-048-D-049 后端同 id 替换 / D-057 行级四缝 / plugins.md §6 创建技能），本条是"穿到底"。
- **决定**：
  1. **词表名统一，以宿主代码三名为准**：区域槽正名 `sidebar`（左栏）/ `conversation`（中柱）/ `composer`（输入区）——文档原 session.top / composer.above / sidebar.right 三个插件自挂名作废。选代码三名弃文档三名：代码已落地有测试锚着；三名直白；原命名是"位置修饰语"式（top / above），与 keyed 缝命名风格不一致；
  2. **v1 词表 7 → 10**（结构性一个 ＋ 区域级四个 ＋ 行级五个）：结构性 `layout`——整页框架槽，官方框架件（现 web Shell 拆出）默认占用，并在占槽的同一注册里声明子槽（**槽套槽**：声明 = 独占渲染权，dsh AppFrame 理念行为层）；`replaceSlot("layout")` = **整页重排**（风险标注同 dsh root 槽：影子化官方 UI——官方区域槽声明随框架件消失；安全模式回落官方框架）。区域级 `sidebar` / `conversation` / `composer` / `sidebar.right`（右栏区域槽，官方默认件 = tab 框架）。行级 D-057 四缝全保留 ＋ 新增 `sidebar.right.tab`（追加位，一件 = 一个 tab 面板，registerSlot 多件共存 order 排序；官方 tab 与插件 tab 并存，加号 / 下拉列已注册面板）；`sidebar.right.preview.&lt;扩展名&gt;` 仍为文件预览 tab 的 body 实现缝（extension 优先 builtin 不变）；
  3. **共享核心重申**：行级三条（`turn.tail` / `conversation.images` / `tool.call.view.*`）所有 web 系宿主语义一致；`layout`、区域四名与三个 `sidebar.right.*` 属桌面 web 宿主词表；移动端词表仍等移动 UI 设计（不复用 sidebar.right 系，D-033 第 4 条不变）；
  4. **"不做大矩阵承诺"修订（D-033）**：结构性槽逐个拍板、不预造矩阵——本次 `layout` 与右栏 tab 框架经用户拍板入表；titlebar / session.bottom 等仍按需逐个加（D-033 第 5 条精神不变）；
  5. **官方件口子加一句**：整页框架件与各件同进标准件出口（import map 与 react 同口子，D-043）——插件可 import 官方框架 / 组件复用（站在官方件上写自己的，不强制从零造）；
  6. **两条边界复核不变**：markdown 正文本体不可插（renderMarkdown 恒官方）；`chat.node` 式整行替换不进 v1（D-057 定稿）；
  7. **落码随批 C**：第三方 UI 装载通道（server 伺服 ui entry + 宿主动态 import + import map 注入 react / `@henira/kernel` / `@henira/protocol` / 官方件唯一实例）＋ Shell 拆解为占 `layout` 槽的官方框架件 ＋ 右栏 tab 框架 ＋ 宿主词表对齐（REGION_SLOTS 扩为词表十名）＋ 插件管理面（D-029 / D-030 / D-048 确认卡）同批闭环。**先行落码（2026-11-18 三栏骨架批）**：上列 UI 侧三项（Shell 拆解 / 右栏 tab 框架 / 宿主词表对齐）已落地，批 C 收敛为装载通道与管理面闭环。
- **理由**："AI 写插件替换内置"的物理前置是装载通道——没有它 registerSlot / replaceSlot 全是纸上谈兵（机制层 API 齐、外部代码拿不到 ctx）；词表名统一是零设计量的还账，越晚还不越多的插件死在静默忽略上；layout 槽与 tab 框架是 dsh 已验证的形状（行为层参照、实现自家写法）；整页替换给风险标注 + 安全模式回落双护栏，与"可换"核心承诺（P8）一致不缩窄。
- **备注**：plugins.md（依据行 / §3 ui.slots / §4 挂载点词表块 / §7.2 词表定稿块）、interfaces.md（web 段词表块 + WebPartContext slots 注释）、10-decisions.md（本条 + D-033 后续修订）、roadmap M4 内容行（批 C 闭环项）、INDEX plugins 行。批 C 验收判据随批出计划：第三方 UI 插件真装载 + `replaceSlot("layout")` 整页重排演示 + 右栏插件 tab 面板真渲染 + 安全模式全回落官方。
- **后续修订（2026-11-19 批 C 落码）**：第三方 UI 装载通道上线——window 模块表（宿主 React family）+ server 伺服的 ESM shim + import map（:227 同一口子）、版本化 URL（`?v=<version>`）装载、清单指纹 2s 轮询**免刷新重装**（停用/启用/切版本 dispose+重装，不等整页刷新）、槽件 ErrorBoundary 崩溃隔离（该件退出，不白屏）、`registerSlot` 的 `order` 落码、词表外槽告警；`replaceSlot("layout")` 整页重排与右栏插件 tab 渲染由通道自然支持（e2e 覆盖 turn.tail 实证；整页重排演示待首个真实替换件）。

## D-063 会话绑定界面状态持久化：每会话 ui-state.json + 全局 state/ui.json

- **状态**：已定 · 2026-11-18 · 文档先行；落码随 M4 批 C（右栏 tab 需要这个家——"开着哪些 tab"的总账住 ui-state.json）；落码前端点与文件合法不存在（D-059 先例，两边标注）
- **后续修订**：**已落码（2026-11-18 界面持久化批，先行于批 C）**——机制全量（两文件 / 四端点 / facade 四方法）＋ 草稿 / 上次选中 / 侧栏拖宽接线（宿主是唯一协调者：部件只交 patch，宿主顶层合并 + 统一 500ms 防抖 + 切会话 / pagehide 冲刷——决定 1"owner=web 宿主"的落形）；e2e 双用例锁判据①刷新还原 ②重启还原；顺带修选中高亮档（`--henira-selected` 10/12% → 16/18%——与 hover 档几乎不可分辨是"点了不出选中状态"的真因）。**折叠组撤出持久化（2026-11-18 用户裁决）**：折叠没有跨刷新还原的意义——刷新 / 重启只做一件事：把选中会话所在组展开、其余组收起；平时的折叠 / 展开是纯本地临时操作，不落盘、不还原（`SessionUiState.sidebar` 字段删除；侧栏件内初始播种 + 本地 state）。**rightPanel 接线（2026-11-18 三栏骨架批）**：`rightPanel{open,active,tabs}` 随右栏 tab 框架启用（＋ 空白面板展位；e2e 第三用例锁刷新还原）；`layout.rightWidth` 同批接线（右栏拖宽把手，每会话各记各的）；`SessionUiState` 正名 + `model` / `reasoningEffort` 两字段（模型/思考**会话级 composer 回填记忆**——权威在每次请求携带，引擎无会话态；我们更薄）。
- **背景**：项目所有者逐项质询"会话绑定的状态重启 / 刷新是否还原"：左侧选中的、输入框草稿、排队、审批、提问、plan、task、右栏打开的 tab、左中右拖动的宽度。审计结论：会话内容早已落盘可还原（账本），但界面绑定态几乎全内存——选中 = 启动自动选**最新更新**的会话（host 取列表第一个，非"上次选中的"；projects.json `lastSessionId` 字段只写未读）；草稿纯内存（全库零浏览器存储），刷新即丢；右栏未建（D-062 随批 C）；宽度不可调（侧栏 260px 固定 + 内容列视口自动三档）；排队是唯一已持久化的（queue.json，D-045）但 UI 不渲染队列内容（不进事件账本，P9-1，投影与 REST 均不暴露）；审批刷新存活（审批行账本投影）但重启后留幽灵 pending 行（等待器随进程死，revoked 事件投影认识、无人写）。取证两条路线（行为层，D-004 / D-047）：ZCode = 纯界面态归浏览器 localStorage 分键（按工作区 + 会话存草稿 / 选中 / 分栏布局；队列与审批明确不持久化——重启即丢是写进协议注释的裁决）；服务端路线 = 界面绑定态归服务端（每会话一个 JSON 的字段族：draft / queue / rightPanel{tabs,active,width} / leftWidth，客户端防抖上报 + 关页冲刷，重启后打开会话即续）。项目所有者拍板：**走服务端同构、落我们目录树**；全局"上次选中"住 `state/ui.json`（服务端存，弃浏览器 localStorage——换浏览器 / 换设备即丢，与"重启 / 刷新都要还原"的要求不贴）。
- **决定**：
  1. **每会话一个 `ui-state.json`**，住会话目录（与 session.v1.jsonl / meta.json 平级）：`projects/<key>/sessions/<id>/ui-state.json`。装**界面绑定态**：草稿、左右面板宽度、右栏开着的 tab 引用（插件 id + 面板 id；**只存引用不存面板内部状态**——插件自己的状态归 `plugins-data/<id>/`，边界同"不放 meta.json"的 per-owner 文件规矩）。**折叠组不入档**（2026-11-18 用户裁决，见后续修订：刷新 / 重启只展开选中会话所在组，其余组收起；平时折叠纯本地）。**归属 = web 宿主**（宿主是 D-062 语义下的真插件，它的状态文件它所有）；服务端不解释内容，当不透明 JSON 对象整份收发 + 大小上限；**整份 tmp+rename 原子重写**（同 meta.json / queue.json 模子）；**不进事件账本**（状态是"现在的样子"不是历史，P9-1 同 queue 先例）；删会话随整树走——"和各自会话绑定"由目录生命周期天然保证；多窗口并发 = 后写者赢（整份换）；
  2. **全局"上次选中"一条**：`state/ui.json`（与 server.json 同目录——state/ 本就是运行态的家）：`{ "lastSessionId": "s-..." }`。启动还原顺序：读之 → 在会话列表中则选中 → 否则回落最新更新（现状行为）/ 列表空则新建。**不进 settings.json**（那是用户设置；这是程序运行态）。projects.json `lastSessionId`（按目录记）处置随批 C 定：接消费方或作废；
  3. **写时机**：客户端防抖（草稿 500ms 级）+ 关页 / 切会话冲刷，服务端整份落盘；读时机 = 选中会话时拉取回填；
  4. **不进 ui-state.json 的**：plan / task（引擎态不是界面态，已有家 `plans/index.json` 的 active 字段 + `tasks/<id>.json`，M5 落地用既定住处）；审批 / 提问（**活等待不跨重启**，与 ZCode 同裁——刷新存活靠审批行账本投影；重启 = 对账标中断；幽灵 pending 行清理语义随批 C 一并定）；
  5. **REST 面两对端点**：`GET/PUT /api/sessions/:id/ui-state`（每会话）＋ `GET/PUT /api/ui-state`（全局，backing `state/ui.json`）。facade 四方法（getUiState / putUiState / getSessionUiState / putSessionUiState）随码落档。
- **理由**：服务端存贴用户要求（重启 / 刷新 / 换浏览器都还原）；放会话目录 = 生命周期天然绑定，零新增机制（文件三模子全是既有先例：只追加流水 / 可改元数据整份重写 / 状态不进账本）；"上次选中"单列全局文件是因为它跨会话，塞进任一会话目录都错位；ZCode 路线在其单机单用户桌面形态下成立，我们是 server + web 多端形态，状态归服务端才有一致的还原语义。
- **备注**：落点 = data-directory.md（全局树 / 会话目录树 / §2.1 表 / §5 写者表 / §7 删除范围 / projects.json 注）、interfaces.md（REST 面 + DTO + facade）、roadmap 批 C 行、50-open 账目行。落码验收随批 C 计划出：改宽度 / 草稿 → 重启 serve + 刷新浏览器全还原；换浏览器打开同一 server 同样还原；折叠为纯本地态，不参与还原（仅保证活跃组展开）。

## D-064 plugin-mcp 读者：最小 MCP 通道（官方 SDK 连接 + 工具转接 + D-030 凭据注入 + 确认指纹）

- **状态**：已定 · 2026-11-19 · C5 收尾小批；**✓ 同日已落码**（discovery 扫描/确认门、plugin-mcp 包、server+sdk 双形态、useResource 泵、管理面详情；e2e 真浏览器确认→新会话→泵 live 闭环；顺带修「＋新会话」只建不选）（销 50-open 挂账 ④⑥⑦：plugin-mcp + D-030 凭据注入 / 管理面 mcp 详情 / useResource 实装）
- **背景**：批 C 闭环了插件装载（C1）/ 第三方 UI 通道（C2）/ 管理面（C3）；MCP 是「一切皆插件」生态闭环的最后一条外部通道——AI 创建内容包带 `mcp/*.json` 即接市面上现成 server（plugins.md §4 生态兼容既定：「标准 MCP 协议、兼容 .mcp.json 生态写法、坏服务器退避重连」）。取证四仓（dsh / opencode / ZCode / CC，行为层，D-004 / D-047）：**全部用官方 `@modelcontextprotocol` SDK**（零手写 JSON-RPC）；工具命名 `mcp__<server>__<tool>` 三家一致（opencode 用 `server_tool`）；MCP 工具调用一律走既有审批链、无规则命中默认 ask；连接 eager / 异步非 lazy；重连有界退避、耗尽注销工具不 crash-loop；**四家都没有「新增 / 变更须确认」的结构化卡点**（ZCode 项目级 workspace-trust digest 同精神；dsh 的 `!!js` 配置内求值密钥等价于配置内 eval，不采）。
- **决定**：
  1. **官方 SDK**（现行稳定版；Stdio + StreamableHTTP 两 transport；SSE-only 不做，声明 `type:"sse"` 即跳过 + 告警挂账）；
  2. **命名**：`mcp__<server>__<tool>`；非法字符 → `_`、超 64 截断并追加短哈希防塌缩；server 名跨插件按 D-032 链去重（同层 id 字典序赢 + 告警）；
  3. **D-030 确认门 = per-plugin 指纹**（`mcp/*.json` 内容 sha1 → `settings.plugins.<id>.mcpFingerprint`；不符 = 不 spawn + 工具不进注册表 + 状态待确认；`POST /api/plugins/:id/confirm-mcp` 放行）——比四家参照物都严，plugins.md §4/§5 既定语义的落形；
  4. **凭据**：env / headers 值支持 `${credential:名}` 引用，宿主从 `credentials.json` 展开后内存传递，缺失 fail-closed 跳过不 spawn；stdio 父环境清洗（剔 `KEY|PASSWORD|SECRET|TOKEN` 与 `HENIRA_*` 名）再合并声明 env（防环境侧信道）；plugin-mcp 本体永不接触 credentials.json、不回显密钥；
  5. **生命周期**：会话装配时异步连接（不阻塞开屏）；连上 → tools/list → 注册；`list_changed` → 重列、整代原子换注册（sync 单队列串行；失败保旧代）；有界退避（1s×2，3 次）耗尽 → 注销该 server 全部工具 + 告警，新会话重来；stdio 死亡不自动 respawn（新会话重连）；
  6. **结果**：text 内容按序 join；image / audio 以占位行计入（blob 落盘挂账）；`isError` 原样透传；截断走 execute 出口既有限量（参照物里 opencode 漏接截断，是我们避开的坑）；
  7. **形态（D-049）**：服务件占 `mcp` 槽（`McpService` 契约进 protocol：`call(target, args, signal)` 最小面）+ `inject:['tools']` 注册工具；server 声明由装配前置扫描（config-loader 纯文件读，复用批 C 骨架）喂工厂（opts 模式同 llm 特例）——插件不扫目录、不碰凭据文件；`defaultPreset` 一行（可停用；不可卸载靠「官方件无盘上目录」天然成立，不进 OFFICIAL 保护集）；useResource（plugins.md §4 数据泵规格：所有权闸 / 2s 共享泵 / 30s / 200 × 1024 字符 / 失败保旧数据）经 `POST /api/sessions/:id/resource` → `McpService.call` 落地；
  8. **范围外挂账**：OAuth、prompt templates / resources / elicitation / sampling、server instructions 注入、进程级连接池共享、管理面连接状态显示与重连钮、图像 / 音频 blob 落盘、MCP 工具描述长度上限、SSE-only transport。
- **理由**：MCP 是行业标准（D-019「市面上现成的直接可用」），官方 SDK 是四家参照物的共同选择——自研传输层零收益；命名与审批语义跟着生态同形（模型与用户都无需学新约定）；确认指纹是我们已有的 D-030 语义（「MCP 定义变更要确认」），落形为内容指纹即可，不引入新机制；凭据引用替代配置内求值（dsh `!!js`）与配置内明文（CC headers），是我们凭据分离架构（D-030）的自然延伸——插件目录零 key 这条线从 M3 设置浮层起就没破过。
- **备注**：落点 = interfaces.md（`## mcp` 契约小节 / REST 面 +2 / ResourceReply + PluginDetail.mcp confirmed / 能力服务表行）、plugins.md（落码状态 + §4 mcp 行注）、packages.md（plugin-mcp 行落码标注）、50-open（销 ④⑥⑦ + 新挂账行）、roadmap（批 C 闭环项销账）。验收随批：未确认不 spawn → confirm 后新会话工具进注册表 → mock llm 触达 → useResource 越权 403 / happy / 失败保旧 → e2e 真浏览器确认 → live → 停用全链。

## D-065 fs / shell 能力服务契约定稿 + 首发批六件落码（fs 族 3 / shell 族 2 / breaker 1）

- **状态**：已定 · 2026-11-20 · M4 首发批第 6–11 件（D-041 / D-049 / D-058 的落码批）；interfaces.md `## fs` / `## shell` 契约小节同批定稿
- **背景**：D-049 立了「能力一律服务、按族拆包」的骨架，fs / shell 服务契约按表「M4 落码前定稿」；D-058 拍板 breaker 进首发批第 11 件。开工前四仓取证（dsh / ZCode / opencode / CC，行为层，D-004 / D-047）共识：read 默认/上限 2000 行四家一致；write / edit 的 read-before-mutate 与 stale 守卫三家有（纯权限无守卫的一家是我们避开的坑）；edit `old_string/new_string/replace_all` 三家同形；shell timeout 默认 120s / 上限 600s 四家一致、每次新 spawn 四家一致；grep 引擎三家打包 ripgrep 二进制、一家有 JS 兜底；重复调用检测两家都是「回合内提醒注入 + 阈值 3 起、advisory 不否决」。
- **决定**：
  1. **FsService（fs 槽）**：六能力 `resolve / read / write / edit / glob / grep` + 会话级读态（read-before-mutate 守卫住服务层——注入者皆受，D-049）；结构化返回、格式化归工具件；能力方法带 `gate`（`{signal, requestPermission}`）——**围栏强制点唯一在服务层**：区内直行（判定链照常，凭据 / 灾难硬拒不受影响）、区外 → 服务经 `requestPermission(req, {floor:"ask"})` 走判定链弹卡（默认放行层不得放行区外）。区外 write / edit 会见两张卡（链卡 + 区外卡）——有意为之：区外是显式二次确认，fail-closed 优先于卡片数量；词法围栏（相对 cwd 解析、win32 大小写不敏感、`~` 展开），symlink 真实归属检查挂账——fs 围栏是给模型的护栏不是对抗恶意进程的沙箱（审批链才是闸）；
  2. **read/write/edit 语义**（三家同形）：read 默认 2000 行 / 每行 2000 字符 / 选区 50KB、`N\t` 行号、尾注带 offset 续读提示、二进制（NUL 探测）报错；write 新建自动建父目录、已存在必须先 read（未见 / stale / 部分读三类守卫消息）、写后刷新读态；edit 唯一性报错带计数与「可能已改过」提示、LF 归一匹配保留原换行符、空 new = 删除、v1 纯精确匹配（模糊阶梯挂账）；
  3. **glob/grep**：glob 上限 100、mtime 降序、绝对路径返回、跳 `.git/.hg/.svn/node_modules`；grep **JS 引擎**（零外部二进制——v0.1.0 发布面不带平台二进制，rg 加速挂账）、`output_mode` 默认 files_with_matches、head_limit 默认 250、-A/-B/-C 上下文、跳二进制与 >10MB 文件、单行预览 2000 字符；
  4. **ShellService（shell 槽）**：`run(spec, gate)`——spec = `{command, shell:"bash"|"powershell", cwd?, timeout?, env?}`、结果 = `{exitCode, stdout, stderr, durationMs, timedOut?, signal?}`；每次新 spawn（持久会话 / cwd 持久化挂账）；timeout 默认 120s 上限 600s、超时杀进程树（win32 `taskkill /T /F`；posix detached + 负 pid，TERM→3s→KILL）；**非零退出码不是 isError**（`[exit code: N]` 计入内容，模型自行判读——spawn 级失败才 isError）；
  5. **shell 工具**：`bash`（`bash -c`）+ `powershell`（探 pwsh 7 → powershell 5.1，`-NoLogo -NoProfile -NonInteractive -Command`，UTF-8 输出包装）；每流尾部保留 20KB + 截断注记；env = 父环境 + `NO_COLOR/TERM/PAGER/GIT_PAGER` 输出净化覆盖 + `HENIRA_PROJECT_DIR`（**不洗敏感 env**——agent 以用户身份跑、凭据值本不经环境传递、审批链是闸；与 MCP stdio 的清洗是两个场景，后者防外部 server 侧信道）；审批走既有链——灾难硬拒清单已含 Windows 命令，`commandPrefix/commandContains` 规则天然适配 shell 工具；
  6. **plugin-breaker 双机制**（D-058 落形）：①回合内提醒——观测 `tools/pre-execute`（waterfall 透传 `next(value)`，不否决不截流），签名 = 工具名 + 稳定序 JSON args，连续同形 ≥ 阈值 → `session.append` 一条 `user/message{source:"breaker"}` 英文提醒（模型下一步即见、自纠），封顶 2 条/回合、用户插话重置；②回合尾否决——计步（bus `step/start`）+ 记忆本回合重复，`onBail("loop/turn-stopping")` 超限返回 `Veto{by:"plugin-breaker", reason, resume:{prompt}}`（bail 缝首个生产消费者；内核每回合只查一次缝 → 每回合至多一次干预）。阈值默认必设：步数 50 / 同形重复 3 / 提醒 2 条，`config.get("plugin-breaker")` 读 `settings.plugins.plugin-breaker.options` 可配。无名件（不占槽）、inject `["session","config"]`、进 defaultPreset、可停用（不在 OFFICIAL 保护集）；
  7. **workingDirectory 不设独立件**：cwd 现状链路已通（`SessionHeader.cwd` → `ConfigService.cwd` → `ToolContext.cwd`），fs / shell 服务 inject config 取 cwd 作围栏根；唯一潜在消费者（shell cwd 持久化）挂账，需求出现再立服务。能力服务表该行改记「不设独立件（本条）」；
  8. **第二实现思想实验**（D-049 契约要求，结论进契约）：**沙箱 fs** —— FsService 六能力进出全为字符串 / 结构化数据、零 Node 句柄零流，同槽换 plugin-fs 沙箱实现时围栏从「区外问」变硬 containment（拒绝而非 ask），工具件与全部注入者零改动；**远程 shell** —— ShellService 契约零 child_process 类型、env 显式 map（远程无法继承父环境）、结果纯数据（流文本 + 退出码 + 计时），SSH 实现 `run()` 同形可换；后台任务 / 持久会话属实现细节不进 v1 契约；
  9. **范围外挂账**：read 的图片 / PDF / notebook 特化、grep offset 分页与 0=不限、edit 模糊匹配阶梯与多段批量、shell 后台任务（run_in_background / 超时转后台）/ 持久会话 / cwd 持久化、symlink 真实归属围栏、ripgrep 加速、breaker 升级为否决链多级提示。
- **理由**：语义参数（2000 行 / 120s / 600s / 阈值 3 / head_limit 250）全部取四仓共识值，模型与用户都无需学新约定；守卫语义取有守卫的三家（未读不覆盖是防 clobber 的行为底线）；JS grep 是零依赖发布面的必然选择（ZCode JS 兜底先例证明可行）；breaker 双机制是 D-058 文字（否决）与参照物实践（回合内提醒）的并集——纯否决盖不住「永不完成」的跑飞回合（bail 缝只在回合将结束时触发），纯提醒又缺 D-013⑤ 要求的否决生产消费者；不洗 shell 环境是因为洗了就坏 `git push` / `npm publish` 这类合法流程，而 D-030 的威胁模型（credentials.json 值外泄）本就不经环境变量。
- **备注**：落点 = interfaces.md（`## fs` / `## shell` 契约小节 / SlotMap / 能力服务表三行）、tools-approval.md（围栏段落落码标注）、packages.md（六行 ✓）、loop.md（turn-stopping 典型插件列）、50-open（挂账行）、roadmap M4 判据回填。验收随批：mock 会话跑完 read→write→edit→bash 全链、停用 fs 服务 → fs 工具全体缺席、breaker 提醒行与 veto 续跑、e2e 审批卡全链、冷构建模拟绿。**R153 审查修复补丁（2026-11-20，提交 `3059849` / `7bfabdd`，真实模型验收过）**：grep files 模式截断判据按文件数（`FsGrepResult.totalFiles`）；grep `path` 支持单文件；read 补 50MB 整文件帽（先帽后读）；read 部分读判据收紧（显式 limit 覆盖全文件不算部分）；edit 混合换行只受理单行编辑（多行 `old` 报 `mixed_line_endings`）；shell abort 与超时同款杀树升级（TERM→3s→KILL）；glob `total` 恒为命中全量；grep 上下文行 `-` 分隔 + `-n:false` 生效；breaker「用户插话重置」落码（loop 广播 bus `user/steer`，streak/reminders 清零、maxStreak/steps 保留）。

- **修订（2026-12-13，Windows bash 解析）**：决定 5 的「bash 走 PATH」在 Windows 上是错的——PATH 里的裸 `bash` 是 WSL 启动器（`C:\Windows\System32\bash.exe` / `WindowsApps` 存根），它不认盘符路径与会话 cwd，症状是 `node`/`npx`/`git` 全找不到（本机实锚：git 装在 `E:\SoftwareInstall\Git`，`where bash` 只给 System32 与 WindowsApps）。**改为**：win32 必须解析 Git Bash——固定安装位 → PATH 里 `git.exe` 反推安装根（`bin\bash.exe` + `git-bash.exe` 双证，防代理 shim）→ 非 System32/WindowsApps 的 bash（MSYS2/Cygwin 兜底）→ 可行动报错。参照 [zcode] `adapters/src/exec/bash-shell-provider.ts:209-226` + `packages/shared/src/node/windowsGitBashDiscovery/discovery.ts:10-13,77-90`；[dsh] 直接 spawn `bash`（`shell/bash-local/src/index.ts:188`）未做发现，本仓取其反。判据 = `shells.test.ts` 探测矩阵 + `shell.test.ts` 真实 spawn 两红转绿。

## D-066 先看后做：参照系取证升级为普适默认 + 交付声明与故障分型

- **状态**：已定 · 2026-11-22 · 过程纪律（不改变任何产品协议）；AGENTS.md「干活顺序」「裁决与验收」同批落条目
- **背景**：R174 质询后先立了「破坏性清单五问」；同日请求洪水缺陷后项目所有者指出整改方向错了——不是炸一个雷补一条清单（打地鼠），并拍板「做任何东西之前都先看参照系」应为无条件默认工序。复盘：此前取证范围只罩当批可见功能面，机制层（保鲜 / 失败 / 并发 / 生命周期 / 资源行为）从未进过任何取证单——懒挂载重启 404、断开丢手写配置、进程死亡残留、请求洪水，四类翻车同根；外观照得像、骨架自创，短演示验收测不出，长用必爆。
- **决定**：
  1. **普适默认**：任何要落进本仓库的东西（功能与 effect / 轮询 / 失败分支 / 状态字段一视同仁），动手前对参照系（dsh / OpenCode / ZCode 公开仓库记 file:line；Claude Code 闭源仅行为层，D-047）做**全集取证**：形状 + 机制 + 边界 + 资源行为，不预设问题单、不按批裁剪。
  2. **分层单主**：结构来源每层唯一——插件体系（槽位 / 装配 / 生命周期 / 官方件 / 词表）以 dsh 为唯一结构来源；会话事件 / 行投影 / 渲染（含分页虚拟化）以 ZCode 为唯一结构来源（R113 既定纠偏）；OpenCode / Claude Code 等其余参照只作行为层补盲（失败模式 / 参数边界 / 踩坑记录），结构不进口。每份取证底账与计划对照表首行标注「结构来源 / 补盲对象」。
  3. **硬闸**：每批计划第一节 = 本批触碰面的参照系对照表（各家做法 + 证据出处）；无此节 = 计划未完成，不落码。唯一合法跳过 = 已查且记录「参照系无此物」。
  4. **够格产出**：取证汇报必须回答「咱这块将来会以什么方式坏、人家怎么防的」；只能讲清外观与 happy path = 未取证。
  5. **交付声明**：每批收尾声明哪块有对照底账、哪块是结合部 / 自主发明 / 环境特有；后两类验收加倍（破坏序列 + 真用法）。
  6. **验收照真用法不照演示**：长时运行、真 key、真浏览器；资源行为（请求量 / 并发 / 堆积）属验收面——功能断言全绿不等于资源正确。
  7. **故障分型认账**：交付后的问题归「没取证 / 接缝 / 发明 / 环境」；「没取证」复犯视为流程失职。
- **理由**：清单式整改以「我想到的」为边界，盲区不可枚举；参照实现已覆盖绝大多数机制先例。把「看」升为工序固定步并配计划首节硬闸，才能从「靠灵感」换成「靠流程」。接缝 / 发明 / 环境 / 长尾四类无法靠参照消除，只能靠声明 + 加倍验收 + 分型让风险可预测、不隐形。
- **备注**：落点 = AGENTS.md 两段（干活顺序 / 裁决与验收）。既有验收闸（语义钉子测试 / 反向核对 / 报告带扫描范围）不变；与类型化清单冲突处以本节为准。

## D-067 会话列表保鲜：全局 sessions.changed 信号帧 + 装载一次/去抖/单飞（R176 洪泛修复）

- **状态**：已定 · 2026-11-22 · 直播事故修复批；✓ 同日落码
- **背景**：聊天中控制台数百条 `net::ERR_INSUFFICIENT_RESOURCES`——`/api/dirs` 与 `/api/sessions` 成对失败。根因：官方件会话列表把行 store 的每次通知当刷新信号（`store.subscribe(refresh)`），而 store 每个流式 token 帧都通知；无单飞 / 去抖 / 退避 → 约 60 次/秒 × 2 请求，浏览器每源连接池被打穿。五家取证（dsh / ZCode / opencode / CC 与闭源产品行为层，D-004 / D-047）铁律：列表 0/5 轮询、流式增量 0/5 触发列表 HTTP、列表 GET 失败 0/5 自动重试。
- **决定**：
  1. **协议加全局帧** `ServerFrame.sessions.changed`（无 sessionId / 无 seq）——只在列表事实变化时发：建会话 / 删会话 / fork / 懒挂载（`#announce` 共点）/ 目录登记增删；**流式增量绝不发**。fanout 只开 `sessionsChanged()` 专用方法（不开放通用 broadcast——行增量必须走 publish 保 seq）。
  2. **双形态同形**：server 路由与 sdk runtime 的 create / delete / dir 变更点各发一次；SDK client 透传不变。
  3. **官方会话列表消费契约**：装载一次 + 信号驱动——250ms 去抖 + 单飞（在飞只标脏、落定恰补一枪）+ 失败保旧列表不自动重试；`state.updated` 帧就地翻 busy（零请求）；重连快照对未知会话补一次重载；**行 store 通知不再接列表刷新**。
  4. **验收面含资源行为**：e2e 以网络面板计数断言流式回合 `/api/sessions` + `/api/dirs` 零增长；双页建 / 删 / 忙同步各零请求或恰一枪。
- **理由**：结构取 dsh（列表一次装载 + 生命周期推送，token 增量走独立管道）；去抖 / 单飞 / 失败不重试参数取 opencode / ZCode 行为层；busy 翻内存取 dsh 与闭源产品的 status 事件语义。全局信号是自主发明（五家分别用 upsert / removed / status / invalidate——无同形）：不推列表本体，保持 REST 列表为唯一真相源，信号频率极低且天然幂等。
- **非目标（挂账）**：`/api/sessions`、`/api/dirs` 的全量扫盘 / 整文件读优化；服务端 batcher 多事件合并；客户端全局并发队列（opencode 4 槽先例）。根因消除后列表调用归零级，以上仅未来加固。
- **备注**：落点 = interfaces.md（ServerFrame / SSE 传输形状 / sdk events / web 侧栏刷新契约 / PluginUiHost.subscribe 过滤语义）；测试 = web-ui 6 例 + server SSE 1 例 + facade 双形态 1 例 + e2e 网络计数/双页 1 例。

- **现状注（D-089，2026-11-25）**：列表信号新增「挂起交互出现/收口」触发——`approval/asked`、`approval/decided`、`approval/invalidated`、`question/asked`、`question/settled` 五类账本事件后发 `sessions.changed`（左列表「等待确认」徽标数据源）。帧形状、250ms 去抖 / 单飞 / 失败不重试纪律不变；流式增量仍绝不触发列表。

## D-068 中间对话区输出组织与视觉重做 + 结构拆分（R177）

- **状态**：已定 · 2026-11-22 · 用户实拍反馈批（样式与输出序列）；✓ 同日落码；**输出组织细节已被 D-069 修正（R178）**
- **背景**：用户连续指出三件事：①一次提问后的输出链（思考 → 工具调用 → 工具结果 → 最终回答）的组织和长相都不对，工具调用与结果尤其丑；②部分样式「AI 味」重，没法接受；③全部 CSS 挤在一个 1920 行文件里，组件该拆没拆。拍板：视觉风格与中间区结构以 **ZCode 为主参考**（用户偏好其排版密度），dsh / opencode / CC 只补行为盲区；只可看不可抄（D-004 / D-047）；顺序 = 先纯拆分零变化，再重做；范围 = 只中间对话区（其它区域只拆文件不动外观）；完成轮过程折叠；读文件 / 搜索 = 摘要 + 文件 chip 弹窗（右栏预览留后期）。
- **决定**：
  1. **完成轮历史折叠**：过程行（思考 / 工具 / 中间文本 / 审批痕迹）收进「已工作 · 用时 Xs · N 个工具」折叠体，最终回答留在外面；运行中 / 失败 / 中断强制展开，用户手动开合优先；最终回答行自带的 reasoning 在折叠时移入折叠体（回答保持干净）；仅「思考 + 回答」无工具的轮次同样折叠（折叠头不显示 0 个工具）。异常终态 = error 行 / assistant interrupted / 审批非允许决策。
  2. **思考块默认收起**（流式与完成一致；ZCode 取证）：触发行 = 脑图标 + 「正在思考」/「思考 Ns」扫光 + 流式收起态最后一行摘要；展开 = 左导线纯文本 max-h 240（协议无 reasoning 时间戳，时长客户端起表，历史行无起点则只显示「思考」）。
  3. **工具行**：图标 + 中文名 + 参数摘要 + diff 计数 / 截断 / 耗时 / 状态词；14px、无边框无底色、hover 提亮 + 箭头浮现；running 扫光、error 摘要与状态红。**工具结果**：统一卡片语言（border + 12px 圆角 + card 底）；终端命令 + 输出上限、diff 行号着色、MCP 参数/结果分区、fallback IN/OUT 两段。**读文件 / grep content 收起态只给摘要与文件 chip**，点击弹窗看账本已捕获内容（不新增后端接口）；glob / count 保留小型展开列表。
  4. **轮内过程分组**：连续工具 + 透明步级行 ≥2 聚合；组头按 explore / run / change / session 统计「已查阅 N 项 · 已执行 N 条命令 · 已修改 N 个文件」；组内左导线、高度上限、默认收起；running 组头显示当前活动 + 扫光。纯空步级行剔除，中断行断开组。
  5. **正文 markdown**：14px / 行高 1.75 / 字距 0.01em；标题 / 列表 / 引用 / 行内代码按 ZCode 档位；外链新标签打开、相对链接 `preventDefault` 不导航；GFM 任务列表只读主题化。
  6. **结构拆分**：CSS 拆 14 个分区文件（顺序 = 原单文件顺序，入口 `tokens.css` 只做 `@import`，包出口与宿主 import 不变；copy 脚本复制 styles/）；组件拆 `parts/conversation/` / `parts/tool-cards/` / `parts/settings/` / `parts/session-list/`，旧路径 re-export 薄壳；中间区布局样式出组件、走 CSS 类。
  7. **不碰**：协议 / 行投影 / 存储 / 槽位语义；`tool.call.view.*` / `approval.view.*` 顶替与卸载回落不变（ToolRow 形状不变）；不引入 Tailwind；不抄参考代码。
- **理由**：折叠解决「每轮回放满屏过程」的组织问题（ZCode 同形）；思考默认收起避免流式思考挤压工具与正文；工具行去底色、结果才用卡片，是把「AI 味」的堆装饰压回层级系统；读 / 搜结果默认不进对话流、按需弹窗，保持长会话干净；结构拆分先零变化再改视觉，出问题能分清是搬家还是改样式。
- **非目标（挂账）**：右栏文件预览（需新增文件读取端点与安全工作区边界；本轮弹窗用已捕获 tool output）；侧栏 / 输入区 / 设置页视觉重做（只拆文件）；工具级 stopped / denied 协议字段（只做渲染层映射）；Tailwind 迁移。
- **备注**：落点 = interfaces.md web 段（输出组织契约 / CSS 与组件组织 / renderMarkdown 注释）；测试 = web-ui 112 例 + web 66 例（含链接 / 任务列表新例）+ e2e 27 例；真 key 活体 = Agnes 3.0 Flash 完整链（思考 → bash → 审批 → read → 最终回答 → 文件弹窗），明暗双主题截图存 `artifacts/r177/`。

## D-069 中间对话区按参照实现修正（R178）

- **状态**：已定 · 2026-11-22 · 用户实拍复核批（「不是照抄吧」「AI 回复这里没破坏吧」两问后开工）；✓ 同日落码
- **背景**：用户指出 R177 仍不对：①usage / 思考档徽章（「最高 36000↑ 6917↓」）不该上对话区；②工具调用 / 工具输出直接露对象花括号；③read 行还要点击展开才见文件名、文件名不是主信息位；并明确「不仅仅是这些问题」。逐行对照参照实现后确认偏差是整条链：过程分组阈值（参照按「思考 + 工具」项数、我们只按工具数）、未知工具 / MCP 的分组边界、审批 settled 痕迹行、轮头形状与时长格式、工具行图标 / 类别词 / 主次信息 / 成功状态词 / 单次耗时、read/search 静态语义、MCP 与兜底参数形状、正文排版档位、运行中轮头与加载行。根因：按自己的计划与记忆落码，并把自造形状写进单测 / e2e 锁死（「全绿」只证明自洽）。
- **决定**：
  1. **工具行**：工具身份图标（read/search 放大镜、bash/powershell 终端、edit/write 铅笔、MCP 插头、兜底扳手，16px 弱色）+ 类别词（正在读取 / 已读取、正在搜索 / 已搜索、正在执行 / 已执行、正在编辑 / 已编辑、正在写入 / 已更新、MCP）+ 主信息 + diff 计数 + **仅失败时**的状态词（虚线下划线 + 原因 title）。成功行不显示状态词 / 单次耗时；错误不自动展开；展开状态按 `sessionId:callId` 记忆。
  2. **read / search / glob 是静态行**：`canToggle=false`，不渲染按钮语义 / 箭头；read 主信息 = 文件图标 + 文件名（点击弹窗看账本已捕获内容），不显示行号范围 / 耗时；search / glob 只有一句「查找 <query>」（或「列出 <path>」），不展开结果列表 / 文件 chip。
  3. **参数与结果**：兜底卡扁平参数 = 两列键值表（不露花括号），嵌套对象才用 JSON 代码块；MCP 结果优先（短结果小卡 / 长结果代码块 288px），参数收进二级「调用详情」；execute 命令 3lh 可展开到 10lh、输出 5lh；diff 上限 240px。
  4. **过程分组**：连续「思考 + 有类别的工具」**项数 ≥2** 折叠（思考也算一项）；未知工具 / MCP 是边界不分组；组头统计「已查阅 N 项，已执行 N 命令，已修改 N 文件」（运行中未完成措辞；中文逗号；change 按去重文件数，路径未知单列）；运行中组头显示当前活动项摘要；组内左导线 + 16lh 上限。
  5. **轮级**：完成轮过程收进「已工作 3 分 44 秒」（无「用时」、无工具计数；底边细分隔线；箭头常显）；运行中不显示轮级折叠头（过程直接展开，末尾「工作中 + 时长」加载行）；中断显示「已停止」；无时长用「已处理」；异常轮默认展开；最终回答自带 reasoning 收进折叠体。
  6. **不上屏**：usage / 思考档行徽章、assistant 下「已中断」胶囊、settled 审批痕迹行。pending 审批仍在输入区 dock；settled 数据仍留在 store（自定义 conversation 区域可消费）。
  7. **正文排版**：14px / 1.75 / 0.025em；strong 500；ul 各级 disc、ol inside、li 内 p margin 0；行内 code 12px 无边框；标题 mt 24 / mb 16；引用 pl 12；链接蓝色点线；外链新标签、相对链接不导航。
  8. **结构**：`styles/conversation/` 下按功能拆 motion / markdown / actions / rows / turn 五个文件（入口 `tokens.css` @import；copy 脚本递归复制）；工具卡内部不再全量内联样式。
  9. **插件缝不破坏**：`conversation` 区域槽、`tool.call.view.<工具名>` / `tool.call.view.mcp`、`approval.view.<工具名>`、`ToolCallView` / `ApprovalCardView` props、公共出口、替换优先级与卸载回落全部不变；行模型 / 协议 / 存储不动。
- **理由**：参照实现的可观察行为是唯一验收标尺；R177 的偏差来自「计划写对、落码走样、测试锁错」，不是审美分歧。审批痕迹与 usage 徽章是自造信息，用户读不懂也不需要；read/search 静态行和过程项计数是组织问题的根。
- **非目标（挂账）**：右栏文件预览；侧栏 / 输入区 / 设置页视觉重做；工具级 stopped / denied 协议字段；diff 语法高亮（本轮只对齐高度 / 行号 / 卡片语言）；逐条动画时长（300ms 收起动画暂挂）。
- **备注**：落点 = interfaces.md web 段输出组织契约（R178）+ CSS 组织；测试 = web-ui 116 例（含 conversation 区域槽顶替）+ e2e 27 过 / 1 skip（usage 不上屏 / read 文件链接 / 审批无痕迹 / 未知工具不分组 / 截断注记进结果区 / 四缝顶替断言保留）；真 key 活体 = Agnes 3.0 Flash（思考 → bash → 审批 → read → 最终回答），明暗双主题 + 运行中截图存 `artifacts/r178/`；`artifacts/r178/` 不入库。
- **后续修订（留痕）**：**2026-12-21 goal 批（c26e980）**类别表登记 goal、组头加「目标操作」段、goal 三工具中文卡——当时未回写本条与 interfaces.md 契约段（欠账随下批补）；**2026-12-24 工具行对照 ZCode 三批（a54963a / d576f23 / 734565e；基准改判 ZCode——自家旧拍板不构成不遵的理由）**翻案四处：①决定 4「未知工具 / MCP 是边界不分组」→ 类别表登记 skill / plugin_manager / mcp__ 前缀，仅未登记的第三方工具仍留边界散行；②组头统计加 goal / skill / plugin 三段；③帽值归一——组内 16lh/120px 与 MCP 288px 等全站统一 240px（ZCode max-h-60 口径）；④决定 5「最终回答自带 reasoning 收进折叠体」与 R228/R230 思考归属 → **首条思考可见制**（每轮只显第一条、其余零 DOM，过滤在分组前不破组）+ 思考块与正文块拆兄弟（思考恒独立行、思考→文字恒 20px）。另带三件新形状：todo_write 行整行不进折叠流（清单归输入区 TodoDock 承载）、veto 熔断行归工作段（原落散行把整轮判成不可折叠——168 行大轮折叠从不生效的真因二）、行头 tooltip 去 callId；思考触发条去「持续了几秒」假时长（无真时长只写「思考」）。interfaces.md 输出组织契约段同批回写，此后以该段为准。

## D-070 R178 审查修正（R179）

- **状态**：已定 · 2026-11-22 · R178 落码后的只读审查批（用户问「需要进行审查吗？」→ 拍板「好」；修哪些由我定 → 拍板「好」）；✓ 同日落码
- **背景**：R178 自测全绿后做独立审查（插件缝 / 文档对码 / 行为边界 / 交互 / 样式漏网 / 死代码 / 测试质量 / 真用户路径八面）。**无 P1**：四缝、公共出口、协议与 R178 契约主体均完好。P2 五项：①展开组的子行仍带工具图标、思考块自带导线与组导线叠成双层；②组头展开后仍显示活动项预览（参照展开显示统计）；③修改组收起态丢了文件名这层信息；④代码块头「换行/复制」仍吃全局按钮基线（与上批 file-link 同类）；⑤「思考也算一项」的核心规则没有单测锁住（上轮假绿的根）。
- **决定**：
  1. **组内收口**：组体隐藏子行前置工具图标；思考块在组内剥掉自身左导线/缩进——组导线唯一（参照组体同法）。
  2. **组头**：展开态显示统计（`open || 无活动项 ? 统计 : 预览`）；`aria-label` 恒为统计串。
  3. **修改组收起态文件名**：`WorkStats.files` 带去重路径（首现序）；收起时单文件显「已修改 + 文件名」、多文件显统计 + 文件名，展开回统计；本轮不可点（查看器沿 D-069 挂账）。
  4. **代码块头按钮**：常态/hover/aria-pressed 加 `.henira-app` 前缀，压过 06-controls 的全局按钮基线。
  5. **测试**：新增 `buildProcessItems` / `buildTurnLayout` 单测 7 例（思考+单工具折组、交错同组、未知/MCP 断组、修改去重与路径未知、空步剔除与中断断组、完成轮折叠、运行中不折）；组件补修改组文件名 1 例。
  6. **箭头**：行/组/思考箭头 12→16px；展开态只旋转，显隐仍归 hover/focus（对齐参照；常显提示退场）。
  7. **文案与 API**：调用参数 / 查看调用详情 / 暂无结果 / 等待结果 / 无参数（对齐参照词表）；`ToolRow.secondary` 的 title 只对字符串生成；删未用的 `useId` 与死词条 `turn.durationPrefix`。
  8. **卫生**：4 条 CSS 降序警告清零；copy 脚本先清 `dist/styles`；`.henira-file-link` 两段声明合一。
- **理由**：审查抓到的都是「自测覆盖不到的形状层偏差」；尤其组体图标/导线与组头文案会直接决定展开后的观感，而核心分组规则无单测意味着下一次改动仍可能悄悄回退。
- **非目标（挂账）**：edit 的 old==new 回落通用卡（无变化时该显示什么待拍板）；折叠/组开合态跨虚拟窗口持久（参照实现同为本地 state）；右栏文件预览与修改组文件名可点（沿 D-069 挂账）。
- **备注**：测试 = web-ui 124 例（+8：分组纯函数 7 + 修改组文件名 1；全仓 621 过 / 1 skip，e2e 27 过 / 1 skip）；七门禁 + build + bundle 全绿；真 key 活体 = Agnes 3.0 Flash（思考 → write a/b → edit a → 最终回答含 ts 代码块），浏览器实测：组体图标 `display:none`、思考体 border/margin/padding 归零、组头收起「已修改 2 文件 a.txt，b.txt」/展开回统计、代码块头按钮 border 0 + 透明底；明暗双主题截图存 `artifacts/r179/`（不入库）。

## D-071 审批卡与排队卡按参照重排（R180）

- **状态**：已定 · 2026-11-22 · 用户实拍点名「审批卡的卡片太丑 / 排队卡也看下参照」；✓ 同日落码
- **背景**：两张卡都把「信息卡」做成了「警报块」。审批卡 = 黄底 + 左警示边 + 状态/工具名徽章 + 三枚胶囊按钮 + 裸排 diff；参照实现 = 中性弹层卡（border + radius-2xl + popover 底）、「权限请求」标题、工具块预览、**编号选项行（主文案 + 说明）**、底部键盘提示。排队卡 = 标题行「排队消息 + 计数」+ 12px 弱文字行 + 三枚方块图标；参照实现 = 贴在输入卡上沿的静音列表（无标题/计数头）、14px 主文字、行内动作、暂停提示条。
- **决定**：
  1. **审批卡 chrome**：中性弹层卡（`--henira-panel` + border + radius-xl + 轻阴影），去黄底/左警示边/状态徽章/mono 工具名；标题「权限请求」弱色；队列数 >1 时弱色尾注；`role=dialog` 与 `ApprovalCardShell` 出口不变。
  2. **预览块**：工具行 chrome（图标 + 「等待审批」+ 工具身份）+ 内容卡（edit/write = 文件行 + ±N + diff；bash = `$ 命令`；read/glob/grep = 路径；兜底 = JSON），不再裸排。
  3. **选项行**：编号 + 主文案 + 说明三段（允许/仅这一次、本会话允许/本会话内不再询问、拒绝/这次先拒绝），首行默认底、hover 提亮；**点击即决定保留**；Enter=允许一次 / Esc=拒绝保留；底部弱色键盘提示。**修活体抓到的真 bug：window 键监听加可编辑控件守卫**——焦点在输入框时打字 Enter 不再误放行审批。
  4. **排队卡**：去标题/计数头（`ul` 的 aria-label 保留给读屏与测试），14px 主文字行、`--henira-card-bg` 底 + radius-xl、steer 徽章、行动作 hover/focus 浮现（沿用 R171 裁定，不做常驻方块阵）；暂停态 = 中性提示条 + 继续发送（前缀压全局按钮基线）。
  5. **不动**：`approval.view.<工具名>` / `composer.queue.*` 词表、审批乐观摘卡/回滚、Enter/Esc 语义、队列 promote/remove/resume 端点与 UI 数据源。
- **理由**：审批与排队是输入区的延伸，不是系统警报；层级应靠字重与留白，而不是底色与徽章。参照的可观察结构（中性卡 + 编号选项 + 静音列表）直接解决「丑」的根因，同时保留本仓一键应答与动作浮现两个既有裁定。
- **非目标（挂账）**：审批卡底部独立「确认」按钮（参照模型 = 选中 + 确认；本仓保留点击即决定，避免多一步）；排队行拖拽排序 / 编辑冻结锁（既有挂账）；审批选项的前缀规则 scope 展示（bash 前缀级规则挂账）。
- **备注**：落点 = interfaces.md web 段（审批/排队卡条）；测试 = web-ui 125 例（+1 键盘守卫；全仓 622 过 / 1 skip，e2e 27 过 / 1 skip）；七门禁 + build + bundle 全绿；活体 = Agnes 3.0 Flash（bash sleep 审批 → 允许 → 忙时入队），明暗双主题截图存 `artifacts/r180/`（不入库）；活体顺带抓修：审批卡 window 键监听会在输入框打字时误放行（已加可编辑控件守卫）。**现状注（R205）**：决定 3 的「点击即决定保留 / Enter=允许一次」与非目标的「底部独立确认按钮挂账」已被 **D-088** 反转（选中 + 常驻确认钮）；Esc=拒绝、乐观摘卡/回滚、词表与出口均不变。

## D-072 输入座位与 chain 槽（R182）

- **状态**：已定 · 2026-11-22 · 用户拍板「样式看 ZCode，机制看 dsh」；✓ 同日落码
- **背景**：输入框视觉与拆件两件事一起暴露。视觉上我们的卡是灰底 + 16% 重边 + 无影、编辑区 30px、工具排 12px 小字、占位塞键盘教学；参照实现的输入卡是白底 + 10% 细边 + 两层轻影、编辑区最小 40px / 最大 160px、工具排 28px / 14px、占位随状态变。机制上用户追问「模型选择、思考等级、上下文、加号菜单、权限、输入框自身是不是每一个都是插件」——取证结论：dsh 不是「每个零件都是插件」，是**骨架 + 座位**：编辑器 / 加号钮 / 发送停止 / 上下文表留在骨架；模型（含思考档同包）、权限、计划、附件、命令浮层、队列条目各占座位；`conversation.composer` 是 chain 槽，审批/提问/只读子会话按 select 整块替换输入栏（fallback 保持挂载、display:none）。ZCode 没有 chain，只有「隐藏 composer + 交互弹层」的条件分支；它只提供可观测行为与视觉，不提供机制。
- **决定**：
  1. **chain 作为槽库一等 kind**（dsh `SlotKind` 行为层）：条目 = `id + priority + select(owner) + Component`；`priority` 升序、first non-null wins；消费件负责 `fallback` 挂载与 `overlay`（当选时 fallback `display:none` 但保持挂载，草稿/DOM 态不丢）。宿主 API 增加 `registerChainSlot(name, entry, { priority? })` / `replaceChainSlot(name, id, entry)`；官方条目同走公共注册路径，第三方可顶替、卸载按登记回落（D-022 同款冲突判据）。**不搞 composer 私有版、不留「以后再提升」**。
  2. **输入座位拆分**：`composer` = 输入座位（官方件 ComposerDock，chain 接管路由）；新增 `composer.bar` = 常驻输入栏（single，chain fallback，官方默认件 Composer）；新增 `composer.takeover` = 接管 chain（官方默认条目 = 审批）。待审批时输入栏隐藏但挂载，审批卡占同一座位；焦点移入接管容器，决定后回输入栏（用户没把焦点移走时才回焦）。词表 11 → 13。
  3. **视觉（ZCode 行为层）**：输入卡 = `--henira-card-bg` 白底 + `--henira-border`(10%) 细边 + `--henira-radius-xl` + 两层轻影（`--henira-shadow-composer`）；hover / focus-within 只把边框加深到 `--henira-border-strong`(16%)，不再黑边聚焦。编辑区 = 最小 40px / 最大 160px / 行高 20px / 占位 `--henira-text-subtlest`。工具排 = 28px 高、14px 字、hover 浅底不描边；发送/停止 = 28px 圆钮。占位三态：空会话「向 Henira 提问」/ 有历史「提出后续修改要求」/ 忙「继续输入以排队后续修改」；键盘教学与忙态常驻提示退场（发送钮 tooltip 承担修饰键提示）。排队卡 = 上圆角 + 负底边距 + 半透明底 + 毛玻璃，塞到不透明输入卡后面。
  4. **不动**：协议 / 行投影 / 存储 / `approval.view.*` / `composer.queue.*` / 发送停止语义 / 乐观摘卡与回滚 / Enter=允许、Esc=拒绝。
- **理由**：dsh 用一个消费者也把 chain 做成通用机制；我们已有审批这个真实消费者，先把机制做对，提问（R184）到来时只加一条 entry，宿主不用再动。视觉照 ZCode 是因为它是用户点名的观感基准；机制照 dsh 是因为「一切皆插件」的装配基准。两件事同批做，避免同一 dock 被改两遍。
- **非目标（后续批）**：`composer.dock` / `composer.model` / `composer.left` / `composer.right` 四个座位与 composer API 归 R183；向用户提问（第二条 chain entry）归 R184；Esc=停止单独拍；上下文 / 加号 / 发送不做座位（骨架，dsh 同款）。排队面板仍在输入栏内，待审批时随输入栏一起隐藏——R183 `composer.dock` 时移出。
- **备注**：落点 = plugins.md §4/§7.2 + interfaces.md 槽词表/视觉基线；测试 = chain 登记簿 5 例 + ComposerDock 接管/隐藏/焦点 + 占位三态 + 通用 chain 件；e2e 定位器从占位文案改 `data-testid="composer-input"`（占位变三态后文案不再稳定）。
- **现状注（D-088/D-089，2026-11-25）**：决定 4「不动」里的「Enter=允许、Esc=拒绝」已被选中 + 确认模型取代——Enter = 确认当前选中行（默认第 1 行即允许一次），Esc = 拒绝；Tab 围栏见 D-089。

## D-073 输入座位四席与 Composer API（R183）

- **状态**：已定 · 2026-11-22 · 用户拍板批 R183（「加 composer.dock / composer.model / composer.left / composer.right 四个座位 + composer API，配自己的测试矩阵」）；✓ 同日落码
- **背景**：R182 只拆出 `composer` / `composer.bar` / `composer.takeover`，模型与思考、排队、工具排左右仍长在 Composer 私有 state：第三方无法在工具排加按钮、无法替换模型控件、`composer.dock` 不存在；排队面板住在 bar 内，审批接管时随 bar 一起 `display:none`（用户点名的遗留）。dsh 的座位取证：`input.left` / `input.right` 是官方空的 list（工具排左、发送钮前），`input.model` 是 single（模型 + 思考同一包），dock 条目在卡外、chain 之外；`composer.bar` 也是 single。
- **决定**：
  1. **四席入词表**（13 → 17）：`composer.model`（single，官方默认件 ModelSeat = 模型选择器 + 思考档）· `composer.left`（list，工具排左追加位，官方空）· `composer.right`（list，工具排右追加位，官方空）· `composer.dock`（list，输入卡外通栏条目，官方默认件 QueueDock = 排队面板）。dsh 的 `input.dock`（卡上）/`composer.dock`（卡下）两缝在本轮合并为一个 `composer.dock`（卡上，装第一个真实消费者排队面板）；卡下缝等第二个消费者再拆。
  2. **single 槽语义落码**（dsh `SlotKind.single` 行为层）：登记簿增 `isSingleSlot` 判定；命中槽的 `registerSlot` 与 `replaceSlot` 同走认领/回落（同一时刻一位占用、卸载回落前件、第二家第三方报冲突）。当前 single 集 = `composer.bar` / `composer.model`；其余 list 追加不变。
  3. **Composer API**：`WebPartContext.composer`（`ComposerApi`），ComposerDock 以 `{...ctx, composer}` 注入全部 `composer.*` 件。面 = 草稿（`draft/setDraft`，会话级 uiState 双写）· 焦点（`focus/registerInput`，bar 登记 textarea）· 按次模型绑定（`model/setModel/effort/setEffort/catalog/settingsReady`）· 发送（`submit/stop`）· 审批面（`pendingApproval/approvalQueueTotal/onApprovalDecided/onApprovalFailed`）。状态唯一真源上移为 `useComposerRuntime`（ComposerDock 内），`Composer` 退成纯 bar 视图（单独渲染 fail-loud）；`ModelSeat` 承接档位派生与切模型 clamp。
  4. **排队面板移出 bar**：官方 QueueDock 注册进 `composer.dock`，由 ComposerDock 在 bar 外渲染；接管时 bar 隐藏而 dock 仍可见。接管容器补 `position:relative/z-index:1`，排队卡继续从卡后沿长出。
  5. **不动**：协议 / 行投影 / 存储 / `approval.view.*` / `composer.queue.*` / 发送停止语义 / 审批乐观摘卡与回滚 / 视觉基线（只新增座位容器与层叠）。
- **理由**：座位是「一切皆插件」在输入区的最后一段硬编码；模型席按 dsh single 语义落码后，第三方顶替是显式路径（`replaceSlot`）而非追加出两个控件。API 上移是因为 dock 与座位件必须共享草稿/焦点/绑定——状态若继续住在 bar，`composer.dock` 只能靠私有桥接，等于留下第二个真源。
- **非目标（挂账）**：attachments / permission / plan / activity / overlay 座位（功能落地时再加）；`ask_user` 与第二条 chain entry 归 R184；Esc=停止单独拍；审批卡宽度（仍 = 输入座位全宽）。
- **备注**：落点 = plugins.md §4/§7.2 + interfaces.md 槽词表/ComposerApi；测试 = 登记簿 single 3 例 + 四席/API 3 例 + 既有 Composer 测试整座迁移；e2e 定位器不变（`data-testid="composer-input"`）。

## D-074 ask_user：执行中向用户提问（专用工具 + 提问交互种类）

- **状态**：已定 · 2026-11-23 · R184 落码批；修订 D-041 批次表（官方件 22→23、首发批 11→12，二批三批名单与时点不变）
- **背景**：交互族只有「执行前审批」与「发送前排队」，模型执行中无法向用户要信息——只能猜或中断回合。协议早已留位（interaction 槽注释「question 类随首个消费者扩展」）、chain 槽给提问预留 priority 0–9。取证两路（2026-11-23）：dsh 有专用工具 `ask_user_question` + 独立 `UserQuestionService`，**明确不与审批合并**（notes：复用权限通道会把两种产品概念压扁），答复即工具结果、阻塞等待无超时、重启不重问；ZCode 则把提问做成审批通道的 `requiresUserInteraction` + modify 折回，但卡片语义成熟（无预选 / 自动自定义项 / 逐题分页 / Esc 回退取消 / IME 守卫 / 痕迹行留问答对、不伪造 user 消息）。
- **决定**：
  1. **机制照 dsh**：新增官方引擎插件 `plugin-ask-user`（`ask_user` 工具），普通工具调用 await 答复，**答复即工具结果**；不借用审批通道、不折回 modifiedInput。工具 `isConcurrencySafe: true`（无副作用，且必须绕过审批默认链——否则提问前先弹审批）。
  2. **交互种类扩协议**：`InteractionRequest` / `InteractionAnswer` 判别联合扩 `kind:"question"`（答案数组 + `cancelled:true` 两变体）；一个服务承载两类，settle 种类必须匹配（防跨通道误收）。
  3. **审计对 + 行投影**：`question/asked` + `question/settled{outcome: answered|cancelled|invalidated, answers?}`；`QuestionRow`（rowId `q:<requestId>`，题面自足）进 Row 词表；收口 REST `POST /api/sessions/:id/questions/:requestId`（answers 或 cancelled；400/404/幂等语义同审批）；SDK `settleQuestion` 双形态。
  4. **UI 照 ZCode**：`composer.takeover` 第二条官方条目 `question`（**priority 5 压过审批 10**——dsh 客户端 precedence 1>0 行为层；两条都挂起时先显示提问）；提问卡无预选、选项按钮 + ARIA、自定义输入恒在末位（模型不得自带 Other）、逐题分页、Space 多选、Enter 推进 / 末题提交、Ctrl/Cmd+Enter 随时提交、Esc 首题取消整个请求 / 后题回退、IME 组合不提交、空选 = 跳过；乐观摘卡 / 失败回滚 / 404 视为已解决（同审批）。痕迹行 = `tool.call.view.ask_user` 官方卡（挂起「提问中」/完成逐题问答/取消「已取消」），question 行不进正文流（同 approval）。**R192 修订（2026-11-23）**：单选 = 唯一答案——选选项清空自定义、输入自定义清空选项、点选即推进（与 Enter 同路径）；多选允许选项 + 自定义并存；多题导航常驻卡头右端（← 页码 →，到端禁用），footer 只留取消 + 继续/提交；自定义输入 ↑↓ 回选项、单选聚焦未选时按继续自动补选并写回草稿。〔2026-11-24 拍板（D-085）：照 dsh **不校验**——工具描述保持指令性，官方提问卡的定制输入行无标签，模型自带的 Other 只是一个普通选项，不存在同名冲突；`parseQuestions` 不加拒绝规则〕
  5. **取消与重启**：用户取消 / 回合 abort / 交互服务缺席 → 工具 Error 结果、**回合继续**（模型自行判断或重问）；**不做墙钟自动收口**（dsh 阻塞模式没有；此前口头提过的 5 分钟自动收口是 ZCode 专属，不采用）；重启 = 既有 repair 补 `question/settled{invalidated}` + `turn/end{interrupted}`，不重问、不自动答。
  6. **编排落点**：`plugin-ask-user` 进 defaultPreset（可停用、不可卸载）；ComposerApi 扩 `pendingQuestion/questionQueueTotal/onQuestionDecided/onQuestionFailed`；submit 让位判据 = 未答审批 **或** 未答提问（answered 过滤后；乐观已答不拦）。
- **理由**：提问是澄清表单、审批是闭合裁决——合并会让「提问」变成「先审批再提问」，且答案形状被迫压进 Decision 词表；dsh 的不合并是结构上更干净的一条。UI 取 ZCode 是因为它的卡片交互语义已被真实用户使用打磨（预选歧义、IME 误提交、Esc 误取消都是踩过的坑）。提问卡第三方可整只换（chain 条目 `replaceChainSlot("composer.takeover")` 同 id；痕迹卡走 keyed 缝），「一切皆插件」不破。
- **非目标**：MCP elicitation / prompts（50-open 仍挂）；plan-review 式提问；超时自动收口；伪造 user 消息；Esc=停止混合语义（单独拍）。
- **备注**：落点 = protocol interaction/server-events/projection + plugins/session validators/store repair + plugins/ask-user + server interaction-service/app + sdk facade/client/runtime + plugins/web-ui（composer-dock/question-card/tool-cards/locale/css/module）+ 文档五处；测试 = 协议联合/投影/修复、工具三路取消、server REST 全链、SDK 双形态、web-ui 10 例（R185 审查补焦点两例）、e2e 答题+取消（键盘链）、真 key 活体双主题。
- **后续修订**：**R223（2026-11-29）**：痕迹行默认开合改**折叠**（删 `initialOpen={!running}`）——答复后不再自动展开，与其余工具行（`ToolRow` 的 `initialOpen ?? false`）同一默认；点行仍展开逐题问答对，折叠态保留「已提问 · N 个问题」摘要。依据：全站工具行/思考块/组头均默认折叠，提问卡是唯一例外；[dsh] `QuestionToolRow` 的 `useDisclosure` 亦为 initially collapsed。测试改为先点行再断言问答对。

## D-075 界面收口：预览打开方式按内容类型可设 + 会话标题 + 全界面去模板味（R188）

- **状态**：已定 · 2026-11-23 · 用户批「好」并批注「弹窗、右侧显示都要，在设置里能设置，图片/文件等等需要看的都能各自设置弹窗还是右侧」；✓ 同日落码
- **背景**：R177–R184 只把中间对话区与输入区两张卡按参照重做过；左栏、右栏、设置三页、插件页、模型管理仍是早期形状。全界面审计（明暗截图 + 参照物对表）抓到五类问题：①左栏会话行显示 cwd 末段、同组全部同名；`SessionSummary.title` 协议有字段但服务端从不填；中列 header 恒「新对话」。②新会话整屏空白、右栏文案是开发者话术、模型页无加载态。③设置页一页一个下拉装在 1060×780 弹窗里；模型列表扁平无厂商标识、meta 用「·」串；插件页 id 写两遍、「官方」胶囊逐行重复、原生 checkbox 与自制 switch 两套开关。④点串 meta、通栏实心「＋新会话」、失败状态随文本漂移等模板痕迹。⑤对话区「已执行/思考」交替成墙——`groupable`/`isEmptyStep` 用 `text !== ""` 判空，模型回的 `"\n\n"` 被当正文边界，思考永远进不了组（`findFinalIndex` 却用 `.trim()`，两处不一致）。
- **决定**：
  1. **预览打开方式**：`settings.ui.preview = { file?: "panel"|"modal", image?: "panel"|"modal" }`（缺省 file=panel、image=modal）；弹窗与右栏 tab 两种表面都实现，按内容类型各自可设，设置 → 外观页两行分段控件；写入深合并（只改 image 不丢 file），REST/服务端/SDK/Web UI 类型同形。
  2. **预览内容不塞 ui-state**：文件 tab 只存 `{path, rowId}`，正文由该 tool 行 input/output 现场解析（read=output、write=input.content、edit=old/new 现算 diff；行已翻出窗口 → 「重新打开文件」提示）；图片存 `{src, alt}`——URL src 是引用可持久化，data: 内联图只活在本页内存（宿主落盘前剔除，R189 审查修：64KB 闸会连草稿一起拒）。同文件/同图复用 tab（file 按 rowId、image 按 src 指纹）。
  3. **统一入口**：`WebPartContext.preview`（`PreviewApi`）——`open(target)` 按设置路由、`setMode(kind, mode)` 内存即时 + 落盘、`modal`/`close` 供框架件渲染弹窗；官方件与第三方件同一入口；旧宿主缺 `preview` 时官方件保留本地弹窗回退、设置页隐藏预览行。〔2026-11-24 R202 补齐（D-085）：write/edit 的文件 chip 在无 `preview` 时同开本地弹窗——write 显示新内容、edit 显示 old/new diff 体〕
  4. **会话标题单一真源**：新增 `formatSessionTitle`/`deriveSessionTitle`（protocol；首条非 breaker 用户消息、空白归一、40 码点截断加省略号）；服务端列表有界读账本头部（64KB，成功缓存）、快照从投影行派生、SDK 从内存投影派生；`SessionSnapshot.title?` 随快照下发，web store 透传，左栏行与中列 header 同源。`meta.json` 仍只作预留（当前不落）。〔2026-11-24 R202 补齐（D-085）：磁盘会话 GET snapshot、SDK runtime `snapshot()` 与快照帧、web store `applySnapshot` 全部从投影行派生/兜底，三路同源成立〕
  5. **界面收口清单**：左栏「＋新会话」改安静行、会话行显示 title + 相对时间、去 idle 灰点、组计数去描边胶囊；中列 header = 目录弱前缀（Folder 图标）+ 标题强，去「·」；空会话草稿态 = 按时段问候 + 品牌水印 + 一句真实能力提示；设置「外观」= 页标题/说明/行卡（主题 + 文件/图片预览分段）、语言页同版式；模型管理加厂商标记、meta 去点串（窗口/视觉标签/思考图标带间距）、断开 hover 浮现、加载/错误态、选择页页头/分区计数；插件页按内置/可管理分段、去重复 id 与「官方」胶囊、统一 switch、卸载 hover；工具行失败状态固定贴右、开合 300ms（reduced-motion 直卸）、edit old===new 显示「无变更」行；diff 按扩展名 shiki 高亮（宿主 `tokenizeCode`，异步、120k 上限、失败降纯文本）。
  6. **CSS / 组件拆分**：`styles/` 二次拆 `composer/`、`controls/`、`sidebar/`、`dialogs/`、`layout/`、`settings/`（级联位置不变）；`settings/models.tsx` 按四视图拆 `models/`（index/list/picker/connect/custom/shared），旧路径 re-export 薄壳。
- **理由**：预览是「看内容」的通用动作，不该由每种内容各自拍开法；设置驱动 + 两表面同 resolver 是唯一不会分叉的形状。左栏同名与 header 恒「新对话」是内容不真，不是审美；不补标题，任何 CSS 都救不回来。对话区那堵墙的根因是判空写法不一致——按 trim 统一是最小且可测的修法。
- **非目标（挂账）**：会话标题重命名（`meta.json` 预留）；PDF/docx/表格等更多预览类型（`ui.preview` 是 map，加 key 即可）；~~`sidebar.right.preview.<扩展名>` 插件预览缝仍未落码~~（**R190 / D-076 已补**）；模型管理重做成参照的左侧厂商导航 + 右侧详情（本批只做行内身份/层级/状态）。
- **备注**：测试 = protocol 标题/预览模式、web-ui 外观页分段/折叠体/分组 trim/编辑无变更/插件分段 switch、web host tokenizeCode/图片点击、server 设置深合并；e2e fs 预览改右侧 tab 断言；隔离 serve（HENIRA_HOME 临时 + --mock）实锤 title 列表/快照/header 三处同源、preview 持久化与非法值 400；真 key 活体与截图随收口批。

## D-076 预览缝：通配官方兜底 + 工作区路径读取（R190）

- **状态**：已定 · 2026-11-23 · 用户批「好」（先看 dsh 再定：读取契约选路径基准、官方体通配显式占用、本批不做 PDF）；✓ 同日落码
- **背景**：D-057/D-062 把 `sidebar.right.preview.<扩展名>` 写进词表，D-075 承认 R188 内置预览 tab 不是该槽消费者、渲染挂点缺——写进没人读的抽屉。dsh 取证（只读参照）：预览按地址（session+path）认领 tab，正文走 workspace 文件服务（分页+版本），官方 body 与插件同一条 keyed 注册路径（builtin 优先本，后缀最长匹配、外部实现优先），内容不进布局/会话存档。
- **决定**：
  1. **读取契约 = 会话 + 路径**：`GET /api/sessions/:id/file?path=`（相对会话 cwd 或 cwd 内绝对路径）；cwd 围栏 + realpath 复核；文本 utf8（1 MiB 截断，truncated）、二进制 base64（超 1 MiB 400）；SDK `readWorkspaceFile` 双形态同语义。tab 仍存 `{path,rowId}`——rowId 只作溯源与行快照来源，读取权威是会话+路径（行翻页出窗后仍可重读；本地图片地址化的前置砖）。
  2. **官方兜底体显式占用通配键**：官方 `PreviewBody` 注册 `sidebar.right.preview.*`（webUiModule 与安全模式同一路径）；解析 = 文件名归一后最长后缀匹配（`tar.gz` > `gz`，复合后缀允许）→ `*` → 代码内最终兜底；图片无扩展名只落 `*`；精确键只对 preview-file。
  3. **预览键全族 single 占用**：`registerSlot`/`replaceSlot` 都走认领/卸载回落，一个后缀一位实现，第二家第三方冲突（消灭 keyed 追加 `[0]` 赢的静默歧义）；卸载/停用/安全模式回落 `*`；件渲染崩溃 SlotBoundary 隔离并回落官方体。**注册口归一（R191 自审补正）**：预览键先归一再进登记簿（后缀小写、去前导点、空后缀归并为 `*`）——占用判据与解析键空间一致，`MD`/`.md`/`..md` 等变体不再静默共存。
  4. **件形状 `PreviewView`**：`{ctx,target({kind,path?,rowId?,src?,alt?}),ext,row?,read()}`；`ext` = 归一化最后一段（小写、去点；无 = ""）；`read()` 读 `target.path`；官方内置体同走此形状（`defaultPreviewViews`）。
  5. **内置体行为**：行在窗 = R188 行快照语义（edit diff / write 内容 / read 输出）；行出窗 = `read()` 显示当前磁盘文本并标「当前磁盘内容」（截断另标）；二进制/失败回落 missing。
- **理由**：dsh 的地址即权限模型让预览不依赖行窗口；行锚定会把图片/附件/非工具行文件永远挡在通道外，且行翻页后无法重读。路径围栏与既有 `listDir` 同一信任级（回环 + token + cwd 围栏 + realpath），不引入新面。通配显式占用让官方新类型（PDF/docx）与第三方替换同一条注册路径，消灭 R188 的两条车道。
- **非目标**：分页读/文件版本号（dsh 有；v1 整文件 + 1 MiB 上限）；多候选「打开方式」选择器（v1 单占用）；`actions`/`unpreviewable` 子槽；PDF/docx/xlsx 官方件（PDF 留下一内容批）；工作区外文件读盘（仍走行快照）。
- **备注**：落点 = protocol workspace-file + plugin-session reader/header + server sessionCwd/file 端点 + sdk facade/client/runtime + web-ui types/preview-slot/preview/module/locale/css + web slot-vocabulary/host 安全模式 + e2e 插件接管→停用回落 + 文档六处；测试 = 协议嗅探、server 文本/二进制/截断/围栏/realpath/历史会话、sdk 双形态、web-ui 解析器/缝件/回落/崩溃、e2e 真浏览器。**R191 自审补正**：超限只读前缀（二进制嗅探后拒/文本 1 MiB 前缀）+ UTF-8 截断不切码点 + 预览键注册口归一 + 官方兜底件崩溃不自兜 + 读盘失败文案独立 + header.cwd 形状校验 + win32 围栏大小写不敏感 + host 接线/registry 归一/server 边界测试。

## D-077 卡死治理：慢不猜、死有超时、断有看门狗（R193）

- **状态**：已定 · 2026-11-23 · 用户拍「好」（先取证 ZCode / dsh 再定：两家都不做「慢」判据，只做 provider 空闲超时 + 链路活性）；✓ 同日落码
- **背景**：Agnes 2.5 Flash 实测两症状——①「响应停滞」出现一两秒又继续（块间空档被 3s 判据误报）；②一直卡住、刷新页面才恢复。现实现把三件事混在一个 3s 前端判据里：模型慢（正常）、provider 死（服务端无限等待，无超时）、链路死（客户端无字节看门狗、心跳被丢弃、消费循环异常被吞掉）。参照取证：ZCode = provider per-read 空闲 600s（+30s/重试）→ abort + 重试（可见输出前最多 11 次；有输出后丢弃半截换新 assistant，10 次/回合），UI 忙碌行只走秒、停滞事件显式不上 UI；dsh = per-`next()` 空闲 300s（SSE 注释也算活性）→ TIMEOUT → 重试 5 次 + 可见重试行；WS Ping 2s ×2 判死但客户端看不到、无「没帧」看门狗。两家都有「刷新才好」的终态路径——共同缺口正是本批要补的。
- **决定**：
  1. **慢不猜**：删除客户端 3s「响应停滞」判据、红色徽章与词条。忙碌行恒走秒、恒称「工作中」（R227 撤销了 R193 的 ≥60s 改中性措辞，见本条后续修订）。红色只留给事实性错误（错误行 / 中断）。
  2. **模型活性 = 引擎事实**：官方 `plugin-llm` 对 `fullStream` 的**每一次 part 等待**设空闲上限，默认 `DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS = 180_000`（`settings.json` `plugins."plugin-llm".options.streamIdleTimeoutMs` 覆盖；0/非数值回落默认，不表示关闭）。超时经 fused `AbortController` 掐底层请求并抛 `LlmError(LLM_STREAM_IDLE_TIMEOUT)`；loop 只透传 `name=LlmError` 的 `code` 进 `ErrorRow.code`（不混入 fs/系统 errno），web-ui 按 code 给可行动中文、英文原文折叠保留。**本批不做自动重试**——超时即收尾、可重发；重试策略（重试事件 / 重试行 / 半截丢弃重跑）另批。
  3. **链路活性 = 传输事实**：`createClient` 以「收到任意字节」为活性（心跳注释也算），默认 30s（2×服务端 15s 心跳）无字节即判半开 → abort 本次连接 + 既有退避重连（`linkIdleTimeoutMs` 可调；**建立连接阶段尚未收到响应头时同受此上限约束**——悬挂 fetch 不得无限等）；重连仍按 volatile 语义重拉全量快照。新增 `onLinkState(listener)`（仅 client 实现，变化才通知 `connected`/`reconnecting`）；宿主经 `ctx.linkState` 驱动「连接中断，重连中…」横幅（reconnecting 持续 5s 才露头，抗退避闪烁）。`stop()` 收口全部事件泵（修 `yield*` 在无帧时悬停、连接关不掉的缺口）。**重连补拉当前会话**（活体抓的缺口）：服务端重连只推「在册会话」快照帧，服务重启后当前会话可能不在册——宿主在 `reconnecting → connected` 边沿补一次 `GET snapshot` 并应用（服务端 repair 已收口开档回合），否则界面永久停在上次状态（busy 走秒不停）。
  4. **消费循环监督**：`consumeFrames` 异常不再静默吞掉——记录日志、500ms 后重建事件循环（只兜消费方自身抛错；事件流重连归 client）。
- **理由**：ZCode/dsh 都刻意不做「慢」的 UI 判据——慢不是异常；真正该有界的是 provider 静默与链路静默。3s 阈值是对远端模型的误判（Agnes 单段思考实测 83s）；把「慢/死/断」拆到三层后，每个现象只有一种解释、一个出口：慢 → 走秒；provider 死 → 180s 后错误行可重发；链路死 → 30s 内自动重连。心跳算字节使「半开连接」可检测（浏览器看不到 WS Ping，但 SSE 心跳是真实字节）。
- **非目标**：自动重试与重试行、半截回答丢弃重跑（ZCode stream recovery）、总回合时限、provider 故障转移、连接失败的长期状态面板（横幅只覆盖重连中）。停止按钮仍是人工出口。
- **备注**：落点 = protocol（错误码 + 默认值）、plugin-llm（idle-stream 看门狗 + service fused abort）、loop（错误码透传）、sdk facade/client（LinkState / onLinkState / linkIdleTimeoutMs / stop 收口 / 字节看门狗）、web host（消费监督 + ctx.linkState）、plugin-web-ui（删 stalled、60s 中性等待〔R227 已撤销〕、断链横幅、超时错误提示与词条）、e2e（静默 provider + settings 压到 1.5s → 错误行 + busy 归 false）。测试 = llm 看门狗假时钟、sdk 半开重连与链路状态、host 消费循环重启、web-ui 三态与横幅抗闪、e2e 真浏览器。活体验收 = Agnes 长思考不误杀 + 回合中杀 serve 自动重连（无需刷新）。**R193 审查补正**：①建连阶段（未收到响应头）同受 `linkIdleTimeoutMs` 上限约束，超时先 abort 本连接（原实现只包了响应头之后的 `reader.read()`——服务端假死时 fetch 可无限悬挂，正是本批要消灭的「只能刷新」形态）②断档回拉快照的 REST 等待同受此上限（它挂在事件泵关键路径上，悬挂 = 帧消费静默停摆）③本地帧队列溢出由「静默自然结束」改为显式抛错交消费方监督重建（原路径会被监督误判为主动收尾 → 静默冻死）④`streamIdleTimeoutMs` / `linkIdleTimeoutMs` 钳到 `setTimeout` 上限（超大值被运行时钳成 1ms，反而秒杀每条流）。

- **后续修订（R227，2026-11-30）**：撤销「≥60s 改中性措辞『仍在等待模型响应』」。运行中恒「工作中 X 分 X 秒」，秒数照走、不变色。依据最新 ZCode（`ChatLoading` 底部「工作中」+ 秒级计时；顶部完成头被 `!turnRunning` 闸门挡着）与 dsh（`RunningStatus` 底部「深度求索中，用时 X」）——两家都不会把进行中改写成“等待”；长搜索/长思考时模型仍在出字，原措辞与事实不符。落点：`index.tsx`（删 `waitingLong`，恒 `conversation.working`）、`zh.ts`（删 `conversation.waitingModel`）、`00-motion.css`（删 `.henira-waiting`）、`parts.test.tsx`（R227 用例）。

- **后续修订（R233，2026-12-01）**：四家停摆对照收口（ZCode/dsh/opencode/CC 源码取证三问：停摆判定 / 心跳消费 / 套接字收口）+ 默认看门狗 180s→300s。对照结论：①阈值光谱 = CC 90s（默认关，env 才开）/ Henira 180s / dsh 300s / ZCode 600s / opencode 900s（其注释引 DeepSeek 长推理 15min+ 无输出属正常）②「服务端 15s 心跳 + 客户端按字节判死重连」闭环五家只有 opencode 与我们同构（ZCode 协议链路无心跳、dsh 客户端看不见 WS ping、CC 仅旁路通道有）③模型 HTTP 出站五家都无 TCP keepalive/半开清理，悬挂全靠应用层超时收口——R193 五方向对照无缺项。拍板两笔：**维持不做自动重试**（未出字自动重试是四家唯一共同形态：ZCode ≤11 次/dsh 5 次+可见重试行/opencode ≤3 次仅未出字/CC ≤10 次整段重来；拒绝理由 = 罕见事件不值为它新增一类重试行与模糊错误语义，出过字后 opencode 与本实现同样直接报错）；**默认放宽 300s 对齐 dsh**（同族 provider 官方 harness 实践；误杀活思考流 = 丢整回合，代价不对称；Agnes 83s 实测余量 2×→3.6×）。落点：protocol 常量与注释、interfaces、llm README/service 注释；测试全引用常量零改。

## D-078 界面收口四件：思考跟底 / 设置铺满 / 左右栏开合（R194）

- **状态**：已定 · 2026-11-23 · 用户实拍四处后拍板「第一个做；第二个铺满，所有设置页统一；footer 显示什么你决定；第四个要加，收起后不要再出现右侧窄条」；✓ 同日落码
- **背景**：①工具输出阶段思考很长，流式中途点开思考——参照行为是展开即落在最新一行并继续跟；现版展开落在思考块顶部（内滚视口 240px 已存在，缺的只是展开/内容变化时的贴底与用户上滚让权）。②设置弹窗内容盒宽 1060（内容盒 + 24×2 内衬 = 外框 1108），右侧内容区约 915（活体实测），但四页统一 `max-width: 760px` 且左贴边，右侧固定空 ~155px，滚动条贴面板最右、与内容脱节；模型连接表单另限 560。③左栏底部只有左下角一个齿轮；顶部没有收起入口，左栏无隐藏能力。④右栏收起态渲染 36px 窄轨（只有 ＋），开态也没有收起钮；收起后整列仍占位。⑤无账号体系，参照实现的「头像 + 用户名」身份行没有对应数据源。
- **决定**：
  1. **思考展开跟底**：流式中展开思考时，展开体（max-h 240 内滚）直接滚到最新一行；后续内容变化继续贴底。用户上滚离开底部 >4px 即暂停跟随（阅读权优先），滚回底部恢复。已收尾的思考展开不抢滚动（从头看）。只改渲染层，不动协议/行模型。
  2. **设置四页统一铺满**：去掉页面级 760 与模型表单 560 的上限，页宽 = `.henira-settings-content` 内容宽（活体 915），滚动条贴内容边；外观/语言/模型管理/插件四页同一条宽度规则，插件页分隔线同列。
  3. **左栏**：底部 footer 改为左右两段——左 = 本地服务 + 链路状态点（connected 绿 / reconnecting 琥珀；tooltip 说明），右 = 设置齿轮。**不造头像身份行**（没有账号数据，不伪造）。品牌行右端加收起钮；收起 = 列宽收 0、**保持挂载**（不卸载——会话列表的滚动/折叠态不丢；联动拖宽把手退场；`overflow:hidden + opacity:0 + pointer-events:none`，不留窄轨），中列 header 最左侧出现展开钮恢复。收起是窗口布局偏好，**纯本地态**：不写 ui-state、不跨刷新（与「折叠组不入档」同裁）。
  4. **右栏**：tab 条右端加收起钮，回写 `rightPanel.open=false`；收起后整列不渲染，**36px 窄轨退场**（不占宽、不留竖条）。中列 header 右侧出现打开钮；重开时**必须带既有 `tabs/active` 总账**——会话 ui-state 是顶层浅合并，只发 `{open:true}` 会抹掉 tab。关闭末个 tab 仍按既有语义 `open:false` 收栏。
- **理由**：思考块的问题是「展开后看哪」的阅读权问题，不是高度问题（240 内滚两家同档）；设置空白是固定列 + 滚动容器铺满的布局错位，统一铺满比居中更贴近参照页的有效列宽（915 ≈ 896）；左栏 footer 没有身份数据时，展示本地服务/链路状态是唯一不撒谎的「身份」；右栏窄轨是旧入口设计的残留在新收起钮到位后失去意义——收起就该真的让出空间。
- **非目标**：左栏收起持久化（本地态；若以后要跨刷新，再进 ui-state）；账号/头像/会员行；右栏收起/展开动画；设置弹窗改全页；思考内滚的边缘渐隐（本批不做）。
- **备注**：左栏收起形态取参照两家的共同做法——**列宽/网格列收 0、组件保持挂载**（不是 `display:none`，更不是卸载）；右栏明确关闭时仍不渲染（预览体可从数据重建；若以后要保浏览器/插件实例状态再改常驻）。落点 = `plugins/web-ui/src/parts/conversation/reasoning.tsx`（body ref + 贴底/让权）、`parts/layout-frame.tsx`（左右栏开关 + footer 状态行 + 右栏整列条件渲染）、`parts/right-panel.tsx`（去窄轨 + 收起钮 + 空面板占位）、`parts/icons.tsx`（SidebarGlyph）、`styles/settings/50-page.css` / `40-forms.css`、`styles/sidebar/20-dirs.css`（footer 状态）、`styles/layout/10-right-panel.css`（删窄轨）、`locales/zh.ts`（收起/展开/打开/本地服务/已连接/重连中）；测试 = parts.test 思考跟底三例 + 右栏开合 + 左栏开合 + header 重开带总账、persist e2e 右栏流程重写、serve e2e 设置铺满宽度断言。参照行为只读、不抄代码（行为级重写）。

## D-079 回到底部收口：圆钮居中 + 内容高度变化重贴底（R195）

- **状态**：已定 · 2026-11-23 · 用户「回到底部没改」追问后对照参照源码取证，拍「都做」（外观 + 行为）；✓ 同日落码
- **背景**：R194 只落了思考跟底 / 设置铺满 / 左右栏开合，回底钮挂账未动。现状两处缺陷：①「↓ 回到底部」文字胶囊锚在 `.henira-conversation-wrap` 右下角——该容器是全宽，而阅读列 `max-width: 808/896/1152` 居中，宽屏时按钮离正文很远；②贴底只认行数据变化（`snapshot.rows`），行内几何增长（展开工具卡 / 图片加载 / 代码高亮 / 窗口缩放）不改 rows → 跟随中视口漂移，且按钮因 `following=true` 不出现。
- **决定**：
  1. **形状与位置**：32px 圆形图标钮，仅下箭头（16px bold）；可见文字退场，文案只留 `aria-label`/`title`。定位改水平居中（`left:50% + translateX(-50%)`），仍悬浮于 wrap 底部 16px——该容器底边即输入卡上沿（composer 是布局的下一兄弟），composer 同样居中限宽，因此视觉上与正文同中轴；无输入区形态退化为面板底部居中，不需要分支。
  2. **内容高度变化重贴底**：滚动容器内加无样式内容层（`.henira-conversation-content`）作观察锚点；`ResizeObserver` 报告高度变化且 following 为真 → `scrollTop = scrollHeight`。用户已上滚（following=false）不抢视口。rows 变化贴底保留，两条路共用同一 `pinToBottom()`。
  3. **不做每会话滚动记忆**：切走再回来恢复阅读位置会改「打开会话 = 看最新」的既有语义，单独一批拍。
- **理由**：参照实现的回底钮就是圆形图标钮、水平居中悬浮于输入卡上方（无输入 dock 才落面板底部），可见性判据与我们一致（`!following && rowCount>0`），差的只是形状/位置与「漂移不可见」；「跟随中但几何漂移」是意图状态与几何事实脱节——几何变化必须作为贴底信号之一，只看行数据在虚拟化 + 行内展开的组合下必然漏。
- **非目标**：FOLLOWING/DETACHED 状态机重构；滚动位置按会话记忆与点击后同步保存；smooth 滚动（瞬时写 scrollTop 是既有语义）。
- **备注**：落点 = `parts/icons.tsx`（ArrowDownGlyph）、`parts/conversation/index.tsx`（`pinToBottom` + 内容层 + ResizeObserver + 按钮 JSX）、`styles/conversation/40-turn.css`（圆钮定位/尺寸）；测试 = parts.test（图标钮无可见文字 / RO 重贴底 / 上滚不抢 / 点击回底）。参照行为只读、不抄代码。

## D-080 输入框权限模式：ask / full 按次绑定 + 会话级记忆 + 设置默认（R197）

- **状态**：已定 · 2026-11-24 · 对照四家取证（ZCode / dsh / opencode / CC）后用户拍 A（per-session 完全访问，无全局 yolo 默认）+ 两轮纠偏（持久化必做——「像模型选择一样」；per-session 最新值 + 每次提问携带 + 每轮落账）；三小项用户拍「按你说的」（第五页 / chip 即提醒 / 审计标记）；✓ 同日落码
- **背景**：非只读工具的放行方式只有逐次审批卡，没有「本会话放开」的档位。四家参照：ZCode = composer 左下模式 chip（含独立 plan 勾选），模式随提交冻结、yolo 有警示色；dsh = 输入栏权限席（预设 = sandbox + 审批行为打包），`never` = 询问自动拒（fail-closed），**durable 事件 `permission/preset` 落账** + 设置可设新会话默认 + `/permission` 斜杠命令，死会话才锁；opencode = 无 chip，审批 dock 里「always」写 per-project 规则；CC = Shift+Tab 循环模式，bypass 跳过询问但 deny 规则、凭据、危险 rm、跨会话护栏在**任何模式**都活着。共同点：①模式是会话内的事实、随回合走；②持久化（dsh durable 事件 / CC settings.local.json）；③完全放行从不压过硬护栏。
- **决定**：
  1. **两值词表** `PermissionMode = "ask" | "full"`（不引只读档——等 fs 沙箱；plan 属思考流程不属权限）。生效值 = 显式会话记忆 → settings 新会话默认 → `ask`（fail-closed：任何缺数据都落「要问」）。
  2. **权威在每次提问携带**（与模型/思考档同构）：`PromptOptions.permissionMode` 随请求走；忙时入队随 `queue.json` 条目持久化、冲刷按原选择开新回合；**`turn/start` 落账**（可选字段，旧账本无字段 = ask，回滚兼容）并广播——approval 据此跟踪本回合模式，回合内恒定，换回合没见权威 → 兜底回 ask。
  3. **会话级记忆**：`SessionUiState.permissionMode`（composer 回填，同 draft/model/effort 一条）；`settings.json` `permissionMode` = 新会话默认（设置·权限页写）；**每会话各记各的，不是「最新会话」全局值**。
  4. **审批链位置**：full 只在水瀑（`approval/request`）之后、answerer 之前自动放行——链外硬拒（凭据/灾难命令）、deny 规则、hook deny、allow 规则、会话允许集、只读默认全部**先于**本层，full 不是「关掉审批」。放行落 `approval/decided{decision:"allowed-once", mode:"full"}`（审计标记——事后可辨「非用户逐次放行」；decided 校验器加可选 `mode: z.literal("full")`）。
  5. **界面**：输入卡工具排左端权限 chip（盾图标 + 当前档文案 + 箭头；full 态 danger 警示色常驻——恢复 full 会话时 chip 即提醒，v1 不做横幅）。两值菜单各带一行说明；**升格 full 必过风险确认卡**（勾选确认才可提交；降格 ask 无确认）。chip 是引擎安全语义的直通控件（同发送/停止），不开槽。设置弹窗第五页「权限」：新会话默认档一行 + 「始终拦截」说明行；改后无显式记忆的会话即时跟随（设置关闭重拉）。
  6. **边界（明示）**：full 层同样吞掉 fs 沙箱闸的区外询问（`requestPermission(floor:"ask")`——区外写/读不再弹卡、逐次落 `decided{mode:"full"}` 审计），与 CC bypassPermissions / ZCode yolo 同界；这正是「完全访问」的语义（否则确认卡文案「不再逐一询问」失真）。不满意的用户走 deny 规则或切回 ask。
- **理由**：dsh 证明「持久化 + 每次绑定」不冲突——durable 事件是审计、请求携带是权威；照抄到我们的词表 = ui-state 记忆（回填）+ PromptOptions 权威 + turn/start 落账（审计）。CC 证明完全访问的安全边界必须比审批链更靠前——硬拒/deny/hook deny 在任何模式都活着。确认卡学 ZCode yolo 首次切换的显式风险确认；「降格不确认」让退出路径零摩擦（安全方向永远好走）。
- **非目标**：只读/沙箱档（等 fs 沙箱件）；plan 模式并权（不属权限维度）；「always allow」写 permissions.json（会话允许集已覆盖本轮诉求）；斜杠命令；CLI 形态默认档；解锁锁死会话的权限变更。
- **备注**：落点 = protocol（PERMISSION_MODES/PromptOptions/QueuedPrompt/SessionUiState）、plugin-session（turn/start + approval/decided 校验器）、plugin-loop（turn/start 落账广播 + 队列三出口携带）、plugin-approval（full 层 + 审计标记）、server（prompt 路由 + settings 路由/store）、sdk（client/runtime prompt + settings 三处 + SettingsData）、config-loader 不动（引擎不消费默认档——默认属 UI 层）、web-ui（ComposerApi.permission/setPermission + composer-state 生效值归一 + permission-menu + composer 接线 + 设置第五页 + 60-permission.css + 词条）、web 宿主零改动（ui-state 通道复用）；测试 = approval full 五例（免问放行/硬拒不动/deny 不动/缺省走 answerer/换回合兜底回 ask）、loop 落账+队列持久化、server settings+prompt 路由、sdk 双形态 full 全链、web-ui chip 五例、e2e 真浏览器七步（ask 卡→full 免卡→刷新保持→切回出卡）。

## D-081 命令级权限规则：会话事件级 + 项目文件级 + 撤销入口（R198）

- **状态**：已定 · 2026-11-24 · R197 权限模式批后的对话拍板（用户三问：本会话允许要有精度 / 本项目允许写进项目里 / 撤销入口要有）；✓ 同日落码
- **背景**：D-080 把「always allow 写 permissions.json」列为非目标（会话允许集已覆盖），但实际使用露出三处缺口：①会话允许是**工具级**——bash 不提供、write/edit 一旦允许就是整工具放开；②跨会话规则只有全局一份，用户不知道规则属于哪个项目，也没有「本项目」这层；③`approval/revoked` 只有测试生产者，会话允许无法收回。参照行为层：ZCode 的 `allow_session` 是工具级内存规则、`allow_project` 用 ruleContent（command/url/file_path）持久化；dsh 只有 sandbox + 审批策略、无 per-command 规则；我们的账本天然能把会话规则做成**可回放、可撤销的事实**，比两家都精确。
- **决定**：
  1. **存储三层**：会话级 = `approval/decided{scope:'session', rule?}` + `approval/revoked{scope:'session'}` 事件（append-only，随会话）；项目级 = `<dataDir>/projects/<projectKey>/permissions.json`（卡上「本项目允许此命令」写入）；全局 = `config/permissions.json`（既有）。后两者同形、可手改（D-030）。
  2. **命令类工具落精确命令**：`PermissionRule.match.commandExact`（整串相等）；bash/powershell 的卡提供「本会话允许此命令 / 本项目允许此命令」，命令缺失则不提供（工具级 bash 放行过宽）；非命令工具保留工具级本会话允许。前缀/包含仍是手写规则能力，多约束同时在场须全部满足。
  3. **撤销是设置动作**：`approval/revoked` 的 `turn/step` 可缺省，store 的「审批事件须在回合内」闸对它豁免（审批记录 ≠ 收回允许）；权限菜单显示本会话允许条数 + 「撤销」，本项目只读计数（文件可手改）。
  4. **规则读取**：approval 经 `ConfigService` 读全局 + 项目两张表并合并，**deny 跨表压倒一切**；规则文件里写了命令约束但值非法（空串/非字符串）→ 整条丢弃——静默降级成 tool 级会把「一条命令的 deny」放大成「整个工具的 deny」。
  5. **审计与降级**：`decided` 带 `scope`/`rule`；项目写盘失败或命令缺失时降级为一次放行（不拿配置写失败挡住用户已点下的允许）；审计行仍在账本。
- **理由**：日志记事实、文件记策略的分界不变，只是把「项目」补成文件层的自然分界（与会话 cwd / 项目数据目录同生命周期）；精确命令比工具级安全，又不需要 batch 2 的路径级规则就能覆盖「同一条命令反复跑」的高频场景；事件级撤销可回放、可审计，ZCode 的内存 sessionRules 做不到。
- **非目标**：路径级规则（write/edit 的中间档，batch 2；**D-087 已补**）；卡上一键前缀规则（保留手写）；拒绝附反馈（**D-087 已补**）；项目规则管理面板；撤销单条规则的 UI（折叠层已支持按 tool/rule 精确撤销；本批 REST/SDK 只开清空档，UI 先给清空）。
- **备注**：落点 = protocol（`PermissionRuleMatch.commandExact`、`PermissionSnapshot`、`InteractionAnswer.scope`、`ApprovalRow.scope`）、plugin-session（`decided.rule` / `revoked` 校验器与回合闸豁免）、plugin-approval（`commandRule` / `matchesRule` AND 语义 / 会话折叠 rules+tools / 项目写盘）、config-loader（`projectPermissionRules` / `addProjectPermissionRule` / 窄化）、server（配置装配 projectDir、settle scope `project`、`GET /permissions`、`POST /permissions/session/revoke`）、sdk（双形态 `sessionPermissions` / `revokeSessionApprovals`）、web-ui（卡四/三钮、权限菜单允许区、词条）、web 宿主零改动（client 直通）；测试 = 引擎精确规则/折叠/项目写盘/降级、账本 rule+revoked 免闸、config 项目文件、server 端点、sdk 双形态、web-ui 卡与撤销区、e2e 真浏览器（允许此命令→同命令免卡→撤销→再出卡）；活体真 key 验收另跑。

## D-082 权限管理面：设置管持久规则、会话管临时允许（R199）

- **状态**：已定 · 2026-11-24 · R198 后续管理面缺口（用户拍板：设置页不显示任何会话段；项目选择器；项目/全局逐条删除含全局；会话逐条撤销；拒绝仍一次性）；✓ 同日落码
- **背景**：R198 把规则三层落全，但 UI 只有计数与清空：项目/全局规则不可见、不能逐条删；会话撤销只能全清；设置页与 chip 的职责也没定清——若把每个会话的允许都塞进设置，列表会失控且作用域混淆。
- **决定**：
  1. **面划分**：设置 › 权限 = 持久策略（项目 + 全局），任何情况下不含「本会话」段；会话临时允许只在输入框 chip 的规则面板里（同一弹层内视图切换，返回键回模式菜单）。直接点设置与从会话进设置同义——设置不接收会话入参。
  2. **项目清单** = `projects.json` 登记目录（左栏同源，含自愈）；`DirRegistry.peek()` 只读列表供设置选择器（`list()` 仍负责扫账本自愈）。只有 `permissions.json`、没有目录条的孤儿项目不进选择器（规则仍生效，可手改）。默认选中当前会话所属项目；无会话选第一个。
  3. **逐条删除**：项目/全局在设置页逐条删（确认框；deny 额外警示；全局标注影响所有项目），直接改规则文件、不写会话账本事件；会话在 chip 规则面板逐条撤销（`approval/revoked` 带 rule/tool，缺省清空），无确认（下一次重问是低风险动作）。
  4. **规则同一性** = protocol canonical key（decision + tool + 三命令约束；键序/未知字段无关）。添加幂等、文件删除、账本撤销、UI key 共用。删除命中全部相同条目；未命中不写盘；保留其余原始条目与顶层字段。
  5. **文件三态**：`ok | missing | corrupt`。管理视图显示 corrupt 警示与路径、禁用删除；写盘（添加/删除）对 corrupt 一律拒绝，绝不覆盖（R198 P2 纪律延伸）。
  6. **拒绝仍一次性**：审批卡的「拒绝」不生成规则；下一次相同调用继续询问。持久 deny 只存在于规则文件（本批只读/可删，不提供新增/编辑）。
  7. **深链**：`SettingsModal` 跟随 `props.section` 变化（原先只在首次挂载生效）；chip「本项目允许 N 条 › 设置中管理」调 `ctx.openSettings("permission")`。
- **理由**：会话允许是随会话消亡的事实，塞进全局设置会逼用户枚举每个会话且作用域不清；项目/全局是策略，管理面应能看到每一条（尤其 deny），否则「手改文件」是唯一可见路径。逐条删除让策略可收回；canonical 身份让手改文件的键序/附加字段不产生幽灵重复。拒绝一次性与参照行为层一致：拒绝是本次裁决，持久拒绝是策略，应走规则编辑而非审批热键。
- **非目标**：设置内新增/编辑规则（只查看/删除；卡仍是 allow 的新增路径）；卡上「持久拒绝」第五钮；路径级规则（**D-087 已补**）；孤儿项目进选择器；项目重命名/可搜索选择器；文件删除的审计事件；设置弹窗 600px 高度修正；forked UUID 会话删除 id bug。
- **备注**：落点 = protocol（canonical helpers + 管理视图类型）、config-loader（`permissions.ts` 三态读取/添加/删除、唯一 tmp、config.ts 委托）、plugin-approval（折叠 canonical + 去重）、plugin-session（`isProjectKey`、`DirRegistry.peek`）、server（`permission-projects.ts` + 5 端点 + 会话撤销可选 body）、sdk（5 新方法 + `revokeSessionApprovals` opts）、web-ui（设置权限页/规则行/删除确认、chip 规则面板、深链修复、词条/CSS）、web 宿主零改动（`openSettings` 已有）；测试 = protocol/config/approval/session/server/sdk 双形态/web-ui + e2e 三用例（会话逐条撤销/项目删/全局删）；活体真 key 验收另跑。
- **审查补正（同日）**：① 项目选择器弹层原先无宽度上限且条目 `nowrap`，长 `name — cwd` 标签把弹层撑到 900px+，被设置内容区 `overflow:auto` 计成横向滚动溢出（页面可被滚右、标题/行首被裁，用户实拍）；改为弹层限宽 `min(420px, 100vw - 96px)`、`--input` 形态右缘钉触发钮向左生长、条目省略号 + `title` 看全文；e2e 预置长名项目锁 `scrollWidth == clientWidth` 与弹层不出弹窗。② `useDismiss` 的 Esc 改 capture 并止住冒泡：下拉打开时 Esc 只收弹层，不再连关设置弹窗。③ 选择器可访问名改「选择项目」（原与分区标题撞名）；SDK runtime 项目清单补 `id/cwd/displayName` 窄化，与 server 的 `usableDir` 同口径。

## D-083 对话滚动视口归中列：滚动条贴最右 + 用户气泡/输入卡右缘同线（R200）

- **状态**：已定 · 2026-11-24 · 用户拍板（滚动条要在最右侧；自己发出的消息气泡右缘要和输入框右缘对齐；先给真实对话示例图确认）；✓ 同日落码
- **背景**：R125 曾把「固定 808 列 + 页面滚动条远在角落」当缺点；R200 用户看参照实现后要求反过来——滚动视口属于中列（滚动条贴面板最右），同时正文列与输入卡必须共用一条右缘线。原实现把限宽/内衬都放在滚动容器上，滚动条骑在正文列右缘，且右侧 14–15px gutter 只扣正文不扣输入卡 → 气泡右缘比卡片右缘左一个槽宽。
- **决定**：
  1. **滚动视口 = 中列铺满**：`.henira-conversation` 不再自身限宽/居中/内衬；`width:100%` + `flex:1` + `scrollbar-gutter: stable both-edges`。滚动条（原生/overlay）贴中列最右缘；纵向仍止于输入区上缘（composer 仍是视口的兄弟，不搬进视口——全高轨道是结构批，另议）。
  2. **正文列 = 视口内层限宽列**：`.henira-conversation-content` 承担 808/896/1152 + 24px 内衬 + `margin:0 auto`；滚动视口两侧各留一条 gutter，内容盒 = 「扣掉两侧槽」的横向盒子。
  3. **输入区同一横向盒子**：布局框架给 composer 外层加 `.henira-composer-gutter`，左右内缩同一槽宽；内层仍是原限宽 dock（同档 + 24px 内衬）。→ 用户气泡右缘 = 输入卡右缘；助手正文左缘 = 输入卡左缘；宽窗/窄窗/右栏开合一致。
  4. **槽宽不写死**：布局框架渲染一个与全局滚动条同样式、`overflow-y:scroll` + `stable both-edges` 的离屏探针，`useLayoutEffect` 量 `(offsetWidth - clientWidth)/2` 写中列 `--henira-scroll-gutter`；overlay 滚动条 = 0 自动成立，不赌平台常量。
- **理由**：滚动条是滚动视口的家具，不属于正文列或输入卡；把视口与列拆开后，断点切换列宽/右栏开合都不会让滚动条横跳，正文列与输入列也能共享同一条横向盒子。槽宽由浏览器实测而非写死，是因为 webkit / Firefox / overlay 三种滚动条宽度不同（本机 headless 实测槽宽 15、overlay 0）。
- **代价**：默认窄中列（<列宽）下正文/输入卡左右各收一槽宽（约 15px，卡片总宽 -30）；宽窗到列宽档后正文比旧实现多 15px；滚动条纵向不跟到输入框右侧（结构批另议）。
- **非目标**：把 composer 搬进滚动视口做 sticky（全高轨道）；自定义 overlay 滚动条/自绘 thumb；改列宽三档数值；右栏宽度联动。
- **备注**：落点 = web-ui（`07-conversation-shell.css` 视口/内层列/探针；`composer/00-shell.css` `.henira-composer-gutter`；`layout-frame.tsx` 探针 + 变量 + 定型复测；conversation 注释）；e2e `layout.e2e.ts`（1024 窄窗/1280/1920/右栏开合四组量数：视口右缘 = 中列右缘、气泡右缘 = 卡片右缘、正文左缘 = 卡片左缘、零横向溢出；红测 = 去掉槽内缩差 15px，绿测 = 恢复）；截图 `artifacts/layout-*.png`。活体 18923（应用内浏览器 1280×720）：conv 右缘 = wrap 右缘 = 1280，`--henira-scroll-gutter` = 15px（探针 30/2，与 conv 的 offset-client 30 一致）；气泡右缘 = dock 内容盒右缘 = 接管卡右缘 = 1196.5（当前会话有审批接管时输入卡隐藏，用 dock 内容盒验证）。

## D-084 三栏卡片化：4px 栏缝 + 12px 圆角 + 1px 描边，四周贴窗口（R201，含同日修订）

- **状态**：已定 · 2026-11-24 · 用户拍板（先问参照实现的中间/右侧是不是圆角卡片，确认后要求中列、右栏四角全圆、右栏右侧留缝，左栏不圆角；看效果后同日修订为三栏全卡片、缝只在栏间 4px、四周贴窗；卡片底色不变，只加描边）；✓ 同日落码，**现行形态以文末「同日修订」为准**
- **背景**：参照实现的布局是「平面导航轨 + 两块圆角内容卡片」：中列与右栏各一张 ~12px 圆角卡片、卡片间留窄缝，左栏贴窗口。Henira 三栏此前都是全幅直角，栏缝只由拖宽把手决定。
- **决定**：
  1. **卡片范围**：中列与右栏 = 卡片；左栏保持平面导航轨、贴窗口左侧（品牌行/底栏的右边框保留，它仍是导航轨的右边界）。〔同日修订取代：左栏也卡片化，见文末〕
  2. **几何**：布局根 `padding: 8px 8px 8px 0`（上/右/下 8px，左 0）；拖宽把手宽 5px → 8px，本身即栏缝（撤掉上一批的负边距/叠层写法）；两张卡片 `border-radius: 12px`（`--henira-radius-lg`）+ `1px solid var(--henira-border)` + `overflow: hidden`（裁 header / 右栏 tab 条的直角顶边）。〔同日修订取代：根部零内缩、四周贴窗；缝 8px → 4px，见文末〕
  3. **颜色不变**：卡片不换底（中列透出 `--henira-bg`，右栏沿用 `--henira-surface`）、不加阴影；轮廓只由 1px 描边 + 圆角表达。
  4. **顶行各管各的**：中列 header 在卡内、右栏 tab 条在卡内、左栏品牌行独立——不再追求三栏 48px 顶带连续（撤销 R142/R145 的顶带连成一线目标）。
  5. **R200 不变量不变**：滚动视口/正文列/输入区都在卡内，用户气泡右缘 = 输入卡右缘、助手正文左缘 = 卡左缘继续成立。
- **理由**：内容区做卡片、导航区保持平面，视觉层级是「轨道 + 纸」；同底 + 描边方案零色值改动，明暗主题自动成立。overflow 裁切让 header/右栏 tab 的直角顶边被圆角吃掉，无需逐件改圆角。〔同日修订后：导航区也入卡片，层级改为「三张同底色纸片被 1px 描边 + 4px 缝分隔」，零色值改动与裁切收益不变〕
- **代价**：内容区横向少 16px（两侧各 8px 缝）、纵向少 16px；滚动条贴卡片右缘而非窗口右缘（被卡片边框包住）；三栏顶带不再连续。〔同日修订后：横向仅少 8px（两处 4px 栏缝）、纵向零损失；滚动条仍贴中列卡片右缘（卡片右缘 = 中列右缘）〕
- **非目标**：换 `--henira-panel` 白底、加卡片阴影；输入区/滚动视口/列宽档位改动；顶栏高度重设计。〔同日修订撤销「左栏卡片化/留缝」一项〕
- **备注**：落点 = `plugins/web-ui/src/styles/layout/05-pane-card.css`（新）、`tokens.css`（import）、`styles/layout/10-right-panel.css`（去 `border-left`）、`styles/sidebar/20-dirs.css`（把手成缝）、`parts/layout-frame.tsx`（卡片类名）；e2e `layout.e2e.ts` 栏缝断言改为卡片几何（缝宽、卡顶/底、右缘、radius、border）；活体明暗截图，含权限菜单/模型弹层不被 `overflow: hidden` 裁切的核对。
- **同日修订（用户看效果后拍板）**：
  1. **左栏也卡片化**：品牌行/底栏的 `borderRight` 撤掉（右边框归卡片描边）；收起态（宽 0）不挂卡片类，避免 0 宽残线。
  2. **缝只在栏与栏之间**：撤掉根部的 8px 内缩，四周贴窗口；栏缝 8px → **4px**（拖宽把手宽 = 缝宽）。
  3. **最大化右栏 = 全屏卡片**：`.henira-right-panel--max` 同样 12px 圆角（fixed inset 0，四角贴窗口也圆）。
  4. 落点补：`10-right-panel.css` 的 `--max` 圆角；e2e 增最大化全屏矩形/圆角断言。

## D-085 对账挂账收口：fork 合成结果、审批 callId 回查、门面订阅落码（R202）

- **状态**：已定 · 2026-11-24 · 用户拍板（fork / 审批大参数 / 提问 Other 三问均按 dsh / ZCode 只读取证后选定）；✓ 同日落码，2026-11-25 活体真 key 采证补跑。
- **背景**：全仓反向核对在 50-open 记了 9 项「文档说了、代码没做到」。三项需要设计裁定：半回合 fork 的悬挂工具调用、审批 args 超限后的卡片自足、模型自带 Other 的处置。取证结论——dsh 支持任意 atSeq fork 并在子账本补合成 tool/result；审批只带 callId、UI 按 callId 回查 tool/call；提问不校验 Other（自由输入行无标签）。ZCode 禁止半回合 fork、审批带全文无尺寸闸、提问整呼拒绝 Other（其 UI 恒加字面 "Other" 行）。
- **决定**：
  1. **fork 照 dsh**：`forkSession` 在补 `turn/end{forked}` 之前，对**开回合内**每个无 `tool/result` 的 `tool/call` 追加一条合成 `tool/result`（`isError: true`、`durationMs: 0`、英文文案说明「分叉点后父会话可能已完成，勿盲目重试」）；不补 `step/end`（现有 fork 同样不补，无读者要求）。源会话不动；UI 沿用现有失败卡，不新增中断词表。
  2. **审批 args 超限照 dsh 的引用思路**：`PermissionRequest` 增可选 `callId`，tools 管线传真实 `tool/call.callId`；`approval/asked` 与 `ApprovalRow` 记真实 callId（修掉当前 `callId: requestId` 占位）。正常尺寸仍带 args 全文（E6/D-046 不变）；>256KB 或不可序列化时仍丢 args，但卡片按 callId 从同会话 `tool/call` 行回查参数，不再退成 digest-only；digest 保留作关联指纹。
  3. **提问 Other 照 dsh 不校验**：工具描述里的「不得自带 Other」保持指令性；官方提问卡的定制输入行无标签（无同名冲突），模型自带的 Other 只是一个普通选项。此项不再是缺陷，文档改为如实描述。
  4. **门面订阅落码（D-042 的帧级词表）**：`subscribe` 的 `types` 白名单 = `Row["kind"]`（user / assistant / tool / approval / question / error），`turnId` 过滤行帧；state.updated 不受 types 影响、turnId 只在 `lastTurnId` 匹配时投递；`sessions.changed` 只投给不带会话/回合过滤的订阅者。每订阅者一条有界队列（cap 256，满则先同步冲刷）；16ms 攒批；连续 `row.delta` 同 rowId+field 合并；结构/状态/快照帧必达；过滤后的 snapshot 只含匹配行。cb 抛错只记日志，不拖死消费循环。
  5. **`onTurnFinished`**：只认当前会话；只在有自己成功 `sendPrompt` 时于 busy→false 触发一次；投递按 D-028 映射（error 行 → `error`、assistant interrupted → `interrupted`、否则 `{ok:true,text}`）；`sendPrompt` reject 发 `submit_failed`。记账按会话（`turn-finished.ts`）：**发起时即计入**（快回合可能先于 prompt 回执收口）、排队回执当场出账、每会话 busy→false 消耗一次信用（非当前会话也消耗，防信用泄漏到下一轮冒领）。排队条目的精确回执由 **D-086** 补上（账本回声 `queueId`）。
  6. **`ui.slots` 校验落码**：manifest 声明与实际注册双向比对，死声明/漏声明告警不阻断（D-031 语义不变）；仅当 manifest 有 `ui.slots` 时校验。
- **理由**：dsh 的 fork 做法让子账本自洽，任何消费者重放都不需要「理解悬挂」；审批的 callId 回查避免同一份 args 在账本里存两遍，同时让超限路径仍有真实参数；提问不校验是因为我们的自由输入行没有标签，ZCode 的冲突前提不存在。门面订阅按行帧词表落地，是 D-042 在现有 ServerFrame 形状下唯一可执行的映射。
- **代价**：fork 子账本多 n 条合成 result（n = 切点处未完成调用数）；超限审批卡需读 store（行不在窗口内时仍回落 digest）；排队条目的 onTurnFinished 由 D-086 补投。
- **非目标**：ToolRow 中断标记 / 「已中断（分叉点）」徽章（dsh 显示失败）；argsPreview；Other 校验；`prefill` / `openPlugin` / `getInitialView` / `listPlugins category`〔`prefill` 已随 2026-11-27 D-092 接线：宿主一次性投递 → 官方输入框草稿为空才回填并聚焦〕；排队条目精确回执（由 D-086 补）；data-directory 计划件、`paths` 模块、Windows ACL（M5）。
- **备注**：落点 = plugin-session fork、protocol approval/server-events/projection、plugin-tools pipeline/limits、plugin-approval service、server app、sdk runtime、web store/host/subscribe-queue/turn-finished/ui-slot-audit/slot-registry、web-ui approval-card/file-preview/write/diff/preview；测试 = 各包单测 + e2e facade 夹具 + 活体真 key（title / fork / 审批 callId）。同日自审（无 P1）：onTurnFinished 记账改为按会话账本（原全局计数会跨会话冒领、后记会漏快回合）、store 标题兜底复用 `deriveSessionTitle`、`ownedSlotNames` 补单测。

## D-086 排队条目的回合回执：账本回声 queueId（R203）

- **状态**：已定 · 2026-11-25 · 用户拍板（「做排队回执」）；✓ 同日落码。
- **背景**：R202 的 `onTurnFinished` 只覆盖「直接开回合」：`sendPrompt` 忙时返回排队回执 `{queued:true, id}`，但队列冲刷时 `executeAndDrain(next.text, …)` 只把文本传下去，账本 `user/message` 不带条目 id——客户端无法把「我排的那一条」对回「哪一轮」，只能挂账。
- **决定**：
  1. **账本回声**：`user/message` 增可选 `queueId`（只在队列冲刷产生的回合里出现；直接发送、插话、promote 不带）。session.md §2.2 事件表与 zod 校验器同批加字段；`UserRow.queueId?` 原样投影（types/turnId 过滤与 rowId 规则不变）。
  2. **loop 透传**：`runTurnCore(..., opts?, queueId?)`；冲刷分支传 `next.id`（`run` / `startChain` 不传；`steer()` 升格为 step 边界插话的条目不带——插话没有独立回合）。
  3. **宿主归属**：`turn-finished.ts` 增 `queued(sessionId, id)` / `match(sessionId, id)`。`sendPrompt` 收排队回执时登记；行流出现 `UserRow.queueId` 且命中本窗口登记 → 记一次回合信用（`sent`），该回合 `busy→false` 时按既有规则投递。回执晚于行帧的窄竞态：回执到达时若 store 已有该 `queueId` 行且该回合**未收口**（`turnTimings` 无该轮）→ 直接记信用；已收口则只清账不补投（避免信用泄漏到下一轮）。注意 user 行先于 `turn/start` 落账，不能用 `busy` / `lastTurnId` 判回合状态。**重连对账**：`connected` 帧（每次 SSE 建立 / 重连）清空断线前的信用与 busy 起点（排队登记保留）；快照帧按 `state.busy` 对账——busy=true 只补起点（重连后仍在途的排队回合靠它结算），busy=false 而本地起点仍在 = 错过终局，信用与起点一并出清（防冒领下一轮）；快照里命中的排队回声随后照常记信用。
  4. **边界**：删除 / 升格插话 / promote 的条目不投（没有独立回合）；重启前入队的条目在重启后冲刷时本窗口登记已丢，不投；断线重连前发起的回合不补投（信用按快照出清）；别的窗口排的条目不带本窗口登记，不投（只认自己）。
- **理由**：关联键放账本而不是新帧 / 新总线事件——投影行本来就带 `turn`，加一个可选字段即闭环，不需要新行类型、不需要新 ServerFrame；SDK / CLI / 未来 TUI 同一份事实都可用。
- **代价**：账本多一个可选字段（旧账本无字段同义 = 非排队）；宿主多一张待匹配表（死 id 不回收——随机串不会误配，体积可忽略）。
- **非目标**：`PromptReceipt` 带 turnId（入队时回合不存在）；排队条目的跨重启回执；steer / promote 回执。
- **备注**：落点 = session.md §2.2 / loop.md §1、plugin-session validators、protocol server-events/projection、plugin-loop turn/service、web turn-finished/host；测试 = validator/projection/loop/turn-finished 单测 + e2e facade 延迟 mock 双回执 + 活体真 key（第二句入队、账本 queueId 回声、浏览器宿主两次回执）。同日自审（P2 一修）：`connected`/快照帧与回执账本对账——重连清断线前信用、`busy=false` 与本地起点冲突即出清、`busy=true` 补起点；否则断线期间错过的终局会把信用泄漏到下一轮冒领。

## D-087 审批中间档补齐：write/edit 路径级 + 拒绝说明（R204）

- **状态**：已定 · 2026-11-25 · 用户拍板（对照 ZCode 源码后确认：说明是独立一行输入；write/edit 本来就该有路径级，不是分期问题）；✓ 同日落码。
- **背景**：R198 只给命令类工具做了精确档——bash/powershell 有「本会话/本项目允许此命令」，write/edit 仍停在**整工具**本会话允许且没有项目档。用户指出这是配对漏项。同时「拒绝」只回模型一句 `[permission:rejected] tool "x" was not permitted`：没有原因、没有「停下等指示」，用户要解释只能再发一条消息。
- **取证（ZCode 只读）**：`bootstrap/src/permission-options.ts` 的项目级允许从请求输入取 `command / url / file_path / path / pattern` 作为 `ruleContent`（命令工具记命令、文件工具记路径、WebFetch 记 URL），MCP/工作流这类每次调用都不同的工具才用 `session-always-allow`（整工具、只存内存）；`packages/ui/src/PermissionDialog.tsx` 把说明做成编号列表**最后一行**的 textarea（不是挂在拒绝按钮上），输入后 Enter = 拒绝 + 说明，纯拒绝是另一行；`buildPermissionDeniedContent` 的拒绝文本 = 工具未执行 + 停下等指示 + 可选 `The user said: …`，上限 4096 字符。dsh 审批面板只有拒绝/允许一次、无反馈通道（靠沙箱降噪），本项无参考。
- **决定**：
  1. **规则形状**：`PermissionRuleMatch` 增 `pathExact`（与 `commandExact` 同层）。路径按会话 cwd 归一（`path.resolve` → `path.relative` → POSIX 分隔符 → win32 小写），批准/匹配/撤销共用同一个归一函数；卡上「此路径」只写精确文件，目录/前缀规则只留给手写 `permissions.json`。
  2. **write/edit 路径规则互相命中**（ZCode 的 Write→Edit 别名同款）：允许 edit 某文件即允许 write 同文件；工具级规则不跨工具（本会话允许 write 不等于允许 edit）。
  3. **卡选项按工具族**：bash/powershell（命令在场）= 一次 / 本会话允许此命令 / 本项目允许此命令 / 拒绝；write/edit（路径在场）= 一次 / 本会话允许此路径 / 本项目允许此路径 / 拒绝；MCP 等无精确参数的工具 = 一次 / 本会话允许（工具级）/ 拒绝。args 缺命令/路径（超限丢弃、旧账本）= 降级一次，不落整工具放行。
  4. **拒绝说明是独立一行**：编号列表最后一项是 textarea「告诉模型接下来应该怎么做…」；输入后 Enter（trim 非空）= `rejected` + 说明；空内容回车不提交；Esc 只失焦；点「拒绝」时草稿一并带上。上限 4096 码点，UI / REST / 引擎 / 账本校验同源。
  5. **传输与审计**：`requestPermission` 返回 `PermissionResult { decision, feedback?, deniedBy? }`——`deniedBy:"user"` = 用户在卡上拒绝，工具结果给「工具未执行 + 停下等指示（+ 用户原话）」；`deniedBy:"policy"`（凭据/灾难/deny 规则/hook deny）与 cancelled/unavailable 保持既有中性文本，不冒充用户拒绝。`approval/decided.feedback?` 只在 rejected 且用户填写时落账；投影 `ApprovalRow.feedback`（官方对话流按既有纪律不渲染审批痕迹——E6「审批痕迹不进对话流」不变；自定义 conversation 件/未来审计面可消费），刷新/重放/多窗口同一事实。
  6. **结算通道**：REST `POST /api/sessions/:id/approvals/:requestId` body 收可选 `feedback`（非 rejected 携带 = 400）；SDK client/runtime 与 web-ui 类型同批加可选尾参，旧调用形状不变。
- **理由**：中间档不够细，谨慎用户只剩「逐次允许」或「切完全访问」两条路——审批摩擦会把人推向 full，安全设计反噬。路径级把中间档变成真正可用的安全阀；说明走账本而不是一次性通道，是为了刷新/重放/多窗口一致，审计与工具结果同一事实。
- **代价**：`requestPermission` 返回形状是跨插件签名，所有 answerer/工具消费点同批改；账本多一个可选字段；路径规则按会话 cwd 归一，跨机器共享数据目录时**手写绝对路径**规则会失配（相对路径不受影响）。
- **非目标**：卡上写目录/前缀规则；MCP 参数级规则；拒绝说明生成规则；工具级项目档；「允许并切换为自主模式」（模式切换仍走 chip 轴 + 风险确认卡）；沙箱降噪（dsh 路线）。
- **备注**：落点 = protocol approval/interaction/tools/fs/server-events/projection、plugin-session validators、config-loader permissions、plugin-approval chain/service、plugin-tools pipeline、server app、sdk client/facade/runtime、web-ui types/approval-card/locales/30-approval.css；测试 = chain/service/pipeline/protocol/config/session/projection/server/sdk/web-ui 单测 + e2e（同路径免卡 / 异路径再卡 / 说明回车落账——快照与投影可见，官方对话流不渲染，E6）；活体真 key 另跑。
- **审查补正（同日）**：① 规则行原先只认命令约束——设置/会话面板会把一条路径规则显示成「整个工具」；规则行补路径渲染（`permission.rule.path`）+ 单测。② 反馈码点上限在 REST/账本/引擎三处是重复表达式，收口为 protocol `fitsApprovalFeedback`，补代理对边界测试（4096 码点 = 8192 码元，按 `length` 判会误杀一半）。③ 文档补正：`ApprovalRow.feedback` 不在官方对话流渲染（E6 纪律不变）；全局文件手写 `pathExact` 会跨项目命中同名相对路径（卡不写全局路径规则，手写放项目文件）；`pathExact` 是词法路径，不解析 symlink/junction（链接与真实路径互不命中，方向为 fail-safe 重问）。

## D-088 审批卡「选中 + 确认」：键盘选中态与常驻确认按钮（R205）

- **状态**：已定 · 2026-11-25 · 用户截图对照 ZCode 桌面弹窗后拍板（「到最后一个输入框输入，咋还是选择的是第一个」「输入哪里没有确认按钮」「缺少上下键移动」）；✓ 同日落码。
- **背景**：D-087 的说明行是最后一行，但卡仍是「首行常驻灰底 + 点击即决定」的静态模型——用户点进说明框打字，第 1 行看起来仍是选中；没有上下键移动；没有确认按钮。ZCode 桌面弹窗的实际模型：`selectedIndex` 默认 0、方向键/Tab 换选中、Enter 确认当前行、说明行是独立导航行（聚焦即选中）、常驻确认按钮（说明行选中且为空时禁用）、鼠标点未选中行只选中。本仓提问卡（R184/R192）已按同款「焦点即意图」落地，交互模式有先例。
- **取证（ZCode 只读）**：`packages/ui/src/PermissionDialog.tsx`——`selectedIndex` 默认 0（614）、`moveSelection` 取模循环（666-678）、选项 keydown（765-860：数字 1/2/3 直接裁决、反馈位数字只聚焦、方向键/Tab 移动、Enter 确认）、说明框 keydown（736-763：Tab/方向键离开、Enter 提交非空说明、Esc 只失焦）、常驻确认按钮（1270-1285，说明行选中且 `!feedback.trim()` 时禁用）；`docs/permission-project-approval.md` 44-46 同文。Esc：桌面弹窗没有 Esc=拒绝（选项无 Esc 分支、说明框 Esc 只失焦），TUI 有（`apps/zcode-cli/docs/design/v2/permission-broker.md:114`「Escape 返回 deny」、`turn-cancellation.md:106`）。IME：ZCode 用 `compositionActive || isComposing`；本仓按用户裁定**不强行耦合**，只把守卫补到提问卡同款（`isComposing || keyCode 229`）。
- **决定**：
  1. **选中态**：`selectedIndex` ∈ `0..options.length`（末位 = 说明行），默认 0；`row.requestId` 变化时复位选中与草稿。视觉 `.is-selected`（`--henira-selected`），删掉首行常驻 `.is-default`。焦点跟随选中：首次自聚焦走座位守卫（焦点在 body / 卡内 / 接管宿主内才落位，RAF 后判定——不抢设置弹窗/外部输入焦点，R185 审查 P3③ 纪律）；之后选中变化即时聚焦目标行；说明框持有焦点时不被抢。
  2. **卡内键位**：选项行 ↑/← 上移、↓/→ 下移、Tab/Shift+Tab 循环（首行 Shift+Tab、说明行 Tab 放行给浏览器 → 确认钮，不把键盘困在卡里）、Enter 确认当前行、数字 `1..N` 直接裁决 / `N+1` 聚焦说明行（ZCode 同款，选项数 2/3/4 通用化）。说明框：↑↓ 离开输入框回选项（提问卡同款）、Shift+Tab 回上一行、Tab 放行到确认钮、Enter（非 Shift）= 拒绝 + 说明（trim 空不提交，Shift+Enter 保留换行）、Esc 只失焦。
  3. **座位内全局键**：焦点在 body / 卡内 / 接管宿主内，目标不是可编辑控件、不是按钮、未被卡内处理器消费时——Enter = **确认当前选中行**（取代旧的「Enter=允许一次」）、Esc = 拒绝。顺带修掉旧缺陷：焦点在预览展开按钮上按 Enter 会同时放行审批；焦点在设置弹窗里按 Esc/Enter 会误裁决。
  4. **鼠标**：点未选中行只选中（ZCode 同款）；再点同一行 / Enter / 确认按钮才裁决；点说明行 = 聚焦并选中；拒绝行裁决仍带草稿；`settleApproval` 参数形状、乐观摘卡、404/回滚全不变。
  5. **footer**：键盘提示左、常驻「确认」按钮右（`henira-primary`）；说明行选中且 `trim()` 为空或 `ctx.sessionId === null` 时禁用。
  6. **取代关系**：D-071 决定 3「点击即决定保留 / Enter=允许一次」与其非目标「审批卡底部独立确认按钮挂账」、D-071 决定 5、D-072 决定 4 中「Enter=允许一次」均以本决定为准；**Esc=拒绝不变**。
- **理由**：说明框里打字时首行仍高亮 = 选中语义说不清；点一下立即放行 = 移动端/触屏误触代价最高的一类交互。选中 + 确认把「看哪一行」与「落决定」分开，键盘与鼠标共用一套状态；ZCode 桌面弹窗与本仓提问卡都已验证这套模式。
- **代价**：非首行选项从单击变成两次点击（或点选中后 Enter/确认钮）——e2e 与单测的动作语义全部经 helper/两段式更新；旧全局 Enter 的「不看选中直接允许」便利退场（默认选中第 1 行，实际仍是「回车允许」，但光标移到别的行后回车 = 确认那一行）。
- **非目标**：抽共享 IME helper / 改提问卡（用户明确不耦合同一套 IME 机制）；hover 跟随选中；审批卡弹窗化（仍是输入区接管卡）；卡根加第五个「拒绝」钮（D-082 已定：拒绝是一次性裁决，持久 deny 只住规则文件）；`approval.sessionAllowTip/pending/scopeSession` 三个死键。
- **备注**：落点 = `plugins/web-ui/src/parts/approval-card.tsx`（选中态/焦点跟随/键位/确认钮/座位守卫）、`locales/zh.ts`（`approval.confirm` / `approval.keyboardHint`）、`styles/composer/30-approval.css`（`.is-selected` / footer / 确认钮）；测试 = parts.test 交互七例（含「说明框聚焦即选中末行」截图缺口回归锁、座位内全局 Enter/Esc、数字键、换请求复位）+ e2e 新用例（默认首行聚焦 / ↓+Enter / 说明框选中与确认钮禁用→可用 / 回车拒绝带说明）+ 五文件非首行点击改两段式（`approval-choose.ts` helper）；文档 = 本条 + tools-approval §3.4 + interfaces 审批卡条 + D-071 现状注 + web-ui README。
- **现状注（D-089，2026-11-25）**：决定 2 的「首行 Shift+Tab / 说明行 Tab 放行给浏览器 → 确认钮」已被 D-089 撤回——Tab/Shift+Tab 现在都只在「选项 + 说明行」里循环，确认钮是鼠标件（键盘用 Enter）；决定 1 的「RAF 后判定」也被 D-089 决定 1 取代（同步座位守卫 + `setTimeout(0)`，不依赖 RAF）；另补 `moveSelection` 清焦点守卫（↑↓/Tab 移出说明框后焦点跟选中回选项）与左列表「等待确认」徽标。

## D-089 审批/提问键盘围栏 + 左列表「等待确认」（R206）

- **状态**：已定 · 2026-11-25 · 用户活体对照 ZCode 源码后拍板（「上下键移动进一次再移出，光标一直在输入框」「左侧对话没有待我处理提示」「点卡片后 Tab 还能选中弹窗之外」「提问卡底部没写 Tab」）；✓ 同日落码。
- **背景**：D-088 落地后的活体验收抓到四类缺口：①审批卡 ↑↓ 从说明框移出后，高亮走了但光标留在输入框；②审批/提问挂起时左列表没有任何「待我处理」提示，切走会话就完全不知道有卡在等；③点进卡后 Tab 仍能走到卡外的侧栏/设置/输入区，审批与提问两张卡都有；④提问卡底部提示没有 Tab。D-088 的「边界放行」是为够到确认钮做的让步，与 ZCode 的实际键盘模型相反。
- **取证（ZCode 只读）**：
  - `PermissionDialog.tsx:666-678`：`moveSelection` 第一件事清 `feedbackInputFocusedRef`，再改 `selectedIndex`；聚焦 effect `:644-664` 随后把焦点交给新选中行。
  - `PermissionDialog.tsx:736-763`：说明框 `handleFeedbackKeyDown` 把 `Tab` 与 ↑↓ 放进同一分支——`preventDefault + moveSelection`，说明框 Tab 不出可选行；`:796-841`：选项 Tab/Shift+Tab 恒循环，只有上方真有控件（预览展开 `:809-815`、工作流设置 `:816-826`、保存窗 `:827-838`）才故意放行；确认钮不在 Tab 循环里（`1270-1285`，键盘用 Enter）。
  - `ElicitationDialog.tsx:618-620`：选项 Tab 循环；`:890-893`：焦点在卡容器时 Tab 也走 `moveSelection`；`:124-162`：自定义输入的 Tab 未处理——原生 Tab 会到页脚、页脚再 Tab 出卡（ZCode 自身漏口，不是完整 focus trap）。
  - `TaskInteractionBadge.tsx` + `TaskListItem.tsx:715-721` / `grouped/task-row.tsx:183-188`：`task.pendingInteraction` 有值即渲染徽标；`zh-CN.ts:3355-3356` permission/userInput 两 kind 同文「等待确认」，`:7384` 审批弹窗内预览块也标「等待确认」。
  - `zh-CN.ts:7485`：提问卡底部提示原文「使用 Tab / 上下键选择，回车或空格选中」。
- **决定**：
  1. **审批焦点回归**：`moveSelection` 先 `feedbackFocusedRef.current = false` 再改选中（ZCode 同款）；↑↓/Tab 从说明框移出后，选中与焦点一起回到目标选项；补单测 + e2e 回归锁。**首帧焦点不依赖 RAF**：同步座位守卫 + `setTimeout(0)` 容器兜底——活体实锤 IAB 页 `visibilityState=visible` 但 `requestAnimationFrame` 不回调（后台标签页同理），旧 RAF 路径会让焦点永远留在 `.henira-composer-takeover`；dock 聚焦容器后由 `focusin` 转投选中行，转投成功即置 `focusedOnceRef`，后续 ↑↓/Tab 选中变化直接跟随（e2e 实锤「选中变了、焦点没跟」的路径）。
  2. **审批 Tab 围栏**：选项 Tab/Shift+Tab 恒在「选项 + 说明行」循环；说明框 Tab/Shift+Tab 与 ↑↓ 同走 `moveSelection`（不再放行到确认钮）；撤掉 D-088 的首行无条件 Shift+Tab 出口（普通审批窗上方没有可聚焦控件；第三方 `approval.view.*` 顶替件若在预览区放可聚焦控件，其 Tab 顺序暂不可达——已知限制）；卡根 Tab 兜底——确认钮/卡容器上的 Tab 回当前选中行，不出卡。确认钮仍是鼠标件，键盘用 Enter，与 ZCode 相同。
  3. **提问 Tab 围栏**：选项 Tab/Shift+Tab 循环「选项 + 自定义输入」（ZCode 同款）；卡容器 Tab 进/回可选行；自定义输入与页脚由卡根兜底在卡内所有可聚焦件之间循环（Shift 反向、首尾相接），把 ZCode 页脚漏口一并堵上——Tab 不出卡。底部提示补「Tab / ↑↓ 移动」。
  4. **左列表「等待确认」**：`SessionSummary.pendingInteraction?: { kind: "approval" | "question"; count: number }`；服务端 `list()` 对在订会话从投影行汇总（最早一条的 kind + 当前挂起总数；历史/未挂载会话无 pending——待处理只可能存在于活进程，重启收口会投影成 invalidated）；`onAppend` 在 `approval/asked`、`approval/decided`、`approval/invalidated`、`question/asked`、`question/settled` 五类事件前后比对投影摘要，**挂起集真的变了才发** `sessions.changed`（自动 decided——规则 allow / 只读默认放行 / hook / full——没有配对 asked，不改变徽标，不发）；会话行渲染「等待确认」徽标（ok 色；count > 1 时数字跟在文案后）。
- **理由**：D-088 的焦点守卫只防 RAF 抢输入焦点，没防用户主动移出——高亮与光标分家是最直接的「键盘坏了」观感；边界放行会让 Tab 在可选行走完一圈后直接落到卡外，和 ZCode 的循环模型相反；左列表缺口让用户切走后彻底失去待处理感知。四条都按 ZCode 行为层对齐，并把 ZCode 自身的页脚漏口一并堵上。
- **代价**：确认钮不再能靠 Tab 到达（Enter 确认 / 鼠标点击；与 ZCode 相同）；`sessions.changed` 新增交互出现/收口触发（列表重载仍 250ms 去抖 + 单飞，频率 = 审批/提问状态变化，不进流式管道）；`SessionSummary` 多一个可选字段（旧客户端忽略）。
- **非目标**：不抽共享 IME helper、不改提问卡无预选/点选语义；不做模态化（拦的是 Tab，卡外鼠标仍可操作）；不做 AskUserQuestion 自动结束倒计时与暂停（ZCode 有，本仓无 auto-resolution）；不把 pending 持久化到磁盘（仅活进程）；不改 `settleApproval` / `settleQuestion` 形状与乐观摘卡/回滚。
- **备注**：落点 = `plugins/web-ui/src/parts/approval-card.tsx`（moveSelection / Tab / 卡根兜底 / 首帧焦点兜底）、`parts/question-card.tsx`（Tab / `trapTabInCard`）、`locales/zh.ts`（`sessions.awaiting` / `question.keyboardHint`）、`parts/session-list/row.tsx`、`packages/protocol/src/server-events.ts`、`packages/server/src/session-registry.ts`；测试 = parts.test（焦点回归 2 例 + RAF 停摆 1 例 + focusin 转投后 ↑↓ 跟随 1 例 + 提问 Tab 1 例 + 列表徽标 1 例）+ server.test（审批/提问列表字段与 `sessions.changed` + 自动 decided 不发信号 1 例）+ e2e（↑ 移出焦点回归 / Tab 循环 / 徽标出现与摘除，并入 D-088 命名用例）+ 文档 = 本条 + D-067/D-088 现状注 + tools-approval §3.4 + interfaces SessionSummary / 列表信号 / 审批卡条 + web-ui README。**活体（R206，Agnes 真 key）**：旧挂起审批卡首帧焦点原落容器，刷后落选中行；↑ 从说明框移出焦点回拒绝行、Tab 循环/说明框 Tab 回选项实测；左列表在另一会话可见「等待确认」并在收口后消失。IAB 页 `document.hasFocus()=false`，物理键不进页面，活体交互用页面事件驱动；真键盘路径由 e2e（Playwright 真 Chromium）覆盖。
- **审查补正（同日）**：① Esc=拒绝在默认焦点下曾失效——座位内全局键守卫把**任何** `<button>` 都排除，而首帧焦点正好落在选中选项按钮上，选项行自己的键位又没有 Escape 分支；改为按钮排除只对 Enter 生效，Esc 对卡内按钮照常拒绝，补「默认焦点按 Esc」单测。② `sessions.changed` 曾按事件类型无脑发，自动放行路径（无 asked 的 decided）会让 read/glob 每次调用都重载列表；改为 append 前后比对挂起摘要，变了才发，补 server 单测。③ 左列表徽标只覆盖 live 会话（重启收口走 invalidated 投影，历史会话无 pending）——本批既定语义，不是缺口。

## D-090 OpenCode Go 接入：会话头、目录数据与 effort-only 思考档（R207）

- **状态**：已定 · 2026-11-25 · 用户活体验收 OpenCode Go 报 `PROVIDER_ERROR Request is missing x-opencode-session` 后逐层取证拍板（「只用 models.dev 就行了吧？」）；✓ 同日落码。
- **背景**：用户在 Henira 配好 OpenCode Go（key 有效、baseUrl `https://opencode.ai/inference/go/openai/v1`），发消息 1-2 秒即回网关 400「missing x-opencode-session」；同时思考档置灰。三个独立缺口：①该网关要求每请求携带稳定的会话头；②仓库兜底快照是旧数据（42 模型、无 endpoint、无 reasoning_options），而 models.dev 实时 v1 已有 44 模型的全部字段；③形状表没有 opencode 族，数据齐也置灰。
- **取证（只读，不抄码）**：
  - **网关要求**：报错原文指向 console/go 文档；opencode 客户端每次模型请求都带 `x-opencode-session`（值 = `SessionAffinity` = `parentID ?? fork.sessionID ?? id`，缓存路由用）与 `x-opencode-session-id`（原始 id），见 `packages/core/src/session/affinity.ts`、`model-request.ts:321-333`；ZCode 客户端按 host `opencode.ai` + path `/zen/go/v1` 精确匹配后注入（值 = 会话 id 去内部前缀），`apps/zcode-cli/packages/adapters/src/model/opencode-session.ts` + `runner-attribution.ts:64`；按 provider id 前缀注入也是可行路径，但本仓不采用（provider id 用户可命名，可能指向自建代理）。两家共同点：值只要「每对话稳定」。
  - **数据在哪**：实时 `https://models.dev/api.json` 的 opencode-go 已带 provider `api`、44/44 模型的 `reasoning_options`、23 个 `interleaved`——Henira 的运行时刷新管线一直在读（用户缓存 `model-presets.json` 实锤）；仓库快照是过期地板砖。models.dev v2（`/experimental/v2.0/api.json`）多一层「逐模型协议」：opencode-go 44 个里 29 个 chat-completions、7 个 anthropic messages、8 个 responses/generate-content。
  - **参数形状**：opencode 的 openai-compatible 路径只走 `openaiChat`（`variant.ts:90-93`）：effort → `reasoning_effort`；toggle / supported-only 模型在该协议下**不给选择器**（返回空），不造开关参数。
- **决定**：
  1. **会话头**（协议 + 适配器）：`LlmRequest` 加可选 `sessionId`（不透明，只供厂商路由/缓存头，适配器不得作语义决策）；loop 每次请求传 `session.header().id`；plugin-llm 按 **baseUrl** 判定注入 `x-opencode-session`——host `opencode.ai` / `*.opencode.ai` 且 path 前缀 `/zen/go` 或 `/inference/go`，Zen（`/zen/v1`）、自建代理、相似域名一律不发（会话 id 是敏感标识，不能按用户可命名的 provider id 发）。缺 sessionId 不兜底假身份（loop 恒有 id，真缺就显性失败）。**不按 OpenCode 的根会话 affinity**（fork 共享缓存收益归后续；用自己的 id 已满足「稳定」）。
  2. **目录数据**：快照按现有脚本重新生成（endpoint / reasoningOptions / interleaved 全带）；仓库快照是离线兜底，运行时刷新优先。**非 chat 模型隐藏**：models.dev v1 无逐模型协议字段（**2026-11-25 修正：此判断有误——v1 的模型级 `provider.npm/api/shape` 就是逐模型协议字段**），按 v2 取证的 15 个 id 建静态投影表，快照 / 缓存装载 / 运行时刷新三处同剥（旧缓存不复活）；等 v1 补协议字段（或换 v2）后删表。**不引** models.opencode.ai 或 OpenCode 的 catalog 文件。
  3. **思考档**：形状表新增 `effort-only` 族（provider 前缀 `opencode-go`）：只有模型数据带 effort 档才出档位；toggle / 空 options / 缺省一律置灰（与 OpenCode 自家 openai-compatible 行为一致，不发无证据的开关参数）；参数映射 = `reasoning_effort` 直传，off 不发。
- **理由**：三条腿各管一段——models.dev 管「有什么」、形状表管「怎么发」、适配器管「发给谁」；厂商知识只有一个住处（适配器/合同层），loop 与配置层零厂商名。按 baseUrl 而不是 provider id 判会话头，避免把会话标识发给用户自建的同名代理。
- **代价 / 已知失真**：`xhigh` 并入「高」（五档词表不含该值）、`none` 值丢弃（与 off 同效）——保真需扩词表，独立小决策；15 个非 chat 模型由静态表维护（目录更新后可能多出新的不可调模型，需随快照刷新复核）；fork 不共享根会话缓存 affinity。
- **非目标**：OpenCode Zen（`/zen/v1`）支持；接 responses / anthropic messages 协议（本仓 llm 适配器只讲 chat completions）；通用 provider 自定义 headers 配置位（等第二个真实需求）；models.opencode.ai v2 目录；进程级 UUID 兜底。
- **备注**：落点 = `packages/protocol/src/llm.ts`（`sessionId`）、`packages/protocol/src/reasoning.ts`（`effort-only` + `levelsFromValues`）、`plugins/loop/src/step.ts`、`plugins/llm/src/session-headers.ts`（新）+ `provider.ts` + `service.ts`、`packages/config-loader/src/dictionary.ts`（不可调投影）+ `scripts/update-models-dev-snapshot.mjs` 产物；测试 = protocol reasoning 矩阵（effort/toggle/空/none-xhigh 映射）+ plugin-llm 头判定矩阵（两路由命中 / Zen 不命中 / 自建不命中 / 归一 / 缺 id 不发）+ loop 多步会话 id 不变 + config-loader 快照与刷新双投影。
- **活体（2026-11-25，真 key 走 serve 链路）**：①头修复实证——同一 baseUrl 从网关 400「missing x-opencode-session」变为正常回复（`deepseek-v4.1-flash` 落账 content + usage）；②目录实证——`/api/providers` 显示 29 个 chat 模型、capability `effort-only`、`minimax-m3`/`qwen3.8-max` 等已隐藏、Space Bunny 档位 `关/低/中/高/最高`、toggle 模型置灰；③Space Bunny 被网关拒绝「isn't included in OpenCode Go」——套餐范围，不是协议问题；④思考内容：off 档稳定有 reasoning_content 落账（36 字），带工具的高/最高档网关**偶发**把思考塞进正文且偶发错答（同一请求体直连复现；无工具请求稳定返回 reasoning_content；UA / `x-opencode-client` 似有影响、样本小）——上游路由行为，本仓不修，见 50-open 挂账。
- **修订（2026-11-25 同日，R207 修正批）**：用户活体发现目录可选 `space-bunny` / `step-5-preview-free`，选中必被网关拒。逐字段核对 models.dev v1（`packages/core/src/schema.ts` 442 行 + `translate.ts`）后推翻决定 2 的两个前提：
  - **v1 有逐模型协议字段**：`model.provider.npm`（该模型走哪个 SDK/协议族）、`provider.api`（模型级 baseUrl）、`provider.shape`（responses/completions）。15 个手写 id 恰好是「模型级 npm 覆盖」的投影（6×`@ai-sdk/openai` + 7×`@ai-sdk/anthropic` + 2×`@ai-sdk/google`）——静态表删除，判据改数据驱动。
  - **`status` 标了已下架**：opencode-go 44 个里 13 个 `status="deprecated"`，与网关 `/models` 拒收的 13 个**集合零差**；非 deprecated 31 个与网关 chat 清单 31 个**集合零差**。网关语义 = 下线；厂商（deepseek-v4-flash、claude-sonnet-4-5）的 deprecated 仍可用——只对 `opencode` / `opencode-go` 生效。
  - **决定修订**：快照按 v1 schema 保真（`type` / `toolCall` / `status` / `limit.input` / `inputModalities` / 模型级 `sdk,api,shape`；`reasoning_options` 三型含 `budget_tokens`）；目录可见性 = ①`type` 缺省或 chat ②`toolCall ≠ false` ③模型级 sdk 无覆盖或 =`@ai-sdk/openai-compatible` ④`shape ≠ responses` ⑤网关 deprecated 下线。快照 / 缓存装载 / 运行时刷新三处同投影。
  - **缓存形状门（审查补修）**：缓存信封加 `version: 2`。旧缓存（无 `status`/`type`/`sdk` 字段）合并后会让投影判据失效——离线启动时 13 个下架模型复活；读到非第 2 代缓存直接丢弃（文件删除），快照兜底，refresh 成功后重写。
  - **结果**：opencode-go 44 → 19 个可调，与网关 `chat-completions` 清单严格相等；`step-5-preview` 在、`space-bunny` / `step-5-preview-free` 不在；厂商 deprecated 不误删。
  - **教训**：三次「最后一米」丢字段（endpoint → reasoning_options → status）同因——裁剪发生在快照生成（按当时 UI 需要）而不是投影层。快照层按上游 schema 保真，裁剪只住投影层（有测试兜住）。

## D-091 上下文压缩：计量住 loop、压缩住外圈插件、四层一次交齐（R208）

- **状态**：已定 · 2026-11-26 · 用户裁定「一次做到位」（不切交付版本）后四层落码；设计页 [compaction.md](./20-architecture/compaction.md)（工作稿，含 §16 实施回写）。
- **背景**：会话撞窗口即废——溢出落一条看不懂的 `PROVIDER_ERROR`，下一条照样溢出，出路只有 fork 或新开会话；`contextWindow` 在引擎里没有消费者，`loop/pre-step` 只写在文档里、代码从未派发；usage 落账时被收成两个字段（cache / reasoning 明细丢失）。旧压缩文档参数经源码核对有误（「窗口 × 0.8」不成立）。
- **取证（四家源码 + 真 key 采样 + 真实账本定标）**：检查时机（每步请求前）、阈值按即将请求的模型、usage 锚点 + 锚后估算、摘要请求与主循环同形、工具对永不拆、溢出后保留原始错误、连续失败熔断——dsh / OpenCode / ZCode 结构来源，闭源产品补预警线与溢出解析；估算器用 93 份真实账本 / 934 对可比步定标为五类码点计价（数字最贵），回放估算不低于实际 97.8%、中位高估 21%；四端点采样确立 usage 口径（`prompt_tokens` 含缓存命中）、摘要请求形状（工具表 + `tool_choice:auto` + 同思考档）、三种超限形状（①输入超窗 ②输入 + max_tokens 超窗 ③max_tokens 参数错）与静默截断端点。
- **决定**：
  1. **计量与阈值住 loop/protocol，压缩住 `@henira/plugin-compaction`（外圈、进默认预设、可停用）**：谁发请求谁保证请求装得下（I-14）；停用插件后余量显示与输出封顶照常。停用后带压缩事件的账本照常打开（`compaction/*` 由 session 包注册为基础事件，写时标 `ignorable`）。
  2. **阈值**：`window = contextWindow ?? 128K`，`上限 = min(window, 观测上限)`，`reserve = clamp(floor(上限×15%), min(8K, 上限/4), 64K)`，压力线 = 上限 − reserve，硬线 = 上限 − 1K；输出基线 = `min(maxOutputTokens ?? 32K, 观测输出上限)`；摘要预算 = `min(20K, reserve − 2K)`；保留尾 = `clamp(12%, 4K, 32K)`。主请求只在 `0 < 剩余 < 基线` 时带 `maxTokens`。
  3. **触发**：每步 `loop/pre-step` 压力检查（≥压力线压缩）；`loop/request-failed` 溢出兜底（压缩后原步重发，最多两次：模型摘要 + 无模型阶梯）；手动（闲时立即、忙时排队到步边界）。
  4. **摘要**：与主循环同形（同模型 / 工具表 / 思考档 / 会话头；整段表面 + 末尾一条用户指令，装不下先裁尾部）；四档降档（尾部 → 工具结果头尾摘录 → 头部后一半 → 后 35%），先估后发；成功判据 = finish stop + 正文非空 + 无工具调用 + 摘要小于被遮蔽量；替换 = 一条 `user/message{source:"compaction", surfaceOp:replace}`，写后核对返回类型。
  5. **失败语义**：压力阶段失败非致命（可见 warning，主请求照发）；连续失败 3 次 / 快速回填连续 3 次熔断（活态横幅，手动成功解除）；无模型阶梯把工具结果超长的整步单元替换为 `compaction-digest` 摘要；到达硬线拒绝发送（`CONTEXT_UNCOMPACTABLE`，致命）；截断嫌疑（读数不涨 / 涨幅不足一半）单次提示，连续两次且持平才学成观测上限。
  6. **手动入口**：余量面板按钮 + 说明输入（≤2000 码点）+ REST `POST /api/sessions/:id/compact` + SDK `compact()`；响应 `{state:"accepted"|"queued"|"skipped"|"rejected", reason?}`；停止 = 输入栏停止钮（`LoopService.interrupt` 广播 `compaction/stop`）。**现状注（D-092）：手动压缩已改为队列意图；`accepted`/`queued` 只代表入队受理，停止只中断在途压缩、不撤销排队项。**
  7. **呈现**：输入栏 14px 圆环（进度 = used÷size，栏内无数字；预警转 warn 色）；面板含精确/估算、按来源分段、缓存命中率（≥78%）、距压力线 N%、手动压缩；压缩行四态（自动随回合折叠、闲时手动挂 `m-…` 维护回合、独立成格），摘要默认折叠；替换记录不投影成用户气泡；非致命错误不进回合正文。
- **理由**：计量放 loop 是「停用插件后保护仍在」的唯一摆法；压缩行为放外圈插件守 P8；替换用单事件 = 原子性天然成立（崩溃不留半截）；摘要同形保前缀缓存；先估后发是对会静默截断端点的唯一可靠防线（厂商报错不能当发现超限的手段）。
- **代价 / 已知限制**：摘要质量只能靠真会话人工核对；四档降档的实际效果与摘要请求首发成功率待多端点真 key 验收；67% 的模型缺输出上限、1430 个声明低于 32K——封顶可能触发第③类，恢复 = 去封顶重发 + 记观测输出上限；观测上限/输出上限住进程内存，重启重学；`/compact` 文本命令仍等命令机制定稿〔D-092 修订：已随输入框入口落地，见 D-092 决定 5〕。**活体（2026-11-26，DeepSeek，测试脚本覆盖窗口 32K）**：7 轮真实对话跨压力线 → 1 次自动压缩 completed（before≈30K / after≈8.3K / omittedTurns=3），摘要保留纳入区事实并披露未纳入轮次；抓到并修掉浮点 `maxOutputTokens` 被 AI SDK 拒收的整型 bug。智谱配额 429、网关静默截断/溢出兜底未在活体覆盖（单测/采样兜住）。
- **非目标**：旧工具结果日常微压缩（另立默认关闭官方件）、预计算摘要、厂商原生压缩端点、部分压缩、会话记忆压缩、图片卸载、压缩后重注入（`compaction/applied` 已留口）。
- **备注**：落点 = protocol（`context-budget` / `context-meter` / `token-estimate` / `compaction` 槽 / `PreStepValue` / `RequestFailedValue` / `Row` / `SessionState`）、plugins/session（派生表面 + 滚动摘要修订 + 三个基础事件）、plugins/llm（错误判定表 + 状态/响应体 + 空 `onError`）、plugins/loop（计量器 + 缝 + 封顶 + 重发 + 硬线）、plugins/compaction（新包：选区 / 摘要 / 落账 / 无模型阶梯 / 熔断 / 手动）、server/sdk（REST + 门面 + 活态并线）、web-ui（圆环 / 面板 / 压缩行 / 横幅）；测试 = 协议预算/计量/判定表单测、session 滚动摘要、loop 缝/重发/硬线、compaction 选区/摘要/四层集成、web-ui 圆环/压缩行/横幅；活体验收待真 key（§7）。

## D-092 手动压缩改为队列意图：与消息同一条 FIFO（R211）

- **状态**：已定 · 2026-11-27 · 用户活体抓出「压缩中再发消息直接就发了」，对照 [zcode] 后拍板「直接做对做到位」；同日落码；同日修订入口（决定 5 修订注）。
- **背景**：D-091 把手动压缩做成了独立 RPC（`POST /compact` → `compaction.request()`）。它只认回合链忙闲：压缩中 `loop.isBusy()` 为假，新消息走「闲时直开回合」——用户消息先落账、回合先转忙，第一步请求在 `loop/pre-step` 处等压缩结束。用户可见语义错误：消息没有排在压缩后面，而是开了一个回合在压缩门口等。忙时请求的压缩又走插件私有 `queued` 槽，在**下一个步边界**执行——比队列里的消息更早，且不可见、不可删、不参与 FIFO。
- **取证（[zcode] 只读）**：
  - 输入意图 `kind: "sendText" | "sendGoalCommand" | "compact"`，每项带 `queueItemId` / `delivery{requested,admitted}` / `order{admissionSeq,queuePosition}` / `dispatch.state`——压缩和消息排队在同一条 CLI FIFO（`packages/shared/src/zcode-protocol-v4/input-intent.ts:95-107`、`snapshot.ts:212-251`）。
  - 压缩按钮与 `/compact` 文本走同一条 slash 分发：`compact` 是「可排队 input command，不走 CAS」，队列里显示成 `/compact`、可删除/立即发送、不可编辑（`packages/ui/src/v4/SessionPane.tsx:3703-3775`、`:5218-5237`、`ConversationQueuePanel.tsx:177,267`、`useComposerEditMode.ts:452`）。余量面板的压缩入口 = `parseV4VisibleSlashCommand("/compact")` → `dispatchSlashCommand()`（`SessionPane.tsx:5218-5237`）——与在输入框敲 `/compact` 再发送是同一条提交路径；解析 = 去首尾空白后取首词（大小写不敏感）`compact`（`packages/ui/src/v4/slashCommands.ts:43-61`）。
  - 可执行裁决表：`running + text/goal/compact → enqueue`；`compacting + text/goal → enqueue`；`compacting + compact → reject`；`completed + compact → 进入 compacting`；`held queue + compact → 追加队尾`；压缩完成即按 FIFO 继续消费（`packages/formal-proof/src/model.ts:484-575`、`:857-885`；`docs/conversation-protocol-declaration.md:229-236`、`:525-535`；用例 F01–F09 见 `docs/conversation-session-case-catalog.md:769-777`）。
  - 行为实证：手动压缩中发文本/`/goal` 只入队、重复 `/compact` 弹「已有压缩任务正在运行或排队」、压缩完成后自动续冲（`packages/desktop/test/e2e/conversation-session/context/conversation-session-compact-actions.test.ts:108-160`）。自动压缩是系统前置维护，不占用户队列（`autoCompactIsSystemTurnPrefix`）。
- **决定**：
  1. **手动压缩 = 队列意图**：`QueuedPrompt` 加 `kind: "prompt" | "compact"` 与 `instructions?`；手动压缩与普通消息共用 `queue.json`（版本 2，旧 v1 条目按 `prompt` 读）和同一条冲刷链。自动压缩不变，仍是 `loop/pre-step` 的系统维护。
  2. **准入**：`CompactionService.request()` 只做校验/去重：已有压缩在跑或已排队 → `rejected{compaction-in-progress}`；否则一律 `LoopService.enqueueCompact()` 追加队尾。队列空且冲刷链不在跑 → 入队即消费（响应 `accepted`）；有回合/队列非空/冻结 → `queued`。删掉「忙时登记、下一个步边界插队」的私有 `queued` 槽——中途请求的压缩严格排在已有消息之后。
  3. **消费**：冲刷链按队头类型派发；`compact` 交给压缩插件注册的 `registerCompactWorker()` 执行（`withActive("manual")`、维护回合 id、不挂回合头）。`completed` → 继续下一条；`skipped`（历史不足）→ 同样继续，并广播活态 `compaction/skipped` 供界面就地说明（消费时才知道的结果走活态，不走受理响应）；`failed`/`interrupted` → 剩余条目原位冻结（`queuePaused`），显式「继续发送」才恢复（[zcode] F07/F09）。压缩插件缺席时队头 compact 丢弃并广播，不悬死队列。
  4. **排序与中断**：`send()` 在压缩期间一律入队（冲刷链活着）；停止钮只中断在途压缩，队列原样保留并冻结（取代旧「停止 = 全停」）；`promote` 支持 compact 项（中止当前回合、立即压缩，再续队列）；`steer`/插话只对 prompt 项生效。
  5. **界面——手动压缩只从输入框出去**：余量面板的「压缩」与熔断横幅的「重试」只做一件事——把 `/compact` 交给输入框（宿主门面 `prefill({ text })`——M3 起的空实现，本批接线：只回填不发送；草稿为空才回填并聚焦，已有草稿不覆盖，面板就地提示），**不自己发**。用户在输入框点发送（或回车），走与消息同一个 `submit()`：首词 `/compact` 识别为压缩意图（其后为说明，可空），经 SDK `compact()` 入队；其余草稿照旧经 `prompt()`。被拒 / 请求失败 / 未启用 → 草稿回填 + 输入栏行内原因（与消息发送失败同一套，不静默清空）；历史不足在消费时被跳过 → 插件广播 `compaction/skipped`（活态）→ `SessionState.compactionNotice` → 输入栏就地说明、不回填（受理响应只有 `accepted` / `queued` / `rejected`；首版把 `skipped` 留在受理响应的类型里却从不返回，用户看不到任何反馈，同日修订补上）。排队卡把 compact 项画成 `/compact` 行（可删除、可立即发送、不可编辑）；压缩中发送键文案 / 占位与忙时一致（「排队」）；余量面板在「有压缩已排队」时显示已排队态、不再给入口。**修订（同日）**：首版落码的入口仍是余量面板按钮直发 REST、`/compact` 文本命令被列进非目标——队列那一半对了，入口那一半没动，仍是旁路；按本条重落。
  6. **队列落盘串行化**：`PromptQueue` 的每次落盘排进同一条写链（链上每一拍序列化当时的 `entries`）。此前各写各的——冲刷链摘条目的落盘与并发入队的落盘交错时，Windows 上后到的 rename 会撞前一个的替换窗口（`send` 因此抛错、冲刷链半路死掉把条目吞掉），落盘内容还可能是旧快照。「压缩入队后立刻发消息」把这条老竞态从偶发变成了必现（本批两条 D-092 测试连挂），同批修掉。
- **理由**：队列是「未来用户意图」的唯一权威；压缩是维护意图，不是带外特权。压缩与消息分两条通道会同时坏掉两件事——输入会插到维护意图前面（用户截图），以及压缩会插到已排队消息前面（私有 `queued` 槽）。同一条 FIFO 让「一次只跑一个 active work」从两个模块的默契变成队列的机械保证。
- **代价 / 已知限制**：`queue.json` 形状升级（v2，向后兼容读）；手动压缩的响应不再代表最终结果（`accepted`/`queued` 只代表受理，`skipped`/失败在消费时呈现）；停止不再撤销排队中的压缩（用户要取消得在排队卡删除，或恢复后自行停止）；压缩插件缺席时残留队列项被丢弃（持久队列跨插件启停的边角）。
- **非目标**：`/compact` 之外的 slash 命令、命令菜单与补全（命令机制整体仍未定稿；本条只接 `/compact` 一条首词解析）；自动压缩进队列；ZCode 的 held-queue「清空/保留」发送确认框；排队项编辑（compact 不可编辑；prompt 编辑沿用现有回填+删除，不引入冻结锁）；输入框已有草稿时把命令叠在草稿上或暂存草稿（不覆盖、不暂存，提示先发送或清空）。
- **备注**：落点 = `packages/protocol/src/loop.ts`（`QueuedPrompt.kind/instructions`、`enqueueCompact?`、`registerCompactWorker?`）、`plugins/loop/src/queue.ts`（v2 持久化/兼容读）、`plugins/loop/src/service.ts`（分型冲刷、冻结、promote/steer 守卫）、`plugins/compaction/src/index.ts`（入队式受理、worker 注册、删私有 `queued`）、`packages/server/src/session-registry.ts`（队列投影带 kind）、`plugins/web-ui/src/parts/queue-panel.tsx`、`composer-state.ts`（`submit` 首词识别 `/compact`、`prefillRequest` 回填）、`composer.tsx`、`context-usage.tsx`、`packages/web/src/host.ts`（`prefill` 接线——D-085 门面挂账销一件）、`packages/protocol/src/loop.ts`（`COMPACT_COMMAND` 常量：队列项文本 / 入口 / 首词识别同一来源）；测试 = loop 队列分型/冻结/promote/持久化、compaction 受理与重复检查、server `/compact` 排队与状态投影、web-ui 排队卡与发送文案、入口交输入框与 `/compact` 提交；活体 = 真 key：点「压缩」→ 输入框出现 `/compact` → 点发送 → 压缩中发消息 → 入队 → 压完自动执行。

## D-093 压缩行摘要展开 = markdown 预览（R214）

- **状态**：已定 · 2026-11-27 · 用户拍板（「那就预览。复制原文不要。」）；✓ 同日落码。
- **背景**：压缩行展开区原用 `<pre>` 直出摘要原文（等宽字体 + 代码底），`##`、列表、围栏等 markdown 标记按字面显示。摘要由模型按 markdown 产出，是给人读的回执，不是排障 dump；用户对照后确认要预览形态。
- **决定**：
  1. 展开区走宿主 `renderMarkdown(row.summary)`（与正文同一套 `.henira-md` 排版与代码高亮），不再用 `<pre>` 原文。
  2. 不提供「原文 / 复制原文」入口（用户明确不要）；代码块自带的复制钮属 markdown 既有行为，保留。
  3. 展开区限高内滚（`max-height: 360px`），长摘要不把对话顶走。
  4. 折叠/展开形状、标题行（触发因 · 状态 · 前后用量）、meta 行与错误行不变。
- **理由**：四家参照里摘要在会话流内就地展开（dsh 可展开标记 / opencode 分隔线下方全文），没有弹窗先例；渲染成预览与正文同语言，限高解决长文高度问题，弹窗只会为一个低频只读回执引入 overlay/焦点/滚动锁成本（讨论见同日记录）。
- **非目标**：不改弹窗/右栏、不加复制钮、不改压缩行标题与状态、不动投影与协议。
- **备注**：落点 = `plugins/web-ui/src/parts/conversation/rows.tsx`（`CompactionView`）、`plugins/web-ui/src/styles/conversation/45-compaction.css`、`plugins/web-ui/src/parts.test.tsx`（renderMarkdown 调用断言）；活体 18923 刷新后展开既有压缩行核对。

## D-094 空 assistant 不进派生历史：修 Kimi 切换后 400（R215）

- **状态**：已定 · 2026-11-27 · 用户活体报告（切 Kimi 256K 触发自动压缩后 `[invalid_request_error] ... role 'assistant' must not be empty`）；✓ 同日落码。
- **背景**：会话里曾有一次 agnes 空完成（`assistant/message.content: ""`、`finishReason:"stop"`、无工具调用）落账。切到 `opencode-go/kimi-k2.7-code` 后，自动压缩保留了这条消息（替换区间只到 seq 1485，空完成在 1621），Kimi 在请求 messages 的第 39 位（派生表面 `seq 1621`）拒收空 assistant。压缩本身没有制造空消息，只是把它留在保留尾段；问题在派生层把「无可见内容」的 assistant 当成正常历史。
- **取证（[zcode] 只读）**：ZCode 核心投影按存储内容删除无可见内容的回复（孤立 reasoning、signed-only、纯空白都算），前后两条 user 消息照常保留在请求里——`packages/desktop/test/e2e/conversation-session/history/conversation-session-anthropic-reasoning-history-replay.test.ts:173-215`（`assistantMessages(emptyRequest)).toHaveLength(0)`、两条 user 都在请求里）。
- **决定**：
  1. `deriveSurface` 末尾剔除 `role:"assistant"`、`content.trim() === ""` 且无 `toolCalls` 的表面条目；工具轮正文为空但有 `tool_calls` 的保留。
  2. 剔除发生在派生层而非 llm 适配器：同一份表面同时喂请求、摘要与计量器，空消息不属于「模型历史」的语义一致；旧账本无需改写，下一次请求即自愈。
  3. 不删账本事件（审计事实保留）；不在本轮补「空完成即报错/重试」的 loop 行为（另批）。
- **理由**：provider 对空 assistant 的容忍度不一（agnes 接受，Kimi 400）；让最底层的派生规则统一产出「可发给任何 provider 的历史」，比逐家适配器打补丁稳定。ZCode 同位置同做法。
- **非目标**：空完成的重试/可见错误（ZCode 有 retry；另批）；空 user 消息清理；改动 `toAiMessages`（派生层已保证）。
- **备注**：落点 = `plugins/session/src/derive.ts`（末尾过滤 + 头注释）、`plugins/session/src/derive.test.ts`（空/纯空白/只有 reasoning 剔除；工具轮保留）、`docs/20-architecture/session.md` §4；活体验收 = 受影响会话重新发一句确认不再 400。

## D-095 空完成自动重试一次；二次仍空 = 错误行收尾（R216）

- **状态**：已定 · 2026-11-28 · 压缩收尾小批（D-094 非目标转正，用户选定该批）；✓ 同日落码。
- **背景**：`runStep` 对空完成零处理——`content: ""`、`finishReason:"stop"`、无工具调用的响应照常落一条空 assistant 行、回合 `completed`，用户看不到任何输出（D-094 事故的源头形态 seq 1621）。派生层剔除（D-094）只兜住模型历史，没补「用户看得到什么」。
- **决定**：
  1. 空完成（正文空白 + 无 `tool_calls` + `finishReason:"stop"`，reasoning 有值也算）**原步重发一次**：与溢出监听器重试（`retries`，上限 2）并列的独立计数器 `emptyRetries`，互不挤占；重试重写 `request/header`（审计自然留痕），`consumeOnce` 自带清零累加器。
  2. **二次仍空** = `EMPTY_COMPLETION` 错误行收尾：走既有 failure 通道（落 `error` 事件 + 广播 + 回合 `endReason:"error"`），**不落空 assistant/message**；错误行翻可行动中文（`error.emptyCompletionHint`），原文折叠保留。零新事件类型、零新回合词表。
  3. **不重试**：`finishReason:"length"`（思考吃满输出预算，同参重发无益——采样实锤的失败形态）、`"content-filter"`、正文空但有 `tool_calls`（工具轮合法形态）；`signal.aborted` 时不重试（掐流不是可重试错误，纪律 1）。
- **理由**：四家参照没有「空完成重试」先例（ZCode 只在投影层删除），这是本仓对活体事故的最小发明：一次重试覆盖瞬时性空回复（网络抖动 / 推理-only 停止），成本是罕见路径上的一次额外请求；二次仍空说明端点稳定产出空回复，报错比无声空白轮诚实——错误行有收尾（纪律 5），用户可直接重发或换模型。重试发生在结算前，只有最终尝试的 usage 落 `step/end`，计量锚点不受影响。
- **非目标**：429/限流自动退避（分类与压缩熔断已覆盖，无参照先例，挂账）；摘要器空摘要（`SUMMARY_EMPTY`）原地重发（F-4 不变：压力路径下一个步边界自然再试）；`length`+空正文的重试；空 user 消息清理。
- **备注**：落点 = `plugins/loop/src/step.ts`（while 循环结算前检查 + failure 通道）、`plugins/web-ui/src/parts/conversation/rows.tsx`（ErrorView hint 分支）+ `locales/zh.ts`、`docs/20-architecture/loop.md` §1；测试 = `loop-turn.test.ts` 四用例（重试成功 / 两连空错误行 / 工具轮不重试 / length 不重试）。同批顺带：观测输出上限接通摘要器（compaction.md §17 P3 残留销账，`ContextReading.outputBase` + summarizer `outputBase`）与四处过时注释更正（50-open ⑤）。**活体（2026-11-28 凌晨，32K 覆盖窗布景）**：DeepSeek / 智谱 / Agnes 三端点自动压缩 completed、摘要首发成功、`outputBase` 随读数透出；网关两条（溢出兜底、hy3 静默截断活体）仍欠——需 ~10 万 token 级输入，语义已被单测锁住。

## D-096 web 搜索/抓取插件族：web 服务件 + web-tools 工具件 + 双搜索 provider（R217）

- **状态**：已定 · 2026-11-28 · 用户拍板「先做搜索插件，发布晚点」（批 D 发布顺延）；✓ 同日落码（提前批，替代 M5 计划件 plugin-fetch）。
- **背景**：网络搜索能力全库为零（代码搜索 fs-search 已落码；抓取 fetch 是 M5 计划单件）。四家公开仓 + 逆向参考取证底账（opencode / dsh / ZCode / Claude Code 逆向，2026-11-28）：五家全是 `web_search` + `web_fetch` 两个独立工具；形状两派——托管型（ZCode/CC：客户端零实现，锁死特定 API 厂）与本地型（opencode 6 provider / dsh 3 provider；另一公开做法 = MCP 外挂挂搜索 server）。D-040 引擎零网络零厂商表 ⇒ 托管型不可采，本地型是唯一出路。
- **决定**：
  1. **三层结构与 dsh 同构（D-049 形状第三实例）**：`plugin-web` 服务件（占 `web` 槽：provider 注册表 + 选择 + 截断；**内置 http 抓取 provider 作缺省**——零凭据，第三方可另源顶替）+ `plugin-web-tools` 工具件（`web_search` / `web_fetch`，纯适配器）+ `plugin-web-search-deepseek` / `plugin-web-search-tavily` 两搜索 provider（普通插件，第三方同权）。官方件 23 → **26**（计划单件 fetch 被 web 族四件替代）。
  2. **契约（protocol/web.ts，SlotMap 扩 `web`）**：统一结果词表 `{url, title?, snippet?, publishedAt?}`（五家参照同词表）；**enablement 与 availability 解耦**——provider 缺席 ≠ 工具缺席，工具恒注册、执行期报可行动错误（缺 key → 指引 credentials.json；歧义 → 列可选项）；选择 = 配置 id（`plugins."plugin-web".options.searchProvider/fetchProvider`），缺省唯一可用者，配置未注册/不可用/多可用各自独立报错（无隐藏优先链）；**截断归服务层**（maxResults 封顶 + truncated 标记，provider 自身恒 false）。
  3. **安全姿态**：所有 web 工具输出**前置「外部内容不可信」声明**（提示注入第一道防线，[dsh] trust 同姿态）；http 抓取 provider = scheme 白名单 http/https、禁 URL 内嵌凭证、重定向手动逐跳 ≤5 每跳重校验、响应字节 5MB 闸、输出 200k 字符封顶、30s 超时、显式产品 UA；html→markdown（turndown + gfm）带 **512 层嵌套深度防护**（病态深嵌套降级剥标签，防同步转换卡死事件循环）。
  4. **权限**：两工具 `isConcurrencySafe: true` → D-039 默认放行层自动免问（roadmap「fetch 免问判定链测试覆盖」判据随本批销）；web_search / web_fetch 无任何判定链特例（与 read/glob 同通道）。
  5. **凭据**：deepseek provider 复用 LLM 侧 `providers["deepseek"]`（**零新增配置**）；tavily 用 `providers["tavily"]`（用户注册免费档手动添加）；provider 无 key = `available()` false，不打断装配；插件零 env 读取（D-013②）。
  6. **DeepSeek 原生搜索形状**：Anthropic 兼容 `/messages` + `tools:[{type:"web_search_20250305", name:"web_search", max_uses:3}]`（[dsh] web-search-deepseek 同形状；每次"搜索"是一次完整模型调用，max_tokens 压小 1024、60s 超时）；解析 `web_search_tool_result` 块 + text 块 `citations[].cited_text` 按 url 拼 snippet、url 去重、无结果块报结构化错误。
  7. **UI**：两张 keyed 卡 `tool.call.view.web_search` / `web_fetch`（官方自己消费自己开的缝，E5 语义）；静态行形状（结果由最终回答承载，grep 卡同哲学）——搜索卡 = 类别词 + 查询词 + provider 弱信息 + 条数徽章，抓取卡 = URL + HTTP 状态 + 字符徽章；`__meta.kind` 带外通道照 E5。
- **理由**：dsh 是「一切皆插件」的原型参考仓（用户点名），其 web 三层与我们 fs/shell 族一比一同构——不加新形状；截断归服务层与错误结构化保证 provider 可插拔而不漏语义；不可信声明是外部内容进模型上下文的最低防线（dsh 最完整，直接采纳）；内置 http provider 不拆包因零凭据零配置（dsh 拆包因其有代理路由配置面，我们 v1 无）。
- **非目标（挂账）**：DNS pin 私网校验、multi-query 并发合并（dsh）、format 参数（text/html）、random 轮换 + 429 冷却（opencode）、consent 门（opencode）、keyless 模式、更多搜索源（Exa/Perplexity/智谱——随需加 provider 即可，架构不改）。
- **备注**：落点 = `packages/protocol/src/web.ts`（契约）+ `context.ts` SlotMap、`plugins/web`（服务件 + http-fetch.ts）、`plugins/web-tools`、`plugins/web-search-deepseek`、`plugins/web-search-tavily`、`packages/config-loader/src/preset.ts`（清单 +4）、`packages/server/src/session-registry.ts`（四 case）、`plugins/web-ui`（两卡 + GlobeGlyph + zh 词表）；测试 = 四包 43 例 + approval 免问判据 + parts.test 两卡 + browser-e2e 真链用例（web_fetch 打本地靶离线 happy path + web_search 无 key 错误行 + 全程零审批卡）；interfaces.md §web 契约节同批落。官方件计数校正：已落码 15 → 19、目标 23 → 26（packages.md/plugins.md/interfaces.md 三处漂移 14/15/25 一并归一）。

### D-096 续：搜索源 UI 语义修订 + 行内填 key（R218）

- **状态**：已定 · 2026-11-29 · 用户对 v1 下拉三连纠偏（「自动（唯一可用者）”是自造烂词、「想要搜索必然有是哪家的」、缺 key 项必须给出路）后拍板形状；✓ 同日落码并隔离 HOME 活体回环全过。
- **决定**：
  1. **「自动」伪选项退场**：执行那一刻永远是具体某一家的接口在干活，「自动」不是真实模式——它只是"仅一家可用时代做唯一选择"，作为选项出现在下拉里是把实现细节漏进 UI。下拉只列真实源；可用源解析值由 `GET /api/web/sources` 新增 `resolved` 字段承载（sole-available 同款规则：已配置 → 配置值；没配且恰一家 → 那家；没配且零/多家 → null），引擎缺省逻辑保留但降级为内部兜底（装完零配置可用），界面永不显示兜底本身。零可用 → 触发钮占位「缺 key · 先配置」；多家可用且未选择 → 占位「未选择」（此时执行会报歧义错，必须用户拍板）。
  2. **缺 key 项 = 可点的灰项（action 项）**：点击不选中，展开行内填 key 表单（源 id + 密码框 + 保存/取消 + 提示行）——写 `PUT /api/credentials/:provider` 现成通道（credentials.json 0600 无回读面），deepseek 表单明示「与模型管理共用 key」，tavily 带注册链接。HeniraSelect 契约扩 `action` 形态（灰样式可点，与 disabled 区分）+ `valueLabel` 占位覆盖。
  3. **可用性现读（活体抓出的真缺陷）**：v1 provider 在装配时缓存凭据检查——设置页补 key 后老会话 `available()` 仍 false、`search()` 仍报「无 key」，与「保存后当场变白」的承诺矛盾。修正 = 契约 `available(): boolean | Promise<boolean>`（并集，第三方同步实现零成本兼容）+ `describeProviders(): Promise<…>`，两搜索 provider 改每次现读 `credential()`；`GET /api/web/sources` 走 session-registry/runtime 同步 await。
  4. **atomicWrite 首写兜底（活体抓出的第二真缺陷）**：全新 HOME 的 config/ 目录开机可能未建，credentials.json / settings.json 首写 ENOENT（模型管理连接同坑）——atomicWrite 写前 `mkdir recursive`，settings-store 新单测 4 例锁语义。
- **理由**：选项列表里不该有非选项的东西（用户原话「直接用那个显示的选哪个」）；看见是目的、选择是特权——单源/零源不该逼用户对假选项做动作；凭据可用性是文件系统事实不是装配期快照，「跟手」是模型管理批（modelCatalogVersion 广播）同款教训的 web 侧重演。
  5. **两卡可展开（R219，[dsh] 形状对照）**：web_search / web_fetch 行原为静态（`canToggle={false}` 无体）；照 [dsh] ui-tool web-row 开放展开——点行展体：搜索 = 有序来源列表（标题/域名安全外链 + snippet 纯文本 + 时间；链接只放行 http(s)、javascript:/data: 降级纯文本——SafeLink 同姿态）；抓取 = URL 外链 + HTTP 状态 + 截断标（**正文不进卡片**，[dsh] web_fetch 卡同口径——正文进最终回答）。数据全在 `__meta`（results/url/statusCode/chars）——协议/投影零改动；展开态走 ToolRow persistKey 记忆（虚拟列表滚走再回来不丢）。「右侧面板/弹窗打开」评估过：预览目标只有 workspace 文件/图片两种 kind，网页内容不在其列——**不新增预览目标种类**，行内展开即归属（弹窗阅读器=独立新功能未立项）。
- **测试**：settings-store.test 4 例（首写兜底 + 0600 POSIX 断言）+ server.test resolved 三态 + web 四包 available 现读/后补跟手用例 + parts.test 交互全链（无自动项/灰项开表单不选中/保存调 putCredential/tavily 变白后可选）+ 隔离 HOME Playwright 回环十断言（占位/无自动/灰项/表单展开/保存收起/当场变白/选中落盘/resolved/凭据在册/值不打印）。

### D-096 续：web 卡聚合分类 + 挂线缩进 + 摘要补齐（R221）

- **状态**：已定 · 2026-11-29 · 用户三次纠偏后定稿——「不聚合分类」「搜索顶头」「说好的摘要在哪里」；**样式基准 = ZCode（展开体挂线缩进，不是 dsh 的卡），dsh 只作内容参考（完整 URL / 标题下摘要）**；✓ 同日落码。
- **决定**：
  1. **web 类别进过程组**：`categoryOf` 此前只认 read/glob/grep（查阅）、bash/powershell（执行）、edit/write（修改）——web_search/web_fetch 返回 null：既不成组也不计数，还打断相邻组。现单列 `web` 类别（ZCode `ConsecutiveSummaryGroup` 同类汇总、[dsh]「已搜索网页并访问网页」阶段组的同形）：组头分开计数「已搜索 N 次，已抓取 M 页」（运行中「搜索/抓取」），组图标地球，≥2 折组规则与组内左导线照旧；组内行保持各自可展开（**不学 [dsh] 把多查询并成一行**——保留单次查询独立展开，ZCode 同为分列行）。
  2. **展开体 = 挂线缩进（ZCode 样式基准）**：搜索体、抓取体都套 `.henira-row-detail`（8px 边距 + 1px 竖线 + 16px 内距 = 25px ≈ 标题列），**不套 `.henira-tool-card`**（dsh 的卡不是我们的壳）；列表条距 10、封顶 280 就地内滚、摘要三行截断；抓取首行 = 完整 URL（等宽 + break-all）+ `HTTP 200` + 「内容已截断」（行上徽章仍「已截断」）；非 http(s) URL 降级纯文本（SafeLink 纪律）。“顶头”随挂线消失（此前序号 x≈29-30、截断注 24，标题列 49——活体实测）。
  3. **搜索摘要补齐（数据侧）**：deepseek 原生搜索每条只有 `url+title`（账本实锤），snippet 只在模型 `citations[].cited_text` 有值时出现——为兑现「标题下摘要」：协议 `WebFetchResult` 增 `description?`（http provider 抽 og:description / name=description，实体解码）；服务层在 provider 缺摘要时用抓取 provider 补 snippet，`WebOptions.enrichSnippets` 缺省开；有界——最多 8 条 / 6 并发 / 单条 3s 超时 / 失败留空（补齐是增强不是契约），provider 自带摘要（tavily）不动。
  4. **数据事实**：旧账本行没有摘要可补（补齐发生在搜索执行时），只对新搜索生效；deepseek 页缺 meta 描述时该条只剩标题。
- **理由**：用户点名「人家都做了」——分类聚合的机制与词表本就在（`buildProcessItems`/`statsLabel`/左导线，与 ZCode 同构），缺的只是归类；壳必须按 ZCode（缩进挂线，安静行），内容按 [dsh]（完整 URL、标题下摘要）——参考各取一段，不混；摘要缺口不能靠渲染变出来，只能在数据侧补。
- **备注**：落点 = `turn-items.ts`（WorkCategory/WorkStats/categoryOf/统计）+ `tool-group.tsx`（统计句/组图标）+ `tool-icons.tsx`（web→GlobeGlyph）+ `web-search.tsx`/`web-fetch.tsx`（挂线 + 完整 URL + 摘要）+ `zh.ts` 6 键 + `30-rows.css`（列表/摘要/URL 样式）+ `protocol/web.ts`（description?）+ `plugins/web`（extractDescription + enrichSnippets + enrichSnippets 选项）+ 三测试文件；REST/SDK 零改动。
- **测试**：turn-items.test 两例（search+思考+fetch 一组、单行不折组、混排计数互不打架）；parts.test 组头「已搜索 1 次，已抓取 1 页」+ 搜索体/抓取体在挂线壳内 + 链接文字 = 完整 URL + 「内容已截断」；http-fetch.test 元描述 3 例（og 优先/name 兜底/无）；index.test 摘要补齐 3 例（补齐/自带摘要不动与失败留空/enrichSnippets:false）；web-ui 255 + plugin-web 32。

### D-096 续：搜索请求参数对齐 + publishedAt 修正（R222）

- **状态**：已定 · 2026-11-29 · 用户「你说改不改」授权后落码；✓ 七门禁 + bundle 全过，活体两次搜索实测。
- **决定**：
  1. **publishedAt 三处修正**：deepseek provider 只在 `page_age` 非空时收录 `publishedAt`（此前 null 原样透传，模型可见文本出现 `Published: null`）；`web-tools` 的 `__meta.results` 补带 `publishedAt`（此前被丢掉，UI 日期行恒空）；`formatSearchResult` 仅在非空时输出 Published 行。UI 渲染不变（有数据即显示）。
  2. **deepseek 请求参数对齐 [dsh]**：baseURL 补 `/v1`（`https://api.deepseek.com/anthropic/v1`，Anthropic SDK 标准基址）、`max_tokens` 1024→4096、`max_uses` 3→5。动机 = 历史账本 141/141 条搜索结果零 citation 的系统性排查；改后两次活体搜索 provider 仍未返回 citations（7 条摘要逐字等于页面 meta 描述 → 全部来自 R221 摘要补齐），参数按 [dsh] 保留（无副作用；补齐兜底不变）。
  3. **补齐界不动**：最多 8 条 / 6 并发 / 3s；活体覆盖 3/8 与 4/8——缺的是站点因素（swissinfo 3s 超时、头条/百家号无 meta 描述、明报与 AP 403），不是预算不足。
- **理由**：publishedAt 是显示错误 + 脏文本（与参照无关）；参数对齐是排除系统性差异的最小实验，结果证明 DeepSeek 这代端点在此路径不给 citations，摘要只能由数据侧补齐承担。
- **备注**：落点 = `plugins/web-search-deepseek/src/index.ts`（默认值 + 非空收录）+ `plugins/web-tools/src/index.ts`（meta/格式化）+ 三测试文件；协议/服务层/UI 零改动。
- **测试**：provider 单测更新（端点 `/anthropic/v1/messages`、缺省 max_tokens 4096 / max_uses 5、`page_age: null` 不收录）；web-tools 单测（Published 行 + meta 含 publishedAt）；parts.test（meta 带日期时日期行可见）。全量 1103 过 1 跳；七门禁 + bundle 全绿。

### D-096 续：web_search / web_fetch 审查修复（R224）

- **状态**：已定 · 2026-11-30 · 两条工具链审查后修复（P1×1、P2×3 + 顺手 P3）；不改三层架构与显式 `web_fetch` 私网策略。
- **P1 表格 colspan 放大**：gfm 按 `colspan` 数值补空列——200 字节 `<td colspan="100000">` 实测转出 1.8MB markdown，5MB 输入足以打爆堆；`web_fetch` 免问可直接触发。修 = turndown 自写 `th`/`td`/`tr` 规则忽略 colspan/rowspan（表头识别与无表头补行仍归 gfm table 规则）+ 转换前按 200k 字符截源（同时把 5.5MB 同步转换 692ms 压到前缀）。
- **P2 content-type 白名单**：只有 `text/html` 走转换，`image/png`/PDF/缺 content-type 全被 UTF-8 解码成乱码或原始标签。修 = `classifyContentType`（html：text/html、application/xhtml+xml；text：text/*、JSON/XML；其余含缺头结构化报错），校验在读取 body 前，二进制不下载。
- **P2 有效截断口径**：provider 承诺 200k，但宿主统一出口限量默认 2000 行 / 50KB，实际模型只见 50KB；`__meta.truncated` 仍 false、卡片字符徽章仍报 200k。修 = **有效口径以宿主出口限量为准**（200k 只作 provider 内部上限）；工具描述/文档同步；两张卡按 `meta.truncated || row.output.truncated` 显示「已截断」（R224 顺带修 204/无 body 误报 5MB 与 “Re-fetch is not supported” 假文案）。
- **P2 自动抓取面**：R221 摘要补齐让 `web_search` 自动 GET 搜索结果 URL，扩大了 D-096 之后的安全面（D-096 非目标只覆盖显式 `web_fetch` 的 DNS pin）。修 = enrich 只抓公网字面量地址（私网/loopback/link-local/localhost 跳过），`WebFetchRequest` 加 `allowPrivateNetwork`（缺省 true 保持显式工具语义，enrich 传 false，http provider 逐跳执行）；DNS 重绑定仍在 D-096 挂账。
- **顺手 P3**：Tavily 映射运行时收窄（数组/对象守卫、`null` 可选字段不收录、URL 去重——防 `Published: null` 在另一家重现）；`204/205/304` 按空正文结果；`web-tools` 的 `max_results` 测试改为断言真正传给 web 服务的值；interfaces §web 与 tools md 同步（available 并集、describeProviders、description?、number）。
- **测试**：`http-fetch.test.ts` 22 例（colspan/截源/204/content-type/私网识别）、`plugin-web` 39 例（enrich 私网跳过 + allowPrivateNetwork:false）、`plugin-web-tools` 7 例、Tavily 7 例、web-ui parts 210 例；全仓 1113 过 / 1 跳，e2e 46 过 / 1 跳，七门禁 + bundle 全绿。

### D-096 续：web 工具 P3 收尾（R225）

- **状态**：已定 · 2026-11-30 · P3-3（空结果 / 空 query / `max_results=0`）与 P3-7（Node 20.3 / 工具级超时）讨论后「修三挂二」。
- **空结果语义**：deepseek `mapSearchResponse` 区分两种零源：**无 `web_search_tool_result` 块** = 模型未触发原生搜索（协议异常，仍报结构化错误）与**有结果块但零条** = 正常空结果。此前一律按前者报错，会把「搜了没命中」误读成「搜索没触发」，且与 Tavily 的零命中正常返回不一致。工具层空结果文本改为与状态行同形（`Web search for "q" via <provider> — 0 results`），不再裸 `No results found`。
- **空 query 守卫**：`web_search` 执行前 trim，空串直接拒（`web_search: query must not be empty`）——不再透给 provider（Tavily 拿 400 / deepseek 白烧一次模型调用）。`web_fetch` 空 URL 已有 `invalid URL` 拒绝，不动。
- **`max_results` 越界语义保持**：<1 或非有限数回落缺省 8、>10 封顶 10；不加 schema `minimum`/`maximum`——宽容语义是刻意的（钳制而非拒绝），不为一轮模型试错把越界变错误。文档补明确说明 + 单测锁定。
- **Node 版本底线**：`engines` `>=20` → `>=20.3`（`AbortSignal.any` 自 20.3 起；4 处使用：`http-fetch` / `enrich` / 两搜索 provider），README 与 00-vision 同步。不 vendor 组合函数、不做 feature-detect 未测分支（20.0–20.2 已无保留价值，Node 20 线本身 2026-04 EOL）。D-001 的历史记录不动。
- **工具级超时不修（挂 50-open）**：管线 `defaultTimeoutMs` 全仓 `toolsPlugin({})` 从未配置；内置 web 链每条自带上限（fetch 30s / Tavily 25s / deepseek 60s / 补齐 3s），敞口仅第三方 provider 不守 signal。全局默认超时会误伤 shell/长任务，且现行管线超时只 `Promise.race` 拒绝、不 abort 底层（超时后执行变僵尸）；真做需协议 per-tool `timeoutMs` + 每调用子 AbortController 联动 `ctx.signal`，属引擎/协议改动，独立批再议。
- **测试**：deepseek「有块零条 = 正常空结果」1 例；web-tools 空/空白 query 1 例（含 trim 发出）、`max_results: 0` 回落缺省断言 1 例、空结果文案更新；全量门禁结果见提交记录。
- **备注**：落点 = 两 provider/tools 源 + 两测试 + `package.json` / `README.md` / `00-vision.md` / `web_search.md` / `web-tools/README.md` / `interfaces.md` / `50-open.md`；协议、服务层、UI 零改动。

## D-097 完成轮保留全部回答 + grep/glob 结果卡（R228）

- **状态**：已定 · 2026-11-30 · 用户对照 dsh / ZCode 实际输出后拍板「改吧」；✓ 同日落码。
- **决定**：
  1. **回答不折**：`TurnLayout` 从「一个 process + 一个 final」改为「工作段 / 回答段按真实顺序交替」——思考 / 工具折进「已工作 X」，assistant 文本（含中间回答、中断的半截回答）永远留在明面；回答行自带的思考挂进它前面的工作段，折叠时一起收起、展开时在原位出现。依据：dsh 默认 `foldedReplies:'all'`（`chat-settings.ts:33`）与 ZCode `assistantText` 在 `CollapsibleContent` 之外（`ConversationTurnGroup.tsx:752`）；我们此前只留最后一条，中间结论被藏。
  2. **grep/glob 结果卡**：行从静态改为可展开（有 `__meta` 才可点）；grep content 按文件分组（文件头可单独收起）+ 行号 + 命中 / 上下文分色，files / count 为路径 / 计数列表，glob 为路径列表；聊天流 8 行封顶（「… 其余 N 行结果」展开全量）；头行计数（files / glob 有真实总数写「显示 X / 共 N」，content 只有上限信号时写「N 处匹配 · K 个文件」+ 截断注）；整卡复制完整结果；meta 缺失 / 校验不过退回静态行。依据：dsh `SearchBlock`（chat 8 行）与 `search-row.tsx` 可展开；ZCode 为静态行（`canToggle={false}`），故只借 dsh 的信息结构、行外观仍按 ZCode。
- **理由**：功能参照 dsh、外观参照 ZCode（用户既定分工）；两条都是「信息已在账本、只是没渲染」，协议 / 工具 / 服务零改动。
- **非目标**：read 行内代码卡（保持 ZCode 静态行 + 预览）；dsh 四档「工作步骤展示」设置（折叠时机 / 保留回复）；结果卡头尾双段截取（先做头段 + 全量展开）。
- **备注**：落点 = `turn-items.ts`（TurnSegment / buildTurnLayout）、`turn.tsx`（分段渲染 / 工作段）、`search.tsx`（结果卡）、`30-rows.css`（搜索卡样式）、`zh.ts` 9 键、`turn-items.test.ts` / `parts.test.tsx` / `tool-cards.test.tsx`；协议 / 服务端 / 工具零改动。
- **测试**：turn-items 8 例（中间回答留外 / 思考挂段 / 以工具收尾不折 / 致命错误散行等）、parts.test 1 例（折叠态可见 + 展开后顺序）、tool-cards 5 例（glob / grep content / files / count / 8 行封顶 / 旧会话静态）；web-ui 265 全过。
- **样式收口（同日）**：结果卡底色改用 `--henira-card-surface`（light `#f2f1ed` / dark `#1f1f1f`，与代码块同温；纯白 `--henira-card-bg` 留给弹层/面板——ZCode 工具体用 tint、白卡只给浮层）；去掉 `.henira-tool-card` 的 `margin-bottom`，`.henira-work-group-body` 行距 8→4、去底边距，使节奏统一为「流级 20px / 工作项 4px」两档（ZCode `mt-5` / `gap-1` 同构）；搜索卡「复制」改 ghost 文本钮（不继承全局按钮边框）。落点 = 两个 tokens 文件 + `30-rows.css`；行为/测试判据零改动，活体明暗两套复看。
- **reasoning 归属修正（同日，用户活体指认「有些高有些少」）**：回答行自带的思考此前挂进**前一个工作段**尾巴（`flushWork(reasoning)`），展开后渲染成「上一工具 +4px → 思考 +20px → 它自己的文字」——思考视觉上粘给上一个工具、离自己的文字最远。修 = `TextSegment` 自带 `reasoning`（`WorkSegment.reasoning` 删除），折叠展开时渲染在**自己文字上方 4px**（`.henira-answer-block` 容器，块间仍 20px）；折叠收起时随折叠隐藏、正文留下。折叠判据同步：`before.some(work) || 任一回答段带 reasoning`（纯「思考+回答」轮仍可折）。落点 = `turn-items.ts` / `turn.tsx` / `40-turn.css`；测试 = turn-items 2 例（工具+回答 / 纯思考+回答）+ parts 顺序断言（思考先于自己的文字）；活体 = 「你好」测试轮几何实测（思考↔文字 4px、块间 20px）。
- **中间回答收进折叠体（R229，同日活体推翻第 1 条）**：用户用「只用 grep 和 glob、每步先报进度」实测多步轮后指认「自己改的啥玩意」——第 1 条照搬的其实是 dsh `foldedReplies:'all'` 档，多步轮收起后每步旁白（「第 N 步：查 X：」）全留在明面、其工具却收走，读作一串悬空承诺；旁白密集的模型下折叠等于没折。重读源码：dsh 另有 `'final'` 档（`chat-settings.ts:27`「only the final answer」），ZCode 每段只留 `visibleAssistantTextRow` / `latestAssistantTextRow` 在明面（`conversationTurnWorkSegments.ts:230`）、其余文本进 history 折叠——两家**有效**行为都是「只有最终回答留外面」。修 = 折叠收起时中间回答随工作段隐藏（`turn.tsx` 按 `index !== lastTextIndex && !open` 跳过），展开按原序现身；折叠判据放宽为 `before.length > 0`（中间回答也算可收内容，纯旁白+最终回答轮可折）；中断半截回答是末段 → 仍留明面；异常轮默认展开不变。落点 = `turn-items.ts`（判据+注释）/ `turn.tsx`（渲染）/ 两测试文件；turn-items 20 例 + parts 211 例全过。
- **间距查表制 + 卡体内滚（R230，同日用户追问「间距还是没变」「展开咋没滚动条」）**：R228 的「轮内主块 20px / 组内 4px」挂在**容器**上——旁白把工作段切成一段一行后 20px 刷满全轮、4px 档永不生效，展开轮读作 4/20 乱档（「有些高有些少」三轮同源病根，前两次修容器常量故无效）。改 = 展开体平铺进单个 `.henira-turn-flow`（`turn.tsx` 删 WorkBlock 壳），间距按**行类型**查表（`:where` 压零特异性、源顺序即级联）：过程行间 **4px** 恒定、回答块/散行（`is-text`）上下 **12px**、轮头下 **16px**、尾操作行贴流 16px、lead/兜底 20px——机制与数值全抄 dsh（`ChatView.module.css` "Process rows sit 4px apart; an Assistant response is separated from its neighbours by 12px" + 其官方测试 `turn-tail-spacing.client.spec.ts`；ZCode 同构 4/20）。思考仍贴自己正文（R228 归属不推翻，块内 4px、块外查表）。内滚 = 帽从「只有组才有」挪到**卡体必然存在**：`.henira-search-body` `max-height: min(400px,50vh) + overflow-y: auto + scrollbar-gutter: stable`（dsh 组体同值同款），组体 `16lh+120px` 统一成同值；展开全量后头行（N 个路径/复制）钉在卡顶、整页不再被撑长。落点 = `turn.tsx` / `40-turn.css` / `30-rows.css` / parts 测试 1 条结构锁；活体审计 = 展开轮相邻 margin 全集 {16, 12, 4} 无 20、38 行卡展开 pageH 只涨「8 行→400px」一段、`bodyScroll 834 / clientHeight 400` 内滚成立；1126 测试全过。
- **帽高定 240px（R231，用户对着 ZCode 实际使用后拍板「只改成240」）**：R230 初值抄了 dsh 组体 `min(400px,50vh)`，但用户的观感基准是 ZCode（预览体 `max-h-60`=240px，`ToolCallBody.tsx:109,129`）——400px 太高。改 = `.henira-search-body` 与 `.henira-work-group-body` 统一 `max-height: 240px`（内滚/gutter 不变）。坑复演：只跑 `web bundle` 没先根 build → web 吃 web-ui **旧 dist CSS** 伺服出 400px（R205「web-ui 改后先根 build 再 bundle」同坑第二次），补 `pnpm build` 后活体实锤 `maxH 240 / client 240 / scroll 834`。命令步（ZCode 展开第一屏的命令参数面板）拍板**不加**——dsh 摘要头行已含命令信息。
- **箭头归位（R232，用户活体指认「有些箭头在文字后面，有些在最右侧」）**：全站六种可展开头里五种箭头贴文字（轮头/组头/思考头/文件头 + RowShell），唯独 ToolRow 的箭头被 `henira-row-spacer` 钉到整行最右（R188 收口时顺手），且默认隐身悬停才显形——与其余形态打架。取证 = 两家箭头**全贴文字**（ZCode chevron 内联 `ToolSummaryRow.tsx:234` / 轮头 `gap-2`；dsh `margin-left:4px`）；显隐规则 = **工具行层悬停显形 + 展开常显**（ZCode `opacity-0 → group-hover:100` + `isExpanded→opacity-100`；dsh 组头图标槽悬停换装同思想），**轮头两家常显**（ZCode `opacity-70`/dsh 无隐藏）——我们现状恰好两条都对，只有位置错。改 = ①caret 挪到 spacer 之前（贴文字 8px，状态词仍由 spacer 钉行尾——R188 不推翻）；②`.henira-row-caret.is-open` 补 `opacity:1`（此前只旋转不管显隐，展开移开鼠标箭头隐着转）+ 基类补 `inline-flex/flex:none` 防挤压（与轮头箭头同款）。活体 = 箭头 x=文字末+8、默认 `opacity 0`→hover `1`→展开移开鼠标 `1`+旋转 90°、失败行状态词仍贴行尾（1276=行宽）；截图 r232-hover/-status。落点 = `row-chrome.tsx` / `00-motion.css`；211 parts 测试全过。

## D-098 v0.1.0 发布策略：fixed 单版本线 + changesets + 手工首发（R234）

- **状态**：已定 · 2026-12-01 · 批 D 开工前摸底（changeset 配置坏、26 包全 0.0.0 无元数据、npm 安装形态无 web 产物）驱动；首发发布由项目所有者执行。
- **决定**：
  1. **版本线 = 全仓 fixed 一个号**：`@henira/*` 全部包（含 private 的 examples / test-support）随同一条版本线走，v0.x 不拆组；首个 changeset 把全仓推到 `0.1.0`。依据 = dsh 同构实证（其 `release.yml` 注释「every package … all on one version」，`packages/core/agent` 与 `packages/bundle/base` 同为 `0.2.3-alpha.3`）。同仓同发同测的包拆独立版本号 = 假信息，版本差只表示「距上次改动多久」；1.0 后拆组再议。
  2. **工具 = changesets**（`fixed: [["@henira/*"]]`，glob 由 micromatch 展开；changelog = `@changesets/cli/changelog`）。四家参照均未用 changesets（dsh / opencode 自研发布，CC / ZCode 无发布流水线），选它是标准件与 fixed 语义成熟，不引自研发布机器。
  3. **v0.1.0 手工发布**：项目所有者本机 `pnpm release`（`scripts/release.mjs` 强制 npmjs registry，绕开本机镜像 `.npmrc`；npm 2FA passkey 在手）。CI `release.yml` 为手动 dispatch，**0.1.1 起用**（2026-12-02 起 = npm trusted publishing/OIDC：26 包均已绑定 `bluejad/Henira` + `release.yml`，工作流不再依赖 `NPM_TOKEN`，provenance 自动生成）；首发不把发布绑在 CI 上。
  4. **26 个可发布包统一元数据**：license / repository(directory) / homepage / description / `engines.node >=20.3` / `publishConfig { access: public, registry: npmjs }`；根 `LICENSE` 复制进每个包（npm 只收包内 LICENSE）。与 dsh 包元数据同形（其 `packages/core/agent/package.json:1-38`）。
  5. **web 产物随 server 包交付**：构建期 `packages/web/dist-web` → `packages/server/dist/web`；`locateWebDist` monorepo 优先、随包回退。**不新增 server→web 包依赖**——packages.md 规则 3 宿主互不依赖，「复用产物、不依赖包」是既有口径。修复 npm 安装形态下 `henira serve` 只有 API 无界面的缺口。
  6. **README = 根 README 双语单文件扩写**（安装 / 30 秒 demo / 能力 / 插件作者入口）；docs 不翻译（50-open「文档英文版时机」保持）。
  7. **安装语义定稿**：安装 = 版本目录在盘上（AI 写与用户手动放同义），v0.1.0 无 `henira plugin add` / 安装器 / 市场 / zip 导入；plugins.md 补「手动安装与卸载」章与「版本与兼容」小节（`engines` 前缀匹配语法写实）。重开条件见 50-open（M6 市场 / registry）。
  8. **范围**：不做 Docker 镜像、不做 bundle 分层、不建市场（均见 50-open 2026-12-01 裁决）。
- **理由**：首发要的是「装得上、跑得起来、文档自洽」；版本/工具/发布权三件事一次定死，后续 0.1.x 只做内容。手工首发把 2FA 与回滚都留在人手里，CI 自动发布等第一轮真实发布暴露问题后再接。
- **落点**：`.changeset/config.json` + `.changeset/v0-1-0.md`；`scripts/sync-publish-metadata.mjs` / `release.mjs` / `pack-all.mjs` / `copy-web-dist.mjs`；`.github/workflows/release.yml`；`packages/server/src/server.ts`（locateWebDist）+ `web-dist.test.ts`；26 包元数据与 LICENSE；`README.md`；`plugins.md` 定稿审（手动安装 / 版本兼容 / 状态模型 / 计数）；`interfaces.md`（defaultPreset 18 条 id-only / PluginInfo）；`packages.md`（30 包）。
- **测试 / 验收**：七门禁 + bundle + e2e；`pnpm changeset status`；`pnpm pack:all` 26 tarball 清单（无 `workspace:` 残留、LICENSE 在内）；干净目录装全量 tarball → `henira serve --mock` 出 index.html + mock 回合；`npm publish --dry-run` 验元数据；真 publish 后 `npx @henira/cli@0.1.0 serve --mock` 冒烟已通过（2026-12-01，UI 200 + mock 回合）。

## D-099 任务族裁剪：三件砍成两件（todo + goal），plan 退场、jobs 维持 backlog（R235）

- **状态**：已定 · 2026-12-13 · 用户与助手多轮讨论后拍板（todo/task 合一、plan 砍、goal 新增、jobs/schedule 维持 backlog）；**纯决策批，零码零测试**——todo / goal 两份设计文档未起草，本条只定名单与形状边界。
- **背景**：M5 任务族原规划三件（tasks / plan / todo，D-041；D-049 拆为 tasks 服务件 + plan / todo 工具件；plans/ tasks/ 文件住处见 D-063 与 data-directory §2.2）。用户以自身智能体使用经验质疑三件必要性，随后四家对照 + 行业演进调研佐证。
- **取证（四家 + 行业演进，2026-12-13）**：
  - **dsh**：todo / plan / goal 独立包（另有 jobs / schedule）——分得最细的一家，但「tasks 持久主线」在四家里均无直接同构物（ZCode 的 task-facts / task-groups 是产品级会话任务账本，桌面/跨端对账用，非模型清单）。
  - **Claude Code**：只有 TodoWrite（清单）+ Plan Mode（**交互模式非服务**）。Claude Code 团队成员 bcherny（2026-12 公开）自认：「plan mode has always been a prompt — it has never changed the toolset… plan mode was useful, and is no longer useful」。
  - **OpenCode**：只有 todowrite 工具形态。
  - **Cyrene-Agent**（开源 harness，2026-08 设计文档）：显式删除 LangGraph Plan 体系（Planner / Replanner / TaskPlan 全移除），「不再有 Plan 和 Todo 两套 source of truth 并存」，todo 升格为 Agent State 由模型经 update_todo 工具维护。
  - **行业两派收敛同点**：plan 作为**机制**在退场（Claude Code prompt 技巧退场、Cyrene 删除双真相源）；plan 作为**普通 md 文件**存活（GitHub Spec Kit / AWS Kiro 的 plan.md / tasks.md 即文件形态）。
- **决定**：
  1. **plan 退场——不做任何形态**（无插件、无服务、无专用工具、无将来服务化口子）。功能被现有机制全覆盖：批量批准 = `ask_user` 现成提问卡；先批后动 = 现有 `permissionMode` 按次绑定（D-080）；计划文本 = 模型经 fs 工具写普通 md；批准事实落账 = approval 现有 decided 通道。**计划多版本历史 = 伪需求**（用户经验裁决：实际开发只向前、不对即此刻纠正、无「回到某版计划」动作；且会话账本天然已记全部往来，另立版本表 = 第二真相源）。原 D-049 的 plan 工具件取消。
  2. **tasks + todo 合一为一件，更名 `plugin-todo`**（D-041 的 "tasks" 名弃用）：一种会话级持久清单，**无 scope 双轨**（收回回合级自动失效设想——Claude Code 单清单不分 scope 实证多年无污染，「开新活先清桌面」是模型内化行为，机制化 scope 反引入回合界定时序竞态面）；「一条主线」规则保留（D-041 原判据）；「状态对不上时按日志重建」判据保留。更名理由：`TodoWrite / update_todo` 形态在训练数据海量存在、模型先验最强；"task" 与 subagent 域「任务正文」及将来 goal/jobs 语义撞车；竞品谱系（dsh / Claude Code / OpenCode / Cyrene）全部站 todo。
  3. **存储形态定账本事件**：todo 变更 = 会话账本 `todo/*` 事件一行，**不建独立文件/文件夹/旁挂 json**——**修订 D-063 与 data-directory §2.2 的文件方案**（`plans/index.json` + `tasks/<id>.json` 作废）。理由：会话账本底座（原子写 + fsync / 崩溃恢复半行截断 / 重放 / fork 前缀复制）成本已全额付出，旁挂文件 = 第二真相源；Claude Code 的旁挂是「无逐事件账本底座」逼出的将就，非更优。重放 = 全账本顺序扫描（工具调用事件交错不影响，key 去重最新者胜与 derive 同通道）；模型几百次工具调用不更新清单不会丢数据，只有「显示过时」的纪律面（工具描述纪律句 + UI 显示最后更新时间）。**回合打断不自动收口未竟条目**——「用户停了」≠「任务作废」，自动收口 = 编造事实（违反账实要真话，与 repairTime「不发明空洞时长」同原则）；新回合模型见面自行收口（工具描述/指引纪律句注入），「一条主线」规则兜底。
  4. **goal 新增一件（进 M5）**：独立语义不可被 todo 覆盖——自动续跑（目标未达成引擎自动开下一轮）、终局判定（completed / blocked / 轮数上限）、资源预算与熔断；结构参照 dsh goal 包（唯一参照家，取证义务比 todo 重），续跑预算 / 熔断参数自研（活体后定）。
  5. **jobs / schedule 维持发布后 backlog**：subagent 已覆盖「后台作业 + 完成通知 + 按 id 中止」全语义；无非模型后台负载的真实需求（D-023「无真需求不自研」模板第三次应用：无热加载→内核自研不加热插拔、无请求真需求→不造参数、无 plan 机制真需求→不建 plan）。
  6. **名单与文档同步**：D-041 二批名单经 D-091（compaction 提前）/ D-096（web 族四件替代 fetch）演化后，余量 = **todo + goal** 两件；D-041 / D-049 / D-063 中任务族相关段落以本条为准。packages.md / plugins.md / principles.md / interfaces.md 能力服务表 / data-directory.md 的任务族三包计数与 `plans/` `tasks/` 目录设计**随 todo / goal 设计文档定稿批统一改写**（「对应 interfaces 小节未定稿不落码」既有规矩；本条只立名单，不动五份文档以免半改状态）。
- **理由**：总纲 = 机制跟着真实需求走，不在零成本窗口之外付重构代价（M5 设计文档未起草 = 裁剪零成本窗口）；「模型执笔 + 账本当纸 + UI 念稿」与本仓 P1 对偶同一条哲学——todo 从 UI 效果升格为账本事实，与 Cyrene 的 Agent State 升格同向而底座更硬（逐事件账本 vs 整包 checkpoint）。
- **代价**：五份架构文档的任务族段落进入「已裁决待改写」状态，M5 落码前必须清账（见决定 6）；goal 参照系薄（仅 dsh 一家），设计文档需补「参照系无此物」式如实记录。
- **非目标**：偏离自动检测（hooks 族远期事）；计划版本化；todo 的 scope 参数；回合结束自动收口；独立 todo 存储文件；tasks 名保留。
- **备注**：落点 = 本条 + roadmap M5（名单与判据）+ 50-open 🟡 设计文档条目改写；后续 = todo / goal 两份设计文档新起草（M5 立项时）→ interfaces.md 能力服务表 / data-directory / packages / plugins / principles 五文档计数与目录统一改写（随设计文档批）。
- **修订（2026-12-13 同日，四家源码取证补强）**：todo / goal 四家实现实证后（dsh / OpenCode / ZCode 源码 + Claude Code 行为层），三点补定：
  1. **工具写入方式定死 = 全量重写**——四家零例外（dsh `todo_write` last-write-wins `todo/tool-todo/src/index.ts:177-194`；OpenCode todowrite 提示词原文 "Send the full list on every call; it replaces the previous one"；ZCode TodoWrite 事务先删后插全量替换 `todos.ts:30-47`；CC TodoWrite 同形），无一家做增量 op、无 id 字段（dsh 故意极简 types.ts:23-28）。决定 3 的存储 = 账本事件投影与 **dsh 完全同构**（`todo/write` 事件 append + 投影 fold 取最新 `index.ts:237,161-172`）。
  2. **防忘更新从纪律句升级为机械催更 cadence**——dsh 在 `agent/pre-step` 注入 `<system-reminder>` 默认 64 步间隔（reminder.ts:16-18）、ZCode 10 个 assistant 轮未用即提醒。间隔值设计文档定稿时拍板。
  3. **跨回合持久的补强件 = resume/新回合重注入权威态**（借 ZCode：`resume.ts:454-463` 把清单渲染成 "Current session todo state (authoritative)" 注入上下文）——解决持久清单的「新回合模型失明」。**记录一处与 dsh 的真实分歧**：dsh 的 todo 是回合内的（`turn/start` 投影清空 `index.ts:161-172`），本仓选跨回合持久（多数派：OpenCode 跟消息历史 / ZCode 持久 / CC 持久；且持久是 tasks 半边合并进来的原语义，回合清空会使合一失去意义）——机制层全借 dsh（事件投影 / 全量重写 / ≤1 in_progress 校验可选 / 催更 cadence），此处为唯一显式偏离。**goal = 结构全借 dsh**（armed 易失激活位 + 持久轮次预算账 + ≥3 连续轮 blocked + 每轮强制落盘检查点 + 重启降级 disarm，goal-round-driver/index.ts:146-221、goal/src/index.ts:241、tool-goal/index.ts:39；goal 与 todo 零数据关联，两件分开做的裁决策获实证支持）。

## D-100 系统提示 append-only 铁律：system/message 一次性写入，运行期状态改追加式 user/message

- **状态**：已定 · 2026-12-13 · 用户追问「系统块会不会把缓存命中率打死」后实测并拍板（删首次使用兜底 = 选 A；子智能体状态迁追加式 = 方案 1+2）。
- **背景**：todo 批收尾时发现系统块是缓存杀手。机制：llm 适配器把**全部** `system/message` 拼成一个 `instructions` 串（`plugins/llm/src/messages.ts:14-19`，注入点 `plugins/llm/src/service.ts:48,66`），它落在请求的**第 0 个 token 位置**——任何一条系统块增删改，其后整个对话按全价重算。
- **取证（真 key，40 份账本，会话内配对，已剔除压缩干扰）**：
  - 系统块写入后的首个请求 16 次里 12 次缓存归零（75%）；无写入的 370 次里 37 次（10%）；
  - 归因 11 × `subagents/state` + 1 × `subagent/agents`，累计 **1,175,168 token** 重算；最贵 `349,248 → 0`、`304,768 → 128`、`276,608 → 128`；
  - todo 三种注入（system 角色）7 次里 6 次归零；改尾部 user 消息后同场景 A/B：glm-5.3 27% → 91%/96%，deepseek-flash 0% → 77%（两回合间隔 60s，残差为 provider 缓存写入延迟——同会话无注入步骤亦可见）；
  - 参照系：dsh 尾部 `createUserMessage`（`todo/tool-todo/src/reminder.ts:163-175`）、ZCode 中段 system 一律降级为 `<system-reminder>` 包裹的 user（`runtime/helpers/provider-mid-conversation-system.ts:163-175`）——**没有一家把运行期提醒写进系统提示**。
- **决定**：
  1. **铁律**：`system/message` 是 append-only 的一次性块，只在会话首个 LLM 请求之前写定；**同名 key 刷新作废**——session.md 原口径「key 防重复（同名最新）+ 原地刷新」是错的（旧块从历史中间抽走、新块塞到末尾 = 改写指令前缀），已改写（§2.2 / §4）。
  2. **运行期状态正道**：追加 `user/message` + `source` 标记（投影白名单外 → 不产行、只进模型历史），或 `loop/pre-step` 尾部注入并以 `<system-reminder>` 包裹。**唯一例外**：压缩之后可写一次——替换区间已改写历史，缓存本来就要重算。
  3. **实现迁移**：`subagents/state` / `subagent/guidance` / `subagent/agents` 从 `system/message`（同名 key 覆盖）迁到 append-only `user/message`（`source` 三值）；压缩完成后**强制重发**状态快照（旧注记可能落在替换区间里被遮蔽，内容没变也要重发）；fork 剥离在三 key 之外补按 source 剥离。
  4. **删除首次使用兜底提示**（本回合 ≥3/6 次工具调用且无清单 → 注入）：判据是自研、四家无同款（dsh 纯语义 / OpenCode "3+ distinct steps" / ZCode 不写判据）；实测 5 次触发仅 2 次促成，且两次全在 deepseek-flash、三次空炮全在 glm-5.3。todo 的模型可见机制收敛为三件：常驻系统块 + 回合重注入 + 催更。
- **理由**：前缀缓存按字节比，位置 0 的任何改写都是全局代价；append-only 让前缀只增不改。用户裁决：**文档不对就改，不要继续错下去**——错的不是某个实现，是 session.md 那条鼓励改写的规则。
- **代价**：追加式注记在历史里累积（多次派发/结算叠多份快照），由压缩回收；旧账本里的 system/message 快照仍按老规则重放（不改写历史，只改新写入路径）。
- **非目标**：不改 compaction 的 replace 语义；暂不加缓存命中率闸门（先观察真实使用）。
- **备注**：落点 = session.md §2.2/§4、todo.md §5④/§11、subagent.md §5.7/§7.5/§9、interfaces.md #13、subagent-tools README、protocol（`TodoInjectReason` 去 first-use；新增 `SUBAGENT_*_SOURCE`）；验证 = todo 20/20、subagent service 28/28、session fork 11/11、全仓见交付报告。

## D-101 工种技能白名单裁剪语义：知情位（独立 key 裁剪目录）+ 强制位（skill 工具执行校验）

- **状态**：已定 · 2026-12-15 · skills.md v1.2 批 3 落码后独立盲审（P1×2 / P2×6 / P3×5）揭示 fork 组合缺口，所有者追认 v1.2 语义并拍板修复方案后成稿。
- **背景**：subagent.md 工种 frontmatter 预留的 \skills: []\ 字段批 1 只做了「字段识别」（known 集合收编不诊断，值被丢弃）；裁剪语义挂账 skills.md §7。skills.md v1.2 批 3 定稿落码：缺省不裁剪（子会话不新增注入目录，父目录块随 fork 复制语义随走）；声明（含空数组）= 子会话技能面 = 清单，两道独立强制——知情位 = 裁剪版目录注入（仅清单内技能 + 子代理引导句），强制位 = \skill\ 工具执行校验 \header.subagent.skills\ 清单外拒绝（不依赖注入在场）。流动链：\AgentKind.skills\ → \AgentHostCreateInput.skills\（解析终值，\ ools.allow\ 同哲学）→ 宿主写 \header.subagent.skills\（续聊沿用）→ plugin-skills 双消费。
- **盲审实锚（P1-1，活体级缺口）**：fork 子代理（subagent_fork）的账本前缀带着父的全量目录块（\skills/catalog\，fork 剥离表只有 subagent/guidance / subagent/agents / subagents/state 三 key）；裁剪块若复用主 key，\hasCatalogBlock()\ 被父块满足 → 裁剪块永不写入 → 模型看父全量目录、调清单外技能被工具拒绝——知情位与强制位打架。原文档「子块在后更具体、模型按子块执行」的取舍前提（子块存在）在该路径不成立。
- **决定**：
  1. 裁剪块用**独立 key** \skills/catalog.subagent\——与父全量块并存不互相压制，fork+白名单路径知情位真实生效；压缩吞裁剪块后按同 key 补写仍走裁剪清单。
  2. **不**把 \skills/catalog\ 加进 fork 剥离表——无白名单 fork 的「父块随走即继承」口径（skills.md §8④）不破。
  3. 过滤后空清单不注入（空目录无意义），强制位仍在——文档字面口径同此（「声明 = 注入裁剪版目录」补空清单例外句）。
  4. fork 子代理（subagent_fork，header.subagent 在场）受白名单约束；侧问 / 纯 fork 复制（仅 parentSession）无工种概念不受影响——文档三处口径统一（skills.md §7/§9.11、interfaces.md #30）。
- **理由**：dsh 无此物（其动态 scope 层承担同类职责——运行时按 agent 作用域过滤技能清单本体）；我们静态五级 + 账本前缀继承的结构下，过滤只能放注入侧追加 + 工具执行两处，属结合部自主设计（D-066 验收加倍）；盲审证明自主设计的组合场景必须配组合测试（原 +6 用例全 spawn 形态，fork+白名单零覆盖静默过门禁）。
- **代价**：子代理会话可能两份目录块并存（父全量 + 子裁剪，一次注入面略增）；独立 key 增加 keyed 块词表一项。
- **非目标**：不做 dsh 式运行时 scope 层过滤（清单本体恒全量）；不改 fork 剥离表；白名单不做通配符 / 排除语法（v1 精确 kebab-case 名平表）。
- **备注**：落点 = skills.md §4/§7/§8④⑦/§9.8/11/§10、subagent.md §6.2/§7.2、interfaces.md #30、protocol（AgentKind / AgentHostCreateInput / SessionHeader.subagent 三类型）、plugins/subagent（agents.ts 解析 + dispatch 透传）、双宿主（session-registry / runtime header 形状与构造）、plugin-skills（catalog key 参数化 + index 三分支 + tool 校验）；测试 = plugin-skills 16（含 fork+白名单回归锁与压缩裁剪补写）、server subagent 10（景 E 宿主 header 写入端到端）；活体证据见 skills.md §10 批 3 评审修行（会话 A/C seq 锚）。

## D-102 命令交互定稿：prompt/action 两 kind + 菜单回填不直发 + 提交展开直发（plugin-commands，M6）

- **状态**：已定 · 2026-12-15 · 所有者授权自主裁决（「你来写文档，按照正确来写……写好，自己审查，好了，进行功能开发」），设计文档 commands.md v1.1 独立盲审（P1×6 / P2×8 / P3×8）修订后落码。
- **背景**：50-open「命令怎么进输入框」悬置（菜单 / 补全 / 插入还是直接发送）；D-025 只定 CommandService 槽形状（list/expand 文本展开模型）未定交互；D-092 局部落地 `/compact`（首词识别 + prefill 回填不直发）。取证 [dsh]（服务端 handler 模型 + 客户端贡献两 kind + 菜单目录缓存）与 [zcode]/CC（commands/<名>.md 文本模板 + 提交时展开直发）两派。
- **决定**：
  1. **模型**：文本展开不翻案（D-025 既定）——命令 = 提示词模板（`commands/<名>.md`，`$ARGUMENTS`），不是 [dsh] 式服务端动作；`command/run` 审计事件不设（§8①）。
  2. **kind 扩展**：`CommandInfo.kind: "prompt" | "action"`——action = 客户端动作立即执行不发送（`/plugin` 官方 builtin：web-ui 内 name→门面硬表 `openSettings("plugins")`；无门面宿主过滤不渲染）；插件贡献 action v1 不设（§8②）。
  3. **交互**：`/` 起手弹菜单两区（命令 + 技能；子智能体区不做）；过滤大小写折叠；**菜单选中 = 回填替换整草稿为 `/名 + 空格` 不直发**（CC 同款，argumentHint 展示不校验）；**点发送 = 首词识别 → REST expand → 展开文本直发**（[zcode] 提交语义；发送失败恢复原始命令草稿）；action 恒立即执行不排队；`/compact` 特判先于命令表。
  4. **数据通路**：会话激活即预热拉取（提交路径需要表就绪——[dsh] directory warm 同构）+ 冷缓存提交时 await 强等待；空结果与失败结果不缓存（未装配会话回空表是「浏览不付装配成本」真话，挂载后重拉）；拉取失败两区缺席「无匹配命令」兜底。
  5. **接口形状修订 D-025/interfaces 定稿**：`list()` 同步化（装配期内存缓存，永不 reject——skills `list()` 同形）；`expand → string | undefined`（undefined 替代 reject，skills `get()` 同形）；`CommandInfo` 加 `kind`、去 `path`（服务端绝对路径对客户端无消费者）。
- **理由**：文本展开与 `commands/<名>.md` 内容包格式天然同构（[zcode]/CC 主流派），服务端 handler 模型适合 [dsh] 的内置六命令但不适合内容包模板；action kind 是 `/plugin` 的最小必要扩展（纯 prompt 模型装不下「打开管理面」）；回填不直发让用户看见命令名与参数提示（知情），展开直发让模型收到完整指令（[zcode] 语义）。
- **非目标**：插件贡献 action、独立命令目录、别名/命名空间、allowed-tools、命令审计事件、watch、子智能体菜单区（commands.md §8 全条登记）。
- **备注**：落点 = commands.md 全文、interfaces.md protocol 段 CommandService 小节（随批改写）、skills.md §7 菜单句修订、plugins.md §4 commands 行修订、50-open :15 销账；判据 = commands.md §9（1–11）。

## D-104 钩子读者件定稿：事件集七名单主 dsh + session/created 新缝 + 多监听者语义 + prompt 进站步判定 + Stop Veto 续跑 + config-loader 装载通路（plugin-hooks，M6）

- **状态**：已定 · 2026-12-17 · 所有者拍板「结构单主 dsh」（「其他好多都是主要参考DSH的，这个要不要也主要参考DSH的……行不行」→「写吧」→「盲审有问题就修复文档。修复之后就开始编码，编码之后自己进行审查」全流程授权），hooks.md v1.2 经 A/B 双路独立盲审（A 路 P1×3/P2×8/P3×9 + B 路 P1×6/P2×7/P3×7，含三处现状断言打假）收口后落码。
- **背景**：四家钩子源码取证（dsh hook-protocol 七件套 + 两桥 / CC 引擎与配置 / zcode 全系统 / opencode 模型对照）；plugins.md 钩子执行语义定稿（2026-11-12）多处与参照代码不符（超时 60s vs 参照 600s、4000 字封顶无参照对应、matcher 少字面量分支、SessionStart 生态名列了但缝面无「会话开启」缝、改写参数 dsh 系 parse-and-ignore）。
- **决定**：
  1. **结构单主 dsh**：codec / runner / matcher / merge / detached 五模块与 hook-protocol 逐条同构；事件集 v1 = dsh CC 桥七名（白名单外跳过 + 告警 = 对 dsh 静默的有意加强）；exit 2 语义单一（JSON 只在 exit 0 解析——dsh/[zcode] 同，CC「JSON 胜退出码」登记分歧）；`updatedInput` / `systemMessage` / `continue:false` 记录不兑现（dsh 上游 TODO 同步）。
  2. **session/created 新缝**：SessionStart 生态名的本仓落点——emit（detached），载荷 `{ sessionId, source: "startup" | "resume" | "fork" }`，发射点 = server session-registry `#mount` 三路径；不落 hook/* 账（回合外，dsh HP-events.ts 同构）。
  3. **多监听者语义**：waterfall deny/ask 短路下游（kernel 钉子④ + dsh 桥同构）——被钩子拦掉的调用不达 breaker 观测；bail 首个 Veto 获胜——熔断否决时 Stop 钩子不执行（钩子不能推翻熔断）。
  4. **UserPromptSubmit 进站步判定**：本仓 pre-step 无 claimed 增量（dsh claim 空跳过实语义 = 每次进站才触发）→ 触发 = 末条派生历史为进站 user 行；`PreStepValue.reject` 协议加法 = 零模型请求收口 `turn/end{blocked}`。
  5. **Stop 续跑 = bail `Veto.resume`**（breaker 同机、同回合内联续跑，turn.ts 既有通路）——不用 dsh 的 steer 机制名；不得同时 Veto + 入队（双续跑）。
  6. **装载通路 = config-loader 扫描**（mcp `readMcpSlots` 同款：坏 matcher 拒整文件、PluginState.hooks 摘要供 D-030 明示详情区）+ `PrepareResult.hooks` 馈送工厂——区别于 skills/commands 读者自扫，理由 = 明示需要装载期解析进管理面。
  7. **env = mcp stdio 同款清洗面**（`ShellRunSpec.envMode:"explicit"` 传清洗后父环境 + `HENIRA_PROJECT_DIR`；stdin/argv 两通道随批增补 shell 契约）——hooks 无逐次审批属 MCP 侧信道场景，与 shell 工具的「全量继承 + 审批链」双场景并存。
- **理由**：单主消除四家搅动（结构分歧逐条消失）；七名与缝映射全部有 D-027 既有缝对位，唯一缺口 SessionStart 立缝补全结构；现状打假三处（tools 两缝已发射、hooks 详情区不存在、shell 无凭据擦洗）全部以码为准修正并落进批次工作项。
- **非目标**：PermissionRequest / PostToolUseFailure 生态名、async / http / prompt / agent 钩子类型、信任审核流 / 内容级 digest 绑定、执行明细界面、续跑上限（hooks.md §9 十九条差异登记 + §10.5 十一条挂账）。
- **备注**：落点 = hooks.md 全文、interfaces.md（protocol 段增补 + fs/shell 段三通道 + `## hooks` 小节）、plugins.md §4 hooks 行与执行语义段修订、session.md §2.2 词表 +23、40-roadmap M6 判据细化、50-open serial 复评销账 + 批 C hooks 详情更正 + 新挂账、INDEX.md 加行；判据 = hooks.md §11（1–11）。
- **后续修订（2026-12-22，M7 整体审查批）**：**hooks 确认闸落地**——「信任审核流 / 内容级 digest 绑定」从非目标转正（v1 简形）：`hooks/*.json` 首次生效或内容变更须管理面「确认执行」放行（`settings.plugins.<id>.hooksFingerprint` 声明指纹，D-064 同形；未确认 = 明示区照列但**钩子不馈送、永不执行**，fail-closed；确认后随回合边界重挂并入；内容一变指纹失配自动重闸）。依据 = M7 安装口让钩子从「用户手写配置」（dsh 形状：钩子住 profile 指路的 hooks.json，非包内容，plugin-manager 无钩子审批）变成「AI 一次审批即可装进来的可分发内容」——暴露面变了；参照 ZCode workspace 钩子默认 pending_trust + 声明摘要信任库（workspace-hook-trust-cli.ts:41,118）。落点 = discovery.readHooksSlots 指纹闸 / server confirmPluginHooks + POST confirm-hooks / sdk facade+client / web-ui 插件详情确认钮（hooksConfirmed/Awaiting/Confirm 词三键）/ plugins.md §4 安全规则修订。

## D-103 钩子进站步改判 `step === 1`：首回合 UserPromptSubmit 漏触发（2026-12-17 活体补丁）

- **状态**：已改 · 2026-12-17 · 真 key 活体首回合复查发现后即修；D-104 第 4 条「末条派生历史为进站 user 行」的判据作废，以本节为准。
- **发现**：全新会话首回合事件序 = `user/message`（prompt）→ `turn/start` → todo（Planning discipline）/ goal（Goal discipline）追加 `system/message` → `step/start` → `loop/pre-step`；派生历史末条是 system，`last.role === "user"` 早退 → 首回合 UserPromptSubmit 不执行（活体会话 20 对 hook/* 账里首个 UPS 在第二回合）。mock 全装配可复现：修前首回合 LlmRequest.messages 无 UPS 追加的 system 块，修后出现在末位。反向：step>1 的 todo 提醒 / 插话（steer）/ veto 行也可能是末条 user，旧判据会误触发。
- **决定**：进站步 = `PreStepValue.step === 1`（turn.ts 逐回合自增：`let step = 0; step += 1`）；prompt = 从 `messages` 尾部回溯第一条（最后一条）`role === "user"` 行的 content（允许其后有 system 块）；`step !== 1` 或无 user 行 → 跳过；reject / additionalContext / 其余缝语义不变。`PreStepValue.step` 是既有协议字段，不改接口。
- **理由**：step 是 loop 回合骨架既有步号，语义正好 = 「本回合第几步」；不用解析派生历史 role 序列，system 块与后续步 user 行噪声天然排除。首回合 + 第二回合以真实 mock 请求 messages 复核；真 key 会话的 request/header `systemPromptHash`（ca7a… = 基础 system 块 + additionalContext 的 sha256）证明修复前的 UPS context 确实进过模型请求。
- **非目标**：不引入 claimed 增量语义 / claim 队列；UserPromptSubmit 不接 steer（保持「每回合至多一次」进站语义）；不改协议 / session / 其他读者件。
- **备注**：落点 = hooks.md §4.3 / §9③ / §13.9、interfaces.md hooks 小节 UserPromptSubmit 行、plugins/hooks/src/index.ts 判据、hooks.test.ts「step 1 末条 system 仍触发 / step 2 末条 user 不触发」。

## D-105 AI 创建插件工作流定案：包清单 npm 工程化 + 安装口两消费者 + 装配回执 + plugin-manager 管理件

- **状态**：已定 · 2026-12-22 · 讨论定案，M7 批落码（判据见 40-roadmap.md M7；dsh boot/plugin-manager 全实现层对照取证，2026-12-22）。**M7 落码期措辞校正（2026-12-22，随 653c1b7…ad92b8a 落码同步）**：决定 1 原文「engines 段住 henira 键」修正为上形——实装按 dsh 真形状（engines.henira 在 npm engines 对象），决定 7 落码补两笔实施事实：重挂 = **拆后建**（session.lock 排他写锁，先建后建两活 harness 必撞锁——活体测试实锚）、SessionStart 钩子软重启不重发（session/created 只真开档发射）。**2026-12-23 后续修订（D-107）**：决定 4 双创建技能合并扩面——plugin-creator 并入 **henira-doc**（答产品事实 + 创建同一入口），skill-creator 不变。
- **背景**：M6 判据②验收收官后，「AI 创建插件」从验收形态转产品功能。dsh 插件体系全实现层取证：安装 = inspect 预读 → engines 兼容门 → pnpm 事务（快照/恢复/expected 防调包）→ bundle 校验 → 激活；模型侧 `plugin_manager` 工具逐次审批升权，变更回执 `application` + `nextStep`（静态码表，dsh tools.ts:13-50）；创建知识 = dsh-doc 随包技能（AI 只写 workspace、永不手摸 profile）；行级开关 patch.ts:25-78 含 implied 无痕回落。项目所有者裁定：**包形状学 dsh（npm 工程），书架机器（pnpm/registry）不跟**；市场暂缓后期做；真替换另案按行级覆盖转正（M8）。
- **决定**：
  1. **包清单 npm 工程化**：插件包根清单从自造 plugin.json 改为标准 **package.json**——name/version/description 兼任 id/版本/描述（name 必须等于目录 id），Henira 专属字段两处——兼容门住 npm `engines` 对象的 `henira` 键（dsh `engines.dsh` 同款：npm 语义里 engines 就是运行时需求表，不另造键），ui / engine 段住 `"henira"` 键（dsh 其字段住 `"dsh"` 键同精神）；skills / commands / hooks / mcp / agents / ui / engine 七槽目录语义不变；**无双认**——plugin.json 形状作废不识别（在册 plugin.json 包仅验收测试件，全可弃）。
  2. **安装口两消费者**：新建官方服务件 `@henira/plugin-manager`（对齐 dsh 组织）承载插件管理——服务端口单一安装入口（v1 只收本地目录，来源接口留扩展缝），两个消费者：设置页「添加插件」按钮 + 会话内受控安装工具（AI 只写自己 workspace、工具搬运安装、逐次审批，禁手摸 HOME）；存量 plugins REST 改薄壳转发；装配（preparePlugins）留 config-loader 不动；管理件自保护（不可被自己停用/卸载/替换，先例=内圈五件）。
  3. **装配回执**：安装/装配结果经工具回执给模型——`application`（applied / failed / awaiting-confirm…）+ `nextStep` 码表（对齐 dsh 静态映射形状）；模型装坏包读到失败原因、装好包当前会话真用生效（装了就生效）。
  4. **创建知识双技能**（ZCode 分工）：**plugin-creator**（教造整包 npm 形状，现 skill-creator 内容迁入改写）+ **skill-creator**（瘦身，只教造单技能 SKILL.md——裸放 `.agents/skills` 外部根（D-020）或包内槽）。组织**方法论**照 dsh-doc 全 18 篇 + 修复技能亲读提炼（2026-12-22 全量补读，2026-12-22 项目所有者抓漏后补录；学原则不抄目录形状）：①**渐进披露三层**——薄入口（frontmatter 触发条件 + 查事实顺序 + 「任务 → 读哪篇」表，按需读单篇不全文加载）→ 一页纸交付工作流 → 细节分篇互相指路不复制；②**交付纪律**——最小可跑版先行、**装完的包本身即首个预览（禁先做 mock 壳/预览页/截图脚本；mock 页截图不是验证）**、安装回执定生死不看日志猜、修到能用即收工禁投机变体、交付报告三件套（位置 / 验证状态 / 每次省略的解释）；③**读/写两态显式声明**——技能开头声明「加载不授权改文件，设计/审查只读」；④**降级路成文**——管理工具不在场时收尾好包目录引导用户走设置页「添加插件」，不许改配置来挣工具；⑤**模板 = 整包可拷的最小可跑件**（拷 workspace 改、禁原地装），模板每部件配「省略路径」教法；⑥**禁令必配替代路**成对出现；⑦排查知识住 plugin-creator 排查篇（不设第三技能——dsh 修/造分设技能的前提是其 semver 升级机器，我们没有）；⑧版本门方法论随篇落（写 engines 前先读宿主版本、修 range 不求豁免）。
  5. **书架保持纯目录**：`~/.henira/plugins/` 不 npm 化——不长 package.json/依赖表，装/卸不跑包管理器，包间无依赖解析；pnpm/registry 机器不跟（线上拉包被项目所有者明确排除）；安装口来源缝为将来预留，市场批立项时以分发形态重判（npm 仓库则届时 npm 化；索引+目录包下载则维持现状）。
  6. **市场暂缓**：D-019「不做市场」改「暂缓」，导入/同步管线禁令不变；版本豁免（无兼容声明机制前提）与会话内 @插件 引用注入均不进 M7；行级覆盖另案转正为 M8，ADR 随其设计稿立。
  7. **装了就生效（D-016 原话兑现，2026-12-22 项目所有者裁定「我们也需要做」热重载）**：生效模型从「新会话生效」（v1 装配妥协）改为「**轮询准备 + 回合边界重挂**」——内容槽（技能/命令）装完即时可见；引擎件确认卡放行后，**受影响的运行中会话在回合边界重建插件装配**（harness 整体重建 = 单会话软重启；会话账本/历史/身份不动；内核保持 D-011 静态装配契约不动——kernel 明文「use() 只能在 start() 之前」，无插件级选择性卸载原语；2026-12-22 复核勘误：本条初稿误引「内核 disposeTree」，实为 subagent 插件服务方法非内核件）。重挂安全性靠两条既有底账：①**回合边界应用**（无在飞工具调用即无悬空引用，D-016「悬空引用」异议以此接掉；dsh hmr 串行化 runExclusive 同精神）；②仓库第一性「日志是事实源、插件内存是派生缓存」+ 既有重启回放/对账机器（todo 账本重放 D-099、goal 重启不复活、subagent 崩溃对账）在软重启语义下直接复用（D-016「start 后不可加减插件」旧理由在 kernel 层仍为真，本修订不推翻它、绕开它）。卸载/停用/崩溃同样走重挂通路、回落官方、存量会话不断服（D-048 回落语义搬上活体）；dsh hmr 包（模块对比/驱逐/文件监视）为该问题域规模底账（我们以会话级重建绕开其复杂度）。
- **理由**：验收证明了链条，但产品故事断在反馈（模型盲装）与入口（逐文件写 HOME 十几条审批）；dsh 用现役产品验证「装 = 一次审批的工具调用 + 回执权威」的用户模型；npm 工程形状让 AI 以零学习成本的标准工程直觉造包、官方件与用户件格式层统一（P8 同权延伸）；书架不跟包管理器 = 不为不在场的服务（远程分发/更新/去重）付运行时代价（用户机器 pnpm 硬依赖）。
- **备注**：落点 = 40-roadmap.md M7/M8 两节、plugins.md §1–§7（M7 落码同步改写 + §7 行级覆盖骨架留 M8；§2.1「重开条件 = 随 M6 市场 / registry」为过期指针，随 §2.1 改写清掉）、data-directory.md §2/§7、50-open 回写、**interfaces.md 安装工具词表行**、**packages.md 新包台账 + 官方件计数 26 → 27 复写点同步**；D-017/D-019/D-029/D-048 各加后续修订行；钩子 ADR 原占位编号落地为 D-104（本文件 + hooks.md 引用同步）。

## D-106 行级覆盖定案：异 id 包按名盖官方贡献点（工具/服务）+ 确认卡带盖谁 + 结构性无痕回落（M8）

- **状态**：已定 · 2026-12-22 · 四件设计稿讨论定案（项目所有者授权实施者拍板三个设计点），M8 批待落码；判据① = 本 ADR + plugins.md §7.3 扩写（本日同批落册）。
- **背景**：M7 收官后「真替换」从 D-048 保留字拒装语义里另案转正（roadmap M8「行级覆盖」）。dsh 0.3.0-rc.4 补丁机器全实现层取证（2026-12-22，学方法论不抄结构）：补丁 = 声明式数据行（`PatchOptions`：按 id 指认目标、逐键覆盖后写赢、`insert` 插条、name 守卫失配跳过、目标缺失警告不炸），宿主装配时套用（`vendor/include/src/patch.ts` applyPatches）；分层合成 = bundle 层 → 档案补丁 → 家目录补丁 → 命令行 overlay；plugin-manager patch.ts:25-78 写前重算 implied 清理（冗余覆盖行删除不落盘）；bundle UI 带 `rows`（我插入的）+ `overrides`（我改了谁）盖谁投影（plugin-manager index.ts:1262-1291）；保护件 `readOnlyReason: management-required` / 不可唯一指认 `unaddressable`（index.ts:499-515）。**前提差异（不抄清理机器的根据）**：dsh 补丁行攒在用户共有档案文件（cordis.patch.yml）里，卸载会留垃圾行，才需要写前重算删行；Henira 补丁声明只住包内版本目录（D-024 不可变），删包 = 删补丁、settings 卸载已全键清（session-registry removePlugin:482-498）——无痕回落对本仓是结构性的，重算 = 重挂本身。
- **决定**：
  1. **声明形状**：补丁声明住包 package.json `"henira".patches` 数组（D-105 决定 1 预留缝兑现，discovery.ts:101 原注释），每项一目标二选一 `{ tool: 名 }` / `{ service: 槽名 }`——**按贡献点名指认**（「行」= 贡献点行，不是源码行）。声明必须兑现：声明 `{service:"goal"}` → 本包 ServiceDefinition.name 必须 = "goal"；声明 `{tool:"web_fetch"}` → 本包启动后必须真注册该名工具；不符 = failed + 告警。v1 **不做** config-only 变体（改官方配置已有 setPluginOptions + 重挂，M7 审查批落）。
  2. **可盖清单**：v1 只许盖**外圈官方件**的贡献点——服务槽目标 = 具名槽官方件（goal/web 等；todo 是匿名工具件无槽可盖，其工具走工具盖）+ 工具目标 = 外圈官方件工具；**内圈拒盖** = CORE_SLOTS 八槽（discovery.ts:342）+ plugin-manager 管理件的工具——管理面/内核面被盖 = 绕审批后门（dsh management-required 同语义）；**保护机制 = 注册归属**（kernel 每件 start 的 ctx 已绑 owner——harness.ts:63 ownerNameOf / :124 makeContext(entry.owner)，本决定只是把它暴露到工具注册携带归属，拒盖按归属判，不养会漂移的静态名单）。skills/commands/agents 照走 §7.1 同名链不进本机器；hooks/mcp 各有指纹闸；用户包盖用户包 v1 不开（留缝）。
  3. **覆盖裁决**：两包争盖同一点 → 第二家整包 failed + 告警「目标已被 xxx 盖」（不做 dsh 逐键 last-wins 叠加——我们盖整个贡献点，叠加语义说不清）；目标不存在 → 补丁 inert + 告警、官方照供（dsh warn+skip 同语义，**fail-open 归官方**）。
  4. **应用机器**：服务盖 = 装配层换位表 `{槽名, 官方定义, 补丁包}`——官方定义剔除 = 该官方件**整件退位**（名下工具/事件监听随定义退场，D-049 换服务件语义同源；不是「只换服务保留工具」）、补丁包顶上，补丁包 start 抛错走 D-048 回落循环时**换位表同时撤销**（session-registry:1356-1389 现成回路）；工具盖 = 注册表**双挂起**——官方与补丁包对目标名的注册都先挂起不落表（官方被盖不抛 DuplicateToolError、补丁包不抢跑），启动完核验：官方注册过 → 补丁包实现落表（applied）；官方从未注册（被服务盖拉下/目标本非官方工具）→ **patch ≠ add**：补丁包注册一并丢弃、工具缺席 + inert + 告警（补丁声明不产生新工具，与装补丁前世界一致）；补丁包未注册 → failed 声明未兑现 + **回放官方注册**（防「盖空」）；核验落表撞第三方同名词（极端）→ patch failed + 回放官方 + 告警点名第三方（v1 接受粗糙）。验证矩阵四格全文住 plugins.md §7.3。
  5. **确认与回执**：补丁包 = 引擎件 → 走 confirmedVersion 卡门（版本升级重弹，现成）；卡上加**盖谁清单**段（从 patches 声明现读，含拒盖/inert 标记）。**不设新指纹闸**——补丁实现住包内、同版本异内容安装口已拒（内容变更必须升版本），confirmedVersion 天然罩住；hooks/MCP 指纹是给包外执行体的，补丁没有包外执行体。`PluginChangeReceipt` 加可选 `overrides?: string[]`（盖谁清单）；nextStep 码表不添新键（复用 awaitingConfirm / appliedChange 两句）；SDK 嵌入运行时走 `appliedChangeRestart` 真话变体（补丁是装配重算段，只在重挂/新会话生效）。
  6. **事件盖 v1 不做**：监听器无名不可指认，盖事件 = 盖一个没有名字的东西，语义立不住；补法（内核监听器具名）登记为将来缝，roadmap 内容行同步「工具/服务」。
- **理由**：D-048 同 id 拒装封死了影子整包替换，但「换掉官方某一样东西」是真实需求（D-049 两级粒度的异 id 版）；按名指认 + 声明式数据 + 宿主装配时套用让覆盖成为纯装配事实——零盘上残留、零新信任机器（卡门现成）、零新生效时机（重挂机现成）；保护按归属不按名单 = 内圈件增删工具不产生漂移债。
- **非目标**：事件盖（见决定 6）、config-only 补丁、用户包盖用户包、官方 id 整包替换（保留字语义不动，判据③回归锁）、补丁逐键叠加 / 版本钉声明、市场 / registry 分发形态（随市场批重判）。
- **备注**：落点 = plugins.md §7.3（本批）、40-roadmap.md M8 内容行 + 判据①（本批）、interfaces.md 编号条目（随编码批落）；dsh 取证底账 = patch.ts / vendor include patch.ts / profile.ts / profile-context.ts / plugin-manager index.ts + operations.ts 全读（2026-12-22）。

## D-107 henira-doc 产品知识技能包：plugin-creator 并入扩面 + 挂载点词表知识侧 + 词表镜像对账闸

- **状态**：已定 · 2026-12-23 · 讨论定案随批落码（起线 = 项目所有者问「挂载点在哪里教 AI」；dsh-doc 教学相关七文件全读 + 2026-12-22 全量 44 文件底账对照清账后拍板）。
- **背景**：dsh 有 **dsh-doc** 产品知识总包——一个入口四件事（答产品事实 / 创建 / 审查 / 升级，18 references + 模板 + 升级技能）；我们只有 plugin-creator + skill-creator（创建一角），问「Henira 的挂载点有哪些、挂哪」AI 无处可查（词表全表只在架构文档 plugins.md §4 与代码 slot-vocabulary.ts，都不在 AI 创建时读的技能包里）。dsh-doc 对照清账五件：①它**无静态槽位词表**——靠活体查询（`cordis_inspect` 读运行中 `Slots.listSubTree`），我们没有等价物→静态词表 = 活体查询的替代位；②模板示范（decoration 模板真注册 `conversation.composer.dock`）；③摆放规则 + 禁忌成对写死（选有分配空间的槽 / 不读别家 DOM 估位置 / 不换 app 根 / 不追加 document.body）；④最弱机制原则（restrict < guard < waterfall < 整体替换）；⑤**教学文 / 底稿分家**（ui-plugin.md 13 行 vs subsystems/slots.md 306 行——同主题两份独立文档各司其职），技能包不复制产品文档。
- **决定**：
  1. **立 `henira-doc`**：一个入口两件事（答 Henira 本身的产品事实 + 教造整包）——原 plugin-creator 整体并入为创建侧（git mv 保历史），skill-creator 不动；审查 / 升级节不预造（等真实需求）。形状学 dsh 单入口：触发面统一，拆开则「问产品事实」不会想到加载创建技能。
  2. **知识侧首批 = `references/ui-slots.md`**：17 槽表（槽键 / 挂界面哪里 / 占位语义 single-list-chain-keyed / 官方默认件）+ 摆放规则（先答结果出现在哪 → 选有分配空间的槽；追加位够用不认领官方席；第一版守槽 flow）+ 禁忌成对 + 最弱机制原则 + 镜像声明。
  3. **教学文独立写，不复制 docs/20-architecture**（教学 / 底稿分家，dsh 同款）；**枚举类事实用对账测试保鲜**：`packages/web/src/slot-doc-sync.test.ts` 把镜像表与 `REGION_SLOTS ∪ KEYED_PREFIXES` 双向比对，漂移即红——这是「脚本保鲜」的 Henira 版，不造文档生成器。
  4. **模板补 `templates/ui-pack/`**（dsh decoration 模板同构）：零构建 ESM + `apply(ctx)` + `registerSlot("sidebar.right.tab", 具名组件)` 真注册 + 宿主 import map 供 react；tab 标签 = 组件函数名。
  5. **槽词表维护规矩「三处同改」扩「四处同改」**（slot-vocabulary.ts / plugins.md 词表 / interfaces.md slotKinds + henira-doc 镜像），镜像漂移由对账测试兜底。
- **理由**：dsh 敢不列表靠查活体，我们没有活体查询——静态词表是结构差异逼出的替代位，不是自造发明；版本定位免费（技能包与产品同仓同版发布，知识冻在技能包里天然跟版本走，无需 dsh 的 locate-docs 三路安装形态定位）；人写叙述类知识随批更新（plugin-creator 近期每轮同批改 pack-format 已验证走得通），枚举类靠测试锁。
- **非目标**：审查 / 升级节（等真实需求）、`cordis_inspect` 等价活体槽探查、文档生成器机制（对账测试已够）、docs/ 目录结构改动（零动）。
- **备注**：落点 = plugins.md §6.1 / §6.3 / §6.4、skills.md §5 标题行、interfaces.md 创建技能行、slot-vocabulary.ts 头注释、commands.e2e 技能行断言、`plugins/skills/skills/henira-doc/`（SKILL.md + ui-slots.md + 三创建篇 + 三模板）+ `packages/web/src/slot-doc-sync.test.ts`。

## D-108 附件批定案：图片 / 文件 / 文件夹上传——全附件入会话 attachments/、模型只收路径句柄按需 read

- **状态**：已定 · 2026-12-24 · 用户点名批次（50-open「输入面后续能力」真需求进场；四家取证后三轮裁决定稿）；设计页 [attachment.md](./20-architecture/attachment.md) 定稿。**✓ 已落码（2026-12-24 四批全 CI 绿）**：设计定稿 c814213 → 批 1 协议与存储 d23cab9（plugin-attachments 新官方件 26→27 + REST 三端点 + prompt attachments 透传链 + queue v4）→ 批 2 模型侧 de6516f（fs readImage sharp 降尺寸阶梯 + fence 附件区特例 + derive 句柄注入 + loop 装配水合 + AI SDK v7 file part）→ 批 3 UI 面 34495aa（composer 附件行 / `+` 菜单 / 粘贴拖拽 / 消息附件行 + 灯箱 / 预览桥 / `conversation.images` 官方画廊件）。**落码修正两处**：已发送判据 = 账本扫描（`attachments/<id>/` 前缀被任何 user/message 引用即已发送——无第二状态机，崩溃 / 重启 / fork 免对账）；决定 4 的 `conversation.images` 消费点从 assistant 行搬家到用户消息附件行（assistant 行无附件数据、缝此前零注册零数据 = D-107 turn.tail 同款假缝；件形状 `{ctx, attachments}`，官方画廊件注册为默认件、第三方可顶替）。
- **背景**：用户拍板做文件 + 图片上传。四家取证（dsh @e018ed8b99 / ZCode @82a618d4 / opencode @f42d8a81d / CC 行为层）后逐入口对照：粘贴图四家全是 base64 直发、无一家发路径；文件两家句柄 / 路径引用不给字节（dsh 句柄文本 + ZCode 路径引用双证）；呈现两派——附件 rail 不进文本流（dsh / ZCode）vs mention chip 进文本流（ZCode chip / opencode `[Image N]` / CC @）——后者才需要 Lexical 级编辑器。
- **决定**：
  1. **数据链**：全附件（图 / 文件 / 文件夹）经粘贴 / 拖拽 / 按钮三入口**当场拷进会话 `attachments/`**（草稿态上传，dsh 式先传后发，带进度 / 重试）；模型只收句柄文本（名 / 字节 / 摘要前缀 / 绝对路径 + 读指令）；**手打路径 = 原位引用不拷贝**；账本只存引用、永不存 base64（P9）；图片上下文 = 模型 read（工具结果存引用、derive 从盘水合——ZCode file-part-hydration 同构，冷恢复不改历史前缀）。
  2. **read 图片分支**：机制住 fs 服务（读字节→降尺寸→base64 图片块；D-049 纯适配器纪律——fs-tools 不自带文件实现，只动 ToolDefinition 形状与格式化）——限额照 ZCode / CC 同值（输入 20MB / base64 硬帽 5MB / 目标 3.75MB / 最大边 2000px）；非图二进制仍报错；无图片能力路由报 `MODEL_DOES_NOT_SUPPORT_IMAGES`（dsh read_image 同款错误码）；fs 围栏（fence.resolve 词法判定加一条）把会话 `attachments/` 划为区内（否则模型每读一次附件弹一次审批卡）。
  3. **生命周期**：加 = 拷进；草稿删 = 同步删盘上副本；发送后归消息永不自动删；重复附加 = 独立副本避撞名（**不做内容去重**——去重 + 删除会断另一条消息的引用；dsh 内容去重故只能规定附件永不删，两制取一）。
  4. **UI**：工具排最左 `+` 钮上拉菜单两项（文件… / 文件夹…——用户提案，浏览器 webkitdirectory 机制现成，补四家都缺的「按钮选文件夹」）；附件行 = 输入卡内顶部（媒体缩略块在前、文件 / 文件夹胶囊在后，ZCode 同位）；发送后 dsh 拓扑（附件行在气泡外上方、气泡只装文字）；点图灯箱、点文件右栏预览 tab（复用 `sidebar.right.preview` 缝）；消息图片显示 = 已预留的 `conversation.images` 槽（dsh `conversation.chat.user.images` 同名先例）。
  5. **限额**：2026-11-13 四帽（session.md §2.2）逐帽处置——单文件 20MB 沿用（图片同帽）、单消息 100 个沿用（文件夹展开计数同帽）、单条总量 50MB 保留兜底、旧图片 5MB 入口帽**作废**（成因是 base64 内联字节帽，存原图方案下无意义）；图片存原图不入口 resize（发路径方案下 resize 无意义），读图时才走降尺寸阶梯。
  6. **插件分工**：`plugin-attachments` 新服务件（`attachments` 能力服务槽，D-049 单件先例 todo/goal 同款）+ plugin-fs / plugin-web-ui / packages/protocol / kernel derive / packages/server 各一段；第三方可整槽顶替（换附件存储后端的位置）。
- **理由**：文件不给字节 = dsh + ZCode 双证（句柄让模型按需读，复用现有 fs read 工具）；呈现取 rail 派 = 装饰层 v1 扛得住、Lexical 整迁免了（50-open 该问题的本批答案）；独立副本 = 会话自包含（fork / 回放 / 原文件被删都不断链，D-014「附件随目录走」的自然延伸）；先传后发 = 删除对称成立（草稿态盘上有实体可删）+ 发送快。
- **非目标**：音视频附件、@引用 / chip 化、子会话附件、秒传 / 断点续传 / 附件 GC（attachment.md §5）。
- **备注**：权威版本 = attachment.md（含四家对照表 file:line 与四张 UI 图）；四家取证底账在私有记忆 attachment-four-vendor-catalog；50-open 挂账四件中两件进本批、@引用 / chip 化留、Lexical 结论 = 本批不迁移。

## D-109 全量可替换机器定案（顶替语义 v2）：事件盖（监听器具名）+ 跨包盖 + replaces 整包替换 + 心脏改强化确认门 + 前端 ui.* 零件槽

- **状态**：已定 · 2026-12-25 · 项目所有者裁定「一切可替换无例外、现在就做，做完即测，喂给 AI 创建插件做替换」；dsh @22f5e5ba5f（2026-12-26）补读清账后定稿（本条背景即清账）。三批落码：批 1 后端语义 → 批 2 前端零件 → 批 3 henira-doc 知识侧 + 六幕真插件活体总验收；判据随批入 roadmap。
- **背景**：D-106 v1 四条边界（只盖官方 / 事件盖不做 / 内圈拒盖 / 同 id 拒装）被需求全面击穿。dsh 补读修正认知三件（全部亲读，版本 22f5e5ba5f）：①**cordis 对同名服务同样硬拒**——`service "X" has been registered at <fiber>`（vendor/cordis/src/reflect.ts:363-366），与本仓 kernel `SlotConflictError` 同判；「dsh 同名字即替换、能换心脏」旧说法收回——cordis 容器层没有「盖」这个口子，一切替换都是「先验新 import（失败即回滚、旧件存活）→ registry.delete 卸旧 → 同 config 启新接回原 entry → 启新失败整单回滚回旧件」的编排（packages/boot/hmr/src/index.ts:668-746），服务替换 = 卸旧 provider 后依赖者经 notify/_refresh 自动重跑（reflect.ts:395-415）；②生效回执双态 `applied / restart-required+原因`（plugin-manager tools.ts:65-67、:45 no-hmr）权威表述；③零件注入形状 = 槽声明带类型化 inject 面一处声明互相校验（client/ui-slots index.ts:130-209 SlotInjectOf）+ 组件纯呈现吃 props（ui-attachment Labels）。
- **决定**：
  1. **裁判规则五条（前后端一字不差）**：①可换面 = 跨边界契约件——后端服务槽/工具名/具名事件监听，前端 17 槽 + 新 `ui.*` 零件槽；包内私有 helper 与纯函数 glue 不入册（非契约，所在零件被替换时随之被替换）；②一位一实现——同名字同一时刻至多一个有效实现，争盖先到赢、第二家整包 failed 剔装载（D-106 决定 3 不变）；③谁可盖谁——官方、用户包、心脏都可被盖（见决定 5），唯一绝对拒盖 = plugin-manager 管理件工具（见非目标）；④自动回落——盖者停用/卸载/崩溃/装载失败官方（或前件）回位，机制全现成（换位表随 D-048 回落循环撤销 / 前端 claims.previous）；⑤声明必须兑现——服务=同名 ServiceDefinition、事件=注册同名监听、工具=同名注册，不兑现 = failed + 官方照供。
  2. **事件监听器具名 + 事件盖**：kernel events 四注册器（on/onSerial/onWaterfall/onBail）加尾参 `opts?: { name?: string }`，Listener 加 `name?: string`；同一 `(type, name)` 后来者压制先来者并登记 previous、dispose 回落（claims 形状对齐 slot-registry claimSlot :89-116）；不传 name 行为不变（向后兼容）。官方缝监听器起名入可盖清单：`loop/pre-step`、`loop/user-prompt-gate`、`loop/turn-stopping`（plugins/loop step.ts/turn.ts）+ `tools/pre-execute`、`tools/post-execute`（plugins/tools pipeline.ts）。patches 加 `{ kind: "event", type, name }`：装载层 claims 裁决同服务盖；运行期核验并入工具盖双挂起管线（不兑现 = failed 官方照供）。
  3. **跨包盖**：patches 目标从 `officialSlots.has` 放宽到「已知槽集合」（官方 + 已装载用户件的具名槽），CORE_SLOTS 处置见决定 5；争盖/回收/投影/回执全复用 D-106 机器，目标行投影扩用户包来源。
  4. **replaces 整包替换（D-048 替换半边转正）**：manifest `"henira".replaces: ["<官方id>"]` 声明件不再被保留字拒装（discovery.ts:1397 分支改「无声明才拒」），装载时官方 preset 对应条目**整件退位**（换位机制升包粒度，官方名下工具/事件随 start 不再运行），插件官方行投影 `overridden by <id>`；**先验新后卸旧次序成文**（确认卡门+装载失败 failed 官方照供 = dsh hmr 次序的同构实现，零改码）；两家 replaces 同一官方 = 先到赢第二家整包 failed。未声明件撞官方 id 照旧拒装。
  5. **心脏改强化确认门（拒盖撤销）**：CORE_SLOTS 八槽（discovery.ts:561-570）从 `refused` 分支改为「可盖但**强制强化确认卡**——警示文案点名系统核心件（会话/循环/工具/llm/审批/交互/配置/mcp），放行才装载」；启动失败自动回落官方 + 坏包 failed 带原因（D-048 回落 + 换位表撤销现成——防砖化的真防线是确认卡+回落，2026-12-18 复审已落，拒盖是冗余的第二把锁，撤销）。plugin-manager 管理件**工具**仍绝对拒盖（管理面是替换机器自身的操作台，被盖 = 机制自锁；dsh `management-required` 同款，唯一保留的绝对拒盖）。
  6. **前端 `ui.*` 零件槽（批 2）**：词表扩 `ui.` 前缀——跨包消费的视觉/交互/机器件逐一起名（`ui.select`/`ui.confirm-dialog`/`ui.diff-rows`/`ui.row-chrome.*` 等），四处同改（slot-vocabulary.ts / plugins.md §7.2 / interfaces.md slotKinds / henira-doc 镜像）；foundation 新增官方默认件 module（形状同 webUiModule 公共路径），全部 single 语义（claimSlot：官方在位可顶替、卸载回落）；8 包跨包消费改「一次解析（槽上取件）+ 静态默认件兜底」，类型仍走静态 import（check-deps DAG 不动）；**一名字一通道**——凡共用必有名，凡有名皆可换，没用名字的私有实现不随换；ui 整包替换 = replaceSlot 组合，不加新宿主语义（claimSlot 判据「官方在位 = 合法」已足）。
  7. **回执与投影**：`applied / restart-required+原因` 双态表述沿用 dsh 码表精神；`PluginOverrideRow` 扩 event / 用户包目标 / `ui-slot` 三类行；管理面覆盖区照 D-106 双向可见扩新目标。
- **理由**：项目所有者核心承诺「一切可换」不允许例外，需求（AI 创建替换包）已进场；补全的是覆盖面不是新机器——事件具名、跨包目标、replaces、心脏过闸、零件名册全部复用既有 claims/换位/回落/确认卡四台现成机器；dsh 容器层同名硬拒（reflect.ts:363-366）证明「声明式盖 + 编排替换」是我们已领先半步的形状，本 ADR 把它补到无例外。
- **非目标**：plugin-manager 管理件工具仍绝对拒盖（管理面自保护）；SDK 嵌入式宿主重挂机（M7 旧缝继续挂，server 侧够验收）；响应式细粒度刷新与服务变更广播（依赖 cordis 式运行时全接管，重造装配核不值——我们静态装配+回合边界重挂不变）；纯函数 glue / 包内私有 helper 入册；hooks/mcp/skills/commands/agents 不进本机器（各走既有链：指纹闸 / §7.1 同名链）。
- **备注**：落点 = plugins.md §7.4（本批骨架，落码状态行随批 1/2 补）、50-open 三缝销账（本批）、D-106 各边界以本条为准（原文不改作历史）；roadmap 判据随批 3 落册；dsh 补读清账全文住本条背景（2026-12-25 会话，版本 22f5e5ba5f）。

## D-110 回复区围栏渲染缝定案：`ui.reply-fence.<语言>` keyed 认领 + children 官方代码块兜底 + 动作回传走门面 prompt

- **状态**：已定 · 2026-12-27 · 项目所有者拍板「按 dsh 的做」（认领单位 = 语言标记照 dsh；同语言一位 keyed 简化版接受推荐；**夜间授权「文档你来审，没问题就落码，有问题修了再落码，批 1 批 2 皆如此；做好后指挥软件人话建几个这种插件测试」**）。批 1 宿主缝已落码（2026-12-27 gate 九闸全绿——词表前缀+isSingleSlot 族 / CodeBlock 分发两臂单点 / SlotBoundary 崩溃隔离 / remarkFenceMeta 透传 / 契约入联合 / 锁测登记簿四例+markdown 七例+镜像 25 键）；批 2 知识侧（第 17 种可建形态教学）+ 真包活体进行中；判据随批入 roadmap。1b 挂账转正（2026-12-27 插件线第三批遗留：回复正文 assistant 渲染区无插件挂点，genui / mermaid 回复内渲染类先开宿主缝）。
- **背景**：dsh 双证（全亲读）。①官方缝：`conversation.chat.markdown.fence`（client/ui-chat contract/slots.ts:442，kind `hoc`、scope `session`、按围栏语言词分发）——官方自用先吃狗粮（register.ts math / diff / patch 三键），消费点 ChatView.tsx:128 每 fence 按 `entryKey: fence.lang` 分发、children = 官方代码块兜底（未认领语言照画），层契约 MarkdownDelegateFenceInfo（ui-primitives MarkdownDelegate.tsx:21-32：lang 小写原文 / code / streaming 文档级布尔 / meta 信息串尾巴），套层语义 HocShare（ui-slots index.ts:377：children 渲染与否 = 包层 / 顶替，渲染至多一次），hoc 层崩溃只上报不退位（renderer.ts:168「chain and hoc crashes report without abdicating」）；②第三方消费同一 API：dsh-genui（★1194 / 月下载 6.4 万，社区回复渲染方向头号）native-fence.tsx:361-366 能力探测注册 `dsh-ui` / `svg` 键——AI 侧靠插件自带 SKILL.md 教会 ```dsh-ui 围栏写法，本地交互零往返，动作按钮点击经 conversation.send 插 `[genui-action]` 标记消息回传（动作回传 dsh 官方无通道，是插件自塑）；宿主缺缝时落 DOM 观察兜底路（两路 `data-genui-native-fence` 互斥防双渲染）。我方现状三块现成：正文渲染器 renderMarkdown（host.ts:623-637 → web/src/markdown.ts，streaming 已传到门口）、mdOpts.parts 零件注入表已通（markdown.ts:298 复制钮 = 槽表认领 + 静态兜底，同 dsh children 兜底思想）、词表 keyed 前缀「前缀合法、后缀自由」机制现成（slot-vocabulary.ts KEYED_PREFIXES：tool.call.view. / 预览 / approval.view.）。
- **决定**：
  1. **缝形状**：词表 keyed 前缀 `ui.reply-fence.`（后缀 = 围栏语言词，小写原文，**不做**高亮侧 LANG_ALIASES 别名折叠）；回复正文每个代码围栏按语言标记分发——无认领 / 停用 / 卸载 / 崩溃 = 官方代码块照画；有认领 = 插件件接管（渲染 children = 包层不顶替；不渲染 = 整块顶替）。
  2. **认领件契约**（props 纯呈现，照七零件先例）：`lang` / `code`（不含收尾换行，dsh 同款）/ `streaming`（文档级，与现 renderMarkdown 同粒度）/ `meta`（批 1 顺带透传，缺席空串）/ **`ctx`（WebPartContext——动作回传通道 `ctx.client.prompt(ctx.sessionId, 文本)`，locale 座位 ctx.t；缺 ctx = 认领不生效回落官方块；批 1 审查自纠补入——初版漏 ctx 则动作回路无通道）** / `children`（官方默认块）。dsh HocShare 套层语义以 **props 契约**承载，不新增槽种类（我方槽库无 hoc kind）。
  3. **裁判规则四条**：①认领单位 = 语言标记，清单 `henira.ui.slots: [{ name: "ui.reply-fence.<lang>" }]`（`{name, description}` 对象形，旧字符串形兼容归一，discovery.ts:51-56）+ `registerSlot` 同名（audit 双向比对照旧）；②一位一实现——`isSingleSlot` 扩 `ui.reply-fence.` 前缀族，同后缀第二家冲突拒装（D-022 同判；消灭 keyed `[0]` 赢的静默歧义，R190 同精神；收容 = mount 失败路既有整批撤出 host.ts:462-466 `releaseOwner`——同包 UI 面全回滚 + 告警，其余槽位照常）；③自动回落 = parts Map 缺名默认块照画，**本缝无静态默认件**（与七零件差别记录）；④官方 v1 零内置件（纯开放键），官方将来占键照走 single 顶替。
  4. **渲染点**：markdown.ts CodeBlock（:270-335）解析 lang 后查 `opts.parts?.get("ui.reply-fence." + lang)?.[0]`——mdOpts.parts 直通槽登记簿（host.ts:287 `registry.slots`；registerSlot 任意名直进同一 Map，slot-registry.ts:56/:152），Map 动态键原生支持，宿主零新机器；**两臂共用一条道**——settled 臂 markdownNode（:544）与流式臂（streaming-markdown.tsx:131/153）同走 markdownChildren（:472）→ components.pre CodeBlock（:491），单分发点两臂都吃到；词表入 `KEYED_PREFIXES` + `isSingleSlot` 前缀族；四处同改批 1 内做齐（slot-vocabulary.ts / plugins.md §7.2 / interfaces.md slotKinds / henira-doc 镜像——slot-doc-sync 锁漂移，词表加键必须同批带镜像）。
  5. **配套三件（宿主零新增）**：指导文档 = 插件 `skills/`（教围栏标记写法 + 组件词汇白名单 + 使用分寸）；动作回传 = 认领件经 `ctx.client.prompt(ctx.sessionId, text)`（门面现成四态回执）——本地交互零往返不惊动模型，须模型参与的才发消息，消息形状约定 `[界面动作]` 前缀标记（教学侧成文，宿主不强制；对照 genui `[genui-action]`）；安全门 = 照现有 ui 声明链（audit + 确认卡覆盖段点名），无新增门类。
  6. **教学侧（批 2）**：henira-doc 挂载点知识 + plugin-creator 模板 `reply-fence-pack`（照 ui-swap-pack 体例）——「AI 创建插件」第 17 种可建形态（认领声明 + 指导 skill + 渲染件三件套）。
  7. **验收判据**：批 1 = 真词表锁测（认领生效 / 第二家冲突拒装 / 卸载回落 / 未认领语言零影响）+ 渲染点四态（顶替 / 包层 / 未命中默认 / streaming 传参）+ 词表四处镜像零差 + gate 九闸绿；批 2 = 真包活体（AI 人话建 mermaid→图 渲染包真 key → 真浏览器 mermaid 块变图 / 停用回代码块 / 确认卡覆盖点名）+ 教学侧落册。
- **理由**：补全的是消费点不是新机器——keyed 词表 / single 冲突 / audit / parts 注入四台现成；dsh 官方缝 + 头号第三方同缝同形状证明消费者存在（官方 math/diff 自用 + genui 一家三口生态 = 缝开放实现多元）；本缝 = 「AI 创建插件」回复渲染类的生态开口（用户五问全落地：成品形态 / 指导库 skill / 第三方可建 / 替换语义同替换机器 / 两层交互）。
- **非目标**：同语言多层嵌套不引（dsh `hoc` 槽种类零先例，keyed 一位够用；「两包都要包同一语言」真实需求出现再升）；通配 `*` 认领不做（dsh 亦无）；官方不做流式部分解析件（genui 流式骨架是插件侧行为，宿主只透传 streaming 布尔）；无静态默认件注册表（children 兜底已结构化，注册表冗余）。
- **备注**：落点 = plugins.md §7.5（本批设计骨架，落码状态行随批 1/2 补）；roadmap 判据随批落册；dsh 参照 file:line 全住本条背景与 §7.5 头注；genui 全包源码留存 `D:\henira-plugin-survey-1227\genui-pkg\`（v0.22.0 npm tarball 解包，批 2 建包活体可对照）。

## D-111 插件放行卡：三闸合一，对话单点确认

- **状态**：批 1 已落码推 main（`3aa8f62`，CI 绿 52444342138）；批 2 已落码推 main（`023f8af`：放行卡渲染/设置页砍钮/三端点退役/snapshot×remount 竞窗守卫）；**活体六幕全过（2026-12-29 真浏览器真模型，判据全销）**，活体再抓真 bug 两（当批修复）：①主动挂卡路 asked 缺 callId 被账本校验拒——整条扫描静默死且 popped 提前记位连坐后续回合（工具路的 callId 修复没盖到这条路）；②decided 回合闸拒掉回合收尾后的孤儿答复——主动卡非阻塞、其回合可先收尾，答复落账被 NoOpenTurnError 拒 → 卡答不上、release 永不执行（store 闸改为：账内挂起 asked 在案的 decided 放行，行为锁 store.test 26/26）。落码期另抓三：裁决词表 allowed-once 映射、放行卡落账缺 callId（工具路）、pluginSnapshot×remount 竞窗 500（现场工具合并加守卫回落）。**定向审查批（2026-12-30，P1×1+P2×3+P3×2 全修）**：P1 批旧放新跨时刻漂移——卡内容冻结在弹卡时刻、放行按允许时刻盘上现状写三份记录，卡挂起期间升级=批旧内容放新代码且指纹 freshly 写自新版（重弹守卫不触发）；修=`release(id, expected)` 落账前现扫重算预览与卡上比对（server 强制废缓存重扫 / sdk 本就现扫），不符 fail-closed 不放行、decided 按 unavailable 落、下一回合按新 id@version 重弹（行为锁 server.test+plugin-manager.test）；P2=主动卡答案链与扫描路静默吞改告警、henira-doc 四处「Settings > Plugins 确认」旧世界指引改对话放行卡真话；P3=store 闸 decided↔approvals/settled↔questions 配对收紧、退役注释与死 locale 键清理。附带发现：第三方包 CC 形状 hooks.json 被加载器宽容归一，但 `type:"process"` 语义=文件+args（shell 串静默失败）——建议加载器警告，另批。
- **背景**：引擎代码 / 钩子 / MCP 三道确认各自独立、全部挤在设置页（`confirmedVersion` / `hooksFingerprint` / `mcpFingerprint` 三指纹三端点三处按钮），一个全功能插件最多三处三点击；确认按钮对不懂代码的用户提供不了真实知情。dsh 对照（2026-12-29 亲读更正在案）：单层信任门——`plugin_manager` 每动作逐次审批（tools.ts:89「Every action requires danger-full-access permission or approval for this call」+ approveEscalation :106-111，理由文本点名「installed Host code runs outside the workspace sandbox」）、装/升级即生效、版本升级重问（升级也是安装动作）、构建脚本会话内单独批（:96 approvedBuilds）；缺的只是装载期每版本确认卡与钩子/MCP 指纹闸。
- **用户裁决链（2026-12-29 三轮，逐字）**：①点击次数与 dsh 对齐；②「设置页确认按钮砍掉——用户看到这个并点启用也没啥作用，用户也不懂」，知情发生在对话里；③拒绝后插件躺着不可用，复活=跟 AI 说一声；④启停开关保留（改的只是代码放行门）；⑤纯界面包零弹卡。
- **决定**：七条（2026-12-29 自审对码修订）——①三闸合一一张放行卡（引擎段=清单可读字段：路径/依赖/盖谁——不预列工具名，预取须先执行代码违背门义；钩子/MCP 文件可读全列；from→to），一次确认写三份放行记录（存储形状与读取逻辑不动，装载期任一指纹不符整包 awaiting fail-closed 照旧）；②卡=骑 approval 交互零新协议面（工具内 interaction.ask kind:'approval' + args:{action:'release',pack:预览}，先落 approval/asked 行——ask_user 同款 pattern；UI 仍审批卡、批 2 加 release 专用 preview 渲染；徽标/键盘/断线恢复/审计全现成），两触发器=安装/升级拷贝后工具内自动弹 + awaiting 包上模型 confirm 弹，与权限模式无关 full 也弹（对 dsh 有意偏离：砍设置页按钮后此卡是唯一人类放行点）；③install 免薄审批走 `approval/request` 缝监听器（政策位声明拷贝免审、真门=卡）——工具分类与动作面零改动（isConcurrencySafe 全工具粒度会连坐 enable/disable）；④新 `action:"confirm"` 同经缝免薄审批、工具内必弹卡——模型无权静默放行（防注入硬门）；⑤漂移主动可见：无人问询变更 → awaiting + 下回合开头主动弹一次卡（每 awaiting 幕去重）；⑥设置页砍全部确认按钮、保留待确认徽标+状态行人话，REST 三端点直接退役**不设新端点**（UI 砍钮后无消费者；放行唯一入口=对话卡），开关拨开 ≠ 放行；⑦已放行记录原样继承，生效照 §5 回合边界重挂。
- **理由**：点击数=dsh（每次变更一次）而信息厚于 dsh（人话清单 vs 通用工具卡）、且多漂移拦截（批后换文件 dsh 无人管）；知情搬到对话是因为对话是唯一能用人话讲清「这插件要干嘛」的地方；模型 confirm 必弹卡是防提示注入的硬门（任何放行都有人类点击）。
- **非目标**：市场/签名/沙箱边界不动；不做「永久信任发布者」；不改启停开关语义；不改 henira-doc 教学（模型侧安装流程与 nextStep 码表照旧；唯 2026-12-30 审查批更正其四处指向已退役设置页确认钮的旧世界指引——批 2 砍钮后 henira-doc 还在教用户去设置页点确认）。
- **备注**：设计全文 = plugins.md §5.1（判据六幕+批拆分）；现状痛点实证 = memory-anchor 1.1.0 awaiting 期间引擎/钩子/MCP 全停且旧版不代跑（discovery.ts:1517 每包只选一个版本目录）。
