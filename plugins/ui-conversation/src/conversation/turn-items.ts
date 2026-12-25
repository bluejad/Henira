// 轮内渲染项派生（R178）：过程分组以「项」计数——思考行也算一项，≥2 项才折叠；
// 未登记工具是边界不分组（skill/plugin_manager/mcp__ 已入表，2026-12-24；todo_write
// 整行滤除）；完成轮历史折叠把过程收进「已工作」，最终回答留在外面。
// 纯函数、无 React；折叠裁决放 turn.tsx（需要运行态/手动开合）。
import type { AssistantRow, Row, SubagentRow, ToolRow } from "@henira/protocol";

export type WorkCategory =
  | "explore"
  | "skill"
  | "run"
  | "change"
  | "session"
  | "web"
  | "goal"
  | "plugin";

export interface WorkStats {
  explore: number;
  run: number;
  change: number;
  /** skill 工具调用次数（技能加载；2026-12-24 起入组计数，组头单列「已加载技能 N 次」） */
  skills: number;
  /** 插件/MCP 工具调用次数（plugin_manager + mcp__*；同批入组，组头单列「插件操作 N 次」） */
  pluginOps: number;
  /** web 搜索次数（web_search；R221 起网页搜索/抓取单列一类，组头分开计数） */
  webSearches: number;
  /** web 抓取页数（web_fetch） */
  webFetches: number;
  /** goal 工具调用次数（create/get/update_goal；熔断定标批 2026-12-21 起入组计数，组头单列「目标操作 N 次」） */
  goalOps: number;
  /** 修改了但路径未知（计数行显示「修改 N 次（路径未知）」） */
  unresolved: number;
  /** 会话类工具（当前官方工具集无；保留计数以兼容未来件） */
  session: number;
  /** 修改过的文件路径（去重、保持首现顺序——收起态组头显示文件名） */
  files: string[];
}

export type TurnItem =
  | {
      kind: "row";
      row: Row /** 派发卡数据伙伴（subagent/start 行，仅派发工具行携带） */;
      subagent?: SubagentRow;
    }
  | { kind: "group"; rows: Row[]; stats: WorkStats };

/** 派发工具行（十二修 2026-12-04，用户拍板「一张脸全折叠」）：**永远留在流里**，由
 *  专属派发卡（subagent-dispatch.tsx）渲染；配对的 subagent/start 行被卡消费、不再
 *  自占一行。派发失败（无 start 行）同款卡，展开体给「未启动+原因」——不再落通用卡
 *  画整墙参数。旧规矩（有配对才滤工具行、卡由 start 行站位）已废。 */
export const SUBAGENT_DISPATCH_TOOLS = new Set(["subagent", "subagent_fork"]);

/** 工作段：思考/工具/压缩行（折叠时收起）。 */
export type WorkSegment = { kind: "work"; items: TurnItem[] };

/** 回答段（R228 修正）：自带 reasoning 挂在**自己**头上——折叠展开时渲染在自己文字上方
 *  4px，而不是前一个工作段的尾巴（此前挂前段导致「思考」视觉上粘给上一个工具）。 */
export type TextSegment = {
  kind: "text";
  row: AssistantRow;
  reasoning?: { key: string; text: string };
};

/** 轮内片段（R228）：工作段与回答段按真实顺序交替；散行（致命错误等）原样可见。
 *  R229 修订：只有**最终**回答段留在折叠体外——中间回答随折叠收起（dsh 'final'
 *  档 / ZCode visibleAssistantTextRow 同效；'all' 档留全露在多步轮会剩悬空旁白）。 */
export type TurnSegment = WorkSegment | TextSegment | { kind: "raw"; row: Row };

export interface TurnLayout {
  /** 前置用户行（不参与折叠） */
  leading: Row[];
  /** 过程/回答/散行按真实顺序分段 */
  segments: TurnSegment[];
  /** 是否可折叠：以回答收尾、回答之前没有散行、且至少有一段工作可收 */
  foldable: boolean;
  /** 异常终态（中断/错误）——默认展开过程 */
  abnormal: boolean;
}

