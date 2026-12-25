// 官方件：composer 附件面（D-108 批 3，样式基准 = ZCode ConversationComposer）：
// 附件行 = 输入卡内顶部第一段（媒体缩略块 48px 在前、文件 / 文件夹胶囊在后、组内保持
// 添加序——ZCode 排序；队列卡 / todo 在卡外 dock，本行必须在卡内）；工具排最左 `+` 钮
// 上拉菜单两项（文件…多选 / 文件夹… webkitdirectory——补四家都缺的「按钮选文件夹」）；
// 粘贴（clipboardData.files）与拖拽（卡高亮 + 投放）双入口。上传生命周期态在 composer-state
// （座位共享）；本件纯视图 + 入口收集。宿主缺 uploadAttachment = 全入口禁用（降级不炸）。

import type React from "react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ComposerApi, ComposerAttachment, WebPartContext } from "../types.js";
import { useDismiss } from "./dropdown.js";
import { FileGlyph, FolderGlyph, PlusGlyph } from "./icons.js";
import { ImageViewer, type ViewerImage } from "./image-viewer.js";

/** 图片 mime 判定（媒体缩略块在前 / 文件胶囊在后 + 缩略图走内容端点） */
export function isImageMime(mime: string | undefined, name: string): boolean {
  if (mime?.startsWith("image/") === true) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

/** 附件文件类型标签（[zcode] getComposerAttachmentTypeLabel 同语义）：有扩展名 = 扩展名
 *  大写（TXT / PDF / XLS），无 = mime 尾段大写；文件夹不用本函数（第二行 = 文件数） */
export function attachmentTypeLabel(name: string, mime: string | undefined): string {
  const leaf = name.split(/[\\/]/u).at(-1) ?? name;
  const dot = leaf.lastIndexOf(".");
  if (dot > 0 && dot < leaf.length - 1) return leaf.slice(dot + 1).toUpperCase();
  return ((mime ?? "file").split("/").at(-1) ?? "file").toUpperCase();
}

/** 媒体上传进度环（[zcode] 圆环+百分比同语义；commit 前帽 99） */
function UploadRing({ progress, label }: { progress: number; label: string }): ReactNode {
  const pct = Math.min(99, Math.max(0, Math.round(progress * 100)));
  return (
    <span className="henira-attach-progress" role="status" aria-label={label}>
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: 装饰环——语义在父级 role=status 的 aria-label 上 */}
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle
          className="henira-attach-progress-track"
          cx="12"
          cy="12"
          r="9"
          fill="none"
          pathLength={100}
          strokeWidth="2.5"
        />
        <circle
          className="henira-attach-progress-bar"
          cx="12"
          cy="12"
          r="9"
          fill="none"
          pathLength={100}
          strokeDasharray={`${pct} 100`}
          strokeLinecap="round"
          strokeWidth="2.5"
        />
      </svg>
      <span className="henira-attach-progress-text">{pct}%</span>
    </span>
  );
}

/** 附件行（卡内第一段；ZCode 形状：媒体 48px 圆角缩略块带边框、文件 48px 胶囊 = 图标块
 *  + 名字/类型两行 + ✕ 移除）。ready 媒体缩略块点击开全屏图片查看器（同一行多图循环
 *  左右切换——[zcode] ImagePreviewDialog 同语义）；ready 文件/文件夹胶囊点击开右栏预览
 * （2026-12-25 用户「能显示的显示、不能显示的提示」——预览桥统一落点，文件夹显「暂不
 *  支持预览」） */
