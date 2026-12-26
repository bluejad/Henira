// Minimal runnable Henira UI *replacement* pack: claims the shared `ui.select` slot
// with ctx.replaceSlot — every dropdown in the product (theme, language, model, ...)
// renders this component until the pack is disabled (then the official part returns
// automatically, no page reload). Contract = SelectPart props (value / options /
// onChange / ariaLabel / disabled / variant / direction / valueLabel) — keep the
// component purely presentational.
import { createElement } from "react";

const CLASSES = `.my-swap-select { border: 2px dashed var(--henira-text-muted); border-radius: 6px;
  padding: 2px 8px; background: var(--henira-bg-surface); color: var(--henira-text-strong);
  max-width: 220px; }`;

// Function name is arbitrary here (no tab label involved) — keep it descriptive.
function 换装下拉(props) {
  const options = props.options ?? [];
  const hasValue = options.some((o) => o.value === props.value);
  return createElement(
    "select",
    {
      className: "my-swap-select",
      "aria-label": props.ariaLabel,
      disabled: props.disabled === true,
      value: props.value,
      onChange: (e) => props.onChange(e.target.value),
    },
    // keep the current value selectable even when it is not one of `options`
    hasValue
      ? null
      : createElement("option", { value: props.value, disabled: true }, props.valueLabel ?? "—"),
    ...options.map((o) =>
      createElement(
        "option",
        { key: o.value, value: o.value, disabled: o.disabled === true },
        `⟂ ${o.label}`,
      ),
    ),
  );
}

export function apply(ctx) {
  const style = document.createElement("style");
  style.textContent = CLASSES;
  document.head.appendChild(style);
  // replaceSlot claims the official seat. One seat, one implementation: a second
  // third-party claim on the same slot throws and that pack fails to load (first
  // installed wins). Uninstall/disable falls back by itself — the disposer below
  // only withdraws your own claim.
  const dispose = ctx.replaceSlot("ui.select", 换装下拉);
  return () => {
    if (typeof dispose === "function") dispose();
    style.remove();
  };
}
