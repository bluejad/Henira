// read 图片分支机制（D-108 §1.3，[zcode] read.ts 分支 / [CC] imageResizer 同构）：
// 扩展名 + magic 双探 → 读字节 → 降尺寸阶梯（先降质量后缩边 ≤2000px）→ base64。
// 帽：输入文件 20MB / 软目标原始 3.75MB / base64 硬帽 5MB（[zcode] contracts read.ts:22-25 /
// [CC] apiLimits.ts 同值）。GIF 不重编码（动图重编码 = 静帧化丢信息——超帽直接报
// IMAGE_BUDGET_EXCEEDED，不硬转）。降尺寸确定性：同输入同输出——derive 水合按账本引用
// 重走同一阶梯（attachment.md §1.2.3，ZCode file-part-hydration 同构）。
// 能力门控：gate.supportsImages = false（loop 按 ModelConfig.vision 注入，缺省 false
// fail-closed）→ MODEL_DOES_NOT_SUPPORT_IMAGES（[dsh] read_image 同款错误码）。

import { promises as fsp, type Stats } from "node:fs";
import path from "node:path";
import type { FsGate, FsImageRef, FsImageResult } from "@henira/protocol";
import sharp from "sharp";
import type { ReadState } from "./capabilities.js";
import { type Fence, FsError } from "./fence.js";

export const IMAGE_INPUT_MAX_BYTES = 20_000_000;
export const IMAGE_TARGET_RAW_BYTES = 3_750_000;
export const IMAGE_BASE64_HARD_BYTES = 5_000_000;
export const IMAGE_MAX_SIDE = 2000;

const MEDIA_BY_EXT: Record<string, FsImageResult["mediaType"]> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/** magic 双探（扩展名命中后校验真身——扩展名撒谎按未知处理，调用方回落文本 read） */
const MAGIC: Record<FsImageResult["mediaType"], (head: Buffer) => boolean> = {
  "image/png": (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) =>
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP",
  "image/gif": (b) => b.subarray(0, 3).toString("latin1") === "GIF",
};

export function imageExtensionOf(filePath: string): FsImageResult["mediaType"] | undefined {
  return MEDIA_BY_EXT[path.extname(filePath).toLowerCase()];
}

const base64Length = (rawBytes: number): number => Math.ceil(rawBytes / 3) * 4;

interface Encoded {
  data: Buffer;
  width?: number;
  height?: number;
}

/** 降尺寸阶梯（确定性）：边钳 2000 → 质量档（jpeg/webp 80/60/40；png palette）→
 *  边档 1600/1200/900/640；每档过 base64 硬帽即收。GIF 原样透传（不重编码）。 */
async function compress(buf: Buffer, mediaType: FsImageResult["mediaType"]): Promise<Encoded> {
  if (mediaType === "image/gif") {
    // 动图不重编码（重编码 = 静帧化丢信息）；超 base64 硬帽直接报错不硬转（帽检查
    // 必须在透传之前——2026-12-24 审查实锚：原实现先 return 后检查永不生效）
    if (base64Length(buf.length) > IMAGE_BASE64_HARD_BYTES) {
      throw new FsError(
        "IMAGE_BUDGET_EXCEEDED",
        `gif exceeds the ${IMAGE_BASE64_HARD_BYTES}-byte base64 cap (animated gif is not re-encoded)`,
      );
    }
    return { data: buf };
  }
  const source = sharp(buf, { failOn: "none" });
  const meta = await source.metadata();
  const originalWidth = meta.width;
  const originalHeight = meta.height;
  const needsClamp =
    originalWidth !== undefined &&
    originalHeight !== undefined &&
    Math.max(originalWidth, originalHeight) > IMAGE_MAX_SIDE;

  // 软目标直通（[CC] 同语义）：边 ≤2000 且原始字节 ≤3.75MB 且 base64 ≤硬帽——原样透传
  // 不重编码（有损重编码会磨掉本已合规的图）
  if (
    !needsClamp &&
    buf.length <= IMAGE_TARGET_RAW_BYTES &&
    base64Length(buf.length) <= IMAGE_BASE64_HARD_BYTES
  ) {
    return { data: buf, width: originalWidth, height: originalHeight };
  }

  const sizes = needsClamp
    ? [IMAGE_MAX_SIDE, 1600, 1200, 900, 640]
    : [undefined, 1600, 1200, 900, 640];
  const qualities: Array<number | undefined> =
    mediaType === "image/jpeg" || mediaType === "image/webp" ? [80, 60, 40] : [undefined];

  for (const side of sizes) {
    for (const quality of qualities) {
      let pipeline = sharp(buf, { failOn: "none" });
      if (side !== undefined) {
        pipeline = pipeline.resize({
          width: side,
          height: side,
          fit: "inside",
          withoutEnlargement: true,
        });
      }
      pipeline =
        mediaType === "image/jpeg"
          ? pipeline.jpeg({ quality: quality ?? 80 })
          : mediaType === "image/webp"
            ? pipeline.webp({ quality: quality ?? 80 })
            : pipeline.png({ compressionLevel: 9, palette: true });
      const data = await pipeline.toBuffer({ resolveWithObject: true });
      if (base64Length(data.data.length) <= IMAGE_BASE64_HARD_BYTES) {
        return { data: data.data, width: data.info.width, height: data.info.height };
      }
    }
  }
  // 全档超帽——软目标只是预算提示，硬帽挡死（CC 同语义：resize 失败且超限 → 报错）
  throw new FsError(
    "IMAGE_BUDGET_EXCEEDED",
    `image exceeds the ${IMAGE_BASE64_HARD_BYTES}-byte base64 cap after downsampling`,
  );
}

