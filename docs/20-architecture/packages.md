# Monorepo 包结构与依赖方向

> pnpm workspaces。包粒度学 dsh 按族拆包（D-049）：一族 = 服务件 + 工具件（fs = plugin-fs / fs-tools / fs-search），
> **拆到这里为止**——契约与实现同包、围栏与策略住服务件里。
> dsh 约 350 包的成因要拆开看：契约/实现/策略三角色分立的理念已收（槽位进 protocol、换实现走 D-048、
> 策略叠服务外层，D-049）；不抄的只是"一个角色一个 npm 包"——包数跟真实实现数走，
> 出现第二种实现（如沙箱版 fs）再拆包零迁移；生成式 catalog / 文档机器是规模的函数（调研坑 1、2），
> 我们全库当前 43 个 npm 包（packages 7 ＋ plugins 36：官方插件 27〔内圈 6 + 外圈 21〕＋ 界面件 9〔web-ui + ui-*〕；另 examples 2 ＋ test-support 2；desktop / tui / examples/cloud 为计划件随发布后 backlog 落地）用不上，长到那个体量再议。
> 架构形态依据 **D-010（机制内核 + 一切皆插件）** 与 **D-012（落地细节四条）**。
> 运行时数据目录（`~/.henira/` 与项目内 `.henira/`）见 [data-directory.md](./data-directory.md)（D-014）。

---

## 目录总览

