// readImage 单测（D-108 §1.3 批 2）：门控 / 双探 / 软目标直通 / 降尺寸阶梯 / 错误分型 /
// 读态刷新。fixture 用 sharp 现造小图（与产品同一依赖，零二进制 fixture）。

import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FsGate } from "@henira/protocol";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadState } from "./capabilities.js";
import { createFence } from "./fence.js";
import {
  createImageReader,
  IMAGE_BASE64_HARD_BYTES,
  IMAGE_INPUT_MAX_BYTES,
  IMAGE_MAX_SIDE,
  IMAGE_TARGET_RAW_BYTES,
  imageExtensionOf,
} from "./image.js";

let dir: string;

const png = (width = 8, height = 8): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: { r: 10, g: 20, b: 30 } } })
    .png()
    .toBuffer();

const jpeg = (width = 8, height = 8): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: { r: 10, g: 20, b: 30 } } })
    .jpeg()
    .toBuffer();

const gate = (overrides?: Partial<FsGate>): FsGate => {
  const requestPermission = vi.fn(async () => ({ decision: "allowed-once" as never }));
  return {
    tool: "read",
    args: { file_path: "x.png" },
    supportsImages: true,
    ...overrides,
    requestPermission: requestPermission as FsGate["requestPermission"],
  };
};

const reader = (opts?: { cwd?: string; supportsImages?: boolean }) => {
  const cwd = opts?.cwd ?? dir;
  return createImageReader({
    fence: createFence(cwd),
    readState: new ReadState(),
    refFor: (absolute) => ({
      base: "cwd",
      path: path.relative(cwd, absolute).split(path.sep).join("/"),
    }),
  });
};

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  vi.restoreAllMocks();
});

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(tmpdir(), "henira-fs-image-"));
  await fsp.mkdir(path.join(dir, "sub"), { recursive: true });
});

describe("readImage（D-108 批 2）", () => {
  it("能力门控：supportsImages 缺省 false = fail-closed → MODEL_DOES_NOT_SUPPORT_IMAGES", async () => {
    await fsp.writeFile(path.join(dir, "a.png"), await png());
    await expect(reader()("a.png", gate({ supportsImages: undefined }))).rejects.toMatchObject({
      code: "MODEL_DOES_NOT_SUPPORT_IMAGES",
    });
  });

  it("扩展名预检：非图格式 → IMAGE_UNSUPPORTED_FORMAT（fs-tools 据此回落文本 read）", () => {
    expect(imageExtensionOf("a.txt")).toBeUndefined();
    expect(imageExtensionOf("a.PNG")).toBe("image/png");
    expect(imageExtensionOf("a.jpeg")).toBe("image/jpeg");
  });

  it("magic 双探：png 字节存成 .jpg → IMAGE_UNSUPPORTED_FORMAT（扩展名撒谎不硬猜）", async () => {
    await fsp.writeFile(path.join(dir, "fake.jpg"), await png());
    await expect(reader()("fake.jpg", gate())).rejects.toMatchObject({
      code: "IMAGE_UNSUPPORTED_FORMAT",
    });
  });

  it("软目标直通：小图原样透传（bytes = 原始字节，不重编码）；ref 相对 cwd", async () => {
    const buf = await png();
    await fsp.writeFile(path.join(dir, "small.png"), buf);
    const r = await reader()("small.png", gate());
    expect(r.mediaType).toBe("image/png");
    expect(r.bytes).toBe(buf.length);
    expect(r.data).toBe(buf.toString("base64"));
    expect(r.ref).toEqual({ base: "cwd", path: "small.png" });
    expect(r.originalBytes).toBe(buf.length);
  });

  it("降尺寸阶梯：超 2000 边的图被钳到 ≤IMAGE_MAX_SIDE；尺寸随结果返回", async () => {
    const big = await png(2200, 100);
    await fsp.writeFile(path.join(dir, "big.png"), big);
    const r = await reader()("big.png", gate());
    expect(r.width).toBeLessThanOrEqual(IMAGE_MAX_SIDE);
    expect(r.height).toBeLessThanOrEqual(IMAGE_MAX_SIDE);
    expect(r.bytes).toBeLessThan(big.length); // palette 化通常也变小
  }, 30_000);

  it("缺失 / 目录 / io 分型", async () => {
    await expect(reader()("nope.png", gate())).rejects.toMatchObject({ code: "not_found" });
    // 带图扩展名的目录 → not_regular_file；无扩展名目录 → 扩展名预检先拒（fs-tools 回落文本）
    await fsp.mkdir(path.join(dir, "weird.png"));
    await expect(reader()("weird.png", gate())).rejects.toMatchObject({ code: "not_regular_file" });
    await expect(reader()("sub", gate())).rejects.toMatchObject({
      code: "IMAGE_UNSUPPORTED_FORMAT",
    });
  });

  it("读态刷新同 read（read-before-mutate 守卫一致）", async () => {
    const readState = new ReadState();
    const buf = await jpeg();
    await fsp.writeFile(path.join(dir, "p.jpg"), buf);
    const r = createImageReader({
      fence: createFence(dir),
      readState,
      refFor: (a) => ({ base: "cwd", path: a }),
    });
    await r("p.jpg", gate());
    expect(readState.size).toBe(1);
  });

  it("帽常量对齐参照家（20MB 输入 / 3.75MB 目标 / 5MB base64 硬帽 / 2000 边）", () => {
    expect(IMAGE_INPUT_MAX_BYTES).toBe(20_000_000);
    expect(IMAGE_TARGET_RAW_BYTES).toBe(3_750_000);
    expect(IMAGE_BASE64_HARD_BYTES).toBe(5_000_000);
    expect(IMAGE_MAX_SIDE).toBe(2000);
  });

  it("GIF 帽：动图不重编码——超 base64 硬帽 → IMAGE_BUDGET_EXCEEDED（帽检查在透传前，审查批实锚）；帽内原样透传", async () => {
    // compress 的 gif 分支不进 sharp——合成字节即可（magic 只探前 3 字节 "GIF"）
    const bigGif = Buffer.concat([
      Buffer.from("GIF89a"),
      Buffer.alloc(IMAGE_BASE64_HARD_BYTES), // raw 5MB → base64 ~6.7MB，超帽
    ]);
    await fsp.writeFile(path.join(dir, "big.gif"), bigGif);
    await expect(reader()("big.gif", gate())).rejects.toMatchObject({
      code: "IMAGE_BUDGET_EXCEEDED",
    });
    const smallGif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(1024)]);
    await fsp.writeFile(path.join(dir, "small.gif"), smallGif);
    const r = await reader()("small.gif", gate());
    expect(r.mediaType).toBe("image/gif");
    expect(r.bytes).toBe(smallGif.length);
    expect(r.data).toBe(smallGif.toString("base64"));
  });
});
