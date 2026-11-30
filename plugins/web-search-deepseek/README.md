# @henira/plugin-web-search-deepseek

DeepSeek 原生搜索 provider（不占槽位，inject `web` + `config`，D-096）：向 web 槽注册
`deepseek` 搜索源。端点 = Anthropic 兼容 `/messages` + 原生 `web_search_20250305`
server tool（[dsh] web-search-deepseek 同形状；参数名以官方文档为准）——**每次"搜索"
是一次完整模型调用**（服务端替你搜），`max_tokens` 压小、`max_uses` 限次控制成本。

- key 复用 LLM 侧 DeepSeek 凭据（`credentials.json` `providers["deepseek"]`，**零新增配置**）
- 缺 key = `available()` false：不影响装配与工具注册（enablement 与 availability 解耦），
  执行期报可行动错误
- 选项（`settings.plugins."plugin-web-search-deepseek".options`）：`baseURL` / `model` /
  `apiVersion` / `maxTokens` / `maxUses`（有缺省，一般不用配）

- 设计决定：[10-decisions.md](../../docs/10-decisions.md) D-096；契约出处
  [interfaces.md](../../docs/20-architecture/interfaces.md) §web

## 响应映射

`web_search_tool_result` 块出条目（url/title/page_age）；text 块 `citations[].cited_text`
按 url 拼 snippet（首见者胜）；url 去重。两种零源不混谈（R225）：**无结果块** = 未触发
原生搜索，报结构化错误；**有结果块但零条** = 正常空结果（与 Tavily 零命中同形）。

判据 ↔ 测试：`index.test.ts`（请求形状 / 响应映射 / 接线）。
