// 读取卡（R178）：静态一行——类别词「已读取/正在读取」+ 文件名链接；没有行号范围、
// 没有耗时、行本身不可展开。文件内容点击文件名弹窗查看（内容取账本已捕获 tool output）。

import {
  type CardProps,
  failureTitle,
  parseInput,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
  toolFailure,
  useAwaitingApproval,
} from "@henira/ui-foundation";
import { useState } from "react";
import { toolGlyph } from "../tool-icons.js";
import { FileChip, FilePreviewDialog } from "./file-preview.js";

export function ReadCard({ row, ctx }: CardProps): React.ReactNode {
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const [preview, setPreview] = useState(false);
  const input = parseInput(row);
  const filePath = input === null ? null : (str(input.file_path) ?? str(input.path));
  const content = row.output?.content;
  const running = row.status === "running";
  return (
    <>
      <ToolRow
        icon={toolGlyph("read")}
        kindLabel={ctx.t(
          awaiting
            ? "tool.kind.awaitingApproval"
            : running
              ? "tool.kind.reading"
              : "tool.kind.read",
        )}
        primary={
          filePath !== null ? (
            <FileChip
              path={filePath}
              onOpen={
                content === undefined
                  ? undefined
                  : () => {
                      // R188：宿主有预览 API → 按设置路由（右侧/弹窗）；旧宿主保持本地弹窗
                      if (ctx.preview !== undefined) {
                        ctx.preview.open({ kind: "file", path: filePath, rowId: row.rowId });
                      } else {
                        setPreview(true);
                      }
                    }
              }
            />
          ) : null
        }
        busy={running}
        canToggle={false}
        rowTitle={`${row.name} (${row.callId})`}
        status={toolFailure(row, ctx.t)}
        statusTitle={failureTitle(row)}
      />
      {preview && filePath !== null && content !== undefined ? (
        <FilePreviewDialog
          title={filePath}
          content={content}
          closeLabel={ctx.t("filePreview.close")}
          onClose={() => setPreview(false)}
        />
      ) : null}
    </>
  );
}
