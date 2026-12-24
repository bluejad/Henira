// attachments 服务单测（D-108 批 1）：admit / confirm / discard / resolve 全矩阵。
// 已发送判据 = 账本扫描（假 events 注入——生产是 session.events()）；限额值照
// protocol ATTACHMENT_LIMITS 常量（四帽 D-108 处置：图片无独立入口帽）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ATTACHMENT_LIMITS,
  AttachmentError,
  type SessionAttachment,
  type SessionEvent,
} from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAttachmentsService } from "./index.js";

let dir: string;
let events: SessionEvent[];

const svc = (): ReturnType<typeof createAttachmentsService> =>
  createAttachmentsService({ directory: dir, events: () => events });
const bytes = (n: number, fill = 1): Uint8Array => new Uint8Array(n).fill(fill);
const userMessageEvent = (refs: { path: string }[]): SessionEvent =>
  ({ type: "user/message", data: { attachments: refs } }) as unknown as SessionEvent;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "henira-attachments-"));
  events = [];
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("admit（attachments/ 唯一写者）", () => {
  it("file：字节落盘 + sha256 全 hex + 引用路径形状", async () => {
    const data = bytes(11, 7);
    const a = await svc().admit({ kind: "file", name: "报告.xlsx", data });
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.name).toBe("报告.xlsx");
    expect(a.bytes).toBe(11);
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(a.path).toBe(`attachments/${a.id}/报告.xlsx`);
    const stored = await fs.readFile(path.join(dir, "attachments", a.id, "报告.xlsx"));
    expect(Array.from(stored)).toEqual(Array.from(data));
  });

  it("folder：树落盘 + files 计数 + 总字节；digest 无", async () => {
    const a = await svc().admit({
      kind: "folder",
      name: "src",
      entries: [
        { relPath: "a.ts", data: bytes(3) },
        { relPath: "sub/b.md", data: bytes(4) },
      ],
    });
    expect(a.files).toBe(2);
    expect(a.bytes).toBe(7);
    expect(a.digest).toBeUndefined();
    expect(a.path).toBe(`attachments/${a.id}/src`);
    await expect(
      fs.access(path.join(dir, "attachments", a.id, "src", "sub", "b.md")),
    ).resolves.toBeUndefined();
  });

  it("超单文件帽 / 文件夹超个数 / 文件夹超总量 → 类型化错误（D-108：图片同帽无特例）", async () => {
    const s = svc();
    await expect(
      s.admit({ kind: "file", name: "big.png", data: bytes(ATTACHMENT_LIMITS.fileBytes + 1) }),
    ).rejects.toMatchObject({ code: "ATTACHMENT_TOO_LARGE" });
    await expect(
      s.admit({
        kind: "folder",
        name: "many",
        entries: Array.from({ length: ATTACHMENT_LIMITS.count + 1 }, (_, i) => ({
          relPath: `f${i}`,
          data: bytes(1),
        })),
      }),
    ).rejects.toMatchObject({ code: "ATTACHMENT_TOO_MANY" });
    const chunk = 17_000_000; // 每个低于单文件帽（20MB），三个合计 51MB 超总量帽（50MB）
    await expect(
      s.admit({
        kind: "folder",
        name: "fat",
        entries: [
          { relPath: "a.bin", data: bytes(chunk) },
          { relPath: "b.bin", data: bytes(chunk) },
          { relPath: "c.bin", data: bytes(chunk) },
        ],
      }),
    ).rejects.toMatchObject({ code: "ATTACHMENT_TOTAL_EXCEEDED" });
  });

  it("名字 / 相对路径安全闸：分隔符、点段、Windows 保留字符、重复项、空清单 → 拒", async () => {
    const s = svc();
    const invalid = { code: "ATTACHMENT_INVALID_INPUT" };
    await expect(s.admit({ kind: "file", name: "a/b", data: bytes(1) })).rejects.toMatchObject(
      invalid,
    );
    await expect(s.admit({ kind: "file", name: "..", data: bytes(1) })).rejects.toMatchObject(
      invalid,
    );
    await expect(s.admit({ kind: "file", name: "a\\b", data: bytes(1) })).rejects.toMatchObject(
      invalid,
    );
    await expect(s.admit({ kind: "file", name: "con", data: bytes(1) })).rejects.toMatchObject(
      invalid,
    ); // Windows 保留设备名
    await expect(
      s.admit({ kind: "folder", name: "ok", entries: [{ relPath: "../esc.ts", data: bytes(1) }] }),
    ).rejects.toMatchObject(invalid);
    await expect(
      s.admit({ kind: "folder", name: "ok", entries: [{ relPath: "C:/x.ts", data: bytes(1) }] }),
    ).rejects.toMatchObject(invalid);
    await expect(
      s.admit({
        kind: "folder",
        name: "ok",
        entries: [
          { relPath: "a.ts", data: bytes(1) },
          { relPath: "a.ts", data: bytes(1) },
        ],
      }),
    ).rejects.toMatchObject(invalid);
    await expect(s.admit({ kind: "folder", name: "empty", entries: [] })).rejects.toMatchObject(
      invalid,
    );
  });
});

