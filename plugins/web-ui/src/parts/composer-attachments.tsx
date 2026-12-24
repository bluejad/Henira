// 官方件：composer 附件面（D-108 批 3，样式基准 = ZCode ConversationComposer）：
// 附件行 = 输入卡内顶部第一段（媒体缩略块 48px 在前、文件 / 文件夹胶囊在后、组内保持
// 添加序——ZCode 排序；队列卡 / todo 在卡外 dock，本行必须在卡内）；工具排最左 `+` 钮
// 上拉菜单两项（文件…多选 / 文件夹… webkitdirectory——补四家都缺的「按钮选文件夹」）；
// 粘贴（clipboardData.files）与拖拽（卡高亮 + 投放）双入口。上传生命周期态在 composer-state
// （座位共享）；本件纯视图 + 入口收集。宿主缺 uploadAttachment = 全入口禁用（降级不炸）。

import type React from "react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ComposerApi, WebPartContext } from "../types.js";
import { useDismiss } from "./dropdown.js";
import { PlusGlyph } from "./icons.js";

/** 图片 mime 判定（媒体缩略块在前 / 文件胶囊在后 + 缩略图走内容端点） */
export function isImageMime(mime: string | undefined, name: string): boolean {
  if (mime?.startsWith("image/") === true) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

/** 附件行（卡内第一段；ZCode 形状：媒体 48px 圆角缩略块带边框、文件 h-12 胶囊 + ✕ 移除）。
 *  ready 媒体缩略块点击开灯箱（[dsh] AttachmentRail 点图开 ImageLightbox 同款——
 *  2026-12-25 活体补：此前无 onClick，草稿态点击无任何反应） */
export function AttachmentRail({ ctx, api }: { ctx: WebPartContext; api: ComposerApi }): ReactNode {
  const [lightbox, setLightbox] = useState<string | null>(null);
  useEffect(() => {
    if (lightbox === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setLightbox(null);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [lightbox]);
  const items = api.attachments;
  if (items.length === 0) return null;
  const media = items.filter((a) => isImageMime(a.mime, a.name) && a.files === undefined);
  const rest = items.filter((a) => !media.includes(a));
  const ordered = [...media, ...rest];
  return (
    <>
      <div className="henira-attach-rail" data-testid="attach-rail">
        {ordered.map((a) =>
          a.files === undefined && isImageMime(a.mime, a.name) ? (
            <button
              key={a.id}
              type="button"
              className="henira-attach-thumb"
              title={a.name}
              disabled={a.state === "uploading"}
              onClick={() => {
                if (a.state !== "ready" || a.path === undefined || ctx.sessionId === null) return;
                const url = ctx.client.attachmentContentUrl?.(ctx.sessionId, a.id);
                if (url !== undefined) setLightbox(url);
              }}
              style={
                a.state === "ready" && a.path !== undefined && ctx.sessionId !== null
                  ? {
                      backgroundImage: `url(${ctx.client.attachmentContentUrl?.(ctx.sessionId, a.id) ?? ""})`,
                    }
                  : undefined
              }
            >
              {a.state === "uploading" ? (
                <span className="henira-attach-state">{ctx.t("composer.attach.uploading")}</span>
              ) : a.state === "error" ? (
                // biome-ignore lint/a11y/useSemanticElements: 缩略块是禁用态 <button>——重试不能嵌按钮，span 承接点击
                <span
                  role="button"
                  tabIndex={0}
                  className="henira-attach-state henira-attach-error"
                  onClick={(e) => {
                    e.stopPropagation();
                    api.retryAttachment(a.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    e.stopPropagation();
                    api.retryAttachment(a.id);
                  }}
                >
                  {ctx.t("composer.attach.retry")}
                </span>
              ) : // 媒体草稿 ✕（判据 3 删除对称——活体验收补，ZCode 缩略块 hover ✕ 同款）：
              // ready 态 hover 显现；嵌按钮限制用 span 承接（同上方重试钮）
              a.state === "ready" ? (
                // biome-ignore lint/a11y/useSemanticElements: 缩略块本体是 <button>，✕ 不能嵌按钮
                <span
                  role="button"
                  tabIndex={0}
                  className="henira-attach-thumb-x"
                  aria-label={ctx.t("composer.attach.remove")}
                  title={ctx.t("composer.attach.remove")}
                  onClick={(e) => {
                    e.stopPropagation();
                    api.removeAttachment(a.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    e.stopPropagation();
                    api.removeAttachment(a.id);
                  }}
                >
                  ✕
                </span>
              ) : null}
            </button>
          ) : (
            <span key={a.id} className="henira-attach-pill" title={a.name}>
              <span className="henira-attach-pill-name">{a.name}</span>
              <span className="henira-attach-pill-meta">
                {a.files !== undefined
                  ? ctx.t("composer.attach.folderFiles").replace("{count}", String(a.files))
                  : `${Math.max(1, Math.round(a.bytes / 1024))} KB`}
              </span>
              {a.state === "uploading" ? (
                <span className="henira-attach-state">{ctx.t("composer.attach.uploading")}</span>
              ) : a.state === "error" ? (
                <button
                  type="button"
                  className="henira-attach-retry"
                  onClick={() => {
                    api.retryAttachment(a.id);
                  }}
                >
                  {ctx.t("composer.attach.retry")}
                </button>
              ) : null}
              <button
                type="button"
                className="henira-attach-remove"
                aria-label={ctx.t("composer.attach.remove")}
                disabled={a.state === "uploading"}
                onClick={() => {
                  api.removeAttachment(a.id);
                }}
              >
                ✕
              </button>
            </span>
          ),
        )}
      </div>
      {lightbox !== null ? (
        // biome-ignore lint/a11y/useKeyWithClickEvents: 键盘 Esc 另有全局监听（上方 useEffect）；点遮罩关闭是鼠标辅助行为
        <div
          className="henira-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setLightbox(null);
          }}
        >
          <img src={lightbox} alt="" />
        </div>
      ) : null}
    </>
  );
}

/** `+` 钮 + 上拉菜单 + 隐藏双选择框（工具排最左；模型席左侧）。ZCode 同位先例 */
export function AttachButton({ ctx, api }: { ctx: WebPartContext; api: ComposerApi }): ReactNode {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  useDismiss(open, wrapRef, () => {
    setOpen(false);
  });
  const available =
    ctx.client.uploadAttachment !== undefined &&
    ctx.sessionId !== null &&
    ctx.client.deleteAttachment !== undefined;
  if (!available) return null;
  return (
    <span className="henira-attach-wrap" ref={wrapRef}>
      <button
        type="button"
        className="henira-attach-add"
        aria-label={ctx.t("composer.attach.add")}
        title={ctx.t("composer.attach.add")}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <PlusGlyph size={16} />
      </button>
      {open ? (
        <span className="henira-attach-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              fileInputRef.current?.click();
            }}
          >
            {ctx.t("composer.attach.menuFile")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              folderInputRef.current?.click();
            }}
          >
            {ctx.t("composer.attach.menuFolder")}
          </button>
        </span>
      ) : null}
      {/* 隐藏双选择框：multiple 多选；webkitdirectory 选文件夹（浏览器机制现成，
          目录选择无系统弹窗取消事件——change 才触发，空选不炸） */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          const files = [...(e.target.files ?? [])];
          if (files.length > 0) api.addFiles(files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        // @ts-expect-error webkitdirectory 非标准属性（浏览器全支持）
        webkitdirectory="true"
        hidden
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          const files = [...(e.target.files ?? [])];
          if (files.length > 0) api.addFolderFiles(files);
          e.target.value = "";
        }}
      />
    </span>
  );
}

/** 粘贴入口（clipboardData.files：截图 / 复制的文件；有文件才拦默认行为——纯文本照常）。
 *  挂在输入卡容器 onKeyDown 无 paste 事件——用 onPaste（React 合成）挂 ComposerInput 外层 */
export function usePasteFiles(api: ComposerApi): (e: React.ClipboardEvent) => void {
  return (e: React.ClipboardEvent): void => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    api.addFiles(files);
  };
}

/** 拖拽入口：卡高亮 + 投放（dataTransfer.items kind=file；文件夹投递以 entries 展开——
 *  v1 收 files 平铺项，目录项 webkitGetAsEntry 递归挂账不阻塞） */
export function useDropFiles(api: ComposerApi): {
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  dragging: boolean;
} {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  useEffect(() => () => setDragging(false), []);
  return {
    dragging,
    onDragOver: (e) => {
      if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
      e.preventDefault();
      depth.current += 0; // enter/leave 计数在 leave 处理
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e) => {
      e.preventDefault();
      setDragging(false);
      const files = [...e.dataTransfer.files];
      if (files.length === 0) return;
      api.addFiles(files);
    },
  };
}
