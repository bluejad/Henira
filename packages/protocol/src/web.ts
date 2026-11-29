// web 槽位契约（interfaces.md §web，D-096）：搜索 / 抓取能力 + provider 注册。
// 形状三层（服务接缝 + 工具件 + provider 插件，与 fs / shell 族同一 D-049 结构）：
// 服务件管 provider 注册表、配置选择与截断；provider 是普通插件（无 key 即
// available()=false）；enablement 与 availability 解耦——provider 缺席 ≠ 工具缺席，
// 工具恒注册，执行期报可行动错误。
// 进出全为字符串 / 结构化数据、零流零句柄（照 fs.ts 纯数据纪律；第二实现可整槽替换）。

/** 搜索请求：单 query（multi-query 并发合并挂账） */
export interface WebSearchRequest {
  query: string;
  /** 结果条数上限（服务层封顶用；缺省 8） */
  maxResults?: number;
}

/** 统一搜索结果形状（五家参照物同词表：url/title/snippet/时间） */
export interface WebSearchSource {
  url: string;
  title?: string;
  snippet?: string;
  /** ISO 时间或原文时间串（provider 透传，不做解析归一） */
  publishedAt?: string;
}

export interface WebSearchResult {
  /** 实际命中的 provider id（多源排障用） */
  provider: string;
  sources: WebSearchSource[];
  /** 服务层截断标记：provider 命中数 > maxResults 时 true（provider 自身恒 false） */
  truncated: boolean;
}

export interface WebFetchRequest {
  url: string;
  /** 私网/本机地址放行（缺省 true——显式 web_fetch 的既有语义，D-096）。
   *  自动抓取面（搜索摘要补齐）传 false：字面量私网/loopback 一律不抓（R224）。 */
  allowPrivateNetwork?: boolean;
}

export interface WebFetchResult {
  /** 最终 URL（重定向逐跳后的落点） */
  url: string;
  statusCode: number;
  /** HTML → markdown 正文（外部内容不可信声明由工具件统一前置，不在 provider） */
  body: string;
  /** 200k 字符封顶截断标记 */
  truncated: boolean;
  /** 页面 meta 描述（og:description / name=description，纯文本；R221 起供搜索摘要补齐用） */
  description?: string;
}

/** 搜索 provider：普通插件（D-049 第三方同权）；无 key = available() false，
 *  不影响工具注册（执行期报结构化错误 + 可行动指引）。
 *  available 可返回 Promise（R218：凭据在别处添加/移除后可用性要跟手——现读不缓存，
 *  同步 boolean 依旧合法，第三方零成本兼容） */
export interface WebSearchProvider {
  readonly id: string;
  available(): boolean | Promise<boolean>;
  search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
}

/** 抓取 provider：官方内置 http provider 由服务件自带作缺省；第三方可注册另源顶替 */
export interface WebFetchProvider {
  readonly id: string;
  available(): boolean | Promise<boolean>;
  fetch(req: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult>;
}

/** provider 描述（设置页搜索源 / 抓取源下拉的数据源：id + 可用性；available = 凭据在场） */
export interface WebProviderInfo {
  id: string;
  available: boolean;
}

/** web 槽位契约（interfaces.md §web，D-096）：注册面 + 执行面。
 *  选择语义：配置指定 provider id；缺省 = 唯一可用者；歧义 = 报错列可选项。
 *  registerXxxProvider 重复 id 抛错（同 D-032 同层去重思想，fail-loud）。 */
export interface WebService {
  registerSearchProvider(provider: WebSearchProvider): void;
  registerFetchProvider(provider: WebFetchProvider): void;
  /** 已注册的搜索 provider id（诊断 / 错误信息用） */
  searchProviderIds(): string[];
  fetchProviderIds(): string[];
  /** provider 清单 + 可用性（设置页下拉；D-096——server 与插件必须一致的形状，D-013③）。
   *  R218 起 async：可用性现读凭据（保存 key 后下拉当场变白，不等新会话装配） */
  describeProviders(): Promise<{ search: WebProviderInfo[]; fetch: WebProviderInfo[] }>;
  search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
  fetch(req: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult>;
}
