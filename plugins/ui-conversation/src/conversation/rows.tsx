// 行级视图（R177 重做）：RowView 分发 + user/assistant/error 行；样式走 CSS 类
//（中间区零内联布局样式——参照实现 层级：正文裸排、用户右气泡、错误语义底）。
import {
  type AssistantRow,
  type CompactionRow,
  type ErrorRow,
  type GoalRoundRow,
  LLM_ERROR_CONTEXT_OVERFLOW,
  LLM_ERROR_EMPTY_COMPLETION,
  LLM_STREAM_IDLE_TIMEOUT_CODE,
  type Row,
  type SubagentRow,
  type UserRow,
} from "@henira/protocol";
import { attachmentTypeLabel, isImageRef, MessageImagesGallery } from "@henira/ui-attachment";
import { formatTokens, tokenSpans } from "@henira/ui-composer";
import type { ConversationImagesView, WebPartContext } from "@henira/ui-foundation";
import {
  CaretDownGlyph,
  CopyButton as CopyButtonDefault,
  FileGlyph,
  FolderGlyph,
  Pill,
  slotPart,
  TargetGlyph,
} from "@henira/ui-foundation";
import { memo, useState } from "react";
import { formatTurnClock } from "./format.js";
import { ReasoningView } from "./reasoning.js";
import { NoticeView, SubagentCardView } from "./subagent.js";
import { ToolRowView } from "./tool-row.js";

/**
 * 用户行 `/token` 高亮渲染（commands.md §3 提交 2″ 三次修订）：独立 `/词` 染主题强调色，
 * 其余文本保持转义文本节点（commands.md §6 精神——不进 dangerouslySetInnerHTML）。
 * 形状判定与提交扫描同源（前边界 = 行首/空白）；是否在表不做渲染判定（表随会话目录，
 * 视觉层误染无害，识别以提交查表为准）。形状源 = slash-tokens.tokenSpans（§3 条 9：
 * 输入面装饰与气泡同一函数，杜绝两处口径漂移）。
 */
