import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { atomicWriteFile, renameWithRetry } from "./index.js";

// tmp+rename 原子写（session.md §5：只用于整体重写的小文件；日志永远 append+fsync）。

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-atomic-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("atomicWriteFile", () => {
  it("写入即完整内容，不留 .tmp 残留", async () => {
    const target = path.join(root, "meta.json");
    await atomicWriteFile(target, '{"version":1}');
    await expect(fs.readFile(target, "utf8")).resolves.toBe('{"version":1}');
    const leftovers = (await fs.readdir(root)).filter((name) => name.includes(".tmp"));
    expect(leftovers).toEqual([]);
  });

  it("整体重写：新内容原子替换旧内容，同目录临时文件（不跨卷）", async () => {
    const target = path.join(root, "meta.json");
    await atomicWriteFile(target, "old");
    await atomicWriteFile(target, "new");
    await expect(fs.readFile(target, "utf8")).resolves.toBe("new");
    const direct = (await fs.readdir(root)).filter((name) => name === "meta.json");
    expect(direct).toHaveLength(1); // 没有副本文件
  });
});

describe("renameWithRetry（session.md §5：修理换名的 Windows EPERM 退避，清单 #3）", () => {
  it("rename 被握持报错后按退避序列重试，成功即返回", async () => {
    const target = path.join(root, "ledger.jsonl");
    const from = path.join(root, "ledger.jsonl.repair-tmp");
    await fs.writeFile(from, "x");
    let attempts = 0;
    const sleeps: number[] = [];
    await renameWithRetry(from, target, {
      delaysMs: [50, 100, 200],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      rename: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        }
        await fs.rename(from, target);
      },
    });
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([50, 100]); // 每次失败后按序退避，成功后不再等
    await expect(fs.readFile(target, "utf8")).resolves.toBe("x");
  });

  it("退避穷尽仍失败 → 清 tmp、抛最后的错误", async () => {
    const target = path.join(root, "ledger.jsonl");
    const from = path.join(root, "ledger.jsonl.repair-tmp");
    await fs.writeFile(from, "x");
    const sleeps: number[] = [];
    await expect(
      renameWithRetry(from, target, {
        delaysMs: [10, 20],
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        rename: async () => {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        },
      }),
    ).rejects.toThrow("EPERM");
    expect(sleeps).toEqual([10, 20]);
    const leftovers = (await fs.readdir(root)).filter((name) => name.includes("repair-tmp"));
    expect(leftovers).toEqual([]); // tmp 不残留
  });
});
