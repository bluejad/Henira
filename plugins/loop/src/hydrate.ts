// 读图水合（D-108 §1.2.3 / attachment.md §1.2）：模型面消息里的 imageRef（账本
// tool/result.meta.imageRef 经 derive 透传）在请求装配时读盘重走降尺寸阶梯——原始字节
// 不落账本（P9），水合确定性 = 同输入同输出；冷恢复不改历史前缀（[zcode]
// pathReferenceText 原样恢复同纪律）。水合失败 = 降级纯文本（warn 不阻塞请求——
// 盘上文件丢了不该炸掉整回合，[dsh] 读取时校验同款）。当前模型无图片能力 → 整体跳过
// （历史里的图不发给不支持视觉的模型——换模型场景 fail-closed）。

import path from "node:path";
import type { FsGate, FsService, ModelMessage } from "@henira/protocol";
import type { LoopDeps } from "./turn.js";

export interface HydrateOptions {
  /** 本回合模型是否声明图片输入（ModelConfig.vision）——false = 不水合 */
  supportsImages: boolean;
  signal: AbortSignal;
}

/** 有 imageRef 才借 fs（懒解析——fs 停用 = 历史照常打开，纯文本回落） */
export async function hydrateImages(
  messages: readonly ModelMessage[],
  deps: LoopDeps,
  opts: HydrateOptions,
): Promise<ModelMessage[]> {
  if (opts.supportsImages !== true) return [...messages];
  if (!messages.some((m) => m.role === "tool" && m.imageRef !== undefined)) return [...messages];
  let fs: FsService;
  try {
    fs = deps.ctx.get("fs");
  } catch {
    return [...messages];
  }
  const cwd = deps.config.cwd;
  const sessionDirectory = deps.session.directory;
  const gate = (absolute: string): FsGate => ({
    tool: "read",
    args: { file_path: absolute },
    signal: opts.signal,
    supportsImages: true, // 门控已在上面整体判过——这里是水合不是新读
    requestPermission: (req, o) => deps.approval.requestPermission(req, o),
  });
  return Promise.all(
    messages.map(async (message): Promise<ModelMessage> => {
      if (message.role !== "tool" || message.imageRef === undefined) return message;
      const ref = message.imageRef;
      const absolute =
        ref.base === "cwd"
          ? path.join(cwd, ...ref.path.split("/"))
          : path.join(sessionDirectory, ...ref.path.split("/"));
      try {
        const img = await fs.readImage(absolute, gate(absolute));
        return { ...message, images: [{ mediaType: img.mediaType, data: img.data }] };
      } catch (err) {
        console.warn(`[loop] image hydration failed for "${ref.path}": ${(err as Error).message}`);
        return message;
      }
    }),
  );
}
