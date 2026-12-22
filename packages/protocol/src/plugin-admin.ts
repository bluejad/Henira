// pluginAdmin 槽位契约（M7 / D-105 决定 2+3）：宿主提供（server registry / sdk runtime），
// 会话内 plugin-manager 插件只做工具面——操作逻辑一份住宿主，REST 与工具两调用方共用同一
// 实现（user-actions 方法论「一操作两调用者」，不养两份）。自保护与来源缝由宿主实现负责：
// 管理件自身不可停用/卸载/换版（先例=内圈五件），v1 只收本地目录来源（接口给远程留缝）。

/** 管理/安装动作的权威结果码（D-105 决定 3，dsh application 同形）：
 *  applied = 已生效（内容包装完即时可见，装了就生效；管理动作落盘即生效）；
 *  awaiting-confirm = 引擎件首次生效待确认卡放行（settings 页确认 → 回合边界重挂）；
 *  already-installed = 同 id 同版本已在盘上，未做任何变更；
 *  failed = 拒装/复制/校验失败，变更未发生（reason 带类因，同文进告警面）。 */
export type PluginApplication = "applied" | "awaiting-confirm" | "already-installed" | "failed";

/** 单次变更回执：application 权威 + nextStep 静态码表（dsh tools.ts 形状——查表拼装一句，
 *  不是生成句；码表随动作与结果走，模型照它走下一步）。 */
export interface PluginChangeReceipt {
  application: PluginApplication;
  /** 目标插件 id（安装/变更动作在场） */
  id?: string;
  /** 变更后该插件的选中版本（applied / awaiting-confirm / already-installed 在场） */
  version?: string;
  /** failed 类因（人类可读；同文进装配告警面） */
  reason?: string;
  /** 静态映射下一步（缺省 applied 内容包 = 「当前会话已可用」一句） */
  nextStep?: string;
}

/** 工具面 list 动作的行投影：loader 侧 PluginState（config-loader，字段更全）结构兼容
 *  本形状——协议是底层不 import config-loader，工具只读这些字段（选集契约，非双源）。 */
export interface PluginAdminRow {
  id: string;
  version: string;
  name: string;
  source: "official" | "managed";
  forms: string[];
  enabled: boolean;
  state: string;
  reason?: string;
  description?: string;
  /** 已装合法版本（compareVersions 降序；官方件 = 空数组） */
  versions: string[];
  warnings: string[];
}

/** 宿主管理缝（M7）：操作逻辑一份住宿主，REST 与会话内工具两调用方共用。
 *  ③ 起含安装（本地目录拷贝，config-loader installPlugin 同一实现）；启停/卸载/换版
 *  随 ④ 扩入（回执化）。 */
export interface PluginAdminService {
  /** 装配快照（GET /api/plugins 同源投影：官方件 + 目录件状态 + 告警；每次现场发现） */
  snapshot(): Promise<{ plugins: PluginAdminRow[]; warnings: string[] }>;
  /** 安装本地目录包（v1 唯一来源；拷贝进版本目录非 link；官方保留字/坏清单/同版本
   *  异内容拒绝；回执权威 application + nextStep 静态码表） */
  installFromDirectory(sourceDir: string): Promise<PluginChangeReceipt>;
}
