// 界面底座（拆包批 1，对齐 dsh ui-primitives+locale 的公共层角色）：门面类型真源、
// chain 选举、图标、行 chrome 原语、行预览开关、槽边界、下拉/确认弹窗/复制基件、
// locale 字典与取字工厂。域包（ui-attachment/ui-composer/…）与本包之间 npm workspace
// 依赖 + 静态 import（dsh 域包对 primitives 的运行时依赖是同构先例）；宿主门面类型
// 在此声明、宿主实现（packages/web）、域包消费——依赖方向单向无环。

export {
  PendingApprovalCallIds,
  useAwaitingApproval,
} from "./approval-pending.js";
export { defineChainEntry, electChain } from "./chain.js";
export {
  ConfirmDialog,
  type ConfirmDialogPart,
  type ConfirmDialogProps,
} from "./confirm-dialog.js";
export { CopyButton, type CopyButtonPart, type CopyButtonProps } from "./copy-button.js";
export type { DiffRow, DiffTokens } from "./diff.js";
export {
  buildDiffRows,
  DIFF_FALLBACK_MAX_LINES,
  DiffRowsView,
  type DiffRowsViewPart,
  type DiffRowsViewProps,
  DiffTotals,
  languageForPath,
  useDiffTokens,
} from "./diff.js";
export {
  HeniraSelect,
  type HeniraSelectOption,
  type HeniraSelectProps,
  type SelectPart,
  useDismiss,
} from "./dropdown.js";
export * from "./icons.js";
export { makeT } from "./locales/make-t.js";
export { type Dict, zh } from "./locales/zh.js";
export {
  foundationModule,
  foundationParts,
  UI_PART_SLOTS,
  type UiPartSlotName,
} from "./module.js";
export type { ReplyFencePart, ReplyFenceProps } from "./reply-fence.js";
export {
  DetailPane,
  DisclosureRow,
  type DisclosureRowPart,
  type DisclosureRowProps,
  Pill,
  ToolRow,
  type ToolRowPart,
  type ToolRowProps,
} from "./row-chrome.js";
export { SlotBoundary } from "./slot-boundary.js";
export { slotPart } from "./slot-part.js";
export {
  openSubagentTab,
  STATUS_TONE,
  StatusGlyph,
  type StatusGlyphPart,
  type StatusGlyphProps,
  type SubagentCardData,
} from "./subagent-shared.js";
export { toolGlyph } from "./tool-glyph.js";
export {
  argsSummaryText,
  asMeta,
  baseName,
  bool,
  CardProps,
  failureTitle,
  formatToolName,
  linkLabelOf,
  MonoBlock,
  num,
  parseInput,
  safeHttpUrl,
  str,
  strArray,
  toolFailure,
  tryFormatJson,
} from "./tool-meta.js";
export { ToolPreviewContext, useToolPreview } from "./tool-preview.js";
export type {
  ApprovalCardView,
  CatalogModel,
  CatalogProvider,
  ChainEntry,
  CommandMenuItem,
  ComposerApi,
  ComposerAttachment,
  ComposerInputFace,
  ConversationImagesView,
  EventFilter,
  HeniraClientLike,
  LayoutOption,
  ModelCatalog,
  PluginDataUsage,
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
} from "./types.js";
