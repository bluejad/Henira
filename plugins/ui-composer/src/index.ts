// 输入域界面包出口（拆包批 3，对齐 dsh ui-chat 包粒度）：输入座位（composer.bar/model/
// left/right/dock/takeover 六槽）、输入面与草稿状态、模型席、权限 chip、命令面/菜单、
// slash token、余量圆环、提问卡、排队/任务/目标/子代理 dock。消费面 = plugin-web-ui
// 装配壳 + ui-conversation（批 4）；依赖单向：approval / attachment / foundation。

export type { CommandComposeResult, CommandFace, CommandFaceInput } from "./command-face.js";
export { actionCommandFace, parseCompactCommand, useCommandFace } from "./command-face.js";
export { CommandMenu } from "./command-menu.js";
export { Composer } from "./composer.js";
export {
  approvalTakeover,
  ComposerDock,
  type ComposerTakeoverMatched,
  type ComposerTakeoverOwner,
  pruneAnswered,
  questionTakeover,
} from "./composer-dock.js";
export { ComposerInput, type ComposerInputProps } from "./composer-input.js";
export type { ComposerRuntime } from "./composer-state.js";
export { useComposerRuntime } from "./composer-state.js";
export { ContextUsageButton, formatTokens } from "./context-usage.js";
export { GoalDock } from "./goal-dock.js";
export { ModelSeat, ModelSeatView } from "./model-seat.js";
export { fmtWindow, ModelSelect, type PickerModel, type PickerProviders } from "./model-select.js";
export { PermissionChip, PermissionChipView } from "./permission-menu.js";
export { PermissionRuleLine } from "./permission-rule.js";
export { buildAnswers, QuestionAnswers, QuestionCard } from "./question-card.js";
export { QueueDock } from "./queue-dock.js";
export { QueuePanel } from "./queue-panel.js";
export type { SlashSegment, SlashToken, TokenSpanRange } from "./slash-tokens.js";
export {
  activeSlashSegment,
  composeExpandedMessage,
  parseSlashTokens,
  tokenSpans,
} from "./slash-tokens.js";
export { SubagentDock, subagentCounts } from "./subagent-dock.js";
export { TodoDock } from "./todo-dock.js";
export type { TodoEntry, TodoList } from "./todo-meta.js";
export { parseTodoMeta, TODO_MAX_ITEMS } from "./todo-meta.js";
export type { TodoStatus } from "./todo-status.js";
export { TodoStatusGlyph, todoStatusLabel } from "./todo-status.js";
