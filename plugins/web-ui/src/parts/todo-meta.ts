// 任务清单 meta 解析（2026-12-13 审查收口）：`tool.call.view.todo_write` 流内卡与
// composer 上方任务面板**共用一份**——此前两处各写一份 isMetaTodo + MAX_ITEMS，
// 且截断静默丢条目（用户看不到「还有几条」）。
// 宁缺毋滥：形状不过 → null（调用方不渲染清单体），不回退旧数据。

/** 单次呈现上限（清单极端膨胀时截断；超出的条数必须可见——见 TodoList.total） */
export const TODO_MAX_ITEMS = 50;

export interface TodoEntry {
  content: string;
  status: string;
}

export interface TodoList {
  /** 已截断到 TODO_MAX_ITEMS 的条目（渲染用） */
  entries: TodoEntry[];
  /** 合法条目总数（> entries.length 即被截断，调用方须显示「还有 N 条」） */
  total: number;
}

function isEntry(item: unknown): item is TodoEntry {
  return (
    typeof item === "object" &&
    item !== null &&
    typeof (item as Record<string, unknown>).content === "string" &&
    typeof (item as Record<string, unknown>).status === "string"
  );
}

/** meta.todos → 清单；空 / 非法 / 形状不符 → null */
export function parseTodoMeta(meta: Record<string, unknown> | null): TodoList | null {
  if (meta === null) return null;
  const raw = Array.isArray(meta.todos) ? meta.todos : null;
  if (raw === null) return null;
  const valid = raw.filter(isEntry);
  if (valid.length === 0) return null;
  return { entries: valid.slice(0, TODO_MAX_ITEMS), total: valid.length };
}
