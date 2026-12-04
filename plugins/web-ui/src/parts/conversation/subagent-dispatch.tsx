// 派发卡（2026-12-04 十二修，用户拍板「一张脸全折叠」）：派发工具行（subagent /
// subagent_fork）在时间线**永远**渲染本卡——折着 = `状态盘 描述 工种 ›`（点行折/展，
// 与读文件/搜索行同一套行壳交互），展开 = 「调用结果」+「任务内容」。
// 数据双源：配对的 SubagentRow（start/settled 投影——状态盘/耗时/用量/子会话号/失败
// 信息，由轮布局并进来）+ ToolRow 自身（input 的 description/agent/prompt，output 的
// 派发失败原因）。此前两路各一张脸：成功换成旧单行卡、失败落通用卡画整墙参数——用户
// 指认「乱七八糟」，统一成这一张。动作（👁/⏹）住展开体：主时间线行是纯折叠行，看/停
// 的一击直达在右栏面板（dsh 分工：对话行只读、动作住侧栏）。行面措辞不自造——
// 调用结果/任务内容/已启动对位 [dsh] detail.recordedResult/field.task/receipt.started。
import type { SubagentRow, SubagentStatus, ToolRow } from "@henira/protocol";
import { useState } from "react";
import type { WebPartContext } from "../../types.js";
import { formatTokens } from "../context-usage.js";
import { EyeGlyph, StopGlyph } from "../icons.js";
import { ToolRow as ToolRowChrome } from "../row-chrome.js";
import { parseInput, str } from "../tool-cards/shell.js";
import { formatWorkDuration } from "./format.js";
import { openSubagentTab, StatusGlyph } from "./subagent.js";

/** input 解析（容错：arguments 缺失/坏 JSON → null，行面回落 wire 名） */
function dispatchInput(
  row: ToolRow,
): { description: string; agent: string; prompt: string; name: string } | null {
  const input = parseInput(row);
  if (input === null) return null;
  return {
    description: str(input.description) ?? "",
    agent: str(input.agent) ?? "",
    prompt: str(input.prompt) ?? "",
    name: str(input.name) ?? "",
  };
}

/** 无配对行时从工具行自身推状态：派发即返回（后台 job），行壳 running=还在派发、
 *  isError=派发被拒；其余 = 已派发但 start 行缺失（理论不可达，按完成画不吓人） */
function statusWithoutPartner(row: ToolRow): SubagentStatus {
  if (row.status === "running") return "running";
  if (row.status === "error" || row.output?.isError === true) return "error";
  return "completed";
}

/** 展开体里的嵌套小折叠（任务内容）： prompt 动辄二十行，默认收着（dsh field.task 同款） */
function NestedTask({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="henira-subagent-nested">
      <button
        type="button"
        className="henira-subagent-nested-head"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {label}
        <span className={`henira-subagent-nested-caret${open ? " is-open" : ""}`}>▸</span>
      </button>
      {open ? <pre className="henira-tool-pre">{text}</pre> : null}
    </div>
  );
}

