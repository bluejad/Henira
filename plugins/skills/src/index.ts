// plugin-skills（skills.md v1.1 / M6）：技能读者件——五级来源发现 + 目录注入 + skill 工具。
// 服务件（SkillsService，占 skills 槽）+ 工具件（skill）同包两件（D-049 服务化拆分）；
// 目录注入经 turn/start 触发、compaction/applied 补写（D-100 例外允许位，todo/goal 同款）；
// 子代理会话（header.subagent 在场）：skill 工具可用、**不新增目录注入**（skills.md §8④）。

import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext, type SkillsService } from "@henira/protocol";
import { catalogSinkFor, ensureCatalogBlock } from "./catalog.js";
import { resolveRoots } from "./discovery.js";
import { SkillsRegistry } from "./service.js";
import { makeSkillTool } from "./tool.js";

const BUNDLED_DIR_ENV = "HENIRA_BUNDLED_SKILL_DIR";

export interface SkillsPluginOptions {
  /** 用户 .agents 根（缺省 $HENIRA_AGENTS_HOME 或 ~/.agents）；测试 / 嵌入显式注入 */
  agentsHome?: string;
  /** 用户 .henira 根（缺省 $HENIRA_HOME 或 ~/.henira）——插件包 skills/ 槽的扫描根 */
  heniraHome?: string;
  /** 官方随包根（缺省 npm 包内 skills/；env HENIRA_BUNDLED_SKILL_DIR 可覆盖） */
  bundledDir?: string;
  /** 项目根（缺省读 session header cwd；测试 / 嵌入显式注入） */
  projectRoot?: string;
}

/** 官方技能读者件（skills.md v1.1）：占 skills 槽 */
export function skillsPlugin(options: SkillsPluginOptions = {}): ServiceDefinition<SkillsService> {
  return {
    name: "skills",
    inject: ["session", "tools"],
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const session = cx.get("session");
      const tools = cx.get("tools");
      const warn = (message: string): void => console.warn(`[skills] ${message}`);
      const header = session.header();
      const cwd = options.projectRoot ?? header.cwd;
      const heniraHome =
        options.heniraHome ?? process.env.HENIRA_HOME ?? path.join(homedir(), ".henira");
      const agentsHome =
        options.agentsHome ?? process.env.HENIRA_AGENTS_HOME ?? path.join(homedir(), ".agents");
      const bundledDir =
        options.bundledDir ??
        process.env[BUNDLED_DIR_ENV] ??
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "skills");
      const roots = await resolveRoots({ cwd, agentsHome, heniraHome, bundledDir });
      const registry = new SkillsRegistry(roots, warn);
      // 停机标记：关店竞态下 turn/start 的 fire-and-forget 注入不再撞已关账本（告警静音）。
      // effect(fn) 的 fn 是资源创建器（注册即执行），teardown 走返回的 Disposable
      let stopped = false;
      ctx.effect(() => {
        return () => {
          stopped = true;
        };
      });

      // ── 工具件：主会话与子代理都在册（子代理按父指引用名调用，skills.md §8④）──
      tools.register(makeSkillTool(registry));

      // ── 目录注入：仅自主会话（派生会话不新增注入——fork / 侧问 / 子代理继承父账本
      // 前缀，父目录块随走；skills.md §8④）──
      const isDerived = header.subagent !== undefined || header.parentSession !== undefined;
      if (!isDerived) {
        const sink = catalogSinkFor(session);
        // 续聊恢复游标：压缩补写要落当前 turn（账实要真话，todo 同款恢复）
        let currentTurn = "";
        for (const event of session.events()) {
          if (event.type === "turn/start") {
            currentTurn = String((event.data as { turn?: unknown }).turn ?? "");
          }
        }
        const ensureCatalog = async (): Promise<void> => {
          if (stopped) return;
          try {
            const skills = await registry.list();
            await ensureCatalogBlock(sink, currentTurn, skills);
          } catch (err) {
            // 目录块缺席不阻断回合（todo/policy 同款软机制；缺口由警告暴露）
            warn(
              `failed to record skill catalog: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        };
        cx.events.on("turn/start", (payload: unknown) => {
          currentTurn = String((payload as { turn?: unknown }).turn ?? "");
        });
        // 注入挡在首个请求构建之前：pre-step waterfall 里 await（活体实锚：turn/start
        // fire-and-forget + 磁盘扫描慢，目录块曾落在 request/header 之后——首回合看不到
        // 目录；await 后 append 先于请求组装，todo P1 记账同构）
        cx.events.onWaterfall("loop/pre-step", async (raw, next) => {
          const value = raw as { turn?: unknown };
          if (typeof value?.turn === "string" && value.turn !== "") currentTurn = value.turn;
          if (!stopped) await ensureCatalog();
          return next(value);
        });
        // 压缩替换区间可能吞掉目录块（落点在首条 user 之后，不在头部保护区）——
        // applied 后缺席即补写一次（D-100 例外允许位；serial await 保证在下一请求前落位）
        cx.events.onSerial("compaction/applied", async () => {
          if (!stopped) await ensureCatalog();
        });
      }

      return { list: () => registry.list(), get: (name) => registry.get(name) };
    },
  };
}
