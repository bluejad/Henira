// 消息图片画廊（D-108）：`conversation.images` 槽官方默认件——用户消息图片显示的正式缝
//（dsh `conversation.chat.user.images` 同缝语义：官方默认在位、第三方 replaceSlot 顶替）。
// 缩略块 = GET content 端点直链（48px 圆角，样式同 composer rail，65-attachments.css）；
// 点图全屏灯箱（Esc / 点击关闭）。文件 / 文件夹胶囊不在本件——MessageAttachments 直排
//（attachment.md §1.5 拓扑：媒体在前、胶囊在后）。

import type { SessionAttachment } from "@henira/protocol";
import { useEffect, useState } from "react";
import type { ConversationImagesView } from "../../types.js";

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

/** hooks 先于早退（条件 return 永不在 hooks 之后——React 规则）；宿主缺内容直链/无会话 = null */
export const MessageImagesGallery: ConversationImagesView = ({ ctx, attachments }) => {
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
  const contentUrl = ctx.client.attachmentContentUrl;
  const sessionId = ctx.sessionId;
  if (contentUrl === undefined || sessionId === null) return null;
  const urlOf = (ref: SessionAttachment): string | undefined => {
    const id = attachmentIdOf(ref.path);
    return id === undefined ? undefined : contentUrl(sessionId, id);
  };
  return (
    <>
      <div className="henira-msg-attach">
        {attachments.map((ref) => {
          const url = urlOf(ref);
          return url === undefined ? null : (
            <button
              key={ref.path}
              type="button"
              className="henira-msg-attach-thumb"
              style={{ backgroundImage: `url(${url})` }}
              aria-label={ref.name ?? ref.path}
              title={ref.name ?? ref.path}
              onClick={() => {
                setLightbox(url);
              }}
            />
          );
        })}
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
};
