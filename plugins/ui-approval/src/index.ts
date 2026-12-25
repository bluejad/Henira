// 审批域界面包出口（拆包批 2，对齐 dsh ui-approval 包粒度）：审批卡外壳/通用卡/队首
// keyed 路由/settled 痕迹行 + per-tool 预览体。消费面 = plugin-web-ui 装配壳 + ui-composer
// （composer.takeover 接管条目）；依赖单向：本包只依赖 ui-foundation（diff/tool-meta/
// tool-glyph/等待审批动词经底座共享，不依赖任何兄弟域包）。

export {
  ApprovalCard,
  ApprovalCardShell,
  ApprovalQueueCard,
  ApprovalSettledRow,
} from "./approval-card.js";
export { ApprovalPreview, type ApprovalPreviewProps } from "./approval-preview.js";
