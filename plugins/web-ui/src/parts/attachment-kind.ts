// 附件/文件预览判定单源（2026-12-25 三 bug 批；对齐 [zcode] media-preview.ts +
// attachmentReadSource.ts 的三层机制形状）：
// ①扩展名白名单预判——「能不能预览」由扩展名单源决定，图片族（直链 <img>）与
//   文本族（按文本读）共用一处，防两侧漂移（[zcode] TEXT_LIKE_ATTACHMENT_EXTENSION
//   注释「避免两侧白名单漂移」同意图；清单同源照抄）；
// ②读回 NUL 探测兜底——白名单说文本、读回内容却是二进制（伪装扩展名）时不硬塞
//   乱码（[zcode] BINARY_SNIFF_BYTES = 8*1024 探测首 8KB 是否含 0 字节同语义）；
// ③判定与 HTTP content-type 解耦——附件内容端点的 mime 表是安全出端口径（非白名单
//   扩展名一律 octet-stream 防 XSS），不承担「能不能预览」职责（[zcode] base64 传输、
//   渲染类型全由判定决定，结构上不存在 content-type 决定生死）。
// 输入框胶囊 / 消息图 / 工具行三个入口都只传路径，判定集中在预览体（preview.tsx）
// 一处生效——「一处管理」就是本文件 + preview.tsx 这一条链。

/** 图片附件扩展名族（消息图判定 / 附件直链 / 上传缩略块同用一处） */
export const IMAGE_PATH_RE = /\.(png|jpe?g|webp|gif)$/i;

/** 文本族扩展名（[zcode] TEXT_LIKE_ATTACHMENT_EXTENSION 同清单；命中 = 按文本读） */
const TEXT_LIKE_PATH_RE =
  /\.(cjs|conf|cpp|cs|css|csv|go|h|hpp|html|ini|java|js|json|jsx|log|md|mjs|py|rs|sh|sql|toml|ts|tsx|txt|xml|yaml|yml)$/i;

/** 读回探测试读长度（[zcode] BINARY_SNIFF_BYTES = 8*1024 同值同语义） */
const BINARY_SNIFF_CHARS = 8 * 1024;

export function isImagePath(path: string): boolean {
  return IMAGE_PATH_RE.test(path);
}

export function isTextLikePath(path: string): boolean {
  return TEXT_LIKE_PATH_RE.test(path);
}

/** NUL 探测兜底：解码后文本首段含 0 字节 = 二进制伪装文本扩展名（按不可预览回落） */
export function looksBinary(text: string): boolean {
  return text.slice(0, BINARY_SNIFF_CHARS).includes("\0");
}

/** 附件 id 抽取：`attachments/<id>/…` 相对前缀或含该段的绝对路径（Windows 反斜杠
 *  兼容——工具行 read 的 file_path 是绝对路径，2026-12-25 读图点击显图批放宽）。
 *  不匹配 = undefined。预览桥与消息画廊同用一处口径。 */
export function attachmentIdOf(path: string): string | undefined {
  const m = /(?:^|[/\\])attachments[/\\]([^/\\]+)[/\\]/.exec(path);
  return m === null ? undefined : (m[1] ?? undefined);
}