export function AttachmentRail({ ctx, api }: { ctx: WebPartContext; api: ComposerApi }): ReactNode {
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; index: number } | null>(null);
  const items = api.attachments;
  if (items.length === 0) return null;
  const media = items.filter((a) => isImageMime(a.mime, a.name) && a.files === undefined);
  const rest = items.filter((a) => !media.includes(a));
  const ordered = [...media, ...rest];
  // 查看器图集 = ready 媒体按行序（点击第 n 张开第 n 张，‹›循环）
  const sessionId = ctx.sessionId;
  const mediaImages: (ViewerImage & { id: string })[] =
    sessionId === null
      ? []
      : media
          .filter((a) => a.state === "ready" && a.path !== undefined)
          .map((a) => ({
            id: a.id,
            src: ctx.client.attachmentContentUrl?.(sessionId, a.id) ?? "",
            alt: a.name,
          }))
          .filter((img) => img.src !== "");
  const openViewer = (a: ComposerAttachment): void => {
    const index = mediaImages.findIndex((img) => img.id === a.id);
    if (index >= 0) setViewer({ images: mediaImages, index });
  };
  const openPreview = (a: ComposerAttachment): void => {
    if (a.state !== "ready" || a.path === undefined) return;
    ctx.preview?.open({
      kind: "file",
      path: a.path,
      ...(a.files !== undefined ? { folder: true } : {}),
    });
  };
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
                openViewer(a);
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
                <UploadRing progress={a.progress ?? 0} label={ctx.t("composer.attach.uploading")} />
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
            (() => {
              const folder = a.files !== undefined;
              // 点击落点（2026-12-25 用户「能显示的显示、不能显示的提示」）：ready 且宿主有
              // 预览才可点——文件开预览体、文件夹开「暂不支持预览」（预览桥 folder 分支）
              const openable =
                a.state === "ready" && a.path !== undefined && ctx.preview !== undefined;
              return (
                // biome-ignore lint/a11y/useSemanticElements: 胶囊内嵌 ✕/重试真按钮——宿主卡用 role=button（ZCode Attachment 同形）
                // biome-ignore lint/a11y/noStaticElementInteractions: 同上——role=button 条件在位（openable），键盘路径有 onKeyDown
                <span
                  key={a.id}
                  role={openable ? "button" : undefined}
                  tabIndex={openable ? 0 : undefined}
                  className={`henira-attach-pill${openable ? " is-open" : ""}`}
                  title={a.name}
                  onClick={
                    openable
                      ? (e) => {
                          if (
                            (e.target as Element).closest(
                              ".henira-attach-retry, .henira-attach-remove",
                            )
                          )
                            return;
                          openPreview(a);
                        }
                      : undefined
                  }
                  onKeyDown={
                    openable
                      ? (e) => {
                          // 事件源在胶囊内嵌 ✕/重试真钮上时不接管——否则 Enter 的 preventDefault
                          // 会吞掉按钮自身的激活，键盘按 ✕ 反而开了预览（审查批二轮实锚）
                          if (
                            (e.target as Element).closest(
                              ".henira-attach-retry, .henira-attach-remove",
                            )
                          ) {
                            return;
                          }
                          if (e.key !== "Enter" && e.key !== " ") return;
                          e.preventDefault();
                          openPreview(a);
                        }
                      : undefined
                  }
                >
                  <span className="henira-attach-pill-icon" aria-hidden="true">
                    {folder ? <FolderGlyph size={16} /> : <FileGlyph size={16} />}
                  </span>
                  <span className="henira-attach-pill-info">
                    <span className="henira-attach-pill-name">{a.name}</span>
                    {a.state === "uploading" ? (
                      <span className="henira-attach-pill-type">
                        {ctx.t("composer.attach.uploading")}
                      </span>
                    ) : a.state === "error" ? (
                      // 失败第二行 = 本地化状态词（服务端 message 恒英文，D-050 不上屏）；
                      // 重试动作在右侧钮
                      <span className="henira-attach-pill-type henira-attach-pill-type-error">
                        {ctx.t("composer.attach.failed")}
                      </span>
                    ) : (
                      <span className="henira-attach-pill-type">
                        {folder
                          ? ctx.t("composer.attach.folderFiles").replace("{count}", String(a.files))
                          : attachmentTypeLabel(a.name, a.mime)}
                      </span>
                    )}
                  </span>
                  {a.state === "error" ? (
                    <button
                      type="button"
                      className="henira-attach-retry"
                      onClick={(e) => {
                        e.stopPropagation();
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
                    onClick={(e) => {
                      e.stopPropagation();
                      api.removeAttachment(a.id);
                    }}
                  >
                    ✕
                  </button>
                </span>
              );
            })()
          ),
        )}
      </div>
      {viewer !== null ? (
        <ImageViewer
          images={viewer.images}
          index={viewer.index}
          onIndexChange={(next) => {
            setViewer((v) => (v === null ? v : { ...v, index: next }));
          }}
          closeLabel={ctx.t("preview.close")}
          prevLabel={ctx.t("preview.imagePrev")}
          nextLabel={ctx.t("preview.imageNext")}
          onClose={() => {
            setViewer(null);
          }}
        />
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
