// 续跑驱动器（goal.md §4）：`loop/idle` 边沿投轮（唯一常规触发点）+ goal/changed 自查
// （UI resume 后可能全闲；edit 上调预算后继续）+ queue/changed 过期条目清理。
// 投轮幂等：armed + active + 链死（isBusy=false）+ 未冻结 + 无在队轮条目，五条缺一不投。
// 预算耗尽 → `block{round-limit}`（dsh driver index.ts:182-188 同构）。

import type { HeniraContext } from "@henira/protocol";
import { GOAL_ROUND_SOURCE } from "@henira/protocol";
import { renderGoalRoundPrompt } from "./prompt.js";
import type { GoalRuntimeDeps } from "./service.js";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 过期 goal-round 条目清理（goal.md §4 投递时校验）：入队后目标可能已变（pause /
 *  block / clear / edit / 预算耗尽）——相位非 active、goalId 换代、CAS revision 过期、
 *  轮序错位，四者任一即 remove（不进场）。text 滞后一轮可接受（edit 人类回合内做，
 *  进场轮的账本快照已是新文本；goal.md §9 #7）。`queue/changed` 与 `goal/changed`
 *  双触发；`GoalService.pause` 也在 abort 前 await 它（先清过期自动轮再停轮，v2.1）。 */
export async function sweepStaleGoalRounds(
  deps: Pick<GoalRuntimeDeps, "loop" | "view" | "warn">,
): Promise<void> {
  const view = deps.view();
  for (const entry of deps.loop.pending()) {
    if (entry.kind !== "goal-round") continue;
    const stale =
      view === undefined ||
      view.phase !== "active" ||
      entry.goalId !== view.goalId ||
      entry.goalRevision !== view.revision ||
      entry.round !== view.roundsStarted + 1;
    if (!stale) continue;
    try {
      const removed = await deps.loop.remove(entry.id, { by: "plugin-goal" });
      if (removed) deps.warn(`discarded stale goal-round entry (round ${entry.round ?? "?"})`);
    } catch (err) {
      deps.warn(`failed to discard stale goal-round entry: ${messageOf(err)}`);
    }
  }
}

export function installDriver(deps: GoalRuntimeDeps, events: HeniraContext["events"]): void {
  const sweepQueue = (): Promise<void> => sweepStaleGoalRounds(deps);

  // 重入闸（评审批 I-5）：loop/idle 与 goal/changed 双触发在 promptSnapshot 的 await
  // 窗口交错会双投同一轮（两条 drive 同时过 isBusy/pending 检查）——在飞标志串行化。
  let driving = false;
  const drive = async (): Promise<void> => {
    if (driving) return;
    driving = true;
    try {
      await driveOnce();
    } finally {
      driving = false;
    }
  };

  const driveOnce = async (): Promise<void> => {
    const view = deps.view();
    if (!deps.isArmed() || view === undefined || view.phase !== "active") return;
    // 全闲判定（D-092 一条 FIFO）：链在跑（含回合间空窗）/ 冻结 / 队列有待冲条目——都不投
    if (deps.loop.isBusy() || deps.loop.paused() || deps.loop.pending().length > 0) return;
    // 预算熔断（dsh 同构）：耗尽即 block，不投轮——resume 须先 edit 上调
    if (view.roundsStarted >= view.maxRounds) {
      try {
        await deps.service.block(
          { goalId: view.goalId, revision: view.revision },
          {
            code: "round-limit",
            message: `Goal reached its configured limit of ${view.maxRounds} rounds.`,
          },
          "engine",
        );
      } catch (err) {
        deps.warn(`round-limit block failed: ${messageOf(err)}`);
      }
      return;
    }
    // 在飞守卫（goal.md §4，评审批 I-5）：投轮前确认当前目标最后一条 goal-round 回合已
    // 收尾（其账本之后有 turn/end）——loop/idle 与 goal/changed 双触发在 promptSnapshot
    // 的 await 窗口交错时会双投同一轮，错序条目进场 = fold 停驻（「语义损失一轮」的
    // 登记前提是错序不进场）。无 goal-round 历史（新目标）→ 无在飞轮，放行。
    const events = deps.session.events();
    let lastRoundSeq = -1;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      if (
        event.type === "user/message" &&
        (event.data as { source?: string; goalId?: string }).source === "goal-round" &&
        (event.data as { goalId?: string }).goalId === view.goalId
      ) {
        lastRoundSeq = event.seq;
        break;
      }
    }
    if (
      lastRoundSeq >= 0 &&
      !events.some((event) => event.seq > lastRoundSeq && event.type === "turn/end")
    ) {
      return;
    }
    const round = view.roundsStarted + 1;
    const snapshot = await deps.promptSnapshot();
    try {
      // D-045 唯一投递：忙时入队（本路径已排除）、闲时直接开新回合；冻结只入队不解冻
      // 在 loop.send 的 goal-round 分派里（点火权纪律，loop.md §1 末）
      await deps.loop.send(renderGoalRoundPrompt(view, round), {
        source: GOAL_ROUND_SOURCE,
        goalId: view.goalId,
        round,
        goalRevision: view.revision,
        ...(snapshot?.modelId !== undefined ? { modelId: snapshot.modelId } : {}),
        ...(snapshot?.reasoningEffort !== undefined
          ? { reasoningEffort: snapshot.reasoningEffort }
          : {}),
        ...(snapshot?.permissionMode !== undefined
          ? { permissionMode: snapshot.permissionMode }
          : {}),
      });
    } catch (err) {
      deps.warn(`could not queue goal round ${round}: ${messageOf(err)}`);
    }
  };

  // 触发一：全闲边沿（回合收尾 + 队空 + 未冻结）——常规投轮点
  events.on("loop/idle", () => {
    void drive();
  });
  // 触发二：目标变更自查（UI resume 全闲点火 / edit 上调预算继续；幂等——条件不满足即返回）
  events.on("goal/changed", () => {
    // 过期条目清理此前只挂 queue/changed（goal.md §4 口径是双触发）——补上 goal/changed：
    // pause/clear/edit 后残留的自动轮在下一拍 queue 变化前就应摘掉（v2.1）。
    void sweepQueue();
    void drive();
  });
  // 触发三：队列变更 → 过期条目清理
  events.on("queue/changed", () => {
    void sweepQueue();
  });
}
