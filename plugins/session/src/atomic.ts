// 原子写（session.md §5）：tmp + rename 只用于 meta.json / projects.json 这类整体重写的
// 小文件——对只追加日志用 rename 等于整文件重写，语义错误（日志走 append+fsync）。
// rename 跨盘失败：临时文件与目标同目录生成，永不跨卷。

import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";

export async function atomicWriteFile(filePath: string, data: string | Uint8Array): Promise<void> {
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    const handle = await fs.open(tmpPath, "wx"); // O_EXCL：临时名撞车即换名重试的场合由上层处理
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {}); // 不让清理噪声盖过原始错误
    throw err;
  }
}

/** rename 重试（session.md §5，2026-12-15 修复批）：修理路重写账本后的换名在 Windows 上
 *  会被并发读者（ledgerEvents 快照/翻页）短暂握持报 EPERM——按退避序列重试，穷尽后清
 *  tmp 并抛最后的错误。旧实现固定 5×50ms（总窗 250ms）在慢盘/重 IO 下会误报修理失败。
 *  delaysMs / sleep / rename 可注入（单测不需要真时钟）。 */
export async function renameWithRetry(
  from: string,
  to: string,
  opts: {
    delaysMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
    rename?: (from: string, to: string) => Promise<void>;
  } = {},
): Promise<void> {
  const delaysMs = opts.delaysMs ?? [50, 100, 200, 400, 800, 1600];
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const rename = opts.rename ?? ((f: string, t: string) => fs.rename(f, t));
  let lastError: unknown;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(from, to);
        return;
      } catch (err) {
        lastError = err;
        if (attempt >= delaysMs.length) throw err;
        await sleep(delaysMs[attempt]);
      }
    }
  } catch (err) {
    await fs.rm(from, { force: true }).catch(() => {}); // 不让清理噪声盖过原始错误
    throw err;
  }
}
