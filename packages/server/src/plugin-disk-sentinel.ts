// 插件盘上哨兵（2026-12-31 轮询修复批）：REST 管理动作走 pluginsChanged 事件即时发帧，
// 但「变化发生的地方」不止 REST 咽喉——用户 / AI 直接往 ~/.henira/plugins/ 丢包、手改
// settings.json（git pull / 文件管理器 / 脚本）服务端不知道。dsh client-hmr 同形兜底：
// 服务端本地 stat 清单读面真正读的文件，变了才发帧——零网络、不读内容、不变时零帧。
// 只在有 SSE 订阅者时跑（组合层按 fanout 订阅边沿启停）。
//
// 为什么是服务端 stat 而不是浏览器轮询：stat 是微秒级本地文件属性比对，旧形状是浏览器
// 每 2s 拉全量清单（16kB×N 窗口）。浏览器侧一律「装载一次 + 信号驱动」。
// 为什么不用 fs.watch：网络挂载盘收不到 inotify 事件（dsh 同注），且 Windows 上
// recursive watch 对目录增删的事件不可靠；2s stat 兜底覆盖一切文件系统。
//
// 采样面 = 清单读面（config-loader scanPlugins）的同判据，不多不少：
// - 点开头目录不算插件（安装暂存 .staging-* / 换装旧包 .trash-*，读面静默跳过）——
//   不记根目录自身 mtime 就是为了这个：根 mtime 会把每次安装必经的暂存增删当成变化，
//   一次安装多发好几帧（消费端幂等，但白拉清单）；
// - 可见目录里有 package.json 的才算一个插件位：出现 = 装、消失 = 卸、元数据变 = 换版本；
// - package.json 顺着链接读（读面 readJsonFile 同样跟链接）——链接进来的插件目录装得上
//   就盯得到；
// - settings.json 抓「手改开关 / 选项」。
// 再深（dist/index.js 等）不盯——内容改写不改版本号不是支持的路径。

import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/** 一次采样：各插件位的 package.json 元数据（按目录名排序——readdir 顺序跨平台不保证
 *  稳定，顺序抖动不得被当成「变了」）+ settings.json，拼成一个可比较的串 */
function sample(pluginRoot: string, settingsPath: string): string {
  const parts: string[] = [];
  const push = (label: string, target: string): void => {
    try {
      const s = statSync(target);
      parts.push(`${label}:${s.mtimeMs}/${s.ctimeMs}/${s.size}`);
    } catch {
      // 没有 / 读不了 = 不在采样面（根不存在是稳定态：出现首个插件包时才算变化）
    }
  };
  try {
    const names = readdirSync(pluginRoot).sort();
    for (const name of names) {
      if (name.startsWith(".")) continue;
      push(name, path.join(pluginRoot, name, "package.json"));
    }
  } catch {
    // 根不存在：无插件位
  }
  push("settings", settingsPath);
  return parts.join("|");
}

export interface PluginDiskSentinel {
  /** 启动（幂等）：记当前签名为基线，开 stat 定时器 */
  start(): void;
  /** 停止（幂等）：清定时器 */
  stop(): void;
  /** 宿主自己刚改了盘（REST 管理动作已发过事件帧）：当场重记基线，哨兵不再把这次改动
   *  当成「外部改盘」重复发帧。Windows 上刚写完的文件 mtime 短窗口内可能未稳定——若下
   *  一 poll 发现只有 mtime 漂了会多发一帧（不漏帧；消费端按 fingerprint 幂等，多一帧
   *  只是多一次 16kB 请求）。多一帧无害、漏一帧有害，所以当场采不延后 */
  acknowledge(): void;
}

export const SENTINEL_INTERVAL_MS = 2000;

/** 哨兵工厂：pluginRoot = 插件根目录；settingsPath = settings.json 全路径；onChange =
 *  签名变化时的回调（组合层接 fanout.pluginsChanged）；intervalMs 缺省 2s（测试注入短周期） */
export function createPluginDiskSentinel(opts: {
  pluginRoot: string;
  settingsPath: string;
  onChange: () => void;
  intervalMs?: number;
}): PluginDiskSentinel {
  const intervalMs = opts.intervalMs ?? SENTINEL_INTERVAL_MS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let baseline = "";
  const poll = (): void => {
    const now = sample(opts.pluginRoot, opts.settingsPath);
    if (now === baseline) return;
    baseline = now;
    opts.onChange();
  };
  return {
    start() {
      if (timer !== undefined) return;
      // 基线在启动那一刻同步定格（不等首次 poll）：否则启动后首个周期内的盘上变化
      // 会被当成基线本身而漏掉——订阅者连上到首 poll 之间正好是「页面刚开、用户开始
      // 动手」的窗口
      baseline = sample(opts.pluginRoot, opts.settingsPath);
      timer = setInterval(poll, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    },
    acknowledge() {
      if (timer === undefined) return; // 没在跑就没有基线可记（start 时会重记）
      baseline = sample(opts.pluginRoot, opts.settingsPath);
    },
  };
}

/** settings.json 全路径（组合层用；settings-store 的同名口径） */
export function settingsJsonPath(globalDir: string): string {
  return path.join(globalDir, "settings.json");
}
