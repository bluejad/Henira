# Henira

> 开源 Agent Harness 框架 —— 内核只做机制，其余一切皆插件。
>
> Open-source Agent Harness framework — the kernel provides mechanisms only; everything else is a plugin.

Henira 的内核只做机制（服务槽位 / 事件总线 / 可逆卸载 / 装配 API）；agent 循环、LLM、工具、审批、文件、命令、Web 界面全部是官方插件——与第三方插件同权、同一条注册路径；官方件可卸可装回（D-112）。
The kernel provides mechanisms only (service slots, event bus, reversible unload, assembly API); the agent loop, LLM, tools, approval, files, shell and web UI are all official plugins — equal rights, one registration path; official plugins can be uninstalled and installed again from npm (D-112).

## 快速开始 / Quick start

```bash
# 离线 demo：内置 mock 模型，无需 API key
npx @henira/cli serve --mock
```

浏览器打开终端打印的地址（默认只绑 `127.0.0.1`、随机端口；握手信息在 `~/.henira/state/server.json`）。

```bash
# 或全局安装
npm install -g @henira/cli
henira serve --mock
```

Offline demo: built-in mock model, no API key required. Open the address printed by the CLI (loopback-only, random port; handshake at `~/.henira/state/server.json`).

接入真模型：在 `~/.henira/config/settings.json` 指定 `model`，密钥放 `~/.henira/config/credentials.json`（或用界面设置页）。To use a real model, set `model` in `~/.henira/config/settings.json` and put the key in `~/.henira/config/credentials.json` (or use the settings UI).

## 能力 / Features

- **事件溯源会话**：JSONL 账本、回放、fork；模型历史派生而非存储。Event-sourced sessions: JSONL ledger, replay, fork; model history is derived, not stored.
- **双形态 SDK**：进程内 runtime 与远端 client，同一门面同一行词表。Dual-form SDK: in-process runtime and remote client, one facade, one row vocabulary.
- **HTTP + SSE 宿主**：REST + 流式行投影 + 断档不猜的重连协议。HTTP + SSE host: REST, streaming row projection, gap-free reconnect protocol.
- **官方插件 27 个 + 界面件 9 个**：内圈 6（session / llm / tools / approval / loop / plugin-manager）与外圈 21（fs / shell / web 搜索与抓取 / 压缩 / MCP / 钩子 / 提问 / 熔断 / 任务 / 附件 / 子智能体…）；外圈 21 件从 npm 可卸可装回，壳核心不可卸。27 official plugins + 9 UI packs: 6 inner hosts and 21 outer ones (fs, shell, web search & fetch, compaction, MCP, hooks, ask-user, breaker, todo, attachments, subagent…) — outer plugins can be uninstalled and installed again from npm; the shell core is not.
- **可嵌入 Web 界面**：React + `createWebApp(client)`；官方界面本身也是插件。Embeddable web UI: React + `createWebApp(client)`; the official UI is itself a plugin.
- **插件规范**：`package.json` 清单 + 内容包 + `engine/` 代码槽；npm 包名 / AI 工具 / 手动放置三路安装，无市场入口。Plugin spec: `package.json` manifest, content packs, `engine/` code slot; install from npm, via the in-session AI tool, or by manual placement — no marketplace entry.

## 插件作者 / Plugin authors

插件规范（唯一事实）：[docs/20-architecture/plugins.md](docs/20-architecture/plugins.md) —— 目录结构、`package.json` 清单、槽位格式、UI 模块契约、版本兼容、安装与卸载。
Plugin spec (single source of truth): [docs/20-architecture/plugins.md](docs/20-architecture/plugins.md) — layout, `package.json` manifest, slot formats, UI module contract, version compatibility, install/uninstall.

## 文档 / Docs

- 📚 总索引 / Index：[docs/INDEX.md](docs/INDEX.md)
- 🗺️ 路线图 / Roadmap：[docs/40-roadmap.md](docs/40-roadmap.md)
- 🧭 架构原则 / Principles：[docs/20-architecture/principles.md](docs/20-architecture/principles.md)
- 🤖 给写码 AI 的规矩 / Rules for coding agents：[AGENTS.md](AGENTS.md)

| 约定 / Convention      | 值 / Value                        |
| ---------------------- | --------------------------------- |
| npm scope              | `@henira/*`                       |
| CLI 命令 / CLI command | `henira`                          |
| 平台 / Platform        | Node.js ≥ 20.3 · TypeScript · ESM |
| 许可证 / License       | MIT                               |

> Node 版本：库与门禁底座 ≥ 20.3（`AbortSignal.any` 自 20.3 起）；`examples/*` 以 Node 类型剥离直跑 TS，需 ≥ 22.6。
> Node: library/gate baseline ≥ 20.3 (`AbortSignal.any` since 20.3); `examples/*` run TS with type stripping and need ≥ 22.6.
