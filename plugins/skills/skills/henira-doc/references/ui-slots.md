# UI mount points (slots): the table, how to choose, what never to do

The shipped web host accepts a **fixed vocabulary of 17 mount points**. A pack declares
the ones it plans to use under `"henira".slots` (see `references/pack-format.md`) and
registers into them at runtime with `ctx.registerSlot(...)`. A key outside the
vocabulary is **dropped with a warning** — registering it ships nothing.

> This document is a mirror. The source of truth is
> `packages/web/src/slot-vocabulary.ts` (+ the vocabulary section of
> `docs/20-architecture/plugins.md`, `interfaces.md` slotKinds). **When a slot is added,
> update all four places** — drift is caught by the `slot-doc-sync` test in
> `packages/web`.

## Reading the table

| Semantics  | Meaning                                    | Conflict behavior                                                                                          |
| ---------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **list**   | append position — many plugins coexist     | entries sorted by `order` (default 0)                                                                      |
| **single** | one seat, officially owned                 | `registerSlot` claims it; a later claim replaces, uninstall falls back to the previous part                |
| **chain**  | takeover lane with priority election       | entries elect by ascending `priority`; first non-null `select()` wins; fallback part stays mounted, hidden |
| **keyed**  | one seat per suffix (`<工具名>`, `<后缀>`) | same as single within one key                                                                              |

## The 17 mount points

| Slot key                       | Where it shows up                                    | Semantics                      | Official default part                                                                                            |
| ------------------------------ | ---------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `layout`                       | whole-page frame                                     | single-class structural        | official frame (replacing it re-arranges the entire page — highest risk)                                         |
| `sidebar`                      | left column (sessions/projects)                      | region                         | official sidebar                                                                                                 |
| `conversation`                 | middle column (the chat)                             | region                         | official conversation                                                                                            |
| `composer`                     | the input seat itself                                | region (chain route)           | official ComposerDock                                                                                            |
| `sidebar.right`                | right column                                         | region                         | official tab framework                                                                                           |
| `composer.bar`                 | the always-visible input bar                         | single                         | official Composer; stays mounted hidden as fallback during takeovers                                             |
| `composer.takeover`            | full input takeover (approval cards, question cards) | chain                          | official entries: question (priority 5), approval (priority 10)                                                  |
| `composer.model`               | model + reasoning-effort seat                        | single                         | official ModelSeat                                                                                               |
| `composer.left`                | toolbar left of the model seat                       | list                           | **empty — reserved for plugins**                                                                                 |
| `composer.right`               | toolbar right, before the send button                | list                           | **empty — reserved for plugins**                                                                                 |
| `composer.dock`                | full-width lane under the input card                 | list                           | official QueueDock (queued sends; still visible during takeovers)                                                |
| `tool.call.view.<工具名>`      | custom card for one tool's row                       | keyed                          | official per-tool cards (terminal/diff/create/read/search/MCP; dynamic MCP names route via `tool.call.view.mcp`) |
| `approval.view.<工具名>`       | custom approval card for one tool                    | keyed                          | official per-tool approval cards (eight built-ins)                                                               |
| `conversation.images`          | image gallery under a message                        | list                           | none — falls back to inline markdown images                                                                      |
| `turn.tail`                    | appended block after a turn ends                     | list                           | official delivery/result cards register here                                                                     |
| `sidebar.right.tab`            | one tab panel in the right column                    | list                           | official tabs coexist with plugin tabs; tab label = the component function's name                                |
| `sidebar.right.preview.<后缀>` | file-preview implementation for an extension         | keyed (single-claimed per key) | official fallback registered on wildcard `*`; resolution = longest suffix → `*` → built-in                       |

## How to choose (in order)

1. **First answer where the result appears.** "A pomodoro panel" → a right-column tab
   (`sidebar.right.tab`). "A button next to send" → `composer.right`. A request whose
   placement is unclear needs a question, not a guess.
2. **Prefer append positions (list) with allocated space.** `composer.left` /
   `composer.right` / `composer.dock` / `sidebar.right.tab` / `turn.tail` exist precisely
   for plugins; the official default stays intact and the user keeps a familiar UI.
3. **Claim an official seat (`single`/keyed) only when replacing it is the request.**
   Replacing `composer.bar` or `composer.model` changes a control the user relies on —
   say so in the delivery report before the confirmation card appears.
4. **Keep the first version inside the slot's flow.** Deliver the smallest thing that
   renders in place; do not plan motion paths around host controls.
5. **Use the weakest mechanism that suffices:** list append < single claim < chain
   takeover < `layout` replacement. The stronger the mechanism, the more of other
   plugins' and the host's contributions you must preserve — and the bigger the blast
   radius when your pack misbehaves.

## Never do these

- **Never read another plugin's DOM, stylesheet, or component source to estimate
  placement.** Choose a slot that already allocates space.
- **Never replace the app root or append a second application to `document.body`.** If
  nothing in the table fits the request, the honest answer is "Henira has no mount point
  for this yet" — not a DOM hack.
- **Never invent slot keys.** Unknown names are dropped with a warning; the pack installs
  but ships nothing where you intended.
- **Never put runtime behavior inside a declared custom content directory** —
  declaration is display rights only (see `references/pack-format.md`).

## Registering (the 60-second shape)

Zero-build ESM, React comes from the host (single instance via import map), no JSX
needed — see `templates/ui-pack/` for a runnable copy:

```js
import { createElement, useState } from "react";

function 番茄钟() {
  // the function NAME becomes the tab label
  const [left, setLeft] = useState(25 * 60);
  return createElement("div", null, `${Math.floor(left / 60)} min`);
}

export function apply(ctx) {
  // named apply / default.apply / default — host accepts all three
  const style = document.createElement("style");
  style.textContent = ".pomodoro { color: var(--henira-text-strong); }";
  document.head.appendChild(style);
  const disposeSlot = ctx.registerSlot("sidebar.right.tab", 番茄钟); // options: { order }
  return () => {
    // returned function = your cleanup on unload
    if (typeof disposeSlot === "function") disposeSlot();
    style.remove();
  };
}
```

Style with `var(--henira-*)` theme tokens, never literal colors. The manifest must
declare every key you register (`"henira".slots` with a human `description` each — the
settings page shows the description, never the key).
