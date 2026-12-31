// server 装配入口：bind（默认 127.0.0.1 随机端口——回环三件套之 ①②）→ state/server.json
// 握手文件（hosts.md §3 进程级共享；data-directory §2 state/ 住处）→ stop 收尾（关 server、
// 销毁会话、清握手文件；SSE 长连接用 closeAllConnections 硬断——客户端重连走发现协议）。

import { existsSync, promises as fs } from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Dictionary, type PluginEntry } from "@henira/config-loader";
import type { ServiceDefinition } from "@henira/kernel";
import { DirRegistry } from "@henira/plugin-session";
import type { LlmService } from "@henira/protocol";
import { serve } from "@hono/node-server";
import { createApp, type ModelDictionary } from "./app.js";
import { Fanout } from "./fanout.js";
import { createPluginDiskSentinel, settingsJsonPath } from "./plugin-disk-sentinel.js";
import { SessionRegistry, serverVersion } from "./session-registry.js";

export interface ServerOptions {
  /** 运行数据目录（默认 ~/.henira） */
  dataDir?: string;
  /** 全局配置目录（默认 ~/.henira/config） */
  globalDir?: string;
  /** 监听地址（默认 127.0.0.1——回环三件套之 ①；对公网开放 = 显式配置） */
  host?: string;
  /** 端口（默认 0 = 随机——三件套之 ②） */
  port?: number;
  /** 访问令牌（默认读 HENIRA_SERVER_TOKEN；未设置 = 无 token 校验） */
  token?: string;
  /** llm 槽位替换（测试 / demo 注入；默认官方 llmPlugin） */
  llm?: ServiceDefinition<LlmService>;
  /** settings.json 未写 model 时的缺省模型（--mock demo 用 "mock/mock"） */
  defaultModel?: string;
  /** 基础插件清单（henira.config.ts 的 plugins；非空 = 听它的，空/缺省 = 出厂清单 §5 装配三步①） */
  plugins?: readonly PluginEntry[];
  /** web 静态产物目录（缺省自动定位 packages/web/dist-web；找不到 = 纯 API） */
  webDist?: string;
  /** 模型字典注入（测试桩；缺省现场构造 config-loader Dictionary） */
  dictionary?: ModelDictionary;
}

export interface HeniraServer {
  url: string;
  port: number;
  token?: string;
  /** 会话注册表（宿主组合面：注册工具、投递 prompt 等经它进各会话） */
  registry: SessionRegistry;
  stop(): Promise<void>;
}

export async function createServer(opts: ServerOptions = {}): Promise<HeniraServer> {
  const dataDir = opts.dataDir ?? process.env.HENIRA_HOME ?? path.join(os.homedir(), ".henira");
  const globalDir = opts.globalDir ?? process.env.HENIRA_CONFIG_DIR ?? path.join(dataDir, "config");
  const host = opts.host ?? "127.0.0.1"; // 三件套 ①
  const port = opts.port ?? 0; // 三件套 ②
  const token = opts.token ?? process.env.HENIRA_SERVER_TOKEN;
  const version = serverVersion();
  const startedAt = Date.now();

  // 插件盘上哨兵：REST 动作走事件即时发帧；直接改盘（丢包 / 手改 settings.json）靠本地
  // stat 兜底。只在有 SSE 订阅者时跑——无人看时不碰文件系统（fanout 订阅边沿启停）。
  // 宿主自己改盘（registry 各管理动作 → pluginsChanged）时哨兵重记基线：否则 2s 后 stat 到
  // settings.json / 插件目录变了会再发一帧，消费者白拉一次清单（哨兵自己触发的那次
  // 已在 poll 里记过基线，acknowledge 幂等）
  const fanout = new Fanout(version, {
    onFirstSubscriber: () => diskSentinel.start(),
    onLastSubscriber: () => diskSentinel.stop(),
    onPluginsChanged: () => diskSentinel.acknowledge(),
  });
  const diskSentinel = createPluginDiskSentinel({
    pluginRoot: path.join(dataDir, "plugins"),
    settingsPath: settingsJsonPath(globalDir),
    onChange: () => fanout.pluginsChanged(),
  });
  const registry = new SessionRegistry({
    dataDir,
    globalDir,
    llm: opts.llm,
    plugins: opts.plugins,
    defaultModel: opts.defaultModel,
    fanout: fanout,
  });
  const dirs = new DirRegistry({ dataDir });
  const app = createApp({
    registry,
    dirs,
    fanout: fanout,
    dataDir,
    globalDir,
    pluginRoot: path.join(dataDir, "plugins"),
    version,
    startedAt,
    token,
    webDist: opts.webDist ?? locateWebDist(),
    dictionary: opts.dictionary ?? new Dictionary(globalDir, fetch),
  });

  // 启动账本修理（R175 重启收口）：监听前无请求无并发；此后快照重建/翻页/装配读到的
  // 都是自洽账本——幽灵审批卡与死回合计时从结构上不可能再从账本重放出来
  await registry.repairLedgers();

  const server = serve({ fetch: app.fetch, hostname: host, port });
  await new Promise<void>((resolve) => {
    server.once("listening", resolve);
  });
  // 地址稳定读（2026-12-15 修复批顺带）：全仓并行负载下观察到一次 listening 后 address()
  // 仍读出前导态（port 0）——url 带 :0 时客户端首个 fetch 直接 undici「bad port」。重读至
  // 真实端口 > 0（正常路径首次即中，零额外等待）；窗口 1s→5s（2026-12-26 活体日 gate
  // 并行负载下一次连栽 5 例——重负载下前导态能拖过 1s）
  let actualPort = 0;
  for (let attempt = 0; attempt < 250; attempt++) {
    const address = server.address();
    actualPort = typeof address === "object" && address !== null ? address.port : 0;
    if (actualPort > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const url = `http://${host}:${actualPort}`;

  // 握手文件（一切客户端发现：port/pid/version/token/urls——本地回环发现协议）
  const stateDir = path.join(dataDir, "state");
  await fs.mkdir(stateDir, { recursive: true });
  const handshake = path.join(stateDir, "server.json");
  const handshakeBody = `${JSON.stringify(
    {
      port: actualPort,
      pid: process.pid,
      startedAt,
      version,
      cwd: process.cwd(),
      token,
      urls: [url],
    },
    null,
    2,
  )}\n`;
  await fs.writeFile(handshake, handshakeBody, "utf8");

  return {
    url,
    port: actualPort,
    token,
    registry,
    async stop(): Promise<void> {
      // SSE 长连接不空转，close() 会等它们——先全断（volatile 契约：客户端重连重拉快照）
      (server as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      diskSentinel.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await registry.disposeAll();
      await fs.rm(handshake, { force: true }).catch(() => {});
    },
  };
}

/** 定位 web 静态产物：① monorepo 布局（上溯找 `packages/web/dist-web`）② 随包产物（本包 `dist/web`，
 *  发布形态——`pnpm build:release` 构建期从 web 包复制）。两处都缺席 = 纯 API 服务。
 *  monorepo 优先：开发态改 web 后立即生效，不被上一次发布构建的旧副本遮住。 */
export function locateWebDist(
  fromDir = path.dirname(fileURLToPath(import.meta.url)),
): string | undefined {
  let dir = fromDir;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, "packages", "web", "dist-web");
    if (existsSync(path.join(candidate, "index.html"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const packaged = path.join(fromDir, "web");
  return existsSync(path.join(packaged, "index.html")) ? packaged : undefined;
}