```
henira\                              ← 仓库根（仓库根目录名即 Henira，D-002）
├── packages\                       ← 机制、契约与宿主（不含任何插件）
│   ├── kernel\           @henira/kernel         机制内核（唯一内核/承重墙）：
│   │                                          服务槽位 + inject 依赖排序 +
│   │                                          事件总线（emit/serial/waterfall/bail）
│   │                                          + 可逆卸载 + createHarness 装配 API
│   ├── protocol\         @henira/protocol       契约层（单一真源）：
│   │                                          槽位接口（Session/Llm/Tools/Approval/
│   │                                          Loop/Interaction/Config）+
│   │                                          事件注册表（开放 map）+ DTO + Decision 词表
│   ├── config-loader\    @henira/config-loader  读取 henira.config.ts → 翻译成 TS API
│   │                                          调用（宿主共享的"服务员"，D-012④）
│   ├── server\           @henira/server         HTTP + SSE 宿主（正式宿主，D-035；含插件管理端点）
│   ├── sdk\              @henira/sdk            客户端：进程内 runtime + 远程 client 双形态
│   ├── cli\              @henira/cli            henira 命令（宿主：读 config → 装配 → 跑）
│   ├── web\              @henira/web            React 19 会话界面（正式宿主，D-038；插件管理面 + UI 宿主门面）
│   ├── desktop\          @henira/desktop        Electron 薄壳宿主（中远期，D-035）：
│   │                                          utilityProcess 起 server 子进程 + 窗口加载回环地址
│   └── tui\              @henira/tui            终端宿主（占位，发布后按需求建，50-open 🟢）：
│                                              C1 薄客户端连本地 server，终端自身不起服务
├── plugins\                        ← 全部官方插件与界面域包（与社区插件同权、同一条注册路径，
│   │                                  D-112 起分壳核心/外圈安装件两层：外圈可卸可装回
│   │                                  （npm 第二来源，换=卸旧装新）、槽级照盖（D-012③
│   │                                  位置即宣言的现代表达）；整包替换通道退役）；
│   │                                  当前共 36 个包：官方插件 27（内圈 6 + 外圈 21）+ 界面件 9
│   │                                  （web-ui + ui-*，拆包批 1–5 全落码）；全部已落码（M6 读者 4：
│   │                                  skills / mcp / hooks / commands 2026-12-17 收口；subagent-tools
│   │                                  2026-12-05 服务化拆出；plugin-manager 2026-12-22 随 M7，D-105；
│   │                                  plugin-attachments 2026-12-24 随附件批，D-108）
│   ├── session\          @henira/plugin-session       事件溯源会话（官方默认实现）
│   ├── llm\              @henira/plugin-llm           StreamEvent 实现 + AI SDK 适配器
│   ├── tools\            @henira/plugin-tools         工具注册表 + 五段执行管线
│   ├── approval\         @henira/plugin-approval      fail-closed 审批（含凭据硬拒默认清单）
│   ├── loop\             @henira/plugin-loop          agent 循环（turn/step + 中断纪律）
│   ├── breaker\          @henira/plugin-breaker       熔断件（D-058）：死循环兜底，挂 loop/turn-stopping（bail）缝
│   ├── ask-user\         @henira/plugin-ask-user      提问件（R184）：ask_user 工具（执行中向用户提问，
│   │                                                 答案即工具结果；question/* 审计对，经 interaction 槽挂起/收答）
│   ├── fs\               @henira/plugin-fs            fs 服务件（D-049）：文件能力 + 路径围栏，
│   │                                                 契约 + 本地实现同包（围栏跟着能力走）
│   ├── fs-tools\         @henira/plugin-fs-tools      read / write / edit 工具件（注入 fs 服务）
│   ├── fs-search\        @henira/plugin-fs-search     glob / grep 工具件（注入 fs 服务）
│   ├── shell\            @henira/plugin-shell         shell 服务件（D-049）：命令执行能力
│   ├── shell-tools\      @henira/plugin-shell-tools   bash / powershell 工具件（注入 shell 服务）
│   ├── web\              @henira/plugin-web           web 服务件（D-096）：搜索 / 抓取能力 + provider 注册表（内置 http 抓取 provider）
│   ├── web-tools\        @henira/plugin-web-tools     web_search / web_fetch 工具件（注入 web 服务）
│   ├── web-search-deepseek\ @henira/plugin-web-search-deepseek DeepSeek 原生搜索 provider（✓ 已落码 2026-11-28 提前批，D-096）
│   ├── web-search-tavily\   @henira/plugin-web-search-tavily   Tavily 搜索 provider（✓ 同上）
│   ├── compaction\       @henira/plugin-compaction    上下文压缩（✓ 已落码 2026-11-26：压力触发/同形摘要/四档降档/原子替换/无模型阶梯/熔断/手动入口；占 compaction 槽）
│   ├── subagent\         @henira/plugin-subagent      子智能体派发与报告回灌（服务化随 M5）
│   ├── subagent-tools\   @henira/plugin-subagent-tools 子智能体工具件（subagent 派发 / subagent_fork /
│   │                                                 list_agents / wait_agent / send_message /
│   │                                                 interrupt_agent 六工具，注入 subagents 服务）
│   ├── todo\             @henira/plugin-todo          任务清单件（D-099）：模型自维护执行清单，
│   │                                                 变更落会话账本 todo/* 事件（无独立文件）；
│   │                                                 "一条主线"规则；todo_write 全量重写
│   ├── goal\             @henira/plugin-goal          长时目标件（D-099）：自动续跑 / 终局判定 / 预算熔断
│   │                                                 （✓ 已落码 2026-12-14：goal/change 全量快照 + 三工具 +
│   │                                                 loop/idle 驱动；结构参照 dsh goal 包；原 tasks / plan 件经 D-099 裁剪）
│   ├── attachments\      @henira/plugin-attachments   会话附件存储服务（D-108）：admit / confirm / discard /
│   │                                                 resolve / root——attachments/ 唯一写者；已发送判据 =
│   │                                                 账本扫描；✓ 已落码 2026-12-24（REST 三端点桥在 server）
│   ├── skills\           @henira/plugin-skills        技能读者（扫插件包 skills/：目录先行、激活注全文）
│   ├── mcp\              @henira/plugin-mcp           MCP 读者（按 mcp/ 起进程 / 连远程，工具转接进注册表）
│   ├── hooks\            @henira/plugin-hooks         钩子读者（事件上执行插件包 hooks/ 声明的外部命令）
│   ├── commands\         @henira/plugin-commands      命令收集（扫 commands/，占 commands 槽位，宿主消费）
│   ├── plugin-manager\   @henira/plugin-manager       插件管理件（M7 / D-105）：plugin_manager 工具面——
│   │                                  能力住宿主 pluginAdmin 缝，内圈第六件自保护
│   ├── web-ui\           @henira/plugin-web-ui        官方默认界面套件（D-043）：布局 + 会话列表 / 对话面板 /
│   │                                                输入框 / 审批卡 / 右栏 tab 框架与预览体（R190 预览缝通配兜底）各件各占槽；真插件，M3 随 web 诞生；装配壳（编译期出口）
│   ├── ui-foundation\    @henira/ui-foundation        界面底座（拆包批 1）：承重缝类型 / 基础件 / locale 字典 / token 样式基座
│   ├── ui-attachment\    @henira/ui-attachment        附件域界面包（拆包批 2）：输入框附件面、消息图片画廊与文件胶囊、图片查看器、可预览判定单源
│   ├── ui-approval\      @henira/ui-approval          审批域界面包（拆包批 2）：审批卡外壳/通用卡/队首 keyed 路由、per-tool 预览体（含 D-111 放行卡渲染）、settled 痕迹行
│   ├── ui-composer\      @henira/ui-composer          输入域界面包（拆包批 3）：输入座位六槽、输入面与草稿状态、模型席、权限 chip、命令面/菜单、slash token、余量圆环、提问卡、dock
│   ├── ui-conversation\  @henira/ui-conversation      对话域界面包（拆包批 4）：对话面板、per-tool 富卡全家、工具行与图标、右栏预览体与后缀缝、子代理卡与面板
│   ├── ui-sidebar\       @henira/ui-sidebar           侧栏域界面包（拆包批 5）：会话列表（sidebar 槽官方默认件）与目录弹窗
│   ├── ui-settings\      @henira/ui-settings          设置域界面包（拆包批 5）：设置弹窗外壳与五页（外观/语言/权限/模型管理/插件）
│   └── ui-shell\         @henira/ui-shell             外壳域界面包（拆包批 5）：三栏布局框架与右栏 tab 框架
├── test-support\                   ← 测试支撑件（假模型 / 假 server / 测试夹具）——目录即宣言：
│   │                                  产品包与测试假件一眼分家，整根不进发布集、不做官方件
│   ├── llm-mock\         @henira/llm-mock       llm 槽位的脚本化 mock 实现（50-open 归档 2026-11-16）：
│   │                                          响应队列 + 兜底应答 + 请求捕获 + hang/throw 条目，
│   │                                          自校验 StreamEvent 不变量；各包测试以 devDependency 消费，
│   │                                          examples/mock 与 browser-e2e 以运行依赖消费，不进官方清单
│   └── browser-e2e\      @henira/e2e-browser    真浏览器 e2e（Playwright chromium；CI 步：mock serve 起服务 →
│                                              真页面交互断言 + 截图留档——凡交付界面的里程碑必有真浏览器
│                                              e2e，jsdom 组件级测试不替代）；chromium 不进发布集
├── examples\                       ← 最小示例与部署样例
│   ├── mock\                         离线可跑（mock LLM，无需 API key，兼作 e2e 测试载体）
│   ├── real\                         真实模型 demo（用户自备 key）
│   └── cloud\                        云端部署样例（计划，发布后 backlog；docker-compose；一人一容器一进程，D-036）
└── docs\                           ← 本文档体系（INDEX.md 为入口）
```

