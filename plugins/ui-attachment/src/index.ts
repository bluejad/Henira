// 附件域界面包出口（拆包批 2，对齐 dsh ui-attachment 包粒度）：输入框附件面、消息图片
// 画廊与文件胶囊、全屏图片查看器、附件判定单源。消费面 = plugin-web-ui 装配壳 +
// ui-composer / ui-conversation（依赖单向：本包不依赖任何兄弟域包）。

export {
  attachmentIdOf,
  IMAGE_PATH_RE,
  isImagePath,
  isTextLikePath,
  looksBinary,
} from "./attachment-kind.js";
export {
  AttachButton,
  AttachmentRail,
  attachmentTypeLabel,
  isImageMime,
  useDropFiles,
  usePasteFiles,
} from "./composer-attachments.js";
export { ImageViewer, type ViewerImage } from "./image-viewer.js";
export { isImageRef, MessageImagesGallery } from "./images-gallery.js";