export function renderUserText(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  for (const span of tokenSpans(text)) {
    if (span.start > last) nodes.push(text.slice(last, span.start));
    nodes.push(
      <span key={`t${span.start}`} className="henira-user-token">
        {text.slice(span.start, span.end)}
      </span>,
    );
    last = span.end;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const RowView = memo(
  function RowView({
    row,
    ctx,
    skipReasoning,
    partner,
  }: {
    row: Row;
    ctx: WebPartContext;
    skipReasoning?: boolean;
    /** 派发卡数据伙伴（subagent/start 行，仅派发工具行携带——轮布局并进来） */
    partner?: SubagentRow;
  }): React.ReactNode {
    switch (row.kind) {
      case "user":
        return <UserView row={row} ctx={ctx} />;
      case "assistant":
        return <AssistantView row={row} ctx={ctx} skipReasoning={skipReasoning} />;
      case "tool":
        return <ToolRowView row={row} ctx={ctx} partner={partner} />;
      case "approval":
        // 官方对话流不渲染审批痕迹（参照实现的行模型无 approval 行；pending 在输入区 dock，
        // settled 后数据仍留在 store，自定义 conversation 区域可自行消费）。
        return null;
      case "question":
        // 提问行同理不进正文流：挂起卡在输入区 dock，痕迹由 ask_user 工具卡承载（R184）
        return null;
      case "compaction":
        return <CompactionView row={row} ctx={ctx} />;
      case "subagent":
        // 子代理行（旧卡兜底）：正常派发的 start 行已被派发卡消费、不到这里——只有
        // 无配对工具行的异常边（如 fork 复制缺半边）才走本卡，防丢呈现
        return <SubagentCardView row={row} ctx={ctx} />;
      case "notice":
        // 结算通知行（M5 批 1）：系统提示样式；user/message（subagent-settled）不投影
        return <NoticeView row={row} ctx={ctx} />;
      case "goal-round":
        // 目标续跑轮 chip（P3 复审 2026-12-18）：一行收起、可展开看引擎输入全文
        return <GoalRoundView row={row} ctx={ctx} />;
      case "error":
        return <ErrorView row={row} ctx={ctx} />;
    }
  },
  // ctx 本体每渲染都是新对象（宿主 <Part {...ctxValue} /> spread）——比较稳定子集：
  // row 同引用（store 契约）+ t/host/slots 同引用（shell useMemo；字典/插件变更时正确重渲刷新）
  // partner 同引用：settled/start 更新换 SubagentRow 对象 → 必须重渲（派发卡活态盘/耗时靠它）
  (a, b) =>
    a.row === b.row &&
    a.ctx.t === b.ctx.t &&
    a.ctx.host === b.ctx.host &&
    a.ctx.slots === b.ctx.slots &&
    a.skipReasoning === b.skipReasoning &&
    a.partner === b.partner,
);

/** 消息附件行（D-108 批 3，dsh UserContent 拓扑）：附件行在气泡外上方、气泡只装文字；
 *  媒体缩略块在前、文件 / 文件夹胶囊在后（ZCode 排序）；无删除钮——发送后归消息所有。
 *  媒体缩略块经 `conversation.images` 槽显示（官方画廊件 = 默认件、第三方 replaceSlot
 *  可顶替——dsh conversation.chat.user.images 同缝语义；槽缺席 = 未注册通道，内置体
 *  直用兜底）；文件胶囊点开右栏预览（attachments/ 前缀走内容端点桥，preview.tsx）；
 *  文件夹胶囊 v1 不可点（内容端点无目录视图，dsh 图片缝同样不开目录） */
function MessageAttachments({ row, ctx }: { row: UserRow; ctx: WebPartContext }) {
  const atts = row.attachments ?? [];
  if (atts.length === 0 || ctx.sessionId === null) return null;
  const media = atts.filter(isImageRef);
  const rest = atts.filter((a) => !media.includes(a));
  const Gallery = ctx.slots.get("conversation.images")?.[0] as ConversationImagesView | undefined;
  return (
    <>
      {media.length > 0 ? (
        Gallery !== undefined ? (
          <Gallery ctx={ctx} attachments={media} />
        ) : (
          <MessageImagesGallery ctx={ctx} attachments={media} />
        )
      ) : null}
      {rest.length > 0 ? (
        <div className="henira-msg-attach">
          {rest.map((ref) => {
            const label = ref.name ?? ref.path;
            const folder = ref.files !== undefined;
            const type = folder
              ? ctx.t("composer.attach.folderFiles").replace("{count}", String(ref.files))
              : attachmentTypeLabel(label, ref.mime);
            // 点击落点与草稿同一条桥（2026-12-25 用户「点了要反馈」）：文件开预览体，
            // 文件夹开「暂不支持预览」（folder 标志走预览桥分支；目录列出留附件管理批）
            return (
              <button
                key={ref.path}
                type="button"
                className="henira-msg-attach-pill"
                title={label}
                onClick={() => {
                  ctx.preview?.open({
                    kind: "file",
                    path: ref.path,
                    rowId: row.rowId,
                    ...(folder ? { folder: true } : {}),
                  });
                }}
              >
                <span className="henira-attach-pill-icon" aria-hidden="true">
                  {folder ? <FolderGlyph size={16} /> : <FileGlyph size={16} />}
                </span>
                <span className="henira-attach-pill-info">
                  {/* 名字复用 composer 胶囊的省略号类——无 nowrap 时长名换行撑破胶囊
                      （2026-12-25 活体实锚：xls 名两行溢出） */}
                  <span className="henira-attach-pill-name">{label}</span>
                  <span className="henira-attach-pill-type">{type}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

function UserView({ row, ctx }: { row: UserRow; ctx: WebPartContext }) {
  // D-109 零件槽：复制钮走槽上解析（第三方 replaceSlot("ui.copy-button") 顶替、卸载回落）
  const CopyButton = slotPart(ctx, "ui.copy-button", CopyButtonDefault);
  return (
    <div className="henira-user-group">
      {row.source === "steer" || row.source === "veto" || row.source === "breaker" ? (
        <div className="henira-user-source">
          <Pill bg="var(--henira-info-bg)" color="var(--henira-info-text)">
            {row.source}
          </Pill>
        </div>
      ) : null}
      <MessageAttachments row={row} ctx={ctx} />
      <div className="henira-user-bubble">{renderUserText(row.text)}</div>
      <div className="henira-user-actions" data-actions-reveal="hover">
        {row.time !== undefined ? (
          <span className="henira-turn-time">{formatTurnClock(row.time)}</span>
        ) : null}
        <CopyButton text={row.text} t={ctx.t} />
      </div>
    </div>
  );
}

/** 目标自动续跑轮行（P3 复审 2026-12-18；2026-12-20 用户逐字拍板五修终案）：工具行家族形——
 *  摘要 = 靶心图标（TargetGlyph，goal 条同族 icons.tsx:270）+ fs-base 一行灰字 + 小箭头，
 *  无竖线；展开 = 开工令原文，.henira-tool-card 结果卡皮（card-surface 暖灰）+
 *  .henira-detail-body 240px 有界滚动，无说明句（冗余已删）。间距：上方 margin-top 12px
 *  对齐派发行（.is-text + * 文本边界口径），下方经 `+ .henira-turn-history` 压回行距 4px
 *  （不吃回合组块距 20px）。原文纯文本 pre-wrap 直排——不走 renderUserText（不染 /token）。 */
function GoalRoundView({ row, ctx }: { row: GoalRoundRow; ctx: WebPartContext }) {
  return (
    <details className="henira-goal-round-row">
      <summary>
        <TargetGlyph size={14} />
        {ctx.t("conversation.goalRound.chip").replace("{round}", String(row.round))}
        <CaretDownGlyph size={10} />
      </summary>
      <div className="henira-tool-card henira-goal-round-body">
        <div className="henira-detail-body henira-goal-round-text">{row.text}</div>
      </div>
    </details>
  );
}

function AssistantView({
  row,
  ctx,
  skipReasoning,
}: {
  row: AssistantRow;
  ctx: WebPartContext;
  skipReasoning?: boolean;
}): React.ReactNode {
  const streaming = row.streaming;
  const reasoning = row.reasoning !== undefined && row.reasoning !== "" ? row.reasoning : undefined;
  return (
    <div className="henira-assistant">
      {reasoning !== undefined && skipReasoning !== true ? (
        <ReasoningView reasoning={reasoning} streaming={streaming === true} ctx={ctx} />
      ) : null}
      <div className={streaming ? "henira-streaming" : undefined}>
        {ctx.host.renderMarkdown(row.text, { streaming })}
      </div>
    </div>
  );
}

/** 压缩行（compaction.md §4.11）：分隔线而非气泡；标题 = 触发因 · 状态 · 前后用量。
 *  摘要正文默认折叠、可展开（dsh / 闭源产品同款）；展开为宿主 markdown 预览（D-093），
 *  失败与降档信息同区。 */
export function CompactionView({ row, ctx }: { row: CompactionRow; ctx: WebPartContext }) {
  const [open, setOpen] = useState(false);
  const trigger = ctx.t(`compaction.trigger.${row.trigger}`);
  const state = ctx.t(`compaction.state.${row.state}`);
  const amounts =
    row.before !== undefined && row.after !== undefined
      ? `${formatTokens(row.before)} → ${formatTokens(row.after)}`
      : row.before !== undefined
        ? formatTokens(row.before)
        : undefined;
  const title = [trigger, state, amounts].filter((part) => part !== undefined).join(" · ");
  const expandable =
    row.summary !== undefined ||
    row.error !== undefined ||
    row.omittedTurns !== undefined ||
    row.digestUnits !== undefined;

  return (
    <div className="henira-compaction" data-state={row.state}>
      <button
        type="button"
        className="henira-compaction-head"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <span className="henira-compaction-line" aria-hidden="true" />
        <span className="henira-compaction-label">{title}</span>
        {expandable ? <CaretDownGlyph size={10} /> : null}
        <span className="henira-compaction-line" aria-hidden="true" />
      </button>
      {open ? (
        <div className="henira-compaction-details">
          {row.model !== undefined ? (
            <p className="henira-compaction-meta">
              {ctx.t("compaction.model")} {row.model}
            </p>
          ) : null}
          {row.omittedTurns !== undefined ? (
            <p className="henira-compaction-meta">
              {ctx.t("compaction.omitted")} {row.omittedTurns}
            </p>
          ) : null}
          {row.digestUnits !== undefined ? (
            <p className="henira-compaction-meta">
              {ctx.t("compaction.digest")} {row.digestUnits}
            </p>
          ) : null}
          {row.error !== undefined ? (
            <p className="henira-compaction-error">
              {ctx.t("compaction.error")} {row.error}
            </p>
          ) : null}
          {row.summary !== undefined ? (
            <div className="henira-compaction-summary">{ctx.host.renderMarkdown(row.summary)}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ErrorView({ row, ctx }: { row: ErrorRow; ctx: WebPartContext }) {
  // 已知配置类错误翻成可行动中文（模型目录收敛批：闸门后用户本不该走到这——兜底），
  // 原文折叠保留（排障仍要英文原文）；其余错误照旧直出
  const hint =
    row.code === LLM_STREAM_IDLE_TIMEOUT_CODE
      ? ctx.t("error.idleTimeoutHint") // R193：provider 静默超时——可行动中文，英文原文仍可展开
      : row.code === LLM_ERROR_CONTEXT_OVERFLOW
        ? // 溢出（compaction.md §4.11）：报错自带读数就带上；解析不出只给行动建议
          `${ctx.t("error.contextOverflowHint")}${
            row.limit !== undefined && row.actual !== undefined
              ? ` (${row.actual} / ${row.limit})`
              : ""
          }`
        : row.code === "CONTEXT_UNCOMPACTABLE"
          ? ctx.t("error.contextUncompactableHint")
          : row.code === LLM_ERROR_EMPTY_COMPLETION
            ? ctx.t("error.emptyCompletionHint") // D-095：空完成重试一次仍空——可行动中文，原文折叠保留
            : row.message.includes("no credential for provider")
              ? ctx.t("error.noCredentialHint")
              : row.message.includes("has no baseUrl")
                ? ctx.t("error.noBaseUrlHint")
                : undefined;
  return (
    <div role="alert" className="henira-error-row">
      <strong>{ctx.t("error.title")}</strong>
      {row.code !== undefined ? <span className="henira-error-code">{row.code}</span> : null}
      {hint !== undefined ? (
        <>
          <div className="henira-error-hint">{hint}</div>
          <details className="henira-error-details">
            <summary>{ctx.t("error.rawDetail")}</summary>
            <span className="henira-error-raw">{row.message}</span>
          </details>
        </>
      ) : (
        <span className="henira-error-raw">{row.message}</span>
      )}
    </div>
  );
}

export { AssistantView, ErrorView, RowView, UserView };