export interface ImageReaderDeps {
  fence: Fence;
  readState: ReadState;
  /** 账本稳定引用（fork 零改写）：cwd 区内 → {base:"cwd", 相对 cwd}；否则 → {base:"session", 相对会话目录} */
  refFor(absolute: string): FsImageRef;
}

export function createImageReader({ fence, readState, refFor }: ImageReaderDeps) {
  return async function readImage(target: string, gate: FsGate): Promise<FsImageResult> {
    if (gate.supportsImages !== true) {
      throw new FsError(
        "MODEL_DOES_NOT_SUPPORT_IMAGES",
        "the current model does not support image input; switch to a vision-capable model to read images",
      );
    }
    const { absolute, inside } = fence.resolve(target);
    await fence.ensureAccess({
      absolute,
      inside,
      tool: gate.tool,
      callArgs: gate.args ?? { path: target },
      signal: gate.signal,
      requestPermission: gate.requestPermission,
    });
    if (gate.signal?.aborted) throw new FsError("aborted", "read aborted");
    const mediaType = imageExtensionOf(absolute);
    if (mediaType === undefined) {
      throw new FsError(
        "IMAGE_UNSUPPORTED_FORMAT",
        `"${absolute}" is not a readable image format (png / jpeg / webp / gif)`,
      );
    }
    let stat: Stats;
    try {
      stat = await fsp.stat(absolute);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") throw new FsError("not_found", `cannot read "${absolute}": not found`);
      if (code === "EISDIR")
        throw new FsError("is_directory", `cannot read "${absolute}": is a directory`);
      throw new FsError("io_error", `cannot stat "${absolute}": ${String(code ?? err)}`);
    }
    if (!stat.isFile()) {
      throw new FsError("not_regular_file", `"${absolute}" is not a regular file`);
    }
    if (stat.size > IMAGE_INPUT_MAX_BYTES) {
      throw new FsError("IMAGE_TOO_LARGE", `"${absolute}" exceeds ${IMAGE_INPUT_MAX_BYTES} bytes`);
    }
    const buf = await fsp.readFile(absolute);
    if (!MAGIC[mediaType](buf.subarray(0, 12))) {
      throw new FsError(
        "IMAGE_UNSUPPORTED_FORMAT",
        `"${absolute}" has extension ${mediaType} but its content is not that format`,
      );
    }
    const encoded = await compress(buf, mediaType);
    // 读态刷新同 read（read-before-mutate 守卫一致：图也是文件，读后方许可 write/edit）
    readState.record(absolute, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, partial: false });
    return {
      mediaType,
      data: encoded.data.toString("base64"),
      bytes: encoded.data.length,
      ...(encoded.width !== undefined ? { width: encoded.width } : {}),
      ...(encoded.height !== undefined ? { height: encoded.height } : {}),
      originalBytes: stat.size,
      ref: refFor(absolute),
    };
  };
}
