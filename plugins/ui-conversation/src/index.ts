// 对话域界面包出口（拆包批 4，对齐 dsh ui-conversation+ui-tool 包粒度）：对话面板
// （时间线/回合/行/思考/折叠组/压缩行/空态）、per-tool 富卡全家（keyed tool.call.view.*）、
// 工具行与图标、右栏预览体与后缀缝、子代理卡与面板。消费面 = plugin-web-ui 装配壳；
// 依赖单向：foundation / protocol / ui-composer / ui-attachment。

export { ReasoningView } from "./conversation/reasoning.js";
export {
  AssistantView,
  CompactionView,
  ErrorView,
  RowView,
  renderUserText,
  UserView,
} from "./conversation/rows.js";
export {
  NoticeView,
  SubagentCardView,
  SubagentSessionView,
  SubagentsPanelView,
} from "./conversation/subagent.js";
export { SubagentDispatchCard, SubagentPanelCard } from "./conversation/subagent-dispatch.js";
export { Conversation, CopyButton } from "./conversation.js";
// diff/meta 原语住 @henira/ui-foundation（拆包批 2 下沉件）——卡级 re-export 保持
// ./tool-cards.js 既有出口形状，此处不再重复转发。
export {
  OfficialPreviewView,
  PREVIEW_WILDCARD_SLOT,
  PreviewBody,
  PreviewModal,
} from "./preview.js";
export type { PreviewSlotMatch } from "./preview-slot.js";
export {
  canonicalPreviewSlotName,
  normalizePreviewSuffix,
  PREVIEW_SLOT_PREFIX,
  PREVIEW_WILDCARD,
  pickPreviewSlot,
  previewExt,
  previewFileName,
} from "./preview-slot.js";
export {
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
  ToolView,
  WebFetchCard,
  WebSearchCard,
  WriteCard,
} from "./tool-cards.js";
export { categoryGlyph, toolGlyph } from "./tool-icons.js";