/** 工具身份 → 过程类别；未登记工具返回 null（边界，不参与分组/统计）。
 *  todo_write 不在本表：它在轮布局层整行滤除（见 buildTurnLayout），连边界都不当。 */
export function categoryOf(name: string): WorkCategory | null {
  if (name === "read" || name === "glob" || name === "grep") return "explore";
  if (name === "bash" || name === "powershell") return "run";
  if (name === "edit" || name === "write") return "change";
  // R221：网页搜索/抓取单列一类——此前返回 null 会打断相邻组、也进不了统计（ZCode 汇总组 / dsh 网页阶段组同形）
  if (name === "web_search" || name === "web_fetch") return "web";
  // goal 三工具单列一类（熔断定标批 2026-12-21）：此前未登记 → null 边界散行，
  // 目标轮收尾一串裸 Update Goal 出不了组（用户实拍指认）
  if (name === "create_goal" || name === "get_goal" || name === "update_goal") return "goal";
  // 插件工具两族入组（2026-12-24 用户实拍指认：插件重载轮里 Skill/Plugin Manager
  // 全散行，把连续工作切碎成孤件墙）。ZCode 对 MCP 仍留边界散行，我们按用户裁定
  // 收账——技能加载与插件/MCP 操作在 Henira 都是高频主干动作，不配当边界。
  if (name === "skill") return "skill";
  if (name === "plugin_manager" || name.startsWith("mcp__")) return "plugin";
  return null;
}

function emptyStats(): WorkStats {
  return {
    explore: 0,
    run: 0,
    change: 0,
    skills: 0,
    pluginOps: 0,
    webSearches: 0,
    webFetches: 0,
    goalOps: 0,
    unresolved: 0,
    session: 0,
    files: [],
  };
}

function isEmptyStep(row: Row): boolean {
  return (
    row.kind === "assistant" &&
    row.text.trim() === "" &&
    row.streaming !== true &&
    row.interrupted !== true &&
    (row.reasoning === undefined || row.reasoning === "")
  );
}

/** 可进过程组：有类别的工具行 + 纯思考步（带正文的 assistant 行是边界）。 */
function groupable(row: Row): boolean {
  if (row.kind === "tool") return categoryOf(row.name) !== null;
  if (row.kind !== "assistant") return false;
  // 判空按 trim：模型常回 "\n\n" 这类空白正文 + reasoning——此前 === "" 把纯换行当
  // 「带正文」边界，思考步永远进不了组，运行中一轮变成一堵「已执行/思考」交替行（R188）
  if (row.text.trim() !== "" || row.streaming === true || row.interrupted === true) return false;
  return row.reasoning !== undefined && row.reasoning !== "";
}

/** edit/write 行 input 里的文件路径（change 统计按去重文件数）。 */
function filePathOf(row: ToolRow): string | null {
  try {
    const v: unknown = JSON.parse(row.input);
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    const rec = v as Record<string, unknown>;
    const path = rec.file_path ?? rec.path;
    return typeof path === "string" && path.trim() !== "" ? path : null;
  } catch {
    return null;
  }
}

/** 连续过程项分组：≥2 项（含思考）才折叠；组内思考不计数，只作为可组项。 */
export function buildProcessItems(rows: readonly Row[]): TurnItem[] {
  const items: TurnItem[] = [];
  let run: Row[] = [];
  let stats = emptyStats();
  const files = new Set<string>();
  const flush = (): void => {
    if (run.length >= 2) {
      items.push({
        kind: "group",
        rows: run,
        stats: { ...stats, change: files.size, files: [...files] },
      });
    } else {
      for (const row of run) items.push({ kind: "row", row });
    }
    run = [];
    stats = emptyStats();
    files.clear();
  };
  for (const row of rows) {
    if (isEmptyStep(row)) continue;
    if (groupable(row)) {
      run.push(row);
      if (row.kind === "tool") {
        const category = categoryOf(row.name);
        if (category === "change") {
          const path = filePathOf(row);
          if (path === null) stats.unresolved += 1;
          else files.add(path);
        } else if (category === "web") {
          if (row.name === "web_search") stats.webSearches += 1;
          else stats.webFetches += 1;
        } else if (category === "goal") {
          stats.goalOps += 1;
        } else if (category === "skill") {
          stats.skills += 1;
        } else if (category === "plugin") {
          stats.pluginOps += 1;
        } else if (category !== null) {
          stats[category] += 1;
        }
      }
      continue;
    }
    flush();
    items.push({ kind: "row", row });
  }
  flush();
  return items;
}

