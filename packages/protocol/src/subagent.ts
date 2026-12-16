// subagent 槽位契约（interfaces.md protocol 段，M5 批 1 随 subagent.md §4.1 #1 落码定稿）。
// 两个新槽：`subagents`（plugin-subagent 服务件提供）与 `agentHost`（宿主提供——装配权属
// 宿主 D-016，子 harness 不由插件装配）。深度 1 是结构锁：子 harness 装配不装
// plugin-subagent-tools，工具面里没有 subagent（subagent.md §10）。

import type { ReasoningEffort, TokenUsage } from "./llm.js";
import type { PermissionMode } from "./loop.js";

/** 子代理名（subagent.md §5.1）：小写开头，小写字母 / 数字 / 连字符，≤32 字符 */
export const SUBAGENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** 结算通知的 user/message 来源词（合成投递；投影不画用户气泡、标题派生跳过） */
export const SUBAGENT_SETTLED_SOURCE = "subagent-settled";
/** 子 harness 首个 activation 的 user/message 来源词（run(opts.source)） */
export const SUBAGENT_TASK_SOURCE = "subagent-task";
/** 无进展提醒的来源词（批 2，subagent.md §9）：同走 notice 队列条目与 NoticeRow，
 *  但 settleId 形如 `<runId>#stall#<n>`，不是结算（不产生 subagent/settled） */
export const SUBAGENT_STALL_SOURCE = "subagent-stall";

/** 并发 / 队列 / 报告缺省（subagent.md §18；settings plugins.plugin-subagent.options 可配） */
export const SUBAGENT_MAX_ACTIVE = 8;
export const SUBAGENT_MAX_QUEUED = 32;
export const SUBAGENT_REPORT_LIMIT = 32 * 1024; // 码点
export const SUBAGENT_LIST_MAX = 200;
export const SUBAGENT_ACTIVITY_TOOLS_MAX = 5;
export const SUBAGENT_ACTIVITY_SUMMARY_MAX = 200; // 码点
export const SUBAGENT_STILL_RUNNING_MAX = 20;

/** 无进展提醒（subagent.md §9/§18，批 2）：15min 首次，之后每次翻倍，间隔上限 4h。
 *  「无进展」= 没有新的模型请求、也没有工具调用结束（与 list_agents.activity 同源） */
export const SUBAGENT_STALL_NOTIFY_MS = 15 * 60 * 1000;
export const SUBAGENT_STALL_MAX_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** 父压缩子代理快照（subagent.md §7.5）：追加式 `user/message`（source 标记，投影不产行）。
 *  条数上限 20（运行中优先），描述截断 120 码点。
 *  **2026-12-13 缓存铁律**：运行期状态不得再写 `system/message`——适配器把全部系统块
 *  拼成 `instructions`（请求第 0 位），同名 key 改写 = 指令前缀从中间变化 = 其后整个对话
 *  按全价重算（实测单次 `349,248 → 0`）。追加式 user 消息前缀只增不改，缓存不失效。 */
export const SUBAGENT_STATE_KEY = "subagents/state";
export const SUBAGENT_STATE_MAX = 20;
export const SUBAGENT_STATE_DESCRIPTION_MAX = 120;

/** 模型专用注记的 `user/message.source`（投影白名单外 → 不产行、只进模型历史） */
export const SUBAGENT_STATE_SOURCE = "subagent-state";
export const SUBAGENT_GUIDANCE_SOURCE = "subagent-guidance";
export const SUBAGENT_AGENTS_SOURCE = "subagent-agents";

/** `wait_agent` 超时（subagent.md §5.5）：缺省 30s，合法区间 10s–60s，越界报错（不钳）。
 *  上限 2026-12-03 从 1h 硬钳到 60s：活体里 GLM 连传 timeoutMs=300000 守着等 2–5 分钟
 *  （纪律句劝不住），dsh 默认 30s、ZCode 干脆废弃阻塞等——钳死窗口是「劝」之外唯一
 *  拦得住模型的机械闸；工具本身也改为缺省不注册（设置 waitTool 显式开才给） */
export const WAIT_AGENT_DEFAULT_MS = 30_000;
export const WAIT_AGENT_MIN_MS = 10_000;
export const WAIT_AGENT_MAX_MS = 60_000;

