// 消息图片画廊（D-108）：`conversation.images` 槽官方默认件——用户消息图片显示的正式缝
//（dsh `conversation.chat.user.images` 同缝语义：官方默认在位、第三方 replaceSlot 顶替）。
// 显示形状照 [dsh] MessageImage singleFit 规则（2026-12-25 用户「48px 小图看不出是啥」
// 拍板改）：每图 = 长边 240px、比例钳 [0.25,4] 超限裁剪 object-fit cover 锚顶/左、
// 不超原图尺寸放大。偏差记账：dsh 多图画廊走 64px 方块 tile——用户实际消息就是两张图、
// 64px 仍看不清（其拍板语境 = 看得清），故多图同样 singleFit；压缩 tile 留给真实多图
// 群需求另批。点图 = 全屏图片查看器（滚轮缩放/拖拽平移）。
// 文件 / 文件夹胶囊不在本件——MessageAttachments 直排（attachment.md §1.5 拓扑）。

import type { SessionAttachment } from "@henira/protocol";
import type { ReactNode } from "react";
import { useState } from "react";
import type { ConversationImagesView } from "../../types.js";
import { ImageViewer, type ViewerImage } from "../image-viewer.js";

/** 图片附件判定（mime 优先、扩展名兜底；文件夹永不入媒体列） */
export function isImageRef(ref: SessionAttachment): boolean {
  return (
    ref.files === undefined &&
    (ref.mime?.startsWith("image/") === true || /\.(png|jpe?g|webp|gif)$/i.test(ref.path))
  );
}

/** 附件 id 抽取（`attachments/<id>/…` 前缀；不匹配 = undefined）——预览桥同用一处口径 */
export function attachmentIdOf(path: string): string | undefined {
  const m = /^attachments\/([^/]+)\//.exec(path);
  return m === null ? undefined : (m[1] ?? undefined);
}

/** 单图显示盒（[dsh] MessageImage.tsx singleFit 同规则）：长边 240、比例钳 [0.25,4]、
 *  尺寸不超原图（小图原样显示）；超比例的极高/极宽图裁剪锚顶/左（信息通常在开头） */
function singleFit(natural: { width: number; height: number }): {
  width: number;
  height: number;
  objectPosition: string;
} {
  const aspect = natural.width / natural.height;
  const ratio = Math.min(4, Math.max(0.25, aspect));
  const box =
    ratio >= 1 ? { width: 240, height: 240 / ratio } : { width: 240 * ratio, height: 240 };
  const scale = Math.min(1, natural.width / box.width, natural.height / box.height);
  return {
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
    objectPosition: aspect < 0.25 ? "center top" : aspect > 4 ? "left center" : "center",
  };
}

/** 图片缩略（尺寸未知 → 240×240 方块占位；onLoad 后按原图比例回位——[dsh] 同口径） */
function ImageThumb({
  url,
  name,
  onOpen,
}: {
  url: string;
  name: string;
  onOpen: () => void;
}): ReactNode {
  const [natural, setNatural] = useState<{ width: number; height: number } | undefined>(undefined);
  const fit =
    natural === undefined
      ? { width: 240, height: 240, objectPosition: "center" }
      : singleFit(natural);
  return (
    <button
      type="button"
      className="henira-msg-attach-thumb"
      style={{ width: fit.width, height: fit.height }}
      title={name}
      aria-label={name}
      onClick={onOpen}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        style={{ objectPosition: fit.objectPosition }}
        onLoad={(event) => {
          setNatural({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          });
        }}
      />
    </button>
  );
}

/** hooks 先于早退（条件 return 永不在 hooks 之后——React 规则）；宿主缺内容直链/无会话 = null。
 *  Esc 关闭由 ImageViewer 自身的捕获级监听负责（单一职责，这里不再重复挂） */
export const MessageImagesGallery: ConversationImagesView = ({ ctx, attachments }) => {
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; index: number } | null>(null);
  const contentUrl = ctx.client.attachmentContentUrl;
  const sessionId = ctx.sessionId;
  if (contentUrl === undefined || sessionId === null) return null;
  // 图集 = 全部可直链图片按行序（点第 n 张开第 n 张，‹›/←→ 循环——[zcode] 可左右切换）
  const items = attachments
    .map((ref) => {
      const id = attachmentIdOf(ref.path);
      return { ref, url: id === undefined ? undefined : contentUrl(sessionId, id) };
    })
    .filter((it) => it.url !== undefined);
  const images: ViewerImage[] = items.map((it) => ({
    src: it.url ?? "",
    alt: it.ref.name ?? it.ref.path,
  }));
  return (
    <>
      <div className="henira-msg-attach">
        {items.map((it, index) => (
          <ImageThumb
            key={it.ref.path}
            url={it.url ?? ""}
            name={it.ref.name ?? it.ref.path}
            onOpen={() => {
              setViewer({ images, index });
            }}
          />
        ))}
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
};
