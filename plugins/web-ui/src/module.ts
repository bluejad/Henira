// UI 模块入口（真插件的公共注册路径形态，D-043）：web 宿主装载本模块 → 本模块经
// UiModuleContext 把官方件挂进槽位。安全模式 = 宿主不装载本模块、直接用编译期出口的件
// 渲染默认组合（同一零件库，两条通道）。替换语义：其他 UI 模块可 replaceSlot 顶掉官方件。
// 框架件（D-062）：LayoutFrame 占 layout 整页框架槽、同一注册声明子槽（声明 = 独占渲染权，
// dsh AppFrame 行为层）；RightPanel 为 sidebar.right 官方默认件（tab 框架）。
// per-tool 卡（E5）：官方自己也走 keyed 注册（dsh ui-tool 行为层）——defaultToolViews 的
// 键 = 完整 keyed 名，插件 replaceSlot("tool.call.view.<工具名>") 顶替、卸载回落官方；
// "tool.call.view.mcp" 是 MCP 工具总缝（动态 wire 名无法逐个注册，ToolRowView 前缀路由）。

import type { Disposable } from "@henira/kernel";
import type {
  ApprovalCardView,
  ChainEntry,
  ConversationImagesView,
  PreviewView,
  SlotPart,
  ToolCallView,
  UiModuleContext,
  WebPart,
  WebSlotName,
} from "@henira/ui-foundation";
import { ApprovalCard } from "./parts/approval-card.js";
import { Composer } from "./parts/composer.js";
import { approvalTakeover, ComposerDock, questionTakeover } from "./parts/composer-dock.js";
import { MessageImagesGallery } from "./parts/conversation/images-gallery.js";
import { Conversation } from "./parts/conversation.js";
import { GoalDock } from "./parts/goal-dock.js";
import { LayoutFrame } from "./parts/layout-frame.js";
import { ModelSeat } from "./parts/model-seat.js";
import { OfficialPreviewView, PREVIEW_WILDCARD_SLOT } from "./parts/preview.js";
import { QueueDock } from "./parts/queue-dock.js";
import { RightPanel } from "./parts/right-panel.js";
import { SessionList } from "./parts/session-list.js";
import { SubagentDock } from "./parts/subagent-dock.js";
import { TodoDock } from "./parts/todo-dock.js";
import {
  AskUserCard,
  EditCard,
  GlobCard,
  GoalToolCard,
  GrepCard,
  McpCard,
  ReadCard,
  SubagentControlCard,
  TerminalCard,
  TodoCard,
  WebFetchCard,
  WebSearchCard,
  WriteCard,
} from "./parts/tool-cards.js";

/** 槽位 → 官方件映射（默认组合只是一种排列——D-043 第 8 条；区域级五名各有官方默认件）
 * R182：composer 座位 = ComposerDock（chain 接管路由 + fallback composer.bar）。 */
export const defaultParts: Record<WebSlotName, WebPart> = {
  layout: LayoutFrame,
  sidebar: SessionList,
  conversation: Conversation,
  composer: ComposerDock,
  "sidebar.right": RightPanel,
};

/** 输入座位子槽（R182）：composer.bar = 常驻输入栏（chain fallback；接管时保持挂载） */
export const defaultComposerBar: WebPart = Composer;

/** 输入座位四席（R183）：model 单槽（官方模型+思考席）、dock 列表（官方排队面板）。
 *  left/right 官方空——只给插件追加。 */
export const defaultComposerSeats: Record<string, WebPart> = {
  "composer.model": ModelSeat,
  "composer.dock": QueueDock,
};

/** composer.dock 追加官方条目（todo 批 2026-12-13，todo.md §9；goal 批 2026-12-14）：
 *  TodoDock 任务进度条 order −10 排 QueueDock 排队面板上方（排队卡仍贴输入卡）；
 *  GoalDock 会话目标条 order 5 排队面板之下、最贴输入卡（dsh ui-goal GoalBar 同位——
 *  conversation.input.dock order 10 行为层）。插件通道与安全模式同灌。 */
export const defaultComposerDockExtras: readonly { name: string; part: WebPart; order: number }[] =
  [
    { name: "composer.dock", part: TodoDock, order: -10 },
    { name: "composer.dock", part: GoalDock, order: 5 },
    // 子智能体入口胶囊（2026-12-14 用户拍板）：goal 之后；只读入口，点击开右栏子智能体面板
    { name: "composer.dock", part: SubagentDock, order: 10 },
  ];

/** chain 槽官方条目（R182）：composer.takeover = 接管选举；审批与提问（R184）两个官方条目 */
export const defaultChainEntries: Record<string, ChainEntry[]> = {
  "composer.takeover": [questionTakeover, approvalTakeover],
};

/** keyed 工具卡 → 官方默认件（E5，D-057 全语义闭环：官方自己消费自己开的缝）。
 * 键 = 完整 keyed 名；官方注册后可被插件 replaceSlot 顶替、卸载自动回落（同 D-048）。 */