/** 子代理结算状态（subagent.md §7.1）：cancelled = 被显式停止（interrupt_agent / UI），
 *  interrupted = 宿主收尾（重启 / 删除树，stoppedBy=system） */
export const SUBAGENT_STATUSES = [
  "queued",
  "running",
  "completed",
  "error",
  "cancelled",
  "interrupted",
] as const;
export type SubagentStatus = (typeof SUBAGENT_STATUSES)[number];

/** 结算终态（first-settle-wins 的转移终点；queued/running 只活在内存与 meta，不落 settled） */
export const SUBAGENT_TERMINAL_STATUSES = [
  "completed",
  "error",
  "cancelled",
  "interrupted",
] as const;
export type SubagentTerminalStatus = (typeof SUBAGENT_TERMINAL_STATUSES)[number];

/** 派发单条子代理的运行信息（list_agents 条目 / REST 列表共用形状） */
export interface SubagentInfo {
  name: string;
  agent: string;
  description: string;
  status: SubagentStatus;
  childSessionId: string;
  /** 解析后的模型 `provider/model` */
  model?: string;
  /** 续聊思考档（会话级改选；缺省沿父会话口径——2026-12-16 续聊 chrome 批） */
  effort?: ReasoningEffort;
  /** 续聊权限模式（会话级改选；改变下一 activation 的放行快照宽严——审批仍永不问） */
  permissionMode?: PermissionMode;
  usage?: TokenUsage;
  startedAt?: number;
  endedAt?: number;
  /** 显式停止的来源（2026-12-04：面板行此前漏投影 → 右栏看不见「由用户停止」） */
  stoppedBy?: "user" | "model" | "system";
  /** 结算报告（截断后；运行中缺省） */
  report?: string;
  truncated?: boolean;
  error?: string;
  /** 仅运行中：非阻塞活动快照（[zcode] task-output activity 同思想；与无进展提醒同一份事实） */
  activity?: SubagentActivity;
}

export interface SubagentActivity {
  /** 最近一次「新模型请求或工具调用结束」（epoch ms） */
  lastProgressAt: number;
  /** 在途工具（≤5 条，summary ≤200 码点） */
  runningTools: { tool: string; since: number; summary?: string }[];
}

/** 每次 activation 的权限/模型快照（subagent.md §8）：父会话当前记忆（ui-state 与输入框
 *  提交同源）；activation 内恒定——快照之内放行、快照之外一律拒、永不问 */
export interface SubagentSnapshot {
  modelId?: string;
  reasoningEffort?: ReasoningEffort;
  permissionMode?: PermissionMode;
  /** 本次 activation 开场提示词的模型面文本（interfaces #35）：子账本 user 行 content = 原文
   *  （展示），modelText = 斜杠合成文本（derive 组装优先生效）——续聊命令面同链，缺省 = 无合成 */
  modelText?: string;
}

/** agentHost 建子代理的入参（subagent.md §7.1）：字段是服务件已解析完的终值——
 *  工种裁剪、模型解析顺序（调用级 > 工种 > 继承）、深度检查都在 plugin-subagent 侧做完 */
export interface AgentHostCreateInput {
  parentSessionId: string;
  parentToolCallId: string;
  /** 子会话 id（runId）——目录名 / header.id / 注册键三方一致 */
  runId: string;
  name: string;
  agent: string;
  description: string;
  cwd: string;
  /** 工种系统提示词正文（内置工种或 agents/*.md 正文；空串 = 用宿主缺省） */
  systemPrompt: string;
  /** 解析后的模型（缺省继承父当前模型） */
  model?: { provider: string; id: string };
  /** 子工具面（注册面白名单——注册过滤即执行侧强制，被剔工具强行调用报 unknown tool） */
  tools: { allow: readonly string[] };
  maxTurns?: number;
  /** 工种技能白名单（解析终值；skills.md §7）——宿主写进子会话 header.subagent.skills */
  skills?: readonly string[];
  /** fork 子代理（subagent.md §5.2/§7.3，批 2）：父账本切点 seq（最后一个 turn/end）——
   *  宿主复制该前缀到子账本（复用父 system prompt 字节），宿主负责在切点为半回合时收尾 */
  forkAtSeq?: number;
}

