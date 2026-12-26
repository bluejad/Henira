// 通用卡（R178）：keyed 缝查不到官方卡 / meta 校验不过 / 第三方工具的三路兜底。
// 参数是键值表（扁平对象不露花括号），结果是文本/代码块；失败只给状态词不自动展开。

import {
  type CardProps,
  failureTitle,
  formatToolName,
  parseInput,
  slotPart,
  ToolRow as ToolRowChrome,
  tryFormatJson,
  useAwaitingApproval,
} from "@henira/ui-foundation";
import { toolGlyph } from "../tool-icons.js";

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return JSON.stringify(value, null, 2) ?? "";
}

function isFlatObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((item) => item === null || typeof item !== "object");
}

/** 参数区：扁平对象 = 两列键值表；嵌套对象/数组 = 格式化 JSON；空对象 = 一句无参数。 */
function ParameterBlock({
  input,
  emptyLabel,
}: {
  input: Record<string, unknown> | null;
  emptyLabel: string;
}) {
  if (input === null) return null;
  if (isFlatObject(input)) {
    const entries = Object.entries(input);
    if (entries.length === 0) {
      return <p className="henira-tool-empty">{emptyLabel}</p>;
    }
    return (
      <dl className="henira-param-list">
        {entries.map(([key, value]) => (
          <div key={key} className="henira-param-row">
            <dt>{key}</dt>
            <dd>{displayValue(value)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <pre className="henira-tool-pre is-args">{JSON.stringify(input, null, 2)}</pre>;
}

/** 无卡官方工具的行头主文案（2026-12-24 用户指认「Skill 不显示用了啥 skill」——read/bash
 *  有专属卡显示目标，这两件落通用卡却只有裸类别词）。窄表只认自家两件：skill 显示技能名、
 *  plugin_manager 显示 action（+id）；第三方未知工具仍只报工具名（ZCode 对未知工具不猜入参） */
function rowPrimary(name: string, input: Record<string, unknown> | null): string | undefined {
  if (name === "skill") {
    const value = input?.name;
    return typeof value === "string" && value !== "" ? value : undefined;
  }
  if (name === "plugin_manager") {
    const action = input?.action;
    if (typeof action !== "string" || action === "") return undefined;
    const id = input?.id;
    return typeof id === "string" && id !== "" ? `${action} ${id}` : action;
  }
  return undefined;
}

export function ToolView({ row, ctx }: CardProps): React.ReactNode {
  // D-109 零件槽：行 chrome 走槽上解析（第三方 replaceSlot("ui.row-chrome.tool-row")
  // 顶替、卸载回落官方件；展开体仍是本卡的）
  const ToolRow = slotPart(ctx, "ui.row-chrome.tool-row", ToolRowChrome);
  const awaiting = useAwaitingApproval(row.callId);
  const input = parseInput(row);
  const running = row.status === "running";
  const failed = row.status === "error" || row.output?.isError === true;
  const kind = formatToolName(row.name);
  const status = failed
    ? ctx.t("row.status.error")
    : running
      ? ctx.t("row.status.running")
      : ctx.t("tool.kind.done");
  return (
    <ToolRow
      icon={toolGlyph(row.name)}
      kindLabel={kind}
      primary={rowPrimary(row.name, input)}
      secondary={awaiting ? ctx.t("tool.kind.awaitingApproval") : running ? status : undefined}
      busy={running}
      canToggle={input !== null || row.output !== undefined}
      persistKey={`${ctx.sessionId ?? "none"}:${row.callId}`}
      rowTitle={row.name}
      status={failed ? status : undefined}
      statusTitle={failureTitle(row)}
    >
      <div className="henira-tool-card">
        {input !== null ? (
          <section className="henira-tool-section">
            <h4 className="henira-tool-label">{ctx.t("tool.params")}</h4>
            <ParameterBlock input={input} emptyLabel={ctx.t("tool.noParams")} />
          </section>
        ) : null}
        <section className="henira-tool-section">
          <h4 className="henira-tool-label">
            {failed ? ctx.t("tool.error") : ctx.t("tool.result")}
          </h4>
          {row.output !== undefined && row.output.content !== "" ? (
            <pre className={`henira-tool-pre is-output${failed ? " is-error" : ""}`}>
              {tryFormatJson(row.output.content) ?? row.output.content}
            </pre>
          ) : (
            <p className="henira-tool-empty">
              {running ? ctx.t("tool.waiting") : ctx.t("tool.noResult")}
            </p>
          )}
          {row.output?.truncated !== undefined ? (
            <p className="henira-tool-note" title={row.output.truncated.path}>
              {ctx.t("row.truncated")}
            </p>
          ) : null}
        </section>
      </div>
    </ToolRow>
  );
}
