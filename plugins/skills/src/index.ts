// plugin-skills（skills.md v1.2 / M6）：技能读者件——五级来源发现 + 目录注入 + skill 工具。
// 服务件（SkillsService，占 skills 槽）+ 工具件（skill）同包两件（D-049 服务化拆分）；
// 目录注入经 turn/start 触发、compaction/applied 补写（D-100 例外允许位，todo/goal 同款）；
// 派生会话不新增注入（fork / 侧问 / 子代理继承父账本前缀，skills.md §8④）——例外：子代理
// 工种白名单在场（header.subagent.skills）注入裁剪版目录 + skill 工具清单外拒绝（§7）。

import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext, type SkillSummary, type SkillsService } from "@henira/protocol";
import {
  catalogSinkFor,
  ensureCatalogBlock,
  SKILLS_CATALOG_SUBAGENT_KEY,
  SUBAGENT_CATALOG_INTRO,
} from "./catalog.js";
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
      const registry = new SkillsRegistry(roots, warn, () =>
        resolveRoots({ cwd, agentsHome, heniraHome, bundledDir }),
      );
      // 停机标记：关店竞态下 turn/start 的 fire-and-forget 注入不再撞已关账本（告警静音）。
      // effect(fn) 的 fn 是资源创建器（注册即执行），teardown 走返回的 Disposable
      let stopped = false;
      ctx.effect(() => {
        return () => {
          stopped = true;
        };
      });

      // ── 工具件：主会话与子代理都在册（子代理按父指引用名调用，skills.md §8④）；
      // 工种白名单在场 → 工具执行校验清单外拒绝（skills.md §7 强制位）。
      // header.subagent.skills 非数组（手改账本畸形数据）静默按无白名单处理——契约内不可达
      // （宿主唯一写入点恒写数组），fail-open 取舍：宁可多给知情也不因脏数据瘫痪工具 ──
      const whitelist = Array.isArray(header.subagent?.skills) ? header.subagent.skills : undefined;
      tools.register(makeSkillTool(registry, whitelist));

      // 压缩失效内容缓存（盲审整体审查 P1-1）：**所有会话形态**——技能正文以 tool/result
      // 进账本、是压缩单元，被摘要替换后去重缓存不清 = 该技能本会话永久取不回（回执谎称
      // 「正文在前文」）。不注入的派生会话同样覆盖（子代理正文同被压缩）。
      cx.events.onSerial("compaction/applied", () => {
        if (!stopped) registry.invalidateLoaded();
      });

      // ── 目录注入（skills.md §7 定稿三分支）：自主会话 = 全量清单；子代理带工种白名单 =
      // 裁剪版清单（知情位，子代理引导句）；其余派生（fork / 侧问 / 无白名单子代理）=
      // 不新增注入——父目录块随账本前缀继承（skills.md §8④）──
      const isDerived = header.subagent !== undefined || header.parentSession !== undefined;
      const installInjection = (
        listSkills: () => Promise<readonly SkillSummary[]>,
        intro?: string,
        /** 目录块 key：主会话全量块 = SKILLS_CATALOG_KEY；子代理裁剪块 = 独立 key（§7，
         *  盲审 P1-1——fork 前缀里的父全量块不再压制裁剪块写入与压缩补写） */
        sinkKey?: string,
      ): void => {
        const sink = catalogSinkFor(session, sinkKey);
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
            const skills = await listSkills();
            await ensureCatalogBlock(sink, currentTurn, skills, intro);
          } catch (err) {
            // 目录块缺席不阻断回合（todo/policy 同款软机制；缺口由警告暴露）
            warn(
              `failed to record skill catalog: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        };
        cx.events.on("turn/start", (payload: unknown) => {
          currentTurn = String((payload as { turn?: unknown }).turn ?? "");
        });
        // 注入挡在首个请求构建之前：pre-step waterfall 里 await（活体实锚：turn/start
        // fire-and-forget + 磁盘扫描慢，目录块曾落在 request/header 之后——首回合看不到
        // 目录；await 后 append 先于请求组装，todo P1 记账同构）
        cx.events.onWaterfall(
          "loop/pre-step",
          async (raw, next) => {
            const value = raw as { turn?: unknown };
            if (typeof value?.turn === "string" && value.turn !== "") currentTurn = value.turn;
            if (!stopped) await ensureCatalog();
            return next(value);
          },
          { name: "skills" },
        );
        // 压缩后目录块在场性重扫 + 缺席补写（D-100 例外允许位；serial await 保证在下一
        // 请求前落位）。因果真话（盲审整体审查 P2-2）：I-3 系统消息永不进压缩区间，现行
        // 压缩**不会**吞 keyed 块——此补写为防御性保险；真实可达场景是旧会话 resume 缺席
        // 补写，两者复用同一路径。内容缓存失效已由分支外的独立监听处理。
        cx.events.onSerial("compaction/applied", async () => {
          if (stopped) return;
          sink.invalidatePresent();
          await ensureCatalog();
        });
      };
      if (!isDerived) {
        installInjection(() => registry.list());
      } else if (whitelist !== undefined) {
        const trimmed = (await registry.list()).filter((skill) => whitelist.includes(skill.name));
        // 白名单拼错名给回音（盲审整体审查 P3-6，账实要真话）：静默丢弃 = 工种作者无感知
        const missing = whitelist.filter((name) => !trimmed.some((skill) => skill.name === name));
        if (missing.length > 0) {
          warn(`kind whitelist entries not found in catalog: ${missing.join(", ")}`);
        }
        // 过滤后空清单不注入（空目录无意义，与全量路径同口径）；强制位仍在工具执行
        if (trimmed.length > 0) {
          installInjection(
            async () => trimmed,
            SUBAGENT_CATALOG_INTRO,
            SKILLS_CATALOG_SUBAGENT_KEY,
          );
        }
      }

      return {
        list: () => registry.list(),
        get: (name) => registry.get(name),
        loadedHash: (name: string) => registry.loadedHash(name),
        invalidateLoaded: () => registry.invalidateLoaded(),
        refresh: () => registry.refresh(),
      };
    },
  };
}
