// 派发卡（2026-12-04 十二修，用户拍板「一张脸全折叠」）：派发工具行（subagent /
// subagent_fork）在时间线**永远**渲染本卡——折着 = `状态盘 描述 工种 ›`（点行折/展，
// 与读文件/搜索行同一套行壳交互），展开 = 「调用结果」+「任务内容」。
// 数据双源：配对的 SubagentRow（start/settled 投影——状态盘/耗时/用量/子会话号/失败
// 信息，由轮布局并进来）+ ToolRow 自身（input 的 description/agent/prompt，output 的
// 派发失败原因）。此前两路各一张脸：成功换成旧单行卡、失败落通用卡画整墙参数——用户
// 指认「乱七八糟」，统一成这一张。
// 行面措辞不自造——调用结果/任务内容/已启动对位 [dsh]
// detail.recordedResult/field.task/receipt.started。
// 2026-12-05 十三修（用户逐条拍板）：收据块废「·」连行，改一行一词（状态/子会话/
// 任务名称/耗时/代号/工种/用量/失败信息）；状态行只记最新一笔——停止者词优先，运行
// 中=已启动、完结=终态词。按钮成组不拆。
// 2026-12-05 十四修（用户拍板「直接复用」）：卡核提取——时间线卡与右栏面板行同一份
// 代码同一批样式（旧面板 inline 单行皮退役）。旧教义「动作一击直达在右栏面板」随
// inline 皮一并退役：现在两处都是折叠卡、动作都在展开体。面板数据源（listSubagents
// → SubagentInfo）不带派发 prompt，「任务内容」节自动缺席，其余全同。
import type { SubagentInfo, SubagentRow, SubagentStatus, ToolRow } from "@henira/protocol";
import { formatTokens } from "@henira/ui-composer";
import type { WebPartContext } from "@henira/ui-foundation";
import {
  EyeGlyph,
  openSubagentTab,
  parseInput,
  StatusGlyph as StatusGlyphDefault,
  StopGlyph,
  type SubagentCardData,
  slotPart,
  str,
  ToolRow as ToolRowChrome,
} from "@henira/ui-foundation";
import { useState } from "react";
import { formatWorkDuration } from "./format.js";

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

/** 状态行取词（2026-12-05 十三修，用户拍板「一行一词·状态只记最新一笔」）：停止者词 >
 *  出错 > 终态词（已完成/已取消/已中断）> 运行中已启动（排队同）。有配对行才谈状态，
 *  无 = 未启动（派发被拒）。停止者词表（用户/模型/服务收尾）取自 stoppedBy 短词。 */
function stateWord(
  partner: SubagentCardData | undefined,
  status: SubagentStatus,
  t: (key: string) => string,
): string {
  if (partner === undefined) return t("subagent.dispatch.notStarted");
  if (partner.stoppedBy !== undefined) return t(`subagent.stoppedBy.${partner.stoppedBy}`);
  if (status === "error") return t("subagent.status.error");
  if (status === "completed") return t("subagent.status.completed");
  if (status === "cancelled") return t("subagent.status.cancelled");
  if (status === "interrupted") return t("subagent.status.interrupted");
  return t("subagent.dispatch.started"); // running / queued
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
      {open ? <pre className="henira-tool-pre is-output">{text}</pre> : null}
    </div>
  );
}

/** 卡核（十四修）：数据全部由入参给定，时间线与面板各配一个薄适配器——
 *  折面（ToolRowChrome：状态盘/描述/工种）+ 展开体（收据一行一词 + 动作排 + 任务内容）
 *  两处一像素不差。prompt 为空串 = 不渲染任务内容节（面板数据源无 prompt）。 */