/** 子代理活动快照查询（agentHost 侧从子 loop 事件维护） */
export interface ChildAgentHandle {
  readonly sessionId: string;
  readonly directory: string;
  /** 跑一次 activation（spawn 首次 / send_message 续聊同入口）；resolve = 本次 activation 结束 */
  run(prompt: string, options?: SubagentSnapshot, signal?: AbortSignal): Promise<ChildSettlement>;
  /** 向运行中的子 loop 插话（step 边界进场）；批 2 send_message 消费。activation 不在跑
   *  （loop 空闲）时必须拒绝——直接 send 会开一个没有 run() 收结算的账外回合。opts.modelText =
   *  斜杠合成文本（interfaces #35）：子账本 user 行存原文展示、合成入模 */
  send(message: string, opts?: { modelText?: string }): Promise<void>;
  /** 中止当前 activation（子 loop abort；"user"=UI 停止，"model"=interrupt_agent） */
  interrupt(reason: "user" | "model" | "system"): Promise<void>;
  /** 非阻塞活动快照（list_agents.activity 数据源）；宿主从子 loop 事件维护 */
  activity(): SubagentActivity;
  /** 收尾：abort 在跑 activation + 释放子 harness（锁 / 句柄）；不写任何账本事件 */
  dispose(): Promise<void>;
}

/** activation 结算（subagent.md §7.1）：报告 = 本次 activation 最后一条非空 assistant 文本 */
export interface ChildSettlement {
  status: Exclude<SubagentStatus, "queued" | "running">;
  stoppedBy?: "user" | "model" | "system";
  report: string;
  usage: TokenUsage;
  toolUseCount: number;
  durationMs: number;
  error?: string;
}

/** `agentHost` 槽位契约：宿主（server / SDK runtime）实现；第三方宿主同权（P8 无特权路径）。
 *  宿主职责（subagent.md §7.1）：建子会话目录与账本（`subagents/<runId>/`）、装配同一官方
 *  preset（settings.plugins 过滤；不装 plugin-subagent-tools；approval 以「永不问」装配且
 *  interaction 槽不接父）、注册面过滤工具、跑子 loop、维护活动快照。 */
export interface AgentHostService {
  create(input: AgentHostCreateInput): Promise<ChildAgentHandle>;
}

/** 工种定义（subagent.md §6.2 frontmatter 解析产物）：来源五级，名字已含插件前缀 */
export interface AgentKind {
  name: string;
  description: string;
  /** 缺省 * = 全部（仍在父工具面之内——提权闸只能收紧）；[] = 无工具 */
  tools?: string[];
  disallowedTools?: string[];
  /** "inherit"（缺省）或 `provider/model` */
  model: "inherit" | string;
  maxTurns?: number;
  /** 工种级技能白名单（skills.md §7）：缺省不裁剪；声明（含 []）= 子会话技能面 = 清单
   *  （裁剪版目录注入 + skill 工具清单外拒绝） */
  skills?: string[];
  /** 正文 = 工种系统提示词 */
  prompt: string;
  source: "builtin" | "project" | "user" | "plugin";
}

/** 工种发现来源（宿主装配时喂给 plugin-subagent：路径发现属宿主/装配层，P8——
 *  插件不 import config-loader） */
export interface AgentKindSources {
  /** `<cwd>/.henira/agents`（项目独立；裸名） */
  projectDir?: string;
  /** `~/.henira/agents`（用户独立；裸名） */
  userDir?: string;
  /** 已装载插件盘上目录的 `agents/`（名字强制 `pluginId:` 前缀；官方 npm 包无盘上目录 = 无此来源） */
  plugins?: { pluginId: string; dir: string }[];
}

/** plugin-subagent 可配（settings plugins.plugin-subagent.options；subagent.md §18） */
export interface SubagentSettings {
  maxActive?: number;
  maxQueued?: number;
  reportLimit?: number;
  /** false = dsh 式整体关闭调用级 model（参数从 schema 消失） */
  modelSelection?: boolean;
  /** `wait_agent` 注册开关（缺省 false = 不给该工具）：派完回合直接结束、报告通知自动
   *  开新回合（ZCode 弃阻塞等的同路）；true 才注册，且窗口上限锁死 60s（2026-12-03） */
  waitTool?: boolean;
  /** 无进展提醒首档（缺省 15min；批 2） */
  stallNotifyMs?: number;
  /** 无进展提醒间隔上限（缺省 4h；批 2） */
  stallMaxIntervalMs?: number;
}

