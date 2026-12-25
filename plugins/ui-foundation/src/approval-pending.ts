// 「等待审批」工具行动词（2026-12-02 M4 判据② P3①；拆包批 2 从 web-ui 下沉到 foundation
// ——Provider 在 conversation 面、消费者在工具卡与审批域，共用底座否则 conversation→approval
// 成环）：审批挂起时 tool/call 行已落账、status 仍是 running——卡片动词若照旧写「正在执行」
// 与实际状态不符。conversation 面板按会话 rows 算出 pending 审批的 callId 集合经本上下文下发；
// 卡片命中则动词换「等待审批」，审批结算（行不再 pending）自动回原词。
// 精确匹配只认显式 callId：ApprovalRow.callId 可缺（>256KB args 丢弃路径），缺则保持原词。
import { createContext, useContext } from "react";

/** pending 审批行的 callId 集合；缺席（无 Provider）= 视作无挂起审批 */
export const PendingApprovalCallIds = createContext<ReadonlySet<string> | undefined>(undefined);

/** 工具卡用：本行是否正在等待审批（callId 缺失一律 false → 保持现状） */
export function useAwaitingApproval(callId: string | undefined): boolean {
  const pending = useContext(PendingApprovalCallIds);
  return callId !== undefined && (pending?.has(callId) ?? false);
}
