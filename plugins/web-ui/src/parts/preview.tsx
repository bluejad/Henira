// 预览体与弹窗（R188；R190 接预览缝）：右栏 tab 与居中弹窗共用同一个内容 resolver。
// 文件只存行引用（rowId+path）——正文优先从 store 的行解析（行快照 = 当时内容），
// 行已翻页出窗时按工作区路径读当前磁盘文本（read()，不锚定工具行）。图片直接用 src。
// R190：sidebar.right.preview.<后缀> 有件用件（官方兜底体注册在通配 *），无件回落内置体；
// 件渲染崩溃由 SlotBoundary 隔离并回落内置体。
import type { ToolRow, WorkspaceFileContent } from "@henira/protocol";
import { attachmentIdOf, isImagePath, isTextLikePath, looksBinary } from "@henira/ui-attachment";
import type {
  PreviewTabPayload,
  PreviewTarget,
  PreviewView,
  WebPartContext,
} from "@henira/ui-foundation";
import { SlotBoundary, XGlyph } from "@henira/ui-foundation";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { PREVIEW_SLOT_PREFIX, pickPreviewSlot, previewExt } from "./preview-slot.js";
import { EditPreviewBody } from "./tool-cards/diff.js";
import { parseInput, str } from "@henira/ui-foundation";

export type { PreviewTabPayload } from "@henira/ui-foundation";

/** 附件内容直链（D-108 预览桥）：`attachments/<id>/…` 前缀 + 宿主有直链能力才可得 */
function attachmentContentUrlOf(ctx: WebPartContext, path: string | undefined): string | undefined {
  const id = attachmentIdOf(path ?? "");
  if (id === undefined || ctx.sessionId === null || ctx.client.attachmentContentUrl === undefined) {
    return undefined;
  }
  return ctx.client.attachmentContentUrl(ctx.sessionId, id);
}

function FilePreviewBody(props: { row: ToolRow; ctx: WebPartContext }): ReactNode {
  const { row, ctx } = props;
  const input = parseInput(row);
  if (row.name === "edit") {
    const oldText = input === null ? null : str(input.old_string);
    const newText = input === null ? null : str(input.new_string);
    if (oldText === null || newText === null) {
      return <div className="henira-preview-empty">{ctx.t("preview.unsupported")}</div>;
    }
    const path = (input === null ? null : (str(input.file_path) ?? str(input.path))) ?? "";
    return <EditPreviewBody oldText={oldText} newText={newText} path={path} ctx={ctx} />;
  }
  const content =
    row.name === "write"
      ? ((input === null ? null : str(input.content)) ?? row.output?.content ?? "")
      : (row.output?.content ?? "");
  if (content === "") {
    return <div className="henira-preview-empty">{ctx.t("preview.empty")}</div>;
  }
  return <pre className="henira-preview-text">{content}</pre>;
}

type DiskState =
  | { status: "loading" }
  | { status: "ready"; text: string; truncated: boolean }
  | { status: "unsupported" }
  | { status: "failed" };

