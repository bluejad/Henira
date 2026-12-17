// 系统内确认弹窗（替代浏览器原生 window.confirm）：危险动作的二次确认。
// 与删除会话 / 新增目录同款 henira-overlay + henira-dialog；portal 入 .henira-app——
// 主题 token / 按钮基线挂在该容器上（入 body 会丢样式，e2e 实拍抓出），同时叠在设置弹窗
// 最上层（.henira-confirm-overlay z-index 高于设置弹窗）。Esc / 点遮罩只关本层。
import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import type { WebPartContext } from "../types.js";
import { XGlyph } from "./icons.js";

export function ConfirmDialog(props: {
  ctx: WebPartContext;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onCancel(): void;
  onConfirm(): void;
}): ReactNode {
  const { ctx } = props;
  const busy = props.busy === true;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      // 设置弹窗也有 document 级 Esc 监听：capture 阶段截停，Esc 只关确认层。
      e.stopImmediatePropagation();
      if (!busy) props.onCancel();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [busy, props]);

  const host = typeof document !== "undefined" ? document.querySelector(".henira-app") : null;
  return createPortal(
    <div
      className="henira-overlay henira-confirm-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) props.onCancel();
      }}
    >
      <div className="henira-dialog">
        <div className="henira-dialog-head">
          <strong>{props.title}</strong>
          <button
            type="button"
            aria-label={ctx.t("common.cancel")}
            disabled={busy}
            onClick={props.onCancel}
          >
            <XGlyph size={14} />
          </button>
        </div>
        <div className="henira-dialog-message">{props.message}</div>
        {props.error !== undefined && props.error !== null ? (
          <p role="alert" className="henira-send-error">
            {props.error}
          </p>
        ) : null}
        <div className="henira-dialog-actions">
          <button type="button" disabled={busy} onClick={props.onCancel}>
            {ctx.t("common.cancel")}
          </button>
          <button type="button" className="henira-danger" disabled={busy} onClick={props.onConfirm}>
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    host ?? document.body,
  );
}
