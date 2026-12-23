// Minimal runnable Henira UI pack: mounts one tab panel into the right sidebar.
// Contract: export function apply(ctx); ctx.registerSlot(name, component, { order? })
// returns a disposer; the returned function from apply is your unload cleanup.
// React is provided by the host (single instance via import map) — import named hooks
// from "react", no JSX, no bundler, no react-dom. The tab label = this function's name.
import { createElement, useState } from "react";

const CLASSES = `
.my-pack-tab { display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:16px; height:100%; padding:24px; box-sizing:border-box; }
.my-pack-tab-big { font-size:48px; font-weight:600; color:var(--henira-text-strong); }
.my-pack-tab-hint { font-size:12px; color:var(--henira-text-muted); text-align:center; }
`;

// Named function component — its name is what users see on the tab. Rename it to your
// feature. Full WebPartContext arrives as props (client, sessionId, t, theme, ...).
function 我的面板() {
  const [count, setCount] = useState(0);
  return createElement(
    "div",
    { className: "my-pack-tab" },
    createElement("div", { className: "my-pack-tab-big" }, String(count)),
    createElement(
      "button",
      {
        type: "button",
        onClick: () => setCount((c) => c + 1),
        style: { cursor: "pointer", padding: "6px 14px" },
      },
      "+1",
    ),
    createElement(
      "div",
      { className: "my-pack-tab-hint" },
      "my-ui-pack · 挂载点 sidebar.right.tab",
    ),
  );
}

export function apply(ctx) {
  const style = document.createElement("style");
  style.textContent = CLASSES;
  document.head.appendChild(style);
  const disposeSlot = ctx.registerSlot("sidebar.right.tab", 我的面板);
  return () => {
    if (typeof disposeSlot === "function") disposeSlot();
    style.remove();
  };
}
