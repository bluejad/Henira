# 实施里程碑

> 顺序执行；每个里程碑有明确**完成判据**，判据不满足不算完成。
> 原则上 M1 → M2 之间不回头改接口；实现中发现接口形状问题，先改 [interfaces.md](./20-architecture/interfaces.md) 再动码。

---

## M0 脚手架

**内容**：git init · pnpm workspace · tsconfig/biome/vitest/changesets · GitHub Actions CI · LICENSE (MIT) · 双语 README（当前为占位）· AGENTS.md 骨架

**完成判据**：

- [x] `pnpm install` 一次通过；`pnpm typecheck && pnpm test && pnpm build` 空跑绿
- [x] CI 在 push 时跑 typecheck + test
- [x] 依赖方向检查配置就位（packages.md 规则）
- [x] 公开来源可追溯性检查（D-047）：全部 file:line 引用可公开对证；来源标识不超出封闭词表（见 [principles.md](./20-architecture/principles.md) 顶部「来源标注」）、无本地机器路径，grep 全库无命中（D-004）

## M1 内核与数据

**内容**：`kernel`（微内核）· `protocol`（事件注册表）· `session`（JSONL 持久化 + deriveMessages + fork/replay）· 每包单测

**完成判据**：

- [x] kernel：四种事件模式 + inject 依赖图 + 可逆 effect，单测覆盖（含 waterfall 短路语义）
- [x] kernel 语义钉子（D-023，照 cordis 上游补丁暴露的边界）：重入卸载 / setup 内注册 / pending 时新增 inject / waterfall 否决 / unloading 拒绝注册，五条各有测试
- [x] protocol：注册表派生清单有测试；新增插件事件类型不需改核心代码
- [x] session：P1 不变量"模型可见 ⟺ 已落日志"有测试锁定；原子 flush（tmp+rename）测试；孤儿 tool_call 合成错误结果的派生测试；fork/replay 测试

## M2 引擎闭环