/** 工种注册表形状（plugin-subagent 服务面的只读投影；工具件据此渲染工种列表） */
export interface SubagentService {
  /** 全部可用工种（优先级已折叠：项目 > 项目插件 > 用户 > 用户插件 > 内置） */
  kinds(): AgentKind[];
  /** 当前父会话树的子代理（创建时间倒序=最新派发在前；含全部终态，≤200 条保险闸，分页由界面翻） */
  list(): SubagentInfo[];
  /** 并发容量快照（list_agents 容量两项同源） */
  capacity(): { running: number; limit: number; queued: number; queueLimit: number };
  /** 派发（subagent 工具的唯一入口）：名字分配 / 深度锁 / 工种解析 / 模型解析 / 排队或启动 */
  dispatch(input: {
    turn: string;
    callId: string;
    description: string;
    prompt: string;
    agent?: string;
    name?: string;
    model?: string;
    fork?: boolean;
  }): Promise<{
    name: string;
    childSessionId: string;
    agent: string;
    status: "queued" | "running";
  }>;
  /** 中止：运行中 → interrupt；排队中 → 移除并落 settled{cancelled}；已结算 → no-op */
  interrupt(name: string, stoppedBy: "user" | "model"): Promise<boolean>;
  /** 按 childSessionId（runId）中止（2026-12-03 二修）：UI 停止按钮的唯一正道——
   *  按 id 直达名册条目，不走「runId→查名字」绕路（四家同形：停止钥匙 = 孩子 id）。
   *  可选——旧服务件缺 = 调用方回落 list().find 路径 */
  interruptByRunId?(runId: string, stoppedBy: "user" | "model"): Promise<boolean>;
  /** 按 runId 直查名字（2026-12-05 审查 ⑨）：续聊端点的钥匙是 runId，不吃 list() 的
   *  200 条保险闸。可选——旧服务件缺 = 调用方回落 list().find 路径 */
  resolveByRunId?(runId: string): string | undefined;
  /** 续聊（send_message，批 2，subagent.md §5.3）：运行中 = 插话进子 loop 队列（step 边界
   *  进场）；排队中 = 追加到任务正文；已结算 = 从子账本恢复子 Agent 开新一轮（占并发槽，
   *  槽满抛错）。名字不存在抛错。opts.modelText = 斜杠合成文本（interfaces #35，命令面同链）：
   *  三分支同语义——子账本/名册 anchor 存原文，合成文本入模 */
  message(name: string, text: string, opts?: { modelText?: string }): Promise<{ ok: true }>;
  /** 会话级改选模型+思考档（2026-12-16 续聊 chrome 批，subagent.md 子会话视图节）：
   *  写 meta + 名册条目，下一 activation 生效（运行中改选不打断在跑回合）；续聊沿用。
   *  可选——旧服务件缺 = REST 404（客户端置灰） */
  selectModel?(name: string, modelId: string, effort?: ReasoningEffort): Promise<void>;
  /** 会话级改选权限模式（下一 activation 的放行快照宽严；审批永不问语义不变）。可选同上 */
  selectPermission?(name: string, mode: PermissionMode): Promise<void>;
  /** 父会话树的 usage 汇总（subagent.md §11：父 UI 可汇总，父 token 预算不吸收） */
  familyUsage(): TokenUsage;
  /** 让出回合等待输入（wait_agent 语义）：队列里出现任一下一 step 边界会进场的条目
   *  （插话 / notice）即 resolve false；到时 true；signal 取消同样 false（"不等了"） */
  waitInput(timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
  /** 删除父会话 / 宿主收尾：中断运行中、丢弃排队项、等子 harness 收尾（写 interrupted） */
  disposeTree(): Promise<void>;
  /** 结算通知对账（挂载时由宿主调用一次）：已结算而通知未进场的 settleId 补入队 */
  reconcile(): Promise<void>;
}

/** 派发指引与工种列表的 system/message key（subagent.md §5.7）：同名最新者胜 */
export const SUBAGENT_AGENTS_KEY = "subagent/agents";
export const SUBAGENT_GUIDANCE_KEY = "subagent/guidance";
