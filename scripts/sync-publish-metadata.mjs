// npm 首发元数据同步（幂等）：给 packages/* 与 plugins/* 的 26 个可发布包补
// description / license / repository / homepage / author / engines / publishConfig，
// 并把根 LICENSE 复制进每个包目录（npm 只收录包内 LICENSE，根目录那份进不了 tarball）。
// 用法：node scripts/sync-publish-metadata.mjs（发布前跑一次；CI 不跑，diff 由人过目）。
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const LICENSE = readFileSync(join(ROOT, "LICENSE"), "utf8");
const REPO = "git+https://github.com/bluejad/Henira.git";
const HOMEPAGE = "https://github.com/bluejad/Henira#readme";
const AUTHOR = "bluejade";

/** 每包一句（npm 页面摘要；人工过目，不自动生成）。 */
const DESCRIPTIONS = {
  "@henira/kernel": "机制内核：服务槽位、事件总线、可逆卸载与装配 API（运行时零依赖）",
  "@henira/protocol": "契约层：槽位接口、事件注册表、DTO 与决策词表（运行时零依赖）",
  "@henira/config-loader": "配置装配翻译：henira.config.ts / settings.json → 插件清单与选项",
  "@henira/server": "HTTP + SSE 宿主：事件账本、行投影、REST 与插件管理端点",
  "@henira/sdk": "双形态 SDK：进程内 runtime 与远端 client，同一门面同一行词表",
  "@henira/cli": "命令入口：henira serve / henira run",
  "@henira/web": "可嵌入 Web 界面：React + 行流式渲染（createWebApp 注入 client）",
  "@henira/plugin-session": "事件溯源会话：JSONL 账本与派生历史",
  "@henira/plugin-llm": "LLM 服务：AI SDK 适配、流空闲看门狗与统一错误",
  "@henira/plugin-tools": "工具注册表与五段执行管线",
  "@henira/plugin-approval": "fail-closed 审批与凭据硬拒默认清单",
  "@henira/plugin-loop": "agent 循环：turn/step 状态机与中断纪律",
  "@henira/plugin-breaker": "死循环熔断：挂 loop/turn-stopping（bail）缝",
  "@henira/plugin-ask-user": "ask_user 提问工具：模型执行中向用户要信息",
  "@henira/plugin-fs": "fs 服务件：文件能力与路径围栏",
  "@henira/plugin-fs-tools": "文件工具：read / write / edit",
  "@henira/plugin-fs-search": "文件搜索工具：glob / grep",
  "@henira/plugin-shell": "shell 服务件：bash / powershell 执行",
  "@henira/plugin-shell-tools": "命令工具：bash / powershell",
  "@henira/plugin-web": "web 服务件：抓取与搜索 provider 聚合",
  "@henira/plugin-web-tools": "网页工具：web_search / web_fetch",
  "@henira/plugin-web-search-deepseek": "DeepSeek 搜索 provider",
  "@henira/plugin-web-search-tavily": "Tavily 搜索 provider",
  "@henira/plugin-compaction": "上下文压缩：压力触发、摘要替换与空完成重试",
  "@henira/plugin-mcp": "MCP 读者：stdio / streamable HTTP 工具转接",
  "@henira/plugin-web-ui": "官方界面套件：会话、对话、审批与设置（React 零件库）",
};

const KEY_ORDER = [
  "name",
  "version",
  "description",
  "license",
  "author",
  "homepage",
  "repository",
  "type",
  "engines",
  "publishConfig",
  "files",
  "exports",
  "bin",
  "scripts",
  "dependencies",
  "peerDependencies",
  "devDependencies",
];

function packageDirs() {
  const dirs = [];
  for (const group of ["packages", "plugins"]) {
    for (const name of readdirSync(join(ROOT, group))) {
      const dir = join(ROOT, group, name);
      if (statSync(dir).isDirectory() && existsSync(join(dir, "package.json"))) dirs.push(dir);
    }
  }
  return dirs;
}

function ordered(pkg) {
  const out = {};
  for (const key of KEY_ORDER) if (key in pkg) out[key] = pkg[key];
  for (const key of Object.keys(pkg)) if (!(key in out)) out[key] = pkg[key];
  return out;
}

let changed = 0;
for (const dir of packageDirs()) {
  const file = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  if (pkg.private === true) continue;
  const description = DESCRIPTIONS[pkg.name];
  if (description === undefined) throw new Error(`缺少 description：${pkg.name}`);

  pkg.description = description;
  pkg.license = "MIT";
  pkg.author = AUTHOR;
  pkg.homepage = HOMEPAGE;
  pkg.repository = { type: "git", url: REPO, directory: relative(ROOT, dir).split("\\").join("/") };
  pkg.engines = { node: ">=20.3" };
  pkg.publishConfig = { access: "public", registry: "https://registry.npmjs.org/" };
  // 测试编译产物不进 tarball（dist 由 tsc 全量编译，含 *.test.*；files 否定模式 npm/pnpm 都认）
  pkg.files = [
    ...(Array.isArray(pkg.files) ? pkg.files.filter((f) => f !== "!dist/**/*.test.*") : []),
    "!dist/**/*.test.*",
  ];

  const next = `${JSON.stringify(ordered(pkg), null, 2)}\n`;
  const prev = readFileSync(file, "utf8");
  if (next !== prev) {
    writeFileSync(file, next);
    changed += 1;
  }

  const licenseFile = join(dir, "LICENSE");
  if (!existsSync(licenseFile) || readFileSync(licenseFile, "utf8") !== LICENSE) {
    copyFileSync(join(ROOT, "LICENSE"), licenseFile);
    changed += 1;
  }
}

console.log(`[sync-publish-metadata] 已更新 ${changed} 处（26 个可发布包）`);
