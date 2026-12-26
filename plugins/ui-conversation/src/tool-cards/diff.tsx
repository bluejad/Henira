// diff 卡（R178）：edit——类别词「已编辑/正在编辑」+ 文件链接 + ±N；展开 = 行号 diff（240px 上限）。
// R188：按扩展名做语法高亮（宿主 shiki token 化；异步、120k 上限、失败降纯文本）。
// 拆包批 2：diff 纯渲染机器（buildDiffRows/DiffRowsView/DiffTotals/useDiffTokens/languageForPath）
// 下沉 @henira/ui-foundation——本件留卡级件（EditCard/EditPreviewBody），原语 re-export 保持
// tool-cards.js 出口形状不变（审批预览体同机经 foundation 直用，实现环已断）。

import type { DiffRow, WebPartContext } from "@henira/ui-foundation";
import {
  buildDiffRows,
  type CardProps,
  DIFF_FALLBACK_MAX_LINES,
  DiffRowsView as DiffRowsViewDefault,
  DiffTotals,
  failureTitle,
  parseInput,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
  toolFailure,
  useAwaitingApproval,
  useDiffTokens,
} from "@henira/ui-foundation";
import { useState } from "react";
import { toolGlyph } from "../tool-icons.js";
import { ToolView } from "./fallback.js";
import { FileChip, FilePreviewDialog } from "./file-preview.js";

export type { DiffRow, DiffTokens } from "@henira/ui-foundation";
// 原语出口（tool-cards.js 既有形状保持——web-ui index.ts 与外部消费者经此处取）
export {
  buildDiffRows,
  DIFF_FALLBACK_MAX_LINES,
  DiffRowsView,
  DiffTotals,
} from "@henira/ui-foundation";

/** diff 展开体：token 化只随展开体挂载（收起态/无变更不 token；R189 懒加载）。 */
function EditDiffBody(props: {
  ctx: WebPartContext;
  rows: DiffRow[];
  oldText: string;
  newText: string;
  path: string;
}): React.ReactNode {
  const tokens = useDiffTokens(props.ctx, props.oldText, props.newText, props.path);
  // D-109 零件槽：diff 行渲染走槽上解析（第三方 replaceSlot("ui.diff-rows") 顶替、卸载回落）
  const DiffRowsView = slotPart(props.ctx, "ui.diff-rows", DiffRowsViewDefault);
  return (
    <div className="henira-tool-card">
      <DiffRowsView rows={props.rows} tokens={tokens} />
    </div>
  );
}

/** 预览弹窗/右栏共用的 edit 正文（R202/D-085：从 preview.tsx 移入——write/edit 旧宿主回退
 *  与右栏预览同一套 diff 机器，避免 preview→diff 的反向依赖） */
export function EditPreviewBody(props: {
  oldText: string;
  newText: string;
  path: string;
  ctx: WebPartContext;
}): React.ReactNode {
  const tokens = useDiffTokens(props.ctx, props.oldText, props.newText, props.path);
  const DiffRowsView = slotPart(props.ctx, "ui.diff-rows", DiffRowsViewDefault);
  const diff = buildDiffRows(props.oldText, props.newText);
  if (diff === null) {
    return <div className="henira-preview-empty">{props.ctx.t("tool.noChanges")}</div>;
  }
  return (
    <div className="henira-preview-diff">
      <DiffRowsView rows={diff.rows} tokens={tokens} />
    </div>
  );
}

/** edit 卡：old/new 从行 input JSON 解析；行本身可展开看 diff。 */
export function EditCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const [localPreview, setLocalPreview] = useState(false);
  const input = parseInput(row);
  const oldText = input === null ? null : str(input.old_string);
  const newText = input === null ? null : str(input.new_string);
  const filePath = input === null ? null : (str(input.file_path) ?? str(input.path));
  if (oldText === null || newText === null || filePath === null) {
    return <ToolView row={row} ctx={ctx} />;
  }
  const openPreview = (): void => {
    // R202/D-085：旧宿主缺 preview → 本地弹窗（edit 看 diff 体），不再退化成静态文本
    if (ctx.preview !== undefined) {
      ctx.preview.open({ kind: "file", path: filePath, rowId: row.rowId });
    } else {
      setLocalPreview(true);
    }
  };
  const localDialog = localPreview ? (
    <FilePreviewDialog
      title={filePath}
      body={<EditPreviewBody oldText={oldText} newText={newText} path={filePath} ctx={ctx} />}
      closeLabel={ctx.t("filePreview.close")}
      onClose={() => setLocalPreview(false)}
    />
  ) : null;
  const diff = buildDiffRows(oldText, newText);
  const running = row.status === "running";
  if (diff === null) {
    // old === new：不再回落通用参数卡（R179 挂账）——仍是 edit 行，只是没有 diff 体
    return (
      <>
        <ToolRow
          icon={toolGlyph(row.name)}
          kindLabel={ctx.t(
            awaiting
              ? "tool.kind.awaitingApproval"
              : running
                ? "tool.kind.editing"
                : "tool.kind.edited",
          )}
          primary={<FileChip path={filePath} onOpen={openPreview} />}
          secondary={ctx.t("tool.noChanges")}
          busy={running}
          canToggle={false}
          rowTitle={`${row.name} (${row.callId})`}
          status={toolFailure(row, ctx.t)}
          statusTitle={failureTitle(row)}
        />
        {localDialog}
      </>
    );
  }
  const diffRows =
    diff.truncated === true
      ? [...diff.rows, { kind: "note" as const, text: ctx.t("tool.diffTruncated") }]
      : diff.rows;
  return (
    <>
      <ToolRow
        icon={toolGlyph(row.name)}
        kindLabel={ctx.t(
          awaiting
            ? "tool.kind.awaitingApproval"
            : running
              ? "tool.kind.editing"
              : "tool.kind.edited",
        )}
        primary={<FileChip path={filePath} onOpen={openPreview} />}
        diff={<DiffTotals added={diff.added} removed={diff.removed} />}
        busy={running}
        canToggle
        persistKey={`${ctx.sessionId ?? "none"}:${row.callId}`}
        rowTitle={`${row.name} (${row.callId})`}
        status={toolFailure(row, ctx.t)}
        statusTitle={failureTitle(row)}
      >
        <EditDiffBody
          ctx={ctx}
          rows={diffRows}
          oldText={oldText}
          newText={newText}
          path={filePath}
        />
      </ToolRow>
      {localDialog}
    </>
  );
}
