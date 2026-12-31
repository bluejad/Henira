import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createPluginDiskSentinel } from "./plugin-disk-sentinel.js";

// 真文件系统 + 短周期真定时器：哨兵的价值全在「stat 到真变化 / 不误报」——假 timer 测不出
// readdir 顺序抖动、目录 mtime 粒度这类只有真盘上才有的坑。周期注入 50ms、等四周期再断言。
// 不用 10ms：fs.writeFile 是 open→write→close 非原子，10ms 周期能采到「size 已变 mtime 未变」
// 的中间态，一次写入报两帧——那是测试制造的假竞争（生产 2s 周期撞不上；即便撞上消费端
// 250ms 去抖也会合并）
const TICK = 50;
let root: string;
let pluginRoot: string;
let settingsPath: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "henira-sentinel-"));
  pluginRoot = path.join(root, "plugins");
  settingsPath = path.join(root, "config", "settings.json");
  await fs.mkdir(path.join(root, "config"), { recursive: true });
  await fs.writeFile(settingsPath, '{"version":1}', "utf8");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, TICK * 4));

function makeSentinel(changes: string[]): ReturnType<typeof createPluginDiskSentinel> {
  return createPluginDiskSentinel({
    pluginRoot,
    settingsPath,
    onChange: () => changes.push("changed"),
    intervalMs: TICK,
  });
}

async function writePack(id: string, version: string): Promise<void> {
  const dir = path.join(pluginRoot, id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: id, version }), "utf8");
}

it("装 / 卸 / 换版本 / 手改 settings 都触发；不变零帧；停后不发", async () => {
  await fs.mkdir(pluginRoot, { recursive: true });
  const changes: string[] = [];
  const sentinel = makeSentinel(changes);
  sentinel.start();
  await settle();
  expect(changes).toHaveLength(0); // 基线期 + 空闲：零帧

  // 一次「装」= mkdir + writeFile 两次盘上变化，短周期下可能各抓到一次——消费端（宿主 /
  // 设置页）有 250ms 去抖合并，这里锁的是「触发了且有限」不是「恰一帧」
  await writePack("a", "1.0.0");
  await settle();
  expect(changes.length).toBeGreaterThanOrEqual(1);
  expect(changes.length).toBeLessThanOrEqual(2);

  const afterInstall = changes.length;
  await writePack("a", "2.0.0"); // 换版本（同 id 目录内改 package.json，根目录不动）
  await settle();
  expect(changes.length).toBeGreaterThan(afterInstall);

  const afterSwap = changes.length;
  await fs.writeFile(settingsPath, '{"version":1,"plugins":{"a":{"enabled":false}}}', "utf8");
  await settle(); // 手改 settings
  expect(changes.length).toBeGreaterThan(afterSwap);

  const afterSettings = changes.length;
  await fs.rm(path.join(pluginRoot, "a"), { recursive: true, force: true }); // 卸
  await settle();
  expect(changes.length).toBeGreaterThan(afterSettings);

  const afterRemove = changes.length;
  await settle(); // 再空闲：不再发
  expect(changes).toHaveLength(afterRemove);

  sentinel.stop();
  await writePack("b", "1.0.0"); // 停了：盘上变化不触发
  await settle();
  expect(changes).toHaveLength(afterRemove);
  sentinel.stop(); // 幂等
});

it("acknowledge：宿主自己改盘后重记基线，不重复发帧", async () => {
  await fs.mkdir(pluginRoot, { recursive: true });
  await writePack("a", "1.0.0");
  const changes: string[] = [];
  const sentinel = makeSentinel(changes);
  sentinel.start();
  await settle();
  expect(changes).toHaveLength(0);

  await writePack("a", "2.0.0"); // 宿主自己改的（REST 动作）
  sentinel.acknowledge(); // 帧已由事件路发过——当场重记基线
  await settle();
  // 不重复发帧。Windows 上刚写完的文件 mtime 短窗口内可能未稳——若 poll 撞上「mtime
  // 稳定下来」会多一帧（不漏帧，消费端按 fingerprint 幂等）；多一帧无害、漏一帧有害
  expect(changes.length).toBeLessThanOrEqual(1);

  const before = changes.length;
  await fs.writeFile(settingsPath, '{"version":1,"x":1}', "utf8"); // 外部改盘仍要抓
  await settle();
  expect(changes.length).toBeGreaterThan(before);
});

it("acknowledge 后紧跟的外部改盘不会被吞（当场重记基线，不赌时序）", async () => {
  await fs.mkdir(pluginRoot, { recursive: true });
  await writePack("a", "1.0.0");
  const changes: string[] = [];
  const sentinel = makeSentinel(changes);
  sentinel.start();
  await settle();
  sentinel.acknowledge();
  // 不等 poll——acknowledge 后立刻外部改盘：必须抓到（漏帧 = 用户手改了盘页面不动）
  await fs.writeFile(settingsPath, '{"version":1,"y":1}', "utf8");
  await settle();
  expect(changes.length).toBeGreaterThanOrEqual(1);
});

it("启动后首个周期内改盘也抓得到（基线在 start 那一刻同步定格，不等首 poll）", async () => {
  await fs.mkdir(pluginRoot, { recursive: true });
  await writePack("a", "1.0.0");
  const changes: string[] = [];
  const sentinel = makeSentinel(changes);
  sentinel.start();
  // 不等——start 后立刻改（e2e 实锤过的窗口：页面连上 → 用户马上写包，首 poll 还没到）
  await writePack("a", "2.0.0");
  await settle();
  expect(changes.length).toBeGreaterThanOrEqual(1);
});

it("根目录不存在 → 存在算变化；多目录顺序无关不误报；空闲零帧", async () => {
  const changes: string[] = [];
  const sentinel = makeSentinel(changes);
  sentinel.start();
  await settle();
  expect(changes).toHaveLength(0); // 根不存在是稳定态

  await writePack("zeta", "1.0.0"); // 根出现（mkdir + writeFile 可能各抓一次）
  await settle();
  const afterFirst = changes.length;
  expect(afterFirst).toBeGreaterThanOrEqual(1);
  expect(afterFirst).toBeLessThanOrEqual(2);

  await writePack("alpha", "1.0.0"); // 再装一个：目录集合变了必触发
  await settle();
  expect(changes.length).toBeGreaterThan(afterFirst);

  const afterSecond = changes.length;
  await settle(); // 目录序列化顺序抖动不得被当成变化：空闲不再发
  expect(changes).toHaveLength(afterSecond);
});