## 官方件两层（壳核心 / 外圈安装件；D-112）

- **壳核心（随宿主同号、不可卸）**：内圈 6（`session` / `llm` / `tools` / `approval` / `loop` / `plugin-manager`——记得住、说得出、干得了、管得住、转得起来 + 管理面自指）＋界面件 9（`web-ui` + `ui-*`——官方界面拆包批 1–5，各域一包：foundation / attachment / approval / composer / conversation / sidebar / settings / shell）——一体出厂一体更新，版本 = 批次；app 本体包（cli/server 等）不是插件。
- **外圈安装件 21（npm 第二来源，可卸可装回）**：能力件一律"**服务件 + 工具件**"按族分包（D-049）：fs 族（fs / fs-tools / fs-search）、shell 族（shell / shell-tools）、web 族（web / web-tools / web-search-deepseek / web-search-tavily，D-096）、compaction、subagent 族（subagent / subagent-tools）、任务族（todo / goal，D-099）、breaker（熔断，D-058）、ask-user（提问，R184）、attachments（D-108）、读者 4（skills / mcp / hooks / commands）。住址唯一 `~/.henira/plugins/<id>/`（flat 一盘一份），各自独立版本；改哪个发哪个。每加一块只做两件事：**新增插件包** + **在官方预设里多一行 `.use(...)`**；不改任何已有插件。
- **界面挂点 = 界面侧服务**（D-049）：官方默认界面以**真插件**交付（D-043）——UI 模块经 `webUiModule` 公共注册路径挂槽（布局 / 会话列表 / 对话面板 / 输入框 / 审批卡 / 右栏 tab 框架与预览体），可 `replaceSlot` 顶替。
- **唯一会动骨架的情况**：新插件需要**新槽位**（例如沙箱需要 `SandboxService`）→ 在 protocol 加接口 → 承重槽位立 ADR；**能力服务槽位随该插件的设计文档进 protocol（D-049 授权，不逐个立 ADR）**。除此之外，插件开发是纯加法。

