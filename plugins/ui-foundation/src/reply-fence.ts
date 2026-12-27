// 回复区围栏渲染缝认领件契约（D-110）：`ui.reply-fence.<语言>` keyed 前缀（后缀 = 围栏
// 语言词小写原文）。认领件纯呈现吃同一组 props（dsh 围栏层 MarkdownDelegateFenceInfo 同
// 形状 + HocShare 语义以 children 契约承载）：渲染 children = 包层不顶替（官方默认块还在，
// 外面加壳），不渲染 children = 整块顶替（画成图 / 活界面，dsh-genui 同款）；无认领 /
// 停用 / 卸载 / 崩溃 = 官方代码块照画（children 结构性兜底——本缝无静态默认件，与七零件
// 「静态默认件兜底」的差别见 D-110 裁判规则 3）。声明 = 清单 henira.ui.slots 同名 +
// registerSlot 同名（audit 双向比对照旧；同语言第二家冲突 = claimSlot 抛 D-022）。
// 动作回传（点界面发消息给 AI，genui [genui-action] 同职能）= ctx.client.prompt(ctx.sessionId,
// 文本)——ctx 为宿主零件上下文（client/sessionId/locale 字典/槽只读视图等，WebPartContext）。

import type { ReactNode } from "react";
import type { WebPartContext } from "./types.js";

/** 替换契约（D-110 `ui.reply-fence.<语言>` 缝）：认领件纯呈现吃同一组 props */
export interface ReplyFenceProps {
  /** 围栏语言词（小写原文，不做高亮侧 LANG_ALIASES 折叠；`c++` 保留 `+`） */
  lang: string;
  /** 围栏体（不含收尾换行，dsh MarkdownDelegateFenceInfo 同款） */
  code: string;
  /** 文档级流式布尔（流式渲染期 = true，settle 后 = false；dsh 同为文档级） */
  streaming?: boolean;
  /** 信息串语言词后的尾巴（` ```mermaid title=x ` 的 `title=x`；缺席 = 空串） */
  meta: string;
  /** 宿主零件上下文：动作回传走 ctx.client.prompt(ctx.sessionId, 文本)（四态回执）；
   *  locale 座位 = ctx.t；会话语义 = 当前选中会话（子面板正文里的围栏动作也落当前会话） */
  ctx: WebPartContext;
  /** 官方默认块——渲染它 = 包层；不渲染它 = 整块顶替 */
  children?: ReactNode;
}

/** `ui.reply-fence.<语言>` 槽件形状（D-110）：官方无默认件（纯开放键），认领即接管 */
export type ReplyFencePart = (props: ReplyFenceProps) => ReactNode;
