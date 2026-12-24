// 读图水合单测（D-108 批 2）：imageRef → 读盘水合 images；门控跳过 / fs 缺席跳过 /
// 读盘失败降级纯文本（warn 不阻塞）。LoopDeps 全形只用到五字段——桩按需收窄注入。
// 路径断言用 path.join 拼（win32 分隔符不硬编码 POSIX 形状）。

import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { LoopDeps } from "./turn.js";
import { hydrateImages } from "./hydrate.js";

const toolMsg = (ref: {
  base: "cwd" | "session";
  path: string;
  mediaType: string;
  bytes: number;
}) => ({
  role: "tool" as const,
  callId: "c1",
  name: "read",
  content: "Read image",
  isError: false,
  imageRef: ref,
});

/** LoopDeps 桩：ctx.get("fs") 按用例给 fake / 抛 MissingSlot */
function deps(opts?: {
  fs?: { readImage: (p: string, g: unknown) => Promise<unknown> };
  fsMissing?: boolean;
}): LoopDeps {
  return {
    ctx: {
      get: (slot: string) => {
        if (slot === "fs") {
          if (opts?.fsMissing === true) throw new Error(`requires slot "fs"`);
          if (opts?.fs === undefined) throw new Error("no fake fs provided");
          return opts.fs;
        }
        throw new Error(`unexpected slot: ${slot}`);
      },
    } as unknown as LoopDeps["ctx"],
    session: { directory: "/sess" },
    config: { cwd: "/ws" },
    approval: { requestPermission: vi.fn(async () => ({ decision: "allowed-once" })) },
  } as unknown as LoopDeps;
}

describe("hydrateImages（D-108 §1.2.3）", () => {
  const ref = {
    base: "session" as const,
    path: "attachments/u1/pic.png",
    mediaType: "image/png",
    bytes: 99,
  };

  it("imageRef → readImage（session 根绝对路径）→ images 水合；无 imageRef 消息原样", async () => {
    const readImage = vi.fn(async () => ({
      mediaType: "image/png",
      data: "QUJD",
      bytes: 3,
      originalBytes: 3,
      ref,
    }));
    const out = await hydrateImages(
      [{ role: "user", content: "hi" }, toolMsg(ref)],
      deps({ fs: { readImage } }),
      { supportsImages: true, signal: new AbortController().signal },
    );
    expect(out[0]).toEqual({ role: "user", content: "hi" });
    const tool = out[1];
    if (tool.role !== "tool") throw new Error("unreachable");
    expect(tool.images).toEqual([{ mediaType: "image/png", data: "QUJD" }]);
    expect(readImage).toHaveBeenCalledWith(
      path.join("/sess", "attachments", "u1", "pic.png"),
      expect.objectContaining({ tool: "read", supportsImages: true }),
    );
  });

  it("cwd 根 → 相对 cwd 解析", async () => {
    const readImage = vi.fn(async () => ({
      mediaType: "image/jpeg",
      data: "QQ",
      bytes: 1,
      originalBytes: 1,
      ref: { base: "cwd" as const, path: "a.jpg" },
    }));
    const out = await hydrateImages(
      [toolMsg({ base: "cwd", path: "shots/a.jpg", mediaType: "image/jpeg", bytes: 1 })],
      deps({ fs: { readImage } }),
      { supportsImages: true, signal: new AbortController().signal },
    );
    expect(readImage).toHaveBeenCalledWith(path.join("/ws", "shots", "a.jpg"), expect.anything());
    const tool = out[0];
    if (tool.role !== "tool") throw new Error("unreachable");
    expect(tool.images).toEqual([{ mediaType: "image/jpeg", data: "QQ" }]);
  });

  it("无 vision 模型 → 整体跳过（历史图不发给不支持视觉的模型）", async () => {
    const out = await hydrateImages([toolMsg(ref)], deps({ fsMissing: true }), {
      supportsImages: false,
      signal: new AbortController().signal,
    });
    const tool = out[0];
    if (tool.role !== "tool") throw new Error("unreachable");
    expect(tool.images).toBeUndefined();
  });

  it("fs 停用 → 纯文本回落（历史照常打开）", async () => {
    const out = await hydrateImages([toolMsg(ref)], deps({ fsMissing: true }), {
      supportsImages: true,
      signal: new AbortController().signal,
    });
    const tool = out[0];
    if (tool.role !== "tool") throw new Error("unreachable");
    expect(tool.images).toBeUndefined();
    expect(tool.content).toBe("Read image");
  });

  it("读盘失败 → 降级纯文本（warn 不阻塞）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await hydrateImages(
      [toolMsg(ref)],
      deps({
        fs: {
          readImage: async () => {
            throw new Error("gone");
          },
        },
      }),
      { supportsImages: true, signal: new AbortController().signal },
    );
    const tool = out[0];
    if (tool.role !== "tool") throw new Error("unreachable");
    expect(tool.images).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("image hydration failed"));
    warn.mockRestore();
  });

  it("无 imageRef 的消息集零开销直通（不借 fs）", async () => {
    const out = await hydrateImages([{ role: "user", content: "hi" }], deps({ fsMissing: true }), {
      supportsImages: true,
      signal: new AbortController().signal,
    });
    expect(out).toEqual([{ role: "user", content: "hi" }]);
  });
});