/** 回答行：非空、非流式的 assistant 文本（中断的半截回答也算——保持可见）。 */
function isAnswerText(row: Row): boolean {
  return row.kind === "assistant" && row.text.trim() !== "" && row.streaming !== true;
}

/** 轮布局（R228；2026-12-24 思考首条可见制修订——可见性跟 ZCode，每轮只显第一条）：
 *  工作段（思考/工具，可折）与回答段（永远在明面）按真实顺序交替；
 *  首条思考（纯思考步或挂在回答上的）照常渲染，其余思考零 DOM（见下方过滤）。
 *  审批/提问行不进官方对话流（参照实现的行模型无这两种交互行；data 仍留在 store）；
 *  压缩失败的非致命 error 行同理不进正文（痕迹由压缩行承载，compaction.md §4.11）。 */
export function buildTurnLayout(rawRows: readonly Row[]): TurnLayout {
  // 派发行数据伙伴表：callId → subagent/start 行（轮布局层并给派发卡，跨行 join——
  // keyed 工具缝表达不了双源合并，同 SubagentCardView 直渲染先例）
  const partnerByCallId = new Map<string, SubagentRow>();
  for (const row of rawRows) {
    if (row.kind === "subagent") partnerByCallId.set(row.callId, row);
  }
  const dispatchCallIds = new Set(
    rawRows
      .filter((row): row is ToolRow => row.kind === "tool" && SUBAGENT_DISPATCH_TOOLS.has(row.name))
      .map((row) => row.callId),
  );
  // 首条思考可见制（2026-12-24 用户裁定跟 ZCode，自家 R228 旧拍板不作挡箭牌）：
  // ZCode 默认只显每轮第一条思考（ConversationRowView.tsx:2102-2107「首条 reasoning 是
  // 该轮最小必要思考提示」+ conversationRowContext.ts:233 isConversationReasoningRowVisible），
  // 其余零 DOM。过滤在分组前（ZCode buildAssistantWorkRenderItems visibleRows 同位）：
  // 纯思考步被剥掉思考后落进空步剔除（不破组）；带正文的剥思考留正文（不再出独立思考块）。
  // 运行中的实时思考由组头活动项预览承接，不靠行上显示
  let firstReasoningKey: string | undefined;
  for (const row of rawRows) {
    if (row.kind === "assistant" && row.reasoning !== undefined && row.reasoning !== "") {
      firstReasoningKey = row.rowId;
      break;
    }
  }
  const rows = rawRows
    .filter(
      (row) =>
        row.kind !== "approval" &&
        row.kind !== "question" &&
        !(row.kind === "error" && row.fatal === false) &&
        // todo_write 整行不画（2026-12-24 用户裁定，ZCode 同款：行分发处裁剪、零 DOM——
        // ConversationRowView.tsx:2113 注释原文「设置关闭时不产生任何 Todo DOM」）。
        // 清单呈现由 TodoDock 承载；过滤必须在分组前，行不存在才不会把相邻组切成两段
        !(row.kind === "tool" && row.name === "todo_write") &&
        // 结算通知并进卡片（状态/报告都在 SubagentRow 上）：时间线不再单独占一行。
        // 队列里的 notice 条目保留——模型下一轮仍要看到；这里只是不重复画。
        !(row.kind === "notice" && row.source === "subagent-settled") &&
        // 配对的 start/settled 行被派发卡消费（卡在派发工具行位置）；无配对工具行的
        // start 行（异常边）仍自占一行走旧卡兜底，不丢呈现
        !(row.kind === "subagent" && dispatchCallIds.has(row.callId)),
    )
    .map((row) =>
      row.kind === "assistant" &&
      row.reasoning !== undefined &&
      row.reasoning !== "" &&
      row.rowId !== firstReasoningKey
        ? { ...row, reasoning: undefined }
        : row,
    );
  let leadEnd = 0;
  while (
    leadEnd < rows.length &&
    (rows[leadEnd]?.kind === "user" || rows[leadEnd]?.kind === "goal-round")
  ) {
    leadEnd += 1;
  }
  const leading = rows.slice(0, leadEnd);
  const bodyRows = rows.slice(leadEnd);
  const abnormal = rows.some(
    (row) => row.kind === "error" || (row.kind === "assistant" && row.interrupted === true),
  );

  const segments: TurnSegment[] = [];
  let work: Row[] = [];
  const flushWork = (): void => {
    const items = buildProcessItems(work);
    if (items.length > 0) segments.push({ kind: "work", items });
    work = [];
  };
  for (const row of bodyRows) {
    if (row.kind === "assistant" && isAnswerText(row)) {
      const reasoning =
        row.reasoning !== undefined && row.reasoning !== ""
          ? { key: row.rowId, text: row.reasoning }
          : undefined;
      flushWork();
      segments.push(
        reasoning === undefined ? { kind: "text", row } : { kind: "text", row, reasoning },
      );
      continue;
    }
    // 压缩行是这一回合工作的一部分：显式接纳（否则含压缩行的长回合永远折不起来）；
    // 子代理卡片与 stall 提醒同理——它们是过程，不是散行，进工作段才能跟着「已工作」折叠。
    if (
      row.kind === "assistant" ||
      row.kind === "tool" ||
      row.kind === "compaction" ||
      row.kind === "subagent" ||
      row.kind === "notice"
    ) {
      work.push(row);
      continue;
    }
    // 熔断注入行（source=veto，goal 轮超步时系统注入的 user 行）是过程不是用户输入：
    // 进工作段跟着折叠（stall 提醒同款待遇），不再把整轮判成不可折叠——2026-12-24
    // 真验收实锚：168 行大轮被轮尾一条熔断行永久展开。真人插话（steer）不在此列，
    // 仍按散行断折叠保持可见
    if (row.kind === "user" && row.source === "veto") {
      work.push(row);
      continue;
    }
    // 致命错误等散行：原样可见，且打断工作段
    flushWork();
    segments.push({ kind: "raw", row });
  }
  flushWork();

  // 可折叠（R229 修订）：只有**最终回答**留在明面（dsh foldedReplies:'final' /
  // ZCode visibleAssistantTextRow 同效），最终回答之前的工作段**和中间回答**都收进
  // 折叠体——此前中间回答留明面（dsh 'all' 档），多步轮折叠后剩一串悬空旁白，读作破损。
  // 条件：最后一段回答之后只剩散行（错误等保持可见）、回答之前没有散行，
  // 且回答之前有内容（工作/中间回答）或回答自带思考可收——否则全展开。
  let lastText = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i]?.kind === "text") {
      lastText = i;
      break;
    }
  }
  const before = lastText < 0 ? [] : segments.slice(0, lastText);
  const after = lastText < 0 ? [] : segments.slice(lastText + 1);
  const foldable =
    lastText >= 0 &&
    before.every((segment) => segment.kind !== "raw") &&
    after.every((segment) => segment.kind === "raw") &&
    (before.length > 0 ||
      segments.some((segment) => segment.kind === "text" && segment.reasoning !== undefined));
  // 派发卡挂伙伴：工作段里的派发工具行项带上配对 start 行（卡据此画活态盘/耗时/用量）
  for (const segment of segments) {
    if (segment.kind !== "work") continue;
    for (const item of segment.items) {
      if (
        item.kind === "row" &&
        item.row.kind === "tool" &&
        SUBAGENT_DISPATCH_TOOLS.has(item.row.name)
      ) {
        item.subagent = partnerByCallId.get(item.row.callId);
      }
    }
  }
  return { leading, segments, foldable, abnormal };
}

export type { AssistantRow };