## 依赖方向

```
不可替换层（kernel / protocol 运行时零依赖；protocol 仅以类型引用 kernel 机制形状）
   kernel（机制）          protocol（契约：槽位接口 + 事件词表 + DTO）
      ▲                       ▲
      └───────────┬───────────┘
                  │ 一切插件与宿主只依赖这两层
plugins/*（当前 36 个包 = 官方插件 27（内圈 6 + 外圈 21）+ 界面件 9（web-ui + ui-*）；服务件 + 工具件按族分包，D-049 / D-058 / R184 / D-099 / D-105 / D-108；界面域包拆包批 1–5）
   · 插件彼此【禁止 import 对方实现】——运行时通过槽位（ctx.session / ctx.loop …）互相消费；**唯一静态例外 = 界面域包**：`@henira/ui-*` 按 DAG 互依（ui-foundation 基座最底层、settings→composer→approval/attachment→foundation 等），消费面限 ui-* 家族 + plugin-web-ui 装配壳；服务侧 plugin-* 不 import UI 实现
   · 工具件注入服务件（ctx.get，D-049）——能力共享唯一通道；服务件被关 / 换 → 注入它的工具件不装载 + 告警
   · 需要共享的类型/纯函数 → 下沉 protocol（服务侧插件间直接依赖仍然禁止）
                  ▲
                  │ 聚合（把插件装进槽位）
宿主层：config-loader / server / sdk / cli / web / desktop
                  ▲
              examples/*
```

## 各包职责一句话

