# @henira/plugin-web-search-tavily

Tavily 搜索 provider（不占槽位，inject `web` + `config`，D-096）：向 web 槽注册 `tavily`
搜索源。REST 查询 `POST api.tavily.com/search`（[opencode] websearch/tavily 同形状：
`search_depth: "basic"`、`chunks_per_source: 3`、`max_results` 透传），与 deepseek provider
（一次完整模型调用）相对。

- key = `credentials.json` `providers["tavily"]`（需注册免费档手动添加——v1 真源活体挂用户手动项）
- 缺 key = `available()` false：不影响装配与工具注册，执行期报可行动错误
- 选项（`settings.plugins."plugin-web-search-tavily".options`）：`baseURL`

- 设计决定：[10-decisions.md](../../docs/10-decisions.md) D-096；契约出处
  [interfaces.md](../../docs/20-architecture/interfaces.md) §web

判据 ↔ 测试：`index.test.ts`（请求形状 1 + 响应映射 2 + 接线 2）。
