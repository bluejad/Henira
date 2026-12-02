// 插件数据区（plugins-data/<id>/，D-029）：占用统计与显式删除的唯一实现——
// server 管理面端点与 SDK 嵌入式 runtime 共用，别两处各写一份遍历。
import { type Dirent, promises as fs } from "node:fs";
import path from "node:path";

/** 管理面展示上限：再大也只数到这里（truncated = 数字是下界） */
export const PLUGIN_DATA_MAX_ENTRIES = 2000;

/** 插件 id 单段规则（与 plugins/<id>/ 目录同名；首字符 alnum，天然拒绝 . / ..） */
const SAFE_PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface PluginDataUsage {
  exists: boolean;
  files: number;
  bytes: number;
  /** 条目超过扫描上限（数字是下界） */
  truncated?: boolean;
}

/** plugins-data/<id> 的绝对路径；id 非法 = undefined（拒绝穿越的单一闸） */
export function pluginDataDir(dataRoot: string, id: string): string | undefined {
  if (!SAFE_PLUGIN_ID.test(id)) return undefined;
  const base = path.resolve(dataRoot, "plugins-data");
  const dir = path.resolve(base, id);
  // id 已是单段；resolved 复核防未来规则松动（与 workspace file 读取同一纪律）
  return dir === base || !dir.startsWith(base + path.sep) ? undefined : dir;
}

/** 数据区占用：不跟 symlink（lstat 计数，目录链接不递归）；超上限截断。 */
export async function pluginDataUsage(dataRoot: string, id: string): Promise<PluginDataUsage> {
  const empty: PluginDataUsage = { exists: false, files: 0, bytes: 0 };
  const dir = pluginDataDir(dataRoot, id);
  if (dir === undefined) return empty;
  let top: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    top = await fs.lstat(dir);
  } catch (error) {
    if (isEnoent(error)) return empty;
    throw error;
  }
  if (!top.isDirectory()) return { exists: true, files: 1, bytes: top.size };
  const usage: PluginDataUsage = { exists: true, files: 0, bytes: 0 };
  const stack = [dir];
  let entries = 0;
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    let children: Dirent[];
    try {
      children = await fs.readdir(current, { withFileTypes: true });
    } catch (error) {
      if (isEnoent(error)) continue; // 扫描竞态：目录已经被删
      throw error;
    }
    for (const child of children) {
      entries += 1;
      if (entries > PLUGIN_DATA_MAX_ENTRIES) {
        usage.truncated = true;
        break;
      }
      const full = path.join(current, child.name);
      if (child.isDirectory()) {
        stack.push(full);
        continue;
      }
      usage.files += 1;
      try {
        usage.bytes += (await fs.lstat(full)).size;
      } catch {
        // 扫描竞态：文件已消失就不计
      }
    }
    if (usage.truncated === true) break;
  }
  return usage;
}

/** 显式删除数据区（D-029：卸载默认保留，只有用户单独点删除才清）。 */
export async function removePluginData(dataRoot: string, id: string): Promise<"ok" | "missing"> {
  const dir = pluginDataDir(dataRoot, id);
  if (dir === undefined) return "missing";
  try {
    await fs.lstat(dir);
  } catch (error) {
    if (isEnoent(error)) return "missing";
    throw error;
  }
  await fs.rm(dir, { recursive: true, force: false });
  return "ok";
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}