function SubagentDispatchCardBody({
  ctx,
  status,
  partner,
  description,
  kind,
  code,
  prompt,
  failReason,
  persistKey,
  rowTitle,
}: {
  ctx: WebPartContext;
  status: SubagentStatus;
  partner: SubagentCardData | undefined;
  description: string;
  kind: string;
  code: string;
  prompt: string;
  failReason: string | undefined;
  persistKey: string;
  rowTitle: string;
}): React.ReactNode {
  const [stopError, setStopError] = useState<string | null>(null);
  // D-109 零件槽：行 chrome 与状态盘走槽上解析（第三方 replaceSlot 顶替、卸载回落官方件）
  const ToolRowChromePart = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const StatusGlyph = slotPart(ctx, "ui.status-glyph", StatusGlyphDefault);
  const active = status === "running" || status === "queued";
  const usage = partner?.usage;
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
  // 收据块字段行（十三修）：不再有「·」连行——一行一词，顺序
  // 状态 → 子会话 → 描述 → 耗时 → 代号 → 工种 → 用量 → 失败信息（用户逐条拍板）
  const fields: Array<[string, string]> = [];
  fields.push([ctx.t("subagent.dispatch.status"), stateWord(partner, status, ctx.t)]);
  if (partner !== undefined && partner.childSessionId !== "") {
    fields.push([ctx.t("subagent.dispatch.child"), partner.childSessionId]);
  }
  if (description !== "") {
    fields.push([ctx.t("subagent.dispatch.description"), description]);
  }
  if (partner?.durationMs !== undefined) {
    fields.push([
      ctx.t("subagent.dispatch.duration"),
      formatWorkDuration(partner.durationMs, ctx.t) ?? "",
    ]);
  }
  if (code !== "") fields.push([ctx.t("subagent.dispatch.code"), code]);
  if (kind !== "") fields.push([ctx.t("subagent.dispatch.kind"), kind]);
  if (usage !== undefined) {
    fields.push([
      ctx.t("subagent.dispatch.usage"),
      `${formatTokens(usage.inputTokens ?? 0)}→${formatTokens(usage.outputTokens ?? 0)}`,
    ]);
  }
  if (failReason !== undefined) {
    fields.push([ctx.t("subagent.dispatch.failInfo"), failReason]);
  }
  return (
    <div className="henira-subagent-dispatch">
      <ToolRowChromePart
        icon={<StatusGlyph status={status} ctx={ctx} />}
        kindLabel={description}
        primary={kind !== "" ? kind : undefined}
        busy={active}
        persistKey={persistKey}
        rowTitle={rowTitle}
      >
        <div className="henira-tool-card">
          <section className="henira-tool-section">
            <h4 className="henira-tool-label">{ctx.t("subagent.dispatch.receipt")}</h4>
            <dl className="henira-param-list">
              {fields.map(([label, value]) => (
                <div key={label} className="henira-param-row">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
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
          {prompt !== "" ? (
            <section className="henira-tool-section">
              <NestedTask label={ctx.t("subagent.dispatch.task")} text={prompt} />
            </section>
          ) : null}
        </div>
      </ToolRowChromePart>
    </div>
  );
}

/** 时间线适配器：ToolRow（派发参数/派发失败原因）+ 配对 SubagentRow → 卡核 */
export function SubagentDispatchCard({
  row,
  ctx,
  partner,
}: {
  row: ToolRow;
  ctx: WebPartContext;
  partner?: SubagentRow;
}): React.ReactNode {
  const input = dispatchInput(row);
  const status: SubagentStatus = partner?.status ?? statusWithoutPartner(row);
  const description = partner?.description || input?.description || row.name;
  const kind = partner?.agent || input?.agent || "";
  const failReason =
    partner?.error ??
    (partner === undefined && row.output?.content ? row.output.content : undefined);
  return (
    <SubagentDispatchCardBody
      ctx={ctx}
      status={status}
      partner={partner}
      description={description}
      kind={kind}
      code={partner?.name || input?.name || ""}
      prompt={input?.prompt ?? ""}
      failReason={failReason}
      persistKey={`${ctx.sessionId ?? ""}:${row.callId}`}
      rowTitle={row.name}
    />
  );
}

/** 面板适配器（十四修）：右栏「子代理」面板行 = 本卡（SubagentInfo → 卡核）。
 *  durationMs 从 startedAt/endedAt 现算；persistKey 挂 `:panel:` 命名空间，
 *  折叠记忆与时间线互不串。 */
export function SubagentPanelCard({
  ctx,
  agent,
}: {
  ctx: WebPartContext;
  agent: SubagentInfo;
}): React.ReactNode {
  const partner: SubagentCardData = {
    childSessionId: agent.childSessionId,
    name: agent.name,
    agent: agent.agent,
    description: agent.description,
    status: agent.status,
    usage: agent.usage,
    durationMs:
      agent.startedAt !== undefined && agent.endedAt !== undefined
        ? agent.endedAt - agent.startedAt
        : undefined,
    stoppedBy: agent.stoppedBy,
    truncated: agent.truncated,
    error: agent.error,
  };
  const key = agent.childSessionId !== "" ? agent.childSessionId : agent.name;
  return (
    <SubagentDispatchCardBody
      ctx={ctx}
      status={agent.status}
      partner={partner}
      description={agent.description || agent.name}
      kind={agent.agent}
      code={agent.name}
      prompt="" // 面板数据源不带派发 prompt——任务内容节自动缺席
      failReason={undefined} // 失败信息走 partner.error
      persistKey={`${ctx.sessionId ?? ""}:panel:${key}`}
      rowTitle={agent.name}
    />
  );
}
