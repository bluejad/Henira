// 目录注入（skills.md §3）：首回合恰一次 `system/message key="skills/catalog"`
// （一次性常驻系统块，session.md §4 允许位；loop/base、todo/policy、goal/policy 同模式）；
// 压缩覆盖目录块 → compaction/applied 后补写恰一次；旧会话 resume 缺席补写一次
// （D-100 例外允许位，goal/policy「缺席补写一次」同款）。清单为空 → 不注入（空目录无意义）。

import type { SessionService, SkillSummary } from "@henira/protocol";

export const SKILLS_CATALOG_KEY = "skills/catalog";

/** 子代理裁剪版目录的独立 key（skills.md §7，盲审 P1-1）：与主目录并存不互相压制——
 *  fork 子会话前缀里的父全量块（SKILLS_CATALOG_KEY）不再挡住裁剪块写入与补写 */
export const SKILLS_CATALOG_SUBAGENT_KEY = "skills/catalog.subagent";

const CATALOG_INTRO =
  "The following skills are available. Before acting on a task that names or clearly " +
  "matches one, call the skill tool with its exact name to load the full instructions " +
  "first, then follow them.";

/** 子代理裁剪版目录引导句（skills.md §7 知情位）：声明清单内技能 + 越权拒绝预告 */
export const SUBAGENT_CATALOG_INTRO =
  "This subagent can only load the following skills; requests for any other skill will be " +
  "denied. Before acting on a task that names or clearly matches one, call the skill tool " +
  "with its exact name to load the full instructions first, then follow them.";

/** 目录描述渲染截断 500 码点（dsh 同值；frontmatter 校验上限 1024 是另一道闸） */
export function truncateCatalogDescription(text: string, limit = 500): string {
  const chars = [...text];
  if (chars.length <= limit) return text;
  return `${chars.slice(0, limit).join("")}…`;
}

/** `<available_skills>` 目录正文（dsh 渲染口径：`- \`name\`: description`；名字/描述出壳面即转义前的原文——
 *  壳本身是普通 Markdown 列表不是 XML 标签，无需转义；转义发生在 skill 工具的 skill_content 壳上） */
export function renderCatalogBody(
  skills: readonly SkillSummary[],
  intro: string = CATALOG_INTRO,
): string {
  const lines = skills.map((skill) => {
    const description = truncateCatalogDescription(skill.description);
    return `- \`${skill.name}\`: ${description}${
      skill.whenToUse !== undefined ? ` (${skill.whenToUse})` : ""
    }`;
  });
  return `${intro}\n\n<available_skills>\n${lines.join("\n")}\n</available_skills>`;
}

export interface CatalogSink {
  appendSystemBlock(turn: string, content: string): Promise<void>;
  hasCatalogBlock(): boolean;
}

/** 缺席补写：账本里没有 skills/catalog 块（首回合 / 压缩吞块 / 旧会话 resume）→ 恰一次补上。
 *  有界并发：调用方串行触发（turn/start 与 compaction/applied 不并发——pre-step 与压缩收尾
 *  皆在回合管线内），此处仍以「append 前再查一次在场」兜住竞态。 */
export async function ensureCatalogBlock(
  sink: CatalogSink,
  turn: string,
  skills: readonly SkillSummary[],
  /** 引导句：自主会话主句（缺省）/ 子代理裁剪版子句（SUBAGENT_CATALOG_INTRO，skills.md §7） */
  intro: string = CATALOG_INTRO,
): Promise<void> {
  if (skills.length === 0) return; // 空清单不注入（todo「空清单不注入」同口径）
  if (sink.hasCatalogBlock()) return;
  await sink.appendSystemBlock(turn, renderCatalogBody(skills, intro));
}

/** 适配 SessionService 的 sink（追加 system/message + 在场检查）。
 *  key 可参数化：子代理裁剪块用独立 key（SKILLS_CATALOG_SUBAGENT_KEY，skills.md §7）——
 *  fork 子会话的账本前缀带着父的全量块（key=skills/catalog），若裁剪块复用同名 key，
 *  hasCatalogBlock 检到父块即跳写 = 知情位静默失效（盲审 P1-1）；独立 key 后父子并存、
 *  「子块在后更具体」成立，压缩补写同 key 不受父块干扰。 */
export function catalogSinkFor(
  session: SessionService,
  key: string = SKILLS_CATALOG_KEY,
): CatalogSink {
  return {
    async appendSystemBlock(turn, content) {
      await session.append({
        type: "system/message",
        data: { turn, step: 0, content, key },
      });
    },
    hasCatalogBlock() {
      return session
        .events()
        .some(
          (event) =>
            event.type === "system/message" && (event.data as { key?: unknown }).key === key,
        );
    },
  };
}