export function SubagentDispatchCard({
  row,
  ctx,
  partner,
}: {
  row: ToolRow;
  ctx: WebPartContext;
  partner?: SubagentRow;
}): React.ReactNode {
  const [stopError, setStopError] = useState<string | null>(null);
  const input = dispatchInput(row);
  const status: SubagentStatus = partner?.status ?? statusWithoutPartner(row);
  const active = status === "running" || status === "queued";
  const description = partner?.description || input?.description || row.name;
  const kind = partner?.agent || input?.agent || "";
  const usage = partner?.usage;
  const failReason =
    partner?.error ??
    (partner === undefined && row.output?.content ? row.output.content : undefined);
  const openable =
    ctx.client.readSubagentSnapshot !== undefined &&
    ctx.sessionId !== null &&
    (partner?.childSessionId ?? "") !== "";
  const stoppable = active && ctx.client.interruptSubagent !== undefined && ctx.sessionId !== null;
  const stop = (): void => {
    setStopError(null);
    void ctx.client
      .interruptSubagent?.(ctx.sessionId as string, partner?.childSessionId as string)
      .then((res) => {
        if (res.ok !== true) setStopError(ctx.t("subagent.stopFailed"));
      })
      .catch((err: unknown) => {
        setStopError(err instanceof Error ? err.message : String(err));
      });
  };
  const statusWord =
    partner?.stoppedBy !== undefined
      ? ctx.t(`subagent.stoppedBy.${partner.stoppedBy}`)
      : status === "error"
        ? ctx.t("subagent.status.error")
        : "";
  // 调用结果首行：有配对行 = 已启动 · 子会话 …（· 状态词）；无 = 未启动 —— 原因
  const stateLine =
    partner === undefined
      ? `${ctx.t("subagent.dispatch.notStarted")}${failReason ? ` —— ${failReason}` : ""}`
      : [
          ctx.t("subagent.dispatch.started"),
          partner.childSessionId !== ""
            ? `${ctx.t("subagent.dispatch.child")} ${partner.childSessionId}`
            : null,
          statusWord !== "" ? statusWord : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");
  const fields: Array<[string, string]> = [];
  if (partner?.durationMs !== undefined) {
    fields.push([
      ctx.t("subagent.dispatch.duration"),
      formatWorkDuration(partner.durationMs, ctx.t) ?? "",
    ]);
  }
  const code = partner?.name || input?.name;
  if (code) fields.push([ctx.t("subagent.dispatch.code"), code]);
  if (kind !== "") fields.push([ctx.t("subagent.dispatch.kind"), kind]);
  if (usage !== undefined) {
    fields.push([
      ctx.t("subagent.dispatch.usage"),
      `${formatTokens(usage.inputTokens ?? 0)}→${formatTokens(usage.outputTokens ?? 0)}`,
    ]);
  }
  if (partner !== undefined && failReason !== undefined) {
    fields.push([ctx.t("subagent.dispatch.failInfo"), failReason]);
  }
  return (
    <div className="henira-subagent-dispatch">
      <ToolRowChrome
        icon={<StatusGlyph status={status} ctx={ctx} />}
        kindLabel={description}
        primary={kind !== "" ? kind : undefined}
        busy={active}
        persistKey={`${ctx.sessionId ?? ""}:${row.callId}`}
        rowTitle={`${row.name} (${row.callId})`}
      >
        <div className="henira-tool-card">
          <section className="henira-tool-section">
            <h4 className="henira-tool-label">{ctx.t("subagent.dispatch.receipt")}</h4>
            <p className="henira-subagent-receipt">{stateLine}</p>
            {fields.length > 0 ? (
              <dl className="henira-param-list">
                {fields.map(([label, value]) => (
                  <div key={label} className="henira-param-row">
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {openable || stoppable ? (
              <div className="henira-subagent-body-actions">
                {openable ? (
                  <button
                    type="button"
                    className="henira-subagent-body-action"
                    onClick={() => {
                      if (ctx.sessionId === null) return;
                      openSubagentTab(
                        ctx,
                        partner?.childSessionId as string,
                        partner?.name || code || "",
                        description,
                      );
                    }}
                  >
                    <EyeGlyph size={12} />
                    {partner?.status === "interrupted"
                      ? ctx.t("subagent.openResumable")
                      : ctx.t("subagent.open")}
                  </button>
                ) : null}
                {stoppable ? (
                  <button
                    type="button"
                    className="henira-subagent-body-action henira-subagent-body-action--stop"
                    aria-label={ctx.t("subagent.stop")}
                    onClick={stop}
                  >
                    <StopGlyph size={12} />
                    {ctx.t("subagent.stop")}
                  </button>
                ) : null}
              </div>
            ) : null}
            {stopError !== null ? <div className="henira-subagent-error">{stopError}</div> : null}
          </section>
          {input?.prompt ? (
            <section className="henira-tool-section">
              <NestedTask label={ctx.t("subagent.dispatch.task")} text={input.prompt} />
            </section>
          ) : null}
        </div>
      </ToolRowChrome>
    </div>
  );
}