| 包                                           | 职责                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 明确不做                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `kernel`                                     | 服务槽位、依赖排序装配、4 种事件模式、可逆卸载、createHarness                                                                                                                                                                                                                                                                                                                                                                                             | 不知道任何业务接口；不懂配置文件                                                            |
| `protocol`                                   | 槽位接口、事件注册表、DTO、Decision 词表、一切清单派生、ServerEvent 行词表 + 账本→行投影器（M3——server 与 sdk 双形态共用的唯一组装处）                                                                                                                                                                                                                                                                                                                    | 不含执行逻辑、不含官方实现                                                                  |
| `config-loader`                              | 读 henira.config.ts + 全局 settings.json → 按装配三步翻译成 `.use()` 调用（D-015/D-016）；导出官方默认预设与随包技能目录清单（D-026）；模型参数字典（models.dev）同步归此层——运行时拉＋缓存＋快照兜底，手写覆盖字典（D-040）；插件目录发现与安装管线（npm-fetch 拉包 / engines 预检 / 一盘一份落位，D-105 / D-112）                                                                                                                                       | 不做 patch 语法；不做校验器机器                                                             |
| `plugin-session`                             | 追加日志、派生模型历史、fork/replay、JSONL 存储缝                                                                                                                                                                                                                                                                                                                                                                                                         | 不知道 LLM、不知道 UI                                                                       |
| `plugin-llm`                                 | StreamEvent 契约实现、AI SDK 适配器、模型配置→能力解析                                                                                                                                                                                                                                                                                                                                                                                                    | 不做循环、不存历史                                                                          |
| `plugin-tools`                               | 工具定义/注册/五段执行管线                                                                                                                                                                                                                                                                                                                                                                                                                                | 不决定"该不该执行"（approval 的事）                                                         |
| `plugin-approval`                            | 权限判定链、审计事件、凭据硬拒清单、fail-closed                                                                                                                                                                                                                                                                                                                                                                                                           | 不做 UI 弹窗（经 `InteractionService`）                                                     |
| `plugin-loop`                                | turn/step 状态机、inbox、中断纪律、16ms 合并、bail 缝                                                                                                                                                                                                                                                                                                                                                                                                     | 无产品模式、无文案、无厂商备表                                                              |
| `plugin-breaker`                             | 熔断件：死循环兜底——**✓ 已落码（D-065，批 B）**：回合步数 / 同形工具调用重复检测双机制（回合内提醒行 + 回合尾经 `loop/turn-stopping`（bail）否决回合结束并注入续跑提示，D-013⑤、D-058）；首发批默认装配，阈值默认必设（50/3/2）且 settings 可配                                                                                                                                                                                                           | 不做审批策略；不做用户中断                                                                  |
| `plugin-ask-user`                            | 提问件（R184）：`ask_user` 工具——模型执行中向用户提问，execute await 答复、答复即工具结果（与审批分离）；`question/asked` + `question/settled` 审计对经 session 落盘、挂起/收答经 interaction 槽（kind `"question"`）；取消 = 工具 Error、回合继续；无墙钟自动收口，重启由 repair 补 invalidated。**✓ 已落码（R184）**                                                                                                                                    | 不走审批通道（提问不是权限裁决）；不伪造 user 消息；不做超时自动答                          |
| `plugin-fs`                                  | fs 服务件：文件能力（read/write/edit/glob/grep）+ 路径围栏（**围栏跟着能力走**，注入者皆受，D-049 修订 D-039；围栏强制点唯一住服务层、区外经判定链问）。**✓ 已落码（D-065，批 B）**——读态守卫（read-before-mutate）同层                                                                                                                                                                                                                                   | 不注册工具（工具件在 fs-tools / fs-search）；不做循环                                       |
| `plugin-fs-tools`                            | read / write / edit 工具件（注入 fs 服务）。**✓ 已落码（D-065，批 B）**                                                                                                                                                                                                                                                                                                                                                                                   | 不自带文件实现（服务的事）                                                                  |
| `plugin-fs-search`                           | glob / grep 工具件（注入 fs 服务）。**✓ 已落码（D-065，批 B）**——grep 为 JS 引擎（零外部二进制）                                                                                                                                                                                                                                                                                                                                                          | 同上                                                                                        |
| `plugin-shell`                               | shell 服务件：命令执行能力（每次新 spawn / timeout 默认 120s 上限 600s / 进程树杀）。**✓ 已落码（D-065，批 B）**                                                                                                                                                                                                                                                                                                                                          | 不注册工具（工具件在 shell-tools）                                                          |
| `plugin-shell-tools`                         | bash / powershell 工具件（注入 shell 服务）。**✓ 已落码（D-065，批 B）**——非零退出码不是 isError、每流尾部 20KB                                                                                                                                                                                                                                                                                                                                           | 不自带执行实现（服务的事）                                                                  |
| `plugin-web`                                 | web 服务件：搜索 / 抓取能力 + provider 注册表（选择语义 / 截断归服务层 / enablement 与 availability 解耦；**内置 http 抓取 provider**——scheme 白名单 / 禁内嵌凭证 / 逐跳重定向 ≤5 / 5MB 闸 / 200k 封顶 / 512 层嵌套防护）。**✓ 已落码（D-096，2026-11-28 提前批）**                                                                                                                                                                                       | 不注册工具（工具件在 web-tools）；provider 抽象层不做搜索实现（provider 的事）              |
| `plugin-web-tools`                           | web_search / web_fetch 工具件（注入 web 服务）。**✓ 已落码（D-096）**——外部内容不可信声明统一前置、`__meta.kind` 喂 keyed 卡、`isConcurrencySafe`（D-039 免问）                                                                                                                                                                                                                                                                                           | 不自带 provider 实现（服务的事）；不做结果整形策略（provider 的事）                         |
| `plugin-web-search-deepseek`                 | DeepSeek 原生搜索 provider（Anthropic 兼容 `/messages` + `web_search_20250305`；key 复用 `providers["deepseek"]`）。**✓ 已落码（D-096）**                                                                                                                                                                                                                                                                                                                 | 不做选择 / 截断（服务层的事）；零 env 读取（D-013②）                                        |
| `plugin-web-search-tavily`                   | Tavily 搜索 provider（REST `POST api.tavily.com/search`；key = `providers["tavily"]`）。**✓ 已落码（D-096）**                                                                                                                                                                                                                                                                                                                                             | 同上                                                                                        |
| `plugin-todo` ✓ 已落码（D-099）              | 任务清单件（D-099）：模型自维护执行清单——`todo_write` 全量重写工具、变更落会话账本 `todo/*` 事件（无独立文件，重放重建）、"同一时刻只有一条主线"规则、催更 cadence（缺省 24 步，settings 可配；活体定标后回写 todo.md §5）、回合打断不自动收口（新回合重注入权威态）                                                                                                                                                                                      | 无 scope 双轨（不自动失效）；不做 plan（D-099）；不 import 压缩与循环的实现（只挂总线事件） |
| `plugin-goal` ✓ 已落码（goal 批 2026-12-14） | 长时目标件（D-099）：目标生命周期（active / paused / blocked / complete）+ 自动续跑驱动（armed 易失激活位 + 持久轮次预算账；重启降级、点火权归人类）+ 预算熔断（goal/change 全量快照 + 三工具 + loop/idle 驱动；结构参照 dsh goal 包，参数待活体定标）                                                                                                                                                                                                    | 不做计划 / 清单（todo 的事）；不自动复活（重启后须人类重新激活）                            |
| `plugin-skills`                              | 技能读者：扫已装插件包的 `skills/`（agentskills.io 标准 SKILL.md）、`.agents/skills` 只读根与官方随包 `skills/`；五级优先级见 [plugins.md](./plugins.md) §4（D-032），两级披露（会话初始化注目录、激活才注全文）                                                                                                                                                                                                                                          | 不做导入 / 同步管线（D-019）；不创建 / 不迁移外部技能目录（D-020）；不进内核                |
| `plugin-mcp`                                 | MCP 读者：按插件包 `mcp/` 定义起进程 / 连远程（标准 MCP 协议，兼容 `.mcp.json` 生态写法），把工具转接进注册表（坏服务器退避重连）。**✓ 已落码（D-064，批 C 收尾）**——官方 SDK、确认指纹、${credential:} 宿主注入、McpService + useResource 同批                                                                                                                                                                                                           | 不做循环；不做导入 / 同步管线（D-019）                                                      |
| `plugin-hooks`                               | 钩子读者：事件上执行插件包 `hooks/` 声明的外部命令（stdin 灌事件、退出码裁决、fail-open；兼认生态聚合 `hooks.json` 写法）                                                                                                                                                                                                                                                                                                                                 | 不做审批策略（approval 的事）；拦截语义经测试锁定                                           |
| `plugin-commands`                            | 命令收集：扫插件包 `commands/`（md 模板 + `$ARGUMENTS`），占 `commands` 槽位（`CommandService.list / expand`，D-025）；宿主把展开后的文本放进输入框                                                                                                                                                                                                                                                                                                       | 不渲染界面（宿主的事）                                                                      |
| `plugin-manager` ✓ 已落码（M7 2026-12-22）   | 插件管理件（D-105 / D-111 放行卡 / D-112）：`plugin_manager` 工具面（list / install / confirm / enable / disable / remove / restore-defaults；enable/disable/remove 逐次审批，install/confirm/restore-defaults 免薄审批走工具内对话放行卡；回执 application + nextStep 静态码表住 protocol）；能力全部住宿主 pluginAdmin 缝（server registry / sdk runtime 同一实现伺候 REST 与工具两调用面）；内圈第六件自保护（不可被自己停用/卸载）；子 harness 不装配 | 不含安装实现（config-loader install.ts 的事）；不做市场 / 远程来源（D-019 / D-105 决定 5）  |
| `plugin-web-ui`                              | 官方默认界面套件（D-043）：布局 + 会话列表 / 对话面板 / 输入框 / 审批卡 / 右栏 tab 框架与预览体（R190 预览缝通配兜底）各件各占槽；宿主标准件出口（import map）的同版本来源；安全模式（双击 Alt / URL `?ui=safe`）由 web 宿主实现、此包供默认组合；拆包批起 = 装配壳（tokens 总 `@import` + 出口汇总）                                                                                                                                                     | 不含引擎逻辑；不做非 web 宿主界面                                                           |
| `ui-foundation`                              | 界面底座（拆包批 1）：承重缝类型 / 跨域共享基础件 / locale 字典 / 样式 token 基座——全部 UI 域包与 plugin-web-ui 静态依赖的最底层                                                                                                                                                                                                                                                                                                                          | 不依赖任何 ui-*；不含域内页面与业务组件                                                     |
| `ui-attachment`                              | 附件域界面包（拆包批 2）：输入框附件面、消息图片画廊与文件胶囊、全屏图片查看器、「能不能预览」判定单源                                                                                                                                                                                                                                                                                                                                                    | 不含引擎逻辑；不做附件存储（plugin-attachments 的事）                                       |
| `ui-approval`                                | 审批域界面包（拆包批 2）：审批卡外壳/通用卡/队首 keyed 路由、per-tool 预览体（含 D-111 放行卡专用渲染）、settled 痕迹行                                                                                                                                                                                                                                                                                                                                   | 不做权限裁决（plugin-approval 的事）                                                        |
| `ui-composer`                                | 输入域界面包（拆包批 3）：输入座位六槽、输入面与草稿状态、模型席、权限 chip、命令面/菜单、slash token、余量圆环、提问卡、dock                                                                                                                                                                                                                                                                                                                             | 不含引擎逻辑；不做模型选择持久化（宿主/settings 的事）                                      |
| `ui-conversation`                            | 对话域界面包（拆包批 4）：对话面板、per-tool 富卡全家、工具行与图标、右栏预览体与后缀缝、子代理卡与面板                                                                                                                                                                                                                                                                                                                                                   | 不含引擎逻辑；不做行投影（protocol 的事）                                                   |
| `ui-sidebar`                                 | 侧栏域界面包（拆包批 5）：会话列表（sidebar 槽官方默认件）与目录弹窗                                                                                                                                                                                                                                                                                                                                                                                      | 不含引擎逻辑                                                                                |
| `ui-settings`                                | 设置域界面包（拆包批 5）：设置弹窗外壳与五页（外观 / 语言 / 权限 / 模型管理 / 插件）                                                                                                                                                                                                                                                                                                                                                                      | 不含引擎逻辑；不做配置存储（config-loader 的事）                                            |
| `ui-shell`                                   | 外壳域界面包（拆包批 5）：三栏布局框架与右栏 tab 框架                                                                                                                                                                                                                                                                                                                                                                                                     | 不含引擎逻辑；不做面板内容（各域包的事）                                                    |
| `server`                                     | Hono HTTP + SSE、会话注册表、投影器消费（组装逻辑住 @henira/protocol 双形态共用——ServerEvent 词表行模型核心与 ZCode 同构，interfaces.md server 段）、审批端点、设置端点、插件管理端点（M4，D-029）；回环三件套——只绑 127.0.0.1 / 随机端口 / Host 校验＋可选 token 位（D-035）                                                                                                                                                                             | 不含业务策略                                                                                |
| `sdk`                                        | 进程内 createRuntime + 远程 createClient，同一 HeniraFacade 门面吐同一 ServerEvent 词表（双形态行为一致测试锁定）；纯 TS，零 React / 界面依赖（D-037）                                                                                                                                                                                                                                                                                                    | 不实现引擎逻辑；不携带界面                                                                  |
| `cli`                                        | 读 config、装配的命令入口：`serve`（起服务，命令保留，D-018）/ `run`（headless 一次性任务，进程内嵌③，D-037）/ 黑窗口聊天（发布后，D-018）                                                                                                                                                                                                                                                                                                                | 聊天 v1 不含（D-018）                                                                       |
| `web`                                        | 会话列表、事件流渲染、审批卡、输入框、设置页（插件管理：三组分组 / 详情 / 安装 / 更新徽章 / 卸载 / 数据区展示与删除——D-112）；插件界面 UI 挂载与 14 方法宿主门面（D-028 / D-042）；界面**可嵌入**——`createWebApp(client)` 注入 client，宿主用法即注入默认 client 的特例，npm 用户与宿主同路（D-037）                                                                                                                                                      | 不 eval 插件源码（模块加载，D-021）                                                         |
| `desktop`                                    | Electron 薄壳宿主（中远期，D-035）：utilityProcess 拉 server 子进程、server.json 握手、窗口加载回环地址、托盘 / 自动更新 / 防双开                                                                                                                                                                                                                                                                                                                         | 不实现引擎 / 协议 / 界面（全部复用 server 与 web）                                          |
| `tui`                                        | 终端宿主（占位，发布后按需求建，50-open 🟢）：C1 薄客户端连本地 server，终端自身不起服务                                                                                                                                                                                                                                                                                                                                                                  | 不实现引擎逻辑（复用 server 与 sdk）                                                        |

