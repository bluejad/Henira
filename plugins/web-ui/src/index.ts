// 官方界面套件（D-043）：布局 + 会话列表 / 对话面板 / 输入框 / 审批卡各件各占槽。
// 双通道：①编译期出口（本 index 直出的件——web 宿主安全模式与默认组合直接用，与插件用件
// 同一零件库，import map 同口子）；②真插件公共注册路径（webUiModule 经 UiModuleContext 挂载）。

export {
  ApprovalCard,
  ApprovalCardShell,
  ApprovalPreview,
  ApprovalQueueCard,
  ApprovalSettledRow,
} from "@henira/ui-approval";
export type {
  ApprovalCardView,
  ChainEntry,
  ComposerApi,
  ConversationImagesView,
  EventFilter,
  HeniraClientLike,
  LayoutOption,
  ModelCatalog,
  PluginInfo,
  PluginUiHost,
  PrefillRequest,
  PreviewApi,
  PreviewTabPayload,
  PreviewTarget,
  PreviewView,
  PreviewViewArgs,
  ResourceSnapshot,
  RowStoreLike,
  SettingsSection,
  SlotPart,
  ToolCallView,
  TurnResult,
  UiAssetLocale,
  UiAssets,
  UiAssetTheme,
  UiModuleContext,
  WebPart,
  WebPartContext,
  WebSlotName,
} from "@henira/ui-foundation";
// diff 机器与 meta 窄化 helpers 拆包批 2 下沉 @henira/ui-foundation——出口名不变（断链保护）
export {
  buildDiffRows,
  CodeGlyph,
  DetailPane,
  DIFF_FALLBACK_MAX_LINES,
  type Dict,
  DiffRowsView,
  DiffTotals,
  DisclosureRow,
  type DisclosureRowProps,
  defineChainEntry,
  electChain,
  makeT,
  Pill,
  SlotBoundary,
  str,
  tryFormatJson,
  zh,
} from "@henira/ui-foundation";
export {
  defaultApprovalViews,
  defaultChainEntries,
  defaultComposerBar,
  defaultComposerDockExtras,
  defaultComposerSeats,
  defaultConversationImages,
  defaultParts,
  defaultPreviewViews,
  defaultToolViews,
  webUiModule,
} from "./module.js";
export { Composer } from "./parts/composer.js";
export {
  approvalTakeover,
  ComposerDock,
  type ComposerTakeoverMatched,
  type ComposerTakeoverOwner,
  questionTakeover,
} from "./parts/composer-dock.js";
export {
  type ComposerRuntime,
  parseCompactCommand,
  useComposerRuntime,
} from "./parts/composer-state.js";
export { Conversation, CopyButton } from "./parts/conversation.js";
export { GoalDock } from "./parts/goal-dock.js";
export { LayoutFrame } from "./parts/layout-frame.js";
export { ModelSeat } from "./parts/model-seat.js";
export { ModelSelect } from "./parts/model-select.js";
export {
  canonicalPreviewSlotName,
  normalizePreviewSuffix,
  PREVIEW_SLOT_PREFIX,
} from "./parts/preview-slot.js";
export { QuestionAnswers, QuestionCard } from "./parts/question-card.js";
export { QueueDock } from "./parts/queue-dock.js";
export { RightPanel } from "./parts/right-panel.js";
export { SessionList } from "./parts/session-list.js";
export { SettingsModal } from "./parts/settings-modal.js";
export { TodoDock } from "./parts/todo-dock.js";
export {
  AskUserCard,
  EditCard,
  GlobCard,
  GrepCard,
  McpCard,
  ReadCard,
  TerminalCard,
  ToolView,
  WriteCard,
} from "./parts/tool-cards.js";