export const defaultToolViews: Record<string, ToolCallView> = {
  "tool.call.view.bash": TerminalCard,
  "tool.call.view.powershell": TerminalCard,
  "tool.call.view.edit": EditCard,
  "tool.call.view.write": WriteCard,
  "tool.call.view.read": ReadCard,
  "tool.call.view.glob": GlobCard,
  "tool.call.view.grep": GrepCard,
  "tool.call.view.ask_user": AskUserCard,
  "tool.call.view.web_search": WebSearchCard,
  "tool.call.view.web_fetch": WebFetchCard,
  "tool.call.view.mcp": McpCard,
  "tool.call.view.todo_write": TodoCard,
  "tool.call.view.create_goal": GoalToolCard,
  "tool.call.view.get_goal": GoalToolCard,
  "tool.call.view.update_goal": GoalToolCard,
  // 子代理控制四工具词表化（interfaces #19）：此前落通用卡画原始参数/JSON，用户看不懂
  "tool.call.view.wait_agent": SubagentControlCard,
  "tool.call.view.list_agents": SubagentControlCard,
  "tool.call.view.send_message": SubagentControlCard,
  "tool.call.view.interrupt_agent": SubagentControlCard,
};

/** keyed 审批卡 → 官方默认件（E6，D-057 延伸：词表 10→11，approval.view.<工具名>）。
 * 同一通用卡组件（内部 per-tool 预览路由）真实注册进八键——非代码级 fallback；插件
 * replaceSlot 顶替、卸载回落通用卡（R163 slot-registry 语义直接复用）。 */
export const defaultApprovalViews: Record<string, ApprovalCardView> = Object.fromEntries(
  ["bash", "powershell", "edit", "write", "read", "glob", "grep", "mcp"].map((n) => [
    `approval.view.${n}`,
    ApprovalCard as ApprovalCardView,
  ]),
);

/** keyed 预览体 → 官方兜底件（R190，D-076）：通配键 `sidebar.right.preview.*` 显式占用，
 * 与第三方同一注册路径（dsh builtin 同缝）；插件按后缀注册/顶替、卸载或崩溃回落本件。
 * 通配只兜无更精确后缀命中的情况（解析器见 parts/preview-slot.ts）。 */
export const defaultPreviewViews: Record<string, PreviewView> = {
  [PREVIEW_WILDCARD_SLOT]: OfficialPreviewView,
};

/** 消息图片画廊（D-108）：`conversation.images` 槽官方默认件——用户消息图片显示的正式缝
 * （dsh conversation.chat.user.images 同缝语义）；消费取第一件（plugins.md §4 口径），
 * 第三方 replaceSlot 顶替、卸载回落本件。安全模式 host.ts 同表同灌。 */
export const defaultConversationImages: ConversationImagesView = MessageImagesGallery;

/** UI 模块装载入口：把官方件注册进宿主槽位；返回卸载函数 */
export function webUiModule(ctx: UiModuleContext): Disposable {
  const disposables: Disposable[] = [];
  for (const [name, part] of Object.entries(defaultParts) as [WebSlotName, WebPart][]) {
    disposables.push(ctx.registerSlot(name, part));
  }
  for (const [name, view] of Object.entries(defaultToolViews)) {
    disposables.push(ctx.registerSlot(name, view as SlotPart));
  }
  for (const [name, view] of Object.entries(defaultApprovalViews)) {
    disposables.push(ctx.registerSlot(name, view as SlotPart));
  }
  // R190：预览兜底体同走公共注册路径（单占用键；第三方按后缀顶替/卸载回落通配）
  for (const [name, view] of Object.entries(defaultPreviewViews)) {
    disposables.push(ctx.registerSlot(name, view as SlotPart));
  }
  // D-108：消息图片画廊官方默认件（list 槽首件消费；第三方 replaceSlot 顶替、卸载回落）
  disposables.push(ctx.registerSlot("conversation.images", defaultConversationImages as SlotPart));
  // R182：输入座位子槽 + 接管 chain 条目（官方同走公共注册路径；第三方顶替/卸载回落）
  disposables.push(ctx.registerSlot("composer.bar", defaultComposerBar));
  // R183：四席官方默认件（model 单槽认领、dock 列表；left/right 官方空）
  for (const [name, part] of Object.entries(defaultComposerSeats)) {
    disposables.push(ctx.registerSlot(name, part));
  }
  // TodoDock 常驻进度条（order −10 排排队面板上方；安全模式同灌，host.ts 同表）
  for (const { name, part, order } of defaultComposerDockExtras) {
    disposables.push(ctx.registerSlot(name, part, { order }));
  }
  for (const [name, entries] of Object.entries(defaultChainEntries)) {
    for (const entry of entries) {
      disposables.push(ctx.registerChainSlot(name, entry));
    }
  }
  return () => {
    for (const dispose of disposables) dispose();
  };
}
