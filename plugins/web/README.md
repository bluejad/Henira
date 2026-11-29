# @henira/plugin-web

web 服务件（占 `web` 槽，D-049 / D-096）：搜索 / 抓取能力 + **provider 注册表**——
搜索源（plugin-web-search-deepseek / plugin-web-search-tavily / 第三方）与抓取源经
`registerSearchProvider` / `registerFetchProvider` 注册；内置 **http 抓取 provider**
（零凭据）作缺省。选择 = 配置指定 id（`settings.plugins."plugin-web".options.searchProvider`），
缺省唯一可用者，歧义报错；**截断归服务层**（maxResults 封顶 + truncated 标记）。
本件**不注册任何工具**（工具件在 web-tools）。

- 契约出处：[interfaces.md](../../docs/20-architecture/interfaces.md) §web（WebService / provider 形状 / 选择语义）
- 设计决定：[10-decisions.md](../../docs/10-decisions.md) D-096；参考形状 [opencode] websearch / [dsh] web（五家底账取证，2026-11-28）

## 语义钉子

- **enablement 与 availability 解耦**：provider 缺席（无 key / 未装）≠ 工具缺席——工具恒注册，
  执行期报可行动错误（缺 key → 指引加 credentials.json；歧义 → 列可选项 + 指引配置项）
- **配置说话**：配置 id 未注册 / 不可用 / 多可用无配置，各自独立报错（无隐藏优先链）
- **截断归服务层**：provider 恒返回 `truncated:false`，服务层按 `maxResults` 封顶并标记
- **内置 http 抓取 provider**：零凭据；安全姿态 = scheme 白名单 http/https、禁 URL 内嵌凭证、
  重定向手动逐跳 ≤5 每跳重校验、响应字节 5MB 闸、输出 200k 字符封顶、30s 超时、显式产品 UA；
  content-type 白名单（html/text；二进制/缺头报错）；html→markdown（turndown + gfm）带
  512 层嵌套深度、转换前 200k 字符截源、表格忽略 colspan/rowspan（R224）
- **摘要补齐自动抓取**：只碰公网字面量地址，私网/loopback 跳过；请求带
  `allowPrivateNetwork:false`（R224；显式 `web_fetch` 保持 D-096 语义）

## 用法

```ts
import { webPlugin } from "@henira/plugin-web";

createHarness().use(webPlugin());
const web = ctx.get("web");
await web.search({ query: "henira", maxResults: 8 });
await web.fetch({ url: "https://example.com" });
```

## 文件 ↔ 设计

| 文件          | 职责                                                   | 设计出处                   |
| ------------- | ------------------------------------------------------ | -------------------------- |
| index.ts      | 工厂（占 web 槽、inject config）+ 注册表 + 选择 + 截断 | D-096 / interfaces.md §web |
| http-fetch.ts | 内置 http 抓取 provider（安全闸 + html→markdown）      | D-096 安全姿态             |

判据 ↔ 测试：`index.test.ts` 17 例（选择语义 / 截断 / 内置 provider / 摘要补齐）与
`http-fetch.test.ts` 22 例（本地 server 布景：安全闸 / 转换 / meta / R224 防护）。
