// 任务状态族映射（todo 批 2026-12-13）：流内清单卡（tool.call.view.todo_write）与
// composer 上方任务面板（TodoDock）**共用一份**图标与状态词——两处曾各用一套
// （一边文本符号 ×/→/□/− + 序号，一边圆盘族），观感撕裂。
//
// 图标 = Phosphor 圆盘族（icons.tsx「状态实心圆盘族」2026-12-04 家族）：形状承担语义，
// 不用文本符号（符号不是图标，15px 下也糊）。状态词供 title / 屏幕阅读器。

import {
  CheckDiscGlyph,
  DashedDiscGlyph,
  HalfDiscGlyph,
  ProhibitGlyph,
} from "@henira/ui-foundation";

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

/** 状态 → 圆盘族图标（未知状态落待办盘——宁保守不报错）
 *  size = 14（流内清单卡 14px 正文行）/ 12（胶囊 22px 扁椭圆内——大图标撑破椭圆比例） */
export function TodoStatusGlyph({
  status,
  size = 14,
}: {
  status: string;
  size?: number;
}): React.ReactNode {
  switch (status) {
    case "completed":
      return <CheckDiscGlyph size={size} />;
    case "in_progress":
      return <HalfDiscGlyph size={size} />;
    case "cancelled":
      return <ProhibitGlyph size={size} />;
    default:
      return <DashedDiscGlyph size={size} />;
  }
}

/** 状态 → 状态词（title / aria-label） */
export function todoStatusLabel(status: string, t: (k: string) => string): string {
  switch (status) {
    case "completed":
      return t("todo.status.completed");
    case "in_progress":
      return t("todo.status.inProgress");
    case "cancelled":
      return t("todo.status.cancelled");
    default:
      return t("todo.status.pending");
  }
}
