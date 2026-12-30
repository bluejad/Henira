// plugin-manager（M7 / D-105 决定 2；D-111 放行卡）：插件管理件——会话内受控管理工具面。
// 占无名槽（不提供服务，inject pluginAdmin + tools + session + interaction；D-049 工具件
// 形状，fs-tools 同款）。能力全部住宿主 pluginAdmin 缝（server registry / sdk runtime 同一
// 实现伺候 REST 与工具两调用方）；自保护（管理件不可被自己停用/卸载/换版）由宿主
// OFFICIAL_PLUGIN_IDS 承担。子 harness 不装配本件（#baseDefinitions child 排除——子代理
// 不管理插件，§14 结构锁同款）。内容槽刷新（⑦ 装了就生效轻档）住宿主缝：装成功宿主刷
// 全部在订会话读者件并等完才回执（2026-12-22 审查批双刷收口——工具面不自刷）。
// D-111 §5.1：本件还做两件——①approval/request 缝监听器：install/confirm 免薄审批（拷贝
// 无执行、真门 = 工具内放行卡；deny 规则与凭据硬拒在缝前仍胜），ask 模式下用户全程只见
// 一张卡；②回合开头扫待放行面主动挂卡（决定 5 漂移主动可见，非阻塞不挡回合）。

import { randomUUID } from "node:crypto";
import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext } from "@henira/protocol";
import { pluginManagerTool } from "./tool.js";

/** 判定链缝值（结构镜像 approval chain 的 GateVerdict——不拖依赖，字段漂移由 typecheck
 *  在 approval 侧锁） */
interface SeamVerdict {
  tool: string;
  args: unknown;
  verdict: string;
}

const RELEASE_REASON =
  "插件代码放行确认：批准后该包的引擎/钩子/MCP 全部生效；拒绝则保持待确认（不可用）";

