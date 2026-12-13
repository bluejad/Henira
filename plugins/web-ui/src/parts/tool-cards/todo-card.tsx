// 任务清单卡（D-099 / todo.md §9）：todo_write 的 keyed 卡——状态分色的清单体 +
// 头行计数；数据全在 __meta.todos（结构化在手、content 文本一字不改）。宁缺毋滥：
// meta 形状不过 → undefined 降级通用卡。
// 2026-12-13 视觉统一：状态符号 = Phosphor 圆盘族（与 composer 上方任务面板同族，
// todo-status.tsx 共享映射）；清单用 <ul>——任务清单不是序列，序号是假信息。
import { ToolRow } from "../row-chrome.js";
import { parseTodoMeta } from "../todo-meta.js";
import { toolGlyph } from "../tool-icons.js";
import { TodoStatusGlyph, todoStatusLabel } from "../todo-status.js";
import { asMeta, type CardProps, failureTitle, toolFailure } from "./shell.js";

function TodoCard({ row, ctx }: CardProps): React.ReactNode {
  const running = row.status === "running";
  const meta = row.output === undefined ? null : asMeta(row, "todo");
  const list = parseTodoMeta(meta);
  const valid = list !== null;
  const todos = list?.entries ?? [];
  const hidden = list === null ? 0 : list.total - list.entries.length;
  const pending = todos.filter((item) => item.status === "pending").length;
  const inProgress = todos.filter((item) => item.status === "in_progress").length;
  const done = todos.filter((item) => item.status === "completed").length;
  // 头行主信息只放进度：类别词已由 kindLabel 给出（「已更新任务清单」）——此前两处都带
  // 同一词，行头出现「已更新任务清单 已更新任务清单 · 已完成…」重复（用户实拍）
  const primary = valid
    ? ctx
        .t("tool.todo.progress")
        .replace("{done}", String(done))
        .replace("{total}", String(list?.total ?? 0))
    : undefined;
  const badge = valid
    ? `${ctx.t("tool.todo.inProgress")}: ${inProgress} · ${ctx.t("tool.todo.pending")}: ${pending}`
    : undefined;
  const body =
    !valid
      ? undefined
      : (
        <div className="henira-row-detail">
          <ul className="henira-todo-list">
            {todos.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 清单无状态纯呈现（重写序即渲染序）
              <li key={index} className={`henira-todo-item is-${item.status}`}>
                <span
                  className={`henira-todo-mark is-${item.status}`}
                  data-status={item.status}
                  title={todoStatusLabel(item.status, ctx.t)}
                >
                  <TodoStatusGlyph status={item.status} />
                </span>
                <span className="henira-todo-content">{item.content}</span>
              </li>
            ))}
          </ul>
          {hidden > 0 ? (
            <div className="henira-todo-more">
              {ctx.t("todo.more").replace("{n}", String(hidden))}
            </div>
          ) : null}
        </div>
      );
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={ctx.t(running ? "tool.kind.todoWriting" : "tool.kind.todoUpdated")}
      primary={primary}
      busy={running}
      persistKey={`${ctx.sessionId ?? ""}:${row.callId}`}
      rowTitle={`${row.name} (${row.callId})`}
      status={toolFailure(row, ctx.t)}
      statusTitle={failureTitle(row)}
      secondary={badge}
    >
      {body}
    </ToolRow>
  );
}

export { TodoCard };
