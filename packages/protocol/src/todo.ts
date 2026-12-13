// 任务清单（D-099 / todo.md §3-§4）：模型自维护执行清单，变更 = 账本 `todo/write`
// 事件（全量重写，无增量 op、无 id——dsh / OpenCode / ZCode / Claude Code 四家实证零
// 例外）。plugin-todo 为唯一写者；读取方（UI 卡 / 重注入 / 重放重建）一律从事件重放
// 派生，无独立存储（原 plans/ tasks/ 文件方案随 D-063 被 D-099 作废）。

/** 条目状态四态（todo.md §3）：cancelled 服务于回合打断后的显式收口表达（OpenCode 同形；
 *  机制不自动收口——「用户停了」≠「任务作废」，新回合模型见面自行收口） */
export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

/** 单条清单项：极简形状（四家实证——无 id：content 即标识；无 priority：顺序即优先级） */
export interface TodoItem {
  content: string;
  status: TodoStatus;
}

/** `todo/write` 事件 data（todo.md §3）：todos 为**完整清单**——全量重写、last-write-wins，
 *  最新一条 todo/write 即当前状态（重放取最后一条，无增量语义） */
export interface TodoWriteEventData {
  turn: string;
  step: number;
  todos: TodoItem[];
}

/** 注入原因（todo/inject.reason）：回合见面重注入 / 催更 / 同一步兼有。
 *  （2026-12-13 决策 A：「首次使用提示」已删——按工具调用次数推测"该不该建清单"是
 *  自研判据，四家参照系均无；实测 5 次触发只有 2 次促成且全在单一模型上） */
export type TodoInjectReason = "turn-reinject" | "reminder" | "both";

/** `todo/inject` 事件 data（todo.md §5）：模型可见的注入文本原样落账——P1「模型可见 ⟺
 *  已落日志」的记账面。`ignorable: true` 故不进派生表面（不回灌模型、不产生行），
 *  只保证任何一次请求都能从账本重建（渲染函数日后改词也不影响旧账本的真相）。 */
export interface TodoInjectEventData {
  turn: string;
  step: number;
  reason: TodoInjectReason;
  text: string;
}

/** 催更缺省间隔（步）：模型连续 N 步未调 todo_write 且清单有未竟条目时注入提醒。
 *  dsh 64 步（`todo/tool-todo/src/reminder.ts:16-18`）与 ZCode 10 轮的折中，活体定标后
 *  回写 todo.md §5；settings `plugins."plugin-todo".options.reminderStepInterval` 可配 */
export const TODO_REMINDER_STEP_INTERVAL = 24;

/** todo 插件可配（settings plugins."plugin-todo".options） */
export interface TodoSettings {
  reminderStepInterval?: number;
}
