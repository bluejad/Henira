// settings.json / credentials.json 的宿主侧读写（data-directory §2 / §8）：
// settings 程序写（界面点出来的落这里）；credentials 只写不读出（D-030——GET 永不回明文，
// 唯一读者是 config-loader 的 ConfigService.credential）。原子重写（tmp+rename，与 session
// 账本同一纪律）；credentials 写后尽力 0600（Windows 无 chmod 语义，尽力而为）。

import { promises as fs } from "node:fs";
import path from "node:path";
import type { PermissionMode, PreviewOpenSettings } from "@henira/protocol";

export interface SettingsFile {
  version: 1;
  model?: string;
  /** 新会话默认权限模式（D-080；每会话可在输入框左侧单独切换并随会话记忆） */
  permissionMode?: PermissionMode;
  plugins?: Record<
    string,
    {
      enabled?: boolean;
      /** 退役中（D-112：版本钉收敛——读侧忽略，存量无害死字段） */
      version?: string;
      /** engines.henira 装前预检豁免（D-112 批 1：用户设置层主动决定） */
      engineWaiver?: boolean;
      /** 安装来源章（D-112 批 4 来源小标；形状镜像 config-loader PluginOrigin，缺省 = 手工放目录） */
      origin?: "npm" | "ai";
      /** 确认卡记录（批 C：engine 件首次生效 / 版本升级需用户确认，未确认 = 不装载） */
      confirmedVersion?: string;
      /** MCP 变更确认记录（D-030/D-064：mcp/*.json 内容指纹，不符 = 不 spawn） */
      mcpFingerprint?: string;
      options?: Record<string, unknown>;
    }
  >;
  ui?: { theme?: string; locale?: string; preview?: PreviewOpenSettings };
}

export function isPluginEnabled(settings: SettingsFile | undefined, id: string): boolean {
  // 缺 key = 启用，显式 false 才停用（data-directory §2.3）
  return settings?.plugins?.[id]?.enabled !== false;
}

export async function readSettings(globalDir: string): Promise<SettingsFile | undefined> {
  try {
    return JSON.parse(
      await fs.readFile(path.join(globalDir, "settings.json"), "utf8"),
    ) as SettingsFile;
  } catch {
    return undefined; // 缺失 / 损坏按缺省走（配置不是事实源）
  }
}

export async function writeSettings(
  globalDir: string,
  patch: Partial<SettingsFile>,
): Promise<SettingsFile> {
  const current = (await readSettings(globalDir)) ?? { version: 1 as const };
  const next: SettingsFile = {
    ...current,
    ...patch,
    version: 1, // 恒为 1：spread 后钉住，调用方改不动版本位
    plugins: patch.plugins ?? current.plugins,
    ui: {
      ...current.ui,
      ...patch.ui,
      ...(patch.ui?.preview !== undefined
        ? { preview: { ...current.ui?.preview, ...patch.ui.preview } }
        : {}),
    },
  };
  await atomicWrite(path.join(globalDir, "settings.json"), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** 深合并单个插件设置（enabled/version/confirmedVersion/mcpFingerprint/hooksFingerprint）
 *  ——管理面与确认卡写入口 */
export async function setPluginSetting(
  globalDir: string,
  id: string,
  patch: {
    enabled?: boolean;
    version?: string;
    /** 安装来源章（D-112 批 4：安装缝成功后盖印） */
    origin?: "npm" | "ai";
    /** engines.henira 豁免开关（D-112 批 4：豁免写缝 setEngineWaiver 落这里） */
    engineWaiver?: boolean;
    confirmedVersion?: string;
    mcpFingerprint?: string;
    hooksFingerprint?: string;
    options?: Record<string, unknown>;
  },
): Promise<SettingsFile> {
  const current = (await readSettings(globalDir)) ?? { version: 1 as const };
  const plugins = { ...current.plugins, [id]: { ...current.plugins?.[id], ...patch } };
  return writeSettings(globalDir, { plugins });
}

export async function writeCredential(
  globalDir: string,
  providerId: string,
  key: string,
): Promise<void> {
  const file = path.join(globalDir, "credentials.json");
  let current: { providers?: Record<string, string> } = {};
  try {
    current = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    // 首次写入
  }
  const next = { providers: { ...current.providers, [providerId]: key } };
  await atomicWrite(file, `${JSON.stringify(next, null, 2)}\n`);
  await fs.chmod(file, 0o600).catch(() => {}); // Windows 尽力而为
}

/** 已连接厂商 id 清单（模型管理页分组依据）。D-030：只出 id——key 值永不离开本进程 */
export async function listCredentialProviders(globalDir: string): Promise<string[]> {
  try {
    const file = JSON.parse(
      await fs.readFile(path.join(globalDir, "credentials.json"), "utf8"),
    ) as { providers?: Record<string, string> };
    return Object.keys(file.providers ?? {});
  } catch {
    return [];
  }
}

/** 凭据值表（进程内消费：MCP 声明 `${credential:名}` 展开的唯一来源，D-064）。
 *  D-030：返回值只进内存、只进 spawn env / 远程 headers——永不进日志 / 响应体 / 账本。 */
export async function readCredentialValues(globalDir: string): Promise<Record<string, string>> {
  try {
    const file = JSON.parse(
      await fs.readFile(path.join(globalDir, "credentials.json"), "utf8"),
    ) as { providers?: Record<string, string> };
    return { ...(file.providers ?? {}) };
  } catch {
    return {};
  }
}

/** 断开厂商：credentials.json 摘除条目（值从不回读，只摘键）；无该条目 = 幂等 */
export async function removeCredential(globalDir: string, providerId: string): Promise<void> {
  const file = path.join(globalDir, "credentials.json");
  let current: { providers?: Record<string, string> } = {};
  try {
    current = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return; // 文件不存在 = 无可摘
  }
  if (current.providers?.[providerId] === undefined) return;
  const providers = { ...current.providers };
  delete providers[providerId];
  await atomicWrite(file, `${JSON.stringify({ providers }, null, 2)}\n`);
}

/** 手写覆盖字典（models.json）宿主侧读写——模型管理面（连接/开关/自定义厂商）落盘处 */
export interface ModelsFile {
  providers?: Record<
    string,
    {
      label?: string;
      baseUrl?: string;
      /** 显式模型清单（自定义厂商；快照厂商缺省 = 走快照全表） */
      models?: Record<string, { label?: string }>;
      /** 选择器隐藏清单（开关关 = 进这里；缺 = 全显） */
      hidden?: string[];
    }
  >;
}

export async function readModelsFile(globalDir: string): Promise<ModelsFile> {
  try {
    return JSON.parse(await fs.readFile(path.join(globalDir, "models.json"), "utf8")) as ModelsFile;
  } catch {
    return {};
  }
}

export async function writeModelsFile(globalDir: string, file: ModelsFile): Promise<void> {
  await atomicWrite(path.join(globalDir, "models.json"), `${JSON.stringify(file, null, 2)}\n`);
}

async function atomicWrite(file: string, content: string): Promise<void> {
  // 首写兜底：全新 HOME 的 config/ 目录在开机时可能尚未创建（活体 R218 抓到——
  // credentials.json 首写 ENOENT；settings.json 同坑），写前补 mkdir
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, content, "utf8");
  await fs.rename(tmp, file);
}