**内容**：`llm`（契约 + AI SDK 适配器 + mock LLM 测试设施）· `tools`（五段管线）· `approval`（fail-closed 状态机）· `loop`（状态机 + 中断纪律 + 16ms 合并）· `config-loader`（最小版：ConfigService + settings / permissions / credentials 装载 + models.dev 字典同步，D-040；henira.config.ts 装载与 applyConfig 随 M3）· `examples/`（mock 离线 + 真实模型）· 引擎五件以官方插件包落地（plugins/*，ServiceDefinition + 实现同包；mock LLM 测试设施 = 独立支撑包 test-support/llm-mock，50-open 归档 2026-11-16）

**完成判据**：

- [x] mock LLM（脚本化 StreamEvent 序列）可确定性驱动 loop——examples/mock 离线跑通完整回合（`examples/mock/src/e2e.test.ts`：工具回合 + 可回放 + 拒绝路径，兼 vitest 套件）
- [x] 中断纪律五条逐条有测试（`plugins/loop/src/loop-interrupt.test.ts` 纪律①–⑤五个具名测试，一行一测试）
- [x] 忙时投递：排队持久化（queue.json）+ 条目"立即发送"在 step 边界进场不打断工具，有测试（`plugins/loop/src/loop-turn.test.ts` 忙时投递 / 插话 / 重启恢复三测试，D-045）
- [x] 审批 fail-closed：answerer 缺失/抛错/不合规 → unavailable 必拒（`plugins/approval/src/service.test.ts` fail-closed 矩阵）
- [x] 判定链全序有测试：凭据/灾难硬拒 → deny → allow 规则 → 默认放行（只读标记）→ `approval/request` 缝 → answerer fail-closed（`plugins/approval/src/chain.test.ts` + `service.test.ts` 全序各段，D-039）
- [x] StreamEvent 三条不变量有测试锁定（`plugins/llm/src/stream-parts.test.ts` 映射侧 + `test-support/llm-mock/src/mock.test.ts` 构造期自校验）
- [x] 真实模型 smoke：examples/real 真跑通带工具调用的回合（2026-11-16 三家真 provider 点火全过——DeepSeek / 智谱 coding plan / Agnes，通用 openai-compatible 适配器零改动；修复提交 c9c8212 / e8b1b68；env 门控不进 CI）

**M2 收尾决策闸门（D-023）——已评估（2026-11-16），维持自研**：引擎闭环全程内核零 bug（M2 的全部摩擦都在脚手架层：TS 5.9 升级 / biome 规则 / JSON 导入 / dist 陈旧，与 kernel 无关）；未出现"会话内热加插件 / 配置热重载"的真需求。不 vendor cordis core。

## M3 宿主与界面

**内容**：`server`（Hono + SSE EventBus：每订阅者 bounded queue、心跳；回环三件套——默认只绑 127.0.0.1 / 随机端口 / Host 校验＋可选 token 位，D-035）· **投影器（账本→行快照/增量；行模型核心与 ZCode 同构，ServerEvent 词表已定稿于 [interfaces.md](./20-architecture/interfaces.md) server 段）** · `sdk`（进程内 + 远程双形态；纯 TS 零 React，D-037）· `web`（会话列表 / 事件流渲染 / 审批卡 / 输入框 / 设置页；**可嵌入**——界面组件以注入 client 的形式暴露，建 web 之前生效，D-037；`createWebApp` 挑件 layout 参数概要，D-043）· **官方界面插件包 `plugin-web-ui`**（D-043：web 界面即此包——真插件，布局与各件各占槽）· `cli` 骨架（`serve` 命令，D-018；`run` 入口不单列排期，D-037）· **组织约束（首发生效，D-043 第 8 条）：web 界面代码自第一行起按"可拆组件 + 槽位组合"组织，默认组合只是一种排列** · 界面挂点语义 = 界面侧服务（D-049）；theme / shortcuts 等界面词表随本批对齐公开实现清单逐个定 · **文案语言（D-050）：界面文案从第一行起走 locale 词表、不写死组件，首发仅 `zh` 一份字典；引擎消息按 D-050 第 2 款定英文、永不本地化**

**完成判据**：

- [x] 同一会话：两个网页同时连接，事件都到达（`packages/server/src/server.test.ts` 判据①具名测试：双 SSE 订阅同会话增量都达）
- [x] 断开网络后重连：审批卡重放（`server.test.ts` 判据②具名测试：审批挂起 → 新客户端首帧快照携带挂起审批行 → REST 收答回合继续）
- [x] 设置页可用（默认模型 / 主题 / 密钥录入）；mock 模式离线可跑（`server.test.ts` 设置端点 + `packages/web/src/host.test.tsx` 面板渲染；`henira serve --mock` 离线全链活体验收：静态页出货 + [mock] 回合 + 快照两行。插件管理面随 M4 插件一起验收）
- [x] 界面以官方界面插件包形态装载——真插件走公共注册路径；槽位级自动回退与安全模式（双击 Alt / `?ui=safe`）可演示（`packages/web/src/host.test.tsx`：模块激活正向 + safeMode 同零件库编译期出口渲染 + layout 挑件槽位收起）
- [x] server 回环三件套生效并有测试：默认只绑 127.0.0.1、随机端口、Host/Origin 校验（`server.test.ts` 判据⑤具名测试 + 可选 token 位；D-035）
- [x] 界面无写死的用户可见文案：全部经 locale 词表取字（D-050，机器可查——`pnpm check:ui-locale` 机械闸：代码剥离注释后零 CJK，字典文件唯一允许地；已进 CI）

## M4 插件与发布（首发批）

**前置**：网页界面 v1 边界定稿（界面 UI 形态与三个挂载点已定，D-021；UI 位置静态申报已定，D-031；宿主槽位词表已定，D-033；交互方向已定双向事件流，D-042；设置页范围按 M3 判据执行；命令进输入框随读者 4 批挪 M6 前置，D-041）· **发布账号前置（占坑账，D-053）**：npm 账号 2FA **✓ 已开（2026-12-01，passkey「Think-WindowsHello」＋ recovery codes 用户自存；CI 发布走 trusted publishing——✓ 2026-12-02 已配：26 包绑定 `bluejad/Henira` + `release.yml`（OIDC，免 token））**；已落袋（2026-11-16）：npm org `henira`（`@henira` scope 已锁）＋ Docker Hub `henira` 命名空间

**内容**：首发批官方插件 12 个（引擎 5：session / llm / tools / approval / loop ＋ fs 族 3（fs / fs-tools / fs-search）＋ shell 族 2（shell / shell-tools）＋ 熔断 1（死循环兜底，挂 `loop/turn-stopping` bail 缝；D-013⑤ / D-058）＋ 提问 1（ask_user，R184 / D-074），D-041 / D-049 / D-058 / D-074）· fs / shell 服务契约在 [interfaces.md](./20-architecture/interfaces.md) 定稿（活文件，D-049；**✓ 已落码 2026-11-20 批 B，D-065——12 件全量在 defaultPreset，含第二实现思想实验**）· 界面 UI 模块契约与 14 方法宿主门面（[plugins.md](./20-architecture/plugins.md) §4，D-021 / D-028 / D-042 / R190）· 插件管理面（列表 / 详情 / 版本切换 / 卸载 / 数据区，D-029；**✓ 版本切换与数据区展示/删除 2026-12-02 落码**）· 插件安全基线（D-030）· 浏览器 e2e 测试设施（Playwright 无头 chromium：`henira serve --mock` 起服务 → 连入 → 发回合 → 断言行流式渲染 → 审批卡收答；长效规矩「凡交付界面的里程碑必须有真浏览器 e2e + 截图留档，jsdom 组件级测试不替代」随 M4 计划立 ADR）· **界面优化一轮（发布前，2026-11-17 拍板全记 M4）**：视觉语言打磨（token 层级 / 间距 / 空态 / 深色对齐）+ markdown 渲染；插件管理面长在成型视觉系统上；UI 活照规矩过 frontend-design / no-ai-design-slop 双 skill 闸 · 侧栏目录区（登记工作目录分组 / 新增目录弹窗 / 右键删除——R127 用户拍板，D-060）· **插件体系闭环（D-062，2026-11-18 拍板）**：第三方 UI 模块装载通道（server 伺服 ui entry ＋ 宿主动态 import ＋ import map 注入 react / `@henira/kernel` / `@henira/protocol` / 官方件唯一实例）＋ 挂载点词表 v2 落码（**UI 侧子项已先行落码·三栏骨架批 2026-11-18**：`layout` 整页框架槽官方框架件占槽＋同一注册声明子槽、右栏 tab 框架官方默认件、REGION_SLOTS 扩容；`sidebar.right.preview.<扩展名>` 渲染挂点已接（✓ R190 / D-076：官方兜底体占通配 `*`、插件按后缀顶替/卸载回落、工作区路径读取））＋ 引擎件确认卡与"被替换"显示（D-048）＋ useResource / listPlugins 实装（**已落码·批 C 收尾 2026-11-19，D-064：plugin-mcp 读者 + 确认指纹 + 凭据注入 + useResource 数据泵 + 管理面 mcp 详情**）＋ 会话绑定界面状态持久化（D-063，**已落码·界面持久化批 2026-11-18**：机制 + 草稿 / 选中 / 侧栏拖宽 / rightPanel+rightWidth（三栏骨架批接线）；折叠组为本地态不入档——用户裁决 2026-11-18） · 《插件规范》定稿（**✓ 2026-12-01 v0.1.0 定稿审，D-098：手动安装章 / 版本兼容 / 状态模型对齐**） · changesets 版本流程（**✓ 2026-12-01，D-098：fixed 全仓一号 + 首个 0.1.0 changeset + release workflow**） · npm 首发准备（**✓ 演练：26 包 pack + 干净安装 serve --mock + publish dry-run**） · v0.1.0 tag（**✓ 2026-12-01 真 publish 完成：26 包 0.1.0 上架 + GitHub Release v0.1.0（Latest）**）

**完成判据**：

- [x] 已发布官方插件仅经公共注册路径装载（无特权 API，P8 可验证；每批复查）（**✓ 2026-12-02 复查：19 个官方插件源码只 import `@henira/protocol`（包根）与 `@henira/kernel`（仅 type）；无 `@henira/server` / `@henira/config-loader` / 并列插件 `src/` / 深 `dist/` 路径；`check:deps` 机械闸同规则**）
- [x] 示例会话（mock）跑完 fs+shell 工具流（**✓ 批 B 2026-11-20**：examples/mock e2e「判据②」write → read → edit → bash 全链，`pnpm --filter @henira/example-mock test`）
- [x] 能力服务装载强制有测试：工具件声明注入的服务不在场 → 不装载 + 告警；关掉 fs 服务件 → fs 工具全体缺席、系统照跑（D-049）（**✓ 批 B 2026-11-20**：server.test「能力服务装载强制」+ facade.test 双形态同语义；宿主装配层预检对官方 preset 条目同规——kernel start() 静态检查为最后防线）
- [x] 插件管理面：坏插件告警可见；版本切换、卸载（默认保留数据）、数据区删除正确；无导入 / 市场入口（D-019 / D-029）（**✓ 2026-12-02：`GET /api/plugins` 带 `versions`（降序）+ 设置页版本下拉钉版；`GET/DELETE /api/plugins/:id/data` 展示占用 / 显式删除（二次确认、超上限截断、拒穿越）；卸载默认保留数据；坏插件 `reason` 行可见；无导入 / 市场入口；server + SDK 双形态 + 组件测试 + 真浏览器 `plugins.e2e` 6/6（版本切换 / 数据删除 / 卸载保留三态）**）
- [x] UI 门面：示例插件 UI 用 `sendPrompt` / `onTurnFinished` / `useResource` 跑通；事件订阅双向流有测试（D-042：类型过滤 / 有界队列背压 / 终局必达）（**✓ R202 / D-085 2026-11-24**：`subscribe` 帧级词表（Row.kind / turnId）+ 每订阅者队列 + 终局必达、`onTurnFinished` 当前会话 own-send 映射；`test-support/browser-e2e/src/facade.e2e.ts` 第三方探针插件真浏览器跑 `sendPrompt` / `onTurnFinished` / types 过滤（**R203 / D-086**：连发两句——第二句入队，账本 `queueId` 回声对回后双回执）；`useResource` 由 C5 MCP 管理面消费）
- [x] 执行中向用户提问（R184 / D-074）：`ask_user` 专用工具（与审批分离，答案即工具结果）＋ 提问卡（单选 / 多选 / 自定义 / 多题分页 / Esc 取消 / IME 守卫）＋ 痕迹行问答对 ＋ 重启修复收口；server REST + SDK 双形态 + 浏览器 e2e（答题 + 取消）+ 真 key 活体（明暗双主题）
- [x] 浏览器 e2e 通过（Playwright 无头 chromium，进 CI）：serve 起服务 → 无头浏览器连入 → 发回合 → 断言行流式渲染 → 审批卡收答；截图留档（流式中 / 完成 / 审批卡 / 明暗双主题）——jsdom 组件级测试不替代本条（`test-support/browser-e2e` serve.e2e.ts 两用例；落地时真浏览器抓修三 bug——?ui=safe 入口漏接线 / 开场选会话未同步 Shell / 暗色变量组 :root 容器错位，见 4f3a86b；CI 绿 run 44019290772 + 截图 artifact 留档）
- [x] 界面优化一轮落地：视觉打磨 + markdown 渲染（**✓ 2026-12-02 用户判定通过：界面已看过、觉得还行，免「优化前后对照图」；后续需要调整再说**；界面 = v0.1.0 门面）
- [x] 界面收口批（R188 / D-075）：左栏标题/相对时间 + 空会话草稿态 + 中列 header + 设置四页行卡重排 + 预览打开方式（弹窗/右侧按文件/图片各自可设，`ui.preview`）+ 右栏预览 tab + diff 高亮 + 工具开合 300ms + CSS/组件二次拆分（明细与测试见 D-075；「界面优化一轮」整体判据的优化前后截图人眼拍板仍随真 key 验收）
- [x] 预览缝批（R190 / D-076）：`sidebar.right.preview.<后缀>` 渲染挂点接线——官方兜底体显式占通配 `*`、插件按后缀（复合后缀最长匹配）注册/顶替、卸载与崩溃回落；预览键全族 single 占用；工作区文件读取 `GET /api/sessions/:id/file` + SDK `readWorkspaceFile`（cwd 围栏 + realpath；文本 1 MiB 截断 / 二进制 base64）；行出窗按当前磁盘文本回落；e2e 插件接管→停用回落 + 真 key 活体
- [x] 输入框权限模式（R197 / D-080）：`PermissionMode = ask | full` 按次绑定（与模型/思考档同构；`turn/start` 落账审计 + 队列条目持久化）；会话级 ui-state 记忆 + settings 新会话默认（设置第五页「权限」）；审批链水瀑后自动放行（`decided{mode:"full"}` 审计标记；硬拒/deny/hook deny 不动）；工具排左端权限 chip（full 警示色 + 升格风险确认卡）+ e2e 七步全链
- [x] 命令级权限规则（R198 / D-081）：三层存储（会话事件 `decided{scope,rule}` / 项目 `projects/<key>/permissions.json` / 全局 `config/permissions.json`）+ `commandExact` 精确命令 + 卡四钮/三钮 + deny 跨表压倒一切 + 项目写盘失败降级一次 + 权限菜单计数/清空 + e2e 真浏览器
- [x] 权限管理面（R199 / D-082）：设置 › 权限只含持久策略（项目选择器 + 项目/全局规则逐条查看/删除，确认框、deny/全局警示、坏文件 409 不覆盖）；本会话允许只在 chip 规则面板逐条撤销；deny 仍一次性；`SettingsModal` section 深链修复；SDK/双形态 + e2e 三用例（会话逐条撤销/项目删/全局删）
- [x] 对话滚动视口/输入卡右缘对齐（R200 / D-083）：滚动视口铺满中列（滚动条贴最右，`stable both-edges`）+ 正文列改内层限宽列 + composer 外层按实测槽宽同宽内缩 → 用户气泡右缘 = 输入卡右缘、正文左缘 = 卡片左缘；e2e 1024/1280/1920/右栏开合四组量数（红测缺槽内缩差 15px）；纵向全高轨道留结构批
- [x] 三栏卡片化（R201 / D-084）：左/中/右三栏 = 1px 描边 + 12px 圆角卡片（拖宽把手 4px 即栏缝、缝只在栏间、四周贴窗口；最大化右栏同为圆角全屏卡）；卡片底色/阴影零改动，R200 对齐不变量在卡内成立；e2e 缝宽/四周贴窗/圆角/描边/最大化断言 + 活体截图（1280 明暗 / 1920 亮色 / 最大化 / 权限菜单与模型弹层不被裁切）
- [x] 卡死治理批（R193 / D-077）：删前端 3s「响应停滞」判据（忙碌行恒走秒；≥60s 中性「仍在等待模型响应」）；plugin-llm per-part 空闲看门狗（默认 180s，settings 覆盖）→ `LlmError(LLM_STREAM_IDLE_TIMEOUT)` → ErrorRow + 可行动中文；SSE 客户端字节看门狗（30s 含心跳）→ 自动重连 + `onLinkState` 5s 抗闪横幅 + 重连边沿补拉当前会话（服务重启后不卡 busy）；`stop()` 收口事件泵；帧消费监督重启；e2e 静默 provider + 活体杀 serve 重连
- [x] 三家真 provider 经 serve 链路（REST + SSE）各跑通带工具回合（真 key，env 门控不进 CI；M2 真跑是 examples/real 直连引擎，本条补宿主链路），并**逐形态验收截图点开看**。**真 key 采样先行（2026-11-17 改拍板）**：markdown 渲染的开发素材直接用三家真 key 跑真实样本（标题 / 代码块 / 表格 / 列表的真实分布），照样本做渲染、做完立刻真 key 复看显示效果（markdown / 代码块 / 截断 / 用量）——不拿 mock 编样本；**mock 只留稀有形态清单**（推理块 / 错误回合 / 拒绝 / 中断 / 多工具 / 插话——真 key 难以稳定触发，mock 确定性重放，兼 CI 离线回归）（**✓ 2026-12-02 自检通过：三家 × 12 形态（普通/markdown/代码/表格/推理/工具/审批/提问/中断/长输出/用量/压缩）+ 出错回合，49 张截图与 `SELF-CHECK.md` 在 `artifacts/acceptance/2026-12-02/`；P3 收敛：审批挂起时工具行动词已改「等待审批」（按 callId 精确匹配，结算回原词）；「压缩 skipped 无反馈」撤回——活态提示本已存在（`state.compactionNotice` 输入框上方一行，非缺口）；结构化输出截断不可由官方工具触发，不修（mock e2e 锁形状），不挡关账**）
- [x] `changeset version && publish` 干跑通过；README 英文版就位（**✓ 2026-12-01：26 包 0.1.0 真 publish 完成、GitHub Release v0.1.0 已发布（Latest）、`npx` 真装冒烟通过；README 英文扩写随批 D 落**；D-098）
- [x] 官方插件文档齐全：一包一 README、一工具一 md（文档粒度规矩见仓库根 [AGENTS.md](../AGENTS.md)）（**✓ 2026-12-02：19/19 README；工具 md 10/10（补 `plugins/ask-user/tools/ask_user.md`）；MCP 动态工具名例外已在 `plugins/mcp/README.md` 注明**）

## M5 官方插件二批

**前置**：plugin-subagent 设计文档已出（[subagent.md](./20-architecture/subagent.md)，2026-12-02 工作稿 v1.4——四家亲证复核 + 两路独立盲审 + 本仓补读 + 所有者拍板「子智能体审批/提问一律不问」（§3.9 改判，2026-12-03 已批准）；改动面清单见 §4.1；落码按 §16 分批）；**plugin-todo / plugin-goal 设计文档同批定稿（任务族经 D-099 裁剪：三件砍两件，todo / goal 两份设计文档新起草）**；**plugin-compaction 已提前落码（2026-11-26，D-091，不再等 M5）**

**内容**：plugin-subagent / 任务族两件（**todo / goal**——**D-099 裁剪**：plan 退场、tasks 名弃用、无 scope 双轨、存储定账本事件；D-041 / D-049 / D-063 任务族段落以 D-099 为准；服务化拆包 D-049 中 plan 工具件随之取消，todo 服务契约随本批设计文档定稿；plugin-compaction 已提前落码，D-091；**web 族四件（web / web-tools / web-search-deepseek / web-search-tavily）已提前落码（2026-11-28，D-096）替代原计划单件 plugin-fetch**）

**完成判据**：

- [x] 压缩插件在超预算会话上触发且失败可见（P2）；替换区间不碰头部系统块（[session.md](./20-architecture/session.md) §4）有测试（**✓ 2026-12-15 M5 收尾复查：compaction 已提前落码（2026-11-26，D-091）——触发/失败可见/头部不碰三条各有具名测试**：`plugins/compaction/src/compaction.test.ts`「压力触发一次压缩：同形摘要 → 原子替换 → 压缩行 completed；原事件不删」（:181 触发 + 失败可见由「熔断 F-7：摘要连续失败 3 次 → 停自动压缩并广播」:309 承接）+ `plugins/compaction/src/selection.test.ts`「系统消息夹在头部中间：区间截到系统消息之前（I-3）」（:255））
- [x] subagent：并发上限 / 嵌套深度 / 取消传导 / 后台完成注入守卫有测试（审批规则见 [tools-approval.md](./20-architecture/tools-approval.md) §3.2；**✓ M5 批 1 已落码 2026-12-03**：agentHost 缝（server / SDK 双形态）+ 服务件/工具件 + notice 全套（幂等/转义/不解冻）+ 审批永不问（快照 + 自动拒 `subagent-no-ask`）+ 恢复对账 + UI 卡片/子会话视图；单测+集成四景（[packages/server/src/subagent.test.ts](../../packages/server/src/subagent.test.ts)）+ 真 key 两景过（Agnes glm-5.3-flash：explore 侦察 completed + general-purpose 越界 shell 自动拒，截图 artifacts/real/subagent-*.png）；**批 2 已落码 2026-12-03**：send_message 续聊（REST + SDK + 子会话 composer）/ subagent_fork / 父会话 fork 复制规则 / 子智能体面板 / 无进展提醒 / 父压缩 `subagents/state` 快照 / usage 汇总；单测 + 集成七景 + SDK 双形态 + 真 key 续聊景（截图 artifacts/real/subagent-batch2-*.png）；**批 3 呈现修订 2026-12-03**：子智能体卡片单行进「已工作」折叠体（settled 通知不进时间线）、右栏子会话复用主回合壳（已工作 N 秒/折叠/回合尾）+ 主 composer 白卡、同 runId tab 去重（已开则聚焦）；1920 宽屏活体截图复核 artifacts/real/ 另存；**批 3 修补（同日）**：轮分堆改按 turn 全场归堆——晚到结算通知带旧轮号曾把同轮切成多块同 key（叠影/空白/闪烁根因；interfaces #18 + turn-units 单测锁；活体复测重灾区会话：轮头各一次、零叠影、静置收敛）；**批 3 修补二（同日）**：SSE 子会话自愈（snapshot 路由 childEntry 兜底 + ledgerEvents 扫 subagents/ 嵌套账本 + 宿主 15s 数据保险丝 store.resync，interfaces #19——子 tab 断流后卡「工作中」不再实时输出、刷新才好的根因）+ 子智能体控制四工具行词表化（interfaces #20，wait_agent 原始 JSON 没人看得懂）；**批 3 修补三（同日）**：等待期间用户可提问——waitInput 把等待期普通排队消息升格插话并叫醒（dsh「including user steering」同义，interfaces #21）+ 派发工具描述补 dsh 守夜纪律句 + 输入框占位补 Ctrl+Enter 插话提示（诱因：GLM 连排 wait_agent 长守 3–5 分钟，用户 Enter 被锁到回合末）；**批 3 修补四（同日）**：wait_agent 缺省不注册（B，ZCode 弃阻塞等同路——派完收工、报告通知开新回合）+ 开启也硬钳 60s 窗口（A；诱因：修补三后 GLM 仍三次传 timeoutMs=300000 守夜 114.9/3.1/44.2s，软指引失效走机械闸，interfaces #22）；**批 3 修补五（同日，真浏览器点击验收批）**：活体六枪全修 + 参考基线拍板「主参考 [dsh]，例外 [zcode]」——①tab 合并挪宿主门面（行 memo 冻结旧 uiState 互顶，interfaces #23①）；②停止按 runId 直达 + UI 不吞错（#23②）；③派发起名+预留同步原子，幽灵子智能体根除（#23③）；④sleep 硬闸 ≥25s 拒 + 纪律句进 system message（#23④，例外取 [ZCode]）；⑤「子智能体结果待进场」占位卡删除（#23⑤，无四家先例）；⑥孩子权限与 composer 同口径下放 full（#23⑥）
- [x] todo："一条主线"规则有测试；状态对不上时按日志重建走得通；todo 变更落会话账本 `todo/*` 事件（不建独立文件/旁挂 json，D-099）；回合打断不自动收口未竟条目（新回合模型见面自行收口）（**✓ 2026-12-15 M5 收尾复查：todo 已落码（2026-12-14，3c01099）——四项各有具名测试**：`plugins/todo/src/index.test.ts`「一条主线：重写覆盖旧清单，最后一条即当前状态」+「>1 in_progress 拒」（一条主线）、「开档重放：账本里最后一条 todo/write 重建派生缓存，重启后首个回合即重注入」+「催更计步跨重启恢复」（按日志重建）、「合法清单 → todo/write 事件（ignorable: true）」（账本事件不建文件）、「回合打断不自动收口：turn 切换不产生 cancelled，重注入保持原 in_progress」（打断不收口））
- [x] goal：自动续跑（目标未达成开下一轮）/ 终局判定（completed / blocked / 轮数上限）/ 预算与熔断有测试（结构参照 dsh goal 包，参数自研，D-099；**✓ goal 批已落码 2026-12-14**：`goal/change` 单事件全量快照（dsh fold 严格校验进口）+ 三工具（get/create/update_goal，CAS + 人类回合/goal-round 鉴权矩阵）+ `loop/idle` 边沿驱动 + queue v3（goal-round 条目，冻结只入队不解冻）+ `session/appended` 轮折算实时性 + 重启不复活（armed 恒失 + 队列清残留）+ goal 服务槽四端点（含 edit）+ GoalDock/徽章/locale；**评审批（2026-12-14）**：C-1 变更串行链 + 驱动重入闸/在飞守卫 + remove 守卫例外口 + prompt source 透传 + validators/端点/GoalDock 测试补齐；blocked 机制层照 dsh（工具闸轮数下限 + 提示词纪律），参数 256/3 待活体定标回写 goal.md §5）
- [x] web_search / web_fetch 免问（D-039 默认放行层）在判定链测试覆盖（✓ D-096：approval service.test「web 工具同走默认放行层」）
- [x] 本批插件仅经公共注册路径装载（P8 复查）（**✓ 2026-12-15 M5 收尾复查：`plugins/*/src` 全 23 官方包 153 个源文件全量 grep——生产文件 93 个对 `@henira/server` / `@henira/config-loader` / `@henira/plugin-*` / 跨包相对路径 / 深层 dist 路径**零**命中；kernel 生产引用 26 条全 `import type`（协议依赖一律 `@henira/protocol` 包根，181 条 import 实测分布 protocol×112 / kernel×50 全 type / llm-mock×6 仅测试）；集成测试文件 13 条兄弟插件 import（loop / compaction 的 test 装配 session / tools）属测试基建合法命中；`pnpm check:deps` 机械闸同跑通过（34 包）。M4 复查（2026-12-02）之后新增 4 包（todo / goal / subagent-tools / web 三件拆分）全部经同一公共注册路径装载**）

## M6 官方插件三批（读者 4）

**前置**：命令怎么进输入框定稿（[50-open.md](./50-open.md) 🟡）

**内容**：plugin-skills / plugin-mcp / plugin-hooks / plugin-commands（D-041；skills 服务契约随批定稿，D-049）· AI 创建插件 / 技能工作流（创建技能随 plugin-skills 发布，D-026）

**完成判据**：

- [x] 读者冒烟：插件包带 skills / mcp / hooks / commands 四类槽位——新会话里技能目录注入且可激活、MCP 工具进注册表、钩子拦截与放行正确（**钩子角已收口（2026-12-17）：plugin-hooks 单元 + 真实 spawn 集成 + `hooks.e2e.ts` 真浏览器冒烟全绿（hooks.md §11.11；首回合 UPS 判据修正 D-103）；skills / mcp / commands 三角 2026-12-21 四读者合并冒烟全过——按用户令弃 mock 包改真包** four-readers 1.0.0（真 stdio MCP 服务 + 真钩子脚本 + 真命令），真 key GLM-5.3-flash 真浏览器四条全过，产物留存 `D:\henira-readers-1221\`）、命令进输入框且 `$ARGUMENTS` 替换正确（空参/实参双验）；外部 `.agents/skills` 根只读生效（D-020，外部根技能激活实证）
- [x] AI 创建插件：按《插件规范》创建一个内容包（槽位 / 界面 / 引擎模块），新会话生效；带 `engine/` 的包走确认卡流程、同 id 替换后失败可回落官方（D-048）；坏清单插件被跳过且告警可见（**✅ 2026-12-22 收口**：commit-helper 真包正路生效实证——skill 工具真激活出稿 + /commit 注册与 `$ARGUMENTS` 展开 + 斜杠菜单双可见；确认卡拒/放两路活体（awaiting-confirm fail-closed → UI 确认并启用 → loaded）；坏清单 name≠id 跳过 + 告警逐字对齐规则、**告警已上管理面**（pluginSnapshot warnings + 设置插件页告警区，b20e1a5）；同 id 三档活体探针揭 P1 缺口——外圈命名槽影子包 500 砖化新会话、无名官方件无声共存（d72ddb5 修：preparePlugins 撞官方 id 整件拒装 failed 化，goal 影子包复测建会话 200 + failed 原因可见；「真替换」语义另案，官方 id 为保留字）。产物留存 `D:\henira-criteria2-1221\`（验收会话 s-mxx4kfg3-ef1aad + 截图 5 张 + 验证脚本））
- [x] 26 个官方插件全部发布（台账对齐后口径，原 25 漏计 subagent-tools），全部仅经公共注册路径装载（P8 终验）——**✅ 2026-12-21 收口**：v0.2.0 全仓 33 包上架（release run 50744148505；7 新件经 staged 占位转正/手动首发 + 26 件 OIDC workflow 发布；发布链坑册 = pnpm11 回归降 pnpm10 发包 + .npmrc 空 authToken 令 OIDC 跳步 + trust 绑定 2 天未首发即过期须重绑）。P8 装配路径审计过（2026-12-21）：官方件经 #builtinDefinition enabled 闸 + D-049 装配层预检同规（session-registry.ts:513），与目录件同形状汇入 #startHarness→createHarness 同一 mount；反向证据 = 目录件失败回落官方（D-048）+ 撞内圈槽名拒装（§7.1）——官方件为被替换基线，无特权旁路。**后注（2026-12-31，D-112）**：现行口径官方引擎件 27（内圈 6 + 外圈 21）+ 界面件 9（web-ui + ui-_），全仓 43 包（插件 36 + 宿主 7）——v0.2.0 的 26 个插件包 = 25 个引擎官方件 + web-ui，之后 M7 加 plugin-manager、D-108 加 plugin-attachments、D-112 拆出 8 个 ui-_ 且 web-ui 归入界面件 9。

## M7 AI 创建插件工作流（plugin-manager）

**内容**：新建官方服务件 `@henira/plugin-manager`（安装口 + 会话内管理工具 + 装配回执 + 自保护，D-105；dsh boot/plugin-manager 全实现层对照，2026-12-22）· 包格式 npm 工程化（清单 plugin.json → package.json，Henira 字段住 `"henira"` 键，**无双认**）· **装了就生效**（D-016 原话兑现：内容槽即时可见 + 引擎件确认卡放行后受影响会话回合边界重建插件装配——软重启语义，内核静态装配不动；「新会话生效」为 v1 妥协，作废）· 创建知识正名（plugin-creator 整包 + skill-creator 瘦身单技能，ZCode 分工）· 插件的家保持纯目录（pnpm/registry 机器不跟，安装口留「来源可换」缝，市场批以分发形态重判）

**完成判据**（2026-12-22 全销——M7 七笔 653c1b7/7af7a38/a6fa19c/e38a959/fc74fb9/ad92b8a/eb28b67 + 文档 6d7317a；活体真 key 真浏览器 GLM-5.3-Flash，产物 `D:\henira-m7-1222\`：审批卡/确认卡/收官截图三张 + 验收会话 s-mxya7ffo-ffcf95）：

- [x] **包格式**：package.json 为唯一清单（name/version/description 兼任 id/版本/描述且 name 必须等于目录 id；engines.henira 兼容门住 npm engines 对象（dsh engines.dsh 同款）+ `"henira"` 键收 ui/engine 段），plugin.json 形状不再识别；skills / commands / hooks / mcp / agents / ui / engine 七槽语义与校验全链不变有测试；plugin-creator（整包 npm 形状）与 skill-creator（瘦身：单技能，裸放 `.agents/skills` 或包内槽）各自照做真包实测生效；plugin-creator 组织照 D-105 决定 4 方法论落（薄入口按任务分篇 + 一页纸工作流 + 整包可拷模板实测——拷出 workspace 改名即装）（✅ 2026-12-22 活体：模型照 plugin-creator 造 poem-daily/quote-collection 两真包全链跑通；skill-creator 瘦身在册；commands.e2e 菜单定位随新技能行锚定修正 757da18）
- [x] **安装口**：plugin-manager 服务件单一安装端口（v1 只收本地目录，来源接口留扩展缝），两消费者活体——设置页「添加插件」按钮收目录装载；会话内受控安装工具（模型只写 workspace，工具搬运安装、逐次审批，禁手摸 HOME）；管理件自保护（不可被自己停用/卸载/替换）有测试；存量 plugins REST 改薄壳转发（✅ 2026-12-22 活体：ask 档安装卡逐次弹卡实锚 + 设置页「添加插件」UI 装卸全链 marker-pack + 自保护三拒单测；plugin_manager 工具六动作）
- [x] **装配回执**：安装/装配结果经工具回执给模型——`application`（applied / failed / awaiting-confirm…）+ `nextStep` 码表（对齐 dsh tools.ts 静态映射形状：拒装码/失败类/重启原因各一句）；模型装坏包读到失败原因可自述、装好包当前会话真用生效（装了就生效）（✅ 2026-12-22 活体：evil-shadow 伪装 plugin-goal@9.9.9 被回执 [official-collision] 拒，模型自述「官方 id 保留机制拦下影子替换」；码表 PLUGIN_NEXT_STEP 五句住 protocol）
- [x] **装了就生效**：会话账本与历史不动——内容槽（技能/命令）装完即时可见；引擎件确认卡放行后受影响会话**回合边界重建插件装配**（软重启语义，内核静态装配契约不动）有测试；卸载/停用/崩溃走同一通路回落官方、存量会话不断服（✅ 2026-12-22 活体：确认卡放行后 serve 日志「插件装配已回合边界重建」机证 + probe_engine 本会话实调成功 `engine-probe alive`——确认当轮不可见、次轮边界注入，与回执语句逐字一致；软重启语义单测锁投影同一）
- [x] **全链活体**：真 key 真浏览器——会话内「帮我做个 XX 插件」→ 照 plugin-creator 造 npm 形状包 → 工具安装 → 回执可见 → 当前会话技能/命令真生效（不建新会话）→ 停用/卸载可逆；全程真包真目录（mock 禁入验收叙事）（✅ 2026-12-22 活体收官：会话内「帮我做插件」→ 照 plugin-creator 造包 → 工具安装逐次审批 → 回执 → 本会话技能/命令真生效 → 引擎件确认→重挂→probe_engine 实调 → 停用/卸载可逆全链，GLM-5.3-Flash 真 key 真浏览器 1920 视口，产物 D:\henira-m7-1222\）

## M8 行级覆盖（真替换另案转正）

**前置**：M7 落地（补丁声明住 package.json 形状、回落走 plugin-manager）；开工前四件设计稿（补丁声明形状 / 可覆盖贡献点清单 / 确认卡文案 / 回落语义）讨论定稿并立 ADR

**内容**：包内声明式补丁按名字盖官方贡献点（**工具 / 服务**；事件 v1 不做——监听器无名不可指认，D-106 决定 6；技能 / 命令 / 子代理照走 §7.1 同名链不加新机器）+ 确认卡扩展（卡上写明盖谁）+ 卸载无痕回落（**结构性成立**——补丁声明只住包内版本目录，删包 = 删补丁，settings 卸载已全键清；dsh patch.ts:25-78 写前重算清理机器不搬，前提不同构：dsh 补丁行攒在用户共有档案文件会留垃圾行，我们重算 = 重挂本身；D-106）

**完成判据**：

- [x] 设计稿四件定稿 + ADR 立册，plugins.md §7 扩写（✅ 2026-12-22：D-106 立册（声明形状/可盖清单/覆盖裁决/应用机器/确认回执/事件不做六决定）+ plugins.md §7.3 扩写 + 本节内容行同步；dsh 补丁机器全实现层取证清账随 ADR 备注）
- [x] 行级覆盖活体：用户包声明盖官方某工具/服务 → 确认卡放行 → 官方行被盖、管理面显示「被覆盖（来源+版本）」→ 卸载用户包官方原样回来（无痕）（✅ 2026-12-22 真 key 真浏览器 GLM-5.3-Flash 全链：设置页「添加插件」装 read-patch（盖官方 read）→ awaiting-confirm 卡 + 回执 overrides 带 `tool:read` → 「确认并启用」→ 回合边界重建 → **模型实调 read 走补丁实现**（工具卡现 `patched-read: this response comes from the read-patch pack`，模型自述「read 被插件补丁接管」）→ 管理面双向可见（补丁包行「工具 read 已生效」徽章 + plugin-fs-tools 行「被覆盖」徽章 + 明细「被覆盖：read-patch@v1.0.0 · 工具 read」逐字对齐判据原文）→ 卸载 → 重建 → 再实调 read 返回 `hello from m8 live` 真实文件内容 + proof 文件锁定不增（无痕铁证）+ 被覆盖投影清零。产物 `D:\henira-m8-1222\`（5 截图 + 验收会话已删 + settings 残留清零））
- [x] 回归锁：同 id 整包仍拒装（官方 id 保留字，d72ddb5 语义延续）；被盖服务槽的包卸载/崩溃回落官方实现有测试；真 key 真浏览器验收（✅ 2026-12-22 cfb2f68 CI 51053785790 绿：双挂起矩阵 8 例（applied 两向序/failed 回放官方/inert patch≠add/refused 内圈保护/第三方撞名拒/裁决后常驻策略/无计划直通）+ discovery 声明解析 5 例（归一/坏项丢弃/服务盖四路 applied·refused·inert·failed/两家争盖第二家 failed 剔装载/停用件 inert）+ server 全链两笔（工具盖：装→确认→重挂→模型实调走补丁→双向可见→卸载无痕回落；服务盖：整件退位→换位表撤销→D-048 崩溃回落循环官方复位）；**落码顺带修 M7 重挂机既有缺陷**：#remountEntry 早退（回合在跑/队列非空）误清挂起旗——排队场景旗子丢失回合边界永不重挂（D-105「冲完再挂」反例），改兑现成功才清旗；真 key 浏览器验收见上条）

## D-109 全量可替换机器（顶替语义 v2，2026-12-26 立项）

> **2026-12-30 D-112 修订**：`replaces` 整包替换通道退役（外圈官方件改 npm 可卸、换 = 装新删旧），mount 座位台账与双行双开关随之拆除；事件盖 / 跨包盖 / `ui.*` 零件槽 / 槽级过闸保留（本节其余内容照旧）。见 D-112。

**前置**：M8 落地（D-106 行级覆盖 v1）；dsh @22f5e5ba5f 补读清账（cordis 同名硬拒/替换编排/inject 面——裁判规则五条零修改）

**内容**：事件盖（kernel 四注册器监听器具名 + 同 `(type, name)` 压制回落 + patches event 种类 + 运行期并入双挂起核验管线）· 跨包盖（`officialSlots` 门槛退役——官方/他件供货即可盖）· `replaces` 整包替换（官方件整件退位/无声明撞 id 拒装/管理件不可替）· 心脏过闸（CORE_SLOTS 拒盖撤销→强化确认卡 + 坏包 failed 官方照供）· 前端 `ui.*` 零件槽名册七名（字面量真源 `UI_PART_SLOTS` + 宿主词表导入认领 + 全 single + `slotPart` 消费机器 + 契约面七 props 具名）· henira-doc 替换教学全套 + 模板两套（规则全文 = [plugins.md](./20-architecture/plugins.md) §7.4 / [10-decisions.md](./10-decisions.md) D-109）

**完成判据**（2026-12-27 全销——批 1 四提交 5072db5/07552c2/1f10341/039be38 + 批 2 3d7b1e7 + 批 3 知识侧 94d224a 全 CI 绿；六幕真插件真浏览器 serve 18923 真 key，截图 `D:\henira-live-1227\`）：

- [x] 批 1 后端语义：事件盖/跨包盖/replaces/心脏过闸 + kernel 45/loader 131 锁测 + 活体三幕（事件盖行为级标记经模型复述/心脏桩真回合死 `llm.stream is not a function`/停用官方回位）+ 定向审查修复批（replaces 瞄核心槽三层断裂全修：mount 预检豁免扩 `replacesTargets` / discovery `state.replacesCore` / 错报分型）
- [x] 批 2 前端零件：名册七名 + foundationModule 双通道同灌（插件通道 + 安全模式）+ `slotPart`（槽上一次解析 + 静态默认件兜底）落地全部官方消费点 36 处（settings 下拉 5/版本切换/确认弹窗、composer 思考档/goal 确认/状态盘、conversation 工具行 chrome 11 件/copy-button 4 处/折叠行/审批 diff、宿主 markdown 代码块复制钮经 `mdOpts.parts` 注入）+ 契约面七 `…Part` 别名入 `SlotPart` 联合 + 锁测四组（名册三方对账/真词表 single 顶替回落冲突/slotPart 契约/doc 镜像 24 键零差）+ 三幕活体真包 ui-part-swap（select 全产品齐变/工具行换装/停用免刷新回落）；批后定向审查零代码问题（P3×2 文档侧折进批 3）
- [x] 批 3 知识侧：plugins.md §7.4 落码状态行补齐（批 1 段 + 头注指针）+ henira-doc 五文件替换教学（patches 三种简写键正字法/声明必须兑现/争盖第二家 failed/CORE_SLOTS 强化卡 + `replaces` 整包形状 + ui.* 唯一正路句——patches/replaces 不收 UI 名）+ 模板两套从活体真包沉淀（ui-swap-pack 照 ui-part-swap / engine-swap-pack 照 evt-patch）+ triage 补争盖/未兑现/心脏三行
- [x] 六幕总验收（2026-12-27 真插件真浏览器）：①盖官方服务复验（llm-patch 启用→真回合死在桩 `code:LLM_STREAM` → 停用新会话答「2」）②事件盖（evt-patch 补丁行 `applied` → 模型逐字复述 `EVENT_PATCH_PROOF_1226`（问句无此串=唯一来源监听器注入）→ 停用新会话「无」）③争盖（llm-patch2 同瞄 llm 槽 → `failed`「补丁目标 "llm" 已被 llm-patch 盖——整包拒装」回执 + 先家 `applied` + `core:true` 徽章）④replaces（plugin-goal 9.9.9 在案读面 `replaces` + 官方行 `overridden[{kind:package}]` 投影 → 停用投影清 → 重挂新会话装配重现——投影装配锚定语义确认）⑤ui.select（ui-part-swap 设置主题+composer 思考档同屏双换装 → 停用免刷新原生回位）⑥整域顶替（右栏整列换时钟面板 → 停用官方 tab 框架整体回归）
- [x] 终极判据（AI 照文档建出能真替换的包）：真会话 s-my51kz1x-81ad37（GLM-5.3-Flash 真 key）单轮自主完成——读 henira-doc 参考文件 → 选 `sidebar.right` 整域顶替路 → 照模板建 `ui-clock-panel@1.0.0`（人话描述 / `engines.henira ^0.3` 版本门照方法论读运行版本 / token 配色 / replaceSlot 语义注释全兑现）→ `plugin_manager` 安装 `loaded` 零警告 → **自行完成三件验收**（行为可见 + 覆盖行 + 停用回落，亲查官方右栏 DOM 类名证实 tab 框架回归）→ 交付报告带包 id/位置/卸载说明；独立复核三证全过（像素级：右栏整列时钟走字截图；REST：loaded+声明读面零警告；包形状质检）

---

## D-110 回复区围栏渲染缝（`ui.reply-fence.<语言>`，2026-12-27 立项）

**前置**：D-109 批 2 零件机器（parts 注入表 + keyed 词表）；1b 挂账转正（回复正文无插件挂点）；dsh 官方缝 `conversation.chat.markdown.fence` + dsh-genui 双证（规则全文 = [plugins.md](./20-architecture/plugins.md) §7.5 / [10-decisions.md](./10-decisions.md) D-110）

**内容**：词表 keyed 前缀 `ui.reply-fence.`（后缀 = 围栏语言词，全族 single）· markdown 管线 CodeBlock 按语言分发（两臂共用单点；SlotBoundary 隔离崩溃回落官方块）· meta 透传（remark 插件 → hast data-meta）· 契约 `ReplyFencePart` 出 `@henira/ui-foundation` · henira-doc 镜像 + `reply-fence-pack` 模板（第 17 种可建形态）

**完成判据**：

- [x] 批 1 宿主缝：词表前缀 + `isSingleSlot` 族 + CodeBlock 分发（顶替/包层/未命中/streaming 四态）+ meta 透传 + 契约类型入 `SlotPart` 联合 + 锁测（真词表认领/冲突/回落 + 渲染四态 + 别名不折叠 + 崩溃隔离 + 镜像 25 键零差）+ gate 九闸绿（2026-12-27，3740388 推 main；首推 CI 栽在册 row-render flake 单跑绿定性）；**批 1 补丁（审查自纠）：契约补 `ctx`（WebPartContext）——动作回传通道 `ctx.client.prompt(ctx.sessionId)`，宿主 partCtx 快照注入 mdOpts，缺 ctx 回落官方块；流式臂 IncrementalMarkdown 补 parts/ctx 透传（照出 D-109 复制钮零件表流式臂缺席的潜伏缺口）**（609b5df 推 main，CI 52128704740 绿）
- [x] 批 1 定向审查（代码亲读，修瑕重推）：发现并修 ctx 缺失 + 流式臂透传两层（见上），登记簿/分发/回落三层锁测全绿
- [x] 批 2 知识侧：henira-doc 教学段落（ui-slots.md「Reply-fence slots」节 + How to choose 第 2/3 步补围栏路）+ `reply-fence-pack` 模板（package.json / ui/main.js / README 三件）+ SKILL.md 表行 + checklist.md 交付单行 + slot-doc-sync 绿（e6f07a4 推 main，CI 绿）
- [x] 批 2 真包活体（2026-12-27 夜，GLM-5.3-Flash 真 key 四会话并行、真浏览器 Playwright 1920×1080）：**四包全 loaded 零警告**（json-download→`ui.reply-fence.json` 包层 / quiz-inline→`quiz` 交互 / reply-progress→`progress` 卡 / mermaid-flow→`mermaid` 图——四个标记各自独立选定）。实证六幕：①json 包层（官方代码块完好 + 「下载 JSON」按钮真触发下载 `json-20261227-233305.json`）②quiz 判卷（四选项真渲染 + 点 A 即判 + 「再来一组」→ `[界面动作]` 消息真进对话流 → 模型接续出新卷——动作回传闭环全通）③mermaid 接管（围栏变真图形：圆角节点 + 箭头 + 源码折叠条；同回复的 `text` 码块保持官方渲染——按语言隔离正确）④停用回落（disable reply-progress → 码块 1→4 原始 JSON 可见；re-enable → 卡片回归）⑤同语言冲突（clone 同 key → 浏览器侧 `slot conflict … (D-022)` → UI 面整批回滚、原主照常）⑥历史行自愈（认领件修复后 reload，旧账本围栏行全部重渲染成卡——账本真源语义）。截图 `D:\henira-plugin-survey-1227\fence-*.png` 七张；批后审查修两包瑕（mermaid-flow `process is not defined` 致 UI 面装载失败 / reply-progress 空解析 `return null` 隐形——改 JSON 行容忍 + children 兜底），修后四包零警告

---

_发布后的演进（ backlog，不排期）：黑窗口聊天（cli 包：单发 prompt / Repl）、桌面 Electron 宿主（A1 薄壳，D-035）、`examples/cloud` 云端部署样例（D-036）、TUI 与移动端（形态待定，[hosts.md](./20-architecture/hosts.md) §6）、评测闭环（回放即评测输入）、沙箱插件、ACP 等协议接入、进程边界 SDK（JSON-RPC 子进程形态）。_

## D-111 插件放行卡（三闸合一，对话单点确认，2026-12-29 立项）

设计定稿（plugins.md §5.1 / 10-decisions D-111），落码待批。

- [x] 批 1 宿主语义（3aa8f62，CI 绿 52444342138）：release 预览 + 放行卡骑 approval 交互（零新协议面，对码修订）+ install 免薄审批（缝监听器）/confirm 动作（必弹卡）+ 回合开头主动挂卡（awaiting 幕去重）+ 单测；**改约**：不设 REST release 端点（无消费者不出生），旧三端点批 2 直接退役
- [x] 批 2 前端与收尾（023f8af + 活体修复批）：放行卡专门渲染（人话清单，approval-preview）+ 审批卡放行行只给允许/拒绝两档 + 设置页四处确认按钮全砍（notice 改真话）+ 老确认通道全退役（REST 三端点 + registry/sdk/UI 类型面——放行唯一入口=对话放行卡）+ 测试改流；**活体六幕全过**（2026-12-29 真浏览器真模型）：①新装一卡全开（单卡三门清单、免薄审批、门铃工具/MCP echo/钩子回执三门真验证）②拒绝躺平+confirm 复活（拒→awaiting 不可用；说一声→卡→复活）③漂移主动弹卡（新会话首问 2.5 秒卡上屏，先于 AI 响应）④升级重弹列变化（1.1.1 卡版本行/描述尾/钩子行全变；拒→旧确认不代跑）⑤纯界面包零卡（install 直接 applied）⑥已放行老包重启无卡（awaiting 清零、三包保持 loaded）；**活体抓真 bug 三连全修**：①主动挂卡 asked 缺 callId 被账本校验拒（整条扫描静默死+popped 污染连坐）②decided 回合闸拒掉回合收尾后的孤儿答复（主动卡非阻塞、回合可先收尾——store 闸认账内挂起 asked 放行+行为锁）③subagent 结算竞窗 CI 两脸（fork 抢 settled 落盘→interrupted；fork 撞 ack 回合→500；测试持久基线+稳定窗+fork 路由形状化）。附带发现：第三方包 CC 形状 hooks.json 被加载器宽容收下但 `type:"process"` 语义是文件+args（shell 串静默失败）——建议加载器加警告，另批

## D-112 官方件第二来源/可卸化（2026-12-30 立项）

**前置**：v0.4.0 已发布（43 包 0.4.0 上架，trusted publishing 链热）；D-111 放行卡落码（门挂版本+指纹，`release(id, expected)` 防批旧放新）；M8 槽级补丁在案（保留不动）；dsh 0.4.1-alpha.1 底账全取证（PROTECTED 16/HIDDEN 11/shipped/ON_DEMAND/装新删旧/engines 三道闸）

**内容**：外圈 21 件 npm 化（可卸可装回、真删代码、数据区保留、装新删旧一盘一份）· 壳核心圈定三层（内圈 6 全锁 / 界面件 9 显示+分组+锁死 / app 本体非插件）· D-109 replaces 整包替换机器退役（保槽级补丁）· 安装件住址唯一 `plugins/`（cli 依赖清单除名 + 首次启动拉件 + 缺件降级 + 恢复默认）· 版本版图两层（壳同号 / 安装件独立版本 + engines.henira 装前预检 + 豁免）· 换版本=卸了重装（多版本目录与版本钉收敛）· 安装入口三路（npm 名 / AI 直写 / 手工放；本地导入表单退役）· 设置页三组（壳核心灰锁 / 官方功能件 / 用户安装件来源标）· 发版链切换（fixed 组缩壳 + CI changeset 闸）· henira-doc 生命周期教学回写（规则全文 = [plugins.md](./20-architecture/plugins.md) §6.5 / [10-decisions.md](./10-decisions.md) D-112）

**完成判据**：

- [x] 批 0 设计文档：三 md 修订定稿（10-decisions D-112 条 / 本节 / plugins.md §1/§2.1/§3.1/§6.2/§6.4/新 §6.5/§7.4 退役标注 + D-109/D-024/D-105 修订行），用户过目（0cfc5f9）
- [x] 批 1 npm 通道与版本机（**✓ 2026-12-30 同日落码**）：npm 包名安装进 `plugins/<id>/`——config-loader `npm-fetch.ts` spawn npm pack + 系统 tar（吃 .npmrc 镜像；Windows GNU tar 盘符坑 = cwd 相对路径；pacote/手写 packument fetch 双排除留档）+ `install.ts` 一盘一份重构：**落新删旧**（staging 拷贝/symlink 预扫全过 → 旧目录 rename trash → 新目录 rename 落位 → 删 trash；落位失败当场回滚旧包回位——先验新后卸旧的盘上兑现）+ `engines.henira` 装前预检（`incompatible-version` 拒装不入盘，dsh 同判）+ 豁免 = settings `engineWaiver` 收集进安装口与装载门两处（工具面无豁免参数，AI 撞门报用户——门不退）+ **一盘一份**（同 id 同版本同内容 already-installed / 异内容 version-conflict / 异版本换装；旧形状 versioned 存量同版本同内容装 = 形状迁移收敛回执 already-installed 不触发刷新重挂）+ 版本钉三面退役（REST PUT :id/version 端点删 + registry/SDK setVersion 删 + 设置页版本下拉退役为只读；scanPlugins pinned 参数删，settings version 字段读侧忽略）+ 双形状扫描（flat `<id>/package.json` 优先，旧形状兼容读不写迁移器自然收敛）+ `pluginNameMatchesId` scoped 名等价单源（npm @henira/<id> 剥 scope 即 id；装载侧 readManifest 放宽认 scoped 清单名——npm 来的官方件不因名单形被拒读）+ INNER/OUTER_PRESET_IDS 单源住 preset.ts（server 内圈清单改 import）+ pluginAdmin 缝/REST/SDK/facade/工具五面 `installFromNpm` + `restoreDefaults`（外圈 21 件 `@henira/<id>@latest` 缺件才装在盘不动）+ plugin_manager 工具 install 二路（name/source 恰一）+ restore-defaults 动作 + set_version 退役 + 读者件 flat 形状（commands/skills 包根直下槽目录优先，旧形状版本层兜底）。测试：install.test 16（npm 来源本地 registry fixture 全链真跑——真 npm pack 真 tar 零出网；换装落新删旧/迁移收敛/engines 门豁免/npm 名验证）+ discovery.test 37（双形状/版本钉退役）+ server.test 114 + sdk facade 68 + plugin-manager 13（restore-defaults 回执/install 二路错误）+ ui-settings 14（版本只读退役锁）。九闸绿；批 0 稿子同日先提（0cfc5f9）。活体注记：registry 真网跳批 2 首启拉件活体验收覆盖
- [x] 批 2 外圈件搬家（**✓ 2026-12-31 三提交落码** 42b4fde/4a70b08/批 C）：外圈 21 件出厂依赖除名（server/sdk deps→devDeps——出厂安装树不带外圈代码，dev checkout 链接在=开发态 workspace 加载保留）+ 17 无参件 npm 包可装载形状（engine/main.js 工厂直构 + henira.engine 段 + engines.henira 门；4 宿主耦合件 mcp/hooks/subagent/goal 由宿主分派层 import 盘上包工厂带参构建——npm 包不带 henira.engine 段，确认门住 prepare 层补齐=D-111 同构不写 npm 免卡特例）+ 首启拉件一次性屏障（首装配前 await，有网满血启动；无网 registry 短路快速失败=能开+逐件告警点名）+ 双态解析（盘上 jiti 优先→workspace 兜底→缺件降级；盘上优先防 dev 双达撞名）+ 快照三来源行（内圈行/外圈盘上行 source official/dev 内置行/缺件降级行 failed 点名——不再假绿）+ 官方保留字缩壳（OFFICIAL_PRESET_IDS 派生缩内圈 6；CORE_RESERVED_IDS=内圈+界面件 9=安装口保留字；ALL_PRESET_IDS=工具盖 owner 全集专核）+ 设置页添加插件表单退役本地目录改收 npm 包名。三方依赖 5 库（sharp/yaml/turndown 系/mcp client）宿主 deps 代扛（engineAlias 指唯一实例）。**批 C 同批砍双形状兼容**（用户裁定：scanPlugins 旧形状分支/detectInstalled versioned/读者件 pickLatestVersion×2/scanUiAssets 两层枚举/server 旧形状路径×2/sdk releasePreviewFor 双形状全删——旧形状存量静默失明，官方件首启重拉回 flat；测试夹具全量 flat 化+真话化改写）。真机活体（全新 HOME 首启→21 件在位；卸件→降级告警→恢复默认回位）随本提交后跑
- [x] 批 3 替换机器退役（**✓ 2026-12-31 落码**，九闸绿）：replaces 通道连根拆（manifest 字段/解析/裁决段/PreparePatches.replacesTargets/officialSlotsByEntry opt——同 id 撞内圈一律拒装无逃生口）+ mount 座位台账拆（server #replacesLedger + 两宿主 replacedOfficialIds 兑现校验/整包退位/预检豁免——槽级接管只剩服务盖一条声明路）+ 设置页双行双开关拆（replaces 展示块/计数/patchPackage 词条）+ 保留字外圈段定案（批 2 已缩壳；ALL_PRESET_IDS=工具盖 owner 全集复审确认保留）+ **心脏槽级回归锁补位**（patches 服务盖 llm 槽全链此前零自动化覆盖——新锁=放行前官方照供→放行后补丁接管+core 点名+官方行被覆盖投影）+ replaces 退役锁×2 + henira-doc 改口四处（整包替换路→卸旧装新一句、槽补丁路保留、replaces 模板句退役；D-053 品牌子串坑四发——英文措辞撞旧品牌子串，改 install again 绕开）+ M8 六幕复验全绿；P3×2 挂账开工核验=因均未提前，维持批 4/批 5。**定向审查批（同日，P1×1+P2×3+P3×1 全修）**：UI 读面死路三处（放行卡 replaces/replacesCore 死分支+被覆盖行 package 断链+patchesHint 正文教退役机器）+文档叙述五处+两死变量顺手清——审查方法=对抗性二遍 grep（自纠上轮零残留结论的 pathspec 盲区）+扫描对象三层分（标识符/叙述/词条正文）；15832a6+9b74798 双提交 CI 绿
- [x] 批 4 设置页三组（**✓ 2026-12-31 落码**，九闸绿）：三组分组（快照行 locked/origin 判定源随行走——壳核心组=内圈 6+界面件 9 静态行灰锁零开关（界面件首秀显示，人话描述住服务端静态表）/官方功能件=外圈 21 可停用可卸载/已安装插件来源小标 npm·AI 创建·本地）+ 来源章缝侧盖印 settings.plugins.<id>.origin（不进包 manifest——盖 manifest 会让同版本同内容树比较在重装时误判异内容；卸载全键清自动带走）+ 单件更新流（npmLatestVersion 20s 短帽+两宿主 pluginUpdates TTL 缓存+fetchLatest 注入测试零出网+行内可更新徽章+段头检查更新/恢复默认钮+详情页更新到最新——手点免卡，engine 件新版本落 awaiting-confirm 收据指路对话放行卡，D-111 零确认钮不破）+ engines.henira 豁免 UI 入口（批 1 挂账兑现：回执 failureCode 静态码+PUT :id/engine-waiver+表单失败路「忽略版本检查仍要安装」）+ sdk web 族 4 件 devDeps 补声明（批 2 审查 P3①销账，恒降级缺件行消失）+ README 嵌入者恢复叙事；测试 117+101+70+18 全绿；活体 1920（壳核心 15 灰锁/官方功能件 21 全开关+段头双钮/dev 行无更新钮=versionDir 判定活体实证/plugin-web 详情零回归）；放行卡接线判据=AI 动作过卡（D-111 批 1-2 既有）+手点免卡（更新/恢复钮 REST 直调）本批复验。**定向审查批（同日，P1×1+P2×1+P3×3 全修，3bbae6c）**：P1=「可卸载」判据 UI 半边欠账——REST 外圈早已可卸（批 1 缩壳）但卸载钮门控 `!builtin` 把外圈挡死，本批 pageHint「可卸载」与活体自相矛盾=页头说假话（活体漏验根因=验点只到组待遇未到按钮粒度）；修=门控 `!core`+盘上目录门（dev 可达行无钮=无可删目录，managed/旧服务器行恒显钮）+活体补真破坏+恢复全链（UI 真 npm 装 plugin-todo→双钮→卸载→盘上真删+行回落 dev+origin 章自动清）；P2=sdk 壳核心集单源 INNER_PRESET_IDS（手写 6 件集承载 locked 判定/停用/卸载守卫——内圈演化即静默漂移）+双形态 locked 成员互锁+runtime 独占形状锁（不发界面行决定上测试锚）；P3×3=清单拉取失败路 loadFailed 错误行替代「还没有已装插件」假话+删 empty 死分支死词条、「确认卡→放行卡」术语统一三处、sdk 快照注释锚「不发界面件 9 行」。测试 sdk 71+ui-settings 20 全绿；九闸绿
- [x] 批 5 发版链切换（**✓ 2026-12-31 落码 4d6554c，九闸绿；用户令「npm 先不发，做完手动测试」→版本机器摆好不触发，0.5.0 发布=ritual 另发令**）：changeset fixed 组缩壳（`@henira/*` 全仓 glob→壳 22 包显名单=宿主 7+内圈 6+界面件 9——缩壳边界取「壳」非 15 的理由=engines 门对比的宿主号就是 server/sdk 包版本必须同号漂移；外圈 21 退出各自挂 changeset）+ 两个 changeset 摆好（shell-050-d112/outer-050-first-independent 全 minor→0.5.0；零自动发版机器人+release 手动 dispatch=摆好≠会发）+ 外圈 engines.henira 集齐（宿主耦合 4 件 goal/hooks/mcp/subagent 补字段，17 直构件批 2 已带）+ henira-doc 模板 6 件归一 ^0.4（ui-pack/ui-swap ^0.2、reply-fence ^0.3 老值在批 1 版本门下模板包已装不上=自伤活 bug 顺手修；pack-format 示例同批；^0.5 翻牌=ritual 与版本号同提交——提前翻会两头拒装）+ CI changeset 闸（ci.yml changesets job 仅 PR + scripts/check-changesets.mjs 零依赖；private/docs/CI/脚本豁免；本批自食正负两验=8 动包全盖/藏起精确点名红）+ dev 行版本失真修复（批 2 审查 P3②销账：config-loader workspacePackageVersion 目录步行解析包根版本——require.resolve 撞 exports 只声明 import 条件、import.meta.resolve 锚错宿主两路都不走；两宿主 dev 行接线+绑定锁三处）+ e2e npm 通道全链（本地 registry fixture 真 npm pack 真 tar 零出网 ×真浏览器表单装→行 npm 来源→盘上真值→卸载真删）。坑册：e2e fixture registry 必须 createHttpServer 别名（@henira/server createServer 同名撞车）；install.test beforeAll 两次真 npm pack 满 20s 钩子帽→60s；server 测试吃 config-loader dist；TS let 窄化不进闭包。0.5.0 ritual 待发令：changeset version + engines ^0.5 同提交翻牌 + attachments/hooks/manager trust 重绑 + dispatch release.yml 走 OIDC