/** 官方插件管理件（M7）：工具面单件 */
export function pluginManagerPlugin(): ServiceDefinition {
  return {
    inject: ["tools", "pluginAdmin", "session", "interaction"],
    start(ctx) {
      const cx = asHeniraContext(ctx);
      const admin = cx.get("pluginAdmin");
      const tools = cx.get("tools");
      const session = cx.get("session");
      const interaction = cx.get("interaction");
      // 当前回合跟踪（ask_user 同款：放行卡落账要 turn/step）
      let current: { turn: string; step: number } | undefined;
      ctx.events.on("step/start", (payload: unknown) => {
        const p = payload as { turn: string; step: number };
        current = { turn: p.turn, step: p.step };
      });
      // D-111 §5.1 决定 5：漂移主动可见——回合开头扫一遍待放行面（awaiting-confirm 引擎
      // 件；加载中包的钩子/MCP 尾巴由 install/confirm 流程的卡覆盖），有就**非阻塞**挂卡：
      // 不挡回合推进，答案落账、批准写放行记录。每段 awaiting 幕（id@version）本会话只
      // 弹一次（弹过不再骚扰——拒了就保持不可用，想用再跟 AI 说一声）。
      const popped = new Set<string>();
      const raisePendingReleases = async (turn: string): Promise<void> => {
        for (const p of (await admin.snapshot()).plugins) {
          if (p.state !== "awaiting-confirm") continue;
          const key = `${p.id}@${p.version}`;
          if (popped.has(key)) continue;
          try {
            const preview = await admin.releasePreview(p.id);
            if (preview === undefined) continue;
            const requestId = randomUUID();
            const args = { action: "release", pack: preview };
            await session.append({
              type: "approval/asked",
              data: {
                turn,
                step: 0,
                requestId,
                // 账本校验要求 callId（R202/D-085，与工具路同规）；主动挂卡无真调用 id，
                // requestId 充位（活体实锚 2026-12-29：缺它整条扫描静默死——append 抛
                // EventDataInvalidError 被外层吞，且 popped 已记位连坐后续回合永不重试）
                callId: requestId,
                tool: "plugin_manager",
                argsDigest: `release ${preview.id}@${preview.version}`,
                args,
                reason: RELEASE_REASON,
              },
            });
            // 去重位在落账成功后记（append 抛错不污染——下一回合还能重试）
            popped.add(key);
            void interaction
              .ask({
                kind: "approval",
                requestId,
                toolName: "plugin_manager",
                args,
                reason: RELEASE_REASON,
              })
              .then(async (answer) => {
                // 裁决词表（protocol DECISIONS）：allowed-once = 批准
                const wire = answer.kind === "approval" ? answer.decision : "cancelled";
                let decision: "allowed-once" | "rejected" | "cancelled" | "unavailable" =
                  wire === "allowed-once"
                    ? "allowed-once"
                    : wire === "rejected" || wire === "unavailable"
                      ? "rejected"
                      : "cancelled";
                // 落账顺序=先放行后 decided（批旧放新防线，2026-12-30 审查 P1）：release
                // 内部现扫核对卡上预览，不符 fail-closed——允许未兑现按 unavailable 落，
                // 新版本下一回合按新 id@version key 重弹新内容卡
                if (wire === "allowed-once") {
                  try {
                    const receipt = await admin.release(p.id, preview);
                    if (
                      receipt.application !== "applied" &&
                      receipt.application !== "already-installed"
                    ) {
                      decision = "unavailable";
                    }
                  } catch (err) {
                    console.warn(
                      `[plugin-manager] 待放行落账失败 ${p.id}@${p.version}: ${err instanceof Error ? err.message : String(err)}`,
                    );
                    decision = "unavailable";
                  }
                }
                await session.append({
                  type: "approval/decided",
                  data: {
                    turn,
                    step: 0,
                    requestId,
                    callId: requestId,
                    decision,
                  },
                });
              })
              .catch((err) => {
                // decided 落账失败不静默（同族静默吞曾把账本校验错误藏两周）——告警留痕；
                // 升级过的包下一回合按新 id@version key 重弹（同版本原地漂移的极端场景
                // 不重弹，逃生口=跟 AI 说一声走 confirm 路拿新卡）
                console.warn(
                  `[plugin-manager] 待放行应答落账失败 ${p.id}@${p.version}: ${err instanceof Error ? err.message : String(err)}`,
                );
              });
          } catch (err) {
            // 单包失败不挡回合也不拦其余包——告警留痕（静默吞曾把账本校验错误藏了两周）
            console.warn(
              `[plugin-manager] 待放行挂卡失败 ${p.id}@${p.version}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      };
      ctx.events.on("turn/start", (payload: unknown) => {
        const p = payload as { turn: string };
        current = { turn: p.turn, step: 0 };
        // 扫描路兜底 catch：raisePendingReleases 整体（snapshot 在逐包 try 之外）抛错
        // 不能成未处理拒绝——告警留痕，下一回合照常重扫
        raisePendingReleases(p.turn).catch((err) => {
          console.warn(
            `[plugin-manager] 待放行扫描失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      });
      // D-111 §5.1 决定 3/4：install/confirm/restore-defaults 免薄审批——缝上短路 allow
      // （不调 next = 否决下游），工具内放行卡是唯一人类放行点（恢复默认 = install 的批量
      // 形态，缺件才装、引擎件放行卡照旧接管）；enable/disable/remove 照旧走答卡。
      // 凭据硬拒 / deny 规则在缝之前，不受本监听器影响。
      ctx.events.onWaterfall<SeamVerdict>("approval/request", (value, next) => {
        const action = (value.args as { action?: string } | undefined)?.action;
        if (
          value.tool === "plugin_manager" &&
          (action === "install" || action === "confirm" || action === "restore-defaults")
        ) {
          return { ...value, verdict: "allow" };
        }
        return next(value);
      });
      tools.register(
        pluginManagerTool(admin, {
          appendEvent: async (event) => {
            await session.append(event);
          },
          ask: (req, signal) => interaction.ask(req, signal),
          position: () => current,
        }),
      );
    },
  };
}
