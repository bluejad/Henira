// plugin-web-search-deepseek：DeepSeek 原生搜索 provider（D-096）。
// 端点 = Anthropic 兼容 /messages + 原生 web_search_20250305 server tool（[dsh]
// web-search-deepseek 同形状；参数名以官方文档为准）——每次"搜索"是一次完整模型
// 调用（服务端替你搜），成本注意：max_tokens 是单次答案解析上限（[dsh] 4096——
// 太小模型可能不产出带 citations 的答案块，摘要就全空），max_uses 限每请求搜索次数。
// key 复用 LLM 侧 DeepSeek 凭据（credentials.json providers["deepseek"]，零新增配置）；
// 缺 key = available() false（enablement 与 availability 解耦，工具照常注册）。

import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  type WebSearchProvider,
  type WebSearchRequest,
  type WebSearchResult,
  type WebSearchSource,
} from "@henira/protocol";

// 端点为 [dsh] 同款：Anthropic SDK 基址（/v1 路径）+ /messages
const DEFAULT_BASE_URL = "https://api.deepseek.com/anthropic/v1";
const DEFAULT_MODEL = "deepseek-v4-flash";
const DEFAULT_API_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_MAX_USES = 5;
const SEARCH_TIMEOUT_MS = 60_000; // 一次完整模型调用，比常规搜索 API 宽（dsh 同宽）

export interface DeepSeekSearchOptions {
  baseURL?: string;
  model?: string;
  apiVersion?: string;
  maxTokens?: number;
  maxUses?: number;
}

/** DeepSeek /messages 响应的内容块（只取本 provider 消费的字段，多余不收） */
interface ResponseBlock {
  type: string;
  text?: string;
  citations?: { url?: string; cited_text?: string }[];
  content?: {
    type?: string;
    url?: string;
    title?: string | null;
    page_age?: string | null;
  }[];
}

interface MessageResponse {
  content?: ResponseBlock[];
}

/** 拼 /messages 请求体（导出供单测锁形状） */
export function buildSearchBody(
  query: string,
  model: string,
  maxTokens: number,
  maxUses: number,
): Record<string, unknown> {
  return {
    model,
    max_tokens: maxTokens,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: `Perform a web search for the query: ${query}` }],
      },
    ],
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: maxUses }],
  };
}

/** 响应 → 统一搜索结果：web_search_tool_result 块出条目，text 块 citations 按 url
 *  拼 snippet（首见者胜），url 去重。无结果块 = 未触发原生搜索，报结构化错误；
 *  有结果块但零条 = 正常空结果（R225：两者不能混为一谈——前者是协议异常，
 *  后者是"搜了没命中"，误报会让模型换姿势重试）。 */
export function mapSearchResponse(response: MessageResponse): WebSearchResult {
  const blocks = response.content ?? [];
  const sources: WebSearchSource[] = [];
  const seen = new Set<string>();
  let sawResultBlock = false;
  for (const block of blocks) {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      sawResultBlock = true;
      for (const item of block.content) {
        if (item.type !== "web_search_result" || item.url === undefined) continue;
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        // 可选字段只在非空时收录（页面 age 可能为 null——原样透传会让模型看到
        // 「Published: null」、界面日期行空值；[dsh] 同判据）
        const source: WebSearchSource = { url: item.url };
        if (item.title !== undefined && item.title !== null && item.title !== "") {
          source.title = item.title;
        }
        if (item.page_age !== undefined && item.page_age !== null && item.page_age !== "") {
          source.publishedAt = item.page_age;
        }
        sources.push(source);
      }
    }
  }
  if (!sawResultBlock) {
    throw new Error(
      "web: DeepSeek returned no web_search_tool_result blocks; the request may not have triggered native web search",
    );
  }
  for (const block of blocks) {
    if (block.type !== "text") continue;
    for (const cite of block.citations ?? []) {
      if (cite.url === undefined || cite.cited_text === undefined) continue;
      const source = sources.find((s) => s.url === cite.url);
      if (source !== undefined && source.snippet === undefined) {
        source.snippet = cite.cited_text;
      }
    }
  }
  return { provider: "deepseek", sources, truncated: false };
}

/** DeepSeek 原生搜索 provider（注入 web 槽注册自己；inject config 取凭据与选项） */
export function deepseekSearchPlugin(options?: DeepSeekSearchOptions): ServiceDefinition {
  return {
    inject: ["web", "config"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const config = cx.get("config");
      const settings =
        (await config.get<DeepSeekSearchOptions>("plugin-web-search-deepseek")) ?? {};
      const opts: Required<DeepSeekSearchOptions> = {
        baseURL: options?.baseURL ?? settings.baseURL ?? DEFAULT_BASE_URL,
        model: options?.model ?? settings.model ?? DEFAULT_MODEL,
        apiVersion: options?.apiVersion ?? settings.apiVersion ?? DEFAULT_API_VERSION,
        maxTokens: options?.maxTokens ?? settings.maxTokens ?? DEFAULT_MAX_TOKENS,
        maxUses: options?.maxUses ?? settings.maxUses ?? DEFAULT_MAX_USES,
      };
      // key 复用 LLM 侧 DeepSeek 凭据；缺失 = available() false（不在 start 抛错——
      // provider 缺席只降级可用性，不打断装配）。key 每次现读（不缓存装配期快照，
      // R218）：凭据在设置页/模型管理保存后 available() 与执行都跟手——缓存会让
      // 老会话在补 key 后仍报「无 key」（活体抓到的真缺陷）
      const readApiKey = async (): Promise<string | undefined> => {
        try {
          return await config.credential("deepseek");
        } catch {
          return undefined;
        }
      };

      const provider: WebSearchProvider = {
        id: "deepseek",
        available: async () => (await readApiKey()) !== undefined,
        async search(req: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
          const apiKey = await readApiKey();
          if (apiKey === undefined) {
            throw new Error(
              'web: search provider "deepseek" has no API key. Add providers.deepseek to credentials.json.',
            );
          }
          const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
          const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout;
          const response = await fetch(`${opts.baseURL}/messages`, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              "anthropic-version": opts.apiVersion,
              "x-api-key": apiKey,
              authorization: `Bearer ${apiKey}`,
              "user-agent": "Henira/0.1 (+https://github.com/bluejad/Henira)",
            },
            body: JSON.stringify(
              buildSearchBody(req.query, opts.model, opts.maxTokens, opts.maxUses),
            ),
            signal: composed,
          }).catch((error: unknown) => {
            if (signal?.aborted === true) throw error;
            throw new Error(`web: DeepSeek search request failed: ${String(error)}`);
          });
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(
              `web: DeepSeek search endpoint returned HTTP ${response.status}${detail !== "" ? `: ${detail.slice(0, 300)}` : ""}`,
            );
          }
          const body = (await response.json()) as MessageResponse;
          return mapSearchResponse(body);
        },
      };
      cx.get("web").registerSearchProvider(provider);
    },
  };
}
