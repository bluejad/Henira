// UI 槽位词表（D-033 区域 + D-043 官方槽 + D-057 keyed 前缀 + D-062 结构性/右栏 + D-109 ui.* 零件
// + D-110 ui.reply-fence. 回复围栏前缀）。
// 从 host.ts 抽出（R186 收尾，审查 P3⑦）：词表是宿主行为判据，抽出后可单测直接锁接线——
// 此前只有 slot-registry 测试自注入谓词，host 里的真实词表零覆盖。词表外 = 完全未知 →
// 告警并忽略（§7.2）；keyed 前缀合法、后缀自由。新增槽位时四处同改：本文件、
// plugins.md 词表、interfaces.md slotKinds、henira-doc 词表镜像（D-107；漂移由
// slot-doc-sync 测试对账锁定）。
// R191 自审：预览前缀从 plugin-web-ui 公开出口引用（解析器与词表同一字面量，消双份漂移）。
// D-109 批 2：`ui.*` 零件槽字面量从 ui-foundation 名册（UI_PART_SLOTS）导入——名册是
// 唯一真源，宿主只认领（全部 single：一位一实现、官方在位可顶替、卸载回落）。

import { PREVIEW_SLOT_PREFIX } from "@henira/plugin-web-ui";
import { UI_PART_SLOTS } from "@henira/ui-foundation";

const REGION_SLOTS: ReadonlySet<string> = new Set([
  "layout",
  "sidebar",
  "conversation",
  "composer",
  "composer.bar",
  "composer.takeover",
  "composer.model",
  "composer.left",
  "composer.right",
  "composer.dock",
  "sidebar.right",
  "sidebar.right.tab",
  "turn.tail",
  "conversation.images",
  ...UI_PART_SLOTS,
]);

/** single 槽（R183，dsh SlotKind single）：同一时刻只一位占用者——composer.bar（常驻输入栏）
 *  与 composer.model（模型 + 思考控制）；`ui.*` 零件槽全族（D-109：一位一实现，官方默认件
 *  在位可顶替、卸载回落）；其余区域/追加位保持 list 语义。 */
const SINGLE_SLOTS: ReadonlySet<string> = new Set([
  "composer.bar",
  "composer.model",
  ...UI_PART_SLOTS,
]);

/** single 判据：区域单槽 + 预览键全族（消灭 keyed 追加 [0] 赢的静默歧义）+ 回复围栏键全族。
 *  预览缝按后缀 keyed，一个后缀一位实现（通配 `*` 也占一位；R190/D-076）；回复围栏缝按
 *  语言词 keyed，一个语言一位认领（D-110：第二家冲突走 claimSlot 抛 D-022，同 ui.* 零件）。 */
function isSingleSlot(name: string): boolean {
  return (
    SINGLE_SLOTS.has(name) ||
    name.startsWith(PREVIEW_SLOT_PREFIX) ||
    name.startsWith("ui.reply-fence.")
  );
}

const KEYED_PREFIXES = [
  "tool.call.view.",
  PREVIEW_SLOT_PREFIX,
  "approval.view.",
  // D-110 回复区围栏渲染缝：后缀 = 围栏语言词（小写原文），认领件接管该类代码块的呈现
  "ui.reply-fence.",
] as const;

function slotAccepted(name: string): boolean {
  return REGION_SLOTS.has(name) || KEYED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export { isSingleSlot, KEYED_PREFIXES, REGION_SLOTS, SINGLE_SLOTS, slotAccepted };
