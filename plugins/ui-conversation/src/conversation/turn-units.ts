// 轮单位（R177 拆分；2026-12-03 修订：相邻归堆 → 全场归堆）：同 turn 行归一个 TurnUnit
// （虚拟化单位=轮）。
import type { Row } from "@henira/protocol";

/** 虚拟单位 = 轮（key = turnId，协议稳定——补页/晚到行不重挂、不丢测高缓存；无 turn 的
 *  行按到达位置自成一块，key = 行 id）。参照实现 ConversationTurnRenderUnit 思想的行
 *  模型简版。 */
interface TurnUnit {
  key: string;
  turn?: string;
  rows: Row[];
}

function buildTurnUnits(rows: readonly Row[]): TurnUnit[] {
  const units: TurnUnit[] = [];
  // 同 turn **全场归堆**（Map），不是「相邻才归堆」：子代理结算通知带派发轮号，却在
  // 新一轮开始后才落到流尾——相邻归堆会把那一轮切成第二三段，每段 key 相同；虚拟滚动
  // 库按 key 记身高/DOM（一个 key 一格），key 撞车 = 叠影/空白/闪烁。晚到行并回原块
  // 尾部，块停在首见位置（ZCode groupDraftUnits 的同一条规矩，实现是我们自己的）。
  const unitByTurn = new Map<string, TurnUnit>();
  for (const row of rows) {
    const turn = row.turn;
    if (turn === undefined) {
      // 无轮号行（致命错误 / stall 提醒——stall 行本就不带 turn，留在到达处可见）自成一块
      units.push({ key: `e:${row.rowId}`, turn: undefined, rows: [row] });
      continue;
    }
    const existing = unitByTurn.get(turn);
    if (existing !== undefined) {
      existing.rows.push(row);
      continue;
    }
    const unit: TurnUnit = { key: turn, turn, rows: [row] };
    unitByTurn.set(turn, unit);
    units.push(unit);
  }
  return units;
}

export type { TurnUnit };
export { buildTurnUnits };
