// Minimal runnable Henira UI pack: claims the `ui.reply-fence.flow` reply-fence slot —
// every ```flow code block inside an assistant reply renders as a step list instead of
// plain code. Disable/uninstall the pack and the plain code block returns by itself
// (no page reload). Contract = ReplyFenceProps in @henira/ui-foundation:
//   { lang, code (fence body, trailing newline stripped), streaming (bool),
//     meta (info-string tail after the language word), ctx (WebPartContext), children }
// Keep the component purely presentational.
import { createElement } from "react";

const CLASSES = `.my-flow-steps { margin: 8px 0; padding-left: 0; list-style: none; }
.my-flow-steps li { padding: 6px 10px; border-left: 3px solid var(--henira-accent, #64748b);
  background: var(--henira-bg-surface, transparent); margin-bottom: 6px; border-radius: 0 6px 6px 0; }
.my-flow-steps li + li { position: relative; }
.my-flow-steps li + li::before { content: "↓"; position: absolute; left: -1px; top: -14px;
  color: var(--henira-text-muted, #94a3b8); font-size: 12px; }`;

// Function name is arbitrary (nothing mounts it as a label) — keep it descriptive.
function 流程步骤卡(props) {
  // props.code = the fence body. This template expects one step per line; adapt the
  // parsing to your own fence format. During streaming (props.streaming === true) the
  // body may be partial — rendering what you have so far is fine (it fills in as the
  // reply streams).
  const steps = props.code
    .split("\n")
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*])\s*/, "").trim())
    .filter(Boolean);
  // Wrap instead of replace? Render props.children (the official code block) inside
  // your own shell — e.g. a card with the code block plus an extra button.
  // Need the model to act on a click (generate the next step, run a tool)? Local
  // state changes need no round trip; only model-involving actions go through:
  //   props.ctx.client.prompt(props.ctx.sessionId, "[界面动作] 用户点了……请……")
  return createElement(
    "ol",
    { className: "my-flow-steps", "aria-label": "flow steps" },
    ...steps.map((step, i) => createElement("li", { key: i }, step)),
  );
}

export function apply(ctx) {
  const style = document.createElement("style");
  style.textContent = CLASSES;
  document.head.appendChild(style);
  // One language, one claimant: a second third-party claim on ui.reply-fence.flow
  // throws (first installed wins; official has no default part here). The manifest
  // `henira.ui.slots` must list the same key — the settings page shows your
  // description, never the key.
  const dispose = ctx.registerSlot("ui.reply-fence.flow", 流程步骤卡);
  return () => {
    if (typeof dispose === "function") dispose();
    style.remove();
  };
}