## 槽位实现归属

`InteractionService` 由**引擎所在进程**实现：①=server（审批卡经 SSE 推给网页、网页提交的答案经 HTTP 端点收回——web 页是呈现端，不是该槽位的实现者）；③=cli（`henira run`）与 sdk 嵌入方——sdk 自带缺省实现（fail-closed：没人应答一律拒；`settle` / `listPending` 契约同 protocol，嵌入方用它接自己的交互面，也可整只换掉），形状 M3 在 [interfaces.md](./interfaces.md) 定稿；examples 用 mock 自动答。`ConfigService` 由 config-loader 实现，宿主启动时注入；`CommandService` 由官方 `plugin-commands` 实现并占 `commands` 槽位（D-025），宿主只消费。前两者在 protocol 定义、不属于任何插件，`CommandService` 属于官方插件。`PluginUiHost` 由 web 系宿主实现，**不进 `SlotMap`**、不是引擎协议（D-028）。desktop 复用 server 与 web，不自行实现（D-035）。

## 依赖规则（CI 强制）

1. `kernel` 运行时零依赖；`protocol` 运行时零依赖、**互不依赖实现**——protocol 仅以类型引用 kernel 机制形状（`HarnessContext` 等），kernel 不认识任何业务接口（机制类型归 kernel，业务契约归 protocol）；zod 不属于协议层（D-051：官方事件校验器由 session 包实现，zod 是其实现细节）；
2. `plugins/*` 只依赖 kernel + protocol + 第三方库；**禁止插件互相 import 实现**——运行时经槽位互消费，**能力共享 = 注入服务（ctx.get，D-049 唯一通道）**；共享类型/纯函数下沉 protocol；**例外① = devDependencies 仅测试装配**（测试里装真同伴，镜像 examples 聚合；dependencies 运行时仍然全禁）；**例外② = 界面域包**（拆包批 1–5：`@henira/ui-*` 按 DAG 互依——ui-foundation 基座最底层、不依赖任何 ui-*；域包只许消费 ui-* 家族 + `plugin-web-ui` 装配壳（scripts/check-deps.mjs UI 域子规则）；服务侧 plugin-* 不 import UI 实现）；测试支撑包 `@henira/llm-mock` 不是插件：仅供各包**测试**与 examples 以 devDependency 消费，不进发布集（50-open 归档 2026-11-16）；测试支撑件住 `test-support\` 根（2026-11-16 划位——目录即宣言，与 packages / plugins / examples 平级，check:deps / check:docs 同扫四根）；
3. 宿主（config-loader / server / sdk / cli / web / desktop / tui）依赖 kernel + protocol，并按需把 plugins/* 聚合进预设；宿主之间不互相依赖（cli 与 web 都经 sdk；desktop 复用 server 与 web 的产物，不依赖其包）。例外：**cli 直依 server**（serve/run 是 server 的启动入口）；**web 依赖 plugin-web-ui 的官方件编译期出口**（D-043——宿主用插件的件，不是插件依赖宿主；plugin-web-ui 静态聚合 ui-* 域包）；**server / sdk / cli 运行依赖 config-loader**（装配翻译是宿主共享服务员，D-012④）；`sdk` 仅以 devDependency 引 server 做双形态测试。实际运行依赖中只有 server / sdk 同时依赖 kernel——其余宿主经 config-loader 间接使用；
4. `sdk` 双形态共用同一套 protocol 契约：进程内（聚合插件）与远程（连 server）行为一致；
5. 禁止循环依赖——CI 加依赖方向检查（dependency-cruiser 或等价物）；
6. 新增**内核承重槽位或核心包**须先立 ADR（防止不可替换层与包数量失控）；新增**能力插件或能力服务槽位**不需要 ADR——满足依赖规则并在官方预设登记即可（能力服务槽位 = 该插件设计文档的一部分，D-049 授权）。