describe("confirm（发送前核验：bytes/digest 以盘上重算）", () => {
  it("重算 bytes/digest（客户端回显不作数）；回显 name/mime 透传", async () => {
    const a = await svc().admit({ kind: "file", name: "pic.png", data: bytes(9, 3) });
    const [ref] = await svc().confirm([{ path: a.path, name: "回显名.png", mime: "image/png" }]);
    expect(ref.path).toBe(a.path);
    expect(ref.name).toBe("回显名.png");
    expect(ref.mime).toBe("image/png");
    expect(ref.bytes).toBe(9);
    expect(ref.digest).toBe(a.digest);
  });

  it("folder 引用盘上递归计数；缺失 → MISSING；同引用去重", async () => {
    const a = await svc().admit({
      kind: "folder",
      name: "src",
      entries: [
        { relPath: "a.ts", data: bytes(2) },
        { relPath: "s/b.ts", data: bytes(2) },
      ],
    });
    const [ref] = await svc().confirm([{ path: a.path }]);
    expect(ref.files).toBe(2);
    await expect(
      svc().confirm([{ path: "attachments/00000000-0000-4000-8000-000000000000/x.txt" }]),
    ).rejects.toMatchObject({ code: "ATTACHMENT_MISSING" });
    const two = await svc().confirm([{ path: a.path }, { path: a.path }]);
    expect(two).toHaveLength(1);
  });

  it("路径形状闸：绝对路径 / 反斜杠 / 点段 / 非 attachments 前缀 → 拒；聚合个数帽按展开计", async () => {
    const s = svc();
    await expect(s.confirm([{ path: "C:/win/path" }])).rejects.toBeInstanceOf(AttachmentError);
    await expect(s.confirm([{ path: "attachments/x/../y" }])).rejects.toMatchObject({
      code: "ATTACHMENT_INVALID_INPUT",
    });
    await expect(s.confirm([{ path: "attachments\\x\\y" }])).rejects.toBeInstanceOf(
      AttachmentError,
    );
    await expect(s.confirm([{ path: "elsewhere/x" }])).rejects.toBeInstanceOf(AttachmentError);
    // 个数帽按展开计：100 文件文件夹（admit 上限内）+ 1 个文件单元 = 101 → 拒
    const folder = await s.admit({
      kind: "folder",
      name: "many",
      entries: Array.from({ length: ATTACHMENT_LIMITS.count }, (_, i) => ({
        relPath: `f${i}.txt`,
        data: bytes(1),
      })),
    });
    const file = await s.admit({ kind: "file", name: "one.txt", data: bytes(1) });
    await expect(s.confirm([{ path: folder.path }, { path: file.path }])).rejects.toMatchObject({
      code: "ATTACHMENT_TOO_MANY",
    });
  });
});

describe("discard（删除对称：账本即已发送事实源）", () => {
  it("草稿删：盘上单元整个消失且幂等；已发送 → ATTACHMENT_SENT 且文件原样", async () => {
    const s = svc();
    const a = await s.admit({ kind: "file", name: "x.bin", data: bytes(4) });
    await expect(s.discard(a.id)).resolves.toBe(true);
    await expect(fs.access(path.join(dir, "attachments", a.id))).rejects.toThrow();
    await expect(s.discard(a.id)).resolves.toBe(true); // 幂等（force rm）
    const b = await s.admit({ kind: "file", name: "y.bin", data: bytes(4) });
    events.push(userMessageEvent([{ path: b.path }]));
    await expect(s.discard(b.id)).rejects.toMatchObject({ code: "ATTACHMENT_SENT" });
    await expect(fs.access(path.join(dir, "attachments", b.id, "y.bin"))).resolves.toBeUndefined();
  });
});

describe("resolve（内容取回寻址）", () => {
  it("file / folder / 缺失 / 坏 id / root", async () => {
    const s = svc();
    const f = await s.admit({ kind: "file", name: "a.txt", data: bytes(6) });
    expect(await s.resolve(f.id)).toMatchObject({ kind: "file", name: "a.txt", bytes: 6 });
    const d = await s.admit({
      kind: "folder",
      name: "src",
      entries: [{ relPath: "x.ts", data: bytes(1) }],
    });
    expect(await s.resolve(d.id)).toMatchObject({ kind: "folder", name: "src" });
    await expect(s.resolve("nope-nope")).resolves.toBeUndefined();
    await expect(s.resolve("../escape")).resolves.toBeUndefined();
    expect(s.root()).toBe(path.join(dir, "attachments"));
  });
});

describe("引用形状（session.md §2.2 纪律）", () => {
  it("confirm 产物 path 恒 attachments/ 前缀相对路径（fork 零改写前提）", async () => {
    const a = await svc().admit({ kind: "file", name: "z.md", data: bytes(2) });
    const [ref]: SessionAttachment[] = await svc().confirm([{ path: a.path }]);
    expect(ref.path.startsWith("attachments/")).toBe(true);
    expect(ref.path.includes(dir)).toBe(false); // 绝对路径禁止
  });
});