/** 行出窗回落：按工作区路径读当前磁盘文本（二进制/超限/失败 = missing） */
function DiskPreviewBody(props: {
  read: () => Promise<WorkspaceFileContent>;
  ctx: WebPartContext;
}): ReactNode {
  const { read, ctx } = props;
  const [state, setState] = useState<DiskState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    read().then(
      (file) => {
        if (!active) return;
        if (file.encoding !== "utf8") {
          // base64 = 二进制（附件桥按 content-type 闸：xls/pdf 等「暂不支持预览」，
          // 2026-12-25 用户拍板「不能预览就提示、不出乱码」）
          setState({ status: "unsupported" });
          return;
        }
        setState({ status: "ready", text: file.content, truncated: file.truncated === true });
      },
      () => {
        if (active) setState({ status: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [read]);
  if (state.status === "loading") {
    return <div className="henira-preview-empty">{ctx.t("preview.loading")}</div>;
  }
  if (state.status === "unsupported") {
    return <div className="henira-preview-empty">{ctx.t("preview.unsupported")}</div>;
  }
  if (state.status === "failed") {
    // 读盘失败（已删/无权限/旧宿主无读能力）与「行已出窗」不是一回事——
    // 「请重新打开文件」会误导（R191 自审）
    return <div className="henira-preview-empty">{ctx.t("preview.unreadable")}</div>;
  }
  if (state.text === "") {
    return <div className="henira-preview-empty">{ctx.t("preview.empty")}</div>;
  }
  return (
    <div className="henira-preview-disk">
      <div className="henira-preview-note">
        {ctx.t("preview.diskCurrent")}
        {state.truncated ? ` · ${ctx.t("preview.truncated")}` : ""}
      </div>
      <pre className="henira-preview-text">{state.text}</pre>
    </div>
  );
}

/** 官方内置预览体（也是注册到 sidebar.right.preview.* 的兜底件）：行在窗 = 行快照。 */
function BuiltinPreviewBody(props: {
  tab: PreviewTabPayload;
  ctx: WebPartContext;
  row?: ToolRow;
  read: () => Promise<WorkspaceFileContent>;
}): ReactNode {
  const { tab, ctx } = props;
  if (tab.kind === "preview-image") {
    if (tab.src === undefined || tab.src === "") {
      return <div className="henira-preview-empty">{ctx.t("preview.missing")}</div>;
    }
    return (
      <div className="henira-preview-image-wrap">
        <img className="henira-preview-image" src={tab.src} alt={tab.alt ?? ""} />
      </div>
    );
  }
  // 附件图片（D-108 预览桥）：会话 attachments/ 区不走 workspace 读（cwd 围栏会拒）——
  // 内容端点直链渲染；第三方按后缀注册的缝件照常可经 pickPreviewSlot 顶替。
  // folder 标志优先（审查批补：文件夹名带图片扩展名时不得走直链 <img>——内容端点 400 破图）
  if (tab.kind === "preview-file" && tab.folder !== true && isImagePath(tab.path ?? "")) {
    const url = attachmentContentUrlOf(ctx, tab.path);
    if (url !== undefined) {
      return (
        <div className="henira-preview-image-wrap">
          <img className="henira-preview-image" src={url} alt={tab.path ?? ""} />
        </div>
      );
    }
  }
  if (props.row !== undefined) {
    return <FilePreviewBody row={props.row} ctx={ctx} />;
  }
  if (tab.path === undefined || tab.path === "") {
    return <div className="henira-preview-empty">{ctx.t("preview.missing")}</div>;
  }
  return <DiskPreviewBody read={props.read} ctx={ctx} />;
}

/** 官方兜底件（module.ts 注册到通配键 sidebar.right.preview.*，与第三方同一注册路径）。 */
export const OfficialPreviewView: PreviewView = (args) => (
  <BuiltinPreviewBody tab={args.target} ctx={args.ctx} row={args.row} read={args.read} />
);

/** 预览体：tab 形状进、内容出（右栏/弹窗共用）。先查预览缝，无件/崩溃回落官方内置体。 */
export function PreviewBody(props: { tab: PreviewTabPayload; ctx: WebPartContext }): ReactNode {
  const { tab, ctx } = props;
  const view = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId),
    () => ctx.store.getSession(ctx.sessionId),
  );
  const row =
    tab.kind === "preview-file" && tab.rowId !== undefined
      ? view.rows.find((r) => r.rowId === tab.rowId)
      : undefined;
  const toolRow = row?.kind === "tool" ? row : undefined;
  const read = useCallback(async (): Promise<WorkspaceFileContent> => {
    if (tab.kind !== "preview-file" || tab.path === undefined || tab.path === "") {
      throw new Error("preview target has no file path");
    }
    // 文件夹单元（2026-12-25 用户「点了要反馈」）：无单一内容可显——按二进制同路回落，
    // DiskPreviewBody 显「暂不支持预览」（目录列出需服务端新端点，留附件管理批）
    if (tab.folder === true) {
      return { path: tab.path, encoding: "base64", content: "", size: 0 };
    }
    // 附件桥（D-108）：attachments/<id>/ 前缀住会话目录、不在 cwd 围栏内——workspace 读会
    // 403。路由到附件内容端点取文本（图片内置体走直链不经此处；无截断——正文端点原样，
    // 超大文本 v1 接受）
    const attId = attachmentIdOf(tab.path);
    if (attId !== undefined) {
      const contentUrl = ctx.client.attachmentContentUrl;
      if (contentUrl === undefined || ctx.sessionId === null) {
        throw new Error("host cannot read attachment content");
      }
      const res = await fetch(contentUrl(ctx.sessionId, attId));
      if (!res.ok) throw new Error(`attachment content ${res.status}`);
      // 「能不能按文本显示」由扩展名白名单判定（attachment-kind.ts 单源；2026-12-25 收口），
      // 不看 content-type——端点 mime 表是安全口径（非白名单扩展名一律 octet-stream），
      // 曾把 py/html/js 等真文本误杀成「暂不支持预览」（[zcode] 判定与传输解耦同构）。
      // 白名单外（xls/pdf/zip 等）按 base64 回落 = DiskPreviewBody 显「暂不支持预览」；
      // 白名单内但内容首 8KB 含 NUL = 二进制伪装，同样回落（[zcode] 试读兜底同语义）。
      // 图片扩展名在上方已走直链 <img>，不经此处。
      if (!isTextLikePath(tab.path)) {
        return { path: tab.path, encoding: "base64", content: "", size: 0 };
      }
      const text = await res.text();
      if (looksBinary(text)) {
        return { path: tab.path, encoding: "base64", content: "", size: 0 };
      }
      const size = Number.parseInt(res.headers.get("content-length") ?? "", 10);
      return {
        path: tab.path,
        encoding: "utf8",
        content: text,
        size: Number.isNaN(size) ? text.length : size,
      };
    }
    const reader = ctx.host.readWorkspaceFile;
    if (reader === undefined) throw new Error("host cannot read workspace files");
    return reader(tab.path);
  }, [ctx.client, ctx.sessionId, ctx.host, tab.kind, tab.path, tab.folder]);
  const ext = tab.kind === "preview-file" ? previewExt(tab.path) : "";
  const seam = pickPreviewSlot(
    ctx.slots.keys(),
    tab.kind === "preview-file" ? tab.path : undefined,
  );
  const builtin = (): ReactNode => (
    <BuiltinPreviewBody tab={tab} ctx={ctx} row={toolRow} read={read} />
  );
  const Seam =
    seam === undefined ? undefined : (ctx.slots.get(seam.name)?.[0] as PreviewView | undefined);
  if (seam !== undefined && Seam !== undefined) {
    // 官方兜底件自身崩溃时不能拿同一实现当 fallback（deterministic 崩溃会从 fallback
    // 逃逸、连累整页）——改渲染最小提示；第三方件崩溃仍回落官方体（R191 自审）
    const fallback =
      Seam === OfficialPreviewView
        ? (): ReactNode => (
            <div className="henira-preview-empty">{ctx.t("preview.unsupported")}</div>
          )
        : builtin;
    return (
      <SlotBoundary key={seam.name} label={seam.name} fallback={fallback}>
        <Seam ctx={ctx} target={tab} ext={ext} row={toolRow} read={read} />
      </SlotBoundary>
    );
  }
  return builtin();
}

/** 预览缝的保留键（文档与测试用；宿主词表同源前缀） */
export const PREVIEW_WILDCARD_SLOT = `${PREVIEW_SLOT_PREFIX}*`;

function tabOf(target: PreviewTarget): PreviewTabPayload {
  return target.kind === "file"
    ? {
        kind: "preview-file",
        path: target.path,
        rowId: target.rowId,
        ...(target.folder === true ? { folder: true } : {}),
      }
    : {
        kind: "preview-image",
        src: target.src,
        ...(target.alt !== undefined ? { alt: target.alt } : {}),
      };
}

/** 弹窗模式的预览层（框架件渲染；Esc / 点遮罩 / 关闭钮收）。 */
export function PreviewModal(props: {
  target: PreviewTarget;
  ctx: WebPartContext;
  onClose(): void;
}): ReactNode {
  const { target, ctx } = props;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") props.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [props]);
  const title = target.kind === "file" ? target.path : (target.alt ?? ctx.t("preview.image"));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭是鼠标辅助行为；键盘 Esc 另有监听，对话框本体有 role=dialog
    <div
      className="henira-preview-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="henira-preview-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="henira-preview-head">
          <span className="henira-preview-path" title={title}>
            {title}
          </span>
          <button
            type="button"
            className="henira-iconbtn"
            aria-label={ctx.t("preview.close")}
            title={ctx.t("preview.close")}
            onClick={props.onClose}
          >
            <XGlyph size={14} />
          </button>
        </div>
        <div className="henira-preview-body">
          <PreviewBody tab={tabOf(target)} ctx={ctx} />
        </div>
      </div>
    </div>
  );
}
