// 复制按钮（common.copy / common.copied）。t 可选注入（markdown 代码块头部条复用——
// 纯渲染层不持有字典，缺省英文兜底）；无 ctx 依赖，包根出口供插件/宿主共用。
// 原 conversation.tsx 内私有件——per-tool 卡（E5）也要复制动作，独立成文件断开循环引用。

import { type ReactNode, useState } from "react";

/** 替换契约（D-109 `ui.copy-button` 零件槽）：替换件纯呈现吃同一组 props（dsh Labels 同形状） */
export interface CopyButtonProps {
  text: string;
  t?: (key: string) => string;
  className?: string;
}

/** `ui.copy-button` 槽件形状（D-109 名册）：官方默认件 = CopyButton */
export type CopyButtonPart = (props: CopyButtonProps) => ReactNode;

export function CopyButton({ text, t, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1500);
          })
          .catch(() => {});
      }}
      style={{
        fontSize: "var(--henira-fs-sm)",
        padding: "0 6px",
      }}
    >
      {copied ? (t?.("common.copied") ?? "Copied") : (t?.("common.copy") ?? "Copy")}
    </button>
  );
}
